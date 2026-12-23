import * as THREE from 'three'
import type { FrameCtx } from '../contracts'
import { groundHeight, pathDistance, smooth } from '../world/ground'
import { shared } from './common'

// ---------- Tuning ----------
const CELL = .27            // metres between tufts
const REACH = 19            // metres of field built beyond the path edge
const PLUME_SHARE = .5      // share of tall tufts that carry a plume
const GUST_SPEED = 5.2      // metres per second, before wind strength
const CHUNK = 6.4
const FAR = 7              // chunks this far from the path use the light tuft

const X0 = -36, Z0 = -140, W = 64, D = 160, MX = 320, MZ = 800   // cut map: 0.2 m per texel

let seed = 92348
const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 4294967296 }
const patch = (x: number, z: number, f: number) => .5 + .25 * (Math.sin(x * f + 1.7 * Math.sin(z * f * .7)) + Math.sin(z * f * 1.1 + 1.9 * Math.sin(x * f * .6 + 2)))

/** Blade height in metres at a spot, before per-tuft variation. */
const fieldHeight = (d: number, cover: number) => .17 + .2 * cover + .33 * smooth(-1.4, .2, d) + .36 * smooth(0, 2.4, d)

/** aA: root x, root z, splay azimuth, splay angle. aB: t along the blade, side, length, half width. aC: tendril t (or -1), start on stalk, azimuth. */
type Kind = 'tall' | 'plume' | 'far' | 'farPlume' | 'short'
function build(kind: Kind) {
  const A: number[] = [], B: number[] = [], C: number[] = [], idx: number[] = []
  const add = (segs: number, a: number[], len: number, width: number, profile: (t: number) => number, c?: number[]) => {
    const base = A.length / 4
    for (let i = 0; i <= segs; i++) for (const side of i === segs ? [0] : [-1, 1]) {
      const t = i / segs
      A.push(...a)
      B.push(c ? c[0] : t, side, len, width * profile(t))
      C.push(c ? t : -1, c ? c[1] : 0, c ? c[2] : 0)
    }
    for (let i = 0; i < segs; i++) {
      const k = base + i * 2
      idx.push(k, k + 1, k + 2)
      if (i < segs - 1) idx.push(k + 1, k + 3, k + 2)
    }
  }
  if (kind === 'plume' || kind === 'farPlume') {
    const far = kind === 'farPlume', n = far ? 9 : 18
    add(4, [0, 0, 0, .06], 1.32, .007, t => 1 - .4 * t)
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1)
      add(2, [0, 0, 0, .06], 1.32, far ? .017 : .012, t => .5 + 1.4 * t * (1 - t), [.77 + .23 * k, .30 - .12 * k, i * 2.4])
    }
  } else {
    const [n, segs, radius, wide] = { tall: [11, 3, .19, .009], far: [7, 2, .19, .013], short: [10, 2, .2, .0085] }[kind]
    for (let b = 0; b < n; b++) {
      const az = b * 2.4, r = radius * Math.sqrt((b + .3) / n)
      add(segs, [Math.cos(az) * r, Math.sin(az) * r, az + rand() * .8, .2 + rand() * .6], .6 + rand() * .44, wide * (.8 + rand() * .7), t => 1 - t * t * .6)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('aA', new THREE.Float32BufferAttribute(A, 4))
  g.setAttribute('aB', new THREE.Float32BufferAttribute(B, 4))
  g.setAttribute('aC', new THREE.Float32BufferAttribute(C, 3))
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(A.length / 4 * 3), 3))
  g.setAttribute('normal', g.attributes.position)   // three only passes vNormal along when this exists
  g.setIndex(idx)
  return g
}

const VERT_HEAD = /* glsl */`#include <common>
attribute vec4 aA, aB, iA, iB; attribute vec3 aC;
uniform vec3 uWind; uniform float uTime; uniform vec2 uGust; uniform vec4 uPush[8], uShock; uniform sampler2D uCut, uNoise;
varying vec4 vG; varying float vCut; varying vec2 vPlume;
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }`

