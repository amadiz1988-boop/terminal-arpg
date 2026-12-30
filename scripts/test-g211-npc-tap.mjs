// G8L-211 玩家主動找居民搭話（使用者 12/26）：點人、照行程回話、記得玩家怎麼對他、走回去；次數與花費統計
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createNpcChat, buildUser, restore, summary } from '../ops/ro-stack/npc-chat.mjs';
import { tapWords } from '../ops/ro-stack/dashboard/odin-greet-bar.mjs';
import LINES from '../ops/ro-stack/dashboard/odin-greet-lines.mjs';
import { MANNERS, createManners } from '../ops/ro-stack/dashboard/odin-manners.mjs';
import { createGreeter } from '../ops/ro-stack/dashboard/odin-town-greet.mjs';
import { bubble } from '../ops/ro-stack/dashboard/odin-town-life.mjs';
import { line } from './npc-chat-report.mjs';

// 假台詞：真的那一份是私有資料，隨語音包上線（deploy-211/npc-voice-release.mjs 逐句核對錄音）
const says = id => Object.fromEntries(Object.entries({ hi: 3, door: 2, gate: 1, shop: 2, friend: 2, meet: 2, chat: 2, free: 1, cold1: 1, cold2: 1, cold3: 1 }).map(([k, n]) => [k, Array.from({ length: n }, (_, i) => `${id}測試${k}第${i}句${['friend', 'chat'].includes(k) ? '{誰}' : ''}。`)]));
const WORDS = Object.fromEntries([19009, 19005, 19000, 19007].map(id => [id, says(id)])), IDS = [19009, 19005, 19000, 19007], FRAME = 50, tick = () => new Promise(r => setImmediate(r));
function town({ ids = IDS, spots = [[103, 100], [97, 100], [100, 108], [100, 92]], hint = null, tales = [] } = {}) {
  let t = 0, seed = 7; const w = { hero: [100, 100], allowed: true, open: null, log: [], paused: [], mind: { why: 'free' }, t: () => t, asked: 0 }, roll = () => (seed = seed * 16807 % 2147483647) / 2147483647, store = new Map();
  const actors = w.actors = ids.map((id, k) => ({ p: { c: { id } }, x: spots[k][0], y: spots[k][1], guest: null })), dist = q => Math.max(Math.abs(q.x - w.hero[0]), Math.abs(q.y - w.hero[1]));
  w.manners = createManners({ charId: () => 9, clock: () => Date.UTC(2026, 11, 26, 2) + t, store: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, lines: () => null, roll });
  const g = w.g = createGreeter({ lines: LINES, polite: w.manners, allowed: () => w.allowed, walkable: () => true, now: () => t, roll, words: async id => { w.asked++; return WORDS[id]; }, nameOf: () => '小明', mind: () => w.mind, pause: q => w.paused.push(q), foot: () => ({ x: 1, y: 1 }),
    at: (x, y) => { const q = actors[x]; if (!q) return null; const p = q.guest ? g.pose(q.guest, {}) : { x: q.x, y: q.y, d: 0 }; return { q, x: p.x, y: p.y, d: p.d }; },
    tale: id => (tales.includes(id) ? String(id) : null), bar: { tale: id => { w.open = { id, tale: true }; }, open: (id, text, look, from) => { w.open = { id, text, from }; }, close: () => { w.open = null; return false; }, shoo() {}, ...(hint && { hint, wantsHint: () => true }) },
    people: r => actors.map(q => ({ q, x: q.x, y: q.y, d: dist(q) })).filter(p => p.d <= r), busy: () => [], next: (q, after) => ({ x: q.x, y: q.y, d: 4, t: after + 9000 }), edge: () => [], toward: () => null, off() {}, hero: () => w.hero, emo: (q, id) => w.log.push(['emo', q.p.c.id, id]), say: (q, text) => w.log.push(['say', q.p.c.id, text]), show: () => true });
  w.run = async (ms, each) => { for (const end = t + ms; t < end; t += FRAME) { g.frame(); await tick(); each?.(actors.map(q => (q.guest ? g.pose(q.guest, {}) : { x: q.x, y: q.y }))); } }; w.said = () => w.log.filter(v => v[0] === 'say').map(v => v[2]); w.name = () => g.diagnostics().name; g.enter(); return w;
}

