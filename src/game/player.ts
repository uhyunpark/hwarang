import type { CharacterRig, Wind } from '../contracts'
import { PLAYER, PLAYER_COMBO } from './data'
import type { Enemy } from './enemy'
import { angDiff, Fighter } from './fighter'
import type { Game } from './game'

export class Player extends Fighter {
  heals = PLAYER.heals
  combo = 0
  sinceAttack = 9
  guardT = 9                  // seconds since guard was pressed
  private mashT = 9           // seconds since the last press that has not earned a deflect
  private deflectSpan: number = PLAYER.deflectWindow
  private side = false
  private staggerFor = 1.5
  private healed = false
  dodgeForward = false
  target: Fighter | null = null

  constructor(rig: CharacterRig, private g: Game) {
    super('player', rig)
    this.hp = this.maxHp = PLAYER.hp; this.maxPosture = PLAYER.posture
  }

  get deflecting() { return this.state === 'guard' && this.guardT <= this.deflectSpan }
  get perfect() { return this.guardT <= PLAYER.perfectWindow }
  get invulnerable() { return this.state === 'script' || this.state === 'dead' || (this.state === 'dodge' && this.t > 0.02 && this.t < 0.34) }

  reset() { this.hp = this.maxHp; this.posture = 0; this.heals = PLAYER.heals; this.toFree() }
  toFree() { this.set('free'); this.rig.hold('locomotion') }

  onDeflect() { this.rig.oneShot((this.side = !this.side) ? 'deflectL' : 'deflectR', 0.22); this.guardT = Math.min(this.guardT, 0.05); this.mashT = 9 }
  onBlock() { this.rig.oneShot('blockHit', 0.25) }
  onHit(heavy: boolean) { this.set('hit'); this.rig.oneShot('hit', heavy ? 0.55 : 0.38); this.staggerFor = heavy ? 0.5 : 0.34 }
  onRecoil() { this.set('recoil'); this.rig.oneShot('recoil', 0.42) }
  onStagger() { this.set('stagger'); this.rig.hold('stagger'); this.staggerFor = 1.5 }

  tick(dt: number, wind: Wind) {
    const inp = this.g.input
    this.guardT += dt; this.mashT += dt; this.sinceAttack += dt
    this.pickTarget()
    const [mx, mz] = this.state === 'script' ? [0, 0] : inp.move()
    const moving = mx !== 0 || mz !== 0

    switch (this.state) {
      case 'free': case 'guard': {
        const guarding = this.state === 'guard'
        const speed = guarding ? 1.7 : this.g.inCombat ? PLAYER.walk : PLAYER.run
        this.vel.lerp({ x: mx * speed, y: mz * speed } as never, 1 - Math.exp(-14 * dt))
        if (this.target) this.turn(this.yawTo(this.target), 16, dt)
        else if (moving) this.turn(Math.atan2(mx, mz), 12, dt)
        if (this.act(mx, mz)) break
        if (guarding && !inp.isHeld('guard') && this.guardT > PLAYER.deflectWindow) this.toFree()
        break
      }
      case 'attack': {
        const a = this.atk!
        if (this.target && this.strikeT < 0) this.turn(this.yawTo(this.target), 18, dt)
        this.lunge(this.target)
        // Early wind-up and recovery can be cancelled: defence always answers.
        if (this.t < a.windup * 0.6 || this.strikeT > a.active + 0.02) {
          if (inp.take('guard')) { this.startGuard(); break }
          if (inp.take('dodge')) { this.startDodge(mx, mz); break }
        }
        if (this.strikeT > a.active + a.recovery * 0.3 && this.combo < PLAYER_COMBO.length && inp.take('attack')) { this.swing(); break }
        if (this.strikeT > a.active + a.recovery) this.toFree()
        break
      }
      case 'dodge': {
        const v = 9.5 * Math.max(0, 1 - this.t / 0.42)
        this.vel.setLength(v || 0.0001)
        if (this.t > 0.3 && inp.take('attack')) { this.combo = 0; this.swing(); break }
        if (this.t > 0.26 && inp.take('guard')) { this.startGuard(); break }
        if (this.t > 0.42) this.toFree()
        break
      }
      case 'hit': case 'recoil': case 'stagger': {
        this.vel.set(0, 0)
        const span = this.state === 'recoil' ? 0.34 : this.staggerFor
        // A player whose cut is turned away can still save themselves with a fast guard.
        if (this.state === 'recoil' && this.t > 0.1 && inp.take('guard')) { this.startGuard(); break }
        if (this.t > span) { if (this.state === 'stagger') this.posture = 0; this.toFree() }
        break
      }
      case 'heal':
        this.vel.set(mx * 1.1, mz * 1.1)
        if (!this.healed && this.t > 0.6) { this.healed = true; this.heals--; this.hp = Math.min(this.maxHp, this.hp + PLAYER.healAmount); this.g.audio.play('heal') }
        if (this.t > 0.95) this.toFree()
        break
      default: this.vel.set(0, 0)
    }
    if (this.sincePosture > 0.9 && this.state !== 'stagger') this.posture = Math.max(0, this.posture - dt * (this.state === 'guard' ? 30 : 16) * (0.4 + 0.6 * this.hp / this.maxHp))
    this.integrate(dt, wind)
  }

