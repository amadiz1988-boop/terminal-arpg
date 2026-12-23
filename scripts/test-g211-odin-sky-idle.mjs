import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import * as skyModule from '../ops/ro-stack/dashboard/odin-sky.mjs';

const rig = () => {
  const textures = new Set();
  let slices = 0;
  const gl = new Proxy({
    getParameter: () => 8192, getShaderParameter: () => true, getProgramParameter: () => true, isContextLost: () => false,
    createTexture: () => { const t = {}; textures.add(t); return t; }, deleteTexture: t => assert.ok(textures.delete(t)),
    texSubImage2D: () => { slices++; },
  }, { get: (o, key) => o[key] ?? (/^[A-Z_0-9]+$/.test(key) ? 1 : () => ({})) });
  const projection = new Float32Array(16).fill(1);
  return { textures, slices: () => slices, draw: (sky, tick) => sky.draw(gl, projection, projection, tick) };
};

async function exercise(t, { createSky, PHOTO, setSkyLook }, log = () => {}) {
  const r = rig(), bitmaps = new Set(), urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    return { ok: true, blob: async () => new Blob([new Uint8Array(128)]) };
  });
  const bitmap = { value: () => {} };
  const makeBitmap = () => {
    const image = { width: 4096, height: 1024, close: () => assert.ok(bitmaps.delete(image)) };
    bitmaps.add(image);
    return image;
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  let finishDecode;
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: () => bitmap.value() });
  t.after(() => { if (prior) Object.defineProperty(globalThis, 'createImageBitmap', prior); else delete globalThis.createImageBitmap; setSkyLook(null); });
  bitmap.value = makeBitmap;
  const sky = createSky();
  setSkyLook(null);
  r.draw(sky, 0); await setImmediate();
  for (let i = 0; i < PHOTO.strips; i++) r.draw(sky, 1);
  r.draw(sky, 6001);
  assert.equal(sky.diagnostics().shown, 'clear');
  const [shown] = r.textures;
  setSkyLook({ cover: 1, sun: [0, 0, 1], zenith: [0, 0, 0], horizon: [0, 0, 0], glow: [] });
  bitmap.value = () => new Promise(resolve => { finishDecode = resolve; });
  r.draw(sky, 7000); await setImmediate();
  sky.cancelUpload?.();
  assert.equal(sky.diagnostics().loading, null, '離場重置 loading');
  r.draw(sky, 7001); // 新世代不等同步解碼，也不能另外開一份下載。
  finishDecode(makeBitmap()); await setImmediate();
  assert.equal(bitmaps.size, 0, '晚到的舊 bitmap 必須關閉');
  assert.deepEqual([...r.textures], [shown]);
  bitmap.value = makeBitmap;
  for (let i = 0; i < 10; i++) {
    r.draw(sky, 8000 + i); await setImmediate();
    const before = r.slices(); r.draw(sky, 8000 + i);
    assert.equal(r.slices(), before + 1);
    assert.equal(bitmaps.size, 1);
    assert.equal(r.textures.size, 2);
    sky.cancelUpload?.();
    log(`第 ${i + 1} 輪：下載 ${urls.length}，存活貼圖 ${r.textures.size}，存活解碼圖 ${bitmaps.size}`);
    assert.deepEqual([...r.textures], [shown], '離場只刪半成品');
    assert.equal(bitmaps.size, 0, '已開始上傳的 bitmap 必須關閉');
  }
  assert.equal(urls.length, 2, '十次重開不重抓同一張圖');
  assert.equal(new Set(urls).size, 2);
  // phone-std A3：一分鐘沒入鏡才還（連上傳到一半的也收），之後再入鏡照第一次重載
  r.draw(sky, 9000); await setImmediate(); r.draw(sky, 9001); assert.equal(r.textures.size, 2, '一張在用、一張上傳到一半');
  sky.rest(9001 + PHOTO.rest - 1); assert.equal(r.textures.size, 2, '不到一分鐘不動'); sky.rest(9001 + PHOTO.rest);
  assert.deepEqual([r.textures.size, bitmaps.size, sky.diagnostics().alive, sky.diagnostics().shown], [0, 0, 0, null], '一分鐘沒入鏡：全部還給顯示卡');
  sky.rest(9001 + PHOTO.rest * 2); r.draw(sky, 200000); await setImmediate(); for (let i = 0; i < PHOTO.strips; i++) r.draw(sky, 200001); r.draw(sky, 206002);
  assert.deepEqual([r.textures.size, sky.diagnostics().shown], [1, 'overcast'], '再入鏡照樣有照片');
}

test('天空關開十次：清理半成品、保留原顯示，不多抓同一張圖', t => exercise(t, skyModule, console.log));

for (const [id, before, after, failure] of [
  ['晚到圖未關', 'if (!loading || gl !== glRef', 'if (gl !== glRef', /晚到的舊 bitmap 必須關閉/],
  ['半成品未刪', 'glRef.deleteTexture(pending.tex);', '', /離場只刪半成品/],
  ['半成品圖未關', 'pending.image.close?.();', '', /已開始上傳的 bitmap 必須關閉/],
  ['一直不還', 'tick - drawnAt < PHOTO.rest', 'true', /一分鐘沒入鏡/],
  ['馬上就還', '|| tick - drawnAt < PHOTO.rest', '', /不到一分鐘不動/],
  ['半張的沒收', 'this.cancelUpload();', '', /一分鐘沒入鏡/],
  ['取消即丟壓縮檔', '    cancelUpload() {', '    cancelUpload() { compressed = null;', /十次重開不重抓同一張圖/],
]) {
  test(`天空變異：${id}會轉紅`, async t => {
    const code = readFileSync(new URL('../ops/ro-stack/dashboard/odin-sky.mjs', import.meta.url), 'utf8');
    assert.equal(code.split(before).length, 2, '變異錨點');
    const mutated = await import(`data:text/javascript;base64,${Buffer.from(code.replace(before, after)).toString('base64')}`);
    await assert.rejects(exercise(t, mutated), failure);
  });
}

// 接線：沉浸舞台 set(false)（離開沉浸）要叫 cancelUpload；舞台檔引原廠模組，node 載不起來，只能讀 set(on) 的離場分支。
const leaveBranch = code => /\n {4}set\(on\) \{[\s\S]*?\n {6}if \(!on\) \{([\s\S]*?)\n {6}\}/.exec(code.replaceAll('\r\n', '\n'))?.[1] ?? '';
const cinema = readFileSync(new URL('../ops/ro-stack/dashboard/odin-cinema-stage.mjs', import.meta.url), 'utf8');
test('離開沉浸時舞台作廢未完成的天空上傳', () => {
  assert.match(leaveBranch(cinema), /^\s*skyDome\.cancelUpload\(\);/m);
});
test('沒開沉浸的每一格都問天空該不該還', () => { assert.ok(cinema.includes('if (director().on()) optics(tick); else skyDome.rest(tick);')); });
test('接線變異：離場不叫 cancelUpload 會轉紅', () => {
  assert.equal(cinema.split('skyDome.cancelUpload();').length, 2, '變異錨點');
  assert.doesNotMatch(leaveBranch(cinema.replace('skyDome.cancelUpload();', '')), /cancelUpload/);
});
