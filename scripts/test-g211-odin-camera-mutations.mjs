// G8L-211 K8: every judgement and comparison of the camera and of what K8 changed in the eye (odin-eye-camera.js, odin-eye.js readHero /
// followHero / battleView / frame / finishClose, odin-eye-damage.js camera terms and release), one line deleted and one condition changed.
// Mutants live in memory (registerHooks and readFileSync), never in the product tree; two run at a time, each with its own time limit.
// KILLED is a case of scripts/test-g211-odin-camera.mjs that failed against a mutant applied exactly once. Not applied, a broken mutant or a
// time-out says nothing about the mutant: the table is red. A pull request that touched no input prints SKIP_NOT_TOUCHED (lib/mutation-scope.mjs).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scopeDecision } from './lib/mutation-scope.mjs';

const REPO = fileURLToPath(new URL('../', import.meta.url));
const SUITE = 'scripts/test-g211-odin-camera.mjs';
const dash = name => new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url);
export const INPUTS = ['package-lock.json', SUITE, 'scripts/test-g211-odin-camera-mutations.mjs', 'scripts/lib/rbl-camera-legacy.mjs', 'scripts/lib/mutation-scope.mjs',
  'scripts/lib/odin-eye-alloc-lint.mjs', 'scripts/lib/odin-fx-fixture.mjs', 'scripts/lib/damage-gl-double.mjs', 'tests/ops/odin-eye-fixture.ts',
  'scripts/fixtures/rbl-camera-00018f7/SOURCE.json', 'scripts/fixtures/rbl-camera-00018f7/Renderer/Camera.js', 'scripts/fixtures/rbl-camera-00018f7/Preferences/Camera.js',
  ...['odin-eye-camera.js', 'odin-eye.js', 'odin-eye-damage.js', 'odin-eye-post.js', 'odin-eye-text.js', 'odin-ground.js', 'odin-fx-engine.mjs', 'odin-fx-gl.mjs',
    'odin-fx-data.generated.js', 'damage-fx-view.mjs', 'combat-timeline.mjs'].map(name => `ops/ro-stack/dashboard/${name}`)];
