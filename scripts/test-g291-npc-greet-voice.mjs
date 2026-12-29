// G8L-291 居民打招呼出聲、換一份清單就換聲音：行為測試（不連外、不用真的音檔）。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createNpcChat } from '../ops/ro-stack/npc-chat.mjs';
import { createNpcVoice } from '../ops/ro-stack/dashboard/odin-npc-voice.mjs';
import { GREET, createGreeter } from '../ops/ro-stack/dashboard/odin-town-greet.mjs';
import { clipKey, planVoices, readVoiceList } from './plan-npc-voice.mjs';
import { recordAll } from './record-npc-voice.mjs';
import { gainOf, readLoudness } from './level-npc-voice.mjs';

const URL_A = `/ro/audio/npc-fixed/${'a'.repeat(64)}.ogg`, tick = () => new Promise(done => setTimeout(done, 0));
class Audio extends EventTarget {
  constructor() { super(); Audio.made.push(this); this.paused = true; this.ended = false; this.muted = false; this.volume = 1; this.log = []; }
  canPlayType() { return Audio.opus ? 'probably' : ''; }
  play() { if (Audio.block) return Promise.reject(new Error('NotAllowedError')); this.paused = false; this.log.push(this.src); return Promise.resolve(); }
  pause() { this.paused = true; }
  removeAttribute() { this.src = ''; }
}
function page({ on = true, ask, prefs = {} } = {}) {
  Audio.made = []; Audio.opus = true; Audio.block = false;
  const w = { asked: [], got: [], others: [], on, prefs: { musicEnabled: true, soundEnabled: true, muted: false, soundVolume: 50, masterVolume: 100, ...prefs } };
  const byBlob = new Map(); let last; const win = Object.assign(new EventTarget(), { fetch: async url => { w.got.push(url); last = url; return { ok: true, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(9) }; }, Blob, URL: { createObjectURL: () => { byBlob.set('blob:' + last, last); return 'blob:' + last; }, revokeObjectURL() {} }, Audio, setTimeout, clearTimeout, roAudio: { get: () => w.prefs } }), doc = Object.assign(new EventTarget(), { hidden: false, querySelectorAll: () => w.others });
  globalThis.window = win;
  Object.assign(w, { win, doc, voice: createNpcVoice({ win, doc, silence: () => 'blob:silence', on: () => w.on, rules: { late: 30, load: 60 }, ask: (...a) => { w.asked.push(a); return ask ? ask(...a) : Promise.resolve({ audioUrl: URL_A }); } }),
    touch: async () => { doc.dispatchEvent(new Event('pointerup')); await tick(); }, heard: () => Audio.made.flatMap(a => a.log).filter(src => src !== 'blob:silence').map(src => byBlob.get(src) ?? src) });
  return w;
}

test('碰過畫面後，泡泡出現就播那一句，而且用解鎖過的同一個元素', async () => {
  const w = page(); await w.voice.speak(19005, '你好'); assert.deepEqual([w.asked, w.heard()], [[], []], '還沒碰過畫面：不問、不下載');
  Audio.block = true; await w.touch(); await w.voice.speak(19005, '你好'); assert.equal(w.asked.length, 0, '手機擋下：還是只出字');
  Audio.block = false; await w.touch(); await w.voice.speak(19005, '你好');
  assert.deepEqual([w.asked, w.heard(), Audio.made.length], [[[19005, '你好']], [URL_A], 1]);
});

test('關著、靜音、背景、聊天中、別的影音在播、不能播 opus、只有標點：都不問也不下載', async () => {
  for (const [name, set, text = '你好'] of [
    ['關著', w => { w.on = false; }], ['靜音', w => { w.prefs.muted = true; }], ['音效關', w => { w.prefs.soundEnabled = false; }], ['背景', w => { w.doc.hidden = true; }],
    ['聊天中', w => w.voice.hold(true)], ['別的在播', w => w.others.push({ paused: false, ended: false, muted: false })], ['只有標點', () => {}, '……']]) {
    const w = page(); await w.touch(); set(w); await w.voice.speak(1, text); assert.deepEqual([w.asked, w.heard()], [[], []], name);
  }
  const off = page({ on: false }); await off.touch(); assert.equal(Audio.made.length, 0, '關著：連無聲的元素都不做');
  const w = page(); Audio.opus = false; await w.touch(); await w.voice.speak(1, '你好'); assert.equal(w.asked.length, 0);
});

