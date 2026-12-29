// 截圖：390×844 直式（2 倍畫素）。node tools/weather-act/shoot.mjs <輸出資料夾> [只拍名稱含這個字的]
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { BROWSER, serve } from './serve.mjs';
const out = process.argv[2], only = process.argv[3] ?? ''; if (!out) throw new Error('要給輸出資料夾');
await mkdir(out, { recursive: true });
const near = [-1300, -700, 0, 150, 350, 700];
const list = [
  ['sand-far', [{ at: 'far', cam: 'level' }]], ['sand-near', [{ at: 'near', cam: 'level' }]], ['sand-peak', [{ at: 'peak', cam: 'top', n: 12, coat: 0.5 }]], ['sand-top-far', [{ at: 'far', cam: 'top' }]], ['sand-top-near', [{ at: 'near', cam: 'top' }]], ['sand-peak-level', [{ at: 'peak', cam: 'level', n: 12, coat: 0.5 }]],
  ['sand-sit', [{ at: 'peak', cam: 'top', n: 6, sit: true, zoom: 62, coat: 0.5 }]], ['sand-shed', [{ at: 'peak', cam: 'top', n: 6, ms: 5000, shed: true, zoom: 62 }]], ['sand-spark', [{ at: 'peak', cam: 'top', n: 6, ms: 5000, spark: true, zoom: 62, coat: 0.5 }]], ['sand-gust', near.map(ms => ({ at: 'peak', cam: 'top', n: 6, zoom: 70, ms: ms - 130 }))], ['sand-hit', [-9000, -4000, -1200, 150, 500, 3000].map(ms => ({ at: 'near', ms: ms + 9000, cam: 'level', n: 9 }))],
  ['devil-far', [{ kind: 'devil', at: 'far', cam: 'level' }]], ['devil-near', [{ kind: 'devil', at: 'near', cam: 'top' }]], ['devil-peak', [{ kind: 'devil', at: 'peak', cam: 'top', ms: 420, zoom: 62, coat: 0.6 }]], ['devil-near-level', [{ kind: 'devil', at: 'near', cam: 'level' }]], ['devil-peak-level', [{ kind: 'devil', at: 'peak', cam: 'level', ms: 420, coat: 0.6 }]],
  ['devil-sit', [{ kind: 'devil', at: 'peak', cam: 'top', sit: true, zoom: 62, coat: 0.7 }]], ['devil-spin', [0, 220, 440, 700, 950, 1300].map(ms => ({ kind: 'devil', at: 'peak', cam: 'top', ms, zoom: 62, coat: 0.6 }))], ['devil-walk', [-12, -8, -4, 0, 4, 8].map(s => ({ kind: 'devil', at: 'peak', free: true, cam: 'top', ms: s * 1000, n: 9 }))], ['devil-party', [-1, 150, 500, 1000, 4000, 8600].map(p => ({ kind: 'devil', at: 'near', cam: 'top', n: 4, zoom: 80, ms: 2000 + Math.max(0, p), party: p < 0 ? 0.001 : p }))],
].filter(([n]) => n.includes(only));
const site = await serve(), browser = await chromium.launch(BROWSER);
await Promise.all([0, 1, 2].map(async lane => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); page.on('pageerror', e => console.error(String(e))); await page.goto(`${site.url}?still=1&dpr=2&ui=0`); await page.waitForFunction('window.lab?.ready', null, { timeout: 8000 });
  for (let i = lane; i < list.length; i += 3) {
    const [name, shots] = /** @type {[string, object[]]} */ (list[i]), data = await page.evaluate(shots => { const c = document.getElementById('c'); if (shots.length === 1) { window.lab.shot(shots[0]); return c.toDataURL('image/jpeg', 0.86); }
      const s = document.createElement('canvas'), k = s.getContext('2d'), w = 293, h = 633, gap = 6; s.width = shots.length * (w + gap) - gap; s.height = h; k.fillStyle = '#fff'; k.fillRect(0, 0, s.width, h); shots.forEach((o, i) => { window.lab.shot(o); k.drawImage(c, i * (w + gap), 0, w, h); }); return s.toDataURL('image/jpeg', 0.86); }, shots);
    await writeFile(join(out, `${name}.jpg`), Buffer.from(data.split(',')[1], 'base64'));
  }
}));
await browser.close(); await site.close(); console.log(`${list.length} 張`);
