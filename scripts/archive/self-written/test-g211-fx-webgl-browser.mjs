/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f and roOdinEye are globals */
// Real Chromium WebGL2 and WEBGL_lose_context: the fake gl of test-g211-fx-eye cannot show that a real context is lost and comes back.
// RBL Renderer/Renderer.js:147-148,190-197: a lost context pauses rendering and restored resumes it. Every wait is a condition with an upper bound.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright';

const SCRIPTS = ['odin-fx-data.generated.js', 'odin-fx-gl.mjs', 'archive/self-written/odin-fx-engine.mjs', 'odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'];
const WAIT = { timeout: 30000 };

async function openPage(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<section class="combat-window" style="position:relative"><button id="toggle"></button><div id="log" style="width:390px;height:410px"></div></section>');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const name of SCRIPTS) await page.addScriptTag({ content: readFileSync(new URL('../ops/ro-stack/dashboard/' + name, import.meta.url), 'utf8') });
  await page.evaluate(() => {
    const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
    const loadImage = () => { const c = makeCanvas(16, 16), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 16, 16); return c; };
    const diagnoses = [];
    const eye = roOdinEye.mount({ document, window: document.querySelector('.combat-window'), log: document.querySelector('#log'), button: document.querySelector('#toggle'), storage: null,
      requestAnimationFrame: fn => requestAnimationFrame(fn), cancelAnimationFrame: id => cancelAnimationFrame(id), now: () => performance.now(), selfId: () => 10, makeCanvas,
      live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, classId: 1002, x: 101, y: 101 }], players: [] }),
      fx: { loadImage, diagnose: (...args) => diagnoses.push(args) } });
    globalThis.f = { eye, diagnoses, stats: () => eye.fxStats(), context: () => document.querySelector('.odin-eye-fx').getContext('webgl2'), extension: null };
  });
  return { page, errors };
}
// F11 lives 300 ms and a slow frame can pass over it, so each poll starts another until one is drawn.
const drawsAgain = page => page.evaluate(() => f.stats().gl.draws).then(before => page.waitForFunction(value => { f.eye.effect(0, 20); return f.stats().gl.draws > value; }, before, WAIT));

void test('FX a real WebGL2 context lost and restored pauses, rebuilds and draws again', { timeout: 120000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openPage(browser);
    assert.equal(await page.evaluate(() => f.stats().enabled), false, 'no context before the eye first opens');
    await page.evaluate(() => f.eye.open(false));
    await page.waitForFunction(() => f.stats().enabled && f.stats().gl.programs === 1 && f.stats().gl.textures === 3, null, WAIT);
    await drawsAgain(page);
    const created = await page.evaluate(() => f.stats().gl.programsCreated);

    await page.evaluate(() => { f.extension = f.context().getExtension('WEBGL_lose_context'); f.extension.loseContext(); });
    await page.waitForFunction(() => f.context().isContextLost() && !f.stats().enabled, null, WAIT);
    const paused = await page.evaluate(() => { const before = f.stats().gl.draws; return { made: f.eye.effect(0, 20), active: f.stats().active, textures: f.stats().gl.textures, programs: f.stats().gl.programs, draws: f.stats().gl.draws - before, open: f.eye.isOpen(), running: f.eye.state().running }; });
    assert.deepEqual(paused, { made: 0, active: 0, textures: 0, programs: 0, draws: 0, open: true, running: true }, 'the eye stays open and FX only pauses');

    await page.evaluate(() => f.extension.restoreContext());
    await page.waitForFunction(() => !f.context().isContextLost() && f.stats().enabled && f.stats().gl.programs === 1 && f.stats().gl.textures === 3, null, WAIT);
    assert.equal(await page.evaluate(() => f.stats().gl.programsCreated), created + 1, 'rebuilt once');
    await drawsAgain(page);

    assert.equal(await page.evaluate(() => f.context().getError()), 0, 'no GL error after the rebuild');
    assert.deepEqual(await page.evaluate(() => f.diagnoses), [['context-lost', 'webgl2']], 'a pause leaves one trace (a context that never returns would otherwise vanish) and no failure');
    assert.deepEqual(errors, []);
    await page.evaluate(() => f.eye.close());
    assert.deepEqual(await page.evaluate(() => { const c = document.querySelector('.odin-eye-fx'), s = f.stats().gl; return { w: c.width, h: c.height, programs: s.programs, textures: s.textures }; }), { w: 1, h: 1, programs: 0, textures: 0 });
  } finally { await browser.close(); }
});
