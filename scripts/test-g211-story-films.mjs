// G8L-211 NPC 劇情的過場（ops/ro-stack/story-films.mjs）：假故事、假過場（幾個位元組的假檔）、假資料庫。正式的過場內容和章名不准出現在這裡
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, extname, join, relative } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { after, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import vm from 'node:vm';
import { createNpcStory } from '../ops/ro-stack/npc-story.mjs';
import { BOOK_MAX, emptyProgress, step } from '../ops/ro-stack/story-engine.mjs';
import { FILM_MAX, loadFilms } from '../ops/ro-stack/story-films.mjs';
import { loadStory } from '../ops/ro-stack/story-text.mjs';

const read = name => readFileSync(new URL(`./fixtures/npc-story/${name}`, import.meta.url), 'utf8');
const root = mkdtempSync(join(tmpdir(), 'story4-')); after(() => rmSync(root, { recursive: true, force: true })); let made = 0;
// 假檔：內容就是它的名字，檔名＝內容的 sha256
const file = (word, ext) => `${createHash('sha256').update(`假的 ${word}`).digest('hex')}.${ext}`, url = name => `/api/story/media/${name}`;
const M = { open: file('open', 'webp'), cover1: file('cover1', 'webp'), cover: file('cover', 'webp'), a: file('a', 'mp4'), aPic: file('a', 'webp'), aSay: file('a', 'ogg'), b: file('b', 'mp4'), bPic: file('b', 'webp'), two: file('two', 'webp'), end: file('end', 'webp'), spare: file('spare', 'webp') };
const WORD = Object.fromEntries(Object.entries(M).map(([k, name]) => [name, `假的 ${{ aPic: 'a', aSay: 'a', bPic: 'b' }[k] ?? k}`]));
const FILMS = () => [
  { id: 'F00', kind: 'opening', cuts: [{ poster: M.open }] },
  { id: 'C02', kind: 'cover', chapter: 2, after: ['P01'], cuts: [{ poster: M.cover }] },
  { id: 'F01', kind: 'chapter', chapter: 1, after: ['P01'], cuts: [
    { when: { choice: { K1: ['a'] } }, video: M.a, poster: M.aPic, seconds: 35, lines: [{ at: 0.4, text: '假旁白甲。', audio: M.aSay, starts: [0, 0.2] }] },
    { video: M.b, poster: M.bPic, seconds: 30, lines: [{ at: 1, text: '假旁白乙。' }] }] },
  { id: 'F02', kind: 'chapter', chapter: 2, after: ['P02'], cuts: [{ poster: M.two }] },
  { id: 'E1', kind: 'ending', ending: 'E1', cuts: [{ poster: M.end }] },
];
const F01B = { id: 'F01', video: url(M.b), poster: url(M.bPic), seconds: 30, lines: [{ at: 1, text: '假旁白乙。' }] };
const F01A = { id: 'F01', video: url(M.a), poster: url(M.aPic), seconds: 35, lines: [{ at: 0.4, text: '假旁白甲。', audioUrl: url(M.aSay), captionStarts: [0, 0.2] }] };
// films＝陣列、整份物件、字串（壞掉的 JSON）、null（沒有這個檔）；missing＝故意不放的媒體檔
function write(dir, { edit = () => {}, films = FILMS(), missing = [] } = {}) {
  const s = { t: JSON.parse(read('towns/testmap.json')), c: JSON.parse(read('clues.json')), k: JSON.parse(read('choices.json')), h: JSON.parse(read('chapters.json')), bind: read('npc-bind.csv') }; edit(s);
  mkdirSync(join(dir, 'v1', 'towns'), { recursive: true }); mkdirSync(join(dir, 'media'), { recursive: true });
  for (const [name, body] of [['towns/testmap.json', s.t], ['clues.json', s.c], ['choices.json', s.k], ['chapters.json', s.h], ['npc-bind.csv', s.bind]]) writeFileSync(join(dir, 'v1', name), typeof body === 'string' ? body : JSON.stringify(body));
  if (films) writeFileSync(join(dir, 'v1', 'films.json'), typeof films === 'string' ? films : JSON.stringify(Array.isArray(films) ? { v: 1, films } : films));
  for (const [name, body] of Object.entries(WORD)) if (!missing.includes(name)) writeFileSync(join(dir, 'media', name), body);
}
// 假資料庫：照欄位名存，看得到寫了哪些欄位。fail()＝下一次寫進度丟錯
function fakeDb() {
  const rows = new Map(), asked = new Map(), log = []; let broken = false; const list = s => [...s.matchAll(/'((?:[^']|'')*)'|(\d+)/g)].map(m => m[1]?.replaceAll("''", "'") ?? Number(m[2]));
  async function sql(q) {
    log.push(q); let m; if (/^SELECT p\.rev/.test(q)) return '';
    if ((m = /^SELECT 'P',(.*?) FROM web_story_progress WHERE char_id=(\d+);SELECT 'A'/.exec(q))) {
      const id = Number(m[2]), p = rows.get(id), cols = m[1].split(',').map(c => /^CAST\((\w+) AS CHAR\)$/.exec(c)?.[1] ?? c);
      return [...(p ? [['P', ...cols.map(c => p[c])]] : []), ...[...asked].filter(([k]) => k.startsWith(`${id}|`)).map(([k, v]) => ['A', ...k.split('|').slice(1), v])].map(r => r.join('\t')).join('\n');
    }
    if (broken && /web_story_progress/.test(q)) { broken = false; throw new Error('write failed'); }
    if ((m = /^INSERT IGNORE INTO web_story_progress \((.*?)\) VALUES \((.*)\);SELECT ROW_COUNT\(\);$/.exec(q))) { const v = list(m[2]), row = Object.fromEntries(m[1].split(',').map((c, i) => [c, v[i]])); if (rows.has(row.char_id)) return '0'; rows.set(row.char_id, { seen: '[]', ...row }); return '1'; }
    if ((m = /^UPDATE web_story_progress SET (.*) WHERE char_id=(\d+) AND rev=(\d+);SELECT ROW_COUNT\(\);$/.exec(q))) { const p = rows.get(Number(m[2])); if (p?.rev !== Number(m[3])) return '0'; for (const [, c, text, n] of m[1].matchAll(/(\w+)=(?:'((?:[^']|'')*)'|(\d+))/g)) p[c] = text?.replaceAll("''", "'") ?? Number(n); return '1'; }
    if ((m = /^UPDATE web_story_progress p LEFT JOIN .* SET p\.run=(\d+),p\.choices='\{\}',p\.rev=(\d+),a\.asked=0 WHERE p\.char_id=(\d+) AND p\.rev=(\d+);/.exec(q))) { const p = rows.get(Number(m[3])); if (p?.rev !== Number(m[4])) return '0'; Object.assign(p, { run: Number(m[1]), choices: '{}', rev: Number(m[2]) }); for (const k of asked.keys()) if (k.startsWith(`${m[3]}|`)) asked.set(k, 0); return '1'; }
    if (/^INSERT INTO web_story_asked/.test(q)) { for (const [, id, town, npc, v] of q.matchAll(/SELECT (\d+)(?: AS char_id)?,'([A-Z]{3})'(?: AS town)?,(\d+)(?: AS npc)?,(\d+)/g)) { const k = `${id}|${town}|${npc}`; asked.set(k, ((asked.get(k) ?? 0) | Number(v)) >>> 0); } return ''; }
    throw new Error(`不認得的句子 ${q.slice(0, 40)}`);
  }
  return { sql, rows, log, fail: () => { broken = true; }, seen: (id = 70) => JSON.parse(rows.get(id)?.seen ?? '[]'), put: (id, p) => rows.set(id, { run: 1, rev: 1, seen: '[]', choices: '{}', endings: '[]', clues: '[]', ...p }) };
}
async function rig({ config = { enabled: true, towns: ['testmap'] }, db = fakeDb(), dir = join(root, `r${made++}`, 'npc-story'), voice, face, ...files } = {}) {
  write(dir, files); writeFileSync(join(dir, 'current.json'), '{"v":1,"version":"v1"}'); writeFileSync(join(dir, 'config.json'), JSON.stringify(config));
  const w = { db, dir, sent: [], logs: [], me: { accountId: 7, characterId: 70 } };
  w.api = await createNpcStory({ dir, sql: db.sql, voice, face, where: () => ({ map: 'testmap', x: 10, y: 10 }), warn: (...a) => w.logs.push(a.join(' ')), send: (to, data) => w.sent.push({ to, data: JSON.parse(JSON.stringify(data)) }) });
  w.do = async (body, me = w.me) => { const commandId = randomUUID(), r = w.api.handle(me, { commandId, ...body }); assert.equal(r.status, 202, JSON.stringify(r)); for (const t = Date.now(); Date.now() - t < 3000;) { const hit = w.sent.findLast(m => m.data.commandId === commandId); if (hit) return hit.data; await turn(); } throw new Error('沒有結果'); };
  w.ask = (npc, ask) => w.do({ op: 'ask', npc, ask }); w.solve = (...clues) => w.do({ op: 'solve', clues }); w.book = async o => (await w.do({ op: 'book', ...o })); w.seen = film => w.do({ op: 'seen', film });
  w.can = async (name, me = w.me) => { const at = await w.api.media(me, name); if (at) assert.equal(at, join(dir, 'media', name)); return Boolean(at); };
  w.p01 = async () => { await w.ask('TST-001', 'q1'); const first = await w.ask('TST-001', 'q2'); await w.ask('TST-003', 'q1'); return [first, await w.solve('C001', 'C002')]; }; return w;
}
const settle = async () => { for (let i = 0; i < 50; i++) await turn(); }, plain = ({ commandId: _, ...r }) => r;
const load = async files => { const dir = join(root, `t${made++}`), logs = []; write(dir, files); return { logs, ...await loadStory(join(dir, 'v1'), { version: 'v1', films: loadFilms, warn: (...a) => logs.push(a.join(' ')) }) }; };

void test('沒有 films.json：能力欄位、指令、手札、每一則推送、寫進資料庫的東西都和現在一樣；媒體網址全是找不到', async () => {
  const w = await rig({ films: null }); assert.deepEqual(w.api.capability(w.me), { story: { towns: ['testmap'], solve: true, choose: true } });
  for (const body of [{ op: 'seen', film: 'F00' }, { op: 'film', film: 'F00' }]) assert.deepEqual(w.api.handle(w.me, { commandId: randomUUID(), ...body }), { status: 422, body: { error: 'story_op' } });
  await w.p01(); const { book } = await w.book(); await settle(); assert.equal('films' in book, false); assert.equal(book.clues.some(c => 'who' in c || 'film' in c), false); assert.equal(w.sent.some(m => 'film' in m.data), false);
  assert.equal(w.db.log.some(q => /^(INSERT|UPDATE).*seen/.test(q)), false); assert.equal(await w.can(M.open), false); assert.deepEqual(w.logs, []);
});
void test('能力欄位：真的載到過場才有 films；每一支都放不出來＝沒有過場；沒開的帳號沒有', async () => {
  assert.equal((await rig()).api.capability({ accountId: 7 }).story.films, true); const none = await rig({ missing: Object.values(M) }); assert.equal('films' in none.api.capability(none.me).story, false); assert.equal(none.logs.length, 1);
  assert.equal(none.api.handle(none.me, { commandId: randomUUID(), op: 'film', film: 'F01' }).status, 422);
});
void test('跟著觸發的結果來，一次一支：第一條主線線索、想通線索；看完記一次，之後不再帶', async () => {
  const w = await rig(); assert.equal('film' in await w.ask('TST-001', 'q1'), false); const first = await w.ask('TST-001', 'q2'); assert.deepEqual(first.film, { id: 'F00', poster: url(M.open), lines: [] }); assert.equal(first.gained[0].id, 'C001');
  assert.deepEqual(plain(await w.seen('F00')), { status: 'CONFIRMED', op: 'seen' }); assert.deepEqual(w.db.seen(), ['F00']); assert.equal('film' in await w.ask('TST-003', 'q1'), false);
  const got = await w.solve('C002', 'C001'); assert.deepEqual(got.film, F01B); assert.equal(got.gained[0].id, 'C003'); await w.seen('F01'); assert.deepEqual(w.db.seen(), ['F00', 'F01']);
  const { rev } = w.db.rows.get(70); assert.deepEqual(plain(await w.seen('F01')), { status: 'CONFIRMED', op: 'seen' }); assert.equal(w.db.rows.get(70).rev, rev, '看過的再說一次不寫'); assert.equal('film' in await w.book(), false);
});
void test('手札裡怎麼放那張圖：art 只跟著手札那一頁，過場不送；寫錯就整版不換', async () => {
  const art = { as: 'photo', box: [0, 10, 700, 900] }, films = FILMS(); films[0].cuts[0].art = art; const w = await rig({ films }); assert.equal('art' in (await w.book()).film, false); await w.seen('F00'); assert.deepEqual((await w.book()).book.films, [{ id: 'F00', poster: url(M.open), art }]);
  for (const wrong of [{ as: 'frame' }, { box: [0, 0, 0, 9] }, { box: [1, 2, 3] }, { box: '0,0,1,1' }, { size: 2 }, 'photo', null]) { const f = FILMS(); f[0].cuts[0].art = wrong; assert.match((await load({ films: f })).errors.join(), /F00\.1：art/, JSON.stringify(wrong)); }
});
void test('第一次開手札也會放開場，還沒有線索也算；看過就不再帶', async () => {
  const w = await rig(); assert.equal((await w.book()).film.id, 'F00'); assert.equal((await w.seen('F00')).status, 'CONFIRMED'); assert.deepEqual(w.db.seen(), ['F00'], '第一次寫進資料庫就要帶著'); const again = await w.book(); assert.equal('film' in again, false); assert.deepEqual(again.book.films, [{ id: 'F00', poster: url(M.open) }]);
  assert.equal('film' in await w.ask('TST-001', 'q1'), false); assert.equal('film' in await w.ask('TST-001', 'q2'), false);
});
void test('只拿到支線線索：還不放開場', async () => {
  const w = await rig({ edit: s => { s.c.clues.push(...[5, 6, 7].map(n => ({ id: `C00${n}`, name: `多${n}`, chapter: 1, page: '多', hint: '多' }))); s.c.puzzles.push({ id: 'P03', chapter: 1, question: '多？', needs: ['C005', 'C006'], gives: 'C007', text: '多。' }); s.t.npcs[1].asks[0].gives = ['C005', 'C006']; } });
  const got = await w.ask('TST-002', 'q1'); assert.equal(got.gained.length, 2); assert.equal('film' in got, false);
});
void test('斷線沒看到的：下次開手札補放，一次一支、照順序；換機、伺服器重開也一樣；看過的重開之後還在', async () => {
  const w = await rig(); await w.p01(); await settle(); const later = await rig({ db: w.db }); assert.equal((await later.book()).film.id, 'F00'); assert.equal((await later.book()).film.id, 'F00', '沒說看完就再帶一次'); await later.seen('F00'); assert.equal((await later.book()).film.id, 'F01'); await later.seen('F01');
  const third = await rig({ db: w.db }), out = await third.book({ chapter: 1 }); assert.equal('film' in out, false); assert.deepEqual(out.book.films.map(f => f.id), ['F00', 'F01']); assert.deepEqual((await third.do({ op: 'film', film: 'F01' })).film, F01B);
});
void test('章的封面：翻到那一章才帶；那一章已經解完就不自動放、直接算看過，換一輪也還是看過', async () => {
  const w = await rig(); await w.p01(); await w.seen('F00'); await w.seen('F01'); assert.equal('film' in await w.book({ chapter: 1 }), false); assert.equal((await w.book({ chapter: 2 })).film.id, 'C02');
  await w.solve('C003', 'C001'); await w.seen('F02'); const two = await w.book({ chapter: 2 }); assert.equal('film' in two, false); assert.deepEqual(two.book.films.map(f => f.id), ['C02', 'F02']); assert.equal((await w.do({ op: 'film', film: 'C02' })).film.id, 'C02'); assert.ok(w.db.seen().includes('C02'), '解完那一章的那次寫入順便記下，不多寫一次');
  const early = await rig(); await early.p01(); const no = await early.seen('C02'); assert.equal(no.error, 'story_film', '還沒翻到那一章'); assert.equal((await early.book({ chapter: 9 })).film.id, 'F00');
});
void test('結局：走過那個結局才放；選擇還沒開（現在）就不會有', async () => {
  const w = await rig(); w.db.put(70, { clues: '[["C001",1,1]]', endings: '["E1"]', seen: '["F00"]' }); assert.equal((await w.book()).film.id, 'E1'); await w.seen('E1'); assert.deepEqual([(await w.book()).book.films, (await w.book({ chapter: 2 })).book.films].map(l => l.map(f => f.id)), [['F00'], ['E1']], '沒寫哪一章的結局，放翻得到的最後一章');
  const x = await rig(); x.db.put(70, { clues: '[["C001",1,1]]', endings: '["E2"]', seen: '["F00"]' }); assert.equal('film' in await x.book(), false); assert.equal((await x.do({ op: 'film', film: 'E1' })).error, 'story_film');
});
// 支線：告示牌的 B1。阿湯 q5、阿匙 q5 要選 a；阿湯 q6 要選 b；阿湯 q7 要 B1 和 B2 都選 a；阿湯 q8 停用；阿匙 q6 只看 B2
const aside = s => {
  const opt = n => [{ id: 'a', label: `甲${n}`, text: `好${n}。` }, { id: 'b', label: `乙${n}`, text: `不${n}。` }], q = (id, choice, more) => ({ id, ask: `假問題${id}？`, text: `假回答${id}。`, when: { choice }, ...more });
  s.k.choices.push({ id: 'B1', side: true, npc: 'TST-003', text: '假支線一？', options: opt(1) }, { id: 'B2', side: true, npc: 'TST-003', text: '假支線二？', options: opt(2) });
  s.t.npcs[0].asks.push(q('q5', { B1: ['a'] }), q('q6', { B1: ['b'] }), q('q7', { B1: ['a'], B2: ['a'] }), q('q8', { B1: ['a'] }, { retired: true })); s.t.npcs[1].asks.push(q('q5', { B1: ['a'] }), q('q6', { B2: ['a'] }));
};
const SIDE = () => [...FILMS(), { id: 'S01', kind: 'side', choice: 'B1', cuts: [{ poster: M.spare }] }];
void test('支線過場：選了那一邊之後，那一邊的問題全部問過才播一次；只問一半不播；同時看兩個支線選擇的、停用的、只看別的、另一邊的都不算', async () => {
  const w = await rig({ edit: aside, films: SIDE() }); w.db.put(70, { choices: '{"B1":"a","B2":"a"}', seen: '["F00"]' }); assert.equal('film' in await w.book(), false); assert.equal('film' in await w.ask('TST-001', 'q5'), false, '只問一半'); assert.equal('film' in await w.ask('TST-001', 'q5'), false);
  assert.equal('film' in await w.book(), false); assert.equal((await w.seen('S01')).error, 'story_film'); assert.equal((await w.do({ op: 'film', film: 'S01' })).error, 'story_film'); assert.equal(await w.can(M.spare), false); assert.equal(JSON.stringify(w.sent.map(m => m.data)).includes('S01'), false);
  assert.deepEqual((await w.ask('TST-002', 'q5')).film, { id: 'S01', poster: url(M.spare), lines: [] }, '兩個支線選擇的 q7、只看 B2 的 q6 都還沒問'); assert.equal(await w.can(M.spare), true); await settle();
  const later = await rig({ db: w.db, edit: aside, films: SIDE() }); assert.equal((await later.book()).film.id, 'S01', '斷線沒看到的下次開手札補放'); await later.seen('S01');
  for (const [n, a] of [['TST-002', 'q5'], ['TST-001', 'q5'], ['TST-001', 'q7'], ['TST-002', 'q6']]) assert.equal('film' in await later.ask(n, a), false, '播過不再自動播'); const { book, film } = await later.book({ chapter: 0 }); assert.equal(film, undefined); assert.deepEqual([book.chapter, book.films, book.chapters.some(c => c.chapter === 0)], [0, [{ id: 'S01', poster: url(M.spare) }], true]);
  assert.deepEqual((await later.book({ chapter: 1 })).book.films.map(f => f.id), ['F00']); assert.equal((await later.do({ op: 'film', film: 'S01' })).film.id, 'S01');
});
void test('支線過場：選另一邊看另一邊的問題；沒選過就不播；還沒看過之前手札不多一頁', async () => {
  const b = await rig({ edit: aside, films: SIDE() }); b.db.put(70, { choices: '{"B1":"b"}', seen: '["F00"]' }); assert.equal((await b.ask('TST-001', 'q6')).film.id, 'S01'); assert.deepEqual((await b.book()).book.chapters, []);
  const no = await rig({ edit: aside, films: SIDE() }); no.db.put(70, { choices: '{"B2":"a"}', seen: '["F00"]' }); assert.equal('film' in await no.ask('TST-002', 'q6'), false); assert.equal('film' in await no.book(), false);
});
void test('沒看過的編號和不存在的編號：回得一模一樣；沒輪到的說「看完了」也是；都不寫', async () => {
  const w = await rig(); await w.ask('TST-001', 'q1'); await settle(); w.db.log.length = 0;
  for (const op of ['film', 'seen']) { const all = []; for (const film of ['F00', 'F01', 'C02', 'E1', 'F99', '__proto__', '隨便']) all.push(plain(await w.do({ op, film }))); for (const r of all) assert.deepEqual(r, { status: 'REJECTED', op, error: 'story_film' }); }
  assert.deepEqual(w.db.log, []); assert.deepEqual(w.db.seen(), []); await w.ask('TST-001', 'q2'); assert.equal((await w.do({ op: 'film', film: 'F00' })).error, 'story_film', '輪到了但還沒看完，不能重看');
  for (const body of [{ op: 'seen' }, { op: 'film', film: 3 }, { op: 'film', film: 'x'.repeat(65) }, { op: 'seen', film: 'F00', more: 1 }]) assert.equal(w.api.handle(w.me, { commandId: randomUUID(), ...body }).status, 422);
});
void test('沒看過的過場連數量都不出現：走完一條線索，整段推送裡找不到還沒輪到的編號、檔名、旁白', async () => {
  const w = await rig(), none = words => { const all = JSON.stringify(w.sent.map(m => m.data)); for (const s of words) assert.equal(all.includes(s), false, s); };
  const later = ['F02', '"E1"', M.two, M.end, M.a, M.aPic, M.aSay, '假旁白甲', '"cuts"', 'opening', '"kind":"c']; await w.do({ op: 'look' }); await w.ask('TST-001', 'q1'); await w.do({ op: 'guide', step: 1 }); none([...later, 'F00', 'F01', 'C02', M.open, M.b, 'media', 'film']);
  await w.ask('TST-001', 'q2'); await w.book(); none([...later, 'F01', 'C02', M.b, M.bPic, M.cover, '假旁白乙']); const { book } = await w.book(); assert.equal('films' in book, false, '還沒看完：手札也不提'); assert.equal(book.clues.some(c => 'film' in c), false);
  await w.seen('F00'); await w.ask('TST-003', 'q1'); await w.solve('C001', 'C002'); await w.book(); none([...later, 'C02', M.cover]);
});
void test('媒體檔：看過或正輪到他看的才給；猜網址、還沒輪到的、沒挑中的那一支、別的角色、沒登入、沒開的帳號、怪檔名都是找不到', async () => {
  const w = await rig(); await w.ask('TST-001', 'q1'); for (const name of Object.values(M)) assert.equal(await w.can(name), false); await w.ask('TST-001', 'q2'); assert.equal(await w.can(M.open), true);
  await w.ask('TST-003', 'q1'); await w.solve('C001', 'C002'); assert.deepEqual([await w.can(M.b), await w.can(M.bPic)], [true, true]); for (const name of [M.a, M.aPic, M.aSay, M.cover, M.two, M.end, M.spare, 'f'.repeat(64) + '.webp', M.b.replace('mp4', 'ogg'), `../v1/films.json`, `..%2f${M.b}`, `${M.b}/`, M.b.toUpperCase(), '', undefined]) assert.equal(await w.can(name), false, name);
  const other = { accountId: 8, characterId: 80 }; assert.equal(await w.can(M.b, other), false); assert.equal(await w.can(M.open, other), false); for (const me of [null, { accountId: 7 }, { accountId: 7, characterId: 0 }]) assert.equal(await w.can(M.b, me), false);
  await w.seen('F00'); await w.seen('F01'); await settle(); const later = await rig({ db: w.db }); later.db.log.length = 0; assert.deepEqual(await Promise.all(Array.from({ length: 20 }, () => later.can(M.b))), Array(20).fill(true)); assert.equal(later.db.log.length, 1, '重開之後大家一起要，也只讀一次'); await later.can(M.bPic); await later.can('f'.repeat(64) + '.webp'); assert.equal(later.db.log.length, 1); assert.equal(await later.can(M.a), false);
  const shut = await rig({ db: w.db, config: { enabled: true, testTowns: ['testmap'], testers: [7] } }); assert.deepEqual([await shut.can(M.b), await shut.can(M.b, { accountId: 9, characterId: 70 })], [true, false], '還沒開給這個帳號');
  writeFileSync(join(w.dir, 'config.json'), '{"enabled":false}'); await w.api.reload(); assert.equal(await w.can(M.b), false, '關掉就全部找不到');
});
void test('媒體檔：讀不到進度就是找不到，不寫任何東西；放到一半條件變了，正在放的那一支還拿得到', async () => {
  const dead = fakeDb(), w = await rig({ db: { ...dead, sql: async q => { if (q.startsWith("SELECT 'P'")) throw new Error('down'); return dead.sql(q); } } }); assert.equal(await w.can(M.b), false);
  const x = await rig(); await x.p01(); x.db.log.length = 0; await x.can(M.b); await x.can(M.two); assert.deepEqual(x.db.log, []); const p = x.db.rows.get(70); p.choices = '{"K1":"a"}'; p.rev++; assert.equal((await x.seen('F01')).status, 'UNKNOWN', '別處先寫了：版次不對'); assert.deepEqual(x.db.seen(), []);
  assert.deepEqual([await x.can(M.b), await x.can(M.bPic)], [true, true]); assert.equal((await x.seen('F01')).status, 'CONFIRMED'); assert.deepEqual((await x.do({ op: 'film', film: 'F01' })).film, F01A);
});
void test('cuts：由上往下只挑一支，跟著當下的選擇；重看照重看時的條件；都不符合就不送', async () => {
  const w = await rig(); w.db.put(70, { clues: '[["C001",1,1],["C002",1,1],["C003",1,1]]', choices: '{"K1":"a"}', seen: '["F00"]' }); assert.deepEqual((await w.book()).film, F01A); assert.deepEqual([await w.can(M.aSay), await w.can(M.b)], [true, false]); await w.seen('F01');
  const b = await rig({ db: w.db }); w.db.rows.get(70).choices = '{"K1":"b"}'; assert.deepEqual((await b.do({ op: 'film', film: 'F01' })).film, F01B); assert.equal(await b.can(M.a), false);
  const only = FILMS(); only[2].cuts.pop(); const x = await rig({ films: only }); x.db.put(70, { clues: '[["C003",1,1]]', seen: '["F00","F01"]' }); assert.equal((await x.do({ op: 'film', film: 'F01' })).error, 'story_film'); assert.deepEqual((await x.book({ chapter: 1 })).book.films.map(f => f.id), ['F00']);
});
void test('重看：不改進度、不給線索、不跳抉擇、不寫資料庫', async () => {
  const w = await rig(); await w.p01(); await w.seen('F00'); await w.seen('F01'); await settle(); const before = JSON.stringify([...w.db.rows]), log = w.db.log.length; const r = await w.do({ op: 'film', film: 'F01' });
  assert.deepEqual(plain(r), { status: 'CONFIRMED', op: 'film', film: F01B }); await settle(); assert.equal(JSON.stringify([...w.db.rows]), before); assert.equal(w.db.log.length, log); assert.equal('film' in await w.book(), false);
});
void test('寫「看過」失敗：回結果未定、不當成看過，下次開手札再帶', async () => {
  const w = await rig(); await w.ask('TST-001', 'q1'); await w.ask('TST-001', 'q2'); w.db.fail(); assert.equal((await w.seen('F00')).status, 'UNKNOWN'); assert.deepEqual(w.db.seen(), []); assert.equal((await w.book()).film.id, 'F00'); assert.equal((await w.seen('F00')).status, 'CONFIRMED');
  w.db.log.length = 0; await w.ask('TST-003', 'q1'); assert.deepEqual(w.db.seen(), ['F00'], '之後別的進度寫入不會把它洗掉'); assert.deepEqual(JSON.parse(w.db.rows.get(70).clues).map(c => c[0]), ['C001', 'C002']);
});
void test('手札：線索是哪一支過場之前想通的（看過才有）；是誰說的、說了哪一句；自己想通的沒有這個人', async () => {
  const w = await rig({ voice: (account, id, text) => (id === '9001' ? { audioUrl: `/v/${text.length}`, captionStarts: [0] } : undefined) }); await w.p01(); let rows = (await w.book({ chapter: 1 })).book.clues; const at = id => rows.find(c => c.id === id);
  assert.deepEqual(at('C001').who, { npc: 'TST-001', key: '9001', name: '阿湯', said: { text: '你看，彎成一個圈，當戒指剛好。', audioUrl: '/v/15', captionStarts: [0] } }); assert.deepEqual(at('C002').who, { npc: 'TST-003', key: 'testmap:111:12,10', name: '告示牌', said: { text: '「昨晚磁鐵走失，撿到請還。」' } });
  assert.deepEqual(['who' in at('C003'), 'film' in at('C003'), at('C003').from], [false, false, null]); await w.seen('F00'); await w.seen('F01'); rows = (await w.book({ chapter: 1 })).book.clues; assert.equal(at('C003').film, 'F01'); assert.equal('film' in at('C001'), false);
});
void test('是誰說的分不出來就不寫：兩位都問過、那一句現在有別的說法、也可能是自己想通的', async () => {
  const who = async (edit, asked, extra) => { const w = await rig({ edit }); w.db.put(70, { clues: '[["C001",1,1],["C002",1,1]]', ...extra }); for (const [n, a] of asked) await w.ask(n, a); return (await w.book({ chapter: 1 })).book.clues[0].who?.npc; };
  const both = s => { s.t.npcs[1].asks[0].gives = ['C001']; }, one = [['TST-001', 'q1'], ['TST-001', 'q2']]; assert.equal(await who(both, one), 'TST-001'); assert.equal(await who(both, [...one, ['TST-002', 'q1']]), undefined); assert.equal(await who(both, []), undefined, '兩位都可能');
  assert.equal(await who(s => { s.t.npcs[0].asks[1].variants = [{ id: 'v1', when: { has: ['C002'] }, text: '另一種說法。' }]; }, one), undefined); assert.equal(await who(s => { s.t.npcs[0].asks[1].variants = [{ id: 'v1', when: { has: ['C004'] }, text: '另一種說法。' }]; }, one), 'TST-001');
  assert.equal(await who(s => { s.c.clues.push({ id: 'C005', name: '多', chapter: 1, page: '多', hint: '多' }); s.t.npcs[1].asks[0].gives = ['C005']; s.c.puzzles.push({ id: 'P03', chapter: 2, question: '多？', needs: ['C002', 'C005'], gives: 'C001', text: '多。' }); }, one, { clues: '[["C001",1,1],["C002",1,1],["C005",1,1]]' }), undefined);
});
void test('手札加了人和過場之後，一頁還是不超過上限；翻完每一頁剛好每條一次', async () => {
  const { text, errors } = await load({ edit: s => { for (let i = 10; i < 99; i++) { s.c.clues.push({ id: `C0${i}`, name: `多${i}`, chapter: 1, page: '字'.repeat(80), hint: '字'.repeat(40) }); } s.t.npcs[1].asks[0].gives = s.c.clues.slice(4).map(c => c.id); s.t.npcs[1].asks[0].text = '字'.repeat(90); } }); assert.deepEqual(errors, []);
  const { bookExtras } = await import('../ops/ro-stack/story-films.mjs'), p = { ...emptyProgress(), clues: Object.keys(text.clues).map(c => [c, 1, 1]), seen: ['F00', 'F01'], asked: { 'TST-002': 1 } }, voice = () => ({ audioUrl: '/ro/audio/npc-fixed/' + 'a'.repeat(64) + '.ogg', captionStarts: Array.from({ length: 90 }, (_, i) => i + 0.123) });
  const all = []; for (let page = 1, more = true; more; page++) { assert.ok(page < 99); const { book } = step(text, p, { op: 'book', chapter: 1, page }, 1, 0, { extras: bookExtras(text, p, voice) }).push; assert.ok(Buffer.byteLength(JSON.stringify(book)) <= BOOK_MAX); all.push(...book.clues.map(c => c.id)); more = book.more; }
  assert.equal(new Set(all).size, all.length); assert.equal(all.length, 92);
});

void test('從頭再走一次：看過的過場留著、不再自動播、手札照樣能重看；還沒看過的照常輪到', async () => {
  const w = await rig(); await w.p01(); await w.seen('F00'); await w.seen('F01'); await settle(); Object.assign(w.db.rows.get(70), { endings: '["E1"]' });
  const next = await rig({ db: w.db }); assert.equal((await next.book()).film.id, 'E1'); await next.seen('E1'); const before = next.db.seen(); assert.ok(['F00', 'F01', 'E1'].every(id => before.includes(id)));
  assert.equal((await next.do({ op: 'restart', run: 1 })).run, 2); assert.deepEqual(next.db.seen(), before); await settle();
  for (const at of [next, await rig({ db: w.db })]) {
    const { film, book } = await at.book({ chapter: 1 }); assert.equal(film, undefined); assert.equal(book.run, 2); assert.ok(book.films.some(f => f.id === 'F01')); assert.equal((await at.do({ op: 'film', film: 'F00' })).film.id, 'F00');
  }
  for (const r of await next.p01()) { assert.equal(r.status, 'CONFIRMED'); assert.equal('film' in r, false, '第二輪不再自動播'); }
});
void test('問到最後一題：結局和結局過場在同一則推送；抉擇決定放哪一支', async () => {
  const w = await rig(); await w.ask('TST-001', 'q1'); await w.ask('TST-001', 'q2'); await w.ask('TST-003', 'q1'); await w.solve('C001', 'C002'); await w.seen('F00');
  await w.ask('TST-002', 'q2'); assert.equal((await w.do({ op: 'choose', choice: 'K1', option: 'a' })).status, 'CONFIRMED'); assert.deepEqual((await w.book()).film, F01A); await w.seen('F01');
  await w.ask('TST-001', 'q4'); await w.do({ op: 'choose', choice: 'K2', option: 'a' }); await w.ask('TST-003', 'q2'); const end = await w.ask('TST-003', 'q3'); assert.deepEqual([end.ending.id, end.film.id], ['E1', 'E1']);
});
void test('手札裡的人帶人像：和站著的名單同一份，照點他用的編號拿；沒有人像就沒有這一欄', async () => {
  const w = await rig({ face: key => (key === '9001' ? { from: '92' } : undefined) }); await w.p01(); const { clues } = (await w.book({ chapter: 1 })).book, who = id => clues.find(c => c.id === id).who;
  assert.deepEqual(who('C001').face, { from: '92' }); assert.equal('face' in who('C002'), false);
});
void test('films.json 檢查：格式錯就整版不換、繼續用舊的；訊息只有編號，沒有內容；沒有的檔只記一行、只少那一支', async () => {
  const bad = async (edit, why) => { const films = FILMS(); const whole = edit(films) ?? films, r = await load({ films: whole }); assert.equal(r.text, null, String(why)); assert.match(r.errors.join('\n'), why); assert.equal(/假旁白|[0-9a-f]{64}/.test(r.errors.join()), false); };
  await bad(() => '{壞掉', /films\.json：不是正確的 JSON/); await bad(() => '[]', /最外層要是物件/); await bad(() => ({ v: 2, films: [] }), /格式版本不是 1/); await bad(() => ({ v: 1, films: {} }), /films 要是清單/); await bad(f => { f[1].id = 'F00'; }, /F00：編號重複/); await bad(f => { f[0].id = 'x'; }, /編號格式不對/); await bad(f => { f[0].kind = 'movie'; }, /F00：kind/);
  await bad(f => { f[2].after = ['P99']; }, /F01：.*P99/); await bad(f => { delete f[2].after; }, /F01：.*after/); await bad(f => { delete f[1].chapter; }, /C02：.*chapter/); await bad(f => { f[2].chapter = 9; }, /F01：.*chapter/); await bad(f => { f[4].ending = 'E9'; }, /E1：.*ending/); await bad(f => { f[0].cuts = []; }, /F00：cuts/); await bad(f => { f[2].cuts.reverse(); }, /F01\.1：.*後面/);
  await bad(f => { f[2].cuts[0].when = { choice: { K9: ['a'] } }; }, /F01\.1：.*K9/); await bad(f => { f[2].cuts[0].when = { choice: { K1: ['z'] } }; }, /K1\.z/); await bad(f => { f[2].cuts[0].when = { asked: ['q1'] }; }, /asked/); await bad(f => { f[2].cuts[0].when = { has: ['C099'] }; }, /C099/); await bad(f => { f[2].cuts[0].when = { moon: 1 }; }, /不認得的條件 moon/);
  await bad(f => { f[0].cuts[0].poster = '../x.webp'; }, /F00\.1：poster/); await bad(f => { f[2].cuts[1].video = M.bPic; }, /F01\.2：video/); await bad(f => { f[2].cuts[0].seconds = -1; }, /seconds/); await bad(f => { f[2].cuts[0].lines[0].at = '1'; }, /F01\.1：.*at/); await bad(f => { f[2].cuts[0].lines[0].text = '有<b>'; }, /F01\.1：字幕/); await bad(f => { f[2].cuts[0].lines[0].starts = ['a']; }, /starts/); await bad(f => { f[2].cuts[0].lines = Array.from({ length: 200 }, (_, at) => ({ at, text: '字'.repeat(80) })); }, /太大/);
  for (const choice of [undefined, 'B9', 'K1']) assert.match((await load({ edit: aside, films: [{ id: 'S01', kind: 'side', choice, cuts: [{ poster: M.open }] }] })).errors.join(), /S01：choice/); await bad(f => { f[0].choice = 'K1'; }, /F00：choice/);
  const lost = await load({ missing: [M.b, M.end] }); assert.deepEqual(lost.errors, []); assert.equal(lost.logs.length, 1); assert.match(lost.logs[0], /F01\.2.*E1\.1/); assert.equal(/[0-9a-f]{64}/.test(lost.logs[0]), false); const w = await rig({ missing: [M.b, M.end] }); await w.p01(); await w.seen('F00'); assert.equal('film' in await w.book(), false, '少了影片：那一支不送，也不改放別支'); assert.equal((await w.do({ op: 'film', film: 'F01' })).error, 'story_film'); assert.equal((await w.book({ chapter: 2 })).film.id, 'C02', '別支照常');
  const one = await rig({ missing: [M.a] }); one.db.put(70, { clues: '[["C003",1,1]]', choices: '{"K1":"a"}', seen: '["F00"]' }); assert.equal('film' in await one.book({ chapter: 1 }), false, '挑中的那一支少了檔，不能改放別的條件的');
  const keep = await rig(); writeFileSync(join(keep.dir, 'v1', 'films.json'), '{壞掉'); assert.equal((await keep.api.reload()).ok, false); assert.equal((await keep.book()).film.id, 'F00'); rmSync(join(keep.dir, 'v1', 'films.json')); assert.equal((await keep.api.reload()).ok, true); assert.equal('films' in keep.api.capability(keep.me).story, false);
  const { text } = await load({}); assert.ok(Object.isFrozen(text.films.list[0].cuts[0].view)); assert.ok(FILM_MAX <= 16 * 1024);
});

void test('路由：GET /api/story/media/ 要登入才走得到；沿用現有的 Range 寫法、快取標 private；找不到就 404，不分原因', async t => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n'), cut = (from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a + 1); assert.ok(a > 0 && b > a, from); return source.slice(a, b); };
  assert.ok(source.indexOf("if (!account) return json(response, 401, { error: '請先登入' });") < source.indexOf("url.pathname.startsWith('/api/story/media/')"), '登入檢查在前面');
  const block = cut("    if (url.pathname.startsWith('/api/story/media/')", "    if (url.pathname.startsWith('/api/social/')"), w = await rig(); await w.p01();
  const context = vm.createContext({ stat, extname, relative, basename, createReadStream, pipeline, Date, Number, String, Math, webRoot: '/nowhere', publicRoot: '/nowhere', mime: { '.webp': 'image/webp', '.mp4': 'video/mp4', '.ogg': 'audio/ogg' }, securityHeaders: { 'x-content-type-options': 'nosniff' }, etagMatches: (a, b) => a === b, staticCacheControl: () => 'public', verifiedServiceMediaHeaders: () => null, npcStory: w.api, json: (r, status, body) => { r.writeHead(status, { 'cache-control': 'no-store' }); r.end(JSON.stringify(body)); } });
  vm.runInContext(`${cut('async function serveMediaRange(', '\nfunction sessionCookie(')}\nthis.route = async (url, request, response, account) => {\n${block}\n};`, context);
  const server = createServer((q, r) => { context.route(new URL(q.url, 'http://x'), q, r, w.me).catch(e => { r.writeHead(500); r.end(String(e)); }); }); await new Promise(go => { server.listen(0, '127.0.0.1', go); }); t.after(() => server.close());
  const get = (path, headers = {}) => new Promise((yes, no) => { const q = httpRequest({ port: server.address().port, host: '127.0.0.1', path, headers, agent: false }, r => { const parts = []; r.on('data', d => parts.push(d)); r.on('end', () => yes({ status: r.statusCode, headers: r.headers, body: Buffer.concat(parts).toString() })); }); q.on('error', no); q.end(); });
  const size = Buffer.byteLength(WORD[M.b]), all = await get(url(M.b)); assert.deepEqual([all.status, all.body, all.headers['content-type'], all.headers['accept-ranges'], all.headers['content-length']], [200, WORD[M.b], 'video/mp4', 'bytes', String(size)]); assert.match(all.headers['cache-control'], /^private\b/); assert.equal(/public/.test(all.headers['cache-control']), false);
  const part = await get(url(M.b), { range: 'bytes=0-1' }); assert.deepEqual([part.status, part.headers['content-range'], part.headers['content-length']], [206, `bytes 0-1/${size}`, '2']); assert.equal((await get(url(M.b), { range: `bytes=${size}-` })).status, 416); assert.equal((await get(url(M.b), { 'if-none-match': all.headers.etag })).status, 304);
  const no = [url(M.a), url('f'.repeat(64) + '.mp4'), url('x'), url('')].map(p => get(p)); for (const r of await Promise.all(no)) assert.deepEqual([r.status, r.body, r.headers['cache-control']], [404, '{"error":"not_found"}', 'no-store']);
  rmSync(join(w.dir, 'media', M.bPic)); assert.deepEqual([(await get(url(M.bPic))).status, (await get(url(M.bPic))).body], [404, '{"error":"not_found"}'], '檔案後來不見了也一樣');
});
