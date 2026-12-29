// G8L-291 現場想的話也出聲（npc-live-voice.mjs）：假的聲音伺服器，不連外、不花錢。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createNpcChat, restore, summary } from '../ops/ro-stack/npc-chat.mjs';
import { anonymous, sentences, voiceCost } from '../ops/ro-stack/npc-live-voice.mjs';
import { openNpcChat } from '../ops/ro-stack/dashboard/odin-npc-chat.mjs';

const VOICE = 'a'.repeat(32), KEY = 'fish-secret-0123456789', TWD = 32.5, settle = async (n = 20) => { for (let k = 0; k < n; k++) await new Promise(setImmediate); };
const RULES = { v: 1, female: 'F', male: 'M', moreFemale: 'f', moreMale: 'm', toneFemale: 'tf', toneMale: 'tm', swear: ['靠北'], bad: ['川普'], re: { crisis: '不想活', internal: '金鑰', ident: '你是ai', math: '\\d\\+\\d', task: '寫程式', link: 'https?:', social: '加我', socialShort: '(^|\\s)ig:', domain: '[a-z]+\\.com' } };
const person = (id, more) => ({ id, name: `某${id}`, sex: '男', who: [['人', '甲']], why: ['來玩', '甲'], traits: '穩重', likes: '茶', hates: '雨', style: '短', never: '罵人', tag: [], look: [], habit: [], rel: [], ex: [], bye: ['掰掰囉'], say: Object.fromEntries(['ident', 'internal', 'task', 'item', 'blocked', 'news', 'limit', 'fallback', 'leave', 'crisis'].map(k => [k, [`${k}的固定台詞`]])), ...more });
const spoken = text => { const chars = [...text]; return `data: ${JSON.stringify({ chunk_seq: 0, chunk_audio_offset_sec: 0, audio_base64: Buffer.concat([Buffer.from('OggS'), Buffer.alloc(24), Buffer.from('OpusHead'), Buffer.alloc(40)]).toString('base64'), alignment: { segments: [{ text, start: 0, end: chars.length / 5 }] } })}\n\n`; };
const REPLY = '今天風很大喔。帽子要抓緊！';
async function rig({ config = {}, reply = () => REPLY, voice = text => ({ ok: true, status: 200, text: async () => spoken(text) }), dir = mkdtempSync(join(tmpdir(), 'npc-live-')), voiceKey = KEY, t = Date.UTC(2026, 11, 29, 4), recorded } = {}) {
  writeFileSync(join(dir, 'rules.json'), JSON.stringify(RULES)); writeFileSync(join(dir, 'config.json'), JSON.stringify({ enabled: true, liveVoice: true, liveVoiceMs: 200, ...config }));
  const w = { dir, t, sent: [], logs: [], made: [], flying: 0, most: 0 }, lookup = Object.assign((id, text) => (text === recorded ? { audioUrl: `/ro/audio/npc-fixed/${'b'.repeat(64)}.ogg` } : undefined), { voice: id => (id === 7 ? null : VOICE) });
  const fetch = async (url, init) => { if (!url.includes('fish.audio')) return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: reply(), mood: 'calm' }) } }], usage: {} }) };
    const body = JSON.parse(init.body); w.made.push({ text: body.text, body, headers: init.headers }); w.most = Math.max(w.most, ++w.flying); try { return await voice(body.text, init.signal, w.made.length); } finally { w.flying--; } };
  w.chat = await createNpcChat({ dir, people: [person(5), person(6, { mute: true }), person(7), person(8)], key: 'k', voiceKey, fetch, fixedVoice: lookup, now: () => w.t, roll: () => 0, warn: (...a) => w.logs.push(a.join(' ')), send: (account, data) => w.sent.push({ to: account.accountId, ...data }) });
  w.me = { accountId: 7, characterId: 70, characterName: '小明' };
  w.post = async (body, account = w.me) => { const r = await w.chat.handle(account, { headers: { 'content-type': 'application/json' }, resume() {} }, { requestBody: async () => ({ commandId: randomUUID(), hear: true, ...body }) }); await w.rest(); return r; }; w.rest = async () => { for (let k = 0; k < 6; k++) { await settle(5); await w.chat.saved(); } }; // 先存檔才送：等存檔
  w.open = (npc = 5, account) => w.post({ op: 'open', npc }, account); w.say = (text = '嗨', account) => w.post({ op: 'say', text }, account); w.parts = () => w.sent.filter(s => typeof s.live === 'object').map(s => s.live); w.lines = () => w.sent.filter(s => s.text !== undefined);
  w.used = () => JSON.parse(readFileSync(join(dir, 'usage.json'), 'utf8')); w.end = async () => { await w.chat.saved(); rmSync(dir, { recursive: true, force: true }); }; return w;
}

