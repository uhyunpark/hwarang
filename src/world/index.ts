import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { FrameCtx, World } from '../contracts'
import { groundHeight } from './ground'
import { createTerrain } from './terrain'
import { FIRES, FIRE_LIGHTS, PLACEMENTS, scatter } from './layout'
import { createFire } from './fire'

/** Look at mood 0, 0.5, 1. Everything in between is interpolated. */
const MOODS = [
  { fog: '#e6c592', near: 17, far: 52, sun: '#ffca8a', sunI: 4.7, sky: '#b3bfe8', earth: '#8a7258', hemi: 1.9, rim: .5 },
  { fog: '#d39a72', near: 17, far: 50, sun: '#ffb27e', sunI: 4.3, sky: '#98a2d8', earth: '#6e5a58', hemi: 1.6, rim: 1.2 },
  { fog: '#4a2c38', near: 16, far: 46, sun: '#ff7e4e', sunI: 4.4, sky: '#6b7dbe', earth: '#3a3640', hemi: 1.7, rim: 3.4 },
].map(m => ({ ...m, fog: new THREE.Color(m.fog), sun: new THREE.Color(m.sun), sky: new THREE.Color(m.sky), earth: new THREE.Color(m.earth) }))

/** Toward the sun: screen left, slightly behind the scene, 25 degrees up. */
const SUN_DIR = new THREE.Vector3(-.87, .47, .2).normalize()
/** Cool light from behind, screen right, opposite the sun: edges fighters without lifting the ground much. */
const RIM_DIR = new THREE.Vector3(.3, .3, -.9).normalize()
const SHADOW_W = 36, SHADOW_H = 26, SHADOW_RES = 2048
const CULL = 38 // instances farther than this from the focus are not submitted

const wind = { uTime: { value: 0 }, uWind: { value: new THREE.Vector3(1, 0, .5) } } // xz direction, strength

/** Wind in instance space. Trees bend with height; cloth billows by aHang (0 at the crossbar, 1 at the hem). */
const SWAY = {
  tree: `
    vec3 wl = transpose(mat3(instanceMatrix)) * vec3(uWind.x, 0., uWind.y) * uWind.z;
    float wp = instanceMatrix[3].x * .7 + instanceMatrix[3].z;
    float wh = max(position.y - .4, 0.);
    transformed += wl * wh * wh * .005 * (1. + .6 * sin(uTime * 1.3 + wp));
    transformed.y += sin(uTime * 3.4 + position.x * 3. + position.z * 2.3 + wp) * .012 * wh * uWind.z * step(1.6, position.y);`,
  cloth: `
    vec3 wl = transpose(mat3(instanceMatrix)) * vec3(uWind.x, 0., uWind.y) * uWind.z;
    float k = aHang;
    transformed += wl * k * k * .7;
    transformed.y += k * k * .22 * uWind.z;
    transformed.z += sin(clothPhase) * k * (.1 + .13 * uWind.z);`,
}
const PHASE = `float clothPhase = position.y * 3. + position.x * 1.6 + uTime * 4.6 + instanceMatrix[3].x * 1.7 + instanceMatrix[3].z;`

