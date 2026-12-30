// G8L-211 鬼島手札（一本旅人手札）：真的 Chromium、真的 odin-story-book.mjs 和樣式；伺服器是假的，故事只用 fixtures，圖是占位圖。
// 期望值來自需求：直式一頁、橫式兩頁、滑／書角／方向鍵翻頁、圖翻到才載關掉就放、重看不送進度、沒給的東西完全不出現、字至少 15px、按鈕至少 44 點。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { ART, BOOKS, SIDE, UP, openJournal } from './lib/story-journal-page.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(DASH, f), 'utf8').replaceAll('\r\n', '\n'), TIME = { timeout: 90000 };
let browser; before(async () => { browser = await chromium.launch(); }); after(async () => { await browser?.close(); });
async function run(options, script) { const j = await openJournal(browser, options); try { await script(j.page, j); assert.deepEqual(j.errors, []); } finally { await j.close(); } }
const at = page => page.evaluate(() => Number(document.querySelector('.story-book-number').textContent) || 1), quiet = page => page.waitForFunction(() => !document.querySelector('.story-leaf')), art = gets => gets.filter(p => p.startsWith('/art/'));
// 現在看得到的（在紙張範圍裡的）東西；cut：被切掉一截的（一頁放得下卻被拆成兩頁也算；比一頁還高的才能接到下一頁）
const seen = page => page.evaluate(() => { const box = document.querySelector('.story-book-sheet').getBoundingClientRect(), all = [...document.querySelectorAll('.story-book-body :is(.story-title, .story-questions, .story-scene, .story-clue, .story-empty, .story-soon, .story-more)')].map(e => [e, e.getClientRects()]); const inside = r => r.left < box.right - 4 && r.right > box.left + 4; return { names: all.filter(([, r]) => [...r].some(inside)).map(([e]) => e.querySelector('h3, h4')?.textContent ?? e.querySelector('img')?.dataset.src ?? e.textContent), cut: all.filter(([, r]) => (r.length > 1 && [...r].reduce((n, x) => n + x.height, 0) < box.height * 0.95) || [...r].some(x => inside(x) && (x.left < box.left - 4 || x.right > box.right + 4 || x.top < box.top - 4 || x.bottom > box.bottom + 4))).map(([e]) => e.className) }; });
async function swipe(page, dx, dy = 0) { const cdp = await page.context().newCDPSession(page), go = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] }), x = 200 - dx / 2; await go('touchStart', x, 420); for (let i = 1; i <= 5; i++) await go('touchMove', x + dx * i / 5, 420 + dy * i / 5); await go('touchEnd'); await quiet(page); }
async function through(page) { const pages = []; for (let n = 1; n < 20; n++) { const s = await seen(page); assert.deepEqual(s.cut, [], `第 ${n} 頁沒有東西被切掉`); pages.push(s.names); if (!await page.isVisible('.story-corner-next')) break; await page.click('.story-corner-next'); await quiet(page); assert.equal(await at(page), n + 1); } return pages; }
const shown = pages => new Set(pages.flat());

