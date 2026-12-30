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
    await t.test('沒事的時候不畫', async () => { const r = await probe('from', -3000); assert.equal(r.draws, 0); assert.equal(r.changed, 0); });
    await t.test('聚雲：天色慢慢壓暗，只畫雲和天色', async () => { const early = await probe('from', 3000), full = await probe('from', 11000, { n: 1 }); clean(full); assert.ok(full.draws <= 4, `${full.draws}`); assert.ok(full.darker > 0.5 && full.changed > early.changed, JSON.stringify([early, full])); });
    await t.test('俯視時主角那一塊留空，雲從四周壓過來', async () => { const hole = await page.evaluate(() => { const { lab } = window; lab.go({ view: 'near', n: 1, level: 1, calm: false, ms: lab.marks.from + 11500 }); lab.paint(true); const gl = document.getElementById('c').getContext('webgl2'), tint = y => { const b = new Uint8Array(4 * 390 * 40); gl.readPixels(0, y, 390, 40, gl.RGBA, gl.UNSIGNED_BYTE, b); let s = 0; for (let i = 0; i < b.length; i += 4) s += b[i + 2] - b[i + 1]; return s / (b.length / 4); }; return { mid: tint(400), edge: tint(790) }; }); assert.ok(hole.edge > hole.mid + 5, JSON.stringify(hole)); });
    await t.test('最後一道前：陣、碎石、24 個人的火花，不超過 12 次', async () => { const r = await probe('hit', -700); clean(r); assert.ok(r.draws >= 5 && r.draws <= 12, `${r.draws}`); assert.ok(r.brighter > 0.02, JSON.stringify(r)); });
    await t.test('天雷柱：看得到、不超過 14 次', async () => { const r = await probe('hit', 200); clean(r); assert.ok(r.brighter > 0.2, JSON.stringify(r)); assert.ok(r.draws >= 6 && r.draws <= 14, `${r.draws}`); });
    await t.test('最省的第 3 級：雷雲、陣、天雷柱都還在（天氣進行中不准消失）', async () => {
      const cloud = await probe('from', 11000, { n: 1, level: 3 }), rune = await probe('hit', -700, { n: 1, level: 3 }), pillar = await probe('hit', 200, { n: 1, level: 3 }); [cloud, rune, pillar].forEach(clean);
      assert.ok(cloud.darker > 0.5, JSON.stringify(cloud)); assert.ok(rune.draws > cloud.draws && rune.brighter > 0.02, JSON.stringify(rune)); assert.ok(pillar.brighter > 0.2, JSON.stringify(pillar));
    });
    await t.test('遠處：看得到閃電；雲裡：只亮一側', async () => { const far = await probe('far', 60, { view: 'street' }); clean(far); assert.equal(far.draws, 2); assert.ok(far.brighter > 0.2); const cloud = await probe('cloud', 40, { view: 'street' }); clean(cloud); assert.equal(cloud.draws, 1); });
    await t.test('之後：焦痕還在、煙散了', async () => { const smoke = await probe('hit', 2000), later = await probe('hit', 12000); clean(later); assert.ok(smoke.draws > later.draws && later.draws <= 4, `${smoke.draws} ${later.draws}`); assert.ok(later.darker > 0.0005); });
    await t.test('減少動態比較暗；第 4 級只剩閃電和閃光', async () => {
      const light = o => page.evaluate(x => { const { lab } = window; lab.go({ view: 'near', n: 24, level: 1, calm: false, ...x, ms: lab.marks.fourth + 50 }); lab.paint(true); const gl = document.getElementById('c').getContext('webgl2'), b = new Uint8Array(4 * 390); gl.readPixels(0, 120, 390, 1, gl.RGBA, gl.UNSIGNED_BYTE, b); return b.reduce((s, v) => s + v, 0); }, o);
      assert.ok(await light({ calm: true }) < await light({})); assert.equal((await probe('fourth', 50, { level: 4 })).draws, 2);
    });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await site.close(); }
});