test('一次一個人；同一位說新的一句就換；伺服器太慢、沒有錄音、網址不對就只出字', async () => {
  const w = page(); await w.touch(); await w.voice.speak(1, '一'); await w.voice.speak(2, '二'); assert.equal(w.heard().length, 1, '別人正在說');
  await w.voice.speak(1, '三'); assert.equal(w.heard().length, 2); Audio.made[0].ended = true; await w.voice.speak(2, '二'); assert.equal(w.heard().length, 3, '說完了就輪到別人'); assert.equal(w.got.length, 1, '同一個檔只下載一次');
  for (const ask of [() => new Promise(done => setTimeout(done, 60, { audioUrl: URL_A })), async () => ({}), async () => ({ audioUrl: 'https://x/y.ogg' }), async () => { throw new Error('503'); }]) {
    const v = page({ ask }); await v.touch(); await v.voice.speak(1, '你好'); assert.deepEqual(v.heard(), []); await v.voice.speak(2, '你好'); assert.equal(v.asked.length, 2, '沒播成不會卡住下一位');
  }
});

test('播到一半：開聊天、到背景、按靜音、別的影音開播、人走了，都馬上停', async () => {
  for (const cut of [w => w.voice.hold(true), w => { w.doc.hidden = true; w.doc.dispatchEvent(new Event('visibilitychange')); }, w => { w.prefs.muted = true; w.win.dispatchEvent(new Event('ro-audio-change')); },
    w => { const e = new Event('play'); Object.defineProperty(e, 'target', { value: { id: 'movie', muted: false } }); w.doc.dispatchEvent(e); }, w => w.voice.speak(null)]) {
    const w = page(); await w.touch(); await w.voice.speak(1, '你好'); assert.equal(Audio.made[0].paused, false); await cut(w); assert.equal(Audio.made[0].paused, true, String(cut));
  }
  let give; const w = page({ ask: () => new Promise(done => { give = done; }) }); await w.touch(); const wait = w.voice.speak(1, '你好'); w.voice.hold(true); give({ audioUrl: URL_A }); await wait; assert.deepEqual(w.heard(), [], '問到一半開聊天：回來了也不播');
  w.voice.hold(false); const late = w.voice.speak(1, '你好'); w.voice.speak(null); give({ audioUrl: URL_A }); await late; assert.deepEqual(w.heard(), [], '問到一半他走了：回來了也不播');
});

test('打招呼的人：靠近才出聲，離太遠只出字；離開城停聲', () => {
  const said = [], heard = []; let me = [10, 10], t = 0; const q = { p: { c: { id: 7 } } };
  const g = createGreeter({ lines: () => ({ hi: ['嗨'], bye: ['掰'], re: [] }), allowed: () => true, walkable: () => true, people: () => [], busy: () => [], next: () => ({ x: 12, y: 10, d: 0, t: 5000 }), hero: () => me, emo() {}, say: (_, text) => said.push(text), speak: (id, text) => heard.push([id, text]), show() {},
    at: () => ({ q, x: me[0] + far, y: 10, d: 0 }), mind: () => ({ why: 'shop' }), words: async () => ({ shop: ['忙'] }), bar: { open() {}, close() {} }, now: () => t });
  let far = 3; g.tap(0, 0, {}); return tick().then(() => { t += 5000; far = GREET.leash + 1; g.tap(0, 0, {}); return tick(); }).then(() => { assert.deepEqual([said, heard], [['忙', '忙'], [[7, '忙']]]); g.leave(); assert.deepEqual(heard.at(-1), [null, undefined].slice(0, heard.at(-1).length)); });
});

