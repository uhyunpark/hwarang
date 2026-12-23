// npm run balance -- [runs]   -> aggregate table per bot skill, plus .shots/balance.json for agents
import { mkdirSync, writeFileSync } from 'node:fs'
import { play, type Result } from './sim'

const runs = +(process.argv[2] ?? 12)
const rows: Record<string, unknown>[] = [], all: Result[] = []
for (const skill of [0.35, 0.6, 0.8, 0.97]) {
  const rs: Result[] = []
  for (let s = 1; s <= runs; s++) rs.push(await play(s, skill))
  all.push(...rs)
  const avg = (f: (r: Result) => number) => +(rs.reduce((a, r) => a + f(r), 0) / rs.length).toFixed(1)
  const boss = rs.filter(r => r.finished)
  rows.push({
    skill, 'clear%': avg(r => (r.finished ? 100 : 0)), 'stuck': rs.filter(r => r.stuck).length, minutes: avg(r => r.stats.time / 60), deaths: avg(r => r.stats.deaths), rises: avg(r => r.stats.rises),
    'boss s': boss.length ? +(boss.reduce((a, r) => a + r.stats.time - r.stats.zones.boss, 0) / boss.length).toFixed(0) : '-',
    deflects: avg(r => r.stats.deflects), perfect: avg(r => r.stats.perfects), blocks: avg(r => r.stats.blocks), taken: avg(r => r.stats.hitsTaken),
    landed: avg(r => r.stats.hitsLanded), guarded: avg(r => r.stats.enemyGuards), exec: avg(r => r.stats.executions), stomps: avg(r => r.stats.stomps), standoff: avg(r => r.stats.standoff),
    problems: rs.flatMap(r => r.problems).length,
  })
}
console.table(rows)
mkdirSync('.shots', { recursive: true })
writeFileSync('.shots/balance.json', JSON.stringify({ rows, all }, null, 1))
