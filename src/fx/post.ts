import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import type { PostFx } from '../contracts'

// ---------- Tuning ----------
const BLOOM = { strength: .24, radius: .35, threshold: 1.9 }   // linear light; sunlit ivory tops out near 1.6
const BAR = .105                                               // letterbox bar, share of height

/** Runs after tone mapping, on display-referred colour. */
const GRADE = /* glsl */`
uniform sampler2D tDiffuse; uniform float uTime, uMood, uKick, uBars, uInk; varying vec2 vUv;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec2 d = vUv - .5;
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  if (uKick > .003) {                                        // radial smear, red outward and blue inward
    vec2 s = d * uKick * .022 * smoothstep(.05, .6, length(d));
    vec3 acc = vec3(0.);
    for (int i = 0; i < 6; i++) {
      float t = float(i) / 5.;
      acc += vec3(texture2D(tDiffuse, vUv - s * t * 1.4).r, texture2D(tDiffuse, vUv - s * t).g, texture2D(tDiffuse, vUv - s * t * .6).b);
    }
    c = acc / 6.;
  }
  float l = dot(c, vec3(.2126, .7152, .0722));
  vec3 cool = mix(vec3(.93, .97, 1.07), vec3(.97, .92, 1.08), uMood), warm = mix(vec3(1.03, 1.01, .96), vec3(1.05, .985, .94), uMood);
  c *= mix(cool, warm, smoothstep(.12, .65, l));
  c = mix(c, c * c * (3. - 2. * c), .22);                    // gentle contrast
  if (uInk > .003) {
    float chroma = c.r - max(c.g, c.b);
    float red = smoothstep(.58, .74, chroma / max(c.r, .05)) * smoothstep(.08, .2, c.r);
    float w = smoothstep(.03, .85, pow(l, mix(1., .8, uMood)) * (1. + .5 * uMood));
    vec3 ink = mix(vec3(.055, .055, .065), vec3(.93, .90, .84), w);
    c = mix(c, mix(ink, c * vec3(1.15, .7, .7), red), uInk);
  }
  c *= 1. - mix(.30, .38, uMood) * smoothstep(.3, .85, length(d * vec2(1.05, 1.)));
  c += (hash(gl_FragCoord.xy + floor(mod(uTime, 40.) * 24.) * 17.) - .5) * .022;
  float bar = ${BAR} * uBars, y = min(vUv.y, 1. - vUv.y);
  if (uBars > .002) c *= smoothstep(bar - .0008, bar + .0008, y);
  gl_FragColor = vec4(c, 1.);
}`

export function createPost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): PostFx {
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }))
  composer.renderTarget1.samples = 0          // the scene is always drawn into target 2; only that one needs MSAA
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uMood: { value: 0 }, uKick: { value: 0 }, uBars: { value: 0 }, uInk: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: GRADE,
  })
  composer.addPass(new RenderPass(scene, camera))
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM.strength, BLOOM.radius, BLOOM.threshold))
  composer.addPass(new OutputPass())
  composer.addPass(grade)

  const setSize = (w: number, h: number) => { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h) }
  const size = renderer.getSize(new THREE.Vector2())
  setSize(size.x, size.y)

  const u = grade.uniforms
  let bars = 0, ink = 0
  return {
    // Screen-space responses run on real time, so they still move during hitstop and slow motion.
    render(ctx) {
      const dt = ctx.realDt, k = 1 - Math.exp(-5 * dt)
      u.uBars.value += (bars - u.uBars.value) * k
      u.uInk.value += (ink - u.uInk.value) * k
      u.uKick.value *= Math.exp(-11 * dt)
      u.uTime.value += dt
      u.uMood.value = Math.min(1, Math.max(0, ctx.mood))
      composer.render(dt)
    },
    setSize,
    kick(amount) { u.uKick.value = Math.max(u.uKick.value, Math.min(1.5, amount)) },
    setLetterbox(v) { bars = v },
    setDesaturate(v) { ink = v },
  }
}
