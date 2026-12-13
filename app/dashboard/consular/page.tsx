"use client";

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useState, useRef, useEffect } from "react";
import { Loader2, Mic, PhoneCall, Phone, Eye, EyeOff, User, BotMessageSquare, Globe, Sparkles } from "lucide-react";

import { getCountryByName, Country } from "@/components/countries";
import { SystemErrorModal } from "@/components/SystemErrorModal";
import {useLiveAPI} from "@/hooks/useLiveAPI";
import { checkpointInterview, saveInterviewSession } from "@/action/interviewSessions";
import { auth } from "@/firebase/client";
import { toast } from "sonner";
import { useDeviceCheck } from "@/hooks/useDeviceCheck";
import { createAmbience, type Ambience } from "@/lib/consularAmbience";
import { WaitingRoom } from "@/components/consular/WaitingRoom";
import { OfficerWindow } from "@/components/consular/OfficerWindow";
import { DecisionSlip, type InterviewResult } from "@/components/consular/DecisionSlip";
import "@/components/consular/consular-room.css";

const AMBIENCE_KEY = "consular.roomSound";

export default function App() {
    const videoRef = useRef<HTMLVideoElement>(null);
    const transcriptBoxRef = useRef<HTMLDivElement>(null);
    const [isCameraVisible, setIsCameraVisible] = useState(true);
    // True while the video element is actually showing camera frames.
    const [hasSelfVideo, setHasSelfVideo] = useState(false);
    const [selectedCountry, setSelectedCountry] = useState<Country | null>(null);
    const meterRef = useRef<HTMLDivElement>(null);
    const { status, linkState, reconnect, transcripts, error, connect, disconnect, setTranscripts, setError, destination, visaType, getSessionRecord, officer, officerSpeaking, getOfficerSpeech } = useLiveAPI();
    const [saveDelayed, setSaveDelayed] = useState(false);
    const deviceCheck = useDeviceCheck(videoRef, meterRef);
    // Queue number, the after-interview slip, and the optional room sound.
    const [ticket, setTicket] = useState("");
    const [result, setResult] = useState<InterviewResult | null>(null);
    const [ambienceOn, setAmbienceOn] = useState(false);
    const ambienceRef = useRef<Ambience | null>(null);

    // Set after mount: random values in render would mismatch the server HTML.
    useEffect(() => {
        setTicket(newTicket());
        setAmbienceOn(window.localStorage.getItem(AMBIENCE_KEY) === "on");
    }, []);
    const changeAmbience = (on: boolean) => {
        setAmbienceOn(on);
        window.localStorage.setItem(AMBIENCE_KEY, on ? "on" : "off");
    };

    // Chime when the officer calls the number; quieter room while they talk.
    useEffect(() => {
        if (officer) ambienceRef.current?.chime();
    }, [officer]);
    useEffect(() => {
        ambienceRef.current?.duck(officerSpeaking);
    }, [officerSpeaking]);
    const [isSecure, setIsSecure] = useState(true);
    const [elapsedSec, setElapsedSec] = useState(0);

    // Interview clock, shown while connected.
    useEffect(() => {
        if (status !== "connected") return;
        const startedAt = Date.now();
        setElapsedSec(0);
        const t = window.setInterval(() => setElapsedSec(Math.floor((Date.now() - startedAt) / 1000)), 1000);
        return () => window.clearInterval(t);
    }, [status]);
    const clock = `${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, "0")}`;
    const officerLabel = officer?.name ?? "Officer";

    // Update selectedCountry when destination changes
    useEffect(() => {
        if (destination) {
            const country = getCountryByName(destination);
            if (country) {
                setSelectedCountry(country);
            }
        }
    }, [destination]);

    // Handle disappearing transcripts (expiresAt)
    useEffect(() => {
        const interval = setInterval(() => {
            const now = Date.now();
            setTranscripts(prev => {
                const filtered = prev.filter(t => !t.expiresAt || t.expiresAt > now);
                if (filtered.length !== prev.length) return filtered;
                return prev;
            });
        }, 500); // More frequent check for disappearing
        return () => clearInterval(interval);
    }, [setTranscripts]);

    useEffect(() => {
        if (typeof window !== 'undefined') {
            setIsSecure(window.isSecureContext);
        }
    }, []);


    const handleStart = async () => {
        if (videoRef.current && selectedCountry) {
            // The interview opens its own camera and mic stream.
            deviceCheck.stop();
            setResult(null);
            setSaveDelayed(false);
            // Created inside the click so the browser lets it play.
            if (ambienceOn) ambienceRef.current = createAmbience();
            try {
                await connect(videoRef.current, selectedCountry);
            } catch (err) {
                const message = err instanceof Error ? err.message : "";
                if (message === "Insufficient tokens") {
                    toast.error("Insufficient tokens. Please top up to start a session.");
                } else {
                    toast.error(message || "Failed to start session");
                }
            }
        }
    };

    // Save the append-only log, independent of the short-lived captions.
    // Keep failed writes dirty so the next tick can catch up after an outage.
    useEffect(() => {
        if (status !== "connected") return;
        let cancelled = false;
        let pending = false;
        let lastSaved = "";
        let revision = 0;
        async function save() {
            if (cancelled || pending || !navigator.onLine) return;
            const { turns, checkpoint } = getSessionRecord();
            const user = auth.currentUser;
            if (!checkpoint || !turns.length || user?.uid !== checkpoint.uid) return;
            const latest = JSON.stringify(turns);
            if (latest === lastSaved) return;
            pending = true;
            try {
                const token = await user.getIdToken();
                if (cancelled) return;
                const saved = await checkpointInterview(token, {
                    mode: "consular", checkpoint, destination, visaType, transcript: turns,
                    consulate: selectedCountry?.consulateName,
                }, ++revision);
                if (saved) lastSaved = latest;
                if (!cancelled) setSaveDelayed(!saved);
            } catch {
                if (!cancelled) setSaveDelayed(true);
            } finally {
                pending = false;
            }
        }
        const timer = window.setInterval(save, 10_000);
        window.addEventListener("online", save);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
            window.removeEventListener("online", save);
        };
    }, [status, destination, visaType, selectedCountry, getSessionRecord]);

    // After hangup: score the full session server-side and save it to
    // interview history (action/interviewSessions.ts). Uses the hook's
    // append-only session record, not the on-screen captions, which expire.
    const saveSessionResults = async () => {
        const record = getSessionRecord();
        if (!auth.currentUser || record.turns.length === 0) return;

        const endedAt = record.endedAt ?? Date.now();
        setResult({
            endedBy: record.endedBy,
            officerDecision: record.officerDecision,
            durationSec: record.startedAt ? Math.max(0, Math.round((endedAt - record.startedAt) / 1000)) : 0,
            endedAt,
            scoring: "pending",
        });
        const finish = (patch: Partial<InterviewResult>) => setResult((r) => (r?.endedAt === endedAt ? { ...r, ...patch } : r));
        try {
            const idToken = await auth.currentUser.getIdToken();
            const saved = await saveInterviewSession(idToken, {
                mode: "consular",
                checkpoint: record.checkpoint,
                transcript: record.turns.map(({ role, text, timestamp }) => ({ role, text, timestamp })),
                destination: selectedCountry?.name || destination || "",
                visaType: visaType || "",
                consulate: selectedCountry?.consulateName || "",
                startedAt: record.startedAt ?? undefined,
                endedAt: record.endedAt ?? undefined,
                endedBy: record.endedBy,
                officerDecision: record.officerDecision,
            });

            if (!saved.success) {
                toast.error(saved.error);
                finish({ scoring: "failed" });
            } else if (saved.scoringStatus === "scored" && saved.feedback) {
                finish({ scoring: "scored", sessionId: saved.id, feedback: saved.feedback, transcript: record.turns });
            } else {
                finish({ scoring: saved.scoringStatus === "insufficient" ? "insufficient" : "saved" });
            }
        } catch (err) {
            console.warn("Failed to save interview session:", err);
            toast.error("Couldn't save this interview to your history.");
            finish({ scoring: "failed" });
        }
    };

    const handleStop = () => {
        disconnect();
    };

    // Back to the waiting room with a new number; the next session gets a new officer.
    const handleRetry = () => {
        setResult(null);
        setTicket(newTicket());
    };

    const phase: "waiting" | "live" | "result" = status !== "disconnected" ? "live" : result ? "result" : "waiting";
    // During the interview the applicant's camera fills the stage and the officer
    // sits in the corner, unless the self view is hidden or there is no camera.
    const selfViewFull = phase === "live" && hasSelfVideo && isCameraVisible;
    const consulate = selectedCountry?.consulateName ?? "Consulate";
    const paused = linkState === "reconnecting" || linkState === "offline" || linkState === "paused";
    const notice = linkState === "offline" ? "Offline. Keep this tab open. We’ll reconnect when you’re online."
        : linkState === "reconnecting" ? "Reconnecting to your interview… No additional tokens will be used."
        : linkState === "paused" ? "Connection paused. Retry before the session expires at 10 minutes."
        : linkState === "restored" ? "Reconnected. Continue from your last question."
        : linkState === "weak" ? "Connection unstable. Your interview may pause."
        : saveDelayed ? "Transcript save delayed. We’ll retry automatically." : "";

    // Save on the connected → disconnected transition rather than in
    // handleStop, so sessions that end server-side (network drop, session
    // token expiry) are scored and saved too, not just manual hangups.
    const prevStatusRef = useRef(status);
    useEffect(() => {
        const prev = prevStatusRef.current;
        prevStatusRef.current = status;
        if (prev !== "disconnected" && status === "disconnected") {
            ambienceRef.current?.stop();
            ambienceRef.current = null;
        }
        if (prev === "connected" && status === "disconnected") {
            saveSessionResults();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [status]);

    useEffect(() => {
        // Scroll only the transcript box. scrollIntoView would also scroll the
        // page, pushing the video up on every new line.
        const box = transcriptBoxRef.current;
        if (box) box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
    }, [transcripts]);

    // On large screens the page is exactly the viewport under the 72px navbar, so the
    // video and transcript share a fixed height and the transcript scrolls inside its box.
    return (
        <div className="cr-room flex min-w-0 flex-col bg-lp-page py-4 text-lp-fg" data-phase={phase}>
            <SystemErrorModal error={error} onClose={() => setError(null)} />

            <header className="cr-heading mx-auto mb-4 flex h-auto w-full max-w-[1600px] shrink-0 flex-wrap items-center justify-between gap-2 px-4 md:px-8">
                <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-lp-navy text-[#8FCDAF]">
                        <Globe className="h-5 w-5 animate-[spin_10s_linear_infinite]" />
                    </div>
                    <div>
                        <h1 className="font-display text-lg font-semibold tracking-[-0.04em] md:text-2xl">Consular AI</h1>
                        <p className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-azure">Next-Gen Visa Preparation</p>
                    </div>
                </div>

                {(!isSecure && !error) && (
                    <div className="mx-4 max-w-xl flex-1 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-800 animate-in fade-in zoom-in duration-300 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200">
                        <p className="mb-1 font-display text-[10px] font-semibold uppercase tracking-[0.16em]">Security Warning</p>
                        <p>You are using an insecure connection. Camera and microphone access will likely be blocked by your browser.</p>
                    </div>
                )}


                <div className="flex shrink-0 items-center gap-2 sm:gap-4">
                    {status === 'connected' ? (
                        <span className="flex items-center gap-2 rounded-full bg-lp-navy px-3.5 py-1.5 font-display text-[10px] font-medium uppercase tracking-[0.16em] text-white sm:text-[11px]">
                <span className="h-2 w-2 rounded-full bg-[#8FCDAF] animate-pulse" />
                <span>{paused ? "Paused" : "Live"}</span>
              </span>
                    ) : status === 'connecting' ? (
                        <span className="flex items-center gap-2 rounded-full border border-lp-line bg-lp-card px-3.5 py-1.5 font-display text-[10px] font-medium uppercase tracking-[0.16em] text-lp-fg sm:text-[11px]">
                <Loader2 className="h-4 w-4 animate-spin text-lp-azure" />
                <span className="hidden xs:inline">Connecting...</span>
                <span className="xs:hidden">Wait...</span>
              </span>
                    ) : (
                        <span className="flex items-center gap-2 rounded-full border border-lp-line bg-lp-card px-3.5 py-1.5 font-display text-[10px] font-medium uppercase tracking-[0.16em] text-lp-muted sm:text-[11px]">
                <span className="h-2 w-2 rounded-full bg-lp-fg/25" />
                <span className="hidden xs:inline">Ready to Practice</span>
                <span className="xs:hidden">Ready</span>
              </span>
                    )}
                </div>
            </header>

            <main className="cr-layout mx-auto grid w-full max-w-[1600px] gap-4 px-3 pb-4 sm:px-5">

                {/* Left Col - Video and Controls */}
                <section className="cr-session flex min-w-0 flex-col gap-3">
                    <div className={`cr-stage relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[2rem] bg-lp-navy text-white transition-colors duration-700 lp-shadow ${status === 'connected' ? 'ring-2 ring-[#5DBF95]/60' : ''}`}>
                        <div className="lp-grid-dots pointer-events-none absolute inset-0 opacity-[0.12]" aria-hidden="true" />

                        {phase === "live" && (
                            <OfficerWindow paused={paused} officer={officer} speaking={officerSpeaking} consulate={consulate} ticket={ticket} clock={clock} getSpeech={getOfficerSpeech} compact={selfViewFull} />
                        )}

                        {/* One video element throughout: the waiting-room preview fills the
                            stage, and during the interview the self view fills it too, with
                            the officer in the corner (officer full-stage if it is hidden). The
                            hook captures the frames it sends from this element; CSS
                            mirroring doesn't affect them. */}
                        <video
                            ref={videoRef}
                            className={
                                phase === "live"
                                    ? `absolute inset-0 z-10 h-full w-full -scale-x-100 object-cover transition-opacity duration-500 ${selfViewFull ? 'opacity-100' : 'pointer-events-none opacity-0'}`
                                    : `absolute inset-0 h-full w-full -scale-x-100 object-cover transition-opacity duration-700 ${phase === "waiting" && deviceCheck.camera === "ok" ? 'opacity-100' : 'opacity-0'}`
                            }
                            muted
                            playsInline
                            onPlaying={() => setHasSelfVideo(true)}
                            onEmptied={() => setHasSelfVideo(false)}
                        />
                        {phase === "waiting" && deviceCheck.camera === "ok" && (
                            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-lp-navy/80 via-transparent to-lp-navy/40" aria-hidden="true" />
                        )}

                        {phase === "waiting" && (
                            <WaitingRoom
                                ticket={ticket}
                                consulate={consulate}
                                camera={deviceCheck.camera}
                                mic={deviceCheck.mic}
                                heard={deviceCheck.heard}
                                meterRef={meterRef}
                                onCheck={deviceCheck.start}
                                ambience={ambienceOn}
                                onAmbienceChange={changeAmbience}
                            />
                        )}

                        {phase === "live" && (
                            <div className="pointer-events-none absolute left-4 right-4 top-4 z-20 flex items-start justify-between sm:left-6 sm:right-6">
                                <div className="flex items-center gap-2 rounded-full border border-white/15 bg-lp-navy/70 px-3 py-1 font-display text-[9px] font-medium uppercase tracking-[0.14em] text-white/80 backdrop-blur sm:text-[10px]">
                                    {paused ? <><Loader2 className="size-3 animate-spin" /> Paused</> : <><Mic className="h-3 w-3 animate-pulse text-red-400" /> Recording</>}
                                </div>
                                <button
                                    onClick={() => setIsCameraVisible(!isCameraVisible)}
                                    className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-lp-navy/70 text-white/80 backdrop-blur transition-colors hover:bg-lp-navy hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8FCDAF]"
                                    title={isCameraVisible ? "Hide Self View" : "Show Self View"}
                                    aria-label={isCameraVisible ? "Hide Self View" : "Show Self View"}
                                >
                                    {isCameraVisible ? <Eye className="h-5 w-5" /> : <EyeOff className="h-5 w-5" />}
                                </button>
                            </div>
                        )}

                        {phase === "live" && notice && (
                            <div role="status" className="absolute inset-x-3 top-16 z-40 mx-auto max-w-sm rounded-2xl border border-white/20 bg-lp-navy/95 p-3 text-center text-sm text-white shadow-lg">
                                <p>{notice}</p>
                                {linkState === "paused" && (
                                    <button type="button" onClick={reconnect} className="mt-2 min-h-11 rounded-full bg-white px-5 font-semibold text-lp-navy">
                                        Reconnect without charge
                                    </button>
                                )}
                            </div>
                        )}

                        {phase === "result" && result && (
                            <DecisionSlip
                                result={result}
                                officer={officer}
                                countryName={selectedCountry?.name ?? destination}
                                consulate={consulate}
                                ticket={ticket}
                                onRetry={handleRetry}
                                onSaveAgain={saveSessionResults}
                            />
                        )}
                    </div>

                    <div className="cr-controls flex shrink-0 items-center justify-center empty:hidden">
                        {phase === 'result' ? null : status === 'disconnected' ? (
                            <button
                                onClick={handleStart}
                                disabled={!selectedCountry}
                                className="group flex h-14 items-center gap-3 rounded-full bg-lp-navy pl-2 pr-8 text-sm font-semibold text-white transition-[background-color,box-shadow,transform] hover:bg-lp-navy-2 hover:shadow-[0_16px_40px_-12px_rgba(8,32,26,0.55)] motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lp-azure focus-visible:ring-offset-2 focus-visible:ring-offset-lp-page sm:h-16 sm:text-base disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-[#8FCDAF] sm:h-12 sm:w-12">
                                    <PhoneCall className="h-4 w-4 sm:h-5 sm:w-5" />
                                </span>
                                Step up to the window
                            </button>
                        ) : (
                            <button
                                onClick={handleStop}
                                className="group flex h-14 items-center gap-3 rounded-full bg-red-600 pl-2 pr-8 text-sm font-semibold text-white transition-[background-color,transform] hover:bg-red-700 motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 focus-visible:ring-offset-lp-page sm:h-16 sm:text-base"
                            >
                                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 sm:h-12 sm:w-12">
                                    <Phone className="h-4 w-4 rotate-[135deg] sm:h-5 sm:w-5" />
                                </span>
                                Leave the window
                            </button>
                        )}
                    </div>
                </section>

                {/* Right Col - Info and Status */}
                <section className="cr-details flex min-w-0 flex-col gap-4">

                    <div className="cr-info shrink-0 p-5 rounded-[1.5rem] border border-lp-line bg-lp-card text-lp-fg lp-shadow">
                        <div className="mb-5 flex items-center justify-between">
                            <h3 className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">Destination</h3>
                        </div>

                        {selectedCountry && (
                            <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-lp-line bg-lp-card-2 p-4 animate-in fade-in slide-in-from-top-2 duration-300">
                                <div className="flex items-center gap-3">
                                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-lp-sky">
                                        <Globe className="h-4 w-4 text-lp-azure" />
                                    </div>
                                    <div>
                                        <p className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">Target Country</p>
                                        <p className="font-display text-sm font-semibold">{selectedCountry.name}</p>
                                    </div>
                                </div>
                                <div className="h-px w-full bg-lp-line"></div>
                                <div className="flex items-center justify-between gap-3">
                                    <span className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">Consulate</span>
                                    <span className="text-right text-xs font-semibold text-lp-azure">{selectedCountry.consulateName}</span>
                                </div>
                                <div className="flex items-center justify-between gap-3">
                                    <span className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">Interview Policy</span>
                                    <span className={`font-display text-[10px] font-semibold uppercase tracking-[0.14em] ${selectedCountry.requiresInterview ? 'text-amber-700 dark:text-amber-300' : 'text-lp-azure'}`}>
                                        {selectedCountry.requiresInterview ? 'In-Person Required' : 'No Interview Needed'}
                                    </span>
                                </div>
                            </div>
                        )}

                        <h3 className="mb-4 font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">Instructions</h3>
                        <ol className="space-y-2.5 text-sm text-lp-fg/85">
                            {[
                                "The officer speaks first and has your profile on screen. Answer naturally and keep to the facts in it.",
                                "Like a real window interview it takes a few minutes. The officer ends it when they've decided.",
                                "The officer reads both your answers and your expressions, so keep your face well lit and in view.",
                            ].map((tip, i) => (
                                <li key={tip} className="flex items-start gap-3 rounded-xl border border-lp-line bg-lp-card-2 p-3">
                                    <span className="mt-0.5 font-display text-[10px] font-semibold text-lp-azure">0{i + 1}</span>
                                    <span className="leading-snug">{tip}</span>
                                </li>
                            ))}
                        </ol>
                    </div>

                    <div className="cr-info min-h-[160px] shrink-0 flex-col justify-center p-5 rounded-[1.5rem] border border-lp-line bg-lp-card text-lp-fg lp-shadow">
                        <div className="mb-4 flex items-center justify-between">
                            <h3 className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">Live Intelligence</h3>
                            <Sparkles className="h-3.5 w-3.5 text-lp-azure" />
                        </div>
                        <div className="flex flex-1 items-center justify-center p-4">
                            {status === 'disconnected' ? (
                                <div className="space-y-1.5 text-center">
                                    <p className="text-sm text-lp-muted">
                                        Agent is ready to analyze your performance.
                                    </p>
                                    <p className="font-display text-[10px] uppercase tracking-[0.14em] text-lp-muted/60">facial cues • tone • content quality</p>
                                </div>
                            ) : (
                                <div className="flex w-full flex-col items-center gap-5 text-center">
                                    <div className="flex h-8 w-full items-end justify-around gap-1">
                                        {[...Array(12)].map((_, i) => (
                                            <div
                                                key={i}
                                                className="w-1 rounded-full bg-lp-azure/50 animate-pulse"
                                                style={{
                                                    height: `${20 + Math.random() * 80}%`,
                                                    animationDelay: `${i * 100}ms`
                                                }}
                                            ></div>
                                        ))}
                                    </div>
                                    <div>
                                        <p className="mb-1 font-display text-sm font-semibold uppercase tracking-[0.12em] text-lp-azure">Analyzing Responses</p>
                                        <p className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">Multimodal Processing Active</p>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Transcript Block */}
                    <div className="cr-log flex min-h-[280px] flex-col overflow-hidden p-4 sm:p-5 rounded-[1.5rem] border border-lp-line bg-lp-card text-lp-fg lp-shadow">
                        <div className="mb-4 flex shrink-0 items-center justify-between">
                            <h3 className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-lp-muted">Session Log</h3>
                            <div className="flex items-center gap-2">
                                <div className="h-1.5 w-1.5 rounded-full bg-lp-azure animate-pulse"></div>
                                <span className="font-display text-[10px] uppercase tracking-[0.14em] text-lp-azure">{paused ? "Paused" : phase === "live" ? "Live recording" : "Transcript"}</span>
                            </div>
                        </div>

                        <div ref={transcriptBoxRef} className="custom-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto pr-2">
                            {transcripts.length === 0 ? (
                                <div className="flex h-full flex-col items-center justify-center text-lp-muted">
                                    <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-lp-sky text-lp-azure">
                                        <BotMessageSquare className="h-5 w-5" />
                                    </span>
                                    <p className="max-w-[220px] text-center text-xs">Transcript will appear here once the interview starts.</p>
                                </div>
                            ) : (
                                transcripts.map((t) => (
                                    <div key={t.id} className={`flex flex-col gap-1 ${t.role === 'user' ? 'items-end' : 'items-start'} animate-in fade-in slide-in-from-bottom-2 duration-500`}>
                                        <div className="flex items-center gap-1.5 font-display text-[10px] font-medium uppercase tracking-[0.16em] text-lp-muted">
                                            {t.role === 'user' ? (
                                                <><span>You</span> <User className="h-3 w-3" /></>
                                            ) : (
                                                <><BotMessageSquare className="h-3 w-3 text-lp-azure" /> <span className="text-lp-azure">{officerLabel}</span></>
                                            )}
                                        </div>
                                        <div className={`max-w-[95%] [overflow-wrap:anywhere] rounded-2xl px-4 py-3 text-sm leading-relaxed transition-all duration-300 sm:max-w-[92%] ${
                                            t.role === 'user'
                                                ? 'rounded-tr-md bg-lp-navy text-white'
                                                : 'rounded-tl-md border border-lp-line bg-lp-card-2 text-lp-fg'
                                        }`}>
                                            {t.text}
                                            {!t.isFinal && (
                                                <span className="ml-2 inline-flex items-center gap-1">
                                                    <span className="h-1 w-1 rounded-full bg-current opacity-70 animate-[bounce_1s_infinite_0ms]"></span>
                                                    <span className="h-1 w-1 rounded-full bg-current opacity-70 animate-[bounce_1s_infinite_200ms]"></span>
                                                    <span className="h-1 w-1 rounded-full bg-current opacity-70 animate-[bounce_1s_infinite_400ms]"></span>
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>

                </section>
            </main>
        </div>
    );
}

function newTicket() {
    return `${"ABCDEFGH"[Math.floor(Math.random() * 8)]}-${100 + Math.floor(Math.random() * 900)}`;
}
