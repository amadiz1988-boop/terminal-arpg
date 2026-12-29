// G8L-211：LOG 與奧丁牆面之間不得直接看到地圖（iPhone DPR3＋safe-area、桌面；開眼、穩態、關眼每階段）。
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, assertNoGap, capWallWithoutCanvas, frameCounts, launch, logGlassDarkened, measurePhase, seamPage, summarize, sweep } from './lib/odin-seam-gap-browser.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const viewport of VIEWPORTS) {
  test(`${viewport.name}: no map pixels between the LOG edge and the wall in any phase`, { timeout: 120000 }, async () => {
    const rows = await sweep(browser, viewport);
    console.table(rows.map(summarize));
    assertNoGap(rows);
    // 畫布與 LOG 盒模型對齊（safe-area／尺寸取整排除項）。
    const { log, under, over } = rows[0].layout;
    assert.deepEqual(under, log, 'world canvas must match the LOG box');
    assert.deepEqual(over, log, 'effect canvas must match the LOG box');
  });

  test(`${viewport.name}: per-frame canvas and DOM work does not grow`, { timeout: 60000 }, async () => {
    const counts = await frameCounts(browser, viewport);
    console.log('frameCounts', JSON.stringify(counts));
    // 固定要畫的東西每幀不得增加：上層貼圖平時 3 次、換色那一格 6 次（這 30 格換色 3 次＝99 次）；下層開完就不重畫（裁切 0 次）；光暈漸層 28 次。原本（67720b324）是每幀 8、1、29 次。
    assert.deepEqual({ drawImage: Math.round(counts.drawImage * 30), clip: counts.clip, stroke: counts.stroke, getImageData: counts.getImageData, createGradient: counts.createGradient, offsetRead: counts.offsetRead, createCanvas: counts.createCanvas },
      { drawImage: 99, clip: 0, stroke: 0, getImageData: 0, createGradient: 28, offsetRead: 0, createCanvas: 0 });
    // 盧恩字：每個字每幀貼一次小圖；新做的小圖一幀最多 BUDGET 張。
    assert.ok(counts.runeDraw > 0, 'nonvacuous: runes are drawn from sprites');
    assert.equal(counts.runeBudget, 3); assert.ok(counts.runeSpriteMax <= counts.runeBudget, `rune sprites made in one frame: ${counts.runeSpriteMax}`);
  });
}

test('restored open state (no opening animation) has no gap on the first frame', { timeout: 60000 }, async () => {
  const page = await seamPage(browser, VIEWPORTS[2], { stored: true });
  try {
    await page.step(16);
    assertNoGap([{ ...(await measurePhase(page, 'steady')) }]);
  } finally { await page.context().close(); }
});

test('no canvas: capWall leaves the wall texture alone', () => {
  for (const row of capWallWithoutCanvas()) assert.deepEqual(row, { name: row.name, wallTex: 'original', error: null });
});

test('the wall cap stays inside revealed triangles: empty LOG glass is not darkened', { timeout: 60000 }, async () => {
  const stats = await logGlassDarkened(browser, VIEWPORTS[2]);
  assert.ok(stats.samples > 100000, 'nonvacuous glass samples: ' + JSON.stringify(stats));
  assert.equal(stats.darkened, 0, 'wall cap leaked over the retained LOG glass: ' + JSON.stringify(stats));
});
