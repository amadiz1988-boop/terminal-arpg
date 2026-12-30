// G8L-211 NPC 劇情文本（ops/ro-stack/story-text.mjs）：只用假故事 scripts/fixtures/npc-story；假故事沒有的情況在記憶體改一份
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createStoryText, csvRows, endingOf, loadStory, meets } from '../ops/ro-stack/story-text.mjs';

const FIXTURE = new URL('./fixtures/npc-story/', import.meta.url), read = name => readFileSync(new URL(name, FIXTURE), 'utf8');
const root = mkdtempSync(join(tmpdir(), 'story-')); after(() => rmSync(root, { recursive: true, force: true })); let made = 0;
// 一份可以改的假故事。t＝城、c＝線索檔、k＝選擇檔、h＝章、bind＝對照表文字
const copy = () => ({ t: JSON.parse(read('towns/testmap.json')), c: JSON.parse(read('clues.json')), k: JSON.parse(read('choices.json')), h: JSON.parse(read('chapters.json')), bind: read('npc-bind.csv'), more: {} });
function put(dir, s) {
  const files = { 'towns/testmap.json': s.t, 'clues.json': s.c, 'choices.json': s.k, 'chapters.json': s.h, 'npc-bind.csv': s.bind, ...s.more };
  for (const [name, body] of Object.entries(files)) if (body !== null) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), typeof body === 'string' ? body : JSON.stringify(body)); }
  return dir;
}
const load = (edit = () => {}, options) => { const s = copy(); edit(s); return loadStory(put(join(root, `s${made++}`), s), options); };
const has = (rows, id, why) => rows.some(r => r.startsWith(`${id}：`) && why.test(r));
const progress = (o = {}) => ({ run: 1, clues: [], choices: {}, endings: [], asked: {}, ...o });
const npc = (s, n) => s.t.npcs[n - 1], ask = (s, n, q) => npc(s, n).asks.find(a => a.id === q);

void test('假故事 0 錯誤 0 提醒；以編號查得到；整份都改不動', async () => {
  const { text, errors, warnings } = await loadStory(fileURLToPath(FIXTURE), { version: 'v1' });
  assert.deepEqual([errors, warnings], [[], []]);
  assert.deepEqual([text.npcs['TST-001'].name, text.clues.C001.chapter, text.puzzles.P02.ordered, text.choices.K1.npc, text.endings.E3.id, text.chapters[2].puzzle, text.version], ['阿湯', 1, true, 'TST-002', 'E3', 'P02', 'v1']);
  assert.deepEqual(text.endingList.map(e => e.id), ['E4', 'E1', 'E2', 'E3']);
  for (const change of [() => { text.npcs['TST-009'] = {}; }, () => { text.npcs['TST-001'].asks[0].text = 'x'; }, () => { text.endingList.pop(); }, () => { text.clues.C001.terms.push('x'); }, () => { text.version = 'x'; }, () => { text.bind.rows['TST-001']['名字'] = 'x'; }]) assert.throws(change, TypeError);
});

