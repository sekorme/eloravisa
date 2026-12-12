"use client";

import { Room, RoomEvent, Track, type RemoteTrack, type RemoteParticipant } from "livekit-client";

/**
 * Browser side of the officer's video face (LiveAvatar LITE mode; the server
 * side is lib/liveAvatar.ts). Gemini Live's audio is streamed here as it
 * arrives, and the avatar speaks it, lip-synced, in a LiveKit room whose video
 * and audio we play. Protocol: https://docs.liveavatar.com (LITE events).
 *
 * The avatar is optional: if it fails to connect or drops mid-interview,
 * `ready` goes false and the caller plays Gemini's audio itself.
 */

/** Returned by /api/gemini/session for a consular interview with an avatar. */
export interface AvatarConnection {
    sessionId: string;
    /** Scoped to this one session; used here only to stop it. */
    sessionToken: string;
    livekitUrl: string;
    livekitToken: string;
    wsUrl: string;
    sandbox: boolean;
}

const API = "https://api.liveavatar.com";
/** The avatar's LiveKit participant. */
const AVATAR_IDENTITY = "heygen";
/** Audio is sent in ~200 ms pieces (24 kHz, 16-bit mono = 48 bytes/ms). */
const SEND_BYTES = 9_600;
/** Sessions time out after 5 idle minutes; a heartbeat keeps a quiet one open. */
const KEEP_ALIVE_MS = 60_000;

interface AvatarCallbacks {
    /** The avatar's video, once it is ready; null when the avatar has gone. */
    onLive: (video: MediaStream | null) => void;
}

export class AvatarLink {
    private readonly room = new Room({ adaptiveStream: false, dynacast: false });
    private ws: WebSocket | null = null;
    private audioEl: HTMLMediaElement | null = null;
    private keepAliveTimer: number | null = null;
    private pending: Uint8Array[] = [];
    private pendingBytes = 0;
    /** Audio for the current officer turn has been sent and not yet sealed. */
    private utteranceOpen = false;
    /** A sealed utterance the avatar hasn't finished saying yet. */
    private sealed = false;
    private talking = false;
    private live = false;
    private closed = false;

    constructor(
        private readonly conn: AvatarConnection,
        private readonly callbacks: AvatarCallbacks,
    ) {}

    /** True while officer audio can go to the avatar. */
    get ready(): boolean {
        return this.live && !this.closed;
    }

    /** True while the avatar is visibly talking. */
    get speaking(): boolean {
        return this.ready && this.talking;
    }

    /** True while the avatar has audio queued or is still saying it. */
    get busy(): boolean {
        return this.ready && (this.utteranceOpen || this.sealed || this.talking || this.pendingBytes > 0);
    }

    /**
     * Joins the room and the event socket. Resolves true once the video has
     * arrived and the socket is ready, false (and closes) on failure or timeout.
     */
    async start(timeoutMs: number): Promise<boolean> {
        let timer: number | undefined;
        const timedOut = new Promise<null>((resolve) => {
            timer = window.setTimeout(() => resolve(null), timeoutMs);
        });
        const connected = this.connect().catch((err) => {
            console.warn("Avatar failed to connect:", err);
            return null;
        });
        const stream = await Promise.race([connected, timedOut]);
        window.clearTimeout(timer);
        if (!stream || this.closed) {
            this.close();
            return false;
        }
        this.live = true;
        this.callbacks.onLive(stream);
        this.keepAliveTimer = window.setInterval(() => this.send({ type: "session.keep_alive" }), KEEP_ALIVE_MS);
        return true;
    }

