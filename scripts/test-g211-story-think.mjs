// G8L-211 手札「放在一起想想」：真的 Chromium、真的手札和樣式，手機直式、橫式；只有伺服器是假的。文字只用 fixtures/npc-story 的假故事。
// 期望值來自接口（solve：2～5 頁、照點的順序；回絕只說差幾頁；沒回音不重送），不是程式。
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const ROOT = join(import.meta.dirname, '..'), DASH = join(ROOT, 'ops/ro-stack/dashboard'), STORY = join(import.meta.dirname, 'fixtures/npc-story'), SHOTS = process.env.STORY_THINK_SHOTS;
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png' };
const json = file => JSON.parse(readFileSync(join(STORY, file), 'utf8')), { clues, puzzles } = json('clues.json'), { chapters } = json('chapters.json'), { endings } = json('choices.json');
const B = 'odin-story-book.mjs', U = 'odin-story-ui.mjs', CSS = 'odin-story.css', read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const UP = { width: 390, height: 844 }, SIDE = { width: 844, height: 390 };

// 第一章 8 頁（最後一頁是上一輪的）、第二章 2 頁、支線 2 頁。編號另取，字都是假故事的
const row = (id, i, more) => { const c = clues[i % clues.length]; return { id, name: c.name, page: c.page, hint: c.hint, ...more }; };
const PAGES = { 1: [...Array.from({ length: 7 }, (_, i) => row(`A${i}`, i)), row('OLD', 1, { old: true })], 2: [row('B0', 2), row('B1', 3)], 0: [row('S0', 0), row('S1', 1)] };
const DATA = { pages: PAGES, chapters: [...chapters.map(c => ({ chapter: c.chapter, name: c.name })), { chapter: 0 }], question: puzzles[0].question, line: puzzles[0].text, long: endings.find(e => e.id === 'E1').text, fresh: row('NEW', 2) };
const WON = { line: { text: DATA.line, mood: 'calm' }, gained: [{ id: 'NEW', name: DATA.fresh.name, hint: DATA.fresh.hint }], solved: { chapter: 1, done: true, daysLeft: 18 } };

