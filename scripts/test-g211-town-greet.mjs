// G8L-211 NPC 主動打招呼（odin-town-greet.mjs）：假時鐘、假的城，照規格一條一條走
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import LINES from '../ops/ro-stack/dashboard/odin-greet-lines.mjs';
import { FACES, GREET, createGreeter } from '../ops/ro-stack/dashboard/odin-town-greet.mjs';
import { mountGreetBar } from '../ops/ro-stack/dashboard/odin-greet-bar.mjs';
import { lookPixels, lookTone } from '../ops/ro-stack/dashboard/odin-look-picture.mjs';
import { emotionById } from '../ops/ro-stack/dashboard/emotion-contract.mjs';

const FRAME = 50;
function stage({ allowed = true, npcs = [[19009, 108, 100]], wall = () => false, others = () => [], roll, today } = {}) {
  let t = 0, seed = 7; const log = [], w = { hero: [100, 100], allowed, open: false, t: () => t, log, seats: { x: npcs[0]?.[1], y: npcs[0]?.[2], d: 0 }, asks: 0 };
  const actors = npcs.map(([id, x, y]) => ({ p: { c: { id } }, x, y, guest: null }));
  const g = createGreeter({ lines: LINES, today, allowed: () => (w.asks++, w.allowed), bar: { open: () => { w.open = true; log.push(['open', t]); }, close: () => { w.open = false; } }, walkable: (x, y) => !wall(x, y), now: () => t, roll: roll ?? (() => (seed = seed * 16807 % 2147483647) / 2147483647),
    people: r => actors.map(q => ({ q, x: q.x, y: q.y, d: Math.max(Math.abs(q.x - w.hero[0]), Math.abs(q.y - w.hero[1])) })).filter(p => p.d <= r), busy: after => others(t + after), next: (q, after) => ({ x: q.x, y: q.y, d: 4, t: after + 9000 }), hero: () => w.hero,
    emo: (q, id) => log.push(['emo', t, id]), say: (q, text) => log.push(['say', t, text]), show: () => log.push(['show', t]) });
  const run = (ms, each) => { for (const end = t + ms; t < end; t += FRAME) { g.frame(); const q = actors.find(v => v.guest), p = q ? { ...g.pose(q.guest, {}), id: q.p.c.id } : null; w.pos = p; each?.(p, t); } };
  const until = (name, most = 400000) => { for (const end = t + most; t < end && g.diagnostics().name !== name;) run(FRAME); assert.equal(g.diagnostics().name, name); };
  g.enter(); return Object.assign(w, { g, run, until, actors });
}
const far = (p, h) => Math.max(Math.abs(p.x - h[0]), Math.abs(p.y - h[1]));

