#!/usr/bin/env node
// G8L-211 單一事件丟錯只跳過那一個、舞台繼續（odin-event-guard.mjs，odin-rbl-stage.mjs 接上）；真的壞掉照舊退出。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHuntDiary, normalizeHuntDiag, noteDiary, takeHuntDiary } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';
import { main } from './player-crash-report.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n'), GUARD = read('odin-event-guard.mjs'), STAGE = read('odin-rbl-stage.mjs'), ME = 10; let seq = 0;
const load = code => import(`data:text/javascript;base64,${Buffer.from(`${code}\n// ${++seq}`).toString('base64')}`), quiet = globalThis.console.warn; globalThis.console.warn = () => {};
// 一個舞台：broken(事件)＝原廠做到一半丟錯；人先進場才丟（最容易留下殘影的那種）
async function stage(code = GUARD) {
  const m = await load(code), here = new Set([ME]), notes = [], W = { here, notes, m, out: false, t: 1000, broken: () => false, seen: [], numbers: [] };
  const g = m.createEventGuard({ self: () => ME, forget: id => { if (!here.has(id)) throw Error('本來就沒有'); here.delete(id); }, note: x => notes.push(x), now: () => W.t });
  const legacy = e => { W.seen.push(e); if (e.e === 'in') here.add(e.id); const bad = W.broken(e); if (bad) throw new TypeError(bad); if (e.e === 'out') here.delete(e.id); if (e.e === 'skl' && here.has(e.t)) W.numbers.push(e.t); return e.e !== 'hp'; };
  W.feed = (e, run = legacy, whole = true) => { if (W.out) return false; try { return g.give(e, run, whole); } catch { W.out = true; return false; } }; W.counts = g.counts; return W; // out＝舞台退出（odin-rbl-stage.mjs fail）
}
const RULES = {
  async 平常(code) { const w = await stage(code); assert.equal(w.feed({ e: 'mv', id: 5 }), true); assert.equal(w.feed({ e: 'hp', id: 5 }), false, '回傳照原廠'); assert.deepEqual([w.counts(), w.notes, w.out], [{ skipped: 0, kinds: 0 }, [], false]); },
  async 跳過(code) {
    const w = await stage(code); w.broken = e => e.sk === 91 && "Cannot read properties of null\n(reading '0') <b>"; for (const id of [21, 22, 23]) w.feed({ e: 'in', id });
    for (let i = 0; i < 300; i++) { w.t += 40; assert.equal(w.feed({ e: 'skl', s: 21, t: 22, sk: 91 }), true, '收下了'); w.feed({ e: 'skl', s: 21, t: 23, sk: 19 }); } assert.equal(w.out, false, '同一招打一整群，不是舞台壞了'); assert.equal(w.numbers.length, 300, '別的技能照常'); assert.deepEqual([w.counts().skipped, w.notes.length], [300, 1], '同一種錯只記一筆');
    assert.equal(w.notes[0], "skl 91 Cannot read properties of null (reading '0') b "); const row = { kind: 'skip', t: 5, msg: w.notes[0], map: 'prt_fild08' }; assert.deepEqual(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [row] }).rows, [row], '伺服器的白名單收得下');
    const again = w.m.createEventGuard({ self: () => ME, note: x => w.notes.push(x), now: () => 0 }); again.give({ e: 'skl', s: 1, t: 2, sk: 91 }, () => { throw new TypeError("Cannot read properties of null\n(reading '0') <b>"); }); assert.equal(w.notes.length, 1, '關眼再開（同一次開頁）也不重複記');
  },
  async 不留殘影(code) {
    const w = await stage(code); w.broken = e => [31, 41, 51].includes(e.id) && 'x'; for (const e of ['in', 'unit', 'item']) { const id = { in: 31, unit: 41, item: 51 }[e]; w.here.add(id); w.feed({ e, id }); assert.ok(!w.here.has(id), `${e} 做到一半，人還掛在畫面上`); }
    w.broken = () => false; w.feed({ e: 'in', id: 32 }); w.broken = e => e.e === 'out' && 'x'; w.feed({ e: 'out', id: 32 }); assert.ok(!w.here.has(32), '離場丟錯，人還站在那裡'); w.feed({ e: 'out', id: 33 }); assert.equal(w.out, false, '本來就不在的，拿掉時丟錯也沒關係');
    w.broken = () => false; w.feed({ e: 'in', id: 34 }); w.feed({ e: 'in', id: 34 }, () => { throw Error('導演'); }, false); assert.ok(w.here.has(34), '導演看一眼丟錯，不能把人拿掉');
  },
  async 退出(code) {
    for (const e of ['in', 'out', 'mv', 'stop', 'slide']) { const w = await stage(code); w.broken = () => 'x'; w.feed({ e, id: ME }); assert.equal(w.out, true, `主角的 ${e} 丟錯要退出`); assert.equal(w.notes.length, 1, '退出前也記一筆'); }
    { const w = await stage(code); w.broken = () => 'x'; w.feed({ e: 'sc', id: ME, type: 339, on: 1 }); w.feed({ e: 'skl', s: ME, t: 5, sk: 91 }); assert.equal(w.out, false, '主角放的技能、身上的狀態丟錯，不用退出'); }
    { const w = await stage(code); w.broken = () => 'x'; const { most, withinMs } = w.m.GUARD; for (let i = 1; i < most; i++) { w.t += withinMs / most - 10; w.feed({ e: 'mv', id: 100 + i }); assert.equal(w.out, false, `第 ${i} 個就退出了`); } w.feed({ e: 'mv', id: 999 }); assert.equal(w.out, true, '大家都走不動了還不退出'); }
    { const w = await stage(code); w.broken = () => 'x'; const { most, withinMs } = w.m.GUARD; for (let i = 0; i < most * 5; i++) { w.t += withinMs / (most - 2); w.feed({ e: 'mv', id: 100 + i }); } assert.equal(w.out, false, '零星的，久久一個'); }
    { const w = await stage(code); w.broken = () => 'x'; for (let sk = 1; sk < 40; sk++) { w.t += 50; w.feed({ e: 'use', s: 1, t: 2, sk }); } assert.equal(w.out, true, '什麼技能都丟錯＝不是哪一招的洞'); }
  },
};
for (const [name, rule] of Object.entries(RULES)) void test({ 平常: '沒丟錯：照原廠的回傳，什麼都不記', 跳過: '一招有洞：只少那一招，同一種錯只記一筆', 不留殘影: '進場、離場做到一半：整個拿掉，不留殘影', 退出: '真的壞掉照舊退出：主角自己的進出場與位置、五秒內二十個' }[name], () => rule(GUARD));
void test('舞台接上了：伺服器的事件、排隊進場的、本地事件、導演都經過守衛；進圖不經過（丟錯照舊退出）', () => {
  for (const want of ['show = one => { if (gfx.bodies.take(one)) return true; const shown = packets.feed(one);', 'heroField.draw(one, show) : show(one); }, give = one => guard.give(one, draw);', 'guard.give(event, one => immersive.event(one, Renderer.tick), false)', 'out.map(give).some(Boolean)', '&& !queue && give(event), //', 'for (const event of gate.admit(now)) give(event);', "noteDiary('skip', { msg, map })", 'EntityManager.remove(id); EffectManager.remove(null, id, null);', 'enter(frame); return false; }', 'guard: guard.counts()']) assert.equal(STAGE.split(want).length, 2, want);
  assert.equal(STAGE.split('packets.feed').length, 2, '沒有別的地方繞過守衛');
});
void test('記下的那一筆：正常離開也送、有自己的位子（不會被水位擠掉）；中控 --skip 查得到，不混進當機報表', () => {
  const box = new Map(), storage = { getItem: k => box.get(k) ?? null, setItem: (k, v) => { box.set(k, String(v)); }, removeItem: k => { box.delete(k); } }, win = Object.assign(new EventTarget(), { document: Object.assign(new EventTarget(), { visibilityState: 'visible' }), performance: { now: () => 5000 } }), d = createHuntDiary({ storage, win });
  noteDiary('skip', { msg: 'skl 91 x', map: 'prt_fild08' }); for (let i = 0; i < 60; i++) d.note('tick', { up: i }); win.dispatchEvent(new Event('pagehide')); const sent = takeHuntDiary({ ...storage }); assert.equal(sent.unclean, false); const [row, ...more] = sent.rows; assert.deepEqual([row.kind, row.msg, row.map, more.length], ['skip', 'skl 91 x', 'prt_fild08', 0]);
  const dir = mkdtempSync(join(tmpdir(), 'skip-')), out = []; try { writeFileSync(join(dir, 'web-experience-telemetry-1.ndjson'), `${JSON.stringify({ ...sent, at: Date.now(), charId: 7, dev: { os: 'ios', browser: 'Safari', ver: 18 } })}
`); assert.equal(main(['--skip', '--days', '1', '--dir', dir], { print: l => out.push(l) }), 0); assert.equal(out.length, 1); assert.match(out[0], /角色 7 iOS Safari 18｜prt_fild08：跳過 skl 91 x$/); out.length = 0; main(['--days', '1', '--dir', dir], { print: l => out.push(l) }); assert.match(out[0], /沒有真人疑似當機/); } finally { rmSync(dir, { recursive: true, force: true }); }
});
void test('變異：每一條改壞都抓得到', async t => {
  for (const [rule, name, from, to] of [
    ['跳過', '丟錯就退出', 'recent.length >= GUARD.most) throw error;', 'true) throw error;'], ['跳過', '同一招每個都算', 'if (n === null || !recent.some(r => r[1] === kind)) ', ''], ['跳過', '每次都記', 'if (!told.has(text)) {', '{'], ['跳過', '記了伺服器不收的字', '.replace(/[<>\\s]+/g, \' \')', ''], ['不留殘影', '不拿掉', 'try { forget(event.id); }', 'try { /* */ }'], ['不留殘影', '離場丟錯不管', "HALF = new Set(['in', 'out',", "HALF = new Set(['in',"], ['不留殘影', '導演丟錯也拿掉人', 'if (whole && HALF', 'if (HALF'],
    ['退出', '主角走不動也撐著', 'if (event.id === self() && HERO.has(event.e)) throw error;', ''], ['退出', '主角的狀態丟錯就退出', ' && HERO.has(event.e)', ''], ['退出', '永遠不退出', 'if (recent.length >= GUARD.most) throw error;', ''], ['退出', '舊帳不清', 'recent = recent.filter(r => at - r[0] < GUARD.withinMs);', ''], ['退出', '所有技能算同一種', '`${event.e} ${n ?? \'\'}`.trim()', '`${event.e}`'], ['平常', '回傳不照原廠', 'return run(event);', 'run(event); return true;'],
  ]) { assert.equal(GUARD.split(from).length, 2, `變異的錨點不是剛好一次：${from}`); await assert.rejects(async () => RULES[rule](GUARD.replace(from, () => to)), e => { assert.equal(e.name, 'AssertionError', `${name}：${e.stack}`); t.diagnostic(`${name} → ${e.message.split(/\n/)[0].slice(0, 90)}`); return true; }, `沒抓到：${name}`); }
  globalThis.console.warn = quiet;
});
