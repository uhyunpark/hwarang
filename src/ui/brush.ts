// Procedural brush shapes and brush-revealed lettering. Everything is plain SVG so it stays sharp at any size.
const NS = 'http://www.w3.org/2000/svg'
let uid = 0

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A stroke made of overlapping bristles: full where the brush lands, splitting into dry clumps where it lifts. */
export function stroke(len: number, width: number, seed: number, o: { bristles?: number; head?: number; tail?: number; vertical?: boolean } = {}): string {
  const { bristles = 14, head = width * 0.3, tail = width * 1.6, vertical = false } = o
  const r = rng(seed), step = width / bristles
  const p = (x: number, y: number) => (vertical ? `${y.toFixed(1)} ${x.toFixed(1)}` : `${x.toFixed(1)} ${y.toFixed(1)}`)
  // Slow noise across the brush, so neighbouring bristles lift together.
  const knots = Array.from({ length: 9 }, r)
  const clump = (u: number) => { const f = u * 7.99, i = Math.floor(f), t = f - i, e = t * t * (3 - 2 * t); return knots[i] * (1 - e) + knots[i + 1] * e }
  const lean = (r() - 0.5) * head
  let d = ''
  for (let i = 0; i < bristles; i++) {
    const u = (i + 0.5) / bristles, k = u * 2 - 1
    const x0 = Math.max(0, head * 0.7 * Math.abs(k) ** 3 + lean * k + head * 0.35 * clump(1 - u) + r() * step * 0.5)
    const x1 = len - tail * (0.55 * clump(u) + 0.45 * r() ** 2)
    const t = step * (1.3 + r() * 0.9), y = u * width - t / 2, bow = (r() - 0.5) * step * 0.8, thin = 0.12 + r() * 0.3
    d += `M${p(x0, y)}Q${p(len / 2, y + bow)} ${p(x1 - tail * 0.35, y + t * 0.1)}L${p(x1, y + t * (0.5 - thin))}` +
      `L${p(x1 - r() * step, y + t * (0.5 + thin))}L${p(x1 - tail * 0.3, y + t * 0.9)}Q${p(len / 2, y + t + bow)} ${p(x0, y + t)}Z`
  }
  return d
}

export function svg(w: number, h: number, inner: string, cls = ''): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg')
  s.setAttribute('viewBox', `0 0 ${w} ${h}`)
  s.setAttribute('aria-hidden', 'true')
  if (cls.includes('swash')) s.setAttribute('preserveAspectRatio', 'none')
  if (cls) s.setAttribute('class', cls)
  s.innerHTML = inner
  return s
}

const pen = document.createElement('canvas').getContext('2d')!
let faces: Promise<unknown> | null = null
/** Loads every face once; lettering waits for it because glyphs are stacked by their real ink bounds. */
export function loadFaces(): Promise<unknown> {
  return (faces ??= Promise.all(['60px "HW Brush"', '16px "HW Text"', '700 16px "HW Text"'].map(f => document.fonts.load(f, '화랑花郞'))))
}

/** Lettering painted in glyph by glyph: a fat zigzag stroke uncovers each syllable in writing order. */
export function lettering(text: string, cls = '', delay = 0, per = 0.34): HTMLElement {
  const el = document.createElement('div')
  el.className = `hw-letters ${cls}`
  el.setAttribute('role', 'img')
  el.setAttribute('aria-label', text)
  let i = 0
  for (const ch of text) {
    if (ch === ' ') { el.append(Object.assign(document.createElement('i'), { className: 'gap' })); continue }
    const id = `hwm${uid++}`
    const size = /[\u3400-\u9fff]/.test(ch) ? 96 : 132
    const g = svg(100, 100,
      `<mask id="${id}" maskUnits="userSpaceOnUse" x="-50" y="-60" width="200" height="220">` +
      `<path class="wipe" pathLength="1" d="M-18 8L112 2L-14 42L116 36L-14 76L116 70L-10 112L118 104" style="animation-delay:${(delay + i * per * 0.72).toFixed(2)}s;animation-duration:${(per * 1.5).toFixed(2)}s"/></mask>` +
      `<g mask="url(#${id})"><text font-size="${size}">${ch}</text></g>`)
    void loadFaces().then(() => {
      pen.font = `${size}px "HW Brush"`
      const m = pen.measureText(ch), high = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent
      g.querySelector('text')!.setAttribute('transform', `translate(${50 - (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2} ${m.actualBoundingBoxAscent})`)
      g.querySelector('.wipe')!.setAttribute('transform', `scale(1 ${high / 100})`)
      g.setAttribute('viewBox', `0 0 100 ${high}`)
      g.style.height = `calc(var(--size) * ${(high / 100).toFixed(3)})`
    })
    // Once painted, drop the mask: static glyphs should cost nothing.
    g.querySelector('.wipe')!.addEventListener('animationend', () => g.querySelector('g')!.removeAttribute('mask'), { once: true })
    el.append(g)
    i++
  }
  return el
}

