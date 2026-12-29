// 用法：node affected.mjs <worktree> <base ref> <輸出前綴>   （在搬完、未 commit 或已 commit 皆可；搬走的文字＝head 新檔扣檔頭）
// 讀者＝git grep 讀 app.js 原文的檔（DESIGN §1 的式子）＋走 scripts/lib/player-page-source.mjs 的檔。
// 錨點＝讀者檔內的字串字面值（≥10 字，或恰等於搬走的宣告名且 ≥4 字），出現在某個新檔的搬走文字裡＝該讀者受影響；
// 同一讀者也有錨點留在 app.js（或別的新檔）＝「可能跨界」的起訖切片，優先跑。
// 再從自動入口（notify-suite＋vitest unit）找本身或遞迴 import 到受影響讀者的測試。輸出：<前綴>-readers.tsv、<前綴>-tests.txt、<前綴>-positional.txt
import fs from 'node:fs'; import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parse, declNames } from './lib.mjs';
const [wt, baseRef, out] = process.argv.slice(2);
const D = 'ops/ro-stack/dashboard/';
const { PLAYER_PAGE_FILES } = await import(pathToFileURL(`${wt}/scripts/lib/player-page-source.mjs`).href);
const git = (...a) => execFileSync('git', ['-C', wt, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 });
const readers = git('grep', '-lE', String.raw`dashboard/app\.js|'app\.js'|"app\.js"|app\.js['"` + '`' + String.raw`]|player-page-source|playerPageSource`,
  '--', 'scripts', 'tests', 'ops/ro-stack/tests', 'tools', ':!scripts/archive', ':!**/archive/**').trim().split('\n');
// 搬走文字＝head 頁面檔裡、base 同檔沒有的頂層宣告（M5 起 base 已有 M1～M4 的檔；M8 併入既有 chat-channels.js）
const baseOf = f => { try { return execFileSync('git', ['-C', wt, 'show', `${baseRef}:${D}${f}`], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
const moved = PLAYER_PAGE_FILES.filter(f => f !== 'app.js').map(f => {
  const src = fs.readFileSync(`${wt}/${D}${f}`, 'utf8'), b = baseOf(f);
  const nodes = parse(src).body.filter(n => !b.includes(src.slice(n.start, n.end)));
  return { f, t: nodes.map(n => src.slice(n.start, n.end)).join('\n'), names: new Set(nodes.flatMap(declNames)) };
}).filter(p => p.names.size);
const app = fs.readFileSync(`${wt}/${D}app.js`, 'utf8');
const unesc = s => s.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\(['"`\\])/g, '$1');
const rows = [];
for (const f of readers) {
  let t; try { t = fs.readFileSync(`${wt}/${f}`, 'utf8'); } catch { continue; }
  const hit = new Set(); let inApp = false;
  for (const m of t.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$]|\\.)*)`/g)) {
    const lit = unesc(m[1] ?? m[2] ?? m[3] ?? '');
    for (const p of moved) if ((lit.length >= 4 && p.names.has(lit)) || (lit.length >= 10 && p.t.includes(lit))) hit.add(p.f);
    if (lit.length >= 10 && app.includes(lit)) inApp = true;
  }
  if (hit.size) rows.push([f, [...hit].join(','), inApp || hit.size > 1 ? 'cross' : 'moved-only']);
}
fs.writeFileSync(`${out}-readers.tsv`, rows.map(r => r.join('\t')).join('\n') + '\n');
// 自動入口
const suite = JSON.parse(fs.readFileSync(path.join(wt, 'scripts/notify-suite.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(wt, 'package.json'), 'utf8')).scripts;
const entries = new Set();
const addCmd = (args) => {
  if (args[0] === 'npm') { const s = pkg[args[args.length - 1]] ?? pkg[args[2]]; if (s) for (const part of s.split('&&')) addCmd(part.trim().split(/\s+/)); return; }
  for (const a of args) if (/\.(mjs|js|ts|cjs)$/.test(a) && !a.startsWith('-')) entries.add(a.replace(/^\.\//, ''));
};
for (const c of suite) addCmd(c);
const walk = d => fs.readdirSync(path.join(wt, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name).split(path.sep).join('/')]);
const vitestCfg = fs.readFileSync(path.join(wt, 'vitest.config.ts'), 'utf8');
const excl = [...vitestCfg.matchAll(/'(tests\/[^']+)'/g)].map(m => m[1]);
for (const f of walk('tests')) if (f.endsWith('.test.ts') && !excl.some(x => x.endsWith('/**') ? f.startsWith(x.slice(0, -2)) : f === x)) entries.add(f);
const hitSet = new Map(rows.map(r => [r[0], r[2]]));
const reach = (f, seen = new Set()) => {
  if (seen.has(f)) return null; seen.add(f);
  if (hitSet.has(f)) return hitSet.get(f);
  let t; try { t = fs.readFileSync(path.join(wt, f), 'utf8'); } catch { return null; }
  let best = null;
  for (const m of t.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const r = reach(path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1])), seen);
    if (r === 'cross') return 'cross'; if (r) best = r;
  }
  return best;
};
const tests = [...entries].filter(f => fs.existsSync(path.join(wt, f))).map(f => [f, reach(f)]).filter(([, r]) => r).sort();
fs.writeFileSync(`${out}-tests.txt`, tests.map(([f]) => f).join('\n') + '\n');
fs.writeFileSync(`${out}-positional.txt`, tests.filter(([, r]) => r === 'cross').map(([f]) => f).join('\n') + '\n');
const notEntry = rows.filter(([f]) => !tests.some(([t]) => t === f) && !/\/lib\/|fixtures\//.test(f));
console.log(`readers ${readers.length}; hit ${rows.length} (cross ${rows.filter(r => r[2] === 'cross').length}); tests ${tests.length} (positional ${tests.filter(([, r]) => r === 'cross').length}); hit readers that are not an automatic entry: ${notEntry.length}`);
fs.writeFileSync(`${out}-not-entry.txt`, notEntry.map(r => r.join('\t')).join('\n') + '\n');
