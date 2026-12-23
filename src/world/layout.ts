import * as THREE from 'three'
import { PATH } from '../contracts'
import { groundHeight, pathDistance } from './ground'

/** x, z, yaw, scale, tilt. Screen axes: right = (+X,-Z), up = (-X,-Z). Anything above knee height stays on the -X/-Z side. */
type Place = [x: number, z: number, yaw: number, scale?: number, tilt?: number]

/** Around path node i, facing its centre: angle in degrees (0 = +X, 90 = -Z, 180 = -X), metres outside the walkable edge.
 *  From a clearing's centre the play camera frames 165..195 (upper left) and 75..105 (upper right), up to about 1.5-2.5 m high. */
function ring(i: number, deg: number, d: number, scale = 1, turn = 0, tilt = 0): Place {
  const a = deg * Math.PI / 180, { x, z, r } = PATH[i]
  let l = r
  while (pathDistance(x + Math.cos(a) * l, z - Math.sin(a) * l) < d) l += .1
  return [x + Math.cos(a) * l, z - Math.sin(a) * l, a - Math.PI / 2 + turn, scale, tilt]
}
/** On the falling (-X) side at depth z, d metres outside the edge. */
function left(z: number, d: number, yaw: number, scale = 1): Place {
  let x = 0
  while (pathDistance(x, z) < d || pathDistance(x - 1, z) < pathDistance(x, z)) x -= .1
  return [x, z, yaw, scale]
}
const START = 0, A = 2, B = 4, BOSS = 6

export const ZELKOVA: Place = ring(A, 172, 1.5, .92)

const BRAZIERS: Place[] = [ring(BOSS, 187, .15), ring(BOSS, 83, .15), ring(BOSS, 150, .5), ring(BOSS, 118, .5), ring(BOSS, 207, .5), ring(BOSS, 62, .5)]
const BURNING: Place[] = [ring(BOSS, 176, 1.5), ring(BOSS, 172, 1.5), ring(BOSS, 95, 1.5), ring(BOSS, 134, 1.8)]
/** x, z, height of the flame base, size. Size 0 = smoke only: upwind of the arena, so it drifts across the fight. */
export const FIRES: [number, number, number, number][] = [
  ...BRAZIERS.map(([x, z]): [number, number, number, number] => [x, z, 1.12, 1]),
  ...BURNING.map(([x, z], i): [number, number, number, number] => [x, z, .75 + (i % 2) * .35, 1.25]),
  ...[232, 246, 300].map((a): [number, number, number, number] => { const [x, z] = ring(BOSS, a, .5); return [x, z, .5, 0] }),
]
export const FIRE_LIGHTS: [number, number][] = [ring(BOSS, 184, .1), ring(BOSS, 86, .1), ring(BOSS, 134, .2)].map(([x, z]) => [x, z])

export const PLACEMENTS: Record<string, Place[]> = {
  pine_a: [ring(START, 188, 3.4, 1), left(-46, 4, .3), ring(B, 152, 3.5, .95), left(-90, 4.5, -.4), left(-20, 6, 2.4, .9)],
  pine_b: [left(-3, 5, 1, .85), left(-9, 11, 0, .9), ring(B, 205, 7), left(-86, 9, 1, .95), ring(BOSS, 170, 9), ring(A, 160, 10), ring(BOSS, 112, 9)],
  pine_c: [left(-15, 4, .4), ring(A, 64, .8, .85, -1.9), left(-54, 3.5, -.5, .95), ring(B, 113, 2.2, .85, .4), left(-94, 3, .2), left(3, 9, 2.6, .9), ring(BOSS, 80, 8, 1.2)],
  zelkova: [ZELKOVA],
  boulder_a: [left(-9, .9, .4, .7), ring(B, 163, 1.2, .8, 1), left(-84, 1.1, 2, .75)],
  boulder_b: [ring(A, 190, .7, .8), left(-50, 1, 2.2, .75), ring(A, 57, .5, .5, 1)],
  boulder_c: [left(-8, .5, 1), ring(A, 194, .4, 1, 2), ring(A, 20, .4, .8), ring(B, 90, .5, 1.1), ring(B, 10, .4, .8, 2), ring(START, 200, .4, .9), ring(BOSS, 20, .5, .9), ring(BOSS, 330, .5, .8, 1)],
  vow_stone: [ring(START, 158, .5, .95, .55, -.05)],
  pagoda: [ring(B, 186, 1.5, .78, -.45)],
  banner: [ring(BOSS, 142, 1.4), ring(BOSS, 126, 1.4), ring(BOSS, 212, 1.2, .9), ring(BOSS, 56, 1.2, .9)],
  standard: [ring(BOSS, 180.5, .2, 1, -.4), ring(BOSS, 196, .6, 1, -.35), ring(BOSS, 89.5, .2, 1, .45), ring(BOSS, 74, .6, 1, .35), ring(B, 176, .6, 1, -.45), ring(B, 106, .3, 1, .6), left(-92, .7, .9)],
  palisade: [191, 174, 157, 140, 123, 106, 95, 78].map((a, i) => ring(BOSS, a, 1.5, .9, (i % 3 - 1) * .06)),
  cheval: [ring(BOSS, 193, .8, .95, .2), ring(BOSS, 76, .8, .95, -.1), left(-89, 1.1, .75, .95)],
  cart: [ring(BOSS, 105, 1.3, .9, .3)],
  drum: [ring(BOSS, 159, 1.2, .85, -.2)],
  brazier: BRAZIERS,
  spear_stuck: [ring(BOSS, 178, .4), ring(BOSS, 184, .8, .95, 2), ring(BOSS, 87, .5, 1, 1), ring(BOSS, 93.5, .8, 1.05, 2.4), ring(BOSS, 140, .5, 1, .3), ring(B, 173, .5), ring(B, 110, .4, .95, 2), left(-91, .4, 1)],
  shield_stuck: [ring(BOSS, 176, .3, 1, -.3), ring(BOSS, 81, .35, 1.05, .2), ring(BOSS, 130, .4), ring(B, 171, .35, 1, -.3), ring(B, 102, .3, 1, .5), left(-92.6, .5, 1.2)],
  arrow: arrows(),
}

