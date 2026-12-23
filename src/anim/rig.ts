import {
  Box3, Color, Matrix4, Mesh, MeshStandardMaterial, Object3D, Quaternion, Vector3, type Material, type SkinnedMesh,
} from 'three'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'
import type { AttackClip, CharacterId, CharacterRig, HoldClip, OneShotClip, Wind } from '../contracts'
import { ATTACK, BLOCK, GUARD, HOLD, ONESHOT, RELAXED, RUN, RUN_MID, SPEAR_ATTACK, SPEAR_BLOCK, SPEAR_GUARD, SPEAR_HOLD, SPEAR_ONESHOT, SPEAR_RUN, STANDOFF, type Key } from './clips'
import { compile, footPose, type Env, type Pose, type Style } from './pose'
import {
  FIST, FK, FOOT_L, FOOT_R, GRIP, HIP, PARENTS, SCAB, SIZE, align, gripArm, mix, normalize, sample, twoBone, type Frame, type Track,
} from './solve'
import { Springs } from './springs'

interface Character { style: Style; guard: Pose; breath: number; nerves: number }
const CHARACTER: Record<CharacterId, Character> = {
  hwarang: { guard: GUARD.hwarang, style: { h: 0, hunch: 0, width: 0, look: 0 }, breath: 1, nerves: 0 },
  soldier: { guard: GUARD.soldier, style: { h: -0.02, hunch: 9, width: 0.06, look: 3 }, breath: 1.35, nerves: 1 },
  spearman: { guard: SPEAR_GUARD, style: { h: -0.02, hunch: 7, width: 0.04, look: 3 }, breath: 1.25, nerves: 0.8 },
  gyebaek: { guard: GUARD.gyebaek, style: { h: 0.01, hunch: -1, width: 0.14, look: 0 }, breath: 0.7, nerves: 0 },
}

type Live = 'locomotion' | 'block' | 'standoff'
type Timed = keyof typeof HOLD
type Compiled = { t: number; f: Frame }[]
/** Everything shared by the instances of one character. */
export interface Kit {
  id: CharacterId
  body: Object3D
  weapon: Object3D
  spear: boolean
  char: Character
  rest: Record<string, Vector3>
  restQ: Record<string, Quaternion>
  env: Env
  live: Record<Live | 'run' | 'runMid' | 'relaxed', Frame>
  attack: Record<AttackClip, Compiled>
  oneShot: Record<OneShotClip, Compiled>
  hold: Record<Timed, Compiled>
}

const X90 = new Quaternion(Math.SQRT1_2, 0, 0, Math.SQRT1_2)
const RESTS: Record<string, [number, number, number]> = { ribbon1: [0, 1.62, -0.12] }

/** Scabbard axis from its geometry: mouth = the end nearer the front/top. */
function findSheath(body: Object3D, bladeBase: number): Env['sheath'] {
  const part = body.getObjectByName('scabbard')
  if (!part) return null
  const pts: Vector3[] = []
  part.traverse(o => {
    const g = (o as Mesh).geometry
    if (!g) return
    const p = g.attributes.position
    for (let i = 0; i < p.count; i++) pts.push(new Vector3().fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld))
  })
  if (!pts.length) return null
  const far = (from: Vector3) => pts.reduce((a, b) => (b.distanceToSquared(from) > a.distanceToSquared(from) ? b : a))
  const a = far(pts[0]), b = far(a)
  const cap = (p: Vector3) => { const near = pts.filter(o => o.distanceTo(p) < 0.06); return near.reduce((s, o) => s.add(o), new Vector3()).divideScalar(near.length) }
  let mouth = cap(a), end = cap(b)
  if (end.z + end.y > mouth.z + mouth.y) [mouth, end] = [end, mouth]
  const axis = end.clone().sub(mouth).normalize()
  return { axis, grip: mouth.clone().addScaledVector(axis, -bladeBase - 0.01), hold: mouth.clone().addScaledVector(axis, 0.07) }
}

