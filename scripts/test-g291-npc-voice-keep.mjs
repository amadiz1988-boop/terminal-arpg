// G8L-291 付過錢的聲音存硬碟、同一種問題重用說過的回答：假的聲音和模型，不連外、不花錢。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MOST, START, createAnswers, shareable } from '../ops/ro-stack/npc-answers.mjs';
import { kinOf } from '../ops/ro-stack/npc-backup.mjs';
import { createNpcChat, summary } from '../ops/ro-stack/npc-chat.mjs';
import { voiceCost } from '../ops/ro-stack/npc-live-voice.mjs';
import { createVoiceStore, voiceKey } from '../ops/ro-stack/npc-voice-store.mjs';

const TWD = 32.5, V1 = 'a'.repeat(32), V2 = 'b'.repeat(32), temp = () => mkdtempSync(join(tmpdir(), 'npc-keep-')), clean = dir => rmSync(dir, { recursive: true, force: true }), clip = (n = 100, starts = [0, 1]) => ({ audio: Buffer.alloc(n, 7).toString('base64'), starts });
const RULES = { v: 1, female: 'F', male: 'M', moreFemale: 'f', moreMale: 'm', toneFemale: 'tf', toneMale: 'tm', swear: ['靠北'], bad: ['川普'], re: { crisis: '不想活', internal: '金鑰', ident: '你是ai', math: '\\d\\+\\d', task: '寫程式', link: 'https?:', social: '加我', socialShort: '(^|\\s)ig:', domain: '[a-z]+\\.com' } };
const person = id => ({ id, name: `阿${'甲乙丙'[id - 5]}`, sex: '男', who: [['人', '甲']], why: ['來玩', '甲'], traits: '穩重', likes: '茶', hates: '雨', style: '短', never: '罵人', tag: [], look: [], habit: [], rel: [], ex: [], bye: ['掰掰囉'], say: Object.fromEntries(['ident', 'internal', 'task', 'item', 'blocked', 'news', 'crisis', 'limit', 'leave', 'fallback'].map(k => [k, ['嗯，先這樣。']])) });
const spoken = text => `data: ${JSON.stringify({ chunk_seq: 0, chunk_audio_offset_sec: 0, audio_base64: Buffer.concat([Buffer.from('OggS'), Buffer.alloc(24), Buffer.from('OpusHead'), Buffer.from(text)]).toString('base64'), alignment: { segments: [{ text, start: 0, end: 2 }] } })}\n\n`;
async function rig({ dir = temp(), config = {}, reply = () => '今天風很大喔。', voiceOf = () => V1, backup, facts = [] } = {}) {
  writeFileSync(join(dir, 'rules.json'), JSON.stringify(RULES)); writeFileSync(join(dir, 'config.json'), JSON.stringify({ enabled: true, liveVoice: true, chatsPerDay: 99, ...config })); if (backup) writeFileSync(join(dir, 'backup.json'), JSON.stringify(backup));
  const w = { dir, t: Date.UTC(2026, 11, 29, 4), sent: [], paid: [], asked: [] };
  const fetch = async (url, init) => { const body = JSON.parse(init.body); if (url.includes('fish.audio')) { w.paid.push(body); return { ok: true, status: 200, text: async () => spoken(body.text) }; } const msg = /<comment>(.*?)<\/comment>/.exec(body.messages.at(-1).content)?.[1] ?? ''; w.asked.push(msg); return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: reply(msg, w.asked.length), mood: 'happy' }) } }], usage: {} }) }; };
  w.chat = await createNpcChat({ dir, people: [person(5), person(6)], key: 'k', voiceKey: 'fish', fetch, fixedVoice: Object.assign(() => undefined, { voice: voiceOf }), player: () => facts, now: () => w.t, roll: () => 0, warn: () => {}, send: (account, data) => w.sent.push(data) });
  w.post = async (body, id = 7, name = '小明') => { await w.chat.handle({ accountId: id, characterId: id * 10, characterName: name }, { headers: { 'content-type': 'application/json' }, resume() {} }, { requestBody: async () => ({ commandId: randomUUID(), hear: true, ...body }) }); for (let k = 0; k < 8; k++) { for (let n = 0; n < 10; n++) await new Promise(setImmediate); await w.chat.saved(); } };
  w.open = (id, name, npc = 5) => w.post({ op: 'open', npc }, id, name); w.say = (text, id, name) => w.post({ op: 'say', text }, id, name); w.text = () => w.sent.findLast(s => s.text !== undefined).text; w.used = () => JSON.parse(readFileSync(join(dir, 'usage.json'), 'utf8')); w.files = () => readdirSync(join(dir, 'voice-keep')); return w;
}

