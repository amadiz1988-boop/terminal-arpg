import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import { readPlayerPage } from './lib/player-page-source.mjs';
const tracking = readFileSync(new URL('../ops/ro-stack/dashboard/command-tracking.js', import.meta.url), 'utf8');
const app = readPlayerPage(['app.js']); // 定義（委派給 CommandTracking 的那一行）留在 app.js；整頁串接時第一個 `name(` 會先碰到新檔的呼叫點
function fixture() {
  const scripts = [], images = [], timers = new Map(); let serial = 0;
  const context = vm.createContext({AbortController,
    document: {createElement: () => ({remove() {this.removed = true;}}), head: {append: script => scripts.push(script)}},
    Image: class {constructor() {images.push(this);}},
    setTimeout: (callback, delay) => {timers.set(++serial, {callback, delay}); return serial;},
    clearTimeout: id => timers.delete(id),
  });
  vm.runInContext(tracking, context);
  return {context, scripts, images, timers, assets: context.CommandTracking};
}
for (const name of ['loadDeferredScript', 'preloadImage', 'readClassicAsset']) test(`classic ${name} delegates to the shared lifetime owner`, () => {
  const f = fixture();
  assert.equal(typeof f.assets[name], 'function', 'the shared lifetime module owns native asset loads');
  const start = app.indexOf(`${name}(`), end = app.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  assert.match(app.slice(start, end), new RegExp(`return globalThis\\.CommandTracking\\.${name}\\(`));
});
test('shared script owner keeps one promise and cleans a silent native load exactly once', async () => {
  const f = fixture();
  assert.equal(typeof f.assets.loadDeferredScript, 'function');
  const work = f.assets.loadDeferredScript('/asset.js?v=1'), rejected = assert.rejects(work, /延後載入/);
  assert.equal(f.assets.loadDeferredScript('/asset.js?v=1'), work);
  assert.equal(f.scripts.length, 1); assert.equal(f.timers.size, 1);
  const script = f.scripts[0], late = script.onload, timer = [...f.timers.values()][0];
  assert.equal(timer.delay, 12000); timer.callback(); await rejected;
  assert.equal(f.timers.size, 0); assert.equal(script.onload, null); assert.equal(script.onerror, null);
  assert.equal(script.removed, true); late();
  assert.equal(f.assets.loadDeferredScript('/asset.js?v=1'), work); assert.equal(f.scripts.length, 1);
});
for (const outcome of ['success', 'error', 'timeout']) test(`shared image ${outcome} releases handlers, deadline and failed source`, async () => {
  const f = fixture();
  assert.equal(typeof f.assets.preloadImage, 'function');
  const work = f.assets.preloadImage('/image'), image = f.images[0], late = image.onload;
  const settled = outcome === 'success' ? work : assert.rejects(work, /圖片讀取逾時|無法載入/);
  assert.equal(f.timers.size, 1); assert.equal(image.src, '/image');
  if (outcome === 'success') {image.naturalWidth = 1; image.naturalHeight = 1; image.onload();}
  else if (outcome === 'error') image.onerror();
  else {const timer = [...f.timers.values()][0]; assert.equal(timer.delay, 12000); timer.callback();}
  await settled;
  assert.equal(f.timers.size, 0); assert.equal(image.onload, null); assert.equal(image.onerror, null);
  assert.equal(image.src, outcome === 'success' ? '/image' : ''); late(); assert.equal(f.images.length, 1);
});
