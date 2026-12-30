// G8L-211 NPC 劇情接線（ops/ro-stack/npc-story.mjs）和引擎的記號、方向：假故事、假資料庫、假推送。正式文本不准出現在這裡
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { createNpcChat } from '../ops/ro-stack/npc-chat.mjs';
import { createNpcStory, createStoryStore } from '../ops/ro-stack/npc-story.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { emptyProgress, guide, isSideClue, markOf, marksOn, openPart, step } from '../ops/ro-stack/story-engine.mjs';
import { createStory } from '../ops/ro-stack/story-service.mjs';
import { loadStory } from '../ops/ro-stack/story-text.mjs';

const read = name => readFileSync(new URL(`./fixtures/npc-story/${name}`, import.meta.url), 'utf8');
const root = mkdtempSync(join(tmpdir(), 'story3-')); after(() => rmSync(root, { recursive: true, force: true })); let made = 0;
// 第二座城「隔壁村」：給支線 C006；阿湯家裡（室內）的老鐘給支線 C005。P03 是第 1 章的支線謎題
const wide = s => {
  const clue = n => ({ id: `C00${n}`, name: `多的${n}`, chapter: 1, page: `多的內文${n}`, hint: `多的提示${n}` });
  s.c.clues.push(clue(5), clue(6), clue(7)); s.c.puzzles.push({ id: 'P03', chapter: 1, question: '支線的問題？', needs: ['C005', 'C006'], gives: 'C007', text: '支線想通了。' });
  s.t.npcs.push({ id: 'TST-004', name: '老鐘', kind: 'thing', open: '滴答。', asks: [{ id: 'q1', ask: '幾點了？', text: '慢了五分鐘。', gives: ['C005'] }] });
  s.more = { v: 1, town: 'nextmap', name: '隔壁村', status: '定稿', npcs: [{ id: 'NXT-001', name: '阿隔', open: '（假的）隔壁開場。', asks: [{ id: 'q1', ask: '這裡是哪裡？', text: '隔壁。' }, { id: 'q2', ask: '有看到什麼嗎？', text: '有一塊鐵跑過去。', after: 'q1', gives: ['C006'] }] }] };
  s.bind = `${s.bind.trimEnd()}\nTST-004,TST-004,老鐘,測試村,testroom,室內,到得了,否,"testroom:900:5,5",\nNXT-001,NXT-001,阿隔,隔壁村,nextmap,街上,到得了,否,"nextmap:60:5,5",\n`;
};
function write(edit = () => {}, dir = join(root, `s${made++}`)) {
  const s = { t: JSON.parse(read('towns/testmap.json')), c: JSON.parse(read('clues.json')), k: JSON.parse(read('choices.json')), h: JSON.parse(read('chapters.json')), bind: read('npc-bind.csv') }; edit(s);
  mkdirSync(join(dir, 'towns'), { recursive: true });
  for (const [name, body] of [['towns/testmap.json', s.t], ['clues.json', s.c], ['choices.json', s.k], ['chapters.json', s.h], ['npc-bind.csv', s.bind], ...(s.more ? [['towns/nextmap.json', s.more]] : [])]) writeFileSync(join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  return dir;
}
const story = async edit => { const { text, errors } = await loadStory(write(edit), { version: 'x' }); assert.deepEqual(errors, []); return text; };
const base = await story(), big = await story(wide);

// 假資料庫：只認這五種句子，條件（版次、第幾輪）寫了才照做。hang(字)：碰到那種句子先不做，放開才做（像逾時之後才寫進去）
function fakeDb() {
  const progress = new Map(), asked = new Map(), log = []; let held = null, missing = false;
  const one = v => JSON.parse(v.replaceAll("''", "'"));
  async function sql(q) {
    log.push(q); if (missing) throw Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' });
    if (held && q.startsWith(held.word)) { const h = held; held = null; await h.wait; }
    let m;
    if (/^SELECT p\.rev/.test(q)) return '';
    if (/^SELECT 'P'/.test(q)) for (const c of ['clues', 'choices', 'endings']) assert.ok(q.includes(`CAST(${c} AS CHAR)`), 'mysql2 會自己拆開 JSON 欄位');
    if ((m = /^SELECT 'P'.*char_id=(\d+);SELECT/.exec(q))) { const id = Number(m[1]), p = progress.get(id); return [...(p ? [['P', p.run, p.rev, p.clues, p.choices, p.endings]] : []), ...[...asked].filter(([k]) => k.startsWith(`${id}|`)).map(([k, v]) => ['A', ...k.split('|').slice(1), v])].map(r => r.join('\t')).join('\n'); }
    if ((m = /^INSERT IGNORE .* VALUES \((\d+),(\d+),'(.*)','(.*)','(.*)',(\d+)\);SELECT ROW_COUNT\(\);$/.exec(q))) { const id = Number(m[1]); if (progress.has(id)) return '0'; one(m[3]); progress.set(id, { run: Number(m[2]), clues: m[3], choices: m[4], endings: m[5], rev: Number(m[6]) }); return '1'; }
    if ((m = /^UPDATE .* SET run=(\d+),clues='(.*)',choices='(.*)',endings='(.*)',rev=(\d+) WHERE char_id=(\d+) AND rev=(\d+);SELECT ROW_COUNT\(\);$/.exec(q))) { const id = Number(m[6]); if (progress.get(id)?.rev !== Number(m[7])) return '0'; progress.set(id, { run: Number(m[1]), clues: m[2], choices: m[3], endings: m[4], rev: Number(m[5]) }); return '1'; }
    if ((m = /^UPDATE web_story_progress p LEFT JOIN web_story_asked a ON a\.char_id=p\.char_id SET p\.run=(\d+),p\.choices='\{\}',p\.rev=(\d+)(,a\.asked=0)? WHERE p\.char_id=(\d+)(?: AND p\.rev=(\d+))?;SELECT ROW_COUNT\(\);$/.exec(q))) { // 一句裡兩張表一起改；列數＝進度 1 列＋真的有清到的「問過」
      const id = Number(m[4]), p = progress.get(id); if (!p || (m[5] !== undefined && p.rev !== Number(m[5]))) return '0'; let n = 1; Object.assign(p, { run: Number(m[1]), choices: '{}', rev: Number(m[2]) });
      if (m[3]) for (const [k, v] of asked) if (k.startsWith(`${id}|`) && v) { asked.set(k, 0); n++; } return String(n);
    }
    if (/^INSERT INTO web_story_asked/.test(q)) { // 只有還在同一輪的才寫得進去；鎖住進度那一列，跟「重來」不會交錯
      assert.match(q, /asked=web_story_asked\.asked\|VALUES\(asked\);$/); const guard = q.includes(' LEFT JOIN web_story_progress p ON p.char_id=v.char_id WHERE COALESCE(p.run,1)=v.run LOCK IN SHARE MODE ON DUPLICATE KEY UPDATE '); let n = 0;
      for (const [, id, town, npc, v, run] of q.matchAll(/SELECT (\d+)(?: AS char_id)?,'([A-Z]{3})'(?: AS town)?,(\d+)(?: AS npc)?,(\d+)(?: AS asked)?,(\d+)(?: AS run)?/g)) { n++; if (guard && (progress.get(Number(id))?.run ?? 1) !== Number(run)) continue; const k = `${id}|${town}|${npc}`; asked.set(k, ((asked.get(k) ?? 0) | Number(v)) >>> 0); } assert.ok(n); return '';
    }
    throw new Error(`不認得的句子 ${q.slice(0, 40)}`);
  }
  return { sql, log, progress, asked, hang: (word, wait) => { held = { word, wait }; }, gone: v => { missing = v; } };
}
const ON = { enabled: true, towns: ['testmap'] };
async function rig({ config = ON, edit, db = fakeDb(), dir = join(root, `r${made++}`), ...rest } = {}) {
  const set = c => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'config.json'), typeof c === 'string' ? c : JSON.stringify(c)); };
  write(edit, join(dir, 'v1')); writeFileSync(join(dir, 'current.json'), JSON.stringify({ v: 1, version: 'v1' })); if (config) set(config);
  const w = { edit, db, dir, set, sent: [], logs: [], at: { map: 'testmap', x: 10, y: 10 }, me: { accountId: 7, characterId: 70 } };
  w.api = await createNpcStory({ dir, sql: db.sql, where: () => w.at, warn: (...a) => w.logs.push(a.join(' ')), send: (to, data) => w.sent.push({ to, data: JSON.parse(JSON.stringify(data)) }), ...rest });
  w.post = (body, me = w.me) => w.api.handle(me, { commandId: randomUUID(), ...body });
  w.do = async (body, me) => { const r = w.post(body, me); assert.equal(r.status, 202, JSON.stringify(r)); for (const t = Date.now(); Date.now() - t < 3000;) { const hit = w.sent.findLast(m => m.data.commandId === r.body.commandId); if (hit) return hit.data; await turn(); } throw new Error('沒有結果'); };
  w.ask = (npc, ask, me) => w.do({ op: 'ask', npc, ask }, me); return w;
}
const settle = async () => { for (let i = 0; i < 50; i++) await turn(); };