export function createKit(id: CharacterId, body: Object3D, weapon: Object3D): Kit {
  const char = CHARACTER[id], rest: Kit['rest'] = {}, restQ: Kit['restQ'] = {}
  body.updateMatrixWorld(true)
  for (const name of ['root', ...Object.keys(PARENTS)]) {
    const b = body.getObjectByName(name)
    if (!b) { if (name === 'root') { rest.root = new Vector3(); restQ.root = new Quaternion() } continue }
    rest[name] = b.getWorldPosition(new Vector3()); restQ[name] = b.getWorldQuaternion(new Quaternion())
  }
  for (const k in RESTS) if (rest[k] && !rest[k].lengthSq()) rest[k].set(...RESTS[k])
  weapon.updateMatrixWorld(true)
  const y = (n: string, d: number) => weapon.getObjectByName(n)?.getWorldPosition(new Vector3()).y ?? d
  const spear = id === 'spearman', box = new Box3().setFromObject(weapon), base = y('blade_base', 0.12), butt = -box.min.y
  const env: Env = {
    rest, style: char.style, tip: y('blade_tip', box.max.y), butt,
    grip2: spear ? 0.52 : -Math.min(0.1, Math.max(0.06, butt - 0.05)), sheath: spear ? null : findSheath(body, base),
  }
  const pose = (p: Pose, name: string) => compile(p, env, `${id}.${name}`)
  const guard = pose(char.guard, 'guard')
  const keys = (ks: Key[], name: string): Compiled => ks.map(([t, p]) => ({ t, f: p === 'G' ? guard : pose(p, `${name}@${t}`) }))
  const all = <C extends string>(base: Record<C, Key[]>, over: Partial<Record<C, Key[]>>) =>
    Object.fromEntries(Object.entries<Key[]>(base).map(([c, k]) => [c, keys((spear && over[c as C]) || k, c)])) as Record<C, Compiled>
  return {
    id, body, weapon, spear, char, rest, restQ, env,
    live: {
      locomotion: guard, block: pose(spear ? SPEAR_BLOCK : BLOCK, 'block'), standoff: spear ? guard : pose(STANDOFF, 'standoff'),
      run: pose(spear ? SPEAR_RUN : RUN, 'run'), runMid: pose(spear ? SPEAR_RUN : RUN_MID, 'runMid'), relaxed: pose(RELAXED, 'relaxed'),
    },
    attack: all(ATTACK, SPEAR_ATTACK), oneShot: all(ONESHOT, SPEAR_ONESHOT), hold: all(HOLD, SPEAR_HOLD),
  }
}

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2))
const qa = new Quaternion(), qb = new Quaternion(), qc = new Quaternion(), va = new Vector3(), vb = new Vector3(), vc = new Vector3(), vd = new Vector3()
const q1 = new Quaternion(), q2 = new Quaternion(), q3 = new Quaternion(), m4 = new Matrix4()

/** Rotation vector taking quaternion b to a (both at offset i). */
function delta(a: Frame, b: Frame, i: number, out: Vector3) {
  qa.fromArray(a as unknown as number[], i).multiply(qb.fromArray(b as unknown as number[], i).invert())
  if (qa.w < 0) qa.set(-qa.x, -qa.y, -qa.z, -qa.w)
  const s = Math.hypot(qa.x, qa.y, qa.z)
  return out.set(qa.x, qa.y, qa.z).multiplyScalar(s < 1e-6 ? 2 : (2 * Math.atan2(s, qa.w)) / s)
}
function rotate(f: Frame, i: number, r: Vector3) {
  const a = r.length()
  if (a < 1e-6) return
  qa.setFromAxisAngle(vd.copy(r).divideScalar(a), a).multiply(qb.fromArray(f as unknown as number[], i)).toArray(f as unknown as number[], i)
}
const euler = (f: Frame, bone: number, pitch: number, yaw: number, roll: number) => rotate(f, bone * 4, vc.set(pitch, yaw, roll))

interface Action { track: Track; warp: number[] | null; time: number; total: number; clip: string; hold: boolean; feet: 'lock' | 'free' }
interface FootState { dx: number; dz: number; lift: number; t: number; dur: number; sx: number; sz: number }

export class Rig implements CharacterRig {
  readonly root = new Object3D()
  private inner = new Object3D()
  private bones: Record<string, Object3D> = {}
  private bindInv: Record<string, Quaternion> = {}
  private weapon: Object3D
  private inHand = new Matrix4()
  private inSheath: Matrix4 | null = null
  private sheathed = false
  private relaxed = false
  private base: Object3D
  private tip: Object3D
  private mats: { m: MeshStandardMaterial; c: Color; i: number }[] = []
  private springs: Springs

  private action: Action | null = null
  private live: Live = 'locomotion'
  private resume: { live: Live } | { timed: Timed } = { live: 'locomotion' }
  private liveTime = 1
  private tgt = new Float32Array(SIZE)
  private out = new Float32Array(SIZE)
  private last = new Float32Array(SIZE)
  private started = false
  // Inertial blending: offset + velocity per joint, decayed by a critically damped spring.
  private off = Array.from({ length: FK.length + 1 }, () => new Vector3())
  private vel = Array.from({ length: FK.length + 1 }, () => new Vector3())
  private speedOf = Array.from({ length: FK.length + 1 }, () => new Vector3())
  private blendT = 9
  private omega = 35

  private feet: FootState[] = [0, 1].map(() => ({ dx: 0, dz: 0, lift: 0, t: 1, dur: 0.15, sx: 0, sz: 0 }))
  private prevRoot = new Matrix4()
  private walking = false
  private move = { x: 0, z: 0 }
  private v = { x: 0, z: 0 }
  private twist = 0
  private leanX = 0
  private leanZ = 0
  private phase = Math.random()
  private time = Math.random() * 20
  private dodgeDir = { x: 0, z: 1 }
  private P: Record<string, Vector3> = {}
  private D: Record<string, Quaternion> = {}

