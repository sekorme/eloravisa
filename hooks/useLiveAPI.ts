"use client";

import {useState, useRef, useCallback, useEffect} from "react";
import { GoogleGenAI, LiveServerMessage, Modality, Type, type FunctionDeclaration, type LiveServerToolCall, type Session } from "@google/genai";
import { Country } from "@/components/countries";
import {onAuthStateChanged, User} from "firebase/auth";
import {auth} from "@/firebase/client";
import {getCurrentUserDetails} from "@/action/user";
import {mintGeminiSession} from "@/lib/geminiSession";
import { OPENING_CUE, TIME_UP_CUE, soundsLikeDecision, type Officer } from "@/lib/consularInterview";
import { AvatarLink } from "@/lib/liveAvatarClient";
import { toast } from "sonner";

export interface TranscriptItem {
    id: string;
    role: 'user' | 'ai';
    text: string;
    isFinal: boolean;
    timestamp: number;
    expiresAt?: number;
}


// Complete, append-only record of one session. Separate from `transcripts`,
// which only holds the on-screen captions and expires them after a few seconds.
export interface SessionRecord {
    turns: { id: string; role: 'user' | 'model'; text: string; timestamp: number }[];
    startedAt: number | null;
    endedAt: number | null;
    endedBy: 'user' | 'dropped' | 'completed';
    /** What the officer passed to end_interview, if they ended it. */
    officerDecision: OfficerDecision | null;
}

export interface OfficerDecision {
    decision: 'approved' | 'refused';
    reason: string;
}

// The officer calls this after saying the decision out loud; the client then
// lets the audio finish and hangs up (see endWhenQuiet in connect).
const END_INTERVIEW: FunctionDeclaration = {
    name: "end_interview",
    description: "Ends the interview. Call it right after you have told the applicant your decision or recommendation out loud.",
    parameters: {
        type: Type.OBJECT,
        properties: {
            decision: { type: Type.STRING, enum: ["approved", "refused"], description: "Your decision or recommendation." },
            reason: { type: Type.STRING, description: "The main reason, in one sentence." },
        },
        required: ["decision", "reason"],
    },
};

// Real window interviews are a few minutes. At TIME_UP the officer is told to
// decide; at HARD_STOP the client hangs up regardless.
const TIME_UP_MS = 8 * 60 * 1000;
const HARD_STOP_MS = 10 * 60 * 1000;
// Frames sent to the officer: 1 a second, at most this wide. Enough to read a
// face; the old 2 full-size frames a second cost more and added nothing.
const VIDEO_FRAME_MS = 1000;
const VIDEO_MAX_WIDTH = 640;
// How long the officer waits for their video face before starting without it.
const AVATAR_CONNECT_MS = 8000;

