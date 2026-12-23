import * as THREE from 'three'
import { ARENA, CLEARING_A, CLEARING_B, type AudioSys, type CharacterId, type CharacterRig, type EnemyMark, type FrameCtx, type Fx, type PostFx, type Ui, type UiState } from '../contracts'
import { GYEBAEK, GYEBAEK_2, SOLDIER, SPEARMAN, type AttackDef, type EnemyDef } from './data'
import { Enemy } from './enemy'
import { damp, type Fighter } from './fighter'
import type { Input } from './input'
import { seal } from './path'
import { Player } from './player'
import { range } from './rng'

export interface Deps {
  rig(id: CharacterId): CharacterRig
  fx: Fx; post: Pick<PostFx, 'kick' | 'setLetterbox' | 'setDesaturate'>; audio: AudioSys; ui: Ui; input: Input
  scene: THREE.Object3D
  /** World to CSS pixels */
  project(p: THREE.Vector3): { x: number; y: number }
}
const DAMAGE_TAKEN = 0.75          // demo leniency; 1 = as listed in data.ts
const CANCEL = Symbol('cancelled')
const V = () => new THREE.Vector3()
const a = V(), b = V(), c = V()

/** Everything the simulation reports; the balance harness reads this. */
export const newStats = () => ({ time: 0, zone: 'title', deaths: 0, rises: 0, deflects: 0, perfects: 0, blocks: 0, hitsTaken: 0, hitsLanded: 0, enemyGuards: 0, executions: 0, kills: 0, stomps: 0, standoff: 0, playerStaggers: 0, zones: {} as Record<string, number>, finished: false })

export class Game {
  readonly fx: Fx; readonly audio: AudioSys; readonly input: Input
  player: Player
  enemies: Enemy[] = []
  stats = newStats()
  readonly ctx: FrameCtx = { time: 0, dt: 0, realDt: 0, wind: { x: -0.35, z: -0.94, strength: 0.6 }, focus: V(), pushers: [], mood: 0 }
  /** Camera state for the renderer. */
  readonly cam = { dist: 24, shake: V(), focus: V() }
  camDist = 17
  inCombat = false
  paused = false
  private trauma = 0
  private hitstop = 0
  private slow = { v: 1, t: 0 }
  private timers: { at: number; f: () => void }[] = []
  private waiters: { ok: () => boolean; res: () => void; rej: (e: unknown) => void }[] = []
  private token: Enemy | null = null
  private executing: Enemy | null = null
  private moodTo = 0
  private gust = 0.6
  private boss: Enemy | null = null
  private watch: Enemy | null = null          // scripted camera interest
  private checkpoint = 0
  private risen = false
  private hudOn = false
  private stepT = 0
  private pushPool = Array.from({ length: 8 }, () => new THREE.Vector4())

  constructor(private d: Deps) {
    this.fx = d.fx; this.audio = d.audio; this.input = d.input
    this.player = new Player(this.addRig('hwarang'), this)
    this.player.place(0, 4, Math.PI)
    this.player.toFree(); this.player.set('script')
    this.cam.focus.copy(this.player.pos).y += 0.9
    d.input.onPause = () => { if (this.stats.zone !== 'title') this.setPaused(!this.paused) }
  }

  private addRig(id: CharacterId) { const r = this.d.rig(id); if (id === 'gyebaek') r.root.scale.setScalar(1.14); this.d.scene.add(r.root); return r }
  setPaused(p: boolean) { this.paused = p; this.input.clear(); this.d.ui.pause(p); this.audio.setMuted(p) }

  // ---------- time ----------
  delay(s: number, f: () => void) { this.timers.push({ at: this.ctx.time + s, f }) }
  private until(ok: () => boolean) { return new Promise<void>((res, rej) => this.waiters.push({ ok, res, rej })) }
  private wait(s: number) { const end = this.ctx.time + s; return this.until(() => this.ctx.time >= end) }
  private stop(s: number) { this.hitstop = Math.max(this.hitstop, s) }
  private slowmo(v: number, realSeconds: number) { this.slow = { v, t: realSeconds } }
  shake(v: number) { this.trauma = Math.min(1, this.trauma + v) }

