import * as THREE from 'three'
import { loadCharacters } from './anim'
import { createAudio } from './audio'
import { CAMERA_DIR, CAMERA_FOV } from './contracts'
import { createFx } from './fx'
import { createPost } from './fx/post'
import { Bot } from './game/bot'
import { Game } from './game/game'
import { DomInput, Input } from './game/input'
import { seed } from './game/rng'
import { createUi } from './ui'
import { createWorld } from './world'

const q = new URLSearchParams(location.search)
const canvas = document.querySelector<HTMLCanvasElement>('#c')!
const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' })
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.shadowMap.enabled = true
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 1, 160)
const dir = new THREE.Vector3(...CAMERA_DIR).normalize()

const [rig, world] = await Promise.all([loadCharacters(), createWorld(renderer, scene)])
scene.add(world.group)
const fx = createFx(renderer, scene, camera), post = createPost(renderer, scene, camera)
const ui = createUi(document.querySelector('#ui')!)
const input = q.has('bot') ? new Input() : new DomInput()
const v = new THREE.Vector3()
if (q.has('seed')) seed(+q.get('seed')!)
const game = new Game({
  rig, fx, post, audio: createAudio(), ui, input, scene,
  project(p) { v.copy(p).project(camera); return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight } },
})

let ratio = Math.min(devicePixelRatio, 1.5)
function resize() {
  renderer.setPixelRatio(ratio); renderer.setSize(innerWidth, innerHeight)
  post.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix()
}
addEventListener('resize', resize); resize()

const bot = q.has('bot') ? new Bot(game, input, +(q.get('bot') || 0.8)) : null
function frame(dt: number) {
  bot?.tick(dt)
  game.update(dt)
  camera.position.copy(game.cam.focus).addScaledVector(dir, game.cam.dist).add(game.cam.shake)
  camera.lookAt(v.copy(game.cam.focus).add(game.cam.shake))
  world.update(game.ctx); fx.update(game.ctx); post.render(game.ctx)
}

// ?at=0..4 skips the title and starts at a checkpoint. ?manual hands the clock to the test harness.
if (q.has('at')) game.restart(+q.get('at')!)
else game.title()

let last = performance.now(), slow = 0, fps = 60
if (!q.has('manual')) renderer.setAnimationLoop(now => {
  const dt = Math.min(0.05, (now - last) / 1000); last = now
  fps += ((1 / Math.max(dt, 0.001)) - fps) * 0.05
  // Drop internal resolution when the machine cannot hold ~50 fps.
  slow = dt > 0.021 ? slow + dt : Math.max(0, slow - dt * 2)
  if (slow > 2 && ratio > 0.8) { ratio = Math.max(0.8, ratio - 0.25); slow = 0; resize() }
  frame(dt)
})
Object.assign(window, { __hwarang: { game, renderer, frame, step: async (s: number) => { for (let i = 0; i < Math.round(s * 60); i++) { frame(1 / 60); await null; await null } }, fps: () => fps, ratio: () => ratio } })