const PAGE = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${['liquid-glass', 'game-glass', 'odin-story'].map(n => `<link rel="stylesheet" href="/${n}.css">`).join('')}</head><body style="margin:0;background:#345"><main id="game"><button id="door">開</button></main></body></html>`;
let browser; before(async () => { browser = await chromium.launch(); }); after(async () => { await browser?.close(); });

async function open(view, script, { served = {}, can = true } = {}) {
  const ctx = await browser.newContext({ viewport: view, hasTouch: true, deviceScaleFactor: SHOTS ? 2 : 1, reducedMotion: 'reduce' }), page = await ctx.newPage(), errors = []; await page.addInitScript(() => { Element.prototype.animate = undefined; }); /* 直接換頁，不等翻頁動畫 */ page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(4000);
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1)); if (!path) return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: served[path] ?? readFileSync(join(path.startsWith('ro/') ? join(ROOT, 'public') : DASH, path)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  try {
    await page.goto('http://localhost/');
    await page.evaluate(async ([DATA, can]) => { // 假伺服器：book 照章給；solve、guide 由測試決定什麼時候回什麼
      const { openStoryBook } = await import('/odin-story-book.mjs'), w = window.w = { sent: [], books: [], wait: [], DATA, has: false };
      const answer = (op, body) => new Promise((ok, no) => w.wait.push({ op, body, ok, no: e => no(Object.assign(new Error(e.code), e)) }));
      w.send = async (op, body) => { if (op !== 'book') { w.sent.push([op, body]); return answer(op, body); }
        w.books.push(body); const at = body.chapter ?? 1, list = [...DATA.pages[at]]; if (w.has && at === w.has.chapter) list.push(DATA.fresh); return { chapter: at, name: DATA.chapters.find(c => c.chapter === at)?.name, page: 1, more: false, chapters: DATA.chapters, puzzles: at === 1 ? [{ question: DATA.question, solved: Boolean(w.has) }] : [], clues: list }; };
      w.done = 0; w.start = () => { document.getElementById('door').focus(); w.book = openStoryBook({ home: document.body, send: w.send, solve: () => can, me: { id: 1, name: '月下旅人' }, done: () => { w.done++; } }); }; localStorage.setItem('ro.story.at.1', '{"c":1,"n":0,"id":""}'); w.start();
    }, [DATA, can]);
    await page.waitForSelector('.story-clue'); await page.waitForFunction(() => document.querySelector('.story-book-body').style.transform); await script(page, view); assert.deepEqual(errors, [], '沒有程式錯誤');
  } finally { await ctx.close(); }
}
const THINK = '.story-book-think', GO = '.story-book-go', SAID = '.story-book-said', BACK = '.story-book-back';
// 手札一次只看得到一頁（橫式兩頁）：先翻到那一頁再點
const reach = (page, id) => page.evaluate(id => { const a = document.querySelector(`.story-clue[data-id="${id}"]`), box = document.querySelector('.story-book-sheet').getBoundingClientRect(), key = k => document.dispatchEvent(new KeyboardEvent('keydown', { key: k })), on = () => { const r = a.getClientRects()[0]; return r.left >= box.left - 2 && r.right <= box.right + 2; }; if (on()) return; key('Home'); for (let i = 0; i < 20 && !on(); i++) key('ArrowRight'); }, id);
const pick = async (page, ...ids) => { for (const id of ids) { await reach(page, id); await page.tap(`.story-clue[data-id="${id}"] h4`); } };
const picks = page => page.evaluate(() => w.book.state().picks), text = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); return e && !e.hidden ? e.textContent : ''; }, sel);
const solves = page => page.evaluate(() => w.sent.filter(([op]) => op === 'solve').map(([, b]) => b)), settle = page => page.evaluate(() => new Promise(r => setTimeout(r, 30)));
const reply = async (page, how, value) => { await page.evaluate(([how, value]) => { if (how === 'ok' && value.gained) w.has = value.solved; w.wait.shift()[how](value); }, [how, value]); await settle(page); };
const turn = async (page, sel) => { const n = await page.evaluate(() => w.books.length); await page.tap(sel); await page.waitForFunction(n => w.books.length > n, n); await settle(page); };
// 換章在目錄上點；別章前面沒有目錄，先用書籤帶翻回去。等回覆時書籤帶不動，但已經在書裡的目錄照樣點得到
const toChapter = async (page, n) => { const wait = async act => { const k = await page.evaluate(() => w.books.length); await page.evaluate(act, n); await page.waitForFunction(k => w.books.length > k, k); await settle(page); }; if (!await page.locator('.story-toc').count()) await wait(() => document.querySelector('.story-book-ribbon').click()); if (n > 1) await wait(n => document.querySelectorAll('.story-toc-row')[n - 1].click()); else await page.evaluate(() => { document.querySelector('.story-toc-row').click(); }); await settle(page); };
const tab = kind => `.story-book-tab[data-kind="${kind}"]`;
// 看得到、按得到、夠大（44 點）、不出界、沒被蓋住
const pressable = (page, list) => page.evaluate(list => list.map(sel => { const e = document.querySelector(sel); if (!e) return `${sel}：沒有`; const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.width < 44 || r.height < 44 ? `${sel}：太小 ${Math.round(r.width)}x${Math.round(r.height)}` : r.x < 0 || r.y < 0 || r.right > innerWidth || r.bottom > innerHeight ? `${sel}：出界 ${[r.x, r.y, r.right, r.bottom].map(Math.round)}` : hit === e || e.contains(hit) ? null : `${sel}：被 ${hit?.className} 蓋住`; }).filter(Boolean), list);
const shot = async (page, name, view) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}-${view.width}.png`) }); };