test('★點一下閒著的居民：停在原地、轉過來、說他自己的話、開橫幅；聊完走回去交還，不瞬移', async () => {
  const s = town(); assert.equal(s.g.tap(9, 0, {}), false); assert.equal(s.asked, 0); // 點空地：照舊走路，也不下載台詞
  assert.equal(s.g.tap(0, 0, {}), true); assert.equal(s.g.tap(0, 0, {}), true); await s.run(1200); assert.equal(s.name(), 'wait'); assert.equal(s.open.id, 19009); assert.deepEqual(s.open.from, { by: 'player' }); assert.ok(WORDS[19009].hi.includes(s.said()[0])); assert.equal(s.said().length, 1, '連點兩下只有一次');
  const p = s.g.pose(s.actors[0].guest, {}); assert.deepEqual([p.x, p.y, p.go, p.d], [103, 100, false, 2]); // 他在東邊，臉朝西
  assert.equal(s.g.hold(60000), true); await s.run(20000); assert.equal(s.name(), 'wait'); s.g.part('end', false); let was = null; await s.run(30000, L => { if (was) assert.ok(Math.hypot(L[0].x - was.x, L[0].y - was.y) < 0.6); was = L[0]; }); assert.equal(s.actors[0].guest, null); assert.equal(s.manners.calm(), true);
});
test('★有劇情的人：好幾位還在走回去時點他，照樣開劇情，不能沒反應', async () => {
  const ids = [19009, 19005, 19007, 19005, 19009, 19000], s = town({ ids, spots: [[103, 100], [97, 100], [100, 103], [100, 97], [103, 103], [97, 97]], tales: [19000] });
  for (let k = 0; k < 5; k++) { s.g.tap(k, 0, {}); await s.run(400); } assert.equal(s.g.diagnostics().going, 3); assert.equal(s.g.tap(5, 0, {}), true); await s.run(3000); assert.deepEqual(s.open, { id: 19000, tale: true });
});
test('離得遠的自己走過來；點他、又不聊了，不算拒絕他', async () => {
  const s = town(); s.g.tap(2, 0, {}); await s.run(1200); assert.equal(s.name(), 'come'); await s.run(5000); assert.equal(s.name(), 'wait'); const p = s.g.pose(s.actors[2].guest, {}); assert.ok(Math.max(Math.abs(p.x - 100), Math.abs(p.y - 100)) <= 3);
  s.g.dismiss(true); assert.equal(s.open, null); assert.equal(s.manners.mood(19000), 0); assert.equal(s.manners.may(19000), true); assert.equal(s.manners.calm(), true);
});
test('★沒空：停一下、照他真的在做的事說一句，不開橫幅、不進聊天；連點不重複；忙完再找他，他記得剛才', async () => {
  for (const why of ['door', 'gate', 'shop', 'friend', 'meet', 'chat']) {
    const s = town(); s.mind = { why, who: 1, name: why === 'friend' ? '阿土' : null }; for (let k = 0; k < 4; k++) assert.equal(s.g.tap(0, 0, {}), true); await s.run(200); assert.equal(s.said().length, 1); assert.equal(s.open, null); assert.equal(s.paused.length, 1); assert.equal(s.actors[0].guest, null);
    const said = s.said()[0], want = WORDS[19009][why].map(v => v.replaceAll('{誰}', why === 'friend' ? '阿土' : '小明')); assert.ok(want.includes(said), `${why}：${said}`);
    await s.run(3500); s.g.tap(0, 0, {}); await s.run(200); if (want.length > 1) assert.notEqual(s.said()[1], said); s.mind = { why: 'free' }; await s.run(4000); s.g.tap(0, 0, {}); await s.run(1200); assert.equal(s.open.text, WORDS[19009].free[0]);
  }
});
test('★點了就要馬上開口（使用者 12/30）：站得遠的先說再走過來、到了只開窗不重說；好幾位正在走回去時點別人也有回應', async () => {
  const s = town({ ids: [19009], spots: [[110, 100]] }); s.g.tap(0, 0, {}); await s.run(200); assert.equal(s.said().length, 1); assert.ok(WORDS[19009].hi.includes(s.said()[0])); assert.equal(s.open, null, '人還沒走到');
  for (let k = 0; k < 400 && s.name() !== 'wait'; k++) await s.run(FRAME); assert.equal(s.open.text, s.said()[0]); assert.equal(s.said().length, 1, '到了不重說');
  const ids = [19009, 19005, 19000, 19007, 19009, 19005], w = town({ ids, spots: [[103, 100], [97, 100], [100, 103], [100, 97], [103, 103], [97, 97]] }); for (let k = 0; k < ids.length; k++) { assert.equal(w.g.tap(k, 0, {}), true); await w.run(400); assert.equal(w.said().length, k + 1, `第 ${k + 1} 位沒出聲`); } assert.ok(w.g.diagnostics().going <= 3);
});
test('★之前拒絕過他：不理＜按叉＜罵人，語氣一級比一級冷；好好聊會好轉，遊戲一天後自己淡掉', async () => {
  for (const [n, act] of [[1, s => s.run(16000)], [2, s => s.g.dismiss(true)], [3, s => { s.g.hold(9000); s.g.part('mad', false); }]]) {
    const s = town({ ids: [19009], spots: [[108, 100]] }); for (let k = 0; k < 4000 && s.name() !== 'wait'; k++) await s.run(FRAME); assert.equal(s.name(), 'wait'); await act(s); await s.run(60000); assert.equal(s.manners.mood(19009), n); s.log.length = 0;
    s.g.tap(0, 0, {}); await s.run(5000); assert.equal(s.open.text, WORDS[19009][`cold${n}`][0]); assert.deepEqual(s.open.from, { by: 'player', cold: n }); s.g.hold(60000); s.g.part('end', false); assert.equal(s.manners.mood(19009), Math.max(0, n - 2)); await s.run(60000);
    if (n === 3) { s.g.tap(0, 0, {}); await s.run(5000); s.g.answer(0); assert.equal(s.manners.mood(19009), 0); assert.equal(s.manners.may(19009), true); }
  }
  const s = town(); s.manners.cool(1, 3); await s.run(FRAME); assert.equal(s.manners.mood(1), 3); let t = 0; const m = createManners({ charId: () => 1, clock: () => t, store: { getItem: () => null, setItem() {} }, lines: () => null, roll: () => 0 }); m.cool(1, 3); t = MANNERS.sour / 2; assert.equal(m.mood(1), 2); t = MANNERS.sour; assert.equal(m.mood(1), 0);
});
test('聊到一半改點別人：前一位自己走回去、後一位照樣能聊；最多三位同時走回去；離開這座城全部收掉', async () => {
  const s = town(); s.g.tap(0, 0, {}); await s.run(1200); s.g.tap(1, 0, {}); await s.run(1200); assert.equal(s.open.id, 19005); assert.equal(s.g.diagnostics().going, 1); await s.run(12000); assert.equal(s.actors[0].guest, null); assert.equal(s.actors[1].guest !== null, true);
  s.g.tap(0, 0, {}); await s.run(100); s.g.leave(); assert.ok(s.actors.every(q => q.guest === null)); assert.equal(s.g.diagnostics().going, 0);
});
test('不能點的時候（掛機、野外、開著頁面）就當沒點到；眼睛關了就收', async () => {
  const s = town(); s.allowed = false; assert.equal(s.g.tap(0, 0, {}), false); s.allowed = true; s.g.tap(0, 0, {}); await s.run(1200); s.allowed = false; await s.run(1200); assert.equal(s.open, null);
});
test('第一次的提示：進城六秒後、附近有閒著的人才亮，幾秒就收；點過人就不再提示；沒開功能時什麼都不做', async () => {
  const L = [], s = town({ hint: (at, done) => L.push(at ? 'on' : done ? 'done' : 'off') }); await s.run(5000); assert.equal(L.length, 0); await s.run(3000); assert.ok(L.includes('on')); await s.run(7000); assert.equal(L.at(-1), 'off'); s.g.leave(); s.g.enter(); await s.run(7500); s.g.tap(0, 0, {}); assert.equal(L.at(-1), 'done');
  let n = 0; const w = tapWords(undefined, async () => { n++; if (n === 1) throw Error('斷線'); return { 1: 'a' }; }); assert.equal(await w(1), null); assert.equal(await w(1), 'a'); assert.equal(await w(2), null); assert.equal(n, 2);
});
test('台詞檔：伺服器說哪一份就抓哪一份（和錄音同一批）；沒說就抓正式機留著的舊檔', async () => {
  const was = globalThis.fetch, asked = []; globalThis.fetch = async (...a) => { asked.push(a); return { ok: true, json: async () => ({ 1: 'a' }) }; };
  try { let url; const late = tapWords(() => url); url = '/ro/data/town-tap.x.json'; assert.equal(await late(1), 'a', '點的時候才問是哪一份'); await tapWords()(1); await tapWords(() => undefined)(1); } finally { globalThis.fetch = was; }
  assert.deepEqual(asked, [['/ro/data/town-tap.x.json', {}], ['/ro/data/town-tap.json', { cache: 'no-cache' }], ['/ro/data/town-tap.json', { cache: 'no-cache' }]]);
});