/** A gauge painted inside a brush stroke. Fills from the left, or from the centre outwards. */
export class Gauge {
  readonly el: SVGSVGElement
  private fills: SVGGElement[]
  private ghosts: SVGGElement[]
  private span: number
  private last = -1
  private lastGhost = -1
  private lastColor = ''

  constructor(w: number, h: number, seed: number, private centre = false) {
    const id = `hwg${uid++}`
    const n = Math.max(4, Math.round(h / 2))
    this.span = centre ? w / 2 : w
    // Centre-out strokes lift at both ends, so draw one half and mirror it; the halves overlap so no seam shows.
    const half = stroke(this.span + (centre ? 6 : 0), h, seed, { bristles: n, head: centre ? 0.1 : h * 0.5, tail: h * 2.2 })
    const both = (d: string) => centre
      ? `<path d="${d}" transform="translate(${w / 2 - 6} 0)"/><path d="${d}" transform="translate(${w / 2 + 6} 0) scale(-1 1)"/>` : `<path d="${d}"/>`
    const tip = stroke(this.span + h * 0.6 + (centre ? 6 : 0), h + 2, seed + 7, { bristles: n, head: 0.1, tail: h * 0.8 })
    const fill = (c: string) => `<g class="${c}"><path d="${tip}"/></g>`
    const clipHalf = (x: number, i: number) => `<clipPath id="${id}${i}"><rect x="${x}" y="-4" width="${this.span}" height="${h + 8}"/></clipPath>`
    const inner = centre
      ? clipHalf(w / 2 - 1, 1) + clipHalf(1, 2) +
        `<g clip-path="url(#${id}1)"><g transform="translate(${w / 2} 0)"><g class="fill"><path d="${tip}" transform="translate(-6 0)"/></g></g></g>` +
        `<g clip-path="url(#${id}2)"><g transform="translate(${w / 2} 0) scale(-1 1)"><g class="fill"><path d="${tip}" transform="translate(-6 0)"/></g></g></g>`
      : fill('ghost') + fill('fill')
    this.el = svg(w, h,
      `<clipPath id="${id}">${both(half)}</clipPath><g class="track">${both(half)}</g><g clip-path="url(#${id})">${inner}</g>`, 'hw-gauge')
    this.fills = [...this.el.querySelectorAll<SVGGElement>('.fill')]
    this.ghosts = [...this.el.querySelectorAll<SVGGElement>('.ghost')]
  }
  private move(list: SVGGElement[], v: number) {
    const x = (-(1 - v) * this.span * 1.04).toFixed(1)
    for (const f of list) { f.setAttribute('transform', `translate(${x} 0)`); f.setAttribute('visibility', v > 0.004 ? 'visible' : 'hidden') }
  }
  set(v: number) {
    v = Math.round(Math.min(1, Math.max(0, v)) * 500) / 500
    if (v !== this.last) this.move(this.fills, (this.last = v))
  }
  ghost(v: number) {
    v = Math.round(v * 500) / 500
    if (v !== this.lastGhost) this.move(this.ghosts, (this.lastGhost = v))
  }
  color(c: string) {
    if (c !== this.lastColor) for (const f of this.fills) f.style.fill = this.lastColor = c
  }
}
