import type { AudioSys, Sfx } from '../contracts'
import { breathe, fall, finish, modes, noise, rand, samples, swell, toBuffer, type Mode, type Samples } from './dsp'

type Recipe = { seconds: number; peak: number; takes: number; make(o: Samples): void }

const BLADE = [1, 1.58, 2.756, 3.61, 5.404, 6.72, 8.933]          // free bar + torsional modes
const BRONZE = [1, 1.19, 1.71, 2, 2.74, 3.76, 4.93, 6.3]
const SKIN = [1, 1.59, 2.14, 2.3, 2.65, 2.92, 3.6]                // circular membrane

/** Close pairs per mode make the ring shimmer; highs die first; every take has its own spread. */
function ring(base: number, ratios: number[], amp: number, t60: number, tilt: number, damping: number, split = 0.004): Mode[] {
  return ratios.flatMap((r, i): Mode[] => {
    const f = base * r * rand(0.985, 1.015), a = amp * tilt ** i * rand(0.7, 1.2), t = t60 / (1 + i * damping) * rand(0.75, 1.25)
    return [[f, a, t], [f * (1 + rand(0.3, 1) * split), a * rand(0.4, 0.8), t * rand(0.7, 1)]]
  })
}
const skin = (base: number, amp: number, t60: number) =>
  SKIN.map((r, i): Mode => [base * r * rand(0.98, 1.02), amp * 0.6 ** i * rand(0.8, 1.2), t60 / (1 + i * 0.8)])
const pick = (list: number[]) => list[Math.floor(Math.random() * list.length)]

function wet(o: Samples, at: number, count: number, amp: number) {
  for (let i = 0; i < count; i++) {
    const f = rand(500, 1300)
    noise(o, at + i * rand(0.012, 0.022), rand(0.03, 0.06), amp * rand(0.5, 1), u => f * (1 - 0.6 * u), 4, swell(0.25, 1))
  }
}
function air(o: Samples, length: number, low: number, high: number, amp: number) {
  const peak = rand(0.42, 0.55), top = high * rand(0.88, 1.12)
  noise(o, 0, length, amp, u => low + (top - low) * swell(peak, 1.5)(u), 1.6, swell(peak, 2.4))
  noise(o, 0, length, amp * 0.35, u => 2.3 * (low + (top - low) * swell(peak, 1.5)(u)), 3, swell(peak, 4))
}
/** Steel dragged along a scabbard mouth: noise broken into fine ridges. */
function slide(o: Samples, length: number, from: number, to: number, amp: number) {
  const ridges = rand(55, 75)
  noise(o, 0, length, amp, u => from * (to / from) ** u, 2.5, u => swell(0.6, 1.2)(u) * (0.55 + 0.45 * Math.sin(ridges * u * (1 + u))))
  noise(o, 0, length, amp * 0.5, u => 1.9 * from * (to / from) ** u, 6, swell(0.65, 2))
}

