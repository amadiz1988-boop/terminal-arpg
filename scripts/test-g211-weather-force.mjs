// G8L-211 自然力的接點：一件事只送一次、準時、不輪詢；重連再送同一個 id；開關關掉就取消。純函式、假時鐘。
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { eventsAt } from '../ops/ro-stack/dashboard/odin-weather-events.mjs';

const MIN = 60e3, FROM = Date.UTC(2026, 11, 29), DAY = 24 * 60 * MIN, FILE = new URL('../ops/ro-stack/weather-force.mjs', import.meta.url);
function rig({ createWeatherForce }) {
  const r = { ms: FROM, on: true, up: true, out: [], wakes: 0, at: null }; let fn = null;
  r.force = createWeatherForce({ now: () => r.ms, on: () => r.on, send: m => { if (r.up) r.out.push({ at: r.ms, ...m }); return r.up; }, setTimer: (f, wait) => { assert.ok(fn === null, '同時只有一個鬧鐘'); fn = f; r.at = r.ms + wait; return 1; }, clearTimer: () => { fn = null; r.at = null; } });
  r.run = until => { while (r.at !== null && r.at <= until) { r.ms = r.at; const f = fn; fn = null; r.at = null; r.wakes++; f(); } r.ms = until; };
  return r;
}
function rules(M) {
  const want = new Map(); for (let t = FROM; t < FROM + 3 * DAY; t += MIN) for (const e of eventsAt(t, 0).current) if (M.FORCES.includes(e.kind) && t >= e.phases.warn && t < e.phases.clear) want.set(e.id, e);
  const a = rig(M); a.force.refresh(); a.run(FROM + 3 * DAY - MIN); assert.ok(want.size > 5);
  assert.deepEqual(a.out.map(m => m.id).sort(), [...want.keys()].sort(), '每件剛好送一次、不該送的不送');
  for (const m of a.out) { const e = want.get(m.id); assert.equal(m.type, 'start'); assert.ok(m.at - Math.max(FROM, e.phases.warn) < 1000, '準時'); assert.deepEqual([m.kind, m.map, m.start, m.end, m.viewX, m.viewY], [e.kind, e.map, e.phases.warn, e.phases.clear, e.view.x, e.view.y]); }
  assert.ok(a.wakes <= a.out.length + 3 * 12 + 2, `三天只醒 ${a.wakes} 次`);
  // 斷線：沒寫出去的不算送過；重連只補還在進行的，同一個 id
  const e = [...want.values()].find(x => x.phases.warn > FROM + MIN), b = rig(M); b.ms = e.phases.warn + MIN; b.up = false; b.force.refresh(); assert.deepEqual(b.out, []); b.up = true; b.force.resend(); b.force.refresh(); assert.equal(b.out.filter(m => m.id === e.id).length, 1); b.force.resend(); assert.equal(b.out.filter(m => m.id === e.id).length, 2);
  // 開關關掉：取消正在進行的、不再醒；再開會重送
  b.on = false; b.force.refresh(); assert.deepEqual(b.out.at(-1).type, 'cancel'); assert.equal(b.at, null); const n = b.out.length; b.on = true; b.force.refresh(); assert.ok(b.out.length > n && b.out.at(-1).type === 'start');
  // 結束後重連不補送
  const c = rig(M); c.ms = e.phases.clear + 1; c.force.resend(); assert.ok(!c.out.some(m => m.id === e.id));
}
test('一件一次、準時、一個鬧鐘；斷線補送；關掉就取消', async () => rules(await import(FILE.href)));
test('變異：每一條都抓得到', async () => {
  const src = readFileSync(FILE, 'utf8').replaceAll('\r\n', '\n');
  for (const [from, to] of [[' && !sent.has(e.id)', ''], ['if (send({ type:', 'send({ type: 0 }); if (send({ type:'], ["send({ type: 'cancel', id: m.id })", 'void 0'], ['sent.clear(); wake();', 'wake();'], ['filter(t => t > ms)', 'filter(t => t > ms + 9e5)'], ['e => FORCES.includes(e.kind)', 'e => true']]) {
    assert.equal(src.split(from).length, 2, from); const f = new URL(`../ops/ro-stack/weather-force.mut-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`, import.meta.url); writeFileSync(f, src.replace(from, to));
    try { const m = await import(f.href); assert.throws(() => rules(m), undefined, `沒抓到：${from}`); } finally { rmSync(f, { force: true }); }
  }
});