void test('關著＝跟今天一樣：沒有設定檔、enabled 不是 true、設定壞掉：沒有欄位、不受理、0 SQL、不讀文本、不擋聊天', async () => {
  for (const config of [null, {}, { enabled: 'yes', towns: ['testmap'] }, { enabled: false, towns: ['testmap'] }, '{壞掉', { enabled: true }, { enabled: true, towns: ['nowhere'] }]) {
    const w = await rig({ config }); if (!config?.enabled) writeFileSync(join(w.dir, 'current.json'), '壞掉');
    assert.deepEqual(w.api.capability(w.me), {}); assert.deepEqual(w.post({ op: 'look' }), { status: 503, body: { error: 'story_off' } }); assert.equal(w.api.owns(w.me, 9001), false);
    if (config?.enabled !== true) assert.deepEqual(w.db.log, []); assert.deepEqual(w.sent, []);
  }
  const w = await rig(); assert.equal(w.post({ op: 'look' }, null).status, 401);
});
void test('開關：一座城一座城開；測試帳號另外有自己的城；草稿的城永遠只有測試帳號看得到；室內要另外開；沒開的人點了也不行', async () => {
  const other = { accountId: 8, characterId: 80 }, towns = (w, me) => w.api.capability(me).story?.towns;
  let w = await rig({ edit: wide, config: { enabled: true, towns: ['testmap'], testTowns: ['nextmap'], testers: [7] } });
  assert.deepEqual([towns(w, w.me), towns(w, other), towns(w, { accountId: '7', characterId: '70' })], [['testmap', 'nextmap'], ['testmap'], ['testmap', 'nextmap']]);
  w.at = { map: 'nextmap', x: 5, y: 5 }; assert.equal((await w.do({ op: 'open', npc: 'NXT-001' })).name, '阿隔'); assert.equal((await w.do({ op: 'open', npc: 'NXT-001' }, other)).error, 'story_off'); assert.equal((await w.do({ op: 'look' }, other)).error, 'story_off');
  w.at = { map: 'testroom', x: 5, y: 5 }; assert.equal((await w.do({ op: 'open', npc: 'TST-004' })).error, 'story_off');
  w.set({ enabled: true, towns: ['testmap'], indoor: true }); await w.api.reload(); assert.deepEqual(towns(w, other).sort(), ['testmap', 'testroom']); const clock = await w.do({ op: 'open', spot: 'testroom:900:5,5' }); assert.deepEqual([clock.name, clock.kind], ['老鐘', 'thing']);
  w = await rig({ edit: s => { wide(s); s.more.status = '草稿'; }, config: { enabled: true, towns: ['testmap', 'nextmap'], testers: [7] } }); assert.deepEqual([towns(w, w.me), towns(w, other)], [['testmap', 'nextmap'], ['testmap']]);
  const only = await rig({ config: { enabled: true, testTowns: ['testmap'], testers: [7] } }); assert.deepEqual(only.api.capability(other), {}); assert.equal(only.post({ op: 'look' }, other).status, 503);
});
void test('重讀設定：關掉時正在看的人收到一次 off，之後不受理，進度還在；資料表沒建好就不開；一直沒有計時重讀', async () => {
  const w = await rig(); await w.do({ op: 'look' }); await w.ask('TST-001', 'q1'); await w.ask('TST-001', 'q2'); await w.do({ op: 'look' }, { accountId: 9, characterId: 90 });
  w.set({ enabled: false }); const report = await w.api.reload(); assert.equal(report.enabled, false); assert.deepEqual(w.sent.slice(-2).map(m => [m.to.characterId, m.data]), [[70, { status: 'PUSHED', off: true }], [90, { status: 'PUSHED', off: true }]]);
  const n = w.sent.length; await w.api.reload(); assert.equal(w.sent.length, n); assert.equal(w.post({ op: 'book' }).status, 503);
  w.set(ON); assert.deepEqual(await w.api.reload(), { ok: true, enabled: true, version: 'v1', maps: 1, testMaps: 1 }); assert.deepEqual((await w.do({ op: 'book' })).book.clues.map(c => c.id), ['C001']);
  const none = fakeDb(); none.gone(true); const x = await rig({ db: none }); assert.deepEqual(x.api.capability(x.me), {}); assert.match(x.logs.join(), /019-npc-story\.sql/); none.gone(false); await x.api.reload(); assert.ok(x.api.capability(x.me).story);
});
void test('退回舊版文本：先關、改指回舊版、再開就換得上；直接改會被擋、繼續用新的', async () => {
  const w = await rig(); write(s => { s.t.npcs[1].asks.push({ id: 'q9', ask: '新的問題。', text: '新的回答。' }); }, join(w.dir, 'v2')); const point = version => writeFileSync(join(w.dir, 'current.json'), JSON.stringify({ v: 1, version }));
  point('v2'); assert.equal((await w.api.reload()).version, 'v2'); point('v1'); const no = await w.api.reload(); assert.deepEqual([no.ok, no.enabled, no.version], [false, true, 'v2']);
  w.set({ enabled: false }); await w.api.reload(); w.set(ON); assert.equal((await w.api.reload()).version, 'v1');
});

void test('記號：只有現在去談就拿得到新線索的人；主線 main、支線 side；沒說過話但沒有新線索的不標；一題追一題也算；拿到就熄', async () => {
  const p = emptyProgress(), back = await story(s => { s.t.npcs[0].asks.reverse(); }); assert.deepEqual(marksOn(base, 'testmap', p), { 9001: 'main', 'testmap:111:12,10': 'main', 'testmap:111:20,10': 'main' }, '阿湯要先問 q1 才問得到 q2；阿匙沒說過話但沒有新線索');
  const got = { ...p, clues: [['C001', 1, 1]] }; assert.equal(markOf(base, 'TST-001', got), null); assert.equal(markOf(base, 'TST-001', { ...p, clues: [['C001', 1, 0]] }), 'main', '上一輪的不算有');
  assert.equal(markOf(big, 'NXT-001', p), 'side'); assert.equal(markOf(big, 'TST-004', p), 'side'); assert.equal(markOf(big, 'TST-002', p), null);
  assert.deepEqual(marksOn(base, 'nowhere', p), {}); assert.equal(markOf(back, 'TST-001', p), 'main', '追問寫在前面也找得到');
});
void test('記號：同時有主線和支線只給 main；同一格有兩位也是；還沒決定的選擇只有開了 choose 才算；停用的線索不算；到不了的人不算', async () => {
  const p = emptyProgress(), both = await story(s => { wide(s); s.t.npcs[2].asks[0].gives = ['C005', 'C002']; s.t.npcs[1].asks[0].gives = ['C005']; s.bind = s.bind.replace('"testmap:53:10,10"', '"testmap:53:10,10; testmap:?:12,10"'); });
  assert.equal(markOf(both, 'TST-003', p), 'main'); assert.equal(markOf(both, 'TST-002', p), 'side'); assert.equal(marksOn(both, 'testmap', p)['testmap:111:12,10'], 'main');
  const same = await story(s => { wide(s); s.t.npcs[1].asks[0].gives = ['C001']; s.t.npcs[2].asks[0].gives = ['C005']; s.c.clues[1].retired = true; s.c.puzzles[0].needs = ['C001', 'C003']; s.t.status = s.more.status = '草稿'; s.bind = s.bind.replace('"testmap:53:10,10"', '"testmap:111:12,10"'); }); assert.deepEqual([markOf(same, 'TST-002', p), markOf(same, 'TST-003', p), marksOn(same, 'testmap', p)['testmap:111:12,10']], ['main', 'side', 'main']);
  const solved = { ...p, clues: ['C001', 'C002', 'C003'].map(c => [c, 1, 1]) }; assert.equal(markOf(base, 'TST-002', solved), 'main', 'K1 還沒決定'); assert.equal(markOf(base, 'TST-002', solved, { choose: false }), null); assert.equal(markOf(base, 'TST-002', { ...solved, choices: { K1: 'a' } }), null);
  const aside = await story(s => { s.k.choices.push({ id: 'B1', side: true, npc: 'TST-003', when: { asked: ['q1'] }, text: '要不要扶正？', options: [{ id: 'a', label: '扶正', text: '（好了。）' }, { id: 'b', label: '不管', text: '（斜斜的。）' }] }); }); assert.equal(markOf(aside, 'TST-003', { ...p, clues: [['C002', 1, 1]] }), 'side');
  const gone = await story(s => { s.t.npcs[0].asks[1].gives = ['C009']; s.t.npcs[1].asks[0].gives = ['C001']; s.c.clues.push({ id: 'C009', name: '舊的', chapter: 1, page: '舊', hint: '舊', retired: true }); }); assert.equal(markOf(gone, 'TST-001', p), null);
  const shut = await story(s => { s.t.status = '草稿'; s.bind = s.bind.replace('街上,到得了,否,"testmap:111', '街上,門還沒開,否,"testmap:111'); }); assert.deepEqual(marksOn(shut, 'testmap', p), { 9001: 'main' });
});
void test('支線的選擇（B1）：可以做、記得住；數「選了幾個 a」和判斷結局時不算；編號和 side 對不上、結局看它，都擋下來', async () => {
  const add = (over = {}) => s => { s.k.choices.push({ id: 'B1', side: true, npc: 'TST-002', text: '要喝湯嗎？', options: [{ id: 'a', label: '喝', text: '小心燙。' }, { id: 'b', label: '不喝', text: '好吧。' }], ...over }); };
  const text = await story(add()), one = step(text, emptyProgress(), { op: 'choose', choice: 'B1', option: 'a' }, 1).progress; assert.deepEqual(one.choices, { B1: 'a' });
  const end = choices => step(text, { ...emptyProgress(), clues: [['C003', 1, 1]], choices, asked: { 'TST-003': 2 } }, { op: 'ask', npc: 'TST-003', ask: 'q3' }, 1).push.ending.id;
  assert.equal(end({ K1: 'a', B1: 'a' }), 'E3'); assert.equal(end({ K1: 'a', K2: 'a' }), 'E1');
  for (const [edit, why] of [[add({ side: undefined }), /B1：支線的選擇/], [s => { s.k.choices[0].side = true; }, /K1：支線的選擇/], [s => { add()(s); s.k.endings[1].when = { choice: { B1: ['a'] } }; }, /E1：結局不能看支線的選擇/], [s => { s.h.daysLeft = [3, -1]; }, /daysLeft/]]) assert.match((await loadStory(write(edit), {})).errors.join(), why);
});

