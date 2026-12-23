import type { AttackClip, CharacterId } from '../contracts'

export interface AttackDef {
  clip: AttackClip
  windup: number; active: number; recovery: number
  damage: number; posture: number
  range: number; arc: number          // metres, half-angle in radians
  lunge: number                       // metres travelled through late wind-up and active
  perilous?: 'thrust' | 'sweep'
  heavy?: boolean
}
const A = (clip: AttackClip, windup: number, active: number, recovery: number, damage: number, posture: number, range: number, lunge: number, x: Partial<AttackDef> = {}): AttackDef =>
  ({ clip, windup, active, recovery, damage, posture, range, lunge, arc: 1.1, ...x })

export const PLAYER_COMBO = [
  A('slash1', 0.14, 0.12, 0.26, 12, 13, 2.2, 0.8),
  A('slash2', 0.12, 0.12, 0.26, 12, 13, 2.2, 0.7),
  A('slash3', 0.24, 0.13, 0.42, 22, 24, 2.4, 1.1, { heavy: true }),
]
export const PLAYER = { hp: 100, posture: 100, walk: 3.5, run: 5.4, heals: 3, healAmount: 45, deflectWindow: 0.22, perfectWindow: 0.085 }

export interface EnemyDef {
  id: CharacterId; name: string; hp: number; posture: number; speed: number
  keep: number                        // preferred distance while circling
  rest: [number, number]              // seconds between attack strings
  guard: number                       // chance to answer a player attack with guard
  counter: number                     // chance that a guard is a deflect followed by an attack
  regen: number                       // posture per second at full health
  combos: AttackDef[][]
}
export const SOLDIER: EnemyDef = {
  id: 'soldier', name: '백제 결사대', hp: 80, posture: 95, speed: 2.4, keep: 3.2, rest: [0.6, 1.3], guard: 0.7, counter: 0.3, regen: 6,
  combos: [
    [A('slash1', 0.58, 0.14, 0.7, 16, 20, 2.3, 1.5)],
    [A('slash1', 0.55, 0.14, 0.12, 14, 18, 2.3, 1.5), A('slash2', 0.36, 0.14, 0.75, 14, 18, 2.3, 1.0)],
    [A('heavy', 0.85, 0.15, 0.9, 26, 30, 2.5, 1.9, { heavy: true })],
  ],
}
export const SPEARMAN: EnemyDef = {
  id: 'spearman', name: '백제 창병', hp: 70, posture: 90, speed: 2.2, keep: 4.2, rest: [0.8, 1.6], guard: 0.55, counter: 0.2, regen: 6,
  combos: [
    [A('slash2', 0.6, 0.16, 0.7, 14, 20, 3.0, 1.0)],
    [A('thrust', 0.85, 0.14, 0.9, 32, 0, 3.6, 2.4, { perilous: 'thrust', arc: 0.5 })],
    [A('sweep', 0.8, 0.12, 0.9, 26, 0, 3.2, 1.0, { perilous: 'sweep', arc: 1.6 })],
  ],
}
export const GYEBAEK: EnemyDef = {
  id: 'gyebaek', name: '계백', hp: 420, posture: 330, speed: 2.7, keep: 3.4, rest: [0.35, 0.9], guard: 0.8, counter: 0.45, regen: 9,
  combos: [
    [A('slash1', 0.6, 0.14, 0.12, 20, 20, 2.8, 1.8), A('slash2', 0.4, 0.14, 0.12, 20, 20, 2.8, 1.2), A('slash3', 0.62, 0.15, 0.85, 30, 32, 3.0, 1.6, { heavy: true })],
    [A('slash2', 0.55, 0.14, 0.1, 18, 20, 2.8, 1.6), A('slash1', 0.34, 0.14, 0.75, 18, 20, 2.8, 1.2)],
    [A('heavy', 0.95, 0.16, 0.9, 36, 40, 3.1, 2.6, { heavy: true })],
    [A('thrust', 0.9, 0.14, 0.95, 42, 0, 3.4, 3.4, { perilous: 'thrust', arc: 0.5 })],
  ],
}
export const GYEBAEK_2: EnemyDef = {
  ...GYEBAEK, hp: 400, posture: 380, speed: 3.1, rest: [0.2, 0.65], guard: 0.8, counter: 0.6, regen: 11,
  combos: [
    [A('slash1', 0.5, 0.13, 0.1, 20, 20, 2.8, 2.0), A('slash2', 0.32, 0.13, 0.08, 20, 20, 2.8, 1.2), A('spin', 0.44, 0.22, 0.1, 24, 24, 3.0, 1.4, { arc: 3.2 }), A('slash3', 0.6, 0.15, 0.85, 32, 34, 3.0, 1.6, { heavy: true })],
    [A('sweep', 0.78, 0.12, 0.25, 34, 0, 3.0, 1.2, { perilous: 'sweep', arc: 1.6 }), A('heavy', 0.7, 0.15, 0.85, 34, 38, 3.1, 2.2, { heavy: true })],
    [A('heavy', 0.9, 0.16, 0.12, 36, 40, 3.1, 5.0, { heavy: true }), A('slash2', 0.42, 0.14, 0.7, 20, 22, 2.8, 1.2)],
    [A('slash2', 0.48, 0.13, 0.1, 18, 20, 2.8, 1.8), A('thrust', 0.72, 0.14, 0.95, 44, 0, 3.4, 3.4, { perilous: 'thrust', arc: 0.5 })],
    [A('slash1', 0.46, 0.13, 0.08, 18, 18, 2.8, 1.8), A('slash2', 0.28, 0.13, 0.08, 18, 18, 2.8, 1), A('slash1', 0.28, 0.13, 0.08, 18, 18, 2.8, 1), A('slash2', 0.28, 0.13, 0.75, 18, 18, 2.8, 1)],
  ],
}
