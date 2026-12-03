// G8L-211 12/03 (user: the eye froze the whole browser; 150040 on iz_dun03, map effect 109 EF_BUBBLE x312): a persistent map effect whose file the
// tree lacks must not hang a frame. Legacy's chain, verbatim in vendor/rbl: Map/Effects.js:60-69 spams map effects persistent; StrEffect.js:277-293
// sets needCleanUp when no file is left; Client.js:115-121 + MemoryItem.js:90-95 answer a known failure at once, so a repeated copy is born ended;
// EffectManager.js:299-323 repeats it at the same tick and :576 renders the copy in the same pass -> one render() that never returns.
// The stage (odin-rbl-stage.mjs, the module the page loads) marks a copy born ended as having no successor (Legacy's own _AlreadyRepeated).
// Cases (one rule, every path): a STR map effect whose files are missing (109) ends within bounded work per frame; a persistent 3D map effect with
// a duration (47 EF_TORCH, pay_dun04) whose sprite is missing is not born ended and keeps Legacy's repeat. Expected values are Legacy's: EffectTable.js
// 3506-3513 (109: STR bubble%d, rand 1-4, no fallback), 47 (3D, duration 600, repeat true).
// Each production assertion has a mutant on odin-rbl-stage.mjs that must turn it red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const STAGE = 'odin-rbl-stage.mjs';
// A frame that spams more copies than this is the runaway: the probe throws out of render() so the page can report it instead of hanging.
const RUNAWAY = 5000;
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  await import('/${STAGE}'); // what the page loads (bundled); importing it is all the stage does to EffectManager before boot
  const V = '/vendor/rbl';
  const [{ default: EffectManager }, { default: Renderer }, { default: Session }, { default: Entity }, { default: EntityManager }, { default: Thread },
    { default: MemoryManager }, { default: glMatrix }] = await Promise.all([V + '/Renderer/EffectManager.js', V + '/Renderer/Renderer.js',
    V + '/Engine/SessionStorage.js', V + '/Renderer/Entity/Entity.js', V + '/Renderer/EntityManager.js', V + '/Core/Thread.js', V + '/Core/MemoryManager.js',
    V + '/Utils/gl-matrix.js'].map(u => import(u)));
  Thread.init();
  const gl = (await import(V + '/Utils/WebGL.js')).getContext(document.createElement('canvas')); // the stage's own call (boot)
  EffectManager.init(gl);
  (await import(V + '/Renderer/SpriteRenderer.js')).default.init(gl); // MapRenderer.js:622 does it once a map has loaded, before effects draw
  Session.Entity = new Entity();
  Session.Entity.set({ objecttype: Entity.TYPE_PC, GID: 10, job: 0, sex: 1, PosDir: [100, 100, 0], speed: 150, clevel: 1 });
  EntityManager.add(Session.Entity);
  let frameSpams = 0, maxSpams = 0, runaway = null;
  const spamEffect = EffectManager.spamEffect;
  EffectManager.spamEffect = function (...args) {
    if (++frameSpams > ${RUNAWAY}) throw new Error('RUNAWAY');
    return Reflect.apply(spamEffect, this, args);
  };
  const mv = glMatrix.mat4.create(), pr = glMatrix.mat4.create(), fog = { use: false, exist: false, far: 30, near: 180, factor: 1, color: [1, 1, 1] };
  let tick = Date.now();
  // Legacy's map effect spam (Map/Effects.js:60-69), arguments for arguments, at the hero's cell.
  const mapFx = (id, name) => EffectManager.spam({ effectId: id, ownerAID: name, position: [100, 100, 0], startTick: tick, persistent: true });
  const frame = dt => {
    tick += dt; Renderer.tick = tick; frameSpams = 0;
    try { EffectManager.render(gl, mv, pr, fog, tick, true); EffectManager.render(gl, mv, pr, fog, tick, false); }
    catch (error) { if (String(error?.message) === 'RUNAWAY') runaway ??= tick; else throw error; }
    maxSpams = Math.max(maxSpams, frameSpams);
  };
  // iz_dun03 has 312 of 109; 24 here, so each of the four random files is asked within a few frames.
  for (let i = 0; i < 24; i++) mapFx(109, 'fx-bubble' + i);
  mapFx(47, 'fx-torch');
  const bubbles = [1, 2, 3, 4].map(n => 'data/texture/effect/bubble' + n + '.str');
  const torch = ['data/sprite/\\xc0\\xcc\\xc6\\xd1\\xc6\\xae/torch_01.spr'];
  // Known failed: asked (exist; get on a name never asked would make an empty slot Legacy then never loads) and its error answers at once.
  const failed = n => { if (!MemoryManager.exist(n)) return false; let done = false; MemoryManager.get(n, null, () => { done = true; }); return done; };
  // 109's first copies fail asynchronously (the worker's 404); once all four random files are known failed a copy fails at once. Frames run until
  // then (or the runaway), never on a clock.
  let frames = 0;
  while (frames < 600 && runaway === null && !(bubbles.every(failed) && torch.every(failed))) { frame(16); frames++; await new Promise(r => setTimeout(r, 0)); }
  const afterLoad = frames;
  // Then 2.5 s of frames (156 x 16 ms): 109 must be over, 47 (duration 600, repeat) must still be repeating.
  let torchSpams = 0;
  const wrap = EffectManager.spamEffect;
  EffectManager.spamEffect = function (P, ...rest) { if (P?.Inst?.effectID === 47) torchSpams++; return Reflect.apply(wrap, this, [P, ...rest]); };
  for (let i = 0; i < 156; i++) frame(16);
  window.__out = { runaway, maxSpams, afterLoad, torchSpams, bubbleFailed: bubbles.filter(failed).length, torchFailed: torch.every(failed) };
} catch (error) { window.__out = { error: String(error?.stack ?? error) }; }
</script>`;

// [name, anchor in odin-rbl-stage.mjs, replacement, the assertion it must turn red]
const MUTANTS = [
  ['guard not installed', 'EffectManager.add = function (effect, Params) {', 'EffectManager.__unused = function (effect, Params) {', 'runaway'],
  ['condition dropped (never marks)', 'if (effect?.needCleanUp) effect._AlreadyRepeated = true;', 'if (false) effect._AlreadyRepeated = true;', 'runaway'],
  ['condition dropped (marks every copy)', 'if (effect?.needCleanUp) effect._AlreadyRepeated = true;', 'if (true) effect._AlreadyRepeated = true;', 'torch repeats'],
  ['original add not called', 'return addEffect(effect, Params);', 'return undefined;', 'files known failed'],
];

let server, browser;
before(async () => {
  server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = join(DASH, url);
    // Only the dashboard's own modules are served; every client file (data/...) is a 404, as a file the tree lacks.
    if (!/\.m?js$/.test(url) || !file.startsWith(DASH)) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  browser = await chromium.launch({ headless: true });
}, { timeout: 120000 });
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(mutant = null) {
  const page = await browser.newPage();
  try {
    if (mutant) {
      const source = readFileSync(join(DASH, STAGE), 'utf8');
      assert.equal(source.split(mutant[1]).length, 2, `${String(mutant[0])}: anchor appears once`);
      await page.route(`**/${STAGE}`, route => route.fulfill({ contentType: 'text/javascript', body: source.replace(mutant[1], mutant[2]) }));
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out, null, { timeout: 90000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    return out;
  } finally { await page.close(); }
}

function check(out) {
  // Both effects' files really were missing (else the case proves nothing).
  assert.ok(out.bubbleFailed === 4 && out.torchFailed, `files known failed: ${JSON.stringify(out)}`);
  assert.equal(out.runaway, null, `runaway: a frame spammed more than ${RUNAWAY} copies (${JSON.stringify(out)})`);
  // Bounded work per frame: each map effect repeats at most once per frame (25 effects here).
  assert.ok(out.maxSpams <= 25, `runaway: ${out.maxSpams} copies in one frame`);
  // torch repeats: 47 keeps Legacy's repeat over 2.5 s (duration 600 -> about 4 copies).
  assert.ok(out.torchSpams >= 3, `torch repeats: ${out.torchSpams} copies of 47`);
}

test('a persistent map effect with missing files never hangs a frame; one that is not born ended keeps repeating', { timeout: 120000 }, async () => {
  check(await run());
});

for (const mutant of MUTANTS) {
  test(`mutant: ${mutant[0]} -> red (${mutant[3]})`, { timeout: 120000 }, async () => {
    const out = await run(mutant);
    assert.throws(() => check(out), new RegExp(mutant[3]), `${mutant[0]} survived: ${JSON.stringify(out)}`);
  });
}
