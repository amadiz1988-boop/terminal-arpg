// 用法：node pps-tests.mjs <worktree> → 印出「引用 player-page-source 的檔」中的測試，加上遞迴 import 到這些 helper 的測試（R2 第 2 點的逐支清單）
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const wt = process.argv[2];
const git = (...a) => execFileSync('git', ['-C', wt, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 });
const isTest = f => /(^|\/)test-[^/]*\.(mjs|js)$|\.test\.ts$/.test(f);
const direct = git('grep', '-l', '-E', 'playerPageSource|readPlayerPage|routePlayerPage|PLAYER_PAGE_FILES|player-page-source').trim().split('\n');
const all = git('ls-files', 'scripts', 'tests', 'ops/ro-stack/tests', 'tools').trim().split('\n').filter(f => /\.(mjs|js|ts)$/.test(f) && !f.includes('/archive/'));
const importsOf = new Map();
for (const f of all) {
  let t; try { t = fs.readFileSync(path.join(wt, f), 'utf8'); } catch { continue; }
  importsOf.set(f, [...t.matchAll(/(?:from\s*|import\s*\(\s*|import\s+|require\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)].map(m => path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]))));
}
const hit = new Set(direct);
for (let grew = true; grew;) { grew = false; for (const [f, im] of importsOf) if (!hit.has(f) && im.some(x => hit.has(x))) { hit.add(f); grew = true; } }
console.log([...hit].filter(isTest).filter(f => !f.includes('/archive/')).sort().join('\n'));
