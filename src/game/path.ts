import { PATH } from '../contracts'

/** Set by the director to seal an arena; null = whole path. */
export const seal: { zone: { x: number; z: number; r: number } | null } = { zone: null }

/** Nearest point inside the walkable area. */
export function clampToPath(x: number, z: number): [number, number] {
  if (seal.zone) return into(x, z, seal.zone.x, seal.zone.z, seal.zone.r - 0.6)
  let best = Infinity, bx = x, bz = z
  for (let i = 0; i < PATH.length - 1; i++) {
    const a = PATH[i], b = PATH[i + 1], dx = b.x - a.x, dz = b.z - a.z
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)))
    // The capsule narrows toward the smaller node, but keeps full clearing size near a clearing's centre.
    const [px, pz] = into(x, z, a.x + dx * t, a.z + dz * t, a.r + (b.r - a.r) * t - 0.4)
    const d = Math.hypot(px - x, pz - z)
    if (d < best) { best = d; bx = px; bz = pz }
  }
  return [bx, bz]
}
function into(x: number, z: number, cx: number, cz: number, r: number): [number, number] {
  const d = Math.hypot(x - cx, z - cz)
  return d <= r ? [x, z] : [cx + (x - cx) / d * r, cz + (z - cz) / d * r]
}
