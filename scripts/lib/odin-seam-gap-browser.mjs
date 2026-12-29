/* eslint-disable no-undef -- page.evaluate bodies run in the page */
/* oxlint-disable typescript/unbound-method, typescript/no-deprecated -- the counting hook wraps document.createElement itself */
// G8L-211 真瀏覽器像素判定：LOG 鋸齒邊與奧丁牆面之間，不得直接看到地圖。
// 地圖換成純洋紅，用像素「洋紅成分」判定；真 CSS、真按鈕、真 Canvas2D、手動時鐘（無 sleep）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const read = file => fs.readFileSync(new URL(file, dashboard), 'utf8');
export const productSource = () => read('odin-eye.js');
export const seamSource = () => read('odin-eye-seam.js');
export const glowSource = () => read('odin-eye-glow.js');
export const indexSource = () => read('index.html');
// 照 index.html 的載入清單：新檔漏掛 script 等於封邊沒上線，判定要跟著紅。
export const eyeScripts = (html = indexSource()) => [...html.matchAll(/<script src="\/(odin-eye[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== 'odin-eye.js');
// 看得到地圖的門檻：min(R,B)-G，純地圖是 255，25≈一成地圖；主題色、牆面、LOG 玻璃與文字都低於此值。
// 11/30 以前地圖上還蓋著傷害層 62% 玻璃，純地圖只有 92、門檻 20（兩成）；那層玻璃拿掉後（odin-eye.css .odin-eye-damage）照一成算，比以前嚴。
export const MAP_SHARE = 25;
const ISLAND_SHARE = 55; // 孤島看的是「一塊看得出來的地圖」：照以前的兩成（20/92＝55/255）
export const EDGE_BAND_CSS = 2;
const STRIP_STEP = 69; // 面板邊緣比往內 3px 多出這麼多地圖才算落差：以前 25/92，同樣成數＝69/255
const STRIP_MAX_CSS = 6; // LOG 尖端碰到面板邊時有幾 px 是真的落差
export const VIEWPORTS = [
  { name: 'iphone-390', width: 390, height: 844, scale: 3, mobile: true, insets: { top: 59, bottom: 34, left: 0, right: 0 } },
  { name: 'iphone-430', width: 430, height: 932, scale: 3, mobile: true, insets: { top: 59, bottom: 34, left: 0, right: 0 } },
  { name: 'iphone-user-shot', width: 390, height: 774, scale: 3, mobile: true, insets: { top: 0, bottom: 34, left: 0, right: 0 } },
  { name: 'desktop-1280', width: 1280, height: 800, scale: 1, mobile: false, insets: null },
];
// 階段＝開眼過場各點、穩態、關眼過場各點；毫秒是相鄰兩點的時鐘增量。
export const PHASES = [
  ['open-240', 240], ['open-480', 240], ['open-960', 480], ['open-1400', 440], ['steady', 3400],
  ['toggle'], ['close-180', 180], ['close-360', 180], ['close-540', 180], ['close-720', 180],
];

function fixtureHtml(rows) {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  if (!combat || !sheets.includes('odin-eye.css')) throw Error('index.html anchors moved');
  const styles = sheets.map(file => `<style>${read(file)}</style>`).join('');
  const kinds = ['hurt', 'system', 'route'];
  const lines = Array.from({ length: rows }, (_, i) => `<div class="event ${kinds[i % 3]}"><small>12:46:${String(i).padStart(2, '0')}</small><span>[攻擊] 攻擊 波利 造成 249 傷害</span></div>`).join('');
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${styles}
    <style>html,body{background:#808080!important}</style></head><body>
    <main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}${lines}</div></section></section></main></body></html>`;
}

export async function seamPage(browser, viewport, { code = productSource(), seam = seamSource(), scripts = eyeScripts(), glow = null, rows = 28, stored = false, init = null } = {}) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: viewport.scale, isMobile: viewport.mobile, hasTouch: viewport.mobile });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (viewport.insets) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: viewport.insets });
  if (process.env.ODIN_SEAM_CPU_THROTTLE) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.ODIN_SEAM_CPU_THROTTLE) }); // 負載重跑證據用
  await page.setContent(fixtureHtml(rows));
  // 全版位移與全螢幕漣漪是核准的過場特效，會讓幾何座標失準；同 #566 隔離，只看碎片合成。
  await page.addStyleTag({ content: '.combat-window{filter:none!important;transform:none!important}.odin-eye-post{display:none!important}' });
  await page.evaluate(stored => {
    let clock = 1000, id = 0;
    const queue = new Map(), counts = { drawImage: 0, fill: 0, stroke: 0, clip: 0, getImageData: 0, createGradient: 0, offsetRead: 0, createCanvas: 0 };
    const proto = CanvasRenderingContext2D.prototype;
    for (const [name, key] of [['drawImage', 'drawImage'], ['fill', 'fill'], ['stroke', 'stroke'], ['clip', 'clip'], ['getImageData', 'getImageData'], ['createLinearGradient', 'createGradient'], ['createRadialGradient', 'createGradient']]) {
      const original = proto[name];
      proto[name] = function (...args) { counts[key]++; return original.apply(this, args); };
    }
    for (const name of ['offsetWidth', 'offsetHeight', 'offsetLeft', 'offsetTop']) {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get() { counts.offsetRead++; return original.get.call(this); } });
    }
    const create = document.createElement;
    document.createElement = function (...args) { if (String(args[0]).toLowerCase() === 'canvas') counts.createCanvas++; return create.apply(this, args); };
    const sentinel = create.call(document, 'canvas');
    sentinel.width = sentinel.height = 400;
    const g = sentinel.getContext('2d'); g.fillStyle = '#ff00ff'; g.fillRect(0, 0, 400, 400);
    const stage = { canvas: sentinel, active: () => true, size() {}, syncVolume() {} };
    window.fixture = {
      counts,
      options: {
        now: () => clock,
        requestAnimationFrame: fn => { queue.set(++id, fn); return id; },
        cancelAnimationFrame: key => queue.delete(key),
        storage: stored ? { getItem: () => '1', setItem() {} } : null,
        scene: { setActive() {}, draw() {}, destroy() {} },
        live: () => ({ map: 'fixture', playerX: 200, playerY: 200, monsters: [], players: [] }),
        // 12/02 起眼睛自己不畫地圖，谷底就是 Legacy 舞台的畫布：純洋紅的畫布當舞台，眼睛照正式的方式擺位置與裁切。
        legacyScene: () => stage,
      },
      step(ms) { clock += ms; const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); },
    };
  }, stored);
  for (const file of scripts) await page.addScriptTag({ content: file === 'odin-eye-seam.js' ? seam : file === 'odin-eye-glow.js' && glow ? glow : read(file) });
  await page.addScriptTag({ content: code });
  if (init) await page.evaluate(init); // 掛載前改 fixture.options（例如計數世界讀取）
  await page.evaluate(() => { window.eye = window.roOdinEye.mount(window.fixture.options); });
  // R4b（12/05 使用者）：按鈕在過場跑完前不收（odin-eye-full.test.ts「R4b 過場跑完才收下一下」驗）。
  // 本檔驗接縫像素與每幀成本，走控制器的 toggle()（半開↔關、過場中反向），與原本「半開時連按兩下」同一條 close()／open() 路徑。
  page.toggle = () => page.evaluate(() => { window.eye.toggle(); });
  page.step = ms => page.evaluate(value => window.fixture.step(value), ms);
  return page;
}

// 瀏覽器內逐裝置像素分類。幾何（三角形、S、前沿）只用來分區，判定一律看實際截圖的顏色。
async function classify({ data, band, share, STRIP_STEP, ISLAND_SHARE }) {
  const f = window.eye.field(), logEl = document.getElementById('log');
  const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
  const w = img.width, h = img.height, k = w / logEl.getBoundingClientRect().width;
  const canvas = paint => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.scale(k, k); paint(g);
    return g.getImageData(0, 0, w, h).data;
  };
  const trace = (g, list) => { g.beginPath(); for (const s of list) { g.moveTo(s.p[0][0], s.p[0][1]); g.lineTo(s.p[1][0], s.p[1][1]); g.lineTo(s.p[2][0], s.p[2][1]); g.closePath(); } };
  const keep = f.shards.filter(s => !s.rev);
  const px = canvas(g => g.drawImage(img, 0, 0, w / k, h / k));
  const rev = canvas(g => { trace(g, f.revShards); g.fill(); });
  const near = canvas(g => { g.lineWidth = band * 2; g.lineJoin = 'round'; trace(g, keep); g.fill(); g.stroke(); });
  const revNear = canvas(g => { g.lineWidth = band * 2; g.lineJoin = 'round'; trace(g, f.revShards); g.fill(); g.stroke(); });
  const radius = Number(/transparent ([\d.]+)px/.exec(logEl.style.maskImage)?.[1] ?? Infinity);
  const seen = new Uint8Array(w * h), isMap = new Uint8Array(w * h);
  const out = { w, h, k, radius: Number.isFinite(radius) ? radius : null, sliver: 0, edge: 0, glass: 0, mapPixels: 0, sliverSamples: 0, edgeSamples: 0, glassSamples: 0, examples: [] };
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const j = i * 4, seenMap = Math.min(px[j], px[j + 2]) - px[j + 1], map = seenMap >= share;
      const cx = (x + 0.5) / k, cy = (y + 0.5) / k, r = Math.hypot(cx - f.W, cy);
      const inRev = rev[j + 3] === 255, isNear = near[j + 3] > 0, open = inRev && r < radius - 2;
      if (map) out.mapPixels++;
      if (seenMap >= ISLAND_SHARE) isMap[i] = 1;
      // sliver：揭露區但在邊界的 LOG 側；edge：緊貼 LOG 鋸齒邊的帶；glass：LOG 玻璃蓋著的區域。
      const cls = open && f.S(cx, cy) >= 1 ? 'sliver' : open && isNear ? 'edge' : revNear[j + 3] === 0 || r > radius + 3 ? 'glass' : null; // 前沿外 2px 是防 alpha 洞的搭接，再加 1px 反鋸齒
      if (!cls) continue;
      out[cls + 'Samples']++;
      if (map) { out[cls]++; if (out.examples.length < 6) out.examples.push([cls, Math.round(cx), Math.round(cy), px[j], px[j + 1], px[j + 2]]); }
    }
  // 面板邊緣條帶：最外圈的地圖成分比往內 3px 高出一截（牆面貼圖沒鋪到邊），取最長連續段（CSS px）。
  const inset = Math.round(3 * k), mapValue = (x, y) => { const j = (y * w + x) * 4; return Math.min(px[j], px[j + 2]) - px[j + 1]; };
  const stripAt = (x, y, ix, iy) => mapValue(x, y) >= share && mapValue(x, y) - Math.max(0, mapValue(ix, iy)) >= STRIP_STEP;
  const longest = (count, hit) => { let best = 0, run = 0; for (let i = 0; i < count; i++) { run = hit(i) ? run + 1 : 0; best = Math.max(best, run); } return best; };
  out.strip = Math.round(Math.max(
    longest(w, x => stripAt(x, 0, x, inset)),
    longest(w, x => stripAt(x, h - 1, x, h - 1 - inset)),
    longest(h, y => stripAt(w - 1, y, w - 1 - inset, y)),
  ) / k);
  // 不與主要谷底相連的地圖塊＝夾在 LOG 與牆面之間的孤島。
  const sizes = [];
  for (let i = 0; i < w * h; i++) {
    if (!isMap[i] || seen[i]) continue;
    let size = 0; const stack = [i]; seen[i] = 1;
    while (stack.length) {
      const c = stack.pop(); size++;
      const x = c % w;
      for (const n of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) {
        if (n < 0 || n >= w * h || !isMap[n] || seen[n]) continue;
        seen[n] = 1; stack.push(n);
      }
    }
    sizes.push(size);
  }
  sizes.sort((a, b) => b - a);
  const islands = sizes.slice(1).filter(v => v >= (3 * k) ** 2);
  out.islands = islands.length;
  out.islandPixels = islands.reduce((a, b) => a + b, 0);
  out.mapShare = Number((out.mapPixels / (w * h)).toFixed(4));
  return out;
}

const readLayout = () => {
  const edge = el => { const r = el?.getBoundingClientRect(); return r && { x: r.x, y: r.y, w: r.width, h: r.height }; };
  return { log: edge(document.getElementById('log')), win: edge(document.querySelector('.combat-window')), under: edge(document.querySelector('canvas.odin-eye-under')), over: edge(document.querySelector('canvas.odin-eye-over')) };
};

export async function measurePhase(page, name, evidenceDir, prefix) {
  const png = await page.screenshot({ clip: await page.locator('#log').boundingBox() });
  if (evidenceDir) fs.writeFileSync(path.join(evidenceDir, `${prefix}-${name}.png`), png);
  const stats = await page.evaluate(classify, { data: png.toString('base64'), band: EDGE_BAND_CSS, share: MAP_SHARE, STRIP_STEP, ISLAND_SHARE });
  return { phase: name, ...stats, layout: await page.evaluate(readLayout) };
}

export async function sweep(browser, viewport, { code, seam, scripts, evidenceDir, label = 'run' } = {}) {
  const page = await seamPage(browser, viewport, { code, seam, scripts });
  const results = [];
  try {
    await page.toggle();
    for (const [name, ms] of PHASES) {
      if (name === 'toggle') { await page.toggle(); continue; }
      await page.step(ms);
      results.push(await measurePhase(page, name, evidenceDir, `${label}-${viewport.name}`));
    }
  } finally { await page.context().close(); }
  return results;
}

// 掛載前包住發光小圖：數貼了幾個字、做了幾張小圖（頁面裡執行）。
const countRunes = () => {
  const glow = window.roOdinEyeGlow, counts = window.fixture.counts;
  counts.runeDraw = counts.runeSprite = 0; window.runeBudget = glow.BUDGET;
  window.roOdinEyeGlow = { ...glow, create(makeCanvas, font) {
    const made = glow.create((...size) => { counts.runeSprite++; return makeCanvas(...size); }, font);
    return { ...made, rune(...args) { const drawn = made.rune(...args); if (drawn) counts.runeDraw++; return drawn; } };
  } };
};

// 開眼後每幀的畫布／DOM 計數（模擬效能驗收）：只計 rAF 內的呼叫，排除建置。
// 盧恩字的發光小圖（odin-eye-glow.js，12/02：字先畫成小圖再貼，取代每字每幀的陰影）另外算：字是亂數長出來的，張數不固定。
// runeDraw＝這幀用小圖貼的字；runeSprite＝這幀新做的小圖；runeSpriteMax＝最多的一幀做了幾張。drawImage、createCanvas 已扣掉它們。
export async function frameCounts(browser, viewport, { code, glow } = {}) {
  const page = await seamPage(browser, viewport, { code, glow, init: `(${countRunes})()` });
  try {
    await page.toggle();
    await page.step(5000);
    return await page.evaluate(() => {
      const c = window.fixture.counts, before = { ...c }, frames = 30;
      let runeSpriteMax = 0;
      for (let i = 0; i < frames; i++) { const made = c.runeSprite; window.fixture.step(16); runeSpriteMax = Math.max(runeSpriteMax, c.runeSprite - made); }
      const sum = Object.fromEntries(Object.keys(c).map(key => [key, c[key] - before[key]]));
      sum.drawImage -= sum.runeDraw; sum.createCanvas -= sum.runeSprite;
      return { ...Object.fromEntries(Object.entries(sum).map(([key, n]) => [key, n / frames])), runeSpriteMax, runeBudget: window.runeBudget };
    });
  } finally { await page.context().close(); }
}

// 規則：LOG 鋸齒邊外緣、輪廓的 LOG 側、LOG 玻璃底下、面板最外圈，都不得看到地圖；穩態沒有孤島，谷底仍要看得到。
export function assertNoGap(rows) {
  for (const row of rows) {
    const label = `${row.phase} ${JSON.stringify(summarize(row))} ${JSON.stringify(row.examples)}`;
    for (const metric of ['sliver', 'edge', 'glass']) assert.equal(row[metric], 0, `${metric} map pixels at ${label}`);
    if (row.phase !== 'steady') continue; // 過場中的前沿圓弧會切出合法的小塊與邊緣落差，只在穩態判
    assert.ok(row.strip <= STRIP_MAX_CSS, `strip map pixels at ${label}`);
    assert.equal(row.islands, 0, `islands map pixels at ${label}`);
    assert.ok(row.sliverSamples > 1000 && row.edgeSamples > 1000 && row.glassSamples > 10000, `nonvacuous samples at ${label}`);
    assert.ok(row.mapShare > 0.25, `the wall must not blanket the valley at ${label}`);
  }
}

// 牆面封邊只准落在崩掉的三角形內：離崩掉區與隆起都夠遠的 LOG 玻璃，開眼前後不得變暗。
export async function logGlassDarkened(browser, viewport, { code, seam } = {}) {
  const page = await seamPage(browser, viewport, { code, seam, rows: 0 });
  try {
    const clip = await page.locator('#log').boundingBox();
    const closed = await page.screenshot({ clip });
    await page.toggle();
    await page.step(5000);
    const opened = await page.screenshot({ clip });
    return await page.evaluate(async ([a, b]) => {
      const load = async data => {
        const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
        return { w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
      };
      const before = await load(a), now = await load(b), f = window.eye.field(), k = before.w / f.W;
      let samples = 0, darkened = 0;
      for (let y = 0, i = 0; y < before.h; y++)
        for (let x = 0; x < before.w; x++, i++) {
          if (f.S((x + 0.5) / k, (y + 0.5) / k) < 60) continue; // 隆起陰影約 34px 內屬既有效果
          samples++;
          const sum = (d, n) => d[n * 4] + d[n * 4 + 1] + d[n * 4 + 2];
          if (sum(now.data, i) < sum(before.data, i) - 30) darkened++;
        }
      return { samples, darkened };
    }, [closed.toString('base64'), opened.toString('base64')]);
  } finally { await page.context().close(); }
}

// 拿不到畫布時 capWall 不動牆面貼圖：逐種缺畫布組合跑（不需瀏覽器），回傳每種結果。
export function capWallWithoutCanvas(seam = seamSource()) {
  const sandbox = {};
  vm.runInNewContext(seam, sandbox);
  const canvas = { getContext: () => ({}) }, noContext = { getContext: () => null };
  const field = { W: 8, H: 8, gw: 4, gh: 4, q: 2, DF: new Float32Array(16), shards: [], revShards: [] };
  return Object.entries({ none: [null, null], 'no-zone': [null, canvas], 'no-full': [canvas, null], 'no-zone-context': [noContext, canvas], 'no-full-context': [canvas, noContext] }).map(([name, canvases]) => {
    const out = { wallTex: 'original' };
    let call = 0, error = null;
    try { sandbox.roOdinEyeSeam.capWall(field, out, () => canvases[call++]); } catch (err) { error = err.message; }
    return { name, wallTex: out.wallTex, error };
  });
}

export const launch = () => chromium.launch({ headless: true });
export const summarize = row => ({ phase: row.phase, sliver: row.sliver, edge: row.edge, glass: row.glass, strip: row.strip, islands: row.islands, mapShare: row.mapShare, radius: row.radius });

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [label = 'run', evidenceDir] = process.argv.slice(2);
  const browser = await launch();
  try {
    for (const viewport of VIEWPORTS) {
      const rows = await sweep(browser, viewport, { evidenceDir, label });
      console.log(viewport.name, JSON.stringify(rows[0].layout));
      console.table(rows.map(summarize));
      if (rows.some(r => r.examples.length)) console.log('examples', JSON.stringify(rows.find(r => r.examples.length).examples));
      console.log('frameCounts', JSON.stringify(await frameCounts(browser, viewport)));
    }
  } finally { await browser.close(); }
}