export function useLiveAPI() {
    const [status, setStatus] = useState<"disconnected" | "connecting" | "connected">("disconnected");
    const [transcripts, setTranscripts] = useState<TranscriptItem[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [userData, setUserData] = useState<Awaited<ReturnType<typeof getCurrentUserDetails>> | null>(null);
    const [currentUser, setCurrentUser] = useState<User | null>(null);
    const [destination, setDestination] = useState<string>("");
    const [visaType, setVisaType] = useState<string>("");
    const [documents, setDocuments] = useState<({ name: string } & Record<string, unknown>)[]>([]);
    const [officer, setOfficer] = useState<Officer | null>(null);
    // True while officer audio is playing; drives the officer window.
    const [officerSpeaking, setOfficerSpeaking] = useState(false);
    // The officer's live video face (LiveAvatar), while it is connected.
    const [avatarVideo, setAvatarVideo] = useState<MediaStream | null>(null);
    const avatarRef = useRef<AvatarLink | null>(null);

    const audioCtxRef = useRef<AudioContext | null>(null);
    const nextStartTimeRef = useRef<number>(0);
    const streamRef = useRef<MediaStream | null>(null);
    const processorRef = useRef<ScriptProcessorNode | null>(null);
    const videoIntervalRef = useRef<number | null>(null);
    const sessionRef = useRef<Session | null>(null);
    const audioSourcesRef = useRef<AudioBufferSourceNode[]>([]);
    const transcriptTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    // Set right before we close the session ourselves, so onclose can tell a
    // normal hangup (empty/synthetic close event, nothing to report) apart
    // from the server or network dropping the connection unexpectedly.
    const intentionalCloseRef = useRef(false);
    const sessionLogRef = useRef<Map<string, SessionRecord['turns'][number]>>(new Map());
    const sessionTimesRef = useRef<{ startedAt: number | null; endedAt: number | null; endedBy: SessionRecord['endedBy'] }>({ startedAt: null, endedAt: null, endedBy: 'user' });
    const officerDecisionRef = useRef<OfficerDecision | null>(null);
    // Time limits and the end-of-interview wait; cleared on disconnect.
    const timersRef = useRef<number[]>([]);
    // When the last chunk of officer audio arrived, to tell when they've finished talking.
    const lastAudioAtRef = useRef(0);
    const speakingIntervalRef = useRef<number | null>(null);

    // Records the latest text for a turn; turns keep their first-seen order.
    const logTurn = (id: string, role: 'user' | 'ai', text: string) => {
        const existing = sessionLogRef.current.get(id);
        sessionLogRef.current.set(id, {
            id,
            role: role === 'ai' ? 'model' : 'user',
            text,
            timestamp: existing?.timestamp ?? Date.now(),
        });
    };

    const getSessionRecord = useCallback((): SessionRecord => ({
        turns: [...sessionLogRef.current.values()].filter(t => t.text.trim()),
        ...sessionTimesRef.current,
        officerDecision: officerDecisionRef.current,
    }), []);

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, (user) => {
            console.log("Auth state changed:", user?.uid);
            setCurrentUser(user);
            if (user) {
                const fetchUser = async () => {
                    const data = await getCurrentUserDetails()
                    if (data) {
                        setUserData(data)
                        setDestination(data.onboarding?.destination || "")
                        setVisaType(data.onboarding?.visaType || "")
                        
                        // Map documents object to array if needed
                        if (data.documents) {
                            const docsArray = Object.entries(data.documents).map(([key, value]) => ({
                                name: key,
                                ...(value as object)
                            }));
                            setDocuments(docsArray);
                        }
                    }
                }
                fetchUser()
            }
        });
        return () => unsubscribe();
    }, [])
    
    
    // Avatar sessions use credits until stopped: end one if the page goes
    // away mid-interview (navigating off, or closing the tab).
    useEffect(() => {
        const stopAvatar = () => {
            avatarRef.current?.close();
            avatarRef.current = null;
        };
        window.addEventListener("pagehide", stopAvatar);
        return () => {
            window.removeEventListener("pagehide", stopAvatar);
            stopAvatar();
        };
    }, []);

    const connect = useCallback(async (videoElement: HTMLVideoElement, selectedCountry: Country, options: { video?: boolean } = {}) => {
        setStatus("connecting");
        setTranscripts([]);
        setError(null);
        sessionLogRef.current = new Map();
        sessionTimesRef.current = { startedAt: null, endedAt: null, endedBy: 'user' };
        officerDecisionRef.current = null;
        setOfficer(null);
        try {
            if (!auth.currentUser) {
                throw new Error("You must be logged in to start a session.");
            }

            if (!selectedCountry.requiresInterview) {
                throw new Error(`The destination country ${selectedCountry.name} does not require an interview for your visa category.`);
            }

            // Mints a short-lived token server-side (which also deducts the
            // interview cost atomically) so the real Gemini API key never
            // reaches the browser. The server also builds the officer and
            // their instruction from the saved profile (lib/consularInterview.ts).
            const { token: ephemeralToken, systemInstruction, officer: sessionOfficer, avatar, videoRefunded } = await mintGeminiSession("consular_interview", { video: options.video });
            if (!systemInstruction || !sessionOfficer) throw new Error("Failed to start session");
            if (videoRefunded > 0) {
                toast.info(`The video officer couldn't join, so ${videoRefunded} tokens were refunded. Your interview continues with voice.`);
            }
            setOfficer(sessionOfficer);
            const genAI = new GoogleGenAI({ apiKey: ephemeralToken, httpOptions: { apiVersion: "v1alpha" } });

            // 1. Setup Audio Context
            audioCtxRef.current = new AudioContext({ sampleRate: 24000 });
            nextStartTimeRef.current = 0;

            // The officer's video face connects alongside everything else; the
            // opening cue waits for it (up to AVATAR_CONNECT_MS). Without it
            // the officer's audio plays here and the page shows the drawing.
            let avatarStart: Promise<boolean> = Promise.resolve(false);
            if (avatar) {
                const link = new AvatarLink(avatar, { onLive: setAvatarVideo });
                avatarRef.current = link;
                avatarStart = link.start(AVATAR_CONNECT_MS);
            }
            // Where the current officer turn's audio goes, chosen at its first
            // chunk so one turn is never split between the avatar and here
            // (unless the avatar drops mid-turn).
            let turnOutput: 'avatar' | 'local' | null = null;

            // 2. Setup Media Devices (Audio & Video)
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                const isNotSecure = !window.isSecureContext;
                const advice = isNotSecure
                    ? "This is likely because the page is being served over an insecure connection (HTTP). Most browsers require HTTPS for camera and microphone access.\n\nFOR DEVELOPERS: You can bypass this in Chrome/Edge by visiting: chrome://flags/#unsafely-treat-insecure-origin-as-secure and adding your IP/origin."
                    : "Please check your browser permissions and ensure you have a microphone/camera connected.";
                throw new Error(`Media devices access is not available. ${advice}`);
            }

            let stream: MediaStream;
            try {
                // Try to get both audio and video
                stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS, video: true });
            } catch (mediaErr) {
                console.warn("Failed to get both audio and video, trying audio only:", mediaErr);
                try {
                    // Fallback to audio only if video fails (e.g. no camera)
                    stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS });
                } catch {
                    throw new Error("Could not access microphone or camera. Please ensure permissions are granted.");
                }
            }
            streamRef.current = stream;

            // Bind video to video element (only if we have video tracks)
            if (stream.getVideoTracks().length > 0) {
                videoElement.srcObject = stream;
                videoElement.play();
            } else {
                console.log("No video track found, running in audio-only mode.");
            }

            let aiMessageId = Math.random().toString(36).substring(7);
            let userMessageId = Math.random().toString(36).substring(7);
            let currentAiText = "";
            let currentUserText = "";
            // Hangs up once the officer has stopped talking (no new audio for
            // a moment and the playback queue has drained), or after 15s.
            // Waits at least 3s in case the officer calls the tool before
            // speaking the decision.
            let ending = false;
            let timeUpSent = false;
            const endWhenQuiet = () => {
                if (ending) return;
                ending = true;
                const earliest = Date.now() + 3_000;
                const giveUpAt = Date.now() + 15_000;
                const check = () => {
                    if (sessionRef.current !== session) return;
                    const ctx = audioCtxRef.current;
                    const playing = (!!ctx && nextStartTimeRef.current > ctx.currentTime) || !!avatarRef.current?.busy;
                    const now = Date.now();
                    if (now < giveUpAt && (now < earliest || playing || now - lastAudioAtRef.current < 1500)) {
                        timersRef.current.push(window.setTimeout(check, 300));
                        return;
                    }
                    sessionTimesRef.current.endedBy = 'completed';
                    disconnect();
                };
                check();
            };

            const handleToolCall = (toolCall: LiveServerToolCall) => {
                const calls = toolCall.functionCalls ?? [];
                for (const call of calls) {
                    if (call.name !== "end_interview") continue;
                    const args = (call.args ?? {}) as Record<string, unknown>;
                    if (args.decision === "approved" || args.decision === "refused") {
                        officerDecisionRef.current = { decision: args.decision, reason: String(args.reason ?? "").slice(0, 300) };
                    }
                }
                try {
                    session.sendToolResponse({
                        functionResponses: calls.map((call) => ({ id: call.id, name: call.name, response: { output: "The applicant has left the window." } })),
                    });
                } catch (sendErr) {
                    console.warn("Failed to answer tool call:", sendErr);
                }
                if (calls.some((call) => call.name === "end_interview")) endWhenQuiet();
            };

            // 3. Connect to Gemini Live
            const session = await genAI.live.connect({
                model: "gemini-3.1-flash-live-preview",
                config: {
                    responseModalities: [Modality.AUDIO],
                    speechConfig: {
                        voiceConfig: { prebuiltVoiceConfig: { voiceName: sessionOfficer.voice } },
                    },
                    systemInstruction: { parts: [{ text: systemInstruction }] },
                    tools: [{ functionDeclarations: [END_INTERVIEW] }],
                    outputAudioTranscription: {},
                    inputAudioTranscription: {},
                },
                callbacks: {
                    onmessage: (message: LiveServerMessage) => {
                        if (message.toolCall) handleToolCall(message.toolCall);
                        if (message.serverContent?.modelTurn?.parts) {
                            const parts = message.serverContent.modelTurn.parts;
                            const audioPart = parts.find(p => p.inlineData?.mimeType?.startsWith('audio'));
                            if (audioPart?.inlineData?.data && audioCtxRef.current) {
                                lastAudioAtRef.current = Date.now();
                                const link = avatarRef.current;
                                if (turnOutput === null) turnOutput = link?.ready ? 'avatar' : 'local';
                                if (turnOutput === 'avatar' && link?.ready) {
                                    link.speak(audioPart.inlineData.data);
                                } else {
                                    turnOutput = 'local';
                                    playAudioChunk(audioCtxRef.current, audioPart.inlineData.data, nextStartTimeRef, audioSourcesRef);
                                }
                            }
                        }
                        if (message.serverContent?.interrupted) {
                            stopAllAudio();
                            avatarRef.current?.interrupt();
                            turnOutput = null;
                            nextStartTimeRef.current = audioCtxRef.current ? audioCtxRef.current.currentTime : 0;
                            // Mark current AI message as interrupted
                            setTranscripts(prev => {
                                const existingId = prev.findIndex(t => t.id === aiMessageId);
                                if (existingId >= 0) {
                                    const next = [...prev];
                                    const item = next[existingId];
                                    // Only add [interrupted] if it's not already there and there's text
                                    const text = item.text.endsWith("[interrupted]") ? item.text : (item.text ? item.text + " [interrupted]" : "...");
                                    if (item.text) logTurn(item.id, 'ai', text);
                                    next[existingId] = {
                                        ...item,
                                        text,
                                        isFinal: true,
                                        expiresAt: Date.now() + 5000
                                    };
                                    return next;
                                }
                                return prev;
                            });
                            aiMessageId = Math.random().toString(36).substring(7);
                            currentAiText = "";
                        }
                        if (message.serverContent?.turnComplete) {
                            if (turnOutput === 'avatar') avatarRef.current?.endTurn();
                            turnOutput = null;
                            setTranscripts(prev => {
                                const existingId = prev.findIndex(t => t.id === aiMessageId);
                                if (existingId >= 0) {
                                    const next = [...prev];
                                    next[existingId] = {
                                        ...next[existingId],
                                        isFinal: true,
                                        expiresAt: Date.now() + 5000
                                    };
                                    return next;
                                }
                                return prev;
                            });
                            // Fallback for when the officer decides without
                            // calling end_interview, or ignores the time-up cue.
                            if (soundsLikeDecision(currentAiText) || timeUpSent) endWhenQuiet();
                            aiMessageId = Math.random().toString(36).substring(7);
                            currentAiText = "";
                        }
                        if (message.serverContent?.inputTranscription) {
                            const tx = message.serverContent.inputTranscription;
                            if (tx.text) {
                                currentUserText = (currentUserText + " " + tx.text).trim();
                                logTurn(userMessageId, 'user', currentUserText);
                                setTranscripts(prev => {
                                    const existingId = prev.findIndex(t => t.id === userMessageId);
                                    if (existingId >= 0) {
                                        const next = [...prev];
                                        // Use accumulated text
                                        next[existingId] = {
                                            ...next[existingId],
                                            text: currentUserText,
                                            isFinal: !!tx.finished,
                                            expiresAt: tx.finished ? Date.now() + 5000 : undefined
                                        };
                                        return next;
                                    } else {
                                        return [...prev, {
                                            id: userMessageId,
                                            role: 'user',
                                            text: currentUserText,
                                            isFinal: !!tx.finished,
                                            timestamp: Date.now(),
                                            expiresAt: tx.finished ? Date.now() + 5000 : undefined
                                        }];
                                    }
                                });
                                if (tx.finished) {
                                    userMessageId = Math.random().toString(36).substring(7);
                                    currentUserText = "";
                                }
                            }
                        }
                        if (message.serverContent?.outputTranscription) {
                            const tx = message.serverContent.outputTranscription;
                            if (tx.text) {
                                // For output transcription, it might be incremental or partial.
                                // We accumulate it to get the full transcript for this turn.
                                currentAiText = (currentAiText + " " + tx.text).trim();
                                logTurn(aiMessageId, 'ai', currentAiText);
                                setTranscripts(prev => {
                                    const existingId = prev.findIndex(t => t.id === aiMessageId);
                                    if (existingId >= 0) {
                                        const next = [...prev];
                                        next[existingId] = {
                                            ...next[existingId],
                                            text: currentAiText,
                                            isFinal: !!tx.finished,
                                            expiresAt: tx.finished ? Date.now() + 5000 : undefined
                                        };
                                        return next;
                                    } else {
                                        return [...prev, {
                                            id: aiMessageId,
                                            role: 'ai',
                                            text: currentAiText,
                                            isFinal: !!tx.finished,
                                            timestamp: Date.now(),
                                            expiresAt: tx.finished ? Date.now() + 5000 : undefined
                                        }];
                                    }
                                });
                                if (tx.finished) {
                                    // We don't necessarily reset aiMessageId here because turnComplete will do it,
                                    // but if it's finished and turnComplete didn't fire yet, it's safer.
                                    // Actually, if we reset it here, then turnComplete might find nothing.
                                    // Let's keep it consistent with turnComplete.
                                }
                            }
                        }
                    },
                    // console.warn, not console.error, in these callbacks:
                    // Next.js dev surfaces every console.error as a full-screen
                    // overlay, and the user already sees these via setError.
                    onerror: (error) => {
                        console.warn("Gemini Live Error:", error?.message || error);
                    },
                    onclose: (e) => {
                        const wasIntentional = intentionalCloseRef.current;
                        intentionalCloseRef.current = false;

                        // A close we triggered ourselves (hanging up) doesn't
                        // come with a real CloseEvent — nothing to report.
                        if (!wasIntentional) {
                            sessionTimesRef.current.endedBy = 'dropped';
                            console.warn("Gemini Live socket closed:", { code: e?.code, reason: e?.reason, wasClean: e?.wasClean });
                            if (!e || e.code !== 1000) {
                                setError(e?.reason || `Connection closed unexpectedly${e?.code ? ` (code ${e.code})` : ""}.`);
                            }
                        }
                        disconnect();
                    }
                }
            });

            sessionRef.current = session;
            sessionTimesRef.current.startedAt = Date.now();
            setStatus("connected");

            // Officer is "speaking" while the playback queue runs ahead of the clock.
            let wasSpeaking = false;
            speakingIntervalRef.current = window.setInterval(() => {
                const ctx = audioCtxRef.current;
                const speaking = (!!ctx && nextStartTimeRef.current > ctx.currentTime + 0.05) || !!avatarRef.current?.speaking;
                if (speaking !== wasSpeaking) {
                    wasSpeaking = speaking;
                    setOfficerSpeaking(speaking);
                }
            }, 150);

            // Audio setup
            const sampleRate = audioCtxRef.current.sampleRate;
            const source = audioCtxRef.current.createMediaStreamSource(stream);
            const processor = audioCtxRef.current.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;
            source.connect(processor);
            processor.connect(audioCtxRef.current.destination);

            processor.onaudioprocess = (e) => {
                // sessionRef.current is cleared by disconnect() as soon as the
                // socket closes; the interval/processor callbacks can still be
                // mid-flight after that, so check the ref (not the closed-over
                // `session`) to avoid sending on an already-closed socket.
                if (sessionRef.current !== session) return;
                const inputData = e.inputBuffer.getChannelData(0);
                const base64 = pcmToBase64(inputData);
                try {
                    session.sendRealtimeInput({
                        // The mic is captured through audioCtx, so its samples are at
                        // the context's rate (24 kHz asked, browser may differ).
                        // Labelling them 16 kHz made the officer hear every answer
                        // slowed to two-thirds speed.
                        audio: { data: base64, mimeType: `audio/pcm;rate=${sampleRate}` },
                    });
                } catch (sendErr) {
                    console.warn("Failed to send audio chunk:", sendErr);
                }
            };

            // Video: one downscaled frame a second.
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");
            videoIntervalRef.current = window.setInterval(() => {
                if (sessionRef.current !== session) return;
                if (videoElement.readyState >= 2 && ctx && videoElement.videoWidth) {
                    const scale = Math.min(1, VIDEO_MAX_WIDTH / videoElement.videoWidth);
                    canvas.width = Math.round(videoElement.videoWidth * scale);
                    canvas.height = Math.round(videoElement.videoHeight * scale);
                    ctx.drawImage(videoElement, 0, 0, canvas.width, canvas.height);
                    const base64 = canvas.toDataURL("image/jpeg", 0.6).split(",")[1];
                    try {
                        session.sendRealtimeInput({
                            video: { data: base64, mimeType: "image/jpeg" }
                        });
                    } catch (sendErr) {
                        console.warn("Failed to send video frame:", sendErr);
                    }
                }
            }, VIDEO_FRAME_MS);

            // The officer speaks first, as at a real window: once their
            // face is up, or AVATAR_CONNECT_MS has passed without it.
            await avatarStart;
            if (sessionRef.current !== session) return;
            try {
                session.sendRealtimeInput({ text: OPENING_CUE });
            } catch (sendErr) {
                console.warn("Failed to send opening cue:", sendErr);
            }
            timersRef.current.push(
                window.setTimeout(() => {
                    if (sessionRef.current !== session) return;
                    timeUpSent = true;
                    try { session.sendRealtimeInput({ text: TIME_UP_CUE }); } catch { /* closed */ }
                }, TIME_UP_MS),
                window.setTimeout(() => {
                    if (sessionRef.current !== session) return;
                    sessionTimesRef.current.endedBy = 'completed';
                    disconnect();
                }, HARD_STOP_MS),
            );

        } catch (err) {
            console.warn("Failed to start live session:", err);
            setError((err instanceof Error && err.message) || "An unknown error occurred");
            disconnect();
        }
    }, []);

    const stopAllAudio = useCallback(() => {
        audioSourcesRef.current.forEach(source => {
            try {
                source.stop();
                source.disconnect();
            } catch (e) {
                // Ignore if already stopped
            }
        });
        audioSourcesRef.current = [];
    }, []);

    const disconnect = useCallback(() => {
        if (sessionTimesRef.current.startedAt && !sessionTimesRef.current.endedAt) {
            sessionTimesRef.current.endedAt = Date.now();
        }
        setStatus("disconnected");
        timersRef.current.forEach((t) => window.clearTimeout(t));
        timersRef.current = [];
        stopAllAudio();
        avatarRef.current?.close();
        avatarRef.current = null;
        setAvatarVideo(null);
        if (sessionRef.current) {
            intentionalCloseRef.current = true;
            sessionRef.current.close();
            sessionRef.current = null;
        }
        if (processorRef.current) {
            processorRef.current.disconnect();
            processorRef.current = null;
        }
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }
        if (audioCtxRef.current) {
            audioCtxRef.current.close().catch(() => {});
            audioCtxRef.current = null;
        }
        if (videoIntervalRef.current) {
            window.clearInterval(videoIntervalRef.current);
            videoIntervalRef.current = null;
        }
        if (speakingIntervalRef.current) {
            window.clearInterval(speakingIntervalRef.current);
            speakingIntervalRef.current = null;
        }
        setOfficerSpeaking(false);
    }, []);

    return {
        status,
        transcripts,
        error,
        connect,
        disconnect,
        setTranscripts,
        setError,
        getSessionRecord,
        officer,
        officerSpeaking,
        avatarVideo,
        userData,
        currentUser,
        destination,
        visaType,
        documents
    };
}

