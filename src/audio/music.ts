import type { AudioSys } from '../contracts'
import { breathe, fall, finish, hz, modes, noise, rand, samples, string, toBuffer, type Samples } from './dsp'
import { buk } from './sfx'

type State = Parameters<AudioSys['setMusic']>[0]

// ---------- Notation: NOTE OCTAVE [articulation] [:beats], '.' rests. A is the home tone (본청). ----------
//  ~ deep vibrato (떠는음)   ' breaks down a semitone, C to B (꺾는음)   ^ grace from below   _ falls away
interface Note { midi: number; art: string; beats: number }
const NAMES: Record<string, number> = { C: 0, D: 2, E: 4, G: 7, A: 9, B: 11 }
const score = (s: string): (Note | null)[] => s.trim().split(/\s+/).map(token => {
  const m = /^([A-G])(\d)([~'^_]*)(?::([\d.]+))?$/.exec(token)
  return m && { midi: 12 * (+m[2] + 1) + NAMES[m[1]], art: m[3], beats: +(m[4] ?? 1) }
})
const line = (s: string) => score(s) as Note[]

const WANDER = [ // daegeum, in long breaths
  'E5~:3 A5:2 C6\':2.5 A5_:2',
  'A5^:3.5 G5:.5 E5~:4',
  'E6~:3 D6:.5 C6\':2 A5:1 E5~_:3',
  'A4:1.5 D5:1 E5~:3 G5:.5 E5_:2',
  'C6^\':3 A5:.7 G5:.5 E5~:3.5',
].map(line)
const CRY = [ // taepyeongso
  'E5~:4 A5:2 C6\':3 A5:1 G5:1 E5~:5',
  'A5^:3 C6\':3 D6:1 E6~:5 D6:1 C6\':3',
  'E6~:4 D6:1 C6\':2 A5:1 C6\':2 A5:1 G5:1 E5~_:4',
].map(line)
const LAMENT = [ // ajaeng over the boss drums
  'A2:6 C3\':6 E3~:9 D3:3',
  'E3~:6 G3:3 E3:3 C3\':6 A2~:6',
].map(line)
const FAREWELL = [
  'E5~:3 A5:2 C6\':3', 'A5^:2 G5:1 E5~:5', 'D5:1 E5~:3 G5:1 E5_:3', 'C5\':3 A4:5',
  'E6~:3 D6:1 C6\':4', 'A5:2 C6\':2 A5:1 G5:1 E5:2', 'A4:1 D5:1 E5~:4 D5:2', 'C5\':2.5 A4_:5.5',
].map(line)
const ARPEGGIO = ['A2 E3 A3 . C4\' . A3 .', 'E2 . E3 G3 . E3 . .', 'D3 . A3 D4 . E4~ . .', 'A2 . E3 . A3~ . . .'].map(score)
const GEOMUNGO = [
  'A1 . . A1 . E2 A2 . G2 E2 . .',
  'A1 . . A1 . E2 C3\' . . A2 . .',
  'D2 . . D2 . A2 E2 . G2 A2 . .',
  'E2~ . . E2 . D2 C2\' . . A1 . A1',
].map(score)
const GEOMUNGO_FAST = ['A1 . A2 A1 . A2 G2 E2', 'A1 . A2 C3\' . A2 G2 A2', 'D2 . D3 D2 . A2 G2 E2', 'E2 . E3 D3 C3\' . A2 .'].map(score)

// Janggu / buk strokes: D 덩 both, K 쿵 bass, d 덕 stick, r 기덕 grace roll, B great drum, x 딱 rim.
const JAJINMORI = ['D--K--K-dK--', 'D--K-dK-dK--', 'D--D--K-dKd-', 'D-dK-dK-dKrd']
const BOSS = ['B--K-xB-dK-x', 'B-dK-xB-dKd-', 'B--B--K-dB-x', 'B-dB-dB-xrrd']
const HWIMORI = ['B-d-KdK-', 'B-ddKdKd', 'B-d-KdB-', 'BdKdBrBd']

// ---------- Pre-rendered instruments ----------
type Drum = 'kung' | 'deok' | 'great' | 'buk' | 'rim'
const DRUMS: Record<Drum, () => Samples> = {
  kung() { const o = samples(0.6); buk(o, 104, 0.42, 0.35); return finish(o, 0.8) },
  deok() {
    const o = samples(0.2)
    modes(o, 0, [[395, 0.5, 0.1], [640, 0.35, 0.08], [905, 0.25, 0.05], [1310, 0.15, 0.04]], { drop: 1.12 })
    noise(o, 0, 0.045, 1.2, 3000, 0.7, fall(0.02, 6))
    return finish(o, 0.7)
  },
  great() { const o = samples(1.6); buk(o, 56, 1.25, 0.9); modes(o, 0, [[41, 0.5, 0.9]], { attack: 0.004 }); return finish(o, 0.95) },
  buk() { const o = samples(1.1); buk(o, 74, 0.8); return finish(o, 0.85) },
  rim() { const o = samples(0.16); modes(o, 0, [[720, 0.5, 0.06], [1140, 0.4, 0.05], [1910, 0.25, 0.03]]); noise(o, 0, 0.012, 0.8, 2500, 0.8); return finish(o, 0.6) },
}
function gayageum(midi: number) {
  const o = samples(2.4)
  string(o, midi, 1, 2.1, 0.36, 0.35, 0.13)
  modes(o, 0, [[215, 0.12, 0.1], [430, 0.08, 0.07]])
  return finish(o, 0.7)
}
function geomungo(midi: number) {
  const o = samples(1.8)
  string(o, midi, 1, 1.5, 0.5, 0.16, 0.09)
  modes(o, 0, [[165, 0.35, 0.09], [610, 0.12, 0.04]], { drop: 1.2 }) // bamboo plectrum striking the leather guard
  noise(o, 0, 0.022, 0.8, 1500, 0.8)
  return finish(o, 0.8)
}
const midis = (parts: (Note | null)[][]) => [...new Set(parts.flat().flatMap(n => n ? [n.midi] : []))]

export interface MusicBank { drums: Record<Drum, Samples[]>; high: Map<number, Samples>; low: Map<number, Samples> }
export async function renderMusic(): Promise<MusicBank> {
  const bank: MusicBank = { drums: {} as MusicBank['drums'], high: new Map(), low: new Map() }
  for (const name of Object.keys(DRUMS) as Drum[]) { bank.drums[name] = [0, 1, 2].map(DRUMS[name]); await breathe() }
  for (const m of midis(ARPEGGIO)) { bank.high.set(m, gayageum(m)); await breathe() }
  for (const m of midis([...GEOMUNGO, ...GEOMUNGO_FAST])) { bank.low.set(m, geomungo(m)); await breathe() }
  return bank
}

// ---------- Sustained voices ----------
interface Timbre {
  wave: PeriodicWave; buzz: PeriodicWave
  buzzLevel: number; breath: number; breathAt: number // breath band as a multiple of the note
  vibrato: number; rate: number                       // cents, Hz
  attack: number; release: number; pan: number
}
interface Bus { gain: GainNode; live: Set<AudioScheduledSourceNode> }

const FADE = 2

export function createMusic(ctx: BaseAudioContext, out: AudioNode, bank: MusicBank) {
  const wave = (count: number, amp: (n: number) => number) => {
    const im = Float32Array.from({ length: count + 1 }, (_, n) => n ? amp(n) : 0)
    return ctx.createPeriodicWave(new Float32Array(count + 1), im)
  }
  const bump = (n: number, centre: number, width: number) => Math.exp(-(((n - centre) / width) ** 2))
  const daegeum: Timbre = {
    wave: wave(6, n => [1, 0.42, 0.3, 0.1, 0.06, 0.03][n - 1]), buzz: wave(14, n => n < 4 ? 0 : bump(n, 6, 3.5)), // 청: the reed membrane sizzles above the tone
    buzzLevel: 0.07, breath: 0.5, breathAt: 1.5, vibrato: 48, rate: 4.8, attack: 0.09, release: 0.12, pan: -0.15,
  }
  const taepyeongso: Timbre = {
    wave: wave(18, n => 0.35 / n + bump(n, 3, 1.8)), buzz: wave(18, n => bump(n, 7, 4)),
    buzzLevel: 0.25, breath: 0.08, breathAt: 3, vibrato: 65, rate: 5.8, attack: 0.03, release: 0.05, pan: 0.2,
  }
  const ajaeng: Timbre = {
    wave: wave(36, n => 1 / n + 0.35 * bump(n, 5, 2.5)), buzz: wave(36, n => n < 6 ? 0 : Math.exp(-n / 12)),
    buzzLevel: 0.16, breath: 0.45, breathAt: 7, vibrato: 42, rate: 4.2, attack: 0.35, release: 0.35, pan: 0,
  }
  const hiss = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), h = hiss.getChannelData(0)
  for (let i = 0; i < h.length; i++) h[i] = Math.random() * 2 - 1

  const drums = Object.fromEntries(Object.entries(bank.drums).map(([k, v]) => [k, v.map(s => toBuffer(ctx, s))])) as Record<Drum, AudioBuffer[]>
  const strings = (m: Map<number, Samples>) => new Map([...m].map(([k, s]) => [k, toBuffer(ctx, s)]))
  const high = strings(bank.high), low = strings(bank.low)

  let state: State = 'silence', bus: Bus | undefined, next = 0, bar = 0

  function track(source: AudioScheduledSourceNode, ...nodes: AudioNode[]) {
    const own = bus!
    own.live.add(source)
    source.onended = () => {
      own.live.delete(source); source.disconnect(); nodes.forEach(n => n.disconnect())
      if (own !== bus && !own.live.size) own.gain.disconnect() // last note of a faded state
    }
  }
  function shot(buffer: AudioBuffer, t: number, volume: number, pan: number) {
    const src = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner()
    src.buffer = buffer; g.gain.value = volume; p.pan.value = pan
    src.connect(g).connect(p).connect(bus!.gain)
    track(src, g, p)
    src.start(t)
    return src
  }
  function drum(name: Drum, t: number, volume: number) {
    const pan = { kung: -0.25, deok: 0.3, great: 0, buk: 0, rim: 0.15 }[name]
    shot(drums[name][Math.floor(Math.random() * 3)], t + rand(0, 0.007), volume * rand(0.82, 1), pan).playbackRate.value = rand(0.98, 1.02)
  }
  function pluck(set: Map<number, AudioBuffer>, t: number, n: Note, volume: number) {
    const src = shot(set.get(n.midi)!, t + rand(0, 0.008), volume * rand(0.85, 1), set === low ? -0.1 : 0.2), bend = src.detune
    bend.setValueAtTime(35, t); bend.setTargetAtTime(0, t, 0.03) // string pulled sharp by the attack
    if (n.art.includes("'")) bend.setTargetAtTime(-100, t + 0.16, 0.03)
    if (n.art.includes('~')) for (let i = 0; i < 7; i++) bend.setTargetAtTime(i % 2 ? 0 : 55, t + 0.18 + i * 0.1, 0.035)
  }
  /** One breath or bow stroke: a single set of oscillators glides through the whole phrase. */
  function sing(t: number, phrase: Note[], beat: number, k: Timbre, volume: number) {
    const base = phrase[0].midi, f = hz(base)
    const tone = ctx.createOscillator(), edge = ctx.createOscillator(), vib = ctx.createOscillator()
    const pitch = ctx.createConstantSource(), air = ctx.createBufferSource(), band = ctx.createBiquadFilter()
    const [cents, depth, edgeGain, airGain, amp] = Array.from({ length: 5 }, () => ctx.createGain())
    const pan = ctx.createStereoPanner()
    tone.setPeriodicWave(k.wave); edge.setPeriodicWave(k.buzz)
    tone.frequency.value = edge.frequency.value = f
    vib.frequency.value = k.rate * rand(0.94, 1.06); depth.gain.value = 0
    air.buffer = hiss; air.loop = true; band.type = 'bandpass'; band.frequency.value = f * k.breathAt; band.Q.value = 1.2
    edgeGain.gain.value = 0; airGain.gain.value = 0; amp.gain.value = 0; pan.pan.value = k.pan
    pitch.connect(cents); vib.connect(depth).connect(cents)
    for (const target of [tone, edge, band]) cents.connect(target.detune)
    tone.connect(amp); edge.connect(edgeGain).connect(amp); air.connect(band).connect(airGain).connect(amp)
    amp.connect(pan).connect(bus!.gain)

    let at = t
    pitch.offset.value = -60
    phrase.forEach((n, i) => {
      const d = n.beats * beat, cent = (n.midi - base) * 100, has = (a: string) => n.art.includes(a), strong = has("'") || has('~')
      if (has('^')) { pitch.offset.setTargetAtTime(cent - 200, at, 0.012); pitch.offset.setTargetAtTime(cent, at + Math.min(0.13, d / 3), 0.02) }
      else pitch.offset.setTargetAtTime(cent + (has("'") ? 20 : 0), at, 0.03)
      if (has("'")) pitch.offset.setTargetAtTime(cent - 100, at + d * 0.42, 0.025)
      if (has('_')) pitch.offset.setTargetAtTime(cent - 250, at + d * 0.72, d * 0.12)
      depth.gain.setTargetAtTime(k.vibrato * 0.1, at, 0.04)
      if (d > 0.5) depth.gain.setTargetAtTime(k.vibrato * (has('~') ? 1 : 0.3), at + d * 0.3, 0.18)
      amp.gain.setTargetAtTime(volume * (strong ? 1 : 0.82), at, i ? 0.035 : k.attack)
      amp.gain.setTargetAtTime(volume * 0.62, at + d * 0.55, d * 0.22)
      edgeGain.gain.setTargetAtTime(k.buzzLevel * (strong ? 1.5 : 0.7), at, 0.06)
      airGain.gain.setTargetAtTime(k.breath, at, 0.01); airGain.gain.setTargetAtTime(k.breath * 0.4, at + 0.07, 0.09)
      at += d
    })
    amp.gain.setTargetAtTime(0, at, k.release)
    const end = at + k.release * 9
    for (const s of [tone, edge, vib, pitch, air]) { s.start(t); s.stop(end) }
    track(tone, cents, depth, edgeGain, band, airGain, amp, pan)
    for (const s of [edge, vib, pitch, air]) track(s)
  }
  const length = (phrase: Note[]) => phrase.reduce((sum, n) => sum + n.beats, 0)

  function strokes(t: number, pattern: string, step: number, v: number) {
    [...pattern].forEach((c, i) => {
      const at = t + i * step, a = v * (i === 0 ? 1.1 : i % 3 ? 0.8 : 0.95)
      if (c === 'B') drum('great', at, a)
      if (c === 'D' || c === 'K') drum('kung', at, a * 0.8)
      if (c === 'D' || c === 'd') drum('deok', at, a * 0.5)
      if (c === 'B') drum('deok', at, a * 0.3)
      if (c === 'x') drum('rim', at, a * 0.45)
      if (c === 'r') { drum('deok', at, a * 0.28); drum('deok', at + step / 2, a * 0.42) }
    })
  }
  const riff = (t: number, notes: (Note | null)[], step: number, v: number, set = low) =>
    notes.forEach((n, i) => n && pluck(set, t + i * step, n, v * (i ? 0.85 : 1)))

  /** Each state writes one bar (or phrase) at time t and returns its length in seconds. */
  const play: Record<Exclude<State, 'silence'>, (t: number, bar: number) => number> = {
    explore(t, bar) {
      const phrase = WANDER[(bar * 2 + (bar / 5 | 0)) % WANDER.length], beat = rand(0.72, 0.82)
      sing(t + 1, phrase, beat, daegeum, 0.125)
      return 1 + length(phrase) * beat + rand(4.5, 8)
    },
    tension(t, bar) {
      sing(t, line(['A1~:8.5', 'A1:4.5 C2\':4'][bar % 2]), 1, ajaeng, 0.2)
      if (bar % 2) sing(t + 1.5, line('E2~:6'), 1, ajaeng, 0.09)
      drum('buk', t + 0.6, 0.5)
      if (bar % 2) drum('buk', t + 5.1, 0.32)
      else pluck(low, t + 4.4, line(['A1~', 'E2~'][bar / 2 % 2])[0], 0.32)
      return 7.5
    },
    combat(t, bar) {
      const step = 0.195
      strokes(t, JAJINMORI[bar % 4], step, 0.65)
      if (bar % 4 === 0) drum('buk', t, 0.55)
      riff(t, GEOMUNGO[bar % 4], step, 0.55)
      return step * 12
    },
    boss(t, bar) {
      const step = 0.185
      strokes(t, BOSS[bar % 4], step, 0.55)
      riff(t, GEOMUNGO[bar % 4], step, 0.5)
      if (bar % 2 === 0) {
        sing(t, line(bar % 4 ? 'E2:12 D2:6 E2:5' : 'A1:18 G1:5'), step, ajaeng, 0.12)
        if (bar % 8 > 1) sing(t, LAMENT[(bar / 2 | 0) % 2], step, ajaeng, 0.13)
      }
      return step * 12
    },
    bossPhase2(t, bar) {
      const step = 0.15
      strokes(t, HWIMORI[bar % 4], step, 0.55)
      riff(t, GEOMUNGO_FAST[bar % 4], step, 0.5)
      if (bar % 4 === 0) sing(t, line('A1:16 C2\':8 A1:7'), step, ajaeng, 0.12)
      if (bar % 4 === 0 && bar % 16 < 12) sing(t + step * 8, CRY[(bar / 4 | 0) % 3], step * 1.2, taepyeongso, 0.075)
      return step * 8
    },
    ending(t, bar) {
      const beat = 0.68
      riff(t, ARPEGGIO[bar % 4], beat, 0.42, high)
      if (bar % 10 > 1) sing(t, FAREWELL[bar % 10 - 2], beat, daegeum, 0.12)
      return beat * 8
    },
  }

  function tick() {
    if (state === 'silence') return
    if (next < ctx.currentTime) next = ctx.currentTime + 0.05
    while (next < ctx.currentTime + 0.35) next += play[state](next, bar++)
  }
  return {
    tick,
    setState(value: State) {
      if (value === state) return
      const now = ctx.currentTime, old = bus
      if (old) {
        old.gain.gain.cancelScheduledValues(now); old.gain.gain.setValueAtTime(old.gain.gain.value, now); old.gain.gain.linearRampToValueAtTime(0, now + FADE)
        for (const s of old.live) s.stop(now + FADE + 0.05)
      }
      state = value; bus = undefined; next = now + 0.05; bar = 0
      if (value === 'silence') return
      const gain = ctx.createGain()
      bus = { gain, live: new Set() }
      gain.gain.setValueAtTime(0.4, now); gain.gain.linearRampToValueAtTime(1, now + FADE) // nothing sounds on this bus yet, so the first drum may land with weight
      gain.connect(out)
      tick()
    },
  }
}
