// 用法：node register.mjs <worktree>   （move.mjs 之後跑；可重複跑，結果相同）
// 1 發佈清單：scripts/generate-dashboard-static-files.mjs --write
// 2 classic-script-globals：以 oxlint 自己的 no-undef 找出 PLAYER_PAGE_FILES 各檔讀到、卻宣告在別檔的名稱，逐一登記
//   （definedIn＝實際宣告它的檔；mode＝該檔有指定／++-- 它就 writable，否則 readonly），既有列的 definedIn 若已搬走就改成新檔；
//   tests/ops/classic-script-globals.test.ts 的 app.js 名單同步（規格與舊測試衝突直接遷移：只改名單，斷言數不變）；
//   再跑 scripts/sync-classic-script-globals.mjs --write。
// 3 flow-registry：check-flow-registry --json 的 STALE（app.js）＋UNREGISTERED（新檔）同 kind/key 成對時，把那一列的 file 改成新檔；
//   次數拆在兩檔時拆成兩列（同 flow）。其他問題原樣印出，不自動處理。
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { acorn, declNames } from './lib.mjs';
const wt = process.argv[2];
const node = (args) => execFileSync(process.execPath, args, { cwd: wt, encoding: 'utf8', maxBuffer: 64 << 20 });
const DIR = 'ops/ro-stack/dashboard/';
const { PLAYER_PAGE_FILES } = await import(pathToFileURL(`${wt}/scripts/lib/player-page-source.mjs`).href + `?t=${Date.now()}`);

console.log(node(['scripts/generate-dashboard-static-files.mjs', '--write']).trim());

// ---- 2 classic-script-globals
const declaredIn = new Map(); // name -> file
for (const f of PLAYER_PAGE_FILES) {
  const ast = acorn.parse(fs.readFileSync(`${wt}/${DIR}${f}`, 'utf8'), { ecmaVersion: 'latest', sourceType: 'script' });
  for (const n of ast.body) for (const x of declNames(n)) declaredIn.set(x, f);
}
const regPath = `${wt}/scripts/classic-script-globals.json`;
// 檔案格式＝下面 render 的輸出（對 main 逐字相同，已驗）；一律讀成物件改、再整檔寫回
const render = j => '{\n  "comment": ' + JSON.stringify(j.comment) + ',\n  "entries": [\n' + j.entries.map(e => '    {\n      "name": ' + JSON.stringify(e.name) +
  ',\n      "files": [' + e.files.map(x => JSON.stringify(x)).join(', ') + '],\n      "mode": ' + JSON.stringify(e.mode) + ',\n      "definedIn": ' + JSON.stringify(e.definedIn) + '\n    }').join(',\n') + '\n  ]\n}\n';