const RECIPES: Record<Sfx, Recipe> = {
  // Two blades meeting. Bases sit on the music's pentatonic (A C D E), so a flurry reads as a phrase over the drums.
  deflect: { seconds: 1.5, peak: 0.8, takes: 10, make(o) {
    const base = pick([880, 1046, 1175, 1319]) * rand(0.985, 1.015)
    modes(o, 0, ring(base, BLADE, 0.3, 1.15, 0.86, 0.42), { drop: 1.05 })
    modes(o, 0.004, ring(base * rand(1.31, 1.37), BLADE.slice(0, 5), 0.16, 0.7, 0.85, 0.5), { drop: 1.03 })
    modes(o, 0, [[rand(300, 340), 0.55, 0.09], [rand(480, 540), 0.35, 0.07]], { drop: 1.4 })
    noise(o, 0, 0.018, 1.6, 5200, 0.7, fall(0.03, 5))
    noise(o, 0.006, 0.11, 0.35, u => 7500 - 3500 * u, 1.5)
  } },
  deflectPerfect: { seconds: 2.8, peak: 0.95, takes: 6, make(o) {
    const base = pick([659, 784, 880]) * rand(0.985, 1.015)
    modes(o, 0, ring(base, BLADE, 0.42, 2.3, 0.9, 0.36, 0.005), { drop: 1.06, settle: 0.018 })
    modes(o, 0.005, ring(base * 1.5, BLADE.slice(0, 5), 0.3, 1.7, 0.88, 0.45), { drop: 1.04 })
    modes(o, 0.02, Array.from({ length: 10 }, (): Mode => [rand(2600, 6800), rand(0.04, 0.08), rand(1.6, 2.6)]), { attack: 0.09 })
    modes(o, 0, [[52, 0.75, 0.45], [104, 0.35, 0.22]], { drop: 2.4, settle: 0.03, attack: 0.002 })
    modes(o, 0, [[290, 0.5, 0.12], [455, 0.35, 0.09]], { drop: 1.4 })
    noise(o, 0, 0.025, 2, 4600, 0.6, fall(0.02, 5))
    noise(o, 0.008, 0.22, 0.4, u => 8000 - 4500 * u, 1.4)
  } },
  block: { seconds: 0.45, peak: 0.8, takes: 5, make(o) {
    modes(o, 0, ring(rand(370, 440), BRONZE, 0.4, 0.17, 0.82, 0.3), { drop: 1.05 })
    modes(o, 0, [[rand(135, 160), 0.5, 0.14]], { drop: 1.5 })
    noise(o, 0, 0.06, 1.6, 1300, 0.7)
  } },
  hit: { seconds: 0.45, peak: 0.85, takes: 5, make(o) {
    modes(o, 0, [[rand(62, 74), 0.6, 0.26], [rand(150, 180), 0.5, 0.13]], { drop: 2.2, settle: 0.02, attack: 0.002 })
    noise(o, 0, 0.07, 2.4, 1500, 0.6, fall(0.03, 7))
    noise(o, 0.004, 0.16, 2, u => 700 - 450 * u, 0.8)
    wet(o, 0.03, 6, 1.5)
  } },
  execute: { seconds: 2.4, peak: 0.95, takes: 3, make(o) {
    noise(o, 0, 0.12, 1.4, u => 5200 - 3600 * u, 2.2, fall(0.1, 3))
    modes(o, 0.02, [[75, 0.8, 0.16], [170, 0.4, 0.09]], { drop: 1.9, settle: 0.015, attack: 0.002 })
    noise(o, 0.02, 0.12, 1, u => 900 - 600 * u, 0.8)
    wet(o, 0.05, 6, 0.7)
    // Held breath, then the weight lands.
    modes(o, 0.46, [[41, 1.2, 1.7], [62, 0.7, 1], [98, 0.6, 0.7], [161, 0.5, 0.5], [233, 0.35, 0.35]], { drop: 2.3, settle: 0.05, attack: 0.004 })
    noise(o, 0.46, 0.9, 2.2, u => 70 + 600 * (1 - u) ** 3, 0.6, fall(0.01, 5))
  } },
  postureBreak: { seconds: 2.2, peak: 0.9, takes: 3, make(o) {
    const base = rand(300, 330)
    for (const [at, a, p] of [[0, 1, 1], [0.031, 0.5, 1.12], [0.068, 0.6, 0.91]] as const) {
      modes(o, at, ring(base * p, BRONZE, 0.4 * a, 1.5 * a + 0.2, 0.95, 0.35, 0.02), { drop: 1.08 })
      noise(o, at, 0.05, 1.5 * a, 3400 * p, 0.6, fall(0.02, 7))
    }
    // Loose halves of the crack rattling against each other.
    for (let at = 0.1, gap = 0.034; at < 0.6; at += gap, gap *= 1.06) noise(o, at, 0.02, 0.5 * (1 - at), rand(2300, 3300), 3)
    modes(o, 0, [[70, 0.8, 0.4]], { drop: 1.8, settle: 0.025, attack: 0.002 })
  } },
  perilous: { seconds: 1.5, peak: 0.9, takes: 2, make(o) {
    // Minor seconds and a tritone, rising into pitch.
    const cluster = [233, 247, 330, 349, 494, 523, 740, 1109]
    modes(o, 0, cluster.map((f, i): Mode => [f * rand(0.995, 1.005), 0.3 * 0.97 ** i, 1.5 / (1 + i * 0.1)]), { drop: 0.8, settle: 0.13, attack: 0.012 })
    modes(o, 0.05, cluster.map((f, i): Mode => [f * 2.76, 0.2 * 0.92 ** i, 1]), { drop: 0.8, settle: 0.13, attack: 0.18 })
    modes(o, 0, [[92, 0.5, 0.35]], { drop: 1.5 })
    noise(o, 0, 0.06, 0.7, 2600, 0.8)
  } },
  bell: { seconds: 8, peak: 0.75, takes: 1, make(o) {
    // 맥놀이: hum beats every ~2.5 s, the strike tone every ~1.7 s.
    modes(o, 0, [
      [87.3, 0.6, 11], [87.7, 0.36, 11], [174.1, 0.55, 8.5], [174.7, 0.32, 8.5],
      [261.5, 0.26, 5], [262.6, 0.16, 5], [368, 0.24, 3.6], [369.3, 0.14, 3.6],
      [489, 0.18, 2.4], [633, 0.14, 1.6], [811, 0.06, 1], [1020, 0.04, 0.7],
    ], { attack: 0.006 })
    modes(o, 0, [[118, 0.5, 0.16]], { drop: 1.4, attack: 0.002 })
    noise(o, 0, 0.09, 0.6, 420, 0.7)
  } },
  drum: { seconds: 1.1, peak: 0.85, takes: 3, make: o => buk(o, 74, 0.8) },
  swing: { seconds: 0.32, peak: 0.27, takes: 5, make: o => air(o, 0.3, 420, 2300, 1) },
  swingHeavy: { seconds: 0.55, peak: 0.38, takes: 4, make(o) { air(o, 0.52, 220, 1350, 1); noise(o, 0, 0.5, 0.7, 170, 1, swell(0.5, 2)) } },
  dodge: { seconds: 0.36, peak: 0.26, takes: 4, make(o) {
    air(o, 0.26, 350, 1000, 0.8)
    for (let i = 0; i < 4; i++) noise(o, 0.03 + i * rand(0.03, 0.05), 0.05, 0.5, rand(1200, 2400), 1, swell(0.3, 1)) // cloth flaps
  } },
  step: { seconds: 0.26, peak: 0.3, takes: 6, make(o) {
    modes(o, 0, [[rand(80, 98), 0.55, 0.1]], { drop: 1.4, attack: 0.004 })
    noise(o, 0, 0.09, 0.6, 480, 0.7, swell(0.2, 1))
    for (let i = 0; i < 9; i++) noise(o, rand(0, 0.13), rand(0.008, 0.03), rand(0.15, 0.5), rand(2200, 5500), 1.5, swell(0.3, 1))
  } },
  draw: { seconds: 0.95, peak: 0.4, takes: 2, make(o) {
    slide(o, 0.34, 1900, 4600, 1)
    modes(o, 0.29, ring(1480, BLADE.slice(0, 5), 0.1, 0.8, 0.8, 0.4), { attack: 0.012 })
  } },
  sheathe: { seconds: 0.85, peak: 0.45, takes: 2, make(o) {
    slide(o, 0.52, 3900, 1500, 0.8)
    modes(o, 0.53, [[210, 0.7, 0.09], [640, 0.5, 0.05], [1480, 0.2, 0.12]], { drop: 1.2 })
    noise(o, 0.53, 0.03, 0.8, 1500, 0.8)
  } },
  death: { seconds: 1.5, peak: 0.8, takes: 3, make(o) {
    noise(o, 0, 0.5, 0.35, u => 900 - 550 * u, 2, swell(0.3, 1.3)) // last breath
    for (const [at, a] of [[0.38, 0.7], [0.56, 1]] as const) {     // knees, then body
      modes(o, at, [[rand(50, 60), a, 0.45], [rand(95, 115), 0.4 * a, 0.2]], { drop: 1.8, settle: 0.025, attack: 0.003 })
      noise(o, at, 0.2, 2 * a, u => 620 - 350 * u, 0.6)
    }
    for (let i = 0; i < 8; i++) noise(o, rand(0.55, 0.85), 0.05, 0.2, rand(1800, 4000), 1.5, swell(0.3, 1))
  } },
  revive: { seconds: 3, peak: 0.75, takes: 1, make(o) {
    noise(o, 0, 0.9, 0.5, u => 200 + 2200 * u * u, 1.5, u => u ** 3 * Math.min(1, (1 - u) * 12))
    modes(o, 0.85, [[110, 0.5, 2.4], [110.7, 0.4, 2.4], [220, 0.3, 2.2], [330, 0.26, 2], [440.8, 0.16, 1.6], [660, 0.12, 1.4], [990, 0.05, 1]], { attack: 0.02 })
    modes(o, 0.85, skin(66, 0.6, 0.9), { drop: 1.5, settle: 0.03, attack: 0.002 })
  } },
  heal: { seconds: 1.7, peak: 0.32, takes: 2, make(o) {
    noise(o, 0, 0.9, 0.12, u => 600 + 900 * u, 1.5, swell(0.4, 1.5))
    ;[440, 659.3, 880].forEach((f, i) => modes(o, i * 0.13, [[f, 0.3, 1.2], [f * 1.003, 0.2, 1.1], [f * 2.01, 0.07, 0.6], [f * 4.1, 0.03, 0.2]], { attack: 0.012 }))
  } },
  ui: { seconds: 0.18, peak: 0.35, takes: 2, make: o => modes(o, 0, [[790, 0.5, 0.09], [1330, 0.3, 0.05], [2480, 0.12, 0.03]], { drop: 1.06 }) }, // moktak-like wood
}

