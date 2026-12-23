import './ui.css'
import type { EnemyMark, Ui, UiState } from '../contracts'
import { Gauge, lettering, loadFaces, stroke, svg } from './brush'

const wait = (s: number) => new Promise<void>(r => setTimeout(r, s * 1000))

function h(cls: string, ...kids: (Node | string)[]): HTMLDivElement {
  const d = document.createElement('div')
  d.className = cls
  d.append(...kids)
  return d
}

/** Quiet gilt when low, crimson as it nears the break. */
const HEAT = [[214, 190, 140], [205, 132, 58], [190, 34, 34]]
function heat(p: number): string {
  const t = Math.min(1, Math.max(0, (p - 0.25) / 0.6)) * 2, i = Math.min(1, Math.floor(t)), f = Math.round((t - i) * 12) / 12
  return `rgb(${HEAT[i].map((a, k) => Math.round(a + (HEAT[i + 1][k] - a) * f)).join()})`
}

const CONTROLS: [string, string][] = [
  ['<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>', '이동'],
  ['마우스 왼쪽 <kbd>J</kbd>', '베기'],
  ['마우스 오른쪽 <kbd>K</kbd>', '막기·튕겨내기'],
  ['<kbd>Space</kbd>', '회피'],
  ['<kbd>R</kbd>', '회복'],
  ['<kbd>Esc</kbd>', '일시정지'],
]
function controls(): HTMLElement {
  const dl = document.createElement('dl')
  dl.className = 'hw-controls'
  dl.innerHTML = CONTROLS.map(([k, v]) => `<dt>${v}</dt><dd>${k}</dd>`).join('')
  return dl
}

function seal(text: string): HTMLElement {
  return h('hw-seal', ...[...text].map(c => { const s = document.createElement('span'); s.textContent = c; return s }))
}

const GOURD = '<path class="stem" d="M12 5C12 3 13 1.6 15.4 1.2"/><path d="M12 4.2c2.7 0 4.5 1.9 4.5 4.3 0 1.7-.8 2.8-1.5 3.7-.5.7-.4 1.3.4 1.8 3 1.7 5.1 4.4 5.1 7.8 0 4.7-3.7 7.7-8.5 7.7s-8.5-3-8.5-7.7c0-3.4 2.1-6.1 5.1-7.8.8-.5.9-1.1.4-1.8-.7-.9-1.5-2-1.5-3.7 0-2.4 1.8-4.3 4.5-4.3z"/><path class="cord" d="M8.6 13q3.4 1.5 6.8 0M14.8 13.3l2.6 4.5"/>'

interface Mark { el: HTMLElement; hp: Gauge; posture: Gauge; cls: string; pos: string }

