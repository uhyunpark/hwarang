export type Action = 'attack' | 'guard' | 'dodge' | 'heal'

/** Held state plus short-lived buffered presses. No DOM: bots and tests drive it directly. */
export class Input {
  private held: Record<Action, boolean> = { attack: false, guard: false, dodge: false, heal: false }
  private pressedAt: Record<Action, number> = { attack: -9, guard: -9, dodge: -9, heal: -9 }
  private clock = 0
  /** Screen-space stick: x right, y up. */
  stick: [number, number] = [0, 0]
  onPause = () => {}

  poll(realDt: number) { this.clock += realDt }
  press(a: Action) { this.held[a] = true; this.pressedAt[a] = this.clock }
  release(a: Action) { this.held[a] = false }
  isHeld(a: Action) { return this.held[a] }
  /** True once per press, up to `buffer` seconds after it. */
  take(a: Action, buffer = 0.22) {
    if (this.clock - this.pressedAt[a] > buffer) return false
    this.pressedAt[a] = -9
    return true
  }
  clear() { this.stick = [0, 0]; for (const a of Object.keys(this.held) as Action[]) { this.held[a] = false; this.pressedAt[a] = -9 } }
  /** Movement in world XZ, corrected for the 45-degree camera. */
  move(): [number, number] {
    const [sx, sy] = this.stick, l = Math.hypot(sx, sy)
    if (l < 0.01) return [0, 0]
    const m = Math.min(1, l) / l * Math.SQRT1_2
    return [(sx - sy) * m, (-sx - sy) * m]
  }
}

const KEYS: Record<string, Action> = { KeyJ: 'attack', KeyK: 'guard', Space: 'dodge', ShiftLeft: 'dodge', KeyR: 'heal' }
const PAD: Record<number, Action> = { 5: 'attack', 4: 'guard', 1: 'dodge', 0: 'dodge', 12: 'heal' }

export class DomInput extends Input {
  private keys = new Set<string>()
  private padPrev: boolean[] = []

  constructor() {
    super()
    addEventListener('keydown', e => {
      if (e.repeat) return
      this.keys.add(e.code)
      if (e.code === 'Escape') this.onPause()
      const a = KEYS[e.code]
      if (a) { this.press(a); e.preventDefault() }
    })
    addEventListener('keyup', e => { this.keys.delete(e.code); if (KEYS[e.code]) this.release(KEYS[e.code]) })
    addEventListener('mousedown', e => { if (e.button === 0) this.press('attack'); if (e.button === 2) this.press('guard') })
    addEventListener('mouseup', e => { if (e.button === 0) this.release('attack'); if (e.button === 2) this.release('guard') })
    addEventListener('contextmenu', e => e.preventDefault())
    addEventListener('blur', () => { this.keys.clear(); this.clear() })
  }

  override poll(realDt: number) {
    super.poll(realDt)
    const k = (c: string) => (this.keys.has(c) ? 1 : 0)
    this.stick = [k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft'), k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown')]
    const p = navigator.getGamepads?.().find(Boolean)
    if (!p) return
    if (Math.hypot(p.axes[0], p.axes[1]) > 0.25) this.stick = [p.axes[0], -p.axes[1]]
    p.buttons.forEach((b, i) => {
      if (b.pressed === !!this.padPrev[i]) return
      this.padPrev[i] = b.pressed
      if (PAD[i]) b.pressed ? this.press(PAD[i]) : this.release(PAD[i])
      else if (i === 9 && b.pressed) this.onPause()
    })
  }
}
