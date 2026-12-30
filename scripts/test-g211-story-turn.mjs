// G8L-211 手札翻頁的手感：真瀏覽器、真的手札程式，故事是假的。時鐘可以一格一格走，量的是角度和位置，不看跑得多快。
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { ART, BOOKS, SIDE, UP, openJournal } from './lib/story-journal-page.mjs';
import { HALF } from '../ops/ro-stack/dashboard/odin-story-turn.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(DASH, f), 'utf8').replaceAll('\r\n', '\n'), TIME = { timeout: 90000 }, SOON = { polling: 50 };
let browser; before(async () => { browser = await chromium.launch(); }); after(async () => { await browser?.close(); });
// 手指用合成的事件，和時鐘一起走
const HAND = () => {
  const real = { now: performance.now.bind(performance), raf: requestAnimationFrame.bind(window), caf: cancelAnimationFrame.bind(window) }; let on = false, at = 0, id = 1e6, list = new Map(), stage = null;
  performance.now = () => (on ? at : real.now()); window.requestAnimationFrame = f => { if (!on) return real.raf(f); list.set(++id, f); return id; }; window.cancelAnimationFrame = n => { if (!list.delete(n)) real.caf(n); };
  const fire = (type, x, y, more) => (document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, x)), y)?.closest('.story-book-paper') ? document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, x)), y) : stage).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: 'touch', clientX: x, clientY: y, ...more }));
  window.hand = { hold() { on = true; at = real.now(); stage = document.querySelector('.story-book-paper'); }, step(n = 1, ms = 1000 / 60) { for (let i = 0; i < n; i++) { at += ms; const run = [...list.values()]; list = new Map(); for (const f of run) f(at); } return list.size; }, rest() { let n = 0; while (list.size && n < 400) { window.hand.step(); n++; } const gl = document.querySelector('.story-turn')?.getContext('webgl2'); if (gl && !gl.isContextLost()) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); /* 等顯示卡真的畫完：一口氣畫幾百格，下一題會等不到 */ return n; }, fire,
    drag(points, y = 420, ms = 1000 / 60) { fire('pointerdown', points[0], y); for (const x of points.slice(1)) { window.hand.step(1, ms); fire('pointermove', x, y); } window.hand.step(8); }, up(x, y = 420) { fire('pointerup', x, y); }, paper: () => window.w.book.pages().paper, page: () => Number(document.querySelector('.story-book-number').textContent) || 1 };
};
// 機器很忙時，瀏覽器偶爾好幾秒連一格都不給，手札還沒開就等不到；只有「開頁」這一步最多重來兩次，之後的都不重試
const start = (options, more = 2) => openJournal(browser, options).catch(e => { if (e.name !== 'TimeoutError' || !more) throw e; return start(options, more - 1); });
async function run(options, script) { const j = await start({ art: ART, paper: true, ...options }); try { await j.page.evaluate(HAND); await j.page.waitForFunction(() => document.querySelector('.story-turn') && w.book.pages().paper && !document.querySelector('.story-cover'), null, SOON); await j.page.waitForFunction(() => w.book.pages().paper.leaves.length === 0, null, SOON); await j.page.evaluate(() => hand.hold()); await script(j.page, j); assert.deepEqual(j.errors, []); } finally { await j.close(); } }
const path = (a, b, n = 24) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n), both = script => Promise.all([[UP, 330], [SIDE, 780]].map(([view, from]) => script(view, from)));

const follows = overrides => both((view, from) => run({ view, overrides }, async page => {
  const seen = await page.evaluate(([xs, y]) => { const out = []; hand.fire('pointerdown', xs[0], y); for (const x of xs.slice(1)) { hand.step(); hand.fire('pointermove', x, y); hand.step(); const p = w.book.pages().paper; out.push([x, p.leaves[0]?.under ?? null, p.leaves[0]?.lift ?? 0]); } return out; }, [[...path(from, from - 180), ...path(from - 180, from - 40)], view.height / 2]);
  for (const [x, under] of seen.filter(([x]) => x < from - 32)) assert.ok(Math.abs(x - under) < 3, `紙上按住的那一點在手指底下：手指 ${x}、紙 ${under}`); const lifts = seen.map(s => s[2]); assert.ok(lifts[20] > lifts[8] && lifts.at(-1) < lifts[22], '往回拉，紙跟著合起來');
  const drawn = await page.evaluate(() => { hand.step(30); const n = hand.paper().drawn; return [hand.step(30), hand.paper().drawn - n, hand.paper().raf]; }); assert.deepEqual(drawn, [0, 0, false], '手停住就一格都不畫');
}));
test('拖曳：按住的那一點一直在手指底下，來回都跟；手停住就不畫', TIME, () => follows());

