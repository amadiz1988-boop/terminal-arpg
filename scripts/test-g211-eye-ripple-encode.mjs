#!/usr/bin/env node
// G8L-211 開奧丁之眼的震波（odin-eye-post.js postFrame）：位移圖和上一格一樣就不再轉成網址（toDataURL），畫面和每格都轉完全相同。
// 真 Chromium、真的 odin-eye-post.js、真的 SVG 濾鏡；時間由測試一格一格給（每秒 60 格，整段 1.6 秒 96 格），不看時鐘。
// 對照＝下面 ORACLE：改之前那段算式照抄，每格重算、每格轉。每格比濾鏡用的那張圖，再挑幾格截圖比畫面。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const SOURCE = readFileSync(new URL('../ops/ro-stack/dashboard/odin-eye-post.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const TIMEOUT = { timeout: 120000 }, FRAMES = 96;
const SHOTS = [1, 12, 30, 50, 70, 76, 80, 84, 88, 92, 94, 95]; // 後段（圖開始不變的地方）挑密一點
const LOW = '.panel{height:16px!important}.log{top:8px!important;height:8px!important}'; // 很扁的版面：有些格只有左右位移在變
const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#123}
.panel{position:absolute;left:0;top:0;width:390px;height:700px;background:repeating-linear-gradient(35deg,#e33 0 7px,#fe8 7px 13px,#28c 13px 22px)}
.log{position:absolute;left:12px;top:60px;width:366px;height:500px;background:repeating-linear-gradient(90deg,#0008 0 5px,#fff8 5px 9px)}.odin-eye-post{position:fixed;inset:0}</style>
<div class="panel"><div class="win"><div class="log"></div></div></div>`;
const ORACLE = `(p, k) => {
  const Rf = 950 * (1 - Math.pow(1 - k, 2.4)), w = 44 + 80 * k, lam = 28 + 30 * k, amp = 16 * Math.pow(1 - k, 1.3);
  const wave = (r) => { const x = r - Rf, env = Math.exp(-((x / w) ** 2)); return { d: amp * Math.sin((x / lam) * Math.PI) * env }; };
  const c = document.createElement('canvas'); c.width = p.map.width; c.height = p.map.height;
  const mg = c.getContext('2d'), mw = c.width, mh = c.height, data = mg.createImageData(mw, mh), px = data.data;
  for (let y = 0; y < mh; y++)
    for (let x = 0; x < mw; x++) {
      const dx = x * 4 - p.hx, dy = y * 4 - p.hy, r = Math.hypot(dx, dy) || 1, { d } = wave(r), i = (y * mw + x) * 4;
      px[i] = 128 - ((d * dx) / r / 48) * 255; px[i + 1] = 128 - ((d * dy) / r / 48) * 255; px[i + 2] = 128; px[i + 3] = 255;
    }
  mg.putImageData(data, 0, 0); return window.encode.call(c);
}`;

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

// always：每格都把對照那張重新塞給濾鏡（改之前的做法）；fail：第幾格的 toDataURL 丟錯
async function play(source, { shots = [], always = false, fail = -1, css = '' } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 700 } }), page = await context.newPage();
  try {
    await page.setContent(PAGE); if (css) await page.addStyleTag({ content: css }); await page.addScriptTag({ content: source });
    await page.evaluate(({ oracle, bad }) => {
      Math.random = () => 0.25; const real = HTMLCanvasElement.prototype.toDataURL; // oxlint-disable-line typescript/unbound-method -- 原本的，下面用 Reflect.apply 叫
      window.encode = function (...a) { return Reflect.apply(real, this, a); }; window.calls = 0;
      HTMLCanvasElement.prototype.toDataURL = function (...a) { window.calls++; if (window.n === bad) throw new Error('encode'); return window.encode.apply(this, a); };
      const q = s => document.querySelector(s), st = { t0: 0, opened: true, dpr: 1, post: null };
      const eye = window.roOdinEyePost.create({ root: window, doc: document, win: q('.win'), log: q('.log'), reduceMotion: () => false, st, duration: 1600,
        makeCanvas: (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }) });
      eye.postStart(); const expect = (0, eval)(oracle);
      window.step = (n, force) => {
        window.n = n; const t = n * 1000 / 60, was = window.calls; eye.postFrame(t, { core: '255,240,200', halo: '255,200,120' });
        const want = expect(st.post, t / 1600), fe = q('feImage'), got = fe.getAttribute('href'); if (force) fe.setAttribute('href', want);
        return { same: got === want, want, calls: window.calls - was, filter: q('.panel').style.filter };
      };
      window.finish = () => { eye.postFrame(1600, {}); return { post: st.post, filter: q('.panel').style.filter, left: document.querySelectorAll('svg, .odin-eye-post').length }; };
      window.again = () => { st.opened = true; eye.postStart(); };
    }, { oracle: ORACLE, bad: fail });
    const frames = [], pictures = [];
    for (let n = 0; n < FRAMES; n++) {
      frames.push(await page.evaluate(([at, force]) => window.step(at, force), [n, always]));
      if (shots.includes(n)) { await page.evaluate(() => new Promise(done => { setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), 60); })); pictures.push(await page.screenshot()); }
    }
    const end = await page.evaluate(() => window.finish()); await page.evaluate(() => window.again()); const reopened = await page.evaluate(() => window.step(0, false));
    return { frames, pictures, end, reopened };
  } finally { await context.close(); }
}
const changed = frames => frames.filter((f, n) => n === 0 || f.want !== frames[n - 1].want).length;
function rules({ frames, end, reopened }) {
  for (const [n, f] of frames.entries()) { assert.ok(f.same, `第 ${n} 格濾鏡用的圖和每格都轉的一樣`); assert.equal(f.filter, 'url("#odinEyeRipple")', `第 ${n} 格濾鏡掛著`); }
  const real = changed(frames); assert.ok(real > 20 && real < FRAMES - 10, `這個版面有不變的格（真的變了 ${real} 格）`);
  assert.equal(frames.reduce((n, f) => n + f.calls, 0), real, '圖變了幾格就只轉幾次'); assert.ok(frames.every(f => f.calls <= 1));
  assert.deepEqual(end, { post: null, filter: '', left: 0 }, '結束收乾淨'); assert.ok(reopened.same && reopened.calls === 1, '再開一次：第一格重新轉');
}

void test('震波：圖變了才轉成網址，每一格濾鏡用的圖都和每格都轉的相同', TIMEOUT, async () => { rules(await play(SOURCE)); rules(await play(SOURCE, { css: LOW })); });
void test('震波：濾鏡後的畫面逐格逐像素和每格都轉的相同', TIMEOUT, async () => {
  const [now, was, again] = await Promise.all([play(SOURCE, { shots: SHOTS }), play(SOURCE, { shots: SHOTS, always: true }), play(SOURCE, { shots: [0] })]);
  for (const [i, n] of SHOTS.entries()) assert.ok(now.pictures[i].equals(was.pictures[i]), `第 ${n} 格畫面相同`);
  assert.ok(!now.pictures[1].equals(now.pictures[2]) && !again.pictures[0].equals(now.pictures[0]), '截圖分得出不同格');
});
void test('轉成網址失敗的那一格：下一格再試，不會以為轉過了', TIMEOUT, async () => {
  const { frames } = await play(SOURCE, { fail: 95 }); assert.ok(frames[94].same);
  const first = await play(SOURCE, { fail: 0 }); assert.equal(first.frames[0].same, false); assert.ok(first.frames.slice(1).every(f => f.same));
});
void test('改壞會紅', TIMEOUT, async () => {
  const swap = (from, to) => { assert.equal(SOURCE.split(from).length, 2, `變異的錨點不是剛好一處：${from}`); return SOURCE.replace(from, () => to); };
  const mutants = {
    '又每格轉': swap('if (px[i] !== red || px[i + 1] !== green) p.sent = false;', 'p.sent = false;'),
    '轉過一次就不再轉': swap('if (px[i] !== red || px[i + 1] !== green) p.sent = false;', ''),
    '只看左右位移': swap('px[i] !== red || px[i + 1] !== green', 'px[i] !== red'),
    '只看上下位移': swap('px[i] !== red || px[i + 1] !== green', 'px[i + 1] !== green'),
    '轉了沒記住': swap('p.sent = true;', ''),
    '圖沒畫上去就轉': swap('if (!p.sent) mg.putImageData(data, 0, 0);', ''),
  };
  await Promise.all(Object.entries(mutants).map(async ([why, source]) => { const out = await Promise.all([play(source), play(source, { css: LOW })]); assert.throws(() => out.forEach(rules), assert.AssertionError, `沒抓到：${why}`); }));
});
