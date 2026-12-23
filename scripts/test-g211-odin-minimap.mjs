// G8L-211 explore minimap (12/05 user): Legacy's MiniMap in the eye's top-left corner while fully open, foldable, never in the photo or the video.
// Real Chromium on the real sources (odin-minimap.mjs, game-glass.css, styles.css). Expected values come from roBrowserLegacy, not from the code:
// UI/Components/MiniMap/MiniMapCommon.js:135 zoom steps [1, 10, 6, 3, 2], :405-408 clamped and saved, :443-455 projection (y up, a 128 px canvas over
// the larger side, centred), :486-487 the zoomed source square around the hero, :542 the arrow turned by (direction + 4) * 45 deg with the client's
// direction (Renderer/Entity/Entity.js:303: server 0 north -> 4, 2 west -> 2, 4 south -> 0, 6 east -> 6); the user's asks
// (12/05): only fully open, top-left under the LOG bar, a fold kept in localStorage, not in the photo / video (Legacy's canvas only: the full-screen
// W3 photo is canvas.toBlob, the video canvas.captureStream).
// Every rule has a mutant below (the source changed in memory, served instead of the file): each must turn a scenario red.
// MINIMAP_SHOTS=<dir> also saves the 390x844 open / folded and 844x390 screenshots (corner label: MINIMAP_HEAD).
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const MINIMAP = 'odin-minimap.mjs', CSS = 'game-glass.css';
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/${CSS}"><link rel="stylesheet" href="/odin-eye.css"></head>
<body style="margin:0"><main id="game"><section class="window combat-window" id="win" style="height:520px">
<div class="titlebar log-titlebar" id="bar" style="position:relative;z-index:3"><span>LOG</span><button class="odin-eye-toggle" type="button">ᛟ 奧丁之眼</button></div>
<div class="console" id="log">log</div><canvas id="c" width="300" height="300" style="position:absolute;left:0;top:0;width:100%;height:100%"></canvas></section></main></body></html>`;
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function run(overrides, script, viewport = { width: 390, height: 844 }, options = {}) {
  const ctx = await browser.newContext({ viewport, ...options });
  const page = await ctx.newPage();
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (!path) return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', headers: { 'cache-control': 'no-store' }, body: overrides[path] ?? read(path) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto('http://localhost/');
  try { return await script(page); } finally { await ctx.close(); }
}
// The minimap on the page. pictures: map -> [left colour, right colour] of a 512 px picture (Legacy's bitmap size); asked: every image() call.
async function mount(page, pictures = { prontera: ['#d00000', '#0000d0'] }) {
  await page.evaluate(async pics => {
    const m = await import('/odin-minimap.mjs');
    const picture = ([a, b]) => { const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'); g.fillStyle = a; g.fillRect(0, 0, 256, 512); g.fillStyle = b; g.fillRect(256, 0, 256, 512); return c; };
    Object.assign(window, { m, asked: [] });
    window.make = () => m.createOdinMinimap({ win: document.getElementById('win'), storage: localStorage,
      image: name => { window.asked.push(name); return Promise.resolve(pics[name] ? picture(pics[name]) : null); } });
    window.x = window.make();
    // The eye's own marks (odin-eye.js): class odin-eye-full while full, data-odin-eye open / closing.
    window.eye = (fullOn, phase) => { const w = document.getElementById('win'); w.classList.toggle('odin-eye-full', fullOn); if (phase) w.dataset.odinEye = phase; else delete w.dataset.odinEye; };
    window.px = (x, y) => Array.from(window.x.element.querySelector('canvas').getContext('2d').getImageData(x, y, 1, 1).data);
  }, pictures);
}
const frame = (page, at) => page.evaluate(async a => { window.x.draw({ map: 'prontera', x: 100, y: 100, dir: 0, width: 200, height: 200, ...a }); await new Promise(r => setTimeout(r, 0)); }, at);
const px = (page, x, y) => page.evaluate(([a, b]) => window.px(a, b), [x, y]);
const opaque = p => p[3] > 200, white = p => p[0] > 200 && p[1] > 200 && p[2] > 200 && p[3] > 200;

// R1 shown only fully open (class full and phase open); in the eye's window, flush in the top-left corner (12/06 user: no LOG label, the minimap
// sits in the corner over the title bar's left end), clear of its right side.
const display = async page => {
  await mount(page);
  for (const [fullOn, phase, want] of [[true, 'open', true], [false, 'open', false], [true, 'closing', false], [false, null, false], [true, 'open', true]]) {
    await page.evaluate(([f, p]) => window.eye(f, p), [fullOn, phase]);
    assert.equal(await page.evaluate(() => window.x.state().shown && getComputedStyle(window.x.element).display !== 'none'), want, `full=${fullOn} phase=${phase}`);
  }
  const box = await page.evaluate(() => { const r = e => e.getBoundingClientRect(); return { mm: r(window.x.element), win: r(document.getElementById('win')), bar: r(document.getElementById('bar')), parent: window.x.element.parentElement.id }; });
  assert.equal(box.parent, 'win', 'it lives in the eye window (a full-screen eye takes it along)');
  assert.ok(box.mm.left - box.win.left <= 8 && box.mm.left >= box.win.left, 'left edge');
  assert.ok(box.mm.top >= box.win.top && box.mm.top - box.win.top <= 8, 'flush in the window top-left corner (12/06)');
  assert.equal(Math.round(box.mm.width), 128, 'Legacy\'s 128 px canvas'); assert.ok(box.mm.right < box.win.left + box.win.width / 2, 'the right side stays free');
};
// R2 fold: one button folds to a chip in the same corner and back; fold and zoom are kept (localStorage) for the next page; zoom clamps.
const fold = async page => {
  await mount(page); await page.evaluate(() => window.eye(true, 'open'));
  const open = await page.evaluate(() => window.x.element.getBoundingClientRect().toJSON());
  await page.click('.odin-minimap-fold');
  const s = await page.evaluate(() => ({ st: window.x.state(), r: window.x.element.getBoundingClientRect().toJSON(), canvas: getComputedStyle(window.x.element.querySelector('canvas')).display, label: document.querySelector('.odin-minimap-fold').getAttribute('aria-label') }));
  assert.equal(s.st.folded, true); assert.equal(s.canvas, 'none'); assert.equal(s.label, '展開小地圖');
  assert.ok(Math.abs(s.r.left - open.left) < 1 && Math.abs(s.r.top - open.top) < 1 && s.r.height < 40, 'a small chip in the same corner');
  await page.click('.odin-minimap-fold');
  assert.equal((await page.evaluate(() => window.x.state())).folded, false);
  await page.click('.odin-minimap-fold');
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem(window.m.STORAGE_KEY))), { folded: true, zoom: 0 });
  await page.reload(); await mount(page); await page.evaluate(() => window.eye(true, 'open'));
  assert.equal((await page.evaluate(() => window.x.state())).folded, true, 'the next page starts folded');
  await page.click('.odin-minimap-fold');
  for (let i = 0; i < 6; i++) await page.click('.odin-minimap-plus');
  assert.equal((await page.evaluate(() => window.x.state())).zoom, 4, 'zoom stops at the last step');
  await page.click('.odin-minimap-minus');
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem(window.m.STORAGE_KEY))), { folded: false, zoom: 3 });
  for (let i = 0; i < 6; i++) await page.click('.odin-minimap-minus');
  assert.equal((await page.evaluate(() => window.x.state())).zoom, 0, 'zoom stops at the whole map');
  for (const bad of ['{', '{"folded":"yes","zoom":9}', '{"zoom":-1}', 'null']) {
    await page.evaluate(v => localStorage.setItem(window.m.STORAGE_KEY, v), bad);
    assert.deepEqual(await page.evaluate(() => { const y = window.make(); const st = y.state(); y.destroy(); return [st.folded, st.zoom]; }), [false, 0], `stored ${bad}`);
  }
};
// R3 Legacy's drawing: projection, arrow turn, picture square; the picture asked once per map; nothing drawn (or asked) folded or hidden.
const draw = async page => {
  await mount(page);
  await frame(page, {});
  assert.deepEqual(await page.evaluate(() => window.asked), [], 'hidden: nothing asked');
  await page.evaluate(() => window.eye(true, 'open'));
  await page.evaluate(() => localStorage.clear());
  // Map 200 x 100: the larger side fills 128 px, the shorter is centred (start_y = -32): hero (100, 50) at (64, 64); y grows up.
  await frame(page, { map: 'nowhere', x: 100, y: 50, width: 200, height: 100, dir: 4 });
  assert.ok(opaque(await px(page, 64, 60)) && !opaque(await px(page, 64, 68)), 'north (client 4): the tip above the hero');
  await frame(page, { map: 'nowhere', x: 100, y: 50, width: 200, height: 100, dir: 0 });
  assert.ok(opaque(await px(page, 64, 68)) && !opaque(await px(page, 64, 60)), 'south (client 0): the tip below');
  await frame(page, { map: 'nowhere', x: 100, y: 50, width: 200, height: 100, dir: 6 });
  assert.ok(opaque(await px(page, 68, 64)) && !opaque(await px(page, 60, 64)), 'east (client 6): the tip to the right');
  await frame(page, { map: 'nowhere', x: 100, y: 50, width: 200, height: 100, dir: 2 });
  assert.ok(opaque(await px(page, 60, 64)) && !opaque(await px(page, 68, 64)), 'west (client 2): the tip to the left');
  assert.ok(white(await px(page, 64, 63)), 'a white arrow');
  await frame(page, { map: 'nowhere', x: 150, y: 75, width: 200, height: 100, dir: 4 });
  assert.ok(opaque(await px(page, 96, 48)) && !opaque(await px(page, 64, 64)), 'hero (150, 75) at (96, 48): y up, x right');
  // The picture: whole map at zoom 0; a zoomed square around the hero (left half red, right half blue).
  for (let i = 0; i < 5; i++) await frame(page, { x: 30, y: 100 });
  assert.deepEqual(await page.evaluate(() => window.asked), ['nowhere', 'prontera'], 'one ask per map, not per frame');
  let p = await px(page, 2, 64);
  const q = await px(page, 125, 64);
  assert.ok(p[0] > 200 && p[2] < 50 && q[2] > 200 && q[0] < 50, 'zoom 0: the whole picture, left red, right blue');
  await page.click('.odin-minimap-plus'); await page.click('.odin-minimap-plus'); await page.click('.odin-minimap-plus'); await page.click('.odin-minimap-plus');
  await frame(page, { x: 30, y: 100 }); p = await px(page, 125, 64);
  assert.ok(p[0] > 200 && p[2] < 50, 'zoom 2: around a hero far left only red');
  await frame(page, { x: 170, y: 100 }); p = await px(page, 2, 64);
  assert.ok(p[2] > 200 && p[0] < 50, 'zoom 2: around a hero far right only blue');
  assert.ok(white(await px(page, 64, 63)), 'zoomed: the hero is the centre');
  await frame(page, { map: 'izlude' }); await frame(page, { map: 'prontera' });
  assert.deepEqual(await page.evaluate(() => window.asked), ['nowhere', 'prontera', 'izlude', 'prontera'], 'each map change asks once (MiniMap.setMap)');
  await page.click('.odin-minimap-fold');
  await frame(page, { map: 'geffen' });
  assert.deepEqual(await page.evaluate(() => window.asked).then(a => a.length), 4, 'folded: nothing drawn, nothing asked');
};
// R6 (g211-fps-main): Legacy draws all of it every frame (MiniMapCommon.js:209); the same numbers give the same picture, so a frame with none of them changed
// leaves the canvas alone. Whatever Legacy's own whole pixels (| 0) show moving, turning or zooming is drawn at once, and so is a picture that arrives late.
const still = async page => {
  await mount(page); await page.evaluate(() => {
    window.eye(true, 'open'); localStorage.clear(); window.draws = 0;
    const g = window.x.element.querySelector('canvas').getContext('2d'), clear = g.clearRect;
    g.clearRect = function (...a) { window.draws++; return clear.apply(this, a); };
  });
  const drawn = async at => { const n = await page.evaluate(() => window.draws); await frame(page, at); return await page.evaluate(() => window.draws) - n; };
  assert.equal(await drawn({}), 1, 'the first frame'); assert.equal(await drawn({}), 1, 'the picture arrived'); assert.equal(await drawn({}), 0, 'nothing changed');
  for (const at of [{ x: 104 }, { x: 104, y: 96 }, { x: 104, y: 96, dir: 3 }, {}]) { assert.equal(await drawn(at), 1, `changed: ${JSON.stringify(at)}`); assert.equal(await drawn(at), 0, `and once: ${JSON.stringify(at)}`); }
  assert.equal(await drawn({ x: 100.2 }), 0, 'a fifth of a cell moves no pixel of the whole map');
  await page.click('.odin-minimap-plus'); assert.equal(await drawn({}), 1, 'zoomed'); assert.equal(await drawn({}), 0);
  assert.equal(await drawn({ x: 100.5 }), 1, 'zoomed in, half a cell moves the picture under the hero'); assert.equal(await drawn({ x: 100.5, y: 100.5 }), 1);
  let again = 0; for (let i = 0; i < 120; i++) again += await drawn({ x: 100.5, y: 100.5 });
  assert.equal(again, 2, 'and once every 60 frames whatever happens (a phone may drop the canvas of a page that was away)');
};
// R4 the photo and the video: they take Legacy's canvas (here #c) only; the minimap never draws there and is not that canvas.
const capture = async page => {
  await mount(page); await page.evaluate(() => window.eye(true, 'open'));
  const shot = () => page.evaluate(() => { const c = document.getElementById('c'); return c.toDataURL('image/png'); });
  await page.evaluate(() => { const g = document.getElementById('c').getContext('2d'); g.fillStyle = '#3a7a3a'; g.fillRect(0, 0, 300, 300); });
  const before = await shot();
  for (let i = 0; i < 4; i++) await frame(page, { dir: i * 2 });
  assert.ok(opaque(await px(page, 64, 64)), 'the minimap did draw');
  assert.equal(await shot(), before, 'the game canvas (photo / video source) holds no minimap pixel');
  assert.equal(await page.evaluate(() => window.x.element.contains(document.getElementById('c')) || window.x.element.querySelector('canvas') === document.getElementById('c')), false);
};

// R5 full screen (odin-fullscreen.mjs, merged #759): the minimap goes with the eye's window to the screen's top-left corner, clear of the full-screen
// buttons; the photo button's real download (Legacy's canvas, here #c) holds no minimap pixel.
const GREEN = [58, 122, 58];
const fsMount = page => page.evaluate(async () => {
  const g = document.getElementById('c').getContext('2d'); g.fillStyle = '#3a7a3a'; g.fillRect(0, 0, 300, 300);
  const { createOdinFullscreen } = await import('/odin-fullscreen.mjs');
  window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => document.getElementById('c') });
});
const rects = page => page.evaluate(() => { const r = s => document.querySelector(s)?.getBoundingClientRect().toJSON(); return { mm: r('.odin-minimap'), bar: r('.odin-fs-bar'), mode: window.fs.mode(), fs: document.documentElement.classList.contains('odin-fs') }; });
const fullscreenTall = async page => {
  await mount(page); await fsMount(page); await page.evaluate(() => window.eye(true, 'open'));
  let r = await rects(page);
  assert.equal(r.mode, 'window'); assert.ok(r.mm.right < r.bar.left, 'in the window: clear of the full-screen button');
  await page.click('.odin-fs-full');
  r = await rects(page);
  assert.equal(r.mode, 'portrait'); assert.equal(r.fs, true);
  assert.ok(r.mm.top >= 0 && r.mm.top <= 12 && r.mm.left >= 0 && r.mm.left <= 10, `portrait full screen: the screen's top-left (${r.mm.left}, ${r.mm.top})`);
  assert.ok(r.mm.right < r.bar.left, 'clear of the close / turn buttons');
  assert.equal(await page.evaluate(() => window.x.state().shown), true);
};
const fullscreenWide = async page => {
  await mount(page); await fsMount(page); await page.evaluate(() => window.eye(true, 'open'));
  const r = await rects(page);
  assert.equal(r.mode, 'landscape', 'a turned phone opens landscape full screen');
  assert.ok(r.mm.top >= 0 && r.mm.top <= 12 && r.mm.left >= 0 && r.mm.left <= 10, 'landscape full screen: the top-left corner');
  assert.ok(r.mm.right < r.bar.left, 'clear of the photo / video / turn / close buttons');
  for (let i = 0; i < 3; i++) await frame(page, { dir: i * 2 });
  assert.ok(opaque(await px(page, 64, 64)), 'the minimap is drawn on screen');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('.odin-fs-photo')]);
  const bytes = readFileSync(await download.path()).toString('base64');
  const odd = await page.evaluate(async ([b64, green]) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob(), bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - green[0]) > 2 || Math.abs(d[i + 1] - green[1]) > 2 || Math.abs(d[i + 2] - green[2]) > 2) n++;
    return { n, w: bmp.width };
  }, [bytes, GREEN]);
  assert.equal(odd.w, 300, 'the photo is the Legacy canvas'); assert.equal(odd.n, 0, 'the photo holds no minimap pixel');
};