// 找出剛好在門檻上下的位置，慢慢放手
const halves = overrides => both((view, from) => run({ view, overrides }, async page => {
  const need = HALF[view === SIDE ? 'two' : 'one'], y = view.height / 2, letGo = async (points, last) => page.evaluate(([points, y, last]) => { hand.drag(points, y); const p = hand.paper().leaves[0], angle = p.angle; hand.step(12); hand.up(last, y); hand.rest(); return [angle, hand.page(), hand.paper().leaves.length]; }, [points, y, last]);
  const angleAt = x => page.evaluate(([points, y]) => { hand.drag(points, y); const a = hand.paper().leaves[0].angle; for (const x of [...points].reverse()) { hand.step(); hand.fire('pointermove', x, y); } hand.step(8); hand.fire('pointercancel', points[0], y); hand.rest(); return a; }, [path(from, x), y]); let lo = from - 14, hi = 2; for (let n = 0; n < 9; n++) { const mid = (lo + hi) / 2; if (await angleAt(mid) >= need) hi = mid; else lo = mid; }
  assert.equal(await page.evaluate(() => hand.page()), 1); const below = await letGo(path(from, lo + 5), lo + 5); assert.ok(below[0] < need && below[0] > need - 14, `剛好不到：${below[0]}`); assert.deepEqual(below.slice(1), [1, 0], '不到門檻：合回去'); const back = await letGo([...path(from, hi - 14), ...path(hi - 14, from - 60)], from - 60); assert.deepEqual(back.slice(1), [1, 0], '過了又拉回來：合回去'); const above = await letGo(path(from, hi - 3), hi - 3); assert.ok(above[0] >= need - 0.5 && above[0] < need + 14, `剛好過：${above[0]}`); assert.deepEqual(above.slice(1), [2, 0], '過了門檻：翻過去');
}));
const backs = overrides => both((view, from) => run({ view, overrides }, async page => { await page.keyboard.press('End'); const seen = await page.evaluate(([w, y]) => { hand.rest(); const at = hand.page(), pull = to => { const n = 24, xs = Array.from({ length: n + 1 }, (_, i) => 60 + (to - 60) * i / n); hand.drag(xs, y); hand.step(8); hand.up(to, y); hand.rest(); return hand.page() - at; }; return [pull(60 + w * 0.2), pull(60 + w * 0.65)]; }, [view.width, view.height / 2]); assert.deepEqual(seen, [0, -1], '往回翻：拉一小段會合回去，拉過一半才翻'); }));
test('往回翻也一樣：拉一小段放手會合回去，過一半才翻', TIME, () => backs());

test('放手看角度：差一點就合回去，過一點就翻過去；過了又拉回來也合回去', TIME, () => halves());

const flicks = overrides => run({ overrides }, async page => {
  const flick = (points, ms) => page.evaluate(([points, ms]) => { hand.fire('pointerdown', points[0], 420); for (const x of points.slice(1)) { hand.step(1, ms); hand.fire('pointermove', x, 420); } hand.up(points.at(-1)); const early = hand.page(); hand.rest(); return [early, hand.page()]; }, [points, ms]);
  assert.equal((await flick(path(320, 250, 5), 12))[1], 2, '快快一甩就翻'); assert.equal((await flick(path(120, 190, 5), 12))[1], 1, '往右甩：翻回來'); assert.equal((await flick([...path(330, 90, 24), ...path(90, 160, 5)], 12))[1], 1, '拉過去了又往回甩：以最後的方向為準'); assert.equal((await flick(path(320, 290, 20), 30))[1], 1, '慢慢拉一點不算');
  assert.equal(await page.evaluate(() => { hand.fire('pointerdown', 300, 200); for (let y = 200; y < 420; y += 20) { hand.step(); hand.fire('pointermove', 296, y); } hand.up(296, 420); hand.rest(); return hand.page(); }), 1, '直的滑不翻');
});
test('快甩就翻、往回甩就合；慢拖和直的滑不算', TIME, () => flicks());

