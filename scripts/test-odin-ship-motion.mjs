// 大船與飛空艇的動作與班次：不跳、不倒退、停在停靠點、班次時間正確。
import test from 'node:test'; import assert from 'node:assert/strict';
import { BERTH, FLIGHTS, LENGTH, flight, flightAt, flightLeg, shipPose, shipSigns } from '../ops/ro-stack/dashboard/odin-ship-motion.mjs';
const FPS = 60, step = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
const frames = leg => Array.from({ length: LENGTH[leg] * FPS + 1 }, (_, i) => shipPose(leg, i / FPS));
for (const leg of Object.keys(LENGTH)) test(`${leg}：每格位移平順，沒有跳動`, () => {
  const p = frames(leg), d = p.slice(1).map((q, i) => step(p[i], q));
  assert.ok(Math.max(...d) < 0.17, `最大位移 ${Math.max(...d)}`);
  for (let i = 1; i < d.length; i++) assert.ok(Math.abs(d[i] - d[i - 1]) < 0.01, `第 ${i} 格位移突然改變`);
  for (let i = 1; i < p.length; i++) for (const k of ['heading', 'pitch', 'roll']) assert.ok(Math.abs(p[i][k] - p[i - 1][k]) < 0.06, `${k} 第 ${i} 格跳動`);
});
test('進港與降落：速度一路變慢，最後停在停靠點、船首方向正確', () => {
  for (const [leg, b] of [['shipIn', BERTH.ship], ['airIn', BERTH.air]]) {
    const p = frames(leg), end = p.at(-1);
    for (let i = 1; i < p.length; i++) assert.ok(p[i].speed <= p[i - 1].speed + 1e-9, `${leg} 第 ${i} 格又加速`);
    assert.ok(Math.hypot(end.x - b.x, end.y - b.y) < 0.01 && Math.abs(end.z - b.z) < 0.3 && Math.abs(end.heading - b.heading) < 0.01, JSON.stringify(end));
  }
});
test('離開：從停靠點出發；飛空艇先沉再升，之後一路往上到雲上', () => {
  for (const [leg, b] of [['shipOut', BERTH.ship], ['airOut', BERTH.air]]) { const p = shipPose(leg, 0); assert.ok(Math.hypot(p.x - b.x, p.y - b.y) < 0.01); }
  assert.ok(shipPose('airOut', 4.5).z < BERTH.air.z - 0.4); assert.ok(shipPose('airOut', 60).z > 150); assert.ok(shipPose('airOut', 130).z > 260);
});
test('周圍反應都在 0～1；停穩時沒有船首浪', () => {
  for (const leg of Object.keys(LENGTH)) for (let t = 0; t <= LENGTH[leg]; t++) for (const [k, v] of Object.entries(shipSigns(leg, t))) assert.ok(v >= 0 && v <= 1, `${leg} ${t} ${k}=${v}`);
  assert.ok(shipSigns('shipIn', LENGTH.shipIn).bow < 0.01);
});
test('班次：四站輪流、停靠時間正確、同一艘不重疊、各段接得起來', () => {
  const E = 1000;
  assert.deepEqual([0, 1, 2, 3, 4].map(n => flight('air', n, E).code), ['G8-211', 'G8-212', 'G8-213', 'G8-214', 'G8-211']);
  for (const k of ['air', 'ship']) for (let n = 0; n < 9; n++) {
    const f = flight(k, n, E); assert.equal(f.departAt - f.openAt, k === 'air' ? 600000 : 900000); assert.ok(f.endAt < flight(k, n + 1, E).start);
    assert.equal(flightAt(k, f.departAt, E).id, f.id); assert.equal(flightLeg(f, f.openAt).leg, 'dock'); assert.deepEqual(flightLeg(f, f.departAt), { leg: `${k}Out`, t: 0 }); assert.equal(flightLeg(f, f.endAt), null);
  }
  assert.ok(FLIGHTS.ship.every % 7200000 !== 0);
});
