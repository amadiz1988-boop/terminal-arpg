/* eslint-disable no-undef -- page.evaluate bodies run in the page, where k6a and the roOdinFx* globals live */
// K6a page in real Chromium WebGL2: the product data, GL, sprite and engine scripts as the dashboard loads them (classic scripts, in order), one engine
// on a 200x200 canvas whose scene is 200x200 (one scene unit is one pixel), a clock the test moves, and the SPR/ACT bytes the test hands in.
// sources: file name -> script text, for a caller that needs to run other text than the files on disk (the default reads them from disk).
import { readFileSync } from 'node:fs';
import { actBytes, sprBytes } from './odin-fx-k6a-files.mjs';

export const SCRIPTS = ['odin-fx-data.generated.js', 'odin-fx-gl.mjs', 'archive/self-written/odin-fx-sprite.mjs', 'archive/self-written/odin-fx-engine.mjs'];
export const SIZE = 200;
// One 8x8 indexed frame (palette index 1 is red) and one 8x8 RGBA frame (green). Layer 0 is the red frame on the owner, layer 1 the green one 20 px right.
const palette = Array.from({ length: 256 }, (_, i) => (i === 1 ? [255, 0, 0, 0] : [0, 0, 0, 0]));
export const SPR = sprBytes({ version: 2.1, palette, indexed: [{ width: 8, height: 8, pixels: new Array(64).fill(1) }],
  rgba: [{ width: 8, height: 8, abgr: Array.from({ length: 256 }, (_, i) => [255, 0, 255, 0][i % 4]) }] });
export const ACT = actBytes({ version: 2.0, actions: [{ animations: [[{ x: 0, y: 0, index: 0, mirror: false }, { x: 20, y: 0, index: 0, mirror: false, type: 1 }]] }] });
const FOLDER = 'data/sprite/이팩트/';

export async function openK6aPage(browser, { spr, act, sources = {} }) {
  const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<main></main>');
  for (const name of SCRIPTS) await page.addScriptTag({ content: sources[name] ?? readFileSync(new URL('../../ops/ro-stack/dashboard/' + name, import.meta.url), 'utf8') });
  await page.evaluate(({ size, folder, sprBytes, actBytes }) => {
    const base = globalThis.roOdinFxData, files = new Map([['/k6a.spr', Uint8Array.from(sprBytes)], ['/k6a.act', Uint8Array.from(actBytes)]]);
    const data = { ...base, missing: [], assets: { ...base.assets, [`${folder}k6a.spr`]: '/k6a.spr', [`${folder}k6a.act`]: '/k6a.act' },
      effects: { ...base.effects, 900: [{ type: 'SPR', file: 'K6A', attachedEntity: true, repeat: true }], 901: [{ type: '2D', file: 'effect/lens1.tga', size: 20, alphaMax: 1, attachedEntity: true }] } };
    const anchors = new Map([[1, { x: 150, y: 150 }], [2, { x: 50, y: 50 }]]), diagnoses = [];
    let canvas = null, clock = 1000;
    const makeCanvas = () => { canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size; document.querySelector('main').append(canvas); return canvas; };
    // A white 16x16 image for the 2D row, made the way the eye's loader hands images to the GL module.
    const loadImage = () => { const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 16, 16); return Promise.resolve(c); };
    const fx = globalThis.roOdinFxEngine.create({ data, cell: 35, random: () => 0.5, now: () => clock, makeCanvas, project: entity => anchors.get(entity) ?? null,
      requestIdle: () => {}, diagnose: (code, detail) => diagnoses.push([code, String(detail)]), playEffect: () => {}, loadImage,
      loadBinary: url => files.has(url) ? Promise.resolve(files.get(url)) : Promise.reject(new Error(`no bytes for ${url}`)) });
    fx.preload();
    const pixel = (x, y) => { const gl = canvas.getContext('webgl2'), out = new Uint8Array(4); gl.readPixels(x, size - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out); return Array.from(out); };
    // One frame as the eye runs it, read back in the same task (the drawing buffer is not preserved past it).
    const frame = points => {
      clock += 16;
      const before = fx.stats().gl.draws;
      fx.update(clock, size, size); fx.draw(true); fx.draw(false);
      const gl = canvas.getContext('webgl2');
      return { draws: fx.stats().gl.draws - before, error: gl.getError(), pixels: points.map(([x, y]) => pixel(x, y)) };
    };
    globalThis.k6a = { fx, frame, diagnoses, hold: (id, entity) => fx.hold(id, entity, clock, false, undefined, Infinity, true), stats: () => fx.stats() };
  }, { size: SIZE, folder: FOLDER, sprBytes: Array.from(spr), actBytes: Array.from(act) });
  return { page, errors };
}