void test('★進城 30～60 秒來一位：跑到前 2 格、面向玩家、冒表情加一句話，互動列打開；路上不瞬移、跑步不滑步', () => {
  const s = stage(); let last = null, moved = 0; s.run(29000); assert.equal(s.asks, 0); assert.equal(s.pos, null); // 沒輪到＝只比時間
  for (let k = 0; k < 40000 / FRAME && !s.open; k++) s.run(FRAME, p => { if (p && last) { const d = Math.hypot(p.x - last.x, p.y - last.y); assert.ok(d <= FRAME / GREET.run + 0.01); moved += d; if (p.go) assert.ok(Math.abs(p.s - moved) < 0.3); } last = p && { ...p }; });
  assert.ok(s.open && s.t() <= 66000); assert.equal(far(s.pos, s.hero), GREET.stop); assert.equal(s.pos.d, 2); // 他在東邊，臉朝西
  assert.deepEqual(s.log.map(v => v[0]), ['emo', 'say', 'open']); assert.ok(LINES[19009].hi.includes(s.log[1][2]));
});
void test('今天的見聞：招呼、沒理他、第一次的反應用今天寫的；少哪一句就用固定的', () => {
  const day = { hi: '今天的招呼', bye: '今天的道別', re: ['今天的謝謝', null, null, null, null] }, words = s => s.log.filter(v => v[0] === 'say').map(v => v[2]), roll = () => 0.3;
  const s = stage({ today: id => (id === 19009 ? day : null), roll }); s.until('wait'); assert.deepEqual(words(s), ['今天的招呼']); s.g.answer(0); s.run(1000); assert.equal(words(s)[1], '今天的謝謝');
  const r = stage({ today: () => day, roll }); for (let n = 0; n < 2; n++) { r.until('wait'); r.g.answer(0); r.run(1000); r.until('home'); r.run(30000); r.g.enter(); r.g.forget(); } assert.equal(words(r).filter(v => v === '今天的謝謝').length, 1); // 同一句反應不講兩次
  const t = stage({ today: () => day, roll }); t.until('wait'); t.g.answer(1); t.run(1000); assert.ok(LINES[19009].re[1].some(r => r[2] === words(t)[1])); const u = stage({ today: () => day, roll }); u.until('wait'); u.run(GREET.wait + 1000); assert.equal(words(u)[1], '今天的道別');
});
void test('★五種表情都有各自的回應：約 0.6 秒後才反應；同一種連按兩次，反應不一樣；演完走回自己的位子才交還', () => {
  for (let k = 0; k < 5; k++) {
    const got = []; const s = stage(); for (let n = 0; n < 2; n++) {
      s.until('wait'); const t0 = s.t(), from = s.log.length; assert.equal(s.g.answer(k), true); assert.equal(s.open, false); s.run(500); assert.equal(s.log.length, from); s.run(300); assert.ok(s.log.length >= from + 2 && s.log[from][1] - t0 >= 600);
      got.push(JSON.stringify(s.log.slice(from).map(v => v[2]))); let most = 0, low = 99; s.run(2400, p => { most = Math.max(most, far(p, s.hero)); low = Math.min(low, p.hop); }); if (k === 4) assert.ok(most >= 5, '生氣要逃遠'); if (k === 3) assert.ok(most >= 2.9 && most <= 4, `嚇一跳退一步 ${most}`);
      s.until('home'); const q = s.actors[0]; s.run(30000, p => { if (p) q.end = [p.x, p.y]; }); assert.equal(q.guest, null); assert.deepEqual(q.end, [q.x, q.y]); s.g.enter(); s.g.forget(); // forget：測試用，准同一位再來
    }
    assert.notEqual(got[0], got[1]);
  }
});
void test('★沒理他：13 秒後「…」走掉；下次隔兩倍；連續兩次沒理，這次進城不再來；換一次進城又會來', () => {
  const s = stage({ npcs: [[19009, 108, 100], [19005, 92, 100]] }); s.until('wait'); const t0 = s.t(); s.until('bye'); assert.ok(s.t() - t0 >= 12000 && s.t() - t0 <= 15000); assert.equal(s.open, false); assert.equal(s.log.at(-2)[2], 9);
  const first = s.t(), who = s.pos.id; s.until('wait', 600000); assert.ok(s.t() - first >= GREET.every[0] * 2); assert.notEqual(s.pos.id, who); s.g.dismiss(); assert.equal(s.g.diagnostics().name, 'bye'); s.run(3600000); assert.equal(s.g.diagnostics().asked, 2); s.g.enter(); s.until('wait');
});
void test('回了他就照平常的間隔 2～4 分鐘；同一位不會連續來兩次', () => {
  const s = stage({ npcs: [[19009, 108, 100], [19005, 92, 100]] }); let was = null; for (let n = 0; n < 4; n++) { s.until('wait', 300000); assert.notEqual(s.pos.id, was); was = s.pos.id; const t = s.t(); s.g.answer(1); const due = s.g.diagnostics().due - t; assert.ok(due >= 120000 && due <= 240000); }
});
void test('不該來的時候不來：眼睛關了／開著頁面、一直在跑、附近沒人、走不到、手機吃力；來的途中開了頁面就轉身回去', () => {
  const a = stage({ allowed: false }); a.run(300000); assert.equal(a.g.diagnostics().asked, 0);
  const b = stage(); b.run(200000, () => { b.hero = [100 + b.t() / 250 % 40, 100]; }); assert.equal(b.g.diagnostics().asked, 0);
  const c = stage({ npcs: [[19009, 130, 100]] }); c.run(100000); assert.equal(c.pos, null); assert.ok(c.g.diagnostics().asked > 3);
  const d = stage({ wall: x => x === 104 }); d.run(100000); assert.equal(d.pos, null);
  const e = stage(); e.until('come'); e.allowed = false; e.run(FRAME * 2); assert.equal(e.g.diagnostics().name, 'home'); assert.equal(e.open, false);
});
void test('★玩家走開就算沒理；他跑來時玩家換地方，他跟著改路，追兩次追不到就算了', () => {
  const a = stage(); a.until('wait'); a.hero = [100, 109]; a.run(FRAME * 2); assert.equal(a.g.diagnostics().name, 'wait'); a.hero = [100, 112]; a.run(FRAME * 2); assert.equal(a.g.diagnostics().name, 'bye');
  const b = stage(); b.until('come'); b.hero = [100, 103]; b.until('wait'); assert.equal(far(b.pos, b.hero), GREET.stop);
  const c = stage({ npcs: [[19009, 112, 100]] }); c.until('come'); for (let k = 0; k < 4 && c.g.diagnostics().name === 'come'; k++) { c.hero = [100 - k * 3, 100]; c.run(150); } assert.equal(c.g.diagnostics().name, 'home');
});
void test('★不穿過別人、不踩到玩家；停下來的那一格，等的時候不會有人走過', () => {
  const crowd = t => [[104, 100], [102, 98 + (t / 400) % 5], [103, 101]], s = stage({ others: crowd }); // 正前方站著一位、另一位在玩家旁邊來回走
  s.until('come'); let n = 0; for (const end = s.t() + 14000; s.t() < end;) s.run(FRAME, (p, t) => { if (!p) return; n++; for (const o of crowd(t)) assert.ok(Math.max(Math.abs(o[0] - p.x), Math.abs(o[1] - p.y)) >= 0.45, `碰到 ${o.join()} 他在 ${p.x},${p.y}`); assert.ok(far(p, s.hero) >= 0.99); }); assert.ok(n > 200);
});
void test('★聊天時可以一直續：開著頁面、點旁邊都不走；說可以走了就回去、不算沒理他；玩家走開約 10 格算沒理；有人要走過來會讓開', () => {
  const a = stage(); assert.equal(a.g.hold(60000), false); a.until('wait'); for (let k = 0; k < 6; k++) { assert.equal(a.g.hold(15000), true); a.run(10000); } a.allowed = false; a.g.dismiss(); a.run(4000); assert.equal(a.g.diagnostics().name, 'wait'); assert.equal(a.pos.d, 2);
  a.g.hold(0); a.run(FRAME); assert.notEqual(a.g.diagnostics().name, 'wait'); assert.equal(a.open, false); assert.equal(a.g.diagnostics().ignored, 0); a.allowed = true; a.run(40000); assert.equal(a.actors[0].guest, null);
  const b = stage(); b.until('wait'); b.g.hold(60000); b.hero = [100, 112]; b.run(FRAME * 2); assert.notEqual(b.g.diagnostics().name, 'wait'); assert.equal(b.g.diagnostics().ignored, 1);
  let from = Infinity; const pass = t => [[102, 100 + (t - from) / 400 || 999]], c = stage({ others: pass }); c.until('wait'); from = c.t() + 26000; c.g.hold(60000); let near = 99, most = 0; const at = [c.pos.x, c.pos.y];
  c.run(40000, (p, t) => { for (const o of pass(t)) near = Math.min(near, Math.max(Math.abs(o[0] - p.x), Math.abs(o[1] - p.y))); most = Math.max(most, Math.hypot(p.x - at[0], p.y - at[1])); }); assert.ok(near >= 0.45, `被穿過 ${near}`); assert.ok(most >= 0.9 && far(c.pos, c.hero) <= 3); assert.equal(c.pos.d, Math.round(c.pos.d));
});
void test('離開這座城、他被收掉：馬上結束，互動列也收掉', () => {
  const a = stage(); a.until('wait'); a.g.leave(); assert.equal(a.open, false); assert.equal(a.actors[0].guest, null); a.run(600000); assert.equal(a.g.diagnostics().asked, 1);
  const b = stage(); b.until('wait'); b.g.drop(b.actors[0]); assert.equal(b.open, false); assert.equal(b.actors[0].guest, null);
});
void test('台詞：64 位、每句十幾字以內、每種表情兩種反應、表情編號都是 RO 有的', () => {
  assert.equal(Object.keys(LINES).length, 64); for (const id of FACES) assert.ok(emotionById(id));
  for (const [id, L] of Object.entries(LINES)) { assert.equal(L.re.length, 5); for (const text of [...L.hi, ...L.bye, ...L.re.flat().map(r => r[2])]) assert.ok(text.length > 0 && text.length <= 14, `${id} ${text}`); for (const pair of L.re) { assert.equal(pair.length, 2); assert.notDeepEqual(pair[0], pair[1]); for (const [face, act] of pair) assert.ok(emotionById(face) && ['show', 'hop', 'wave', 'spin', 'back', 'flee', 'still'].includes(act)); } }
});

