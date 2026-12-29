// 截圖：390×844 直式（2 倍畫素）。node tools/weather-interact/shoot.mjs <storm|drift> <輸出資料夾> [只拍名稱含這個字的]
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { BROWSER, serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright'), [, , name, out, only = ''] = process.argv; if (!name || !out) throw new Error('要給天氣與輸出資料夾');
const { SHOTS } = await import(`./${name}-shots.mjs`); await mkdir(out, { recursive: true }); const site = await serve(), browser = await chromium.launch(BROWSER), list = Object.entries(SHOTS).filter(([n]) => n.includes(only));
await Promise.all([0, 1, 2].map(async lane => { // 三頁同時拍（軟體繪圖吃 CPU，不再多開）
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); page.on('pageerror', e => console.error(String(e))); page.on('console', m => { if (m.type() === 'error') console.error(m.text()); });
  for (let i = lane; i < list.length; i += 3) {
    const [shot, { url = '', act }] = list[i]; await page.goto(`${site.page(name)}?still=1&dpr=2${url}`); await page.waitForFunction('window.lab?.ready', null, { timeout: 15000 });
    await page.evaluate(act); const data = await page.evaluate(() => { window.lab.paint(true); return document.getElementById('c').toDataURL('image/jpeg', 0.88); }); await writeFile(join(out, `${shot}.jpg`), Buffer.from(data.split(',')[1], 'base64'));
  }
}));
await browser.close(); await site.close(); console.log(`${list.length} 張`);