  private act(mx: number, mz: number) {
    const inp = this.g.input
    if (inp.take('guard')) { this.startGuard(); return true }
    if (inp.take('dodge')) { this.startDodge(mx, mz); return true }
    if (inp.take('attack')) {
      if (this.g.tryExecute()) return true
      this.combo = this.sinceAttack < 0.35 && this.combo < PLAYER_COMBO.length ? this.combo : 0
      this.swing(); return true
    }
    if (this.heals > 0 && this.hp < this.maxHp && inp.take('heal')) { this.set('heal'); this.healed = false; this.rig.oneShot('heal', 0.95); return true }
    // Button still down after a cut, roll or hit: the guard comes back up as a plain block.
    if (this.state === 'free' && inp.isHeld('guard')) { this.set('guard'); this.rig.hold('block'); return true }
    return false
  }

  private swing() {
    if (this.g.tryExecute()) return
    const def = PLAYER_COMBO[this.combo++ % PLAYER_COMBO.length]
    if (this.combo > PLAYER_COMBO.length) this.combo = 1
    this.sinceAttack = -(def.windup + def.active + def.recovery)
    this.startAttack(def)
    this.g.delay(def.windup * 0.75, () => this.state === 'attack' && this.g.audio.play(def.heavy ? 'swingHeavy' : 'swing'))
  }

  private startGuard() {
    // Mashing collapses the window; a calm press, or one right after a deflect, gets all of it.
    this.deflectSpan = this.mashT < 0.32 ? Math.max(0, this.mashT - 0.1) * 0.4 : PLAYER.deflectWindow
    this.guardT = this.mashT = 0; this.set('guard'); this.rig.hold('block', 0.05)
  }

  private startDodge(mx: number, mz: number) {
    if (!mx && !mz) {   // neutral: back-step, or straight into a thrust
      const s = (this.target as Enemy | null)?.atk?.perilous === 'thrust' ? 1 : -1
      mx = Math.sin(this.yaw) * s; mz = Math.cos(this.yaw) * s
    }
    const rel = Math.abs(angDiff(Math.atan2(mx, mz), this.target ? this.yawTo(this.target) : this.yaw))
    this.dodgeForward = rel < 0.9
    if (!this.target) this.yaw = Math.atan2(mx, mz)
    this.set('dodge'); this.combo = 0
    this.vel.set(mx, mz)
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw)
    this.rig.setMove(mx * c - mz * s, mx * s + mz * c)   // the dodge leans toward this direction
    this.rig.oneShot(this.target && rel > 1.9 ? 'dodgeBack' : 'dodge', 0.42)
    this.g.audio.play('dodge'); this.g.fx.dust(this.pos, 0.6)
  }

  private pickTarget() {
    const [mx, mz] = this.g.input.move()
    let best = 9, pick: Fighter | null = null
    for (const e of this.g.enemies) {
      if (e.state === 'dead' || !e.aware) continue
      let d = this.dist(e)
      if (d > 9) continue
      if (mx || mz) d += Math.abs(angDiff(Math.atan2(mx, mz), this.yawTo(e))) * 0.8
      if (e === this.target) d -= 1
      if (d < best) { best = d; pick = e }
    }
    this.target = pick
  }
}
