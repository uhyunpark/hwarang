// Shared contract between modules.
import type * as THREE from 'three'

// ---------- Level layout (metres, Y up). The path runs toward -Z, which is up-right on screen. ----------
export interface Zone { x: number; z: number; r: number }
/** Walkable area = union of capsules between consecutive nodes. */
export const PATH: Zone[] = [
  { x: 0, z: 6, r: 4 },
  { x: 2, z: -12, r: 2.8 },
  { x: 0, z: -30, r: 6.2 },     // clearing A: first duel
  { x: -7, z: -48, r: 2.8 },
  { x: -8, z: -66, r: 7.5 },   // clearing B: standoff
  { x: -2, z: -86, r: 2.8 },
  { x: 0, z: -108, r: 9.5 },   // boss arena
]
export const CLEARING_A = PATH[2], CLEARING_B = PATH[4], ARENA = PATH[6]
/** Camera sits at target + CAMERA_DIR * distance. Narrow-FOV perspective. */
export const CAMERA_DIR = [0.58, 0.62, 0.58] as const
export const CAMERA_FOV = 26

// ---------- Shared frame context ----------
export interface Wind { x: number; z: number; strength: number } // unit direction + 0..2 gust strength
export interface FrameCtx {
  time: number            // game-time seconds (slows with slow-motion)
  dt: number              // scaled dt
  realDt: number
  wind: Wind
  focus: THREE.Vector3    // camera target (roughly the player)
  /** Characters that push grass: xyz = position, w = radius. Max 8. */
  pushers: THREE.Vector4[]
  mood: number            // 0 = golden late afternoon (start) .. 1 = crimson dusk (boss)
}

// ---------- Characters / animation ----------
export type CharacterId = 'hwarang' | 'soldier' | 'spearman' | 'gyebaek'
export type WeaponId = 'hwandudaedo' | 'soldier_sword' | 'spear' | 'gyebaek_sword'

/** Three-phase clips: caller supplies phase durations, so gameplay timing and animation always agree. */
export type AttackClip =
  | 'slash1'   // diagonal, upper right -> lower left
  | 'slash2'   // horizontal return, left -> right
  | 'slash3'   // two-handed overhead finisher with a step in
  | 'heavy'    // slow, big overhead with a readable wind-up
  | 'thrust'   // lunging stab (used as a perilous attack)
  | 'sweep'    // low, wide leg sweep (perilous)
  | 'spin'     // 360 slash
  | 'iai'      // draw cut from 'standoff'
  | 'execute'  // deathblow: step in, stab through, rip out with a turn
/** One-shots stretched to `duration`. */
export type OneShotClip =
  | 'deflectL' | 'deflectR'   // snappy parries, alternate sides
  | 'blockHit' | 'hit' | 'dodge' | 'dodgeBack' | 'heal' | 'getup' | 'stomp' /* counter to thrust: step on the blade */
  | 'sheathe' | 'recoil'      // attacker's blade is knocked away by a deflect
/** Held until replaced. */
export type HoldClip =
  | 'locomotion' | 'block' | 'standoff' /* low stance, hand on hilt */ | 'stagger' /* posture broken, on one knee */
  | 'executed' /* victim of 'execute', then collapses */ | 'death' | 'kneel' | 'captured'

export interface CharacterRig {
  readonly root: THREE.Object3D                 // place & yaw this; model faces +Z at yaw 0
  attack(clip: AttackClip, windup: number, active: number, recovery: number): void
  oneShot(clip: OneShotClip, duration: number): void
  hold(clip: HoldClip, fade?: number): void     // default fade 0.12
  /** Local-space velocity in m/s: z forward, x = character's LEFT (+X). Drives feet under 'locomotion' and 'block'. */
  setMove(vx: number, vz: number): void
  update(dt: number, wind: Wind): void          // poses bones + springs for skirt/ribbon/cape
  bladeBase(out: THREE.Vector3): THREE.Vector3  // world space
  bladeTip(out: THREE.Vector3): THREE.Vector3
  /** 0..1 emissive flash (white on hit; red telegraph) */
  flash(color: number, amount: number): void
  dispose(): void
}
// src/anim/index.ts:  export async function loadCharacters(): Promise<(id: CharacterId) => CharacterRig>

