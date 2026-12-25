import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8');
// 模組一載入就要瀏覽器（vendor 讀 localStorage），所以只取這一支純函式的原文來跑
const contextOptions = new Function(`return ${/contextOptions = (\(dpr[\s\S]*?undefined\));/.exec(read('odin-rbl-context.mjs'))[1]}`)();

test('手機（DPR 2 以上）關畫布反鋸齒、不要求高效能、畫布不留拷貝也不帶深度；電腦照原廠預設', () => {
  for (const dpr of [2, 3, 2.625]) {
    const o = contextOptions(dpr);
    assert.equal(o.antialias, false); assert.equal(o.powerPreference, 'default');
    assert.deepEqual([o.alpha, o.depth, o.stencil, o.premultipliedAlpha, o.preserveDrawingBuffer], [false, false, false, false, false]); // phone-std 8c：深度在後製的場景緩衝（odin-rbl-post-lazy.mjs），拍照讀剛畫完的那一格（odin-fullscreen.mjs photo）
  }
  for (const dpr of [1, 1.5, undefined]) assert.equal(contextOptions(dpr ?? 1), undefined);
});

test('開場與環境被系統收走後重建都用同一組參數', () => {
  assert.match(read('odin-rbl-stage.mjs'), /getContext\(Renderer\.canvas, contextOptions\(\)\)/);
  assert.match(read('odin-rbl-context.mjs'), /next = getContext\(c, contextOptions\(\)\)/);
});

test('?glass=dry（12/25 手機變熱）：只有這時手機的畫布才帶深度；沒有效果的格直接畫在畫布上、不借後製緩衝，畫完就丟掉深度', async () => {
  assert.equal(contextOptions(3, true).depth, true); assert.equal(contextOptions(3, false).depth, false); assert.equal(contextOptions(1, true), undefined, '電腦照原廠預設');
  assert.match(read('odin-rbl-context.mjs'), /deep = typeof planChoice === 'function' && planChoice\(\) === 'dry'/);
  const { installLazyPost } = await import('../ops/ro-stack/dashboard/odin-rbl-post-lazy.mjs');
  const run = (depth, preserveDrawingBuffer) => { // 一格沒有效果的畫面：池子建了幾張、丟了什麼
    let bound = null; const tossed = [], gl = new Proxy({ canvas: { width: 8, height: 8 }, drawingBufferWidth: 8, drawingBufferHeight: 8, getContextAttributes: () => ({ depth, preserveDrawingBuffer, antialias: false }), bindFramebuffer(_t, f) { bound = f; }, invalidateFramebuffer(_t, list) { tossed.push([bound ? 'pool' : 'screen', String(list)]); }, isFramebuffer: () => true }, { get: (o, k) => (k in o ? o[k] : /^[A-Z0-9_]+$/.test(String(k)) ? k : () => ({})) });
    const made = [], Post = { createFramebuffer: () => { const f = { framebuffer: { id: made.length }, texture: {}, rbo: {}, width: 8, height: 8 }; made.push(f); return f; }, createFbo: () => null, validateBuffers(g) { this.a ??= Post.createFbo(g, 8, 8, null); this.b ??= Post.createFbo(g, 8, 8, null); }, beforeRenderPass(g, p) { g.bindFramebuffer(g.FRAMEBUFFER, p?.framebuffer ?? null); }, prepare(g) { Post.validateBuffers(g); g.bindFramebuffer(g.FRAMEBUFFER, null); }, render() {} };
    installLazyPost({ PostProcess: Post }); Post.prepare(gl); const at = bound ? 'pool' : 'screen'; Post.render(gl); return [at, made.length, tossed];
  };
  assert.deepEqual(run(true, false), ['screen', 0, [['screen', 'DEPTH']]], '直接畫在畫布上：一張後製緩衝都不建，深度丟掉');
  assert.deepEqual(run(false, false), ['pool', 1, [['pool', 'DEPTH_ATTACHMENT']]], '沒開的手機照舊');
  assert.deepEqual(run(true, true), ['screen', 0, []], '電腦照舊：什麼都不丟');
});