test('存硬碟：重開後照樣用，不付錢、不扣額度，省下多少記得到', async () => {
  const a = await rig(); await a.open(); assert.equal(a.paid.length, 1); assert.equal(a.files().length, 1); const spent = a.used().voiceOut.twd; assert.ok(spent > 0);
  const b = await rig({ dir: a.dir, config: { liveVoiceDailyTwd: spent } }); await b.open(8); assert.equal(b.paid.length, 0); const live = b.sent.findLast(s => typeof s.live === 'object').live; assert.deepEqual([live.part, live.starts.length, live.audio.length > 0], [0, 7, true]); // 額度剛好用完也聽得到
  const v = b.used().voiceOut; assert.equal(v.twd, spent); assert.equal(b.used().people[8].voiceTwd ?? 0, 0); assert.ok(Math.abs(v.savedTwd - voiceCost('今天風很大喔。', TWD)) < 1e-9); assert.equal(v.reused, 1); assert.ok(summary(b.used()).voiceOut.savedTwd > 0);
  const c = await rig({ dir: a.dir, voiceOf: () => V2 }); await c.open(); assert.equal(c.paid.length, 1, '換了聲音就不是同一句'); clean(a.dir);
});
test('檔案和檔名都看不出說了什麼、誰聽的；句子裡有角色名就不存', async () => {
  const w = await rig({ reply: () => '小明，坐下來喝茶。' }); await w.open(); assert.equal(w.paid[0].text, '你，坐下來喝茶。'); assert.equal(w.files().length, 0);
  const k = await rig(); await k.open(); const [name] = k.files(), head = readFileSync(join(k.dir, 'voice-keep', name), 'utf8').split('\n')[0]; assert.match(name, /^[0-9a-f]{64}\.voice$/); assert.deepEqual(Object.keys(JSON.parse(head)), ['v', 'sum', 'starts']); clean(w.dir); clean(k.dir);
});
test('壞檔當沒有，重做一次；關掉（0）就不存', async () => {
  const a = await rig(); await a.open(); const f = join(a.dir, 'voice-keep', a.files()[0]), good = readFileSync(f); good[good.length - 1] ^= 1; writeFileSync(f, good);
  const b = await rig({ dir: a.dir }); await b.open(); assert.equal(b.paid.length, 1); const c = await rig({ dir: a.dir }); await c.open(); assert.equal(c.paid.length, 0, '重做的是好的'); clean(a.dir);
  const off = await rig({ config: { liveVoiceKeepMB: 0 } }); await off.open(); assert.throws(() => off.files()); clean(off.dir);
});
test('容量：滿了先刪最久沒用的；硬碟快滿就不寫；寫不進去不出錯；留下的半成品會清掉', async () => {
  const dir = temp(); let t = 1e12; const store = createVoiceStore({ dir, max: 1000, spare: 0, now: () => (t += 1000), warn: () => {} }), key = n => voiceKey([n]); await store.put(key(0), clip(150)); await store.put(key(1), clip(150)); await store.put(key(2), clip(150)); assert.ok(await store.get(key(0))); await store.put(key(3), clip(150)); await store.put(key(4), clip(150));
  assert.deepEqual([await store.get(key(1)), Boolean(await store.get(key(0))), Boolean(await store.get(key(4)))], [null, true, true]); assert.ok(readdirSync(dir).length <= 4);
  await store.put(key(9), clip(5000)); assert.equal(await store.get(key(9)), null); writeFileSync(join(dir, 'x.tmp'), 'x');
  const full = createVoiceStore({ dir, spare: 10, free: async () => 9, warn: () => {} }); assert.ok(await full.get(key(0))); assert.ok(!readdirSync(dir).includes('x.tmp')); await full.put(key(7), clip()); assert.equal(await full.get(key(7)), null);
  const bad = createVoiceStore({ dir, spare: 0, free: async () => { throw new Error('x'); }, warn: () => {} }); await bad.put(key(8), clip()); await bad.idle(); clean(dir);
});

