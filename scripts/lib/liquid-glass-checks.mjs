// G8L-211 liquid glass: the checks of the shared core (liquid-glass.mjs) and its login wiring (liquid-login.mjs), used by test-g211-liquid-glass.mjs
// and, on broken copies served from memory, by test-g211-liquid-glass-mutations.mjs.
// Real Chromium, the real <section id="auth"> and stylesheets of index.html, the real login-ambient.js. The scene pictures are private assets, so a two-colour
// picture of the same size stands in. No sleeps: frames come from a test clock (__tick), so the pace, the 30-a-second limit and the slow-phone rule do not depend
// on this machine; waits are for conditions. Expected places are the DOM's own boxes, expected colours are WCAG arithmetic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { chromium } from 'playwright';
import { describeLeaks, leakProbe, leaks } from './leak-probe.mjs';

const DASH = join(import.meta.dirname, '../../ops/ro-stack/dashboard');
export const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript' };
const html = read('index.html');
const cut = (from, to) => { const a = html.indexOf(from), b = html.indexOf(to, a); assert.ok(a >= 0 && b > a, `index.html anchor moved: ${from}`); return html.slice(a, b); };
const SHEETS = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)" \/>/g)].map(m => m[1]); // sent as one file, in the page's order
const HEAD = '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/page.css"></head>';
const LOGIN = `<!doctype html>${/<html[^>]*>/.exec(html)[0]}${HEAD}<body>${cut('<section id="auth"', '<main id="game"')}${cut('<div id="connectionLock"', '<audio')}
<script src="/login-ambient.js"></script><script type="module" src="/liquid-login.mjs"></script></body></html>`;
// A page of its own for the core: a scrolling host over a still backdrop, one piece of each look.
const BARE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/liquid-glass.css"><style>body{margin:0}#host{position:fixed;inset:0;overflow:auto;isolation:isolate}
#tall{height:1400px}.box{position:absolute;left:20px;width:300px;height:110px;border-radius:28px}#drop{width:88px;height:60px;border-radius:999px;top:700px}</style></head>
<body><div id="host"><div id="tall"></div><div class="box" id="panel" style="top:20px"></div><div class="box" id="field" style="top:160px"></div><div class="box" id="key" style="top:300px"></div>
<div class="box" id="chip" style="top:440px"></div><div class="box" id="drop"></div></div></body></html>`;

// White left of the line, deep blue right of it: a picture whose place can be read back through the glass.
const LINE_X = 600;
const picture = (w, h) => { // a 1-bit BMP: header, two colours, rows
  const row = Math.ceil(w / 32) * 4, file = Buffer.alloc(62 + row * h);
  file.write('BM'); for (const [at, value] of [[2, file.length], [10, 62], [14, 40], [18, w], [22, h], [26, 1 | (1 << 16)], [54, 0x0a2a5a], [58, 0xffffff]]) file.writeUInt32LE(value, at);
  for (let y = 0; y < h; y++) file.fill(255, 62 + y * row, 62 + y * row + LINE_X / 8);
  return file;
};

function rig({ webgl }) { // runs in the page before its scripts
  const queue = new Map(), real = globalThis.requestAnimationFrame.bind(globalThis); let id = 0, time = 1000;
  globalThis.requestAnimationFrame = f => { queue.set(++id, f); return id; };
  globalThis.cancelAnimationFrame = i => { queue.delete(i); };
  globalThis.__tick = (ms = 34, times = 1) => { for (; times > 0; times--) { time += ms; const due = [...queue.values()]; queue.clear(); for (const f of due) f(time); } };
  globalThis.__later = (ms = 40) => (time += ms); // the clock without the queue: for glass.frame(now)
  globalThis.__queued = () => queue.size;
  // A draw in this very task, to read its pixels: the key's light changes, as in a press.
  let light = 0; globalThis.__redraw = () => { const key = document.getElementById('loginSubmit'); key.style.setProperty('--lg-lit', (++light % 9) / 10); key.dispatchEvent(new Event('transitionstart', { bubbles: true })); globalThis.__tick(34); };
  globalThis.__turn = () => new Promise(r => setTimeout(r, 0));
  globalThis.__shown = () => new Promise(r => real(() => setTimeout(r, 0))); // one frame of the browser itself: size observers have been told
  globalThis.__reads = 0;
  const box = Element.prototype.getBoundingClientRect; Element.prototype.getBoundingClientRect = function () { globalThis.__reads++; return box.call(this); };
  globalThis.__gls = []; globalThis.__draws = 0;
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, options) {
    if (type !== 'webgl2') return get.call(this, type, options);
    if (!webgl) return null;
    const gl = get.call(this, type, { ...options, failIfMajorPerformanceCaveat: false }); // a test machine may only have a software GPU; the page's own code runs unchanged
    globalThis.__gls.push({ gl: new WeakRef(gl), asked: options });
    return gl;
  };
  globalThis.__textures = new Map(); // live textures -> bytes
  const { texStorage2D: store, deleteTexture: drop } = WebGL2RenderingContext.prototype;
  WebGL2RenderingContext.prototype.texStorage2D = function (target, levels, format, w, h) { let bytes = 0; for (let i = 0; i < levels; i++) bytes += Math.max(1, w >> i) * Math.max(1, h >> i) * 4; globalThis.__textures.set(this.getParameter(this.TEXTURE_BINDING_2D), bytes); return store.apply(this, arguments); };
  WebGL2RenderingContext.prototype.deleteTexture = function (t) { globalThis.__textures.delete(t); return drop.apply(this, arguments); };
  const draw = WebGL2RenderingContext.prototype.drawArraysInstanced;
  WebGL2RenderingContext.prototype.drawArraysInstanced = function () { globalThis.__draws++; return draw.apply(this, arguments); };
  // The canvas as drawn, read in the task of the draw (the buffer is not preserved): [r, g, b, a] at CSS points of the viewport.
  globalThis.__pixels = (canvas, points) => {
    const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(canvas, 0, 0);
    const at = canvas.getBoundingClientRect(), k = c.width / at.width, { data } = x.getImageData(0, 0, c.width, c.height);
    return points.map(([px, py]) => {
      const col = Math.floor((px - at.left) * k), row = Math.floor((py - at.top) * k), i = (row * c.width + col) * 4;
      return col < 0 || row < 0 || col >= c.width || row >= c.height ? [0, 0, 0, 0] : [...data.subarray(i, i + 4)];
    });
  };
  // The core alone on the BARE page: colours in 70 px checks, pieces by id; resolves after the first drawn frame.
  globalThis.__core = async (colours, ids) => {
    const { createLiquidGlass } = await import('/liquid-glass.mjs'), host = document.getElementById('host'); let lit = 0, failed = [];
    const glass = createLiquidGlass({ host, onReady: () => { lit++; }, onFail: why => { failed.push(why); },
      paint(pen, w, h) { for (let y = 0; y < h; y += 70) for (let x = 0; x < w; x += 70) { pen.fillStyle = colours[((x + y) / 70) % colours.length]; pen.fillRect(x, y, 70, 70); } } });
    for (const i of ids) glass.add(document.getElementById(i), i);
    while (!lit) { globalThis.__tick(34); await globalThis.__turn(); }
    return { glass, host, get lit() { return lit; }, failed };
  };
}

let browser;
export const launch = async () => { browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--expose-gc'] }); };
export const close = async () => { await browser?.close(); };

// sources: { '/file': text } served instead of the shipped file (mutations). scene: '02' or '' (no picture class). missing: a path that answers 404.
// loading: one image never answers, so the page stays before its load event. Small by default: a software GPU draws here.
async function open(sources, { page: body = LOGIN, width = 360, height = 640, dpr = 1, mobile = true, webgl = true, reduced = false, glass = 'on', scene = '02', missing = '', loading = false, probe = false, wait = body === LOGIN } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, isMobile: mobile, hasTouch: mobile, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const site = createServer((request, response) => {
    const path = request.url, m = /login-background-lofi-\d\d-(wide|tall)\.webp$/.exec(path);
    const send = (type, text, status = 200) => { response.writeHead(status, { 'content-type': type }); response.end(text); };
    if (missing && path.includes(missing)) return send('text/plain', '', 404);
    if (path === '/late.png') return undefined;
    if (path === '/') return send('text/html; charset=utf-8', body.replace('data-liquid-glass="on"', `data-liquid-glass="${glass}"`)
      .replace('class="auth"', `class="auth${scene && ` login-background-lofi-${scene}`}"`).replace('</body>', loading ? '<img src="/late.png"></body>' : '</body>'));
    if (m) return send('image/bmp', m[1] === 'tall' ? picture(941, 1672) : picture(1672, 941));
    const file = name => sources[name] ?? read(name.slice(1));
    if (path === '/page.css') return send('text/css', SHEETS.map(file).join('\n'));
    if (TYPES[extname(path)]) { try { return send(TYPES[extname(path)], file(path)); } catch { /* not ours */ } }
    return send('text/plain', '', 404);
  });
  await new Promise(done => site.listen(0, '127.0.0.1', done));
  if (probe) await ctx.addInitScript(leakProbe);
  await ctx.addInitScript(rig, { webgl });
  const page = await ctx.newPage(), errors = [];
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${site.address().port}/`, { waitUntil: loading ? 'domcontentloaded' : 'load' });
  // Up to the first drawn frame: the picture decodes and the shaders link on the browser's own time, so tick until the page says the glass is on.
  const lit = () => page.waitForFunction(() => { globalThis.__tick(34); return document.getElementById('auth').dataset.lg === 'on'; }, null, { polling: 20 });
  if (wait) await lit();
  return { page, errors, lit, close: async () => { await ctx.close(); site.closeAllConnections(); await new Promise(done => site.close(done)); } };
}
const using = async (sources, options, run) => { const s = await open(sources, options); try { const out = await run(s); assert.deepEqual(s.errors, [], 'page errors'); return out; } finally { await s.close(); } };
// What the page is after a while (30 frames, the browser's own tasks in between): glass state, canvases, contexts asked for, the panel's own blur.
const later = page => page.evaluate(async () => {
  for (let i = 0; i < 30; i++) { globalThis.__tick(34); await new Promise(r => setTimeout(r, 5)); }
  return [document.getElementById('auth').dataset.lg ?? null, document.querySelectorAll('.lg-canvas').length, globalThis.__gls.length, getComputedStyle(document.querySelector('.ro-login-stage')).backdropFilter];
});
const FROSTED = 'blur(24px) saturate(1.9)';

