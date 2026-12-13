import { describe, expect, it } from "vitest";
import { createMouthMotion, measureSpeech } from "./officerSpeech";

const vowel = { rms: 0.12, hiss: 0, brightness: 0.25 };
const silence = { rms: 0, hiss: 0, brightness: 0 };

describe("officer articulation", () => {
    it("closes between syllables and ignores quiet background noise", () => {
        const move = createMouthMotion();
        expect(move(vowel, 48).open).toBeGreaterThan(2);
        expect(move(silence, 100).open).toBe(0);
        expect(move({ ...silence, rms: 0.004 }, 50).open).toBe(0);
    });

    it("uses a narrow opening for hiss and rounds low vowels", () => {
        const samples = new Float32Array(512).fill(0.12);
        const voice = (bin: number) => {
            const spectrum = new Float32Array(256).fill(-Infinity);
            spectrum[bin] = -20;
            return createMouthMotion()(measureSpeech(samples, spectrum, 50), 90);
        };
        const low = voice(8), mid = voice(40), hiss = voice(100);
        expect(hiss.open).toBeLessThan(0.5);
        expect(low.open).toBeGreaterThan(2);
        expect(low.width).toBeLessThan(mid.width);
        expect(mid.open).toBeLessThanOrEqual(3);
    });

    it("relaxes a sustained vowel after the initial accent", () => {
        const move = createMouthMotion();
        const onset = move(vowel, 80).open;
        for (let i = 0; i < 10; i++) move(vowel, 50);
        expect(move(vowel, 50).open).toBeLessThan(onset);
    });

    it("tracks elapsed playback time across display refresh rates", () => {
        const move = createMouthMotion();
        for (let i = 0; i < 5; i++) move(vowel, 10);
        expect(move(vowel, 10).open).toBeCloseTo(createMouthMotion()(vowel, 60).open);
    });
});
