// G8L-211 自然力：同一拍被陣風推到的人，Native 併成一則 force（who 一人一列）。網頁攤回一人一則：移到落點、不留殘影、不拉回已經走開的人。
// 改壞對照：node scripts/test-g211-gust-list.mjs --mutations
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CORE = new URL('../ops/ro-stack/dashboard/rift-viewer/rift-core.js', import.meta.url);
const { createTimeline } = await import(process.env.GUST_CORE ?? CORE.href);

if (process.argv.includes('--mutations')) {
  const source = readFileSync(CORE, 'utf8'), copy = new URL('./rift-core.gust-mutant.js', CORE), self = fileURLToPath(import.meta.url);
  const rows = [
    ['攤開後不移', "[{ ...stop, e: 'slide' }, stop, force]", '[force]'], ['自己也等延遲', ' || (event.id === self && !frame.ev.includes(event))', ''], ['技能的滑動也不等', '&& !frame.ev.includes(event)', ''],
    ['已走開的也移', 'if (x === undefined) return [force];', ''], ['不攤開', 'frame.ev.some(event => event?.who) ? frame.ev.flatMap(spread) : frame.ev', 'frame.ev'],
    ['壞的列也收', ' || !event.who.every(row)', ''], ['空的也收', ' || !event.who.length', ''], ['推幾格不見', '{ ...told, id, cells }', '{ ...told, id }'],
  ];
  let alive = 0; const { NODE_TEST_CONTEXT: _nested, ...env } = process.env;
  try {
    for (const [name, from, to] of rows) {
      assert.equal(source.split(from).length, 2, `改壞目標要剛好一處：${name}`); writeFileSync(copy, source.replace(from, to));
      const r = spawnSync(process.execPath, ['--test', self], { env: { ...env, GUST_CORE: copy.href }, encoding: 'utf8' });
      const killed = r.status !== 0 && /not ok|✖/.test(r.stdout); if (!killed) alive++; console.log(killed ? '抓到' : '漏掉', name);
    }
  } finally { rmSync(copy, { force: true }); }
  console.log(`改壞 ${rows.length}，漏掉 ${alive}`); process.exit(alive ? 1 : 0);
}

const T = 1000, ME = 1, look = Array(12).fill(0);
const body = (id, x, y) => ({ e: 'in', at: T, id, kd: 'pc', cls: 0, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 1, src: 'sight', look });
const gust = (who, more = {}) => ({ e: 'force', at: T + 100, act: 'gust', fall: true, ms: 1500, ev: 'w1-0', who, ...more });
function scene(n, delayMs = 0) {
  const line = createTimeline({ delayMs }), seen = []; let ss = 0;
  const send = (ev, ts = T + 100) => line.ingest({ v: 1, t: 'sight', k: 'ev', cid: 7, epoch: 'e', ss: ++ss, ts, ev }, ts);
  assert.equal(line.ingest({ v: 1, t: 'sight', k: 'base', cid: 7, aid: 8, epoch: 'e', ss: 0, ts: T, map: 'g8lv_prt05', why: 'OPEN', self: body(ME, 100, 100) }, T), true);
  for (let id = 2; id <= n; id += 32) assert.equal(send(Array.from({ length: Math.min(32, n - id + 1) }, (_, i) => body(id + i, 100 + (id + i) % 14, 100)), T), true);
  line.view(T); line.listen(e => { if (e) seen.push(e); });
  return { line, send, seen, at: id => { const e = line.store.get(id); return e && [e.position[0], e.position[1]].map(Math.round); } };
}
const cell = id => [100 + id % 14, 101];

