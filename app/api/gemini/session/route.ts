import { GoogleGenAI } from "@google/genai";
import { NextRequest, NextResponse } from "next/server";
import { auth, db } from "@/firebase/admin";
import { TOKEN_COSTS } from "@/lib/subscriptions";
import { checkRateLimit } from "@/lib/ratelimit";
import { deductTokensAdmin, refundTokensAdmin } from "@/lib/tokensAdmin";
import { buildEloraInstruction } from "@/lib/eloraContext";
import { PREMIUM_PLAN_IDS, hasPremiumAccess } from "@/lib/billing/plans";
import { getCountryByName } from "@/components/countries";
import { getRequiredDocuments } from "@/utils/documentConfig";
import { getApprovedQuestions } from "@/lib/interviewQuestions";
import { buildApplicationFile, buildConsularInstruction, pickOfficer, type ApplicantRecord, type Officer, type OfficerVoice } from "@/lib/consularInterview";
import { avatarConfigured, chooseAvatar, startAvatarSession, stopAvatarSession, type AvatarChoice, type AvatarConnection } from "@/lib/liveAvatar";

// Every purpose the client can request maps to a fixed model + policy here.
// The client only ever sends `purpose` — never a model or a charge flag —
// so none of the security-relevant decisions (what gets charged, what plan
// is required) can be influenced by the caller.
const PURPOSES = {
    consular_interview: {
        model: "gemini-3.1-flash-live-preview",
        chargeUpfront: TOKEN_COSTS.MOCK_INTERVIEW,
        requiredPlan: null as string[] | null,
    },
    interview_dash: {
        // Charged at mint time: deducting when the session ends (as the
        // client used to) let a user close the tab mid-interview and never
        // pay. A failed mint refunds below.
        model: "gemini-2.5-flash-native-audio-preview-12-2025",
        chargeUpfront: TOKEN_COSTS.MOCK_INTERVIEW,
        requiredPlan: null as string[] | null,
    },
    assistant_voice: {
        model: "gemini-2.5-flash-native-audio-preview-12-2025",
        chargeUpfront: 0,
        requiredPlan: [...PREMIUM_PLAN_IDS] as string[] | null,
    },
} as const;

type Purpose = keyof typeof PURPOSES;

// The consular officer's persona and prompt, built from the applicant's saved
// profile (lib/consularInterview.ts). Throws a user-facing message when the
// profile can't support an interview, before anything is charged.
async function prepareConsularInterview(userData: FirebaseFirestore.DocumentData | undefined, voice?: OfficerVoice) {
    const onboarding = (userData?.onboarding ?? {}) as Record<string, unknown>;
    const destination = typeof onboarding.destination === "string" ? onboarding.destination : "";
    const country = getCountryByName(destination);
    if (!country) throw new Error("Set your destination country on your profile to start an interview.");
    if (!country.requiresInterview) {
        throw new Error(`${country.name} does not require an interview for your visa category.`);
    }
    const visaType = typeof onboarding.visaType === "string" ? onboarding.visaType : "";

    const required = getRequiredDocuments(visaType);
    const uploaded = (userData?.documents ?? {}) as Record<string, unknown>;
    const applicationFile = buildApplicationFile(userData as ApplicantRecord, {
        onFile: required.filter((d) => uploaded[d.key]).map((d) => d.title),
        missing: required.filter((d) => !uploaded[d.key]).map((d) => d.title),
    });

    // Optional: the interview runs without the question bank if it fails.
    const reportedQuestions = await getApprovedQuestions(country.name, visaType).catch(() => [] as string[]);

    const officer = pickOfficer(Math.random, voice);
    return {
        officer,
        systemInstruction: buildConsularInstruction({ country, visaType, officer, applicationFile, reportedQuestions }),
    };
}

/** Whether the waiting room can offer the video officer to this user. */
type VideoOfficerStatus = "available" | "upgrade" | "off";

/** The caller's uid, or the 401 response to send. */
async function authenticate(req: NextRequest): Promise<string | NextResponse> {
    const match = (req.headers.get("authorization") || "").match(/^Bearer (.+)$/);
    if (!match) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
        return (await auth.verifyIdToken(match[1])).uid;
    } catch {
        return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    }
}

// Read by the waiting room to show (or hide) the video officer option. The
// POST below checks the same things again; this is display only.
export async function GET(req: NextRequest) {
    const uid = await authenticate(req);
    if (typeof uid !== "string") return uid;
    let videoOfficer: VideoOfficerStatus = "off";
    if (avatarConfigured()) {
        const planId = (await db.collection("users").doc(uid).get()).data()?.planId;
        videoOfficer = hasPremiumAccess(planId) ? "available" : "upgrade";
    }
    return NextResponse.json({ videoOfficer, videoCost: TOKEN_COSTS.CONSULAR_VIDEO_INTERVIEW });
}

