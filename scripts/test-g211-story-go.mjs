// G8L-211 「去找〇〇」：手札那一行、伺服器算落點、彩虹橋／分段走。文本只用 fixtures 的假故事（範例／測試用假文本）
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { createCommandAdmission } from '../ops/ro-stack/command-admission.mjs';
import { mergeMarks } from '../ops/ro-stack/dashboard/odin-story-marks.mjs';
import { blockedText, createStoryGo, segmentTo } from '../ops/ro-stack/dashboard/odin-story-go.mjs';
import { besideCell, emptyProgress, guide, nextPerson } from '../ops/ro-stack/story-engine.mjs';
import { createMemoryStore, createStory } from '../ops/ro-stack/story-service.mjs';
import { loadStory } from '../ops/ro-stack/story-text.mjs';

const read = name => readFileSync(new URL(`./fixtures/npc-story/${name}`, import.meta.url), 'utf8');
const { text, errors } = await loadStory(new URL('./fixtures/npc-story/', import.meta.url).pathname, { version: 'x' });
assert.deepEqual(errors, []);
const OPTS = { here: 'testmap', isOpen: () => true, solve: true, choose: true };
const withClue = { ...emptyProgress(), clues: [['C001', 1, 1]], asked: { 'TST-001': 3 } }; // 下一位：告示牌（testmap 12,10）

test('下一位：有新線索才算；沒名字／會走動沒固定位置就不給；章節沒開不給', () => {
  assert.equal(nextPerson(text, emptyProgress(), 'main', OPTS), null, '第一位是會走動的阿湯，沒有固定位置：不畫那一行');
  assert.deepEqual(nextPerson(text, withClue, 'main', OPTS), { npc: 'TST-003', name: '告示牌', town: '測試村', map: 'testmap', x: 12, y: 10, kind: 'main' });
  assert.equal(nextPerson(text, withClue, 'main', { ...OPTS, isOpen: () => false }), null, '那座城沒開：不給');
  assert.equal(guide(text, withClue, { step: 2, kind: 'main' }, { ...OPTS, isOpen: () => false }).say, 'closed');
  assert.equal(nextPerson(text, withClue, 'side', OPTS), null, '支線沒有下一位');
});

test('落點：旁邊 2 格、再 3 格，走得到的才算；都走不到回 null', () => {
  const person = { map: 'testmap', x: 12, y: 10 };
  assert.deepEqual(besideCell(person, () => true), { x: 10, y: 8 });
  assert.deepEqual(besideCell(person, (m, x, y) => Math.max(Math.abs(x - 12), Math.abs(y - 10)) === 3), { x: 9, y: 7 });
  assert.equal(besideCell(person, () => false), null);
});

function rig({ at = { map: 'elsewhere', x: 1, y: 1 }, progress = withClue, passable = () => true } = {}) {
  const store = createMemoryStore(), sent = [];
  store.progress.set(70, { run: 1, clues: progress.clues, choices: {}, endings: [], rev: 0 });
  const story = createStory({ text: () => text, store, where: () => at, send: (_a, r) => sent.push(r), maps: () => new Set(['testmap']), passable, warn() {} });
  const me = { accountId: 7, characterId: 70 };
  const post = body => story.handle(me, { commandId: randomUUID(), ...body });
  const doOp = async body => { const r = post(body); assert.equal(r.status, 202, JSON.stringify(r)); await turn(); await turn(); return sent.at(-1); };
  return { story, me, post, doOp, sent };
}

test('伺服器：book／guide 帶名字那一行；go 算落點；偽造座標或人物編號被拒絕', async () => {
  const w = rig();
  const book = await w.doOp({ op: 'book', chapter: 1 });
  assert.deepEqual(book.book.go, { name: '告示牌', kind: 'main', here: false });
  const g = await w.doOp({ op: 'guide', step: 2, kind: 'main' });
  assert.deepEqual(g.guide.go, { name: '告示牌', kind: 'main', here: false });
  assert.deepEqual((await w.doOp({ op: 'go', kind: 'main' })).go, { name: '告示牌', kind: 'main', here: false, map: 'testmap', x: 10, y: 8 });
  for (const body of [{ op: 'go', kind: 'main', x: 1, y: 2 }, { op: 'go', npc: 'TST-003' }, { op: 'go', kind: 'main', mapId: 'testmap' }])
    assert.deepEqual(w.post(body), { status: 422, body: { error: 'story_op' } }, JSON.stringify(body));
  assert.deepEqual(await w.story.goTarget(w.me, 'main'), { name: '告示牌', kind: 'main', map: 'testmap', x: 10, y: 8, here: false });
  assert.equal(await w.story.goTarget(w.me, 'side'), null);
});