// Every blade is a circular arc of fixed length; wind, pushers and shockwaves only add to its bend vector.
const VERT = /* glsl */`
vec3 centre = (modelMatrix * vec4(iA.xyz, 1.)).xyz;
vec2 root = centre.xz + rot(iB.x) * aA.xy;
vec2 wd = uWind.xy, q = vec2(dot(root, wd), dot(root, vec2(-wd.y, wd.x)));
float n1 = texture2D(uNoise, vec2(q.x * .036 - uGust.x, q.y * .014)).r;
float n2 = texture2D(uNoise, vec2(q.x * .085 - uGust.y, q.y * .05)).g;
float gust = smoothstep(.40, .64, n1 * .75 + n2 * .25);
float str = uWind.z;

float cutHere = step(.5, texture2D(uCut, (root - vec2(${X0}., ${Z0}.)) / vec2(${W}., ${D}.)).r);
float len = aB.z * iA.w, s = aB.x * len;
float stub = min(len, .07 + .07 * fract(iB.z * 7. + aA.z));
float sCut = mix(len, stub, cutHere);
vCut = cutHere * mix(.35, 1., smoothstep(stub * .4, stub, s));
s = min(s, sCut);

float phase = iB.z * 6.283 + aA.z;
float lean = str * (.07 + .78 * gust) + .05;
vec2 bend = (rot(iB.x) * vec2(cos(aA.z), sin(aA.z))) * aA.w + wd * 1.25 * (1. - exp(-lean));
float flut = sin(uTime * (5. + 3. * iB.z) + phase - q.x * 1.3) * (.025 + .075 * gust) * min(str, 1.6);
bend += vec2(-wd.y, wd.x) * flut + wd * flut * .6;
float press = 0.;
for (int i = 0; i < 8; i++) {
  vec2 away = root - uPush[i].xz; float d = length(away), k = 1. - smoothstep(uPush[i].w * .35, uPush[i].w * 1.35, d);
  if (uPush[i].w > 0.) { bend = mix(bend, away / max(d, .02) * 1.35, k * .85); press = max(press, k); }
}
vec2 sv = root - uShock.xy; float sd = length(sv);
bend += sv / max(sd, .05) * uShock.w * exp(-pow((sd - uShock.z) / .7, 2.));

float theta = min(length(bend), 1.5); vec2 bd = bend / max(length(bend), 1e-4);
float k = theta / max(len, .01), ang = k * s;
vec2 arc = theta < .02 ? vec2(0., s) : vec2(1. - cos(ang), sin(ang)) / k;
vec3 tangent = vec3(bd.x * sin(ang), cos(ang), bd.y * sin(ang));
vec3 arcN = vec3(-bd.x * cos(ang), sin(ang), -bd.y * cos(ang));
vec3 p = vec3(root.x + bd.x * arc.x, centre.y + arc.y, root.y + bd.y * arc.x);
vec3 across = normalize(mix(vec3(-sin(aA.z + iB.x), 0., cos(aA.z + iB.x)), vec3(.707, 0., -.707), .65));
float width = aB.w * mix(1., .75, iB.y);

if (aC.x >= 0.) {                       // plume tendril: leaves the stalk, streams downwind, droops
  float t = aC.x, l = aC.y * mix(.8, 1.2, iB.z) * (1. - cutHere);
  float fan = aC.z + iB.x;
  vec3 stream = normalize(vec3(wd.x, 0., wd.y) * (.5 + .7 * min(str, 1.5) * (.5 + gust)) + vec3(0., -.42, 0.));
  vec3 dir = tangent * 1.05 + vec3(cos(fan), .1, sin(fan)) * .44;
  p += dir * t * l * (1. - .35 * t) + stream * t * t * l * .8;
  p += vec3(-wd.y, .3, wd.x) * sin(uTime * 7. + phase + aC.z - t * 3.) * .022 * t * min(str, 1.6);
  width *= 1. - cutHere;
}
p += across * aB.y * width;
vPlume = vec2(aC.x, fract(aC.z * 1.37 + iB.z * 3.));   // short grass has no deep shade at its roots
vec3 transformed = p - vec3(modelMatrix[3]);
vG = vec4(aC.x >= 0. ? 1. : mix(s / iA.w, 1., .42 * smoothstep(.62, .3, iA.w)), gust * min(str, 1.5), iB.y, 1. - press * .35);
`

const FRAG_HEAD = /* glsl */`#include <common>
varying vec4 vG; varying float vCut; varying vec2 vPlume; uniform float uMood;`

const LIGHT = /* glsl */`#include <lights_lambert_pars_fragment>
// Wrapped diffuse plus light leaking through thin tips. Shadows and fx lights arrive through directLight.color.
void RE_Direct_Grass(const in IncidentLight l, const in vec3 gp, const in vec3 n, const in vec3 v, const in vec3 cn, const in LambertMaterial m, inout ReflectedLight r) {
  float wrap = saturate((dot(n, l.direction) + .35) / 1.35);
  float through = pow(saturate(.5 - .5 * dot(v, l.direction)), 1.5) * vG.x;
  r.directDiffuse += l.color * BRDF_Lambert(m.diffuseColor) * (wrap * .9 + through * vec3(.8, .62, .38));
}
#undef RE_Direct
#define RE_Direct RE_Direct_Grass`

