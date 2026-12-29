// 組出實機測試頁：把現在的 scene/ 和最早的原版各複製一份，加上測試用的開關，放進同一個資料夾。scene/ 本身不動。
// 用法：node tools/bench.mjs <輸出資料夾> [最早原版的 scene 資料夾]　（原版要能吃 ?cam=；沒給就不比原版）
import fs from 'node:fs'; import path from 'node:path';
const [out, first] = process.argv.slice(2), here = path.join(import.meta.dirname, '..'); if (!out) throw new Error('要給輸出資料夾'); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const swap = (s, list, where) => { for (const [a, b, n = 1] of list) { if (s.split(a).length - 1 !== n) throw new Error(`${where} 對不上（${s.split(a).length - 1} 處）：${a}`); s = s.replaceAll(a, b); } return s; };
/** 兩版都要的：參數、畫面大小、檔案位置改由測試頁給，場景就能放在別的頁面裡 */
const COMMON = [['new URLSearchParams(location.search)', 'new URLSearchParams(self.meadowAsk)'], ['const w = innerWidth, h = innerHeight, dpr = devicePixelRatio', 'const { w, h, dpr } = self.meadowView'], ['innerWidth / max(1, innerHeight)', 'self.meadowView.w / self.meadowView.h']];
const HERE = "const fetch = async u => { const wrap = /\\.(bin|astc)$/.test(u), r = await self.fetch(new URL(wrap ? u + '.txt' : u, import.meta.url)); if (!r.ok) throw new Error(`${u} 抓不到（${r.status}）`); self.meadowGot?.(u); return wrap ? new Response(Uint8Array.from(atob(await r.text()), c => c.charCodeAt(0))) : r; };\n"; // 有些放頁面的地方不給抓 .bin、.astc，改用文字檔裝
/** 現在這版的開關：不畫某些東西、影子拆幾格、地面影子要不要先算 */
const NOW = [['const PARTS = 3, WAYS', 'let PARTS = 3; const WAYS'], ['if (PLOT && laidOf !== dusk)', 'if (self.meadowNoPlot) { U.uPlotIn = [0, 0, 0, 0]; laidOf = null; } else if (PLOT && laidOf !== dusk)'], ['late = !lost;', 'late = !lost && !self.meadowSame;'], ['if (whole) raise(job);', 'if (whole || self.meadowSame) raise(job);'], ['window.__meadow = { ready: true,', 'window.__meadow = { ready: true, parts: n => { PARTS = n; fresh(); },']];
const copy = (from, to, subs, tex) => {
  fs.mkdirSync(path.join(out, to, 'tex'), { recursive: true }); for (const f of fs.readdirSync(from).filter(f => f.endsWith('.js'))) { let s = fs.readFileSync(path.join(from, f), 'utf8'); if (f === 'main.js') s = HERE + swap(s, [...COMMON, ...subs], `${to}/${f}`); if (f === 'gl.js' && to === 'now') s = swap(s, [['if (!count) return;', 'if (!count || self.meadowHide?.test(P.name)) return;'], ['if (!tris) return;', 'if (!tris || self.meadowHide?.test(P.name)) return;']], `${to}/${f}`); fs.writeFileSync(path.join(out, to, f), s); }
  for (const f of fs.readdirSync(path.join(from, 'tex')).filter(tex)) /\.(bin|astc)$/.test(f) ? fs.writeFileSync(path.join(out, to, 'tex', f + '.txt'), fs.readFileSync(path.join(from, 'tex', f)).toString('base64')) : fs.copyFileSync(path.join(from, 'tex', f), path.join(out, to, 'tex', f));
};
copy(path.join(here, 'scene'), 'now', NOW, f => /\.astc$|^(edges|rocks)\.json$|^rocks-lite\.bin$|^cover\.webp$|^hero\.png$|^(leaves|rock|rockface|life|clouds-lite)\.png$/.test(f)); // png 是不認得 ASTC 的裝置才會抓
if (first) copy(first, 'first', [], f => !/^clouds\.png$/.test(f));
for (const f of ['index.html', 'bench.js']) fs.copyFileSync(path.join(here, 'bench', f), path.join(out, f)); fs.copyFileSync(path.join(here, 'THIRD_PARTY_NOTICES.md'), path.join(out, 'THIRD_PARTY_NOTICES.txt'));
const all = fs.readdirSync(out, { recursive: true }).filter(f => fs.statSync(path.join(out, f)).isFile()); console.log(all.map(f => `${fs.statSync(path.join(out, f)).size}\t${f}`).join('\n')); console.log('共', all.length, '個檔，', (all.reduce((a, f) => a + fs.statSync(path.join(out, f)).size, 0) / 1048576).toFixed(1), 'MB');
