import * as THREE from 'three'
import { groundHeight } from '../world/ground'
import { fxMaterial, Pool, quad, rnd, shared, strip } from './common'

const DECAL = /* glsl */`
  // i0: centre xyz, start time. i1: ground slope xz, angle, radius. Quad laid on the tangent plane of the ground.
  vec4 lay(vec4 c, vec4 k, vec2 p, float size, float lift) {
    float s = sin(k.z), o = cos(k.z); vec2 r = vec2(p.x * o - p.y * s, p.x * s + p.y * o) * size;
    return projectionMatrix * viewMatrix * vec4(c.x + r.x, c.y + dot(k.xy, r) + lift, c.z + r.y, 1.);
  }`
const slope = (x: number, z: number, ax: number, az: number) => (groundHeight(x + ax, z + az) - groundHeight(x - ax, z - az)) / (2 * (ax + az))

/** Blood arcs, ground splats, shockwave rings and dust: all spawn-only instance pools. */
export function createStrokes(scene: THREE.Scene) {
  const splats = new Pool(scene, quad, 40, 3, fxMaterial(DECAL + /* glsl */`
    attribute vec4 i0, i1, i2; varying vec2 vP; varying float vS; varying float vT;
    void main() { vP = position.xy; vS = i2.x; vT = uTime - i0.w; gl_Position = lay(i0, i1, position.xy, vT < 0. ? 0. : i1.w, .03); }`, /* glsl */`
    varying vec2 vP; varying float vS; varying float vT;
    void main() {
      // One loaded brush dab dragged along +x: round heavy head, dry split tail, a few thrown flecks.
      float x = vP.x, reach = mix(-.9, 1., 1. - exp(-vT * 16.));
      float y = vP.y * 2.3 + (fract(vS * 9.) - .5) * 1.1 * (x * x - .3);
      float hair = texture2D(uNoise, vec2(x * .07 + vS, y * .26 + vS * 3.)).b, blot = texture2D(uNoise, vP * .22 + vS).g;
      float dry = smoothstep(-.45, .8, x);
      float w = .60 * sqrt(clamp((x + .96) * 2.4, 0., 1.)) * mix(1., .55, dry) * smoothstep(1., .55, x);
      float k = w * (.55 + .9 * blot) - abs(y) - dry * smoothstep(.62, .38, hair) * .75;
      float ink = smoothstep(0., .07, k) * smoothstep(reach, reach - .1, x);
      float fleck = texture2D(uNoise, vP * vec2(.30, .45) + vS * 7.).b;
      ink = max(ink, smoothstep(.76, .80, fleck) * smoothstep(-.3, .5, x) * smoothstep(1., .7, length(vP)) * step(x, reach));
      vec3 c = mix(vec3(.11, .006, .010), vec3(.034, .003, .006), smoothstep(.02, .2, k));
      gl_FragColor = vec4(c, 1.) * ink * .93;
    }`), 1)

  const arcs = new Pool(scene, strip(28), 24, 4, fxMaterial(/* glsl */`
    attribute vec4 i0, i1, i2, i3;     // origin + start, velocity + life, right xyz + curl, width, seed, ground y
    varying vec2 vP; varying float vA; varying float vS; varying float vY;
    vec3 at(float u, float t) {
      float ty = max(t - u * .075, 0.), c = cos(i2.w * u), s = sin(i2.w * u);
      vec3 v = i1.xyz * c + i2.xyz * s * length(i1.xz);
      v *= 1. - .45 * u;
      return i0.xyz + v * ty / (1. + ty * .9) - vec3(0., 4.6 * ty * ty, 0.);
    }
    void main() {
      float t = uTime - i0.w, u = position.y;
      vP = vec2(position.x, u); vA = t / i1.w; vS = i3.y;
      vec3 p = at(u, t), q = at(u + .03, t);
      vec3 view = normalize(cameraPosition - p), tan0 = p - q + vec3(1e-4);
      float w = i3.x * pow(sin(3.1416 * pow(clamp(u * .98 + .003, 0., 1.), .55)), .8) * (1. + vA * .7);
      p += normalize(cross(tan0, view)) * position.x * w;
      vY = p.y - i3.z;
      gl_Position = vA > 1. || t < 0. ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(p, 1.);
    }`, /* glsl */`
    varying vec2 vP; varying float vA; varying float vS; varying float vY;
    void main() {
      if (vY < 0.) discard;
      float streak = texture2D(uNoise, vec2(vP.y * .22 + vS, vP.x * .16 + vS * 5.)).b;      // bristle marks along the stroke
      float blot = texture2D(uNoise, vec2(vP.y * .5 + vS * 3., vP.x * .12)).g;
      float body = 1. - vP.x * vP.x;
      float k = body * .75 + streak * .8 + blot * .4 - .52 - vP.y * .32 - vA * vA * 1.25 - vA * .12;
      float a = smoothstep(0., .09, k);
      vec3 c = mix(vec3(.30, .012, .018), vec3(.055, .004, .008), smoothstep(.05, .5, k));
      gl_FragColor = vec4(c, 1.) * a;
    }`), 5)

  const rings = new Pool(scene, quad, 6, 3, fxMaterial(DECAL + /* glsl */`
    attribute vec4 i0, i1, i2; varying vec2 vP; varying vec3 vC; varying float vT; varying float vS;
    void main() { vP = position.xy; vC = i2.rgb; vS = i1.z; vT = (uTime - i0.w) / .6; gl_Position = vT > 1. ? vec4(2., 2., 2., 1.) : lay(i0, i1, position.xy, i1.w, .06); }`, /* glsl */`
    varying vec2 vP; varying vec3 vC; varying float vT; varying float vS;
    void main() {
      float r = length(vP), a = atan(vP.y, vP.x) / 6.2832, e = 1. - pow(1. - vT, 3.), R = .06 + .88 * e;
      float n = texture2D(uNoise, vec2(a * 2. + vS, r * .25)).b, brush = texture2D(uNoise, vec2(a + vS, r * 1.4 - e)).b;
      float w = mix(.16, .035, e);
      float lead = smoothstep(R + .012, R, r) * smoothstep(R - w * (.4 + n), R, r);          // crisp front
      float wake = smoothstep(R, R - .02, r) * smoothstep(R - .42 * (.4 + n), R, r) * smoothstep(.35, .7, brush + .25 * (1. - vT));
      float f = (1. - vT) * (1. - vT);
      lead *= smoothstep(.25, .55, n + .35 * (1. - vT));
      gl_FragColor = vec4(vC * (lead * 1.7 + wake * .5) * f, (lead * .75 + wake * .5) * f);
    }`), 2)

  const puffs = new Pool(scene, quad, 90, 3, fxMaterial(/* glsl */`
    attribute vec4 i0, i1, i2;         // origin + start, velocity + life, size, seed, opacity
    varying vec2 vP; varying float vA; varying float vS; varying float vO;
    void main() {
      float t = uTime - i0.w; vA = t / i1.w; vP = position.xy; vS = i2.y; vO = i2.z;
      vec3 p = i0.xyz + i1.xyz * (1. - exp(-t * 3.2)) / 3.2 + vec3(uWind.x, 0., uWind.y) * uWind.z * t * t * .9;
      float s = i2.x * (.35 + 1.1 * (1. - exp(-t * 3.5))), c = cos(vS * 6.28 + t * .5), n = sin(vS * 6.28 + t * .5);
      vec4 v = viewMatrix * vec4(p, 1.);
      v.xy += mat2(c, n, -n, c) * position.xy * s;
      gl_Position = vA > 1. || t < 0. ? vec4(2., 2., 2., 1.) : projectionMatrix * v;
      vec4 near = projectionMatrix * (v + vec4(0., 0., s, 0.));      // draw as if standing in front of the ground it touches
      if (vA >= 0. && vA <= 1.) gl_Position.z = near.z / near.w * gl_Position.w;
    }`, /* glsl */`
    varying vec2 vP; varying float vA; varying float vS; varying float vO;
    void main() {
      float r = length(vP), n = texture2D(uNoise, vP * .11 + vS).g * .6 + texture2D(uNoise, vP * .09 + vS * 3.).b * .4;
      float k = smoothstep(0., .5, 1. - r - (1. - n) * .55 - vA * .28 + .1);
      gl_FragColor = vec4(mix(GOLD_DUST, DUSK_DUST, uMood) * (.8 + .5 * n), 1.) * k * vO * pow(1. - vA, 1.4);
    }`), 4)

  const puff = (x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, o: number) =>
    puffs.spawn(x, y, z, shared.uTime.value, vx, vy, vz, life, size, Math.random(), o, 0)
  const side = new THREE.Vector3(), col = new THREE.Color()

  return {
    blood(p: THREE.Vector3, dir: THREE.Vector3, power: number) {
      const now = shared.uTime.value, base = Math.atan2(dir.z, dir.x), y0 = groundHeight(p.x, p.z), n = Math.round(1.6 + power)
      for (let i = 0; i < n; i++) {
        const a = base + (i ? rnd(-.5, .5) : 0), sp = (i ? rnd(2.6, 5) : 5.6) * (.75 + .25 * power), up = rnd(.6, 2.4) + dir.y * 2.5
        const flip = (i % 2 ? -1 : 1) * rnd(.7, 1.5), life = rnd(.42, .62) + power * .04
        side.set(-Math.sin(a), rnd(-.15, .5), Math.cos(a))
        arcs.spawn(p.x, p.y, p.z, now - .05, Math.cos(a) * sp, up, Math.sin(a) * sp, life,
          side.x, side.y, side.z, flip, (i ? .05 : .085) * (.7 + .3 * power), Math.random(), y0 + .02, 0)
      }
      const splat = (dist: number, r: number, wait: number, a: number) => {
        const x = p.x + Math.cos(a) * dist, z = p.z + Math.sin(a) * dist
        splats.spawn(x, groundHeight(x, z), z, now + wait, slope(x, z, .4, 0), slope(x, z, 0, .4), a, r, Math.random(), 0, 0, 0)
      }
      splat(rnd(.8, 1.2), rnd(.6, .8) * (.7 + .3 * power), .24, base)
      if (power > 1.2) splat(rnd(1.6, 2.1), .42 * power ** .5, .36, base + rnd(-.4, .4))
    },
    dust(p: THREE.Vector3, power: number) {
      const y = groundHeight(p.x, p.z) + .08
      for (let i = 0, n = Math.ceil(3 + 6 * power); i < n; i++) {
        const a = i / n * 6.283 + rnd(-.3, .3), sp = rnd(.8, 2) * (.5 + power * .6)
        puff(p.x + Math.cos(a) * .15, y, p.z + Math.sin(a) * .15, Math.cos(a) * sp, rnd(.2, .8), Math.sin(a) * sp, rnd(.5, .95) * (.8 + .25 * power), rnd(.26, .44) * (.6 + .4 * power), .42)
      }
    },
    shockwave(p: THREE.Vector3, color: number) {
      const y = groundHeight(p.x, p.z), c = col.set(color)
      rings.spawn(p.x, y, p.z, shared.uTime.value, slope(p.x, p.z, 2, 0), slope(p.x, p.z, 0, 2), Math.random() * 6.283, 5.2, c.r, c.g, c.b, 0)
      for (let i = 0; i < 18; i++) {
        const a = i / 18 * 6.283 + rnd(-.1, .1), s = rnd(5, 8)
        puff(p.x + Math.cos(a) * .5, y + .1, p.z + Math.sin(a) * .5, Math.cos(a) * s, rnd(.1, .7), Math.sin(a) * s, rnd(.6, 1), rnd(.4, .7), .32)
      }
    },
  }
}
