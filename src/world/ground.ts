import { PATH } from '../contracts'

// Flat segment table: ax, az, dx, dz, 1/len², ra, rb-ra
const SEG = PATH.slice(0, -1).map((a, i) => {
  const b = PATH[i + 1], dx = b.x - a.x, dz = b.z - a.z
  return [a.x, a.z, dx, dz, 1 / (dx * dx + dz * dz), a.r, b.r - a.r]
})

let nx = 0, nz = 0 // direction from the closest path point to the last queried point

/** Metres to the edge of the walkable area; negative inside. */
export function pathDistance(x: number, z: number): number {
  let best = Infinity
  for (const s of SEG) {
    const px = x - s[0], pz = z - s[1]
    const t = Math.min(1, Math.max(0, (px * s[2] + pz * s[3]) * s[4]))
    const ox = px - s[2] * t, oz = pz - s[3] * t
    const l = Math.sqrt(ox * ox + oz * oz), d = l - s[5] - s[6] * t
    if (d < best) { best = d; nx = ox / (l || 1); nz = oz / (l || 1) }
  }
  return best
}

export const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** The path follows the lip of a hill: the far side (-X/-Z on screen: up-left) falls away so tree crowns stay in frame. */
export function groundHeight(x: number, z: number): number {
  const d = pathDistance(x, z)
  let h = .1 * Math.sin(x * .21 + z * .13) + .07 * Math.sin(z * .31 - x * .17)
  if (d <= 0) return h
  const far = smooth(-.3, .3, -nx - .3 * nz)
  h += .14 * smooth(0, 1.5, d)                                         // worn path sits slightly low
  h += .5 * smooth(2, 12, d) * Math.sin(x * .11 + 1.3) * Math.sin(z * .09)
  return h - far * 6.5 * smooth(1, 11, d) - (1 - far) * 1.2 * smooth(4, 16, d)
}