  constructor(private kit: Kit) {
    const model = cloneSkinned(kit.body), weapon = kit.weapon.clone(true)
    this.root.name = kit.id
    this.root.add(this.inner); this.inner.add(model)
    const own = new Map<Material, Material>()
    for (const part of [model, weapon]) part.traverse(o => {
      const mesh = o as SkinnedMesh
      if (!mesh.isMesh) return
      mesh.castShadow = mesh.receiveShadow = true
      mesh.frustumCulled = false
      const copy = (m: Material) => { if (!own.has(m)) own.set(m, m.clone()); return own.get(m)! }
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(copy) : copy(mesh.material)
    })
    for (const m of own.values()) if ('emissive' in m) { const s = m as MeshStandardMaterial; this.mats.push({ m: s, c: s.emissive.clone(), i: s.emissiveIntensity }) }

    for (const n of ['root', ...Object.keys(PARENTS)]) {
      const b = model.getObjectByName(n)
      this.P[n] = kit.rest[n]?.clone() ?? new Vector3(); this.D[n] = new Quaternion()
      if (!b) continue
      this.bones[n] = b
      if (n !== 'root') this.bindInv[n] = b.parent!.getWorldQuaternion(new Quaternion()).premultiply(this.inner.getWorldQuaternion(qa).invert()).invert()
    }
    // Weapon sockets, computed in rest-pose model space.
    const socket = (bone: string, pos: Vector3, q: Quaternion) =>
      m4.compose(kit.rest[bone], kit.restQ[bone], new Vector3(1, 1, 1)).invert().multiply(new Matrix4().compose(pos, q, new Vector3(1, 1, 1))).clone()
    this.inHand = socket('hand_R', kit.rest.hand_R.clone().add(va.set(0, -FIST, 0)), X90)
    const sh = kit.env.sheath
    if (sh) {
      const zAxis = new Vector3(0, -1, 0).addScaledVector(sh.axis, sh.axis.y).normalize(), xAxis = new Vector3().crossVectors(sh.axis, zAxis)
      this.inSheath = socket('hips', sh.grip, new Quaternion().setFromRotationMatrix(m4.makeBasis(xAxis, sh.axis, zAxis)))
    }
    this.weapon = weapon
    weapon.matrixAutoUpdate = false
    this.setSheathed(false)
    this.base = weapon.getObjectByName('blade_base') ?? weapon
    this.tip = weapon.getObjectByName('blade_tip') ?? weapon
    this.springs = new Springs(kit.rest)
    this.out.set(kit.live.locomotion); this.last.set(this.out)
  }

  private setSheathed(on: boolean) {
    this.sheathed = on && !!this.inSheath
    this.weapon.matrix.copy(this.sheathed ? this.inSheath! : this.inHand)
    this.bones[this.sheathed ? 'hips' : 'hand_R'].add(this.weapon)
    this.weapon.matrixWorldNeedsUpdate = true
  }

  // ---------- Commands ----------
  attack(clip: AttackClip, windup: number, active: number, recovery: number) {
    if (clip !== 'iai') this.setSheathed(false)
    this.relaxed = false
    this.start(clip, this.kit.attack[clip], [windup, active, recovery], windup + active + recovery, 'lock')
    this.resume = { live: this.live === 'block' && !this.isTimedResume() ? 'block' : 'locomotion' }
  }
  oneShot(clip: OneShotClip, duration: number) {
    if (clip !== 'sheathe') { this.setSheathed(false); this.relaxed = false }
    if (clip === 'dodge' || clip === 'dodgeBack') {
      const l = Math.hypot(this.move.x, this.move.z)
      this.dodgeDir = clip === 'dodgeBack' ? { x: 0, z: -0.5 } : l > 0.3 ? { x: this.move.x / l, z: this.move.z / l } : { x: 0, z: 1 }
    }
    const stay = clip !== 'getup' && clip !== 'heal' && clip !== 'sheathe' && this.resume
    const scaled = this.kit.oneShot[clip].map(k => ({ t: k.t * duration, f: k.f }))
    this.start(clip, scaled, null, duration, clip.startsWith('dodge') ? 'free' : 'lock')
    this.resume = stay && ('timed' in stay ? stay.timed === 'stagger' : stay.live !== 'standoff') ? stay : { live: 'locomotion' }
  }
  hold(clip: HoldClip, fade = 0.12) {
    if (clip === 'locomotion' || clip === 'block' || clip === 'standoff') {
      if (!this.action && this.live === clip && this.started) return
      if (clip === 'locomotion' ? !this.relaxed : clip === 'block') this.setSheathed(false)
      if (clip !== 'locomotion') this.relaxed = false
      this.toLive(clip, fade)
      this.resume = { live: clip }
      return
    }
    if (this.action?.clip === clip) return
    this.setSheathed(false); this.relaxed = false
    this.start(clip, this.kit.hold[clip], null, Infinity, 'free')
    this.resume = { timed: clip }
  }
  private isTimedResume() { return 'timed' in this.resume }
  setMove(vx: number, vz: number) { this.move.x = vx; this.move.z = vz }

