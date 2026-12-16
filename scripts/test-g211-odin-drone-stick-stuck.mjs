// G8L-211 空拍機搖桿卡死（使用者 12/10：「搖桿自己固定在卡死前的方位 無法復原」）：放開事件沒到（或放開時丟例外）時，搖桿頭停在原位、
// 空拍機持續朝該方向飛，再碰搖桿也被當成「已有手指」而忽略。真 Chromium 390x844 觸控（CDP Input.dispatchTouchEvent），真的 odin-explore.mjs，
// 空拍機用記錄器接（pads：搖桿／升降送出了什麼）。兩條規則：1 任何放開／取消都歸零（含放開事件被吃掉）；2 卡住狀態下再按一次一定能接手。
// 期望值來自規則本身（放開後最後一筆向量是 (0,0)、搖桿熄、pointer 為 null；接手後推得動），不是程式內部數字。
// 原廠對照：Legacy Core/Mobile.js:271-273（touchend 看 event.touches.length === 0，不記手指 id）、:401（touchcancel 一併處理）；本案是 pointer events 要記 id，
// 所以用「每拍讀瀏覽器的 capture 還在不在」當同一個真相來源。變異：每條修法拿掉都要有場景變紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const EXPLORE = 'odin-explore.mjs', W = 390, H = 844;
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/game-glass.css"></head>
<body style="margin:0"><section class="window combat-window" id="win" style="position:relative;height:${H}px"></section></body></html>`;
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function run(overrides, script) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: true });
  const page = await ctx.newPage();
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (!path) return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: overrides[path] ?? read(path) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto('http://localhost/');
  await page.evaluate(async () => {
    const m = await import('/odin-explore.mjs');
    window.sent = []; window.pads = [];
    const pad = { stick: (x, y) => window.pads.push([x, y]), lift: v => window.pads.push(['lift', v]), home: () => {} };
    window.x = m.createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 'tok', storage: null, drone: () => pad,
      post: (cid, body) => { window.sent.push(body); return Promise.resolve({}); } });
    const w = document.getElementById('win'); w.classList.add('odin-eye-full'); w.dataset.odinEye = 'open';
    window.x.update({ allowed: true, dir: null, near: [] });
  });
  const cdp = await ctx.newCDPSession(page);
  [CX, CY] = await page.evaluate(() => { const r = document.querySelector('.odin-explore-zone').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  try { return await script(page, cdp); } finally { await ctx.close(); }
}
let CX = 0, CY = 0; // the ring's centre, read from the page before each scenario
const touch = (cdp, type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id })) });
const lastPad = page => page.evaluate(() => window.pads.at(-1));
const state = page => page.evaluate(() => ({ pointer: window.x.diagnostics().pointer, active: document.querySelector('.odin-explore-stick').classList.contains('is-active'), last: window.pads.at(-1) }));
const settled = (page, why) => page.waitForFunction(() => window.x.diagnostics().pointer === null && !document.querySelector('.odin-explore-stick').classList.contains('is-active')
  && JSON.stringify(window.pads.at(-1)) === '[0,0]', null, { timeout: 3000 }).catch(async () => assert.fail(`${why}: ${JSON.stringify(await state(page))}`));
// a real press, a push north, and the release; asserts the drone was pushed while held and is stopped after
async function pushAndRelease(page, cdp, why) {
  await touch(cdp, 'touchStart', [CX, CY, 1]); await touch(cdp, 'touchMove', [CX, CY - 40, 1]);
  await page.waitForFunction(() => window.pads.some(p => p[1] < -0.5), null, { timeout: 3000 }).catch(async () => assert.fail(`${why}: the press did not steer ${JSON.stringify(await state(page))}`));
  await touch(cdp, 'touchEnd');
  await settled(page, `${why}: after the release`);
}

// R1 the release never reaches the page (a system gesture, an overlay ate it): the finger is gone, so the stick lets go by itself.
const lostRelease = async (page, cdp) => {
  await page.evaluate(() => { for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) window.addEventListener(type, e => e.stopImmediatePropagation(), true); });
  await pushAndRelease(page, cdp, 'release events eaten');
};
// R2 a stuck owner (a finger whose up never came) does not stop the next press from taking the stick.
const retake = async (page, cdp) => {
  await page.evaluate(([x, y]) => { const zone = document.querySelector('.odin-explore-zone'); zone.setPointerCapture = () => {};
    zone.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 77, clientX: x, clientY: y })); delete zone.setPointerCapture; }, [CX + 30, CY]);
  assert.equal(await page.evaluate(() => window.x.diagnostics().pointer), 77, 'the ghost finger holds the stick');
  await pushAndRelease(page, cdp, 'press while a ghost holds the stick');
};
// R3 the browser refuses to capture a finger (InvalidStateError: it is gone already): that press owns nothing.
const refused = async (page, cdp) => {
  await page.evaluate(([x, y]) => document.querySelector('.odin-explore-zone').dispatchEvent(new PointerEvent('pointerdown',
    { bubbles: true, cancelable: true, pointerId: 78, clientX: x, clientY: y })), [CX + 30, CY]);
  assert.equal(await page.evaluate(() => window.x.diagnostics().pointer), null, 'an uncapturable press owns nothing');
  await pushAndRelease(page, cdp, 'press after a refused one');
};
// R4 letting go throws (releasePointerCapture on a finger that is gone): the stick still lets go.
const throwingRelease = async (page, cdp) => {
  await page.evaluate(() => { const zone = document.querySelector('.odin-explore-zone'); zone.hasPointerCapture = () => true; zone.releasePointerCapture = () => { throw new DOMException('gone', 'NotFoundError'); }; });
  await pushAndRelease(page, cdp, 'releasePointerCapture throws');
};
// R5 the browser cancels the touch (call, notification shade): everything is zero.
const cancelled = async (page, cdp) => {
  await touch(cdp, 'touchStart', [CX, CY, 1]); await touch(cdp, 'touchMove', [CX + 40, CY, 1]);
  await page.waitForFunction(() => window.pads.some(p => p[0] > 0.5));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await settled(page, 'touchcancel');
  await pushAndRelease(page, cdp, 'press after a cancel');
};
const SCENARIOS = { lostRelease, retake, refused, throwingRelease, cancelled };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`drone stick stuck ${name}`, { timeout: 60000 }, () => run({}, scenario));

const mutate = (from, to) => () => { const source = read(EXPLORE); assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return { [EXPLORE]: source.replace(from, () => to) }; };
const MUTANTS = {
  noLiveness: [mutate('capture.hasPointerCapture?.(pointer) === false) { release(); return; }', 'false) { release(); return; }'), lostRelease],
  firstFingerOwns: [mutate('    if (pointer !== null || press !== null) release();\n', '    if (pointer !== null || press !== null) return;\n'), retake], // R41 整合：錨點跟上 main #809 浮動搖桿（未成形的 press 也接手）
  captureThrowOwns: [mutate('catch { return; } // a finger', 'catch { /* kept */ } // a finger'), refused],
  ownerClearedLast: [mutate('    const id = pointer, el = capture, p = press;\n    pointer = null; captured = false; origin = null; press = null; tapper = null;\n    if (id !== null) {', '    const id = pointer, el = capture, p = press;\n    if (id !== null) {'), throwingRelease],
};
// ownerClearedLast: the owner is cleared after the throwing call, as before the fix
MUTANTS.ownerClearedLast = [() => {
  const source = read(EXPLORE), from = '    const id = pointer, el = capture, p = press;\n    pointer = null; captured = false; origin = null; press = null; tapper = null;\n    if (id !== null) { try { if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id); } catch { /* the finger is gone already */ } trace.end(); }'; // R41 整合：錨點跟上浮動搖桿（capture 元素）
  assert.equal(source.split(from).length, 2, 'mutation anchor: release');
  return { [EXPLORE]: source.replace(from, () => '    const id = pointer, el = capture, p = press;\n    if (id !== null && el.hasPointerCapture?.(id)) el.releasePointerCapture(id);\n    pointer = null; captured = false; origin = null; press = null; tapper = null;') };
}, throwingRelease];
for (const [name, [overrides, scenario]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 60000 }, async () => {
  await assert.rejects(run(overrides(), scenario), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