// [改壞什麼, 怎麼改, 訊息要指出的編號, 原因, 程度]。錯＝一定是錯誤；城＝草稿城提醒、定稿城錯誤；全＝全部定稿才是錯誤；提醒＝永遠只提醒
const RULES = [
  ['NPC 編號格式', s => { npc(s, 1).id = 'TST-1'; }, 'TST-1', /格式不對/, '錯'],
  ['NPC 編號重複', s => { npc(s, 2).id = 'TST-001'; }, 'TST-001', /重複/, '錯'],
  ['NPC 跨城重複', s => { s.more['towns/other.json'] = { v: 1, town: 'other', name: '別村', status: '定稿', npcs: [npc(s, 1)] }; }, 'TST-001', /重複/, '錯'],
  ['選項編號格式', s => { ask(s, 1, 'q4').id = 'x4'; }, 'TST-001.x4', /格式不對/, '錯'],
  ['選項編號重複', s => { ask(s, 1, 'q3').id = 'q1'; }, 'TST-001.q1', /重複/, '錯'],
  ['線索編號格式', s => { s.c.clues[0].id = 'c1'; }, 'c1', /格式不對/, '錯'],
  ['線索編號重複', s => { s.c.clues[1].id = 'C001'; }, 'C001', /重複/, '錯'],
  ['謎題編號重複', s => { s.c.puzzles[1].id = 'P01'; }, 'P01', /重複/, '錯'],
  ['變化編號重複', s => { ask(s, 1, 'q1').variants.push({ id: 'v1', text: '好。' }); }, 'TST-001.q1.v1', /重複/, '錯'],
  ['開場編號格式', s => { npc(s, 1).opens = [{ id: 'q1', text: '好。' }]; }, 'TST-001.q1', /格式不對/, '錯'],
  ['對照表沒有這一位', s => { s.bind = s.bind.replace(/^TST-002.*\n/m, ''); }, 'TST-002', /沒有這一位/, '錯'],
  ['對照表重複', s => { s.bind += 'TST-002,TST-002,阿匙,測試村,testmap,街上,到得了,否,,\n'; }, 'TST-002', /重複/, '錯'],
  ['對照表少一欄', s => { s.bind = s.bind.replace('點擊位置', '位置'); }, 'npc-bind.csv', /點擊位置/, '錯'],
  ['名字不同', s => { npc(s, 1).name = '阿湯湯'; }, 'TST-001', /名字/, '城'],
  ['超過 q32', s => { ask(s, 1, 'q4').id = 'q33'; }, 'TST-001.q33', /超過 q32/, '錯'],
  ['kind', s => { npc(s, 1).kind = 'robot'; }, 'TST-001', /kind/, '錯'],
  ['城的 status', s => { s.t.status = '完成'; }, 'towns/testmap', /status/, '錯'],
  ['不認得的條件', s => { ask(s, 1, 'q4').when = { not: ['C001'] }; }, 'TST-001.q4', /不認得的條件 not/, '錯'],
  ['條件不是清單', s => { ask(s, 1, 'q4').when = { has: 'C001' }; }, 'TST-001.q4', /要是清單/, '錯'],
  ['條件的線索不存在', s => { ask(s, 1, 'q4').when = { has: ['C099'] }; }, 'TST-001.q4', /不存在的線索 C099/, '錯'],
  ['條件的選項不存在', s => { ask(s, 1, 'q4').when = { asked: ['TST-002.q9'] }; }, 'TST-001.q4', /不存在的選項 TST-002\.q9/, '錯'],
  ['條件的自己選項不存在', s => { ask(s, 1, 'q4').when = { asked: ['q9'] }; }, 'TST-001.q4', /不存在的選項 q9/, '錯'],
  ['條件的關鍵選擇不存在', s => { ask(s, 1, 'q4').when = { choice: { K9: ['a'] } }; }, 'TST-001.q4', /不存在的關鍵選擇 K9/, '錯'],
  ['條件的選擇選項不存在', s => { ask(s, 1, 'q4').when = { choice: { K1: ['c'] } }; }, 'TST-001.q4', /不存在的選項 K1\.c/, '錯'],
  ['變化的條件', s => { ask(s, 1, 'q1').variants[0].when = { has: ['C099'] }; }, 'TST-001.q1.v1', /C099/, '錯'],
  ['開場的條件', s => { npc(s, 1).opens = [{ id: 'o1', when: { has: ['C099'] }, text: '好。' }]; }, 'TST-001.o1', /C099/, '錯'],
  ['自由聊天的條件', s => { npc(s, 1).chat.unlock[0].when = { has: ['C099'] }; }, 'TST-001.u1', /C099/, '錯'],
  ['關鍵選擇的條件', s => { s.k.choices[0].when = { has: ['C099'] }; }, 'K1', /C099/, '錯'],
  ['chosen 用在選項', s => { ask(s, 1, 'q4').when = { chosen: { a: 1 } }; }, 'TST-001.q4', /只能用在結局/, '錯'],
  ['chosen 次數太多', s => { s.k.endings[1].when = { chosen: { a: 3 } }; }, 'E1', /1 到 2/, '錯'],
  ['chosen 次數是 0', s => { s.k.endings[1].when = { chosen: { a: 0 } }; }, 'E1', /1 到 2/, '錯'],
  ['asked 用在結局', s => { s.k.endings[1].when = { asked: ['TST-001.q1'] }; }, 'E1', /asked 不能用在結局/, '錯'],
  ['ends 不是 true', s => { ask(s, 3, 'q3').ends = 'E1'; }, 'TST-003.q3', /ends/, '錯'],
  ['追問接不回去', s => { ask(s, 1, 'q2').after = 'q9'; }, 'TST-001.q2', /接不回去/, '錯'],
  ['追問接到停用的', s => { ask(s, 1, 'q2').after = 'q3'; }, 'TST-001.q2', /接不回去/, '錯'],
  ['追問三層', s => { npc(s, 1).asks.push({ id: 'q5', ask: '再問。', text: '好。', after: 'q2' }, { id: 'q6', ask: '再再問。', text: '好。', after: 'q5' }); }, 'TST-001.q6', /超過兩層/, '錯'],
  ['追問繞圈', s => { ask(s, 1, 'q1').after = 'q2'; }, 'TST-001.q1', /繞圈/, '錯'],
  ['一開始沒得問', s => { ask(s, 2, 'q1').when = { has: ['C003'] }; }, 'TST-002', /一開始就能問/, '城'],
  ['問句空白', s => { ask(s, 1, 'q1').ask = ''; }, 'TST-001.q1', /問句空白/, '城'],
  ['問句太長', s => { ask(s, 1, 'q1').ask = '問'.repeat(31); }, 'TST-001.q1', /超過 30 字/, '城'],
  ['台詞太長', s => { ask(s, 1, 'q1').text = '湯'.repeat(91); }, 'TST-001.q1', /超過 90 字/, '城'],
  ['物品台詞太長', s => { npc(s, 3).open = '牌'.repeat(91); }, 'TST-003.open', /超過 90 字/, '城'],
  ['台詞空白', s => { delete npc(s, 1).open; }, 'TST-001.open', /空白/, '城'],
  ['變化空白', s => { ask(s, 1, 'q1').variants[0].text = ''; }, 'TST-001.q1.v1', /空白/, '城'],
  ['不能說時空白', s => { npc(s, 1).chat.locked = ''; }, 'TST-001.locked', /空白/, '城'],
  ['選擇的回答太長', s => { s.k.choices[0].options[0].text = '好'.repeat(91); }, 'K1.a', /超過 90 字/, '城'],
  ['有換行', s => { ask(s, 1, 'q1').text = '一\n二'; }, 'TST-001.q1', /換行/, '錯'],
  ['有角括號', s => { ask(s, 1, 'q1').text = '<b>湯'; }, 'TST-001.q1', /角括號/, '錯'],
  ['有控制字元', s => { ask(s, 1, 'q1').text = '湯\u0007湯'; }, 'TST-001.q1', /控制字元/, '錯'],
  ['看不見的反向字', s => { ask(s, 1, 'q1').text = '湯\u202E湯'; }, 'TST-001.q1', /控制字元/, '錯'],
  ['頭尾空白', s => { ask(s, 1, 'q1').text = '湯 '; }, 'TST-001.q1', /頭尾/, '錯'],
  ['不是 NFC', s => { ask(s, 1, 'q1').text = 'e\u0301'; }, 'TST-001.q1', /NFC/, '錯'],
  ['四個英文字母', s => { ask(s, 1, 'q1').text = '這是 soup。'; }, 'TST-001.q1', /英文/, '城'],
  ['手札內文沒寫', s => { s.c.clues[0].page = ''; }, 'C001', /手札內文/, '全'],
  ['手札提示沒寫', s => { delete s.c.clues[0].hint; }, 'C001', /提示/, '全'],
  ['線索沒人給', s => { s.c.clues.push({ id: 'C005', name: '多的', chapter: 1, page: '多的。', hint: '多的。' }); }, 'C005', /沒有人能給/, '全'],
  ['線索的章不存在', s => { s.c.clues[0].chapter = 9; }, 'C001', /章不在/, '全'],
  ['選項給不存在的線索', s => { ask(s, 1, 'q1').gives = ['C099']; }, 'TST-001.q1', /不存在的線索 C099/, '錯'],
  ['needs 太少', s => { s.c.puzzles[0].needs = ['C001']; }, 'P01', /2 到 5/, '錯'],
  ['needs 重複', s => { s.c.puzzles[0].needs = ['C001', 'C001']; }, 'P01', /2 到 5/, '錯'],
  ['needs 不存在', s => { s.c.puzzles[0].needs = ['C001', 'C099']; }, 'P01', /C099/, '錯'],
  ['兩題給同一條', s => { s.c.puzzles[1].gives = 'C003'; }, 'P02', /P01 給同一條/, '錯'],
  ['謎題問題沒寫', s => { delete s.c.puzzles[0].question; }, 'P01', /問題空白/, '全'],
  ['謎題問題太長', s => { s.c.puzzles[0].question = '問'.repeat(31); }, 'P01', /超過 30 字/, '全'],
  ['謎題旁白太長', s => { s.c.puzzles[0].text = '旁'.repeat(161); }, 'P01', /超過 160 字/, '全'],
  ['章重複', s => { s.h.chapters[1].chapter = 1; }, '第 1 章', /重複/, '錯'],
  ['序太長', s => { s.h.preface = ['字'.repeat(100), '字'.repeat(61)]; }, 'chapters.json', /序全部超過 160 字/, '全'],
  ['序的落款太長', s => { s.h.prefaceBy = '字'.repeat(17); }, 'chapters.json', /序的落款/, '全'],
  ['沒有章名', s => { delete s.h.chapters[0].name; }, '第 1 章', /沒有章名/, '全'],
  ['大謎題不存在', s => { s.h.chapters[0].puzzle = 'P09'; }, '第 1 章', /P09 不存在/, '全'],
  ['大謎題不在那一章', s => { s.h.chapters[0].puzzle = 'P02'; }, '第 1 章', /P02 不在這一章/, '全'],
  ['選擇只剩一個選項', s => { s.k.choices[0].options[1].retired = true; }, 'K1', /少於兩個/, '錯'],
  ['選擇的選項重複', s => { s.k.choices[0].options[1].id = 'a'; }, 'K1.a', /重複/, '錯'],
  ['選擇重複', s => { s.k.choices[1].id = 'K1'; }, 'K1', /重複/, '錯'],
  ['按鈕字沒寫', s => { s.k.choices[0].options[0].label = ''; }, 'K1.a', /按鈕字/, '錯'],
  ['選擇給不存在的線索', s => { s.k.choices[0].options[0].gives = ['C099']; }, 'K1.a', /C099/, '錯'],
  ['選擇走不到', s => { s.k.choices[1].when = { asked: ['q3'] }; }, 'K2', /怎樣都走不到/, '全'],
  ['選擇要同時選兩邊才走得到', s => { // q5 要 K1 選 a、q6 要 K1 選 b，K3 兩題都要問過
    npc(s, 1).asks.push({ id: 'q5', ask: '甲。', text: '好。', when: { choice: { K1: ['a'] } } }, { id: 'q6', ask: '乙。', text: '好。', when: { choice: { K1: ['b'] } } });
    s.k.choices.push({ id: 'K3', npc: 'TST-001', when: { asked: ['q5', 'q6'] }, text: '選。', options: [{ id: 'a', label: '甲', text: '好。' }, { id: 'b', label: '乙', text: '好。' }] });
  }, 'K3', /怎樣都走不到/, '全'],
  ['結局編號重複', s => { s.k.endings[1].id = 'E4'; }, 'E4', /重複/, '錯'],
  ['最後一個結局寫了條件', s => { s.k.endings[3].when = { chosen: { a: 1 } }; }, 'E3', /只有最後一個/, '錯'],
  ['有一組走不到結局', s => { s.k.endings[3].when = { chosen: { a: 1 } }; }, 'choices.json', /走不到任何結局/, '錯'],
  ['中間的結局沒寫條件', s => { delete s.k.endings[1].when; }, 'E1', /只有最後一個/, '錯'],
  ['中間的結局條件是空的', s => { s.k.endings[1].when = {}; }, 'E1', /只有最後一個/, '錯'],
  ['結局被前面蓋掉', s => { s.k.endings[2].when = { chosen: { a: 2 }, has: ['C001'] }; }, 'E2', /沒有任何一組/, '錯'],
  ['結局名字沒寫', s => { delete s.k.endings[0].name; }, 'E4', /名字/, '全'],
  ['結局旁白沒寫', s => { s.k.endings[0].text = ''; }, 'E4', /旁白空白/, '全'],
  ['結局旁白太長', s => { s.k.endings[0].text = '旁'.repeat(161); }, 'E4', /超過 160 字/, '全'],
  ...['persona', 'style', 'start', 'locked', 'unknown'].map(k => [`洩漏 ${k}`, s => { npc(s, 2).chat[k] = '聽說磁鐵走失了。'; }, `TST-002.${k}`, /洩漏線索 C002/, '錯']),
  ['現在的人解不開大謎題', s => { s.bind = s.bind.replace('街上,到得了,否,"testmap:111', '街上,還沒開,否,"testmap:111'); }, 'P01', /解不開/, '全'],
  ['要做選擇才解得開', s => { ask(s, 1, 'q2').when = { choice: { K1: ['a'] } }; }, 'P01', /解不開/, '全'],
  ['問不到會結束的選項', s => { delete ask(s, 3, 'q3').ends; }, 'choices.json', /問不到/, '全'],
  ['不認得的欄位', s => { ask(s, 1, 'q1').txet = 'x'; }, 'TST-001.q1', /不認得的欄位 txet/, '提醒'],
  ['檔案壞掉', s => { s.c = '{'; }, 'clues.json', /JSON/, '錯'],
  ['檔案不見', s => { s.h = null; }, 'chapters.json', /讀不到/, '錯'],
  ['格式版本', s => { s.k.v = 2; }, 'choices.json', /版本/, '錯'],
];
void test('每一條規則改壞一處就抓到，訊息指出編號；草稿城的 ◇ 和還沒全部定稿的 ☆ 只是提醒', async t => {
  for (const [name, edit, id, why, level] of RULES) await t.test(name, async () => {
    const done = await load(edit), draft = await load(s => { edit(s); if (level === '城' || level === '全') s.t.status = '草稿'; });
    if (level === '提醒') { assert.deepEqual(done.errors, []); assert.ok(has(done.warnings, id, why), String(done.warnings)); return; }
    assert.ok(has(done.errors, id, why), [...done.errors, '｜', ...done.warnings].join()); assert.equal(done.text, null);
    if (level === '錯') return;
    assert.ok(has(draft.warnings, id, why), String(draft.warnings)); assert.deepEqual(draft.errors, []); assert.ok(draft.text);
  });
  // 另一座城還是草稿：◇ 看自己那座城（還是錯誤），☆ 看全部（只提醒）
  const other = s => { s.more['towns/other.json'] = { v: 1, town: 'other', name: '別村', status: '草稿', npcs: [] }; };
  assert.ok(has((await load(s => { other(s); ask(s, 1, 'q1').ask = ''; })).errors, 'TST-001.q1', /空白/));
  assert.deepEqual((await load(s => { other(s); s.c.clues[0].page = ''; })).errors, []);
});
void test('剛好在上限的不抓；停用的不查字數；訊息裡沒有台詞和線索內容', async () => {
  const edge = await load(s => { ask(s, 1, 'q1').ask = '𠮷'.repeat(30); ask(s, 1, 'q1').text = '湯'.repeat(90); s.k.endings[0].text = '旁'.repeat(160); ask(s, 1, 'q3').text = ''; ask(s, 1, 'q4').text = '說 abc 就好'; });
  assert.deepEqual([edge.errors, edge.warnings], [[], []]);
  const bad = await load(s => { npc(s, 2).chat.start = '聽說磁鐵走失了。'; s.c.clues[0].page = ''; ask(s, 1, 'q1').text = '祕密台詞\n'; s.k = '{"祕密":'; });
  assert.doesNotMatch(bad.errors.join(), /磁鐵走失|祕密/);
});
void test('和上一版比：編號不見、選擇少了選項＝錯誤；改名字、寫 retired 可以', async () => {
  const { text: prev } = await load(s => { npc(s, 1).opens = [{ id: 'o1', when: { has: ['C001'] }, text: '好。' }]; });
  const { errors } = await load(s => { npc(s, 1).asks = npc(s, 1).asks.filter(a => a.id !== 'q3'); delete ask(s, 1, 'q1').variants; }, { prev });
  assert.deepEqual(errors.map(e => e.split('：')[0]).toSorted((a, b) => a.localeCompare(b, 'en')), ['TST-001.o1', 'TST-001.q1.v1', 'TST-001.q3']);
  const big = copy(); big.c.clues.push({ id: 'C005', name: '多的', chapter: 1, page: '多的。', hint: '多的。' }); ask(big, 2, 'q1').gives = ['C005']; big.k.choices[0].options.push({ id: 'c', label: '不管', text: '好。' });
  const { text: wide } = await loadStory(put(join(root, 'wide'), big)); assert.ok(wide);
  assert.deepEqual((await load(() => {}, { prev: wide })).errors.map(e => e.split('：')[0]).toSorted((a, b) => a.localeCompare(b, 'en')), ['C005', 'K1.c']);
  const fine = await load(s => { npc(s, 1).name = '湯哥'; s.bind = s.bind.replace('阿湯', '湯哥'); npc(s, 1).opens = [{ id: 'o1', retired: true }]; }, { prev }); assert.deepEqual(fine.errors, []);
});