  private start(clip: string, keys: Compiled, warp: number[] | null, total: number, feet: 'lock' | 'free') {
    // First key = whatever the body is doing right now.
    const k0 = this.out.slice(), [l, r] = this.feet
    k0[FOOT_L] += l.dx; k0[FOOT_L + 1] += l.lift; k0[FOOT_L + 2] += l.dz; k0[FOOT_R] += r.dx; k0[FOOT_R + 1] += r.lift; k0[FOOT_R + 2] += r.dz
    k0[FOOT_L + 3] = wrap(k0[FOOT_L + 3]); k0[FOOT_R + 3] = wrap(k0[FOOT_R + 3])
    const track: Track = { t: [0], k: [k0] }
    for (const { t, f } of keys) { const k = f.slice(); align(k, track.k[track.k.length - 1]); track.t.push(t); track.k.push(k) }
    this.action = { track, warp, time: 0, total, clip, hold: total === Infinity, feet }
    this.walking = false
    for (let i = 0; i < this.off.length; i++) { this.off[i].set(0, 0, 0); this.vel[i].copy(this.speedOf[i]).multiplyScalar(0.55) }
    this.blendT = 0; this.omega = 32
    for (const f of this.feet) { f.dx = f.dz = f.lift = 0; f.t = 1 }
  }
  private toLive(clip: Live, fade: number) {
    this.action = null; this.live = clip; this.liveTime = 0
    this.pendingFade = Math.max(0.02, fade)
  }
  private pendingFade = 0

  // ---------- Frame ----------
  update(dt: number, wind: Wind) {
    dt = Math.min(Math.max(dt, 0), 0.1)
    this.root.updateWorldMatrix(true, false)
    this.time += dt; this.liveTime += dt
    const a = this.action
    if (a) {
      a.time += dt
      if (!a.hold && a.time >= a.total) {
        if ('timed' in this.resume) { const c = this.resume.timed; this.action = null; this.hold(c) } else this.toLive(this.resume.live, 0.2)
      }
    }
    this.smoothMove(dt)
    this.evaluate(dt)
    this.blend(dt)
    this.plantFeet(dt)
    if (dt > 1e-4) {
      for (let i = 0; i < FK.length; i++) delta(this.out, this.last, i * 4, this.speedOf[i]).divideScalar(dt).clampLength(0, 14)
      this.speedOf[FK.length].set(this.out[HIP] - this.last[HIP], this.out[HIP + 1] - this.last[HIP + 1], this.out[HIP + 2] - this.last[HIP + 2]).divideScalar(dt).clampLength(0, 3)
      this.last.set(this.out)
    }
    this.solve()
    this.springs.update(dt, wind, this.inner.matrixWorld.multiplyMatrices(this.root.matrixWorld, this.inner.matrix), this.P, this.D)
    this.write()
    this.started = true
  }

  private smoothMove(dt: number) {
    const k = 1 - Math.exp(-dt * 16), s = this.root.scale.y // the game may scale a character
    const ax = this.move.x / s - this.v.x, az = this.move.z / s - this.v.z
    this.v.x += ax * k; this.v.z += az * k
    const k2 = 1 - Math.exp(-dt * 9)
    this.leanX += (this.v.x + ax * 0.8 - this.leanX) * k2; this.leanZ += (this.v.z + az * 0.8 - this.leanZ) * k2
  }