const smooth = overrides => run({ overrides }, async page => { const lifts = await page.evaluate(xs => { hand.drag(xs); const out = []; hand.step(); out.push(hand.paper().leaves[0].lift); hand.up(xs.at(-1)); out.push(hand.paper().leaves[0].lift); while (hand.paper().leaves.length && out.length < 80) { hand.step(); const l = hand.paper().leaves[0]; if (l) out.push(l.lift); } return out; }, path(330, 40)); const jumps = lifts.slice(1).map((v, i) => Math.abs(v - lifts[i])); assert.ok(Math.max(...jumps) < 0.09, `放手接著動，不跳：${Math.max(...jumps)}`); assert.ok(lifts.length > 10); });
test('放手的那一刻接著原來的角度走，不跳', TIME, () => smooth());

const ends = overrides => both((view, from) => run({ view, overrides }, async page => {
  const pull = points => page.evaluate(([points, y]) => { hand.drag(points, y); const l = hand.paper().leaves[0], angle = l?.angle ?? 0; hand.up(points.at(-1), y); hand.rest(); return [angle, hand.page(), hand.paper().leaves.length]; }, [points, view.height / 2]); const first = await pull(path(60, from)); assert.deepEqual(first.slice(1), [1, 0], '第一頁往回：合回去'); await page.keyboard.press('End'); const last = await page.evaluate(() => { hand.rest(); return hand.page(); }); assert.ok(last > 1); const end = await pull(path(from, 20)); assert.ok(end[0] > 3 && end[0] < 60, `最後一頁只掀得起一點：${end[0]}`); assert.deepEqual(end.slice(1), [last, 0]);
}));
test('第一頁往回、最後一頁往前：只掀一點點，合回去', TIME, () => ends());

const stops = overrides => run({ overrides }, async page => {
  for (const why of ['pointercancel', 'second', 'blur', 'lost']) { const r = await page.evaluate(why => { hand.drag([330, 320, 300, 280]); const held = hand.paper().leaves[0].held; if (why === 'second') hand.fire('pointerdown', 100, 500, { pointerId: 8, isPrimary: false }); else if (why === 'blur') dispatchEvent(new Event('blur')); else if (why === 'lost') document.querySelector('.story-book-paper').dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 7 })); else hand.fire(why, 280, 420); const after = hand.paper().leaves[0]?.held ?? false; for (const id of [7, 8]) hand.fire('pointerup', 280, 420, { pointerId: id }); hand.rest(); return [held, after, hand.page(), hand.paper().leaves.length, document.querySelector('.story-turn').hidden]; }, why); assert.deepEqual(r, [true, false, 1, 0, true], `${why} 當作放手`); }
  await page.evaluate(() => { hand.drag([330, 320, 300, 280]); }); await page.setViewportSize(SIDE); await page.waitForFunction(() => !hand.paper().leaves.length, null, SOON); assert.equal(await page.evaluate(() => hand.page()), 1, '轉橫：放手，留在原來那頁');
});
test('來電、第二根手指、手指離開、轉向：都當作放手，不卡住', TIME, () => stops());

const presses = overrides => run({ overrides }, async page => {
  const calls = await page.evaluate(() => { let n = 0; document.querySelector('.story-photo').addEventListener('click', () => { n++; }); const box = document.querySelector('.story-photo').getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2, at = () => document.elementFromPoint(x, y); hand.fire('pointerdown', x, y); hand.fire('pointermove', x - 4, y); hand.up(x - 4, y); at().click(); const tapped = n; document.querySelector('.story-show')?.remove(); hand.fire('pointerdown', x, y); for (const d of [10, 20, 30]) { hand.step(); hand.fire('pointermove', x - d, y); } hand.up(x - 30, y); const real = () => document.querySelector('.story-photo').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); real(); const dragged = n; hand.rest(); hand.drag([330, 320, 310, 330]); hand.up(330); hand.rest(); document.querySelector('.story-photo').click(); return [tapped, dragged, n]; }); assert.deepEqual(calls, [1, 1, 2], '點照樣算；拖過的那一下不算點；拖完再用鍵盤按也算');
});
test('相片、按鈕照樣點得到；拖過的那一下不算點', TIME, () => presses());

