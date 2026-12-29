// 用法：node span.mjs <worktree> <base ref> '<A>' '<B>' → base 頁面串接文字裡 [A, B) 蓋到的頂層節點，各自在 head 的檔（判斷切片要留哪些宣告）
import fs from 'node:fs'; import { execFileSync } from 'node:child_process'; import { pathToFileURL } from 'node:url';
import { parse, declNames } from './lib.mjs';
const [wt, baseRef, A, B] = process.argv.slice(2); const D = 'ops/ro-stack/dashboard/';
const { PLAYER_PAGE_FILES } = await import(pathToFileURL(`${wt}/scripts/lib/player-page-source.mjs`).href);
let off = 0; const nodes = [];
const text = PLAYER_PAGE_FILES.map(f => { let s; try { s = execFileSync('git', ['-C', wt, 'show', `${baseRef}:${D}${f}`], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
  for (const n of parse(s).body) nodes.push({ s: off + n.start, e: off + n.end, t: s.slice(n.start, n.end), n }); off += s.length + 1; return s; }).filter(x => x !== null).join('\n');
const where = new Map(); for (const f of PLAYER_PAGE_FILES) { const s = fs.readFileSync(`${wt}/${D}${f}`, 'utf8'); for (const n of parse(s).body) where.set(s.slice(n.start, n.end), f); }
const a = text.indexOf(A), b = text.indexOf(B, a);
for (const x of nodes.filter(x => x.e > a && x.s < b)) console.log(`${where.get(x.t)}\t${declNames(x.n).join(',') || 'STMT ' + x.t.slice(0, 60).replace(/\n/g, ' ')}`);
