#!/usr/bin/env node
// 天象互動的直式截圖（390×844、2 倍）：node scripts/sky-interact-lab/shoot.mjs <種類> <輸出資料夾>。要拍哪幾張寫在 scenes/<種類>.shots.mjs
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serve } from './serve.mjs';
const [kind, to] = process.argv.slice(2), { SHOTS } = await import(`./scenes/${kind}.shots.mjs`), out = resolve(to ?? '.local/sky-interact'); mkdirSync(out, { recursive: true });
const { chromium } = await import('playwright'), site = await serve(); let browser = null;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  await Promise.all(SHOTS.map(async s => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/GPU stall|GL Driver/.test(m.text())) console.log(s.name, m.text()); }); page.on('pageerror', e => console.log(s.name, '頁面錯誤', e.message));
    await page.goto(`${site.url}?kind=${kind}&ui=0&stop=1&people=${s.people ?? 12}`); await page.waitForFunction(() => globalThis.lab);
    const r = await page.evaluate(async o => { globalThis.lab.stage(o.stage); Object.assign(globalThis.lab.state, o.set ?? {}); globalThis.lab.state.ms += o.shift ?? 0; if (o.hop) globalThis.lab.state.hop = true; let f = await globalThis.lab.run(o.run ?? 0); if (o.turn) { Object.assign(globalThis.lab.state, o.turn); globalThis.lab.state.ms += o.after * 1000; f = await globalThis.lab.run(o.after); } return { diag: f.diag, error: f.error }; }, s);
    await page.screenshot({ path: join(out, `${s.name}.png`) }); console.log(s.name, JSON.stringify(r)); await page.close();
  }));
} finally { await browser?.close(); await site.close(); }