const corners = overrides => run({ overrides }, async page => {
  const r = await page.evaluate(() => { const next = document.querySelector('.story-corner-next'), t0 = performance.now(); next.click(); const lift = []; for (let i = 0; i < 6; i++) { hand.step(); lift.push(hand.paper().leaves[0].angle); } let ms = 100 + hand.rest() * 1000 / 60; return { lift, ms, page: hand.page(), hidden: document.querySelector('.story-turn').hidden, textures: hand.paper().textures, t0 }; }); assert.ok(r.lift.at(-1) > 6, `點下去 100 毫秒內紙就動了：${r.lift}`); assert.ok(r.ms > 450 && r.ms < 850, `一張 ${r.ms} 毫秒`); assert.deepEqual([r.page, r.hidden, r.textures <= 3], [2, true, true], '翻完畫布收起來');
  const chain = await page.evaluate(() => { hand.up(0); const next = document.querySelector('.story-corner-prev'); next.click(); hand.step(5); const l = hand.paper().leaves.length; document.querySelector('.story-corner-next').click(); hand.rest(); return [l, hand.page()]; }); assert.deepEqual(chain, [1, 2], '翻到一半按反方向：同一張紙翻回來'); const kept = await page.evaluate(() => { for (let i = 0; i < 9; i++) { document.querySelector('.story-corner-next').click(); hand.rest(); } return [hand.page(), hand.paper().textures]; }); assert.ok(kept[0] >= 3 && kept[1] <= 2, `翻到底，只留這一頁和前一頁的貼圖：${kept}`);
});
test('點書角：100 毫秒內就動、翻完不留東西；翻到一半按反方向就翻回來', TIME, () => corners());

// 停著時先印好、紙在動時不算圖：按下去那一刻不用再印字；字變了就重印；翻的時候沒有一張圖在算，落下才算
const ready = overrides => run({ overrides }, async page => {
  await page.evaluate(() => { window.count = { fillText: 0, putImageData: 0 }; for (const k of Object.keys(count)) { const was = CanvasRenderingContext2D.prototype[k]; CanvasRenderingContext2D.prototype[k] = function (...a) { count[k]++; return was.apply(this, a); }; } document.querySelector('.story-corner-next').click(); hand.rest(); });
  const inked = () => page.waitForFunction(() => { const on = [...document.querySelectorAll('.story-ink')].filter(c => { const r = c.parentNode.getBoundingClientRect(); return r.left > -innerWidth && r.right < 2 * innerWidth; }); return on.length && on.every(c => c.dataset.done); }, null, SOON), printed = n => page.waitForFunction(n => hand.paper().textures === n, n, SOON);
  await inked(); await printed(2); await page.waitForTimeout(500); assert.deepEqual(await page.evaluate(() => { count.fillText = 0; document.querySelector('.story-corner-prev').click(); const n = count.fillText; hand.step(3); return [n, hand.paper().leaves.length]; }), [0, 1], '前一頁、這一頁都先印好了：按下去不用再印'); await page.evaluate(() => { hand.rest(); });
  assert.equal(await page.evaluate(async () => { document.querySelector('.story-book-said').textContent = '換了一句'; await null; return hand.paper().textures; }), 0, '畫面上的字變了：印好的丟掉'); await page.waitForFunction(() => hand.paper().textures > 0, null, SOON);
  const calm = await page.evaluate(async () => { for (const c of document.querySelectorAll('.story-ink')) delete c.dataset.done; count.putImageData = 0; document.querySelector('.story-corner-next').click(); hand.step(4); await new Promise(ok => { setTimeout(ok, 700); }); const n = count.putImageData; hand.rest(); return n; }); assert.equal(calm, 0, '紙在動：一張圖都不算'); await inked(); assert.ok(await page.evaluate(() => count.putImageData) > 0, '落下之後才算');
});
test('停著時先印好前後頁；字變了重印；紙在動的時候不算圖', TIME, () => ready());

