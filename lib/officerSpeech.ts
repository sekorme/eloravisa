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
    let peak = 0.11, open = 0, width = 1;
    return ({ rms, hiss, brightness }: SpeechFrame, elapsedMs: number) => {
        const dt = Math.min(100, elapsedMs);
        peak = Math.max(0.075, rms, peak * Math.exp(-dt / 1200));
        const strength = Math.min(1, Math.max(0, (rms - 0.006) / peak));
        const vowel = 1 - Math.min(1, hiss * 3);
        const target = strength ** 0.65 * (0.7 + 1.65 * vowel);
        const spread = Math.min(1, brightness * 5);
        const targetWidth = 1 + Math.min(1, target) * vowel * (0.11 * spread - 0.065);
        open += (target - open) * (1 - Math.exp(-dt / (target > open ? 42 : 48)));
        width += (targetWidth - width) * (1 - Math.exp(-dt / 65));
        return { open: open < 0.045 ? 0 : open, width };
    };
}
