import * as THREE from 'three'
import { PATH, type FrameCtx } from '../contracts'
import { groundHeight } from '../world/ground'
import { fxMaterial, Pool, quad, rnd, shared, strip } from './common'

const FLOATERS = 380, BOX = [26, 5, 26]

/** Plume down (and crimson leaves toward dusk) riding the wind, plus the thin white lines that point the way. */
export function createAir(scene: THREE.Scene) {
  const scroll = new THREE.Vector3(), focus = new THREE.Vector3()
  const fluff = new Pool(scene, quad, FLOATERS, 1, fxMaterial(/* glsl */`
    attribute vec4 i0; uniform vec3 uScroll, uFocus; varying vec2 vP; varying float vS; varying float vA;
    void main() {
      vec3 box = vec3(${BOX.map(v => v.toFixed(1))});
      float s = i0.w, lag = .65 + .7 * fract(s * 7.7);
      vec3 p = i0.xyz * box + uScroll * lag;
      p += vec3(sin(uTime * 1.1 + s * 40.), sin(uTime * 1.7 + s * 70.) * .5, cos(uTime * .9 + s * 55.)) * .35;
      vec3 half_ = box * .5, rel = mod(p - uFocus + half_, box) - half_;
      vA = smoothstep(half_.x, half_.x - 2.5, max(abs(rel.x), abs(rel.z))) * smoothstep(half_.y, half_.y - 1., abs(rel.y));
      vP = position.xy; vS = s;
      float leaf = step(1. - uMood * .4, fract(s * 13.3));
      float size = mix(.026, .042, fract(s * 3.1)) * (1. + leaf * .5), a = uTime * (1.5 + 2. * leaf) * (fract(s * 5.) - .3) * 3. + s * 60.;
      vec4 v = viewMatrix * vec4(uFocus + rel + vec3(0., 1.6, 0.), 1.);
      vec2 q = position.xy * vec2(1., mix(.8, .45 * abs(cos(a * 1.3)) + .12, leaf)) * size;
      v.xy += mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
      vS = leaf;
      gl_Position = projectionMatrix * v;
    }`, /* glsl */`
    varying vec2 vP; varying float vS; varying float vA;
    void main() {
      float r = length(vP), a = atan(vP.y, vP.x);
      float down = exp(-r * r * 14.) + .3 * smoothstep(1., .1, r);
      vec3 tuft = mix(vec3(1.15, .98, .74), vec3(1., .62, .48), uMood);
      vec4 leaf = vec4(.42, .035, .03, 1.) * smoothstep(1., .75, r);
      gl_FragColor = mix(vec4(tuft, .75) * min(down, 1.) * .8, leaf, vS) * vA;
    }`, { uScroll: { value: scroll }, uFocus: { value: focus } }), 8)
  for (let i = 0; i < FLOATERS; i++) fluff.spawn(Math.random(), Math.random(), Math.random(), Math.random())

  // A line is a travelling window on a quadratic Bezier with waves and one curl.
  const lines = new Pool(scene, strip(72), 10, 4, fxMaterial(/* glsl */`
    attribute vec4 i0, i1, i2, i3;    // three control points; .w = start, duration, curl centre; i3: seed, curl radius, width, tail
    varying vec2 vP; varying float vA;
    vec3 at(float u) {
      vec3 p = mix(mix(i0.xyz, i1.xyz, u), mix(i1.xyz, i2.xyz, u), u), d = normalize(i2.xyz - i0.xyz);
      vec3 n = vec3(-d.z, 0., d.x);
      p += n * sin(u * 7. + i3.x * 6.) * .35 + vec3(0., 1., 0.) * sin(u * 9. + i3.x * 11.) * .16;
      float c = clamp((u - i2.w) / .2 + .5, 0., 1.), th = 6.2832 * c * c * (3. - 2. * c);   // the loop lies in the plane that faces the camera
      return p + i3.y * (d * sin(th) + (vec3(0., .75, 0.) - n * .65) * (1. - cos(th)));
    }
    void main() {
      float t = (uTime - i0.w) / i1.w, head = t * (1. + i3.w), u = head - i3.w * (1. - position.y);
      float k = position.y;
      vec3 p = at(u), q = at(u + .004), v = normalize(cameraPosition - p);
      p += normalize(cross(q - p, v)) * position.x * i3.z * (.25 + .75 * sin(3.1416 * pow(k, .8)));
      vP = position.xy; vA = smoothstep(0., .5, k) * smoothstep(1., .93, k) * smoothstep(0., .12, u) * smoothstep(1., .85, u);
      gl_Position = t > 1. || t < 0. ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(p, 1.);
    }`, /* glsl */`
    varying vec2 vP; varying float vA;
    void main() { float a = vA * smoothstep(1., .3, abs(vP.x)) * .62; gl_FragColor = vec4(mix(vec3(1.3, 1.22, 1.05), vec3(1.25, .95, .85), uMood) * a, a * .6); }`), 9)

  let next = .6
  function spawnLines(ctx: FrameCtx) {
    // Aim at the path node ahead, or simply downwind once the arena is reached.
    const f = ctx.focus, node = PATH.find(n => n.z < f.z - 7)
    let dx = ctx.wind.x, dz = ctx.wind.z
    if (node) { const l = Math.hypot(node.x - f.x, node.z - f.z); dx = (node.x - f.x) / l; dz = (node.z - f.z) / l }
    const off = rnd(-2.5, 2.5), sway = [rnd(-1, 1), rnd(-2, 2), rnd(-.5, .5)], phase = Math.random()   // lines of one breath run side by side
    for (let i = 0, n = 2 + Math.floor(Math.random() * 2); i < n; i++) {
      const o = off + i * rnd(.3, .7), y = f.y + rnd(.1, 1.1), at = (s: number, w: number) => [f.x + dx * s - dz * (o + w), f.z + dz * s + dx * (o + w)]
      const [ax, az] = at(-8, sway[0]), [bx, bz] = at(1, sway[1]), [cx, cz] = at(11, sway[2])
      lines.spawn(ax, y, az, shared.uTime.value + i * rnd(.08, .3), bx, y + rnd(-.2, .5), bz, rnd(2.1, 2.9) / (.7 + .3 * ctx.wind.strength),
        cx, groundHeight(cx, cz) + rnd(1, 1.7), cz, rnd(.4, .62), phase + i * .03, i ? 0 : rnd(.55, .8), rnd(.008, .013), rnd(.3, .45))
    }
  }

  return {
    update(ctx: FrameCtx) {
      const v = (1 + 2.2 * ctx.wind.strength) * ctx.dt
      scroll.x += ctx.wind.x * v; scroll.z += ctx.wind.z * v; scroll.y -= .12 * ctx.dt
      focus.copy(ctx.focus)
      if ((next -= ctx.dt) < 0) { spawnLines(ctx); next = rnd(2.4, 4.6) }
    },
  }
}
