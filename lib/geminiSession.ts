import { auth } from "@/firebase/client";
import { OFFICER_VOICES, type Officer } from "@/lib/consularInterview";
import type { AvatarConnection } from "@/lib/liveAvatarClient";

export type GeminiSessionPurpose = "consular_interview" | "interview_dash" | "assistant_voice";

// Exchanges the current user's Firebase ID token for a short-lived Gemini
// Live API ephemeral token, minted server-side so the real API key never
// reaches the browser. See app/api/gemini/session/route.ts.
export async function mintGeminiSessionToken(purpose: GeminiSessionPurpose): Promise<string> {
    return (await mintGeminiSession(purpose)).token;
}

// Same as mintGeminiSessionToken, plus the server-built system instruction
// for purposes that have one (assistant_voice: Elora with the user's profile).
// `video` asks for the video officer (consular_interview, paid plans only,
// charged at TOKEN_COSTS.CONSULAR_VIDEO_INTERVIEW).
export async function mintGeminiSession(
    purpose: GeminiSessionPurpose,
    options: { video?: boolean } = {},
): Promise<{ token: string; systemInstruction?: string; officer?: Officer; avatar?: AvatarConnection; videoRefunded: number }> {
    if (!auth.currentUser) {
        throw new Error("You must be logged in to start a session.");
    }

    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch("/api/gemini/session", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ purpose, video: options.video === true }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) {
        throw new Error(data.error || "Failed to start session");
    }

    return {
        token: data.token as string,
        systemInstruction: typeof data.systemInstruction === "string" ? data.systemInstruction : undefined,
        officer: isOfficer(data.officer) ? data.officer : undefined,
        avatar: isAvatarConnection(data.avatar) ? data.avatar : undefined,
        videoRefunded: typeof data.videoRefunded === "number" ? data.videoRefunded : 0,
    };
}

export type VideoOfficerStatus = "available" | "upgrade" | "off";

/** Whether the waiting room should offer the video officer, and its price. */
export async function getVideoOfficerStatus(): Promise<{ status: VideoOfficerStatus; cost: number }> {
    if (!auth.currentUser) return { status: "off", cost: 0 };
    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch("/api/gemini/session", { headers: { Authorization: `Bearer ${idToken}` } });
    const data = await res.json().catch(() => ({}));
    const status: VideoOfficerStatus = data.videoOfficer === "available" || data.videoOfficer === "upgrade" ? data.videoOfficer : "off";
    return { status, cost: typeof data.videoCost === "number" ? data.videoCost : 0 };
}

function isOfficer(v: unknown): v is Officer {
    const o = v as Officer | null;
    return !!o && typeof o.name === "string" && (OFFICER_VOICES as readonly string[]).includes(o.voice) && Number.isInteger(o.window);
}

function isAvatarConnection(v: unknown): v is AvatarConnection {
    const a = v as AvatarConnection | null;
    return !!a && typeof a.sessionToken === "string" && typeof a.livekitUrl === "string"
        && typeof a.livekitToken === "string" && typeof a.wsUrl === "string" && a.wsUrl.startsWith("wss://");
}