export async function POST(req: NextRequest) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        return NextResponse.json({ error: "Missing GEMINI_API_KEY" }, { status: 500 });
    }

    const uid = await authenticate(req);
    if (typeof uid !== "string") return uid;

    const rateLimit = await checkRateLimit("geminiSession", uid);
    if (!rateLimit.success) {
        return NextResponse.json({ error: "Too many session requests. Please slow down." }, { status: 429 });
    }

    const body = await req.json().catch(() => ({}));
    const purpose = body?.purpose as Purpose | undefined;
    const policy = purpose ? PURPOSES[purpose] : undefined;
    if (!policy) {
        return NextResponse.json({ error: "Invalid purpose" }, { status: 400 });
    }

    let userData: FirebaseFirestore.DocumentData | undefined;
    if (policy.requiredPlan || purpose === "consular_interview") {
        userData = (await db.collection("users").doc(uid).get()).data();
    }
    if (policy.requiredPlan) {
        const planId = userData?.planId;
        if (!planId || !policy.requiredPlan.includes(planId)) {
            return NextResponse.json(
                { error: "Upgrade to Pro to use the AI Assistant" },
                { status: 403 },
            );
        }
    }

    let consular: { officer: Officer; systemInstruction: string } | undefined;
    // The officer's video face (lib/liveAvatar.ts): only when the applicant
    // chose it in the waiting room, only on a paid plan, and charged at
    // CONSULAR_VIDEO_INTERVIEW instead of MOCK_INTERVIEW. Avatar minutes are
    // a real cost per interview, so free plans get the drawn officer.
    let avatarChoice: AvatarChoice | null = null;
    let charge: number = policy.chargeUpfront;
    if (purpose === "consular_interview") {
        if (body?.video === true) {
            if (!hasPremiumAccess(userData?.planId)) {
                return NextResponse.json({ error: "Upgrade to Pro to interview with the video officer." }, { status: 403 });
            }
            avatarChoice = chooseAvatar();
            if (!avatarChoice) {
                return NextResponse.json({ error: "The video officer isn't available right now. Try the voice interview." }, { status: 503 });
            }
            charge = TOKEN_COSTS.CONSULAR_VIDEO_INTERVIEW;
        }
        try {
            consular = await prepareConsularInterview(userData, avatarChoice?.voice);
        } catch (err) {
            return NextResponse.json({ error: err instanceof Error ? err.message : "Could not prepare the interview" }, { status: 400 });
        }
    }

    if (charge > 0) {
        try {
            await deductTokensAdmin(uid, charge);
        } catch (err) {
            return NextResponse.json(
                { error: (err instanceof Error && err.message) || "Unable to deduct tokens" },
                { status: 402 },
            );
        }
    }

    // Started alongside the Gemini token, after the charge, so avatar minutes
    // are only ever spent on a paid interview. A failure just means no avatar.
    const avatarPromise: Promise<AvatarConnection | null> = avatarChoice
        ? startAvatarSession(avatarChoice).catch((err) => {
            console.warn("LiveAvatar session failed to start:", err);
            return null;
        })
        : Promise.resolve(null);

    try {
        const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1alpha" } });
        const authToken = await ai.authTokens.create({
            config: {
                uses: 1,
                expireTime: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
                newSessionExpireTime: new Date(Date.now() + 2 * 60 * 1000).toISOString(),
                // Deliberately NOT setting liveConnectConstraints here: locking
                // the token to a model breaks gemini-3.1-flash-live-preview
                // specifically — confirmed by direct testing, the same token
                // config connects fine unlocked but closes with 1011 "Internal
                // error encountered" as soon as a model constraint is added.
                // Google's docs say model-locking should work, so this looks
                // like a bug in this preview model's handling of it rather
                // than a documented limitation — worth revisiting later.
                // The token is still single-use, ~2min-to-connect, tied to an
                // authenticated + rate-limited + already-charged request, so
                // an unlocked token's residual risk (connecting to a different
                // Live model within that one use) is minor.
            },
        });

        if (!authToken.name) throw new Error("No token returned");

        // The voice assistant gets the same server-built, profile-aware
        // instruction as text chat; the interview purposes set their own.
        // The consular officer's comes from prepareConsularInterview above.
        const systemInstruction = purpose === "assistant_voice"
            ? await buildEloraInstruction(uid, "voice", userData)
            : consular?.systemInstruction;

        const avatar = await avatarPromise;
        // Paid for video but the avatar didn't start: the interview goes ahead
        // with the drawn officer, so give back the video surcharge.
        let videoRefunded = 0;
        if (avatarChoice && !avatar && charge > policy.chargeUpfront) {
            videoRefunded = charge - policy.chargeUpfront;
            await refundTokensAdmin(uid, videoRefunded).catch((err) => {
                videoRefunded = 0;
                console.error("Video surcharge refund failed:", err);
            });
        }
        return NextResponse.json({ token: authToken.name, systemInstruction, officer: consular?.officer, avatar, videoRefunded });
    } catch (err) {
        const avatar = await avatarPromise;
        if (avatar) await stopAvatarSession(avatar.sessionId);
        if (charge > 0) {
            await refundTokensAdmin(uid, charge).catch(() => {});
        }
        console.error("Ephemeral Gemini token mint error:", err);
        return NextResponse.json({ error: "Failed to start session" }, { status: 500 });
    }
}
