// 大船與飛空艇的動作與班次：船永遠存在、繞一整圈不跳、停在停靠點、班次時間正確。
import test from 'node:test'; import assert from 'node:assert/strict';
import { BERTH, DOCK, EXTRA, LENGTH, TRAVEL, flight, flightAt, flightLeg, shipPose, shipSigns } from '../ops/ro-stack/dashboard/odin-ship-motion.mjs';
const FPS = 60, ANG = ['heading', 'pitch', 'roll'], E = 1000, trips = Object.entries(BERTH).flatMap(([k, v]) => Object.keys(v).map((_, n) => flight(k, n, E)));
const turn = (a, b) => Math.abs(((b - a + 180) % 360 + 360) % 360 - 180);
const at = (f, d) => { const l = flightLeg(f, f.departAt + d * 1000); return { ...l, p: shipPose(l.leg, l.t, l.map, f.kind) }; };
for (const f of trips) test(`${f.code} ${f.from}→${f.to}：從停靠到下一站停好，每格平順，只在雲上或外海換城`, () => {
  let last = null, d0 = null, swaps = 0;
  for (let i = -5 * FPS; i < (TRAVEL[f.kind] + 5) * FPS; i++) {
    const g = i < TRAVEL[f.kind] * FPS ? f : flight(f.kind, Number(f.id.split('-')[1]) + 1, E), q = at(g, i / FPS - (g === f ? 0 : TRAVEL[f.kind] + DOCK));
    if (last) {
      for (const k of ANG) assert.ok(turn(last.p[k], q.p[k]) < 0.06, `${k} 在 ${i / FPS} 秒跳了 ${turn(last.p[k], q.p[k])}`);
      if (last.map !== q.map) { swaps++; const za = last.p.z - BERTH[f.kind][last.map].z, zb = q.p.z - BERTH[f.kind][q.map].z; assert.ok(Math.abs(za - zb) < 0.05, `換城高度差 ${za - zb}`); assert.ok(f.kind === 'ship' || zb > 260); assert.ok(Math.abs(last.p.speed - q.p.speed) < 0.01); d0 = null; }
      else { const d = Math.hypot(q.p.x - last.p.x, q.p.y - last.p.y, q.p.z - last.p.z); assert.ok(d < 0.17, `${i / FPS} 秒位移 ${d}`); if (d0 != null) assert.ok(Math.abs(d - d0) < 0.01, `${i / FPS} 秒位移突然改變`); d0 = d; }
    }
    last = q;
  }
  assert.equal(swaps, 1); const b = BERTH[f.kind][f.to]; assert.equal(last.map, f.to);
  assert.ok(Math.hypot(last.p.x - b.x, last.p.y - b.y) < 0.01 && Math.abs(last.p.z - b.z) < 0.35 && turn(last.p.heading, b.heading) < 0.01);
});
test('進場：速度一路變慢', () => { for (const [k, v] of Object.entries(BERTH)) for (const m of Object.keys(v)) { let p = 1e9; for (let i = 0; i <= LENGTH[`${k}In`] * FPS; i++) { const { speed } = shipPose(`${k}In`, i / FPS, m); assert.ok(speed <= p + 1e-9, `${m} ${i / FPS}`); p = speed; } } });
test('飛空艇離場：先沉再升，一路往上到雲上', () => { for (const [m, b] of Object.entries(BERTH.air)) { const z = t => shipPose('airOut', t, m).z - b.z; assert.ok(z(4.5) < -0.4 && z(60) > 130 && z(130) > 260, m); } });
test('周圍反應都在 0～1；停穩時沒有船首浪', () => {
  for (const f of trips) for (const leg of [`${f.kind}Out`, `${f.kind}In`]) for (let t = leg.endsWith('In') ? -EXTRA[f.kind] : 0; t <= LENGTH[leg] + 20; t++) for (const [k, v] of Object.entries(shipSigns(leg, t, leg.endsWith('In') ? f.to : f.from))) assert.ok(v >= 0 && v <= 1, `${leg} ${t} ${k}=${v}`);
  assert.ok(shipSigns('shipIn', LENGTH.shipIn, 'alberta').bow < 0.01);
});
test('班次：一站接一站、停 9 分、前一班抵達就是下一班開放，整輪不會剛好卡在同一個日夜', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(n => flight('air', n, E).code), ['G8-211', 'G8-212', 'G8-213', 'G8-214', 'G8-211']); assert.equal(flight('ship', -1, E).code, 'GS-802');
  for (const [k, stops] of [['air', 4], ['ship', 2]]) {
    for (let n = -3; n < 9; n++) { const f = flight(k, n, E), g = flight(k, n + 1, E); assert.equal(f.departAt - f.openAt, 540000); assert.equal(f.arriveAt, g.openAt); assert.equal(f.to, g.from); assert.equal(flightAt(k, f.departAt, E).id, f.id); assert.deepEqual(flightLeg(f, f.openAt), { map: f.from, leg: 'dock', t: 0 }); assert.deepEqual(flightLeg(f, f.departAt), { map: f.from, leg: `${k}Out`, t: 0 }); }
    const round = (flight(k, stops, E).openAt - E) / 60000; assert.equal(round, k === 'air' ? 55 : 28); assert.ok(120 % round !== 0 && round % 60 !== 0);
  }
});
