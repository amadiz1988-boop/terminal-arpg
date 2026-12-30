// 船現在怎麼了（居民、廣播共用的接口）：階段不漏不倒退、和看板同一個時刻、影子跟著船、甲板欄杆真的在船邊
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DECK, atStation, deckSpots, inShadow, shadowOn, voyage } from '../ops/ro-stack/dashboard/odin-ship-now.mjs';
import { status } from '../ops/ro-stack/dashboard/odin-flight-board.mjs';
import { TYPE, readBlock, readPack } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { sunVector } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { LENGTH, flight, flightLeg, shipPose } from '../ops/ro-stack/dashboard/odin-ship-motion.mjs';
import { seaShift } from '../ops/ro-stack/dashboard/odin-ship-sea.mjs';
import { setBumps } from '../ops/ro-stack/dashboard/odin-ship-sway.mjs';
setBumps(true); // 顛簸、湧浪擱置中：時刻表照測

const E = Date.UTC(2026, 11, 29), S = 1000, ORDER = 'arrive board last closed depart cruise warn bump calm cruise near';
test('船上的階段：照順序、每段起訖接得起來；有亂流的班次才有 warn／bump／calm', () => {
  let bumped = 0;
  for (const kind of ['air', 'ship']) for (let n = 0; n < 20; n++) {
    const f = flight(kind, n, E), seen = [], had = voyage(kind, f.departAt + 100 * S, E).bump; let end = f.openAt;
    for (let ms = f.openAt; ms < f.arriveAt; ms += 500) { const v = voyage(kind, ms, E); assert.ok(v.since <= ms && ms < v.until); if (seen.at(-1) !== v.stage) { assert.equal(v.since, end); seen.push(v.stage); end = v.until; } assert.equal(v.flight.id, f.id); }
    assert.equal(end, f.arriveAt); assert.equal(seen.join(' '), had ? ORDER : 'arrive board last closed depart cruise near'); bumped += had ? 1 : 0;
  }
  assert.ok(bumped > 5 && bumped < 30);
});
test('截止、最後登艇、快到站和看板同一刻', () => {
  const same = { last: 'last', closed: 'closed', near: 'near' };
  for (const kind of ['air', 'ship']) { const f = flight(kind, 3, E); for (let ms = f.openAt; ms < f.arriveAt; ms += 250) { const a = voyage(kind, ms, E).stage, b = status(f, ms).key; assert.equal(same[a] ?? '', same[b] ?? '', `${a} ${b}`); } }
});
test('站上的階段：四站輪流，同一刻最多一站有船；next 永遠是還沒開走的本站班次', () => {
  for (let ms = E; ms < E + 60 * 60 * S; ms += 7 * S) { const all = ['einbroch', 'yuno', 'lighthalzen', 'izlude'].map(m => [m, atStation('air', m, ms, E)]); assert.ok(all.filter(([, q]) => ['arrive', 'board', 'last', 'closed'].includes(q.stage)).length <= 1); for (const [m, { next }] of all) assert.ok(next.from === m && next.departAt > ms); }
  assert.equal(atStation('air', 'prontera', E, E), null); assert.equal(atStation('ship', 'alberta', E + 60 * S, E).stage, 'board');
});
test('影子：進場時從城外掃進來、停妥時就在船旁；晚上、別座城、雲上都沒有', () => {
  const f = flight('air', 3, E), sun = sunVector(55, 200); assert.equal(f.to, 'einbroch'); let was = null, hit = 0;
  for (let s = 60; s >= 0; s -= .25) { const q = shadowOn('einbroch', f.arriveAt - s * S, E, sun, 5); if (!q) { assert.equal(was, null, '掃進來以後不會中斷'); continue; } if (was) assert.ok(Math.hypot(q.x - was.x, q.y - was.y) < 6); was = q; if (inShadow(q, q.x, q.y)) hit++; assert.ok(!inShadow(q, q.x + q.a + q.b + 1, q.y)); }
  assert.ok(hit > 40); assert.ok(Math.hypot(was.x - 90, was.y - 292) < 60);
  assert.equal(shadowOn('einbroch', f.arriveAt - S, E, sunVector(-5, 200)), null); assert.equal(shadowOn('yuno', f.arriveAt - S, E, sun), null); assert.equal(shadowOn('izlude', f.departAt + 100 * S, E, sun), null);
});
for (const [kind, all, open] of [['air', 1437, 100], ['ship', 588, 60]]) test(`甲板（${kind}）：從登船後站的地方走得到、都在露天那一塊；欄杆格朝外一步就不能走`, () => {
  const pack = readPack(readFileSync(new URL(`../public/ro/data/odin-map-cells/${DECK[kind].scene}.bin`, import.meta.url))), blocks = {}, walk = (x, y) => { const k = `${x >> 6},${y >> 6}`, b = blocks[k] ??= readBlock(pack, x >> 6, y >> 6); return Boolean(b.types[(y & 63) * b.width + (x & 63)] & TYPE.WALKABLE); };
  const { cells, rails } = deckSpots(walk, DECK[kind]), [x0, y0, x1, y1] = DECK[kind].box, D = [[0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1]];
  console.log(`甲板 ${cells.length} 格，欄杆邊 ${rails.length} 格，其中 ${rails.filter(r => r.open).length} 格面向開闊`);
  assert.equal(cells.length, all); assert.ok(cells.every(c => c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1 && walk(c.x, c.y)));
  assert.ok(rails.filter(r => r.open).length > open); assert.ok(rails.length > 60 && rails.length < 400); assert.ok(new Set(rails.map(r => r.dir)).size >= 4); const on = new Set(cells.map(c => `${c.x},${c.y}`)); assert.ok(rails.filter(r => !on.has(`${r.x + D[r.dir][0]},${r.y + D[r.dir][1]}`)).length >= rails.length * .95);
});
test('海船甲板外的海：換到另一座城的座標那一刻，船在海上的位置接得起來', () => {
  for (const n of [0, 1]) { const f = flight('ship', n, E), at = s => { const l = flightLeg(f, f.departAt + s * S), p = shipPose(l.leg, l.t, l.map, 'ship', 0), d = seaShift(f, l.map); return [p.x + d[0], p.y + d[1], p.z + d[2]]; }, out = LENGTH.shipOut, [a, b] = [at(out - 0.01), at(out + 0.01)]; assert.notEqual(flightLeg(f, f.departAt + (out - 0.01) * S).map, flightLeg(f, f.departAt + (out + 0.01) * S).map); assert.ok(Math.hypot(...a.map((v, i) => v - b[i])) < 0.3, `${a} → ${b}`); }
});
