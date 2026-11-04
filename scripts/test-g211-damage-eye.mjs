// G8L-211 S13: public eye mount + numeric view, using the existing manual-clock eye fixture.
// Geometry authority: eye scene CELL=6, ZM=2, FEET=18; upstream Damage.js:581-649 adds world xyz offsets.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import { createDamageFxView } from '../ops/ro-stack/dashboard/damage-fx-view.mjs';

const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../tests/ops/odin-eye-fixture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: fixtureModule.exports, module: fixtureModule });
const { fixture } = fixtureModule.exports;
await import('../ops/ro-stack/dashboard/odin-eye-post.js');
await import('../ops/ro-stack/dashboard/odin-eye.js');

function page(extra = {}) {
  const p = fixture();
  Object.assign(globalThis, p.globals);
  // Extend the existing fixture only with browser cleanup primitives it does not yet exercise.
  p.document.removeEventListener = (key, callback) => { if (p.listeners.get(key) === callback) p.listeners.delete(key); };
  p.button.removeEventListener = (key, callback) => p.button.listeners.set(key, (p.button.listeners.get(key) ?? []).filter(f => f !== callback));
  p.log.offsetLeft = 17; p.log.offsetTop = 29;
  const live = { playerId: 999, playerX: 100, playerY: 100,
    monsters: [{ id: 20, x: 103, y: 101 }], players: [{ id: 30, x: 98, y: 102 }] };
  const tracks = new Map([['self', { x: 101, y: 101 }], ['monster:20', { x: 105, y: 104 }], ['player:30', { x: 99, y: 105 }]]);
  const keys = [];
  const eye = globalThis.roOdinEye.mount({ ...p.options, live: () => live, selfId: () => 10,
    position: key => { keys.push(key); return tracks.get(key) ?? null; }, ...extra });
  return { ...p, eye, live, tracks, keys };
}
function nearPoint(actual, x, y) {
  assert.ok(actual, 'known visible entity must project');
  assert.ok(Math.abs(actual.x - x) < 1e-9, `x ${actual.x} != ${x}`);
  assert.ok(Math.abs(actual.y - y) < 1e-9, `y ${actual.y} != ${y}`);
}