const C = 'odin-eye-camera.js', E = 'odin-eye.js', D = 'odin-eye-damage.js';
const UPDATE_TAIL = '    cam.lagX = x - cam.x; cam.lagY = y - cam.y;\n  }\n  // One frame';
const SMOOTH = 'if (smooth) { cam.x = Math.fround(cam.x + (x - cam.x) * lerp); cam.y = Math.fround(cam.y + (y - cam.y) * lerp); } else { cam.x = Math.fround(x); cam.y = Math.fround(y); }';
const FOLLOW = 'if (!cam.ready || map !== cam.map || Math.hypot(x - cam.prevX, y - cam.prevY) > Math.max(WARP, (tick - cam.lastTick) / STRIDE)) { cam.map = map; snap(cam, x, y, tick); return; }';
// R1 (review F1): the frame before's hero is the target; this frame's hero is kept for the next and is what the lag is measured from.
const STEP = '    update(cam, cam.prevX, cam.prevY, tick, smooth);\n    cam.prevX = x; cam.prevY = y; cam.lagX = x - cam.x; cam.lagY = y - cam.y;\n  }';
const FOLLOWED = 'CAMERA.follow(camera, heroLive.map, x, y, t, CAMERA.SMOOTH);';
const NOHERO = 'if (!heroSelf || !Number.isFinite(x) || !Number.isFinite(y)) { CAMERA.release(camera); return; }';
const RELEASE = 'if (changed && name !== null && sightMapName !== null && !Object.isFrozen(camera)) root.roOdinEyeCamera?.release(camera);';
// [name, file, from, to]
export const MUTANTS = [
  // ---- odin-eye-camera.js update: Camera.js:491-492, :503-511 ----
  ['camera: lerp not capped', C, 'Math.min((tick - cam.lastTick) * RATE, 1.0)', '((tick - cam.lastTick) * RATE)'],
  ['camera: lerp capped at 2', C, '(tick - cam.lastTick) * RATE, 1.0)', '(tick - cam.lastTick) * RATE, 2.0)'],
  ['camera: rate changed', C, 'const RATE = 0.006;', 'const RATE = 0.0006;'],
  ['camera: tick not kept', C, '    cam.lastTick = tick;\n    if (smooth)', '    if (smooth)'],
  ['camera: smooth step deleted', C, SMOOTH, 'if (smooth) { } else { cam.x = Math.fround(x); cam.y = Math.fround(y); }'],
  ['camera: smooth off deleted', C, SMOOTH, 'if (smooth) { cam.x = Math.fround(cam.x + (x - cam.x) * lerp); cam.y = Math.fround(cam.y + (y - cam.y) * lerp); } else { }'],
  ['camera: smooth inverted', C, SMOOTH, SMOOTH.replace('if (smooth)', 'if (!smooth)')],
  ['camera: smooth always', C, SMOOTH, SMOOTH.replace('if (smooth)', 'if (true)')],
  ['camera: update not float32', C, 'cam.x = Math.fround(cam.x + (x - cam.x) * lerp);', 'cam.x = cam.x + (x - cam.x) * lerp;'],
  ['camera: lag not written', C, UPDATE_TAIL, '  }\n  // One frame'],
  ['camera: update lag y from x', C, UPDATE_TAIL, UPDATE_TAIL.replace('cam.lagY = y - cam.y;', 'cam.lagY = x - cam.x;')],
  ['camera: default smooth off', C, 'tick, smooth = true) {', 'tick, smooth = false) {'],
  // ---- snap (Camera.init :273, :280-282) and release ----
  ['camera: snap not float32', C, 'cam.x = Math.fround(x); cam.y = Math.fround(y); cam.prevX = x;', 'cam.x = x; cam.y = y; cam.prevX = x;'],
  ['camera: snap keeps no hero', C, ' cam.prevX = x; cam.prevY = y; cam.lagX = x - cam.x; cam.lagY = y - cam.y; cam.lastTick', ' cam.lagX = x - cam.x; cam.lagY = y - cam.y; cam.lastTick'],
  ['camera: snap keeps no hero y', C, ' cam.prevX = x; cam.prevY = y; cam.lagX = x - cam.x; cam.lagY = y - cam.y; cam.lastTick', ' cam.prevX = x; cam.lagX = x - cam.x; cam.lagY = y - cam.y; cam.lastTick'],
  ['camera: snap keeps the old tick', C, ' cam.lastTick = tick; cam.ready = true;', ' cam.ready = true;'],
  ['camera: snap leaves it unready', C, ' cam.lastTick = tick; cam.ready = true;', ' cam.lastTick = tick; cam.ready = false;'],
  ['camera: release keeps it ready', C, 'function release(cam) { cam.ready = false; ', 'function release(cam) { '],
  ['camera: release keeps the lag', C, 'cam.ready = false; cam.lagX = cam.lagY = 0; }', 'cam.ready = false; }'],
  // ---- follow: first frame, new map, warp ----
  ['follow: delete the init line', C, FOLLOW, ''],
  ['follow: a first frame follows', C, FOLLOW, FOLLOW.replace('!cam.ready || ', '')],
  ['follow: ready inverted', C, FOLLOW, FOLLOW.replace('!cam.ready', 'cam.ready')],
  ['follow: a new map follows', C, FOLLOW, FOLLOW.replace(' map !== cam.map ||', '')],
  ['follow: map compared equal', C, FOLLOW, FOLLOW.replace('map !== cam.map', 'map === cam.map')],
  ['follow: a warp follows', C, FOLLOW, FOLLOW.replace(' || Math.hypot(x - cam.prevX, y - cam.prevY) > Math.max(WARP, (tick - cam.lastTick) / STRIDE)', '')],
  ['follow: six cells is a warp', C, FOLLOW, FOLLOW.replace('> Math.max(WARP', '>= Math.max(WARP')],
  ['follow: warp per axis', C, FOLLOW, FOLLOW.replace('Math.hypot(x - cam.prevX, y - cam.prevY)', 'Math.max(Math.abs(x - cam.prevX), Math.abs(y - cam.prevY))')],
  // Review R09 (F2): the warp measured from the camera instead of the frame before's hero.
  ['R09 follow: warp measured from the camera', C, FOLLOW, FOLLOW.replace('Math.hypot(x - cam.prevX, y - cam.prevY)', 'Math.hypot(x - cam.x, y - cam.y)')],
  ['follow: warp measured on x only', C, FOLLOW, FOLLOW.replace('Math.hypot(x - cam.prevX, y - cam.prevY)', 'Math.hypot(x - cam.prevX, 0)')],
  // R1 F1: Legacy's frame order (MapRenderer.js:326 before EntityRender.js:120).
  ['follow: target is this frame (F1)', C, STEP, STEP.replace('update(cam, cam.prevX, cam.prevY,', 'update(cam, x, y,')],
  ['follow: target y from x', C, STEP, STEP.replace('update(cam, cam.prevX, cam.prevY,', 'update(cam, cam.prevX, cam.prevX,')],
  ['follow: update deleted', C, STEP, STEP.replace('    update(cam, cam.prevX, cam.prevY, tick, smooth);\n', '')],
  ['follow: hero not kept', C, STEP, STEP.replace('cam.prevX = x; cam.prevY = y; ', '')],
  ['follow: hero y not kept', C, STEP, STEP.replace('cam.prevY = y; ', '')],
  ['follow: lag from the target', C, STEP, STEP.replace(' cam.lagX = x - cam.x; cam.lagY = y - cam.y;', '')],
  ['follow: lag y from x', C, STEP, STEP.replace('cam.lagY = y - cam.y;', 'cam.lagY = x - cam.x;')],
  ['follow: warp at 7', C, 'const WARP = 6, STRIDE = 20;', 'const WARP = 7, STRIDE = 20;'],
  // R1: a long frame is a walk up to a cell per MIN_WALK_SPEED ms (rAthena mmo.hpp:95).
  ['follow: no allowance for a long frame', C, FOLLOW, FOLLOW.replace('Math.max(WARP, (tick - cam.lastTick) / STRIDE)', 'WARP')],
  ['follow: allowance is a cap', C, FOLLOW, FOLLOW.replace('Math.max(WARP,', 'Math.min(WARP,')],
  ['follow: allowance from a reversed gap', C, FOLLOW, FOLLOW.replace('(tick - cam.lastTick) / STRIDE', '(cam.lastTick - tick) / STRIDE')],
  ['follow: a faster stride', C, 'const WARP = 6, STRIDE = 20;', 'const WARP = 6, STRIDE = 19;'],
  ['follow: a slower stride', C, 'const WARP = 6, STRIDE = 20;', 'const WARP = 6, STRIDE = 21;'],
  ['follow: map not kept', C, '{ cam.map = map; snap(', '{ snap('],
  ['follow: not counted', C, '    cam.updates++;\n', ''],
  // ---- odin-eye.js: one hero read a frame, one camera update a frame of an open eye ----
  ['eye: no camera module, stands still', E, 'camera = CAMERA ? CAMERA.create() : Object.freeze', 'camera = false ? CAMERA.create() : Object.freeze'],
  ['eye: scene cell fallback', E, "?? { x: CELL, y: -CELL };", '?? { x: 0, y: 0 };'],
  ['eye: frame never follows', E, '      if (st.opened) followHero(t);\n', ''],
  ['eye: closing frames follow', E, 'if (st.opened) followHero(t);', 'followHero(t);'],
  ['eye: hero read kept across frames', E, '      heroRead = false;\n', ''],
  ['eye: hero read twice a frame', E, '      if (heroRead) return;\n', ''],
  ['eye: read guard inverted', E, 'if (heroRead) return;', 'if (!heroRead) return;'],
  ['eye: no live still reads', E, '      if (!heroLive) return;\n      let own', '      let own'],
  ['eye: a track throw escapes', E, "try { own = source.position('self'); } catch { own = null; }", "own = source.position('self');"],
  ['eye: null track is a hero', E, 'if (own === null || own === undefined) {', 'if (own === undefined) {'],
  ['eye: missing track is a hero', E, 'if (own === null || own === undefined) {', 'if (own === null) {'],
  ['eye: followHero without the module', E, '      if (!CAMERA) return;\n      readHero();', '      readHero();'],
  ['eye: no hero keeps the camera', E, NOHERO, NOHERO.replace('CAMERA.release(camera); ', '')],
  ['eye: no hero check deleted', E, NOHERO, ''],
  // Review R19 (F3): the eye's live map not handed to the camera.
  ['R19 eye: map passed constant', E, FOLLOWED, FOLLOWED.replace('heroLive.map', "'m'")],
  ['eye: follow line deleted', E, FOLLOWED, ''],
  // R1 MINOR-3: reopened while closing.
  ['eye: reopen while closing keeps the camera', E, '        CAMERA?.release(camera); // reopened while closing', '        // reopened while closing'],
  ['eye: hero x not checked', E, NOHERO, NOHERO.replace(' || !Number.isFinite(x)', '')],
  ['eye: hero y not checked', E, NOHERO, NOHERO.replace(' || !Number.isFinite(y)', '')],
  ['eye: ground x on the hero', E, 'x: self?.x - camera.lagX, y:', 'x: self?.x, y:'],
  ['eye: ground y on the hero', E, 'y: self?.y - camera.lagY, pxPerCell', 'y: self?.y, pxPerCell'],
  ['eye: minimap x on the hero', E, '((Number(self.x) - camera.lagX) / map.width)', '(Number(self.x) / map.width)'],
  ['eye: minimap y on the hero', E, '(map.height - (Number(self.y) - camera.lagY))', '(map.height - Number(self.y))'],
  ['eye: scene not moved', E, 'ctx.translate(camera.lagX * sceneCell.x, camera.lagY * sceneCell.y); ', ''],
  ['eye: scene restore deleted', E, 'scene?.draw(ctx, t, hero, SCENE_STAGE); ctx.restore(); return; }', 'scene?.draw(ctx, t, hero, SCENE_STAGE); return; }'],
  ['eye: markers not moved', E, 'ctx.save(); ctx.translate(camera.lagX * CELL, -camera.lagY * CELL);', 'ctx.save();'],
  ['eye: markers y sign', E, 'ctx.translate(camera.lagX * CELL, -camera.lagY * CELL);', 'ctx.translate(camera.lagX * CELL, camera.lagY * CELL);'],
  ['eye: markers restore deleted', E, '      hero(ctx, t);\n      ctx.restore();\n    }', '      hero(ctx, t);\n    }'],
  ['eye: a close keeps the camera', E, '      if (CAMERA) CAMERA.release(camera);\n', ''],
  // ---- odin-eye-damage.js: every answer relative to the camera; sight's move is Camera.init ----
  ['damage: live number x on the hero', D, '(p.x - (self.x - camera.lagX) + Number(x))', '(p.x - self.x + Number(x))'],
  ['damage: live number y on the hero', D, '(p.y - (self.y - camera.lagY) + Number(y)', '(p.y - self.y + Number(y)'],
  ['damage: sight x on the hero', D, 'sightX = self.x - camera.lagX;', 'sightX = self.x;'],
  ['damage: sight y on the hero', D, 'sightY = self.y - camera.lagY;', 'sightY = self.y;'],
  ['damage: effect x on the hero', D, 'fxSpot(cell.x - (selfCell.x - camera.lagX),', 'fxSpot(cell.x - selfCell.x,'],
  ['damage: effect y on the hero', D, ', cell.y - (selfCell.y - camera.lagY)) : null', ', cell.y - selfCell.y) : null'],
  ['damage: tracked x on the hero', D, 'answerSight(hold.x - (selfCell.x - camera.lagX),', 'answerSight(hold.x - selfCell.x,'],
  ['damage: tracked y on the hero', D, 'hold.y - (selfCell.y - camera.lagY), GROUND', 'hold.y - selfCell.y, GROUND'],
  ['damage: a warp keeps the camera', D, RELEASE, ''],
  ['damage: release on any change', D, RELEASE, RELEASE.replace('changed && ', '')],
  ['damage: sight closing releases', D, RELEASE, RELEASE.replace('name !== null && ', '')],
  ['damage: a first read releases', D, RELEASE, RELEASE.replace(' && sightMapName !== null', '')],
  ['damage: a first read compared equal', D, RELEASE, RELEASE.replace('sightMapName !== null', 'sightMapName === null')],
  ['damage: a still camera is released', D, RELEASE, RELEASE.replace(' && !Object.isFrozen(camera)', '')],
  // Review R28 (F4): sight's own map change not released (identity changes only).
  ['R28 damage: release uses identity only', D, RELEASE, RELEASE.replace('changed && name !== null', 'changed && name === sightMapName && name !== null')],
];

