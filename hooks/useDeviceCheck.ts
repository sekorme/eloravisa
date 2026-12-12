"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type CheckState = "idle" | "checking" | "ok" | "failed";

/**
 * Waiting-room camera and mic check, before the paid session starts.
 * Shows the preview in the given video element and drives a level meter
 * (meterRef's scaleX, set directly to avoid 60 re-renders a second).
 * Call stop() before the interview starts: it requests its own stream.
 */
export function useDeviceCheck(videoRef: React.RefObject<HTMLVideoElement | null>, meterRef: React.RefObject<HTMLElement | null>) {
    const [camera, setCamera] = useState<CheckState>("idle");
    const [mic, setMic] = useState<CheckState>("idle");
    // Set once the mic has picked up speech-level sound.
    const [heard, setHeard] = useState(false);
    const streamRef = useRef<MediaStream | null>(null);
    const ctxRef = useRef<AudioContext | null>(null);
    const rafRef = useRef<number | null>(null);

    const stop = useCallback(() => {
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        void ctxRef.current?.close().catch(() => {});
        ctxRef.current = null;
        if (videoRef.current?.srcObject) videoRef.current.srcObject = null;
        if (meterRef.current) meterRef.current.style.transform = "scaleX(0)";
        setCamera("idle");
        setMic("idle");
        setHeard(false);
    }, [videoRef, meterRef]);

    const start = useCallback(async () => {
        stop();
        setCamera("checking");
        setMic("checking");
        setHeard(false);
        if (!navigator.mediaDevices?.getUserMedia) {
            setCamera("failed");
            setMic("failed");
            return;
        }

        let stream: MediaStream | null = null;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: true });
        } catch {
            // Same fallback as the interview: audio only if the camera is unavailable.
            try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
            } catch {
                setCamera("failed");
                setMic("failed");
                return;
            }
        }
        streamRef.current = stream;

        const video = videoRef.current;
        if (stream.getVideoTracks().length > 0 && video) {
            video.srcObject = stream;
            void video.play().catch(() => {});
            setCamera("ok");
        } else {
            setCamera("failed");
        }

        if (stream.getAudioTracks().length === 0) {
            setMic("failed");
            return;
        }
        setMic("ok");
        const ctx = new AudioContext();
        ctxRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        let heardOnce = false;
        const tick = () => {
            analyser.getFloatTimeDomainData(samples);
            let sum = 0;
            for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
            const rms = Math.sqrt(sum / samples.length);
            // Speech sits around 0.02–0.2 RMS; scale so normal talking fills most of the bar.
            const level = Math.min(1, rms * 8);
            if (meterRef.current) meterRef.current.style.transform = `scaleX(${level.toFixed(3)})`;
            if (!heardOnce && rms > 0.03) {
                heardOnce = true;
                setHeard(true);
            }
            rafRef.current = requestAnimationFrame(tick);
        };
        tick();
    }, [stop, videoRef, meterRef]);

    useEffect(() => stop, [stop]);

    return { camera, mic, heard, start, stop };
}