test('哪些問題算同一種：認得才算，差一點都交給模型', () => {
  for (const [key, L] of Object.entries({ food: ['你最喜歡吃什麼', '可以告訴我你平常愛吃什麼嗎？', '喜歡吃什麼呀你'], fear: ['你怕什麼', '欸你最怕什麼東西'], hobby: ['你有什麼興趣', '你平常喜歡做什麼'], habit: ['你平常都在做什麼'], who: ['請問怎麼稱呼'], dream: ['你有夢想嗎'] })) for (const t of L) assert.equal(kinOf(t), key, t);
  for (const t of ['你也喜歡吃什麼嗎', '為什麼喜歡', '你今天吃什麼', '你平常吃什麼', '他怕什麼', '我喜歡吃什麼', '你怕我嗎', '你不喜歡吃什麼', '你喜歡什麼花', '你們喜歡吃什麼', '你在做什麼', '你喜歡誰', '那你呢', '阿甲', '']) assert.equal(kinOf(t, '阿甲'), null, t);
});
test('只收換誰聽都對的：名字、等級、職業、地方、時間天氣、接著講的都不收', () => {
  assert.ok(shareable('熱湯配黑麥麵包，最暖胃了。')); assert.ok(shareable('烤魚，要烤到皮脆。你呢？'));
  for (const t of ['小明，我愛吃烤魚。', '你看起來餓了。', '今天想喝熱湯。', '外面下雨，喝湯最好。', '像剛說的，熱湯。', '我也喜歡烤魚。', '等級 30 才吃得到。', '三十級的人才懂。', '當巫師的都愛甜食。', '阿乙煮的湯最好喝。', '嗯。', '冒險者都愛吃肉。', '再來一碗熱湯。']) assert.equal(shareable(t, { name: '小明', others: ['阿乙'], facts: ['跟你說話的冒險者：當巫師，等級 30'] }), false, t);
});
const FOOD = ['烤魚，皮要脆。', '熱湯配黑麥麵包。', '甜的都行，蜂蜜糕最好。', '鹹肉飯，加很多蔥。', '蘋果，咬下去有聲音的。', '起司，放得久的那種。'];
test('同一種問題：湊滿幾種說法才重用；同一個人不重複聽到；重開後還在；不存玩家的話和帳號', async () => {
  const dir = temp(), on = { config: { reuseAnswers: true, liveVoice: false } }; let n = 0; const w = await rig({ dir, ...on, reply: msg => (msg ? FOOD[n++ % FOOD.length] : '風聲真好聽。') });
  for (let id = 1; id <= START; id++) { await w.open(id); await w.say(id % 2 ? '欸你最喜歡吃什麼呀' : '可以告訴我你愛吃什麼嗎', id); } const asked = () => w.asked.filter(Boolean).length; assert.equal(asked(), START, '還不夠多：每次都問模型');
  await w.open(9); await w.say('你平常喜歡吃什麼', 9); assert.equal(asked(), START); const first = w.text(); assert.ok(FOOD.includes(first)); assert.equal(w.used().saved.again, 1);
  await w.say('你愛吃什麼東西', 9); assert.equal(asked(), START + 1, '同一場再問一次：交給模型'); const heard = new Set([first]); for (let k = 0; k < START - 1; k++) { await w.open(9); await w.say('你平常喜歡吃什麼', 9); assert.ok(!heard.has(w.text())); heard.add(w.text()); }
  const before = asked(); await w.open(9); await w.say('你平常喜歡吃什麼', 9); assert.equal(asked(), before + 1, '都聽過了：交給模型');
  await w.open(10, '小明', 6); await w.say('你平常喜歡吃什麼', 10); assert.equal(asked(), before + 2, '別的 NPC 不共用');
  const raw = readFileSync(join(dir, 'answers.json'), 'utf8'); assert.doesNotMatch(raw, /小明|愛吃什麼|喜歡|accountId/); assert.deepEqual(Object.keys(JSON.parse(raw).people['5']), ['food']); assert.ok(JSON.parse(raw).people['5'].food.length <= MOST);
  const again = await rig({ dir, ...on }); await again.open(20); await again.say('你平常喜歡吃什麼', 20); assert.equal(again.asked.filter(Boolean).length, 0, '重開後還在'); clean(dir);
});
test('只收一開口就問的：聊過別的才問，回答可能接著前面的話，不收', async () => {
  const w = await rig({ config: { reuseAnswers: true, liveVoice: false }, reply: () => FOOD[0] }); await w.open(); await w.say('我剛從海邊回來'); await w.say('你平常喜歡吃什麼'); assert.ok(!readdirSync(w.dir).includes('answers.json')); await w.open(8); await w.say('你平常喜歡吃什麼', 8); assert.ok(readdirSync(w.dir).includes('answers.json')); clean(w.dir);
});
test('預設關：不存也不用；難過、心裡有疙瘩、要走的時候不用；擋字清單變嚴就不再說', async () => {
  const off = await rig({ config: { liveVoice: false }, reply: () => FOOD[0] }); for (let id = 1; id <= 6; id++) { await off.open(id); await off.say('你平常喜歡吃什麼', id); } assert.equal(off.asked.filter(Boolean).length, 6); assert.ok(!readdirSync(off.dir).includes('answers.json')); clean(off.dir);
  const dir = temp(); writeFileSync(join(dir, 'answers.json'), JSON.stringify({ v: 1, people: { 5: { food: FOOD.slice(0, 4).map(t => ['happy', t]) } } })); const w = await rig({ dir, config: { reuseAnswers: true, liveVoice: false, tap: true } }), n = () => w.asked.filter(Boolean).length;
  await w.post({ op: 'open', npc: 5, by: 'player', cold: 2 }, 1); await w.say('你平常喜歡吃什麼', 1); assert.equal(n(), 1, '鬧彆扭'); await w.open(2); await w.say('我好難過', 2); await w.say('你平常喜歡吃什麼', 2); assert.equal(n(), 3, '難過'); await w.open(3); await w.say('你平常喜歡吃什麼', 3); assert.equal(n(), 3);
  writeFileSync(join(dir, 'answers.json'), JSON.stringify({ v: 1, people: { 5: { food: [['calm', '靠北好吃。'], ...FOOD.slice(0, 3).map(t => ['happy', t])] } } })); const strict = await rig({ dir, config: { reuseAnswers: true, liveVoice: false } }); await strict.open(4); await strict.say('你平常喜歡吃什麼', 4); assert.equal(strict.asked.filter(Boolean).length, 1, '剩不到幾種就不用'); clean(dir);
  const broken = temp(); writeFileSync(join(broken, 'answers.json'), '{壞'); const b = await createAnswers({ file: join(broken, 'answers.json'), warn: () => {} }); assert.equal(b.pick(1, 5, 'food', () => true), null); assert.equal(b.keep(1, 5, 'food', { text: FOOD[0] }), true); assert.equal(b.keep(1, 5, 'food', { text: '烤魚，皮要很脆。' }), false, '幾乎一樣的不收'); await b.saved(); clean(broken);
});