  private evaluate(dt: number) {
    const f = this.tgt, { live, char, spear } = this.kit, a = this.action
    if (a) {
      let u = a.time
      if (a.warp) {
        const [w, c, r] = a.warp
        u = u < w ? u / w : u < w + c ? 1 + (u - w) / c : 2 + Math.min(1, (u - w - c) / Math.max(r, 1e-3))
        if (a.clip === 'iai' && this.sheathed && u >= 1) this.setSheathed(false)
      }
      if (a.clip === 'sheathe' && !this.sheathed && a.time > a.total * 0.68 && this.inSheath) { this.setSheathed(true); this.relaxed = true }
      const i = sample(a.track, u, f)
      // Feet that travel between two keys step instead of sliding.
      const T = a.track.t, K = a.track.k
      if (i < T.length - 1) {
        const p = K[i], n = K[i + 1], s = (u - T[i]) / (T[i + 1] - T[i])
        const far = (o: number) => p[o + 1] < 0.03 && n[o + 1] < 0.03 ? Math.hypot(n[o] - p[o], n[o + 2] - p[o + 2]) : 0
        const dl = far(FOOT_L), dr = far(FOOT_R), both = dl > 0.08 && dr > 0.08
        for (const [o, d, first] of [[FOOT_L, dl, dl > dr], [FOOT_R, dr, dl <= dr]] as const) {
          if (d < 0.05) continue
          const w = both ? Math.min(1, Math.max(0, first ? s / 0.55 : (s - 0.45) / 0.55)) : s, e = smooth(0, 1, w), up = Math.sin(Math.PI * w)
          f[o] = p[o] + (n[o] - p[o]) * e; f[o + 2] = p[o + 2] + (n[o + 2] - p[o + 2]) * e; f[o + 3] = p[o + 3] + (n[o + 3] - p[o + 3]) * e
          f[o + 1] += Math.min(0.12, 0.28 * d) * up; f[o + 4] += Math.min(0.5, d) * up * (1 - w)
        }
      }
      if (a.clip === 'dodge' || a.clip === 'dodgeBack') {
        const e = Math.sin(Math.PI * Math.min(1, a.time / a.total)) ** 0.7 * 0.42
        vc.set(this.dodgeDir.z * e, 0, -this.dodgeDir.x * e); rotate(f, 0, vc)
      }
    } else {
      const speed = Math.hypot(this.v.x, this.v.z)
      if (this.live === 'standoff' && !this.sheathed && this.inSheath && this.liveTime > 0.1) this.setSheathed(true)
      f.set(this.live === 'locomotion' && this.relaxed ? live.relaxed : live[this.live])
      if (this.live === 'locomotion' && !this.relaxed) { const w = smooth(3.7, 4.9, speed); if (w > 0.5) mix(live.runMid, live.run, w * 2 - 1, f); else if (w > 0) mix(f, live.runMid, w * 2, f) }
      if (this.live !== 'standoff') this.gait(f, speed, dt)
    }
    // Breath, weight shift and nerves ride on everything except the dead.
    const dead = a && (a.clip === 'death' || a.clip === 'executed') ? 1 - smooth(0.6, 1.4, a.time) : 1
    const calm = (a && !a.hold ? 0.25 : 1) * dead, b = Math.sin(this.time * 1.9 * (0.8 + char.breath * 0.2)) * char.breath * calm * (a?.hold ? 1.8 : 1)
    euler(f, 2, -0.018 * b, 0, 0); euler(f, 1, 0.006 * b, 0, 0); euler(f, 4, 0.012 * b, 0, 0)
    f[HIP + 1] += 0.006 * b
    if (!a) {
      const s = Math.sin(this.time * 0.77) * char.breath
      f[HIP] += 0.014 * s; euler(f, 0, 0, 0.012 * s, -0.012 * s); euler(f, 8, 0.012 * Math.sin(this.time * 1.9 - 0.7), 0.012 * s, 0)
      if (char.nerves) {
        const n = char.nerves, t = this.time
        const j = Math.sin(t * 5.3) * Math.sin(t * 1.7) + 0.5 * Math.sin(t * 8.9 + 2)
        euler(f, 8, 0.018 * n * j, 0.022 * n * Math.sin(t * 3.1), 0); euler(f, 4, 0, 0.05 * n * Math.sin(t * 1.3) * Math.sin(t * 0.6), 0)
      }
      if (spear && this.live === 'locomotion') euler(f, 8, 0.008 * b, 0, 0)
    }
    normalize(f)
  }

