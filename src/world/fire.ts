import * as THREE from 'three'
import type { FrameCtx } from '../contracts'
import { groundHeight } from './ground'

const DUSK_SMOKE = new THREE.Color('#8a7284') // lighter than the dusk haze behind it

const BILLBOARD = `
  attribute vec4 aSeed; // fire xyz, random
  attribute float aSize;
  uniform float uTime; uniform vec3 uWind;
  varying vec2 vUv; varying float vSeed; varying float vLife; varying float vHigh;
  vec3 camRight() { return vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); }
  vec3 camUp() { return vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]); }`

/** Licking flames and drifting smoke at each fire [x, z, height, size]; point lights at [x, z]. */
export function createFire(fires: [number, number, number, number][], lightSpots: [number, number][]) {
  const group = new THREE.Group()
  const uniforms = { uTime: { value: 0 }, uWind: { value: new THREE.Vector3() }, uMood: { value: 0 }, uSmoke: { value: new THREE.Color() } }
  const layer = (per: number, vertexShader: string, fragmentShader: string, blending: THREE.Blending) => {
    const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1)
    g.index = quad.index
    g.attributes = { ...quad.attributes }
    const seed = fires.flatMap(([x, z, h]) => Array.from({ length: per }, (_, i) => [x, groundHeight(x, z) + h, z, i / per + x * .137]).flat())
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(seed), 4))
    g.setAttribute('aSize', new THREE.InstancedBufferAttribute(new Float32Array(fires.flatMap(f => Array(per).fill(f[3]))), 1))
    g.instanceCount = seed.length / 4
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms, vertexShader: BILLBOARD + vertexShader, fragmentShader, transparent: true, depthWrite: false, blending }))
    m.frustumCulled = false
    group.add(m)
  }

  layer(9, `
    void main() {
      vUv = uv; vSeed = aSeed.w;
      float n = fract(aSeed.w * 7.31);
      float t = fract(uTime * (.75 + n * .6) + aSeed.w * 3.7);
      vLife = t;
      vec3 p = aSeed.xyz + vec3(sin(aSeed.w * 40.) * .2, .0, cos(aSeed.w * 57.) * .2) * (1. - t * .6);
      p.y += t * 1.05 * aSize;
      p.xz += uWind.xy * uWind.z * t * t * .55;
      float s = mix(.62, .16, t) * smoothstep(0., .12, t) * aSize;
      vec3 lean = normalize(vec3(uWind.x, 0., uWind.y) * uWind.z * .35 + vec3(0., 1., 0.));
      p += camRight() * position.x * s + lean * position.y * s * 1.9;
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
    }`, `
    varying vec2 vUv; varying float vSeed; varying float vLife;
    uniform float uTime;
    void main() {
      vec2 p = vUv * 2. - 1.;
      p.x += sin(p.y * 3.5 + uTime * 9. + vSeed * 30.) * .16 * (p.y + 1.);
      float body = 1. - length(vec2(p.x / (.78 - .5 * (p.y * .5 + .5)), p.y));   // teardrop
      float a = smoothstep(0., .16, body);
      if (a < .01) discard;
      vec3 c = mix(vec3(1.7, .2, .02), vec3(3., 1.05, .14), smoothstep(.1, .6, body - vLife * .35));
      gl_FragColor = vec4(c, a * (1. - vLife * vLife) * .8);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`, THREE.NormalBlending)

  layer(12, `
    void main() {
      vUv = uv; vSeed = aSeed.w;
      float t = fract(uTime * .11 + aSeed.w);
      vLife = t;
      vec3 p = aSeed.xyz;
      bool low = aSize < .01;
      p.y += low ? t * .9 : .7 + t * 3.2;
      p.xz += uWind.xy * (.3 + uWind.z) * t * (low ? 16. : 4.5) + vec2(sin(t * 9. + aSeed.w * 20.), cos(t * 7. + aSeed.w * 31.)) * .3 * t;
      float s = .5 + t * 2.6;
      p += camRight() * position.x * s + camUp() * position.y * s;
      vHigh = low ? smoothstep(-.5, .5, p.y - aSeed.y) * .6 * smoothstep(1., .7, t) : 1. - t;   // melt into the ground
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
    }`, `
    varying vec2 vUv; varying float vSeed; varying float vLife; varying float vHigh;
    uniform vec3 uSmoke; uniform float uMood;
    void main() {
      vec2 p = vUv * 2. - 1.;
      float a = atan(p.y, p.x), r = length(p) * (1. + .12 * sin(a * 3. + vSeed * 40.) + .07 * sin(a * 7. - vSeed * 60.));
      float k = smoothstep(1., .25, r) * smoothstep(0., .12, vLife) * vHigh;
      gl_FragColor = vec4(uSmoke, k * mix(.16, .6, uMood));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`, THREE.NormalBlending)

  const lights = lightSpots.map(([x, z]) => {
    const l = new THREE.PointLight('#ff8438', 0, 10, 1.5)
    l.position.set(x, groundHeight(x, z) + 1.9, z)
    group.add(l)
    return l
  })

  return {
    group,
    update(ctx: FrameCtx, fog: THREE.Color) {
      const near = ctx.focus.z < -70 // the war camp is out of frame before this
      group.children.forEach(c => { if (c instanceof THREE.Mesh) c.visible = near })
      uniforms.uTime.value = ctx.time
      uniforms.uWind.value.set(ctx.wind.x, ctx.wind.z, ctx.wind.strength)
      uniforms.uMood.value = ctx.mood
      uniforms.uSmoke.value.copy(fog).multiplyScalar(.3).lerp(DUSK_SMOKE, ctx.mood)
      lights.forEach((l, i) => {
        const t = ctx.time * 9 + i * 17
        const flicker = .82 + .1 * Math.sin(t) + .07 * Math.sin(t * 2.3 + 1) + .05 * Math.sin(t * 5.1)
        l.intensity = near ? flicker * (14 + 26 * ctx.mood) : 0
      })
    },
  }
}
