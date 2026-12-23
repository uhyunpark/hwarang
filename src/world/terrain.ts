import * as THREE from 'three'
import { ARENA, CLEARING_A, CLEARING_B } from '../contracts'
import { groundHeight, pathDistance, smooth } from './ground'
import { ZELKOVA } from './layout'

const C = (hex: string) => new THREE.Color(hex)
const DUST = C('#a5967d'), EARTH = C('#796a58'), DAMP = C('#5a4a3c'), SOIL = C('#75643f'), STRAW = C('#97824f'), ASH = C('#2a2f33'), LEAF = C('#8a4630')

/** Grid lines: `fine` spacing between a and b, growing outwards. */
function axis(a: number, b: number, fine: number, reach: number) {
  const mid = Array.from({ length: Math.round((b - a) / fine) + 1 }, (_, i) => a + i * fine), out: number[] = []
  for (let s = fine, d = 0; d < reach;) { s = Math.min(s * 1.25, 8); d += s; out.push(d) }
  return [...out.slice().reverse().map(d => a - d), ...mid, ...out.map(d => b + d)]
}

// Broad brush patches: layered sines, no texture.
const wob = (x: number, z: number, f: number) =>
  .5 + .25 * (Math.sin(x * f + 1.7 * Math.sin(z * f * .7)) + Math.sin(z * f * 1.1 + 1.9 * Math.sin(x * f * .6 + 2)))

export function createTerrain() {
  const xs = axis(-22, 16, .55, 85), zs = axis(-124, 14, .55, 85), nx = xs.length
  const pos = new Float32Array(nx * zs.length * 3), col = new Float32Array(pos.length), idx: number[] = []
  const c = new THREE.Color()
  zs.forEach((z, j) => xs.forEach((x, i) => {
    const k = (j * nx + i) * 3, y = groundHeight(x, z), p = pathDistance(x, z)
    const d = p + (wob(x, z, .9) - .5) * 1.5 + (wob(x + 9, z, 2.6) - .5) * .6       // ragged edge
    const patch = smooth(.42, .62, wob(x * 1.0, z * .8, .55)), fleck = smooth(.55, .7, wob(z, x, 1.7))
    c.copy(EARTH).lerp(DUST, smooth(-.4, -3.2, d) * (.55 + .45 * patch))
    c.lerp(DAMP, fleck * .15 * smooth(-6, -.5, d))
    const inA = Math.hypot(x - ARENA.x, z - ARENA.z)
    if (inA < ARENA.r + 4) c.lerp(ASH, smooth(ARENA.r + 4, ARENA.r - 1, inA) * (.62 + .16 * wob(x, z, .3)))  // trampled, burnt
    for (const q of [CLEARING_A, CLEARING_B]) c.lerp(DUST, .3 * smooth(q.r * .7, 0, Math.hypot(x - q.x, z - q.z)))
    c.lerp(DAMP, .45 * smooth(-.9, .1, d) * smooth(1.2, .1, d))                       // dark lip under the grass
    const g = smooth(-.1, 1, d)
    if (g > 0) c.lerp(new THREE.Color().copy(SOIL).lerp(STRAW, patch * .7), g)
    c.lerp(LEAF, .55 * smooth(7.5, 2, Math.hypot(x - ZELKOVA[0], z - ZELKOVA[1])) * (.4 + .6 * fleck))
    pos.set([x, y, z], k)
    col.set([c.r, c.g, c.b], k)
    if (i < nx - 1 && j < zs.length - 1) { const v = j * nx + i; idx.push(v, v + nx, v + 1, v + 1, v + nx, v + nx + 1) }
  }))
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true })
  // Broad, soft washes over the vertex colours. Pure function of world xz.
  mat.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvXZ = position.xz;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vXZ;
      float hash(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 43.7); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
      }
      float wash(vec2 p) { return smoothstep(.3, .7, vnoise(p) * .75 + vnoise(p * 2.3 + 5.) * .25) - .5; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 q = mat2(.97, .24, -.24, .97) * vXZ;
      float tone = 1. + .1 * wash(q * vec2(.42, .2)) + .05 * wash(q * vec2(1.5, .55) + 17.);
      diffuseColor.rgb *= tone;`)
  }
  const m = new THREE.Mesh(g, mat)
  m.name = 'terrain'
  m.receiveShadow = true
  return m
}
