import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { CharacterId, CharacterRig, WeaponId } from '../contracts'
import { Rig, createKit } from './rig'

const WEAPON: Record<CharacterId, WeaponId> = { hwarang: 'hwandudaedo', soldier: 'soldier_sword', spearman: 'spear', gyebaek: 'gyebaek_sword' }

export async function loadCharacters(): Promise<(id: CharacterId) => CharacterRig> {
  const loader = new GLTFLoader()
  const scene = async (name: string) => (await loader.loadAsync(`${import.meta.env.BASE_URL}models/${name}.glb`)).scene
  const kits = new Map(await Promise.all((Object.keys(WEAPON) as CharacterId[]).map(async id => {
    const [body, weapon] = await Promise.all([scene(id), scene(WEAPON[id])])
    return [id, createKit(id, body, weapon)] as const
  })))
  return id => new Rig(kits.get(id)!)
}