const PIECES = '.lg-panel, .lg-field, .lg-key, .lg-chip, .lg-note, #loginServerStatus, #authAudio';
const MAX_PIXELS = 560_000; // 2.2 MB a buffer, three buffers: the memory budget of 12/22 (MEMORY-TRACKER M64)
const linear = v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
export const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

// Alpha of the glass canvas inside and outside every visible piece's own DOM box (edges, middle, and the corner the radius cuts off).
const boxes = page => page.evaluate(async selector => {
  await globalThis.__shown(); // what just changed (a row, a scroll) has been told
  const auth = document.getElementById('auth'), canvas = auth.querySelector('.lg-canvas');
  const list = [...auth.querySelectorAll(selector)].map(e => ({ name: e.id || e.className, r: e.getBoundingClientRect(), radius: Math.min(parseFloat(getComputedStyle(e).borderTopLeftRadius), e.offsetHeight / 2) })).filter(b => b.r.width);
  const inside = (x, y, self) => list.some(b => b !== self && x > b.r.left - 1 && x < b.r.right + 1 && y > b.r.top - 1 && y < b.r.bottom + 1), points = [];
  for (const b of list) {
    const { name, r, radius } = b, x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2, k = radius * (1 - Math.SQRT1_2);
    for (const [where, px, py, solid] of [['middle', x, y, true], ['left', r.left + 1.5, y, true], ['right', r.right - 1.5, y, true], ['top', x, r.top + 1.5, true], ['bottom', x, r.bottom - 1.5, true], ['corner', r.left + k + 1.5, r.top + k + 1.5, true],
      ['out left', r.left - 1.5, y, false], ['out right', r.right + 1.5, y, false], ['out top', x, r.top - 1.5, false], ['out bottom', x, r.bottom + 1.5, false], ['cut corner', r.left + k - 2, r.top + k - 2, false]])
      if (px > 0 && py > 0 && px < innerWidth && py < innerHeight && (solid || !inside(px, py, b))) points.push([name, where, px, py, solid]);
  }
  globalThis.__tick(34);
  const alpha = globalThis.__pixels(canvas, points.map(p => [p[2], p[3]])), c = canvas.getBoundingClientRect(), edge = (k, f) => f(...list.map(b => b.r[k]));
  const spare = [edge('left', Math.min) - c.left, edge('top', Math.min) - c.top, c.right - edge('right', Math.max), c.bottom - edge('bottom', Math.max)];
  return { pieces: list.length, checked: points.length, spare, pixels: canvas.width * canvas.height, scale: canvas.width / c.width, textures: [...globalThis.__textures.values()].reduce((a, v) => a + v, 0),
    wrong: points.flatMap((p, i) => ((p[4] ? alpha[i][3] < 250 : alpha[i][3] > 5) ? [`${p[0]} ${p[1]} ${p[2].toFixed(1)},${p[3].toFixed(1)} alpha ${alpha[i][3]}`] : [])) };
}, PIECES);
const onItsBoxes = (got, pieces, what) => {
  assert.deepEqual(got.wrong, [], what); assert.equal(got.pieces, pieces, what); assert.ok(got.checked > pieces * 5, what);
  assert.ok(got.spare.every(v => v >= 0 && v <= 3), `${what}: the canvas is the pieces' common box and no more (${got.spare.map(v => v.toFixed(1))})`);
  assert.ok(got.pixels <= MAX_PIXELS * 1.01 || got.scale <= 1.001, `${what}: ${got.pixels} pixels`);
  assert.ok(got.textures > 0 && got.textures < 1.05 * 1048576, `${what}: ${got.textures} bytes of textures`);
};

