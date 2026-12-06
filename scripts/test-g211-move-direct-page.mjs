// G8L-211 move direct W1 (g211-move-direct-plan PLAN A′ §3.3, §5.2 front end): every explore_move body carries n, the page's input counter,
// strictly increasing across the page (Native N1 drops an n not above the viewer token's last, PaNotifyNativeContract.md "MOVE direct"), and a
// 503 MOVE_HUB_BUSY (the hub write refused under backpressure) is sent again after the gap like a rate refusal, without a message to the player
// (PLAN §3.3 "relay 背壓 → 503", the page's existing resend branch). Real Chromium on the real source, Playwright's manual clock (no sleep).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const EXPLORE = 'odin-explore.mjs';
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;height:900px">
<section id="win" class="odin-eye-full" data-odin-eye="open" style="position:relative;height:400px"></section></body></html>`;
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function run(overrides, script) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (!path) return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: 'text/javascript', headers: { 'cache-control': 'no-store' }, body: overrides[path] ?? read(path) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await page.goto('http://localhost/');
  try { return await script(page); } finally { await ctx.close(); }
}
// Two stick instances on one page (the eye re-mounted): a transport that refuses the bodies listed in window.busy with MOVE_HUB_BUSY.
async function mount(page) {
  await page.evaluate(async () => {
    const m = await import('/odin-explore.mjs');
    Object.assign(window, { sent: [], notes: [], busy: new Set() });
    const make = () => m.createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 'tok', notify: code => window.notes.push(code),
      post: (cid, body) => { window.sent.push(body); return window.busy.has(window.sent.length) ? Promise.reject(Object.assign(Error('busy'), { status: 503, code: 'MOVE_HUB_BUSY' })) : Promise.resolve({}); } });
    window.make = () => { window.x?.destroy?.(); window.x = make(); window.x.update({ allowed: true, dir: null, near: [] }); };
    window.make();
  });
}
const moves = page => page.evaluate(() => window.sent.filter(s => s.action === 'explore_move').map(s => [s.n, s.dir ?? null]));
const tick = (page, ms) => page.clock.runFor(ms);

const counter = async page => {
  await mount(page);
  await page.keyboard.down('KeyD'); await tick(page, 200);
  await page.keyboard.up('KeyD'); await tick(page, 200);
  await page.evaluate(() => window.make()); // a new instance on the same page keeps counting
  await page.keyboard.down('KeyW'); await tick(page, 200);
  await page.keyboard.up('KeyW'); await tick(page, 200);
  assert.deepEqual(await moves(page), [[1, 6], [2, null], [3, 0], [4, null]], 'n goes up by one per body, release included, across instances');
};
const busyResend = async page => {
  await mount(page);
  await page.evaluate(() => window.busy.add(1));
  await page.keyboard.down('KeyD'); await tick(page, 0);
  assert.deepEqual(await moves(page), [[1, 6]]);
  await tick(page, 124);
  assert.deepEqual(await moves(page), [[1, 6]], 'the resend waits for the 125 ms gap');
  await tick(page, 1);
  assert.deepEqual(await moves(page), [[1, 6], [2, 6]], 'the refused direction is sent again with a new n');
  assert.deepEqual(await page.evaluate(() => window.notes), [], 'nothing is shown to the player');
  await page.keyboard.up('KeyD');
};
const SCENARIOS = { counter, busyResend };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`move direct page ${name}`, { timeout: 60000 }, () => run({}, scenario));

const mutate = (from, to) => { const source = read(EXPLORE); assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return { [EXPLORE]: source.replace(from, () => to) }; };
const MUTANTS = {
  noCounter: [mutate('    moveN += 1;\n', ''), counter],
  counterPerInstance: [mutate('let moveN = 0;\n', ''), counter, src => src.replace('  const keys = new Set();\n', '  const keys = new Set(); let moveN = 0;\n')],
  releaseWithoutN: [mutate("{ action: 'explore_move', n: moveN }", "{ action: 'explore_move' }"), counter],
  busyNotResent: [mutate('else if (code === HUB_BUSY) request(); ', ''), busyResend],
  busyIsRateCode: [mutate("HUB_BUSY = 'MOVE_HUB_BUSY'", "HUB_BUSY = 'EXPLORE_HUB_BUSY'"), busyResend],
};
for (const [name, [overrides, scenario, extra]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 60000 }, async () => {
  const changed = extra ? { [EXPLORE]: extra(overrides[EXPLORE]) } : overrides;
  await assert.rejects(run(changed, scenario), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
