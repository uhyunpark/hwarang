import * as THREE from 'three'
import { fxMaterial, shared } from './common'

const LIFE = .16, SAMPLES = 24, SUB = 5, ROWS = (SAMPLES - 1) * SUB + 1

/** Blade ribbon: samples of base and tip, smoothed with Catmull-Rom so a 60 Hz swing reads as one brush stroke. */
class Trail {
  readonly mesh: THREE.Mesh
  private s = new Float32Array(SAMPLES * 8)   // newest first: base xyz, tip xyz, time, distance
  private n = 0
  private pos = new THREE.BufferAttribute(new Float32Array(ROWS * 6), 3).setUsage(THREE.DynamicDrawUsage)
  private info = new THREE.BufferAttribute(new Float32Array(ROWS * 6), 3).setUsage(THREE.DynamicDrawUsage) // 0 head .. 1 tail, across, metres
  private color = { value: new THREE.Color() }
  private row = new Float32Array(8)

  constructor(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry(), idx: number[] = []
    for (let i = 0; i < ROWS - 1; i++) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2) }
    g.setIndex(idx).setAttribute('position', this.pos).setAttribute('aInfo', this.info)
    this.mesh = new THREE.Mesh(g, fxMaterial(/* glsl */`
      attribute vec3 aInfo; varying vec3 vI;
      void main() { vI = aInfo; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`, /* glsl */`
      uniform vec3 uColor; varying vec3 vI;
      void main() {
        float age = clamp(vI.x, 0., 1.), v = vI.y;
        float inner = mix(.12, .97, pow(age, .62)), w = (v - inner) / (1.02 - inner);     // 0 at the hilt side, 1 at the tip; narrows to nothing
        if (w < 0.) discard;
        float hair = texture2D(uNoise, vec2(vI.z * .03, v * .5)).b * .65 + texture2D(uNoise, vec2(vI.z * .05, v * 1.3)).b * .35;
        float brush = smoothstep(.0, .22, hair - .60 + w * .42 + (1. - age) * .22);       // bristles split toward hilt and tail
        float edge = smoothstep(.80, .93, w) * smoothstep(1.02, .97, w), head = pow(1. - age, 5.);
        float a = clamp(brush * smoothstep(0., .2, w) * (.10 + .62 * w * w) + edge * .8 + head * .25 * w, 0., 1.) * smoothstep(1., .55, age);
        gl_FragColor = vec4(uColor * a * (.9 + 1.7 * edge + .5 * head), a * .85);
      }`, { uColor: this.color }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 5
    scene.add(this.mesh)
  }

  push(b: THREE.Vector3, t: THREE.Vector3, color: number) {
    const s = this.s, now = shared.uTime.value
    if (this.n && now - s[6] > .06) this.n = 0                 // a new swing
    let moved = 0
    if (this.n) {
      moved = Math.hypot(t.x - s[3], t.y - s[4], t.z - s[5])
      if (now > s[6]) { s.copyWithin(8, 0, (SAMPLES - 1) * 8); this.n = Math.min(SAMPLES, this.n + 1) }
      s[7] = (this.n > 1 ? s[15] : 0) + moved
    } else { this.n = 1; s[7] = Math.random() * 20 }
    b.toArray(s, 0); t.toArray(s, 3); s[6] = now
    this.color.value.set(color)
  }

  update() {
    const s = this.s, now = shared.uTime.value, n = this.n
    const alive = n > 1 && now - s[6] < LIFE
    this.mesh.visible = alive
    if (!alive) return
    const P = this.pos.array, I = this.info.array, r = this.row
    let k = 0
    for (let i = 0; i < n - 1; i++) for (let j = i ? 1 : 0; j <= SUB; j++) {
      const u = j / SUB, a = Math.max(0, i - 1) * 8, b = i * 8, c = b + 8, d = Math.min(n - 1, i + 2) * 8
      for (let e = 0; e < 8; e++) {
        const p0 = s[a + e], p1 = s[b + e], p2 = s[c + e], p3 = s[d + e]
        r[e] = e > 5 ? p1 + (p2 - p1) * u : p1 + .5 * u * (p2 - p0 + u * (2 * p0 - 5 * p1 + 4 * p2 - p3 + u * (3 * (p1 - p2) + p3 - p0)))
      }
      const age = Math.max((now - r[6]) / LIFE, (s[7] - r[7]) / (s[7] - s[n * 8 - 1] || 1))   // the tail end is always a point
      P.set(r.subarray(0, 6), k * 6)
      I[k * 6] = I[k * 6 + 3] = age; I[k * 6 + 1] = 0; I[k * 6 + 4] = 1; I[k * 6 + 2] = I[k * 6 + 5] = r[7]
      k++
    }
    this.mesh.geometry.setDrawRange(0, (k - 1) * 6)
    this.pos.needsUpdate = this.info.needsUpdate = true
  }
}

export function createTrails(scene: THREE.Scene) {
  const map = new Map<string, Trail>()
  return {
    trail(key: string, base: THREE.Vector3, tip: THREE.Vector3, color: number) {
      let t = map.get(key)
      if (!t) map.set(key, t = new Trail(scene))
      t.push(base, tip, color)
    },
    update() { for (const t of map.values()) t.update() },
  }
}