void test('結局：都選 a → E1、都選 b → E2、各一個或沒選 → E3、有 C004 → E4', async () => {
  const { text } = await load(), at = (choices, clues = []) => endingOf(text.endingList, progress({ choices, clues })).id;
  assert.deepEqual([at({ K1: 'a', K2: 'a' }), at({ K1: 'b', K2: 'b' }), at({ K1: 'a', K2: 'b' }), at({ K1: 'a' }), at({})], ['E1', 'E2', 'E3', 'E3', 'E3']);
  assert.equal(at({ K1: 'a', K2: 'a' }, [['C004', 5, 1]]), 'E4'); assert.equal(at({ K1: 'a', K2: 'a' }, [['C004', 5, 0]]), 'E1', '上一輪拿到的不算');
});
void test('結局同時寫 chosen、choice、has：缺任何一個都走不到', async () => {
  const { text, errors } = await load(s => { s.k.choices.push({ id: 'K3', npc: 'TST-001', when: { has: ['C003'] }, text: '還有呢？', options: [{ id: 'a', label: '甲', text: '好。' }, { id: 'b', label: '乙', text: '好。' }] }); Object.assign(s.k.endings[1].when, { choice: { K2: ['a'] }, has: ['C002'] }); });
  assert.deepEqual(errors, []); const at = (choices, clues) => endingOf(text.endingList, progress({ choices, clues })).id, C002 = [['C002', 1, 1]];
  assert.equal(at({ K1: 'a', K2: 'a' }, C002), 'E1'); assert.equal(at({ K2: 'a', K3: 'a' }, C002), 'E1');
  assert.equal(at({ K1: 'a', K3: 'a' }, C002), 'E3', '缺 choice'); assert.equal(at({ K1: 'a', K2: 'a' }, []), 'E3', '缺 has'); assert.equal(at({ K2: 'a' }, C002), 'E3', '缺 chosen');
});
void test('條件：每一種都要符合；同一個選擇列兩個算其中一個；兩個選擇都要符合；q32 的正負號；不認得的不符合', () => {
  const p = progress({ clues: [['C001', 1, 1], ['C002', 1, 0]], choices: { K1: 'b' }, asked: { 'TST-001': (1 << 31) | 2 } }), ok = when => meets(when, p, 'TST-001');
  assert.equal(ok(undefined), true); assert.equal(ok({ has: ['C001'], asked: ['q2', 'TST-001.q32'], choice: { K1: ['a', 'b'] } }), true);
  for (const when of [{ has: ['C001', 'C002'] }, { has: ['C001'], asked: ['q1'] }, { asked: ['q31'] }, { asked: ['TST-002.q2'] }, { choice: { K1: ['b'], K2: ['a'] } }, { choice: { K1: ['a'] } }, { choice: { constructor: ['a'] } }, { not: ['C009'] }]) assert.equal(ok(when), false, JSON.stringify(when));
});
void test('很多個關鍵選擇：只用次數算的結局照樣查得完', async () => {
  const more = s => { for (let i = 3; i <= 20; i++) s.k.choices.push({ id: `K${i}`, npc: 'TST-001', when: { has: ['C003'] }, text: '選。', options: [{ id: 'a', label: '甲', text: '好。' }, { id: 'b', label: '乙', text: '好。' }] }); };
  assert.deepEqual((await load(s => { more(s); s.k.endings[1].when = { chosen: { a: 20 } }; })).errors, []);
  assert.ok(has((await load(s => { more(s); s.k.endings[2].when = { chosen: { a: 11, b: 11 } }; })).errors, 'E2', /沒有任何一組/));
});