void test('推送：look 給整份名單和記號；問到線索時，同一則帶變化；只推有變的；另一張地圖不推；重送不帶舊記號', async () => {
  const w = await rig({ edit: wide }), look = await w.do({ op: 'look' });
  assert.deepEqual({ ...look, commandId: 0 }, { commandId: 0, op: 'look', status: 'CONFIRMED', people: ['9001', 'testmap:53:10,10', 'testmap:111:12,10', 'testmap:111:20,10'], names: ['阿湯', '阿匙', '告示牌', '告示牌'], marks: { map: 'testmap', all: true, on: { 9001: 'main', 'testmap:111:12,10': 'main', 'testmap:111:20,10': 'main' } } });
  assert.equal((await w.do({ op: 'open', cast: 9001 })).marks, undefined); assert.equal((await w.ask('TST-001', 'q1')).marks, undefined, '問過第一題，還有新線索，記號沒變');
  const body = { op: 'ask', npc: 'TST-001', ask: 'q2', commandId: randomUUID() }, first = await w.do(body); assert.deepEqual(first.marks, { map: 'testmap', on: { 9001: null }, go: { x: 12, y: 10 } }, '記號變化帶著小地圖主線下一位那一個點'); assert.equal(first.gained[0].id, 'C001'); const again = await w.do(body); assert.equal(again.marks, undefined); assert.deepEqual(again.gained, first.gained);
  assert.deepEqual((await w.ask('TST-003', 'q1')).marks, { map: 'testmap', on: { 'testmap:111:12,10': null, 'testmap:111:20,10': null }, go: null }, '下一位換人了，小地圖那個點收掉');
  w.at = { map: 'nextmap' }; assert.deepEqual([(await w.do({ op: 'look' })).error, (await w.do({ op: 'book' })).marks], ['story_off', undefined]); w.at = null; assert.equal((await w.do({ op: 'look' })).error, 'story_busy');
  w.at = { map: 'testmap', x: 10, y: 10 }; const back = await w.do({ op: 'open', npc: 'TST-002' }); assert.deepEqual(back.marks, { map: 'testmap', all: true, on: {} }, '沒先 look 也補一整份');
});
void test('沒開 choose 的伺服器：指令不收；走到選擇那一題不提選擇；問到會結束的那一題不說結局、不記；手札沒有第幾輪和結局、方向照舊說 soon', async () => {
  const db = fakeDb(), sent = [], s = createStory({ text: () => base, store: createStoryStore(db.sql), where: () => ({ map: 'testmap', x: 10, y: 10 }), send: (_a, r) => sent.push(r), maps: () => new Set(['testmap']), ops: ['look', 'open', 'ask', 'bye', 'book', 'guide', 'solve'], warn() {} });
  const post = body => s.handle({ accountId: 7, characterId: 70 }, { commandId: randomUUID(), ...body }), go = async body => { assert.equal(post(body).status, 202); await settle(); return sent.at(-1); };
  for (const body of [{ op: 'choose', choice: 'K1', option: 'a' }, { op: 'restart', run: 1 }]) assert.deepEqual(post(body), { status: 422, body: { error: 'story_op' } });
  db.progress.set(70, { run: 1, clues: '[["C003",1,1],["C004",1,1]]', choices: '{}', endings: '["E1"]', rev: 4 }); const r = await go({ op: 'ask', npc: 'TST-002', ask: 'q2' }); assert.equal(r.line.id, 'q2'); assert.ok(!('choice' in r));
  await go({ op: 'ask', npc: 'TST-003', ask: 'q2' }); const end = await go({ op: 'ask', npc: 'TST-003', ask: 'q3' }); assert.equal(end.status, 'CONFIRMED'); assert.ok(!('ending' in end)); assert.equal(db.progress.get(70).endings, '["E1"]');
  const { book } = await go({ op: 'book' }); assert.deepEqual(Object.keys(book).filter(k => k === 'run' || k === 'endings'), []);
  db.progress.get(70).endings = '[]'; s.forget(70); assert.deepEqual([(await go({ op: 'guide', step: 1 })).guide, (await go({ op: 'book' })).book.soon], [{ say: 'soon' }, true]);
});
void test('錄音：用對照表的 npc_id 和原文去找；有才附；自由聊天的 clip 只給開了固定語音的帳號', async () => {
  const calls = [], w = await rig({ voice: (account, id, text) => { calls.push([account.accountId, id, text]); return id === '9001' ? { audioUrl: '/ro/audio/npc-fixed/x.ogg', captionStarts: [0] } : undefined; } });
  const a = await w.do({ op: 'open', cast: 9001 }), b = await w.do({ op: 'open', npc: 'TST-002' }); assert.deepEqual([a.line.audioUrl, a.line.captionStarts, b.line.audioUrl], ['/ro/audio/npc-fixed/x.ogg', [0], undefined]); for (const one of [[7, '9001', '早安！今天的湯只能用手喝。'], [7, 'TST-002', '我什麼都沒養喔。']]) assert.ok(calls.some(c => JSON.stringify(c) === JSON.stringify(one)));
  const dir = join(root, `c${made++}`), voices = Object.assign(id => ({ audioUrl: `/${id}` }), { voice: () => null }); mkdirSync(dir); writeFileSync(join(dir, 'config.json'), JSON.stringify({ enabled: false, fixedVoice: [7] })); const chat = await createNpcChat({ dir, people: [], fixedVoice: voices, send() {}, warn() {} }); assert.deepEqual([chat.clip({ accountId: 7 }, 9001, '早'), chat.clip({ accountId: 8 }, 9001, '早')], [{ audioUrl: '/9001' }, undefined]);
});
void test('開場錄音：進城時一次給這張圖每一位的開場網址；開場換句時只推換掉的；和真的點下去聽到的一樣；沒錄音的不列', async () => {
  const voice = (account, id, text) => (text.startsWith('我什麼') ? undefined : { audioUrl: `/${id}/${text}`, captionStarts: [] }), w = await rig({ voice, edit: s => { s.t.npcs[0].opens = [{ id: 'o1', when: { has: ['C001'] }, text: '戒指好看嗎？' }]; } });
  const { marks } = await w.do({ op: 'look' }), open = async body => (await w.do({ op: 'open', ...body })).line.audioUrl; assert.equal(marks.all, true); assert.equal(marks.first['9001'], await open({ cast: 9001 }));
  assert.equal(Object.values(marks.first).some(url => url.includes('戒指') || url.includes('TST-002')), false, '還沒輪到的那句和沒錄音的都不提'); assert.ok(Object.keys(marks.first).length >= 3);
  await w.ask('TST-001', 'q1'); const got = await w.ask('TST-001', 'q2'); assert.deepEqual(Object.keys(got.marks.first), ['9001']); assert.equal(got.marks.first['9001'], await open({ cast: 9001 })); assert.match(got.marks.first['9001'], /戒指/);
});
void test('自由聊天入口：劇情開著的城，有劇情的人伺服器直接擋；沒開的城、沒有劇情的人照舊', async () => {
  const w = await rig({ edit: wide }), owns = (id, me = w.me) => w.api.owns(me, id); assert.deepEqual([owns(9001), owns('9001'), owns('testmap:53:10,10'), owns('testmap:53:10,10:mon'), owns('nextmap:60:5,5'), owns(1), owns('testmap:1:1,1'), owns(undefined)], [true, true, true, true, false, false, false, false]);
  const dir = join(root, `c${made++}`); mkdirSync(dir); writeFileSync(join(dir, 'config.json'), '{"enabled":true,"tap":true}'); writeFileSync(join(dir, 'rules.json'), JSON.stringify({ v: 1, female: 'F', male: 'M', moreFemale: 'f', moreMale: 'm', toneFemale: 'tf', toneMale: 'tm', swear: ['笨蛋'], bad: ['壞話'], re: { crisis: '甲', internal: '乙', ident: '丙', math: '丁', task: '戊', link: '己', social: '庚', socialShort: '辛', domain: '壬' } }));
  const chat = await createNpcChat({ dir, people: [], key: 'k', send() {}, warn() {}, story: (a, id) => w.api.owns(a, id) }), open = npc => chat.handle(w.me, { headers: {} }, { requestBody: async () => ({ commandId: randomUUID(), op: 'open', npc, by: 'player' }) }); assert.deepEqual(await open(9001), { status: 409, body: { error: 'npc_chat_closed' } }); assert.equal((await open(1)).status, 422);
});

