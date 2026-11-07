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
    // 改前（origin/main 67720b324）量到的每幀值；牆面封邊是建置時烘進同一張貼圖，每幀不得增加。
    assert.deepEqual({ drawImage: counts.drawImage, clip: counts.clip, stroke: counts.stroke, getImageData: counts.getImageData, createGradient: counts.createGradient, offsetRead: counts.offsetRead, createCanvas: counts.createCanvas },
      { drawImage: 8, clip: 1, stroke: 0, getImageData: 0, createGradient: 29, offsetRead: 0, createCanvas: 0 });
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