const SHOTS = process.env.MINIMAP_SHOTS, HEAD = process.env.MINIMAP_HEAD ?? 'local';
// Screenshots: a stand-in field and a stand-in picture (the deployed minimap library is private, not in the repo); real CSS, real module.
const look = async (page, name, folded, fs = null) => {
  await mount(page, {});
  await page.evaluate(([f, head]) => {
    const g = document.getElementById('c'); g.width = innerWidth; g.height = 520; const c = g.getContext('2d');
    c.fillStyle = '#5f8a4a'; c.fillRect(0, 0, g.width, g.height); c.fillStyle = '#b8a27a'; c.fillRect(0, 300, g.width, 40); c.fillRect(180, 0, 40, g.height);
    const pic = document.createElement('canvas'); pic.width = pic.height = 512; const p = pic.getContext('2d');
    p.fillStyle = '#7f9a6a'; p.fillRect(0, 0, 512, 512); p.fillStyle = '#d8c9a0'; p.fillRect(0, 236, 512, 40); p.fillRect(236, 0, 40, 512);
    p.fillStyle = '#9a7e5a'; for (const [x, y] of [[80, 80], [340, 80], [80, 340], [340, 340]]) p.fillRect(x, y, 90, 90);
    p.fillStyle = '#fff'; p.font = 'bold 36px sans-serif'; p.fillText('測試替身圖', 150, 470);
    window.x.destroy(); window.x = window.m.createOdinMinimap({ win: document.getElementById('win'), storage: localStorage, image: () => Promise.resolve(pic) });
    window.eye(true, 'open'); if (f) document.querySelector('.odin-minimap-fold').click();
    const tag = document.createElement('div'); tag.textContent = `head ${head}`; tag.style.cssText = 'position:fixed;right:4px;bottom:4px;font:11px monospace;color:#fff;background:#000a;padding:1px 4px;z-index:99';
    document.body.append(tag);
  }, [folded, HEAD]);
  if (fs) { await page.evaluate(async () => { const m = await import('/odin-fullscreen.mjs'); window.fs = m.createOdinFullscreen({ win: document.getElementById('win'), canvas: () => document.getElementById('c') }); }); if (fs === 'portrait') await page.click('.odin-fs-full'); }
  await frame(page, { x: 120, y: 90, dir: 7 });
  await frame(page, { x: 120, y: 90, dir: 7 });
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

const SCENARIOS = { display, fold, draw, still, capture };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`minimap ${name}`, { timeout: 60000 }, () => run({}, scenario));
const WIDE = [{ width: 844, height: 390 }, { hasTouch: true, isMobile: true, acceptDownloads: true }];
void test('minimap fullscreenTall', { timeout: 60000 }, () => run({}, fullscreenTall));
void test('minimap fullscreenWide', { timeout: 60000 }, () => run({}, fullscreenWide, ...WIDE));
if (SHOTS) {
  void test('minimap shots', { timeout: 60000 }, async () => {
    await run({}, page => look(page, 'minimap-open-390x844', false));
    await run({}, page => look(page, 'minimap-folded-390x844', true));
    await run({}, page => look(page, 'minimap-open-844x390', false), { width: 844, height: 390 });
    await run({}, page => look(page, 'minimap-fullscreen-portrait-390x844', false, 'portrait'));
    await run({}, page => look(page, 'minimap-fullscreen-landscape-844x390', false, 'landscape'), ...WIDE);
  });
}