test('eye bridge behavior: real scene projection, shard clipping, resize and lifecycle', () => {
  const mounted = [];
  const p = page({ onMount: api => mounted.push(api) }), { eye } = p;
  assert.deepEqual(mounted, [eye], 'composition callback receives the public controller exactly once');
  assert.equal(eye.isOpen(), false);
  assert.equal(eye.damageLayer(), null);
  assert.equal(eye.projectDamage(10, [0, 0, 0]), null);
  assert.equal(p.frames.size, 0, 'closed eye must not schedule work');
  eye.open(false);
  p.step();
  const layer = eye.damageLayer(), field = eye.field();
  assert.ok(layer);
  assert.equal(layer.tagName, 'div');
  assert.equal(eye.isOpen(), true);
  assert.equal(layer.style.position, 'absolute');
  assert.equal(layer.style.pointerEvents, 'none');
  assert.equal(layer.style.left, '17px'); assert.equal(layer.style.top, '29px');
  assert.equal(layer.style.width, '390px'); assert.equal(layer.style.height, '410px');
  assert.equal(layer.style.overflow, 'hidden');
  assert.equal(layer.hidden, false);
  assert.ok(p.win.children.indexOf(layer) < p.win.children.indexOf(p.log), 'numbers remain beneath masked LOG');
  const under = p.win.children.find(n => n.className.includes('odin-eye-under'));
  assert.ok(p.win.children.indexOf(layer) > p.win.children.indexOf(under), 'numbers remain above world canvas');
  assert.equal(layer.style.zIndex, '0');
  assert.match(layer.style.clipPath, /^path\("M/);
  const triangles = [...layer.style.clipPath.matchAll(/M([^Z]+)Z/g)].map(match => match[1].match(/-?\d+(?:\.\d+)?/g).map(Number));
  assert.equal(triangles.length, field.revShards.length, 'clip contains each revealed triangle, not the full LOG rectangle');
  for (let i = 0; i < triangles.length; i++) {
    assert.equal(triangles[i].length, 6);
    field.revShards[i].p.flat().forEach((v, j) => assert.ok(Math.abs(v - triangles[i][j]) < .001));
  }
  // Hand-calculated screen deltas: one world cell = 12 CSS px, feet = 36 CSS px below field.win.
  nearPoint(eye.projectDamage(10, [0, 0, 0]), field.win.x, field.win.y + 36);
  nearPoint(eye.projectDamage('20', [1, -2, 3]), field.win.x + 60, field.win.y - 12);
  nearPoint(eye.projectDamage(30, [0, 0, 0]), field.win.x - 24, field.win.y - 12);
  assert.ok(p.keys.includes('monster:20')); assert.ok(p.keys.includes('player:30'));
  p.tracks.clear();
  nearPoint(eye.projectDamage(20, [0, 0, 2]), field.win.x + 36, field.win.y);
  nearPoint(eye.projectDamage(30, [0, 0, 0]), field.win.x - 24, field.win.y + 12);
  for (const id of [999, 12345, 0, -1, null, undefined, true, [20], 'monster:20']) assert.equal(eye.projectDamage(id, [0, 0, 0]), null, 'unknown IDs never get guessed anchors');
  for (const offset of [[NaN, 0, 0], [0, Infinity, 0], [0, 0, null], [true, 0, 0], [' ', 0, 0], [[1], 0, 0], [], null]) assert.equal(eye.projectDamage(10, offset), null);
  p.live.playerX = null;
  assert.equal(eye.projectDamage(20, [0, 0, 0]), null, 'missing self coordinates cannot become zero');
  p.live.playerX = 100;
  p.live.monsters[0].x = null;
  assert.equal(eye.projectDamage(20, [0, 0, 0]), null);
  p.live.monsters[0].x = 103;

  const view = createDamageFxView({ document: p.document, now: p.options.now, requestFrame: p.options.requestAnimationFrame,
    eyeLayer: eye.damageLayer, project: eye.projectDamage, layers: () => ({ log: false, eye: true }) });
  view.onCue({ kind: 'hit', entity: 20, damage: 0, t: p.options.now(), facts: { s: 20, t: 10, tk: 'pc' } });
  assert.equal(layer.children.length, 1);
  assert.equal(layer.children[0].textContent, 'MISS');
  assert.equal(layer.children[0].style.left, `${field.win.x + 36}px`);
  // Feet at ground 12 px/cell (+24), MISS z=3.5 lifted at 35 px/cell through the 230 deg camera (3.5*35*.64279).
  assert.ok(Math.abs(parseFloat(layer.children[0].style.top) - (field.win.y + 24 - 78.7415)) < .01, layer.children[0].style.top);
  view.clear();
  const originalClip = layer.style.clipPath;
  p.log.offsetWidth = 900; p.log.offsetHeight = 520; p.log.offsetLeft = 23; p.log.offsetTop = 41;
  p.resize(); p.step();
  assert.equal(eye.damageLayer(), layer, 'resize reuses the single bounded layer');
  assert.equal(layer.style.width, '900px'); assert.equal(layer.style.height, '520px');
  assert.equal(layer.style.left, '23px'); assert.equal(layer.style.top, '41px');
  assert.notEqual(layer.style.clipPath, originalClip);
  nearPoint(eye.projectDamage(10, [0, 0, 0]), eye.field().win.x, eye.field().win.y + 36);
  layer.append(p.element('span'));
  p.document.visibilityState = 'hidden'; p.listeners.get('visibilitychange')();
  assert.equal(layer.hidden, true); assert.equal(eye.projectDamage(10, [0, 0, 0]), null);
  assert.equal(layer.children.length, 0); assert.equal(p.frames.size, 0);
  p.document.visibilityState = 'visible'; p.listeners.get('visibilitychange')(); p.step();
  assert.equal(layer.hidden, false);
  layer.append(p.element('span'));
  eye.close();
  assert.equal(eye.isOpen(), false); assert.equal(eye.damageLayer(), null);
  assert.equal(eye.projectDamage(10, [0, 0, 0]), null);
  assert.equal(layer.hidden, true); assert.equal(layer.children.length, 0);
  p.step(1000); assert.equal(p.frames.size, 0);
  eye.open(false); p.step();
  eye.destroy();
  assert.equal(eye.isOpen(), false); assert.equal(eye.projectDamage(10, [0, 0, 0]), null);
  assert.equal(layer.parentNode, null); assert.equal(p.frames.size, 0);
  assert.equal(p.listeners.size, 0);
  p.button.click(); eye.open(false); p.resize();
  assert.equal(p.frames.size, 0, 'destroyed controller cannot restart');

  const q = page({ observed: () => false }); q.eye.open(true); q.step(16);
  assert.equal(q.eye.projectDamage(20, [0, 0, 0]), null, 'unobserved entities are not drawn in the eye');
  const initialMask = q.eye.damageLayer().style.maskImage;
  assert.match(initialMask, /radial-gradient/);
  q.step(240); assert.notEqual(q.eye.damageLayer().style.maskImage, initialMask, 'existing RAF advances reveal clipping');
  q.step(3000); assert.equal(q.eye.damageLayer().style.maskImage, '');
  q.eye.destroy();
});

if (process.env.G211_DAMAGE_EYE_PROBE !== '1') {
  const target = new URL('../ops/ro-stack/dashboard/odin-eye.js', import.meta.url).href;
  const mutants = [
    ['delete-projection-call', 'return projectPoint(p, self, position);', 'return null;'],
    ['wrong-self-id', 'const selfId = safe(source.selfId);', 'const selfId = live.playerId;'],
    ['wrong-monster-id-map', 'key = `monster:${id}`;', 'key = `player:${id}`;'],
    ['drop-shard-clip', 'st.damage.style.clipPath =', 'st.damage.style.unusedClip ='],
    ['ignore-close', 'if (!st.opened || !visible() || !st.field) return null;', 'if (!visible() || !st.field) return null;'],
  ];
  for (const [name, from, to] of mutants) test(`eye bridge mutant ${name} is killed`, { timeout: 30000 }, () => {
    const hook = `import { registerHooks } from 'node:module';
      registerHooks({ load(url, context, next) { const result = next(url, context);
        if (url !== ${JSON.stringify(target)}) return result;
        const source = String(result.source), from = ${JSON.stringify(from)};
        if (source.split(from).length !== 2) throw Error('mutation anchor drift');
        console.log('MUTANT_APPLIED ${name}');
        return { ...result, source: source.replace(from, ${JSON.stringify(to)}) };
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import', `data:text/javascript,${encodeURIComponent(hook)}`,
      '--test', '--test-timeout=20000', fileURLToPath(import.meta.url)], { encoding: 'utf8', windowsHide: true, timeout: 25000,
      maxBuffer: 2 * 1024 * 1024, env: { ...process.env, G211_DAMAGE_EYE_PROBE: '1', NODE_TEST_CONTEXT: undefined } });
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp(`MUTANT_APPLIED ${name}`));
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, output); assert.match(output, /AssertionError/);
    console.log(`KILLED ${name} exit=1 AssertionError`);
  });
}
