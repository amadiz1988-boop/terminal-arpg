#!/usr/bin/env node
// 天空奇觀測試頁的截圖（390×844 直式、2 倍）：node scripts/sky-wonders-demo/shoot.mjs <輸出資料夾> [只拍名字含這段的]
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serve } from './serve.mjs';

const seq = (name, kind, from, gap, n, extra = {}) => Array.from({ length: n }, (_, i) => ({ name: `${name}-${i + 1}`, kind, t: +(from + i * gap).toFixed(2), ...extra }));
const SHOTS = [
  { name: 'rainbow', kind: 'rainbow' }, { name: 'aurora', kind: 'aurora', t: 212 }, { name: 'meteors', kind: 'meteors', t: 129.7 },
  { name: 'eclipse-partial', kind: 'eclipse', strength: 0.62 }, { name: 'eclipse-ring', kind: 'eclipse', strength: 0.972 }, { name: 'eclipse-total', kind: 'eclipse' },
  { name: 'bloodmoon-partial', kind: 'bloodmoon', strength: 0.45 }, { name: 'bloodmoon', kind: 'bloodmoon' },
  ...seq('aurora-seq', 'aurora', 212, 6, 4), ...seq('meteors-seq', 'meteors', 129.35, 0.25, 6),
];
const out = resolve(process.argv[2] ?? '.local/sky-wonders'), only = process.argv[3] ?? '';
mkdirSync(out, { recursive: true });
const { chromium } = await import('playwright'), site = await serve(), browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const groups = Object.values(Object.groupBy(SHOTS.filter(s => s.name.includes(only)), s => s.kind)); // 同一種現象共用一頁：天空圖只算一次
  await Promise.all(groups.map(async list => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/GPU stall|GL Driver/.test(m.text())) console.log(m.type(), m.text()); }); page.on('pageerror', e => console.log('頁面錯誤', e.message));
    await page.goto(`${site.url}?kind=${list[0].kind}&ui=0&stop=1`); await page.waitForFunction(() => globalThis.demo);
    for (const s of list) {
      const r = await page.evaluate(async o => { Object.assign(globalThis.demo.state, { strength: 1, time: 100 }, o); return globalThis.demo.settle(); }, { strength: s.strength ?? 1, time: s.t ?? 100, ...s.view });
      await page.screenshot({ path: join(out, `${s.name}.png`) }); console.log(s.name, r.drew ? '有畫' : '沒畫', JSON.stringify(r.diag));
    }
    await page.close();
  }));
} finally { await browser.close(); await site.close(); }