export function buk(o: Samples, base: number, t60: number, stick = 0.7) {
  modes(o, 0, skin(base * rand(0.98, 1.02), 1, t60), { drop: 1.55, settle: 0.028, attack: 0.0015 })
  noise(o, 0, 0.07, stick * 2, 800, 0.6, fall(0.03, 6))
  noise(o, 0, 0.2, stick * 1.6, 260, 0.8)
}

export type SfxBank = Record<Sfx, Samples[]>
export async function renderSfx(): Promise<SfxBank> {
  const bank = {} as SfxBank
  for (const [name, r] of Object.entries(RECIPES) as [Sfx, Recipe][]) {
    bank[name] = []
    for (let i = 0; i < r.takes; i++) {
      const o = samples(r.seconds)
      r.make(o)
      bank[name].push(finish(o, r.peak))
      await breathe()
    }
  }
  return bank
}

export function createSfx(ctx: BaseAudioContext, out: AudioNode, bank: SfxBank): AudioSys['play'] {
  const takes = new Map(Object.entries(bank).map(([k, v]) => [k, { buffers: v.map(s => toBuffer(ctx, s)), last: -1 }]))
  let ringing: GainNode | undefined
  return (name, { pan = 0, gain = 1, pitch = 1 } = {}) => {
    const t = takes.get(name)!, n = t.buffers.length
    t.last = n === 1 ? 0 : (t.last + 1 + Math.floor(Math.random() * (n - 1)) + n) % n // never the same take twice
    const src = ctx.createBufferSource(), level = ctx.createGain(), panner = ctx.createStereoPanner()
    src.buffer = t.buffers[t.last]
    src.playbackRate.value = pitch * (name === 'bell' ? 1 : rand(0.97, 1.03))
    level.gain.value = gain * rand(0.9, 1)
    panner.pan.value = Math.max(-1, Math.min(1, pan))
    src.connect(level).connect(panner).connect(out)
    if (name === 'deflect' || name === 'deflectPerfect') { // the blade is struck again: its old ring is damped, so flurries stay crisp
      ringing?.gain.setTargetAtTime(0, ctx.currentTime, 0.14)
      ringing = level
    }
    src.onended = () => { src.disconnect(); level.disconnect(); panner.disconnect(); if (ringing === level) ringing = undefined }
    src.start()
  }
}
