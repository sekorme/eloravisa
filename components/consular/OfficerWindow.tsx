"use client";

import { useEffect, useRef } from "react";

import { createMouthMotion, type SpeechFrame } from "@/lib/officerSpeech";
import type { Officer, OfficerVoice } from "@/lib/consularInterview";

interface OfficerWindowProps {
    officer: Officer | null;
    speaking: boolean;
    paused?: boolean;
    consulate: string;
    ticket: string;
    clock: string;
    /** Current acoustic features of the officer's voice, read every frame to move the mouth with it. */
    getSpeech?: () => SpeechFrame;
    /** Small corner card over the applicant's own video, instead of the full booth. */
    compact?: boolean;
}

/**
 * Each Gemini voice has its own filmed officer, so the face matches the voice
 * (Sadaltager is the male voice). Files live in public/officers: a still
 * portrait plus three mouth poses.
 */
const OFFICER_FACES: Record<OfficerVoice, string> = {
    Zephyr: "officer-1",
    Callirrhoe: "officer-2",
    Leda: "officer-3",
    Sadaltager: "officer-4",
};

/**
 * Where each officer's mouth overlay goes, as fractions of the portrait.
 * Measured with face detection when the overlays were made: officer-N-mouth-1
 * to -3 are the same face with the mouth slightly open, open and wide open,
 * aligned to the portrait and feathered at the edges.
 */
const MOUTH_REGIONS: Record<string, { x: number; y: number; w: number; h: number }> = {
    "officer-1": { x: 0.4161, y: 0.35568, w: 0.16866, h: 0.18636 },
    "officer-2": { x: 0.43236, y: 0.33636, w: 0.17979, h: 0.18977 },
    "officer-3": { x: 0.41438, y: 0.31705, w: 0.17979, h: 0.20227 },
    "officer-4": { x: 0.41952, y: 0.32159, w: 0.18236, h: 0.19318 },
};

function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
}

// Seconds in the existing footage where the officer is silent. The first
// and fourth recordings also contain speech, so never loop the entire file.
const LISTENING: Record<string, [number, number][]> = {
    "officer-1": [[0, 0.54], [4.65, 5.85]],
    "officer-2": [[0, 5.85]],
    "officer-3": [[0, 5.85], [0, 1.25]],
    "officer-4": [[0, 2.07]],
};

function ListeningClip({ face, active, layer }: { face: string; active: boolean; layer: string }) {
    const ref = useRef<HTMLVideoElement>(null);
    useEffect(() => {
        if (!active || !ref.current) return;
        const video = ref.current;
        const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
        const clips = LISTENING[face];
        let index = 0;
        let timer: number;
        let frame: number;
        let start = 0, end = 0;
        let disposed = false;

        function schedule(first: boolean) {
            if (disposed || motion.matches || document.hidden) return;
            const delay = first ? 1200 : face === "officer-2" ? 9500 : 2600;
            timer = window.setTimeout(() => {
                [start, end] = clips[index++ % clips.length];
                video.currentTime = start;
                // Autoplay restrictions or a failed download leave the portrait visible.
                void video.play().catch(() => { if (!disposed) hide(); });
            }, delay + Math.random() * (first ? 1600 : 4200));
        }
        function hide() {
            window.clearTimeout(timer);
            cancelAnimationFrame(frame);
            video.style.opacity = "0";
            video.pause();
        }
        function update() {
            cancelAnimationFrame(frame);
            if (disposed || video.paused || video.seeking) return;
            const remaining = end - video.currentTime;
            // Some browsers restart at zero when a range request fails.
            if (video.currentTime < start - 0.05 || remaining <= 0) {
                hide();
                schedule(false);
                return;
            }
            video.style.opacity = String(Math.min(1, remaining / 0.14));
            frame = requestAnimationFrame(update);
        }
        function reset() {
            hide();
            schedule(true);
        }
        video.onplaying = update;
        video.onseeked = update;
        video.onended = reset;
        video.onerror = hide;
        document.addEventListener("visibilitychange", reset);
        motion.addEventListener("change", reset);
        schedule(true);
        return () => {
            disposed = true;
            video.onplaying = video.onseeked = video.onended = video.onerror = null;
            document.removeEventListener("visibilitychange", reset);
            motion.removeEventListener("change", reset);
            hide();
        };
    }, [active, face]);

    return <video ref={ref} muted playsInline preload="none" disablePictureInPicture
        src={`/officers/${face}-idle.mp4`} className={`${layer} opacity-0 motion-safe:transition-opacity motion-safe:duration-100`} />;
}