  /** Advance by real seconds. Sub-steps keep blade contact reliable at low frame rates. */
  update(realDt: number) {
    if (this.paused) { this.ctx.dt = 0; this.ctx.realDt = realDt; return }
    this.input.poll(realDt)
    this.hitstop -= realDt; this.slow.t -= realDt
    const scale = this.hitstop > 0 ? 0 : this.slow.t > 0 ? this.slow.v : 1
    this.audio.setSlowmo(this.slow.t > 0 ? this.slow.v : 1)
    const dt = realDt * scale, n = Math.max(1, Math.ceil(dt / 0.0175))
    for (let i = 0; i < n; i++) this.step(dt / n)
    this.ctx.dt = dt; this.ctx.realDt = realDt
    this.follow(realDt)
    this.d.ui.update(this.uiState(), realDt)
  }

  private step(dt: number) {
    const x = this.ctx
    x.time += dt; this.stats.time += dt
    for (let i = this.timers.length - 1; i >= 0; i--) if (this.timers[i].at <= x.time) this.timers.splice(i, 1)[0].f()
    for (const w of [...this.waiters]) if (w.ok()) { this.waiters.splice(this.waiters.indexOf(w), 1); w.res() }
    x.mood = damp(x.mood, this.moodTo, 0.5, dt)
    x.wind.strength = this.gust * (1 + 0.45 * Math.sin(x.time * 0.6) * Math.sin(x.time * 0.23 + 1))
    this.audio.setWind(x.wind.strength)
    if (dt === 0) { this.player.rig.update(0, x.wind); for (const e of this.enemies) e.rig.update(0, x.wind); return }

    this.passToken()
    this.player.tick(dt, x.wind)
    for (const e of this.enemies) e.tick(dt, x.wind)
    this.separate()
    this.blades()
    this.footsteps(dt)
  }

  // ---------- combat ----------
  hasToken(e: Enemy) { return this.token === e }
  private passToken() {
    const t = this.token
    if (t && t.aware && t.state !== 'dead' && !(t.served && t.state === 'free')) return
    if (t) t.served = false
    const live = this.enemies.filter(e => e.aware && e.state === 'free' && (e !== t || this.enemies.filter(o => o.aware).length < 2))
    this.token = live.sort((p, q) => p.dist(this.player) - q.dist(this.player))[0] ?? null
  }