test('分句：第一句先走、太短的併起來、一個字都不少；角色名換成「你」，時間對得回原來的字', () => {
  assert.deepEqual(sentences(REPLY), ['今天風很大喔。', '帽子要抓緊！']); assert.deepEqual(sentences('嗯……我想一下。好！'), ['嗯……我想一下。好！']); assert.deepEqual(sentences('沒有句號'), ['沒有句號']);
  for (const text of [REPLY, '「真的嗎？」他說。…嗯', '……', '啊！啊！啊！']) assert.equal(sentences(text).join(''), text);
  assert.deepEqual(anonymous('小明，來。小明！', '小明'), { sent: '你，來。你！', map: [0, 0, 1, 2, 3, 4, 4, 5] }); assert.equal(anonymous('你好', '').sent, '你好');
});

test('★第一句太長（使用者 12/30：等太久沒聲音）：在逗號切開先送前段；字和花費一樣多；短句和後面的句子不切', () => {
  const long = '哎呀你總算來了，我剛剛還在想今天會不會有人陪我聊聊天，結果一轉頭就看到你站在樹下。真好！我去泡一壺熱茶，順便拿兩塊剛烤好的餅乾過來，你先坐。', got = sentences(long);
  assert.deepEqual(got.slice(0, 2), ['哎呀你總算來了，我剛剛還在想今天會不會有人陪我聊聊天，', '結果一轉頭就看到你站在樹下。']); assert.equal(got.join(''), long);
  assert.ok(Math.abs(got.reduce((sum, part) => sum + voiceCost(part, TWD), 0) - voiceCost(long, TWD)) < 1e-9, '同字數同價');
  assert.deepEqual(sentences('今天風很大，帽子要抓緊喔。'), ['今天風很大，帽子要抓緊喔。'], '不長就不切'); assert.equal(sentences('沒有逗號的一句話長到不行但是就是沒有地方可以切開。').length, 1); assert.equal(got.at(-1).includes('，'), true, '後面的句子照舊整句');
});

test('正常：字先送、聲音一段一段跟上，用付費模型、同一位的聲音；只送 NPC 的話，不帶玩家的話和名字', async () => {
  const w = await rig({ reply: () => '小明，今天風很大喔。帽子要抓緊！' }); await w.open(); const [line] = w.lines(); assert.deepEqual([line.live, line.text], [true, '小明，今天風很大喔。帽子要抓緊！']);
  assert.deepEqual(w.parts().map(p => [p.part, p.of, p.from, p.starts.length]), [[0, 2, 0, 10], [1, 2, 10, 6]]); assert.ok(w.sent.every(s => s.commandId === line.commandId && s.to === 7));
  assert.deepEqual(w.made[0].body.prosody, { normalize_loudness: true, volume: 2 }); assert.deepEqual(w.made.map(m => [m.text, m.headers.model, m.body.reference_id, m.body.format, m.body.opus_bitrate]), [['你，今天風很大喔。', 's3-pro', VOICE, 'opus', 32000], ['帽子要抓緊！', 's3-pro', VOICE, 'opus', 32000]]);
  await w.say('我的祕密是蘋果派'); await w.chat.saved(); assert.doesNotMatch(JSON.stringify(w.made), /蘋果派|小明/);
  const kept = JSON.stringify([w.used(), w.logs, w.chat.stats(), w.sent]); assert.doesNotMatch(kept, /fish-secret/); assert.doesNotMatch(JSON.stringify([w.used(), w.logs, w.chat.stats()]), /風很大|蘋果派|小明/); await w.end();
});

