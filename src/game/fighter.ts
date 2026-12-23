import * as THREE from 'three'
import type { CharacterRig } from '../contracts'
import { groundHeight } from '../world/ground'
import type { AttackDef } from './data'
import { clampToPath } from './path'

export type State = 'free' | 'attack' | 'guard' | 'dodge' | 'hit' | 'recoil' | 'stagger' | 'heal' | 'script' | 'dead'
export const TAU = Math.PI * 2
export const angDiff = (a: number, b: number) => { const d = (a - b) % TAU; return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d }
export const damp = (a: number, b: number, k: number, dt: number) => b + (a - b) * Math.exp(-k * dt)

export abstract class Fighter {
  readonly pos = new THREE.Vector3()
  readonly vel = new THREE.Vector2()          // intended velocity, world XZ
  readonly push = new THREE.Vector2()         // decaying knockback
  yaw = 0
  hp = 1; maxHp = 1; posture = 0; maxPosture = 1
  state: State = 'free'
  t = 0                                       // seconds in state
  atk: AttackDef | null = null
  struck = false                              // current attack already resolved
  sincePosture = 9
  protected flashAmt = 0
  private flashCol = 0xffffff

  constructor(readonly key: string, readonly rig: CharacterRig, readonly radius = 0.45) {}

  set(state: State) { this.state = state; this.t = 0; if (state !== 'attack') this.atk = null }
  place(x: number, z: number, yaw: number) { this.pos.set(x, groundHeight(x, z), z); this.yaw = yaw; this.vel.set(0, 0); this.push.set(0, 0) }
  dist(o: Fighter) { return Math.hypot(o.pos.x - this.pos.x, o.pos.z - this.pos.z) }
  yawTo(o: Fighter) { return Math.atan2(o.pos.x - this.pos.x, o.pos.z - this.pos.z) }
  facing(o: Fighter) { return Math.abs(angDiff(this.yawTo(o), this.yaw)) }
  turn(yaw: number, rate: number, dt: number) { this.yaw += angDiff(yaw, this.yaw) * (1 - Math.exp(-rate * dt)) }
  flash(color: number, amt = 1) { this.flashCol = color; this.flashAmt = amt }

  startAttack(def: AttackDef) {
    this.set('attack'); this.atk = def; this.struck = false
    this.rig.attack(def.clip, def.windup, def.active, def.recovery)
  }
  /** Seconds relative to the first live frame of the blade; negative during wind-up. */
  get strikeT() { return this.atk ? this.t - this.atk.windup : -9 }
  get bladeLive() { return !!this.atk && this.strikeT >= -0.03 && this.strikeT <= this.atk.active + 0.05 }

  /** Forward drive of the current attack; stops short of the target. */
  protected lunge(target: Fighter | null) {
    const a = this.atk!
    const from = a.windup * 0.55, to = a.windup + a.active
    this.vel.set(0, 0)
    if (this.t < from || this.t > to) return
    if (target && this.dist(target) < 1.25) return
    const v = a.lunge / (to - from)
    this.vel.set(Math.sin(this.yaw) * v, Math.cos(this.yaw) * v)
  }

  addPosture(v: number) { this.posture = Math.min(this.maxPosture, this.posture + v); this.sincePosture = 0; return this.posture >= this.maxPosture }

  integrate(dt: number, dtWind: Parameters<CharacterRig['update']>[1]) {
    this.t += dt; this.sincePosture += dt
    const k = Math.exp(-7 * dt)
    let x = this.pos.x + (this.vel.x + this.push.x) * dt, z = this.pos.z + (this.vel.y + this.push.y) * dt
    this.push.multiplyScalar(k);
    if (this.state !== 'dead') [x, z] = clampToPath(x, z)   // corpses stay where they fell
    this.pos.set(x, groundHeight(x, z), z)
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw)
    this.rig.setMove(this.vel.x * c - this.vel.y * s, this.vel.x * s + this.vel.y * c)
    this.rig.root.position.copy(this.pos)
    this.rig.root.rotation.y = this.yaw
    if (this.flashAmt > 0) { this.flashAmt = Math.max(0, this.flashAmt - dt * 7); this.rig.flash(this.flashCol, this.flashAmt) }
    this.rig.update(dt, dtWind)
  }
}
