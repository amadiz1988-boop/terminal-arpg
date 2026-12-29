// 截圖：390×844 直式（2 倍畫素）。node tools/weather-lab/shoot.mjs <seafog> <輸出資料夾> [只拍名稱含這個字的]
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { BROWSER, serve } from './serve.mjs';
const [, , fx, out, only = ''] = process.argv; if (!fx || !out) throw new Error('要給現象與輸出資料夾');
const { SHOTS } = await import(`./${fx}-shots.mjs`); await mkdir(out, { recursive: true });
const list = Object.entries(SHOTS).filter(([n]) => n.includes(only)), site = await serve(), browser = await chromium.launch(BROWSER);
await Promise.all([0, 1, 2].map(async lane => { // 三頁同時拍（軟體繪圖吃 CPU，不再多開）
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); page.on('pageerror', e => console.error(String(e))); page.on('console', m => { if (m.type() === 'error') console.error(m.text()); });
  await page.goto(`${site.page(fx)}?still=1&dpr=2`); await page.waitForFunction('window.lab?.ready', null, { timeout: 8000 });
  for (let i = lane; i < list.length; i += 3) {
    const data = await page.evaluate(shots => { // 一張或並排；plain＝沒有特效（對照）
      const c = document.getElementById('c'); if (shots.length === 1) { window.lab.shot(shots[0], shots[0].plain); return c.toDataURL('image/jpeg', 0.86); }
      const s = document.createElement('canvas'), k = s.getContext('2d'), w = 390, h = 844, gap = 8; s.width = shots.length * (w + gap) - gap; s.height = h; k.fillStyle = '#fff'; k.fillRect(0, 0, s.width, h);
      shots.forEach((o, i) => { window.lab.shot(o, o.plain); k.drawImage(c, i * (w + gap), 0, w, h); }); return s.toDataURL('image/jpeg', 0.86);
    }, list[i][1]);
    await writeFile(join(out, `${list[i][0]}.jpg`), Buffer.from(data.split(',')[1], 'base64'));
  }
  await page.close();
}));
await browser.close(); await site.close(); console.log(`${list.length} 張`);