void test('編號對照：有 BOM、兩個位置同一位、會走動的人、? 只比地圖座標、同一格兩位順序固定、引號裡的逗號', async () => {
  assert.equal(read('npc-bind.csv').charCodeAt(0), 0xfeff);
  const { text: { bind } } = await load(); assert.deepEqual([bind.at('testmap:111:12,10'), bind.at('testmap:111:20,10')], [['TST-003'], ['TST-003']]);
  assert.equal(bind.cast(9001), 'TST-001'); assert.equal(bind.cast('9001'), 'TST-001'); assert.equal(bind.cast(1), null); assert.equal(bind.cast('TST-002'), null);
  assert.deepEqual([bind.at('testmap:54:10,10'), bind.at('other:53:10,10'), bind.at('亂寫'), bind.at(undefined)], [[], [], [], []]);
  const two = await load(s => { s.bind = s.bind.replace('"testmap:111:12,10;', '"testmap:?:10,10; testmap:111:12,10;'); npc(s, 1).name = '阿,"湯'; s.bind = s.bind.replace('阿湯', '"阿,""湯"'); });
  assert.deepEqual(two.errors, []); assert.deepEqual(two.text.bind.at('testmap:53:10,10'), ['TST-002', 'TST-003']); assert.deepEqual(two.text.bind.at('testmap:99:10,10'), ['TST-003']);
  assert.deepEqual([...csvRows('\uFEFFa')], [['a']]); assert.deepEqual([...csvRows('a,"b\n""c""",\r\n1,,2')], [['a', 'b\n"c"', ''], ['1', '', '2']]);
  assert.ok(has((await load(s => { s.bind = s.bind.replace('testmap:53:10,10', 'testmap 10,10'); })).warnings, 'TST-002', /點擊位置/));
});
void test('編號對照：綁在會走動的人原本那一格的，跟著他走；別張地圖同編號的不算', async () => {
  const at = async spot => (await load(s => { s.bind = s.bind.replace('testmap:111:12,10;', `${spot};`); })).text.bind;
  const same = await at('testmap:9001:12,10'), other = await at('other:9001:12,10'); assert.deepEqual([same.body('9001'), same.walks['TST-003'], same.walks['TST-002'], same.body(1)], [['TST-001', 'TST-003'], '9001', undefined, []]); assert.deepEqual([other.body(9001), other.walks['TST-003']], [['TST-001'], undefined]);
});

