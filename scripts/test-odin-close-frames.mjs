// G8L-211 缺口 03：關眼的反向過場期間，世界不得再出現新內容幀（過場本身照舊播完、不可跳過）。
// 真瀏覽器、手動時鐘（無 sleep）。世界內容 ＝ 戰場畫面讀實況（live）、場景 draw、怪物標記像素。
// Legacy：關眼時 Renderer.stop＋MapRenderer.free（odin-rbl-stage leave，L/Engine/MapEngine.js:864-866）；畫面不再為已釋放的世界重畫。
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, launch, productSource, seamPage } from './lib/odin-seam-gap-browser.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const init = () => {
  const counts = { liveReads: 0, sceneDraws: 0 };
  window.closeCounts = counts;
  const options = window.fixture.options;
  options.live = () => { counts.liveReads++; return { map: 'fixture', playerX: 200, playerY: 200, monsters: [{ id: 7, x: 201, y: 200, engaged: true }], players: [] }; };
  // 場景 draw 是世界的唯一出口（odin-eye.js battleView：有 scene 就只畫它）；畫純綠方塊當世界內容的像素證據。
  options.scene = { setActive() {}, draw(ctx) { counts.sceneDraws++; ctx.fillStyle = '#00ff00'; ctx.fillRect(-30, -60, 60, 80); }, destroy() {} };
};

// 頁內只收到單一函式本體：把像素計數與階段合成一個。
const snap = () => {
  const c = document.querySelector('canvas.odin-eye-under'), d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  let world = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255 && d[i] === 0 && d[i + 1] === 255 && d[i + 2] === 0) world++;
  const log = document.getElementById('log');
  return { eye: log.closest('.combat-window').dataset.odinEye ?? null, mask: log.style.maskImage, world, ...window.closeCounts, damageHidden: document.querySelector('.odin-eye-damage')?.hidden ?? true, fxHidden: document.querySelector('.odin-eye-fx')?.hidden ?? true };
};

async function scenario(code) {
  const page = await seamPage(browser, VIEWPORTS[2], { init, code });
  try {
    await page.toggle();
    for (const ms of [240, 240, 480, 440, 600]) await page.step(ms);
    assert.equal((await page.evaluate(snap)).eye, 'open');
    assert.ok((await page.evaluate(snap)).world > 500, 'nonvacuous: the open eye draws the world');
    assert.ok(await page.evaluate(() => window.closeCounts.liveReads) > 0, 'nonvacuous: the open eye reads the world');
    await page.toggle();
    await page.evaluate(() => { window.closeCounts.liveReads = 0; window.closeCounts.sceneDraws = 0; });
    const masks = new Set(), frames = [];
    for (let i = 0; i < 4; i++) {
      await page.step(180);
      const row = await page.evaluate(snap);
      frames.push(row); masks.add(row.mask);
    }
    for (const row of frames) {
      assert.equal(row.eye, 'closing', 'transition is playing: ' + JSON.stringify({ ...row, mask: undefined }));
      assert.equal(row.world, 0, 'no new world pixels in a closing frame: ' + JSON.stringify({ ...row, mask: undefined }));
      assert.equal(row.liveReads, 0, 'world not read while closing: ' + JSON.stringify({ ...row, mask: undefined }));
      assert.equal(row.sceneDraws, 0, 'scene not drawn while closing');
      assert.equal(row.damageHidden && row.fxHidden, true, 'numbers and effects stay hidden');
    }
    assert.equal(masks.size, 4, 'the reverse transition still animates every frame');
    await page.step(200); // 過場 900ms 播完（odin-eye.js frame：closeAt 後 >900）
    assert.equal((await page.evaluate(snap)).eye, null, 'the transition ends by itself (not skipped, not stuck)');
  } finally { await page.context().close(); }
}

test('closing: the world stops at once, the reverse transition still plays out', { timeout: 60000 }, () => scenario(productSource()));

// 變異：關眼期間仍畫世界（拿掉 st.opened 守門）必紅。
test('mutant: drawing the world while closing is caught', { timeout: 60000 }, async () => {
  const guard = 'if (st.opened && !st.rblShown) battleView(', mutant = productSource().replace(guard, 'if (!st.rblShown) battleView(');
  assert.notEqual(mutant, productSource(), 'mutation anchor moved');
  await assert.rejects(() => scenario(mutant), /no new world pixels|world not read|scene not drawn/);
});
