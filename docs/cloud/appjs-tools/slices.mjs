// 用法：node slices.mjs <worktree> <base ref> → 列出「起訖切片」會被拆檔切斷的地方（靜態，秒級）
// 讀者檔（讀 app.js／頁面原文的測試）同一行或相鄰 2 行內出現的兩個字串字面值 A、B（各 ≥6 字、在 base 的頁面串接文字恰出現一次、A 在 B 前），
// 視為一個可能的切片 [A, B)。base 時 A、B 同檔，head 時 A、B 落到不同檔；或 A 搬走了但中間有節點沒跟著搬（敘述、keep）＝切片會斷 → 印 SPLIT。
// 兩端都留在原檔的大切片（只是少了搬走的宣告）不列，交整批測試判斷。
// 只是偵測器：有誤報（同一行兩個無關字串）；沒列到不表示沒有，最後仍以整批測試對 base 為準。
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parse } from './lib.mjs';
const [wt, baseRef] = process.argv.slice(2);
const D = 'ops/ro-stack/dashboard/';
const git = (...a) => execFileSync('git', ['-C', wt, ...a], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
const { PLAYER_PAGE_FILES } = await import(pathToFileURL(`${wt}/scripts/lib/player-page-source.mjs`).href);
const baseFiles = PLAYER_PAGE_FILES.map(f => { try { return { f, src: git('show', `${baseRef}:${D}${f}`) }; } catch { return null; } }).filter(Boolean);
// base 頁面串接文字（同 playerPageSource 的串法），每個頂層節點記下它在 base 的檔
let off = 0; const baseNodes = [];
const baseText = baseFiles.map(b => { for (const n of parse(b.src).body) baseNodes.push({ s: off + n.start, e: off + n.end, t: b.src.slice(n.start, n.end), bf: b.f }); off += b.src.length + 1; return b.src; }).join('\n');
// head：節點原文 → 所在檔
const where = new Map();
for (const f of PLAYER_PAGE_FILES) { const src = fs.readFileSync(`${wt}/${D}${f}`, 'utf8'); for (const n of parse(src).body) where.set(src.slice(n.start, n.end), f); }
const readers = git('grep', '-lE', String.raw`dashboard/app\.js|'app\.js'|"app\.js"|playerPageSource|PLAYER_PAGE_FILES|readPlayerPage`, '--', 'scripts', 'tests', 'ops/ro-stack/tests', ':!scripts/archive', ':!**/archive/**').trim().split('\n');
const unesc = s => s.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\(['"`\\])/g, '$1');
const once = lit => { const i = baseText.indexOf(lit); return i >= 0 && baseText.indexOf(lit, i + 1) < 0 ? i : -1; };
let hits = 0;
for (const r of readers) {
  let t; try { t = fs.readFileSync(`${wt}/${r}`, 'utf8'); } catch { continue; }
  const lines = t.split('\n'), lits = [];
  lines.forEach((l, i) => { for (const m of l.matchAll(/'((?:[^'\\]|\\.){6,})'|"((?:[^"\\]|\\.){6,})"|`((?:[^`\\$]|\\.){6,})`/g)) { const lit = unesc(m[1] ?? m[2] ?? m[3]); const p = once(lit); if (p >= 0) lits.push({ i, lit, p }); } });
  const seen = new Set();
  for (const a of lits) for (const b of lits) {
    if (b.i < a.i || b.i - a.i > 2 || b.p <= a.p || (a.i === b.i && a === b)) continue;
    const span = baseNodes.filter(n => n.e > a.p && n.s < b.p);
    const at = p => baseNodes.find(n => n.s <= p && p < n.e);
    const na = at(a.p), nb = at(b.p) ?? baseNodes.find(n => n.s >= b.p);
    if (!na || !nb || na.bf !== nb.bf) continue; // base 就跨檔的切片不是本批造成的
    const dA = where.get(na.t), dB = where.get(nb.t);
    const lost = dA !== na.bf && span.some(n => where.get(n.t) !== dA); // 起點搬走了，中間有東西沒跟著搬（敘述、keep 的宣告）
    if (dA === dB && !lost) continue;
    const dest = new Set(span.map(n => where.get(n.t) ?? '?'));
    const key = `${a.lit}\0${b.lit}`; if (seen.has(key)) continue; seen.add(key); hits++;
    console.log(`SPLIT\t${r}:${a.i + 1}\t${JSON.stringify(a.lit.slice(0, 50))} .. ${JSON.stringify(b.lit.slice(0, 50))}\t${[...dest].join(',')}`);
  }
}
console.log(`slices: ${hits} split`);
