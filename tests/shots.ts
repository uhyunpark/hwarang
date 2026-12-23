// npm run shots -- [checkpoint] [seconds,seconds,...] [bot skill]
// Drives the real build frame by frame with the bot and saves screenshots, draw stats and console errors to .shots/run-<cp>/
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const [cp = '1', times = '1,3,5,7,9', skill = '0.9', size = '1600x900'] = process.argv.slice(2)
const [width, height] = size.split('x').map(Number)
const out = `.shots/run-${cp}`; mkdirSync(out, { recursive: true })
const server = await createServer({ server: { port: 5190 + +(cp === 'title' ? 9 : cp), hmr: false }, logLevel: 'error' }); await server.listen()
const base = server.resolvedUrls!.local[0]
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] })
const page = await browser.newPage({ viewport: { width, height } })
const errors: string[] = []
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()) })
page.on('pageerror', e => errors.push(String(e.stack ?? e)))
await page.goto(`${base}?manual&seed=5${cp === 'title' ? '' : `&at=${cp}&bot=${skill}`}`)
await page.waitForFunction('window.__hwarang', undefined, { timeout: 60000 }).catch(e => errors.push(String(e)))
let t = 0
const log: unknown[] = []
for (const at of times.split(',').map(Number)) {
  for (; t < at; t += 0.25) await page.evaluate('__hwarang.step(0.25)')
  await page.screenshot({ path: `${out}/${at.toFixed(2)}.png` })
  log.push(await page.evaluate(`(() => { const { game: g, renderer: r } = __hwarang; r.info.autoReset = false; r.info.reset(); __hwarang.frame(1e-6); const i = { ...r.info.render }; r.info.autoReset = true
    return { t: ${at}, zone: g.stats.zone, player: g.player.state, hp: g.player.hp, enemies: g.enemies.map(e => e.state + ':' + Math.round(e.hp)), calls: i.calls, tris: i.triangles } })()`))
}
writeFileSync(`${out}/log.json`, JSON.stringify({ log, errors }, null, 1))
console.log(JSON.stringify(log)); console.log('errors:', [...new Set(errors)].slice(0, 8))
await browser.close(); await server.close()
