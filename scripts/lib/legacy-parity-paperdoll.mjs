/* eslint-disable no-undef -- page.evaluate bodies run in the browser (scripts/lib/legacy-parity-page.mjs) */
// G8L-211 G4: pixel parity of the 2D paperdoll (選角／裝備頁／排行榜, ops/ro-stack/dashboard/appearance-paperdoll.mjs) against roBrowserLegacy's
// own paperdoll path, both run in one real Chromium page on the same SPR/ACT bytes:
//   Legacy (oracle, ops/ro-stack/dashboard/vendor/rbl = 00018f7, locked by docs/g211/legacy-parity.json vendorLock):
//     Entity.set (EntityView: DB.getBodyPath / getHeadPath / getHatPath / getRobePath / getWeaponPath / getShieldPath) -> Client.loadFile ->
//     Thread LOAD_FILE answered with `new Sprite(buf).compile()` / `new Action(buf).compile()` (exactly FileManager.js:442-471) -> Client
//     onFileLoaded -> renderEntity (EntityRender.js:332-530 layer order, :763-892 renderElement, :1066 renderLayer) through
//     SpriteRenderer.bind2DContext (SpriteRenderer.js:761) = RenderCanvas2D (:337-388). That is the path Legacy's own equipment window and
//     character select draw with: EquipmentCommon.js:766 `SpriteRenderer.bind2DContext(_ctx[0], 30, 130); character.renderEntity()`,
//     CharSelectCommon.js:1161. HatTable / RobeTable get their rows the way DB lazyInit gives them (DBManager.js:651,661 Object.assign).
//   Ours: the same SPR/ACT -> the offline packer scripts/lib/ro-appearance-pack.mjs makePack (RAP1) -> appearance-pack.mjs parseAppearancePack
//     -> decodeAppearanceImage -> buildAppearanceScene -> paintCommand, inside the same save/translate/imageSmoothing frame as the controller's
//     draw (appearance-paperdoll.mjs:283-285) at scale 1.
// Placement: Legacy draws a layer at ((x + offset) | 0, (y + offset - 17.5) | 0) (SpriteRenderer.js:345-347,383); for an integer origin and
// a layer above y - 102 that is origin (x, y - 18). The paperdoll's own placement is its fit layout, so ours is translated to that origin
// once; every layer offset, anchor, mirror, size and order is then compared as it is.
// Clock: Date.now is pinned in the page while a frame is drawn (calcAnimation reads Date.now - animation.tick, EntityRender.js:778).
// Borrowed from: scripts/test-g211-rbl-vendor.mjs:93-128 (static server + chromium page over the vendor tree), scripts/test-odin-ground-light-web.mjs
// (Legacy and ours in the same page, per-pixel), tests/ops/fixtures/appearance-raw-browser-case.mjs:11-32 (hand-encoded SPR 2.1 / ACT 2.5).
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { OUT } from '../gen-rbl-vendor.mjs';
import { makePack } from './ro-appearance-pack.mjs';
import { robePass } from './ro-appearance-robe-policy.mjs';

const DASH = resolve(import.meta.dirname, '../../ops/ro-stack/dashboard');
// Legacy Entity fields of each paperdoll role, and the synthetic look ids (a hat / robe view gets a table row, DBManager.js:651,661).
export const ROLES = Object.freeze({ body: 'job', hair: 'head', headTop: 'accessory2', headMid: 'accessory3', headBottom: 'accessory', robe: 'robe', weapon: 'weapon', shield: 'shield' });
export const IDS = Object.freeze({ job: 0, sex: 1, hair: 2, headTop: 901, headMid: 902, headBottom: 903, robe: 1, weapon: 1201, shield: 2101 });
export const ORIGIN = Object.freeze({ x: 80, y: 130, width: 160, height: 160 });

