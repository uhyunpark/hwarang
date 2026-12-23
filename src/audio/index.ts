import type { AudioSys } from '../contracts'
import { rand } from './dsp'
import { createMusic, renderMusic } from './music'
import { createSfx, renderSfx } from './sfx'

/** Open field: a few scattered early reflections, then a short tail that darkens as it fades. */
function fieldImpulse(ctx: BaseAudioContext) {
  const b = ctx.createBuffer(2, ctx.sampleRate * 1.3, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch)
    let low = 0
    for (let i = 0; i < d.length; i++) {
      const t = i / ctx.sampleRate
      low += (0.75 * Math.exp(-t * 3.5) + 0.04) * (Math.random() * 2 - 1 - low)
      d[i] = low * Math.exp(-t * 5.5) * Math.min(1, t / 0.02) * Math.min(1, (1.3 - t) / 0.1)
    }
    for (let i = 0; i < 7; i++) d[Math.floor(rand(0.011, 0.09) * ctx.sampleRate)] += rand(-1, 1) * 1.6
  }
  return b
}
/** Long pinkish loop whose ends are cross-faded. */
function windNoise(ctx: BaseAudioContext) {
  const n = ctx.sampleRate * 9, lap = ctx.sampleRate, b = ctx.createBuffer(2, n, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const raw = new Float32Array(n + lap), d = b.getChannelData(ch)
    let a = 0, c = 0
    for (let i = 0; i < raw.length; i++) { const w = Math.random() * 2 - 1; a += 0.02 * (w - a); c += 0.2 * (w - c); raw[i] = a * 2.5 + c * 0.6 + w * 0.12 }
    for (let i = 0; i < n; i++) { const u = Math.min(1, i / lap); d[i] = raw[i] * Math.sqrt(u) + (u < 1 ? raw[n + i] * Math.sqrt(1 - u) : 0) }
  }
  return b
}
/** Transparent up to 0.7, then rounds off below 1. */
const ceiling = Float32Array.from({ length: 2049 }, (_, i) => {
  const x = i / 1024 - 1, a = Math.abs(x)
  return Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.27 * Math.tanh((a - 0.7) / 0.27))
})

function build(ctx: AudioContext, sfx: Awaited<ReturnType<typeof renderSfx>>, score: Awaited<ReturnType<typeof renderMusic>>) {
  const gain = (value: number, to: AudioNode) => { const g = ctx.createGain(); g.gain.value = value; g.connect(to); return g }
  const mute = gain(0, ctx.destination)
  const shaper = ctx.createWaveShaper(), comp = ctx.createDynamicsCompressor()
  shaper.curve = ceiling; shaper.connect(mute)
  comp.threshold.value = -7; comp.knee.value = 6; comp.ratio.value = 8; comp.attack.value = 0.002; comp.release.value = 0.16
  comp.connect(gain(1.05, shaper)) // takes back the compressor's built-in make-up gain
  const reverb = ctx.createConvolver()
  reverb.buffer = fieldImpulse(ctx); reverb.connect(comp)

  const hits = gain(0.85, comp)
  hits.connect(gain(0.22, reverb))
  const dulled = ctx.createBiquadFilter(), bed = gain(1, comp) // music and wind; hits stay clear in slow motion
  dulled.type = 'lowpass'; dulled.frequency.value = 18000; dulled.Q.value = 0.5
  dulled.connect(bed)
  const music = gain(0.8, dulled)
  music.connect(gain(0.35, reverb))

  const air = ctx.createBufferSource(), body = ctx.createBiquadFilter(), grass = ctx.createBiquadFilter()
  const bodyGain = gain(0, dulled), grassGain = gain(0, dulled)
  air.buffer = windNoise(ctx); air.loop = true
  body.type = 'bandpass'; body.Q.value = 0.6; body.frequency.value = 320
  grass.type = 'bandpass'; grass.Q.value = 0.5; grass.frequency.value = 3400
  air.connect(body).connect(bodyGain); air.connect(grass).connect(grassGain)
  air.start()
  for (const [rate, depth] of [[0.083, 90], [0.137, 60]]) { // the pitch of the wind wanders
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.frequency.value = rate; g.gain.value = depth
    o.connect(g).connect(body.frequency); o.start()
  }
  return { mute, dulled, bed, body, bodyGain, grassGain, play: createSfx(ctx, hits, sfx), score: createMusic(ctx, music, score) }
}

export function createAudio(): AudioSys {
  const banks = Promise.all([renderSfx(), renderMusic()]) // starts now, so it is usually ready by the first click
  let ctx: AudioContext | undefined, rig: ReturnType<typeof build> | undefined, ready: Promise<void> | undefined
  let wind = 0, slow = 1, muted = false, rustleAt = 0
  let state: Parameters<AudioSys['setMusic']>[0] = 'silence'

  const applyMute = () => rig?.mute.gain.setTargetAtTime(muted ? 0 : 1, ctx!.currentTime, 0.025)
  function applyWind() {
    if (!rig) return
    rig.bodyGain.gain.setTargetAtTime(0.05 + 0.17 * wind, ctx!.currentTime, 0.7)
    rig.body.frequency.setTargetAtTime(260 + 170 * wind, ctx!.currentTime, 0.9)
  }
  function tick() {
    if (!rig || ctx!.state !== 'running') return
    rig.score.tick()
    const now = ctx!.currentTime
    if (now < rustleAt) return
    const g = rig.grassGain.gain, peak = (0.03 + 0.1 * wind) * rand(0.4, 1), rise = rand(0.5, 1.2)
    g.setTargetAtTime(peak, now, rise / 3); g.setTargetAtTime(peak * 0.12, now + rise, rand(0.5, 0.9))
    rustleAt = now + rand(3, 6.5)
  }

  return {
    unlock: () => ready ??= (async () => {
      ctx = new AudioContext()
      const follow = () => void (document.hidden ? ctx!.suspend() : ctx!.resume())
      document.addEventListener('visibilitychange', follow)
      follow()
      rig = build(ctx, ...await banks)
      applyMute(); applyWind()
      rig.score.setState(state)
      setInterval(tick, 80)
    })(),
    play(name, opts) { if (ctx?.state === 'running') rig?.play(name, opts) },
    setWind(strength) { // called every frame: only real changes reach the audio thread
      const w = Math.max(0, Math.min(2, strength))
      if (Math.abs(w - wind) >= 0.04) { wind = w; applyWind() }
    },
    setMusic(value) { state = value; rig?.score.setState(value) },
    setSlowmo(v) {
      if (v === slow) return
      slow = v
      if (!rig) return
      const u = Math.max(0, Math.min(1, v)), now = ctx!.currentTime
      rig.dulled.frequency.setTargetAtTime(500 * 36 ** u, now, u < 1 ? 0.05 : 0.2)
      rig.bed.gain.setTargetAtTime(0.6 + 0.4 * u, now, 0.1)
    },
    setMuted(m) { muted = m; applyMute() },
  }
}
