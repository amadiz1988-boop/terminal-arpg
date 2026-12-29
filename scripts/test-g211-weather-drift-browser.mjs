// G8L-211 櫻吹雪、落葉互動的畫面（tools/weather-interact/drift.html，軟體繪圖）：一次繪製畫完、花瓣繞開人、停久了身上有花、最強那一刻變多、葉堆踢得散、第 4 級不畫、狀態還原。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { BROWSER, serve } from '../tools/weather-interact/serve.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
test('櫻吹雪、落葉測試頁', async t => {
  const site = await serve(), browser = await chromium.launch(BROWSER), errors = [];
  try {
    const open = async kind => { const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); await page.goto(`${site.page('drift')}?still=1&dpr=1&n=24&kind=${kind}`); await page.waitForFunction('window.lab?.ready', null, { timeout: 15000 }); return page; };
    for (const kind of ['petals', 'leaves']) {
      const page = await open(kind), probe = (after, more = {}) => page.evaluate(([d, o]) => { const { lab } = window; lab.go({ view: 'near', n: 24, level: 1, calm: false, ...o }); lab.state.ms = lab.marks.gust + d; return lab.probe(); }, [after, more]);
      const quiet = await probe(-9000), big = await probe(2500);
      await t.test(`${kind}：24 人也只畫一次，畫完還原`, () => { for (const r of [quiet, big]) { assert.equal(r.draws, 1); assert.deepEqual(r.leaks, []); assert.equal(r.glError, 0); assert.ok(r.changed > 0.004 && r.changed < 0.4, JSON.stringify(r)); } });
      await t.test(`${kind}：最強那一刻明顯變多，減少動態不變多`, async () => { assert.ok(big.changed > quiet.changed * 1.25, `${quiet.changed} → ${big.changed}`); const calm = await probe(2500, { calm: true }); assert.ok(calm.changed < big.changed * 0.7); });
      await t.test(`${kind}：等級越低越少，第 4 級不畫`, async () => { const three = await probe(-9000, { level: 3 }), four = await probe(-9000, { level: 4 }); assert.ok(three.changed < quiet.changed); assert.equal(four.draws, 0); assert.equal(four.changed, 0); });
      if (kind === 'petals') await t.test('停 30 秒身上有花', async () => { const r = await page.evaluate(() => { const { lab } = window; lab.go({ n: 1, view: 'near', level: 1, calm: false }); lab.state.ms = lab.marks.gust - 60e3; const a = lab.probe().changed, ms = lab.state.ms; lab.run(ms + 31e3); lab.state.ms = ms; return { a, b: lab.probe().changed, load: lab.memory().of(1).load }; }); assert.ok(r.load >= 11); assert.ok(r.b > r.a, JSON.stringify(r)); });
      else await t.test('衝過葉堆會炸開', async () => { const r = await page.evaluate(() => { const { lab } = window; lab.go({ n: 5, view: 'near', level: 1, calm: false }); const find = () => lab.memory().heaps.filter(h => h.full < 0.5).length, was = find(); lab.dash(); lab.run(lab.state.ms + 1200, 16); return { was, now: find() }; }); assert.deepEqual(r, { was: 0, now: 1 }); });
      await page.close();
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await site.close(); }
});
