"use client";

import Link from "next/link";
import { Camera, Check, Loader2, Lock, Mic, Volume2, VolumeX, X } from "lucide-react";
import type { CheckState } from "@/hooks/useDeviceCheck";
import type { VideoOfficerStatus } from "@/lib/geminiSession";

interface WaitingRoomProps {
    ticket: string;
    consulate: string;
    camera: CheckState;
    mic: CheckState;
    heard: boolean;
    meterRef: React.RefObject<HTMLDivElement | null>;
    onCheck: () => void;
    ambience: boolean;
    onAmbienceChange: (on: boolean) => void;
    /** Whether the video officer can be offered; null while loading. */
    videoStatus: VideoOfficerStatus | null;
    voiceCost: number;
    videoCost: number;
    video: boolean;
    onVideoChange: (on: boolean) => void;
}

const segment = "flex flex-1 flex-col items-center rounded-full px-4 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8FCDAF]";

/** Voice (drawn officer) or video officer, with what each costs. */
function OfficerChoice({ status, voiceCost, videoCost, video, onChange }: { status: VideoOfficerStatus; voiceCost: number; videoCost: number; video: boolean; onChange: (on: boolean) => void }) {
    return (
        <div role="radiogroup" aria-label="Interview type" className="mx-auto flex w-full max-w-sm gap-1 rounded-full border border-white/15 bg-lp-navy/75 p-1 text-white backdrop-blur">
            <button type="button" role="radio" aria-checked={!video} onClick={() => onChange(false)} className={`${segment} ${!video ? "bg-white/15" : "text-white/70 hover:bg-white/10"}`}>
                <span className="font-semibold">Voice officer</span>
                <span className="text-[10px] text-white/60">{voiceCost} tokens</span>
            </button>
            {status === "available" ? (
                <button type="button" role="radio" aria-checked={video} onClick={() => onChange(true)} className={`${segment} ${video ? "bg-white/15" : "text-white/70 hover:bg-white/10"}`}>
                    <span className="font-semibold">Video officer</span>
                    <span className="text-[10px] text-white/60">{videoCost} tokens</span>
                </button>
            ) : (
                <Link href="/dashboard/subscription" title="The video officer is included with Pro, Full and Family plans." className={`${segment} text-white/60 hover:bg-white/10`}>
                    <span className="flex items-center gap-1 font-semibold"><Lock className="h-3 w-3" /> Video officer</span>
                    <span className="text-[10px] text-white/60">Upgrade to Pro</span>
                </Link>
            )}
        </div>
    );
}

function StatusIcon({ state, okWhen = true }: { state: CheckState; okWhen?: boolean }) {
    if (state === "checking") return <Loader2 className="h-3.5 w-3.5 animate-spin text-white/70" />;
    if (state === "failed") return <X className="h-3.5 w-3.5 text-red-300" />;
    if (state === "ok" && okWhen) return <Check className="h-3.5 w-3.5 text-[#8FCDAF]" />;
    return <span className="h-2 w-2 rounded-full bg-white/30" />;
}

/**
 * Overlay on the self-preview before the interview: queue ticket, a free
 * camera and mic check (nothing is charged until the applicant steps up),
 * and the optional room sound.
 */
export function WaitingRoom({ ticket, consulate, camera, mic, heard, meterRef, onCheck, ambience, onAmbienceChange, videoStatus, voiceCost, videoCost, video, onVideoChange }: WaitingRoomProps) {
    const checked = camera !== "idle" || mic !== "idle";
    return (
        <div className="absolute inset-0 flex flex-col justify-between p-4 sm:p-6">
            <div className="flex items-start justify-between gap-3">
                <div className="rounded-2xl border border-white/15 bg-lp-navy/75 px-4 py-3 backdrop-blur">
                    <p className="font-display text-[10px] font-medium uppercase tracking-[0.18em] text-white/60">Waiting room · Your number</p>
                    <p className="font-display text-3xl font-semibold tabular-nums tracking-[-0.02em] text-white">{ticket || "…"}</p>
                    <p className="mt-0.5 max-w-[240px] truncate text-[11px] text-white/55">{consulate}</p>
                </div>
            </div>

            {!checked && (
                <div className="flex flex-col items-center text-center text-white">
                    <p className="font-display text-sm font-medium uppercase tracking-[0.18em] text-white/80">Before you&apos;re called</p>
                    <p className="mt-2 max-w-xs text-xs text-white/55">Check your camera and microphone. This is free; tokens are only used when you step up to the window.</p>
                    <button
                        type="button"
                        onClick={onCheck}
                        className="mt-4 rounded-full border border-white/20 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8FCDAF]"
                    >
                        Check camera and mic
                    </button>
                </div>
            )}

            <div className="flex flex-col gap-2">
            {videoStatus && videoStatus !== "off" && (
                <OfficerChoice status={videoStatus} voiceCost={voiceCost} videoCost={videoCost} video={video} onChange={onVideoChange} />
            )}
            <div className="grid gap-2 rounded-2xl border border-white/15 bg-lp-navy/75 p-3 text-white backdrop-blur sm:grid-cols-[1fr_1.4fr_auto] sm:items-center sm:gap-4 sm:p-4">
                <div className="flex items-center gap-2 text-xs">
                    <Camera className="h-4 w-4 text-white/60" />
                    <span className="flex-1">{camera === "failed" ? "No camera: audio only" : "Camera"}</span>
                    <StatusIcon state={camera} />
                </div>
                <div className="flex items-center gap-2 text-xs">
                    <Mic className="h-4 w-4 text-white/60" />
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                            <span>{mic === "failed" ? "Microphone blocked" : mic === "ok" ? (heard ? "We can hear you" : "Say something…") : "Microphone"}</span>
                            <StatusIcon state={mic} okWhen={heard} />
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
                            <div ref={meterRef} className="h-full origin-left rounded-full bg-[#8FCDAF] transition-transform duration-75" style={{ transform: "scaleX(0)" }} />
                        </div>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => onAmbienceChange(!ambience)}
                    aria-pressed={ambience}
                    title="Low consulate room sound and the queue chime. Best with headphones: on speakers it can make your answers harder to hear."
                    className="flex items-center justify-center gap-2 rounded-full border border-white/15 px-3 py-1.5 text-xs text-white/80 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8FCDAF]"
                >
                    {ambience ? <Volume2 className="h-3.5 w-3.5 text-[#8FCDAF]" /> : <VolumeX className="h-3.5 w-3.5" />}
                    Room sound {ambience ? "on" : "off"}
                </button>
            </div>
            </div>
        </div>
    );
}