void test('進度：換一台裝置、重新整理、伺服器重開，看到的完全一樣；另一個角色從頭開始', async () => {
  const w = await rig({ edit: wide }); await w.do({ op: 'look' }); for (const [n, q] of [['TST-001', 'q1'], ['TST-001', 'q2'], ['TST-002', 'q1']]) await w.ask(n, q); await settle();
  const see = async (x, me) => { const out = []; for (const body of [{ op: 'look' }, { op: 'open', npc: 'TST-001' }, { op: 'open', npc: 'TST-002' }, { op: 'book' }, { op: 'guide', step: 2 }]) { const { commandId, ...r } = await x.do(body, me); assert.ok(commandId); out.push(r); } return out; };
  const now = await see(w); assert.deepEqual(await see(w), now); const later = await rig({ edit: wide, db: w.db }); assert.deepEqual(await see(later), now); assert.notDeepEqual(await see(later, { accountId: 7, characterId: 71 }), now); w.api.forget(70); assert.deepEqual(await see(w), now);
});
void test('SQL 次數：建立和受理 0；第一次用到讀 1 次；之後重複問、開、手札、方向、記號都是 0；線索當下寫 1 次；問過的合併', async () => {
  const w = await rig(); w.db.log.length = 0; for (const body of [{ op: 'look' }, { op: 'look' }, { op: 'open', npc: 'TST-002' }, { op: 'book' }, { op: 'guide', step: 1 }]) await w.do(body); assert.deepEqual(w.db.log.map(q => q.slice(0, 10)), ["SELECT 'P'"]);
  w.db.log.length = 0; await w.ask('TST-001', 'q1'); await settle(); assert.deepEqual(w.db.log.map(q => q.slice(0, 27)), ['INSERT INTO web_story_asked']); await w.ask('TST-001', 'q1'); await settle(); assert.equal(w.db.log.length, 1); await w.ask('TST-001', 'q2'); await settle(); assert.equal(w.db.log.length, 3);
  const many = await rig(); let go; many.db.log.length = 0; many.db.hang('INSERT INTO web_story_asked', new Promise(r => { go = r; })); for (let i = 0; i < 20; i++) many.post({ op: 'ask', npc: 'TST-002', ask: 'q1' }, { accountId: 100 + i, characterId: 200 + i }); await settle(); go(); await settle(); assert.equal(many.db.log.filter(q => q.includes('web_story_asked (')).length, 2, '資料庫忙的時候，後面 19 位併成一句'); assert.equal(many.db.asked.size, 20);
  let now = 0, top = 0; const busy = createStoryStore(async () => { top = Math.max(top, ++now); await turn(); now--; return ''; }); await Promise.all(Array.from({ length: 200 }, (_, i) => busy.load(i))); assert.equal(top, 4, '大家一起回來也最多佔 4 條連線'); await assert.rejects(createStoryStore(async () => { throw new Error('x'); }, 1).load(1));
});
void test('逾時：讀不到回 story_busy、寫不進回 UNKNOWN，後面的指令照走；晚到的寫入蓋不掉新的進度', { timeout: 20_000 }, async () => {
  const w = await rig({ timeoutMs: 40 }); w.db.hang("SELECT 'P'", new Promise(() => {})); assert.equal((await w.do({ op: 'look' })).error, 'story_busy'); assert.equal((await w.do({ op: 'look' })).status, 'CONFIRMED');
  await w.ask('TST-001', 'q1'); await settle(); let free; w.db.hang('INSERT IGNORE', new Promise(r => { free = r; }));
  const slow = await w.ask('TST-001', 'q2'); assert.deepEqual([slow.status, slow.gained, slow.line, slow.marks], ['UNKNOWN', undefined, undefined, undefined]); assert.equal((await w.ask('TST-003', 'q1')).gained[0].id, 'C002');
  free(); await settle(); assert.deepEqual(JSON.parse(w.db.progress.get(70).clues).map(c => c[0]), ['C002']); assert.equal((await w.ask('TST-001', 'q2')).gained[0].id, 'C001'); assert.deepEqual(JSON.parse(w.db.progress.get(70).clues).map(c => c[0]), ['C002', 'C001']);
  let late; w.db.hang('UPDATE', new Promise(r => { late = r; })); w.db.progress.set(70, { run: 1, clues: '[]', choices: '{}', endings: '[]', rev: 5 }); w.api.forget(70); await w.do({ op: 'look' }); assert.equal((await w.ask('TST-003', 'q1')).status, 'UNKNOWN'); late(); await settle(); assert.equal(w.db.progress.get(70).rev, 6); assert.deepEqual((await w.do({ op: 'book' })).book.clues.map(c => c.id), ['C002'], '晚到但真的寫進去的，重讀就看得到');
});
void test('兩個程序同時寫同一個角色：後寫的發現版次不對，重讀之後兩條都在', async () => {
  const db = fakeDb(), a = await rig({ db }), b = await rig({ db }); await a.do({ op: 'book' }); await b.do({ op: 'book' }); await a.ask('TST-001', 'q1'); assert.equal((await a.ask('TST-001', 'q2')).status, 'CONFIRMED'); assert.equal((await b.ask('TST-003', 'q1')).status, 'UNKNOWN'); assert.equal((await b.ask('TST-003', 'q1')).status, 'CONFIRMED'); assert.deepEqual(JSON.parse(db.progress.get(70).clues).map(c => c[0]), ['C001', 'C002']);
  const store = createStoryStore(async () => '1'); await assert.rejects(store.saveProgress(1.5, { run: 1, clues: [], choices: {}, endings: [], rev: 0 })); assert.throws(() => store.saveAsked([{ id: 1, town: "A'B", npc: 1, asked: 1, run: 1 }])); assert.throws(() => store.saveAsked([{ id: 1, town: 'TST', npc: 1, asked: 1 }]), '沒說第幾輪不寫');
});

