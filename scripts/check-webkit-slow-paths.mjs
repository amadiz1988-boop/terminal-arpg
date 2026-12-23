#!/usr/bin/env node
// G8L-211 g211-fps-main（12/24）：頁面程式不准新增「每格跑就讓 iPhone Safari 的引擎退回慢路」的寫法（規則與實測數字：lib/webkit-slow-paths.mjs）。
// 會每格跑的就改寫（改值、用自己的變數、打包時讓原廠那行自己帶備援）；確定只跑一次的才登記在 ONCE，寫明什麼時候跑。不開瀏覽器，約 10 秒。
//   node scripts/check-webkit-slow-paths.mjs
// 真的跑起來每格幾次：lib/webkit-slow-paths.mjs countSlow 把計數插進送給頁面的程式（g211-perf-gate 接這支，上限 0）。
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { slowSites } from './lib/webkit-slow-paths.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
// 檔案 → 這個檔裡可以有的（做什麼：什麼時候跑）
export const ONCE = Object.freeze({
  'odin-gfx.mjs': { 重新定義gl上的名字: '技能光補畫完還原：boot 後 gl 自己身上本來就有這三個方法，只是改值', 刪掉gl上的名字: '同一行的另一條路：gl 自己身上沒有才會刪，boot 後不會走到（odin-rbl-context.mjs endBoot）' },
  'odin-rbl-ground-free.mjs': { 重新定義gl上的名字: '載入地圖、地面貼圖回來時', 刪掉gl上的名字: '載入地圖、地面貼圖回來時' },
  'odin-rbl-stage.mjs': { 重新定義全域物件上的名字: '舞台開機一次（視窗大小讀成畫布大小）' },
  'service-push.mjs': { 刪掉全域物件上的名字: '服務頁收掉時一次' },
  'vendor/robrowser-legacy/excerpts.js': { 重新定義原型上的名字: '模組載入一次' },
});
const SKIP = /(^|\/)(odin-rbl-bundle|archive|node_modules|Vendors)(\/|$)/; // 打包檔由這些原始檔產生；vendor/rbl/Vendors 是現成套件（解字碼、Lua），只在讀檔時跑
function* walk(dir) { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name), rel = relative(DASH, p).replaceAll('\\', '/'); if (SKIP.test(rel)) continue; if (e.isDirectory()) yield* walk(p); else if (/\.m?js$/.test(e.name)) yield [rel, p]; } }

// 沒登記的（要改寫或登記）與登記了卻已經不在的
export function audit(files, once = ONCE) {
  const found = [], seen = new Set();
  for (const [file, code] of files) for (const s of slowSites(code, file)) { seen.add(`${file} ${s.what}`); if (!once[file]?.[s.what]) found.push(`${file}:${s.line} ${s.what}：${s.key}`); }
  return { found, stale: Object.entries(once).flatMap(([file, list]) => Object.keys(list).filter(what => !seen.has(`${file} ${what}`)).map(what => `${file} ${what}`)) };
}
export const pageFiles = () => [...walk(DASH)].map(([rel, p]) => [rel, readFileSync(p, 'utf8')]).filter(([, code]) => !/from 'node:|require\('node:/.test(code)); // 伺服器端的檔不在手機上跑

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const files = pageFiles(), { found, stale } = audit(files);
  for (const f of found) console.log('新的慢路寫法（改寫，或確定只跑一次就登記 ONCE）', f); for (const s of stale) console.log('登記了但已經不在', s);
  console.log(`check-webkit-slow-paths: ${files.length} 檔，沒登記 ${found.length}，過期 ${stale.length}`); process.exitCode = found.length || stale.length ? 1 : 0;
}