function hookFor(file, from, to) {
  const target = dash(file).href, path = fileURLToPath(dash(file)).toLowerCase();
  return `import { registerHooks, syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';
    let applied = 0;
    const swap = text => { const source = String(text), from = ${JSON.stringify(from)};
      if (source.split(from).length !== 2) throw Error('mutation anchor drift');
      if (++applied === 1) console.log('MUTANT_APPLIED');
      return source.replace(from, () => ${JSON.stringify(to)}); };
    registerHooks({ load(url, context, next) { const result = next(url, context);
      return url === ${JSON.stringify(target)} ? { ...result, source: swap(result.source) } : result; } });
    const read = fs.readFileSync;
    fs.readFileSync = function (name, ...rest) { const value = read.call(this, name, ...rest);
      const hit = name instanceof URL ? name.href === ${JSON.stringify(target)} : String(name).toLowerCase() === ${JSON.stringify(path)};
      return hit && typeof value === 'string' ? swap(value) : value; };
    syncBuiltinESMExports();`;
}
const MUTANT_MS = 120000;
const FIRST_FAILURE = /^\s*(?:✖|not ok \d+ -) (.+?)(?: \(\d|$)/mu;
function runSuite(hook) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', hook, '--test-reporter=spec', SUITE],
      { cwd: REPO, windowsHide: true, env: { ...process.env, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: undefined } });
    let output = '', timedOut = false;
    const take = chunk => { if (output.length < 4 * 1024 * 1024) output += chunk; };
    child.stdout.on('data', take); child.stderr.on('data', take);
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, MUTANT_MS);
    child.on('close', (status, signal) => { clearTimeout(timer); resolve({ status, signal, output, timedOut }); });
  });
}
export function classify(child) {
  if (child.timedOut) return { verdict: 'TIMEOUT', by: '' };
  if (/mutation anchor drift/.test(child.output)) return { verdict: 'INVALID', by: 'ANCHOR_DRIFT' };
  if (/SyntaxError/.test(child.output)) return { verdict: 'INVALID', by: 'BROKEN_MUTANT' };
  if (child.output.split('MUTANT_APPLIED').length !== 2) return { verdict: 'INVALID', by: 'NOT_APPLIED_ONCE' };
  const failed = FIRST_FAILURE.exec(child.output)?.[1] ?? '';
  if (failed && child.status === 1) return { verdict: 'KILLED', by: failed };
  if (child.status === 0 && !child.signal && !failed) return { verdict: 'SURVIVED', by: '' };
  return { verdict: 'INVALID', by: child.signal ? `SIGNAL ${child.signal}` : `EXIT ${child.status}` };
}

