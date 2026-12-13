// Estimate articulation from the playing voice. High-frequency fricatives
// need a smaller opening, while low, dark vowels tend to round the lips.
export function measureSpeech(samples: Float32Array, spectrum: Float32Array, binHz: number) {
    let power = 0;
    for (const sample of samples) power += sample * sample;
    let low = 0, mid = 0, high = 0;
    for (let i = 2; i < spectrum.length && i * binHz < 9000; i++) {
        const energy = 10 ** (spectrum[i] / 10);
        if (i * binHz < 1100) low += energy;
        else if (i * binHz < 3800) mid += energy;
        else high += energy;
    }
    const total = low + mid + high + 1e-12;
    return { rms: Math.sqrt(power / samples.length), hiss: high / total, brightness: mid / total };
}

export type SpeechFrame = ReturnType<typeof measureSpeech>;

export function createMouthMotion() {
    let peak = 0.11, open = 0, width = 1, sustained = 0;
    return ({ rms, hiss, brightness }: SpeechFrame, elapsedMs: number) => {
        const dt = Math.max(0, Math.min(100, elapsedMs));
        peak = Math.max(0.075, rms, peak * Math.exp(-dt / 1200));
        // Let the lips meet between syllables even when the recording has
        // a low noise floor. Preserve soft sounds after a louder syllable.
        const floor = Math.max(0.005, peak * 0.035);
        const strength = Math.min(1, Math.max(0, (rms - floor) / (peak - floor)));
        const vowel = 1 - Math.min(1, hiss * 3);
        const spread = Math.min(1, brightness * 5);
        let targetWidth = 1;
        // Integrate the accent and jaw together even on slower displays.
        const steps = Math.max(1, Math.ceil(dt / 5));
        const step = dt / steps;
        for (let i = 0; i < steps; i++) {
            // Reserve the widest pose for accents, not sustained vowel sounds.
            sustained += (strength - sustained) * (1 - Math.exp(-step / 115));
            const accent = Math.max(0, strength - sustained);
            const target = strength ** 0.72 * (0.48 + (1.34 + 0.95 * accent) * vowel);
            targetWidth = 1 + Math.min(1, target) * vowel * (0.11 * spread - 0.065);
            // The analyser already averages a block of audio. Respond quickly
            // to consonants and close fully during short breaks in playback.
            const response = !strength ? 22 : target > open ? 28 : 35;
            open += (target - open) * (1 - Math.exp(-step / response));
        }
        width += (targetWidth - width) * (1 - Math.exp(-dt / 65));
        return { open: open < 0.045 ? 0 : open, width };
    };
}