  private separate() {
    const all: Fighter[] = [this.player, ...this.enemies.filter(e => e.state !== 'dead')]
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const p = all[i], q = all[j]
      if (this.executing && (p === this.player && q === this.executing)) continue
      const dx = q.pos.x - p.pos.x, dz = q.pos.z - p.pos.z, d = Math.hypot(dx, dz) || 0.01, o = p.radius + q.radius - d
      if (o <= 0) continue
      const k = o / d / 2
      p.pos.x -= dx * k; p.pos.z -= dz * k; q.pos.x += dx * k; q.pos.z += dz * k
    }
  }

  private blades() {
    const all: Fighter[] = [this.player, ...this.enemies]
    for (const f of all) {
      if (!f.atk || !f.bladeLive) continue
      f.rig.bladeBase(a); f.rig.bladeTip(b)
      this.fx.trail(f.key, a, b, f.atk.perilous ? 0xff3a22 : f === this.player ? 0xfff3d8 : 0xcfd8e6)
      if (f.strikeT > 0) this.fx.cutGrass((a.x + b.x) / 2, (a.z + b.z) / 2, 0.7)
      if (f.struck || f.strikeT < f.atk.active * 0.3) continue
      const foes: Fighter[] = f === this.player ? this.enemies : [this.player]
      for (const o of foes) {
        if (o.state === 'dead' || f.dist(o) > f.atk.range + o.radius * 0.5 || f.facing(o) > f.atk.arc) continue
        if (f === this.player) this.playerHits(o as Enemy, f.atk)
        else this.enemyHits(f as Enemy, f.atk)
        if (!f.atk) break
      }
      if (f.atk && f.strikeT > f.atk.active) f.struck = true
      if (f === this.player && f.atk && f.strikeT >= f.atk.active * 0.3) f.struck = true
    }
  }

  private contact(p: Fighter, q: Fighter, h = 1.2) { a.lerpVectors(p.pos, q.pos, 0.55); a.y = p.pos.y + h; b.subVectors(q.pos, p.pos).setY(0).normalize(); return a }

  private playerHits(e: Enemy, atk: AttackDef) {
    const p = this.player
    if (e.state === 'script') return
    const r = e.react(), at = this.contact(p, e)
    e.aware = true
    if (r !== 'none') {
      this.stats.enemyGuards++
      e.onGuard(r === 'deflect')
      this.fx.sparks(at, b, r === 'deflect' ? 1 : 0.5)
      this.audio.play(r === 'deflect' ? 'deflect' : 'block', { gain: 0.8 })
      this.stop(0.04); this.shake(0.12)
      e.push.set(b.x, b.z).multiplyScalar(r === 'deflect' ? 0.8 : 2)
      if (r === 'deflect') { p.onRecoil(); p.push.set(-b.x, -b.z).multiplyScalar(2.5); p.combo = 0 }
      if (e.addPosture(atk.posture * (r === 'deflect' ? 0.2 : 0.5))) this.breakEnemy(e)
      return
    }
    this.stats.hitsLanded++
    e.hp = Math.max(0, e.hp - atk.damage)
    e.flash(0xffffff, 0.8)
    this.fx.blood(at, b, atk.heavy ? 1.5 : 1)
    this.audio.play('hit'); this.stop(atk.heavy ? 0.085 : 0.05); this.shake(atk.heavy ? 0.3 : 0.18)
    e.push.set(b.x, b.z).multiplyScalar(e.boss ? 0.8 : atk.heavy ? 4 : 2)
    const broken = e.addPosture(atk.posture * (e.boss ? 0.6 : 0.8))   // cuts drain vitality; deflects break posture
    if (e.hp <= 0) e.boss ? this.breakEnemy(e) : this.kill(e)
    else if (broken) this.breakEnemy(e)
    else if (e.state !== 'stagger') e.onHit(!!atk.heavy)
  }

  private enemyHits(e: Enemy, atk: AttackDef) {
    const p = this.player
    if (e.struck) return
    if (atk.perilous === 'thrust' && p.state === 'dodge' && p.dodgeForward && p.t < 0.36) return this.stomp(e)
    if (p.invulnerable) return
    e.struck = true
    const at = this.contact(e, p)
    if (p.state === 'guard' && !atk.perilous && p.facing(e) < 1.9) {
      if (p.deflecting) {
        const fine = p.perfect
        this.stats.deflects++; if (fine) this.stats.perfects++
        p.onDeflect(); p.addPosture(atk.posture * (fine ? 0.1 : 0.25)); p.posture = Math.min(p.posture, p.maxPosture - 1)
        this.fx.sparks(at, c.copy(b).negate(), fine || atk.heavy ? 2 : 1)
        this.audio.play(fine || atk.heavy ? 'deflectPerfect' : 'deflect')
        this.d.post.kick(fine ? 0.9 : 0.55); this.stop(fine ? 0.095 : 0.07); this.shake(fine ? 0.32 : 0.22)
        p.push.set(b.x, b.z).multiplyScalar(1.6); e.push.set(-b.x, -b.z).multiplyScalar(1.4)
        if (e.addPosture((atk.heavy ? 34 : 20) * (fine ? 1.3 : 1))) this.breakEnemy(e)
        else e.onDeflected()
      } else {
        this.stats.blocks++
        p.onBlock(); this.audio.play('block'); this.fx.sparks(at, b, 0.4); this.stop(0.04); this.shake(0.16)
        p.push.set(b.x, b.z).multiplyScalar(atk.heavy ? 5 : 3)
        if (p.addPosture(atk.posture)) { this.stats.playerStaggers++; p.onStagger(); this.audio.play('postureBreak'); this.shake(0.4) }
      }
      return
    }
    this.stats.hitsTaken++
    p.hp -= atk.damage * DAMAGE_TAKEN; p.flash(0xff5040, 1)
    this.fx.blood(at, b, atk.heavy || atk.perilous ? 1.6 : 1)
    this.audio.play('hit', { pitch: 0.85 }); this.d.post.kick(0.8); this.stop(0.08); this.shake(0.45)
    p.push.set(b.x, b.z).multiplyScalar(atk.heavy || atk.perilous ? 6 : 3.5)
    if (p.hp <= 0) { p.hp = 0; void this.fall(e) }
    else if (p.addPosture(atk.posture * 0.5)) { this.stats.playerStaggers++; p.onStagger(); this.audio.play('postureBreak') }
    else p.onHit(!!atk.heavy || !!atk.perilous)
  }

  /** Dodging into a thrust pins the blade. */
  private stomp(e: Enemy) {
    const p = this.player
    this.stats.stomps++
    e.struck = true
    p.set('dodge'); p.t = 0.12; p.vel.setLength(0.01); p.yaw = p.yawTo(e); p.rig.oneShot('stomp', 0.5)
    this.contact(p, e, 0.5)
    this.fx.sparks(a, b, 1.5); this.fx.shockwave(a, 0xfff0c8); this.audio.play('deflectPerfect', { pitch: 0.75 })
    this.stop(0.12); this.shake(0.4); this.d.post.kick(0.8)
    if (e.addPosture(e.boss ? 58 : 60)) this.breakEnemy(e); else e.onRecoil()
  }

  private breakEnemy(e: Enemy) {
    e.onStagger(); this.audio.play('postureBreak'); this.stop(0.12); this.slowmo(0.45, 0.45); this.shake(0.4)
    this.fx.shockwave(e.pos, 0xc0202a)
  }

  private kill(e: Enemy) {
    this.stats.kills++
    e.die(); e.rig.hold('death'); this.audio.play('death'); this.slowmo(0.4, 0.35)
    this.delay(0.9, () => this.fx.dust(e.pos, 1))
  }

  perilous(e: Enemy) {
    this.audio.play('perilous')
    const s = this.d.project(c.copy(e.pos).setY(e.pos.y + 2.4))
    this.d.ui.perilous(s.x, s.y)
  }

  tryExecute() {
    if (this.executing) return true
    const e = this.enemies.find(o => o.lethal && o.dist(this.player) < 3)
    if (!e) return false
    void this.execute(e)
    return true
  }

  private async execute(e: Enemy) {
    const p = this.player
    this.executing = e; this.stats.executions++
    const yaw = p.yawTo(e)
    p.set('script'); e.set('script'); p.yaw = yaw; e.yaw = yaw + Math.PI
    // Snap to the paired-animation distance over the wind-up.
    const from = p.pos.clone(), to = c.copy(e.pos).add(a.set(-Math.sin(yaw), 0, -Math.cos(yaw)).multiplyScalar(1.1)).clone()
    const t0 = this.ctx.time
    p.rig.attack('execute', 0.42, 0.2, 0.8); e.rig.hold('executed', 0.1)
    this.audio.play('draw')
    this.d.post.setLetterbox(0.8); this.d.post.setDesaturate(0.85)
    const others = this.enemies.filter(o => o !== e && o.aware && o.state !== 'dead')
    for (const o of others) { o.set('script'); o.rig.hold('locomotion') }
    try {
      await this.until(() => { const k = Math.min(1, (this.ctx.time - t0) / 0.3); p.pos.lerpVectors(from, to, k); return this.ctx.time - t0 >= 0.44 })
      this.audio.play('execute'); this.stop(0.14); this.slowmo(0.3, 0.7); this.shake(0.55); this.d.post.kick(1)
      p.rig.bladeTip(a); this.fx.blood(a.setY(e.pos.y + 1.15), b.set(Math.sin(yaw), 0.3, Math.cos(yaw)), 2.4)
      await this.wait(0.36)
      this.fx.blood(a.copy(e.pos).setY(e.pos.y + 1.2), b.set(Math.cos(yaw), 0.5, -Math.sin(yaw)), 3)
      this.shake(0.3)
      await this.wait(0.62)
      if (--e.lives > 0) { e.posture = 0; e.rig.hold('kneel') } else { this.stats.kills++; e.die() }
      await this.wait(0.25)
    } finally {
      this.executing = null
      this.d.post.setLetterbox(0); this.d.post.setDesaturate(0)
    }
    for (const o of others) if (o.state === 'script') o.toFree(range(0.6, 1.4))
    if (p.state === 'script' && !(e.boss)) p.toFree()
  }

  // ---------- defeat and the vow ----------
  private async fall(by: Enemy) {
    const p = this.player
    this.stats.deaths++
    p.set('dead'); p.vel.set(0, 0)
    const spared = by.boss && !this.risen
    p.rig.hold(spared ? 'captured' : 'death')
    this.audio.play('death'); this.audio.setMusic('silence'); this.slowmo(0.3, 1.2); this.d.post.setDesaturate(1); this.hint(null); this.showHud(false)
    for (const e of this.enemies) if (e.state !== 'dead' && e.state !== 'script') { e.set('script'); e.rig.hold('locomotion') }
    try {
      await this.wait(1.5)
      if (spared) {
        this.d.post.setLetterbox(1)
        void this.d.ui.subtitle('계백', '투구를 벗겨 보니, 아직 어린아이로구나.', 2.8)
        await this.wait(3)
        void this.d.ui.subtitle('계백', '살려 보내겠다. 다시는 오지 마라.', 2.6)
        await this.wait(2.6)
      }
    } catch (e) { if (e !== CANCEL) throw e; return }
    this.d.ui.deathChoice({ canRise: !this.risen, onRise: () => this.rise(), onRestart: () => this.restart(this.checkpoint) })
  }

  private rise() {
    const p = this.player
    this.risen = true; this.stats.rises++
    this.showHud(true)
    p.hp = p.maxHp * 0.6; p.posture = 0
    p.set('script'); p.rig.oneShot('getup', 1.1)
    this.audio.play('revive'); this.audio.play('bell'); this.shake(0.3)
    this.d.post.setDesaturate(0); this.d.post.setLetterbox(0); this.fx.shockwave(p.pos, 0xa8262b)
    void this.d.ui.card('임전무퇴', '싸움에 임하여 물러서지 않는다', 1.8)
    for (const e of this.enemies) if (e.state !== 'dead' && e.dist(p) < 5) { const y = p.yawTo(e); e.push.set(Math.sin(y), Math.cos(y)).multiplyScalar(14) }
    this.audio.setMusic(this.boss ? (this.boss.lives > 1 ? 'boss' : 'bossPhase2') : 'combat')
    this.delay(1.1, () => { if (p.state === 'script') p.toFree(); for (const e of this.enemies) if (e.state === 'script') e.toFree(range(0.5, 1)) })
  }

  // ---------- level script ----------
  title() {
    this.stats.zone = 'title'
    this.d.ui.hud(false); this.hudOn = false; this.camDist = 13
    this.d.ui.title(() => { void this.audio.unlock().then(() => { this.audio.play('bell'); this.audio.setMusic('explore') }); this.begin(0) })
  }

  /** checkpoint: 0 field, 1 clearing A, 2 clearing B, 3 arena, 4 arena phase 2 (tests only) */
  begin(cp: number) {
    void (async () => {
      try {
        if (cp <= 0) await this.field()
        if (cp <= 1) await this.duel()
        if (cp <= 2) await this.standoff()
        await this.arena(cp >= 4)
      } catch (e) { if (e !== CANCEL) throw e }
    })()
  }

  restart(cp: number) {
    for (const w of this.waiters.splice(0)) w.rej(CANCEL)
    this.timers = []; this.executing = null; this.token = null; this.boss = null; this.watch = null; this.risen = false
    for (const e of this.enemies) { this.d.scene.remove(e.rig.root); e.rig.dispose() }
    this.enemies = []; seal.zone = null; this.inCombat = false; this.hitstop = 0; this.slow.t = 0
    this.d.post.setDesaturate(0); this.d.post.setLetterbox(0); this.hint(null)
    this.input.clear()
    const at = [[0, 4], [1, -17], [-7, -52], [-2, -90], [-2, -98]][cp]
    this.player.place(at[0], at[1], Math.PI); this.player.reset()
    this.cam.focus.copy(this.player.pos).y += 0.9
    this.moodTo = this.ctx.mood = [0, 0.1, 0.35, 0.65, 1][cp]
    this.audio.setMusic('explore')
    this.showHud(true)
    void this.d.ui.fade(1, 0).then(() => this.d.ui.fade(0, 0.8))
    this.begin(cp)
  }

  private showHud(v: boolean) { this.hudOn = v; this.d.ui.hud(v) }
  private hint(h: string | null) { this.d.ui.hint(h) }
  private zone(name: string, cp: number) { this.stats.zone = name; this.stats.zones[name] = this.stats.time; this.checkpoint = cp }
  private inside(z: { x: number; z: number; r: number }, margin = 0) { return Math.hypot(this.player.pos.x - z.x, this.player.pos.z - z.z) < z.r - margin }
  private spawn(def: EnemyDef, x: number, z: number, yaw = 0) {
    const e = new Enemy(`e${this.enemies.length}`, this.addRig(def.id), def, this)
    e.place(x, z, yaw); this.enemies.push(e); return e
  }
  private allDead(es: Enemy[]) { return es.every(e => e.state === 'dead') }

  private async field() {
    this.zone('field', 0)
    this.player.set('script'); this.player.rig.hold('locomotion'); this.showHud(false)
    this.camDist = 17; this.moodTo = 0.05
    this.d.post.setLetterbox(1)
    await this.wait(1.2)
    void this.d.ui.card('황산벌', '660년 음력 7월', 2.6)
    await this.wait(3.4)
    void this.d.ui.subtitle('품일', '네가 나이는 어리나 뜻과 기개가 있다. 오늘이 공을 세울 때다.', 3.6)
    await this.wait(3.2)
    this.d.post.setLetterbox(0); this.showHud(true); this.player.toFree()
    this.hint('<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 이동. 바람이 부는 쪽으로')
    this.gust = 1.1
    await this.until(() => this.player.pos.z < -8)
    this.hint(null)
  }

  private async duel() {
    this.zone('duel', 1)
    this.moodTo = 0.2; this.gust = 0.8
    const e = this.spawn(SOLDIER, CLEARING_A.x - 1, CLEARING_A.z - 3)
    await this.until(() => this.inside(CLEARING_A, 0.8))
    seal.zone = CLEARING_A; this.inCombat = true; this.camDist = 14.5
    this.audio.play('draw'); this.audio.setMusic('combat'); e.alert(1.6)
    this.hint('적의 칼이 닿는 순간 <kbd>마우스 오른쪽</kbd> 또는 <kbd>K</kbd>로 튕겨낸다')
    await this.until(() => this.stats.deflects >= 2 || e.lethal || e.state === 'dead')
    if (e.state !== 'dead') this.hint('튕겨낼수록 적의 기세가 무너진다. <kbd>마우스 왼쪽</kbd> 또는 <kbd>J</kbd>로 벤다')
    while (e.state !== 'dead') {
      await this.until(() => e.lethal || e.state === 'dead')
      if (e.lethal) this.hint('자세가 무너졌다. 다가가 <kbd>마우스 왼쪽</kbd> 또는 <kbd>J</kbd>로 끝낸다')
      await this.until(() => !e.lethal)
      this.hint(null)
    }
    this.hint(null)
    await this.wait(1.2)
    this.release()
  }

  private release() { seal.zone = null; this.inCombat = false; this.camDist = 17; this.audio.setMusic('explore') }

  /** Hold attack; let go as the first man strikes. A second follows at once. */
  private async standoff() {
    this.zone('standoff', 2)
    const p = this.player, Z = CLEARING_B
    this.moodTo = 0.45; this.gust = 1
    const men = [this.spawn(SOLDIER, Z.x, Z.z - 0.8), this.spawn(SOLDIER, Z.x - 2.4, Z.z - 2.2), this.spawn(SPEARMAN, Z.x + 2.4, Z.z - 2)]
    await this.until(() => this.inside(Z, 1.6) && p.state !== 'dead')
    seal.zone = Z; this.inCombat = true
    p.set('script'); for (const m of men) m.set('script')
    p.yaw = p.yawTo(men[0]); for (const m of men) m.yaw = m.yawTo(p)
    this.audio.setMusic('tension'); this.d.post.setLetterbox(1); this.camDist = 13; this.gust = 1.7; this.watch = men[0]
    p.rig.hold('standoff', 0.4); this.input.take('attack')
    this.showHud(false)
    this.hint('<kbd>마우스 왼쪽</kbd> 또는 <kbd>J</kbd>를 꾹 누르고 있는다')
    const held = () => this.input.isHeld('attack')
    await this.wait(1)   // read the hint even if the button is already down
    // Letting go before anyone moves restarts the wait. Three times, or never holding, and the men stop waiting: a plain fight.
    let ready = false
    for (let tries = 0; tries < 3 && !ready; tries++) {
      const bored = this.ctx.time + 10
      await this.until(() => held() || this.ctx.time > bored)
      if (!held()) break
      this.audio.play('drum'); this.hint('그대로 누르고 있다가, 적이 칼을 휘두르는 순간 뗀다')
      const calm = this.ctx.time + range(1.4, 2.8)
      await this.until(() => this.ctx.time > calm || !held())
      ready = held()
      if (!ready) this.hint('너무 일찍 뗐다. <kbd>마우스 왼쪽</kbd> 또는 <kbd>J</kbd>를 떼지 말고 꾹 누르고 있는다')
    }

    let ok = true
    for (let i = 0; i < 2 && ok && ready; i++) {
      const m = men[i]
      this.watch = m
      if (i) {
        this.hint('한 명 더. 다시 꾹 누른다')
        const patience = this.ctx.time + 2.5
        await this.until(() => held() || this.ctx.time > patience)
        await this.wait(0.25)
      }
      m.startAttack({ ...SOLDIER.combos[0][0], windup: i ? 0.8 : 0.95, lunge: Math.max(1, m.dist(p) - 1.2) })
      await this.until(() => !held() || m.strikeT > -0.45)
      if (held()) this.hint('지금 뗀다!')
      await this.until(() => !held() || m.strikeT > 0.05)
      this.hint(null)
      ok = !held() && m.strikeT > -0.45 && m.strikeT <= 0.05
      if (!ok) break
      this.stats.standoff++
      p.yaw = p.yawTo(m); p.rig.attack('iai', 0.05, 0.1, 0.5)
      this.audio.play('draw'); this.audio.play('swingHeavy')
      await this.wait(0.07)
      this.fx.blood(this.contact(p, m), b, 2.4); this.audio.play('execute'); this.stop(0.16); this.shake(0.5); this.d.post.kick(1)
      this.kill(m); this.slowmo(0.22, 0.8)
      await this.wait(0.3)
    }
    if (!ok) {
      p.hp = Math.max(1, p.hp - 40); p.flash(0xff5040); this.fx.blood(this.contact(men[0], p), b, 1.8)
      this.audio.play('hit'); this.shake(0.6); this.stop(0.12)
    }
    this.input.clear(); this.watch = null
    this.d.post.setLetterbox(0); this.showHud(true); this.camDist = 15.5; this.gust = 1; this.audio.setMusic('combat')
    p.toFree(); if (!ok) p.onHit(true)
    for (const m of men) if (m.state !== 'dead') { m.toFree(range(0.8, 1.8)); m.aware = true }
    this.hint('붉은 <b>危</b>는 막을 수 없다. 찌르기는 <kbd>Space</kbd>로 파고들고, 하단 베기는 뒤로 피한다')
    await this.until(() => this.allDead(men))
    this.hint(null)
    await this.wait(1.2)
    this.release()
    if (p.hp < 60 && p.heals) this.hint('<kbd>R</kbd> 회복')
    await this.until(() => p.pos.z < -80); this.hint(null)
  }

  private async arena(phase2: boolean) {
    this.zone('boss', 3)
    const p = this.player
    this.moodTo = 0.75; this.gust = 0.7
    const e = this.boss = this.spawn(GYEBAEK, ARENA.x, ARENA.z - 4)
    e.lives = 2; e.set('script')
    await this.until(() => this.inside(ARENA, 2) && p.state !== 'dead')
    seal.zone = ARENA; this.inCombat = true; this.camDist = 16.5
    if (phase2) { e.lives = 1; await this.secondLife(e) } else {
      p.set('script'); p.yaw = p.yawTo(e); p.rig.hold('locomotion'); this.showHud(false)
      this.d.post.setLetterbox(1); this.audio.setMusic('tension'); this.audio.play('drum')
      await this.wait(0.8)
      void this.d.ui.subtitle('계백', '신라에는 이런 아이까지 전장에 세우는가.', 2.8)
      await this.wait(3)
      void this.d.ui.card('계백', '階伯, 백제의 달솔', 2)
      this.audio.play('bell')
      await this.wait(2.2)
      this.d.post.setLetterbox(0); this.showHud(true); p.toFree(); this.audio.setMusic('boss')
      e.toFree(0.9); e.aware = true
    }
    if (!phase2) {
      await this.until(() => e.lives === 1 && !this.executing)
      await this.secondLife(e)
    }
    await this.until(() => e.state === 'dead' && !this.executing)
    this.audio.setMusic('silence'); this.boss = null; this.inCombat = false; this.gust = 1.4
    p.set('script'); p.rig.oneShot('sheathe', 1.4); this.audio.play('sheathe')
    this.showHud(false); this.d.post.setLetterbox(1); this.camDist = 20; this.moodTo = 0.6
    await this.wait(2)
    this.audio.setMusic('ending')
    void this.d.ui.card('결착', '기록은 이 싸움을 다르게 적었다', 3.4)
    await this.wait(4.4)
    this.stats.zone = 'ending'; this.stats.finished = true
    this.d.ui.ending(() => location.reload())
  }

  private async secondLife(e: Enemy) {
    const p = this.player
    e.set('script'); e.vel.set(0, 0); p.set('script'); p.rig.hold('locomotion')
    this.audio.setMusic('silence'); this.moodTo = 1; this.gust = 2
    const y = e.yawTo(p); p.push.set(Math.sin(y), Math.cos(y)).multiplyScalar(16)
    await this.wait(0.9)
    void this.d.ui.subtitle('계백', '오천이 일어섰다. 나 하나 눕는다고 끝나지 않는다.', 2.6)
    await this.wait(1.4)
    e.rig.oneShot('getup', 1.2); this.audio.play('drum'); this.audio.play('postureBreak', { pitch: 0.6 })
    await this.wait(1.2)
    e.adopt(GYEBAEK_2)
    this.fx.shockwave(e.pos, 0xc0202a); this.fx.dust(e.pos, 2); this.shake(0.6)
    this.audio.setMusic('bossPhase2')
    p.toFree(); e.toFree(0.5); e.aware = true
  }

  // ---------- presentation ----------
  private footsteps(dt: number) {
    const v = this.player.vel.length()
    if (this.player.state !== 'free' || v < 0.5) return
    if ((this.stepT += dt * v) > 1.5) { this.stepT = 0; this.audio.play('step', { gain: v > 4 ? 0.6 : 0.35 }); if (v > 4.5) this.fx.dust(this.player.pos, 0.25) }
  }

  private follow(dt: number) {
    const p = this.player, t = this.executing ?? this.watch ?? p.target ?? this.boss
    a.copy(p.pos)
    if (t && t.state !== 'dead' && t.dist(p) < 16) a.lerp(t.pos, this.executing || this.watch ? 0.5 : 0.34)
    else if (this.stats.zone !== 'title') { a.x += p.vel.x * 0.35; a.z += p.vel.y * 0.35 }
    a.y += 0.9
    const f = this.cam.focus, k = this.executing ? 7 : 4
    f.set(damp(f.x, a.x, k, dt), damp(f.y, a.y, k, dt), damp(f.z, a.z, k, dt))
    const spread = t && !this.executing ? Math.max(0, t.dist(p) - 5) * 0.5 : 0
    this.cam.dist = damp(this.cam.dist, this.executing ? 9.5 : this.camDist + spread, this.executing ? 6 : 2.2, dt)
    this.trauma = Math.max(0, this.trauma - dt * 1.9)
    const s = this.trauma ** 2 * 0.42, n = performance.now() / 1000
    this.cam.shake.set(Math.sin(n * 71), Math.sin(n * 83 + 1), Math.sin(n * 67 + 2)).multiplyScalar(s)
    this.ctx.focus.copy(f)
    const list = [p, ...this.enemies].filter(o => Math.hypot(o.pos.x - f.x, o.pos.z - f.z) < 22).slice(0, 8)
    this.ctx.pushers = list.map((o, i) => this.pushPool[i].set(o.pos.x, o.pos.y, o.pos.z, o.state === 'dead' ? 1.1 : 0.75))
  }

  private uiState(): UiState {
    const p = this.player, B = this.boss
    const enemies: EnemyMark[] = []
    if (this.hudOn) for (const e of this.enemies) {
      if (e.state === 'dead') continue
      const s = this.d.project(c.copy(e.pos).setY(e.pos.y + (e.boss ? 2.5 : 2.15)))
      enemies.push({ id: e.key, x: s.x, y: s.y, hp: e.hp / e.maxHp, posture: e.posture / e.maxPosture, visible: e.lethal || (e.aware && !e.boss), lethal: e.lethal, perilous: !!e.atk?.perilous && e.strikeT < 0 })
    }
    return {
      hp: p.hp / p.maxHp, posture: p.posture / p.maxPosture, heals: p.heals, enemies,
      boss: B && B.aware && this.hudOn ? { name: '계백', hanja: '階伯', hp: B.hp / B.maxHp, posture: B.posture / B.maxPosture, lives: B.lives } : null,
    }
  }
}
