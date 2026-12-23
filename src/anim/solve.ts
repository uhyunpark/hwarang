// Virtual skeleton maths. Every joint frame is aligned with the MODEL axes at rest (X = left, Y up, Z forward), so a
// joint's "delta" is simply its rotation in its parent's frame, whatever roll the exported bone happens to have.
import { Matrix4, Quaternion, Vector3 } from 'three'

export const PARENTS: Record<string, string> = {
  hips: 'root', spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  upperArm_L: 'chest', lowerArm_L: 'upperArm_L', hand_L: 'lowerArm_L',
  upperArm_R: 'chest', lowerArm_R: 'upperArm_R', hand_R: 'lowerArm_R',
  upperLeg_L: 'hips', lowerLeg_L: 'upperLeg_L', foot_L: 'lowerLeg_L',
  upperLeg_R: 'hips', lowerLeg_R: 'upperLeg_R', foot_R: 'lowerLeg_R',
  skirtF: 'hips', skirtB: 'hips', skirtL: 'hips', skirtR: 'hips',
  ribbon1: 'head', ribbon2: 'ribbon1', ribbon3: 'ribbon2', cape1: 'chest', cape2: 'cape1',
}
/** Distance from wrist to fist centre. */
export const FIST = 0.08
/** Ball of the foot relative to the ankle. */
export const BALL = new Vector3(0, -0.07, 0.13)
export const RAD = Math.PI / 180

const m = new Matrix4(), x = new Vector3(), y = new Vector3(), z = new Vector3()
const d = new Vector3(), perp = new Vector3(), joint = new Vector3(), end = new Vector3()

export function basis(xa: Vector3, ya: Vector3, out: Quaternion) {
  z.crossVectors(xa, ya)
  return out.setFromRotationMatrix(m.makeBasis(xa, ya, z))
}

/** Analytic two-bone IK. bend = +1 elbow (folds forward), -1 knee. Writes world deltas; returns the unreachable distance. */
export function twoBone(s: Vector3, t: Vector3, l1: number, l2: number, pole: Vector3, bend: number, up: Quaternion, lo: Quaternion, mid?: Vector3): number {
  d.subVectors(t, s)
  const want = d.length(), len = Math.min(Math.max(want, Math.abs(l1 - l2) + 0.05), (l1 + l2) * 0.998)
  if (want < 1e-5) d.set(0, -1, 0); else d.divideScalar(want)
  perp.copy(pole).addScaledVector(d, -pole.dot(d))
  if (perp.lengthSq() < 1e-6) perp.set(0, 0, 1).addScaledVector(d, -d.z)
  perp.normalize()
  const a = (l1 * l1 - l2 * l2 + len * len) / (2 * len), h = Math.sqrt(Math.max(0, l1 * l1 - a * a))
  joint.copy(s).addScaledVector(d, a).addScaledVector(perp, h)
  end.copy(s).addScaledVector(d, len)
  x.crossVectors(d, perp).multiplyScalar(bend)
  basis(x, y.subVectors(s, joint).divideScalar(l1), up)
  basis(x, y.subVectors(joint, end).divideScalar(l2), lo)
  mid?.copy(joint)
  return Math.max(0, want - len)
}

const fore = new Vector3(), wrist = new Vector3(), elbow = new Vector3(), down = new Vector3(), hx = new Vector3(), tw = new Quaternion()
/**
 * Arm that wraps its fist round a rod: fist centre `fist`, rod axis `rod` (thumb side), edge hint `edge` (length = strength).
 * The hand rolls round the rod to follow the forearm, and half of the leftover twist goes to the forearm.
 */
