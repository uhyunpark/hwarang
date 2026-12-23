import assert from 'node:assert/strict'
import { test } from 'node:test'
import { play } from './sim'

test('same seed gives the same run', async () => {
  const [a, b] = [await play(7, 0.8), await play(7, 0.8)]
  assert.deepEqual(a.stats, b.stats)
})
test('a skilled player finishes; nothing gets stuck or non-finite', async () => {
  for (let s = 1; s <= 6; s++) {
    const r = await play(s, 0.97)
    assert.deepEqual(r.problems, [])
    assert.ok(r.finished, `seed ${s} stopped in ${r.stats.zone}`)
  }
})
test('a weak player is punished but never soft-locked', async () => {
  let deaths = 0
  for (let s = 1; s <= 12; s++) { const r = await play(s, 0.35); assert.ok(!r.stuck, `seed ${s} stuck in ${r.stats.zone}`); deaths += r.stats.deaths }
  assert.ok(deaths >= 12, `only ${deaths} deaths in 12 runs`)
})
test('every checkpoint can be started directly', async () => {
  for (const at of [1, 2, 3, 4]) { const r = await play(3, 0.97, { at }); assert.ok(r.finished, `checkpoint ${at} stopped in ${r.stats.zone}`) }
})
test('tapping guard at 8 Hz does not replace timing', async () => {
  for (let s = 1; s <= 4; s++) {
    const r = await play(s, 0, { at: 3, limit: 400, bot: (g, i) => { let t = 0; return { tick(dt) {
      const e = g.enemies[0], p = g.player
      i.stick = e && e.dist(p) > 2 ? [0.7 * (e.pos.x - p.pos.x - e.pos.z + p.pos.z), -0.7 * (e.pos.x - p.pos.x + e.pos.z - p.pos.z)] : [0, 0]
      if ((t += dt) > 0.125) { t = 0; i.press('guard') } else if (t > 0.06) i.release('guard')
      i.release('attack'); if (e && (e.lethal || e.state === 'recoil')) i.press('attack')
    } } } })
    assert.ok(!r.finished, `seed ${s}: mashing won`)
    assert.ok(r.stats.deaths > 0, 'the masher never fought')
  }
})
