// 著色面積：每種、每個距離，特效的每個畫素平均被算幾次（1＝整個畫面剛好算一次；含最後丟掉的、不含被建築擋掉的）。node tools/weather-funnel/cost.mjs
import { chromium } from 'playwright';
import { BROWSER, serve } from './serve.mjs';
const site = await serve(), browser = await chromium.launch(BROWSER), page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.goto(`${site.url}?still=1&dpr=1`); await page.waitForFunction('window.lab?.ready', null, { timeout: 8000 });
console.log('| 種類・視角 | 級 | 遠 | 中 | 近 |\n|---|---|---|---|---|');
for (const kind of ['tornado', 'spout', 'devil', 'wall']) for (const cam of ['level', 'top']) for (const level of [1, 2, 3, 4]) {
  const row = []; for (const dist of ['far', 'mid', 'near']) row.push((await page.evaluate(o => window.lab.probe(o), { kind, cam, dist, level, u: 0.45, debris: true, count: 1 })).overdraw.toFixed(2));
  console.log(`| ${{ tornado: '龍捲風', spout: '水龍捲', devil: '塵捲風', wall: '沙塵暴牆' }[kind]}・${cam === 'top' ? '俯視' : '平視'} | ${level} | ${row.join(' | ')} |`);
}
await browser.close(); await site.close();