export function createUi(root: HTMLElement): Ui {
  const ui = h('hw')
  const hud = h('hw-hud'), marks = h('hw-marks'), black = h('hw-black'), talk = h('hw-talk'), stage = h('hw-stage'), menu = h('hw-menu')
  ui.append(marks, hud, stage, black, talk, menu)
  root.append(ui)
  void loadFaces()

  // ---------- Player ----------
  const hp = new Gauge(420, 13, 11), posture = new Gauge(640, 13, 23, true)
  const gourds = h('hw-gourds')
  const ring = svg(24, 24, '<circle class="rim" cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="7.5"/>', 'hw-ring')
  const postureBox = h('hw-posture', posture.el, ring)
  hud.append(h('hw-vital', gourds, hp.el), postureBox)
  let hpGhost = 1, ghostHold = 0, hpPrev = 1, gourdMax = 0, gourdNow = -1, postureCls = '', postureAlpha = ''

  // ---------- Boss ----------
  const bossHp = new Gauge(640, 14, 31), bossPosture = new Gauge(640, 9, 43, true)
  const bossName = h('hw-boss-name'), bossSeals = h('hw-boss-seals')
  const boss = h('hw-boss', bossName, bossSeals, h('hw-boss-bars', bossHp.el, bossPosture.el))
  hud.append(boss)
  let bossKey = '', bossLives = -1, bossGhost = 1, bossOn = false, bossHot = false

  // ---------- Enemies ----------
  const pool = new Map<string, Mark>()
  function mark(e: EnemyMark): Mark {
    let m = pool.get(e.id)
    if (!m) {
      const mhp = new Gauge(72, 5, 5 + pool.size), mp = new Gauge(72, 5, 15 + pool.size, true)
      m = { el: h('hw-mark', h('hw-mark-bars', mhp.el, mp.el), h('hw-lethal'), h('hw-mark-danger', '危')), hp: mhp, posture: mp, cls: '', pos: '' }
      pool.set(e.id, m)
      marks.append(m.el)
    }
    return m
  }

  function chase(ghost: number, v: number, dt: number) { return ghost <= v ? v : Math.max(v, ghost - dt * 0.55) }

  function update(s: UiState, dt: number) {
    if (s.hp < hpPrev - 0.001) ghostHold = 0.45
    hpPrev = s.hp
    ghostHold -= dt
    if (ghostHold <= 0 || hpGhost < s.hp) hpGhost = chase(hpGhost, s.hp, dt)
    hp.set(s.hp); hp.ghost(hpGhost)

    posture.set(s.posture); posture.color(heat(s.posture))
    const alpha = (0.4 + 0.6 * Math.min(1, s.posture * 4)).toFixed(2)
    if (alpha !== postureAlpha) postureBox.style.opacity = postureAlpha = alpha
    const pc = s.posture >= 0.97 ? 'hw-posture hot full' : s.posture > 0.75 ? 'hw-posture hot' : 'hw-posture'
    if (pc !== postureCls) postureBox.className = postureCls = pc

    if (s.heals !== gourdNow) {
      gourdNow = s.heals
      gourdMax = Math.max(gourdMax, s.heals)
      gourds.replaceChildren(...Array.from({ length: gourdMax }, (_, i) => svg(24, 31, GOURD, i < s.heals ? '' : 'spent')))
    }

    if (!!s.boss !== bossOn) boss.classList.toggle('on', (bossOn = !!s.boss))
    if (s.boss) {
      const b = s.boss
      if (b.name + b.hanja !== bossKey) {
        bossKey = b.name + b.hanja
        bossLives = -1; bossGhost = b.hp
        bossName.replaceChildren(lettering(b.name, '', 0.3))
        // One seal per life, cut from the characters of his name.
        const chars = [...b.hanja]
        bossSeals.replaceChildren(...Array.from({ length: Math.max(b.lives, 1) }, (_, i) => seal(chars[i % chars.length])))
      }
      if (b.lives !== bossLives) {
        bossLives = b.lives
        ;[...bossSeals.children].forEach((c, i) => c.classList.toggle('spent', i >= b.lives))
      }
      bossGhost = chase(bossGhost, b.hp, dt * 0.6)
      bossHp.set(b.hp); bossHp.ghost(bossGhost)
      bossPosture.set(b.posture); bossPosture.color(heat(b.posture))
      if (b.posture > 0.75 !== bossHot) boss.classList.toggle('hot', (bossHot = b.posture > 0.75))
    }

    for (const e of s.enemies) {
      const m = mark(e)
      const cls = `hw-mark${e.visible ? ' on' : ''}${e.lethal ? ' lethal' : ''}${e.perilous ? ' danger' : ''}`
      if (cls !== m.cls) m.el.className = m.cls = cls
      if (!e.visible) continue
      const pos = `translate3d(${e.x.toFixed(1)}px,${e.y.toFixed(1)}px,0)`
      if (pos !== m.pos) m.el.style.transform = m.pos = pos
      m.hp.set(e.hp); m.hp.ghost(e.hp); m.posture.set(e.posture); m.posture.color(heat(e.posture))
    }
    if (pool.size > s.enemies.length) for (const [id, m] of pool) if (!s.enemies.some(e => e.id === id)) { m.el.remove(); pool.delete(id) }
  }

  // ---------- Timed text ----------
  /** Shows `el` for `seconds` in `host`; a newer one replaces it and settles the older promise. */
  function timed(host: HTMLElement) {
    let end: (() => void) | null = null
    return (el: HTMLElement, seconds: number, out: number) => {
      end?.()
      host.append(el)
      return new Promise<void>(res => {
        const t1 = setTimeout(() => el.classList.add('out'), Math.max(0, seconds - out) * 1000)
        const t2 = setTimeout(() => end?.(), seconds * 1000)
        const mine = () => { clearTimeout(t1); clearTimeout(t2); el.remove(); if (end === mine) end = null; res() }
        end = mine
      })
    }
  }
  const cards = h('hw-cards'), lines = h('hw-lines'), hintEl = h('hw-hint')
  talk.append(cards, h('hw-lower', lines, hintEl))
  let fades = 0
  const showCard = timed(cards), showLine = timed(lines)

  // ---------- Menus ----------
  let closeMenu: (() => void) | null = null
  function openMenu(el: HTMLElement, options: { label: string; note?: string; run: () => void }[], delay: number) {
    closeMenu?.()
    const list = h('hw-options')
    list.style.animationDelay = `${delay}s`
    let armed = false, sel = 0
    const buttons = options.map((o, i) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.append(svg(300, 44, `<path d="${stroke(300, 44, 71 + i, { bristles: 16, tail: 90 })}"/>`), Object.assign(document.createElement('span'), { textContent: o.label }))
      if (o.note) b.append(Object.assign(document.createElement('small'), { textContent: o.note }))
      b.onpointerenter = () => pick(i)
      b.onclick = () => { if (armed) { closeMenu?.(); o.run() } }
      list.append(b)
      return b
    })
    const pick = (i: number) => { sel = (i + buttons.length) % buttons.length; buttons.forEach((b, k) => b.classList.toggle('sel', k === sel)); buttons[sel].focus({ preventScroll: true }) }
    const key = (e: KeyboardEvent) => {
      const step = { ArrowUp: -1, KeyW: -1, ArrowDown: 1, KeyS: 1, Tab: e.shiftKey ? -1 : 1 }[e.code]
      if (step) pick(sel + step)
      else if (['Enter', 'NumpadEnter', 'Space', 'KeyJ'].includes(e.code)) { if (!e.repeat) buttons[sel].click() }
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    addEventListener('keydown', key, true)
    // A player mashing attack at the moment of death must not choose by accident.
    const t = setTimeout(() => { armed = true }, (delay + 0.35) * 1000)
    el.append(list)
    menu.append(el)
    pick(0)
    closeMenu = () => {
      closeMenu = null
      armed = false
      buttons[sel].blur()
      clearTimeout(t)
      removeEventListener('keydown', key, true)
      el.classList.add('out')
      setTimeout(() => el.remove(), 450)
    }
  }

  const pauseEl = h('hw-pause', lettering('멈춤', 'big'), h('hw-pause-side', controls(), Object.assign(h('hw-resume'), { innerHTML: '<kbd>Esc</kbd> 계속하기' })))

  return {
    update,
    hud: v => { hud.classList.toggle('on', v); marks.classList.toggle('on', v) },

    title(onStart) {
      const el = h('hw-title',
        lettering('화랑', 'hw-title-name', 0.3, 0.7),
        h('hw-title-side',
          h('hw-title-mark', seal('花郞'), h('hw-title-en', 'HWARANG')),
          controls(),
          h('hw-start', '아무 키나 눌러 시작')))
      stage.append(el)
      const go = (e: Event) => {
        if (e instanceof KeyboardEvent && (e.repeat || e.metaKey || e.ctrlKey || e.altKey || ['Escape', 'Shift', 'Tab'].includes(e.key))) return
        removeEventListener('keydown', go)
        removeEventListener('click', go)
        el.classList.add('out')
        setTimeout(() => el.remove(), 1100)
        onStart()
      }
      addEventListener('keydown', go)
      addEventListener('click', go)
    },

    card(main, sub, seconds = 3.2) {
      const swash = (w: number, len: number, seed: number) =>
        svg(w, len, `<path d="${stroke(len, w, seed, { bristles: Math.round(w / 3), head: w * 0.2, tail: w * 0.8, vertical: true })}"/>`, 'swash')
      const el = h('hw-card', h('hw-card-main', swash(150, [...main].length * 100 + 150, 94), lettering(main, '', 0.28)))
      if (sub) {
        const text = h('')
        // Numbers stay upright inside the vertical line.
        for (const part of sub.split(/(\d+)/)) text.append(/^\d/.test(part) ? Object.assign(document.createElement('b'), { textContent: part }) : part)
        el.append(h('hw-card-sub', swash(50, 500, 12), text))
      }
      return showCard(el, seconds, 0.6)
    },

    subtitle(speaker, text, seconds = 3.5) {
      const el = h('hw-line', svg(1000, 100, `<path d="${stroke(1000, 100, 57, { bristles: 34, head: 26, tail: 170 })}"/>`, 'swash'))
      if (speaker) el.append(h('who', speaker))
      el.append(h('say', text))
      return showLine(el, seconds, 0.3)
    },

    hint(html) {
      if (html !== null) hintEl.innerHTML = html
      hintEl.classList.toggle('on', html !== null)
    },

    perilous(x, y) {
      const el = h('hw-perilous', svg(260, 90, `<path d="${stroke(260, 90, 19, { bristles: 24, head: 40, tail: 120 })}"/>`, 'swash'), h('glyph', '危'))
      el.style.left = `${x}px`
      el.style.top = `${y}px`
      talk.append(el)
      setTimeout(() => el.remove(), 660)
    },

    deathChoice({ canRise, onRise, onRestart }) {
      const el = h('hw-death')
      const word = h('hw-named', lettering(canRise ? '쓰러지다' : '전사', 'big', 0.35, 0.42))
      if (!canRise) word.append(seal('戰死'))
      el.append(word)
      const side = h('hw-death-side')
      if (canRise) side.append(h('hw-vow', h('hw-vow-han', '臨戰無退'), h('hw-vow-ko', h('', '임전무퇴'), h('', '싸움에 나아가 물러서지 않는다.'))))
      el.append(side)
      const again = { label: '이 싸움을 처음부터', run: onRestart }
      openMenu(el, canRise ? [{ label: '다시 일어선다', run: onRise }, again] : [again], canRise ? 1.7 : 1.2)
      side.append(el.lastElementChild!)
    },

    ending(onRestart) {
      const text = h('hw-ending-text')
      text.innerHTML = [
        '660년 황산벌. 『삼국사기』에 따르면 열여섯 살 화랑 관창은 홀로 백제 진영에 뛰어들었다가 사로잡혔다. 계백은 어린 나이에 용맹한 것을 아껴 그를 살려 보냈다.',
        '관창은 우물물을 손으로 떠 마시고 다시 적진으로 달려갔다. 또다시 붙잡힌 그를 계백은 목 베어, 말안장에 매달아 돌려보냈다.',
        '그 모습을 본 신라군은 죽기를 각오하고 싸웠다. 백제군은 크게 패했고, 계백도 이 싸움에서 죽었다.',
      ].map(p => `<p>${p}</p>`).join('') + '<p class="note">게임 속 관창과 계백의 결투는 지어낸 이야기다.</p>'
      const side = h('hw-ending-side', text)
      const el = h('hw-ending', h('hw-named', lettering('관창', 'big', 0.6, 0.6), seal('官昌')), side)
      openMenu(el, [{ label: '처음부터', run: onRestart }], 3)
      side.append(el.lastElementChild!)
    },

    async fade(to, seconds) {
      black.style.transition = `opacity ${seconds}s linear`
      void black.offsetWidth
      black.style.opacity = String(to)
      const mine = ++fades
      await wait(seconds)
      if (mine === fades) black.style.transition = 'none' // land exactly on the target
    },

    pause(v) {
      if (v) ui.append(pauseEl)
      else pauseEl.remove()
    },
  }
}
