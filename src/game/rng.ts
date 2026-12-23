/** Seedable RNG (mulberry32). All gameplay randomness goes through here so simulated runs reproduce. */
let s = (Date.now() ^ 0x9e3779b9) >>> 0
export const seed = (n: number) => { s = n >>> 0 }
export const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
export const range = (a: number, b: number) => a + rnd() * (b - a)