const point = (dir, version) => writeFileSync(join(dir, 'current.json'), typeof version === 'string' ? JSON.stringify({ v: 1, version }) : JSON.stringify(version));
void test('換版：沒放＝關著；壞的換不上去、舊的照用；拿著舊版的人不變；擋掉往上層跑的版本名', async () => {
  const dir = join(root, 'swap'), logs = [], warn = line => logs.push(line);
  const missing = await createStoryText({ dir, warn }); assert.equal(missing.current(), null); assert.deepEqual(await missing.reload(), { ok: true, enabled: false }); assert.deepEqual(logs, []);
  put(join(dir, 'v1'), copy()); const two = copy(); npc(two, 1).open = '第二版。'; put(join(dir, 'v2'), two); const bad = copy(); npc(bad, 1).id = 'TST-1'; put(join(dir, 'bad'), bad);
  point(dir, 'v1'); const story = await createStoryText({ dir, warn }), v1 = story.current(); assert.equal(v1.version, 'v1');
  for (const wanted of ['bad', 'none', '../v2', 'v2/', '', { v: 2, version: 'v2' }, { v: 1 }]) {
    point(dir, wanted); const r = await story.reload(); assert.equal(r.ok, false, JSON.stringify(wanted)); assert.equal(r.version, 'v1'); assert.ok(r.errors.length); assert.equal(story.current(), v1);
  }
  assert.equal(logs.length, 7); assert.match(logs[0], /TST-1/);
  point(dir, 'v2'); const swapping = story.reload(); assert.equal(story.current(), v1, '還沒讀好之前用舊的'); assert.equal((await swapping).version, 'v2');
  assert.equal(story.current().npcs['TST-001'].open, '第二版。'); assert.equal(v1.npcs['TST-001'].open, '早安！今天的湯只能用手喝。');
  const v2 = story.current(); await story.reload(); assert.notEqual(story.current(), v2, '同一個版本名重讀也是新的物件');
  rmSync(join(dir, 'current.json')); assert.deepEqual(await story.reload(), { ok: true, enabled: false }); assert.equal(story.current(), null);
});
void test('換版：和正在用的那一版比，編號不見就換不上去', async () => {
  const dir = join(root, 'gone'); put(join(dir, 'v1'), copy()); const less = copy(); npc(less, 1).asks.splice(2, 1); put(join(dir, 'v2'), less);
  point(dir, 'v1'); const story = await createStoryText({ dir, warn() {} }); point(dir, 'v2'); const r = await story.reload(); assert.equal(r.ok, false); assert.ok(has(r.errors, 'TST-001.q3', /不見/));
});
void test('換版：同時叫好幾次不互相踩，最後一次的結果算數', async () => {
  const dir = join(root, 'race'), slow = copy(); for (let i = 0; i < 400; i++) slow.more[`towns/m${i}.json`] = { v: 1, town: `m${i}`, name: '空村', status: '定稿', npcs: [] }; put(join(dir, 'v1'), slow); // 第一次讀得夠久，換指標時它已經認定 v1
  put(join(dir, 'v2'), copy()); point(dir, 'v1'); const story = await createStoryText({ dir, warn() {} });
  const first = story.reload(); await sleep(15); point(dir, 'v2'); const later = [story.reload(), story.reload()]; assert.equal(later[0], later[1]); await first; assert.equal((await later[1]).version, 'v2'); assert.equal(story.current().version, 'v2');
});

