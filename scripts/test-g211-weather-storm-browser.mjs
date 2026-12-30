// G8L-211 雷暴互動的畫面（tools/weather-interact/storm.html，軟體繪圖）：預兆、落雷、焦痕真的畫出來；第 4 級與沒事的時候一個指令都不送；畫完狀態還原；減少動態比較暗。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { BROWSER, serve } from '../tools/weather-interact/serve.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
test('雷暴測試頁', async t => {
  const site = await serve(), browser = await chromium.launch(BROWSER), errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${site.page('storm')}?still=1&dpr=1&n=24`); await page.waitForFunction('window.lab?.ready', null, { timeout: 15000 });
    const probe = (mark, after, more = {}) => page.evaluate(([k, d, o]) => { const { lab } = window; lab.go({ view: 'near', n: 24, level: 1, calm: false, ...o, ms: lab.marks[k] + d }); return lab.probe(); }, [mark, after, more]);
    const clean = r => { assert.deepEqual(r.leaks, [], '畫完要還原'); assert.equal(r.glError, 0); };
    await t.test('沒事的時候不畫', async () => { const r = await probe('hit', -9000); assert.equal(r.draws, 0); assert.equal(r.changed, 0); });
    await t.test('預兆：24 個人的火花只多畫一次', async () => { const r = await probe('hit', -300); clean(r); assert.equal(r.draws, 1); assert.ok(r.brighter > 0.001 && r.changed < 0.1, JSON.stringify(r)); });
    await t.test('打下來：整片亮、看得到閃電', async () => { const r = await probe('hit', 50); clean(r); assert.ok(r.brighter > 0.8, JSON.stringify(r)); assert.ok(r.draws >= 2 && r.draws <= 5, `${r.draws}`); });
    await t.test('遠處：看得到閃電；雲裡：只亮一側', async () => { const far = await probe('far', 60, { view: 'street' }); clean(far); assert.equal(far.draws, 2); assert.ok(far.brighter > 0.2); const cloud = await probe('cloud', 40, { view: 'street' }); clean(cloud); assert.equal(cloud.draws, 1); });
    await t.test('之後：焦痕還在、煙散了', async () => { const smoke = await probe('hit', 2000), later = await probe('hit', 12000); clean(later); assert.ok(smoke.draws === 2 && later.draws === 1); assert.ok(later.darker > 0.0005); });
    await t.test('減少動態比較暗；第 4 級只剩閃電和閃光', async () => {
      const light = o => page.evaluate(x => { const { lab } = window; lab.go({ view: 'near', n: 24, level: 1, calm: false, ...x, ms: lab.marks.hit + 50 }); lab.paint(true); const gl = document.getElementById('c').getContext('webgl2'), b = new Uint8Array(4 * 390); gl.readPixels(0, 120, 390, 1, gl.RGBA, gl.UNSIGNED_BYTE, b); return b.reduce((s, v) => s + v, 0); }, o);
      assert.ok(await light({ calm: true }) < await light({})); assert.equal((await probe('hit', 50, { level: 4 })).draws, 2);
    });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await site.close(); }
});