const RULES = {
  '挑了照點的順序送；按鈕夠大、在畫面裡、不會跳位置': async (page, view) => {
    assert.deepEqual(await pressable(page, [THINK, BACK]), []); await page.tap(THINK); assert.equal(await text(page, SAID), '挑幾頁你覺得有關的'); assert.equal(await page.isDisabled(GO), true, '沒挑不能按'); assert.deepEqual(await pressable(page, [THINK, GO, '.story-clue[data-id="A0"]']), []);
    const x = () => page.evaluate(s => Math.round(document.querySelector(s).getBoundingClientRect().right), GO), before = await x(); await pick(page, 'A1'); assert.equal(await page.isDisabled(GO), true, '一頁不能按'); await pick(page, 'A0'); assert.equal(await page.isDisabled(GO), false); assert.ok(Math.abs(await x() - before) < 40, `挑了之後「想想看」不能跳到另一邊（${before} → ${await x()}）`);
    assert.deepEqual(await page.$$eval('.story-clue[data-id]', all => all.slice(0, 3).map(a => a.dataset.pick)), ['2', '1', '']); assert.deepEqual(await pressable(page, [GO]), []); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.story-clue')].every(a => a.getClientRects()[0].width <= document.querySelector('.story-book-sheet').clientWidth)), true, '沒有左右超出'); await shot(page, 'think', view);
    await page.tap(GO); assert.deepEqual(await solves(page), [{ clues: ['A1', 'A0'] }]);
  },
  '上一輪的頁不能挑；再按一次是放回去；不想了就全部放回去': async page => {
    await page.tap(THINK); await page.keyboard.press('End'); await page.locator('.story-clue[data-old] h4').click(); assert.deepEqual(await picks(page), []); assert.equal(await page.getAttribute('.story-clue[data-old]', 'role'), null, '不是按鈕');
    await pick(page, 'A0', 'A1', 'A2', 'A0'); assert.deepEqual(await picks(page), ['A1', 'A2']); await page.tap(THINK); await page.tap(THINK); assert.deepEqual(await picks(page), []); assert.deepEqual(await solves(page), []);
  },
  '跨章、跨主線支線：翻走再翻回來，挑的都還在': async page => {
    await page.tap(THINK); await pick(page, 'A2'); await toChapter(page, 2); assert.deepEqual(await picks(page), ['A2']); await pick(page, 'B1'); await turn(page, tab('side')); assert.equal(await page.isVisible(GO), true); await pick(page, 'S0'); await turn(page, tab('main')); await toChapter(page, 1);
    assert.deepEqual(await picks(page), ['A2', 'B1', 'S0']); assert.equal(await page.getAttribute('.story-clue[data-id="A2"]', 'data-pick'), '1'); assert.equal(await page.getAttribute('.story-clue[data-id="A2"]', 'aria-pressed'), 'true'); await page.tap(GO); assert.deepEqual(await solves(page), [{ clues: ['A2', 'B1', 'S0'] }]);
  },
  '挑滿 5 頁再按：有提示，不換掉已經挑的': async page => { await page.tap(THINK); await pick(page, 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'); assert.deepEqual(await picks(page), ['A0', 'A1', 'A2', 'A3', 'A4']); assert.equal(await text(page, SAID), '一次最多放 5 頁'); assert.deepEqual(await pressable(page, [GO]), []); },
  '合不起來：說差幾頁、不說哪一頁，挑的留著，可以馬上再試': async page => {
    await page.tap(THINK); await pick(page, 'A0', 'A1');
    for (const [error, words] of [[{ code: 'story_no_link', less: 1 }, '還少 1 頁'], [{ code: 'story_no_link', more: 1 }, '有 1 頁用不到'], [{ code: 'story_no_link' }, '這幾頁好像湊不起來'], [{ code: 'story_busy' }, '先歇一下，等一會兒再想'], [{ code: 'story_unknown' }, '現在想不出來，等一下再試試。']]) {
      await page.tap(GO); await reply(page, 'no', error); assert.equal(await text(page, SAID), words); assert.deepEqual(await picks(page), ['A0', 'A1'], words); assert.equal(await page.isDisabled(GO), false, words);
    }
    await page.waitForTimeout(300); assert.equal((await solves(page)).length, 5, '不自己重送');
  },
  '連按「想想看」只送一次；等的時候換頁也不能再按': async page => {
    await page.tap(THINK); await pick(page, 'A0', 'A1'); await page.evaluate(s => { const b = document.querySelector(s); for (let i = 0; i < 5; i++) b.click(); }, GO); assert.equal((await solves(page)).length, 1);
    await toChapter(page, 2); assert.equal(await page.isDisabled(GO), true, '還在等：翻頁不會讓「想想看」又亮起來'); await pick(page, 'B0'); assert.deepEqual(await picks(page), ['A0', 'A1'], '還在等：不能改挑的'); await reply(page, 'no', { code: 'story_no_link', less: 1 }); assert.equal(await page.isDisabled(GO), false); assert.equal((await solves(page)).length, 1);
  },
  '等回覆時關手札：想通、沒想通都不出錯，畫面上什麼都不留': async page => {
    for (const how of [['ok', WON], ['no', { code: 'story_no_link', less: 1 }]]) { await page.tap(THINK); await pick(page, 'A0', 'A1'); await page.tap(GO); await page.tap(BACK); assert.equal(await page.evaluate(() => document.activeElement?.id), 'door', '焦點還給原本的地方'); await reply(page, ...how); assert.equal(await page.locator('.story-book, .story-found').count(), 0); await page.evaluate(() => w.start()); await page.waitForSelector('.story-clue'); }
    assert.equal(await page.evaluate(() => w.done), 2);
  },
  '想通了：旁白、新的一頁、離約期滿幾天；按了翻到那一頁，看得到': async (page, view) => {
    await toChapter(page, 2); await page.tap(THINK); await pick(page, 'B0'); await turn(page, tab('side')); await pick(page, 'S0'); await page.tap(GO); await reply(page, 'ok', WON);
    const found = await text(page, '.story-found'); for (const part of [DATA.line, DATA.fresh.name, '這一章的事想通了', '還有 18 天']) assert.ok(found.includes(part), part); assert.deepEqual(await pressable(page, ['.story-found-key']), []); await shot(page, 'found', view); assert.equal((await page.evaluate(() => w.book.state())).thinking, false);
    await turn(page, '.story-found-key'); assert.equal(await page.locator('.story-found').count(), 0); assert.deepEqual(await page.evaluate(() => [w.book.state().kind, w.books.at(-1)]), ['main', { chapter: 1 }]);
    assert.equal(await page.evaluate(() => { const r = document.querySelector('.story-clue[data-id="NEW"] h4').getBoundingClientRect(), b = document.querySelector('.story-book-sheet').getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom && r.left >= b.left && r.right <= b.right; }), true, '新的那頁就在眼前，不用自己找'); assert.equal(await page.isVisible('.story-questions li[data-solved]'), true);
  },
  '支線想通：翻到支線；沒有天數就不寫': async page => { await page.tap(THINK); await pick(page, 'A0', 'A1'); await page.tap(GO); await reply(page, 'ok', { ...WON, solved: { chapter: 0, done: true } }); assert.doesNotMatch(await text(page, '.story-found'), /天|這一章/); await turn(page, '.story-found-key'); assert.deepEqual(await page.evaluate(() => [w.book.state().kind, w.books.at(-1), document.querySelector('.story-book-tab[aria-selected="true"]').dataset.kind]), ['side', { chapter: 0 }, 'side']); assert.equal(await page.isVisible('.story-clue[data-id="NEW"]'), true); },
  '旁白很長：捲得到頭尾，按鈕按得到': async page => {
    await page.tap(THINK); await pick(page, 'A0', 'A1'); await page.tap(GO); await reply(page, 'ok', { ...WON, line: { text: DATA.long + DATA.long, mood: 'calm' } }); await page.waitForSelector('.story-found-key');
    const seen = async sel => page.evaluate(s => { const e = document.querySelector(s); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [Math.round(r.top) >= 0 || r.height > innerHeight, r.bottom <= innerHeight + 1 || r.height > innerHeight]; }, sel); assert.deepEqual(await seen('.story-found-key'), [true, true]); await page.evaluate(() => { document.querySelector('.story-found').scrollTop = 0; }); assert.ok(await page.evaluate(() => document.querySelector('.story-found-line').getBoundingClientRect().top) >= 0, '第一行看得到'); await turn(page, '.story-found-key');
  },
  '只用鍵盤：挑、送、沒想通再試、想通、翻頁': async page => {
    await page.focus(THINK); await page.keyboard.press('Enter'); await page.focus('.story-clue[data-id="A0"]'); await page.keyboard.press('Enter'); await page.focus('.story-clue[data-id="A1"]'); const top = await page.evaluate(() => document.querySelector('.story-book-body').scrollTop); await page.keyboard.press('Space'); assert.deepEqual(await picks(page), ['A0', 'A1']); assert.equal(await page.evaluate(() => document.querySelector('.story-book-body').scrollTop), top, '空白鍵不捲動');
    await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter'); assert.deepEqual(await picks(page), ['A0'], '按著不放只算一次'); await page.keyboard.press('Enter');
    await page.focus(GO); await page.keyboard.press('Enter'); await page.waitForTimeout(100); /* 真的伺服器不會馬上回 */ await reply(page, 'no', { code: 'story_no_link', less: 1 }); assert.equal(await page.evaluate(() => document.activeElement?.className.includes('story-book-go')), true, '沒想通：焦點還在「想想看」'); await page.keyboard.press('Enter'); assert.equal((await solves(page)).length, 2); await reply(page, 'ok', WON);
    for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => { const a = document.activeElement; return a === document.body || Boolean(a.closest('.story-found')) || !a.closest('.story-book'); }), true, '想通的畫面底下那些按不到'); }
    await page.focus('.story-found-key'); await page.keyboard.press('Enter'); await settle(page); assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.story-book'))), true, '焦點留在手札裡'); await page.keyboard.press('Escape'); assert.equal(await page.locator('.story-book').count(), 0);
  },
  '螢幕閱讀器：每一頁挑了沒、一共挑了幾頁、結果，都念得到': async page => {
    await page.tap(THINK); assert.equal(await page.getAttribute(THINK, 'aria-pressed'), 'true'); await pick(page, 'A0', 'A1'); await page.getByRole('button', { name: DATA.pages[1][0].name, pressed: true }).first().waitFor(); assert.equal(await page.getByRole('button', { pressed: true }).count(), 3, '兩頁加上「先不想了」'); await page.getByRole('button', { name: '想想看（2 頁）' }).waitFor();
    const live = () => page.$$eval('.story-book [role="status"]', all => all.filter(e => !e.hidden).map(e => e.textContent).join('｜')); assert.match(await live(), /2 頁/, '挑了幾頁：不用移到按鈕上就會念'); await pick(page, 'A1'); assert.match(await live(), /1 頁/);
    await pick(page, 'A1'); await page.tap(GO); await reply(page, 'no', { code: 'story_no_link', more: 1 }); assert.match(await live(), /有 1 頁用不到/); await page.tap(GO); await reply(page, 'ok', WON); assert.ok((await live()).includes(DATA.line)); await page.getByRole('status').filter({ hasText: DATA.fresh.name }).waitFor();
  },
  '方向和想想不互相蓋字；換到另一邊，方向從頭問起': async page => {
    await page.tap('.story-book-way'); await page.tap(THINK); await reply(page, 'ok', { say: 'town', town: '測試村' }); assert.equal(await text(page, SAID), '挑幾頁你覺得有關的', '晚到的方向不蓋掉挑選的提示'); await page.tap(THINK);
    await page.tap('.story-book-way'); await turn(page, tab('side')); await reply(page, 'ok', { say: 'town', town: '測試村' }); assert.equal(await text(page, SAID), '', '換到另一邊：晚到的方向不冒出來'); await turn(page, tab('main'));
    await page.tap('.story-book-way'); await reply(page, 'ok', { say: 'town', town: '測試村' }); await page.tap(THINK); await pick(page, 'A0', 'A1'); await page.tap(GO); await reply(page, 'ok', { ...WON, solved: { chapter: 0, done: true } }); await turn(page, '.story-found-key'); await page.tap('.story-book-way'); assert.deepEqual(await page.evaluate(() => w.sent.at(-1)), ['guide', { step: 1, kind: 'side' }]);
  },
};
for (const [name, script] of Object.entries(RULES)) for (const [way, view] of [['直式', UP], ['橫式', SIDE]]) test(`${name}（${way}）`, { timeout: 30000 }, () => open(view, script));
test('伺服器沒開 solve：完全沒有這顆鈕，點線索沒反應', { timeout: 30000 }, () => open(UP, async page => { assert.equal(await page.isVisible(THINK), false); assert.equal(await page.isVisible(GO), false); assert.equal(await page.getByRole('button', { name: /想想/ }).count(), 0); await pick(page, 'A0', 'A1'); assert.deepEqual([await picks(page), await page.evaluate(() => w.sent)], [[], []]); }, { can: false }));

