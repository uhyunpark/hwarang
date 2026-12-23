// Headless playthroughs: same Game code, stub presentation, bot input, fixed step, fixed seed.
import * as THREE from 'three'
import type { CharacterRig, UiState } from '../src/contracts'
import { Bot } from '../src/game/bot'
import { Game } from '../src/game/game'
import { Input } from '../src/game/input'
import { seed } from '../src/game/rng'

const quiet = <T extends object>(over: Partial<T> = {}) => new Proxy(over, { get: (t, k) => (t as never)[k] ?? (() => Promise.resolve()) }) as T

function stubRig(): CharacterRig {
  const root = new THREE.Object3D()
  const at = (o: THREE.Vector3, d: number) => o.set(root.position.x + Math.sin(root.rotation.y) * d, 1.1, root.position.z + Math.cos(root.rotation.y) * d)
  return quiet<CharacterRig>({ root, bladeBase: o => at(o, 0.5), bladeTip: o => at(o, 1.5) })
}

export interface Result { seed: number; skill: number; finished: boolean; stuck: boolean; stats: Game['stats']; problems: string[] }

export async function play(s: number, skill: number, opts: { at?: number; limit?: number; retries?: number; bot?: (g: Game, i: Input) => { tick(dt: number): void }; onEnd?: (g: Game) => void } = {}): Promise<Result> {
  seed(s)
  const input = new Input(), problems: string[] = []
  let choices = 0, gaveUp = false, last: UiState | null = null
  const retries = opts.retries ?? 6
  const game: Game = new Game({
    rig: stubRig, fx: quiet(), post: quiet(), audio: quiet({ unlock: async () => {} }), input, scene: new THREE.Object3D(),
    project: () => ({ x: 0, y: 0 }),
    ui: quiet({
      update: (u: UiState) => { last = u },
      deathChoice: (o: { canRise: boolean; onRise(): void; onRestart(): void }) => { if (o.canRise) o.onRise(); else if (choices++ < retries) o.onRestart(); else gaveUp = true },
    }),
  })
  game.restart(opts.at ?? 0)
  const bot = opts.bot?.(game, input) ?? new Bot(game, input, skill), limit = opts.limit ?? 1500, dt = 1 / 60
  let t = 0
  for (; t < limit && !game.stats.finished && !gaveUp; t += dt) {
    bot.tick(dt); game.update(dt)
    await Promise.resolve(); await Promise.resolve()   // let the async level script advance
    const p = game.player
    if (![p.pos.x, p.pos.z, p.hp, p.posture, p.yaw].every(Number.isFinite)) { problems.push(`non-finite player state at ${t.toFixed(1)}s`); break }
    if (last && ((last as UiState).hp < 0 || (last as UiState).posture > 1.001)) { problems.push('UI value out of range'); break }
  }
  opts.onEnd?.(game)
  return { seed: s, skill, finished: game.stats.finished, stuck: t >= limit, stats: game.stats, problems }
}
