// G8L-211 手札的蝴蝶翅膀：問到第三次才給、去哪由伺服器決定、旁白輪著念、沒聽完就飛走補一句。文本只用 fixtures 的假故事
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createCommandAdmission } from '../ops/ro-stack/command-admission.mjs';
import { blockedText } from '../ops/ro-stack/dashboard/odin-story-go.mjs';
import { besideCell, emptyProgress, lineAt, openPart } from '../ops/ro-stack/story-engine.mjs';
import { walkers } from '../ops/ro-stack/npc-story.mjs';
import { createMemoryStore, createStory } from '../ops/ro-stack/story-service.mjs';
import { loadStory } from '../ops/ro-stack/story-text.mjs';
import { createTown } from '../ops/ro-stack/dashboard/odin-town-plan.mjs';
import { openJournal } from './lib/story-journal-page.mjs';

const FIX = fileURLToPath(new URL('./fixtures/npc-story/', import.meta.url)), clip = c => `${c.repeat(64)}.ogg`, MEDIA = '/api/story/media/';
const WINGS = [{ text: '假的旁白一。', audio: clip('a'), starts: [0, 0.1, 0.2, 0.3, 0.4, 0.5] }, { text: '假的旁白二。' }, { text: '假的旁白三。' }], HASTY = [{ text: '假的碎念。', audio: clip('b') }];
async function load(more) { // 假故事加上這幾欄再讀
  const dir = mkdtempSync(join(tmpdir(), 'story-wing-')); try { cpSync(FIX, dir, { recursive: true }); const f = join(dir, 'chapters.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), ...more })); return await loadStory(dir, { version: 'x' }); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const { text: plain } = await load({}), { text, errors } = await load({ wing: WINGS, wingHasty: HASTY }); assert.deepEqual(errors, []);
const CLUE = { ...emptyProgress(), clues: [['C001', 1, 1]] }; // 下一位：告示牌（testmap 12,10）

function rig({ at = { map: 'elsewhere', x: 1, y: 1 }, story: t = text, passable = () => true, sameMap = () => false, roam = () => null, open = ['testmap'] } = {}) {
  const store = createMemoryStore(), sent = [], w = { at, open: new Set(open), me: { accountId: 7, characterId: 70 } }; store.progress.set(70, { run: 1, clues: CLUE.clues, choices: {}, endings: [], rev: 0 });
  w.story = createStory({ text: () => t, store, where: () => w.at, send: (_a, r) => sent.push(r), maps: () => w.open, passable, sameMap, roam, warn() {} });
  w.post = body => w.story.handle(w.me, { commandId: randomUUID(), ...body });
  w.guide = async (step, more) => { assert.equal(w.post({ op: 'guide', step, ...more }).status, 202); await turn(); await turn(); return sent.at(-1).guide; };
  w.last = () => sent.at(-1); w.go = kind => w.story.goTarget(w.me, kind); return w;
}

test('三步才給翅膀：城名 → 人名 → 再問一次；去哪由伺服器決定', async () => {
  const w = rig(); assert.equal(await w.go('main'), null, '一步都沒走'); assert.equal(w.open.has(w.at.map), false, '人在沒開劇情的地圖'); w.post({ op: 'book' }); await turn(); await turn(); assert.equal(w.last().status, 'CONFIRMED'); assert.ok(w.last().book, '手札照樣翻得開');
  assert.deepEqual(await w.guide(1), { say: 'town', town: '測試村' }); assert.equal(await w.go('main'), null);
  assert.deepEqual(await w.guide(2), { say: 'person', town: '測試村', name: '告示牌', again: 1, voice: (await w.guide(1), await w.guide(2)).voice }); assert.equal(await w.go('main'), null, '兩步還不行');
  const g = await w.guide(3); assert.equal(g.say, 'wing'); assert.equal(g.name, '告示牌'); assert.ok(WINGS.some(l => l.text === g.line.text)); assert.equal(g.hasty.text, '假的碎念。');
  assert.equal(/TST-/.test(JSON.stringify(g)), false, '編號不送去網頁'); assert.deepEqual(g.spot, { map: 'testmap', x: 12, y: 10, who: 'testmap:111:12,10' }, '到了小地圖亮的那一點'); assert.equal(g.twin, undefined);
  assert.deepEqual(await w.go('main'), { map: 'testmap', x: 14, y: 10, here: false }, '離另一位（10,10）遠的那一邊'); assert.equal(await w.go('side'), null, '沒問過支線');
});

test('跳步被拒；換了下一位、關掉那座城就不算，要從第一步來', async () => {
  const w = rig(); assert.deepEqual(await w.guide(3), { say: 'town', town: '測試村' }, '直接要第三步：只給第一步'); assert.equal(await w.go('main'), null);
  const b = rig(); assert.deepEqual(await b.guide(2), { say: 'person', town: '測試村', name: '告示牌' }, '沒問第一步：照舊說名字，但不給再問'); assert.deepEqual(await b.guide(3), { say: 'town', town: '測試村' }); assert.equal(await b.go('main'), null);
  const c = rig(); for (const n of [1, 2, 3]) await c.guide(n); c.open = new Set(['nextmap']); assert.equal(await c.go('main'), null, '拿到翅膀之後城關了');
  for (const body of [{ op: 'guide', step: 3, npc: 'TST-001' }, { op: 'guide', step: 3, x: 1 }, { op: 'guide', step: 4 }, { op: 'guide', step: 3, turn: -1 }, { op: 'go', kind: 'main' }]) assert.equal(c.post(body).status, 422, JSON.stringify(body));
});

test('人去不了就不給翅膀；同一張地圖說在這裡，遊戲伺服器認得之後才飛', async () => {
  const far = rig({ passable: () => false }); await far.guide(1); assert.deepEqual(await far.guide(2), { say: 'person', town: '測試村', name: '告示牌' }); assert.notEqual((await far.guide(3)).say, 'wing');
  const at = { map: 'testmap', x: 30, y: 30 }, here = rig({ at }); await here.guide(1); await here.guide(2); assert.deepEqual(await here.guide(3), { say: 'here', name: '告示牌', spot: { map: 'testmap', x: 12, y: 10, who: 'testmap:111:12,10' } }); assert.equal(await here.go('main'), null);
  const same = rig({ at, sameMap: () => true }); for (const n of [1, 2]) await same.guide(n); assert.equal((await same.guide(3)).say, 'wing'); assert.equal((await same.go('main')).here, true);
});

// 同一張地圖兩位同名（12,4 只有閒聊、12,10 有線索）：上線第一天玩家飛到中間、問錯了人
const TWINS = (() => { const sign = Object.keys(text.bind.rows).find(k => text.bind.rows[k]['點擊位置'].includes('12,10')), other = 'TST-099', row = text.bind.rows[sign];
  return { sign, other, story: { ...text, npcs: { ...text.npcs, [other]: { ...text.npcs[sign], id: other, asks: [] } }, townOf: { ...text.townOf, [other]: text.townOf[sign] }, bind: { ...text.bind, at: s => (s === 'testmap:90:12,4' ? [other] : text.bind.at(s)), rows: { ...text.bind.rows, [sign]: { ...row, 點擊位置: 'testmap:111:12,10' }, [other]: { ...row, 點擊位置: 'testmap:90:12,4' } } } } }; })();

test('兩位同名：說「頭上有驚嘆號的」，落點離他最近、離同名的最遠；跟另一位聊完提醒一次', async () => {
  const { sign, other, story: twins } = TWINS, w = rig({ story: twins }); await w.guide(1); assert.equal((await w.guide(2)).twin, 1); assert.equal((await w.guide(3)).twin, 1);
  const cell = await w.go('main'), gap = (x, y) => Math.hypot(cell.x - x, cell.y - y); assert.ok(gap(12, 10) < gap(12, 4) && gap(12, 10) < gap(10, 10), JSON.stringify(cell));
  const near = besideCell({ npc: sign, map: 'testmap', x: 12, y: 10 }, (_m, x, y) => (x === 12 && y === 8) || (x === 12 && y === 12), twins); assert.deepEqual(near, { x: 12, y: 12 }, '不落在兩位中間');
  assert.deepEqual(besideCell({ npc: sign, map: 'testmap', x: 12, y: 10 }, (_m, x, y) => (x === 12 && y === 7) || (x === 12 && y === 13), twins), { x: 12, y: 13 });
  w.at = { map: 'testmap', x: 12, y: 7 }; const bye = async npc => { assert.equal(w.post({ op: 'open', npc }).status, 202); await turn(); await turn(); assert.equal(w.last().status, 'CONFIRMED', JSON.stringify(w.last())); w.post({ op: 'bye', npc }); await turn(); await turn(); return w.last(); };
  assert.equal((await bye(other)).twin, 1); assert.equal((await bye(other)).twin, undefined, '同一位只說一次'); assert.equal((await bye(sign)).twin, undefined, '找對人不說');
  const book = await import('../ops/ro-stack/dashboard/odin-story-book.mjs'); assert.equal(book.GUIDE.person({ name: '告示牌', twin: 1 }), '去找頭上有驚嘆號的告示牌。'); assert.equal(book.GUIDE.person({ name: '告示牌' }), '去找告示牌。');
});

// 會走動的人：假的一座城，只有告示牌會走（walks 的形狀見 npc-story.mjs walkers）
const walksAt = at => map => (map === 'testmap' ? { who: k => (k === 'testmap:111:12,10' ? 0 : -1), at: () => at(), seen: () => new Map(at() ? [[0, [at().x, at().y]]] : []) } : null);
test('會走動的人：有原位也一樣飛到他現在那裡、落在他前面；走遠了照樣說得上話；在屋裡就到門口、說等一下出來', async () => {
  let at = { x: 40, y: 50, next: [41, 50] }; const w = rig({ roam: walksAt(() => at) }), all = async r => { for (const n of [1, 2]) await r.guide(n); return r.guide(3); };
  const g = await all(w); assert.deepEqual(g.spot, { map: 'testmap', x: 40, y: 50, who: 'testmap:111:12,10' }); assert.deepEqual(await w.go('main'), { map: 'testmap', x: 42, y: 50, here: false }, '他走的方向前面');
  at = { x: 60, y: 50 }; const cell = await w.go('main'); assert.ok(Math.max(Math.abs(cell.x - 60), Math.abs(cell.y - 50)) <= 3, '走開了就照新的位置');
  w.at = { map: 'testmap', x: 60, y: 48 }; w.post({ op: 'open', spot: 'testmap:111:12,10' }); await turn(); await turn(); assert.equal(w.last().status, 'CONFIRMED', '離原位很遠也說得上話');
  at = { x: 30, y: 30, wait: 100_000 }; const inn = await all(rig({ roam: walksAt(() => at) })); assert.equal(inn.wait, 2); const { GUIDE } = await import('../ops/ro-stack/dashboard/odin-story-book.mjs'); assert.equal(GUIDE.person({ ...inn, say: 'person' }), '去找告示牌。他在屋裡，等一下就出來，大約 2 分鐘。');
  at = null; assert.notEqual((await all(rig({ roam: walksAt(() => at) }))).say, 'wing');
});

test('普隆德拉真的那份劇本：每一位會走的人一整天都找得到；不讓出城的人不會不見；旁邊有人時他還是最近的一位', () => {
  const town = createTown(JSON.parse(readFileSync(new URL('../public/ro/data/town-life/prontera.json', import.meta.url), 'utf8'))), T0 = Date.UTC(2026, 11, 30); let inside = 0;
  for (const [p, c] of town.data.cast.entries()) for (let k = 0; k < 24; k++) { const w = walkers(town, T0 + k * 3_600_000), at = w.at(p); assert.ok(at, `${c.id} 第 ${k} 小時`); if (at.wait) { inside++; continue; }
    const cell = besideCell({ npc: 'x', map: 'prontera', ...at }, () => true, null, w); assert.ok(Math.max(Math.abs(cell.x - at.x), Math.abs(cell.y - at.y)) <= 3.5); }
  assert.ok(inside > 10); assert.equal(walkers(town, T0).who('prontera:86:73,140'), town.data.cast.findIndex(c => c.id === 86)); assert.equal(walkers(town, T0).who('86'), -1, '同款的路人不是他'); assert.equal(walkers(town, T0).who('99'), walkers(town, T0).who('prontera:99:163,204'));
});

test('旁白：全部念完一圈才重複，圈和圈之間也不連著；沒寫 wing 就不念', async () => {
  for (const n of [1, 2, 3, 8, 12, 20]) for (const seed of [1, 70, 150001]) { let last = -1; for (let lap = 0; lap < 12; lap++) { const got = Array.from({ length: n }, (_, i) => lineAt(n, lap * n + i, seed)); assert.equal(new Set(got).size, n); for (const i of got) { if (n > 1) assert.notEqual(i, last, `${n} 句第 ${lap} 圈`); last = i; } } }
  const w = rig(), said = []; for (let i = 0; i < 3; i++) { await w.guide(1); await w.guide(2, { turn: i, hasty: 0 }); said.push((await w.guide(3, { turn: i, hasty: 0 })).line.text); } assert.equal(new Set(said).size, 3);
  const none = rig({ story: plain }); await none.guide(1); await none.guide(2); assert.deepEqual(await none.guide(3), { say: 'wing', town: '測試村', name: '告示牌', spot: { map: 'testmap', x: 12, y: 10, who: 'testmap:111:12,10' } }); assert.ok(await none.go('main'));
});

test('錄音：輪到他的那兩句才拿得到；格式錯了整版不換', async () => {
  const w = rig(); await w.guide(1); assert.equal(await w.story.mayMedia(w.me, clip('b')), false);
  await w.guide(2); assert.equal(await w.story.mayMedia(w.me, clip('b')), true); assert.equal(await w.story.mayMedia(w.me, clip('c')), false);
  assert.deepEqual(text.wing[0], { text: WINGS[0].text, audioUrl: MEDIA + clip('a'), captionStarts: WINGS[0].starts }); assert.equal(openPart(text, { chapters: [1], side: false }).wing.length, 3, '只開幾章也帶著');
  for (const bad of [{ wing: [{ text: '好', audio: 'x.ogg' }] }, { wing: ['好'] }, { wingHasty: [{ text: '好', starts: ['a'] }] }]) assert.ok((await load(bad)).errors.length, JSON.stringify(bad));
});

test('彩虹橋：只收「我要飛」，指定人、地圖、座標都拒絕', async () => {
  const queued = [], admission = createCommandAdmission({ capabilities: { read: () => ({ controller: 'SERVER_AGENT', rolloutAllowed: true }) }, mapRow: () => null, farmProfile: async () => ({}), currentRevision: () => 7,
    enqueue: async (_a, _c, body, payload) => { queued.push(payload); return { commandId: body.commandId }; }, refuse: (status, code, mark) => Object.assign(new Error(code), { status, code, mark }), storyTarget: async (_a, kind) => (kind === 'main' ? { map: 'testmap', x: 10, y: 8, here: false } : null) });
  const go = body => admission.admitCommandRow({ id: 'travel.town' }, { accountId: 7, characterId: 70 }, { commandId: randomUUID(), ...body });
  await go({ storyGo: 'main' }); assert.deepEqual(queued, [{ targetMap: 'testmap', kind: 'town', anchorX: 10, anchorY: 8, intentVersion: 2 }]);
  for (const body of [{ storyGo: 'main', x: 1 }, { storyGo: 'main', npc: 'TST-003' }, { storyGo: 'main', mapId: 'testmap' }, { storyGo: 'anywhere' }, { storyGo: null }]) await assert.rejects(go(body), e => e.status === 422 || e.code === 'WORLD_MAP_DESTINATION_UNAVAILABLE' || e.status === 400, JSON.stringify(body));
  await assert.rejects(go({ storyGo: 'side' }), e => e.code === 'STORY_GO_NONE'); assert.equal(queued.length, 1);
});

test('不能飛的時候說原因', () => {
  assert.equal(blockedText({ cooldownLeft: 0 }), null); assert.match(blockedText({ cooldownLeft: 8.2 }), /9 秒/); assert.ok(blockedText(null)); for (const k of ['dead', 'room', 'mapChanging', 'ferry']) assert.ok(blockedText({ [k]: true }));
});

// ---- 畫面 ----（真的手札和樣式，伺服器是假的）
let browser; before(async () => { browser = await chromium.launch(); }); after(() => browser?.close());
const LONG = { text: '假的旁白，念得很久很久很久很久很久。' };
async function book({ hunting = false, line = LONG, hasty = { text: '假的碎念。' }, fail = false } = {}) {
  const j = await openJournal(browser, { view: { width: 393, height: 805 }, start: false });
  await j.page.evaluate(async ([hunting, line, hasty, fail]) => {
    const { openStoryBook } = await import('/odin-story-book.mjs'), { createTrail } = await import('/odin-story-go.mjs'), trail = createTrail({ doc: document, win: window }), w = Object.assign(window.w, { flown: [], trail, guides: [] });
    const travel = { blocked: () => null, hunting: () => hunting, warm() {}, near: spot => { w.spot = spot; }, fly: async (kind, late, spot) => { w.spot = spot; w.flown.push([kind, late?.text ?? null, Boolean(document.querySelector('.story-book'))]); if (!fail) trail.show(late); } };
    w.book = openStoryBook({ home: document.body, me: { id: 5, name: '測試' }, chapter: 1, travel, send: async (op, body) => { if (op === 'book') return w.books[`${body.chapter ?? 1}`]; w.guides.push(body); return [{ say: 'town', town: '測試村' }, { say: 'person', town: '測試村', name: '告示牌', again: 1 }, { say: 'wing', name: '告示牌', spot: { map: 'testmap', x: 40, y: 50 }, ...(line && { line }), ...(hasty && { hasty }) }][body.step - 1]; } });
  }, [hunting, line, hasty, fail]);
  const p = j.page; await p.waitForFunction(() => document.querySelector('.story-book-body')?.style.transform && document.querySelector('.story-clue')); await p.evaluate(() => { while (document.querySelector('.story-book').dataset.front) document.querySelector('.story-corner-next').click(); });
  const way = async (label, reply) => { await p.waitForFunction(t => { const b = document.querySelector('.story-book-way'); return !b.disabled && b.textContent === t; }, label); await p.evaluate(() => document.querySelector('.story-book-way').click()); if (reply) await p.waitForFunction(t => document.querySelector('.story-book-said').textContent.includes(t), reply); };
  return { ...j, way, ask: async () => { await way('給我一點方向', '測試村'); await way('再說清楚一點', '告示牌'); await way('再問一次'); await p.waitForSelector('.story-wing', { state: 'attached' }); } };
}

test('畫面：第三次才有翅膀，0.8 秒浮現、1.3 秒內能點；沒圖也能點；沒聽完就飛＝收手札、補一句；跟人說話馬上收', async () => {
  const j = await book(), p = j.page; assert.equal(await p.locator('.story-wing').count(), 0, '平常沒有傳送鈕'); await j.ask(); const t = Date.now(); assert.equal(await p.locator('.story-wing').isVisible(), false);
  await p.waitForSelector('.story-wing', { state: 'visible', timeout: 1300 }); assert.ok(Date.now() - t < 1300); assert.equal(await p.locator('.story-wing-art[data-has]').count(), 0, '假頁面沒有圖'); assert.match(await p.locator('.story-wing').textContent(), /受祝福的蝴蝶翅膀去找告示牌/); assert.ok((await p.locator('.story-wing').boundingBox()).height >= 48);
  await p.click('.story-wing'); await p.waitForSelector('.story-trail p'); assert.deepEqual(await p.evaluate(() => w.flown), [['main', '假的碎念。', false]]); assert.deepEqual(await p.evaluate(() => w.spot), { map: 'testmap', x: 40, y: 50 }, '到了要亮的那一點'); assert.match(await p.locator('.story-trail').textContent(), /使用了受祝福的蝴蝶翅膀假的碎念。/);
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.story-trail')).pointerEvents), 'none'); await p.evaluate(() => w.trail.stop()); assert.equal(await p.locator('.story-trail').count(), 0); assert.deepEqual(j.errors, []); await j.close();
});

test('畫面：聽完才飛不補那一句；沒有 wing 欄也給翅膀；傳送失敗什麼都不念', async () => {
  const j = await book({ line: { text: '短。' } }); await j.ask(); await j.page.waitForSelector('.story-wing', { state: 'visible' }); await j.page.click('.story-wing'); await j.page.waitForSelector('.story-trail'); assert.deepEqual(await j.page.evaluate(() => w.flown), [['main', null, false]]); assert.equal(await j.page.locator('.story-trail p').count(), 0); await j.close();
  const n = await book({ line: null, hasty: null, fail: true }); await n.ask(); assert.equal(await n.page.locator('.story-book-said').textContent(), '去找告示牌。'); await n.page.waitForSelector('.story-wing', { state: 'visible' }); await n.page.click('.story-wing'); await n.page.waitForFunction(() => w.flown.length === 1); assert.equal(await n.page.locator('.story-trail').count(), 0); await n.close();
});

test('畫面：狩獵中先問，答應才飛；翻頁走掉就收起、從第一步來；念到第幾句記得住', async () => {
  const j = await book({ hunting: true }), p = j.page; await j.ask(); await p.waitForSelector('.story-wing', { state: 'visible' }); await p.click('.story-wing'); await p.waitForSelector('.story-stop'); assert.match(await p.locator('.story-stop').textContent(), /會先停下狩獵/);
  await p.keyboard.press('Escape'); assert.equal(await p.locator('.story-stop').count(), 0); assert.equal(await p.locator('.story-book').count(), 1, 'Esc 只收掉這一問'); assert.deepEqual(await p.evaluate(() => w.flown), []);
  await p.evaluate(() => document.querySelector('.story-corner-next').click()); await p.waitForFunction(() => !document.querySelector('.story-wing')); assert.equal(await p.locator('.story-book-way').textContent(), '給我一點方向');
  await j.ask(); assert.equal(await p.evaluate(() => w.guides.at(-1).turn), 1); await p.waitForSelector('.story-wing', { state: 'visible' }); await p.click('.story-wing'); await p.click('.story-stop-key'); await p.waitForFunction(() => w.flown.length === 1); assert.equal(await p.locator('.story-book').count(), 0); assert.deepEqual(j.errors, []); await j.close();
});

test('封面：瘦長的手機先載長版，載不到換現在這張；其他比例只載現在這張', async () => {
  for (const [width, height, want] of [[393, 805, ['cover-tall', 'cover']], [600, 900, ['cover']]]) { const j = await openJournal(browser, { view: { width, height } }); await j.page.waitForTimeout(600); // 假頁面沒有這些檔，兩張都 404
    assert.deepEqual([...new Set(j.gets.map(g => /story-book\/(cover(?:-tall)?)\./.exec(g)?.[1]).filter(Boolean))], want, `${width}x${height}`); await j.close(); }
});