const ME = { id: 1, name: '月下旅人' }, INTRO = (() => { const b = structuredClone(BOOKS); b[1].preface = ['從前有一支湯匙，它不想再彎了。', '後來的事，你翻下去就知道。']; b[1].prefaceBy = '假主筆'; b[1].since = Date.UTC(2026, 11, 30, 17); return b; })();
const jumps = overrides => both(view => run({ view, overrides, me: ME }, async page => {
  // 頁碼、書籤帶都翻回目錄；目錄上點哪裡就真的翻到哪裡
  const toc = () => page.evaluate(() => { const r = document.querySelector('.story-toc').getClientRects()[0], b = document.querySelector('.story-book-sheet').getBoundingClientRect(); return r.left >= b.left - 2 && r.right <= b.right + 2; });
  await page.evaluate(() => { document.querySelector('.story-book-number').click(); hand.rest(); }); assert.equal(await toc(), true, '點頁碼回目錄'); await page.evaluate(() => { document.querySelector('.story-toc-chapter').click(); hand.rest(); }); assert.deepEqual([await toc(), await page.evaluate(() => hand.page())], [false, 1], '點那一章：翻到章名那一頁'); await page.evaluate(() => { document.querySelector('.story-book-ribbon').click(); hand.rest(); }); assert.equal(await toc(), true, '點書籤帶回目錄');
  const rows = await page.evaluate(() => [...document.querySelectorAll('.story-toc-row')].map(b => b.textContent)); assert.equal(rows.length, 2); assert.ok(rows[0].startsWith('第一章湯匙彎掉的早上') && rows[0].endsWith('1')); assert.equal(rows[1], '第二章', '還沒拿到章名的只寫第幾章'); assert.equal(await page.textContent('.story-toc-more'), '後續準備中'); assert.equal(await page.isVisible('.story-toc-pages'), false, '先收著');
  await page.evaluate(() => { document.querySelector('.story-toc-open').click(); }); await page.waitForTimeout(100); assert.equal(await toc(), true, '展開還在目錄'); const opened = await page.evaluate(() => [...document.querySelectorAll('.story-toc-page')].map(b => [b.querySelector('b').textContent, Number(b.querySelector('.story-toc-no').textContent), b.getBoundingClientRect().height >= 44])); assert.deepEqual(opened.map(o => o[0]), ['彎掉的湯匙', '告示牌的新字', '磁鐵路過廚房']); assert.ok(opened.every(o => o[1] >= 1 && o[2]));
  const r = await page.evaluate(() => { [...document.querySelectorAll('.story-toc-page')].at(-1).click(); const leaves = hand.paper().leaves.length, ms = hand.rest() * 1000 / 60; return [leaves, ms, hand.page()]; }); assert.ok(r[0] >= 1 && r[0] <= 4, `快速翻幾張：${r[0]}`); assert.ok(r[1] <= 1000, `跳很多頁也不到一秒：${r[1]}`); assert.equal(r[2], opened.at(-1)[1], '頁碼和目錄上寫的一樣');
  await page.evaluate(() => { document.querySelector('.story-book-number').click(); hand.rest(); document.querySelectorAll('.story-toc-row')[1].click(); }); await page.waitForFunction(() => document.querySelector('.story-title h3')?.textContent === '第 2 章', null, SOON); await page.evaluate(() => { document.querySelector('.story-book-foot').style.paddingBottom = '3px'; }); await page.waitForTimeout(150); /* 內容換好後版面又動了一點點：不准把正在翻的紙砍掉 */ const turn = await page.evaluate(() => { const n = hand.paper().leaves.length, ms = hand.rest() * 1000 / 60; return [n, ms, hand.page()]; }); assert.equal(turn[0], 3, '換章：翻過幾張'); assert.ok(turn[1] <= 960); assert.equal(turn[2], 1);
  await page.evaluate(() => document.querySelector('.story-book-ribbon').click()); await page.waitForSelector('.story-toc', { state: 'attached' }); await page.evaluate(() => { hand.rest(); }); assert.equal(await toc(), true, '在別章也翻得回目錄');
}));
test('跳頁：頁碼和書籤帶回目錄，目錄點哪章哪頁就翻到哪；只翻幾張、不拖時間；沒看過的章不說名字', TIME, () => jumps());