test('every anchor is in its file exactly once, and every mutant changes it', () => {
  for (const [name, file, from, to] of MUTANTS) {
    assert.equal(readFileSync(dash(file), 'utf8').split(from).length, 2, `anchor of ${name}`);
    assert.notEqual(from, to, name);
  }
  assert.equal(new Set(MUTANTS.map(([name]) => name)).size, MUTANTS.length, 'names are unique');
});
test('the classifier: only a case failing against an applied mutant is a kill', () => {
  assert.deepEqual(classify({ output: 'MUTANT_APPLIED\n✖ a case (1ms)\n', status: 1 }), { verdict: 'KILLED', by: 'a case' });
  assert.deepEqual(classify({ output: 'MUTANT_APPLIED\n✔ a case (1ms)\n', status: 0 }), { verdict: 'SURVIVED', by: '' });
  assert.equal(classify({ output: '✖ a case (1ms)\n', status: 1 }).verdict, 'INVALID');
  assert.equal(classify({ output: 'MUTANT_APPLIED\nMUTANT_APPLIED\n✖ a case (1ms)\n', status: 1 }).verdict, 'INVALID');
  assert.equal(classify({ output: 'MUTANT_APPLIED\nError: mutation anchor drift\n', status: 1 }).verdict, 'INVALID');
  assert.equal(classify({ output: 'MUTANT_APPLIED\n', status: null, signal: 'SIGKILL' }).verdict, 'INVALID');
  assert.equal(classify({ output: '', timedOut: true }).verdict, 'TIMEOUT');
});
const scope = scopeDecision({ inputs: INPUTS, cwd: REPO });
if (scope.skip) console.log(`SKIP_NOT_TOUCHED ${scope.files}`);
else describe('K8 camera mutants (two at a time)', { concurrency: 2 }, () => {
  for (const [name, file, from, to] of MUTANTS) it(name, { timeout: MUTANT_MS + 30000 }, async () => {
    const result = classify(await runSuite(`data:text/javascript,${encodeURIComponent(hookFor(file, from, to))}`));
    console.log(`MUTANT\t${result.verdict}\t${name}\t${file}\t${result.by}`);
    assert.equal(result.verdict, 'KILLED', `${name}: ${result.verdict} ${result.by}`);
  });
});