const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
const save = () => { fs.writeFileSync(regPath, render(reg)); node(['scripts/sync-classic-script-globals.mjs', '--write']); };
// 既有列：definedIn 是頁面檔、但名稱已搬到另一個頁面檔 → 只改 definedIn
for (const e of reg.entries) {
  const f = e.definedIn.slice(DIR.length);
  if (e.definedIn.startsWith(DIR) && PLAYER_PAGE_FILES.includes(f) && declaredIn.has(e.name) && declaredIn.get(e.name) !== f) {
    e.definedIn = DIR + declaredIn.get(e.name);
    console.log(`classic-globals: ${e.name} definedIn -> ${e.definedIn}`);
  }
}
save();
const lint = () => {
  let out;
  try { out = execFileSync('npx', ['oxlint', '-c', '.oxlintrc.json', '-A', 'no-var', '-A', 'prefer-const', '-f', 'json', ...PLAYER_PAGE_FILES.map(f => DIR + f)], { cwd: wt, encoding: 'utf8', shell: true, maxBuffer: 64 << 20 }); }
  catch (e) { out = e.stdout; }
  return JSON.parse(out).diagnostics;
};
// 第一輪：no-undef 的 (檔, 名) 先登 readonly；一個 (名, 檔) 一列
let added = 0;
for (const d of lint()) {
  const m = d.message.match(/^'(.+)' is not defined\.$/);
  if (!m) { console.log(`lint (not handled): ${d.filename}:${d.labels[0]?.span.line} ${d.message}`); continue; }
  const name = m[1], file = d.filename;
  if (!declaredIn.has(name)) { console.log(`lint: ${file} reads ${name}, not declared by any page file (not handled)`); continue; }
  if (reg.entries.some(e => e.name === name && e.files.includes(file))) continue;
  reg.entries.push({ name, files: [file], mode: 'readonly', definedIn: DIR + declaredIn.get(name) }); added++;
}
save();
// 第二輪：oxlint 說「Read-only global 'X' should not be modified」→ 只改「files 恰為該檔」那一列成 writable
let flipped = 0;
for (const d of lint()) {
  const m = d.message.match(/^Read-only global '(.+)' should not be modified\.$/); if (!m) continue;
  const e = reg.entries.find(e => e.name === m[1] && e.files.length === 1 && e.files[0] === d.filename);
  if (e && e.mode === 'readonly') { e.mode = 'writable'; flipped++; }
}
save();
console.log(`classic-globals: +${added} rows, ${flipped} writable`);
const left = lint();
if (left.length) console.log(`LINT LEFT ${left.length}: ${left.slice(0, 5).map(d => `${d.filename}:${d.labels[0]?.span.line} ${d.message}`).join(' | ')}`);

// app.js 名單（tests/ops/classic-script-globals.test.ts consumers[0]）＝registry 給 app.js 的實際名單；既有順序保留，新名接在後面
const testPath = `${wt}/tests/ops/classic-script-globals.test.ts`;
let testText = fs.readFileSync(testPath, 'utf8');
const finalReg = JSON.parse(fs.readFileSync(regPath, 'utf8')).entries.filter(e => e.files.includes(`${DIR}app.js`));
const blockRe = /(    file: 'app\.js',\n    readonly: \[)([^\]]*)(\],\n    writable: \[)([^\]]*)(\],)/;
const m = testText.match(blockRe);
if (!m) throw new Error('test consumers app.js block');
const names = s => [...s.matchAll(/'([^']+)'/g)].map(x => x[1]);
// 既有文字原樣保留，只在尾端追加新名（每行 ≤ 100 字、續行縮排 6）；名單若需刪名就停下（不在本工具範圍）
const append = (raw, mode) => {
  const old = names(raw), want = finalReg.filter(e => e.mode === mode).map(e => e.name);
  const gone = old.filter(x => !want.includes(x));
  if (gone.length) throw new Error(`app.js ${mode} would lose ${gone.join(',')}`);
  const add = want.filter(x => !old.includes(x)).map(x => `'${x}'`);
  if (!add.length) return { raw, n: old.length };
  const lines = []; let cur = '';
  for (const item of add) { const next = cur ? `${cur}, ${item}` : item; if (6 + next.length + 1 > 100 && cur) { lines.push(cur + ','); cur = item; } else cur = next; }
  lines.push(cur);
  const nl = '\n      ';
  return { raw: (raw.trim() ? `${raw},${nl}` : '') + lines.join(nl), n: old.length + add.length };
};
const ro = append(m[2], 'readonly'), rw = append(m[4], 'writable');
testText = testText.replace(blockRe, (_, a, b, c, d, e) => `${a}${ro.raw}${c}${rw.raw}${e}`);
fs.writeFileSync(testPath, testText);
console.log(`classic-globals test: app.js readonly ${ro.n}, writable ${rw.n}`);

