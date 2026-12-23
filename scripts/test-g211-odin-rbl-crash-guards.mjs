// G8L-211 R2 (user: check for anything else that can hang the player's browser): the eye's crash guards beyond the missing-file replay (#738).
// Rule: no frame does unbounded work and nothing loaded is kept forever. Cases, one per path the audit found (REPORT R2):
//  - catch-up: a persistent effect after a long gap (tab hidden / eye shut, Renderer.tick jumps). Legacy restarts at the old endTick + repeatDelay
//    (vendor/rbl/Renderer/EffectManager.js:288-297) and render takes the copy in the same pass (:578): one frame replays every missed cycle.
//    Expected: at most 2 copies per chain in that frame (the stage's rule), and every chain keeps repeating afterwards (Legacy's repeat: 47 EF_TORCH
//    3D duration 600 repeat true; 316 portal CYLINDER duration 500 repeatDelay -300, EffectTable.js:2020-2030, :7142-7165).
//  - prim: a persistent PRIM whose texture is known failed ends in its first render (EffectPrim.js:47-66), repeated at the same tick (:298-305).
//    Expected: bounded copies per frame (812 EF_BLACKBODY, fashasha.tga, EffectTable.js:14632).
//  - idle: no requestIdleCallback (iOS Safari, app.js:4974): MemoryManager.clean (Core/MemoryManager.js:137-141) must still free an unused file
//    (Legacy's 30 s memory, :26) without touching the page's global object: the bundler gives that one call its own fallback (gen-odin-rbl-bundle.mjs idleClean; the file is
//    served here as the bundle has it). A name added to globalThis and deleted again every frame made the whole stage's code 4-5 times slower in WebKit, iPhone Safari's engine (g211-fps-main 12/24).
//  - names: the bundle the page loads keeps every class's own name: EffectManager.add keys its lists by constructor.name (:411); a minifier that
//    names classes `e` merges LockOnTarget, SpiritSphere, WarlockSphere and SwirlingAura into one list (main: 47 classes named e).
// Each production assertion has a mutant on odin-rbl-stage.mjs (or the bundle generator) that must turn it red.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { idleCleanFill } from './gen-odin-rbl-bundle.mjs';

