// 用法：node browser-filter.mjs <worktree> <list> → 印出「會開真瀏覽器」的測試（本身或遞迴 import 的本地模組用到 puppeteer／playwright／Chrome 啟動）
import fs from 'node:fs'; import path from 'node:path';
const [wt, list] = process.argv.slice(2);
const re = /puppeteer|playwright|chrome-launcher|launchChrome|findChrome|chromePath|--headless|msedge/i;
const memo = new Map();
const uses = (f, seen = new Set()) => {
  if (seen.has(f)) return false; seen.add(f);
  let t; try { t = fs.readFileSync(path.join(wt, f), 'utf8'); } catch { return false; }
  if (re.test(t)) return true;
  for (const m of t.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g))
    if (uses(path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1])), seen)) return true;
  return false;
};
for (const f of fs.readFileSync(list, 'utf8').trim().split(/\r?\n/)) if (uses(f)) console.log(f);