void test('一點方向：先說城名、再說人名；先挑這座城的；沒開的城只說還沒開放；能解謎時說可以想想，不能解謎就看下一題；主線走完說結局', () => {
  const p = emptyProgress(), ctx = (over = {}) => ({ here: 'testmap', isOpen: () => true, solve: true, ...over }), clues = (...ids) => ({ ...p, clues: ids.map(c => [c, 1, 1]) });
  assert.deepEqual(guide(big, p, { step: 1 }, ctx()), { say: 'town', town: '測試村' }); assert.deepEqual(guide(big, p, { step: 2 }, ctx()), { say: 'person', town: '測試村', name: '阿湯' }); assert.deepEqual(guide(big, clues('C001'), { step: 2 }, ctx()), { say: 'person', town: '測試村', name: '告示牌' });
  assert.deepEqual(guide(big, clues('C001', 'C002'), { step: 1 }, ctx()), { say: 'think' }); assert.deepEqual(guide(big, clues('C001', 'C002'), { step: 1 }, ctx({ solve: false })), { say: 'soon' }, '線索夠了但還不能放在一起想'); assert.deepEqual(guide(big, p, { step: 2 }, ctx({ isOpen: () => false })), { say: 'closed' });
  assert.deepEqual(guide(big, p, { step: 2, kind: 'side' }, ctx({ here: 'nextmap' })), { say: 'person', town: '隔壁村', name: '阿隔' }); assert.deepEqual(guide(big, p, { step: 2, kind: 'side' }, ctx({ isOpen: id => id !== 'TST-004' })), { say: 'person', town: '隔壁村', name: '阿隔' }); assert.deepEqual(guide(big, p, { step: 1, kind: 'side' }, ctx({ here: 'other' })), { say: 'none' });
  assert.deepEqual(guide(big, clues('C001', 'C002', 'C003', 'C004'), { step: 1 }, ctx()), { say: 'end' });
});
void test('一點方向：照著它走，每一步都前進，走得到最後；中間要先問別人的也找得到', async () => {
  const text = await story(s => { wide(s); s.t.status = '草稿'; s.t.npcs[2].asks[0].when = { asked: ['NXT-001.q1'] }; }); let p = emptyProgress(), n = 0; const names = Object.fromEntries(Object.values(text.npcs).map(x => [x.name, x.id])), route = [];
  for (; n < 40; n++) {
    const g = guide(text, p, { step: 2 }, { here: 'testmap', isOpen: () => true, solve: true }); if (g.say === 'end') break; const before = JSON.stringify(p); route.push(g.name ?? g.say);
    if (g.say === 'think') { const z = Object.values(text.puzzles).find(x => !p.clues.some(c => c[0] === x.gives) && x.needs.every(c => p.clues.some(k => k[0] === c))); p = step(text, p, { op: 'solve', clues: [...z.needs] }, 1).progress; } else {
      assert.equal(g.say, 'person'); for (let i = 0; i < 6; i++) for (const a of text.npcs[names[g.name]].asks) p = step(text, p, { op: 'ask', npc: names[g.name], ask: a.id }, 1).progress ?? p; }
    assert.notEqual(JSON.stringify(p), before, `沒有前進：${route.join('、')}`);
  }
  assert.deepEqual(route, ['阿湯', '阿隔', '告示牌', 'think', 'think']);
});
void test('手札：離期滿還有幾天只看解開幾題大謎題；沒寫 daysLeft、一題都沒解就沒有', async () => {
  const text = await story(s => { s.h.daysLeft = [18, 0]; }), days = (...ids) => step(text, { ...emptyProgress(), clues: ids.map(c => [c, 1, 1]) }, { op: 'book' }, 1).push.book.daysLeft;
  assert.deepEqual([days('C001'), days('C003'), days('C004'), days('C003', 'C004')], [undefined, 18, 18, 0]); assert.equal(step(base, { ...emptyProgress(), clues: [['C003', 1, 1]] }, { op: 'book' }, 1).push.book.daysLeft, undefined);
});

void test('手札：主線接下來要的還沒開放時帶 soon（畫面寫「後續準備中」）；還有事能做時不帶；沒開的城和結局都算', async () => {
  const go = async (w, ...asks) => { for (const [n, a] of asks) await w.ask(n, a); }, both = [['TST-001', 'q1'], ['TST-001', 'q2'], ['TST-003', 'q1']], see = async w => [(await w.do({ op: 'book' })).book.soon, (await w.do({ op: 'guide', step: 1 })).guide.say];
  const far = await rig({ edit: s => { wide(s); s.c.puzzles[1].needs = ['C003', 'C006']; } }); assert.deepEqual(await see(far), [undefined, 'town'], '一開始有人可以問');
  await go(far, ...both); assert.deepEqual(await see(far), [undefined, 'think']); await far.do({ op: 'solve', clues: ['C001', 'C002'] }); assert.deepEqual(await see(far), [true, 'closed'], '下一步在還沒開的城');
  const all = await rig(); await go(all, ...both); await all.do({ op: 'solve', clues: ['C001', 'C002'] }); assert.deepEqual((await all.do({ op: 'solve', clues: ['C003', 'C001'] })).solved, { chapter: 2, done: true }); assert.deepEqual(await see(all), [undefined, 'end'], '只剩結局：去世界樹，不再說準備中');
});
void test('把線索放在一起想：合得起來給新線索、說解開哪一章、熄掉和亮起記號；合不起來只說差幾頁、什麼都不扣；換機還在；一分鐘最多 20 次', async () => {
  const w = await rig({ edit: s => { s.c.clues.push({ id: 'C005', name: '多的', chapter: 1, page: '多的內文', hint: '多的提示' }); s.t.npcs[1].asks[1].gives = ['C005']; } }); assert.equal(w.api.capability(w.me).story.solve, true); await w.do({ op: 'look' });
  const solve = (...clues) => w.do({ op: 'solve', clues }), book = async () => (await w.do({ op: 'book' })).book;
  const none = await solve('C001', 'C002'); assert.deepEqual([none.status, none.error, none.less, none.more], ['REJECTED', 'story_no_link', undefined, undefined], '沒有的線索：不說它存在');
  for (const [n, a] of [['TST-001', 'q1'], ['TST-001', 'q2'], ['TST-002', 'q1'], ['TST-002', 'q2'], ['TST-003', 'q1']]) await w.ask(n, a);
  const before = await book(); assert.equal('soon' in before, false, '現在有事能做：去想'); assert.deepEqual((await w.do({ op: 'guide', step: 1 })).guide, { say: 'think' });
  const has = new Set(before.clues.map(c => c.id)); assert.ok(has.has('C001') && has.has('C002'));
  const good = await solve('C002', 'C001'); assert.equal(good.status, 'CONFIRMED'); assert.deepEqual(good.gained.map(c => c.id), ['C003']); assert.deepEqual(good.solved, { chapter: 1, done: true }); assert.ok(good.line.text); assert.deepEqual(good.marks.on, { 9001: 'main', 'testmap:53:10,10': 'main' }, '阿匙有新線索；兩位都有還沒決定的抉擇');
  const after = await book(); assert.equal(after.puzzles.some(z => z.solved), true); assert.equal(after.clues.find(c => c.id === 'C003').from, null);
  const again = await rig({ db: w.db, edit: w.edit }); assert.deepEqual((await again.do({ op: 'book' })).book, after, '重開之後一樣');
  assert.deepEqual(step(big, { ...emptyProgress(), clues: [['C005', 1, 1], ['C006', 1, 1]] }, { op: 'solve', clues: ['C005', 'C006'] }, 1).push.solved, { chapter: 0 }, '支線謎題不換章');
  let busy = 0; for (let i = 0; i < 25; i++) { const r = await solve('C001', 'C003'); if (r.error === 'story_busy') busy++; else assert.equal(r.error, 'story_no_link'); } assert.equal(busy, 7, '20 次裡已經用掉 2 次');
  assert.deepEqual(await book(), after);
});