// One synthetic sprite set per role: two indexed frames (one odd, one even size), four palette colours, a diagonal pattern with holes so a
// one-pixel shift, a mirror or a wrong frame shows. ACT 2.5: 13 actions x 8 directions; stand 3 frames (headDir thirds), others 4; every
// action group sits at its own height (y + group) so drawing a different group than Legacy shows.
const SHAPES = {
  body: { sizes: [[21, 41], [22, 40]], base: [0, -20], anchor: 'body', rgb: [[200, 40, 40], [40, 200, 40], [40, 40, 200], [200, 200, 40]] },
  hair: { sizes: [[15, 13], [16, 12]], base: [0, -6], anchor: 'head', rgb: [[250, 120, 20], [120, 20, 250], [20, 250, 120], [90, 90, 90]] },
  headTop: { sizes: [[17, 7], [18, 8]], base: [0, -12], anchor: 'head', rgb: [[255, 0, 128], [0, 128, 255], [128, 255, 0], [255, 255, 255]] },
  headMid: { sizes: [[9, 5], [10, 6]], base: [1, -5], anchor: 'head', rgb: [[10, 10, 10], [240, 240, 10], [10, 240, 240], [240, 10, 240]] },
  headBottom: { sizes: [[11, 5], [12, 4]], base: [0, 2], anchor: 'head', rgb: [[160, 80, 0], [0, 160, 80], [80, 0, 160], [160, 160, 160]] },
  robe: { sizes: [[25, 31], [26, 30]], base: [-3, -18], anchor: 'body', rgb: [[100, 0, 0], [0, 100, 0], [0, 0, 100], [100, 100, 0]] },
  weapon: { sizes: [[7, 29], [8, 28]], base: [10, -18], anchor: 'body', rgb: [[220, 220, 220], [180, 140, 60], [60, 140, 180], [140, 60, 180]] },
  shield: { sizes: [[13, 17], [14, 16]], base: [-10, -16], anchor: 'body', rgb: [[30, 60, 90], [90, 60, 30], [60, 90, 30], [30, 90, 60]] },
};
const ACTIONS = 13;

function encodeSpr({ sizes, rgb }) {
  const parts = [Buffer.from([0x53, 0x50, 1, 2, sizes.length, 0, 0, 0])];
  for (const [w, h] of sizes) {
    const rle = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const index = (x + 2 * y) % 5; // 0 = transparent (palette index 0), 1..4 = the role's colours
      if (index) { rle.push(index); continue; }
      if (rle.length >= 2 && rle.at(-2) === 0 && rle.at(-1) < 255) rle[rle.length - 1]++; else rle.push(0, 1);
    }
    const head = Buffer.alloc(6); head.writeUInt16LE(w); head.writeUInt16LE(h, 2); head.writeUInt16LE(rle.length, 4);
    parts.push(head, Buffer.from(rle));
  }
  const palette = Buffer.alloc(1024);
  palette.set([255, 0, 255, 0]); // index 0: Legacy's magenta key
  rgb.forEach((c, i) => palette.set([...c, 0], (i + 1) * 4));
  return Buffer.concat([...parts, palette]);
}

function encodeAct({ base: [bx, by], anchor }, color = [255, 255, 255, 255]) {
  const chunks = [], header = Buffer.alloc(16);
  header.write('AC'); header[2] = 5; header[3] = 2; header.writeUInt16LE(ACTIONS * 8, 4); chunks.push(header);
  for (let a = 0; a < ACTIONS * 8; a++) {
    const group = a >> 3, dir = a & 7, count = group === 0 ? 3 : 4, n = Buffer.alloc(4);
    n.writeUInt32LE(count); chunks.push(n);
    for (let f = 0; f < count; f++) {
      const b = Buffer.alloc(32 + 4 + 44 + 8 + 16);
      b.writeUInt32LE(1, 32);
      let p = 36;
      for (const v of [bx + (dir - 3) + f, by + group - f, (group + f) % 2, dir >= 5 ? 1 : 0]) { b.writeInt32LE(v, p); p += 4; }
      b.set(color, p); p += 4;
      b.writeFloatLE(1, p); p += 4; b.writeFloatLE(1, p); p += 4;
      b.writeInt32LE(0, p); p += 4; b.writeInt32LE(0, p); p += 4; p += 8; // rotation, sprite type (indexed), width/height unused
      b.writeInt32LE(-1, p); p += 4; b.writeInt32LE(1, p); p += 4; p += 4; // no event, one anchor
      const [ax, ay] = anchor === 'body' ? [1 + (dir % 3), -48 - f] : [dir % 2, -6 + f];
      b.writeInt32LE(ax, p); p += 4; b.writeInt32LE(ay, p); chunks.push(b);
    }
  }
  chunks.push(Buffer.alloc(4)); // no events
  const intervals = Buffer.alloc(ACTIONS * 8 * 4);
  for (let a = 0; a < ACTIONS * 8; a++) intervals.writeFloatLE(4, a * 4);
  chunks.push(intervals);
  return Buffer.concat(chunks);
}

