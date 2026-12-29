// 截圖：390×844 直式（2 倍畫素）。node tools/weather-funnel/shoot.mjs <輸出資料夾> [只拍名稱含這個字的]
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { BROWSER, serve } from './serve.mjs';
const out = process.argv[2], only = process.argv[3] ?? ''; if (!out) throw new Error('要給輸出資料夾');
await mkdir(out, { recursive: true });
const site = await serve(), browser = await chromium.launch(BROWSER);
const single = [], strips = [];
for (const kind of ['tornado', 'spout', 'devil', 'wall']) for (const dist of ['far', 'mid', 'near']) single.push([`${kind}-${dist}`, { kind, dist, cam: 'level', u: 0.42 }], [`${kind}-top-${dist}`, { kind, dist, cam: 'top', u: 0.42 }]);
const row = (name, list) => strips.push([name, list]);
row('tornado-life', [0.05, 0.12, 0.2, 0.45, 0.72, 0.9].map(u => ({ kind: 'tornado', dist: 'mid', cam: 'level', u }))); row('spout-life', [0.05, 0.13, 0.22, 0.45, 0.74, 0.9].map(u => ({ kind: 'spout', dist: 'mid', cam: 'level', u })));
row('devil-life', [0.04, 0.12, 0.3, 0.5, 0.75, 0.93].map(u => ({ kind: 'devil', dist: 'mid', cam: 'level', u }))); row('wall-life', [0.14, 0.27, 0.35, 0.39, 0.44, 0.8].map(u => ({ kind: 'wall', stay: true, cam: 'level', dist: 'mid', u })));
row('tornado-motion', [0, 1, 2, 3, 4, 5].map(i => ({ kind: 'tornado', dist: 'mid', cam: 'level', u: 0.42 + i * 0.4 / 180 })));
const list = [...single.map(([n, o]) => [n, [o]]), ...strips].filter(([n]) => n.includes(only));
// 三頁同時拍（軟體繪圖吃 CPU，不再多開）
await Promise.all([0, 1, 2].map(async lane => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); page.on('pageerror', e => console.error(String(e)));
  await page.goto(`${site.url}?still=1&dpr=2`); await page.waitForFunction('window.lab?.ready', null, { timeout: 8000 });
  for (let i = lane; i < list.length; i += 3) {
    const [name, shots] = list[i];
    const data = await page.evaluate(shots => { // 連續圖：六格並排，每格 195×422 點
      const c = document.getElementById('c'); if (shots.length === 1) { window.lab.shot(shots[0]); return c.toDataURL('image/jpeg', 0.84); }
      const s = document.createElement('canvas'), k = s.getContext('2d'), w = 293, h = 633, gap = 6; s.width = shots.length * (w + gap) - gap; s.height = h; k.fillStyle = '#fff'; k.fillRect(0, 0, s.width, h);
      shots.forEach((o, i) => { window.lab.shot(o); k.drawImage(c, i * (w + gap), 0, w, h); }); return s.toDataURL('image/jpeg', 0.84);
    }, shots);
    await (await import('node:fs/promises')).writeFile(join(out, `${name}.jpg`), Buffer.from(data.split(',')[1], 'base64'));
  }
  await page.close();
}));
await browser.close(); await site.close(); console.log(`${list.length} 張`);