export function gripArm(s: Vector3, fist: Vector3, rod: Vector3, edge: Vector3, pole: Vector3, l1: number, l2: number, up: Quaternion, lo: Quaternion, hand: Quaternion): number {
  let miss = 0
  fore.subVectors(fist, s).normalize()
  for (let i = 0; i < 3; i++) {
    down.copy(fore).add(edge).addScaledVector(rod, -(fore.dot(rod) + edge.dot(rod))).normalize().negate()
    basis(hx.crossVectors(down, rod), down, hand)
    wrist.copy(fist).addScaledVector(down, FIST)
    miss = twoBone(s, wrist, l1, l2, pole, 1, up, lo, elbow)
    fore.subVectors(wrist, elbow).normalize()
  }
  tw.copy(lo).invert().multiply(hand)
  tw.set(0, tw.y, 0, tw.w)
  if (tw.w < 0) tw.set(0, -tw.y, 0, -tw.w)
  if (tw.lengthSq() > 1e-6) {
    const half = Math.atan2(tw.y, tw.w) * 0.5
    lo.multiply(tw.set(0, Math.sin(half), 0, Math.cos(half)))
  }
  return miss
}

// ---------- Frames: a pose flattened to numbers so tracks can be splined componentwise ----------
export const FK = ['hips', 'spine', 'chest', 'neck', 'head', 'upperArm_L', 'lowerArm_L', 'hand_L', 'upperArm_R', 'lowerArm_R', 'hand_R'] as const
export const HIP = 44, FOOT_L = 47, FOOT_R = 52, GRIP = 57, SCAB = 58, SIZE = 59 // foot = x, lift, z, yaw, pitch
export type Frame = Float32Array
export interface Track { t: number[]; k: Frame[] }

/** Flip quaternions so neighbouring keys share a hemisphere. */
export function align(k: Frame, prev: Frame) {
  for (let q = 0; q < HIP; q += 4) {
    if (k[q] * prev[q] + k[q + 1] * prev[q + 1] + k[q + 2] * prev[q + 2] + k[q + 3] * prev[q + 3] < 0)
      for (let i = q; i < q + 4; i++) k[i] = -k[i]
  }
}
export function normalize(f: Frame) {
  for (let q = 0; q < HIP; q += 4) {
    const l = 1 / Math.hypot(f[q], f[q + 1], f[q + 2], f[q + 3])
    for (let i = q; i < q + 4; i++) f[i] *= l
  }
}
export function mix(a: Frame, b: Frame, w: number, out: Frame) {
  for (let q = 0; q < HIP; q += 4) {
    const s = a[q] * b[q] + a[q + 1] * b[q + 1] + a[q + 2] * b[q + 2] + a[q + 3] * b[q + 3] < 0 ? -w : w
    for (let i = q; i < q + 4; i++) out[i] = a[i] * (1 - w) + b[i] * s
  }
  for (let i = HIP; i < SIZE; i++) out[i] = a[i] + (b[i] - a[i]) * w
  normalize(out)
}

const slope = (a: number, b: number, ha: number, hb: number) =>
  a * b <= 0 ? 0 : (3 * (ha + hb)) / ((2 * hb + ha) / a + (hb + 2 * ha) / b)
/** Monotone cubic (PCHIP): flows through keys, never overshoots what was authored. Returns the segment index. */
export function sample(tr: Track, t: number, out: Frame): number {
  const { t: T, k: K } = tr, n = T.length - 1
  if (t <= T[0] || n === 0) { out.set(K[0]); return 0 }
  if (t >= T[n]) { out.set(K[n]); return n }
  let i = 0
  while (t >= T[i + 1]) i++
  const h = T[i + 1] - T[i], s = (t - T[i]) / h, s2 = s * s, s3 = s2 * s
  const h0 = i > 0 ? T[i] - T[i - 1] : 0, h2 = i + 2 <= n ? T[i + 2] - T[i + 1] : 0
  const a = K[i], b = K[i + 1], p = K[i - 1], q = K[i + 2]
  for (let c = 0; c < SIZE; c++) {
    const v = (b[c] - a[c]) / h
    const m0 = h0 ? slope((a[c] - p[c]) / h0, v, h0, h) : 0, m1 = h2 ? slope(v, (q[c] - b[c]) / h2, h, h2) : 0
    out[c] = a[c] * (2 * s3 - 3 * s2 + 1) + b[c] * (3 * s2 - 2 * s3) + h * (m0 * (s3 - 2 * s2 + s) + m1 * (s3 - s2))
  }
  normalize(out)
  return i
}