// tint: an ACT layer colour on hair and headTop (the paperdoll's tint path in paintCommand; Legacy's SpriteRenderer.color, EntityRender.js renderLayer).
// even: both frames even-sized (a diagnostic that takes the half-pixel centring out; REPORT cause column).
export function synthetic({ tint, even = false } = {}) {
  return Object.fromEntries(Object.entries(SHAPES).map(([role, shape]) => {
    const spr = encodeSpr(even ? { ...shape, sizes: shape.sizes.map(() => shape.sizes[1]) } : shape), act = encodeAct(shape, tint && (role === 'hair' || role === 'headTop') ? tint : undefined);
    return [role, { spr, act, pack: makePack(spr, act, ['stand', 'walk', 'attack', 'attack2', 'attack3']).bytes }];
  }));
}

// The cells of the first batch: body, hair, 3 headgears (top / mid / bottom), robe all 8 directions stand, each alone over the body and all
// together; weapon and shield all 8 directions stand; walk and attack at the four main directions for body, hair, weapon, shield.
export function cases() {
  const out = [], add = (layers, action, dir) => out.push({ id: `${layers.join('+')}|${action}|${dir}`, layers, action, dir });
  const STAND = [['body'], ['body', 'hair'], ['body', 'headTop'], ['body', 'headMid'], ['body', 'headBottom'], ['body', 'robe'], ['body', 'weapon'],
    ['body', 'shield'], ['body', 'hair', 'headTop', 'headMid', 'headBottom', 'robe', 'weapon', 'shield']];
  for (const layers of STAND) for (let dir = 0; dir < 8; dir++) add(layers, 'stand', dir);
  for (const action of ['walk', 'attack']) for (const layers of [['body'], ['body', 'hair'], ['body', 'weapon'], ['body', 'shield']]) for (const dir of [0, 2, 4, 6]) add(layers, action, dir);
  return out;
}

const PAGE = '<!doctype html><meta charset="utf-8"><body><script type="module" src="/g4/page.mjs"></script>';
const PAGE_MODULE = resolve(import.meta.dirname, 'legacy-parity-page.mjs');

// The page: Legacy's vendored tree under /rbl/, the dashboard modules under /dash/, the browser half under /g4/page.mjs. Nothing else.
export async function openParityPage() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    // Background.js reads its picture list at load; no picture is wanted here.
    if (path === '/api/auction/assets/loading/loading-manifest.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('[]'); return; }
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const [root, rel] = path === '/g4/page.mjs' ? [PAGE_MODULE, ''] : path.startsWith('/rbl/') ? [OUT, path.slice(5)] : path.startsWith('/dash/') ? [DASH, path.slice(6)] : [null, null];
    const file = root && join(root, rel);
    if (!file || !file.startsWith(root) || !/\.m?js$/.test(file)) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('response', response => { if (response.status() !== 200) errors.push(`${response.status()} ${new URL(response.url()).pathname}`); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  try { await page.waitForFunction(() => window.__g4, null, { timeout: 60000 }); }
  catch (error) { await browser.close(); server.close(); throw new Error(`G4 parity page did not load: ${errors.join(' | ')}`, { cause: error }); }
  return { page, errors, async close() { await browser.close(); await new Promise(done => { server.close(done); }); } };
}

// Loads one synthetic set into both sides (Legacy's file answers, our parsed packs).
export async function loadParity(page, sets = synthetic()) {
  const wire = Object.fromEntries(Object.entries(sets).map(([role, s]) => [role, { spr: s.spr.toString('base64'), act: s.act.toString('base64'), pack: s.pack.toString('base64') }]));
  const pass = Object.fromEntries(['stand', 'walk', 'attack', 'attack2', 'attack3'].map(group => [group, robePass(IDS.robe, 'novice', 'male', group)]));
  return page.evaluate(input => window.__g4.setup(input), { wire, IDS, ROLES, pass, origin: ORIGIN });
}

// A pixel differs when any channel (RGBA) differs by more than `tolerance`. oracle 'ours' swaps Legacy for our own painter (a mutant).
export const measureCases = (page, list, { tolerance, oracle = 'legacy' }) => page.evaluate(input => window.__g4.measureCases(input), { list, tolerance, oracle });
// Each side drawn twice: every command at once, and under the iOS flush model (legacy-parity-page.mjs).
export const measureFlush = (page, list, { tolerance }) => page.evaluate(input => window.__g4.measureFlush(input), { list, tolerance });

// iOS flush cells: the tinted layers (hair, headTop) over the body, all 8 directions, and the untinted body as a control.
export const FLUSH_TINT = Object.freeze([255, 160, 96, 255]);
export function flushCases() {
  const out = [];
  for (let dir = 0; dir < 8; dir++) out.push({ id: `body+hair+headTop|stand|${dir}`, layers: ['body', 'hair', 'headTop'], action: 'stand', dir });
  out.push({ id: 'body|stand|0', layers: ['body'], action: 'stand', dir: 0 });
  return out;
}