void test('10 MB 假文本：讀得完，別的工作插得進來', { timeout: 60_000 }, async t => {
  const s = copy(), base = JSON.stringify(s.t.npcs), clues = JSON.stringify(s.c), rows = s.bind.trimEnd().split('\n').slice(1).join('\n'), code = n => String.fromCharCode(65 + Math.floor(n / 676), 65 + Math.floor(n / 26) % 26, 65 + n % 26);
  // 編號：一份假故事 3 人，一座城放 333 份；線索編號只有 C001～C999，所以線索每 249 份輪一次
  const towns = 12, bound = [], all = [], C = i => `C${String(i).padStart(3, '0')}`; let bytes = 0;
  for (let k = 1; k < 249; k++) { const x = JSON.parse(clues.replace(/C00(\d)/g, (_, d) => C(k * 4 + Number(d))).replace(/"terms": ?\["/g, m => `${m}${k}號`)); all.push(...x.clues); }
  s.c.clues.push(...all); const spare = all.map(c => c.id); let unit = 0;
  for (let i = 0; i < towns; i++) {
    const npcs = [];
    for (let j = 0; j < 332; j++, unit++) {
      const own = n => `${code(1000 + i)}-${String(j * 3 + n).padStart(3, '0')}`, part = JSON.parse(base.replace(/TST-00(\d)/g, (_, n) => own(Number(n))));
      for (const n of [1, 2, 3]) part[n - 1].asks[0].gives = [spare[(unit * 3 + n) % spare.length]];
      npcs.push(...part); bound.push(rows.replace(/TST-00(\d)/g, (_, n) => own(Number(n))).replace('9001', String(20000 + unit)));
    }
    const body = JSON.stringify({ v: 1, town: `m${i}`, name: `城${i}`, status: '定稿', npcs }); bytes += Buffer.byteLength(body); s.more[`towns/m${i}.json`] = body;
  }
  s.bind = `${s.bind.trimEnd()}\n${bound.join('\n')}\n`; bytes += Buffer.byteLength(s.bind) + Buffer.byteLength(JSON.stringify(s.c));
  const dir = put(join(root, 'big'), s); let last = performance.now(), worst = 0, on = true;
  const tick = () => { const t1 = performance.now(); worst = Math.max(worst, t1 - last); last = t1; if (on) setImmediate(tick); }; setImmediate(tick);
  const from = performance.now(), { text, errors } = await loadStory(dir); on = false; assert.deepEqual(errors.slice(0, 3), []); assert.ok(bytes > 10e6);
  t.diagnostic(`${(bytes / 1e6).toFixed(1)} MB、${Object.keys(text.npcs).length} 位：讀取和檢查 ${Math.round(performance.now() - from)} ms，單次最長佔用 ${worst.toFixed(1)} ms`);
  assert.ok(worst < 500, `單次佔用 ${worst} ms`);
});