const falls = overrides => Promise.all([
  run({ overrides }, async page => { await page.evaluate(() => { hand.drag([330, 300, 260]); document.querySelector('.story-turn').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); }); await page.waitForFunction(() => !w.book.pages().paper, null, SOON); assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.story-turn').length, hand.page()]), [0, 1], '資源被收回：回到原來那頁'); await page.evaluate(() => { document.querySelector('.story-corner-next').click(); }); assert.equal(await page.evaluate(() => hand.page()), 2, '用簡單的翻法照樣翻'); }),
  run({ overrides }, async page => { const gl = await page.evaluateHandle(() => document.querySelector('.story-turn').getContext('webgl2')); await page.evaluate(() => { document.querySelector('.story-corner-next').click(); hand.step(4); document.querySelector('.story-book-back').click(); }); assert.deepEqual(await page.evaluate(gl => [gl.isContextLost(), document.querySelectorAll('.story-turn, .story-book').length, hand.step(5)], gl), [true, 0, 0], '關掉手札：顯示卡資源放掉、不再畫'); }),
]);
test('顯示卡資源被收回就退回簡單翻法；關掉手札全部放掉', TIME, () => falls());

// 兩張畫面差多少：深色的點裡，附近一點之內都找不到同樣深淺的有幾成。瀏覽器把整行字對齊到點的方向（往上或往下一點）各家不同，差一點點不算
const apart = (page, a, b) => page.evaluate(async ([a, b]) => { const px = async s => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [g.getImageData(0, 0, c.width, c.height).data, c.width]; }; const [p, W] = await px(a), [q] = await px(b), sum = (d, i) => d[i] + d[i + 1] + d[i + 2]; let far = 0, ink = 0; for (let i = 0; i < p.length; i += 4) { const l = sum(p, i); if (l < 360) ink++; if ([0, -4 * W, 4 * W].every(o => !(Math.abs(l - sum(q, i + o)) <= 210))) far++; } return [far, ink]; }, [a.toString('base64'), b.toString('base64')]);
// 貼圖和真的那一頁：剛開始翻（紙還平的）和靜止時一格對一格比
const same = overrides => both((view, from) => run({ view, overrides, scale: 2 }, async page => {
  const still = await page.screenshot(), y = view.height / 2; await page.evaluate(([x, y]) => { hand.fire('pointerdown', x, y); hand.step(); hand.fire('pointermove', x - 9, y); hand.fire('pointermove', x, y); hand.step(); }, [from, y]); assert.equal(await page.isVisible('.story-turn'), true); const flat = await page.screenshot(); if (process.env.SHOTS) { writeFileSync(join(process.env.SHOTS, `same-${view.width}-a.png`), still); writeFileSync(join(process.env.SHOTS, `same-${view.width}-b.png`), flat); }
  const [far, ink] = await apart(page, still, flat); assert.ok(ink > 2000); assert.ok(far / ink < 0.05, `字和圖都在原來的位置：差很多的點 ${far}／深色的點 ${ink}`);
}));
test('翻頁的貼圖和真的那一頁對得上：開始翻的時候字不跳', TIME, () => same());

// 扉頁、序、目錄也一樣：印出來的和真的那一頁對得上（插畫一起印）
const fronts = (overrides, which = [0, 1, 2]) => Promise.all(which.map(n => run({ overrides, scale: 2, me: { ...ME, id: 2 }, books: INTRO, art: { ...ART, 'frontis-1': '/art/piece1.svg' } }, async page => {
    await page.evaluate(n => { for (let i = 0; i < 3 - n; i++) { document.querySelector('.story-corner-prev').click(); hand.rest(); } if (n === 2) { document.querySelector('.story-toc-open').click(); } }, n); await page.evaluate(() => { document.activeElement?.blur(); }); await page.waitForTimeout(400); const still = await page.screenshot(); await page.evaluate(() => { hand.fire('pointerdown', 330, 600); hand.step(); hand.fire('pointermove', 321, 600); hand.fire('pointermove', 330, 600); hand.step(); }); assert.equal(await page.isVisible('.story-turn'), true); const flat = await page.screenshot(); if (process.env.SHOTS) { writeFileSync(join(process.env.SHOTS, `front-${n}-a.png`), still); writeFileSync(join(process.env.SHOTS, `front-${n}-b.png`), flat); } const [far, ink] = await apart(page, still, flat); assert.ok(ink > 1500, `有東西可以比：${ink}`); assert.ok(far < 300, `第 ${n + 1} 張：差很多的點 ${far}／深色的點 ${ink}`);
  })));
