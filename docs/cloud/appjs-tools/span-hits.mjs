// 用法：node span-hits.mjs <wt> <base> <A> <B> <patch…> → base app.js 的 [A, B 所在函式結尾] 段落，列出 patch 新增列中落在段落內的字面值（改鍵要撤回的候選）
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const [wt, base, A, B, ...patches] = process.argv.slice(2);
const app = execFileSync('git', ['-C', wt, 'show', `${base}:ops/ro-stack/dashboard/app.js`], { encoding: 'utf8', maxBuffer: 1 << 26 }).replaceAll('\r\n', '\n');
const a = app.indexOf(A), e = app.indexOf('\n}\n', app.indexOf(B)) + 3, span = app.slice(a, e);
console.log(`span ${span.split('\n').length} lines`);
for (const p of patches) for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
  if (!l.startsWith('+') || l.startsWith('+++')) continue;
  const lits = [...l.matchAll(/'((?:[^'\\]|\\.){8,})'|"((?:[^"\\]|\\.){8,})"/g)].map(m => { try { return (0, eval)(m[0]); } catch { return null; } }).filter(Boolean);
  if (lits.some(s => span.includes(s))) console.log(`HIT ${p}: ${l.slice(0, 200)}`);
}