function OfficerFootage({ officer, speaking, paused, getSpeech }: Pick<OfficerWindowProps, "officer" | "speaking" | "paused" | "getSpeech">) {
    const face = OFFICER_FACES[officer?.voice ?? "Zephyr"] ?? "officer-1";
    const src = `/officers/${face}`;
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const drawRef = useRef<(shape: number, width?: number) => void>(() => {});

    // Load the portrait and mouth shapes, and paint the closed mouth.
    useEffect(() => {
        let cancelled = false;
        Promise.all([loadImage(`${src}.jpg`), ...[1, 2, 3].map((n) => loadImage(`${src}-mouth-${n}.png`))])
            .then(([base, ...mouths]) => {
                const canvas = canvasRef.current;
                const ctx = canvas?.getContext("2d");
                if (cancelled || !canvas || !ctx) return;
                canvas.width = base.naturalWidth;
                canvas.height = base.naturalHeight;
                ctx.drawImage(base, 0, 0);
                const r = MOUTH_REGIONS[face];
                const rx = Math.floor(r.x * canvas.width);
                const ry = Math.floor(r.y * canvas.height);
                const rw = Math.ceil(r.w * canvas.width);
                const rh = Math.ceil(r.h * canvas.height);
                // Restore the full area even after a wider smile.
                const pad = Math.ceil(rw * 0.04);
                drawRef.current = (shape, width = 1) => {
                    ctx.drawImage(base, rx - pad, ry, rw + pad * 2, rh, rx - pad, ry, rw + pad * 2, rh);
                    if (!shape) return;
                    const x = rx + rw * (1 - width) / 2;
                    const lower = Math.floor(shape);
                    if (lower) ctx.drawImage(mouths[lower - 1], x, ry, rw * width, rh);
                    if (shape > lower) {
                        ctx.globalAlpha = shape - lower;
                        ctx.drawImage(mouths[lower], x, ry, rw * width, rh);
                        ctx.globalAlpha = 1;
                    }
                };
            })
            .catch(() => { /* the portrait remains visible */ });
        return () => { cancelled = true; drawRef.current = () => {}; };
    }, [face, src]);

    const motionRef = useRef(createMouthMotion());
    useEffect(() => {
        motionRef.current = createMouthMotion();
    }, [face]);

    useEffect(() => {
        // Preserve the pose across playback gaps and ease back to rest.
        const silence = { rms: 0, brightness: 0, hiss: 0 };
        const read = speaking && getSpeech ? getSpeech : () => silence;
        let last = performance.now();
        let frame = 0;
        const tick = (now: number) => {
            const { open, width } = motionRef.current(read(), Math.max(0, now - last));
            last = now;
            drawRef.current(open, width);
            if (speaking || open > 0) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [speaking, getSpeech, face]);

    const layer = "absolute inset-0 h-full w-full object-cover object-top";
    return (
        <div className="absolute inset-0 overflow-hidden" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element -- local portrait under the canvas */}
            <img src={`${src}.jpg`} alt="" className={layer} />
            <canvas
                key={`${face}-talk`}
                ref={canvasRef}
                className={layer}
            />
            {officer && <ListeningClip key={face} face={face} active={!speaking && !paused} layer={layer} />}
        </div>
    );
}

/**
 * The live interview stage: the officer behind glass at their numbered window.
 * The speaking state comes from the actual audio playback (useLiveAPI).
 */
export function OfficerWindow({ officer, speaking, paused, consulate, ticket, clock, getSpeech, compact = false }: OfficerWindowProps) {
    const windowNo = officer ? String(officer.window).padStart(2, "0") : "--";
    const serving = officer && ticket && (
        <div className="cr-serving pointer-events-none absolute inset-x-0 top-16 z-20 mx-auto w-fit rounded-xl border border-[#8FCDAF]/40 bg-lp-navy/90 px-4 py-2 text-center font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#8FCDAF]" role="status">
            Now serving {ticket} · Window {officer.window}
        </div>
    );

    if (compact) {
        return (
            <>
                {serving}
                <div className={`absolute bottom-4 right-4 z-30 flex w-[clamp(132px,40cqw,208px)] flex-col overflow-hidden rounded-2xl border bg-[#0f3329] shadow-[0_16px_40px_-12px_rgba(0,0,0,0.6)] transition-colors ${speaking ? "border-[#8FCDAF]/70" : "border-white/20"}`}>
                    <div className="relative aspect-[4/3] overflow-hidden">
                        <OfficerFootage officer={officer} speaking={speaking} paused={paused} getSpeech={getSpeech} />
                        <div className="cr-glass pointer-events-none absolute inset-0" aria-hidden="true" />
                        <span className="absolute left-2 top-2 rounded-full bg-black/35 px-2 py-0.5 font-display text-[9px] font-semibold uppercase tracking-[0.18em] text-white/85">
                            Window {windowNo}
                        </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-[#061813] px-2.5 py-1.5 text-white sm:px-3 sm:py-2">
                        <div className="min-w-0">
                            <p className="truncate font-display text-[11px] font-semibold sm:text-xs">{officer?.name ?? "Officer"}</p>
                            <p className="truncate font-display text-[9px] font-medium uppercase tracking-[0.16em] text-[#8FCDAF]" aria-live="polite">
                                {speaking ? "Speaking" : paused ? "Paused" : "Listening"}
                            </p>
                        </div>
                        <p className="shrink-0 font-display text-[10px] tabular-nums text-white/75 sm:text-[11px]">{clock}</p>
                    </div>
                </div>
            </>
        );
    }

    return (
        <div className="absolute inset-0 flex flex-col bg-gradient-to-b from-[#0d2e25] to-lp-navy">
            {/* Window sign */}
            <div className="mx-auto mt-5 flex items-center gap-3 rounded-full border border-white/15 bg-black/25 px-4 py-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.24em] text-white/85">
                <span className={`h-2 w-2 rounded-full ${speaking ? "bg-[#8FCDAF]" : "bg-white/30"}`} />
                Window {windowNo}
            </div>

            {serving}

            {/* Booth: officer behind glass */}
            <div className={`relative mx-auto mt-4 w-[min(86%,640px,calc(160cqh_-_200px))] flex-1 overflow-hidden rounded-t-[1.75rem] border border-b-0 bg-[#0f3329] transition-colors ${speaking ? "border-[#8FCDAF]/60" : "border-white/15"}`}>
                <OfficerFootage officer={officer} speaking={speaking} paused={paused} getSpeech={getSpeech} />
                <div className="cr-glass pointer-events-none absolute inset-0" aria-hidden="true" />
            </div>

            {/* Counter */}
            <div className="relative z-10 flex items-center justify-between gap-2 border-t border-white/15 bg-[#061813] px-3 py-3 text-white">
                <div className="min-w-0">
                    <p className="truncate font-display text-sm font-semibold tracking-[-0.01em]">{officer?.name ?? "Officer"}</p>
                    <p className="truncate text-[11px] text-white/55">{consulate}</p>
                </div>
                <p className="shrink-0 font-display text-[10px] font-medium uppercase tracking-[0.18em] text-[#8FCDAF]" aria-live="polite">
                    {speaking ? "Speaking" : paused ? "Paused" : "Listening"}
                </p>
                <p className="shrink-0 rounded-full border border-white/15 px-3 py-1 font-display text-xs tabular-nums text-white/80">{clock}</p>
            </div>
        </div>
    );
}