const RULES = { v: 1, female: 'F', male: 'M', moreFemale: 'f', moreMale: 'm', toneFemale: 'tf', toneMale: 'tm', swear: ['靠北'], bad: [], re: { crisis: '不想活', internal: '金鑰', ident: '是不是真人', math: '\\d\\+\\d', task: '寫程式', link: 'https?:', social: '加我', socialShort: '(^|\\s)ig:', domain: '[a-z]+\\.com' } };
const U = () => randomUUID(), REQ = { headers: {} };
async function server({ tap = true, roll = () => 0.5 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'npc-tap-')), sent = [], asked = []; writeFileSync(join(dir, 'config.json'), JSON.stringify({ enabled: true, ...(tap && { tap }) })); writeFileSync(join(dir, 'rules.json'), JSON.stringify(RULES));
  const people = JSON.parse(readFileSync(new URL('../ops/ro-stack/npc-chat-people.json', import.meta.url), 'utf8')); let now = Date.UTC(2026, 11, 26, 2);
  const chat = await createNpcChat({ dir, people, key: 'k', send: (a, d) => sent.push(d), now: () => now, roll, warn() {}, fetch: async (url, init) => { asked.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ choices: [{ message: { content: '{"reply":"今天風很舒服。","mood":"calm"}' } }], usage: { prompt_tokens: 3000, prompt_cache_hit_tokens: 2800, completion_tokens: 30 } }) }; } });
  const post = async (body, id = 7) => { const r = await chat.handle({ accountId: id, characterId: id }, REQ, { requestBody: async () => ({ commandId: U(), ...body }) }); await tick(); await tick(); await tick(); return r; };
  return { dir, sent, asked, chat, post, usage: async () => { await chat.saved(); return restore(JSON.parse(readFileSync(join(dir, 'usage.json'), 'utf8'))); }, done: async () => { await chat.saved(); rmSync(dir, { recursive: true, force: true }); } };
}
test('★玩家主動搭話不算每天 5 次、沒有上限；居民來找的照舊 5 次；一次一段；第 10 句後結束', async () => {
  const s = await server(); assert.equal(s.chat.capability().tap, true); for (let k = 0; k < 12; k++) { await s.post({ op: 'open', npc: 19009, by: 'player' }); assert.notEqual(s.sent.at(-1).end, true); }
  for (let k = 0; k < 6; k++) { await s.post({ op: 'open', npc: 19009 }); assert.equal(s.sent.at(-1).end === true, k === 5); }
  await s.post({ op: 'open', npc: 19009, by: 'player' }); for (let k = 0; k < 10; k++) { await s.post({ op: 'say', text: `第${k}件關於草帽的事` }); assert.equal(s.sent.at(-1).end === true, k === 9); } assert.equal((await s.post({ op: 'say', text: '還有' })).status, 409); await s.done();
});
test('預設關：設定沒開 tap，手機不知道有這功能，自稱玩家主動也照每天 5 次算', async () => {
  const s = await server({ tap: false }); assert.equal(Object.hasOwn(s.chat.capability(), 'tap'), false); for (let k = 0; k < 6; k++) { await s.post({ op: 'open', npc: 19009, by: 'player' }); assert.equal(s.sent.at(-1).end === true, k === 5); } assert.equal(summary(await s.usage()).ask, undefined); await s.done();
});
test('★統計：玩家主動的次數、句數、花費、每人分布；只有數字，沒有對話；舊檔照樣讀', async () => {
  const s = await server(); for (const [id, n] of [[1, 1], [2, 3], [3, 7]]) for (let k = 0; k < n; k++) { await s.post({ op: 'open', npc: 19009, by: 'player', cold: 2 }, id); await s.post({ op: 'say', text: '草帽秘密' }, id); } await s.post({ op: 'open', npc: 19009 }, 4);
  const u = await s.usage(), v = summary(u); assert.deepEqual([v.ask.people, v.ask.chats, v.ask.lines, v.ask.most, v.ask.spread], [3, 11, 11, 7, [1, 1, 1, 0, 0]]); assert.equal(v.chats, 12); assert.ok(v.ask.twd > 0 && v.ask.maxTwd <= v.ask.twd); assert.ok(!JSON.stringify(u).includes('秘密')); assert.match(line(v, new Map()), /玩家主動搭話：3 人、11 次、11 句/);
  assert.ok(s.asked[0].messages[1].content.includes('冒險者主動走過來')); assert.ok(s.asked[0].messages[1].content.includes('小彆扭')); assert.ok(s.asked[0].messages[1].content.includes('還悶著') && !s.asked[0].messages[1].content.includes('讓他好接話'), '疙瘩還在：第一句不熱絡'); await s.done();
  const old = restore({ day: '2026-12-26', twd: 1, people: { 5: { chats: 2, lines: 3, voices: 0, twd: 1 } } }); assert.equal(summary(old).ask, undefined); const p = { sex: '男', bye: ['走'] }; assert.ok(!buildUser(p, { msg: '', turns: [], facts: [] }).includes('主動走過來'));
});
test('★頭上的話夾在畫面內：左右、上方都留 8 點，走到邊上照樣不切；文字只在出現時量一次；人走遠了字框跟著他離開', () => {
  const had = ['innerWidth', 'innerHeight'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]), size = (w, h) => { for (const [k, value] of [['innerWidth', w], ['innerHeight', h]]) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true }); };
  let measured = 0, wrote = 0; const g = { font: '', measureText: t => (measured++, { width: t.length * 15 }), scale() {}, beginPath() {}, rect() {}, fill() {}, fillText() {} };
  const style = { left: '0px', top: '0px', get transform() { return this.t; }, set transform(v) { this.t = v; wrote++; } }, canvas = { width: 0, height: 0, style, getContext: () => g };
  let at = [0, 0]; const talk = { canvas, render() { style.left = `${(at[0] - canvas.width / 2) | 0}px`; style.top = `${(at[1] - canvas.height - 2) | 0}px`; } }; // EntityDialog.js render 的擺法
  const box = (x, y) => { at = [x, y]; talk.render(); const [dx, dy] = style.transform.match(/-?[\d.]+/g).map(Number), l = parseFloat(style.left) + dx, t = parseFloat(style.top) + dy; return { l, t, r: l + parseFloat(style.width), b: t + parseFloat(style.height) }; };
  try {
    for (const [w, h] of [[390, 844], [844, 390]]) {
      size(w, h); measured = 0; bubble(talk, '我要去找朋友·那個很會講話的'); assert.equal(measured, 1);
      const mid = box(w / 2, h / 2); assert.ok(Math.abs((mid.l + mid.r) / 2 - w / 2) <= 1); assert.ok(mid.b < h / 2 - 25, '讓開頭上的表情');
      for (let x = 0; x <= w; x += 3) for (const y of [-40, 0, 30, 60, h / 2, h]) { const b = box(x, y); assert.ok(b.l >= 7.5 && b.r <= w - 7.5 && b.t >= 7.5, `${w}×${h} 人在 ${x},${y}：${JSON.stringify(b)}`); }
      assert.equal(measured, 1, '走動時不重量'); const n = wrote; box(w / 2, h / 2); const m = wrote; box(w / 2, h / 2); assert.ok(m > n && wrote === m, '沒動就不寫');
      assert.ok(box(w + 400, h / 2).l > w && box(-400, h / 2).r < 0, '人早就走出畫面：不黏在邊上');
    }
  } finally { for (const [k, d] of had) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
});
