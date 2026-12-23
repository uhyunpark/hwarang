import type { CharacterRig, Wind } from '../contracts'
import type { AttackDef, EnemyDef } from './data'
import { Fighter } from './fighter'
import { range as rand, rnd } from './rng'
import type { Game } from './game'

export class Enemy extends Fighter {
  aware = false
  lives = 1
  private rest = 1
  private orbit = rnd() < 0.5 ? 1 : -1
  private orbitT = 0
  private queue: AttackDef[] = []
  private lastCombo = -1
  private hitsTaken = 0
  private stunFor = 0.4
  private counterNext = false
  served = false              // has used its attack turn
  get lethal() { return this.state === 'stagger' }
  get wantsAttack() { return this.aware && this.state === 'free' && this.rest <= 0 }

  constructor(key: string, rig: CharacterRig, public def: EnemyDef, private g: Game) {
    super(key, rig, def.id === 'gyebaek' ? 0.6 : 0.45)
    this.adopt(def)
    rig.hold('locomotion')
  }
  adopt(def: EnemyDef) { this.def = def; this.hp = this.maxHp = def.hp; this.maxPosture = def.posture; this.posture = 0 }
  get boss() { return this.def.id === 'gyebaek' }

  alert(delay = 0.6) { this.aware = true; this.rest = delay }
  toFree(rest = rand(...this.def.rest)) { this.set('free'); this.rig.hold('locomotion'); this.rest = rest; this.queue = [] }

  /** Player blade arrives: guard, deflect, or take it. */
  react(): 'deflect' | 'block' | 'none' {
    if (this.state === 'guard') return rnd() < this.def.counter + 0.25 ? 'deflect' : 'block'
    // Flinching gives one or two free cuts; then the guard comes up even mid-flinch.
    if (this.state === 'hit' && rnd() < this.hitsTaken * 0.35 - 0.2) return 'deflect'
    if (this.state !== 'free') return 'none'
    if (rnd() > this.def.guard + this.hitsTaken * 0.2) return 'none'
    return rnd() < this.def.counter + this.hitsTaken * 0.15 ? 'deflect' : 'block'
  }
  onGuard(deflected: boolean) {
    this.hitsTaken = 0
    this.set('guard'); this.rig.hold('block', 0.05)
    this.rig.oneShot(deflected ? 'deflectR' : 'blockHit', 0.24)
    this.counterNext = deflected
    this.stunFor = deflected ? 0.2 : 0.55
  }
  onHit(heavy: boolean) {
    this.hitsTaken++
    // The general does not flinch mid-swing; common soldiers do unless the blade is already coming down.
    if (this.state === 'attack' && (this.boss || this.strikeT > -0.35)) return
    this.stunFor = this.boss ? 0.26 : heavy ? 0.55 : 0.4
    this.set('hit'); this.rig.oneShot('hit', this.stunFor + 0.05)
  }
  onRecoil() { this.set('recoil'); this.queue = []; this.stunFor = 0.85; this.rig.oneShot('recoil', 0.9) }
  onStagger() { this.set('stagger'); this.queue = []; this.stunFor = this.boss ? 4.5 : 3.2; this.rig.hold('stagger') }
  onDeflected() { if (!this.queue.length) this.onRecoil() }
  die() { this.set('dead'); this.aware = false }

  attackNow(i?: number) {
    const c = this.def.combos
    let k = i ?? Math.floor(rnd() * c.length)
    if (i === undefined && k === this.lastCombo) k = (k + 1) % c.length
    this.lastCombo = k
    this.served = true
    this.queue = [...c[this.lastCombo]]
    this.next()
  }

  private next() {
    const def = this.queue.shift()!
    this.startAttack(def)
    // Warn half a second out, so answering on sight is on time.
    if (def.perilous) this.g.delay(Math.max(0, def.windup - 0.5), () => { if (this.atk === def) { this.g.perilous(this); this.flash(0xff1a10, 1) } })
    this.g.delay(def.windup * 0.82, () => this.state === 'attack' && this.atk === def && this.g.audio.play(def.heavy || this.boss ? 'swingHeavy' : 'swing', { gain: 0.8 }))
  }

  tick(dt: number, wind: Wind) {
    const p = this.g.player, d = this.dist(p)
    switch (this.state) {
      case 'free': {
        this.rest -= dt
        if (!this.aware) { this.vel.set(0, 0); break }
        this.turn(this.yawTo(p), 7, dt)
        if ((this.orbitT -= dt) < 0) { this.orbitT = rand(1.2, 3); this.orbit = rnd() < 0.25 ? 0 : -this.orbit || 1 }
        const attacking = this.rest <= 0 && this.g.hasToken(this)
        const keep = attacking ? 2.4 : this.def.keep + (this.g.hasToken(this) ? 0 : 1.4)
        const err = d - keep
        const fwd = Math.max(-0.7, Math.min(1, err * 1.2)) * this.def.speed * (attacking || d > 6 ? 1.35 : 0.75)
        const side = Math.abs(err) < 1.6 && !attacking ? this.orbit * this.def.speed * 0.42 : 0
        const s = Math.sin(this.yaw), c = Math.cos(this.yaw)
        this.vel.lerp({ x: s * fwd + c * side, y: c * fwd - s * side } as never, 1 - Math.exp(-8 * dt))
        const reach = this.def.combos[0][0].range + 0.9
        if (attacking && d < reach && p.state !== 'dead') this.attackNow()
        break
      }
      case 'attack': {
        const a = this.atk!
        // Tracks through the wind-up, commits just before the strike so side-steps work.
        if (this.strikeT < -0.12) this.turn(this.yawTo(p), a.perilous === 'thrust' ? 9 : 7, dt)
        this.lunge(p)
        if (this.strikeT > a.active + a.recovery) this.queue.length ? this.next() : this.toFree()
        break
      }
      case 'guard':
        this.vel.set(0, 0); this.turn(this.yawTo(p), 9, dt)
        if (this.t > this.stunFor) { if (this.counterNext) { this.counterNext = false; this.attackNow() } else this.toFree(rand(0.1, 0.6)) }
        break
      case 'hit': case 'recoil':
        this.vel.set(0, 0)
        if (this.t > this.stunFor) this.toFree(this.state === 'hit' ? rand(0, 0.7) : rand(0.3, 0.8))
        break
      case 'stagger':
        this.vel.set(0, 0)
        if (this.t > this.stunFor) { this.posture = this.maxPosture * 0.55; this.hp = Math.max(this.hp, this.maxHp * 0.15); this.toFree(0.4) }
        break
      default: this.vel.set(0, 0)
    }
    if (this.sincePosture > 1.2 && this.state !== 'stagger') this.posture = Math.max(0, this.posture - dt * this.def.regen * (0.15 + 0.85 * this.hp / this.maxHp))
    this.integrate(dt, wind)
  }
}
