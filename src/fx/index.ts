import type * as THREE from 'three'
import type { Fx } from '../contracts'
import { createAir } from './air'
import { shared } from './common'
import { createGrass } from './grass'
import { createParticles } from './particles'
import { createStrokes } from './strokes'
import { createTrails } from './trail'

export function createFx(_renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Fx {
  const grass = createGrass(scene, camera), particles = createParticles(scene), strokes = createStrokes(scene), trails = createTrails(scene), air = createAir(scene)
  return {
    update(ctx) {
      shared.uTime.value += ctx.dt
      shared.uMood.value = Math.min(1, Math.max(0, ctx.mood))
      shared.uWind.value.set(ctx.wind.x, ctx.wind.z, ctx.wind.strength)
      grass.update(ctx); particles.update(ctx.dt, ctx.realDt); trails.update(); air.update(ctx)
    },
    sparks: particles.sparks,
    blood(p, dir, power) { strokes.blood(p, dir, power); particles.drops(p, dir, power) },
    dust: strokes.dust,
    shockwave(p, color) { strokes.shockwave(p, color); grass.shockwave(p.x, p.z) },
    trail: trails.trail,
    cutGrass(x, z, radius) { particles.clippings(x, z, radius, grass.cut(x, z, radius)) },
  }
}