  /** Directional leg cycle. Overwrites the feet and sways the body; everything scales with speed so it melts into the guard. */
  private gait(f: Frame, speed: number, dt: number) {
    const on = speed > 0.22
    if (on !== this.walking) this.rebase()
    this.walking = on
    const { x: vx, z: vz } = this.v
    const run = smooth(2.6, 4.4, speed), w = smooth(0.1, 1.1, speed)
    const dx = speed > 1e-3 ? vx / speed : 0, dz = speed > 1e-3 ? vz / speed : 1
    // The pelvis turns toward the travel direction (or away from it when backing up) so the legs rarely cross.
    const side = dz > -0.25 ? Math.atan2(dx, Math.max(dz, 0) + 0.35) : -Math.atan2(dx, -dz + 0.35)
    this.twist += (side * 0.62 * w - this.twist) * (1 - Math.exp(-dt * 10))
    if (!on) { euler(f, 0, 0, this.twist, 0); euler(f, 1, 0, -this.twist, 0); return }

    const lateral = Math.abs(dx)
    const period = (0.94 - 0.13 * Math.min(speed, 2.6) - 0.02 * Math.max(0, speed - 2.6)) * (1 - 0.18 * lateral) * (dz < 0 ? 0.9 : 1)
    const duty = 0.62 - 0.27 * run, reach = speed * duty * period
    this.phase = (this.phase + dt / period) % 1
    const wide = (this.relaxed ? 0.085 : 0.115 - 0.045 * run) + 0.05 * lateral * (1 - run)
    for (let i = 0; i < 2; i++) {
      const o = i ? FOOT_R : FOOT_L, sign = i ? -1 : 1, p = (this.phase + i * 0.5) % 1
      let along: number, lift = 0, pitch = 0
      if (p < duty) {
        const s = p / duty
        along = 0.5 - s
        pitch = (smooth(0.62, 1, s) * (0.35 + 0.35 * run) - (1 - smooth(0, 0.16, s)) * 0.24) * Math.max(0, dz)
      } else {
        // Swing: Hermite whose end slopes match the stance speed, so touchdown never skids.
        const s = (p - duty) / (1 - duty), m = -(1 - duty) / duty, s2 = s * s, s3 = s2 * s
        along = -0.5 * (2 * s3 - 3 * s2 + 1) + 0.5 * (3 * s2 - 2 * s3) + m * (2 * s3 - 3 * s2 + s)
        lift = Math.sin(Math.PI * Math.pow(s, 0.85)) * (0.07 + 0.03 * speed * Math.max(0.4, dz)) + run * 0.1 * Math.sin(Math.PI * Math.min(1, s * 1.7)) * Math.max(0, dz)
        pitch = ((1 - smooth(0, 0.62, s)) * (0.7 + 0.5 * run) - smooth(0.6, 1, s) * 0.24) * Math.max(0, dz)
      }
      const stagger = sign * 0.07 * lateral * (1 - run) // one foot passes in front when strafing
      const c = Math.cos(this.twist), sn = Math.sin(this.twist), lx = sign * wide, lz = -stagger
      f[o] = lx * c + lz * sn + dx * along * reach
      f[o + 2] = -lx * sn + lz * c + dz * along * reach + 0.02
      f[o + 1] = lift; f[o + 4] = pitch
      f[o + 3] = this.twist * 0.9 + sign * (0.16 - 0.1 * run)
    }
    const c1 = Math.cos(this.phase * Math.PI * 2 - duty * Math.PI), c2 = Math.cos(this.phase * Math.PI * 4 - duty * Math.PI * 2) // c1: left leg in mid-stance; c2: any leg
    f[HIP + 1] += w * ((1 - run) * (-0.028 + 0.016 * c2) + run * (-0.055 - 0.04 * c2))
    f[HIP] += w * 0.022 * c1 * (1 - 0.5 * run)
    const swing = Math.sin(this.phase * Math.PI * 2 + (0.5 - duty) * Math.PI) * w // + when the left leg is forward
    const twist = -swing * (0.09 + 0.12 * run) * Math.max(0.2, Math.abs(dz)) * Math.sign(dz || 1)
    // Lean into travel and acceleration about the horizontal axis square to it.
    const lean = 0.03 + 0.017 * speed
    vc.set(this.leanZ, 0, -this.leanX).multiplyScalar(lean / Math.max(1.6, speed * 0.55))
    rotate(f, 0, vc)
    euler(f, 0, 0, this.twist + twist, -0.035 * c1 * w)
    euler(f, 1, 0, -this.twist - twist * 0.8, 0.03 * c1 * w); euler(f, 2, 0.025 * run * c2, -twist * 1.1, 0.02 * c1 * w)
    euler(f, 4, -Math.min(0.2, this.leanZ * 0.02), twist * 0.7, 0)
    // Arms: free left arm pumps, the weapon arm only answers.
    const free = this.relaxed ? 1 : 1 - f[GRIP]
    const pump = swing * Math.sign(dz || 1) * (this.relaxed ? 0.42 : 0.12 + 0.6 * run)
    if (free > 0) { euler(f, 5, pump * free, 0, 0); euler(f, 6, (Math.min(0, -pump) * 0.5 - 0.5 * run) * free, 0, 0) }
    euler(f, 8, this.relaxed ? -pump : -swing * (0.04 + 0.14 * run) + 0.02 * c2 * w, 0, 0)
  }

  /** Keep the feet where they are when their target system changes; they then step into place. */
  private rebase() { this.recapture = true }
  private recapture = false

