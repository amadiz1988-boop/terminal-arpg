// G8L-211 缺口 03：關眼的反向過場期間，世界不得再出現新內容幀（過場本身照舊播完、不可跳過）。
// 真瀏覽器、手動時鐘（無 sleep）。世界內容 ＝ 原廠舞台的畫布露在眼睛裡、眼睛去要舞台（legacyScene）或叫它擺尺寸（size）。
// Legacy：關眼時 Renderer.stop＋MapRenderer.free（odin-rbl-stage leave，L/Engine/MapEngine.js:864-866）；畫面不再為已釋放的世界重畫。
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, launch, productSource, seamPage } from './lib/odin-seam-gap-browser.mjs';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const init = () => {
  const counts = { stageAsks: 0, stageSizes: 0 };
  window.closeCounts = counts;
  // 12/02 起世界的唯一出口是原廠舞台的畫布（odin-eye.js showLegacy）：包住共用假舞台，數眼睛碰它幾次。
  const options = window.fixture.options, stage = options.legacyScene();
  stage.size = () => { counts.stageSizes++; };
  options.legacyScene = () => { counts.stageAsks++; return stage; };
};
// 頁內只收到單一函式本體：把舞台露出的大小與階段合成一個。
const snap = () => {
  const log = document.getElementById('log'), c = document.querySelector('canvas.odin-eye-rbl'), box = c?.getBoundingClientRect();
  return { eye: log.closest('.combat-window').dataset.odinEye ?? null, mask: log.style.maskImage, world: box ? box.width * box.height : 0, ...window.closeCounts, damageHidden: document.querySelector('.odin-eye-damage')?.hidden ?? true, fxHidden: document.querySelector('.odin-eye-fx')?.hidden ?? true };
};

async function scenario(code) {
  const page = await seamPage(browser, VIEWPORTS[2], { init, code });
  try {
    await page.toggle();
    for (const ms of [240, 240, 480, 440, 600]) await page.step(ms);
    assert.equal((await page.evaluate(snap)).eye, 'open');
    assert.ok((await page.evaluate(snap)).world > 500, 'nonvacuous: the open eye draws the world');
    assert.ok(await page.evaluate(() => window.closeCounts.stageAsks > 0 && window.closeCounts.stageSizes > 0), 'nonvacuous: the open eye drives the stage');
    await page.toggle();
    await page.evaluate(() => { window.closeCounts.stageAsks = 0; window.closeCounts.stageSizes = 0; });
    const masks = new Set(), frames = [];
    for (let i = 0; i < 4; i++) {
      await page.step(180);
      const row = await page.evaluate(snap);
      frames.push(row); masks.add(row.mask);
    }
    for (const row of frames) {
      assert.equal(row.eye, 'closing', 'transition is playing: ' + JSON.stringify({ ...row, mask: undefined }));
      assert.equal(row.world, 0, 'the stage is not shown in a closing frame: ' + JSON.stringify({ ...row, mask: undefined }));
      assert.equal(row.stageAsks, 0, 'the stage is not asked for while closing: ' + JSON.stringify({ ...row, mask: undefined }));
      assert.equal(row.stageSizes, 0, 'the stage is not driven while closing');
      assert.equal(row.damageHidden && row.fxHidden, true, 'numbers and effects stay hidden');
    }
    assert.equal(masks.size, 4, 'the reverse transition still animates every frame');
    await page.step(200); // 過場 900ms 播完（odin-eye.js frame：closeAt 後 >900）
    assert.equal((await page.evaluate(snap)).eye, null, 'the transition ends by itself (not skipped, not stuck)');
  } finally { await page.context().close(); }
}

test('closing: the world stops at once, the reverse transition still plays out', { timeout: 60000 }, () => scenario(productSource()));

// 變異：關眼期間仍畫世界必紅。
const MUTANTS = [
  ['the stage keeps running while closing', "const stage = st.opened ? safe(options.legacyScene) : null; return", 'const stage = safe(options.legacyScene); return', /the stage is not shown/],
  ['the last picture of the stage stays up', 'if (st.rbl) st.rbl.hidden = true;', '', /the stage is not shown/],
  ['the stage is still asked for behind the closing eye', 'hideLegacy(); const stage = st.opened ? safe(options.legacyScene) : null;', 'hideLegacy(); const stage = safe(options.legacyScene);', /the stage is not asked for/],
];
for (const [name, from, to, reason] of MUTANTS) test(`mutant: ${name}`, { timeout: 60000 }, async () => {
  const source = productSource();
  assert.equal(source.split(from).length, 2, 'mutation anchor moved');
  await assert.rejects(() => scenario(source.replace(from, () => to)), reason);
});
