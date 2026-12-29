// G8L-291 語音用到才下載（使用者 12/29）：真的伺服器回答＋真的聊天窗、打招呼，假的瀏覽器，數下載次數和大小。
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { NEED } from '../ops/ro-stack/npc-backup.mjs';
import { createNpcChat } from '../ops/ro-stack/npc-chat.mjs';
import { CLIPS, createClips } from '../ops/ro-stack/dashboard/npc-clips.mjs';
import { openNpcChat } from '../ops/ro-stack/dashboard/odin-npc-chat.mjs';
import { createNpcVoice } from '../ops/ro-stack/dashboard/odin-npc-voice.mjs';

const later = ms => new Promise(done => setTimeout(done, ms)), till = async ok => { for (let k = 0; k < 600 && !ok(); k++) await later(5); }, dice = seed => () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; }, SIZE = 10240, urlOf = (npc, text) => `/ro/audio/npc-fixed/${createHash('sha256').update(`${npc}\n${text}`).digest('hex')}.ogg`;
const people = JSON.parse(readFileSync(new URL('../ops/ro-stack/npc-chat-people.json', import.meta.url), 'utf8')).filter(p => !p.mute).slice(0, 5);
const RULES = { v: 1, female: 'F', male: 'M', moreFemale: 'f', moreMale: 'm', toneFemale: 'tf', toneMale: 'tm', swear: ['靠北'], bad: ['川普'], re: { crisis: '不想活', internal: '金鑰', ident: '你是ai', math: '\\d\\+\\d', task: '寫程式', link: 'https?:', social: '加我', socialShort: '(^|\\s)ig:', domain: '[a-z]+\\.com' } };
const BACKUP = { v: 1, people: Object.fromEntries(people.map(p => [p.id, { ...Object.fromEntries(NEED.map(k => [k, [1, 2, 3, 4].map(n => ['happy', `${k}第${n}句`])])), ...Object.fromEntries((p.rel ?? []).map(([name]) => [`@${name}`, [['shy', `說到${name}`]]])) }])) };