  private blend(dt: number) {
    const f = this.tgt, o = this.out
    if (this.pendingFade) {
      // Live clip took over: measure how far the body is from it and let that offset decay.
      for (let i = 0; i < FK.length; i++) { delta(o, f, i * 4, this.off[i]); this.vel[i].copy(this.speedOf[i]).multiplyScalar(0.5) }
      this.off[FK.length].set(o[HIP] - f[HIP], o[HIP + 1] - f[HIP + 1], o[HIP + 2] - f[HIP + 2]); this.vel[FK.length].copy(this.speedOf[FK.length]).multiplyScalar(0.5)
      this.fromGrip = o[GRIP]; this.fromScab = o[SCAB]
      this.blendT = 0; this.omega = 4.2 / this.pendingFade; this.pendingFade = 0; this.recapture = true
      if (!this.started) { this.blendT = 9; this.recapture = false }
    } else this.blendT += dt
    const t = this.blendT, live = !this.action
    if (this.recapture && this.started) {
      this.feet.forEach((s, i) => { const k = i ? FOOT_R : FOOT_L; s.dx += o[k] - f[k]; s.dz += o[k + 2] - f[k + 2]; s.t = 1 })
    }
    this.recapture = false
    const yawL = o[FOOT_L + 3], yawR = o[FOOT_R + 3], liftL = o[FOOT_L + 1], liftR = o[FOOT_R + 1], pL = o[FOOT_L + 4], pR = o[FOOT_R + 4]
    o.set(f)
    if (live && this.started) {
      // Foot heading, lift and pitch chase their targets.
      const k = 1 - Math.exp(-dt * 22)
      const chase = (i: number, from: number) => { o[i] = from + wrap(f[i] - from) * k }
      chase(FOOT_L + 3, yawL); chase(FOOT_R + 3, yawR)
      if (!this.walking) { chase(FOOT_L + 1, liftL); chase(FOOT_R + 1, liftR); chase(FOOT_L + 4, pL); chase(FOOT_R + 4, pR) }
      const g = Math.exp(-this.omega * 0.6 * t)
      o[GRIP] = f[GRIP] + (this.fromGrip - f[GRIP]) * g; o[SCAB] = f[SCAB] + (this.fromScab - f[SCAB]) * g
    }
    const w = this.omega, e = Math.exp(-w * t)
    if (e < 1e-3) return
    for (let i = 0; i <= FK.length; i++) {
      va.copy(this.vel[i]).addScaledVector(this.off[i], w).multiplyScalar(t).add(this.off[i]).multiplyScalar(e)
      if (i < FK.length) rotate(o, i * 4, va); else { o[HIP] += va.x; o[HIP + 1] += va.y; o[HIP + 2] += va.z }
    }
  }
  private fromGrip = 0
  private fromScab = 0

  /** Feet stay where they stand while the root moves under them; when that strains the pose they take a quick step. */
  private plantFeet(dt: number) {
    const W = this.root.matrixWorld, lock = this.action ? this.action.feet === 'lock' : true
    if (!this.started) this.prevRoot.copy(W)
    m4.copy(W).invert().multiply(this.prevRoot) // root(prev) -> root(now)
    this.prevRoot.copy(W)
    const free = Math.exp(-dt * (this.walking ? 14 : 20)), air = [false, false]
    for (let i = 0; i < 2; i++) {
      const st = this.feet[i], o = i ? FOOT_R : FOOT_L
      st.lift = 0
      const x = this.out[o] + st.dx, z = this.out[o + 2] + st.dz
      if (lock && !this.walking) {
        va.set(x, 0, z).applyMatrix4(m4)
        const mx = va.x - x, mz = va.z - z
        if (Math.hypot(mx, mz) < 1) { st.dx += mx; st.dz += mz } else { st.dx = st.dz = 0 }
      }
      if (this.walking || !lock || this.tgt[o + 1] > 0.02) { st.dx *= free; st.dz *= free; st.t = 1; air[i] = true }
      else if (st.t < 1) {
        st.t = Math.min(1, st.t + dt / st.dur)
        const e = 1 - smooth(0, 1, st.t)
        st.dx = st.sx * e; st.dz = st.sz * e
        st.lift = Math.sin(Math.PI * st.t) * Math.min(0.1, 0.03 + 0.25 * Math.hypot(st.sx, st.sz))
        air[i] = true
      }
    }
    if (this.walking || !lock) return
    const err = this.feet.map(f => Math.hypot(f.dx, f.dz)), worst = err[0] > err[1] ? 0 : 1, busy = this.feet[1 - worst].t < 0.7
    const st = this.feet[worst]
    if (!air[worst] && !busy && err[worst] > (this.action ? 0.24 : 0.05)) { st.t = 0; st.sx = st.dx; st.sz = st.dz; st.dur = this.action ? 0.09 : 0.15 + 0.1 * Math.min(1, err[worst]) }
  }

