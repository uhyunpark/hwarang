// npm run perf -- [checkpoint] [seconds]   real-time frame times with the bot playing at 1440x900, device scale 2
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
const [cp = '3', secs = '14'] = process.argv.slice(2)
const server = await createServer({ server: { port: 5205, hmr: false }, logLevel: 'error' }); await server.listen()
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] })
const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
await p.goto(`${server.resolvedUrls!.local[0]}?at=${cp}&bot=0.95&seed=5`)
await p.waitForFunction('window.__hwarang', undefined, { timeout: 60000 }); await p.waitForTimeout(3000)
console.log(cp, await p.evaluate(`new Promise(r => { const f = []; let l = performance.now(); const end = l + ${+secs * 1000}; const g = n => { f.push(n - l); l = n; n < end ? requestAnimationFrame(g) : (f.sort((a, b) => a - b), r({ median: f[f.length >> 1].toFixed(1), p95: f[Math.floor(f.length * .95)].toFixed(1), max: f.at(-1).toFixed(0), ratio: __hwarang.ratio() })) }; requestAnimationFrame(g) })`))
await b.close(); await server.close()
