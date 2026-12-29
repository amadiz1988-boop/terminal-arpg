// G8L-211 劇情畫面：記號挑誰、推送怎麼併、問題怎麼排、關掉之後什麼都不剩。文本只用 fixtures 的假故事。
import assert from 'node:assert/strict'; import { test } from 'node:test'; import { readFileSync } from 'node:fs';
import { MARK, mergeMarks, pickMarks, standingMarks, createStoryMarks } from '../ops/ro-stack/dashboard/odin-story-marks.mjs';
import { createStory } from '../ops/ro-stack/dashboard/odin-story.mjs';
import { askRows } from '../ops/ro-stack/dashboard/odin-story-talk.mjs';
import { GUIDE, daysText } from '../ops/ro-stack/dashboard/odin-story-book.mjs';

test('記號：走近才亮、走開一點不閃、主線先、有上限', () => {
  const P = [{ id: 'a', kind: 'side', x: 3, y: 0 }, { id: 'b', kind: 'main', x: 9, y: 0 }, { id: 'c', kind: 'main', x: 11, y: 0 }];
  assert.deepEqual(pickMarks(P, [0, 0]).map(p => p.id), ['b', 'a']);
  assert.deepEqual(pickMarks(P, [0, 0], new Set(['c'])).map(p => p.id), ['b', 'c', 'a'], '亮著的 12 格內不收');
  assert.deepEqual(pickMarks(P, [-3, 0], new Set(['c'])).map(p => p.id), ['a'], '超過就收；沒亮過的要 10 格內');
  assert.equal(pickMarks(Array.from({ length: 20 }, (_, k) => ({ id: String(k), kind: 'main', x: k / 9, y: 0 })), [0, 0]).length, MARK.most);
  assert.deepEqual(pickMarks([{ id: 'z', kind: 'other', x: 0, y: 0 }], [0, 0]), []);
});
test('記號的推送：整份換、一部分改、null 熄掉、別張圖的不混', () => {
  const a = mergeMarks(null, { map: 'testmap', all: true, on: { 9001: 'main', 'testmap:53:10,10': 'side' } });
  assert.deepEqual(mergeMarks(a, { map: 'testmap', on: { 9001: null } }).on, { 'testmap:53:10,10': 'side' });
  assert.deepEqual(mergeMarks(a, { map: 'testmap', all: true, on: {} }).on, {}); assert.deepEqual(mergeMarks(a, { map: 'other', on: { 5: 'main' } }).on, { 5: 'main' });
  const s = standingMarks({ map: 'testmap', on: { 'testmap:?:10,10': 'main', 'testmap:53:10,10': 'side', 'other:53:1,1': 'main', 9001: 'main' } }); assert.deepEqual([...s], [['10,10', [['?', 'testmap:?:10,10', 'main'], ['53', 'testmap:53:10,10', 'side']]]]);
});

const gl = () => { const calls = []; return { calls, canvas: { clientWidth: 100, width: 200 }, drawingBufferWidth: 200, drawingBufferHeight: 400, isContextLost: () => false }; };
test('沒有記號：每格不碰顯示卡、不看任何人', () => {
  let looked = 0; const m = createStoryMarks({ EntityManager: { forEach: () => { looked++; } }, Camera: {}, Session: {}, Altitude: {}, map: () => { looked++; return 'testmap'; }, picture: () => assert.fail('不該備圖') });
  const g = new Proxy({}, { get: () => assert.fail('不該碰顯示卡') }); for (let i = 0; i < 100; i++) m.draw(g); m.set({ map: 'testmap', on: {} }); m.draw(g); assert.equal(looked, 0);
});
test('換圖：上一張的記號當下就沒了，新的一張沒有自己的記號也不亮', () => {
  let map = 'testmap', t = 0; const e = { GID: 7, _job: 53, position: [10, 10, 0], objecttype: 6, constructor: { TYPE_PC: 0 } };
  const m = createStoryMarks({ EntityManager: { forEach: f => f(e), get: () => e }, Camera: {}, Session: { Entity: { position: [9, 9] } }, Altitude: {}, map: () => map, now: () => t, picture: async () => { throw new Error('沒有圖'); }, warn: () => {} });
  m.set({ map: 'testmap', on: { 'testmap:?:10,10': 'main' } }); m.draw(gl()); assert.deepEqual(m.diagnostics().shown.map(s => s.id), ['testmap:?:10,10']);
  map = 'testroom'; t = 16; m.draw(gl()); assert.deepEqual(m.diagnostics().shown, []);
});

