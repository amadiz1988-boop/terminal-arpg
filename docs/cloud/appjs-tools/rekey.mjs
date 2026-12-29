// 用法：node rekey.mjs <worktree> <測試檔> [--write]
// 以檔名為鍵的變異表／錨點列：找「'app.js' 後面緊接一個字串字面值」的地方（例：['job-id', 'app.js', "21: '職業名'", …]），
// 查那個錨點現在在哪個頁面檔（PLAYER_PAGE_FILES）。只有「app.js 已找不到、且恰好一個新檔有」才改鍵；其餘照印不動。
// --write 只把該處的 'app.js' 換成新檔名（D31：只改檔名鍵，斷言不動）。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const [wt, file, flag] = process.argv.slice(2);
const D = `${wt}/ops/ro-stack/dashboard/`;
const { PLAYER_PAGE_FILES } = await import(pathToFileURL(`${wt}/scripts/lib/player-page-source.mjs`).href);
const text = Object.fromEntries(PLAYER_PAGE_FILES.map(f => [f, fs.readFileSync(D + f, 'utf8')]));
const STR = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|` + '`(?:[^`\\\\$]|\\\\.)*`';
const re = new RegExp(String.raw`(['"])app\.js\1(\s*,\s*)(${STR})`, 'g');
let src = fs.readFileSync(`${wt}/${file}`, 'utf8'), changed = 0;
src = src.replace(re, (all, q, sep, lit) => {
  let anchor; try { anchor = Function(`return ${lit}`)(); } catch { return all; }
  const where = PLAYER_PAGE_FILES.filter(f => text[f].includes(anchor));
  const verdict = text['app.js'].includes(anchor) ? 'stays app.js' : where.length === 1 ? `-> ${where[0]}` : `NOT FOUND (${where.join(',') || 'none'})`;
  console.log(`${verdict}\t${anchor.slice(0, 80).replace(/\n/g, '\\n')}`);
  if (!verdict.startsWith('->')) return all;
  changed++;
  return `${q}${where[0]}${q}${sep}${lit}`;
});
if (flag === '--write' && changed) fs.writeFileSync(`${wt}/${file}`, src);
console.log(`${file}: ${changed} key(s) ${flag === '--write' ? 'rewritten' : 'to rewrite'}`);