export const CHECKS = {
  async 'numbers: a box in host px, the picture where the browser puts it'(sources) {
    await using(sources, { page: BARE }, async ({ page }) => {
      const got = await page.evaluate(async () => {
        const { placeOf } = await import('/liquid-glass.mjs'), { pictureBox } = await import('/liquid-login.mjs');
        const box = { left: 30, top: 50, width: 200, height: 48 }, host = { left: 10, top: -20 };
        return { place: placeOf(box, host, '16px'), pill: placeOf(box, host, '999px').r, square: placeOf(box, host, '').r, phone: pictureBox(941, 1672, 390, 844, false), desk: pictureBox(1672, 941, 1440, 900, true), wide: pictureBox(1672, 941, 1920, 600, true) };
      });
      assert.deepEqual(got.place, { x: 20, y: 70, w: 200, h: 48, r: 16 });
      assert.equal(got.pill, 24, 'a 999px radius is half the short side');
      assert.equal(got.square, 0);
      const near = (a, b, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.01, `${what} ${a} != ${b}`));
      near(got.phone, [-42.5, 0, 475, 844], 'auto 100%'); // 844 / 1672 x 941 = 475.0, centred in 390
      near(got.desk, [-79.57, 0, 1599.15, 900], 'cover by height'); // 900 / 941 x 1672
      near(got.wide, [0, -240.29, 1920, 1080.57], 'cover by width'); // 1920 / 1672 x 941
    });
  },
  async 'every piece is drawn exactly on its DOM box, with the register row, scrolled, turned; the canvas is no larger than it must be'(sources) {
    await using(sources, { width: 390, height: 844, dpr: 3 }, async ({ page, lit }) => {
      const card = await boxes(page);
      onItsBoxes(card, 8, 'login card: panels 2, fields 2, key, message, status, sound');
      assert.ok(card.scale > 1.45 && card.scale <= 2, `sharp enough: ${card.scale}`);
      await page.evaluate(() => document.getElementById('passwordConfirmField').classList.remove('hidden'));
      onItsBoxes(await boxes(page), 9, 'register row');
      await page.setViewportSize({ width: 844, height: 390 }); // turned: another picture, another place
      await page.waitForFunction(() => /-wide\.webp/.test(getComputedStyle(document.getElementById('auth'), '::before').backgroundImage)); await lit();
      onItsBoxes(await boxes(page), 9, 'turned');
    });
    await using(sources, { width: 375, height: 380 }, async ({ page }) => { // a short screen: the card scrolls inside #auth
      const room = await page.evaluate(() => { const a = document.getElementById('auth'); a.scrollTop = 40; return [a.scrollTop, a.scrollHeight - a.clientHeight]; });
      assert.equal(room[0], 40, `the page scrolls (${room})`);
      onItsBoxes(await boxes(page), 8, 'scrolled');
      // between two draws the canvas moves with the content it lies in, so shape and text never part
      assert.equal(await page.evaluate(() => { const a = document.getElementById('auth'), y = () => a.querySelector('.lg-canvas').getBoundingClientRect().top - document.getElementById('loginForm').getBoundingClientRect().top, was = y(); a.scrollTop = 10; return y() - was; }), 0);
      assert.equal(await page.evaluate(() => { const a = document.getElementById('auth'); return a.scrollHeight - a.clientHeight; }), room[1], 'the canvas adds nothing to scroll');
    });
    await using(sources, { width: 1440, height: 900, dpr: 1, mobile: false }, async ({ page }) => { const got = await boxes(page); onItsBoxes(got, 8, 'desktop'); assert.ok(got.scale >= 1, 'never coarser than the screen'); });
  },
  async 'the glass shows the picture that is really behind it, after a resize too'(sources) {
    // The still picture alone: what drifts in the moving layer is random.
    await using(sources, { height: 844, missing: 'login-ambient' }, async ({ page, lit }) => {
      const edge = async (width, want) => { // the picture's own edge, by hand
        const row = await page.evaluate(() => {
          const box = q => document.querySelector(q).getBoundingClientRect(), r = box('.ro-login-stage'), y = (box('.ro-login-id').bottom + box('.ro-login-password').top) / 2; // between two fields: the flat, frosted part
          const xs = Array.from({ length: Math.floor(r.width - 60) }, (_, i) => r.left + 30 + i);
          globalThis.__redraw();
          return globalThis.__pixels(document.querySelector('.lg-canvas'), xs.map(x => [x, y])).map((p, i) => [xs[i], p]);
        });
        const light = row.map(([x, p]) => [x, luminance(p)]), hi = light[0][1], lo = light.at(-1)[1], middle = light.find(([, l]) => l < (hi + lo) / 2)[0];
        assert.ok(hi / lo > 2.2, `the scene shows through: ${hi.toFixed(3)} beside ${lo.toFixed(3)}`);
        assert.ok(Math.abs(middle - want) < 7, `${width}: edge seen at ${middle.toFixed(1)}, really at ${want.toFixed(1)}`);
      };
      for (const width of [390, 430, 600]) { await page.setViewportSize({ width, height: 844 }); await lit(); await edge(width, (width - 475) / 2 + (LINE_X * 844) / 1672); }
      // at 600 the phone picture (475 wide) does not reach the edges
      const beside = await page.evaluate(() => { const r = document.getElementById('authAudio').getBoundingClientRect(); globalThis.__redraw(); return globalThis.__pixels(document.querySelector('.lg-canvas'), [[(r.left + r.right) / 2, (r.top + r.bottom) / 2]])[0]; });
      assert.ok(luminance(beside) > 0.05, `beside the picture the page's own light colour shows: ${beside}`);
      await page.evaluate(() => { globalThis.__old = document.querySelector('.lg-canvas'); }); await page.setViewportSize({ width: 844, height: 600 }); // turned: the wide picture, another glass
      await page.waitForFunction(() => { globalThis.__tick(34); return document.querySelector('.lg-canvas') !== globalThis.__old && document.getElementById('auth').dataset.lg === 'on'; }, null, { polling: 20 });
      await edge('turned', (844 - (1672 * 600) / 941) / 2 + (LINE_X * 600) / 941);
    });
    await using(sources, {}, async ({ page }) => { // and the moving layer over it
      const seen = await page.evaluate(() => {
        const layer = document.querySelector('.auth-ambient'), pen = layer.getContext('2d'), r = document.querySelector('.ro-login-stage').getBoundingClientRect();
        pen.setTransform(1, 0, 0, 1, 0, 0); pen.fillStyle = '#f00'; pen.fillRect(0, 0, layer.width, layer.height); layer.painted(globalThis.__later());
        return globalThis.__pixels(document.querySelector('.lg-canvas'), [[r.left + r.width / 2, r.top + 12]])[0];
      });
      assert.ok(seen[0] > seen[1] + seen[2], `a red moving layer shows: ${seen}`);
    });
  },
  async 'white text reads on any picture, and a bright picture keeps its shapes'(sources) {
    await using(sources, { page: BARE, width: 360, height: 800, dpr: 1 }, async ({ page }) => {
      const worst = await page.evaluate(async () => {
        const { LOOKS } = await import('/liquid-glass.mjs'), ids = ['panel', 'field', 'key', 'chip'], out = [];
        for (const [name, colours] of Object.entries({ white: ['#fff'], black: ['#000'], red: ['#f22'], green: ['#3f3'], blue: ['#36f'], yellow: ['#ff3'], checks: ['#fff', '#111'], sky: ['#fff', '#39f'] })) {
          const { glass } = await globalThis.__core(colours, ids);
          glass.frame(globalThis.__later());
          for (const id of ids) {
            const r = document.getElementById(id).getBoundingClientRect(), inset = LOOKS[id].bevel + 2, points = [];
            for (let y = r.top + inset; y < r.bottom - inset; y += 4) for (let x = r.left + inset; x < r.right - inset; x += 4) points.push([x, y]);
            out.push([name, id, globalThis.__pixels(glass.canvas, points)]);
          }
          glass.destroy();
        }
        return out;
      });
      for (const [backdrop, look, pixels] of worst) {
        const low = Math.min(...pixels.map(p => contrast([255, 255, 255], p)));
        assert.ok(low >= 4.5, `white on ${look} over ${backdrop}: ${low.toFixed(2)}`);
        if (look !== 'key') { const soft = Math.min(...pixels.map(p => contrast([244, 247, 255], p))); assert.ok(soft >= 4.5, `second-level text on ${look} over ${backdrop}: ${soft.toFixed(2)}`); }
        if (look === 'panel' && (backdrop === 'sky' || backdrop === 'checks')) {
          const l = pixels.map(luminance).sort((a, b) => a - b), range = l[Math.floor(l.length * 0.95)] / l[Math.floor(l.length * 0.05)];
          assert.ok(range > 1.5, `${backdrop}: light and dark parts stay apart (${range.toFixed(2)})`); // a flat sheet is 1
        }
      }
    });
  },
  async 'at most 30 draws a second at the moving layer\'s pace, none while the tab is hidden, none after the page is left'(sources) {
    for (const mobile of [true, false]) await using(sources, { mobile, width: mobile ? 360 : 1024 }, async ({ page }) => { // the moving layer has a pace for each
      const n = await page.evaluate(async whole => {
        const auth = document.getElementById('auth'), hide = on => { if (on) Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); else delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); };
        const second = async (each = () => {}) => { const was = globalThis.__draws; for (let i = 0; i < 30; i++) { each(i); globalThis.__tick(1000 / 60); if (i % 10 === 9) await globalThis.__turn(); } return (globalThis.__draws - was) * 2; }; // half a second, doubled
        const key = document.getElementById('loginSubmit');
        await globalThis.__shown(); globalThis.__tick(40, 5); await globalThis.__shown(); globalThis.__tick(40, 5); globalThis.__reads = 0;
        const out = { still: await second(), reads: globalThis.__reads }; if (!whole) return out;
        out.pressed = await second(i => { key.style.setProperty('--lg-lit', i % 2); key.dispatchEvent(new Event('transitionstart', { bubbles: true })); }); // a spring runs: no extra draws
        hide(true); out.hidden = await second(); hide(false); out.back = await second();
        auth.classList.add('hidden'); await globalThis.__turn(); out.left = await second();
        return out;
      }, mobile);
      for (const k of mobile ? ['still', 'pressed', 'back'] : ['still']) assert.ok(n[k] >= 26 && n[k] <= 30, `${k}: ${n[k]} draws in a second`);
      assert.equal(n.reads, 0, 'nothing moves: the glass draws on without reading the DOM');
      if (mobile) assert.deepEqual([n.hidden, n.left], [0, 0], 'hidden tab, after the login page');
    });
  },
  async 'a still backdrop: 0 frames at rest; a piece that moves, scrolls, comes or goes is followed to its end, then 0 again'(sources) {
    await using(sources, { page: BARE, width: 360, height: 800, dpr: 1 }, async ({ page }) => {
      const n = await page.evaluate(async () => {
        const drop = document.getElementById('drop'), chip = document.getElementById('chip'), core = await globalThis.__core(['#4a90d9'], ['drop']), { glass, host } = core;
        const rest = async () => { for (let i = 0; i < 12; i++) { globalThis.__tick(34); await globalThis.__turn(); } const was = globalThis.__draws; globalThis.__tick(34, 30); return [globalThis.__draws - was, globalThis.__queued()]; };
        const drawn = async change => { const was = globalThis.__draws; await change(); for (let i = 0; i < 4; i++) { globalThis.__tick(34); await globalThis.__turn(); } return globalThis.__draws - was; };
        const edges = el => { glass.frame(globalThis.__later()); const r = el.getBoundingClientRect(), y = r.top + 30; return [Math.round(r.left), ...globalThis.__pixels(glass.canvas, [[r.left + 2, y], [r.left - 2, y], [r.right - 2, y], [r.right + 2, y]]).map(p => p[3] > 128)]; };
        const out = { first: await rest(), follow: [] };
        // the browser announces a motion once, at its start; the glass then keeps looking until nothing has moved for a few frames
        for (const kind of ['transitionstart', 'animationstart']) {
          drop.dispatchEvent(new Event(kind, { bubbles: true }));
          for (const x of [40, 90, 200]) { drop.style.transform = `translateX(${x}px)`; const was = globalThis.__draws; globalThis.__tick(34); out.follow.push([globalThis.__draws - was, ...edges(drop)]); }
          out[kind] = await rest(); drop.style.transform = ''; glass.invalidate(); await rest();
        }
        // a field is focused, then left: no motion to announce, only the focus; its light comes up, goes down and ends
        const light = (on, event) => drawn(() => { drop.style.setProperty('--lg-lit', on); drop.dispatchEvent(new Event(event, { bubbles: true })); });
        out.light = [await light('1', 'focusin'), await rest(), await light('0', 'focusout')]; await rest(); out.light.push(await rest());
        out.scrolled = await drawn(() => { host.scrollTop = 30; host.dispatchEvent(new Event('scroll')); }); out.after = edges(drop);
        glass.invalidate(); await rest(); out.asked = await drawn(() => glass.invalidate());
        out.added = await drawn(() => { glass.add(chip, 'chip'); return globalThis.__shown(); }); out.grown = await drawn(() => { chip.style.width = '200px'; return globalThis.__shown(); }); out.removed = await drawn(() => glass.remove(chip));
        out.alone = edges(chip).slice(1);
        out.none = [await drawn(() => glass.remove(drop)), glass.canvas.hidden]; out.again = [await drawn(() => { glass.add(drop, 'drop'); return globalThis.__shown(); }), glass.canvas.hidden];
        // same scene, same places: the flat part of a piece is the same pixels draw after draw (an upload on another pass's texture unit once made it flash, #931)
        const flat = () => { const r = drop.getBoundingClientRect(); return JSON.stringify(globalThis.__pixels(glass.canvas, Array.from({ length: 40 }, (_, i) => [r.left + 24 + i, r.top + 30]))); };
        const seen = new Set(); for (let i = 0; i < 8; i++) { glass.frame(globalThis.__later()); seen.add(flat()); }
        out.pictures = seen.size; out.colour = JSON.parse([...seen][0])[20];
        out.lit = core.lit;
        const was = globalThis.__draws; for (let i = 0; i < 30; i++) glass.frame(globalThis.__later(1000 / 60)); out.fast = globalThis.__draws - was; // half a second of a 60 Hz driver
        glass.destroy(); out.dead = [await drawn(() => { glass.frame(globalThis.__later()); glass.invalidate(); }), globalThis.__queued(), core.failed.length];
        return out;
      });
      assert.deepEqual(n.first, [0, 0], 'at rest: no draw, nothing queued');
      const where = [true, false, true, false];
      assert.deepEqual(n.follow, [60, 110, 220, 60, 110, 220].map(x => [1, x, ...where]), 'one draw for each move, and the glass is where the piece is');
      assert.deepEqual([n.transitionstart, n.animationstart], [[0, 0], [0, 0]], 'at rest after a transition, after an animation');
      assert.deepEqual(n.light, [4, [0, 0], 4, [0, 0]], 'focus: a draw a look while the light changes, then rest');
      assert.ok(n.scrolled > 0, 'scrolled: drawn again'); assert.deepEqual(n.after, [20, ...where]);
      assert.equal(n.asked, 0, 'asked to look, nothing changed, nothing drawn');
      assert.ok(n.added > 0 && n.grown > 0 && n.removed > 0, `added ${n.added}, grown ${n.grown}, removed ${n.removed}`); assert.deepEqual(n.alone, [false, false, false, false], 'a removed piece is gone');
      assert.deepEqual(n.none, [0, true], 'no piece, no canvas'); assert.ok(n.again[0] > 0 && n.again[1] === false);
      assert.equal(n.pictures, 1, 'steady picture'); assert.ok(n.colour[2] > n.colour[0] + 30, `the blue backdrop shows: ${n.colour}`);
      assert.ok(n.fast >= 14 && n.fast <= 16, `a 60 Hz driver is drawn 30 times a second: ${n.fast * 2}`); assert.equal(n.lit, 1, 'ready once'); assert.deepEqual(n.dead, [0, 0, 0], 'after destroy nothing runs');
    });
  },
  async 'leave and come back: everything is given back each time and the glass returns'(sources) {
    await using(sources, { probe: true }, async ({ page, lit }) => {
      const rounds = [];
      for (let i = 0; i < 6; i++) {
        const gone = await page.evaluate(async () => {
          const auth = document.getElementById('auth');
          auth.classList.add('hidden'); await globalThis.__turn(); globalThis.__tick(34, 3);
          const live = { ...globalThis.__leak.live }, gl = globalThis.__gls.at(-1).gl.deref();
          const out = { canvas: document.querySelectorAll('.lg-canvas').length, on: document.getElementById('auth').dataset.lg ?? null, lost: !gl || gl.isContextLost(), pixels: gl ? gl.canvas.width + gl.canvas.height : 0, left: ['tex', 'buf', 'fb', 'prog', 'bitmap'].map(k => live[k] ?? 0) };
          const made = () => globalThis.__leak.made.bitmap ?? 0, before = made();
          auth.classList.remove('hidden'); await globalThis.__turn(); auth.classList.add('hidden'); // back and gone again before the picture is ready
          for (let k = 0; k < 2000 && made() === before; k++) await new Promise(r => setTimeout(r, 5)); // there it is, late
          for (let k = 0; k < 6; k++) { globalThis.__tick(34); await globalThis.__turn(); }
          out.late = [document.querySelectorAll('.lg-canvas').length, globalThis.__leak.live.bitmap ?? 0];
          for (let k = 0; k < 3; k++) { globalThis.gc(); await new Promise(r => setTimeout(r, 10)); }
          return { ...out, snapshot: globalThis.__leak.snapshot() };
        });
        assert.deepEqual([gone.canvas, gone.on, gone.lost, gone.pixels, gone.left, gone.late], [0, null, true, 0, [0, 0, 0, 0, 0], [0, 0]], `round ${i + 1}: canvas, state, context, its pixels, textures/buffers/framebuffers/programs/bitmaps, a late picture`);
        rounds.push(gone.snapshot);
        await page.evaluate(async steps => { // the first time back, gone and back again while the picture is still on its way: only the last return counts
          for (const away of steps) { document.getElementById('auth').classList.toggle('hidden', away); for (let k = 0; k < 5; k++) await null; }
        }, i ? [false] : [false, true, false]);
        await lit(); if (!i) await later(page);
        assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.lg-canvas').length, globalThis.__leak.live.bitmap]), [1, 1], 'one canvas, one picture');
      }
      const list = leaks(rounds); assert.deepEqual(list.map(l => l.kind), [], describeLeaks(list));
      onItsBoxes(await boxes(page), 8, 'drawn right after the last return');
      // shown while the tab is hidden (the moving layer has no pixels yet): no error, and the glass is there when the tab is
      await page.evaluate(async () => { const auth = document.getElementById('auth'); auth.classList.add('hidden'); await globalThis.__turn(); Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); auth.classList.remove('hidden'); });
      await later(page);
      await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); }); await lit();
    });
  },
  async 'no canvas: the frosted glass, and the whole form still works'(sources) {
    for (const [why, options] of [['no WebGL2', { webgl: false }], ['reduced motion', { reduced: true }], ['switched off', { glass: 'off' }], ['no scene', { scene: '' }], ['the picture does not load', { missing: 'login-background' }]])
      await using(sources, { ...options, wait: false, probe: true }, async ({ page }) => {
        assert.deepEqual(await later(page), [null, 0, 0, FROSTED], why);
        assert.equal(await page.evaluate(() => globalThis.__leak.live.bitmap ?? 0), 0, `${why}: no picture kept`);
        const seen = await page.evaluate(() => {
          document.getElementById('loginSubmit').disabled = false;
          const css = e => { const s = getComputedStyle(e); return [s.backgroundColor, s.backgroundImage !== 'none', getComputedStyle(e, '::after').backgroundImage !== 'none']; };
          const hit = [...document.querySelectorAll('#loginForm input:not(.sr-only), #loginForm button, #authAudio')].filter(e => e.getClientRects().length).map(e => { const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [e.id, at === e || e.contains(at)]; });
          return { panel: css(document.querySelector('.ro-login-stage')), key: css(document.getElementById('loginSubmit')), chip: css(document.getElementById('loginServerStatus')), hit };
        });
        for (const k of ['panel', 'chip']) assert.ok(Number(/[\d.]+(?=\))/.exec(seen[k][0])[0]) >= 0.6 && seen[k][2], `${why}: ${k} dark fill ${seen[k][0]} and rim`);
        assert.ok(seen.key[1] && seen.key[2], `${why}: blue key and rim`);
        assert.deepEqual(seen.hit.filter(h => !h[1]), [], `${why}: every control takes its tap`); assert.equal(seen.hit.length, 7);
        await page.fill('#username', 'poring_01'); await page.fill('#password', 'jellopy-1');
        const sent = page.evaluate(() => new Promise(r => { document.getElementById('loginForm').addEventListener('submit', e => { e.preventDefault(); r([document.getElementById('username').value, document.getElementById('password').value]); }, { once: true }); }));
        await page.click('#loginSubmit');
        assert.deepEqual(await sent, ['poring_01', 'jellopy-1'], why);
      });
    await using(sources, { missing: 'login-ambient' }, async ({ page }) => { // only the moving layer is missing: glass over the still picture, 0 frames at rest
      assert.equal((await later(page))[0], 'on');
      assert.deepEqual(await page.evaluate(() => { const was = globalThis.__draws; globalThis.__tick(34, 30); return [globalThis.__draws - was, globalThis.__queued()]; }), [0, 0], 'no moving layer');
    });
  },
  async 'the switch and the motion setting work on a running page, both ways, and never show an empty frame; nothing starts before the page has loaded'(sources) {
    await using(sources, {}, async ({ page, lit }) => {
      await page.evaluate(() => { // whenever a task ends with the glass on, its canvas is there and drawn; with it off, there is no canvas
        const auth = document.getElementById('auth'); globalThis.__bad = []; globalThis.__flips = [];
        new MutationObserver(() => {
          const on = auth.dataset.lg === 'on', canvas = auth.querySelector('.lg-canvas'); globalThis.__flips.push(on);
          const r = document.querySelector('.ro-login-oauth').getBoundingClientRect();
          if (on && !(canvas && globalThis.__pixels(canvas, [[r.left + 60, r.top + 30]])[0][3] === 255)) globalThis.__bad.push('on without a drawn canvas');
          if (!on && canvas) globalThis.__bad.push('off with the canvas still there');
        }).observe(auth, { attributes: true, attributeFilter: ['data-lg'] });
      });
      await page.evaluate(() => { document.documentElement.dataset.liquidGlass = 'off'; });
      assert.deepEqual((await later(page)).slice(0, 2), [null, 0], 'switched off');
      await page.evaluate(() => { document.documentElement.dataset.liquidGlass = 'on'; }); await lit();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.deepEqual((await later(page)).slice(0, 2), [null, 0], 'reduced motion');
      await page.emulateMedia({ reducedMotion: 'no-preference' }); await lit();
      assert.deepEqual(await page.evaluate(() => [globalThis.__bad, globalThis.__flips]), [[], [false, true, false, true]]);
    });
    await using(sources, { loading: true, wait: false }, async ({ page }) => assert.deepEqual((await later(page)).slice(0, 3), [null, 0, 0], 'still loading: no context yet'));
  },
  async 'a lost context, a slow phone or a shader that does not build: the frosted glass in the same task, and no second try on this page view'(sources) {
    await using(sources, {}, async ({ page }) => {
      assert.equal(await page.evaluate(() => globalThis.__gls[0].asked.failIfMajorPerformanceCaveat), true, 'a software GPU counts as too slow');
      await page.evaluate(() => { globalThis.__gls[0].gl.deref().getExtension('WEBGL_lose_context').loseContext(); });
      await page.waitForFunction(() => !document.getElementById('auth').dataset.lg, null, { polling: 20 });
      assert.deepEqual(await later(page), [null, 0, 1, FROSTED], 'context lost');
    });
    await using(sources, {}, async ({ page }) => {
      // the hook the moving layer calls after each of its frames, 65 frames at the given gaps (one verdict every 60)
      const on = gaps => page.evaluate(async g => { const layer = document.querySelector('.auth-ambient'); for (let i = 0; i < 65; i++) { layer.painted?.(globalThis.__later(g[i % g.length])); if (i % 10 === 9) await globalThis.__turn(); } return document.getElementById('auth').dataset.lg ?? null; }, gaps);
      assert.equal(await on([40]), 'on', '25 frames a second is fast enough');
      assert.equal(await on([34, 34, 34, 400]), 'on', 'single hitches do not count');
      assert.equal(await on([60]), null, '16 frames a second is not');
      assert.deepEqual(await later(page), [null, 0, 1, FROSTED], 'slow phone');
    });
    const broken = (sources['/liquid-glass.mjs'] ?? read('liquid-glass.mjs')).replace('precision highp float;uniform sampler2D S,F;', 'precision highp float;uniform sampler3D S,F;');
    await using({ ...sources, '/liquid-glass.mjs': broken }, { wait: false }, async ({ page }) => assert.deepEqual(await later(page), [null, 0, 1, FROSTED], 'shader'));
  },
  async 'glass on other DOM stays frosted; one shape rule; the two sign-in brands keep their own colours; a press lights the key'(sources) {
    await using(sources, {}, async ({ page }) => {
      const s = await page.evaluate(() => {
        for (const id of ['authLoading', 'connectionLock']) document.getElementById(id).classList.remove('hidden');
        const css = (e, p) => getComputedStyle(typeof e === 'string' ? document.querySelector(e) : e, p), rim = e => css(e, '::after').backgroundImage !== 'none';
        const google = css('#googleLoginButton'), discord = css('#discordLoginButton'), radius = q => [...document.querySelectorAll(q)].map(e => Math.min(parseFloat(css(e).borderTopLeftRadius), 200));
        return {
          under: [css('.ro-login-stage').backgroundColor, css('.ro-login-stage').backdropFilter, rim('.ro-login-stage'), css('#loginSubmit').backgroundImage, css('#loginServerStatus').backdropFilter],
          over: ['#authLoading', '.connection-lock-box'].map(q => [/blur\(24px\)/.test(css(q).backdropFilter), rim(q), css(q).backgroundColor !== 'rgba(0, 0, 0, 0)', css(q).borderTopLeftRadius]),
          panels: radius('.lg-panel, .lg-over'), fields: radius('.lg-field'), keys: radius('.lg-key').every(r => r === 200),
          google: [google.backgroundColor, google.borderTopColor, google.borderTopWidth, google.color, google.height, google.width], logo: [...document.querySelectorAll('.ro-login-google-icon path')].map(p => p.getAttribute('fill')),
          discord: [discord.backgroundColor, discord.color, discord.height, discord.width], symbol: css('.ro-login-discord-icon path').fill,
          canvas: [css('.lg-canvas').pointerEvents, document.querySelector('.lg-canvas').getAttribute('aria-hidden')],
          names: ['#username', '#password', '#passwordConfirm'].map(q => [document.querySelector(q).autocomplete, document.querySelector(q).labels[0].textContent.trim()]),
        };
      });
      assert.deepEqual(s.under, ['rgba(0, 0, 0, 0)', 'none', false, 'none', 'none'], 'a piece over the canvas draws nothing itself: no fill, no blur layer, no rim');
      for (const over of s.over) assert.deepEqual(over, [true, true, true, '28px'], 'glass on DOM');
      assert.deepEqual([...new Set(s.panels)], [28]); assert.deepEqual([...new Set(s.fields)], [16]); assert.ok(s.keys, 'keys are pills');
      assert.deepEqual(s.google.slice(0, 4), ['rgb(255, 255, 255)', 'rgb(116, 119, 117)', '1px', 'rgb(31, 31, 31)'], 'Google light theme');
      assert.deepEqual(s.logo, ['#EA4335', '#4285F4', '#FBBC05', '#34A853'], 'the G keeps its colours');
      assert.deepEqual(s.discord.slice(0, 2), ['rgb(88, 101, 242)', 'rgb(255, 255, 255)'], 'Discord Blurple'); assert.equal(s.symbol, 'rgb(255, 255, 255)');
      assert.deepEqual(s.google.slice(4), s.discord.slice(2), 'both the same size');
      assert.deepEqual(s.canvas, ['none', 'true'], 'the canvas takes no taps and is not read out');
      assert.deepEqual(s.names, [['username', '帳號'], ['current-password', '密碼'], ['new-password', '密碼確認']], 'autofill and labels');
      const lit = await page.evaluate(() => {
        for (const id of ['authLoading', 'connectionLock']) document.getElementById(id).classList.add('hidden');
        const key = document.getElementById('loginSubmit'), at = () => { const r = key.getBoundingClientRect(); return globalThis.__pixels(document.querySelector('.lg-canvas'), [[r.left + r.width / 2, r.top + 12]])[0]; };
        const after = (lit, looks) => { key.style.setProperty('--lg-lit', lit); key.dispatchEvent(new Event('transitionstart', { bubbles: true })); globalThis.__tick(34, looks); return at(); }; // a real press shrinks the key: that is the event
        return [after('0', 1), after('1', 1), after('1', 9), after('0', 2), after('0', 40)];
      });
      const [rest, rising, full, fading, off] = lit.map(luminance);
      assert.ok(full > rest * 1.25, `lit ${lit[2]} over ${lit[0]}`); assert.ok(rest < rising && rising < full && off < fading && fading < full, `eased up and down: ${lit.map(l => luminance(l).toFixed(3))}`);
      assert.ok(Math.abs(off - rest) < 0.02, 'and back to what it was');
    });
  },
};