function rig({ map = 'testmap', reply = () => null } = {}) {
  const win = new EventTarget(), sent = [], shown = []; let n = 0, off = 0, here = map;
  const story = createStory({ win, map: () => here, uuid: () => `id-${++n}`, marks: m => shown.push(m), off: () => { off++; }, rules: { wait: 40, note: 40 }, post: async b => { sent.push(b); const r = reply(b); if (r instanceof Error) throw r; if (r) push({ commandId: b.commandId, op: b.op, ...r }); } });
  const push = story_ => win.dispatchEvent(new CustomEvent('native:social', { detail: { story: story_ } }));
  return { story, sent, shown, push, go: m => { here = m; story.sync(); }, offs: () => off };
}
const LOOK = { status: 'CONFIRMED', people: ['9001', 'testmap:?:10,10', 'testmap:53:12,10'], marks: { map: 'testmap', all: true, on: { 9001: 'main' } } }, tick = () => new Promise(r => setTimeout(r, 1));
test('沒開的帳號：什麼都不送、什麼都不認', async () => { const r = rig({ reply: () => LOOK }); r.story.allow(undefined); r.story.sync(true); r.push(LOOK); await tick(); assert.deepEqual([r.sent, r.shown, r.story.find('9001'), r.story.on()], [[], [], null, false]); await assert.rejects(r.story.call('book'), { code: 'story_off' }); });
test('進圖問一次；同一張圖不再問，換圖、重連才問；不在名單的圖不問', async () => {
  const r = rig({ reply: b => (b.op === 'look' ? LOOK : null) }); r.story.allow({ towns: ['testmap', 'testroom'] }); await tick(); r.story.sync(); r.story.sync(); r.story.allow({ towns: ['testmap', 'testroom'] }); assert.equal(r.sent.length, 1);
  assert.equal(r.story.find(9001), '9001'); assert.equal(r.story.find('testmap:777:10,10'), 'testmap:?:10,10'); assert.equal(r.story.find('testmap:54:12,10'), null); assert.deepEqual(r.story.target('testmap:?:10,10'), { spot: 'testmap:?:10,10' }); assert.deepEqual(r.story.target('9001'), { cast: 9001 });
  r.story.sync(true); assert.equal(r.sent.length, 2); r.go('testroom'); assert.equal(r.shown.at(-1), null, '換圖：記號先收'); assert.equal(r.story.find('9001'), null); assert.equal(r.sent.length, 3); r.go('elsewhere'); assert.equal(r.sent.length, 3);
});
test('回絕、直接回錯、沒回音都不自動重問；別張圖的記號丟掉', async () => {
  const r = rig({ reply: b => (b.op === 'look' ? LOOK : b.op === 'ask' ? { status: 'REJECTED', error: 'story_locked' } : b.op === 'book' ? Object.assign(new Error('x'), { code: 'story_busy' }) : null) }); r.story.allow({ towns: ['testmap'] }); await tick();
  await assert.rejects(r.story.call('ask', { npc: 'TST-001', ask: 'q2' }), { code: 'story_locked' }); await assert.rejects(r.story.call('book'), { code: 'story_busy' }); await assert.rejects(r.story.call('guide', { step: 1 }), { code: 'story_unknown' }); assert.equal(r.sent.length, 4);
  const was = r.shown.length; r.push({ marks: { map: 'other', on: { 1: 'main' } } }); assert.equal(r.shown.length, was); r.push({ marks: { map: 'testmap', on: { 9001: null } } }); assert.deepEqual(r.shown.at(-1).on, {});
});
test('伺服器關掉：記號收掉、等回音的都結束，重新整理前不再送', async () => {
  const r = rig({ reply: b => (b.op === 'look' ? LOOK : null) }); r.story.allow({ towns: ['testmap'] }); await tick(); const p = r.story.call('ask', { npc: 'TST-001', ask: 'q2' }); r.push({ status: 'PUSHED', off: true }); await assert.rejects(p, { code: 'story_off' });
  assert.equal(r.shown.at(-1), null); assert.equal(r.offs(), 1); const n = r.sent.length; r.story.allow({ towns: ['testmap'] }); r.story.sync(true); assert.equal(r.sent.length, n); assert.equal(r.story.on(), false);
});
test('問題：第一次見不標新，線索帶來的排最上面，問過的沉到下面', () => {
  const A = [{ id: 'q1', ask: '一', asked: true }, { id: 'q2', ask: '二', asked: false }, { id: 'q3', ask: '三', asked: false }];
  assert.deepEqual(askRows(A, null).map(a => [a.id, a.fresh]), [['q2', false], ['q3', false], ['q1', false]]); assert.deepEqual(askRows(A, new Set(['q1', 'q2'])).map(a => [a.id, a.fresh]), [['q3', true], ['q2', false], ['q1', false]]);
});
test('手札的字', () => { assert.deepEqual([18, 1, 0, undefined, -1].map(daysText), ['離約期滿還有 18 天', '明天就期滿了', '就是今天', '', '']); assert.equal(GUIDE.town({ town: '測試村' }), '有人在等你，在測試村。'); assert.equal(GUIDE.person({ name: '阿匙' }), '去找阿匙。'); });
test('關著零成本：劇情的檔都不在打包檔、也不在頁面直接載', () => {
  const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8'); for (const f of ['odin-rbl-bundle/odin-rbl-stage.js', 'index.html']) assert.ok(!/odin-story/.test(read(f).replace(/\/\/.*$/gm, '')), f); assert.doesNotMatch(read('odin-rbl-stage.mjs'), /import[^;]*odin-story/);
});