function addWind(mat: THREE.Material, kind: keyof typeof SWAY, keepNormals: boolean) {
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, wind)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform vec3 uWind;' + (kind === 'cloth' ? ' attribute float aHang;' : ''))
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>${kind === 'cloth' ? `
        { ${PHASE} objectNormal.y -= cos(clothPhase) * .6 * min(aHang * 1.5, 1.); }` : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n{ ${kind === 'cloth' ? PHASE : ''} ${SWAY[kind]} }`)
    // Foliage dabs carry crown normals: shade both faces alike.
    if (keepNormals) s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>',
      'float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
  }
  mat.customProgramCacheKey = () => `world-${kind}-${keepNormals}`
  return mat
}

/** Merge an object into one geometry with material colours baked to vertices. `cloth` picks *_cloth descendants or skips them. */
function bake(root: THREE.Object3D, cloth: boolean, contact: boolean) {
  const parts: THREE.BufferGeometry[] = []
  const walk = (o: THREE.Object3D, inCloth: boolean) => {
    inCloth ||= o.name.endsWith('_cloth')
    if (o instanceof THREE.Mesh && inCloth === cloth) {
      const g = o.geometry.clone().applyMatrix4(o.matrixWorld), p = g.attributes.position
      const c = (o.material as THREE.MeshStandardMaterial).color, col = new Float32Array(p.count * 3)
      for (let i = 0; i < p.count; i++) {
        const k = contact ? .55 + .45 * THREE.MathUtils.smoothstep(p.getY(i), -.1, .9) : 1
        col.set([c.r * k, c.g * k, c.b * k], i * 3)
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3))
      parts.push(g)
    }
    o.children.forEach(ch => walk(ch, inCloth))
  }
  root.updateMatrixWorld(true)
  walk(root, false)
  if (!parts.length) return null
  const g = mergeGeometries(parts)
  if (cloth) {
    g.computeBoundingBox()
    const { min, max } = g.boundingBox!, p = g.attributes.position
    g.setAttribute('aHang', new THREE.BufferAttribute(Float32Array.from({ length: p.count }, (_, i) => (max.y - p.getY(i)) / (max.y - min.y)), 1))
  }
  return g
}

/** Instanced mesh that only submits instances near the focus. */
class Batch {
  constructor(readonly mesh: THREE.InstancedMesh, readonly all: THREE.Matrix4[], readonly colors?: THREE.Color[]) {
    mesh.frustumCulled = false
  }
  cull(x: number, z: number) {
    let n = 0
    this.all.forEach((m, i) => {
      if (Math.hypot(m.elements[12] - x, m.elements[14] - z) > CULL) return
      if (this.colors) this.mesh.setColorAt(n, this.colors[i])
      this.mesh.setMatrixAt(n++, m)
    })
    this.mesh.count = n
    this.mesh.visible = n > 0
    this.mesh.instanceMatrix.needsUpdate = true
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }
}

function ridges() {
  // Two silhouettes for low cameras; the play camera never sees the horizon.
  const pos: number[] = [], idx: number[] = []
  for (const [r, h, seed] of [[95, 13, 1], [118, 26, 4]]) {
    const base = pos.length / 3, n = 90
    for (let i = 0; i <= n; i++) {
      const a = i / n * Math.PI * 2, y = h * (.55 + .3 * Math.sin(a * 5 + seed) + .15 * Math.sin(a * 13 + seed * 2) + .06 * Math.sin(a * 31))
      pos.push(Math.cos(a) * r, -14, -52 + Math.sin(a) * r * 1.3, Math.cos(a) * r, y, -52 + Math.sin(a) * r * 1.3)
      if (i < n) { const k = base + i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2) }
    }
  }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setIndex(idx)
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ fog: false, side: THREE.DoubleSide }))
}

export async function createWorld(renderer: THREE.WebGLRenderer, scene: THREE.Scene): Promise<World> {
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap // r182+: this is the soft PCF, PCFSoftShadowMap was removed

  const group = new THREE.Group()
  group.name = 'world'
  scene.add(group)
  const fog = new THREE.Fog(0, 1, 2), background = new THREE.Color()
  scene.fog = fog
  scene.background = background

  const sun = new THREE.DirectionalLight()
  sun.castShadow = true
  sun.shadow.mapSize.set(SHADOW_RES, SHADOW_RES)
  Object.assign(sun.shadow.camera, { left: -SHADOW_W / 2, right: SHADOW_W / 2, top: SHADOW_H / 2, bottom: -SHADOW_H / 2, near: 1, far: 110 })
  sun.shadow.bias = -.0002
  sun.shadow.normalBias = .02
  sun.shadow.radius = 2.2
  const hemi = new THREE.HemisphereLight()
  const rim = new THREE.DirectionalLight('#8ea4ff')
  rim.position.copy(RIM_DIR)
  group.add(sun, sun.target, hemi, rim, createTerrain())
  const ridge = ridges()
  group.add(ridge)

  // ---- props
  const glb = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/props.glb`)
  const solid = new THREE.MeshLambertMaterial({ vertexColors: true })
  const tree = addWind(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 'tree', true)
  const cloth = addWind(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 'cloth', false)
  const depth = (k: keyof typeof SWAY) => addWind(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), k, false)
  const treeDepth = depth('tree'), clothDepth = depth('cloth')
  const batches: Batch[] = []

  const add = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, all: THREE.Matrix4[], cast = true, colors?: THREE.Color[]) => {
    const m = new THREE.InstancedMesh(geo, mat, all.length)
    m.name = name
    m.castShadow = cast
    m.receiveShadow = true
    if (mat === tree) m.customDepthMaterial = treeDepth
    if (mat === cloth) m.customDepthMaterial = clothDepth
    group.add(m)
    batches.push(new Batch(m, all, colors))
  }
  for (const [name, list] of Object.entries(PLACEMENTS)) {
    const src = glb.scene.getObjectByName(name)
    if (!src) throw new Error(`props.glb has no "${name}"`)
    const isTree = /^(pine|zelkova)/.test(name)
    const all = list.map(([x, z, yaw, s = 1, tilt = 0]) => new THREE.Matrix4().compose(
      new THREE.Vector3(x, groundHeight(x, z), z), new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, yaw, 0, 'YXZ')), new THREE.Vector3(s, s, s)))
    add(name, bake(src, false, !isTree)!, isTree ? tree : solid, all)
    const c = bake(src, true, false)
    if (c) add(name + '_cloth', c, cloth, all)
  }
  for (const s of scatter()) add(s.name, s.geometry, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), s.matrices, false, s.colors)

  // ---- fire
  const fire = createFire(FIRES, FIRE_LIGHTS)
  group.add(fire.group)

  // ---- per frame
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize()
  const up = new THREE.Vector3().crossVectors(SUN_DIR, right)
  const snap = (v: number, texel: number) => Math.round(v / texel) * texel
  const last = new THREE.Vector2(Infinity, Infinity)

  return {
    group,
    update(ctx: FrameCtx) {
      wind.uTime.value = ctx.time
      wind.uWind.value.set(ctx.wind.x, ctx.wind.z, ctx.wind.strength)

      const t = THREE.MathUtils.clamp(ctx.mood, 0, 1) * 2, i = Math.min(1, Math.floor(t)), k = t - i
      const a = MOODS[i], b = MOODS[i + 1], mix = (p: number, q: number) => p + (q - p) * k
      fog.color.lerpColors(a.fog, b.fog, k)
      fog.near = mix(a.near, b.near)
      fog.far = mix(a.far, b.far)
      background.copy(fog.color)
      ridge.material.color.copy(fog.color).multiplyScalar(.82)
      sun.color.lerpColors(a.sun, b.sun, k)
      sun.intensity = mix(a.sunI, b.sunI)
      hemi.color.lerpColors(a.sky, b.sky, k)
      hemi.groundColor.lerpColors(a.earth, b.earth, k)
      hemi.intensity = mix(a.hemi, b.hemi)
      rim.intensity = mix(a.rim, b.rim)

      // Shadow frustum follows the focus in whole shadow texels, so edges do not crawl.
      const f = ctx.focus
      sun.target.position.set(0, 0, 0)
        .addScaledVector(right, snap(f.dot(right), SHADOW_W / SHADOW_RES))
        .addScaledVector(up, snap(f.dot(up), SHADOW_H / SHADOW_RES))
        .addScaledVector(SUN_DIR, f.dot(SUN_DIR))
      sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 60)

      if (Math.hypot(f.x - last.x, f.z - last.y) > 3) {
        last.set(f.x, f.z)
        batches.forEach(b => b.cull(f.x, f.z))
      }
      fire.update(ctx, fog.color)
    },
  }
}
