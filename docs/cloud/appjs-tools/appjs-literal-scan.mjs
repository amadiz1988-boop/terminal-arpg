// 用法：node appjs-literal-scan.mjs <wt> <base> [搬入檔,…]
// → 以檔名讀 app.js 的 scripts/tests 檔中，字串／樣板字面值（≥12 字，acorn 斷詞，不受註解引號干擾）
//   出現在本批搬入的檔、base app.js 恰一次、head app.js 0 次者（＝以 app.js 為鍵的錨點／切片會失效的候選）
import fs from 'node:fs'; import { execFileSync } from 'node:child_process'; import { createRequire } from 'node:module';
const acorn = createRequire(process.cwd() + '/package.json')('acorn');
const [wt, base, list = 'player-ranking.js,player-audio.js,player-combat-log.js,player-minimap.js,chat-channels.js'] = process.argv.slice(2);
const D = 'ops/ro-stack/dashboard/', nl = s => s.replaceAll('\r\n', '\n');
const baseApp = nl(execFileSync('git', ['-C', wt, 'show', `${base}:${D}app.js`], { encoding: 'utf8', maxBuffer: 1 << 26 }));
const headApp = nl(fs.readFileSync(`${wt}/${D}app.js`, 'utf8'));
const moved = list.split(',').map(f => nl(fs.readFileSync(`${wt}/${D}${f}`, 'utf8'))).join('\n');
const files = execFileSync('git', ['-C', wt, 'grep', '-lE', String.raw`['"]app\.js['"]|dashboard/app\.js`, '--', 'scripts', 'tests'], { encoding: 'utf8' })
  .trim().split('\n').filter(f => /\.(mjs|js|ts|cjs)$/.test(f));
const once = (t, s) => { const i = t.indexOf(s); return i >= 0 && t.indexOf(s, i + 1) < 0; };
let skipped = 0;
for (const f of files) {
  const t = fs.readFileSync(`${wt}/${f}`, 'utf8'), hits = new Set();
  let toks;
  try { toks = [...acorn.tokenizer(t, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, allowAwaitOutsideFunction: true })]; }
  catch { // .ts 的型別語法：退回到逐行抓單／雙引號字面值
    skipped++;
    toks = [...t.matchAll(/(?<![\w$])'((?:[^'\\\n]|\\.)*)'|(?<![\w$])"((?:[^"\\\n]|\\.)*)"/g)].map(m => ({ type: { label: 'string' }, value: m[1] ?? m[2] }));
  }
  for (const k of toks) {
    if (!['string', 'template'].includes(k.type.label) || typeof k.value !== 'string' || k.value.length < 12) continue;
    const s = nl(k.value);
    if (moved.includes(s) && !headApp.includes(s) && once(baseApp, s)) hits.add(s);
  }
  if (hits.size) console.log(`${f}\t${hits.size}\t${[...hits].slice(0, 4).map(s => JSON.stringify(s).slice(0, 70)).join(' | ')}`);
}
console.log(`scanned ${files.length} (fallback ${skipped})`);