const turns = async overrides => {
  await run({ overrides }, async page => {
    assert.equal(await page.isVisible('.story-corner-prev'), false, '第一頁沒有上一頁'); const pages = await through(page); assert.ok(pages.length >= 2); assert.deepEqual(['湯匙彎掉的早上', '/art/s1.svg', '彎掉的湯匙', '告示牌的新字', '磁鐵路過廚房', '/art/s2.svg', '更早的幾頁'].filter(n => !shown(pages).has(n)), [], '每一樣都翻得到');
    const last = pages.length; await swipe(page, 160); assert.equal(await at(page), last - 1, '往右滑：上一頁'); await swipe(page, -160); assert.equal(await at(page), last, '往左滑：下一頁'); await swipe(page, 20); await swipe(page, 60, 200); assert.equal(await at(page), last, '一點點、直的不算');
    for (const [key, n] of [['Home', 1], ['ArrowRight', 2], ['ArrowLeft', 1], ['ArrowLeft', 1], ['PageDown', 2], ['PageUp', 1], ['End', last]]) { await page.keyboard.press(key); await quiet(page); assert.equal(await at(page), n, key); }
  });
};
test('直式：書角、滑、方向鍵都能翻；每一樣都翻得到、沒有被切掉', TIME, () => turns());
// 字：整本思源宋體；到齊才寫、最多等 0.7 秒，等不到這次就用內建宋體、晚到也不換。每一格記下看得到的字用的是哪一種
const letters = async overrides => {
  const watch = page => page.evaluate(() => { const log = window.log = []; const look = () => { const b = document.querySelector('.story-book'); if (b) { const head = b.querySelector('.story-book-head'), text = b.querySelector('.story-clue p'), kind = e => (getComputedStyle(e).fontFamily.startsWith('"Noto Serif TC"') ? 'web' : 'own'); const line = [getComputedStyle(head).opacity === '0' ? 'wait' : kind(head), text ? kind(text) : 'none', document.fonts.check('400 16px "Noto Serif TC"', '返')].join(); if (log.at(-1) !== line) log.push(line); } requestAnimationFrame(look); }; look(); }), settled = page => page.waitForFunction(() => document.querySelector('.story-clue p') && document.querySelector('.story-book').dataset.serif !== 'wait');
  await Promise.all([
    run({ overrides, serif: 80, start: false }, async page => { await watch(page); await page.click('#was'); await settled(page); await page.waitForTimeout(100); const log = await page.evaluate(() => window.log); assert.ok(log.at(-1).startsWith('web,web'), log.join(' ')); assert.ok(log.every(l => { const [head, text, here] = l.split(','); return (head === 'wait' && text === 'none') || here === 'true'; }), `字沒到就不寫：${log.join(' ')}`);
      const fonts = await page.evaluate(() => [...document.querySelectorAll('.story-book :is(button, h2, h3, h4, p, b, small, li)')].filter(e => e.checkVisibility() && !getComputedStyle(e).fontFamily.startsWith('"Noto Serif TC"')).map(e => e.className || e.tagName)); assert.deepEqual(fonts, [], '整本同一種字，按鈕也是');
      const hang = await page.evaluate(() => { const p = document.querySelector('.story-person p'), r = document.createRange(); r.setStart(p.firstChild, 0); r.setEnd(p.firstChild, 1); const b = r.getBoundingClientRect(), size = parseFloat(getComputedStyle(p).fontSize); return [p.textContent[0], (b.left - p.getBoundingClientRect().left) / size]; }); assert.equal(hang[0], '「'); assert.ok(Math.abs(hang[1] + 0.5) < 0.05, `開頭引號往左收半個字：${hang[1]}`); }),
    run({ overrides, serif: 1500, start: false }, async page => { await watch(page); const t0 = Date.now(); await page.click('#was'); await settled(page); assert.ok(Date.now() - t0 < 1400, '不等太久'); await page.waitForFunction(() => document.fonts.check('400 16px "Noto Serif TC"', '返') && document.fonts.check('700 16px "Noto Serif TC"', '返')); await page.waitForTimeout(100); const log = await page.evaluate(() => window.log); assert.ok(log.every(l => !l.includes('web')), `晚到也不換：${log.join(' ')}`); await page.click('.story-book-back'); await page.click('#was'); await settled(page); await page.waitForTimeout(100); assert.ok((await page.evaluate(() => window.log)).at(-1).startsWith('web,web'), '下次打開就有'); }),
    run({ overrides, start: false }, async page => { await page.click('#was'); await settled(page); assert.equal(await page.evaluate(() => document.querySelector('.story-book').dataset.serif), 'own', '連不上就用內建的'); }),
  ]);
};
test('字：到齊才寫、整本同一種、等不到就用內建宋體不再換；開頭引號往左收', TIME, () => letters());
test('介面要用的字都在先抓的清單裡', () => { const code = read('odin-story-book.mjs').replace(/(^|\s)\/\/.*$/gm, '').replace(/\/\*.*?\*\//gs, ''), words = /WORDS = '([^']+)'/.exec(code)[1]; assert.deepEqual([...new Set(code.match(/[\u4e00-\u9fff]/g))].filter(c => !words.includes(c)), []); });
const flips = async overrides => {
  const count = page => page.evaluate(() => { document.querySelector('.story-corner-next').click(); return [document.querySelectorAll('.story-leaf').length, document.getAnimations().filter(a => a.effect.target?.className === 'story-leaf').length]; });
  await Promise.all([run({ overrides }, async page => { const [leaf, moving] = await count(page); assert.ok(leaf >= 1 && moving === 1); assert.ok(await page.evaluate(() => { const a = document.getAnimations().find(a => a.effect.target?.className === 'story-leaf'); a.pause(); a.currentTime = 200; const r = a.effect.target.getBoundingClientRect(), b = document.querySelector('.story-book-sheet').getBoundingClientRect(), ok = Math.abs(r.left - b.left) < 2 && r.right < b.right - 20; a.play(); return ok; }), '紙從右邊掀起、往左翻'); await quiet(page); }), run({ view: SIDE }, async page => { const [leaf, moving] = await count(page); assert.ok(leaf >= 2 && moving === 2); await quiet(page); }), run({ still: true }, async page => { assert.deepEqual(await count(page), [0, 0]); assert.equal(await at(page), 2); })]);
};
test('翻頁看得到紙往左翻、動完不留東西；不會動畫的舊瀏覽器直接換頁', TIME, () => flips());
// 左頁放圖和人、右頁放字：整頁都沒有圖時才左右都排字
const spreads = overrides => run({ view: SIDE, overrides }, async page => {
  const pages = await through(page); assert.ok(shown(pages).has('磁鐵路過廚房') && shown(pages).has('更早的幾頁')); await page.keyboard.press('Home'); await quiet(page);
  assert.deepEqual(await page.evaluate(() => { const b = document.querySelector('.story-book-sheet').getBoundingClientRect(), mid = b.left + b.width / 2, p = { left: 0, width: innerWidth }, page = r => ((r.left - b.left) % b.width + b.width) % b.width; return [Math.abs(mid - p.left - p.width / 2) < 1, ...[...document.querySelectorAll('.story-scene, .story-person')].map(e => { const r = e.getClientRects()[0]; return page(r) + r.width <= b.width / 2 - 27; }), ...[...document.querySelectorAll('.story-title h3, .story-clue h4, .story-clue > p')].map(e => page(e.getClientRects()[0]) >= b.width / 2 + 27)].every(Boolean); }), true, '中縫在正中間；圖和人在左、字在右，離中縫 28 點');
  assert.ok(pages[0].includes('彎掉的湯匙'), '右頁還有空位：第一條線索排上來'); assert.equal(await page.evaluate(() => [...document.querySelectorAll('.story-clue h4')].map(e => e.textContent).join()), '彎掉的湯匙,告示牌的新字,磁鐵路過廚房', '順序不變');
  await page.click('.story-corner-next'); await quiet(page); const [name] = (await seen(page)).names; await page.setViewportSize(UP); await page.waitForTimeout(150); assert.ok((await seen(page)).names.includes(name), `轉直還看得到 ${name}`); await page.setViewportSize(SIDE); await page.waitForTimeout(150); assert.ok((await seen(page)).names.includes(name));
});
test('橫式：攤開兩頁，左頁圖、右頁字；都翻得到；轉直再轉橫，留在同一段', TIME, () => spreads());
const pictures = async overrides => {
  await run({ overrides, start: false }, async (page, { gets }) => {
    assert.deepEqual(gets.filter(p => /story-(pages|replay)|\/art\//.test(p)), [], '關著：不多載任何檔'); await page.click('#was'); await page.waitForFunction(() => document.querySelector('.story-photo img')?.naturalWidth > 0 && document.querySelector('.story-face img')?.naturalWidth > 0); await page.waitForTimeout(200); assert.deepEqual([...new Set(art(gets))].toSorted((a, b) => a.localeCompare(b)), ['/art/f1.svg', '/art/s1.svg'], '只載這一頁的圖'); assert.ok(!gets.some(p => p.includes('replay')));
    await page.keyboard.press('End'); await quiet(page); await page.waitForFunction(() => [...document.querySelectorAll('.story-photo img')].at(-1).naturalWidth > 0); assert.ok(art(gets).includes('/art/s2.svg'));
    const kept = await page.evaluateHandle(() => [...document.querySelectorAll('.story-book img')]); assert.ok(await kept.evaluate(list => list.length >= 4)); await page.click('.story-book-back'); assert.deepEqual(await kept.evaluate(list => list.filter(i => i.getAttribute('src'))), [], '關掉就放掉');
    assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.story-book, .story-show, .story-leaf').length, w.done, document.activeElement.id]), [0, 1, 'was']); const n = gets.length; await page.keyboard.press('ArrowRight'); await page.waitForTimeout(100); assert.equal(gets.length, n);
  });
};
test('圖翻到才載；關著不多載任何檔；關掉就放掉，焦點回原處', TIME, () => pictures());
const line = page => page.textContent('.story-show-words'), says = (page, words) => page.waitForFunction(t => document.querySelector('.story-show-words')?.textContent.includes(t), words), left = page => page.waitForFunction(() => !document.querySelector('.story-show'));
const replays = async overrides => {
  await run({ overrides }, async (page, { gets }) => {
    await page.click('.story-play'); await says(page, '彎成一個圈'); assert.equal(await page.evaluate(() => document.querySelector('.story-book').inert), true); assert.equal(await page.getAttribute('.story-show-img', 'src'), '/art/s1.svg'); assert.equal(await page.locator('.story-show button').count(), 1, '只有返回，沒有抉擇');
    await page.keyboard.press('ArrowRight'); const tap = () => page.mouse.click(195, 400); await tap(); assert.match(await line(page), /彎成一個圈/, '第一下：字先出齊'); await tap(); assert.match(await line(page), /月光/); await tap(); await tap(); assert.match(await line(page), /同一塊磁鐵/); await tap(); await tap(); assert.equal(await page.locator('.story-show').count(), 0, '播完回手札');
    assert.equal(await at(page), 1, '回到原來那頁'); assert.equal(await page.evaluate(() => document.activeElement.className), 'story-play'); assert.deepEqual(await page.evaluate(() => w.sent), [['book', {}], ['film', { film: 'F00' }]], '只問那一支，不送 seen');
    await page.click('.story-play'); await page.waitForSelector('.story-show'); await page.keyboard.press('Escape'); assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.story-show').length, w.book.state().open, document.querySelector('.story-book')?.inert]), [0, true, false], 'Esc 只關這一層');
    const n = gets.length; await page.click('.story-photo'); await page.waitForSelector('.story-show-photo img'); await page.mouse.click(195, 400); assert.equal(await page.locator('.story-show').count(), 0); await page.keyboard.press('Escape'); assert.equal(await page.evaluate(() => w.done), 1); assert.equal(gets.length, n, '放大用同一張圖');
  });
};
test('重看過場：從頭放、點一下快一點、放完回原來那頁；不送進度、沒有抉擇；點圖放大', TIME, () => replays());
const CLIP = `/api/story/media/${'a'.repeat(64)}.ogg`, MOVIE = `/api/story/media/${'b'.repeat(64)}.mp4`;
const times = overrides => run({ overrides, film: { seconds: 1.6, lines: [{ at: 0.1, text: '第一句。' }, { at: 0.9, text: '第二句。' }] } }, async page => { const t = Date.now(); await page.click('.story-play'); await says(page, '第一句'); await says(page, '第二句'); assert.ok(Date.now() - t >= 850, '照寫好的秒數換句'); await left(page); assert.ok(Date.now() - t >= 1500, '放滿總長'); });
test('重看過場：照秒數換句、放滿總長；有旁白就唸；只有一張圖也能放；播放中關手札不出錯；伺服器不給就說放不出來', TIME, () => Promise.all([
  times(),
  run({ film: { seconds: 1, lines: [{ at: 0, text: '有旁白。', audioUrl: CLIP, captionStarts: [0, 0.1, 0.2, 0.3] }] } }, async page => {
    await page.route(`**${CLIP}`, route => route.fulfill({ contentType: 'audio/ogg', body: 'x' })); await page.evaluate(() => { w.plays = 0; window.Audio = class extends EventTarget { paused = true; ended = false; currentTime = 0; duration = 0.2; canPlayType() { return 'probably'; } removeAttribute() {} pause() { this.paused = true; } async play() { w.plays++; this.paused = false; this.dispatchEvent(new Event('playing')); } }; });
    await page.click('.story-play'); await page.waitForFunction(() => w.plays === 1); await left(page);
  }),
  run({ film: { seconds: 0.5 } }, async page => { await page.click('.story-play'); await page.waitForFunction(() => document.querySelector('.story-show-img')?.naturalWidth > 0); await left(page); }),
  run({}, async page => { await page.click('.story-play'); await page.waitForSelector('.story-show'); await page.evaluate(() => w.book.close()); await page.waitForTimeout(3200); assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.story-show, .story-book').length, w.done]), [0, 1]); }),
  run({ film: null }, async page => { await page.click('.story-play'); await page.waitForFunction(() => /現在放不出來/.test(document.querySelector('.story-book-said').textContent)); assert.equal(await page.locator('.story-show').count(), 0); await page.click('.story-photo'); await page.waitForSelector('.story-show'); }),
]));
const LINED = { video: MOVIE, seconds: 1.5, lines: [{ at: 0.1, text: '第一句。' }, { at: 0.8, text: '第二句。' }] };
const movies = async overrides => { await Promise.all([
  run({ overrides, film: LINED }, async page => { await page.click('.story-play'); await says(page, '第一句'); assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.story-show video').length, document.querySelector('img.story-show-img').hidden]), [0, false], '影片載不到：放圖'); await says(page, '第二句'); await left(page); }),
  run({ overrides, film: LINED }, async page => { // 假的影片：時間由測試推
    await page.evaluate(() => { const V = HTMLMediaElement.prototype; let t = 0; Object.defineProperty(V, 'src', { set() {}, configurable: true }); Object.defineProperty(V, 'currentTime', { get: () => t, set: v => { t = v; }, configurable: true }); V.play = async function () { w.movie = this; }; V.pause = () => { w.paused = true; }; w.to = v => { t = v; w.movie.dispatchEvent(new Event('timeupdate')); }; });
    await page.click('.story-play'); await page.waitForFunction(() => w.movie); await page.waitForTimeout(300); assert.equal(await line(page), '', '影片還沒動，字幕不先跑'); await page.evaluate(() => w.to(0.2)); await says(page, '第一句'); await page.evaluate(() => w.to(0.85)); await says(page, '第二句'); await page.evaluate(() => w.movie.dispatchEvent(new Event('ended'))); await left(page); assert.equal(await page.evaluate(() => w.paused), true);
  }),
]); };
test('重看過場：有影片時字幕跟著影片；影片載不到就放圖，照樣放完', TIME, () => movies());
const dresses = async overrides => {
  const urls = names => names.map(n => ART[n]), got = gets => [...new Set(gets.filter(p => Object.values(ART).includes(p)))].toSorted((a, b) => a.localeCompare(b));
  await Promise.all([[UP, ['page', 'frame', 'tape', 'tab', 'seal', 'cover']], [SIDE, ['spread', 'frame', 'tape', 'tab', 'seal']]].map(([view, names]) => run({ view, art: ART, overrides, start: false }, async (page, { gets }) => {
    await page.waitForTimeout(100); assert.deepEqual(got(gets), [], '沒開手札：一張都不載'); await page.click('#was'); await page.waitForFunction(want => (document.querySelector('.story-book')?.dataset.art ?? '').split(' ').length === want, 4); await page.waitForTimeout(150); assert.deepEqual(got(gets), urls(names).toSorted((a, b) => a.localeCompare(b)), '直式只載直式、橫式只載橫式');
    if (view === UP) { assert.equal(await page.locator('.story-cover').count(), 1); await page.waitForFunction(() => !document.querySelector('.story-cover')); assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.story-book')).borderImageSlice), '17.857% 10.417% 13.393% 14.323% fill'); await page.click('.story-book-back'); await page.click('#was'); await page.waitForSelector('.story-clue'); await page.waitForTimeout(200); assert.equal(await page.locator('.story-cover').count(), 0, '封面只出現一次'); }
  })));
  const gone = Object.fromEntries(Object.keys(ART).map(k => [k, `/art/none-${k}.webp`])); await run({ art: gone, overrides }, async page => { await page.waitForTimeout(300); assert.equal(await page.evaluate(() => document.querySelector('.story-book').dataset.art), undefined, '載不到：留在佔位'); assert.equal(await page.locator('.story-cover').count(), 0); await through(page); });
};
test('底圖用 --journal-* 接：打開才載、直橫各載各的；載不到留在佔位；封面只出現一次', TIME, () => dresses());
const spoils = async overrides => {
  const bare = structuredClone(BOOKS); delete bare[1].films; for (const c of bare[1].clues) { delete c.who; delete c.film; }
  const bad = structuredClone(BOOKS); bad[1].films = [{ id: 'X3', poster: '/art/none.svg' }, { id: 'X1', poster: 'https://evil.test/a.png' }, { id: 'X2', poster: '//evil.test/a.png' }, { id: 'X4' }]; bad[1].clues[0].who = { key: '9001', said: { text: '沒有名字' } }; bad[1].clues[1].who = { key: 'nobody', name: '沒有人像的人' }; bad[1].clues[2].film = 'F99';
  await Promise.all([run({ books: bare, overrides }, async page => { assert.equal(await page.locator('.story-scene, .story-side, .story-person, .story-play, .story-book-body img, [data-fresh]').count(), 0, '沒給：完全不出現'); assert.doesNotMatch(await page.textContent('.story-book'), /還有幾|未解鎖|尚未|\?\?\?|undefined|null/); }),
    run({ books: bad, overrides }, async (page, { gets }) => { await page.waitForFunction(() => !document.querySelector('.story-scene') && document.querySelector('.story-face')); assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.story-person').length, document.querySelectorAll('.story-face').length]), [2, 1]); assert.doesNotMatch(await page.textContent('.story-book'), /沒有名字|undefined/); assert.ok(gets.every(p => !p.includes('evil'))); assert.deepEqual((await seen(page)).cut, []); })]);
};
// 第一次看的過場、結局、從頭再走一次（接口第 7、8 節）
const firsts = async overrides => {
  const film = { id: 'F09', poster: '/art/s2.svg', seconds: 30, lines: [{ at: 0, text: '湯匙躺在桌上。' }] }, one = { ...BOOKS[1], chapters: [{ chapter: 1, name: '一' }], more: false }, sent = (page, op) => page.evaluate(op => w.sent.filter(s => s[0] === op).map(s => s[1]), op);
  await run({ books: { ...BOOKS, 1: { ...one, film } }, overrides }, async page => {
    await page.waitForSelector('.story-show-replay'); assert.equal(await page.textContent('.story-show-back'), '跳過'); assert.deepEqual(await sent(page, 'seen'), [], '放完或跳過才算看過');
    await page.click('.story-show-back'); await page.waitForFunction(() => w.sent.filter(s => s[0] === 'book').length === 2); await page.waitForTimeout(200); assert.deepEqual(await sent(page, 'seen'), [{ film: 'F09' }]); assert.equal(await page.locator('.story-show-replay').count(), 0, '伺服器又給同一支也不再放'); assert.equal(await page.locator('.story-ends').count(), 0, '沒走過結局：什麼都不提');
  });
  await run({ books: { ...BOOKS, 1: { ...one, run: 3, endings: [{ id: 'E3', name: '告示牌還在' }] } }, overrides }, async page => {
    await page.keyboard.press('End'); await quiet(page); assert.match(await page.textContent('.story-ends'), /告示牌還在/); await page.click('.story-ends button'); assert.deepEqual(await sent(page, 'restart'), [], '先問一次'); await page.click('.story-ends button'); await page.waitForFunction(() => w.sent.at(-1)[0] === 'book'); assert.deepEqual(await sent(page, 'restart'), [{ run: 3 }]);
  });
};
test('第一次的過場放一次就好；走過結局才看得到「從頭再走一次」，按兩次才送', TIME, () => firsts());
test('不劇透：沒給的欄位完全不出現；不是自己網站的圖不載；載不到的圖整塊拿掉', TIME, () => spoils());
const reads = async overrides => { await Promise.all([UP, SIDE].flatMap(view => ['main', 'side'].map(kind => run({ view, overrides, args: { kind } }, async page => {
  await page.click('.story-book-way'); await page.waitForFunction(() => document.querySelector('.story-book-said').textContent);
  const bad = await page.evaluate(() => { const out = []; for (const e of document.querySelectorAll('.story-book *')) { if (e.closest('.story-sr') || !e.getClientRects().length) continue; if ([...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15) out.push(`字太小 ${e.className} ${getComputedStyle(e).fontSize}`); if (e.tagName === 'BUTTON' && (e.offsetWidth < 44 || e.offsetHeight < 44)) out.push(`按鈕太小 ${e.className} ${e.offsetWidth}x${e.offsetHeight}`); } return out; }); assert.deepEqual(bad, []);
  const hit = await page.evaluate(() => ['.story-book-back', '.story-book-think', '.story-book-tab[data-kind="main"]', '.story-book-tab[data-kind="side"]', '.story-book-way', ...(document.querySelector('.story-corner-next').hidden ? [] : ['.story-corner-next'])].filter(q => { const e = document.querySelector(q), r = e.getBoundingClientRect(), x = document.elementFromPoint(r.x + r.width * 0.7, r.y + r.height * 0.7); return !(x === e || e.contains(x)) || r.right > innerWidth || r.bottom > innerHeight || r.x < 0 || r.y < 0; })); assert.deepEqual(hit, [], '都在畫面裡、沒被蓋住');
})))); };
test('好讀好按：字至少 15px，按鈕至少 44 點，直的橫的都不出界', TIME, () => reads());
const find = async (page, id) => { await page.keyboard.press('Home'); await quiet(page); const on = () => page.evaluate(id => { const r = document.querySelector(`.story-clue[data-id="${id}"]`).getClientRects()[0], b = document.querySelector('.story-book-sheet').getBoundingClientRect(); return r.left >= b.left - 12 && r.right <= b.right + 12; }, id); while (!await on()) { await page.click('.story-corner-next'); await quiet(page); } return at(page); };
const thinks = async overrides => {
  await run({ overrides, args: { kind: 'side' } }, async page => { await page.click('.story-book-think'); const c = await page.locator('.story-clue h4').first().boundingBox(); await page.mouse.move(80, c.y + 10); await page.mouse.down(); await page.mouse.move(260, c.y + 10, { steps: 4 }); await page.mouse.up(); assert.deepEqual(await page.evaluate(() => w.book.state().picks), [], '滑過去不算挑'); await page.mouse.click(80, c.y + 10); assert.deepEqual(await page.evaluate(() => w.book.state().picks), ['C801'], '點才算'); });
  await run({ overrides }, async page => {
    await page.click('.story-book-think'); const p = await find(page, 'C003'); await page.click('.story-clue[data-id="C003"] h4'); assert.notEqual(await find(page, 'C001'), p); await page.click('.story-clue[data-id="C001"] h4'); assert.deepEqual(await page.evaluate(() => w.book.state().picks), ['C003', 'C001'], '可以跨頁挑'); await page.keyboard.press('Home'); await quiet(page);
    await page.click('.story-photo'); assert.equal(await page.locator('.story-show').count(), 0, '挑的時候點圖不放大'); await page.click('.story-book-go'); await page.waitForSelector('.story-found-key'); await page.keyboard.press('ArrowRight'); assert.equal(await at(page), 1); await page.click('.story-found-key'); await page.waitForFunction(() => document.querySelector('[data-fresh]')); assert.ok((await seen(page)).names.includes('磁鐵路過廚房'), '翻到新的那一頁');
  });
};
test('放在一起想：跨頁挑、滑動不誤選；想通了翻到新的那一頁', TIME, () => thinks());
test('沒有章名寫第幾章；支線、更早的幾頁、翻不開再試；鍵盤走到別頁會跟著翻', TIME, async () => {
  await run({}, async page => {
    await page.click('.story-chapter >> text=第 2 章'); await page.waitForFunction(() => document.querySelector('.story-title h3')?.textContent === '第 2 章'); await page.click('.story-book-tab[data-kind="side"]'); await page.waitForSelector('text=今天的湯'); assert.equal(await page.isVisible('.story-book-chapters'), false); assert.deepEqual((await seen(page)).cut, []);
    await page.evaluate(() => { w.fail = true; }); await page.click('.story-book-tab[data-kind="main"]'); await page.waitForSelector('text=再打開一次'); await page.evaluate(() => { w.fail = false; }); await page.click('text=再打開一次'); await page.waitForFunction(() => document.querySelector('.story-title h3')?.textContent === '第 2 章');
  });
  await run({}, async page => { await page.focus('.story-play'); for (let i = 0; i < 8 && !await page.evaluate(() => document.activeElement.classList.contains('story-more')); i++) await page.keyboard.press('Tab'); assert.ok((await seen(page)).names.includes('更早的幾頁'), '跟著焦點翻過去'); assert.equal(await page.evaluate(() => document.querySelector('.story-book-sheet').scrollLeft), 0); await page.keyboard.press('Enter'); await page.waitForSelector('text=一對老朋友'); assert.ok(await at(page) > 1, '接在後面，不跳回第一頁'); });
});
test('翻頁的檔載不到：退回一長頁，照樣讀得到、圖照樣在', TIME, async () => {
  const j = await openJournal(browser, { overrides: { 'odin-story-pages.mjs': 'throw new Error("no")' }, start: false }); await j.page.click('#was'); await j.page.waitForSelector('.story-book[data-flat] .story-clue'); await j.page.waitForFunction(() => document.querySelector('.story-photo img').naturalWidth > 0); assert.ok(await j.page.evaluate(() => { const s = document.querySelector('.story-book-sheet'); return s.scrollHeight > s.clientHeight && getComputedStyle(s).overflowY === 'auto'; })); await j.page.click('.story-book-back'); await j.close();
});
// 圖融在紙上：亮處透明、四邊不直也不重複、只收薄薄一圈；人物整張留著，只收最下面被切斷的一條；頁面上沒有底、框、CSS 混色
const melts = async overrides => {
  await run({ overrides }, async page => {
    const r = await page.evaluate(async () => {
      const { wash, trim } = await import('/odin-story-ink.mjs'), W = 200, H = 300, out = {}, make = f => { const p = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) p.set(f(x, y), (y * W + x) * 4); return p; }, a = (p, x, y) => p[(y * W + x) * 4 + 3];
      const cuts = [1, 2, 3, 4].map(seed => { const p = make((x, y) => y > 140 && y < 160 ? [240, 236, 225, 255] : [70, 90, 110, 255]); wash(p, W, H, 1, seed); out.paper = Math.max(out.paper ?? 0, a(p, 100, 150)); out.corner = Math.max(out.corner ?? 0, a(p, 0, 0), a(p, W - 1, 0), a(p, 0, H - 1), a(p, W - 1, H - 1)); out.middle = Math.min(out.middle ?? 255, a(p, 100, 60)); return Array.from({ length: 160 }, (_, i) => { let y = 0; while (y < 100 && a(p, 20 + i, y) < 90) y++; return y; }); });
      out.straight = Math.min(...cuts.map(c => Math.max(...c) - Math.min(...c))); out.deepest = Math.max(...cuts.flat()); out.alike = Math.max(...cuts.flatMap((c, i) => cuts.slice(i + 1).map(d => c.filter((v, n) => v === d[n]).length / c.length)));
      const body = (x, y) => (x > 30 && y > 8 && (y > 60 || Math.abs(x - 100) < 30) ? [120, 90, 70, 255] : [0, 0, 0, 0]), src = make(body), p = make(body); trim(p, W, H, 1, 5); out.bottom = Math.max(...Array.from({ length: W }, (_, x) => a(p, x, H - 1))); let lost = 0; for (let y = 0; y < Math.floor(H * 0.93); y++) for (let x = 0; x < W - 5; x++) lost += a(p, x, y) !== a(src, x, y); out.lost = lost; return out;
    });
    assert.ok(r.paper <= 8, `紙的地方是透明的（${r.paper}）`); assert.equal(r.corner, 0); assert.ok(r.middle > 120, '中間看得清楚'); assert.ok(r.straight >= 3, `邊不是直的（${r.straight}）`); assert.ok(r.deepest <= 16, `只收一圈（${r.deepest}）`); assert.ok(r.alike < 0.5, `四張的邊不一樣（${r.alike}）`); assert.ok(r.bottom < 60, '人像最下面淡掉'); assert.equal(r.lost, 0, '人像其他地方一點都沒少');
    await page.waitForFunction(() => document.querySelector('.story-photo canvas').dataset.done && document.querySelector('.story-face canvas').dataset.done);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.story-scene, .story-photo, .story-play, .story-face, .story-face-art, .story-ink, .story-say')].flatMap(e => { const s = getComputedStyle(e); return [s.backgroundImage, s.maskImage, s.filter, s.boxShadow, s.borderImageSource].filter(v => v !== 'none').concat(s.backgroundColor === 'rgba(0, 0, 0, 0)' ? [] : ['底色'], s.mixBlendMode === 'normal' ? [] : ['混色'], parseFloat(s.borderTopWidth) ? ['框'] : []); })), [], '沒有底、沒有框、沒有 CSS 混色');
    assert.deepEqual(await page.evaluate(() => { const c = document.querySelector('.story-face canvas').getBoundingClientRect(), b = document.querySelector('.story-face-art').getBoundingClientRect(); return [Math.abs(c.width - b.width) < 1, Math.abs(b.width / b.height - 0.9) < 0.02]; }), [true, true], '人像的框就是原圖的比例：之後疊小圖塊用百分比'); assert.equal(await page.evaluate(() => { const e = document.querySelector('.story-face'); return e.offsetWidth - e.offsetHeight; }), 0, '外框不跟著圖變：圖載到時版面不動');
  });
  await run({ overrides }, async page => assert.deepEqual(await page.evaluate(async () => { // 走路小圖：一格一格放大，不糊、不加底
    const { loadArt, dropArt } = await import('/odin-story-ink.mjs'), src = document.createElement('canvas'); src.width = 40; src.height = 80; const s = src.getContext('2d'); s.fillStyle = '#c03020'; s.fillRect(10, 10, 20, 70); const box = document.createElement('span'), img = document.createElement('img'), c = document.createElement('canvas'); box.style.cssText = 'position:absolute;display:block;height:104px'; c.className = 'story-ink'; c.dataset.as = 'face'; img.dataset.src = src.toDataURL(); box.append(img, c); document.querySelector('.story-book').append(box);
    loadArt(img); while (!c.dataset.done) await new Promise(ok => { setTimeout(ok, 5); }); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, colors = new Set(); for (let i = 0; i < d.length; i += 4) colors.add(d[i + 3]); const size = [c.width, c.height]; dropArt(img); return [size, [...colors].toSorted((a, b) => a - b), c.width, img.getAttribute('src')];
  }), [[52, 104], [0, 255], 0, null]));
  const books = structuredClone(BOOKS); books[1].films[0].art = { as: 'photo', box: [0, 0, 960, 540] }; books[1].films[1].art = { as: 'photo' };
  await run({ overrides, books, art: ART }, async page => { await page.waitForFunction(() => document.querySelector('.story-photo canvas').dataset.done); assert.deepEqual(await page.evaluate(() => { const c = document.querySelector('.story-photo canvas'), g = c.getContext('2d'), a = (x, y) => g.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data[3]; return [[...document.querySelectorAll('.story-scene')].map(e => e.dataset.as), a(0.5, 0.5) > 240, a(0, 0.5) < 60]; }), [['photo', 'drawn'], true, true], '貼照片有相紙；不連著貼兩張'); });
};
test('圖融在紙上：沒有底和框，邊不直不重複，人像只收最下面一條；貼照片不連兩張', TIME, () => melts());
test('畫圖那支載不到：圖照樣看得到，疊在紙上不出現白底', TIME, () => run({ overrides: { 'odin-story-ink.mjs': 'throw new Error("no")' }, start: false }, async page => {
  await page.click('#was'); await page.waitForSelector('.story-book[data-plain] .story-clue'); await page.waitForFunction(() => document.querySelector('.story-photo img')?.naturalWidth > 0); assert.deepEqual(await page.evaluate(() => { const s = getComputedStyle(document.querySelector('.story-photo img')); return [s.opacity, s.mixBlendMode, getComputedStyle(document.querySelector('.story-photo')).backgroundColor]; }), ['1', 'multiply', 'rgba(0, 0, 0, 0)']);
}));
// 直式一頁放得下一張圖、一條線索、一個人；放不下就換頁，一樣都不少
const fits = async overrides => {
  const one = structuredClone(BOOKS); one[1].films = [{ id: 'F00', poster: '/art/s1.svg', art: { as: 'drawn', box: [0, 0, 900, 540] } }]; one[1].more = false; delete one[1].daysLeft; one[1].clues = [{ id: 'C1', name: '假線索', page: '字'.repeat(34), from: '阿湯', hint: '字'.repeat(19), who: { key: '9001', name: '阿湯', said: { text: '字'.repeat(58) } } }];
  await run({ overrides, books: one }, async page => { await page.waitForSelector('.story-face'); const s = await seen(page); assert.deepEqual(s, { names: ['測試章', '/art/s1.svg', '假線索'].map((n, i) => (i ? n : BOOKS[1].name)).toSpliced(1, 0, ...s.names.filter(n => n.includes('（想通了）'))), cut: [] }); assert.ok(await page.evaluate(() => { const b = document.querySelector('.story-book-sheet').getBoundingClientRect(), f = document.querySelector('.story-face').getBoundingClientRect(); return f.bottom <= b.bottom && f.left < b.right && f.height >= 104 && document.querySelector('.story-photo').clientHeight >= 100; })); });
  const many = structuredClone(BOOKS); many[1].clues = Array.from({ length: 5 }, (_, i) => ({ ...one[1].clues[0], id: `C1${i}`, name: `假線索${i}`, film: i === 1 ? 'F01' : undefined }));
  await Promise.all([UP, SIDE, { width: 375, height: 667 }].map(view => run({ overrides, books: many, view }, async page => { await page.waitForSelector('.story-face'); const all = shown(await through(page)); assert.deepEqual(many[1].clues.map(c => c.name).filter(n => !all.has(n)), [], '線索一條都不少'); })));
};
test('排頁：直式一頁放得下一張圖、一條線索、一個人；放不下換頁，線索一條都不少', TIME, () => fits());
// 再聽他說一次：按了才載那一句；再按一次停；換人、翻頁、關手札都停；沒有錄音的人沒有記號
const SAY = n => `/ro/audio/npc-fixed/${String(n).repeat(64)}.ogg`;
const voices = async overrides => {
  const books = structuredClone(BOOKS), [a, b, c] = books[1].clues; books[1].films = []; delete c.film; a.who.said.audioUrl = SAY(1); b.who = { ...c.who, said: { text: '第二位說的話。', audioUrl: SAY(2) } };
  await run({ overrides, books }, async (page, { gets }) => {
    await page.route('**/ro/audio/**', route => { gets.push(new URL(route.request().url()).pathname); return route.fulfill({ contentType: 'audio/ogg', body: 'x' }); });
    await page.evaluate(() => { w.on = new Set(); w.most = 0; window.Audio = class extends EventTarget { paused = true; ended = false; currentTime = 0; duration = 9; canPlayType() { return 'probably'; } removeAttribute() {} pause() { this.paused = true; w.on.delete(this); } async play() { if (String(this.src).includes('/story-book/')) return; /* 翻頁聲不算講話 */ this.paused = false; w.on.add(this); w.most = Math.max(w.most, w.on.size); w.heard = performance.now(); w.audio = this; this.dispatchEvent(new Event('playing')); } }; });
    const clips = () => gets.filter(p => p.includes('/ro/audio/')), on = n => page.waitForFunction(n => w.on.size === n, n), pressed = () => page.evaluate(() => [...document.querySelectorAll('.story-say')].map(e => e.getAttribute('aria-pressed'))), say = i => page.evaluate(i => document.querySelectorAll('.story-say')[i].click(), i);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.story-person')].map(e => e.querySelectorAll('.story-say').length)), [1, 1, 0], '沒有錄音的人沒有記號'); assert.deepEqual(clips(), [], '沒按：一句都不載');
    await page.evaluate(() => { w.t = performance.now(); }); await page.locator('.story-say').first().click(); await on(1); const ms = await page.evaluate(() => Math.round(w.heard - w.t)); console.log(`按下到出聲 ${ms} 毫秒`); assert.ok(ms < 1000); assert.deepEqual(clips(), [SAY(1)], '只載按的那一句'); assert.deepEqual(await pressed(), ['true', 'false']);
    await say(0); await on(0); assert.deepEqual(await pressed(), ['false', 'false'], '再按一次停'); await say(0); await on(1); await say(1); await page.waitForFunction(() => document.querySelectorAll('.story-say')[1].getAttribute('aria-pressed') === 'true' && w.on.size === 1); assert.deepEqual(await pressed(), ['false', 'true'], '換人：前一位停'); assert.equal(await page.evaluate(() => w.most), 1, '同時只有一個聲音');
    await page.evaluate(() => { w.audio.ended = true; w.on.clear(); w.audio.dispatchEvent(new Event('ended')); }); assert.deepEqual(await pressed(), ['false', 'false'], '講完就回到原來的記號'); await say(0); await on(1); await page.keyboard.press('ArrowRight'); await on(0); await quiet(page); assert.deepEqual(await pressed(), ['false', 'false'], '翻頁就停');
    const quietly = await page.evaluate(async () => { const { setAudioPrefs, openSound } = await import('/audio-prefs.mjs'); setAudioPrefs({ soundEnabled: false }); document.querySelectorAll('.story-say')[0].click(); const tip = document.querySelector('.story-book-said').textContent; openSound(); await new Promise(ok => { setTimeout(ok, 300); }); return [tip.includes('聲音關著'), w.on.size]; }); assert.deepEqual(quietly, [true, 0], '聲音關著時按：說一聲；之後打開聲音，不會自己唸起來');
    await say(0); await on(1); await page.click('.story-book-back'); await on(0); assert.deepEqual([...new Set(clips())], [SAY(1), SAY(2)]); assert.equal(clips().length, 2, '同一句只載一次');
  });
};
test('再聽他說一次：按了才載、同時只有一個聲音；翻頁、換人、關掉都停；沒有錄音就沒有記號', TIME, () => voices());
test('★故意改壞要紅', TIME, async () => {
  const swap = (file, from, to) => { const s = read(file); assert.equal(s.split(from).length, 2, `變異的錨點不是剛好一處：${from}`); return { [file]: s.replace(from, () => to) }; }, P = 'odin-story-pages.mjs', B = 'odin-story-book.mjs', R = 'odin-story-replay.mjs', I = 'odin-story-ink.mjs', C = 'odin-story.css';
  const bad = /** @type {[string, Record<string, string>, (o: any) => Promise<void>][]} */ ([
    ['沒在這頁的圖也先載', swap(P, 'if (at === now) loadImage(img); else if (Math.abs(at - now) > 1) dropImage(img);', 'loadImage(img);'), pictures], ['關掉不放圖', swap(P, "for (const img of body.querySelectorAll('img')) dropImage(img);", ''), pictures], ['封面每次都出來', swap(P, 'covered = true;', ''), dresses], ['橫式的圖跑到右頁', swap(C, 'grid-area: 1 / 1 / -1 / 2;', 'grid-area: 1 / 2 / -1 / 3;'), spreads],
    ['滑過去也算點', swap(P, 'swiped = true; by(', 'by('), thinks], ['紙往反方向翻', swap(C, 'transform-origin: 0 50%; backface-visibility', 'transform-origin: 100% 50%; backface-visibility'), flips], ['方向反了', swap(P, 'by(dx < 0 ? 1 : -1)', 'by(dx < 0 ? -1 : 1)'), turns], ['紙片會被切成兩半', swap(C, 'padding: 13px 0 15px; color: var(--ink); break-inside: avoid;', 'padding: 13px 0 15px; margin-right: -60px;'), turns],
    ['Esc 連手札一起關', swap(B, 'if (over) over(); else close();', 'close();'), replays], ['重看送進度', swap(R, "v.back.addEventListener('click', v.close);", "w.sent.push(['seen']); v.back.addEventListener('click', v.close);"), replays], ['不照秒數換句', swap(R, 'l.at <= t', 'l.at <= t + 1'), times], ['影片壞了就卡住', swap(R, "movie.addEventListener('error', picture);", '').constructor === Object ? { [R]: read(R).replace("movie.addEventListener('error', picture);", '').replace('.catch(picture)', '.catch(() => {})').replace('stuck: 6000', 'stuck: 60000') } : {}, movies], ['關掉重看，焦點沒回到播放鈕', swap(R, 'was?.focus?.({ preventScroll: true });', ''), replays],
    ['別人網站的圖也收', swap(B, "if (typeof src !== 'string' || !/^(?:\\/(?![/\\\\])|data:image\\/png;base64,)/.test(src)) return null;", ''), spoils], ['字太小', swap(C, '.story-clue-from { display: block; margin-top: 2px; color: var(--ink-soft); font-size: 15px; }', '.story-clue-from { font-size: 13px; }'), reads], ['按鈕太小', swap(C, 'flex: none; width: 44px; height: 74px;', 'flex: none; width: 30px; height: 74px;'), reads],
    ['過場一放就算看過', swap(B, 'watched.add(film.id);', "watched.add(film.id); void send('seen', { film: film.id });"), firsts], ['重走一按就送', swap(B, 'let sure = false;', 'let sure = true;'), firsts],
    ['邊切成直的', swap(I, 'if (d < reach + 9) {', 'if (false) {'), melts], ['人像淡掉太多', swap(I, 'band = ch * 0.07', 'band = ch * 0.25'), melts], ['人像加底', swap(C, '.story-face-art { position: relative;', '.story-face-art { background: #fff; position: relative;'), melts], ['連著貼兩張照片', swap(B, " && !pasted;", ';'), melts],
    ['翻頁不停', swap(P, 'if (n === now) return; turned();', 'if (n === now) return;'), voices], ['換人不停', swap(B, 'quiet(); if (mine || over) return;', 'if (mine) quiet(); if (mine || over) return;'), voices], ['打開聲音就自己唸', swap(B, 'if (!used) { run.stop();', 'if (!used) {'), voices], ['沒錄音也有記號', swap(B, "if (SPOKEN.test(w.said.audioUrl ?? ''))", 'if (true)'), voices], ['圖不縮，擠掉線索', swap(B, 'const AREAS = [26000, 17000]', 'const AREAS = [90000, 90000]'), fits],
    ['字沒到就先寫', swap(B, "page.dataset.serif = 'wait';", ''), letters], ['內容不等字', swap(B, 'if (mine === turn && open) await lettered(r);', ''), letters], ['晚到的字又換上', swap(B, "if (!ok) body.dataset.serif = 'own'; });", "if (!ok) setTimeout(() => { page.dataset.serif = 'web'; }, 500); });"), letters], ['引號沒收', swap('odin-story.css', 'text-indent: -0.5em', 'text-indent: 0'), letters], ['按鈕還是黑體', swap('odin-story.css', '.story-book button { font: inherit;', '.story-book button { font: 16px sans-serif;'), letters],
    ['想通了不翻過去', swap(B, 'for (const c of r.gained ?? []) news.add(c.id);', ''), thinks],
  ]);
  for (let i = 0; i < bad.length; i += 5) await Promise.all(bad.slice(i, i + 5).map(([why, files, check]) => assert.rejects(() => check(files), e => { assert.ok(e.name === 'AssertionError' || e.name === 'TimeoutError', `${why}：${e.message}`); return true; }, `沒抓到：${why}`)));
});
