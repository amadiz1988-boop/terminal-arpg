// 用法：node rekey-const.mjs <worktree> <測試檔> <新常數名> <新檔名> [--write]
// 變異表以常數為鍵（{ name, file: APP, … edits: [[錨點, 替換], …] }，例 test-g211-q4-audio-mutations）：
// 每列的錨點全在 app.js 找不到、且全在 <新檔名> 找得到 → 把該列 `file: APP` 改成 `file: <新常數名>`，並在 APP 常數那行後補宣告（D31：只改檔名鍵）。
import fs from 'node:fs';
const [wt, file, NAME, target, flag] = process.argv.slice(2);
const D = `${wt}/ops/ro-stack/dashboard/`;
const app = fs.readFileSync(D + 'app.js', 'utf8'), tgt = fs.readFileSync(D + target, 'utf8');
const lines = fs.readFileSync(`${wt}/${file}`, 'utf8').split('\n');
const start = lines.findIndex(l => l.startsWith('const cases = ['));
const prelude = lines.slice(0, start).filter(l => /^const [A-Z_]+ = |^const [A-Z_]+\s*=.*,\s*[A-Z_]+ =/.test(l)).join('\n');
let changed = 0;
for (let i = start; i < lines.length; i++) {
  if (!/\bfile: APP\b/.test(lines[i])) continue;
  let row; try { row = Function(`${prelude}\nreturn ${lines[i].trim().replace(/,$/, '')};`)(); } catch (e) { console.log(`SKIP (not one line) ${i + 1}`); continue; }
  const anchors = row.edits.map(e => e[0]);
  const inApp = anchors.filter(a => app.includes(a)).length, inT = anchors.filter(a => tgt.includes(a)).length;
  if (inApp === 0 && inT === anchors.length) { lines[i] = lines[i].replace(/\bfile: APP\b/, `file: ${NAME}`); changed++; console.log(`-> ${target}\t${row.name}`); }
  else if (inApp < anchors.length) console.log(`MIXED/NOT FOUND app=${inApp} ${target}=${inT}/${anchors.length}\t${row.name}`);
}
if (changed && !new RegExp(`\b${NAME} = D \+ '${target}'`).test(lines.join('\n'))) {
  const k = lines.findIndex(l => /\bAPP = D \+ 'app\.js'/.test(l));
  lines.splice(k + 1, 0, `const ${NAME} = D + '${target}'; // G8L-211: app.js declarations moved verbatim here`);
}
if (flag === '--write' && changed) fs.writeFileSync(`${wt}/${file}`, lines.join('\n'));
console.log(`${file}: ${changed} row(s) ${flag === '--write' ? 'rewritten' : 'to rewrite'}`);
