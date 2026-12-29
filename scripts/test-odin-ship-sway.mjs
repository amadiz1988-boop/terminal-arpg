// 航程搖晃：不超過使用者怕暈的上限、大搖晃夠久才一次、沒有突跳、大家算出來一樣
import assert from 'node:assert/strict';
import test from 'node:test';
import { bump, setBumps, sway } from '../ops/ro-stack/dashboard/odin-ship-sway.mjs';
import { flight, TRAVEL } from '../ops/ro-stack/dashboard/odin-ship-motion.mjs';
import { flight as anyFlight } from '../ops/ro-stack/dashboard/odin-ship-motion.mjs';
import { GAME_EPOCH as T0 } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
for (const kind of ['air', 'ship']) for (let n = 0; n < 60; n++) if (bump(anyFlight(kind, n, T0), { storm: true })) throw Error('顛簸應該預設關著');
setBumps(true); // 顛簸、湧浪擱置中：算式照測

const E = Date.UTC(2026, 11, 29), N = 400, each = fn => { for (const kind of ['air', 'ship']) for (let n = 0; n < N; n++) fn(flight(kind, n, E), kind); };
test('機率：平常約四成、壞天氣約八成；離起降至少 90 秒、亂流搖 5～7 秒、長浪 12～14 秒、提醒在前', () => {
  for (const [storm, lo, hi] of [[false, .34, .46], [true, .74, .86]]) { let c = 0; each((f, kind) => { const b = bump(f, { storm }); if (!b) return; c++; assert.ok(b.from - b.warn === 3 && b.to - b.from >= (kind === 'air' ? 5 : 12) && b.to - b.from <= (kind === 'air' ? 7 : 14)); assert.ok(b.from >= 90 && TRAVEL[f.kind] - b.to >= 90); assert.deepEqual(b, bump(f, { storm })); assert.equal(b.jolts.length, kind === 'air' ? 3 : 0); assert.ok(b.jolts.every(j => j.at > b.from && j.at + j.dur < b.to + .5 && j.amp <= .016)); }); assert.ok(c / (2 * N) > lo && c / (2 * N) < hi, String(c / (2 * N))); }
});
test('幅度與平順', () => {
  let rest = 0, all = 0; for (const kind of ['air', 'ship']) for (let n = 0; n < 40; n++) { const f = flight(kind, n, E), b = bump(f), lim = kind === 'air' ? .3 : .6; let p = null;
    for (let s = -1; s < TRAVEL[kind] + 4; s += 1 / 30) { const q = sway(f, f.departAt + s * 1000), tilt = Math.max(Math.abs(q.roll), Math.abs(q.pitch)), big = b && s > b.from - .1 && s < b.to + .1, edge = s < 2.1 && s >= 0 || s > TRAVEL[kind] - .1;
      assert.ok(Math.abs(q.roll) <= 1.5 + 1e-9 && tilt <= (big ? (kind === 'air' ? 1.5 : 3) : edge ? .6 : lim) + 1e-9, `${f.id} ${s} ${tilt}`); assert.ok(Math.abs(q.heave) <= .3); if (!big && !edge) { all++; if (tilt < .03) rest++; }
      if (p) { assert.ok(Math.abs(q.roll - p.roll) < .35 && Math.abs(q.heave - p.heave) < .09, `${f.id} ${s}`); } p = q; } }
  assert.ok(rest / all > .15, String(rest / all));
});
test('打字三成、減少動態一半、關掉全零', () => { const f = flight('air', 1, E), t = f.departAt + 60000, a = sway(f, t), b = sway(f, t, { k: .3 }); assert.ok(Math.abs(b.roll - a.roll * .3) < 1e-9); assert.deepEqual(sway(f, t, { k: 0 }), { roll: 0, pitch: 0, heave: 0, big: 0 }); });