// ---- 3 flow-registry：頁面檔（PLAYER_PAGE_FILES）之間，同 kind＋key 的登記次數依實際次數（--print-inventory）重分配：
//   次數＝0 的檔刪列、>0 的檔沿用該檔原列或複製同組第一列（同 flow／note）改 file；n 為 1 時省略（同 registry 慣例）。
//   只處理「頁面檔合計登記次數＝合計實際次數」的組（純搬家）；其他問題原樣印出。
const regFile = `${wt}/docs/g211/flow-registry.json`;
const flowLines = fs.readFileSync(regFile, 'utf8').split('\n');
const pageFiles = new Set(PLAYER_PAGE_FILES.map(f => DIR + f));
const inv = new Map();
for (const l of node(['scripts/check-flow-registry.mjs', '--print-inventory']).split('\n')) {
  const [kind, file, ...k] = l.split('\t'); if (!pageFiles.has(file)) continue;
  const key = `${kind}\0${k.join('\t')}`; const m = inv.get(key) ?? new Map(); m.set(file, (m.get(file) ?? 0) + 1); inv.set(key, m);
}
const groups = new Map(); // kind\0key -> [{i, row}]
flowLines.forEach((l, i) => {
  if (!/^  \{"kind":/.test(l)) return;
  const row = JSON.parse(l.trim().replace(/,$/, ''));
  if (!pageFiles.has(row.file)) return;
  const key = `${row.kind}\0${row.key}`; (groups.get(key) ?? groups.set(key, []).get(key)).push({ i, row });
});
const edits = new Map(); // line index -> replacement lines（[] = 刪）
let moved = 0;
for (const [key, rows] of groups) {
  const actual = inv.get(key) ?? new Map();
  const regSum = rows.reduce((s, r) => s + (r.row.n ?? 1), 0), actSum = [...actual.values()].reduce((s, n) => s + n, 0);
  const same = rows.every(r => actual.get(r.row.file) === (r.row.n ?? 1)) && rows.length === actual.size;
  if (same) continue;
  if (regSum !== actSum || new Set(rows.map(r => r.row.file)).size !== rows.length) { console.log(`flow: not a pure move, left as is: ${key.replace('\0', ' ')}`); continue; }
  const comma = l => l.endsWith(',') ? ',' : '';
  const byFile = new Map(rows.map(r => [r.row.file, r]));
  const out = new Map(rows.map(r => [r.i, []]));
  for (const [file, n] of actual) {
    const base = byFile.get(file) ?? rows[0];
    const row = { ...base.row, file }; if (n === 1) delete row.n; else row.n = n;
    // 保持欄位順序：kind,file,key,n,flow,…
    const ordered = Object.fromEntries(Object.entries({ kind: row.kind, file: row.file, key: row.key, n: row.n, ...row }).filter(([, v]) => v !== undefined));
    out.get(base.i).push(`  ${JSON.stringify(ordered)}`);
  }
  for (const [i, ls] of out) edits.set(i, ls);
  moved++;
}
// 寫回：每個被改的原列換成 0..n 列；逗號照 JSON 陣列規則重排（只在 entries 陣列內）
const outLines = [];
flowLines.forEach((l, i) => { if (edits.has(i)) outLines.push(...edits.get(i).map(x => ({ x, entry: true }))); else outLines.push({ x: l, entry: /^  \{"kind":/.test(l) }); });
for (let k = 0; k < outLines.length; k++) if (outLines[k].entry) {
  const nextEntry = outLines[k + 1]?.entry;
  outLines[k].x = outLines[k].x.replace(/,$/, '') + (nextEntry ? ',' : '');
}
const newText = outLines.map(o => o.x).join('\n');
JSON.parse(newText);
fs.writeFileSync(regFile, newText);
console.log(`flow-registry: ${moved} groups redistributed`);
let flow;
try { flow = node(['scripts/check-flow-registry.mjs']); } catch (e) { flow = (e.stdout ?? '') + (e.stderr ?? ''); }
console.log(flow.trim().split('\n').filter(l => !l.startsWith('WARN')).join('\n'));
