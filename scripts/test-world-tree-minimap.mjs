import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext, runInContext, createContext } from 'node:vm';
import test from 'node:test';
import { webRuntimeSourceClass } from '../ops/ro-stack/web-runtime-source-policy.mjs';

const read = name => readFileSync(`ops/ro-stack/dashboard/${name}.js`, 'utf8');
const treeSource = read('world-tree-minimap'), frameSource = read('world-tree-frame');
const original = runInNewContext(`${read('original-minimap')}; roOriginalMinimap`);

test('all World Tree presentation files are admitted to the Web release payload', () => {
  for (const file of ['world-tree-minimap.js', 'world-tree-frame.js', 'world-tree-minimap.css', 'world-tree-v3b.png'])
    assert.equal(webRuntimeSourceClass(`ops/ro-stack/dashboard/${file}`), 'DASHBOARD_WEB_SOURCE', file);
  assert.equal(webRuntimeSourceClass('ops/ro-stack/dashboard/unreviewed.png'), null);
});

function setup({fail = false, frame = true} = {}) {
  let attempts = 0;
  class Image {
    set src(value) { this.url = value; attempts++; }
    decode() { return fail ? Promise.reject(new Error('broken PNG')) : Promise.resolve(); }
  }
  const context = createContext({Image});
  runInContext(treeSource, context);
  if (frame) runInContext(frameSource, context);
  return {context, tree: context.roWorldTreeMinimap, attempts: () => attempts};
}

test('failed decode is attempted once across concurrent callers and later live ticks', async () => {
  const {tree, attempts} = setup({fail: true});
  const first = tree.load();
  assert.equal(tree.load(), first);
  await first;
  for (let tick = 0; tick < 100; tick++) await tree.load();
  assert.equal(attempts(), 1);
  assert.equal(tree.ready(), false);
  assert.equal(tree.paint({}, {x: 0, y: 0, width: 400, height: 400}), false);
});

test('frame is isolated and absence is guarded even if the raster decoded first', async () => {
  const {tree, context} = setup({frame: false});
  await tree.load();
  assert.equal(tree.ready(), false);
  assert.equal(tree.paint({}, {}), false);
  runInContext(frameSource, context);
  assert.equal(tree.ready(), true);
  assert.equal(context.paint, undefined);
  assert.equal(context.drawExistingFrame, undefined);
  assert.equal(tree.appliesTo('g8l_hub'), true);
  assert.equal(tree.appliesTo('prontera'), false);
});

test('raster and frame follow the same zoomed, panned rect with aspect-preserving cover', async () => {
  const {tree} = setup();
  await tree.load();
  let cases = 0;
  for (const [width, height] of [[1240, 992], [382, 382], [320, 600]]) {
    for (const zoom of [1, 1.5, 2, 3, 8]) {
      for (const player of [{x: 19, y: 16}, {x: 0, y: 32}, {x: 40, y: 0}]) {
        const calls = [], ctx = new Proxy({}, {
          get: (target, name) => name in target ? target[name] : (...args) => calls.push([name, ...args]),
          set: (target, name, value) => { target[name] = value; return true; },
        });
        const rect = original.viewportRect({x: 0, y: 0, width, height},
          {width: 40, height: 32}, player, zoom, {width, height});
        assert.equal(tree.paint(ctx, rect), true);
        const draw = calls.find(c => c[0] === 'drawImage');
        assert.deepEqual(draw.slice(-4), [rect.x, rect.y, rect.width, rect.height]);
        const [, , sx, sy, sw, sh] = draw;
        assert.ok(Math.abs(sw / sh - rect.width / rect.height) < 1e-10);
        assert.ok(sx >= 8 - 1e-9 && sy >= 6 - 1e-9 && sx + sw <= 248 + 1e-9 && sy + sh <= 250 + 1e-9);
        const side = Math.min(rect.width, rect.height) * 0.96;
        assert.deepEqual(calls.find(c => c[0] === 'translate'),
          ['translate', rect.x + (rect.width - side) / 2, rect.y + (rect.height - side) / 2]);
        assert.deepEqual(calls.filter(c => c[0] === 'fillText').map(c => c[1]), ['N', 'W', 'E']);
        assert.equal(calls.filter(c => c[0] === 'arc').length, 2);
        assert.equal(ctx.imageSmoothingEnabled, false);
        cases++;
      }
    }
  }
  assert.equal(cases, 45);
});
