// 天象互動四支測試共用：載入改壞的版本、開測試頁
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from './serve.mjs';

export const DASH = resolve(import.meta.dirname, '../../ops/ro-stack/dashboard'), MIN = 60e3, T0 = 1.8e12;
export const event = (over = {}) => ({ id: 'w9-1', kind: 'x', strength: 1, toward: 0, phases: { warn: T0, peak: T0 + 15 * MIN, fade: T0 + 27 * MIN, clear: T0 + 35 * MIN }, ...over });
export const changed = (file, from, to) => { const s = readFileSync(join(DASH, file), 'utf8'), n = s.split(from).length - 1; if (n !== 1) throw new Error(`${file} 裡「${from}」出現 ${n} 次，要剛好一次`); return s.replace(from, () => to); };
// 換掉一個檔再載入 entry；其他檔用連結指回原本的
export async function withMutant(entry, [file, from, to], check) {
  const dir = mkdtempSync(join(tmpdir(), 'sky-touch-')), own = new Set([entry, 'odin-sky-touch.mjs', file]);
  try {
    for (const f of readdirSync(DASH)) if (own.has(f)) copyFileSync(join(DASH, f), join(dir, f)); else symlinkSync(join(DASH, f), join(dir, f));
    writeFileSync(join(dir, file), changed(file, from, to)); return await check(await import(pathToFileURL(join(dir, entry)).href));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
// 鏡頭矩陣（Legacy：上方＝-y）：yaw 朝哪個方位、pitch 往上幾度
export function cameraOf(yaw, pitch, fov = 60, aspect = 390 / 844) {
  const a = yaw * Math.PI / 180, b = pitch * Math.PI / 180, f = [Math.sin(a) * Math.cos(b), -Math.sin(b), Math.cos(a) * Math.cos(b)], r = [Math.cos(a), 0, -Math.sin(a)], u = [-Math.sin(a) * Math.sin(b), -Math.cos(b), -Math.cos(a) * Math.sin(b)], F = 1 / Math.tan(fov * Math.PI / 360);
  return { view: [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, 0, 0, 0, 1], proj: [F / aspect, 0, 0, 0, 0, F, 0, 0, 0, 0, -1.002, -1, 0, 0, -1, 0] };
}
// 沒有平行編譯的瀏覽器（buildLater 要先等 20 秒）：事件開始後 seconds 秒、還沒畫過任何東西，已經編好幾支
export function warmed(t, install, input, seconds) {
  let now = 1000, built = 0; const seen = t.mock.method(performance, 'now', () => now), touch = install({ gl: { getExtension: () => null }, glState: {}, WebGL: { createShaderProgram: () => ({ n: ++built }) }, height: () => 0 });
  try { for (let s = 0; s <= seconds; s++) { now = 1000 + s * 1000; touch.step(input(s * 1000)); } return built; } finally { seen.mock.restore(); }
}
export async function openLab(kind, check, swap = null) {
  const { chromium } = await import('playwright'), site = await serve(), errors = []; let browser = null;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    if (swap) await page.route(`**/${swap[0]}`, r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: changed(...swap) }));
    await page.goto(`${site.url}?kind=${kind}&ui=0&stop=1&people=6`); await page.waitForFunction(() => globalThis.lab, null, { timeout: 20000 });
    // shot(情境, { set, run, box })：走到那一刻，回那一塊（畫布比例）的平均色、診斷、顯示卡錯誤
    const shot = (stage, o = {}) => page.evaluate(async ([stage, o]) => { const L = globalThis.lab; if (stage) L.stage(stage); Object.assign(L.state, { level: 1, reduced: false }, o.set ?? {}); const f = await L.run(o.run ?? 0), g = L.gl, [x, y, w, h] = (o.box ?? [0, 0, 1, 1]).map((v, i) => Math.round(v * (i % 2 ? g.drawingBufferHeight : g.drawingBufferWidth))), px = new Uint8Array(w * h * 4); g.readPixels(x, g.drawingBufferHeight - y - h, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
      const sum = [0, 0, 0]; let bright = 0; for (let i = 0; i < px.length; i += 4) { for (let c = 0; c < 3; c++) sum[c] += px[i + c]; if (px[i] + px[i + 1] + px[i + 2] > 330) bright++; }
      return { rgb: sum.map(v => v / (px.length / 4)), bright, diag: f.diag, error: f.error, out: JSON.parse(JSON.stringify(f.out ?? null)), state: { blend: g.isEnabled(g.BLEND), depth: g.isEnabled(g.DEPTH_TEST), mask: g.getParameter(g.DEPTH_WRITEMASK), vao: g.getParameter(g.VERTEX_ARRAY_BINDING) === null } }; }, [stage, o]);
    return await check({ page, shot, errors });
  } finally { await browser?.close(); await site.close(); }
}
