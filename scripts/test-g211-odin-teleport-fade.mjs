// G8L-211 同圖瞬移（蒼蠅翅膀等）的黑畫面過場。原廠 MapRenderer.js:238-252 Background.remove(cb) → UI/Background.js:339-372 transition()：
// 黑幕 0.5 秒淡入、全黑時才回呼（重設位置）、0.5 秒淡出。眼的外殼 odin-rbl-env/Background.js 照做，只蓋眼的畫布區。
// 真 Chromium＋真外殼原始碼＋Playwright 手動時鐘（不 sleep）。每條規則有變異（改壞外殼原文）必須紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const ENV = join(import.meta.dirname, '../ops/ro-stack/dashboard/odin-rbl-env');
const SHELL = readFileSync(join(ENV, 'Background.js'), 'utf8').replaceAll('\r\n', '\n');
const STUB = readFileSync(join(ENV, '_stub.js'), 'utf8');
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const mutate = (from, to) => { assert.equal(SHELL.split(from).length, 2, `mutation anchor: ${from}`); return SHELL.replace(from, to); };
const PAGE = '<!doctype html><body style="margin:0"><div style="position:relative;width:400px;height:300px"><canvas id="c" style="position:absolute;left:10px;top:20px;width:200px;height:100px"></canvas></div>';

async function run(source, script) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 300 } });
  const page = await ctx.newPage();
  await page.route('http://t/**', route => {
    const u = route.request().url();
    if (u.endsWith('/Background.js')) return route.fulfill({ contentType: 'text/javascript', body: source });
    if (u.endsWith('/_stub.js')) return route.fulfill({ contentType: 'text/javascript', body: STUB });
    return route.fulfill({ contentType: 'text/html', body: PAGE });
  });
  await page.clock.install({ time: 0 });
  await page.goto('http://t/');
  await page.evaluate(async () => {
    const m = await import('http://t/Background.js');
    window.B = m.default;
    window.B.host = () => document.getElementById('c');
    window.log = [];
    window.veil = () => {
      const v = document.querySelector('.odin-eye-veil');
      return v ? { op: +v.style.opacity, parentIsBody: v.parentNode === document.body, left: v.style.left, w: v.style.width } : null;
    };
  });
  try { return await script(page); } finally { await ctx.close(); }
}
const tick = (page, ms) => page.clock.runFor(ms);
const veil = page => page.evaluate(() => window.veil());
const logOf = page => page.evaluate(() => window.log);
const near = (v, want, why, tol = 0.06) => assert.ok(v && Math.abs(v.op - want) < tol, `${why}: ${JSON.stringify(v)}`);

// 規則 1：約 500ms 淡入，回呼在全黑時才跑，之後約 500ms 淡出並拆掉遮罩；遮罩只在眼的畫布區。
const timeline = async page => {
  await page.evaluate(() => window.B.remove(() => { window.log.push({ at: performance.now(), op: window.veil()?.op }); }));
  await tick(page, 16);
  assert.deepEqual(await logOf(page), [], '淡入一開始還沒回呼');
  await tick(page, 234);
  near(await veil(page), 0.5, '250ms 半黑');
  assert.deepEqual(await logOf(page), [], '半黑時不得回呼');
  await tick(page, 300);
  const log = await logOf(page);
  assert.equal(log.length, 1, '全黑後回呼一次');
  assert.ok(log[0].op >= 0.99 && log[0].at >= 490 && log[0].at <= 620, `回呼時機/不透明度 ${JSON.stringify(log)}`);
  const v = await veil(page);
  assert.equal(v.parentIsBody, false);
  assert.equal(v.left, '10px');
  assert.equal(v.w, '200px');
  const now = await page.evaluate(() => performance.now());
  await tick(page, log[0].at + 250 - now);
  near(await veil(page), 0.5, '回呼後 250ms 淡出到半黑', 0.15);
  await tick(page, 400);
  assert.equal(await veil(page), null, '淡出完成後遮罩拆掉');
};
void test('同圖瞬移：黑幕 500ms 淡入、全黑回呼、500ms 淡出，只蓋眼的畫布', () => run(SHELL, timeline));

// 規則 2：連續瞬移——第一次的回呼丟掉（原廠 stop），第二次從目前黑度接著走，只回呼一次、遮罩收乾淨。
const twice = async page => {
  await page.evaluate(() => window.B.remove(() => window.log.push('a')));
  await tick(page, 250);
  await page.evaluate(() => window.B.remove(() => window.log.push('b')));
  await tick(page, 600);
  assert.deepEqual(await logOf(page), ['b'], '只有第二次回呼');
  await tick(page, 600);
  assert.equal(await veil(page), null);
};
void test('同圖瞬移：連續兩次只回呼最後一次並收乾淨', () => run(SHELL, twice));

// 規則 3：過場中關眼／換圖（cancel）——不再回呼（否則會重啟畫面迴圈），遮罩拆掉。
const closed = async page => {
  await page.evaluate(() => window.B.remove(() => window.log.push('late')));
  await tick(page, 250);
  await page.evaluate(() => window.B.cancel());
  assert.equal(await veil(page), null, 'cancel 後遮罩拆掉');
  await tick(page, 2000);
  assert.deepEqual(await logOf(page), [], 'cancel 後不得回呼');
  await page.evaluate(() => { window.B.remove(() => window.log.push('x')); window.B.setLoading(() => window.log.push('loading')); });
  await tick(page, 2000);
  assert.deepEqual(await logOf(page), ['loading'], '換圖中斷：只剩換圖回呼');
  assert.equal(await veil(page), null);
};
void test('同圖瞬移：過場中關眼或換圖，不回呼、不留遮罩', () => run(SHELL, closed));

void test('沒有眼的畫布時立刻回呼', () => run(SHELL, async page => {
  const n = await page.evaluate(() => { window.B.host = null; let k = 0; window.B.remove(() => k++); return k; });
  assert.equal(n, 1);
}));

// 變異：每個改壞外殼一處，對應的判定必須紅。
const BAD = {
  instant: [mutate("typeof requestAnimationFrame !== 'function' ||", 'true ||'), timeline],
  callbackEarly: [mutate('const mine = anim = fade(1, () => {\n      cb?.();', 'cb?.();\n    const mine = anim = fade(1, () => {'), timeline],
  noFadeOut: [mutate('anim = fade(0.01, () => { anim = null; drop(); });', 'anim = null; drop();'), timeline],
  shortFade: [mutate('const DURATION = 500;', 'const DURATION = 100;'), timeline],
  wholePage: [mutate('canvas.after(veil);', 'document.body.append(veil);'), timeline],
  cancelKeepsCallback: [mutate('cancel() { if (anim) anim.cancelled = true; anim = null; drop();', 'cancel() { anim = null; drop();'), closed],
  keepsFirstCallback: [mutate('    if (anim) anim.cancelled = true;\n', ''), twice],
};
for (const [name, [source, script]] of Object.entries(BAD)) {
  void test(`變異 ${name} 必須紅`, async () => {
    await assert.rejects(() => run(source, script), `${name} survived`);
  });
}