test('伺服器：同圖 here；沒有下一位回 story_go_none；小地圖只標主線一個點', async () => {
  const here = rig({ at: { map: 'testmap', x: 30, y: 30 } });
  assert.equal((await here.doOp({ op: 'go', kind: 'main' })).go.here, true);
  const look = await here.doOp({ op: 'look' });
  assert.deepEqual(look.marks.go, { x: 12, y: 10 }, '主線下一位一個點');
  const none = rig({ progress: emptyProgress() });
  assert.equal((await none.doOp({ op: 'go', kind: 'main' })).error, 'story_go_none');
  assert.equal((await none.doOp({ op: 'book', chapter: 1 })).book.go, undefined, '沒有名字就不畫那一行');
  assert.deepEqual(mergeMarks({ map: 'testmap', on: {}, go: { x: 1, y: 2 } }, { map: 'testmap', on: {} }).go, { x: 1, y: 2 });
  assert.equal(mergeMarks({ map: 'testmap', on: {}, go: { x: 1, y: 2 } }, { map: 'testmap', on: {}, go: null }).go, undefined);
});

test('彩虹橋：storyGo 只送主線／支線，落點伺服器算；偽造被拒絕；同圖不傳送', async () => {
  const queued = [];
  const admission = createCommandAdmission({
    capabilities: { read: () => ({ controller: 'SERVER_AGENT', rolloutAllowed: true }) },
    mapRow: () => null, farmProfile: async () => ({}), currentRevision: () => 7,
    enqueue: async (_a, _c, body, payload) => { queued.push({ body, payload }); return { commandId: body.commandId }; },
    refuse: (status, code, mark) => Object.assign(new Error(code), { status, code, mark }),
    storyTarget: async (_a, kind) => (kind === 'main' ? { name: '告示牌', kind, map: 'testmap', x: 10, y: 8, here: false } : null),
  });
  const row = { id: 'travel.town' }, me = { accountId: 7, characterId: 70 }, id = randomUUID();
  await admission.admitCommandRow(row, me, { storyGo: 'main', commandId: id, requestId: id });
  assert.deepEqual(queued[0].payload, { targetMap: 'testmap', kind: 'town', anchorX: 10, anchorY: 8, intentVersion: 2 });
  for (const body of [{ storyGo: 'main', x: 1 }, { storyGo: 'main', npc: 'TST-003' }, { storyGo: 'main', mapId: 'testmap' }, { storyGo: 'anywhere' }])
    await assert.rejects(admission.admitCommandRow(row, me, { ...body, commandId: randomUUID() }), e => e.code === 'invalid_destination');
  await assert.rejects(admission.admitCommandRow(row, me, { storyGo: 'side', commandId: randomUUID() }), e => e.code === 'STORY_GO_NONE');
});

// 前端控制器：假狀態、假計時
function page({ state = {}, target = { name: '告示牌', kind: 'main', here: true, map: 'testmap', x: 10, y: 8 }, eye = { ok: true }, confirm = true } = {}) {
  const w = { at: { map: 'testmap', x: 10, y: 100, hunting: false, cooldownLeft: 0, ...state }, walks: [], teleports: [], said: [], arrived: 0, timers: [], now: 0, asked: [] };
  w.go = createStoryGo({
    send: async (op, body) => { w.asked.push([op, body]); return target; },
    teleport: async kind => { w.teleports.push(kind); },
    walk: (x, y) => { w.walks.push([x, y]); return true; },
    eye: async () => eye, state: () => w.at, confirm: text => { w.asked.push(['confirm', text]); return confirm; },
    say: text => w.said.push(text), arrived: () => { w.arrived++; },
    now: () => w.now, after: (fn, ms) => { const t = { fn, at: w.now + ms }; w.timers.push(t); return t; },
    stopTimer: t => { w.timers = w.timers.filter(v => v !== t); },
  });
  w.run = ms => { w.now += ms; for (const t of w.timers.filter(v => v.at <= w.now)) { w.timers = w.timers.filter(v => v !== t); t.fn(); } };
  return w;
}
const INFO = { name: '告示牌', kind: 'main', here: true };