const REPO = join(import.meta.dirname, '..');
const DASH = join(REPO, 'ops/ro-stack/dashboard');
const STAGE = 'odin-rbl-stage.mjs';
const BUNDLE = join(DASH, 'odin-rbl-bundle/odin-rbl-stage.js');
const RUNAWAY = 5000; // a frame spamming more copies than this is a runaway: the probe throws out of render() so the page can report it
const V = '/vendor/rbl';
const CLEANER = 'vendor/rbl/Core/MemoryManager.js', source = file => { const body = readFileSync(join(DASH, file), 'utf8'); return file === CLEANER ? idleCleanFill(body) : body; }; // the file as the bundle has it
const BOOT = `
  const [{ default: EffectManager }, { default: Renderer }, { default: Session }, { default: Entity }, { default: EntityManager }, { default: Thread },
    { default: MemoryManager }, { default: glMatrix }] = await Promise.all(['${V}/Renderer/EffectManager.js', '${V}/Renderer/Renderer.js',
    '${V}/Engine/SessionStorage.js', '${V}/Renderer/Entity/Entity.js', '${V}/Renderer/EntityManager.js', '${V}/Core/Thread.js', '${V}/Core/MemoryManager.js',
    '${V}/Utils/gl-matrix.js'].map(u => import(u)));
  Thread.init();
  const gl = (await import('${V}/Utils/WebGL.js')).getContext(document.createElement('canvas'));
  EffectManager.init(gl);
  (await import('${V}/Renderer/SpriteRenderer.js')).default.init(gl);
  Session.Entity = new Entity();
  Session.Entity.set({ objecttype: Entity.TYPE_PC, GID: 10, job: 0, sex: 1, PosDir: [100, 100, 0], speed: 150, clevel: 1 });
  EntityManager.add(Session.Entity);
  let frameSpams = 0, runaway = null, early = 0;
  const byOwner = {};
  const spamEffect = EffectManager.spamEffect;
  EffectManager.spamEffect = function (P, ...rest) {
    if (++frameSpams > ${RUNAWAY}) throw new Error('RUNAWAY');
    const k = P.Init.ownerAID + '/' + P.Inst.effectID + '/' + P.Inst.duplicateID; byOwner[k] = (byOwner[k] ?? 0) + 1; // one chain each
    const asked = P.Inst.startTick; // a repeat's start as Legacy set it (EffectManager.js:309-314); noDelay adds only the row's offsets (:770-772)
    const result = Reflect.apply(spamEffect, this, [P, ...rest]);
    if (P.Inst.noDelay && P.Inst.startTick < asked) early++;
    return result;
  };
  const mv = glMatrix.mat4.create(), pr = glMatrix.mat4.create(), fog = { use: false, exist: false, far: 30, near: 180, factor: 1, color: [1, 1, 1] };
  let tick = Date.now();
  const frame = dt => {
    tick += dt; Renderer.tick = tick; frameSpams = 0;
    try { EffectManager.render(gl, mv, pr, fog, tick, true); EffectManager.render(gl, mv, pr, fog, tick, false); }
    catch (error) { if (String(error?.message) === 'RUNAWAY') runaway ??= tick; else throw error; }
    return frameSpams;
  };
  // Legacy's map effect spam (Map/Effects.js:60-69), arguments for arguments.
  const mapFx = (id, name, x) => EffectManager.spam({ effectId: id, ownerAID: name, position: [x, 100, 0], startTick: tick, persistent: true });
  const failed = n => { if (!MemoryManager.exist(n)) return false; let done = false; MemoryManager.get(n, null, () => { done = true; }); return done; };
  const settle = () => new Promise(r => setTimeout(r, 0));
`;
const CASES = {
  // Three torches (three chains of one row) and a portal; 40 frames, then the clock jumps an hour (a tab hidden that long), then 2.5 s of frames.
  catchup: `
    for (let i = 0; i < 3; i++) mapFx(47, 'torch' + i, 100 + i);
    mapFx(316, 'portal', 104);
    // One Init, two rows (47's, 316's) and two duplicates of 47's: the hat-effect path's call (EffectManager.js:1600-1622), four chains.
    const { default: EffectDB } = await import('${V}/DB/Effects/EffectTable.js');
    const shared = { effectId: 47, ownerAID: 'shared', position: [105, 100, 0], startTick: tick, duration: 0, persistent: true, repeatEnd: 0, repeatDelay: 0 };
    for (const [row, id, dup] of [[EffectDB[47][0], 47, 0], [EffectDB[47][0], 47, 1], [EffectDB[316][0], 316, 0]])
      EffectManager.spamEffect({ effect: row, Inst: { effectID: id, duplicateID: dup, startTick: tick }, Init: shared });
    for (let i = 0; i < 40; i++) { frame(16); await settle(); }
    for (const k in byOwner) byOwner[k] = 0;
    tick += 3600 * 1000;
    const jump = frame(16);
    const afterJump = { ...byOwner };
    for (const k in byOwner) byOwner[k] = 0;
    let maxAfter = 0;
    for (let i = 0; i < 156; i++) maxAfter = Math.max(maxAfter, frame(16));
    window.__out = { runaway, jump, afterJump, later: { ...byOwner }, maxAfter, early };`,
  // A persistent PRIM (as the hat-effect path spams any row, EffectManager.js:1600-1622) whose texture the tree lacks; one with repeatDelay 0 (a map
  // effect's, PrepareInit :73) and one with a positive delay (the hat path passes the row's, :1617), whose repeats are due after the frame.
  prim: `
    const tex = 'data/texture/effect/fashasha.tga';
    mapFx(812, 'blackbody', 100);
    EffectManager.spam({ effectId: 812, ownerAID: 'blackbody-late', position: [101, 100, 0], startTick: tick, persistent: true, repeatDelay: 1000 });
    let frames = 0;
    while (frames < 600 && runaway === null && !failed(tex)) { frame(16); frames++; await settle(); }
    const before = byOwner['blackbody/812/0'] ?? 0;
    let maxSpams = 0;
    for (let i = 0; i < 60; i++) maxSpams = Math.max(maxSpams, frame(16));
    window.__out = { runaway, maxSpams, before, texFailed: failed(tex), early };`,
  // No requestIdleCallback: a file unused for longer than Legacy's 30 s is freed by the clean MapRenderer runs each frame (MapRenderer.js:424).
  idle: `
    const name = 'data/sprite/g211-idle.spr';
    MemoryManager.set(name, { probe: 1 });
    MemoryManager.get(name);
    const t0 = Date.now() + 60 * 1000;
    let thrown = null, touched = 0;
    Object.defineProperty(Window.prototype, 'requestIdleCallback', { configurable: true, get: () => undefined, set() { touched++; } }); // a write on the page's global object lands here
    for (let i = 0; i < 3; i++) {
      try { MemoryManager.clean(gl, t0 + i * 11000); } catch (error) { thrown = String(error?.message ?? error); }
      await new Promise(r => setTimeout(r, 30));
    }
    delete Window.prototype.requestIdleCallback;
    window.__out = { freed: !MemoryManager.exist(name), thrown, touched, globalLeft: 'requestIdleCallback' in window };`,
};
const page = name => `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  ${name === 'idle' ? 'delete window.requestIdleCallback; if ("requestIdleCallback" in window) throw new Error("could not remove requestIdleCallback");' : ''}
  await import('/${STAGE}'); // what the page loads (bundled); importing it is all the stage does before boot
  ${BOOT}
  ${CASES[name]}
} catch (error) { window.__out = { error: String(error?.stack ?? error) }; }
</script>`;