// Echo cancellation keeps the officer's voice from the speakers out of the
// mic, which otherwise reads as the applicant interrupting.
const AUDIO_CONSTRAINTS: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

// Helpers
function pcmToBase64(pcmData: Float32Array): string {
    const buffer = new ArrayBuffer(pcmData.length * 2);
    const view = new DataView(buffer);
    for (let i = 0; i < pcmData.length; i++) {
        let s = Math.max(-1, Math.min(1, pcmData[i]));
        s = s < 0 ? s * 0x8000 : s * 0x7FFF;
        view.setInt16(i * 2, s, true);
    }
    let binary = '';
    const bytes = new Uint8Array(buffer);
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

function playAudioChunk(
    audioCtx: AudioContext,
    base64Audio: string,
    nextStartTimeRef: React.MutableRefObject<number>,
    audioSourcesRef: React.MutableRefObject<AudioBufferSourceNode[]>
) {
    const binaryString = atob(base64Audio);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }

    const int16Array = new Int16Array(bytes.buffer);
    const float32Array = new Float32Array(int16Array.length);
    for (let i = 0; i < int16Array.length; i++) {
        float32Array[i] = int16Array[i] / 32768.0;
    }

    const audioBuffer = audioCtx.createBuffer(1, float32Array.length, 24000);
    audioBuffer.getChannelData(0).set(float32Array);

    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(audioCtx.destination);

    // Track the source so we can stop it if interrupted
    audioSourcesRef.current.push(source);
    source.onended = () => {
        audioSourcesRef.current = audioSourcesRef.current.filter(s => s !== source);
    };

    const currentTime = audioCtx.currentTime;
    if (nextStartTimeRef.current < currentTime) {
        nextStartTimeRef.current = currentTime + 0.05;
    }

    source.start(nextStartTimeRef.current);
    nextStartTimeRef.current += audioBuffer.duration;
}