function random(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
}

/** Spent arrows in the turf just past the edges of the two later fights. */
function arrows(): Place[] {
  const r = random(5), out: Place[] = []
  while (out.length < 34) {
    const z = -58 - r() * 66, x = PATH[4].x + 14 - r() * 34, d = pathDistance(x, z)
    if (d > .15 && d < 1.6) out.push([x, z, 1.2 + r() * .7, .9 + r() * .3, (r() - .5) * .3])
  }
  return out
}

export interface Scatter { name: string; geometry: THREE.BufferGeometry; matrices: THREE.Matrix4[]; colors: THREE.Color[] }

/** Ankle-high detail only: pebbles along the path lip and fallen leaves under the zelkova. */
export function scatter(): Scatter[] {
  const r = random(9), q = new THREE.Quaternion(), e = new THREE.Euler()
  const make = (name: string, geometry: THREE.BufferGeometry, n: number, colors: string[],
    pick: () => [number, number] | null, place: () => [THREE.Vector3, number, number, number]): Scatter => {
    const matrices: THREE.Matrix4[] = [], cols: THREE.Color[] = []
    while (matrices.length < n) {
      const p = pick()
      if (!p) continue
      const [s, tilt, yaw, lift] = place()
      matrices.push(new THREE.Matrix4().compose(new THREE.Vector3(p[0], groundHeight(p[0], p[1]) + lift, p[1]), q.setFromEuler(e.set(tilt, yaw, tilt * .7)), s))
      cols.push(new THREE.Color(colors[Math.floor(r() * colors.length)]))
    }
    return { name, geometry, matrices, colors: cols }
  }
  const leaf = new THREE.BufferGeometry()
  leaf.setAttribute('position', new THREE.Float32BufferAttribute([-.5, 0, 0, 0, .06, .3, .5, 0, 0, 0, .06, -.3], 3))
  leaf.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3))
  leaf.setIndex([0, 1, 2, 0, 2, 3])
  return [
    make('pebbles', new THREE.DodecahedronGeometry(1, 0), 260, ['#8d877c', '#78705f', '#a39a86'], () => {
      const x = -22 + r() * 40, z = 11 - r() * 136, d = pathDistance(x, z)
      return d < .4 && d > -2.6 && r() < .25 + (d + 2.6) * .3 ? [x, z] : null
    }, () => { const s = .03 + r() ** 3 * .11; return [new THREE.Vector3(s * 1.3, s * .6, s), r() * .3, r() * 6, s * .2] }),
    make('leaves', leaf, 620, ['#a8321e', '#c4491f', '#d9782a', '#7e2418', '#e0a03c'], () => {
      const a = r() * 6.283, l = r() ** .6 * 11.5, x = ZELKOVA[0] + 1.5 + Math.cos(a) * l * 1.15, z = ZELKOVA[1] + Math.sin(a) * l
      return pathDistance(x, z) < .5 ? [x, z] : null
    }, () => { const s = .1 + r() * .1; return [new THREE.Vector3(s, s, s), (r() - .5) * .5, r() * 6, .02] }),
  ]
}
