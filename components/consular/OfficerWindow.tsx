"use client";

import { useEffect, useRef } from "react";
import type { Officer } from "@/lib/consularInterview";

interface OfficerWindowProps {
    officer: Officer | null;
    speaking: boolean;
    consulate: string;
    ticket: string;
    clock: string;
    /** The officer's live video face (LiveAvatar); the drawing shows without it. */
    avatarVideo?: MediaStream | null;
}

/**
 * The live interview stage: the officer behind glass at their numbered window.
 * The speaking state comes from the actual audio playback (useLiveAPI).
 */
export function OfficerWindow({ officer, speaking, consulate, ticket, clock, avatarVideo }: OfficerWindowProps) {
    const videoRef = useRef<HTMLVideoElement>(null);
    useEffect(() => {
        const el = videoRef.current;
        if (!el) return;
        el.srcObject = avatarVideo ?? null;
        if (avatarVideo) el.play().catch(() => {});
    }, [avatarVideo]);

    const windowNo = officer ? String(officer.window).padStart(2, "0") : "--";
    return (
        <div className="absolute inset-0 flex flex-col bg-gradient-to-b from-[#0d2e25] to-lp-navy">
            {/* Window sign */}
            <div className="mx-auto mt-5 flex items-center gap-3 rounded-full border border-white/15 bg-black/25 px-4 py-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.24em] text-white/85">
                <span className={`h-2 w-2 rounded-full ${speaking ? "bg-[#8FCDAF]" : "bg-white/30"}`} />
                Window {windowNo}
            </div>

            {officer && ticket && (
                <div className="cr-serving pointer-events-none absolute inset-x-0 top-16 mx-auto w-fit rounded-xl border border-[#8FCDAF]/40 bg-lp-navy/90 px-4 py-2 text-center font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#8FCDAF]" role="status">
                    Now serving {ticket} · Window {officer.window}
                </div>
            )}

            {/* Booth: officer behind glass */}
            <div className="relative mx-auto mt-4 flex w-[min(78%,520px)] flex-1 items-end justify-center overflow-hidden rounded-t-[1.75rem] border border-b-0 border-white/15 bg-[#0f3329]">
                <div className="lp-grid-dots pointer-events-none absolute inset-0 opacity-[0.08]" aria-hidden="true" />
                {/* Muted: the avatar's voice plays from its own audio element (lib/liveAvatarClient.ts). */}
                <video
                    ref={videoRef}
                    className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-500 ${avatarVideo ? "opacity-100" : "opacity-0"}`}
                    aria-label={avatarVideo ? `${officer?.name ?? "The officer"}, on video` : undefined}
                    aria-hidden={avatarVideo ? undefined : true}
                    muted
                    playsInline
                    autoPlay
                />
                <div className={`relative mb-0 h-[78%] max-h-[300px] w-full items-end justify-center ${avatarVideo ? "hidden" : "flex"}`} aria-hidden="true">
                    {/* Speaking rings around the head */}
                    <div className="absolute left-1/2 top-[6%] h-[34%] aspect-square -translate-x-1/2">
                        {speaking && (
                            <>
                                <span className="cr-ring absolute inset-0 rounded-full border-2 border-[#8FCDAF]/60" />
                                <span className="cr-ring cr-ring-2 absolute inset-0 rounded-full border-2 border-[#8FCDAF]/60" />
                                <span className="cr-ring cr-ring-3 absolute inset-0 rounded-full border-2 border-[#8FCDAF]/60" />
                            </>
                        )}
                    </div>
                    <svg viewBox="0 0 200 220" className="h-full w-auto">
                        <circle cx="100" cy="58" r="38" className={speaking ? "fill-white/30" : "fill-white/20"} />
                        <path d="M18 220c0-52 36-92 82-92s82 40 82 92z" className="fill-white/15" />
                        <path d="M86 132l14 26 14-26" className="fill-none stroke-white/25" strokeWidth="3" />
                    </svg>
                </div>
                <div className="cr-glass pointer-events-none absolute inset-0" aria-hidden="true" />
            </div>

            {/* Counter */}
            <div className="relative z-10 flex items-center justify-between gap-3 border-t border-white/15 bg-[#061813] px-5 py-3 text-white sm:px-8">
                <div className="min-w-0">
                    <p className="truncate font-display text-sm font-semibold tracking-[-0.01em]">{officer?.name ?? "Officer"}</p>
                    <p className="truncate text-[11px] text-white/55">{consulate}</p>
                </div>
                <p className="shrink-0 font-display text-[10px] font-medium uppercase tracking-[0.18em] text-[#8FCDAF]" aria-live="polite">
                    {speaking ? "Speaking" : "Listening"}
                </p>
                <p className="shrink-0 rounded-full border border-white/15 px-3 py-1 font-display text-xs tabular-nums text-white/80">{clock}</p>
            </div>
        </div>
    );
}
