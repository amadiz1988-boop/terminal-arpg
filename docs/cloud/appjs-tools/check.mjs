// 用法：node check.mjs <worktree> <base ref（例 63f3b0a8a）或 dir:<base 頁面檔資料夾>> [verbatim 表輸出路徑]
// DESIGN §4 共同驗收 1、2＋規則 3，一次做完（對 base 的 app.js 與 head 的 PLAYER_PAGE_FILES 全部檔）：
//  1 逐字：base app.js 每個頂層節點的原文（sha256）在 head 恰出現一次；新檔每個節點都來自 base；行的多重集合 base＝head 全部檔（扣新檔檔頭）。
//  2 宣告集合相同；頂層「敘述」只在 app.js、相對順序與 base 相同；每個檔內宣告的相對順序與 base 相同。
//  3 TDZ：新檔的 const/let 初始化式在載入當下會求值的名稱（遞移展開載入當下呼叫到的頁內函式本體），其宣告所在檔不得比自己晚載入。
//    另列出這些初始化式載入當下讀到的「頁外」名稱（全域、內建），供人工確認沒有被 app.js 較早的敘述改過。
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parse, declNames, isDecl } from './lib.mjs';
const [wt, baseRef, outTable] = process.argv.slice(2);
const D = `${wt}/ops/ro-stack/dashboard`;
const { PLAYER_PAGE_FILES, PLAYER_PAGE_MARKER } = await import(pathToFileURL(`${wt}/scripts/lib/player-page-source.mjs`).href);
const files = [...PLAYER_PAGE_FILES];
const HEADER_LINES = 3;
// base＝head 清單裡、base 版本上已存在的頁面檔（M5 起 base 已有 M1～M4 的檔；M8 併入既有 chat-channels.js）。
// baseRef 可給 git ref，或 dir:<資料夾>（自我檢查用：資料夾內放 base 的頁面檔）
const baseRead = f => {
  if (baseRef.startsWith('dir:')) { const p = `${baseRef.slice(4)}/${f}`; return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null; }
  try { return execFileSync('git', ['-C', wt, 'show', `${baseRef}:ops/ro-stack/dashboard/${f}`], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
};
const baseFiles = files.map(f => ({ f, src: baseRead(f) })).filter(b => b.src !== null).map(b => ({ ...b, ast: parse(b.src) }));
if (!baseFiles.some(b => b.f === 'app.js')) throw new Error('base app.js not found');
const sha = s => createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);
const text = (src, n) => src.slice(n.start, n.end);
const baseUnits = baseFiles.flatMap(b => b.ast.body.map(n => ({ f: b.f, src: b.src, n, t: text(b.src, n) }))); // 依清單順序串接
const head = files.map((f, i) => { const src = fs.readFileSync(`${D}/${f}`, 'utf8'); return { f, i, src, ast: parse(src) }; });
const problems = [];
const NL = String.fromCharCode(10);
const lineOf = (src, n) => src.slice(0, n.start).split(NL).length;

// 1 逐字
const baseTexts = baseUnits.map(u => u.t);
const headUnits = head.flatMap(h => h.ast.body.map(n => ({ h, n, t: text(h.src, n) })));
const count = (arr) => arr.reduce((m, t) => m.set(t, (m.get(t) ?? 0) + 1), new Map());
const bc = count(baseTexts), hc = count(headUnits.map(u => u.t));
for (const [t, c] of bc) if (hc.get(t) !== c) problems.push(`VERBATIM base node x${c} found x${hc.get(t) ?? 0} in head: ${t.slice(0, 80)}`);
for (const [t, c] of hc) if (!bc.has(t)) problems.push(`VERBATIM head node not in base: ${t.slice(0, 80)}`);
const baseLines = count(baseFiles.flatMap(b => b.src.split(NL)));
// 扣掉的檔頭：新檔前 3 行；既有檔（例 M8 的 chat-channels.js）前 3 行裡新加的 PLAYER_PAGE_MARKER 註解行
const headerSkip = h => {
  const b = baseFiles.find(x => x.f === h.f), l = h.src.split(NL);
  if (!b) return l.slice(HEADER_LINES);
  if (b.src.split(NL, HEADER_LINES).join(NL).includes(PLAYER_PAGE_MARKER)) return l;
  return l.filter((x, i) => !(i < HEADER_LINES && /^\s*\/\//.test(x) && x.includes(PLAYER_PAGE_MARKER)));
};
const headLines = count(head.flatMap(headerSkip));
// 新檔尾端換行會多一個空字串；比對時忽略空行數量差（空行不是程式）
for (const [l, c] of baseLines) if (l.trim() && headLines.get(l) !== c) problems.push(`LINES base line x${c} head x${headLines.get(l) ?? 0}: ${l.slice(0, 80)}`);
for (const [l, c] of headLines) if (l.trim() && !baseLines.has(l)) problems.push(`LINES head line not in base: ${l.slice(0, 80)}`);

// 2 宣告集合、敘述順序、檔內宣告順序
const baseNames = baseUnits.flatMap(u => declNames(u.n)).sort();
const headNames = head.flatMap(h => h.ast.body.flatMap(declNames)).sort();
if (baseNames.join() !== headNames.join()) problems.push(`DECLS differ: base ${baseNames.length} head ${headNames.length}`);
const dup = headNames.filter((x, i) => headNames[i - 1] === x);
if (dup.length) problems.push(`DECLS duplicated: ${dup.join(',')}`);
const baseStmts = baseUnits.filter(u => !isDecl(u.n)).map(u => u.t);
for (const h of head) {
  const stmts = h.ast.body.filter(n => !isDecl(n)).map(n => text(h.src, n));
  // 敘述留在原檔：每個檔的頂層敘述要和 base 的同一檔完全相同（base 就有敘述的頁面檔，例 gear-bag.js，不算新搬）
  const was = baseUnits.filter(u => u.f === h.f && !isDecl(u.n)).map(u => u.t);
  if (stmts.join('\0') !== was.join('\0')) problems.push(`STATEMENT differs in ${h.f}: base ${was.length} head ${stmts.length}`);
  const mine = new Set(h.ast.body.filter(isDecl).map(n => text(h.src, n)));
  const want = baseUnits.filter(u => isDecl(u.n) && mine.has(u.t)).map(u => u.t);
  if (want.join('\0') !== h.ast.body.filter(isDecl).map(n => text(h.src, n)).join('\0')) problems.push(`ORDER of declarations in ${h.f} differs from base`);
}

// 3 TDZ（遞移）
const owner = new Map(), fnBody = new Map();
for (const h of head) for (const n of h.ast.body) {
  for (const x of declNames(n)) owner.set(x, h.i);
  if (n.type === 'FunctionDeclaration') fnBody.set(n.id.name, n.body);
  if (n.type === 'VariableDeclaration') for (const d of n.declarations)
    if (d.id.type === 'Identifier' && /^(Arrow)?FunctionExpression$/.test(d.init?.type ?? '')) fnBody.set(d.id.name, d.init.body);
}
function ids(node, out, { lazy }) { // lazy=false：跳過巢狀函式本體（載入當下不執行）
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const x of node) ids(x, out, { lazy }); return out; }
  if (!lazy && /^(FunctionExpression|ArrowFunctionExpression|FunctionDeclaration)$/.test(node.type)) return out;
  if (node.type === 'Identifier') { out.add(node.name); return out; }
  for (const [k, v] of Object.entries(node)) {
    if (k === 'loc' || k === 'start' || k === 'end') continue;
    if (node.type === 'MemberExpression' && k === 'property' && !node.computed) continue;
    if ((node.type === 'Property' || node.type === 'MethodDefinition' || node.type === 'PropertyDefinition') && k === 'key' && !node.computed) continue;
    ids(v, out, { lazy });
  }
  return out;
}
const tdz = [], outside = new Map(), inPage = new Set(); // inPage：載入當下讀到的頁內非函式名稱（人工看：有沒有被 app.js 較早的敘述改過）
for (const h of head) if (h.f !== 'app.js') for (const n of h.ast.body) if (n.type === 'VariableDeclaration') for (const d of n.declarations) {
  const seen = new Set(), queue = [...ids(d.init, new Set(), { lazy: false })];
  while (queue.length) {
    const x = queue.shift(); if (seen.has(x)) continue; seen.add(x);
    if (!owner.has(x)) { if (!outside.has(x)) outside.set(x, new Set()); outside.get(x).add(`${h.f}:${d.id.name}`); continue; }
    if (x !== d.id.name && !fnBody.has(x)) inPage.add(`${d.id.name}->${x}`);
    if (owner.get(x) > h.i) tdz.push(`${h.f}:${d.id.name} -> ${x} (${files[owner.get(x)]})`);
    // 頁內函式被載入當下呼叫（保守：只要名稱出現就展開它整個本體，含巢狀）
    if (fnBody.has(x)) for (const y of ids(fnBody.get(x), new Set(), { lazy: true })) queue.push(y);
  }
}
for (const t of tdz) problems.push(`TDZ ${t}`);
// 載入當下讀到頁外名稱：只放行不帶時間、環境或副作用的內建；其他（performance、Date、document、localStorage、Math.random…）
// 會因為比原位置早執行而可能拿到不同的值 → 該宣告要留在 app.js（spec 的 keep 欄）
const PURE = new Set(['Object', 'Array', 'Set', 'Map', 'WeakMap', 'WeakSet', 'Number', 'String', 'Boolean', 'Symbol', 'JSON', 'RegExp', 'Infinity', 'NaN', 'undefined']);
for (const [x, where] of outside) if (!PURE.has(x)) problems.push(`LOAD-TIME ${x} read by ${[...where].join(' ')} (keep it in app.js)`);

// 輸出逐字表
const rows = [];
for (const h of head) if (h.f !== 'app.js') for (const n of h.ast.body) {
  const t = text(h.src, n), b = baseUnits.find(u => u.t === t);
  if (b && b.f === h.f) continue; // 沒動的宣告（base 就在這個檔）不算搬移
  rows.push(`| ${declNames(n).join(', ')} | ${b ? `${b.f}:${lineOf(b.src, b.n)}` : '?'} | ${h.f}:${lineOf(h.src, n)} | ${sha(t)} | ${b ? sha(b.t) : '-'} | ${b ? '相同' : 'DIFF'} |`);
}
if (outTable) fs.writeFileSync(outTable, `| 宣告 | base 位置 | head 位置 | head sha256/16 | base sha256/16 | 結果 |\n|---|---|---|---|---|---|\n${rows.join('\n')}\n`);
console.log(`files ${files.join(' ')}`);
console.log(`base files ${baseFiles.map(b => b.f).join(' ')}`);
console.log(`base nodes ${baseUnits.length} (decl names ${baseNames.length}, statements ${baseStmts.length}); head nodes ${headUnits.length}; moved declaration nodes ${rows.length}`);
console.log(`load-time names read by moved initializers that are not declared on the page: ${[...outside].map(([x, w]) => `${x}[${[...w].slice(0, 3).join(' ')}${w.size > 3 ? ' …' : ''}]`).join(' ') || '-'}`);
console.log(`load-time reads of page values by moved initializers: ${[...inPage].join(' ') || '-'}`);
for (const p of problems) console.log(p);
console.log(problems.length ? `CHECK FAIL ${problems.length}` : `CHECK PASS verbatim=${rows.length} tdz=0`);
process.exit(problems.length ? 1 : 0);
