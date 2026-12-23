// Pendulum chains for skirt, ribbon and cape. Simulated in world space so root motion, turns and wind all drag on them.
import { Matrix4, Quaternion, Vector3 } from 'three'
import type { Wind } from '../contracts'
import { PARENTS } from './solve'

interface Spec { bone: string; stiff: number; drag: number; grav: number; sail: number; out?: Vector3 }
const S = (bone: string, stiff: number, drag: number, grav: number, out?: [number, number, number]): Spec => ({ bone, stiff, drag, grav, sail: bone[0] === 'r' ? 4.6 : bone[0] === 'c' ? 5 : 3, out: out && new Vector3(...out) })
const SPECS = [
  S('skirtF', 26, 3.2, 9, [0, 0, 1]), S('skirtB', 26, 3.2, 9, [0, 0, -1]), S('skirtL', 34, 3.2, 9, [1, 0, 0]), S('skirtR', 34, 3.2, 9, [-1, 0, 0]),
  S('ribbon1', 40, 3.6, 13), S('ribbon2', 16, 3.8, 12), S('ribbon3', 6, 4.2, 10),
  S('cape1', 14, 2.2, 17), S('cape2', 8, 2.6, 15),
]
interface Link extends Spec { rest: Vector3; len: number; tip: Vector3; vel: Vector3; from: Vector3; to: Vector3; parentD: Quaternion }

const v = new Vector3(), w = new Vector3(), dir = new Vector3(), q = new Quaternion(), qi = new Quaternion(), rq = new Quaternion(), sc = new Vector3(), inv = new Matrix4()

export class Springs {
  private links: Link[]
  private fresh = true
  private time = Math.random() * 10

  constructor(private rest: Record<string, Vector3>) {
    this.links = SPECS.filter(s => rest[s.bone]).map(s => {
      const child = Object.keys(PARENTS).find(k => PARENTS[k] === s.bone && rest[k])
      const parent = PARENTS[s.bone]
      const dirn = child ? rest[child].clone().sub(rest[s.bone]) : s.bone.startsWith('skirt') || !rest[parent] ? new Vector3(0, -(rest[s.bone].y - 0.45), 0) : rest[s.bone].clone().sub(rest[parent])
      if (s.bone === 'cape2') dirn.set(0, -(rest[s.bone].y - 0.4), -0.04)
      const len = Math.max(0.08, dirn.length())
      return { ...s, rest: dirn.normalize(), len, tip: new Vector3(), vel: new Vector3(), from: new Vector3(), to: new Vector3(), parentD: new Quaternion() }
    })
  }

  /** P/D are the solved virtual joints (model space); entries for the spring bones are filled in. */
  update(dt: number, wind: Wind, world: Matrix4, P: Record<string, Vector3>, D: Record<string, Quaternion>) {
    world.decompose(v, rq, sc)
    const scale = sc.y, floor = v.y + 0.03 * scale
    this.time += dt
    const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n
    // Thigh directions in the hips frame push the skirt panels outward.
    qi.copy(D.hips).invert()
    const tl = new Vector3(0, -1, 0).applyQuaternion(D.upperLeg_L).applyQuaternion(qi), tr = new Vector3(0, -1, 0).applyQuaternion(D.upperLeg_R).applyQuaternion(qi)
    for (let i = 0; i < n; i++) {
      const k = (i + 1) / n
      for (const l of this.links) {
        const parent = PARENTS[l.bone], pl = this.links.find(o => o.bone === parent)
        // Anchor: rigid part of the body (interpolated across substeps) or the tip of the previous link.
        if (pl) { w.copy(pl.tip); l.parentD.copy(pl.parentD) } else {
          if (i === 0) {
            l.to.copy(this.rest[l.bone]).sub(this.rest[parent]).applyQuaternion(D[parent]).add(P[parent]).applyMatrix4(world)
            if (this.fresh || l.to.distanceToSquared(l.from) > 4) { l.from.copy(l.to); l.tip.set(1e9, 0, 0) }
          }
          l.parentD.copy(rq).multiply(D[parent])
          w.lerpVectors(l.from, l.to, k)
        }
        const len = l.len * scale
        dir.copy(l.rest).applyQuaternion(l.parentD)
        if (l.tip.x > 1e8 || (pl && l.tip.distanceToSquared(w) > 4)) { l.tip.copy(w).addScaledVector(dir, len); l.vel.set(0, 0, 0) }
        if (h > 0) {
          const phase = this.time * 7.5 - this.links.indexOf(l) * 1.1 + l.from.x * 0.7 + l.from.z * 0.5
          const gust = wind.strength * (l.sail + l.sail * 0.4 * Math.sin(phase * 0.43) + l.sail * 0.22 * Math.sin(phase * 1.7)), side = wind.strength * 1.5 * Math.sin(phase)
          v.set(wind.x * gust - wind.z * side, wind.strength * (l.bone[0] === 'c' ? 0.3 : 0.7) * Math.sin(phase * 1.3 + 1), wind.z * gust + wind.x * side)
          const damp = Math.exp(-l.drag * h)
          l.vel.sub(v).multiplyScalar(damp).add(v)
          l.vel.y -= l.grav * h
          l.vel.addScaledVector(v.copy(w).addScaledVector(dir, len).sub(l.tip), l.stiff * h)
          v.copy(l.tip)
          l.tip.addScaledVector(l.vel, h)
        } else v.copy(l.tip)
        // Constraints: body collision, floor, length.
        dir.subVectors(l.tip, w).normalize()
        q.copy(l.out ? l.parentD : rq)
        if (h === 0) { /* hitstop: hold */ } else if (l.out) {
          dir.applyQuaternion(qi.copy(q).invert())
          const o = dir.dot(l.out), min = Math.max(-0.06, tl.dot(l.out) + 0.15, tr.dot(l.out) + 0.15)
          if (dir.y > -0.05 && min < 0.9) { dir.y = -0.05; dir.normalize() }
          if (o < min) { // set the outward part exactly, keep the direction of the rest
            const m = Math.min(min, 0.97)
            dir.addScaledVector(l.out, -dir.dot(l.out)).setLength(Math.sqrt(1 - m * m)).addScaledVector(l.out, m)
          }
          dir.applyQuaternion(q)
        } else {
          q.multiply(D.chest); dir.applyQuaternion(qi.copy(q).invert())
          if (dir.z > -0.04) { dir.z = -0.04; dir.normalize() } // never through the back
          const top = l.bone === 'cape1' ? -0.3 : l.bone === 'cape2' ? 0 : 0.25
          if (dir.y > top) { dir.y = 0; dir.setLength(Math.sqrt(1 - top * top)).y = top } // nor straight up
          dir.applyQuaternion(q)
        }
        l.tip.copy(w).addScaledVector(dir, len)
        if (h > 0 && l.tip.y < floor && w.y > floor) { l.tip.y = floor; dir.subVectors(l.tip, w).normalize(); l.tip.copy(w).addScaledVector(dir, len) }
        if (h > 0) l.vel.subVectors(l.tip, v).divideScalar(h).clampLength(0, 14)
        l.parentD.premultiply(q.setFromUnitVectors(v.copy(l.rest).applyQuaternion(l.parentD), dir))
      }
    }
    this.fresh = false
    qi.copy(rq).invert(); inv.copy(world).invert()
    for (const l of this.links) {
      D[l.bone].copy(qi).multiply(l.parentD)
      P[l.bone].copy(l.tip).applyMatrix4(inv)
      if (!this.links.some(o => o.bone === PARENTS[l.bone])) l.from.copy(l.to)
    }
  }
}