for (const n of [1, 40, 120, 300]) test(`${n} 人同時被推：每個人都在落點，畫面沒有整批重來`, () => {
  const s = scene(n), rows = Array.from({ length: n }, (_, i) => [i + 1, 1, ...cell(i + 1)]);
  for (let i = 0; i < n; i += 130) assert.equal(s.send([gust(rows.slice(i, i + 130))]), true); // Native 一則最多 3500 位元組
  const view = s.line.view(T + 200);
  assert.equal(view.blocked, false); assert.equal(view.lost, 0); assert.equal(view.diagnostics.rejected, 0); assert.equal(view.entities.length, n);
  for (let id = 1; id <= n; id++) assert.deepEqual(s.at(id), cell(id), `第 ${id} 位`);
  assert.deepEqual(s.seen.filter(e => e.e === 'force').sort((a, b) => a.id - b.id).map(e => [e.id, e.act, e.fall, e.ms, e.cells, e.ev]), rows.map(r => [r[0], 'gust', true, 1500, 1, 'w1-0']), '每人剛好一則給畫面演');
});
test('走到一半靠牆沖倒（推 0 格）：停在伺服器說的那格，不會繼續走', () => {
  const s = scene(3); s.send([{ e: 'mv', id: 3, at: T, fx: 103, fy: 100, tx: 103, ty: 110, t0: T }], T); s.send([gust([[3, 0, 103, 101]])]);
  s.line.view(T + 100); s.line.view(T + 1500); assert.deepEqual(s.at(3), [103, 101]);
});
test('自己那一組馬上演（滑、停、站不穩同一刻）；技能的衝刺照舊等播放延遲', () => {
  const s = scene(2, 300); s.line.view(T + 300); s.seen.length = 0; s.send([gust([[ME, 1, 100, 101], [2, 1, 102, 101]]), { e: 'slide', id: ME, x: 100, y: 101, at: T + 100 }]); s.line.view(T + 310);
  assert.deepEqual(s.seen.map(e => [e.e, e.id]), [['slide', ME], ['stop', ME], ['force', ME]]);
  s.line.view(T + 500); assert.deepEqual(s.seen.slice(3).map(e => [e.e, e.id]), [['slide', 2], ['stop', 2], ['force', 2], ['slide', ME]]);
});
test('沒有落點、已經自己走開的：不移，只告訴畫面', () => {
  const s = scene(3); s.send([{ e: 'mv', id: 3, at: T + 100, fx: 103, fy: 101, tx: 103, ty: 110, t0: T + 100, spd: 150 }, gust([[2, 0], [3, 1]])]);
  s.line.view(T + 100); assert.deepEqual(s.at(2), [102, 100]); s.line.view(T + 1300); assert.ok(s.at(3)[1] > 104, `還在走：${s.at(3).join(",")}`);
});
test('推的同時進出畫面：剛進來的在落點、走掉的不會變回來', () => {
  const s = scene(3); s.send([body(9, 107, 101), { e: 'out', id: 3, at: T + 100, why: 0 }, gust([[9, 1, 107, 101], [3, 1, 103, 101], [77, 1, 90, 90]])]);
  const v = s.line.view(T + 5000); assert.deepEqual(s.at(9), [107, 101]); assert.deepEqual(v.entities.map(e => e.id).sort(), [1, 2, 9]); assert.equal(v.diagnostics.rejected, 0);
});
test('自己：馬上到落點，之後推搖桿走開不會被晚到的訊息拉回去', () => {
  const s = scene(2, 300); s.send([gust([[ME, 2, 100, 102], [2, 2, 102, 102]])]); s.line.view(T + 110); assert.deepEqual(s.at(ME), [100, 102]);
  s.send([{ e: 'mv', id: ME, at: T + 200, fx: 100, fy: 102, tx: 100, ty: 112, t0: T + 200 }], T + 200);
  for (let t = 200; t <= 1400; t += 50) s.line.view(T + t); assert.ok(s.at(ME)[1] >= 108, `走到 ${s.at(ME).join(",")}`); assert.deepEqual(s.at(2), [102, 102]);
});
for (const [what, who] of [['空的', []], ['不是清單', 5], ['列太短', [[2]]], ['只有 x', [[2, 1, 5]]], ['不是整數', [[2, 1, 5.5, 6]]]]) test(`看不懂的清單（${String(what)}）：整則不收，等完整畫面`, () => {
  const s = scene(2); assert.equal(s.send([gust(who)]), false); assert.equal(s.line.blocked(), true);
});
test('舊頁面收到新格式：不會卡著錯的位置，會跟伺服器要一次完整畫面', async () => { // 舊頁面＝認得 force、不認得 who；和「看不懂的清單」走同一條路
  const { createOdinSightLink } = await import('../ops/ro-stack/dashboard/odin-sight-link.mjs'); let now = 0; const sent = [];
  mock.method(performance, 'now', () => now); mock.method(globalThis, 'fetch', async (_u, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 202, headers: { 'content-type': 'application/json' } }); });
  const link = createOdinSightLink({ charId: () => 7, viewerToken: () => 't', ready: () => true, closeView() {}, changed() {}, notify() {}, trace() {} });
  const push = f => link.frame({ v: 1, t: 'sight', cid: 7, epoch: 'e', ts: T + now, ...f }, now, JSON.stringify(f)), settle = () => new Promise(r => setImmediate(r));
  link.setWanted(true); link.state({ eye: { on: true }, map: 'prt_sewb2' }); push({ k: 'base', ss: 0, map: 'prt_sewb2', why: 'OPEN', self: body(ME, 1, 1) }); await settle(); sent.length = 0; now = 60000;
  assert.equal(push({ k: 'ev', ss: 1, ev: [{ ...gust([]), at: T + now }] }), false); push({ k: 'ev', ss: 2, ev: [] }); await settle();
  assert.deepEqual(sent.map(r => [r.action, r.on]), [['odin_eye', true]]); link.destroy(); mock.restoreAll();
});