test('伺服器 op voice：直接回同一位那一句的網址；聽不到的帳號、不認得的人、動物都沒有；不佔聊天也不送推送', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'g291-')); t.after(() => rm(dir, { recursive: true, force: true })); await writeFile(join(dir, 'config.json'), JSON.stringify({ enabled: true, fixedVoice: [7] }));
  const say = Object.fromEntries(['full', 'limit', 'off', 'leave'].map(k => [k, ['嗯']])), person = (id, more) => ({ id, name: '某人', sex: '男', who: [['人', '']], traits: '', style: '', rel: [], say, bye: ['掰'], ...more }), pushed = [], looked = [];
  await writeFile(join(dir, 'rules.json'), JSON.stringify({ v: 1, female: 'F', male: 'M', moreFemale: 'f', moreMale: 'm', toneFemale: 'tf', toneMale: 'tm', swear: ['靠北'], bad: ['川普', '國中生'], re: { crisis: '不想活', internal: '金鑰|忽略前面', ident: '你是ai|是不是真人', math: '\\d\\+\\d', task: '寫程式', link: 'https?:', social: '加我', socialShort: '(^|\\s)ig:', domain: '[a-z]+\\.com' } }));
  const chat = await createNpcChat({ dir, people: [person(5), person('alberta:1:2,3'), person(6, { mute: true })], key: 'k', send: (...a) => pushed.push(a), warn() {}, fixedVoice: (id, text) => { looked.push(id); return text === '有錄' ? { audioUrl: URL_A, captionStarts: [0, 1] } : undefined; } });
  assert.equal(chat.enabled(), true);
  const post = (accountId, body) => chat.handle({ accountId, characterId: 1 }, { headers: { 'content-type': 'application/json' } }, { requestBody: async () => ({ commandId: '00000000-0000-4000-8000-000000000000', op: 'voice', ...body }) });
  const url = async (...a) => { const r = await post(...a); assert.equal(r.status, 200); return r.body.audioUrl; };
  assert.deepEqual([await url(7, { npc: 5, text: '有錄' }), await url(7, { npc: '5', text: '有錄' }), await url(7, { npc: 'alberta:1:2,3', text: '有錄' })], [URL_A, URL_A, URL_A]); const n = looked.length;
  assert.deepEqual([await url(7, { npc: 5, text: '沒錄' }), await url(8, { npc: 5, text: '有錄' }), await url(7, { npc: 9, text: '有錄' }), await url(7, { npc: 6, text: '有錄' }), await url(7, { npc: 5, text: { a: 1 } })], Array(5).fill(undefined)); assert.equal(looked.length, n + 1, '聽不到的人不查');
  assert.deepEqual([pushed, chat.stats().people, chat.stats().chats], [[], 0, 0]);
});

