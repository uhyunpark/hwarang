import { PATH } from '../contracts'
import type { Enemy } from './enemy'
import type { Game } from './game'
import type { Input } from './input'
import { range, rnd } from './rng'

/** Plays through the public input only. skill 0..1 sets timing error, attention and greed. Used by the sim and by ?bot=0.8. */
export class Bot {
  private seen: unknown = null
  private plan: 'deflect' | 'dodge' | 'miss' = 'deflect'
  private error = 0
  private guardFor = 0
  private think = 0
  private node = 1

  constructor(private g: Game, private i: Input, private skill: number) {}

  /** World direction to a screen-space stick (inverse of Input.move). */
  private go(x: number, z: number) { const l = Math.hypot(x, z) || 1; this.i.stick = [(x - z) / l * Math.SQRT1_2, (-x - z) / l * Math.SQRT1_2] }

  tick(dt: number) {
    const { g, i } = this, p = g.player
    i.stick = [0, 0]
    if (g.stats.zone === 'standoff' && p.state === 'script') return this.duelist()
    if ((this.guardFor -= dt) <= 0) i.release('guard')
    i.release('attack'); i.release('dodge'); i.release('heal')
    this.think -= dt
    if (p.state === 'dead' || p.state === 'script') return

    const foes = g.enemies.filter(e => e.aware && e.state !== 'dead')
    if (!foes.length) return this.walk()
    const e = foes.reduce((a, b) => (a.dist(p) < b.dist(p) ? a : b))
    const threat = foes.find(o => o.atk && !o.struck && o.dist(p) < o.atk.range + o.atk.lunge + 1)
    if (threat && this.answer(threat)) return
    const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z, d = Math.hypot(dx, dz)
    const lethal = foes.find(o => o.lethal)
    if (lethal) {
      this.go(lethal.pos.x - p.pos.x, lethal.pos.z - p.pos.z)
      if (lethal.dist(p) < 2.6 && this.think <= 0) { i.press('attack'); this.think = 0.2 }
      return
    }
    if (p.hp < 40 && p.heals && d > 3 && !threat && this.think <= 0) { i.press('heal'); this.think = 0.5; return }
    if (d > 2) this.go(dx, dz)
    else if (this.think <= 0) {
      this.think = range(0.12, 0.7 - this.skill * 0.35)
      if (!threat || rnd() > this.skill) i.press('attack')
    }
  }

  private answer(e: Enemy) {
    const { i, g } = this, p = g.player
    if (this.seen !== e.atk) {
      this.seen = e.atk
      const err = 0.02 + (1 - this.skill) * 0.34
      this.error = range(-err, err)
      this.plan = rnd() > 0.55 + this.skill * 0.44 ? 'miss' : e.atk!.perilous ? 'dodge' : 'deflect'
    }
    if (this.plan === 'miss') return false
    const t = e.strikeT, away = [p.pos.x - e.pos.x, p.pos.z - e.pos.z]
    if (this.plan === 'dodge') {
      if (t < -0.1 + this.error) return t > -0.45
      e.atk!.perilous === 'thrust' ? this.go(-away[0], -away[1]) : this.go(away[0], away[1])
      i.press('dodge'); this.plan = 'miss'
      return true
    }
    if (t > -0.06 + this.error) { i.press('guard'); this.guardFor = 0.3; this.plan = 'miss' }
    return t > -0.35
  }

  private duelist() {
    const { i, g } = this, m = g.enemies.find(e => e.state === 'attack')
    if (!m) i.press('attack')
    else if (m.strikeT > -0.15 + (1 - this.skill) * range(-0.4, 0.2)) i.release('attack')
  }

  private walk() {
    const p = this.g.player
    while (this.node < PATH.length - 1 && p.pos.z < PATH[this.node].z + 1.5) this.node++
    if (this.node > 1 && p.pos.z > PATH[this.node - 1].z + 6) this.node = 1
    const n = PATH[this.node]
    this.go(n.x - p.pos.x, n.z - p.pos.z)
  }
}
