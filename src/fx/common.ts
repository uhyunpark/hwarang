import * as THREE from 'three'

/** Tiling smooth noise. R: broad (4+8 cells), G: medium (8+16), B: fine (32+64). */
function makeNoise() {
  const N = 256, data = new Uint8Array(N * N * 4)
  const layer = (cells: number, seed: number) => {
    const g = Float32Array.from({ length: cells * cells }, (_, i) => { const s = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s) })
    const f = (t: number) => t * t * (3 - 2 * t)
    return (x: number, y: number) => {
      const u = x / N * cells, v = y / N * cells, i = Math.floor(u), j = Math.floor(v), a = f(u - i), b = f(v - j)
      const at = (p: number, q: number) => g[(q % cells) * cells + p % cells]
      return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
    }
  }
  const pairs = [[layer(4, 1), layer(8, 2)], [layer(8, 3), layer(16, 4)], [layer(32, 5), layer(64, 6)]]
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = (y * N + x) * 4
    pairs.forEach(([a, b], c) => { data[k + c] = 255 * (a(x, y) * .68 + b(x, y) * .32) })
    data[k + 3] = 255
  }
  const t = new THREE.DataTexture(data, N, N)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = t.minFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** Uniforms shared by every fx material. uTime is a private clock: the sum of ctx.dt. */
export const shared = {
  uTime: { value: 0 },
  uMood: { value: 0 },
  uNoise: { value: makeNoise() },
  uWind: { value: new THREE.Vector3(0, -1, 1) },   // xz direction, strength
}

export const GLSL = /* glsl */`
uniform float uTime, uMood; uniform sampler2D uNoise; uniform vec3 uWind;
const vec3 GOLD_DUST = vec3(.62, .43, .24), DUSK_DUST = vec3(.34, .13, .10);`

/** Premultiplied output: alpha 0 adds light, alpha 1 covers. */
export function fxMaterial(vertexShader: string, fragmentShader: string, uniforms = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, ...uniforms }, vertexShader: GLSL + vertexShader, fragmentShader: GLSL + fragmentShader,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  })
}

/** Ring buffer of instances whose motion lives in the vertex shader; written only on spawn. Attributes i0, i1, ... are vec4. */
export class Pool {
  readonly mesh: THREE.Mesh
  private attrs: THREE.InstancedBufferAttribute[]
  private cursor = 0
  constructor(scene: THREE.Scene, shape: THREE.BufferGeometry, readonly size: number, vecs: number, material: THREE.Material, order: number) {
    const g = new THREE.InstancedBufferGeometry()
    g.index = shape.index
    g.setAttribute('position', shape.attributes.position)
    this.attrs = Array.from({ length: vecs }, (_, i) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4)
      g.setAttribute('i' + i, a)
      return a
    })
    g.instanceCount = 0
    this.mesh = new THREE.Mesh(g, material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = order
    scene.add(this.mesh)
  }
  spawn(...v: number[]) {
    const i = this.cursor++ % this.size
    this.attrs.forEach((a, k) => { for (let c = 0; c < 4; c++) a.array[i * 4 + c] = v[k * 4 + c]; a.needsUpdate = true })
    ;(this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.min(this.cursor, this.size)
  }
}

export const quad = new THREE.PlaneGeometry(2, 2)
/** Strip with x = -1/1 across and y = 0..1 along. */
export const strip = (n: number) => new THREE.PlaneGeometry(2, 1, 1, n).translate(0, .5, 0)
export const rnd = (a: number, b: number) => a + Math.random() * (b - a)