const mutate = (path, from, to) => { const source = read(path); assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return { [path]: source.replace(from, () => to) }; };
const MUTANTS = {
  showsHalfOpen: [mutate(MINIMAP, "shown = win?.classList.contains('odin-eye-full') === true && ", 'shown = '), display],
  closingCountsAsFull: [mutate(MINIMAP, "win.dataset.odinEye === 'open'", 'true'), display],
  topRightCorner: [mutate(CSS, 'left: 6px; top: 6px;', 'right: 6px; top: 6px;'), display],
  underTitleBar: [mutate(CSS, 'left: 6px; top: 6px;', 'left: 6px; top: 34px;'), display],
  bodyNotEye: [mutate(MINIMAP, 'parent?.append(layer);', 'doc.body.append(layer);'), display],
  foldNotSaved: [mutate(MINIMAP, '{ folded = !folded; save(); paintFold(); }', '{ folded = !folded; paintFold(); }'), fold],
  storageIgnored: [mutate(MINIMAP, 'let { folded, zoom } = readStored(storage)', 'let { folded, zoom } = readStored(null)'), fold],
  zoomUnclamped: [mutate(MINIMAP, 'zoom = Math.max(0, Math.min(ZOOM_FACTOR.length - 1, zoom + step));', 'zoom = zoom + step;'), fold],
  badZoomKept: [mutate(MINIMAP, ' && v.zoom >= 0 && v.zoom < ZOOM_FACTOR.length', ''), fold],
  foldLabelStuck: [mutate(MINIMAP, "folded ? '展開小地圖' : '收起小地圖'", "'收起小地圖'"), fold],
  arrowUnturned: [mutate(MINIMAP, '(at.dir + 4) * 45', 'at.dir * 45'), draw],
  yDown: [mutate(MINIMAP, 'py = z === 1 ? (startY + SIZE - at.y * f) | 0', 'py = z === 1 ? (startY + at.y * f) | 0'), draw],
  notCentred: [mutate(MINIMAP, 'startY = ((at.height - max) / 2) * f', 'startY = 0'), draw],
  askEveryFrame: [mutate(MINIMAP, 'if (at.map !== map) setMap(at.map);', 'setMap(at.map);'), draw],
  zoomIgnored: [mutate(MINIMAP, 'if (z === 1) ctx.drawImage(picture, 0, 0, SIZE, SIZE);', 'if (true) ctx.drawImage(picture, 0, 0, SIZE, SIZE);'), draw],
  stillRedraws: [mutate(MINIMAP, 'if (++kept < AGAIN && now.every((v, i) => v === was[i])) return;', ''), still],
  neverAgain: [mutate(MINIMAP, '++kept < AGAIN && now', 'now'), still],
  latePictureKept: [mutate(MINIMAP, '[picture, sx, sy, px, py, at.dir]', '[sx, sy, px, py, at.dir]'), still],
  turnKept: [mutate(MINIMAP, '[picture, sx, sy, px, py, at.dir]', '[picture, sx, sy, px, py]'), still],
  walkKept: [mutate(MINIMAP, '[picture, sx, sy, px, py, at.dir]', '[picture, sx, sy, at.dir]'), still],
  zoomedWalkKept: [mutate(MINIMAP, '[picture, sx, sy, px, py, at.dir]', '[picture, px, py, at.dir]'), still],
  drawsFolded: [mutate(MINIMAP, 'if (!shown || folded || !at?.map) return;', 'if (!at?.map) return;'), draw],
  fsNotLifted: [mutate(CSS, 'html.odin-fs #game .combat-window > .odin-minimap { top: calc(8px + env(safe-area-inset-top));', 'html.odin-fs #game .combat-window > .odin-minimap { top: 34px;'), fullscreenTall],
  photoHasMinimap: [mutate(MINIMAP, "ctx = canvas.getContext('2d')", "ctx = (doc.getElementById('c') ?? canvas).getContext('2d')"), fullscreenWide],
  drawsOnGameCanvas: [mutate(MINIMAP, "ctx = canvas.getContext('2d')", "ctx = (doc.getElementById('c') ?? canvas).getContext('2d')"), capture],
};
for (const [name, [overrides, scenario]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 60000 }, async () => {
  await assert.rejects(run(overrides, scenario), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
