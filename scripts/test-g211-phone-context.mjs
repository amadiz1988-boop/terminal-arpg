import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8');
// 模組一載入就要瀏覽器（vendor 讀 localStorage），所以只取這一支純函式的原文來跑
const contextOptions = new Function(`return ${/contextOptions = (\(dpr[\s\S]*?undefined\));/.exec(read('odin-rbl-context.mjs'))[1]}`)();

test('手機（DPR 2 以上）關畫布反鋸齒、不要求高效能；電腦照原廠預設', () => {
  for (const dpr of [2, 3, 2.625]) {
    const o = contextOptions(dpr);
    assert.equal(o.antialias, false); assert.equal(o.powerPreference, 'default');
    assert.deepEqual([o.alpha, o.depth, o.stencil, o.premultipliedAlpha, o.preserveDrawingBuffer], [false, true, false, false, true]); // 其他值＝Utils/WebGL.js 預設（拍照要留緩衝）
  }
  for (const dpr of [1, 1.5, undefined]) assert.equal(contextOptions(dpr ?? 1), undefined);
});

test('開場與環境被系統收走後重建都用同一組參數', () => {
  assert.match(read('odin-rbl-stage.mjs'), /getContext\(Renderer\.canvas, contextOptions\(\)\)/);
  assert.match(read('odin-rbl-context.mjs'), /next = getContext\(c, contextOptions\(\)\)/);
});
