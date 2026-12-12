import "server-only";

import { OFFICER_VOICES, type OfficerVoice } from "@/lib/consularInterview";
import type { AvatarConnection } from "@/lib/liveAvatarClient";

export type { AvatarConnection };

/**
 * LiveAvatar (HeyGen) in LITE mode: Gemini Live stays the officer's brain and
 * voice, and LiveAvatar only turns that audio into lip-synced video of a real
 * person. The browser streams the officer's audio to `wsUrl` and watches the
 * avatar in a LiveKit room (lib/liveAvatarClient.ts).
 *
 * Env:
 * - LIVEAVATAR_API_KEY: turns the avatar on. Without it interviews use the
 *   drawn officer.
 * - LIVEAVATAR_SANDBOX: "false" to use real credits. Anything else (or unset)
 *   is sandbox: free, one avatar only, sessions end after about a minute.
 * - LIVEAVATAR_AVATAR_ID / LIVEAVATAR_AVATAR_VOICE: the avatar used outside
 *   sandbox, and the Gemini voice that matches it.
 */

const API = "https://api.liveavatar.com";

/** The only avatar sandbox sessions can use ("Wayne", a man). */
const SANDBOX_AVATAR_ID = "dd73ea75-1218-4ef3-92ce-606d5f7fbc0a";
/** The one male voice in OFFICER_VOICES, to match Wayne. */
const DEFAULT_AVATAR_VOICE: OfficerVoice = "Sadaltager";

/** The client's hard stop (10 min) plus time to connect. */
const MAX_SESSION_SECONDS = 11 * 60;

export interface AvatarChoice {
    avatarId: string;
    /** The Gemini voice the officer must use so face and voice match. */
    voice: OfficerVoice;
    sandbox: boolean;
}

/** The avatar for the next interview, or null when the avatar is off. */
export function chooseAvatar(): AvatarChoice | null {
    if (!process.env.LIVEAVATAR_API_KEY) return null;
    if (process.env.LIVEAVATAR_SANDBOX !== "false") {
        return { avatarId: SANDBOX_AVATAR_ID, voice: DEFAULT_AVATAR_VOICE, sandbox: true };
    }
    const avatarId = process.env.LIVEAVATAR_AVATAR_ID;
    if (!avatarId) return null;
    const voice = process.env.LIVEAVATAR_AVATAR_VOICE;
    const matched = (OFFICER_VOICES as readonly string[]).includes(voice ?? "") ? (voice as OfficerVoice) : DEFAULT_AVATAR_VOICE;
    return { avatarId, voice: matched, sandbox: false };
}

/** Whether the video officer can be offered at all (key and avatar set). */
export function avatarConfigured(): boolean {
    return chooseAvatar() !== null;
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
    const res = await fetch(`${API}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
    const body = (await res.json().catch(() => ({}))) as { message?: string; data?: T };
    if (!res.ok || !body.data) {
        throw new Error(`LiveAvatar ${path} failed (${res.status}): ${body.message ?? "no message"}`);
    }
    return body.data;
}

/** Creates and starts a LITE session. Throws on failure; callers treat the avatar as optional. */
export async function startAvatarSession(choice: AvatarChoice): Promise<AvatarConnection> {
    const apiKey = process.env.LIVEAVATAR_API_KEY;
    if (!apiKey) throw new Error("LIVEAVATAR_API_KEY is not set");

    const token = await call<{ session_id: string; session_token: string }>("/v1/sessions/token", {
        method: "POST",
        headers: { "X-API-KEY": apiKey, "content-type": "application/json" },
        body: JSON.stringify({
            mode: "LITE",
            avatar_id: choice.avatarId,
            is_sandbox: choice.sandbox,
            // Sandbox sessions have their own ~1 minute cap.
            ...(choice.sandbox ? {} : { max_session_duration: MAX_SESSION_SECONDS }),
        }),
    });

    const started = await call<{ livekit_url: string; livekit_client_token: string; ws_url?: string }>("/v1/sessions/start", {
        method: "POST",
        headers: { authorization: `Bearer ${token.session_token}` },
    });

    if (!started.ws_url) {
        await stopAvatarSession(token.session_id);
        throw new Error("LiveAvatar returned no ws_url for a LITE session");
    }

    return {
        sessionId: token.session_id,
        sessionToken: token.session_token,
        livekitUrl: started.livekit_url,
        livekitToken: started.livekit_client_token,
        wsUrl: started.ws_url,
        sandbox: choice.sandbox,
    };
}

/** Best effort; never throws. */
export async function stopAvatarSession(sessionId: string): Promise<void> {
    const apiKey = process.env.LIVEAVATAR_API_KEY;
    if (!apiKey) return;
    await call("/v1/sessions/stop", {
        method: "POST",
        headers: { "X-API-KEY": apiKey, "content-type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, reason: "USER_CLOSED" }),
    }).catch(() => {});
}