// ---------- World ----------
export interface World {
  readonly group: THREE.Group
  update(ctx: FrameCtx): void
}
// src/world/ground.ts: export function groundHeight(x:number, z:number): number   (pure; |h| < 0.25 inside PATH)
//                      export function pathDistance(x:number, z:number): number  (<0 inside walkable area, >0 metres outside)
// src/world/index.ts:  export async function createWorld(renderer, scene): Promise<World>   (terrain, props, lights, sky/fog)

// ---------- FX ----------
export interface Fx {
  update(ctx: FrameCtx): void
  /** Deflect burst. power 1 = normal, 2 = perfect/heavy. dir = horizontal direction the sparks favour */
  sparks(pos: THREE.Vector3, dir: THREE.Vector3, power: number): void
  /** Ink-like blood stroke that lands as a ground splat */
  blood(pos: THREE.Vector3, dir: THREE.Vector3, power: number): void
  dust(pos: THREE.Vector3, power: number): void
  shockwave(pos: THREE.Vector3, color: number): void
  /** Call every frame while a blade is live; one trail per key */
  trail(key: string, base: THREE.Vector3, tip: THREE.Vector3, color: number): void
  /** Cut grass in a circle; stays cut, throws clippings */
  cutGrass(x: number, z: number, radius: number): void
}
// src/fx/index.ts: export function createFx(renderer, scene, camera): Fx    (also owns grass + drifting petals/seeds)
export interface PostFx {
  render(ctx: FrameCtx): void
  setSize(w: number, h: number): void
  kick(amount: number): void         // short chromatic/radial punch on deflects
  setLetterbox(v: number): void      // 0..1, smoothed inside
  setDesaturate(v: number): void     // 0..1, smoothed: ink-wash monochrome keeping red (death / execution)
}
// src/fx/post.ts:  export function createPost(renderer, scene, camera): PostFx

// ---------- Audio (all synthesised, no files) ----------
export type Sfx =
  | 'swing' | 'swingHeavy' | 'deflect' | 'deflectPerfect' | 'block' | 'hit' | 'execute' | 'postureBreak'
  | 'perilous' | 'dodge' | 'step' | 'draw' | 'sheathe' | 'death' | 'revive' | 'heal' | 'bell' | 'drum' | 'ui'
export interface AudioSys {
  unlock(): Promise<void>            // call from a user gesture
  play(s: Sfx, opts?: { pan?: number; gain?: number; pitch?: number }): void
  setWind(strength: number): void
  setMusic(state: 'silence' | 'explore' | 'tension' | 'combat' | 'boss' | 'bossPhase2' | 'ending'): void
  setSlowmo(v: number): void         // 1 = normal; <1 low-passes the mix
  setMuted(m: boolean): void
}
// src/audio/index.ts: export function createAudio(): AudioSys

// ---------- UI (DOM overlay) ----------
export interface EnemyMark { id: string; x: number; y: number; hp: number; posture: number; visible: boolean; lethal: boolean /* show deathblow mark */; perilous: boolean }
export interface UiState {
  hp: number; posture: number; heals: number      // 0..1, 0..1, count
  boss: { name: string; hanja: string; hp: number; posture: number; lives: number } | null
  enemies: EnemyMark[]                            // x,y are CSS pixels
}
export interface Ui {
  update(s: UiState, dt: number): void
  hud(visible: boolean): void
  title(onStart: () => void): void
  /** Large brush-type card. resolves after it fades */
  card(main: string, sub?: string, seconds?: number): Promise<void>
  subtitle(speaker: string, text: string, seconds?: number): Promise<void>
  hint(html: string | null): void                 // small control hint, bottom centre; null hides. <kbd> allowed
  perilous(x: number, y: number): void            // flashes 危 at a screen point
  deathChoice(o: { canRise: boolean; onRise: () => void; onRestart: () => void }): void
  ending(onRestart: () => void): void
  fade(to: number, seconds: number): Promise<void> // black fade 0..1
  pause(visible: boolean): void
}
// src/ui/index.ts: export function createUi(root: HTMLElement): Ui