test('各城的本地人：同款外觀站好幾位也各認各的（城:外觀:位置），台詞和名字到了那座城才抓、只抓一次；抓不到先當沒有，一分鐘後再試', async () => {
  const { townLines } = await import('../ops/ro-stack/dashboard/odin-greet-bar.mjs'); const asked = []; let t = 0, down = false;
  const find = townLines(async url => { asked.push(url); if (down) throw new Error('斷線'); return { 'geffen:101:111,48': { name: '甲' }, 'geffen:101:196,167': { name: '乙' } }; }, () => t), wait = () => new Promise(r => setTimeout(r, 0));
  assert.equal(find('geffen:101:111,48'), null); await wait(); assert.equal(find('geffen:101:111,48').name, '甲'); assert.equal(find('geffen:101:196,167').name, '乙'); assert.equal(find('geffen:97:1,1'), null); assert.deepEqual(asked, ['/ro/data/town-locals/geffen.json']);
  down = true; find('payon:98:1,1'); await wait(); find('payon:98:1,1'); assert.equal(asked.length, 2); t = 61000; down = false; find('payon:98:1,1'); assert.equal(asked.length, 3);
});

test('各城的本地人：每位的台詞和規格一致，人物表、舞台上的位置、台詞檔三邊對得上', () => {
  const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8')), people = read('../ops/ro-stack/npc-chat-locals.json');
  for (const map of new Set(people.map(p => p.town))) {
    const lines = read(`../public/ro/data/town-locals/${map}.json`), here = people.filter(p => p.town === map), spots = read(`../public/ro/data/town-life/${map}.json`).cast.filter(c => c.local).map(c => `${map}:${c.id}:${c.at}`);
    assert.deepEqual(Object.keys(lines).toSorted(), here.map(p => p.id).toSorted()); for (const p of here) { assert.ok(spots.includes(p.id), p.id); assert.equal(lines[p.id].name, p.name); }
    for (const L of Object.values(lines)) { assert.equal(L.re.length, 5); for (const text of [...L.hi, ...L.bye, ...L.re.flat().map(r => r[2])]) assert.ok(text.length > 0 && text.length <= 14, text); }
  }
});
void test('★本地人用「城:外觀:位置」認人：招呼開橫幅時給的是完整編號，和他自己的走路圖', () => {
  const id = 'geffen:101:111,48', L = LINES[19009], q = { p: { c: { id: 101 }, who: id }, guest: null }; let t = 0, got = null; const pic = {};
  const g = createGreeter({ lines: v => (v === id ? L : null), allowed: () => true, look: v => (v === q ? pic : null), bar: { open: (...a) => { got = a; }, close() {} }, walkable: () => true, now: () => t, roll: () => 0.4, people: () => [{ q, x: 108, y: 100, d: 8 }], busy: () => [], next: (v, after) => ({ x: 108, y: 100, d: 4, t: after + 9000 }), back: () => false, hero: () => [100, 100], emo() {}, say() {}, show() {} });
  g.enter(); for (; t < 100000 && !got; t += FRAME) { g.frame(); if (q.guest) g.pose(q.guest, {}); }
  assert.equal(got?.[0], id); assert.equal(got[2](), pic);
});
void test('★小人圖：照站姿的分層疊、左右翻面、第 0 色透明、四邊不留白；調色盤和點陣兩種存法結果一樣', () => {
  const palette = new Uint8Array(1024); palette.set([10, 20, 200, 255], 4); palette.set([0, 200, 0, 255], 8);
  const layer = (index, x, y, more) => ({ index, spr_type: 0, pos: [x, y], scale: [1, 1], is_mirror: 0, color: [1, 1, 1, 1], ...more }), act = { actions: [{ animations: [{ layers: [layer(0, 0, 0), layer(-1, 0, 0), layer(1, 0, -3, { is_mirror: 1 })] }] }] };
  const frames = [{ type: 0, width: 4, height: 4, data: Uint8Array.from([0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0]) }, { type: 0, width: 2, height: 2, data: Uint8Array.from([2, 0, 2, 0]) }], p = lookPixels({ frames, palette, rgba_index: 2, old_rgba_index: 2 }, act);
  assert.deepEqual([p.width, p.height], [2, 5]); const at = (x, y) => [...p.data.subarray((y * 2 + x) * 4, (y * 2 + x) * 4 + 4)];
  assert.deepEqual([at(0, 0), at(1, 0), at(1, 1), at(1, 2), at(0, 3), at(1, 4)], [[0, 0, 0, 0], [0, 200, 0, 255], [0, 200, 0, 255], [0, 0, 0, 0], [10, 20, 200, 255], [10, 20, 200, 255]]);
  const rgba = frames.map(f => ({ ...f, type: 1, data: Uint8Array.from([...f.data].flatMap(i => (i ? [...palette.subarray(i * 4, i * 4 + 4)] : [0, 0, 0, 0]))) })); assert.deepEqual(lookPixels({ frames: rgba, rgba_index: 0, old_rgba_index: 2 }, act), p);
  assert.equal(lookPixels({ frames, palette }, { actions: [] }), null); assert.match(lookTone({ data: new Uint8ClampedArray(Array(100).fill([230, 180, 150, 255]).flat()) }), /^#/); assert.match(lookTone({ data: new Uint8ClampedArray(Array(100).fill([20, 40, 200, 255]).flat()) }), /^hsl\(2/);
});
void test('★橫幅列：本地人有人像用人像、沒有才用自己的小人、能聊天；原本就有人像的照舊；圖不在手上只有按鈕', () => {
  const el = () => { const e = { kids: [], hidden: false, parentNode: null, setAttribute() {}, addEventListener() {}, classList: { add() {}, toggle() {} }, style: {}, append(...v) { for (const k of v) { if (k && typeof k === 'object') k.parentNode = e; e.kids.push(k); } }, contains: () => false }; return e; }, doc = { createElement: el, createTextNode: v => v, addEventListener() {}, removeEventListener() {} }, home = el(), calls = [], id = 'geffen:101:111,48';
  const card = { show(v) { calls.push(v); if (!v.who && v.id !== 19009) return false; el().append(v.actions); return true; }, close() {} }, chat = { about: () => '伊索蕾', list: () => [1] };
  const view = mountGreetBar({ attach() {}, allowed: () => true, send() {}, chat, card, layer: () => home, doc, sprites: () => Promise.reject(Error('沒圖')), locals: v => (v === id ? { name: '甲' } : null), stand: { get: () => null, look: key => looks[key] ?? null } }), looks = {};
  view.open(id, '嗨', () => ({ color: '#123456', url: 'data:x' })); assert.equal(calls[0].name, '甲'); assert.deepEqual(calls[0].who, { name: '甲', color: '#123456', faces: { calm: 'data:x' }, big: { calm: 'data:x' } }); const talk = calls[0].actions.kids.at(-1); assert.equal(talk.hidden, false);
  view.close(); view.open(19009, '嗨', () => assert.fail('有人像的不用小人')); assert.equal('who' in calls[1], false); view.close(); view.open(id, '嗨', () => null); assert.equal('who' in calls[2], false); assert.ok(home.kids.includes(calls[2].actions));
  const row = (name, more) => ({ name, color: '#654321', faces: { calm: `${name}.webp`, happy: `${name}-h.webp` }, big: { calm: `${name}-b.webp` }, ...more }), pick = faces => { view.close(); card.faces = faces; view.open(id, '嗨', () => ({ color: '#123456', url: 'data:x' })); return calls.at(-1).who; };
  assert.equal(pick({ 101: row('第 101 號人物') }).faces.calm, 'data:x'); looks[101] = row('同款'); assert.deepEqual(pick({}), { ...row('同款'), name: '甲' }); assert.deepEqual(pick({ 101: row('同款'), [id]: row('自己', { flip: true }) }), { ...row('自己', { flip: true }), name: '甲' }); // 先用自己的人像，沒有才用同外觀共用的（使用者 12/29）；名字永遠是他自己的
});