test('同圖分段走：一段一段接，到了收手札、不自動對話', async () => {
  const w = page();
  assert.equal(await w.go.press(INFO), true);
  assert.deepEqual(w.walks, [[10, 52]], '第一段最多 48 格');
  w.at.y = 52; w.go.tick(); assert.deepEqual(w.walks.at(-1), [10, 8], '走到一段再接下一段');
  w.at.y = 9; w.go.tick(); assert.equal(w.arrived, 1); assert.equal(w.go.active(), false);
  assert.deepEqual(segmentTo({ x: 0, y: 0 }, { x: 100, y: -100 }), { x: 48, y: -48 });
});

test('走不過去：幾秒沒有前進就停下並寫出來；中途取消', async () => {
  const w = page();
  await w.go.press(INFO); w.run(4000);
  assert.deepEqual(w.said, ['走不過去，停在這裡']); assert.equal(w.go.active(), false);
  const c = page(); await c.go.press(INFO); c.go.cancel(); assert.equal(c.go.active(), false); c.at.y = 52; c.go.tick(); assert.equal(c.walks.length, 1, '取消之後不再接下一段');
});

test('外地直達：送彩虹橋 storyGo，換到那張圖算到；冷卻中不給點並寫還要等多久', async () => {
  const w = page({ state: { map: 'elsewhere', x: 1, y: 1 }, target: { name: '告示牌', kind: 'main', here: false, map: 'testmap', x: 10, y: 8 } });
  assert.equal(await w.go.press({ ...INFO, here: false }), true);
  assert.deepEqual(w.teleports, ['main']); w.at.map = 'testmap'; w.go.tick(); assert.equal(w.arrived, 1);
  const cool = page({ state: { map: 'elsewhere', cooldownLeft: 17 } });
  assert.equal(await cool.go.press({ ...INFO, here: false }), false);
  assert.match(cool.said[0], /冷卻中，還要等 17 秒/); assert.deepEqual(cool.teleports, []);
});

test('掛機先問；死亡／交易／換圖／搭船／演出中不給點並寫原因；眼睛打不開寫原因', async () => {
  const hunt = page({ state: { hunting: true } });
  assert.equal(await hunt.go.press(INFO), true);
  assert.deepEqual(hunt.asked[0], ['confirm', '會先停下狩獵，去找告示牌']);
  const no = page({ state: { hunting: true }, confirm: false });
  assert.equal(await no.go.press(INFO), false); assert.deepEqual(no.walks, []);
  for (const key of ['dead', 'trade', 'mapChanging', 'ferry', 'cutscene']) {
    const w = page({ state: { [key]: true } });
    assert.equal(await w.go.press(INFO), false, key); assert.ok(w.said[0], key); assert.deepEqual(w.walks, []);
    assert.ok(blockedText({ [key]: true }));
  }
  const blind = page({ eye: { ok: false, why: '奧丁之眼維護中，現在打不開' } });
  assert.equal(await blind.go.press(INFO), false); assert.deepEqual(blind.said, ['奧丁之眼維護中，現在打不開']);
});

test('那一行：蝴蝶翅膀＋去找〇〇；沒名字不畫；樣式在 CSS、沒有行內樣式', () => {
  const make = tag => ({ tag, className: '', kids: [], dataset: {}, textContent: '', innerHTML: '', disabled: false,
    append(...v) { this.kids.push(...v); }, addEventListener(t, f) { this.on = f; } });
  const doc = { createElement: make };
  const w = page();
  const row = w.go.line(doc, INFO);
  assert.equal(row.className, 'story-go');
  assert.match(row.kids[0].innerHTML, /story-go-wing/);
  assert.equal(row.kids[0].kids[0].textContent, '去找告示牌');
  assert.equal(w.go.line(doc, null), null); assert.equal(w.go.line(doc, { kind: 'main' }), null);
  const cool = page({ state: { cooldownLeft: 9 } }).go.line(doc, { ...INFO, here: false });
  assert.equal(cool.kids[0].disabled, true); assert.match(cool.kids[1].textContent, /還要等 9 秒/);
  const css = readFileSync(new URL('../ops/ro-stack/dashboard/odin-story.css', import.meta.url), 'utf8');
  assert.match(css, /\.story-go-key \{[^}]*background: none/);
  const code = readFileSync(new URL('../ops/ro-stack/dashboard/odin-story-go.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(code, /\.style\.|style=/, '不用行內樣式');
  assert.doesNotMatch(code, /setInterval/, '沒有輪詢');
});