// 整條真的接起來（總管、收發、手札）：只有 /api/story 和推送是假的
const whole = async page => {
  await page.evaluate(async ([DATA]) => {
    w.book.close(); const { mountStory } = await import('/odin-story-ui.mjs'), layer = document.createElement('div'); layer.id = 'layer'; layer.style.cssText = 'position:fixed;inset:0'; document.body.append(layer); w.posts = [];
    w.push = story => window.dispatchEvent(new CustomEvent('native:social', { detail: { story } }));
    w.ui = mountStory({ map: () => 'testmap', layer: () => layer, post: async b => { w.posts.push(b); const r = b.op === 'look' ? { people: [], marks: { map: 'testmap', all: true, on: {} } } : b.op === 'book' ? { book: { chapter: 1, name: DATA.chapters[0].name, chapters: DATA.chapters, puzzles: [], clues: DATA.pages[1] } } : null; if (r) queueMicrotask(() => w.push({ commandId: b.commandId, status: 'CONFIRMED', ...r })); } }); w.ui.allow({ towns: ['testmap'], solve: true }); await new Promise(r => setTimeout(r, 30)); window.dispatchEvent(new Event('native:state'));
  }, [DATA]);
  await page.tap('.story-open'); await page.waitForSelector('.story-clue'); await page.tap(THINK); await pick(page, 'A0', 'A1'); await page.tap(GO); const id = await page.evaluate(() => { const s = w.posts.filter(b => b.op === 'solve'); return s.length === 1 && s[0].clues.join() === 'A0,A1' ? s[0].commandId : null; }); assert.ok(id, '送出一筆 solve'); return id;
};
const shut = async page => { const id = await whole(page); await page.tap(BACK); await page.evaluate(([id, won]) => w.push({ commandId: id, status: 'CONFIRMED', ...won }), [id, WON]); await settle(page); assert.match(await text(page, '.story-gained'), new RegExp(DATA.fresh.name)); assert.deepEqual(await page.evaluate(() => { const e = document.querySelector('.story-open'); return [e.dataset.fresh, e.getAttribute('aria-label'), getComputedStyle(e, '::after').content]; }), [undefined, '手札', 'none'], '入口不加小點'); };
test('整條接起來：關著手札時才想通，還是會說多了一頁', { timeout: 30000 }, () => open(UP, shut));
test('整條接起來：推送的回絕帶著差幾頁；劇情被關掉時手札收起來', { timeout: 30000 }, () => open(UP, async page => { const id = await whole(page); await page.evaluate(id => w.push({ commandId: id, status: 'REJECTED', error: 'story_no_link', less: 1 }), id); await settle(page); assert.equal(await text(page, SAID), '還少 1 頁'); await page.tap(GO); await page.evaluate(() => w.push({ off: true })); await settle(page); assert.equal(await page.locator('.story-book').count(), 0); }));

