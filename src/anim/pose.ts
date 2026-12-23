// Authoring format -> frames. Torso, head and legs are written as angles (degrees, model axes); hands are written as where
// the fist is and where the blade points in model space, and are solved here once into plain bone deltas.
import { Euler, Quaternion, Vector3 } from 'three'
import { BALL, FIST, FK, FOOT_L, FOOT_R, GRIP, HIP, RAD, SCAB, SIZE, gripArm, twoBone, type Frame } from './solve'

export type V3 = [number, number, number]
/** x, z of the ankle when flat, yaw (+ = toes out to the left), lift, pitch (+ = heel up, pivots on the ball) */
export type Foot = [number, number, number, number?, number?]
export interface Pose {
  h: V3                       // hips offset from rest
  hr: V3; sp: V3; ch: V3      // pitch (+ forward), yaw (+ to the left), roll (+ toward the right) of hips / spine / chest
  look: V3                    // head orientation in model space, whatever the torso does
  R: V3 | 'sheath' | 'hover'  // right fist centre
  B: V3                       // blade direction
  E: V3                       // extra pull on where the edge faces; length = strength
  L: V3 | 'hilt' | 'scab'
  pR: V3; pL: V3              // elbow directions, in the chest frame
  fl: Foot; fr: Foot
  raw?: boolean               // lying / kneeling: ignore the character's stance style
}
export interface Style { h: number; hunch: number; width: number; look: number }
export interface Env {
  rest: Record<string, Vector3>  // joint heads, model space
  style: Style
  tip: number; butt: number      // along the weapon from the grip centre
  grip2: number                  // where the left hand holds
  sheath: { grip: Vector3; axis: Vector3; hold: Vector3 } | null // rest-pose model space
}

const e = new Euler()
export const quat = (r: V3) => new Quaternion().setFromEuler(e.set(r[0] * RAD, r[1] * RAD, r[2] * RAD, 'YXZ'))
const vec = (a: V3) => new Vector3(a[0], a[1], a[2])

/** Anatomical limit so that a blade never digs into the ground: tilt it up until the ends clear. */
function clearGround(fist: Vector3, dir: Vector3, env: Env) {
  const low = dir.y < 0 ? env.tip : env.butt, sign = Math.sign(dir.y) || 1
  const max = Math.max(0, fist.y - 0.03) / low
  if (Math.abs(dir.y) > max && max < 1) {
    const flat = Math.hypot(dir.x, dir.z) || 1e-3, k = Math.sqrt(1 - max * max) / flat
    dir.set(dir.x * k, sign * max, dir.z * k)
  }
}

export const misses: string[] = []
export function compile(p: Pose, env: Env, name = ''): Frame {
  const { rest, style } = env, f = new Float32Array(SIZE), s = p.raw ? 0 : 1
  const put = (bone: (typeof FK)[number], q: Quaternion) => q.toArray(f as unknown as number[], FK.indexOf(bone) * 4)
  const hipsPos = rest.hips.clone().add(vec(p.h)); hipsPos.y += style.h * s
  const hips = quat(p.hr), spine = quat([p.sp[0] + style.hunch * 0.5 * s, p.sp[1], p.sp[2]]), chest = quat([p.ch[0] + style.hunch * 0.5 * s, p.ch[1], p.ch[2]])
  const at = (bone: string, parent: string, pos: Vector3, D: Quaternion) => rest[bone].clone().sub(rest[parent]).applyQuaternion(D).add(pos)
  const Ds = hips.clone().multiply(spine), Dc = Ds.clone().multiply(chest)
  const chestPos = at('chest', 'spine', at('spine', 'hips', hipsPos, hips), Ds)
  const rel = Dc.clone().invert().multiply(quat([p.look[0] + style.look * s, p.look[1], p.look[2]]))
  const neck = new Quaternion().slerp(rel, 0.45)
  put('hips', hips); put('spine', spine); put('chest', chest); put('neck', neck); put('head', neck.clone().invert().multiply(rel))

  const fromHips = (v: Vector3) => v.clone().sub(rest.hips).applyQuaternion(hips).add(hipsPos)
  const arm = (side: 'L' | 'R', fist: Vector3, rod: Vector3 | null, edge: Vector3, pole: Vector3) => {
    const U = `upperArm_${side}` as const, F = `lowerArm_${side}` as const, H = `hand_${side}` as const
    const S = at(U, 'chest', chestPos, Dc), up = new Quaternion(), lo = new Quaternion(), ha = new Quaternion()
    const l1 = rest[U].distanceTo(rest[F]), l2 = rest[F].distanceTo(rest[H])
    pole.applyQuaternion(Dc)
    const miss = rod ? gripArm(S, fist, rod, edge, pole, l1, l2, up, lo, ha) : twoBone(S, fist, l1, l2 + FIST, pole, 1, up, lo)
    if (miss > 0.03) misses.push(`${name} ${side} ${miss.toFixed(2)}`)
    if (!rod) ha.copy(lo)
    put(H, lo.clone().invert().multiply(ha)); put(F, up.clone().invert().multiply(lo)); put(U, Dc.clone().invert().multiply(up))
  }

  let fist: Vector3, dir = vec(p.B).normalize()
  if (typeof p.R !== 'string') { fist = vec(p.R); fist.y += style.h * 0.8 * s }
  else if (env.sheath) {
    fist = fromHips(env.sheath.grip); dir = env.sheath.axis.clone().applyQuaternion(hips)
    if (p.R === 'hover') fist.addScaledVector(dir, -0.03).add(new Vector3(-0.07, 0.05, 0.05))
  } else { fist = vec([-0.3, 0.8, 0.12]); dir = vec([-0.25, -0.35, -1]).normalize() }
  if (env.sheath === null || typeof p.R !== 'string') clearGround(fist, dir, env)
  arm('R', fist, dir, vec(p.E), vec(p.pR))

  const down = new Vector3(0, -0.35, 0)
  if (p.L === 'hilt') {
    arm('L', fist.clone().addScaledVector(dir, env.grip2), dir, down, vec(p.pL)); f[GRIP] = 1
  } else if (p.L === 'scab') {
    if (env.sheath) { arm('L', fromHips(env.sheath.hold), env.sheath.axis.clone().negate().applyQuaternion(hips), down, vec(p.pL)); f[SCAB] = 1 }
    else arm('L', vec([0.3, 0.86 + p.h[1], 0.16]), null, down, vec(p.pL))
  } else { const l = vec(p.L); l.y += style.h * 0.8 * s; arm('L', l, null, down, vec(p.pL)) }

  hipsPos.sub(rest.hips).toArray(f as unknown as number[], HIP)
  const foot = (o: number, [x, z, yaw, lift = 0, pitch = 0]: Foot) => f.set([x * (1 + style.width * s), lift, z * (1 + style.width * s), yaw * RAD, pitch * RAD], o)
  foot(FOOT_L, p.fl); foot(FOOT_R, p.fr)
  return f
}

/** Ankle position and world delta of a foot whose sole pivots on its ball. */
export function footPose(f: Frame, o: number, dx: number, dz: number, extraPitch: number, ankle: number, D: Quaternion, out: Vector3) {
  D.setFromEuler(e.set(f[o + 4] + extraPitch, f[o + 3], 0, 'YXZ'))
  const c = Math.cos(f[o + 3]), s = Math.sin(f[o + 3])
  out.copy(BALL).negate().applyQuaternion(D)
  out.x += f[o] + dx + BALL.z * s; out.y += f[o + 1] + ankle + BALL.y; out.z += f[o + 2] + dz + BALL.z * c
  return out
}