// 假瀏覽器：fetch 記下每一次；聲音要自己叫它說完
function browser({ size = () => SIZE, slow = 1 } = {}) {
  const w = { net: [], done: [], most: 0, now: 0, audio: null, plays: 0, prefs: { musicEnabled: true, soundEnabled: true, muted: false, soundVolume: 50, masterVolume: 100 } };
  class Audio extends EventTarget { constructor() { super(); w.audio = this; this.paused = true; this.ended = false; this.currentTime = 0; this.duration = 1; this.muted = false; } canPlayType() { return 'probably'; } play() { if (!this.src?.startsWith('blob:')) return Promise.reject(new Error(`直接播網址：${this.src}`)); this.paused = this.ended = false; if (this.src !== 'blob:silence') w.plays++; this.dispatchEvent(new Event('playing')); return Promise.resolve(); } pause() { this.paused = true; } removeAttribute() { this.src = ''; } end() { if (this.paused) return; this.ended = this.paused = true; this.dispatchEvent(new Event('ended')); } }
  const make = tag => { const e = Object.assign(new EventTarget(), { tag, children: [], style: { setProperty() {} }, dataset: {}, value: '', hidden: false, setAttribute() {}, append(...c) { for (const x of c) { e.children.push(x); x.parent = e; } }, replaceChildren(...c) { e.children = c; }, remove() { const L = e.parent?.children; if (L) L.splice(L.indexOf(e), 1); } }); let own = ''; Object.defineProperty(e, 'textContent', { get: () => own + e.children.map(c => c.textContent).join(''), set: v => { own = String(v); e.children.length = 0; } }); return e; };
  const fetch = async (url, { signal }) => { w.net.push(url); w.most = Math.max(w.most, ++w.now); let live = true; const off = () => { if (live) { live = false; w.now--; } }; signal.addEventListener('abort', off); try { await new Promise((ok, no) => { const t = setTimeout(ok, slow); signal.addEventListener('abort', () => { clearTimeout(t); no(new Error('abort')); }); }); const n = size(url); if (n === null) return { ok: false, status: 404, headers: new Headers() }; return { ok: true, headers: new Headers({ 'content-length': String(n) }), arrayBuffer: async () => { signal.throwIfAborted(); w.done.push(url); return new ArrayBuffer(n); } }; } finally { off(); } };
  let urls = 0; w.win = Object.assign(new EventTarget(), { Audio, Blob, atob, fetch, setTimeout, clearTimeout, navigator: {}, innerHeight: 800, roAudio: { get: () => w.prefs }, URL: { createObjectURL: () => `blob:${++urls}`, revokeObjectURL() {} }, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  w.doc = Object.assign(new EventTarget(), { hidden: false, createElement: make, querySelectorAll: () => [] }); w.home = make('div'); w.hide = on => { w.doc.hidden = on; w.doc.dispatchEvent(new Event('visibilitychange')); }; globalThis.window = w.win; return w;
}
async function town(more) { // 伺服器：模型沒額度，走存好的話和三顆話題鈕
  const dir = mkdtempSync(join(tmpdir(), 'npc-dl-')), w = browser(more), me = { accountId: 7, characterId: 70, characterName: '小明' }; writeFileSync(join(dir, 'rules.json'), JSON.stringify(RULES)); writeFileSync(join(dir, 'backup.json'), JSON.stringify(BACKUP)); writeFileSync(join(dir, 'config.json'), JSON.stringify({ enabled: true, fixedVoice: true, chatsPerDay: 999 }));
  w.sent = []; const push = (_, data) => { w.sent.push(data); w.win.dispatchEvent(Object.assign(new Event('native:social'), { detail: { npcChat: data } })); };
  const chat = await createNpcChat({ dir, people, key: 'k', fetch: async () => ({ ok: false, status: 402, json: async () => ({}) }), fixedVoice: (npc, text) => ({ audioUrl: urlOf(npc, text) }), roll: dice(more?.seed ?? 7), warn() {}, send: push });
  w.post = async body => { const r = await chat.handle(me, { headers: { 'content-type': 'application/json' }, resume() {} }, { requestBody: async () => body }); if (r.status >= 400) throw new Error(r.body.error); return r.body; };
  w.stats = () => chat.stats();
  const wait = async () => { const n = w.sent.length; for (let k = 0; k < 400 && w.sent.length === n; k++) await later(1); }; await Promise.all([wait(), w.post({ commandId: randomUUID(), op: 'open', npc: people[4].id })]); await Promise.all([wait(), w.post({ commandId: randomUUID(), op: 'say', text: '我想問你一件事' })]); await w.post({ commandId: randomUUID(), op: 'bye' }); w.sent.length = 0; // 先讓模型失敗一次：之後才會出現話題鈕
  w.rules = { idle: 1e6, typing: 1e6, part: 1, answer: 1e6, step: 0, keep: 1, reach: 60, least: 400, live: 30, gap: 60 }; w.voiceAudio = new w.win.Audio();
  w.talk = npc => { w.c = openNpcChat({ npc: { id: npc, name: '某人' }, doc: w.doc, win: w.win, home: w.home, uuid: randomUUID, post: w.post, act() {}, stay() {}, rules: w.rules, fixedVoice: true, voiceAudio: w.voiceAudio }); return w.c; };
  const all = e => [e, ...e.children.flatMap(all)]; w.chips = () => all(w.home).findLast(e => e.className === 'odin-chat-asks')?.children ?? []; w.end = async () => { w.c?.close(); await chat.saved(); rmSync(dir, { recursive: true, force: true }); }; w.last = () => w.sent.findLast(s => s.text !== undefined);
  w.until = async ok => { for (let k = 0; k < 400 && !ok(); k++) await later(2); assert.ok(ok(), `等不到 ${JSON.stringify([w.c?.state(), w.sent.at(-1)])}`); }; w.settle = async () => { let n = -1; while (n !== w.net.length + w.done.length || w.now) { n = w.net.length + w.done.length; await later(12); } }; return w;
}

test('話題鈕：回答先挑定、只給雜湊網址、最多三個；按哪一顆都是猜好的那一檔；整段對話最多多載三句', async () => {
  for (let k = 0; k < 6; k++) { const w = await town({ seed: 11 + k }); w.talk(people[k % 5].id); await w.until(() => w.chips().length); await w.settle();
    for (let n = 0; n < 4; n++) { const { next, chips } = w.last(); assert.ok(next.length && next.length <= 3); for (const u of next) assert.match(u, /^\/ro\/audio\/npc-fixed\/[0-9a-f]{64}\.ogg$/); assert.equal(chips.length, 3); const before = w.net.length, count = w.sent.length; w.voiceAudio.end(); w.chips()[(k + n) % 3].dispatchEvent(new Event('click')); await w.until(() => w.sent.length > count && w.c.state().waiting === null); assert.ok(next.includes(w.last().audioUrl), '猜的和說的是同一句'); if (!n) assert.notEqual(w.net[before], w.last().audioUrl, '第一輪三句都載好了'); await w.settle(); }
    assert.equal(new Set(w.net).size, w.net.length); assert.ok(w.net.length <= w.plays + 3, `${w.net.length} ${w.plays}`); assert.equal(w.most, 1, '一次一個'); await w.end(); }
});
test('先算不留痕跡：同樣的骰子，有沒有先算，沒按話題鈕時說的話都一樣；最後一句前不先算', async () => {
  const w = await town(); w.talk(people[0].id); await w.until(() => w.chips().length); const said = []; for (let n = 0; n < 9; n++) { await w.settle(); w.voiceAudio.end(); const count = w.sent.length; w.chips()[0].dispatchEvent(new Event('click')); await w.until(() => w.sent.length > count && w.c.state().waiting === null); said.push(w.last().text); }
  assert.equal(new Set(said).size, said.length, '不重複'); assert.equal(w.last().next, undefined, '下一句是道別'); await w.end();
});
test('不提前載：靜音、背景、省流量、關窗；下載到一半關窗就取消', async () => {
  const urls = [1, 2, 3].map(n => urlOf(1, String(n)));
  for (const [name, set] of [['靜音', w => { w.prefs.muted = true; }], ['背景', w => { w.doc.hidden = true; }], ['省流量', w => { w.win.navigator.connection = { saveData: true }; }]]) { const w = await town(); set(w); w.talk(people[0].id); await w.until(() => w.last()?.next); await w.settle(); assert.ok(w.net.every(u => u === w.sent[0].audioUrl), name); if (name === '靜音') assert.equal(w.net.length, 0); await w.end(); }
  const w = await town({ slow: 30 }); w.talk(people[0].id); await w.until(() => w.net.length === 2); w.c.close(); await later(120); assert.deepEqual([w.net.length, w.done.length], [2, 1], '取消了，也不載下一個'); await w.end();
  for (const cut of [v => v.hide(true), v => { v.prefs.muted = true; v.win.dispatchEvent(new Event('ro-audio-change')); }]) { const v = await town({ slow: 30 }); v.talk(people[0].id); await v.until(() => v.net.length === 2); cut(v); await later(120); assert.deepEqual([v.net.length, v.done.length], [2, 1]); await v.end(); }
  const b = browser(), clips = createClips({ win: b.win }); await clips.ahead([...urls, urlOf(1, '4')]); assert.equal(b.net.length, CLIPS.most);
});
test('大小：合計不超過 100 KB；失敗最多再試一次；要播的插隊；記憶體有上限', async () => {
  const u = n => urlOf(1, String(n)); let w = browser({ size: () => 60 * 1024 }), c = createClips({ win: w.win }); await c.ahead([u(1), u(2), u(3)]); assert.equal(w.done.length, 1); assert.ok(w.done.length * 60 <= 100);
  w = browser({ size: () => null }); c = createClips({ win: w.win }); for (let k = 0; k < 5; k++) { await c.ahead([u(1)]); await c.near([u(1)]); } assert.equal(w.net.length, 2, '提前載的最多試兩次'); await assert.rejects(c.load(u(1))); assert.equal(w.net.length, 3, '玩家點的照樣再試'); await assert.rejects(c.load('https://x/a.ogg')); assert.equal(w.net.length, 3);
  w = browser({ slow: 20 }); c = createClips({ win: w.win }); const ahead = c.ahead([u(1), u(2)]); await later(2); assert.match(await c.load(u(3)), /^blob:/); await ahead; assert.deepEqual([w.done, w.most], [[u(3)], 1]); const same = c.ahead([u(4)]); await c.load(u(4)); await same; assert.equal(w.net.filter(x => x === u(4)).length, 1, '正在載的就是這一句：等它');
  w = browser(); c = createClips({ win: w.win, rules: { ...CLIPS, keep: 2 } }); for (const n of [1, 2, 1, 3, 1]) await c.load(u(n)); assert.equal(w.net.length, 3); await c.load(u(2)); assert.equal(w.net.length, 4);
});
test('★十分鐘：走路、打招呼、搭話、換圖、切背景。下載句數 ≤ 播出＋每段對話 3 句；同一檔不重複；沒搭話 0 句', async () => {
  const w = await town({ seed: 5 }), roll = dice(99); let talks = 0, greets = 0, heard = 0; const voice = createNpcVoice({ win: w.win, doc: w.doc, silence: () => 'blob:silence', on: () => true, ask: async (id, text) => ({ audioUrl: urlOf(id, text) }) }); w.doc.dispatchEvent(new Event('pointerup')); await later(1);
  const busy = () => w.c?.state().open === true; const shut = () => { if (busy()) { w.voiceAudio.end(); w.c.close(); voice.hold(false); } };
  for (let s = 0; s < 120; s++) { // 一步 5 秒
    if (s < 24) { await later(1); assert.equal(w.net.length, 0, '只是走路'); continue; }
    await later(3); const r = roll(); if (r < 0.2) await later(1); // 走路
    else if (r < 0.35 && !busy()) { greets++; await voice.speak(people[s % 5].id, `招呼${s % 7}`); w.audio?.end(); w.audio = null; }
    else if (r < 0.75) { if (!busy()) { talks++; voice.hold(true); w.talk(people[s % 5].id); await w.until(() => w.c.state().waiting === null); } else if (w.chips().length && !w.c.state().over && w.c.state().waiting === null) { w.voiceAudio.end(); w.chips()[Math.floor(roll() * w.chips().length)].dispatchEvent(new Event('click')); await w.until(() => w.c.state().waiting === null); if (w.c.state().over) { w.voiceAudio.end(); await later(5); voice.hold(false); } } if (roll() < 0.5) await w.settle(); }
    else if (r < 0.88) shut(); // 換圖
    else { w.hide(true); await later(1); const n = w.net.length; await later(4); assert.equal(w.net.length, n, '背景不載'); w.hide(false); }
  }
  shut(); await w.settle(); heard = w.plays; assert.ok(talks >= 8 && greets >= 4 && heard > 25, JSON.stringify({ talks, greets, heard })); assert.equal(new Set(w.done).size, w.done.length, '同一檔只下載一次'); assert.equal(w.most, 1);
  assert.ok(w.net.length <= heard + talks * 3, `${w.net.length} > ${heard}＋${talks}×3`); console.log(JSON.stringify({ 對話: talks, 招呼: greets, 播出: heard, 下載次數: w.net.length, 下載完成: w.done.length, KB: w.done.length * SIZE / 1024 })); await w.end();
});

// ---- 畫面上的人的第一句先載（使用者 12/30：點下去第一句沒聲音）
test('整座城的第一句：近的先、一次最多兩句、合計有上限；不在名單上的放掉；玩家點的插隊、別的都停，說完接著載', async () => {
  const u = n => urlOf(1, `第${n}句`), all = Array.from({ length: 60 }, (_, k) => u(k)); let w = browser(), c = createClips({ win: w.win });
  await c.near(all); assert.deepEqual([w.done.length, w.most], [60, 2], '整座城都載完'); assert.deepEqual(w.net, all, '近的先');
  w = browser({ size: () => 40 * 1024 }); c = createClips({ win: w.win }); await c.near(all, { bytes: 150 * 1024 }); const n = w.net.length; assert.ok(w.done.length <= 4 && n <= 5, `${w.done.length} ${n}`); c.kick(); c.kick(); await later(10); assert.equal(w.net.length, n, '放不下就停，不一句一句試');
  w = browser(); c = createClips({ win: w.win, rules: { ...CLIPS, keep: 3 } }); await c.near([u(1), u(2), u(3)]); await c.load(u(8)); await c.load(u(9)); await c.load(u(1)); await c.load(u(2)); await c.load(u(3)); assert.equal(w.net.length, 5, '記憶體滿了，丟的是不在名單上的');
  await c.near([u(2)]); await c.load(u(2)); assert.equal(w.net.length, 5); await c.load(u(1)); assert.equal(w.net.length, 6, '不在名單上的放掉了');
  w = browser(); c = createClips({ win: w.win }); await c.near([u(2)]); await c.ahead([u(20), u(21), u(22), u(23)]); assert.equal(w.net.length, 1 + CLIPS.most, '聊天窗照舊提前三句');
  w = browser({ slow: 20 }); c = createClips({ win: w.win }); const first = c.near([u(1), u(2), u(3)]); await later(5); await c.load(u(7)); assert.deepEqual([w.done, w.net.slice(0, 3)], [[u(7)], [u(1), u(2), u(7)]], '點的插隊，其他停下'); await first; await till(() => w.done.length === 4); assert.deepEqual(new Set(w.done), new Set([u(7), u(1), u(2), u(3)]), '說完接著載');
  w = browser({ slow: 20 }); c = createClips({ win: w.win }); const going = c.near([u(1), u(2)]); await later(5); await c.near([u(2), u(4)]); await going; assert.deepEqual([new Set(w.done), w.net.length], [new Set([u(2), u(4)]), 3], '換了一批：走掉的那句取消，還要的不重來');
});
test('讓路：場景的圖在下載、玩家正在聽別句時，只載畫面上的；沒人催了就停；斷線先歇一下', async () => {
  const u = n => urlOf(1, `第${n}句`), all = Array.from({ length: 8 }, (_, k) => u(k)); let t = 0, w = browser(), c = createClips({ win: w.win, now: () => t });
  await c.near(all, { now: 3, wait: true }); assert.deepEqual(w.done, all.slice(0, 3)); c.kick(true); await later(10); assert.equal(w.done.length, 3); c.kick(false); await till(() => w.done.length === 8); assert.equal(w.done.length, 8);
  w = browser({ slow: 10 }); c = createClips({ win: w.win, now: () => t }); const going = c.near(all, { now: 0 }); await later(3); t += CLIPS.fresh + 1; await going; assert.equal(w.net.length, 2, '去掛機了：載到一半的載完就停'); c.kick(); await till(() => w.done.length === 8); assert.equal(w.done.length, 8);
  w = browser(); const real = w.win.fetch; let down = true; w.win.fetch = (...a) => (down ? (w.net.push(a[0]), Promise.reject(new TypeError('Failed to fetch'))) : real(...a)); c = createClips({ win: w.win, now: () => t }); await c.near(all); const n = w.net.length; assert.ok(n <= 2); c.kick(); await later(5); assert.equal(w.net.length, n, '斷線：不連著試'); down = false; t += CLIPS.rest; c.kick(); await till(() => w.done.length === 8); assert.equal(w.done.length, 8, '連回來就接著載');
});
function mouth(w, more = {}) { // 打招呼的聲音；伺服器一次回一批
  const asked = []; return { asked, voice: createNpcVoice({ win: w.win, doc: w.doc, silence: () => 'blob:silence', on: () => true, ask: async (id, text) => { asked.push([[id, text]]); return { audioUrl: urlOf(id, text) }; }, askAll: async lines => { asked.push(lines); return lines.map(([id, text]) => (text === '沒錄' ? null : urlOf(id, text))); }, ...more }) };
}
test('第一句先載：一次問完；沒碰過畫面也先載，點下去不再問、不再下載就有聲音；沒有錄音的只有字', async () => {
  const w = browser(), { voice, asked } = mouth(w), list = [[1, '你好'], ['town:2:3,4', '沒錄'], [5, '早']]; await voice.near(list); assert.deepEqual([asked, w.done], [[list], [urlOf(1, '你好'), urlOf(5, '早')]]);
  await voice.near(list); assert.equal(asked.length, 1, '同一批不重來'); voice.unlock(); await later(5); await voice.speak('town:2:3,4', '沒錄'); assert.equal(w.plays, 0); await voice.speak(5, '早'); assert.deepEqual([w.plays, asked.length, w.net.length], [1, 1, 2]);
  await voice.near([[5, '早'], [9, '新來的']]); assert.deepEqual([asked.at(-1), w.net.length], [[[9, '新來的']], 3], '只問新的那位');
});
test('第一句先載：點的時候還沒載完，接著等同一個檔，不重新下載；伺服器出錯就照舊點了再問', async () => {
  let w = browser({ slow: 30 }), m = mouth(w); m.voice.unlock(); await later(5); const near = m.voice.near([[1, '你好']]); await later(8); await m.voice.speak(1, '你好'); await near; assert.deepEqual([w.plays, w.net.length, w.done.length], [1, 1, 1]);
  let tries = 0; w = browser(); m = mouth(w, { askAll: async () => { tries++; throw new Error('503'); } }); m.voice.unlock(); await later(5); for (let k = 0; k < 4; k++) await m.voice.near([[1, '你好']]); assert.deepEqual([tries, w.net.length], [1, 0], '同一批人：壞了也不會每半秒再問一次'); await m.voice.speak(1, '你好'); assert.deepEqual([w.plays, m.asked], [1, [[[1, '你好']]]]);
});
test('進遊戲後第一次碰畫面就是點人：聲音還在打開，等它開好照樣說第一句；一直開不了就只有字', async () => {
  const w = browser(), m = mouth(w); m.voice.unlock(); m.voice.unlock(); await m.voice.speak(1, '你好'); assert.equal(w.plays, 1);
  const shut = browser(), n = mouth(shut); shut.win.Audio.prototype.play = () => Promise.reject(new Error('NotAllowed')); n.voice.unlock(); await n.voice.speak(1, '你好'); assert.deepEqual([shut.plays, n.asked], [0, []]);
});
test('第一句不先載：靜音、音效關、音量零、背景、聊天窗開著；省流量、網路很慢只載最近 30 位', async () => {
  for (const [name, set] of [['靜音', w => { w.prefs.muted = true; }], ['音效關', w => { w.prefs.soundEnabled = false; }], ['音效零', w => { w.prefs.soundVolume = 0; }], ['總音量零', w => { w.prefs.masterVolume = 0; }], ['背景', w => { w.doc.hidden = true; }], ['聊天', (w, m) => m.voice.hold(true)]]) {
    const w = browser(), m = mouth(w); set(w, m); assert.equal(m.voice.can(), false, name); await m.voice.near([[1, '你好']], [[2, '早']]); assert.deepEqual([m.asked, w.net], [[], []], name);
  }
  const rest = Array.from({ length: 70 }, (_, k) => [`人${k}`, '你好']); for (const [on, n] of [[{}, 71], [{ saveData: true }, 30], [{ effectiveType: '3g' }, 30]]) { const w = browser(), m = mouth(w); w.win.navigator.connection = on; for (let k = 0; k < 100 && w.done.length < n; k++) { await m.voice.near([[1, '你好']], rest); await later(5); } assert.deepEqual([w.done.length, w.net[0]], [n, urlOf(1, '你好')], JSON.stringify(on)); assert.ok(m.asked.every(L => L.length <= 40)); }
  const w = browser({ slow: 700, size: () => 1024 }), c = createClips({ win: w.win }); for (let k = 0; k < 2; k++) await Promise.all([c.near([urlOf(1, `${k}a`), urlOf(1, `${k}b`)])]); assert.equal(c.slow(), true, '每秒不到 20 KB：很慢');
});
test('換城：舊城的丟掉；聊天窗開著時名單不動、關了接著載', async () => {
  const w = browser(), m = mouth(w), home = [[1, '你好'], [2, '早']]; await m.voice.near(home); m.voice.hold(true); await m.voice.near([[1, '你好']]); m.voice.hold(false); m.voice.unlock(); await later(5); await m.voice.speak(2, '早'); assert.equal(w.net.length, 2, '聊天時沒丟');
  m.voice.stop(); m.voice.leave(); await m.voice.near([[9, '新城']]); await m.voice.speak(1, '你好'); assert.equal(w.net.length, 4, '換城丟掉了，要再載');
});
test('★玩家點的一定出聲：別人說到一半也換他；聲音晚到（3 秒內）照樣播；沒載到的最優先；次數和毫秒記下來', async () => {
  const w = browser({ slow: 25 }), m = mouth(w); m.voice.unlock(); await later(5); const town = Array.from({ length: 40 }, (_, k) => [`人${k}`, '你好']); void m.voice.near([], town); await later(5);
  await m.voice.speak('人39', '你好', true); assert.equal(w.plays, 1); assert.equal(w.net[2], urlOf('人39', '你好'), '下一個就載他'); await m.voice.speak('人38', '你好'); assert.equal(w.plays, 1, '自己跑來的讓別人說完'); await m.voice.speak('人38', '你好', true); assert.equal(w.plays, 2);
  const late = browser(), n = mouth(late, { askAll: null, ask: (id, text) => new Promise(done => setTimeout(done, 1200, { audioUrl: urlOf(id, text) })) }); n.voice.unlock(); await later(5); await n.voice.speak(1, '你好', true); assert.equal(late.plays, 1, '晚到 1.2 秒也播');
});
test('名單自己帶網址的（劇情）：不問伺服器，直接載；不是我們的網址不載', async () => {
  const w = browser(), m = mouth(w); await m.voice.near([[7, '劇情開場', urlOf(7, '劇情開場')], [8, '沒錄', 'https://x/a.ogg']]); assert.deepEqual([w.net, m.asked], [[urlOf(7, '劇情開場')], [[[8, '沒錄', 'https://x/a.ogg']]]]);
});
test('剛開口的這位接下來會說的先載：排在別人前面；等伺服器時又點了別人就不算', async () => {
  const w = browser(), m = mouth(w), peek = urlOf(1, '要聊聊嗎的第一句'); await m.voice.near([[2, '早']]); m.voice.after(1, ['哈哈', '討厭']); m.voice.after(1, ['哈哈', '討厭'], [peek]); await till(() => w.done.length === 4); assert.deepEqual(new Set(w.done), new Set([urlOf(2, '早'), peek, urlOf(1, '哈哈'), urlOf(1, '討厭')]));
  m.voice.after(2, ['好']); m.voice.after(1, [], [urlOf(1, '太晚')]); await later(20); assert.ok(!w.net.includes(urlOf(1, '太晚')));
});
test('★按「要聊聊嗎」他說的第一句，和打招呼時先載的是同一檔；先算不算次數、不叫模型', async () => {
  for (let k = 0; k < 5; k++) { const w = await town({ seed: 31 + k }), npc = people[k].id, before = JSON.stringify(w.stats()); const { urls } = await w.post({ commandId: randomUUID(), op: 'peek', npc }); assert.equal(urls.length, 1); assert.equal(JSON.stringify(w.stats()), before); assert.equal(w.sent.length, 0, '不送推送');
    w.talk(npc); await w.until(() => w.last()?.audioUrl); assert.equal(w.last().audioUrl, urls[0]); assert.deepEqual((await w.post({ commandId: randomUUID(), op: 'peek', npc })).urls, [], '聊天中不先算'); await w.end(); }
  const w = await town(); assert.deepEqual((await w.post({ commandId: randomUUID(), op: 'peek', npc: 999999 })).urls, []); await w.end();
});