// 故意改壞：每一種都要紅（錨點不見也會紅，提醒跟著改）
const old = (path, from, to) => { const s = read(path); assert.equal(s.split(from).length, 2, `改壞的錨點：${from}`); return { [path]: s.replace(from, () => to) }; }, rule = start => { const [name] = Object.keys(RULES).filter(n => n.startsWith(start)); assert.ok(name, start); return RULES[name]; };
const MUTANTS = {
  '可以挑 6 頁': [UP, old(B, 'most: 5', 'most: 6'), rule('挑滿 5 頁')], '沒想通就放回去': [UP, old(B, 'tell(noLink(error)); mark();', 'picks.length = 0; tell(noLink(error)); mark();'), rule('合不起來')], '翻頁就放回去': [UP, old(B, 'const mine = ++turn;', 'const mine = ++turn; picks.length = 0;'), rule('跨章')],
  '連按送很多次': [UP, old(B, 'if (trying || picks.length < THINK.least) return; trying = true; const held = doc.activeElement === go; go.disabled = true;', 'if (picks.length < THINK.least) return; const held = false;'), rule('連按')], '等的時候翻頁，按鈕又亮': [UP, old(B, 'go.disabled = trying || ', 'go.disabled = '), rule('連按')], '上一輪的也能挑': [UP, old(B, "if (c.old) a.dataset.old = '1'; else {", "if (c.old) a.dataset.old = '1'; {"), rule('上一輪')],
  '關了還畫想通的畫面': [UP, old(B, 'trying = false; if (!open) return; ponder(false);', 'trying = false; ponder(false); doc.body.append(page);'), rule('等回覆時關手札')], '不翻到新的那頁': [UP, old(B, 'for (const c of r.gained ?? []) news.add(c.id);', ''), rule('想通了')], '支線想通翻到主線': [UP, old(B, "side(at === 0 ? 'side' : 'main');", ''), rule('支線想通')],
  '焦點掉了': [UP, old(B, 'if (held) go.focus({ preventScroll: true });', ''), rule('只用鍵盤')], '按著不放一直切': [UP, old(B, 'if (!event.repeat) pick', 'pick'), rule('只用鍵盤')], '底下還按得到': [UP, old(B, 'for (const e of under) e.inert = true;', ''), rule('只用鍵盤')], '不念挑了幾頁': [UP, old(B, '`挑了 ${picks.length} 頁`', "''"), rule('螢幕閱讀器')],
  '方向蓋掉挑選的提示': [UP, old(B, 'k !== kind || thinking) return; if (r.say', 'k !== kind) return; if (r.say'), rule('方向和想想')], '橫式按鈕跳來跳去': [SIDE, old(CSS, '.story-book-go { grid-column: 2; }', ''), rule('挑了照點的順序')], '長旁白捲不動': [SIDE, old(CSS, ' place-items: safe center; overflow-y: auto;', ''), rule('旁白很長')], '關了手札就不說': [UP, old(U, 'shut && r.gained?.length', 'false'), shut],
};
for (const [name, [view, served, script]] of Object.entries(MUTANTS)) test(`故意改壞要紅：${name}`, { timeout: 30000 }, () => assert.rejects(open(view, script, { served }), e => e?.code === 'ERR_ASSERTION'));