// ---- 關鍵抉擇、結局、從頭再走一次 ----
const row = (w, id = 70) => { const p = w.db.progress.get(id); return { run: p.run, rev: p.rev, clues: JSON.parse(p.clues), choices: JSON.parse(p.choices), endings: JSON.parse(p.endings) }; };
const again = async (w, asks) => { for (const [n, a] of asks) assert.equal((await w.ask(n, a)).status, 'CONFIRMED', `${n}.${a}`); };
const toC003 = async w => { await again(w, [['TST-001', 'q1'], ['TST-001', 'q2'], ['TST-003', 'q1']]); assert.equal((await w.do({ op: 'solve', clues: ['C001', 'C002'] })).gained[0].id, 'C003'); };
const choose = (w, choice, option, me) => w.do({ op: 'choose', choice, option }, me), restart = (w, run, me) => w.do({ op: 'restart', run }, me);
async function finish(w, k1, k2, hidden) { // 走到結局；k1、k2 沒給就不決定
  await toC003(w); const one = await w.ask('TST-002', 'q2'); assert.deepEqual(one.choice, { id: 'K1', text: '你都知道了。那塊磁鐵是我養的。你看怎麼辦才好？', options: [{ id: 'a', label: '換成木湯匙' }, { id: 'b', label: '把磁鐵搬遠' }] });
  if (k1) { const r = await choose(w, 'K1', k1); assert.deepEqual([r.status, r.npc, r.name, r.line.id, 'choice' in r], ['CONFIRMED', 'TST-002', '阿匙', `K1.${k1}`, false]); }
  assert.equal((await w.ask('TST-001', 'q4')).choice.id, 'K2'); if (k2) assert.equal((await choose(w, 'K2', k2)).status, 'CONFIRMED');
  if (hidden) assert.equal((await w.do({ op: 'solve', clues: ['C003', 'C001'] })).gained[0].id, 'C004');
  await w.ask('TST-003', 'q2'); return w.ask('TST-003', 'q3');
}
void test('結局：全選 a、全選 b、混著選、一個都不選、隱藏結局；先寫進資料庫才推；手札只列走過的', async () => {
  for (const [k1, k2, hidden, id] of [['a', 'a', false, 'E1'], ['b', 'b', false, 'E2'], ['a', 'b', false, 'E3'], [undefined, undefined, false, 'E3'], ['a', 'a', true, 'E4']]) {
    const w = await rig(); assert.equal(w.api.capability(w.me).story.choose, true); assert.equal('endings' in (await w.do({ op: 'book' })).book, false, '沒走過：連欄位都沒有');
    const end = await finish(w, k1, k2, hidden), { name, text } = base.endings[id]; assert.deepEqual([end.line.id, end.kind, end.ending], ['q3', 'thing', { id, name, text }]); assert.deepEqual([row(w).endings, row(w).choices], [[id], { ...(k1 && { K1: k1 }), ...(k2 && { K2: k2 }) }]);
    const { book } = await w.do({ op: 'book' }); assert.deepEqual([book.run, book.endings], [1, [{ id, name }]]); const seen = JSON.stringify(w.sent.map(m => m.data)); for (const e of base.endingList) if (e.id !== id) assert.equal(seen.includes(e.name) && e.id !== 'E4', false, e.id);
  }
  const w = await rig(); await finish(w, 'a', 'a'); await w.do({ op: 'solve', clues: ['C003', 'C001'] }); assert.equal((await w.ask('TST-003', 'q3')).ending.id, 'E4'); assert.deepEqual((await w.do({ op: 'book' })).book.endings.map(e => e.id), ['E1', 'E4'], '同一輪再走一次，兩個都記著');
  const slow = await rig(); await finish(slow, 'a', 'a'); await slow.do({ op: 'solve', clues: ['C003', 'C001'] }); let free; slow.db.hang('UPDATE', new Promise(r => { free = r; })); const n = slow.sent.length; slow.post({ op: 'ask', npc: 'TST-003', ask: 'q3' }); await settle(); assert.equal(slow.sent.length, n, '還沒寫好不推'); free(); await settle(); assert.equal(slow.sent.at(-1).data.ending.id, 'E4');
});
void test('選過就不能改：再選、兩台裝置同時選、兩個程序同時選，都只有一個成立，另一個拿到真正選的那個', async () => {
  const w = await rig(); await toC003(w); await w.ask('TST-002', 'q2'); assert.equal((await w.do({ op: 'open', npc: 'TST-002' })).choice, undefined); assert.equal((await w.ask('TST-002', 'q2')).choice.id, 'K1', '關掉不算決定，再問一次還在');
  const phone = randomUUID(), desk = randomUUID(); assert.deepEqual([w.post({ commandId: phone, op: 'choose', choice: 'K1', option: 'b' }).status, w.post({ commandId: desk, op: 'choose', choice: 'K1', option: 'a' }).status], [202, 202]); await settle();
  const of = id => w.sent.findLast(m => m.data.commandId === id).data; assert.equal(of(phone).status, 'CONFIRMED'); assert.deepEqual(of(desk), { commandId: desk, op: 'choose', status: 'REJECTED', error: 'story_chosen', chosen: { id: 'K1', option: 'b' } });
  assert.deepEqual((await choose(w, 'K1', 'b')).chosen, { id: 'K1', option: 'b' }); assert.deepEqual(row(w).choices, { K1: 'b' }); assert.equal((await w.ask('TST-002', 'q2')).choice, undefined);
  const db = fakeDb(), a = await rig({ db }); await toC003(a); await a.ask('TST-002', 'q2'); await settle(); const b = await rig({ db }); await b.do({ op: 'book' }); assert.equal((await choose(a, 'K1', 'a')).status, 'CONFIRMED'); assert.equal((await choose(b, 'K1', 'b')).status, 'UNKNOWN'); assert.deepEqual((await choose(b, 'K1', 'b')).chosen, { id: 'K1', option: 'a' }); assert.deepEqual(row(a).choices, { K1: 'a' });
});
void test('條件沒到、編號不存在、選項不存在、那個人在還沒開的城：回得一模一樣；太遠要先確定做得了才說', async () => {
  const far = { id: 'K3', npc: 'NXT-001', text: '隔壁的選擇？', options: [{ id: 'a', label: '好', text: '好。' }, { id: 'b', label: '不好', text: '不好。' }] }, w = await rig({ edit: s => { wide(s); s.k.choices.push(far); } });
  const plain = async (choice, option) => { const { commandId, ...r } = await choose(w, choice, option); assert.ok(commandId); assert.deepEqual(r, { op: 'choose', status: 'REJECTED', error: 'story_locked' }, choice); };
  for (const id of ['K1', 'K2', 'K3', 'K9', 'B9', '__proto__']) await plain(id, 'a'); w.at = { map: 'testmap', x: 90, y: 90 }; await plain('K1', 'a'); w.at = { map: 'testmap', x: 10, y: 10 };
  await toC003(w); await plain('K1', 'a'); await w.ask('TST-002', 'q2'); await plain('K1', 'c'); w.at = { map: 'testmap', x: 90, y: 90 }; assert.equal((await choose(w, 'K1', 'a')).error, 'story_far'); assert.deepEqual(row(w).choices, {});
});
void test('抉擇的結果未定：記憶體丟掉，重讀照資料庫的；真的寫進去的看得到，沒寫進去的還能選', { timeout: 20_000 }, async () => {
  const w = await rig({ timeoutMs: 40 }); await toC003(w); await w.ask('TST-002', 'q2'); await settle(); let free; w.db.hang('UPDATE', new Promise(r => { free = r; }));
  const lost = await choose(w, 'K1', 'a'); assert.deepEqual([lost.status, lost.line, lost.chosen], ['UNKNOWN', undefined, undefined]); assert.equal((await w.ask('TST-002', 'q2')).choice.id, 'K1', '還沒寫進去：還能選');
  free(); await settle(); w.api.forget(70); assert.equal((await w.ask('TST-002', 'q2')).choice, undefined); assert.deepEqual((await choose(w, 'K1', 'b')).chosen, { id: 'K1', option: 'a' }, '晚到但寫進去了');
});
void test('從頭再走一次：抉擇和問過清掉，線索標成舊的、不能開題也不能判斷結局，走過的結局留著；一句 SQL', async () => {
  const w = await rig(); assert.equal((await restart(w, 1)).error, 'story_locked', '還沒走過結局'); await finish(w, 'a', 'a', true); await settle(); await w.do({ op: 'look' }); w.db.log.length = 0;
  const { commandId, ...r } = await restart(w, 1); assert.ok(commandId); assert.deepEqual(r, { op: 'restart', status: 'CONFIRMED', run: 2, marks: { map: 'testmap', all: true, on: { 9001: 'main', 'testmap:111:12,10': 'main', 'testmap:111:20,10': 'main' } } }); assert.equal(w.db.log.length, 1);
  const p = row(w); assert.deepEqual([p.run, p.choices, p.endings, p.clues.map(c => c[2])], [2, {}, ['E4'], [1, 1, 1, 1]]); assert.deepEqual([...w.db.asked.values()], [0, 0, 0]);
  const { book } = await w.do({ op: 'book', chapter: 1 }); assert.deepEqual([book.run, book.endings.map(e => e.id), book.clues.map(c => c.old), book.puzzles], [2, ['E4'], [true, true, true], []]);
  assert.deepEqual((await w.do({ op: 'open', npc: 'TST-001' })).asks, [{ id: 'q1', ask: '為什麼用手喝？', asked: false }]); for (const [n, q] of [['TST-001', 'q4'], ['TST-002', 'q2'], ['TST-003', 'q2'], ['TST-003', 'q3']]) assert.equal((await w.ask(n, q)).error, 'story_locked', `${n}.${q}`);
  assert.equal((await w.do({ op: 'solve', clues: ['C001', 'C002'] })).error, 'story_no_link'); assert.equal((await choose(w, 'K1', 'b')).error, 'story_locked'); const fresh = await rig({ db: w.db }); assert.deepEqual((await fresh.do({ op: 'book', chapter: 1 })).book, book, '換一台、重開都一樣');
  const end = await finish(w, 'b', 'b'); assert.equal(end.ending.id, 'E2', '上一輪的 C004 不算'); assert.deepEqual([row(w).run, row(w).endings], [2, ['E4', 'E2']]); await settle(); const third = await rig({ db: w.db }); assert.equal((await third.do({ op: 'open', npc: 'TST-001' })).asks[0].asked, true, '第二輪問過的照樣記著');
});
void test('從頭再走一次：重送、另一台裝置、兩台同時、兩個程序，都不會多跳一輪；換掉記住的那段對話', async () => {
  const w = await rig(); await finish(w, 'a', 'a'); const same = { commandId: randomUUID(), op: 'restart', run: 1 }; assert.equal((await w.do(same)).run, 2); assert.equal((await w.do(same)).run, 2); assert.equal((await restart(w, 1)).error, 'story_run'); assert.equal(row(w).run, 2);
  const two = [randomUUID(), randomUUID()]; for (const commandId of two) w.post({ commandId, op: 'restart', run: 2 }); await settle(); assert.deepEqual(two.map(id => { const { data } = w.sent.findLast(m => m.data.commandId === id); return data.run ?? data.error; }), [3, 'story_run']);
  const other = await rig({ db: w.db }); await other.do({ op: 'book' }); assert.equal((await restart(w, 3)).run, 4); assert.equal((await restart(other, 3)).status, 'UNKNOWN'); assert.equal((await restart(other, 3)).error, 'story_run'); assert.equal(row(w).run, 4);
  for (const run of [undefined, 0, 1.5, '4', -1]) assert.equal(w.post({ op: 'restart', run }).status, 422); assert.equal(w.post({ op: 'restart', run: 4, chapter: 1 }).status, 422);
});
void test('晚到的「問過」：重來之後才寫到資料庫的、還排著的、重來結果未定時記憶體裡的，都不會又寫回去；新一輪問的照寫', { timeout: 20_000 }, async () => {
  const w = await rig(); await finish(w, 'a', 'a'); await settle(); let free; w.db.hang('INSERT INTO web_story_asked', new Promise(r => { free = r; }));
  await w.ask('TST-002', 'q1'); await w.ask('TST-003', 'q4'); assert.equal((await restart(w, 1)).run, 2); await w.ask('TST-001', 'q1'); free(); await settle(); assert.deepEqual([...w.db.asked].filter(([, v]) => v), [['70|TST|1', 1]]);
  const x = await rig({ timeoutMs: 40 }); await finish(x, 'a', 'a'); await settle(); let ask, back; x.db.hang('INSERT INTO web_story_asked', new Promise(r => { ask = r; })); await x.ask('TST-002', 'q1'); x.db.hang('UPDATE web_story_progress p', new Promise(r => { back = r; }));
  assert.equal((await restart(x, 1)).status, 'UNKNOWN'); back(); await settle(); ask(); await settle(); assert.equal((await restart(x, 1)).error, 'story_run'); assert.ok((await x.do({ op: 'open', npc: 'TST-002' })).asks.every(a => !a.asked)); assert.ok([...x.db.asked.values()].every(v => v === 0));
  const y = await rig(); await finish(y, 'a', 'a'); await settle(); let go; y.db.hang('INSERT INTO web_story_asked', new Promise(r => { go = r; })); await y.ask('TST-002', 'q1'); await restart(y, 1); y.api.forget(70); assert.ok((await y.do({ op: 'open', npc: 'TST-002' })).asks.every(a => !a.asked), '還沒寫進去的是上一輪的'); go();
});
void test('從頭再走一次沒寫成：回 UNKNOWN，重讀還是原本那一輪，抉擇和問過都在', { timeout: 20_000 }, async () => {
  const w = await rig({ timeoutMs: 40 }); await finish(w, 'a', 'b'); await settle(); w.db.hang('UPDATE web_story_progress p', new Promise(() => {})); const r = await restart(w, 1); assert.deepEqual([r.status, r.run, r.marks], ['UNKNOWN', undefined, undefined]);
  assert.equal((await w.do({ op: 'book' })).book.run, 1); assert.equal((await w.do({ op: 'open', npc: 'TST-001' })).asks[0].asked, true); assert.deepEqual((await choose(w, 'K1', 'b')).chosen, { id: 'K1', option: 'a' });
});
void test('一點方向：主線走完、這一輪還沒寫結局就說 end；寫過就 none；重來之後走到一樣的地方又說 end', async () => {
  const w = await rig(), say = async () => (await w.do({ op: 'guide', step: 1 })).guide.say, all = async () => { await toC003(w); await w.do({ op: 'solve', clues: ['C003', 'C001'] }); }, write = () => again(w, [['TST-003', 'q2'], ['TST-003', 'q3']]);
  await all(); assert.equal(await say(), 'end'); await write(); assert.equal(await say(), 'none'); assert.equal((await restart(w, 1)).run, 2); assert.equal(await say(), 'town'); await all(); assert.equal(await say(), 'end'); await write(); assert.equal(await say(), 'none');
  const before = await rig(); before.db.progress.set(70, { run: 1, clues: JSON.stringify(['C001', 'C002', 'C003', 'C004'].map(c => [c, 1, 1])), choices: '{}', endings: '[]', rev: 1 }); before.db.asked.set('70|TST|3', 7); assert.equal((await before.do({ op: 'guide', step: 1 })).guide.say, 'end', '結局開放前就問過最後一題的人，還是要說');
});
void test('走完一條線索，整段網路內容裡找不到還沒拿到的線索、還不能問的問題、別的城', async () => {
  const w = await rig({ edit: wide }), hidden = () => JSON.stringify(w.sent.map(m => m.data)), none = words => { for (const s of words) assert.equal(hidden().includes(s), false, s); };
  const later = ['磁鐵路過廚房', '一對老朋友', '昨晚你在廚房嗎', '湯匙是被弄彎的', '我想寫上回信', '多的', '支線', '換成木湯匙', '一支新湯匙', '磁鐵的事', '老鐘', '阿隔', '隔壁村', 'C003', 'C004', 'K1', 'E1', 'P01'];
  await w.do({ op: 'look' }); none([...later, '彎掉的湯匙', '告示牌的新字', '湯匙怎麼了', '湯匙彎掉的早上', '湯匙為什麼會彎', 'C001', 'C002']);
  for (const body of [{ op: 'open', cast: 9001 }, { op: 'guide', step: 1 }, { op: 'guide', step: 2 }, { op: 'book' }, { op: 'ask', npc: 'TST-001', ask: 'q2' }, { op: 'ask', npc: 'TST-002', ask: 'q2' }]) await w.do(body); none([...later, '彎掉的湯匙', '湯匙怎麼了', 'C001', 'C002']);
  await w.ask('TST-001', 'q1'); none([...later, '彎掉的湯匙', 'C001']); await w.ask('TST-001', 'q2'); await w.do({ op: 'book' }); none([...later.filter(s => s !== '磁鐵的事'), '告示牌的新字', 'C002']); assert.ok(hidden().includes('彎掉的湯匙')); assert.equal(w.sent.every(m => m.to.accountId === 7), true);
  if (process.env.STORY_TRACE) writeFileSync(process.env.STORY_TRACE, w.sent.map(m => JSON.stringify(m.data)).join("\n")); // 證據用：假文本走一條線索的推送
});

