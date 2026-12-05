// G8L-211 explore-sync (R78 joy3: an explore_enter the script never asked for): explore_enter leaves the page only when the player presses the enter
// card. Real Chromium, the real odin-explore.mjs and game-glass.css at the phone size R78 used (390x844, touch), CDP touch input as R78 sent it.
// The stick's ring (left 24..144) and the card (left 136..372) overlap by 8 px, so a drag that ends on the card is the path to rule out.
// Upstream has no enter card (rAthena warps on the portal's touch area, npc.cpp npc_touch_areanpc); the card is DESIGN §7's own: its one source
// is its click (odin-explore.mjs enter 'click').
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
export const MUTANTS = Object.freeze({
  'explore.enter-any-click': ["enter.addEventListener('click', () => {", "layer.addEventListener('click', () => {"],
  'explore.enter-on-pointerdown': ["enter.addEventListener('pointerdown', () => enter.classList.add('is-pressed'));",
    "zone.addEventListener('pointerdown', () => enter.click());"],
});
const mutant = process.env.G211_ENTER_MUTANT ? MUTANTS[process.env.G211_ENTER_MUTANT] : null;
if (process.env.G211_ENTER_MUTANT && !mutant) throw new Error(`unknown mutant ${process.env.G211_ENTER_MUTANT}`);
const serve = file => {
  const body = readFileSync(file);
  if (!mutant || file !== join(DASH, 'odin-explore.mjs')) return body;
  const text = body.toString('utf8');
  if (text.split(mutant[0]).length !== 2) throw new Error(`mutation anchor: ${mutant[0]}`);
  return text.replace(mutant[0], () => mutant[1]);
};
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/game-glass.css">
<body><section class="combat-window odin-eye-full" data-odin-eye="open" style="position:fixed;inset:0"><div id="log"></div></section><script type="module">
import { createOdinExplore } from '/odin-explore.mjs';
const posts = window.__posts = [];
const x = window.__x = createOdinExplore({ win: document.querySelector('.combat-window'), charId: () => 1, viewerToken: () => 't',
  post: (cid, body) => { posts.push(body); return Promise.resolve({}); } });
x.update({ allowed: true, near: [{ id: 7, dst: 'prt_in', d: 2 }] });
window.__ready = true;
</script>`;

let server, browser, base;
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = serve(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(ok => server ? server.close(ok) : ok()); });

async function open(touch) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: touch, hasTouch: touch });
  const page = await context.newPage();
  await page.goto(base);
  await page.waitForFunction(() => window.__ready, null, { timeout: 30000 });
  const box = await page.evaluate(() => {
    const s = document.querySelector('.odin-explore-stick').getBoundingClientRect(), e = document.querySelector('.odin-explore-enter').getBoundingClientRect();
    return { cx: s.x + s.width / 2, cy: s.y + s.height / 2, right: s.right, ex: e.x + e.width / 2, ey: e.y + e.height / 2, eleft: e.left };
  });
  const cdp = await context.newCDPSession(page);
  const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  const enters = () => page.evaluate(() => window.__posts.filter(p => p.action === 'explore_enter').map(p => p.warpId));
  return { context, page, box, finger, enters };
}

void test('browser: stick drags (R78 joy3 touches, onto the card, mouse) and Native moving the near list never send explore_enter; a tap on the card sends one',
  { timeout: 120000 }, async () => {
    const t = await open(true);
    try {
      const { page, box, finger, enters } = t;
      assert.ok(box.eleft < box.right, 'the card and the stick overlap at this size (the drag path is real)');
      for (const [dx, dy] of [[0, -50], [50, 0], [0, 50], [-50, 0]]) { // R78's four holds, as CDP touches
        await finger('touchStart', box.cx, box.cy); await finger('touchMove', box.cx + dx / 2, box.cy + dy / 2); await finger('touchMove', box.cx + dx, box.cy + dy);
        await page.waitForTimeout(300); await finger('touchEnd');
      }
      await finger('touchStart', box.cx, box.cy); await finger('touchMove', box.ex, box.ey); await page.waitForTimeout(200); await finger('touchEnd'); // onto the card
      await finger('touchStart', box.cx, box.cy); await finger('touchMove', box.cx, box.cy - 50); // held while Native's near list changes and the map loads
      for (let i = 0; i < 4; i++) await page.evaluate(i => window.__x.update({ allowed: true, near: i % 2 ? [] : [{ id: 7 + i, dst: 'prt_in', d: 1 }] }), i);
      await page.evaluate(() => { window.__x.mapLoading?.(true); window.__x.mapLoading?.(false); });
      await finger('touchEnd');
      await page.evaluate(() => window.__x.update({ allowed: true, near: [{ id: 7, dst: 'prt_in', d: 2 }] }));
      assert.deepEqual(await enters(), [], 'no explore_enter from the stick');
      assert.ok((await page.evaluate(() => window.__posts.length)) > 0, 'the stick did send its walks');
      await page.touchscreen.tap(box.ex, box.ey);
      assert.deepEqual(await enters(), [7], 'the card tap sends the nearest warp, once');
    } finally { await t.context.close(); }
    const m = await open(false);
    try {
      const { page, box, enters } = m;
      await page.mouse.move(box.cx, box.cy); await page.mouse.down(); await page.mouse.move(box.ex, box.ey, { steps: 5 }); await page.mouse.up();
      assert.deepEqual(await enters(), [], 'a mouse drag from the stick onto the card sends no explore_enter');
    } finally { await m.context.close(); }
  });
