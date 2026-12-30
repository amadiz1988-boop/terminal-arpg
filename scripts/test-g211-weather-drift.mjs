// G8L-211 櫻吹雪、落葉互動（docs/cloud/weather-interact-build.md）：陣風時間、地上被推幾格、葉堆、身上積花、踢葉、走出來的路。期望值來自工作單與設計，不是照程式抄的。
// 最後一組：把規則一條一條改壞（只在暫存資料夾），同一套檢查一定要變紅。畫面在 test-g211-weather-drift-browser.mjs。
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as drift from '../ops/ro-stack/dashboard/odin-weather-drift.mjs';

const DASH = fileURLToPath(new URL('../ops/ro-stack/dashboard/', import.meta.url)), MIN = 60e3, T0 = 1.8e12;
const make = (n, kind) => { const peak = 10 + n % 11; return { id: `w${n}-1`, kind, view: { x: 150, y: 90 }, phases: { announce: T0 - 45 * MIN, warn: T0 - 15 * MIN, peak: T0, fade: T0 + peak * MIN, clear: T0 + (peak + 8) * MIN } }; };
const EVENTS = Array.from({ length: 40 }, (_, n) => make(n, n % 2 ? 'leaves' : 'petals')), wall = (x, y) => x > 158 || y < 80;
const still = (S, seconds, extra = []) => { const s = S.createDrift({ kind: 'petals' }), people = [{ id: 1, x: 5, z: 5 }, ...extra]; for (let t = 0; t < seconds; t += 0.05) s.step(0.05, people); return { s, people }; };

const CHECKS = {
  bigs({ S }) { const counts = new Set(); for (const e of EVENTS) { const g = S.gustsOf(e); counts.add(g.length); assert.ok(g.every(t => t >= e.phases.peak && t + 5000 <= e.phases.fade), '都在高峰裡'); g.slice(1).forEach((t, i) => assert.ok(t - g[i] > 20e3, `${e.id} 太擠`)); assert.deepEqual(S.gustsOf(structuredClone(e)), g); } assert.deepEqual([...counts].sort((a, b) => a - b), [3, 4]); assert.ok(new Set([0, 11, 22, 33].map(i => S.gustsOf(EVENTS[i])[0])).size >= 3, '每一場不一樣'); }, // 一場三到四次
  envelope({ S }) { const g = [T0]; assert.equal(S.bigAt(g, T0 - 1).env, 0); assert.equal(S.bigAt(g, T0 + 2500).env, 1); assert.equal(S.bigAt(g, T0 + 5000).env, 0); let was = 0; for (let t = 0; t <= 5000; t += 16) { const { env } = S.bigAt(g, T0 + t); assert.ok(Math.abs(env - was) < 0.05, '不跳'); was = env; } }, // 每次約五秒
  wind({ S }) { // 平時空中三分之一；一陣把地上的葉子推 4～8 格、花瓣 1～2 格；位置只會往前、不會跳
    for (const e of EVENTS.slice(0, 4)) { const [low, high] = e.kind === 'leaves' ? [4, 8] : [1, 2]; let was = S.windAt(e, e.phases.warn), calm = 0, n = 0, peak = 0; for (let t = 16; t < 4 * 60e3; t += 16) { const w = S.windAt(e, e.phases.warn + t); assert.ok(w.slide >= was.slide - 1e-9 && w.slide - was.slide < 0.1 && w.air >= was.air && w.air - was.air < 0.12, '跳了'); const speed = (w.air - was.air) / 0.016; if (w.now < 0.01) { calm++; assert.ok(speed < 1, `平靜時 ${speed}`); } else if (w.now > 0.98) assert.ok(speed > 4 && speed < 5.5, `陣風 ${speed} 格／秒`); n++; peak = Math.max(peak, w.now, 0); assert.ok(w.amount >= 1 / 3 && w.amount <= 1); was = w; }
      assert.ok(calm / n > 0.5, `安靜的時間 ${calm / n}`); assert.ok(peak > 0.99); for (let k = 0; k < 40; k++) { const d = S.windAt(e, e.phases.announce + (k + 1) * 16e3).slide - S.windAt(e, e.phases.announce + k * 16e3).slide; assert.ok(d >= low && d <= high, `推 ${d}`); } }
    assert.equal(S.windAt(EVENTS[0], T0 - 45 * MIN).amount, 1 / 3);
    const at = e => S.windAt(e, T0).slide, a = at(EVENTS[1]), b = at(EVENTS[3]); S.windAt(EVENTS[3], T0 - 45 * MIN); assert.equal(at(EVENTS[3]), b, '換一場不會帶著上一場推的格數'); assert.notEqual(a, b);
  },
  piles({ S }) { for (const e of EVENTS) { const open = (x, y) => !wall(x, y), p = S.pilesOf(e, { open }); assert.ok(p.length >= 8 && p.length <= 10, `${p.length} 堆`); assert.ok(p.every(q => open(q.x, q.y) && Math.hypot(q.x - 150, q.y - 90) <= 15)); for (const a of p) for (const b of p) assert.ok(a === b || Math.hypot(a.x - b.x, a.y - b.y) >= 4); const near = q => q.filter(({ x, y }) => !wall(x, y) && (x >= 157 || y <= 81)).length; assert.ok(near(p) >= 2 && near(p) >= near(S.pilesOf(e)), '優先靠牆'); } },
  load({ S }) { // 停 30 秒積滿十來片；停更久會搖頭抖落；走動慢慢掉光；沒人看到就忘掉
    const { s, people } = still(S, 30.5); assert.ok(s.of(1).load >= 11 && s.of(1).load <= 14, `${s.of(1).load}`); let shook = 0, least = 99; for (let t = 0; t < 12; t += 0.05) { s.step(0.05, people); if (S.shakeOf(s.of(1))) shook++; least = Math.min(least, s.of(1).load); } assert.ok(shook > 5 && shook < 20, `搖 ${shook}`); assert.ok(least <= 2);
    const w = still(S, 30.5); let was = w.s.of(1).load; for (let t = 0; t < 8; t += 0.05) { w.people[0].x += 1.5 * 0.05; w.s.step(0.05, w.people); const { load } = w.s.of(1); assert.ok(was - load <= 1, '一片一片掉'); was = load; } assert.equal(was, 0); w.s.step(0.05, []); assert.equal(w.s.of(1), null);
  },
  kick({ S }) { // 衝過去才踢得起來；往前飛；旁邊前面的人沾到、後面的不會；沒人在就重新積起來
    const run = speed => { const s = S.createDrift({ kind: 'leaves', piles: [{ x: 10, y: 10 }] }), me = { id: 1, x: 6, z: 10.5 }, people = [me, { id: 2, x: 12, z: 10.8 }, { id: 3, x: 8.6, z: 12 }]; for (let t = 0; t < 1e3 && me.x < 14; t += 0.02) { me.x += speed * 0.02; s.step(0.02, people); } return { s, people }; };
    assert.equal(run(1.2).s.heaps[0].full, 1, '慢慢走不會踢散'); const { s, people } = run(5), h = s.heaps[0]; assert.ok(h.full < 0.2 && h.dx > 0.95 && h.age < 1.5); assert.ok(s.of(2).load >= 3, '踢到旁邊的人身上'); assert.ok(s.of(3).load < 3); for (let t = 0; t < 40; t += 0.1) s.step(0.1, people); assert.equal(h.full, 1);
    const jump = S.createDrift({ kind: 'leaves', piles: [{ x: 10, y: 10 }] }); jump.step(0.05, [{ id: 1, x: 90, z: 90 }]); jump.step(0.05, [{ id: 1, x: 10.5, z: 10.5 }]); jump.step(0.05, [{ id: 1, x: 10.5, z: 10.5 }]); assert.equal(jump.heaps[0].full, 1, '傳送不算衝');
  },
  trail({ S }) { const s = S.createDrift({ kind: 'petals' }), men = Array.from({ length: 24 }, (_, i) => ({ id: i, x: i * 3, z: 0 })); for (let t = 0; t < 60; t += 0.05) { for (const m of men) m.z += 0.15; s.step(0.05, men); assert.ok(s.trail.length <= 32, '有上限'); assert.equal(new Set(s.trail.map(q => q.slot)).size, s.trail.length, '每一步各佔一格'); } assert.equal(s.trail.at(-1).age < 0.3, true, '留最新的'); for (let t = 0; t < 30; t += 0.1) s.step(0.1, men); assert.equal(s.trail.length, 0, '過一陣子又蓋滿'); },
};
for (const [name, check] of Object.entries(CHECKS)) test(name, () => check({ S: drift }));

