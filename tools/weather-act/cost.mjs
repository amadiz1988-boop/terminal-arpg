// 互動多畫了多少：每個時刻、鏡頭、等級，畫面平均多被算幾次（1＝整個畫面剛好算一次）。node tools/weather-act/cost.mjs
import { chromium } from 'playwright';
import { BROWSER, serve } from './serve.mjs';
const site = await serve(), browser = await chromium.launch(BROWSER), page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.goto(`${site.url}?still=1&dpr=1&ui=0`); await page.waitForFunction('window.lab?.ready', null, { timeout: 8000 });
for (const kind of ['sand', 'devil']) {
console.log(kind === 'sand' ? '沙塵暴' : '\n塵捲風'); console.log('| 時刻・鏡頭（24 人） | 級 | 件數 | 繪製 | 重疊面積 |\n|---|---|---|---|---|');
for (const at of ['far', 'near', 'peak']) for (const cam of ['top', 'level']) for (const level of [1, 2, 3, 4]) { const r = await page.evaluate(o => window.lab.probe(o), { kind, at, cam, level, n: 24, ms: kind === 'devil' ? 300 : 0 }); console.log(`| ${{ far: '遠', near: '近', peak: '最強' }[at]}・${cam === 'top' ? '俯視' : '平視'} | ${level} | ${r.draws ? `${r.jobs}` : 0} | ${r.draws} | ${r.overdraw.toFixed(2)} |`); }
}
await browser.close(); await site.close();