// [name, anchor in odin-rbl-stage.mjs (or the file named last), replacement, case, the assertion it must turn red]
const MUTANTS = [
  ['spam guard not installed', 'EffectManager.spamEffect = function (Params, ...rest) {', 'EffectManager.__unused = function (Params, ...rest) {', 'catchup', 'catch-up bounded'],
  ['spam guard not installed (prim)', 'EffectManager.spamEffect = function (Params, ...rest) {', 'EffectManager.__unused = function (Params, ...rest) {', 'prim', 'prim bounded'],
  ['second copy not moved to now', 'if (made === 2) Params.Inst.startTick', 'if (false) Params.Inst.startTick', 'catchup', 'catch-up bounded'],
  ['second copy moved to now even when due later', 'Math.max(Params.Inst.startTick, Renderer.tick)', 'Renderer.tick', 'prim', 'not early'],
  ['third copy keeps its successor', 'endingCopy = made > 2;', 'endingCopy = false;', 'prim', 'prim bounded'],
  ['chain ends at its second copy', 'endingCopy = made > 2;', 'endingCopy = made > 1;', 'catchup', 'keeps repeating'],
  ['add ignores the third copy', 'if (endingCopy) effect._AlreadyRepeated = true;', 'if (false) effect._AlreadyRepeated = true;', 'prim', 'prim bounded'],
  ['one chain per Init (row ignored)', 'rows.get(Params.effect) ?? rows.set(Params.effect, new Map()).get(Params.effect)', "rows.get('x') ?? rows.set('x', new Map()).get('x')", 'catchup', 'skips ahead|keeps repeating'],
  ['one chain per row (duplicate ignored)', 'const made = (dups.get(Params.Inst.duplicateID) ?? 0) + 1;', 'const made = (dups.get(0) ?? 0) + 1;', 'catchup', 'skips ahead'],
  ['count never reset per frame', 'if (chainTick !== Renderer.tick) {', 'if (chainTick === null) {', 'catchup', 'skips ahead|keeps repeating'],
  ['one chain per row (Init ignored)', 'chains.get(Params.Init) ?? chains.set(Params.Init, new Map()).get(Params.Init)', "chains.get('x') ?? chains.set('x', new Map()).get('x')", 'catchup', 'skips ahead|keeps repeating'],
  ['idle stand-in not installed', 'g8lIdle(function cleanChunk(deadline) {', 'requestIdleCallback(function cleanChunk(deadline) {', 'idle', 'idle frees', CLEANER],
  ['idle stand-in gives no time', 'timeRemaining: () => 1 }', 'timeRemaining: () => 0 }', 'idle', 'idle frees', CLEANER],
  ['idle stand-in put on the page', 'globalThis.requestIdleCallback ?? (', 'globalThis.requestIdleCallback ??= (', 'idle', 'global untouched', CLEANER],
];