test('改壞任何一條都會變紅', async () => {
  const src = readFileSync(join(DASH, 'odin-weather-drift.mjs'), 'utf8'), dir = mkdtempSync(join(tmpdir(), 'drift-')); copyFileSync(join(DASH, 'odin-gfx-sky.mjs'), join(dir, 'odin-gfx-sky.mjs'));
  const BREAK = [
    ['bigs', 'bigs: freeze([3, 4])', 'bigs: freeze([3, 6])'], ['bigs', "hash32('drift', ...k)", "hash32('drift', ...k.slice(1))"], ['envelope', 'big: 5000', 'big: 3000'], ['envelope', 'ease(e / 700) * ', ''], ['wind', 'calm: 1 / 3', 'calm: 1'], ['wind', 'slide: freeze([4, 8])', 'slide: freeze([1, 8])'], ['wind', '(k + done)', '(k + u)'], ['wind', 'past.sum += push(past.k++)', 'past.sum = push(past.k++)'], ['wind', 'past.id !== event.id || ', ''],
    ['piles', '>= 4)) out.push(p)', '>= 1)) out.push(p)'], ['piles', '...tries.filter(q => q.wall), ...tries.filter(q => !q.wall)', '...tries.filter(q => !q.wall), ...tries.filter(q => q.wall)'], ['load', 'fill: 2.5', 'fill: 5'], ['load', 'm.shake = 0; shed(m, 2)', ''], ['load', 'm.load - 1 < 0 ? 0 : m.load - 1', '0'], ['load', 'men.delete(id)', 'void id'],
    ['kick', 'run: 2,', 'run: 0.5,'], ['kick', ' && ax * h.dx + az * h.dz > -0.3', ''], ['kick', 'jump || !dt ? 0 : (p.x - m.x) / dt', '(p.x - m.x) / dt'], ['kick', 'h.full + dt / DRIFT.regrow', 'h.full'], ['trail', 'if (trail.length > DRIFT.trail) trail.shift();', ''], ['trail', 'while (trail[0]?.age > DRIFT.fade) trail.shift();', ''],
  ];
  try { for (const [i, [name, from, to]] of BREAK.entries()) { assert.equal(src.split(from).length, 2, `改壞的地方找不到或不只一處：${from}`); const file = join(dir, `m${i}.mjs`); writeFileSync(file, src.replace(from, to)); const S = await import(pathToFileURL(file).href); assert.throws(() => CHECKS[name]({ S }), undefined, `${name} 沒抓到：${from}`); } } finally { rmSync(dir, { recursive: true, force: true }); }
});
