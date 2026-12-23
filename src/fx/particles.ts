import * as THREE from 'three'
import { groundHeight } from '../world/ground'
import { fxMaterial, quad, rnd, shared } from './common'

const MAX = 700, F = 12
const enum Kind { Spark, Drop, Clip }
const STRAW = [[.62, .42, .16], [.80, .62, .32], [.40, .25, .08], [.90, .78, .56]]

/** One instanced draw for everything simulated on the CPU: sparks, blood drops, grass clippings. */
export function createParticles(scene: THREE.Scene) {
  const gpu = new Float32Array(MAX * F), buf = new THREE.InstancedInterleavedBuffer(gpu, F).setUsage(THREE.DynamicDrawUsage)
  const g = new THREE.InstancedBufferGeometry()
  g.index = quad.index
  g.setAttribute('position', quad.attributes.position)
  ;['iPos', 'iAxis', 'iColor'].forEach((n, i) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)))
  g.instanceCount = 0
  const mesh = new THREE.Mesh(g, fxMaterial(/* glsl */`
    attribute vec4 iPos, iAxis, iColor;    // centre + half width, half axis + kind, rgb + heat
    varying vec2 vP; varying vec4 vC; varying float vKind;
    void main() {
      vP = position.xy; vC = iColor; vKind = iAxis.w;
      vec3 c = (viewMatrix * vec4(iPos.xyz, 1.)).xyz, a = mat3(viewMatrix) * iAxis.xyz;
      vec2 side = normalize(vec2(-a.y, a.x) + 1e-5);
      vec3 p = c + a * position.y + vec3(side * iPos.w * position.x, 0.);
      if (vKind < .5) p += normalize(a + 1e-5) * iPos.w * position.y;   // round caps for slow sparks
      gl_Position = projectionMatrix * vec4(p, 1.);
    }`, /* glsl */`
    varying vec2 vP; varying vec4 vC; varying float vKind;
    void main() {
      float x = abs(vP.x), y = vP.y * .5 + .5;
      if (vKind < .5) {                                                 // spark: hot head, cooling tail
        float w = mix(.15, 1., y), k = smoothstep(w, w * .25, x) * smoothstep(0., .5, y) * smoothstep(1., .9, y);
        gl_FragColor = vec4(vC.rgb * k, 0.);
      } else if (vKind < 1.5) {                                         // ink drop
        float w = sqrt(max(0., y * (1. - y))) * 2. * mix(.35, 1., y), k = smoothstep(w, w - .25, x);
        gl_FragColor = vec4(vC.rgb, 1.) * k * vC.a;
      } else {
        float k = smoothstep(1. - y * y, .7 - y * y, x);
        gl_FragColor = vec4(vC.rgb * mix(vec3(1.), vec3(.95, .55, .48), uMood), 1.) * k * vC.a;
      }
    }`))
  mesh.frustumCulled = false
  mesh.renderOrder = 6
  scene.add(mesh)

  // Simulation state: struct of arrays, dead entries swapped with the last.
  const S = 12, st = new Float32Array(MAX * S)   // x y z  vx vy vz  life max  kind size  tone phase
  let n = 0
  function add(kind: Kind, p: THREE.Vector3, vx: number, vy: number, vz: number, life: number, size: number, tone: number, lead: number) {
    if (n === MAX) return
    st.set([p.x + vx * lead, p.y + vy * lead, p.z + vz * lead, vx, vy, vz, life, life, kind, size, tone, Math.random() * 6.283], n++ * S)
  }

  // ---- core flash and its light
  const flashU = { uAge: { value: 9 }, uPower: { value: 1 }, uSpin: { value: 0 } }
  const flash = new THREE.Mesh(quad, fxMaterial(/* glsl */`
    uniform float uAge, uPower; varying vec2 vP;
    void main() {
      vP = position.xy;
      vec4 c = viewMatrix * vec4(modelMatrix[3].xyz, 1.);
      c.z += .35;
      gl_Position = projectionMatrix * (c + vec4(position.xy * (.42 + .14 * uPower), 0., 0.));
    }`, /* glsl */`
    uniform float uAge, uPower, uSpin; varying vec2 vP;
    void main() {
      float r = length(vP), a = atan(vP.y, vP.x) + uSpin, k = 1. - uAge;
      float ray = texture2D(uNoise, vec2(a / 6.2832 * .5 + uSpin, uSpin)).b;                    // uneven splinters of light
      ray = pow(smoothstep(.45, .95, ray), 2.) * smoothstep(1., .1, r);
      float cross1 = exp(-abs(sin(a)) * r * 60.) * smoothstep(1., .0, r);                       // one long glint
      float core = exp(-r * r * mix(50., 160., uAge));
      vec3 c = vec3(4., 3.3, 2.2) * core * k + vec3(4., 2.1, .7) * (ray * .8 + cross1) * k;
      gl_FragColor = vec4(c, 0.);
    }`, flashU))
  flash.frustumCulled = false
  flash.renderOrder = 7
  flash.visible = false
  const light = new THREE.PointLight('#ffb060', 0, 6, 1.6)
  scene.add(flash, light)

  return {
    sparks(p: THREE.Vector3, dir: THREE.Vector3, power: number) {
      const count = Math.round(18 + 20 * power), base = Math.atan2(dir.z, dir.x)
      for (let i = 0; i < count; i++) {
        const fan = i % 2 ? rnd(-.9, .9) : rnd(-Math.PI, Math.PI)         // half follow the blade, the rest burst round
        const el = rnd(-.25, 1.15), sp = (3 + 9 * Math.random() ** 1.6) * (.75 + .3 * power), a = base + fan
        add(Kind.Spark, p, Math.cos(a) * Math.cos(el) * sp, Math.sin(el) * sp, Math.sin(a) * Math.cos(el) * sp,
          rnd(.14, .5) * (i % 5 ? 1 : 1.9), rnd(.011, .023) * (.8 + .2 * power), rnd(.75, 1.35), rnd(.045, .1))
      }
      flash.position.copy(p); light.position.copy(p); light.position.y += .25
      flashU.uAge.value = 0; flashU.uPower.value = power; flashU.uSpin.value = Math.random() * 7
      flash.visible = true
    },
    drops(p: THREE.Vector3, dir: THREE.Vector3, power: number) {
      for (let i = 0; i < 9 + 9 * power; i++) {
        const a = Math.atan2(dir.z, dir.x) + rnd(-.6, .6), sp = rnd(1.5, 6) * (.8 + .2 * power)
        add(Kind.Drop, p, Math.cos(a) * sp, rnd(.3, 3.6), Math.sin(a) * sp, rnd(.5, .9), rnd(.009, .026), 1, rnd(.01, .05))
      }
    },
    clippings(x: number, z: number, r: number, amount: number) {
      const at = new THREE.Vector3(), w = shared.uWind.value
      for (let i = 0; i < Math.min(46, amount * 34); i++) {
        const a = Math.random() * 6.283, l = Math.sqrt(Math.random()) * r
        at.set(x + Math.cos(a) * l, 0, z + Math.sin(a) * l)
        at.y = groundHeight(at.x, at.z) + rnd(.15, .7)
        add(Kind.Clip, at, Math.cos(a) * rnd(.3, 1.8) + w.x * w.z, rnd(1.2, 3.8), Math.sin(a) * rnd(.3, 1.8) + w.y * w.z, rnd(.8, 1.7), rnd(.07, .2), Math.floor(Math.random() * 4), 0)
      }
    },
    update(dt: number, realDt: number) {
      const w = shared.uWind.value
      for (let i = 0; i < n; i++) {
        const o = i * S
        st[o + 6] -= dt
        if (st[o + 6] <= 0) { n--; st.copyWithin(o, n * S, n * S + S); i--; continue }
        const kind = st[o + 8], age = 1 - st[o + 6] / st[o + 7], size = st[o + 9]
        const drag = Math.exp(-dt * (kind === Kind.Spark ? 2.6 : kind === Kind.Drop ? .6 : 2.4))
        st[o + 3] *= drag; st[o + 5] *= drag
        st[o + 4] = st[o + 4] * drag - dt * (kind === Kind.Clip ? 4.2 : 9.8)
        if (kind === Kind.Clip) { st[o + 3] += w.x * w.z * dt * 3; st[o + 5] += w.y * w.z * dt * 3 }
        for (let c = 0; c < 3; c++) st[o + c] += st[o + 3 + c] * dt
        const floor = groundHeight(st[o], st[o + 2]) + .025
        if (st[o + 1] < floor) {
          st[o + 1] = floor
          if (kind === Kind.Spark) { st[o + 4] = Math.abs(st[o + 4]) * .42; st[o + 3] *= .7; st[o + 5] *= .7 }
          else if (kind === Kind.Drop) st[o + 6] = Math.min(st[o + 6], .001)
          else st[o + 3] = st[o + 4] = st[o + 5] = 0
        }
        const k = i * F, vx = st[o + 3], vy = st[o + 4], vz = st[o + 5]
        gpu[k] = st[o]; gpu[k + 1] = st[o + 1]; gpu[k + 2] = st[o + 2]; gpu[k + 7] = kind
        if (kind === Kind.Clip) {
          const ph = st[o + 11] + age * 9 * (st[o + 1] > floor + .01 ? 1 : 0), tilt = Math.sin(ph * 1.7), c = STRAW[st[o + 10]]
          gpu[k + 3] = .009
          gpu[k + 4] = Math.cos(ph) * size * .6; gpu[k + 5] = tilt * size * .4; gpu[k + 6] = Math.sin(ph) * size * .6
          gpu[k + 8] = c[0]; gpu[k + 9] = c[1]; gpu[k + 10] = c[2]; gpu[k + 11] = Math.min(1, (1 - age) * 4)
        } else {
          const streak = kind === Kind.Spark ? .026 : .012
          gpu[k + 4] = vx * streak; gpu[k + 5] = vy * streak; gpu[k + 6] = vz * streak
          if (kind === Kind.Spark) {
            const h = (1 - age) * st[o + 10], e = 3.6 * h * h + .9 * h           // white-hot, amber, ember red
            gpu[k + 3] = size * (1 - age * .5)
            gpu[k + 8] = e; gpu[k + 9] = e * Math.min(.75, h * h * .62); gpu[k + 10] = e * Math.min(.55, h * h * h * .34); gpu[k + 11] = 1
          } else {
            gpu[k + 3] = size
            gpu[k + 8] = .16; gpu[k + 9] = .006; gpu[k + 10] = .01; gpu[k + 11] = 1
          }
        }
      }
      g.instanceCount = n
      mesh.visible = n > 0
      if (n) { buf.clearUpdateRanges(); buf.addUpdateRange(0, n * F); buf.needsUpdate = true }
      const age = flashU.uAge.value += realDt / .06    // real time: hitstop must not hold the glare over the fighters
      flash.visible = age < 1
      light.intensity = age < 1.6 ? 4 * flashU.uPower.value * (1 - age / 1.6) ** 2 : 0
    },
  }
}