    private async connect(): Promise<MediaStream> {
        const videoArrived = new Promise<MediaStream>((resolve) => {
            this.room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _pub, participant: RemoteParticipant) => {
                if (participant.identity !== AVATAR_IDENTITY) return;
                if (track.kind === Track.Kind.Video) {
                    resolve(new MediaStream([track.mediaStreamTrack]));
                } else if (track.kind === Track.Kind.Audio) {
                    this.audioEl?.remove();
                    this.audioEl = track.attach();
                    this.audioEl.style.display = "none";
                    document.body.appendChild(this.audioEl);
                }
            });
        });
        this.room.on(RoomEvent.Disconnected, () => this.drop("room disconnected"));

        await this.room.connect(this.conn.livekitUrl, this.conn.livekitToken);
        // The interview starts from a click, so the browser allows playback.
        await this.room.startAudio().catch(() => {});

        const socketReady = new Promise<void>((resolve, reject) => {
            const ws = new WebSocket(this.conn.wsUrl);
            this.ws = ws;
            ws.onmessage = (e) => {
                const msg = parse(e.data);
                if (!msg) return;
                if (msg.type === "session.state_updated") {
                    if (msg.state === "connected") resolve();
                    else if (msg.state === "disconnected") this.drop("session ended");
                } else {
                    this.handleEvent(msg);
                }
            };
            ws.onerror = () => reject(new Error("Avatar socket error"));
            ws.onclose = () => {
                reject(new Error("Avatar socket closed"));
                this.drop("socket closed");
            };
        });

        const [stream] = await Promise.all([videoArrived, socketReady]);
        return stream;
    }

    private handleEvent(msg: AvatarEvent) {
        switch (msg.type) {
            case "agent.speak_started":
                this.talking = true;
                break;
            case "agent.speak_ended":
            case "agent.speak_interrupted":
                this.sealed = false;
                this.talking = false;
                break;
            case "error":
                console.warn("Avatar error:", msg.error?.type, msg.error?.message);
                break;
        }
    }

    /** Queues a chunk of Gemini's audio (base64 PCM, 24 kHz 16-bit mono). */
    speak(base64Pcm: string) {
        if (!this.ready) return;
        const bytes = base64ToBytes(base64Pcm);
        this.pending.push(bytes);
        this.pendingBytes += bytes.length;
        if (this.pendingBytes >= SEND_BYTES) {
            this.send({ type: "agent.speak", audio: this.takePending() });
            this.utteranceOpen = true;
        }
    }

    /** The officer's turn is over: send what's left and seal the utterance. */
    endTurn() {
        if (!this.ready) return;
        if (!this.utteranceOpen && this.pendingBytes === 0) return;
        const audio = this.pendingBytes > 0 ? this.takePending() : undefined;
        this.send(audio ? { type: "agent.speak_end", audio } : { type: "agent.speak_end" });
        this.utteranceOpen = false;
        this.sealed = true;
    }

    /** The applicant cut in: drop queued audio and stop the avatar mid-sentence. */
    interrupt() {
        this.pending = [];
        this.pendingBytes = 0;
        if (this.ready && (this.utteranceOpen || this.sealed || this.talking)) {
            this.send({ type: "agent.interrupt" });
        }
        this.utteranceOpen = false;
        this.sealed = false;
    }

    /** Leaves the room and ends the session so it stops using credits. Safe to call twice. */
    close() {
        if (this.closed) return;
        this.closed = true;
        this.drop("closed");
        // keepalive lets this finish even if the tab is closing.
        fetch(`${API}/v1/sessions/stop`, {
            method: "POST",
            keepalive: true,
            headers: { authorization: `Bearer ${this.conn.sessionToken}`, "content-type": "application/json" },
            body: JSON.stringify({ reason: "USER_CLOSED" }),
        }).catch(() => {});
    }

    /** The avatar is gone for this interview (closed, ended or dropped). */
    private drop(reason: string) {
        const wasLive = this.live;
        this.live = false;
        if (this.keepAliveTimer) window.clearInterval(this.keepAliveTimer);
        this.keepAliveTimer = null;
        this.pending = [];
        this.pendingBytes = 0;
        this.utteranceOpen = false;
        this.sealed = false;
        this.talking = false;

        const ws = this.ws;
        this.ws = null;
        if (ws) {
            ws.onclose = null;
            ws.onmessage = null;
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
        }
        this.room.removeAllListeners();
        this.room.disconnect().catch(() => {});
        this.audioEl?.remove();
        this.audioEl = null;

        if (wasLive) {
            console.warn("Avatar left the interview:", reason);
            this.callbacks.onLive(null);
        }
    }

    private takePending(): string {
        const all = new Uint8Array(this.pendingBytes);
        let offset = 0;
        for (const piece of this.pending) {
            all.set(piece, offset);
            offset += piece.length;
        }
        this.pending = [];
        this.pendingBytes = 0;
        return bytesToBase64(all);
    }

    private send(event: Record<string, unknown>) {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(event));
    }
}

interface AvatarEvent {
    type: string;
    state?: string;
    error?: { type?: string; message?: string };
}

function parse(data: unknown): AvatarEvent | null {
    if (typeof data !== "string") return null;
    try {
        const msg = JSON.parse(data) as AvatarEvent;
        return typeof msg?.type === "string" ? msg : null;
    } catch {
        return null;
    }
}

function base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
}
