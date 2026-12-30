// G8L-211 NPC 劇情引擎與受理（ops/ro-stack/story-engine.mjs、story-service.mjs）：假故事、假存取、假時鐘；假故事沒有的情況在記憶體改一份
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { BOOK_MAX, REPLY_MAX, emptyProgress, markOf, peopleOn, step, whoIs } from '../ops/ro-stack/story-engine.mjs';
import { createMemoryStore, createStory } from '../ops/ro-stack/story-service.mjs';
import { hasClue, loadStory, meets, wasAsked } from '../ops/ro-stack/story-text.mjs';

const STORY_TABLES = readFileSync(new URL('../ops/ro-stack/sql/019-npc-story.sql', import.meta.url), 'utf8');
const read = name => readFileSync(new URL(`./fixtures/npc-story/${name}`, import.meta.url), 'utf8');
const root = mkdtempSync(join(tmpdir(), 'story2-')); after(() => rmSync(root, { recursive: true, force: true })); let made = 0;
async function story(edit = () => {}) {
  const s = { t: JSON.parse(read('towns/testmap.json')), c: JSON.parse(read('clues.json')), k: JSON.parse(read('choices.json')), h: JSON.parse(read('chapters.json')), bind: read('npc-bind.csv') }; edit(s);
  const dir = join(root, `s${made++}`); mkdirSync(join(dir, 'towns'), { recursive: true });
  for (const [name, body] of [['towns/testmap.json', s.t], ['clues.json', s.c], ['choices.json', s.k], ['chapters.json', s.h], ['npc-bind.csv', s.bind]]) writeFileSync(join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  const { text, errors } = await loadStory(dir, { version: `s${made}` }); assert.deepEqual(errors, []); return text;
}
const base = await story(), npc = (s, n) => s.t.npcs[n - 1], ids = push => push.asks.map(a => a.id);
const deep = v => { if (v && typeof v === 'object') { Object.values(v).forEach(deep); Object.freeze(v); } return v; };
// 一位玩家一路走下去；每一步都把輸入凍住，引擎改到就會丟錯
function walk(text = base, start = {}) {
  const w = { p: deep({ ...emptyProgress(), ...start }), t: 1000 };
  w.do = command => { const r = step(text, w.p, deep(command), ++w.t); if (r.progress) w.p = deep(r.progress); w.last = r; return r.error ? r : r.push; };
  w.ask = ref => { const [id, ask] = ref.split('.'); return w.do({ op: 'ask', npc: id, ask }); }; w.open = id => w.do({ op: 'open', npc: id });
  w.choose = (choice, option) => w.do({ op: 'choose', choice, option }); w.solve = (...clues) => w.do({ op: 'solve', clues }); w.book = o => w.do({ op: 'book', ...o }).book; return w;
}
const toC003 = w => { w.ask('TST-001.q1'); w.ask('TST-001.q2'); w.ask('TST-003.q1'); w.solve('C001', 'C002'); return w; };

void test('假故事每個選項走一遍：問過的標記、追問來回、線索、變化、換了選項的清單', () => {
  const w = walk(); let r = w.open('TST-001');
  assert.deepEqual(r, { npc: 'TST-001', name: '阿湯', line: { id: 'open', text: '早安！今天的湯只能用手喝。', mood: 'calm' }, asks: [{ id: 'q1', ask: '為什麼用手喝？', asked: false }], gained: [] });
  r = w.ask('TST-001.q1'); assert.deepEqual([r.line.id, ids(r)], ['q1', ['q2']], '有追問就換成追問'); assert.deepEqual([w.last.save, w.last.asked], [false, 'TST-001']);
  r = w.ask('TST-001.q2'); assert.deepEqual(r.gained, [{ id: 'C001', name: '彎掉的湯匙', hint: '湯匙自己不會彎。村口的告示牌今天多了一行字。' }]); assert.deepEqual(r.asks, [{ id: 'q1', ask: '為什麼用手喝？', asked: true }], '問完回到上一層'); assert.equal(w.last.save, true);
  r = w.ask('TST-001.q2'); assert.deepEqual([r.gained, w.p.clues.length, w.last.save, w.last.asked], [[], 1, false, null], '再問一次：照樣回答，線索不再給');
  r = w.ask('TST-003.q1'); assert.equal(r.gained[0].id, 'C002'); assert.deepEqual(ids(r), ['q1']);
  assert.deepEqual(ids(w.open('TST-002')), ['q1']); assert.equal(w.ask('TST-002.q1').line.text, '那就好。當我沒說。');
  r = w.solve('C002', 'C001'); assert.deepEqual([r.gained[0].id, r.line.text], ['C003', '原來如此，兩件事是同一塊磁鐵做的。'], 'P01 不管順序');
  r = w.ask('TST-002.q2'); assert.deepEqual(r.choice, { id: 'K1', text: '你都知道了。那塊磁鐵是我養的。你看怎麼辦才好？', options: [{ id: 'a', label: '換成木湯匙' }, { id: 'b', label: '把磁鐵搬遠' }] });
  r = w.choose('K1', 'a'); assert.deepEqual([r.npc, r.line, w.p.choices], ['TST-002', { id: 'K1.a', text: '也對，木頭的吸不走。', mood: 'calm' }, { K1: 'a' }]);
  assert.deepEqual(w.ask('TST-001.q1').line, { id: 'q1.v1', text: '現在不用了，有人賠我一支新的。', mood: 'calm' });
  r = w.ask('TST-001.q4'); assert.equal(r.choice.id, 'K2'); w.choose('K2', 'a');
  assert.deepEqual(ids(w.open('TST-003')), ['q1', 'q2']); assert.deepEqual(ids(w.ask('TST-003.q2')), ['q3', 'q4']);
  r = w.ask('TST-003.q4'); assert.deepEqual(r.asks.map(a => [a.id, a.asked]), [['q3', false], ['q4', true]], '這一層還沒問完，留在這一層');
  r = w.ask('TST-003.q3'); assert.deepEqual([r.line.id, r.ending.id, w.p.endings, ids(r)], ['q3', 'E1', ['E1'], ['q1', 'q2']]);
});
void test('四個結局；同一輪再問一次重新判斷，走過的都記著', () => {
  const end = (k1, k2) => { const w = toC003(walk()); w.ask('TST-002.q2'); if (k1) w.choose('K1', k1); w.ask('TST-001.q4'); if (k2) w.choose('K2', k2); w.ask('TST-003.q2'); w.fin = w.ask('TST-003.q3').ending.id; return w; };
  assert.deepEqual([end('a', 'a').fin, end('b', 'b').fin, end('a', 'b').fin, end().fin], ['E1', 'E2', 'E3', 'E3']);
  const w = end('a', 'a'); w.solve('C003', 'C001'); assert.equal(w.ask('TST-003.q3').ending.id, 'E4'); assert.deepEqual(w.p.endings, ['E1', 'E4']); w.ask('TST-003.q3'); assert.deepEqual(w.p.endings, ['E1', 'E4']); assert.equal(w.last.save, false);
});
void test('第二輪：上一輪拿過 E4 的線索只能看；兩個都選 a、沒再解 P02 → E1；再拿到的算這一輪的', () => {
  const old = [['C001', 1, 1], ['C002', 2, 1], ['C003', 3, 1], ['C004', 4, 1]], w = walk(base, { run: 2, clues: old, endings: ['E4'] });
  assert.equal(w.ask('TST-001.q4').error, 'story_locked'); assert.equal(w.solve('C001', 'C002').error, 'story_no_link'); assert.deepEqual(w.book({ chapter: 1 }).clues.map(c => [c.id, c.old]), [['C001', true], ['C002', true], ['C003', true]]); assert.deepEqual(w.book({ chapter: 1 }).puzzles, []);
  w.ask('TST-001.q1'); assert.equal(w.ask('TST-001.q2').gained[0].id, 'C001'); assert.deepEqual(w.p.clues.filter(c => c[0] === 'C001').map(c => c[2]), [2]); assert.equal(w.book({ chapter: 1 }).clues.find(c => c.id === 'C001').old, undefined);
  w.ask('TST-003.q1'); w.solve('C001', 'C002'); w.ask('TST-002.q2'); w.choose('K1', 'a'); w.ask('TST-001.q4'); w.choose('K2', 'a'); w.ask('TST-003.q2'); assert.equal(w.ask('TST-003.q3').ending.id, 'E1'); assert.deepEqual(w.p.endings, ['E4', 'E1']);
});
void test('不存在、停用、條件不符合、追問還沒接到：回得一模一樣；已經問過的，之後條件提高也不收回', async () => {
  const w = walk(); for (const ref of ['TST-001.q2', 'TST-001.q3', 'TST-001.q4', 'TST-001.q32', 'TST-001.x']) assert.deepEqual(w.ask(ref), { error: 'story_locked' }, ref);
  for (const [k, o] of [['K1', 'a'], ['K9', 'a'], ['K1', 'z'], ['constructor', 'a']]) assert.deepEqual(w.choose(k, o), { error: 'story_locked' });
  for (const id of ['TST-009', '__proto__', 'x']) assert.deepEqual(w.open(id), { error: 'story_npc_unknown' }); assert.deepEqual(w.p, emptyProgress());
  const strict = await story(s => { npc(s, 1).asks[1].when = { has: ['C003'] }; npc(s, 2).asks[0].gives = ['C001']; }), again = walk(strict, { asked: { 'TST-001': 3 } });
  assert.deepEqual(ids(again.ask('TST-001.q1')), ['q2']); assert.equal(again.ask('TST-001.q2').line.id, 'q2');
});
void test('關鍵選擇：關掉不算決定、再問同一題會再出現；選過就不能改；沒寫 asked 的打招呼就出現；要兩個選擇的缺一個都不出現', async () => {
  const text = await story(s => {
    s.k.choices.push({ id: 'K3', npc: 'TST-003', when: { has: ['C001'] }, text: '牌子晃了一下。', options: [{ id: 'a', label: '扶好', text: '（好了。）', gives: ['C002'] }, { id: 'b', label: '不管', text: '（它自己停了。）' }] });
    npc(s, 2).asks.push({ id: 'q3', ask: '兩件都決定了。', text: '嗯。', when: { choice: { K1: ['a', 'b'], K2: ['a'] } } });
  });
  const w = walk(text); assert.equal(w.open('TST-003').choice, undefined); toC003(w); assert.equal(w.ask('TST-002.q1').choice, undefined); assert.equal(w.ask('TST-002.q2').choice.id, 'K1'); assert.equal(w.open('TST-002').choice, undefined); assert.equal(w.ask('TST-002.q2').choice.id, 'K1');
  w.choose('K1', 'b'); assert.deepEqual(w.choose('K1', 'a'), { error: 'story_chosen', push: { chosen: { id: 'K1', option: 'b' } } }); assert.equal(w.p.choices.K1, 'b'); assert.equal(w.ask('TST-002.q2').choice, undefined);
  assert.ok(!ids(w.open('TST-002')).includes('q3')); w.ask('TST-001.q4'); w.choose('K2', 'a'); assert.ok(ids(w.open('TST-002')).includes('q3'));
  assert.equal(w.open('TST-003').choice.id, 'K3'); const one = walk(text); one.ask('TST-001.q1'); one.ask('TST-001.q2'); assert.equal(one.choose('K3', 'a').gained[0].id, 'C002');
});
void test('會換的開場：選之前說 open，選 a、選 b 各說各的；兩個問句相同、編號不同的選項不會搞混', async () => {
  const text = await story(s => {
    npc(s, 1).opens = [{ id: 'o1', when: { choice: { K1: ['a'] } }, text: '木湯匙很好用。' }, { id: 'o2', when: { choice: { K1: ['b'] } }, text: '井邊好熱鬧。', mood: 'happy' }];
    npc(s, 2).asks.push({ id: 'q3', ask: '我又沒有問這個。', text: '你又來了。', when: { asked: ['q1'] } });
  });
  for (const [pick, id, mood] of [['a', 'o1', 'calm'], ['b', 'o2', 'happy']]) { const w = toC003(walk(text)); assert.equal(w.open('TST-001').line.id, 'open'); w.ask('TST-002.q2'); w.choose('K1', pick); const { line } = w.open('TST-001'); assert.deepEqual([line.id, line.mood], [id, mood]); }
  const w = walk(text); const r = w.ask('TST-002.q1'); assert.deepEqual(r.asks.map(a => [a.id, a.ask, a.asked]), [['q1', '我又沒有問這個。', true], ['q3', '我又沒有問這個。', false]]); assert.equal(w.ask('TST-002.q3').line.text, '你又來了。'); assert.equal(w.ask('TST-002.q1').line.text, '那就好。當我沒說。');
});
void test('q32 也記得住（第 32 個位元）', async () => {
  const text = await story(s => { npc(s, 2).asks.push({ id: 'q32', ask: '最後一題。', text: '好。' }, { id: 'q31', ask: '倒數第二題。', text: '好。' }); }), w = walk(text);
  w.ask('TST-002.q32'); assert.equal(w.p.asked['TST-002'], 2 ** 31); assert.deepEqual(w.open('TST-002').asks.filter(a => a.asked).map(a => a.id), ['q32']); w.ask('TST-002.q32'); assert.equal(w.last.asked, null);
});

const wide = s => { // 加一題要三條的（第 2 章）和一題第 1 章的支線
  const clue = (n, chapter) => ({ id: `C00${n}`, name: `多的${n}`, chapter, page: `多的內文${n}`, hint: `多的提示${n}` });
  s.c.clues.push(clue(5, 1), clue(6, 1), clue(7, 1), clue(8, 2), clue(9, 2)); npc(s, 2).asks[0].gives = ['C005', 'C006', 'C008'];
  s.c.puzzles.push({ id: 'P03', chapter: 1, question: '支線的問題？', needs: ['C005', 'C006'], gives: 'C007', text: '支線想通了。' }, { id: 'P04', chapter: 2, question: '三條的問題？', needs: ['C001', 'C005', 'C008'], gives: 'C009', text: '三條想通了。' });
};
void test('猜謎：少一頁說少 1、多一頁說多 1、其他沒有數字；順序不對也沒有數字；失敗的回覆不洩漏', async () => {
  const text = await story(s => { // 再加一題四條的放最前面：好幾題都符合時要用差最少的那一題
    wide(s); s.c.clues.push({ id: 'C010', name: '多的10', chapter: 2, page: '多的內文10', hint: '多的提示10' }); s.c.puzzles.unshift({ id: 'P05', chapter: 2, question: '四條的問題？', needs: ['C001', 'C003', 'C005', 'C008'], gives: 'C010', text: '四條想通了。' });
  }), w = walk(text), fails = []; w.ask('TST-001.q1'); w.ask('TST-001.q2');
  const no = (clues, push) => { const r = w.solve(...clues); fails.push(r); assert.deepEqual(r, { error: 'story_no_link', ...(push && { push }) }, clues.join()); };
  no(['C001', 'C002']); no(['C001', 'C002', 'C005']); w.ask('TST-002.q1'); w.ask('TST-003.q1'); // 猜到自己還沒有的：不算解開、也不給數字
  no(['C001', 'C005'], { less: 1 }); no(['C005', 'C006', 'C001'], { more: 1 }); no(['C002', 'C005']); no(['C001', 'C003']); no(['C001', 'C099']); no(['C001', 'C002', 'C005', 'C006'], { more: 2 });
  assert.equal(w.solve('C005', 'C006').gained[0].id, 'C007'); no(['C005', 'C006']); assert.equal(w.solve('C001', 'C002').gained[0].id, 'C003');
  no(['C001', 'C003']); assert.equal(w.solve('C003', 'C001').gained[0].id, 'C004', 'P02 要照順序');
  assert.equal(w.solve('C008', 'C001', 'C005').gained[0].id, 'C009'); assert.doesNotMatch(JSON.stringify(fails), /C0|P0|多的|湯匙|TST/);
});
void test('書的最前面：序和第一條線索的日子只跟第一章第一頁送；沒寫序、還沒有線索就不送', async () => {
  const keys = b => ['preface', 'prefaceBy', 'since'].filter(k => k in b); let w = walk(); assert.deepEqual(keys(w.book()), []); w.ask('TST-001.q1'); w.ask('TST-001.q2'); const day = w.p.clues[0][1]; assert.equal(w.book().since, day); assert.deepEqual(keys(w.book()), ['since']);
  const text = { ...base, preface: ['從前有一支湯匙。'], prefaceBy: '假主筆' }; w = walk(text); assert.deepEqual(keys(w.book()), ['preface', 'prefaceBy']); toC003(w); const b = w.book(); assert.deepEqual([b.preface, b.prefaceBy, b.since], [['從前有一支湯匙。'], '假主筆', Math.min(...w.p.clues.map(c => c[1]))]); for (const o of [{ chapter: 0 }, { chapter: 2 }, { chapter: 1, page: 2 }]) assert.deepEqual(keys(w.book(o)), [], JSON.stringify(o));
});
void test('手札：只有自己的；支線自己一頁；一章兩題都列、各自打勾；章完成只看大謎題；沒拿到任何一頁的章不送章名', async () => {
  const text = await story(wide), w = walk(text); assert.deepEqual(w.book(), { chapter: 1, page: 1, more: false, chapters: [], puzzles: [], clues: [] });
  w.ask('TST-001.q1'); w.ask('TST-001.q2'); let b = w.book();
  assert.deepEqual(b, { chapter: 1, name: '湯匙彎掉的早上', page: 1, more: false, chapters: [{ chapter: 1, name: '湯匙彎掉的早上' }, { chapter: 2 }], puzzles: [{ question: '湯匙為什麼會彎？', solved: false }], since: w.p.clues[0][1], clues: [{ id: 'C001', name: '彎掉的湯匙', page: '阿湯的湯匙彎成一個圈。', hint: '湯匙自己不會彎。村口的告示牌今天多了一行字。', from: '阿湯' }] });
  assert.equal(w.book({ chapter: 2 }).name, undefined); assert.deepEqual(w.book({ chapter: 9 }), { chapter: 9, page: 1, more: false, chapters: b.chapters, puzzles: [], clues: [] });
  w.ask('TST-002.q1'); b = w.book({ chapter: 0 }); assert.deepEqual([b.clues.map(c => c.id), b.puzzles], [['C006'], [{ question: '支線的問題？', solved: false }]], 'C005 主線也用到，不是支線');
  w.solve('C005', 'C006'); b = w.book({ chapter: 0 }); assert.deepEqual([b.clues.map(c => [c.id, c.from]), b.puzzles[0].solved], [[['C006', '阿匙'], ['C007', null]], true]); assert.equal(b.chapters.at(-1).chapter, 0); assert.equal(b.chapters.some(c => c.done), false);
  b = w.book({ chapter: 2 }); assert.deepEqual([b.name, b.puzzles.map(p => p.question)], ['磁鐵的事', ['昨晚先發生什麼，後發生什麼？', '三條的問題？']]);
  w.solve('C001', 'C005', 'C008'); b = w.book({ chapter: 2 }); assert.deepEqual([b.puzzles.map(p => p.solved), b.chapters.find(c => c.chapter === 2).done], [[false, true], undefined]);
  w.ask('TST-003.q1'); w.solve('C001', 'C002'); w.solve('C003', 'C001'); assert.equal(w.book({ chapter: 2 }).chapters.find(c => c.chapter === 2).done, true);
});
void test('手札分頁：一次 40 條、最多 16 KB；兩位都會給的線索只寫真的問過的；停用的線索已有的人還在、新的人拿不到', async () => {
  const text = await story(s => { for (let i = 100; i < 190; i++) { s.c.clues.push({ id: `C${i}`, name: `第${i}條`, chapter: 1, page: i < 150 ? '短' : '長'.repeat(300), hint: '提示' }); (npc(s, 2).asks[0].gives ??= []).push(`C${i}`); } s.c.clues[1].retired = true; s.c.puzzles[0].needs = ['C001', 'C100']; npc(s, 3).asks[1].gives = ['C001']; });
  const w = walk(text); const r = w.ask('TST-002.q1'); assert.ok(Buffer.byteLength(JSON.stringify(r)) <= REPLY_MAX); assert.equal(r.gained.length, 90);
  const got = []; for (let page = 1; ; page++) { const b = w.book({ chapter: 1, page }); assert.ok(b.clues.length <= 40 && Buffer.byteLength(JSON.stringify(b)) < BOOK_MAX - 100); got.push(...b.clues.map(c => c.id)); if (page === 1) assert.equal(b.clues.length, 40); if (!b.more) break; }
  assert.equal(got.length, 90); assert.equal(new Set(got).size, 90); assert.deepEqual(w.book({ chapter: 1, page: 99 }).clues, []);
  assert.deepEqual(w.ask('TST-003.q1').gained, []); const has = walk(text, { clues: [['C002', 1, 1], ['C001', 1, 1], ['C777', 1, 1]] }), { clues } = has.book({ chapter: 1 }); assert.deepEqual(clues.map(c => [c.id, c.from]), [['C002', '告示牌'], ['C001', undefined]]);
  has.ask('TST-001.q1'); has.ask('TST-001.q2'); assert.equal(has.book({ chapter: 1 }).clues.find(c => c.id === 'C001').from, '阿湯'); assert.ok(has.p.clues.some(c => c[0] === 'C777'), '不認得的留著');
});

// ---- 受理 ----
const place = { map: 'testmap', x: 10, y: 10 }, spot = 'testmap:53:10,10';
function rig({ text = base, store = createMemoryStore(), ...rest } = {}) {
  const w = { t: 1e6, text, store, sent: [], logs: [], at: place, me: { accountId: 7, characterId: 70 } };
  w.story = createStory({ text: () => w.text, store, where: () => w.at, now: () => w.t, warn: (...a) => w.logs.push(a.join(' ')), send: (account, data) => w.sent.push({ to: account.accountId, ...data }), ...rest });
  w.post = (body, account = w.me) => w.story.handle(account, { commandId: randomUUID(), ...body });
  w.wait = async commandId => { for (let i = 0; i < 2000; i++) { const r = w.sent.findLast(m => m.commandId === commandId); if (r) return r; await turn(); } throw new Error('沒有結果'); };
  w.do = async (body, account) => { const r = w.post(body, account); assert.equal(r.status, 202, JSON.stringify(r)); assert.equal(r.body.status, 'ACCEPTED'); return w.wait(r.body.commandId); };
  w.ask = (id, ask) => w.do({ op: 'ask', npc: id, ask }); return w;
}
void test('受理：沒登入、關著、格式不對、多餘欄位、太大都擋在讀取之前；受理回 202 和同一個編號', async () => {
  const w = rig(), id = randomUUID(); assert.deepEqual(w.post({ commandId: id, op: 'open', npc: 'TST-001' }), { status: 202, body: { commandId: id, status: 'ACCEPTED' } }); assert.equal((await w.wait(id)).status, 'CONFIRMED');
  assert.equal(w.post({}, null).status, 401); assert.equal(w.post({}, { accountId: 7 }).status, 401); const reads = { ...w.store.counts };
  for (const body of [{ commandId: 'x', op: 'open', npc: 'TST-001' }, { op: 'constructor' }, { op: 'open' }, { op: 'open', npc: 'TST-001', spot }, { op: 'open', npc: 'TST-001', characterId: 9 }, { op: 'ask', npc: 'TST-001' }, { op: 'solve', clues: ['C001'] }, { op: 'solve', clues: ['C001', 'C001'] }, { op: 'solve', clues: ['C001', 2] }, { op: 'book', page: 0 }, { op: 'book', chapter: -1 }]) assert.equal(w.post(body).status, 422, JSON.stringify(body));
  assert.equal(w.post({ op: 'ask', npc: 'TST-001', ask: 'x'.repeat(1100) }).status, 413); assert.equal(w.story.handle(w.me, null).status, 422); assert.deepEqual(w.store.counts, reads);
  assert.equal(rig({ allowed: () => false }).post({ op: 'book' }).status, 503); const off = rig(); off.text = null; assert.deepEqual(off.post({ op: 'book' }), { status: 503, body: { error: 'story_off' } });
  assert.equal((await w.do({ op: 'bye', npc: 'TST-001' })).status, 'CONFIRMED');
});
void test('距離：站著的 6 格內；會走動的只看同一張地圖；拿不到座標只看地圖；太遠不讀資料庫；選擇還不能做時不說太遠', async () => {
  const w = rig(), open = async (body, at) => { w.at = at; const r = await w.do({ op: 'open', ...body }); return r.error ?? r.npc; };
  assert.equal(await open({ spot }, { map: 'testmap', x: 17, y: 10 }), 'story_far'); assert.equal(await open({ npc: 'TST-002' }, { map: 'other', x: 10, y: 10 }), 'story_far'); assert.equal(await open({ npc: 'TST-002' }, null), 'story_far'); assert.equal(await open({ spot: 'testmap:1:1,1' }, place), 'story_npc_unknown'); assert.equal(w.store.counts.loadProgress, 0);
  assert.equal(await open({ spot }, { map: 'testmap', x: 16, y: 4 }), 'TST-002'); assert.equal(await open({ spot }, { map: 'testmap' }), 'TST-002'); assert.equal(await open({ cast: 9001 }, { map: 'testmap', x: 300, y: 300 }), 'TST-001'); assert.equal(await open({ cast: '9001' }, { map: 'other' }), 'story_far');
  assert.equal(await open({ npc: 'TST-003' }, { map: 'testmap', x: 24, y: 10 }), 'TST-003', '第二個位置也算'); w.at = { map: 'other' }; assert.equal((await w.do({ op: 'choose', choice: 'K1', option: 'a' })).error, 'story_locked');
  w.at = place; for (const [id, q] of [['TST-001', 'q1'], ['TST-001', 'q2'], ['TST-003', 'q1']]) await w.ask(id, q); await w.do({ op: 'solve', clues: ['C001', 'C002'] }); await w.ask('TST-002', 'q2'); w.at = { map: 'other' };
  const saves = w.store.counts.saveProgress; assert.equal((await w.do({ op: 'choose', choice: 'K1', option: 'a' })).error, 'story_far'); assert.equal(w.store.counts.saveProgress, saves);
});
void test('同一格兩位輪流開', async () => {
  const w = rig({ text: await story(s => { s.bind = s.bind.replace('"testmap:111:12,10;', '"testmap:?:10,10; testmap:111:12,10;'); }) }), who = []; await w.ask('TST-003', 'q1'); /* 先拿完，頭上沒有記號 */ for (let i = 0; i < 3; i++) who.push((await w.do({ op: 'open', spot })).npc); assert.deepEqual(who, ['TST-002', 'TST-003', 'TST-002']);
});
void test('會走動的人出門後，綁在他原本那一格的另一位由他開口：輪流、不看距離、記號和名單都掛在他身上；別張地圖同編號的不算', async () => {
  const bind = at => story(s => { s.bind = s.bind.replace('"testmap:111:12,10; testmap:111:20,10"', `"${at}"`); }), w = rig({ text: await bind('testmap:9001:12,10') }), who = []; w.at = { map: 'testmap', x: 300, y: 300 };
  for (let i = 0; i < 3; i++) who.push((await w.do({ op: 'open', cast: i ? 9001 : '9001' })).npc); assert.deepEqual(who, ['TST-001', 'TST-003', 'TST-001']);
  assert.equal((await w.do({ op: 'open', cast: 9001 })).npc, 'TST-003'); const got = await w.ask('TST-003', 'q1'); assert.equal(got.status, 'CONFIRMED', got.error); assert.equal(got.gained.length, 1, '他給的線索拿得到');
  const text = await bind('testmap:9001:12,10'), keys = (t, id) => peopleOn(t, 'testmap').find(n => n.id === id).keys; assert.deepEqual(keys(text, 'TST-003'), ['9001', 'testmap:9001:12,10']); assert.deepEqual(keys(text, 'TST-001'), ['9001']);
  const other = await bind('other:9001:12,10; testmap:111:20,10'); assert.deepEqual(other.bind.body(9001), ['TST-001']); assert.deepEqual(keys(other, 'TST-003'), ['other:9001:12,10', 'testmap:111:20,10']); assert.deepEqual(other.bind.body('沒有'), []);
});
void test('好幾位共用一個身體、頭上有記號：第一下就開有新線索的那位，先載的也是他那句；記號消失後照原本輪流；進度忘了會先讀', async () => {
  const text = await story(s => { s.bind = s.bind.replace('"testmap:111:12,10; testmap:111:20,10"', '"testmap:9001:12,10"'); }), w = rig({ text, maps: () => new Set(['testmap']), voice: (_, npc) => ({ audioUrl: `/${npc}` }) }), open = async () => (await w.do({ op: 'open', cast: 9001 })).npc;
  const mark = id => { const { clues, choices } = w.store.progress.get(70); return markOf(text, id, { ...emptyProgress(), clues, choices, asked: { 'TST-001': 3 } }); };
  await w.ask('TST-001', 'q1'); await w.ask('TST-001', 'q2'); assert.deepEqual([mark('TST-001'), mark('TST-003')], [null, 'main']); w.story.forget(70);
  assert.equal(await open(), 'TST-003', '本人排第一、進度還沒讀，第一下就對');
  assert.equal(await open(), 'TST-003', '還沒拿到之前，再點還是他'); const { marks } = await w.do({ op: 'look' }); assert.deepEqual([marks.on['9001'], marks.first['9001']], ['main', '/TST-003']); assert.equal((await w.ask('TST-003', 'q1')).gained.length, 1); assert.equal(mark('TST-003'), null);
  const who = [await open(), await open(), await open()]; assert.deepEqual(who, ['TST-001', 'TST-003', 'TST-001']);
});
void test('兩位都有新線索：在有記號的人裡輪流，不會被其中一位擋住', async () => {
  const text = await story(s => { s.bind = s.bind.replace('"testmap:111:12,10; testmap:111:20,10"', '"testmap:9001:12,10"'); }), p = emptyProgress(), who = t => whoIs(text, { op: 'open', cast: 9001 }, t, p); assert.deepEqual([markOf(text, 'TST-001', p), markOf(text, 'TST-003', p)], ['main', 'main']); assert.deepEqual([who(0), who(1), who(2)], ['TST-001', 'TST-003', 'TST-001']);
});
void test('同一個指令送兩次：線索只有一條、結果一樣、不再寫；第 33 個以前的才忘掉', async () => {
  const w = rig(); await w.ask('TST-001', 'q1'); const commandId = randomUUID(), body = { commandId, op: 'ask', npc: 'TST-001', ask: 'q2' };
  assert.equal(w.post(body).status, 202); assert.equal(w.post(body).status, 202); await w.wait(commandId); assert.equal(w.sent.filter(m => m.commandId === commandId).length, 1, '還在做的不推兩次'); w.post(body);
  const [a, b] = w.sent.filter(m => m.commandId === commandId); assert.deepEqual(a, b); assert.equal(a.gained.length, 1); assert.equal(w.store.progress.get(70).clues.length, 1); assert.equal(w.store.counts.saveProgress, 1);
  for (let i = 0; i < 31; i++) await w.do({ op: 'bye', npc: 'TST-001' }); w.post(body); assert.deepEqual(w.sent.at(-1), a, '最近 32 個都記得'); await w.do({ op: 'bye', npc: 'TST-001' }); w.post(body); for (let i = 0; i < 50; i++) await turn(); assert.deepEqual([w.sent.at(-1).gained, w.store.progress.get(70).clues.length], [[], 1], '忘掉之後重做，線索也不會變兩條');
});
void test('兩台裝置同時選不同的：只有一個成立，兩邊看到一樣的；排隊有上限', async () => {
  const w = rig(); for (const [id, q] of [['TST-001', 'q1'], ['TST-001', 'q2'], ['TST-003', 'q1']]) await w.ask(id, q); await w.do({ op: 'solve', clues: ['C001', 'C002'] }); await w.ask('TST-002', 'q2');
  const [a, b] = await Promise.all([w.do({ op: 'choose', choice: 'K1', option: 'b' }), w.do({ op: 'choose', choice: 'K1', option: 'a' })]); assert.equal(a.line.id, 'K1.b'); assert.deepEqual([b.status, b.error, b.chosen], ['REJECTED', 'story_chosen', { id: 'K1', option: 'b' }]); assert.deepEqual(w.store.progress.get(70).choices, { K1: 'b' });
  let free; w.store.next({ slow: new Promise(r => { free = r; }) }); const x = rig({ store: w.store }); x.me = { accountId: 8, characterId: 80 }; await x.ask('TST-001', 'q1'); const out = []; for (let i = 0; i < 10; i++) out.push(x.post({ op: 'ask', npc: 'TST-001', ask: 'q2' }).status); free(); assert.deepEqual([out.filter(s => s === 202).length, out.at(-1)], [8, 429]);
});
void test('寫入：寫好才推 CONFIRMED；失敗推 UNKNOWN、記憶體退回、下次照資料庫的', async () => {
  const w = rig(); await w.ask('TST-001', 'q1'); let free; w.store.next({ slow: new Promise(r => { free = r; }) });
  await turn(); const slow = w.post({ op: 'ask', npc: 'TST-001', ask: 'q2' }).body.commandId; for (let i = 0; i < 50; i++) await turn(); assert.equal(w.sent.some(m => m.commandId === slow), false); free(); assert.equal((await w.wait(slow)).status, 'CONFIRMED');
  for (let i = 0; i < 50; i++) await turn(); w.store.next({ fail: true }); const bad = await w.ask('TST-003', 'q1'); assert.deepEqual([bad.status, bad.gained, bad.line], ['UNKNOWN', undefined, undefined]);
  const book = await w.do({ op: 'book', chapter: 1 }); assert.deepEqual(book.book.clues.map(c => c.id), ['C001']); assert.equal((await w.do({ op: 'open', npc: 'TST-003' })).asks[0].asked, false); assert.equal((await w.ask('TST-003', 'q1')).gained[0].id, 'C002');
  const down = rig(); down.store.loadProgress = async () => { throw new Error('down'); }; assert.deepEqual((await down.ask('TST-001', 'q1')).error, 'story_busy');
});
void test('讀取：建立、登入、重連 0 次；第一次點才讀、之後留在記憶體；登出或閒置 30 分鐘丟掉；沒寫進去的「問過」還看得到', async () => {
  const w = rig(); await turn(); assert.deepEqual(w.store.counts, { loadProgress: 0, loadAsked: 0, saveProgress: 0, saveAsked: 0 });
  await w.ask('TST-001', 'q1'); await w.ask('TST-001', 'q2'); await w.do({ op: 'book' }); assert.deepEqual([w.store.counts.loadProgress, w.store.counts.loadAsked], [1, 1]);
  w.story.forget(70); assert.equal(w.story.stats().sessions, 0); assert.deepEqual((await w.do({ op: 'open', npc: 'TST-001' })).asks, [{ id: 'q1', ask: '為什麼用手喝？', asked: true }]); assert.equal(w.store.counts.loadProgress, 2);
  w.t += 30 * 60_000; await w.do({ op: 'book' }, { accountId: 9, characterId: 90 }); assert.equal(w.story.stats().sessions, 1); await w.do({ op: 'book' }); assert.equal(w.store.counts.loadProgress, 4);
  const x = rig(); x.store.saveAsked = () => new Promise(() => {}); await x.ask('TST-001', 'q1'); await x.ask('TST-002', 'q1'); x.story.forget(70); assert.equal((await x.do({ op: 'open', npc: 'TST-002' })).asks[0].asked, true);
});
void test('猜謎每分鐘 20 次；重送不算；換版時說到一半的照舊的說完；不認得的編號記一筆', async () => {
  const w = rig(), same = { commandId: randomUUID(), op: 'solve', clues: ['C001', 'C002'] }; await w.do(same); for (let i = 0; i < 5; i++) w.post(same); for (let i = 0; i < 19; i++) assert.equal((await w.do({ op: 'solve', clues: ['C001', 'C002'] })).error, 'story_no_link'); assert.equal((await w.do({ op: 'solve', clues: ['C001', 'C002'] })).error, 'story_busy'); assert.equal((await w.do({ op: 'book' })).status, 'CONFIRMED'); w.t += 60_000; assert.equal((await w.do({ op: 'solve', clues: ['C001', 'C002'] })).error, 'story_no_link');
  await w.do({ op: 'open', npc: 'TST-001' }); w.text = await story(s => { npc(s, 1).open = '新版。'; npc(s, 1).asks[0].text = '新版回答。'; }); assert.equal((await w.ask('TST-001', 'q1')).line.text, '因為湯匙不能用了。'); assert.equal((await w.do({ op: 'open', npc: 'TST-001' })).line.text, '新版。'); assert.equal((await w.ask('TST-001', 'q1')).line.text, '新版回答。');
  const x = rig(); x.store.progress.set(70, { run: 1, clues: [['C777', 1, 1]], choices: { K77: 'a' }, endings: ['E77'] }); await x.ask('TST-001', 'q1'); await x.ask('TST-001', 'q2'); assert.equal(x.logs.length, 1); assert.match(x.logs[0], /C777、K77、E77/); assert.deepEqual(x.store.progress.get(70).clues.map(c => c[0]), ['C777', 'C001']); assert.doesNotMatch(JSON.stringify(x.sent), /C777|K77|E77/);
});
void test('資料表字串：兩張表、InnoDB、utf8mb4、主鍵', () => {
  assert.equal(STORY_TABLES.match(/CREATE TABLE IF NOT EXISTS/g).length, 2); assert.equal(STORY_TABLES.match(/ENGINE=InnoDB DEFAULT CHARSET=utf8mb4/g).length, 2); assert.match(STORY_TABLES, /PRIMARY KEY \(char_id, town, npc\)/); assert.doesNotMatch(STORY_TABLES, /DROP|ALTER/);
});

// 目前不能讓玩家看到的字：每一步照進度重算，不靠引擎
function secrets(text, p) {
  const locked = [], open = [], put = (ok, ...words) => (ok ? open : locked).push(...words.filter(Boolean));
  for (const id in text.npcs) { const n = text.npcs[id]; put(true, n.open, n.name); for (const a of n.asks) { const seen = wasAsked(p, id, a.id), can = seen || (!a.retired && (!a.after || wasAsked(p, id, a.after)) && meets(a.when, p, id)); put(can, a.ask); put(seen, a.text); for (const v of a.variants ?? []) put(meets(v.when, p, id), v.text); } }
  const held = id => p.clues.some(c => c[0] === id);
  for (const id in text.clues) { const c = text.clues[id]; put(held(id), c.name, c.page, c.hint, `"${id}"`); }
  for (const id in text.chapters) put(Object.values(text.clues).some(c => c.chapter === Number(id) && held(c.id)), text.chapters[id].name);
  for (const id in text.puzzles) { const z = text.puzzles[id]; put(z.needs.some(c => hasClue(p, c)), z.question); put(hasClue(p, z.gives), z.text); put(false, `"${id}"`); }
  for (const id in text.choices) { const c = text.choices[id], ok = meets(c.when, p, c.npc) || p.choices[id] !== undefined; put(ok, c.text, `"${id}"`, ...c.options.map(o => o.label)); for (const o of c.options) put(p.choices[id] === o.id, o.text); }
  for (const e of text.endingList) put(p.endings.includes(e.id), e.name, e.text, `"${e.id}"`);
  return locked.filter(s => !open.some(o => o.includes(s)));
}
void test('洩漏：全新角色隨機走 500 步（種子固定），每一步的回覆都找不到任何還沒解鎖的東西', async t => {
  let seed = 20261229; const rand = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); }, pick = list => list[rand(list.length)];
  const w = rig(), npcs = Object.keys(base.npcs), clues = [...Object.keys(base.clues), 'C099'], done = { CONFIRMED: 0, REJECTED: 0 }; let searched = 0, early = 0;
  const state = () => { const p = w.store.progress.get(70) ?? emptyProgress(); return { ...p, asked: w.marks }; }; w.marks = {};
  for (let i = 0; i < 500; i++) {
    w.t += 5000; const two = [pick(clues), pick(clues)], id = pick(npcs), ask = `q${1 + rand(5)}`;
    const body = pick([{ op: 'open', npc: id }, { op: 'ask', npc: id, ask }, { op: 'ask', npc: id, ask }, { op: 'ask', npc: id, ask }, { op: 'choose', choice: pick(['K1', 'K2', 'K3']), option: pick(['a', 'b']) }, two[0] === two[1] ? { op: 'book' } : { op: 'solve', clues: two }, { op: 'book', chapter: rand(4), page: 1 + rand(2) }]);
    const r = await w.do(body); done[r.status]++; if (r.status === 'CONFIRMED' && body.op === 'ask') w.marks[id] = ((w.marks[id] ?? 0) | (1 << (Number(ask.slice(1)) - 1))) >>> 0;
    const { to, commandId, ...rest } = r, reply = JSON.stringify(rest), hidden = secrets(base, state()); assert.ok(to && commandId); if (i < 20) early += hidden.length;
    for (const s of hidden) { searched++; assert.equal(reply.includes(s), false, `第 ${i} 步 ${JSON.stringify(body)} 洩漏`); }
    if (r.asks) for (const a of r.asks) { const q = base.npcs[r.npc].asks.find(x => x.id === a.id); assert.ok(!q.retired && (!q.after || wasAsked(state(), r.npc, q.after)) && meets(q.when, state(), r.npc), `第 ${i} 步送出還不能問的 ${r.npc}.${a.id}`); }
    assert.ok(Buffer.byteLength(JSON.stringify(r)) <= (r.book ? BOOK_MAX : REPLY_MAX));
  }
  assert.ok(early > 200 && done.CONFIRMED > 100 && done.REJECTED > 50 && state().endings.length, '走得夠廣，搜尋不是空的'); t.diagnostic(`確認 ${done.CONFIRMED}、被拒 ${done.REJECTED}、搜尋 ${searched} 次、0 個洩漏、走過 ${state().endings.join('、')}`);
});
void test('最多的一次回覆（32 題、每題 30 字）不超過 8 KB', async () => {
  const text = await story(s => { npc(s, 2).asks = Array.from({ length: 32 }, (_, i) => ({ id: `q${i + 1}`, ask: '問'.repeat(30), text: '答'.repeat(90) })); }), r = walk(text).open('TST-002'); assert.equal(r.asks.length, 32); assert.ok(Buffer.byteLength(JSON.stringify(r)) < REPLY_MAX - 128);
});
void test('1,000 個角色各問 20 題：每題時間和寫入次數', { timeout: 60_000 }, async t => {
  const w = rig(), took = [], start = new Map(); let sent = 0; const s = createStory({ text: () => base, store: w.store, where: () => place, send: (_a, r) => { sent++; took.push(performance.now() - start.get(r.commandId)); }, warn() {} });
  const list = [['TST-001', 'q1'], ['TST-001', 'q2'], ['TST-003', 'q1'], ['TST-002', 'q1']], from = performance.now();
  for (let n = 0; n < 20; n++) { for (let c = 1; c <= 1000; c++) { const [id, ask] = list[n % 4], commandId = randomUUID(); start.set(commandId, performance.now()); assert.equal(s.handle({ accountId: c, characterId: c }, { commandId, op: 'ask', npc: id, ask }).status, 202); await turn(); } }
  for (let i = 0; i < 5000 && (sent < 20_000 || s.stats().asked.pending || s.stats().asked.inFlight); i++) await turn();
  const c = w.store.counts; t.diagnostic(`20,000 題共 ${Math.round(performance.now() - from)} ms；每題平均 ${(took.reduce((a, b) => a + b, 0) / took.length).toFixed(3)} ms、最慢 ${Math.max(...took).toFixed(1)} ms；進度寫 ${c.saveProgress} 次、問過寫 ${c.saveAsked} 次；讀 ${c.loadProgress + c.loadAsked} 次`);
  assert.equal(sent, 20_000); assert.equal(c.saveProgress, 2000); assert.ok(c.saveAsked <= 4000, '只有第一次問到的才寫'); assert.deepEqual([c.loadProgress, c.loadAsked], [1000, 1000]); assert.equal(s.stats().asked.lost, 0);
});