let server, browser;
before(async () => {
  server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const m = url.match(/^\/case\/(\w+)$/);
    if (m && CASES[m[1]]) { res.writeHead(200, { 'content-type': 'text/html' }); res.end(page(m[1])); return; }
    const file = join(DASH, url);
    // Only the dashboard's own modules are served; every client file (data/...) is a 404, as a file the tree lacks.
    if (!/\.m?js$/.test(url) || !file.startsWith(DASH)) { res.writeHead(404); res.end(); return; }
    try { const body = source(url.slice(1)); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  browser = await chromium.launch({ headless: true });
}, { timeout: 120000 });
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(name, mutant = null) {
  const tab = await browser.newPage();
  try {
    if (mutant) {
      const file = mutant[5] ?? STAGE, was = source(file);
      assert.equal(was.split(mutant[1]).length, 2, `${String(mutant[0])}: anchor appears once`);
      await tab.route(`**/${file}`, route => route.fulfill({ contentType: 'text/javascript', body: was.replace(mutant[1], mutant[2]) }));
    }
    await tab.goto(`http://127.0.0.1:${server.address().port}/case/${name}`);
    const out = await (await tab.waitForFunction(() => window.__out, null, { timeout: 90000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    return out;
  } finally { await tab.close(); }
}

const CHECK = {
  catchup(out) {
    assert.equal(out.runaway, null, `catch-up bounded: a frame spammed more than ${RUNAWAY} copies (${JSON.stringify(out)})`);
    // 7 chains (3 torches, 1 portal, 3 on the shared Init), at most 2 copies each in the frame after the gap.
    assert.ok(out.jump <= 14, `catch-up bounded: ${out.jump} copies in the frame after an hour (${JSON.stringify(out)})`);
    // Every chain was behind by an hour: its first copy restarts at the old end (Legacy), its second starts now; the frame stops there.
    for (const [k, n] of Object.entries(out.afterJump)) assert.equal(n, 2, `skips ahead: ${k} made ${n} copies in the frame after an hour (${JSON.stringify(out)})`);
    assert.equal(Object.keys(out.afterJump).length, 7, `skips ahead: every chain repeats (${JSON.stringify(out)})`);
    // 2.5 s later every chain still repeats as Legacy does (47 every 600 ms, 316 every 200 ms), never more than once a frame each.
    for (const k of ['torch0/47/0', 'torch1/47/0', 'torch2/47/0', 'shared/47/0', 'shared/47/1'])
      assert.ok((out.later[k] ?? 0) >= 3, `keeps repeating: ${k} ${out.later[k]} (${JSON.stringify(out)})`);
    for (const k of ['portal/316/0', 'shared/316/0']) assert.ok((out.later[k] ?? 0) >= 9, `keeps repeating: ${k} ${out.later[k]} (${JSON.stringify(out)})`);
    assert.ok(out.maxAfter <= 7, `catch-up bounded: ${out.maxAfter} copies in one later frame`);
    assert.equal(out.early, 0, 'not early: a repeat started before the tick Legacy set for it');
  },
  prim(out) {
    assert.ok(out.texFailed && out.before > 0, `the texture really was missing and the effect spammed: ${JSON.stringify(out)}`);
    assert.equal(out.runaway, null, `prim bounded: a frame spammed more than ${RUNAWAY} copies (${JSON.stringify(out)})`);
    assert.ok(out.maxSpams <= 6, `prim bounded: ${out.maxSpams} copies in one frame`); // 2 chains, at most 3 spams each
    assert.equal(out.early, 0, 'not early: a repeat started before the tick Legacy set for it (a positive repeatDelay)');
  },
  idle(out) {
    assert.equal(out.thrown, null, `idle frees: clean threw ${out.thrown}`);
    assert.ok(out.freed, `idle frees: a file unused for over 30 s is still in memory (${JSON.stringify(out)})`);
    assert.equal(out.touched, 0, 'global untouched: nothing is put on the page\'s global object for Legacy\'s clean');
    assert.equal(out.globalLeft, false, 'global untouched: the page has no requestIdleCallback after Legacy\'s clean');
  },
};

for (const name of Object.keys(CASES)) {
  test(`${name}: the eye's frames stay bounded and memory is freed`, { timeout: 120000 }, async () => { CHECK[name](await run(name)); });
}
for (const mutant of MUTANTS) {
  test(`mutant: ${mutant[0]} -> red (${mutant[4]})`, { timeout: 120000 }, async () => {
    const out = await run(mutant[3], mutant);
    assert.throws(() => CHECK[mutant[3]](out), new RegExp(mutant[4]), `${mutant[0]} survived: ${JSON.stringify(out)}`);
  });
}

// Class names in a bundle: every `class X` the minifier wrote names a distinct X (EffectManager.js:411 keys lists by it).
const duplicateClassNames = source => {
  const seen = new Map();
  for (const m of source.matchAll(/\bclass ([\w$]+)\s*(?:extends\s+[\w$.]+\s*)?\{/g)) seen.set(m[1], (seen.get(m[1]) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1);
};
test('names: the bundle the page loads keeps one name per class', () => {
  assert.deepEqual(duplicateClassNames(readFileSync(BUNDLE, 'utf8')), [], 'names: classes share a name in odin-rbl-bundle/odin-rbl-stage.js');
});
test('mutant: generator without keepNames -> red (names)', { timeout: 180000 }, async () => {
  const gen = join(REPO, 'scripts/gen-odin-rbl-bundle.mjs'), source = readFileSync(gen, 'utf8');
  assert.equal(source.split('keepNames: true').length, 2, 'anchor appears once');
  const copy = join(REPO, 'scripts', `.g211-crash-guards-mutant-${process.pid}.mjs`), out = mkdtempSync(join(tmpdir(), 'g211-names-'));
  writeFileSync(copy, source.replace('keepNames: true', 'keepNames: false'));
  try {
    await (await import(`file:///${copy.replaceAll('\\', '/')}`)).bundle(out);
    assert.notDeepEqual(duplicateClassNames(readFileSync(join(out, 'odin-rbl-stage.js'), 'utf8')), [], 'names mutant survived');
  } finally { rmSync(copy, { force: true }); rmSync(out, { recursive: true, force: true }); }
});

test('sound guard: a file the tree lacks is asked once; a network failure (offline a moment) is not a missing file and is asked again (R42-3)', async () => {
  const { installSoundGuard } = await import('../ops/ro-stack/dashboard/odin-rbl-sound-guard.mjs'), asked = [], answers = new Map([['/s/none.wav', () => Promise.resolve({ ok: false, status: 404 })], ['/s/late.wav', () => (asked.filter(u => u === '/s/late.wav').length === 1 ? Promise.reject(new TypeError('Load failed')) : Promise.resolve({ ok: true }))]]);
  const win = { fetch: url => { asked.push(url); return answers.get(url)(); } }; installSoundGuard({ prefix: '/s/', win, warn() {} });
  for (let i = 0; i < 3; i++) await assert.rejects(win.fetch('/s/none.wav')); assert.equal(asked.length, 1); await assert.rejects(win.fetch('/s/late.wav'), TypeError); assert.equal((await win.fetch('/s/late.wav')).ok, true, 'the next play has its sound');
});