test('不該花錢的：開關關著、名單外、沒金鑰、手機聽不到、動物、沒配聲音、已有錄音、求助資訊', async () => {
  for (const [name, more, npc = 5, account, extra = {}] of [['關', { config: { liveVoice: false } }], ['名單外', { config: { liveVoice: [9] } }], ['沒金鑰', { voiceKey: '' }], ['靜音', {}, 5, undefined, { hear: false }], ['動物', {}, 6], ['沒聲音', {}, 7], ['有錄音', { recorded: REPLY }]]) {
    const w = await rig(more); await w.post({ op: 'open', npc, ...extra }, account); assert.equal(w.made.length, 0, name); assert.equal(w.lines().length, 1, name); assert.equal(w.lines()[0].live, undefined, name); if (name === '有錄音') assert.match(w.lines()[0].audioUrl, /npc-fixed/); await w.end();
  }
  const w = await rig(); await w.open(); const n = w.made.length; await w.say('我不想活了'); assert.equal(w.made.length, n); assert.ok(w.lines().at(-1).help); await w.end();
  const off = await rig({ config: { liveVoice: false } }), on = await rig({ config: { liveVoice: [7] } }); assert.deepEqual([off.chat.capability(off.me).liveVoice, on.chat.capability(on.me).liveVoice, on.chat.capability({ accountId: 8 }).liveVoice], [undefined, true, undefined]); await off.end(); await on.end();
});

