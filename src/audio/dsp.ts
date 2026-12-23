// Small offline synthesis kit: everything percussive is rendered once into plain sample arrays.
export const RATE = 48000
export type Samples = Float32Array<ArrayBuffer>
/** [frequency Hz, amplitude, seconds to decay by 60 dB] */
export type Mode = [f: number, a: number, t60: number]
type Curve = (u: number) => number // u = 0..1 over the length of the layer

export const rand = (a: number, b: number) => a + Math.random() * (b - a)
export const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
export const samples = (seconds: number): Samples => new Float32Array(Math.ceil(seconds * RATE))
export const fall = (attack = 0.02, k = 6): Curve => u => Math.min(1, u / attack) * Math.exp(-k * u) * (1 - u)
export const swell = (peak: number, sharp = 2): Curve => u => Math.sin(Math.PI * u ** (Math.log(0.5) / Math.log(peak))) ** sharp

/** Struck resonator: independent decaying partials that start `drop` times sharp and settle within milliseconds. */
export function modes(out: Samples, at: number, list: Mode[], { drop = 1, settle = 0.012, attack = 0.0008 } = {}) {
  const start = Math.round(at * RATE)
  for (const [f, a, t60] of list) {
    if (f > RATE * 0.42) continue
    const n = Math.min(out.length - start, Math.ceil(t60 * 1.3 * RATE)), k = Math.exp(-6.91 / (t60 * RATE))
    const w = 2 * Math.PI * f / RATE, glide = Math.exp(-1 / (settle * RATE)), rise = attack * RATE
    let phase = rand(0, 6.28), env = a, bend = drop - 1
    for (let i = 0; i < n; i++) {
      out[start + i] += Math.sin(phase) * env * Math.min(1, i / rise)
      phase += w * (1 + bend); env *= k; bend *= glide
    }
  }
}

/** Noise through a swept band-pass (state-variable filter). */
export function noise(out: Samples, at: number, length: number, amp: number, f: number | Curve, q: number, env: Curve = fall()) {
  const start = Math.round(at * RATE), n = Math.min(out.length - start, Math.floor(length * RATE)), k = 1 / q
  let s1 = 0, s2 = 0, g = 0, a1 = 0
  for (let i = 0; i < n; i++) {
    const u = i / n
    if (i % 16 === 0) { g = Math.tan(Math.PI * Math.min(0.45, (typeof f === 'number' ? f : f(u)) / RATE)); a1 = 1 / (1 + g * (g + k)) }
    const v3 = Math.random() * 2 - 1 - s2, v1 = a1 * s1 + g * a1 * v3, v2 = s2 + g * v1
    s1 = 2 * v1 - s1; s2 = 2 * v2 - s2
    out[start + i] += v1 * k * amp * env(u)
  }
}

/** Plucked string (Karplus-Strong with fractional tuning). damp 0..0.5: how fast the highs die. */
export function string(out: Samples, midi: number, amp: number, t60: number, damp: number, bright: number, pick: number) {
  const f = hz(midi), period = RATE / f, n = Math.ceil(period), s = samples(out.length / RATE)
  const burst = new Float32Array(n), gap = Math.max(1, Math.round(n * pick)), loss = 10 ** (-3 / (f * t60))
  let low = 0, mean = 0
  for (let i = 0; i < n; i++) { low += bright * (Math.random() * 2 - 1 - low); burst[i] = low }
  for (let i = 0; i < n; i++) { s[i] = burst[i] - burst[(i + n - gap) % n]; mean += s[i] / n }
  for (let i = 0; i < n; i++) s[i] -= mean
  const d = period - damp, whole = Math.floor(d), frac = d - whole
  const tap = (i: number) => i < 0 ? 0 : s[i]
  for (let i = n; i < s.length; i++) {
    const a = tap(i - whole) * (1 - frac) + tap(i - whole - 1) * frac
    const b = tap(i - whole - 1) * (1 - frac) + tap(i - whole - 2) * frac
    s[i] = loss * (a * (1 - damp) + b * damp)
  }
  let peak = 0
  for (const v of s) peak = Math.max(peak, Math.abs(v))
  for (let i = 0; i < s.length; i++) out[i] += s[i] / peak * amp * Math.min(1, i / 40)
}

/** Remove DC, normalise to `peak`, and guarantee silent edges. */
export function finish(out: Samples, peak: number): Samples {
  let x = 0, y = 0, max = 0
  for (let i = 0; i < out.length; i++) { y = 0.997 * (y + out[i] - x); x = out[i]; out[i] = y; max = Math.max(max, Math.abs(y)) }
  const tail = Math.min(out.length, 0.03 * RATE)
  for (let i = 0; i < out.length; i++) out[i] *= peak / max * Math.min(1, i / 12, (out.length - 1 - i) / tail)
  return out
}

export function toBuffer(ctx: BaseAudioContext, s: Samples): AudioBuffer {
  const b = ctx.createBuffer(1, s.length, RATE)
  b.copyToChannel(s, 0)
  return b
}
/** Lets a frame through between renders, so the title screen stays smooth. */
export const breathe = () => new Promise<void>(r => setTimeout(r))