test('扉頁、序、目錄的貼圖也對得上', TIME, () => fronts());
// 第一次翻開：封面後面就是扉頁，不多翻一張；以後打開：封面、扉頁那一張，落在上次看的地方
const opens = overrides => Promise.all([[false, 1], [true, 2]].map(async ([seen, want]) => { const j = await start({ art: ART, paper: true, start: false, me: ME, seen, books: INTRO, overrides }); try {
  const { page } = j; await page.evaluate(HAND); await page.evaluate(() => { new MutationObserver((_, me) => { if (document.querySelector('.story-turn')?.dataset.cover) { me.disconnect(); hand.hold(); } }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-cover'] }); document.querySelector('#was').click(); }); await page.waitForFunction(() => document.querySelector('.story-turn')?.dataset.cover, null, SOON);
  const r = await page.evaluate(() => { hand.step(12); const n = hand.paper().leaves.length; hand.rest(); return [n, document.querySelector('.story-book').dataset.front ?? '', document.querySelector('.story-turn').hidden]; }); assert.deepEqual(r, [want, seen ? '' : 'fly', true]); assert.deepEqual(j.errors, []);
} finally { await j.close(); } }));
test('第一次翻開停在扉頁，之後打開回到上次那一頁', TIME, () => opens());

// 封面翻到一半，內容才送到；翻頁聲
const covers = overrides => (async () => { const j = await start({ art: ART, paper: true, start: false, overrides }); try {
  const { page } = j; await page.evaluate(HAND); await page.evaluate(() => { const book = w.books; w.books = { ...book, 1: new Promise(ok => { window.reply = () => ok(book[1]); }) }; window.played = []; HTMLMediaElement.prototype.play = function () { window.played.push([this.src.split('/').at(-1), this.playbackRate, this.muted]); return Promise.resolve(); }; new MutationObserver((_, me) => { if (document.querySelector('.story-turn')?.dataset.cover) { me.disconnect(); hand.hold(); } }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-cover'] }); document.querySelector('#was').click(); });
  await page.waitForFunction(() => document.querySelector('.story-turn')?.dataset.cover, null, SOON); const during = await page.evaluate(async () => { hand.step(12); const look = () => [hand.paper().leaves.length, hand.paper().leaves[0]?.lift > 0.01], a = look(); window.reply(); for (let i = 0; i < 100 && !document.querySelector('.story-clue'); i++) await new Promise(ok => { setTimeout(ok, 20); }); hand.step(2); return [a, look()]; });
  assert.deepEqual(during, [[2, true], [2, true]], '內容送到，封面照樣翻完'); const end = await page.evaluate(() => { const ms = 14 * 1000 / 60 + hand.rest() * 1000 / 60; return [ms, document.querySelector('.story-turn').hidden, document.querySelectorAll('.story-cover').length, hand.page(), window.played.length]; }); assert.ok(end[0] > 700 && end[0] < 1500, `開封面 ${end[0]} 毫秒`); assert.deepEqual(end.slice(1), [true, 0, 1, 1], '翻完什麼都不留；響一聲'); assert.deepEqual(j.errors, []);
} finally { await j.close(); } })();
test('開封面：硬殼翻開、後面跟一張扉頁；翻到一半內容送到也不會斷', TIME, () => covers());

const sounds = overrides => run({ overrides }, async (page, j) => {
  const heard = await page.evaluate(() => { const out = []; HTMLMediaElement.prototype.play = function () { out.push([this.src.split('/').at(-1), this.playbackRate, this.volume]); return Promise.reject(new Error('blocked')); }; const tap = s => { document.querySelector(s).click(); hand.rest(); }; tap('.story-corner-next'); tap('.story-corner-prev'); tap('.story-corner-next'); const three = out.length; hand.drag([60, 90, 110]); hand.up(110); hand.rest(); const back = out.length; localStorage.setItem('ro-audio', JSON.stringify({ soundEnabled: false })); tap('.story-corner-prev'); return [three, back, out.length, new Set(out.map(o => o[0])).size, new Set(out.map(o => o[1])).size, Math.max(...out.map(o => o[2]))]; });
  assert.deepEqual(heard.slice(0, 5), [3, 3, 3, 2, 3], '翻一張響一聲、兩支輪流、快慢不同；合回去不響；關掉音效就不響'); assert.ok(heard[5] > 0.3 && heard[5] <= 0.6); assert.ok(j.gets.filter(g => g.endsWith('.wav')).every(g => g.startsWith('/ro/client/story-book/')));
});
test('翻頁聲：真錄音輪流放、跟著遊戲的音效開關；載不到也照樣翻', TIME, () => sounds());

test('★故意改壞要紅', { timeout: 400000 }, async () => {
  const swap = (file, from, to) => { const s = read(file); assert.equal(s.split(from).length, 2, `變異的錨點不是剛好一處：${from}`); return { [file]: s.replace(from, () => to) }; }, T = 'odin-story-turn.mjs', P = 'odin-story-print.mjs';
  const bad = [
    ['紙慢手指一截', swap(T, 'h.base + want)', 'h.base + want * 0.8)'), follows], ['手停住還一直畫', swap(T, 'return l.bend !== aim; }', 'return true; }'), follows], ['門檻太低', swap(T, 'two: 85, one: 72', 'two: 40, one: 30'), halves], ['放手一律翻過去', swap(T, 'Math.sign(flick) === way : h.over)', 'Math.sign(flick) === way : true)'), halves], ['不管最後往哪甩', swap(T, 'Math.sign(flick) === way', 'true'), flicks],
    ['放手就跳到底', swap(T, 'if (k < 1) { l.lift = clamp(', 'if (k < 0.2) { l.lift = clamp('), smooth], ['最後一頁也掀得起來', swap(T, "if (l.to === null) want = Math.sign(want) * 46 * (1 - Math.exp(-Math.abs(want) / 140));", ''), ends], ['第二根手指不放手', swap(T, 'if (drag || fingers.size > 1) { release(); drag = null; return; }', ''), stops], ['拖過也算點', swap(T, 'if (moved && event.detail) {', 'if (false) {'), presses],
    ['第二頁的字沒印', swap(P, "if (!r && !has(e, 'story-book-body') && cs.display !== 'contents') return;", 'if (!r) return;'), same2], ['字印歪', swap(P, 'g.fillText(ch, x, y)', 'g.fillText(ch, x + 3, y + 2)'), same], ['貼圖不放掉', swap(T, 'if (dirty || !(Math.abs(k - now()) <= 1))', 'if (false)'), corners], ['沒有先印好', swap(T, 'spare = win.setTimeout(prepare, ms)', 'spare = 0'), async o => { try { await ready(o); } catch (e) { assert.notEqual(e.name, 'TimeoutError', '等不到印好的那幾張'); throw e; } }], ['字變了還用舊的', swap(T, 'if (!real.length) return;', 'if (real) return;'), ready], ['紙在動還在算圖', swap('odin-story-pages.mjs', 'if (turner?.busy()) return; for', 'for'), ready], ['關掉不放顯示卡', swap('odin-story-paper.mjs', "gl.getExtension('WEBGL_lose_context')?.loseContext();", ''), falls],
    ['內容送到就把封面砍掉', swap(T, 'if (soft && loose && room.w === page.clientWidth && room.h === page.clientHeight) return;', ''), covers], ['換章時重排把紙砍掉', swap(T, 'change(); goal = now(); loose = true;', 'change(); goal = now();'), jumps], ['直式往回翻一碰就翻', swap(T, 'back: 132', 'back: 72'), backs], ['目錄點了沒翻到那一頁', swap('odin-story-pages.mjs', 'show: e => go(where(e))', 'show: e => go(where(e) + 1)'), jumps], ['展開就跳走', swap('odin-story-pages.mjs', 'keep === null ? (now >= was ? now - was + lead : now)', 'keep === null ? lead'), jumps], ['目錄的小圖沒印', swap(P, "if (has(e, 'story-toc-mark')) {", 'if (false) {'), o => fronts(o, [2])], ['藏書票的框沒印', swap(P, "if (has(e, 'story-plate')) {", 'if (false) {'), o => fronts(o, [0])], ['第一次翻開多翻一張', swap(T, 'if (!led || at > 0) {', 'if (true) {'), opens], ['關掉音效還響', swap('odin-story-pages.mjs', 'if (!all || !on()) return;', 'if (!all) return;'), sounds], ['每張都同一支', swap('odin-story-pages.mjs', 'all[n % all.length]', 'all[0]'), sounds],
  ];
  for (let i = 0; i < bad.length; i += 2) await Promise.all(bad.slice(i, i + 2).map(([why, files, check]) => assert.rejects(() => check(files), e => { assert.equal(e.name, 'AssertionError', `${why}：${e.message}`); return true; }, `沒抓到：${why}`)));
});
async function same2(overrides) { await run({ overrides, scale: 2 }, async page => { await page.evaluate(() => { document.querySelector('.story-corner-next').click(); hand.rest(); }); await page.waitForTimeout(150); const still = await page.screenshot(); await page.evaluate(() => { hand.fire('pointerdown', 330, 420); hand.step(); hand.fire('pointermove', 321, 420); hand.fire('pointermove', 330, 420); hand.step(); }); const flat = await page.screenshot(); if (process.env.SHOTS) { writeFileSync(join(process.env.SHOTS, 'same-2-a.png'), still); writeFileSync(join(process.env.SHOTS, 'same-2-b.png'), flat); } const [n, ink] = await apart(page, still, flat), far = n / ink; assert.ok(far < 0.05, `第二頁也對得上：${far}`); }); }
test('第二頁的貼圖也對得上', TIME, () => same2());