test('慢、失敗、格式不對：字照出，聊天不卡；沒產生就退錢，不知道有沒有計費的不退', async () => {
  const slow = (text, signal) => new Promise((_, bad) => signal.addEventListener('abort', () => bad(signal.reason)));
  for (const [name, voice, twd] of [['慢', slow, 1], ['500', async () => ({ ok: false, status: 500 }), 0], ['壞格式', async () => ({ ok: true, status: 200, text: async () => 'data: {}\n\n' }), 1]]) {
    const w = await rig({ voice, config: { liveVoiceMs: 30 } }); await w.open(); assert.equal(w.lines().length, 1, name); assert.equal((await w.say()).status, 202, '不用等聲音就能說下一句'); await new Promise(done => setTimeout(done, 60)); await w.chat.saved();
    assert.deepEqual(w.parts().at(-1), { part: -1 }, name); const v = w.used().voiceOut; assert.equal(v.twd > 0, twd === 1, name); assert.ok(v.fails >= 1, name); assert.doesNotMatch(w.logs.join(), /風很大/); await w.end();
  }
  const bare = await rig({ voice: async text => ({ ok: true, status: 200, text: async () => spoken(text).replace(/,"alignment.*(?=\n\n)/, '}') }) }); await bare.open(); assert.deepEqual(bare.parts().map(p => [p.part, p.n, p.starts, p.audio.length > 0]), [[0, 7, undefined, true], [1, 6, undefined, true]]); assert.equal(bare.used().voiceOut.untimed, 2); await bare.end();
  const broke = await rig({ voice: async () => ({ ok: false, status: 402 }) }); await broke.open(); await broke.say(); await broke.chat.saved(); assert.equal(broke.made.length, 1, '餘額不足：先停，不一直試'); assert.deepEqual([broke.used().voiceOut.noMoney, broke.used().voiceOut.twd], [1, 0]); broke.t += 601e3; await broke.open(); assert.equal(broke.made.length, 2); await broke.end();
});

test('★文字和語音的每日上限各算各的：語音花完照樣回話，文字花完改說存好的話、語音額度一毛不少', async () => {
  const w = await rig(); await w.open(); await w.chat.saved(); const u = w.used(), file = join(w.dir, 'usage.json'), again = async v => { writeFileSync(file, JSON.stringify({ ...u, ...v })); const r = await rig({ dir: w.dir }); await r.open(); await r.chat.saved(); return r; };
  const mute = await again({ twd: 0, voiceOut: { ...u.voiceOut, twd: 50 } }); assert.deepEqual([mute.lines().at(-1).text, mute.made.length], [REPLY, 0]); assert.equal(mute.used().voiceOut.twd, 50);
  const full = await again({ twd: 50, voiceOut: { ...u.voiceOut, twd: 0 } }); assert.notEqual(full.lines().at(-1).text, REPLY); assert.ok(full.made.length > 0, '存好的話照樣能出聲'); assert.equal(full.used().twd, 50, '語音的錢不記到文字那邊'); await w.end();
});
test('★錢的上限：剛好到頂為止；同時很多句也不超過；每個帳號另有上限；重開機不歸零；換日歸零', async () => {
  let n = 0; const reply = () => `第${'一二三四五六七八九十'[n % 10]}${'甲乙丙丁戊己庚辛壬癸'[Math.floor(n++ / 10)]}句話喔。`, one = voiceCost('第一甲句話喔。', TWD), cost = made => made.reduce((s, m) => s + voiceCost(m.text, TWD), 0);
  const w = await rig({ reply, config: { liveVoiceDailyTwd: one * 3.5, liveVoicePersonTwd: 99, liveVoiceAtOnce: 99 } }); await Promise.all(Array.from({ length: 12 }, (_, k) => w.open(5, { accountId: 100 + k, characterId: k + 1 }))); await w.chat.saved();
  assert.equal(w.made.length, 3); assert.ok(cost(w.made) <= one * 3.5); assert.equal(w.lines().length, 12, '沒聲音的也都有字'); assert.ok(w.used().voiceOut.capped >= 9);
  const again = await rig({ reply, dir: w.dir, config: { liveVoiceDailyTwd: one * 3.5, liveVoicePersonTwd: 99 } }); await again.open(); assert.equal(again.made.length, 0, '重開機'); again.t += 864e5; await again.open(); assert.equal(again.made.length, 1, '換日'); await again.end();
  const p = await rig({ reply, config: { liveVoicePersonTwd: one * 1.5 } }); await p.open(); await p.say(); assert.equal(p.made.length, 1); await p.open(5, { accountId: 8, characterId: 80 }); assert.equal(p.made.length, 2, '別人不受影響'); await p.end();
  for (const bad of [0, null, 'x', -1, NaN]) { const z = await rig({ config: { liveVoiceDailyTwd: bad } }); await z.open(); assert.equal(z.made.length, 0, String(bad)); await z.end(); }
});
test('★用量檔壞了：不知道今天花了多少，就不再花；明天恢復', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'npc-live-')); writeFileSync(join(dir, 'usage.json'), '{壞掉'); const w = await rig({ dir }); await w.open(); assert.equal(w.made.length, 0); w.t += 864e5; await w.open(); assert.ok(w.made.length > 0); await w.end();
});
test('★花費存不進硬碟：不送出，免得重開機後忘記花過', async () => {
  const w = await rig(); await w.chat.saved(); mkdirSync(join(w.dir, 'usage.json.tmp'), { recursive: true }); await w.open(); assert.equal(w.made.length, 0); assert.deepEqual(w.parts().at(-1), { part: -1 });
  rmSync(join(w.dir, 'usage.json.tmp'), { recursive: true }); await w.say(); await w.chat.saved(); assert.equal(w.made.length, 2, '能存了就恢復'); assert.ok(Math.abs(w.used().voiceOut.twd - voiceCost(REPLY, TWD)) < 1e-4); await w.end();
});
test('預設：關、每天 50、每人 10；一句 25 字約 0.037 元', async () => {
  const { DEFAULTS } = await import('../ops/ro-stack/npc-chat.mjs'); assert.deepEqual([DEFAULTS.liveVoice, DEFAULTS.liveVoiceDailyTwd, DEFAULTS.liveVoicePersonTwd, DEFAULTS.liveVoiceMs], [false, 50, 10, 4000]); assert.equal(voiceCost('字'.repeat(25), TWD).toFixed(4), '0.0366');
});

test('玩家送下一句、關窗、靜音、切走：上一句馬上停，後面的段不再產生', async () => {
  for (const op of ['say', 'bye', 'hush', 'open']) {
    let cut = 0; const w = await rig({ voice: (text, signal, n) => (n > 1 ? { ok: true, status: 200, text: async () => spoken(text) } : new Promise((_, bad) => signal.addEventListener('abort', () => { cut++; bad(signal.reason); }))) }); await w.open(); const [first] = w.lines();
    await w.post({ op, npc: 5, text: '再說一句', hear: false }); assert.equal(cut, 1, op); assert.equal(w.made.length, 1, op); assert.equal(w.sent.filter(s => s.commandId === first.commandId && s.live !== true).length, 0, op); await w.end();
  }
});
test('全服同時幾句有上限，滿了只出字；一字不差的話短期重用、不再花錢', async () => {
  let n = 0; const w = await rig({ reply: () => `這是第${'一二三四五六'[n++]}句話。`, config: { liveVoiceAtOnce: 2 }, voice: async text => { await settle(60); return { ok: true, status: 200, text: async () => spoken(text) }; } }); await Promise.all([1, 2, 3, 4, 5].map(k => w.open(5, { accountId: k, characterId: k }))); await settle(200); await w.rest(); assert.ok(w.most <= 2); assert.ok(w.used().voiceOut.busy >= 1); assert.equal(w.lines().length, 5); await w.end();
  const same = await rig(); await same.open(); await same.open(5, { accountId: 8, characterId: 80 }); await same.chat.saved(); assert.equal(same.made.length, 2); assert.equal(same.parts().length, 4); assert.deepEqual([same.used().voiceOut.made, same.used().voiceOut.reused], [2, 2]); same.t += 31 * 60e3; await same.open(); await same.chat.saved(); assert.deepEqual([same.made.length, same.used().voiceOut.reused], [2, 4], '記憶體過期了，硬碟還有'); await same.end();
});
test('每日總結有即時語音的花費與次數；沒用到就不出現；舊的用量檔讀得回來', async () => {
  const w = await rig(); await w.open(); await w.chat.saved(); const s = summary(restore(w.used())); assert.equal(s.voiceOut.made, 2); assert.equal(s.voiceOut.people, 1); assert.equal(s.voiceOut.bytes, Buffer.byteLength(REPLY)); assert.ok(Math.abs(s.voiceOut.twd - voiceCost(REPLY, TWD)) < 1e-4); await w.end();
  assert.equal(summary(restore({ day: '2026-12-29', twd: 0, people: {}, npcs: {} })).voiceOut, undefined);
});
test('★補錄的程式碰不到付費模型；即時的只有付費模型', () => {
  const read = p => readFileSync(new URL(p, import.meta.url), 'utf8'); assert.deepEqual(read('./generate-npc-fixed-voice.mjs').match(/['"]s\d[\w.-]*['"]/g), ["'s3-pro-free'"]); assert.deepEqual(read('../ops/ro-stack/npc-live-voice.mjs').match(/['"]s\d[\w.-]*['"]/g), ["'s3-pro'"]);
  assert.doesNotMatch(read('./generate-npc-fixed-voice.mjs'), /model\s*=\s*[^']|argv[^\n]*model/);
});

// ---- 手機端 ----
class Audio extends EventTarget { constructor() { super(); Audio.last = this; this.paused = true; this.ended = false; this.currentTime = 0; this.log = []; } canPlayType() { return 'probably'; } play() { if (Audio.block) return Promise.reject(new Error('NotAllowedError')); this.paused = false; this.ended = false; this.currentTime = 0; this.log.push(this.src); this.dispatchEvent(new Event('playing')); return Promise.resolve(); } pause() { this.paused = true; } removeAttribute() { this.src = ''; } end() { this.ended = this.paused = true; this.dispatchEvent(new Event('ended')); } }
async function phone(more = {}) {
  Audio.block = false; const make = tag => { const e = Object.assign(new EventTarget(), { tag, children: [], style: { setProperty() {} }, dataset: {}, value: '', hidden: false, setAttribute() {}, append(...c) { for (const x of c) { e.children.push(x); x.parent = e; } }, replaceChildren(...c) { e.children = c; }, remove() { const L = e.parent?.children; if (L) L.splice(L.indexOf(e), 1); } }); let own = ''; Object.defineProperty(e, 'textContent', { get: () => own + e.children.map(c => c.textContent).join(''), set: v => { own = String(v); e.children.length = 0; } }); return e; };
  const p = { posts: [], done: [], prefs: { musicEnabled: true, soundEnabled: true, muted: false, soundVolume: 50, masterVolume: 100 }, urls: 0 }, frames = [];
  const win = Object.assign(new EventTarget(), { Audio, Blob, atob, navigator: {}, innerHeight: 800, roAudio: { get: () => p.prefs }, URL: { createObjectURL: () => `blob:${++p.urls}`, revokeObjectURL() {} }, requestAnimationFrame: f => frames.push(f), cancelAnimationFrame() { frames.length = 0; } }), doc = Object.assign(new EventTarget(), { hidden: false, createElement: make }); globalThis.window = win;
  let id = 0; const home = make('div'); p.home = home; p.win = win; p.doc = doc;
  p.c = openNpcChat({ npc: { id: 5, name: '某人' }, doc, win, home, uuid: () => `id${++id}`, post: async b => { p.posts.push(b); }, act() {}, stay() {}, done: r => p.done.push(r.why), liveVoice: true, rules: { idle: 1e6, typing: 1e6, part: 10, answer: 1e6, step: 1, keep: 20, reach: 60, least: 400, live: 30, gap: 60 }, ...more });
  p.push = npcChat => win.dispatchEvent(Object.assign(new Event('native:social'), { detail: { npcChat: { commandId: 'id1', ...npcChat } } })); p.part = (part, of, from, n, timed = true) => p.push({ live: { part, of, from, n, audio: 'T2dnUw==', ...(timed && { starts: Array.from({ length: n }, (_, i) => i / 10) }) } }); p.tick = at => { Audio.last.currentTime = at; for (const f of frames.splice(0)) f(); };
  const all = e => [e, ...e.children.flatMap(all)]; p.row = () => all(home).filter(e => e.className === 'npc').at(-1); p.shown = () => (p.row()?.children ?? []).filter(s => s.style.opacity !== '0').map(s => s.textContent).join(''); await null; return p;
}
const later = ms => new Promise(done => setTimeout(done, ms));
test('手機：聲音夠快，字跟著聲音一段一段出來；說完才道別離開', async () => {
  const p = await phone(); assert.equal(p.posts[0].hear, true); p.push({ text: REPLY, mood: 'calm', left: 0, end: true, live: true }); assert.equal(p.row(), undefined, '先等第一段');
  p.part(0, 2, 0, 7); assert.equal(p.shown(), '今'); p.tick(0.35); assert.equal(p.shown(), '今天風很'); p.part(1, 2, 7, 6); assert.equal(Audio.last.log.length, 1, '第一段還在說'); Audio.last.end(); assert.equal(Audio.last.log.length, 2); assert.equal(p.shown(), '今天風很大喔。帽'); await later(50); assert.deepEqual(p.done, []); Audio.last.end(); assert.equal(p.shown(), REPLY); await later(50); assert.deepEqual(p.done, ['end']); assert.ok(!p.posts.some(b => b.op === 'hush'));
});
test('手機：聲音慢就先出字，到了再播；後面的段失敗或沒來，字也不會少', async () => {
  const p = await phone(); p.push({ text: REPLY, mood: 'calm', left: 9, live: true }); await later(45); assert.equal(p.shown(), REPLY); p.part(0, 2, 0, 7); assert.equal(Audio.last.log.length, 1); assert.equal(p.shown(), REPLY); p.c.close();
  const q = await phone(); q.push({ text: REPLY, mood: 'calm', left: 9, live: true }); q.part(0, 2, 0, 7); q.push({ live: { part: -1 } }); assert.notEqual(q.shown(), REPLY); Audio.last.end(); assert.equal(q.shown(), REPLY); q.c.close();
  const r = await phone(); r.push({ text: REPLY, mood: 'calm', left: 9, live: true }); r.part(0, 2, 0, 7); Audio.last.end(); await later(80); assert.equal(r.shown(), REPLY, '斷線'); r.c.close();
  const e = await phone(); e.push({ text: REPLY, mood: 'calm', left: 9, live: true }); await null; e.part(0, 2, 0, 7, false); Audio.last.duration = 1.5; e.tick(0.7); assert.equal(e.shown(), '今天風很', '沒有時間軸：照長度估'); Audio.last.end(); assert.equal(e.shown(), '今天風很大喔。'); e.c.close();
  const s = await phone(); s.push({ text: REPLY, mood: 'calm', left: 9, live: true }); s.push({ live: { part: -1 } }); assert.equal(s.shown(), REPLY, '一段都沒有'); s.c.close();
});
test('手機：靜音、切走、關窗就停聲並請伺服器停；一開始就靜音不要聲音；被擋播也只出字', async () => {
  for (const [name, cut, op] of [['靜音', p => { p.prefs.muted = true; p.win.dispatchEvent(new Event('ro-audio-change')); }, 'hush'], ['切走', p => { p.doc.hidden = true; p.doc.dispatchEvent(new Event('visibilitychange')); }, 'hush'], ['關窗', p => p.c.close(), 'bye']]) {
    const p = await phone(); p.push({ text: REPLY, mood: 'calm', left: 9, live: true }); p.part(0, 2, 0, 7); cut(p); assert.equal(Audio.last.paused, true, name); assert.equal(p.posts.at(-1).op, op, name); if (op === 'hush') assert.equal(p.shown(), REPLY, name); const n = Audio.last.log.length; p.part(1, 2, 7, 6); assert.equal(Audio.last.log.length, n, name); p.c.close();
  }
  const b = await phone(); Audio.block = true; b.push({ text: REPLY, mood: 'calm', left: 9, live: true }); b.part(0, 2, 0, 7); await later(5); assert.equal(b.shown(), REPLY); b.c.close();
  const off = await phone({ liveVoice: false }); assert.equal(off.posts[0].hear, undefined); off.c.close();
});