// One hardware-filtered tap is enough on blades two pixels wide, and saves about 4 ms on an M1.
const SHADOW = /* glsl */`#include <shadowmap_pars_fragment>
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF)
float grassShadow(sampler2DShadow map, vec2 size, float intensity, float bias, float radius, vec4 c) {
  c.xyz /= c.w; c.z += bias;
  bool inside = c.x >= 0. && c.x <= 1. && c.y >= 0. && c.y <= 1. && c.z <= 1.;
  return inside ? mix(1., texture(map, c.xyz), intensity) : 1.;
}
#define getShadow grassShadow
#endif`

function material(plume: boolean, uniforms: Record<string, THREE.IUniform>) {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide })
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', VERT_HEAD)
      .replace('#include <beginnormal_vertex>', VERT + `
vec3 objectNormal = normalize(arcN * .8 + vec3(0., .55, 0.) + vec3(cos(phase * 5.), 0., sin(phase * 5.)) * ${plume ? '.25' : '.45'});`)
      .replace('#include <begin_vertex>', '')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', FRAG_HEAD)
      .replace('#include <lights_lambert_pars_fragment>', LIGHT)
      .replace('#include <shadowmap_pars_fragment>', SHADOW)
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <color_fragment>', plume ? `
float strand = step(0., vPlume.x);
vec3 col = mix(vec3(.40, .27, .15), vec3(.74, .65, .53), smoothstep(-.1, .75, vPlume.x + vPlume.y * .45));   // brown heart, silver ends
col = mix(col * .66, vec3(.90, .85, .76), saturate(vG.y * .75 + vG.z * .15));       // still plumes sit back, the wave front flares silver
col = mix(vec3(.42, .27, .09) * smoothstep(0., .9, vG.x), col, strand);
col *= mix(vec3(1.), vec3(1., .82, .78), uMood);
diffuseColor.rgb = col * vG.w * mix(1., .74 + .4 * vPlume.y, strand);` : `
float t = vG.x;
vec3 col = mix(vec3(.075, .05, .022), vec3(.37, .25, .095), smoothstep(0., .6, t));
col = mix(col, vec3(.70, .53, .28), smoothstep(.45, 1.1, t));
col *= mix(vec3(1.0, .82, .66), vec3(.95, 1.05, 1.06), vG.z);           // russet to straw patches
col = mix(col * .82, vec3(.88, .78, .59), vG.y * .6 * smoothstep(.2, 1., t));   // gust shows the pale undersides
col = mix(col, vec3(.80, .68, .42), vCut * .8);
col *= mix(vec3(1.), vec3(.98, .78, .76), uMood);
diffuseColor.rgb = col * vG.w;`)
  }
  m.customProgramCacheKey = () => 'grass' + plume
  return m
}

export function createGrass(scene: THREE.Scene, camera: THREE.Camera) {
  const cutData = new Uint8Array(MX * MZ)
  const cutMap = new THREE.DataTexture(cutData, MX, MZ, THREE.RedFormat)
  cutMap.magFilter = cutMap.minFilter = THREE.LinearFilter
  cutMap.needsUpdate = true
  const push = Array.from({ length: 8 }, () => new THREE.Vector4()), gust = new THREE.Vector2(), shock = new THREE.Vector4(0, 0, 0, 0)
  const uniforms = { ...shared, uPush: { value: push }, uGust: { value: gust }, uShock: { value: shock }, uCut: { value: cutMap } }
  const group = new THREE.Group()
  group.name = 'grass'
  scene.add(group)

  const leaf = material(false, uniforms), silver = material(true, uniforms)
  const shape = { tall: build('tall'), plume: build('plume'), far: build('far'), farPlume: build('farPlume'), short: build('short') }
  const chunks: { mesh: THREE.Mesh; box: THREE.Box3 }[] = []
  const emit = (kind: Kind, cx: number, cz: number, a: number[], b: number[]) => {
    if (!a.length) return
    const g = new THREE.InstancedBufferGeometry()
    g.index = shape[kind].index
    g.attributes = { ...shape[kind].attributes }
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(a), 4))
    g.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(b), 4))
    g.instanceCount = a.length / 4
    let lo = Infinity, hi = -Infinity
    for (let i = 1; i < a.length; i += 4) { lo = Math.min(lo, a[i]); hi = Math.max(hi, a[i]) }
    const m = new THREE.Mesh(g, kind === 'plume' || kind === 'farPlume' ? silver : leaf)
    m.position.set(cx, 0, cz)
    m.receiveShadow = true
    m.frustumCulled = false
    group.add(m)
    chunks.push({ mesh: m, box: new THREE.Box3(new THREE.Vector3(cx - CHUNK / 2 - .3, lo, cz - CHUNK / 2 - .6), new THREE.Vector3(cx + CHUNK / 2 + .3, hi + 1, cz + CHUNK / 2 + .3)) })
  }
  for (let cz = Z0 + CHUNK / 2; cz < Z0 + D; cz += CHUNK) for (let cx = X0 + CHUNK / 2; cx < X0 + W; cx += CHUNK) {
    if (pathDistance(cx, cz) > REACH + CHUNK * .7) continue
    const tall: number[][] = [[], []], plume: number[][] = [[], []], short: number[][] = [[], []]
    for (let z = -CHUNK / 2; z < CHUNK / 2; z += CELL) for (let x = -CHUNK / 2; x < CHUNK / 2; x += CELL) {
      const lx = x + rand() * CELL * 1.3, lz = z + rand() * CELL * 1.3, wx = cx + lx, wz = cz + lz
      const d = pathDistance(wx, wz)
      if (d > REACH) continue
      // Inside the walkable area grass grows in drifts, with worn soil between them.
      const drift = .62 * patch(wx, wz, .62) + .38 * patch(wz + 3, wx, 1.35)
      const cover = Math.max(smooth(-1.7, -.1, d), smooth(.40, .56, drift))
      if (rand() > cover * (d < 0 ? .92 : 1) + .004) continue
      const tint = Math.min(1, Math.max(0, patch(wx + 7, wz, .17) * 1.3 - .15 + (rand() - .5) * .4))
      const h = fieldHeight(d + (drift - .5) * 1.2, cover) * (.78 + rand() * .34) * (.86 + .3 * patch(wx, wz + 5, .3)), y = groundHeight(wx, wz) - .02
      const [p, q] = h > .5 ? tall : short
      p.push(lx, y, lz, h); q.push(rand() * 6.283, tint, rand(), 0)
      if (h > .62 && rand() < PLUME_SHARE * (.45 + 1.1 * patch(wx, wz, .23))) {
        plume[0].push(lx, y, lz, h * (.92 + rand() * .22)); plume[1].push(rand() * 6.283, rand(), rand(), 0)
      }
    }
    const far = pathDistance(cx, cz) > FAR
    emit(far ? 'far' : 'tall', cx, cz, tall[0], tall[1]); emit(far ? 'farPlume' : 'plume', cx, cz, plume[0], plume[1]); emit('short', cx, cz, short[0], short[1])
  }

  let shockAge = 9
  const frustum = new THREE.Frustum(), viewProj = new THREE.Matrix4()
  return {
    group,
    update(ctx: FrameCtx) {
      const v = GUST_SPEED * (.55 + .45 * ctx.wind.strength) * ctx.dt
      gust.set((gust.x + v * .036) % 1, (gust.y + v * .085 * 1.25) % 1)
      for (let i = 0; i < 8; i++) { const p = ctx.pushers[i]; if (p) push[i].copy(p); else push[i].set(0, 0, 0, 0) }
      // Box culling: three's bounding spheres would let nearly twice as many chunks through.
      camera.updateMatrixWorld()
      frustum.setFromProjectionMatrix(viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      for (const c of chunks) c.mesh.visible = frustum.intersectsBox(c.box)
      shockAge += ctx.dt
      shock.z = 6.5 * (1 - Math.exp(-shockAge * 4.5))
      shock.w = 1.7 * Math.max(0, 1 - shockAge / .75)
    },
    shockwave(x: number, z: number) { shock.set(x, z, 0, 1.7); shockAge = 0 },
    /** Returns roughly how many square metres of standing grass fell. */
    cut(x: number, z: number, r: number) {
      const i0 = Math.max(0, Math.floor((x - r - X0) / W * MX)), i1 = Math.min(MX - 1, Math.ceil((x + r - X0) / W * MX))
      const j0 = Math.max(0, Math.floor((z - r - Z0) / D * MZ)), j1 = Math.min(MZ - 1, Math.ceil((z + r - Z0) / D * MZ))
      let fell = 0
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const px = X0 + (i + .5) / MX * W, pz = Z0 + (j + .5) / MZ * D, k = j * MX + i
        if (cutData[k] || Math.hypot(px - x, pz - z) > r) continue
        cutData[k] = 255
        if (pathDistance(px, pz) > -4) fell += .04
      }
      if (fell) cutMap.needsUpdate = true
      return fell
    },
  }
}
