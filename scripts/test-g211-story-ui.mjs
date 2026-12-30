// G8L-211 劇情畫面：記號挑誰、推送怎麼併、問題怎麼排、關掉之後什麼都不剩。文本只用 fixtures 的假故事。
import assert from 'node:assert/strict'; import { faceOf, mountStory, pageOf, walkFace } from '../ops/ro-stack/dashboard/odin-story-ui.mjs';
import { test } from 'node:test'; import { readFileSync } from 'node:fs';
import { MARK, createStoryMarks, mergeMarks, pickMarks, poseSteps, standingMarks, tint } from '../ops/ro-stack/dashboard/odin-story-marks.mjs';
import { createStory } from '../ops/ro-stack/dashboard/odin-story.mjs';
import { askRows, openStoryTalk } from '../ops/ro-stack/dashboard/odin-story-talk.mjs';
import { mountGreetBar } from '../ops/ro-stack/dashboard/odin-greet-bar.mjs';
import { GUIDE, daysText, noLink, openStoryBook } from '../ops/ro-stack/dashboard/odin-story-book.mjs';
import { countGl } from './lib/frame-budget.mjs';
import { openStoryChoice, openStoryEnding } from '../ops/ro-stack/dashboard/odin-story-choice.mjs';

test('記號：走近才亮、走開一點不閃、主線先、有上限', () => {
  const P = [{ id: 'a', kind: 'side', x: 3, y: 0 }, { id: 'b', kind: 'main', x: 6, y: 0 }, { id: 'c', kind: 'main', x: 8, y: 0 }];
  assert.deepEqual(pickMarks(P, [0, 0]).map(p => p.id), ['b', 'a']);
  assert.deepEqual(pickMarks(P, [0, 0], new Set(['c'])).map(p => p.id), ['b', 'c', 'a'], '亮著的 9 格內不收');
  assert.deepEqual(pickMarks(P, [-2, 0], new Set(['c'])).map(p => p.id), ['a'], '超過就收；沒亮過的要 7 格內');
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

test('染色：黑色驚嘆號不動、泡泡照明暗換成金和天藍；停在開始淡掉的前一格', () => {
  const px = () => new Uint8ClampedArray([3, 4, 3, 255, 160, 150, 150, 255, 255, 255, 255, 255, 9, 9, 9, 0]), G = tint(px(), 'main'), B = tint(px(), 'side'), sum = (p, i) => p[i] + p[i + 1] + p[i + 2];
  for (const p of [G, B]) { assert.deepEqual([...p.slice(0, 4)], [3, 4, 3, 255]); assert.ok(sum(p, 4) < sum(p, 8) * 0.7, '邊緣比中間深'); } assert.ok(G[8] > G[10] + 100 && B[10] > B[8] + 80);
  const at = a => ({ layers: [{ color: [1, 1, 1, a] }] }); assert.equal(poseSteps([at(1), at(0.98), at(0.8), at(0)]), 2);
});
test('★記號全開：四個一次畫完、每格固定幾個指令、不配新緩衝；冒出來一次就停住；走遠淡掉後一個指令都不送', () => {
  let t = 0, me = [10, 10]; const all = Array.from({ length: 6 }, (_, i) => ({ GID: i + 1, _job: 53, position: [10 + i % 3, 10 + (i >> 1), 0], objecttype: 6, constructor: { TYPE_PC: 0 } })), seen = [], raw = new Proxy({ canvas: {}, drawingBufferWidth: 780, drawingBufferHeight: 1688, isContextLost: () => false, getProgramParameter: () => true, getUniformLocation: (_p, n) => n, uniform3fv: (_u, v) => seen.push(v[0]) }, { get: (o, k) => (k in o ? o[k] : /^[A-Z]/.test(String(k)) ? k : () => ({})) }), { gl: g, sum } = countGl(raw);
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -10, 0, -60, 1], P = [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0], on = Object.fromEntries(all.map(e => [`testmap:53:${e.position[0]},${e.position[1]}`, 'main'])); let art = null;
  const m = createStoryMarks({ EntityManager: { forEach: f => all.forEach(f), get: id => all[id - 1] }, Camera: { modelView: I, projection: P }, Session: { get Entity() { return { position: me }; } }, Altitude: {}, map: () => 'testmap', now: () => t, picture: () => art, warn: (_a, e) => { throw e; }, track: () => ({ unit: 0, tex2d: new Map([['TEXTURE0', 0]]), viewport: [0, 0, 1, 1], on: {}, mask: [1, 1, 1, 1], clear: [0, 0, 0, 0], scissor: [0, 0, 1, 1], blend: [1, 1, 1, 1] }) }); art = { width: 8, height: 2, data: new Uint8Array(64), steps: 20, delay: 50 };
  const frame = () => { t += 16; m.draw(g); }; m.set({ map: 'testmap', on }); frame(); return tick().then(() => { for (let i = 0; i < 90; i++) frame(); assert.deepEqual([seen[0], Math.max(...seen), seen.at(-1)], [0, 19, 19], '冒出來一次就停'); const was = { ...sum }, N = 100; for (let i = 0; i < N; i++) frame(); const per = Object.fromEntries(Object.keys(sum).map(k => [k, (sum[k] - was[k]) / N])); console.log('記號全開每格', JSON.stringify(per)); assert.equal(per.draws, 1); assert.equal(per.vertices, 16); assert.equal(per.buffers, 0); assert.equal(per.uploadBytes, 0);
    me = [90, 90]; for (let i = 0; i < 60; i++) frame(); const end = { ...sum }; for (let i = 0; i < 50; i++) frame(); assert.deepEqual({ ...sum }, end); });
});

test('會走動的人用「地圖:外觀:原位」當編號：離開原位，記號跟著他走；同一位只有一顆；不在走動就看原位', () => {
  const who = 'testmap:53:10,10', body = (GID, x, y) => ({ GID, _job: 53, position: [x, y, 0], objecttype: 6, constructor: { TYPE_PC: 0 } }), all = [body(1, 14, 12)]; let t = 0;
  const m = createStoryMarks({ EntityManager: { forEach: f => all.forEach(f), get: id => all.find(e => e.GID === id) }, Camera: {}, Session: { Entity: { position: [13, 12] } }, Altitude: {}, map: () => 'testmap', walker: id => (id === who ? 1 : null), now: () => t, picture: () => new Promise(() => {}) }), shown = () => { t += 1000; m.draw({}); return m.diagnostics().shown.map(s => s.id); };
  m.set({ map: 'testmap', on: { [who]: 'main' } }); assert.deepEqual(shown(), [who]); all[0].position = [10, 10, 0]; assert.deepEqual(shown(), [who], '剛好站在原位也只有一顆');
  all[0].position = [12, 12, 0]; const still = createStoryMarks({ EntityManager: { forEach: f => all.forEach(f), get: () => null }, Camera: {}, Session: { Entity: { position: [13, 12] } }, Altitude: {}, map: () => 'testmap', now: () => t, picture: () => new Promise(() => {}) });
  still.set({ map: 'testmap', on: { [who]: 'main' } }); still.draw({}); assert.deepEqual(still.diagnostics().shown, [], '沒在走動、那一格也沒人'); all[0].position = [10, 10, 0]; t += 1000; still.draw({}); assert.deepEqual(still.diagnostics().shown.map(s => s.id), [who]);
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
  assert.deepEqual(['9001', 'testmap:777:10,10', 'testmap:54:12,10'].map(id => r.story.marked(id)), ['9001', 'testmap:?:10,10', null].map(k => k !== null && Boolean(LOOK.marks.on[k])), '頭上有沒有記號');
  r.story.sync(true); assert.equal(r.sent.length, 2); r.go('testroom'); assert.equal(r.shown.at(-1), null, '換圖：記號先收'); assert.equal(r.story.find('9001'), null); assert.equal(r.sent.length, 3); r.go('elsewhere'); assert.equal(r.sent.length, 3);
});
test('開場那句的錄音：整份換、一部分改、null＝沒錄音；沒有劇情的人回 null', async () => {
  const r = rig({ reply: () => ({ ...LOOK, marks: { ...LOOK.marks, first: { 9001: '/a.ogg', 'testmap:?:10,10': '/b.ogg' } } }) }), of = () => ['9001', 'testmap:77:10,10', 'testmap:53:12,10', '5'].map(r.story.opener); assert.deepEqual(of(), [null, null, null, null]); r.story.allow({ towns: ['testmap'] }); await tick();
  assert.deepEqual(of(), [{ audioUrl: '/a.ogg' }, { audioUrl: '/b.ogg' }, {}, null]); r.push({ commandId: 'x', marks: { map: 'testmap', on: {}, first: { 9001: null, 'testmap:53:12,10': '/c.ogg' } } }); assert.deepEqual(of(), [{}, { audioUrl: '/b.ogg' }, { audioUrl: '/c.ogg' }, null]); r.push({ commandId: 'y', marks: { map: 'testmap', all: true, on: {} } }); assert.deepEqual(of(), [{}, {}, {}, null]);
});
test('進圖那一問被回忙：同一張圖不自動重試', async () => { const r = rig({ reply: () => ({ status: 'REJECTED', error: 'story_busy' }) }); r.story.allow({ towns: ['testmap', 'testroom'] }); await tick(); for (let i = 0; i < 20; i++) r.story.sync(); assert.equal(r.sent.length, 1); r.go('testroom'); assert.equal(r.sent.length, 2); });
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
test('手札的字', () => { assert.deepEqual([18, 1, 0, undefined, -1].map(daysText), ['離約期滿還有 18 天', '明天就期滿了', '就是今天', '', '']); assert.equal(GUIDE.town({ town: '測試村' }), '有人在等你，在測試村。'); assert.equal(GUIDE.person({ name: '阿匙' }), '去找阿匙。'); assert.equal(GUIDE.soon({}), '後續準備中'); });
test('關著零成本：劇情的檔都不在打包檔、也不在頁面直接載', () => {
  const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8'); for (const f of ['odin-rbl-bundle/odin-rbl-stage.js', 'index.html']) assert.ok(!/odin-story/.test(read(f).replace(/\/\/.*$/gm, '')), f); assert.doesNotMatch(read('odin-rbl-stage.mjs'), /import[^;]*odin-story/);
});

// 真的打招呼流程（odin-town-greet＋odin-greet-bar），只有舞台、人像、劇情窗是假的
async function town(run, { hero = [4, 4], mayTap = false, on = true, allowed = true, open } = {}) {
  const styles = globalThis.getComputedStyle; globalThis.getComputedStyle = () => ({ visibility: 'visible' });
  const el = () => ({ hidden: false, parentNode: null, style: {}, setAttribute() {}, addEventListener() {}, append() {}, contains: () => false, classList: { add() {}, remove() {}, toggle() {} } }), home = el();
  const w = { t: 0, hero, allowed, on, opened: [], closed: [], walks: [], shows: 0, said: [], g: null, who: 'testmap:53:10,10', q: { stand: true, p: { who: 'testmap:53:10,10', c: { id: 53 } }, guest: null, at: { d: 4 } } };
  w.view = mountGreetBar({ allowed: () => w.allowed, send() {}, doc: { createElement: el, createTextNode: v => v, addEventListener() {}, removeEventListener() {} }, layer: () => home, box: () => ({}), mayTap: () => mayTap, sprites: () => Promise.reject(Error('沒圖')), locals: () => null, stand: { get: () => null, enter() {}, look: () => null }, turn: () => 0,
    polite: { refused() {}, ignored() {}, may: () => true, calm: () => true, cling: () => null, cool() {}, mood: () => 0, thaw() {} }, card: { faces: {}, show() { w.shows++; return true; }, close() {} }, walk: (x, y) => { w.walks.push([x, y]); return true; },
    story: { on: () => w.on, find: id => (w.on && id === w.who ? 'testmap:?:10,10' : null), open: open ?? (async o => { w.opened.push(o); return { close(why) { w.closed.push(why); o.done(why); } }; }) },
    attach: m => { w.g = m({ ready: () => true, at: () => ({ q: w.q, x: 10, y: 10, d: 4 }), now: () => w.t, roll: () => 0, people: () => [], busy: () => [], hero: () => w.hero, walkable: () => true, next: () => null, emo() {}, say: (_q, text) => w.said.push(text), show() {} }); } });
  w.run = async ms => { for (const end = w.t + ms; w.t < end; w.t += 100) { w.g.frame(); await tick(); } }; w.g.enter('testmap');
  try { await run(w); } finally { globalThis.getComputedStyle = styles; }
}
test('點有劇情的人：直接開劇情小窗，不先打招呼；沒開自由聊天也點得到；走離 8 格就收', () => town(async w => {
  w.hero = [8, 8]; assert.ok(w.view.aim(1, 1)); assert.equal(w.view.tap(1, 1), true); await w.run(600); assert.deepEqual([w.opened.length, w.opened[0].key, w.opened[0].id, w.shows, w.said, w.walks], [1, 'testmap:?:10,10', w.who, 0, [], []]);
  w.hero = [17, 10]; await w.run(300); assert.deepEqual(w.closed, []); w.hero = [19, 10]; await w.run(300); assert.equal(w.closed.length, 1); assert.deepEqual(w.said, []);
}));
test('離太遠：先走到他旁邊才開口，只送一次；玩家改走別處、換去掛機就算了', () => town(async w => {
  w.hero = [25, 10]; assert.equal(w.view.tap(1, 1), true); await w.run(300); assert.deepEqual([w.walks.length, w.opened.length], [1, 0]); assert.ok(Math.max(Math.abs(w.walks[0][0] - 10), Math.abs(w.walks[0][1] - 10)) <= 3);
  w.hero = [14, 10]; await w.run(600); assert.deepEqual([w.walks.length, w.opened.length], [1, 1]); w.opened[0].done('x'); await w.run(3000);
  for (const quit of [() => { w.hero = [30, 10]; }, () => { w.hero = [14, 10]; w.allowed = false; }, () => { w.hero = [14, 10]; w.on = false; }]) { w.hero = [25, 10]; w.allowed = w.on = true; w.view.tap(1, 1); quit(); await w.run(100); w.hero = [14, 10]; w.allowed = w.on = true; await w.run(600); assert.equal(w.opened.length, 1); }
}));
test('掛機中（不能探索）、沒有劇情、功能關著：點不到，也不走過去', async () => {
  await town(async w => { w.hero = [8, 8]; w.view.tap(1, 1); await w.run(600); assert.deepEqual([w.opened.length, w.walks.length], [0, 0]); }, { allowed: false });
  await town(async w => { w.who = 'testmap:53:99,99'; assert.equal(w.view.aim(1, 1), null); assert.equal(w.view.tap(1, 1), false); w.who = 'testmap:53:10,10'; w.on = false; assert.equal(w.view.aim(1, 1), null); assert.equal(w.view.tap(1, 1), false); await w.run(600); assert.deepEqual([w.opened.length, w.walks.length], [0, 0]); });
});
test('換圖：小窗當下就收，問到一半才開的也收；伺服器回絕：人放開，下次還能點', async () => {
  await town(async w => { w.hero = [8, 8]; w.view.tap(1, 1); await w.run(600); w.g.leave(); w.g.enter('testroom'); await w.run(200); assert.equal(w.closed.length, 1); assert.equal(w.q.guest, null); });
  let give = null; await town(async w => { w.hero = [8, 8]; w.view.tap(1, 1); await w.run(600); w.g.leave(); w.g.enter('testroom'); await w.run(200); const gone = []; give({ close: why => gone.push(why) }); await tick(); assert.deepEqual(gone, ['away']); }, { open: () => new Promise(r => { give = r; }) });
  let n = 0; await town(async w => { w.hero = [8, 8]; w.view.tap(1, 1); await w.run(4000); assert.equal(n, 1); w.view.tap(1, 1); await w.run(600); assert.equal(n, 2); }, { open: async () => { n++; throw Object.assign(new Error('x'), { code: 'story_far' }); } });
});

// 夠用的假頁面：只有這幾個檔用到的那些
function page() {
  const make = tag => { const e = { tag, className: '', text: '', kids: [], on: {}, dataset: {}, attrs: {}, hidden: false, style: {}, parentNode: null, scrollTop: 0,
    get textContent() { return e.text || e.kids.map(k => k.textContent).join(''); }, set textContent(v) { e.text = v; e.kids = []; }, append(...v) { for (const k of v) { k.parentNode = e; e.kids.push(k); } }, replaceChildren(...v) { e.text = ''; e.kids = []; e.append(...v); }, remove() { if (e.parentNode) e.parentNode.kids = e.parentNode.kids.filter(k => k !== e); e.parentNode = null; },
    addEventListener(t, f) { e.on[t] = f; }, setAttribute(k, v) { e.attrs[k] = v; }, removeAttribute(k) { delete e.attrs[k]; }, focus() {}, click() { if (!e.disabled) return e.on.click?.({}); }, all: f => [...(f(e) ? [e] : []), ...e.kids.flatMap(k => k.all(f))],
    querySelectorAll: q => e.all(k => k !== e && (q === '.story-clue[data-id]' ? k.className === 'story-clue' && k.dataset.id : k.className.split(' ').includes(q.slice(1)))), querySelector: q => e.querySelectorAll(q)[0] ?? null }; return e; };
  const body = make('body'), key = text => body.all(e => e.tag === 'button' && !e.hidden && e.textContent === text)[0]; return { body, doc: { createElement: make, activeElement: null, body, addEventListener() {}, removeEventListener() {} }, key, press: async text => { const b = key(text); assert.ok(b, `找不到按鈕：${text}`); b.click(); await tick(); await tick(); } };
}
test('★關鍵選擇：剛跳出來、換到確定那一步都不收點擊；沒按確定不送；先不決定＝什麼都不送', async () => {
  const p = page(), sent = [], out = []; let t = 0; const win = { performance: { now: () => t } }, choice = { id: 'K1', text: '怎麼辦？', options: [{ id: 'a', label: '換湯匙' }, { id: 'b', label: '搬遠' }] }, open = pick => openStoryChoice({ choice, home: p.body, doc: p.doc, win, pick: async o => { sent.push(o); return pick?.(o) ?? { line: {} }; }, done: r => out.push(r) });
  open(); await p.press('換湯匙'); assert.ok(p.key('換湯匙'), '600 毫秒內不收'); t = 700; await p.press('換湯匙'); assert.deepEqual(sent, []); await p.press('就這樣決定'); assert.deepEqual(sent, [], '確定那一步也擋 600 毫秒'); t = 1400; await p.press('再想想'); t = 2100; await p.press('搬遠'); t = 2800; await p.press('就這樣決定'); assert.deepEqual([sent, out.length, p.body.kids.length], [['b'], 1, 0]);
  open(); t = 3500; await p.press('先不決定'); assert.deepEqual([sent.length, out.at(-1)], [1, null]);
  open(() => { throw Object.assign(new Error('x'), { code: 'story_chosen' }); }); t = 4200; await p.press('換湯匙'); t = 4900; await p.press('就這樣決定'); assert.deepEqual(out.at(-1), { refused: 'story_chosen' });
  let bad = true; open(() => { if (bad) throw Object.assign(new Error('x'), { code: 'story_unknown' }); }); t = 5600; await p.press('換湯匙'); t = 6300; await p.press('就這樣決定'); assert.equal(p.body.kids.length, 1, '沒接上：留著，可以再按'); bad = false; await p.press('就這樣決定'); assert.equal(p.body.kids.length, 0);
});
test('結局：只有按「繼續」才關', async () => { const p = page(); let t = 0, n = 0; openStoryEnding({ ending: { id: 'E1', name: '測試', text: '一\n二' }, home: p.body, doc: p.doc, win: { performance: { now: () => t } }, done: () => { n++; } }); await p.press('繼續'); assert.equal(n, 0); t = 9e5; assert.equal(p.body.kids.length, 1); await p.press('繼續'); assert.deepEqual([n, p.body.kids.length], [1, 0]); });
test('第一次的過場：他說完、按了才放；放完才輪到抉擇、結局或下一題；放的時候小窗被收掉，結局照樣給', async () => {
  const p = page(), seen = []; let t = 0, end = () => {}; const doc = { ...p.doc, createElement: tag => { const e = p.doc.createElement(tag); e.ownerDocument = doc; e.prepend = k => { e.kids.unshift(k); }; const q = e.querySelector; e.querySelector = v => (v === 'button' ? e.all(k => k.tag === v)[0] : q(v)); Object.defineProperty(e, 'childNodes', { get: () => e.kids }); return e; } };
  const win = { performance: { now: () => t }, matchMedia: () => ({ matches: true }), requestAnimationFrame: () => 0, cancelAnimationFrame() {} }, line = { id: 'q', text: '好。' }, film = { id: 'F01' }, asks = [{ id: 'q1', ask: '然後呢？' }];
  const talk = first => openStoryTalk({ npc: { id: 'T', name: '阿匙' }, first: { line, asks, ...first }, send: async () => ({}), card: { face() {}, expand: box => p.body.append(box) }, film: f => { seen.push(f.id); return new Promise(ok => { end = ok; }); }, doc, win }), wipe = () => { p.body.replaceChildren(); seen.length = 0; };
  let one = talk({ film }); assert.deepEqual([seen, p.key('然後呢？')], [[], undefined], '話還沒聽完就不放'); await p.press('聽下去'); await p.press('聽下去'); assert.deepEqual(seen, ['F01'], '連按只放一次'); end(); await tick(); await tick(); assert.ok(p.key('然後呢？')); one.close(); wipe();
  one = talk({ film, choice: { id: 'K1', text: '？', options: [{ id: 'a', label: '換湯匙' }] } }); await p.press('聽下去'); assert.equal(p.key('換湯匙'), undefined, '過場放完才選'); end(); await tick(); await tick(); assert.ok(p.key('換湯匙')); one.close(); wipe();
  one = talk({ film, ending: { id: 'E1', name: '測試', text: '一' } }); await p.press('聽下去'); one.close(); end(); await tick(); await tick(); assert.ok(p.key('繼續'), '結局不能因為小窗收了就不見'); wipe();
});
test('支線的抉擇不寫「這個決定會留下來」', () => { const notes = side => { const p = page(); openStoryChoice({ choice: { id: 'B1', side, text: '？', options: [{ id: 'a', label: '好' }] }, home: p.body, doc: p.doc, win: { performance: { now: () => 0 } }, pick: async () => ({}), done: () => {} }); return p.body.textContent.includes('這個決定會留下來'); }; assert.deepEqual([notes(true), notes(undefined)], [false, true]); });
test('★放在一起想：沒開就沒有這顆鈕；2～5 頁照點的順序送；上一輪的不能挑；合不起來留著挑的', async () => {
  const C = Array.from({ length: 7 }, (_, i) => ({ id: `C${i}`, name: `第${i}頁`, page: '…', ...(i === 6 && { old: true }) })), run = async solve => { const p = page(), sent = []; const b = openStoryBook({ home: p.body, doc: p.doc, solve: () => solve, send: async (op, body) => { if (op === 'book') return { chapter: 1, name: '章', clues: C, chapters: [], puzzles: [] }; sent.push(body.clues); if (sent.length === 1) throw Object.assign(new Error('x'), { code: 'story_no_link', less: 1 }); return { line: { text: '原來如此' }, gained: [{ id: 'C9', name: '新的' }], solved: { chapter: 1, done: true, daysLeft: 18 } }; } }); await tick(); return { p, b, sent, pick: i => b.page.querySelectorAll('.story-clue').at(i).click() }; };
  const off = await run(false); assert.equal(off.p.key('放在一起想想'), undefined); const r = await run(true); r.pick(0); assert.deepEqual(r.b.state().picks, []); await r.p.press('放在一起想想'); r.pick(2); r.p.key('想想看（1 頁）').click(); assert.deepEqual(r.sent, []); assert.equal(r.b.page.querySelectorAll('.story-clue').at(6).on.click, undefined);
  r.pick(0); await r.p.press('想想看（2 頁）'); assert.deepEqual([r.sent, r.b.state().picks, r.b.page.querySelector('.story-book-said').textContent], [[['C2', 'C0']], ['C2', 'C0'], '還少 1 頁']); for (const i of [1, 3, 4, 5]) r.pick(i); assert.equal(r.b.state().picks.length, 5); r.pick(1); await r.p.press('想想看（4 頁）'); assert.deepEqual(r.sent[1], ['C2', 'C0', 'C3', 'C4']); assert.equal(r.b.state().thinking, false); assert.match(r.b.page.querySelector('.story-found').textContent, /原來如此.*新的.*想通了.*18 天/); await r.p.press('看看新的一頁'); assert.equal(r.b.page.querySelector('.story-found'), null);
  assert.deepEqual([{ code: 'story_no_link', more: 2 }, { code: 'story_no_link' }, { code: 'story_busy' }].map(noLink), ['有 2 頁用不到', '這幾頁好像湊不起來', '先歇一下，等一會兒再想']);
});
test('放在一起想要伺服器開；差幾頁跟著回絕一起帶出來', async () => { const r = rig({ reply: b => (b.op === 'solve' ? { status: 'REJECTED', error: 'story_no_link', more: 1 } : LOOK) }); r.story.allow({ towns: ['testmap'] }); assert.equal(r.story.solve(), false); r.story.allow({ towns: ['testmap'], solve: true }); assert.equal(r.story.solve(), true); await assert.rejects(r.story.call('solve', { clues: ['C1', 'C2'] }), { code: 'story_no_link', more: 1 }); });
test('還沒有章名的章寫「第幾章」，不留空白', async () => { const p = page(), b = openStoryBook({ home: p.body, doc: p.doc, send: async () => ({ chapter: 2, chapters: [{ chapter: 1, name: '一' }, { chapter: 2 }], puzzles: [{ question: '？', solved: false }], clues: [] }) }); await tick(); /* 目錄上怎麼寫：test-g211-story-turn.mjs、test-g211-story-journal.mjs */ assert.match(b.page.querySelector('.story-title').textContent, /第 2 章/); });
test('★手札的入口：問完就在，不用等角色動；探索畫面還沒打開也先掛好；關掉就拿走', async () => {
  const p = page(), win = new EventTarget(), shelf = p.doc.createElement('div'), doors = () => shelf.querySelectorAll('.story-open').length; let home = null;
  const ui = mountStory({ map: () => 'testmap', layer: () => null, shelf: () => home, doc: p.doc, win, post: async b => { queueMicrotask(() => win.dispatchEvent(new CustomEvent('native:social', { detail: { story: { commandId: b.commandId, ...LOOK } } }))); } });
  home = shelf; ui.allow({ towns: ['testmap'] }); assert.equal(doors(), 0); await tick(); await tick(); assert.equal(doors(), 1, '沒有任何 native:state，按鈕也要在'); ui.allow(undefined); assert.equal(doors(), 0);
  home = null; ui.allow({ towns: ['testmap'] }); await tick(); await tick(); assert.equal(doors(), 0); home = shelf; ui.allow({ towns: ['testmap'] }); assert.equal(doors(), 1, '探索層晚一點才有：app.js 會再叫一次 allow');
});
test('翻開手札：輪到要放的過場在書頁外面，也要交到手札', () => { assert.deepEqual(pageOf({ op: 'book', book: { chapter: 1, films: [] }, film: { id: 'F01' } }), { chapter: 1, films: [], film: { id: 'F01' } }); assert.deepEqual(pageOf({ book: { chapter: 1 } }), { chapter: 1 }); });
test('沒有人像的人：有外觀編號才去拿走路小圖；認不得的編號不發請求，檔案沒有就算了', async t => {
  const asked = [], none = async url => { asked.push(url); return { ok: false, status: 404 }; }; for (const key of ['', null, 'testmap:?:1,1', '9001', 'testmap:99999999:1,1']) assert.equal(await walkFace(key, null, none), null, String(key)); assert.deepEqual(asked, []);
  const { window: was } = globalThis; globalThis.window = globalThis; t.after(() => { if (was === undefined) delete globalThis.window; else globalThis.window = was; }); await assert.rejects(walkFace('testmap:92:1,1', null, none), /404/); assert.equal(asked.length, 2); assert.ok(asked.every(u => /^\/ro\/client\/rbl\/data\/sprite\/npc\/[^/]+\.(?:spr|act)$/.test(u)), asked.join());
});
test('手札的人像：伺服器說是哪一張就用那張；沒說照編號、再照外觀找；找不到就沒有', () => { const F = { town: { 'testmap:53:10,10': { faces: { calm: 'own.webp' } } }, look: { 92: { faces: { calm: '92.webp' } } } }, url = n => `/ro/client/tw-face/${n}`; assert.deepEqual([faceOf(F, 'testmap:92:1,1', { from: '92' }), faceOf(F, '', { faces: { calm: 'x.webp' } }), faceOf(F, 'testmap:?:10,10'), faceOf(F, 'testmap:92:1,1'), faceOf(F, 'testmap:92:1,1', { from: '7' }), faceOf(F, 'testmap:7:1,1'), faceOf(F, 'testmap:?:1,1'), faceOf(null, '9001')], [url('92.webp'), url('x.webp'), url('own.webp'), url('92.webp'), url('92.webp'), null, null, null]); });
