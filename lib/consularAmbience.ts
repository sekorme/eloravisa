/**
 * Optional consulate room sound for the live interview: a low room tone and
 * the "now serving" chime. Generated with WebAudio (no audio files) in its own
 * AudioContext, so it never mixes into the interview's 24 kHz context or the
 * audio sent to the officer.
 *
 * Off by default: on laptop speakers the mic can pick it up, which makes
 * answers harder to transcribe. Create it inside a click handler so the
 * browser lets it play.
 */

const ROOM_GAIN = 0.03
// Quieter while the officer talks, so their voice stays clear.
const DUCKED_GAIN = 0.01

export interface Ambience {
  /** Two-tone queue chime. */
  chime(): void
  /** Lowers the room tone while the officer is speaking. */
  duck(on: boolean): void
  stop(): void
}

export function createAmbience(): Ambience | null {
  const AC = typeof window !== "undefined" ? window.AudioContext : undefined
  if (!AC) return null
  const ctx = new AC()
  void ctx.resume().catch(() => {})

  // Brown noise, low-passed: reads as a distant hall rather than hiss.
  const seconds = 4
  const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  let last = 0
  for (let i = 0; i < data.length; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02
    data[i] = last * 3.5
  }
  const noise = ctx.createBufferSource()
  noise.buffer = buffer
  noise.loop = true
  const lowpass = ctx.createBiquadFilter()
  lowpass.type = "lowpass"
  lowpass.frequency.value = 500
  const room = ctx.createGain()
  room.gain.setValueAtTime(0, ctx.currentTime)
  room.gain.linearRampToValueAtTime(ROOM_GAIN, ctx.currentTime + 2)
  noise.connect(lowpass).connect(room).connect(ctx.destination)
  noise.start()

  let stopped = false

  return {
    chime() {
      if (stopped) return
      const t0 = ctx.currentTime + 0.05
      ;[659.25, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator()
        const env = ctx.createGain()
        osc.type = "sine"
        osc.frequency.value = freq
        const start = t0 + i * 0.45
        env.gain.setValueAtTime(0, start)
        env.gain.linearRampToValueAtTime(0.12, start + 0.02)
        env.gain.exponentialRampToValueAtTime(0.0001, start + 1.2)
        osc.connect(env).connect(ctx.destination)
        osc.start(start)
        osc.stop(start + 1.25)
      })
    },
    duck(on) {
      if (stopped) return
      room.gain.setTargetAtTime(on ? DUCKED_GAIN : ROOM_GAIN, ctx.currentTime, 0.3)
    },
    stop() {
      if (stopped) return
      stopped = true
      room.gain.setTargetAtTime(0, ctx.currentTime, 0.2)
      window.setTimeout(() => {
        try { noise.stop() } catch { /* already stopped */ }
        void ctx.close().catch(() => {})
      }, 800)
    },
  }
}