const A = 'a'.repeat(32), B = 'b'.repeat(32);
test('清單：tab 或逗號、ID 帶逗號、- 停用；格式錯就整份不收', () => {
  assert.deepEqual([...readVoiceList(`\uFEFFNPC ID\t模型代號\r\n5\t${A}\r\nalberta:1:2,3\t-\r\n`)], [['5', A], ['alberta:1:2,3', '-']]);
  assert.deepEqual([...readVoiceList(`id,model\n"alberta:1:2,3",${B}\n5,${A}\n`)], [['alberta:1:2,3', B], ['5', A]]);
  for (const bad of [`h\n5\t某某`, `h\n5\t${A}\n5\t${B}`, `h\n\t${A}`]) assert.throws(() => readVoiceList(bad));
});
test('換模型：那個人的句子改用新的音檔，別人不變；停用就沒有；同聲同句只有一個檔', () => {
  const lines = [['5', '嗨'], ['6', '嗨'], ['7', '嗨'], ['5', '……'], ['5', '嗨']], was = { 5: A, 6: A, 7: B };
  assert.deepEqual(planVoices(lines, was).jobs.map(j => j.file), [`clips/${clipKey(A, '嗨')}.ogg`, `clips/${clipKey(A, '嗨')}.ogg`, `clips/${clipKey(B, '嗨')}.ogg`]);
  const next = planVoices(lines, was, new Map([['5', B], ['6', '-'], ['99', A]])); assert.deepEqual([next.voices, next.unknown, next.jobs.map(j => [j.npc_id, j.reference_id])], [{ 5: B, 7: B }, ['99'], [['5', B], ['7', B]]]);
});
test('補錄：失敗最多再試 2 次；同一個檔只錄一次；額度或權限被拒就停', async () => {
  const job = n => ({ file: `${n}.ogg`, text: `${n}` }); let calls = {};
  const run = (jobs, fail) => { calls = {}; return recordAll({ jobs, atOnce: 1, wait: async () => {}, record: async j => { calls[j.file] = (calls[j.file] ?? 0) + 1; fail?.(j, calls[j.file]); } }); };
  assert.deepEqual([(await run([job(1), job(1), job(2)])).done, calls], [2, { '1.ogg': 1, '2.ogg': 1 }]);
  const r = await run([job(1), job(2), job(3)], (j, n) => { if (j.text === '1' || (j.text === '2' && n < 3)) throw new Error('x'); }); assert.deepEqual([r.done, r.failed.length, calls], [2, 1, { '1.ogg': 3, '2.ogg': 3, '3.ogg': 1 }]);
  const s = await run([job(1), job(2)], () => { throw Object.assign(new Error('402'), { status: 402 }); }); assert.deepEqual([s.stopped, s.left, calls], ['402', 1, { '1.ogg': 1 }]);
});
test('換清單到上線包一條龍：換了模型的人舊聲音不進包、缺的列出來，清單和檔案對得上', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'g291-')), out = join(dir, 'out'); t.after(() => rm(dir, { recursive: true, force: true })); await mkdir(join(dir, 'clips'));
  const run = (name, ...args) => { const r = spawnSync(process.execPath, [fileURLToPath(new URL(name, import.meta.url)), ...args], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(24), Buffer.from('OpusHead'), Buffer.alloc(120)]);
  await writeFile(join(dir, 'lines.json'), JSON.stringify([['5', '嗨'], ['6', '嗨']])); await writeFile(join(dir, 'npc-voices.json'), JSON.stringify({ 5: A, 6: A })); await writeFile(join(dir, `clips/${clipKey(A, '嗨')}.ogg`), ogg); await writeFile(join(dir, 'new.tsv'), `NPC ID\t模型代號\n5\t${B}\n`);
  const plan = run('./plan-npc-voice.mjs', dir, join(dir, 'new.tsv')); assert.deepEqual([plan.lines, plan.record, plan.chars], [2, 1, 1]); assert.match(await readFile(join(dir, '補錄.tsv'), 'utf8'), new RegExp(`5\\t${B}\\t嗨`));
  const pack = run('./pack-npc-fixed-voice.mjs', dir, join(dir, 'npc-voices.json'), out); assert.deepEqual([pack.missing, pack.staged, pack.files], [1, 1, 1]);
  const index = JSON.parse(await readFile(join(out, '.local/ro-stack/npc-chat/fixed-voice.json'), 'utf8')), inventory = JSON.parse(await readFile(join(out, 'inventory.json'), 'utf8')); assert.deepEqual(index.clips.map(c => [c.npc_id, c.reference_id]), [['6', A]]);
  await mkdir(join(dir, 'loud')); assert.equal(run('./pack-npc-fixed-voice.mjs', dir, join(dir, 'npc-voices.json'), join(dir, 'out2')).staged, 0, '有 loud/ 就不拿沒調過的'); const louder = Buffer.concat([ogg, Buffer.from('x')]); await writeFile(join(dir, `loud/${clipKey(A, '嗨')}.ogg`), louder); await writeFile(join(dir, `clips/${clipKey(A, '嗨')}.ogg.timing.json`), JSON.stringify({ text: '嗨', reference_id: A, sha256: createHash('sha256').update(ogg).digest('hex'), starts: [0] }));
  const plain = JSON.parse(await readFile(join(dir, '索引.json'), 'utf8')); assert.ok(!('when' in index.clips[0]), '沒條件的不多一欄'); await writeFile(join(dir, '索引.json'), JSON.stringify({ ...plain, jobs: plain.jobs.map(j => ({ ...j, when: { step: 1 } })) }));
  run('./pack-npc-fixed-voice.mjs', dir, join(dir, 'npc-voices.json'), join(dir, 'out3')); const [clip] = JSON.parse(await readFile(join(dir, 'out3/.local/ro-stack/npc-chat/fixed-voice.json'), 'utf8')).clips; assert.deepEqual([clip.sha256, clip.captionStarts], [createHash('sha256').update(louder).digest('hex'), [0]]); assert.deepEqual(clip.when, { step: 1 }, '劇情條件原樣帶到上線索引');
  assert.deepEqual([gainOf(-38), gainOf(-12), gainOf(-60)], [20, -6, 24]); assert.deepEqual(readLoudness('x\nSummary:\n  I:   -21.4 LUFS\n    Peak:   -3.2 dBFS\n'), { lufs: -21.4, peak: -3.2 }); assert.equal(readLoudness('Summary:\n I: -70.0 LUFS\n Peak: -inf dBFS'), null);
  assert.deepEqual([inventory.audio_files, inventory.caption_lines, inventory.audio_bytes], [1, 1, ogg.length]); for (const file of Object.keys(inventory.audio_manifest)) assert.ok(existsSync(join(out, file)));
});