void test('推送管道：走既有的 social 事件，只到這個帳號自己的畫面', () => {
  const frames = [], viewer = (accountId, over = {}) => ({ accountId, delta: true, closed: false, ...over }), mine = viewer(7), fake = { byCharacter: new Map([[70, new Set([mine, viewer(8), viewer(7, { closed: true }), viewer(7, { delta: false })])]]), write: (v, frame) => frames.push([v, frame]), publishOwn: StateSseBroker.prototype.publishOwn };
  StateSseBroker.prototype.publishStory.call(fake, 70, 7, { status: 'PUSHED', off: true }); assert.equal(frames.length, 1); assert.equal(frames[0][0], mine); assert.match(frames[0][1], /^event: social\n/m); assert.deepEqual(JSON.parse(/^data: (.*)$/m.exec(frames[0][1])[1]), { v: 1, t: 'social', cid: 70, characterId: 70, story: { status: 'PUSHED', off: true } });
});

// ---- 只開幾章 ----（第 2 章的 C008：阿湯的 q5 會給；磚頭只有這一條。老鐘、阿隔只有支線。路人只有閒聊）
const parts = s => {
  wide(s); s.c.clues.push({ id: 'C008', name: '第二章的線索', chapter: 2, page: '第二章的內文', hint: '第二章的提示' }); const { npcs } = s.t;
  npcs.find(n => n.id === 'TST-001').asks.push({ id: 'q5', ask: '第二章的題？', text: '第二章的回答。', gives: ['C008'] }); s.c.puzzles.find(z => z.id === 'P02').needs = ['C003', 'C008'];
  npcs.push({ id: 'TST-005', name: '磚頭', open: '第二章的開場。', asks: [{ id: 'q1', ask: '第二章的磚？', text: '第二章的磚。', gives: ['C008'] }] }, { id: 'TST-006', name: '路人', open: '（假的）路過。', asks: [{ id: 'q1', ask: '去哪？', text: '回家。' }] });
  s.bind = `${s.bind.trimEnd()}\nTST-005,TST-005,磚頭,測試村,testmap,街上,到得了,否,"testmap:70:11,11",\nTST-006,TST-006,路人,測試村,testmap,街上,到得了,否,"testmap:71:9,9",\n`;
};
const ONE = { ...ON, testers: [9], indoor: true, chapters: [1], side: false }, HIDDEN = /第二章|磁鐵的事|一對老朋友|多的|支線|慢了五分鐘/;
void test('只開第 1 章：其他章和支線的人、題目、記號、手札分頁都不出現，直接送請求也擋；解完寫後續準備中', async () => {
  const w = await rig({ config: ONE, edit: parts }), report = await w.api.reload(); assert.deepEqual([report.chapters, report.side], [[1], false]);
  const look = await w.do({ op: 'look' }); assert.deepEqual([...new Set(look.names)].sort(), ['告示牌', '路人', '阿匙', '阿湯'].sort()); assert.ok(!look.people.includes('testmap:70:11,11')); assert.deepEqual(Object.values(look.marks.on).filter(m => m !== 'main'), []);
  assert.equal((await w.do({ op: 'open', spot: 'testmap:70:11,11' })).error, 'story_npc_unknown'); assert.equal(w.api.owns(w.me, 'testmap:70:11,11'), false); assert.equal(w.api.owns(w.me, 'testroom:900:5,5'), false); assert.equal(w.api.owns(w.me, 'testmap:71:9,9'), true); // 只有沒開內容的人照平常聊天，只有閒聊的人照留
  assert.ok(!(await w.do({ op: 'open', cast: 9001 })).asks.some(a => a.id === 'q5')); assert.equal((await w.ask('TST-001', 'q5')).error, 'story_locked');
  await w.ask('TST-001', 'q1'); await w.ask('TST-001', 'q2'); await w.ask('TST-003', 'q1'); assert.equal((await w.do({ op: 'guide', step: 2 })).guide.say, 'think');
  const won = await w.do({ op: 'solve', clues: ['C001', 'C002'] }); assert.deepEqual([won.solved.chapter, won.solved.done], [1, true]);
  await w.ask('TST-002', 'q2'); await w.do({ op: 'choose', choice: 'K1', option: 'a' }); await w.ask('TST-001', 'q4'); await w.do({ op: 'choose', choice: 'K2', option: 'a' }); for (const q of ['q2', 'q3']) assert.equal((await w.ask('TST-003', q)).error, 'story_locked'); // 結局要全部的章都開
  assert.equal((await w.do({ op: 'guide', step: 1 })).guide.say, 'soon'); assert.equal((await w.do({ op: 'guide', step: 1, kind: 'side' })).guide.say, 'none');
  const { book } = await w.do({ op: 'book' }); assert.deepEqual([book.chapters.map(c => c.chapter), book.soon], [[1], true]);
  for (const chapter of [0, 2]) { const { book: b } = await w.do({ op: 'book', chapter }); assert.deepEqual([b.clues, b.puzzles, b.name], [[], [], undefined]); }
  assert.deepEqual((await w.do({ op: 'look' })).marks.on, {}); assert.doesNotMatch(JSON.stringify(w.sent), HIDDEN);
  const tester = { accountId: 9, characterId: 90 }; assert.ok((await w.do({ op: 'look' }, tester)).names.includes('磚頭')); assert.equal((await w.ask('TST-001', 'q5', tester)).gained[0].id, 'C008'); assert.equal(w.api.owns(tester, 'testroom:900:5,5'), true); // 測試名單照樣看得到全部
});
void test('一章一章開：改設定重讀就生效，前面的進度接得上；關回去只是不顯示，進度不丟；支線同一套', async () => {
  const w = await rig({ config: ONE, edit: parts }), tabs = async () => (await w.do({ op: 'book' })).book.chapters.map(c => c.chapter), set = c => { w.set({ ...ONE, ...c }); return w.api.reload(); };
  await w.ask('TST-001', 'q1'); await w.ask('TST-001', 'q2'); await w.ask('TST-003', 'q1'); await w.do({ op: 'solve', clues: ['C001', 'C002'] });
  assert.deepEqual((await set({ chapters: [1, 2] })).chapters, [1, 2]); assert.equal((await w.ask('TST-001', 'q5')).gained[0].id, 'C008'); assert.equal((await w.do({ op: 'solve', clues: ['C003', 'C008'] })).solved.chapter, 2); assert.deepEqual(await tabs(), [1, 2]);
  await set({}); assert.deepEqual(await tabs(), [1]); assert.equal((await w.do({ op: 'solve', clues: ['C003', 'C008'] })).error, 'story_no_link'); assert.match(w.db.progress.get(70).clues, /C008.*C004/);
  await set({ chapters: [1, 2] }); assert.deepEqual(await tabs(), [1, 2]);
  await set({ side: true }); w.at = { map: 'testroom', x: 5, y: 5 }; assert.equal((await w.ask('TST-004', 'q1')).gained[0].id, 'C005'); w.at = { map: 'testmap', x: 10, y: 10 }; assert.deepEqual(await tabs(), [1, 0]);
  await set({ chapters: '1' }); assert.deepEqual((await w.do({ op: 'look' })).marks.on, {}); assert.equal((await w.ask('TST-001', 'q2')).error, 'story_npc_unknown'); // 寫錯當沒開，不當全開
  await set({ chapters: [2] }); assert.match(w.logs.join(), /開了但解不開.*2/);
});
void test('只開幾章的那一份：全部開＝原本那一份；沒開的過場不放；主線支線照完整的分；不改到原本的', async () => {
  const text = await story(parts), film = (id, kind, more) => ({ id, kind, after: [], cuts: [], ...more }), whole = { ...text, films: { files: new Set(), list: [film('F1', 'opening'), film('F2', 'chapter', { chapter: 1, after: ['P01'] }), film('F3', 'chapter', { chapter: 2, after: ['P02'] }), film('F4', 'chapter', { after: ['P02'] }), film('F5', 'cover', { chapter: 2 }), film('F6', 'ending', { ending: 'E1' }), film('S1', 'side', { choice: 'B1' })] } };
  const before = JSON.stringify(whole.npcs), all = Object.keys(whole.chapters).map(Number), only = openPart(whole, { chapters: [1], side: false });
  assert.equal(openPart(whole, { chapters: all, side: true }), whole); assert.deepEqual(only.films.list.map(f => f.id), ['F1', 'F2']); assert.ok(openPart(whole, { chapters: all, side: false }).films.list.some(f => f.id === 'F6'));
  const done = { ...emptyProgress(), clues: Object.keys(whole.clues).map(c => [c, 1, 1]) }, say = t => guide(t, done, { step: 1 }, { here: 'testmap', isOpen: () => true, solve: true }).say; assert.deepEqual([say(only), say(openPart(whole, { chapters: all, side: false })), say(whole)], ['soon', 'end', 'end']); // 只有支線沒開，主線還是走得到結局
  for (const id of Object.keys(only.clues)) assert.equal(isSideClue(only, id), isSideClue(whole, id)); 
  const both = await story(s => { parts(s); s.c.clues.push({ id: 'C009', name: '兩邊都用', chapter: 1, page: '兩邊都用的內文', hint: '兩邊都用的提示' }); s.t.npcs.find(n => n.id === 'TST-002').asks[0].gives = ['C009']; for (const z of s.c.puzzles) if (z.id !== 'P01') z.needs.push('C009'); }); // 第 2 章和支線共用的：第 2 章沒開也還是主線
  assert.deepEqual([both, openPart(both, { chapters: [1], side: true })].map(t => isSideClue(t, 'C009')), [false, false]); assert.equal(JSON.stringify(whole.npcs), before);
});
