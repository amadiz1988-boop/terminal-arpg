/* eslint-disable no-undef -- page.evaluate bodies run in the page, where k6a is a global */
// G8L-211 Odin K6a in real Chromium WebGL2 (PR638 review MAJOR-3): the counting double cannot compile GLSL or show what the GPU reads, so here the real
// batch shader is compiled and an SPR is drawn in the same frame as a 2D quad, then read back. A batch draw that wrote the wrong buffer (ARRAY_BUFFER is
// global state a vertex array does not keep) or never told its program the scene size (uViewport 0 clips everything) leaves these pixels clear.
// RBL draws its sprite layers through Renderer/SpriteRenderer.js (bindBuffer, uniforms, then draw); the order here is the same. Every wait is a condition with an upper bound.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { ACT, SPR, openK6aPage } from './lib/odin-fx-k6a-browser.mjs';

const WAIT = { timeout: 30000 };
const POINTS = [[150, 150], [170, 150], [50, 50], [100, 100]];

void test('K6a browser: an SPR after a 2D quad in one real WebGL2 frame draws both of its layers where they belong, with no GL error; stopped and closed it leaves nothing', { timeout: 120000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openK6aPage(browser, { spr: SPR, act: ACT });
    const held = await page.evaluate(() => [k6a.hold(901, 2), k6a.hold(900, 1)]);
    assert.deepEqual(held.map(h => h.count), [1, 1], 'the 2D row and the SPR row are placed');
    // Both files and the image load asynchronously: frames run until the frame draws the quad and the batch.
    const first = await (await page.waitForFunction(points => { const r = k6a.frame(points); return r.draws === 2 && r.pixels[0][3] > 0 ? r : false; }, POINTS, WAIT)).jsonValue();
    assert.equal(first.error, 0, 'no GL error (a batch upload into the 64-byte sprite buffer would be INVALID_VALUE)');
    assert.deepEqual(first.pixels[0], [255, 0, 0, 255], 'layer 0: the red indexed frame on its owner');
    assert.deepEqual(first.pixels[1], [0, 255, 0, 255], 'layer 1: the green RGBA frame 20 px right of it');
    assert.ok(first.pixels[2][3] > 0 && first.pixels[2][0] > 200, `the white 2D quad on the other owner: ${first.pixels[2]}`);
    assert.deepEqual(first.pixels[3], [0, 0, 0, 0], 'nothing between them');
    const steady = await page.evaluate(points => k6a.frame(points), POINTS);
    assert.deepEqual([steady.draws, steady.error, steady.pixels[0], steady.pixels[1]], [2, 0, [255, 0, 0, 255], [0, 255, 0, 255]], 'the next frame the same');
    assert.equal(await page.evaluate(() => k6a.stats().gl.programs), 2, 'the sprite program and the batch program, both compiled and linked');
    assert.deepEqual(await page.evaluate(() => k6a.diagnoses.filter(([code]) => code === 'webgl2' || code === 'missing-asset')), []);

    const stopped = await page.evaluate(({ points, tokens }) => { tokens.forEach(token => k6a.fx.stop(token)); return k6a.frame(points); }, { points: POINTS, tokens: held.map(h => h.token) });
    assert.deepEqual([stopped.draws, stopped.error, stopped.pixels[0], stopped.pixels[2]], [0, 0, [0, 0, 0, 0], [0, 0, 0, 0]], 'stopped: the layer is cleared');
    const closed = await page.evaluate(() => { k6a.fx.clear(); const s = k6a.stats().gl; return [s.textures, s.programs, s.buffers]; });
    assert.deepEqual(closed, [0, 0, 0], 'the eye closing frees every texture, program and buffer');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