  // ---------- Solve the virtual skeleton ----------
  private place(bone: string, parent: string) {
    const r = this.kit.rest
    this.P[bone].copy(r[bone]).sub(r[parent]).applyQuaternion(this.D[parent]).add(this.P[parent])
  }
  private solve() {
    const f = this.out, { P, D, kit: { rest, env, spear } } = this
    for (let i = 0; i < FK.length; i++) {
      const b = FK[i], p = PARENTS[b]
      D[b].copy(D[p]).multiply(qa.fromArray(f as unknown as number[], i * 4))
      if (i) this.place(b, p); else P.hips.copy(rest.hips).add(va.set(f[HIP], f[HIP + 1], f[HIP + 2]))
    }
    // Left hand: on the weapon or on the scabbard.
    const grip = f[GRIP], scab = env.sheath ? f[SCAB] : 0
    if (grip > 0.01 || scab > 0.01) {
      const S = P.upperArm_L, l1 = rest.upperArm_L.distanceTo(rest.lowerArm_L), l2 = rest.lowerArm_L.distanceTo(rest.hand_L)
      const w = Math.min(1, Math.max(grip, scab)), pole = vc.set(0.7, -0.7, 0.1).applyQuaternion(D.chest), edge = vb.set(0, -0.3, 0)
      if (grip >= scab) {
        va.set(0, 0, 1).applyQuaternion(D.hand_R) // shaft direction
        const fist = vd.set(0, -FIST, 0).applyQuaternion(D.hand_R).add(P.hand_R)
        let s = env.grip2
        if (spear) { // slide along the shaft to the most comfortable reach
          const rel = this.tmp.copy(S).sub(fist), along = rel.dot(va), away = Math.sqrt(Math.max(0, rel.lengthSq() - along * along)), r = (l1 + l2) * 0.93
          const span = Math.sqrt(Math.max(0, r * r - away * away))
          s = Math.min(Math.max(s, along - span), along + span); s = Math.min(0.8, Math.max(0.2, s))
        }
        gripArm(S, fist.addScaledVector(va, s), va, edge, pole, l1, l2, q1, q2, q3)
      } else {
        const fist = vd.copy(env.sheath!.hold).sub(rest.hips).applyQuaternion(D.hips).add(P.hips)
        gripArm(S, fist, va.copy(env.sheath!.axis).negate().applyQuaternion(D.hips), edge, pole, l1, l2, q1, q2, q3)
      }
      q3.premultiply(qa.copy(q2).invert()); q2.premultiply(qb.copy(q1).invert()); q1.premultiply(qc.copy(D.chest).invert())
      D.upperArm_L.copy(D.chest).multiply(qa.fromArray(f as unknown as number[], 20).slerp(q1, w)); this.place('lowerArm_L', 'upperArm_L')
      D.lowerArm_L.copy(D.upperArm_L).multiply(qa.fromArray(f as unknown as number[], 24).slerp(q2, w)); this.place('hand_L', 'lowerArm_L')
      D.hand_L.copy(D.lowerArm_L).multiply(qa.fromArray(f as unknown as number[], 28).slerp(q3, w))
    }
    for (const side of ['L', 'R'] as const) {
      const U = `upperLeg_${side}`, K = `lowerLeg_${side}`, F = `foot_${side}`, o = side === 'L' ? FOOT_L : FOOT_R, st = this.feet[side === 'L' ? 0 : 1]
      this.place(U, 'hips')
      const l1 = rest[U].distanceTo(rest[K]), l2 = rest[K].distanceTo(rest[F]), max = (l1 + l2) * 0.985, ankle = rest[F].y
      // Heel rises on its own when the leg runs out of length.
      const far = (p: number) => footPose(f, o, st.dx, st.dz, p, ankle + st.lift, D[F], P[F]).distanceTo(P[U]) - max
      if (far(0) > 0 && Math.abs(f[o + 4]) < 1.2) {
        let a = 0, b = 1.25
        for (let i = 0; i < 9; i++) { const c = (a + b) / 2; if (far(c) > 0) a = c; else b = c }
        far(b)
      }
      const yaw = f[o + 3], out = side === 'L' ? 1 : -1
      const pole = vc.set(Math.sin(yaw) + 0.12 * out, 0, Math.cos(yaw)).add(va.set(0.05 * out, 0, 0.8).applyQuaternion(D.hips))
      twoBone(P[U], P[F], l1, l2, pole, -1, D[U], D[K]); this.place(K, U)
      this.place(F, K)
    }
  }
  private tmp = new Vector3()

  private write() {
    const { bones, D, kit, bindInv } = this
    for (const b in PARENTS) {
      const bone = bones[b]
      if (!bone) continue
      bone.quaternion.copy(bindInv[b]).multiply(qa.copy(D[PARENTS[b]]).invert().multiply(D[b])).multiply(kit.restQ[b])
    }
    const hips = bones.hips, r = kit.rest
    hips.position.copy(this.P.hips).sub(r.root).applyQuaternion(bindInv.hips)
    this.root.updateMatrixWorld(true)
  }

  bladeBase(out: Vector3) { this.base.updateWorldMatrix(true, false); return out.setFromMatrixPosition(this.base.matrixWorld) }
  bladeTip(out: Vector3) { this.tip.updateWorldMatrix(true, false); return out.setFromMatrixPosition(this.tip.matrixWorld) }

  private flashColor = new Color()
  flash(color: number, amount: number) {
    this.flashColor.setHex(color)
    for (const { m, c, i } of this.mats) { m.emissive.copy(c).multiplyScalar(i).lerp(this.flashColor, amount); m.emissiveIntensity = 1 }
  }
  dispose() {
    this.root.removeFromParent()
    for (const { m } of this.mats) m.dispose()
    this.root.traverse(o => (o as SkinnedMesh).skeleton?.dispose())
  }
}
