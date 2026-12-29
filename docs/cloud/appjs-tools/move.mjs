// 用法：node move.mjs <worktree> <spec.tsv> <包 id>
// 把一個 M 包的頂層「宣告」從 app.js 逐字剪到新的 classic 檔（只搬宣告；頂層敘述一律留在 app.js，所以執行順序不變），並改：
//   index.html（新 <script defer fetchpriority="high"> 插在 app.js 正前一行）、scripts/lib/player-page-source.mjs（清單在 app.js 前加檔名）、
//   scripts/dashboard-static-files.json、tests/ops/dashboard-file-inventory.json、.oxlintrc.json（app.js 那組規則放寬也給新檔）。
// 搬的單位＝一個宣告節點＋緊貼在它上面的整行註解；相鄰單位之間只有空行時連同空行整段搬（run）。新檔＝檔頭兩行＋各 run 依原順序。
// 其他登記（classic-script-globals、flow-registry、產生器 --write）由 register.mjs 做。
import fs from 'node:fs';
import { parse, declNames, readSpec, resolvePackage, acorn } from './lib.mjs';
const [wt, specPath, id] = process.argv.slice(2);
const pkg = readSpec(specPath).find(p => p.id === id);
if (!pkg) throw new Error(`no package ${id}`);
const D = `${wt}/ops/ro-stack/dashboard`;
const appPath = `${D}/app.js`;
const src = fs.readFileSync(appPath, 'utf8');
if (src.includes('\r')) throw new Error('app.js has CR');
// 併入模式（M8 → chat-channels.js，DESIGN §2 規則 2）：目標是已存在、只有頂層裸宣告的 classic 檔 → 搬來的宣告接在檔尾；
// 不加 <script>、不動發佈清單／盤點／oxlint（檔本來就載入、已登記）；檔頭前 3 行補一行 PLAYER_PAGE_MARKER 註解，清單照 index.html 順序插入。
const append = fs.existsSync(`${D}/${pkg.file}`);
if (append) {
  const t = fs.readFileSync(`${D}/${pkg.file}`, 'utf8');
  if (t.includes('\r')) throw new Error(`${pkg.file} has CR`);
  const stmts = acorn.parse(t, { ecmaVersion: 'latest', sourceType: 'script' }).body.filter(n => !declNames(n).length);
  if (stmts.length) throw new Error(`${pkg.file} has top-level statements; append only into a bare-declaration file`);
}
const comments = [];
const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', locations: true, onComment: comments });
const { nodes } = resolvePackage(ast, pkg);
const lines = src.split('\n');
const lineStart = []; { let p = 0; for (const l of lines) { lineStart.push(p); p += l.length + 1; } }
// 一行（1 起算）是否只有註解或空白
const commentOnly = ln => {
  const a = lineStart[ln - 1], b = a + lines[ln - 1].length;
  if (!lines[ln - 1].trim()) return false;
  for (let i = a; i < b; i++) if (!/\s/.test(src[i]) && !comments.some(c => c.start <= i && i < c.end)) return false;
  return true;
};
const nodeAtLine = new Map(); // 行 → 佔用該行的頂層節點
for (const n of ast.body) for (let l = n.loc.start.line; l <= n.loc.end.line; l++) nodeAtLine.set(l, n);
const units = nodes.map(n => {
  const s = n.loc.start.line, e = n.loc.end.line;
  if (src.slice(lineStart[s - 1], n.start).trim()) throw new Error(`${declNames(n)}: shares its first line`);
  const tail = src.slice(n.end, lineStart[e - 1] + lines[e - 1].length);
  if (tail.trim() && !commentOnly(e) && !/^\s*\/\/.*$/.test(tail) && !/^\s*\/\*.*\*\/\s*$/.test(tail)) throw new Error(`${declNames(n)}: shares its last line`);
  if ([...nodeAtLine].some(([l, m]) => l >= s && l <= e && m !== n)) throw new Error(`${declNames(n)}: another node on its lines`);
  let a = s;
  while (a > 1 && commentOnly(a - 1) && !nodeAtLine.has(a - 1)) a--;
  return { names: declNames(n), node: n, a, e };
});
// run：相鄰單位之間只有空行就合併
const runs = [];
for (const u of units) {
  const last = runs.at(-1);
  if (last && lines.slice(last.e, u.a - 1).every(l => !l.trim())) { last.e = u.e; last.units.push(u); }
  else runs.push({ a: u.a, e: u.e, units: [u] });
}
const moved = runs.map(r => lines.slice(r.a - 1, r.e).join('\n'));
const header = [
  `// G8L-211 ${pkg.id}: ${pkg.desc}, moved verbatim from app.js (declarations only).`,
  `// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level`,
  `// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.`,
];
const MARKER = 'player-page-source.mjs';
if (append) {
  let t = fs.readFileSync(`${D}/${pkg.file}`, 'utf8');
  const tl = t.split('\n');
  if (!tl.slice(0, 3).join('\n').includes(MARKER)) {
    // 插在開頭註解塊的末行之後，且要落在前 3 行內
    let k = 0; while (k < tl.length && /^\s*\/\//.test(tl[k])) k++;
    if (k > 2) throw new Error(`${pkg.file}: header comment longer than 2 lines, marker would fall outside the first 3`);
    tl.splice(k, 0, `// Listed in scripts/lib/${MARKER}; G8L-211 ${pkg.id} appended app.js declarations (${pkg.desc}) at the end, verbatim.`);
    t = tl.join('\n');
  }
  fs.writeFileSync(`${D}/${pkg.file}`, t + (t.endsWith('\n') ? '' : '\n') + '\n' + moved.join('\n') + '\n');
} else fs.writeFileSync(`${D}/${pkg.file}`, header.join('\n') + '\n' + moved.join('\n') + '\n');
const drop = new Set(runs.flatMap(r => Array.from({ length: r.e - r.a + 1 }, (_, i) => r.a + i)));
fs.writeFileSync(appPath, lines.filter((_, i) => !drop.has(i + 1)).join('\n'));

if (append) {
  // 測試讀取清單：照 index.html 的 classic <script src> 順序插入（同 scripts/test-g211-player-page-source.mjs 的判定）
  const html = fs.readFileSync(`${D}/index.html`, 'utf8');
  const classic = [...html.matchAll(/<script\b([^>]*)>/g)].map(m => m[1]).filter(a => !/\btype\s*=\s*["']?(module|importmap)/.test(a))
    .map(a => a.match(/\bsrc\s*=\s*["']\/?([^"'?#]+)/)?.[1]).filter(Boolean);
  if (!classic.includes(pkg.file)) throw new Error(`${pkg.file} is not a classic script of index.html`);
  // DESIGN §2 規則 6：原屬 app.js 的位元組維持高優先 → 併入檔的 <script> 補 fetchpriority="high"（載入順序與 defer 不變）
  const plain = `<script src="/${pkg.file}" defer></script>`;
  if (html.includes(plain)) {
    if (html.split(plain).length !== 2) throw new Error(`${pkg.file} script tag not found once`);
    fs.writeFileSync(`${D}/index.html`, html.replace(plain, `<script src="/${pkg.file}" defer fetchpriority="high"></script>`));
  } else if (!html.includes(`<script src="/${pkg.file}" defer fetchpriority="high"></script>`)) throw new Error(`${pkg.file} script tag shape`);
  const listPath = `${wt}/scripts/lib/player-page-source.mjs`;
  let list = fs.readFileSync(listPath, 'utf8');
  const re = /export const PLAYER_PAGE_FILES = Object\.freeze\(\[([^\]]*)\]\);/;
  const cur = JSON.parse('[' + list.match(re)[1].replace(/'/g, '"') + ']');
  if (!cur.includes(pkg.file)) {
    const next = [...cur, pkg.file].sort((x, y) => classic.indexOf(x) - classic.indexOf(y));
    list = list.replace(re, `export const PLAYER_PAGE_FILES = Object.freeze([${next.map(x => `'${x}'`).join(', ')}]);`);
    fs.writeFileSync(listPath, list);
  }
  console.log(`${pkg.id} ${pkg.file} (appended): ${units.length} declarations (${units.reduce((s, u) => s + u.names.length, 0)} names), ${runs.length} runs, ${drop.size} lines moved`);
  process.exit(0);
}

// index.html：新檔插在 app.js 那個 <script 的正前一行，帶和 app.js 一樣的 defer fetchpriority="high"
const htmlPath = `${D}/index.html`;
let html = fs.readFileSync(htmlPath, 'utf8');
const appTag = '    <script\n      src="/app.js"\n      defer\n      fetchpriority="high"\n    ></script>\n';
if (html.split(appTag).length !== 2) throw new Error('index.html app.js tag not found once');
html = html.replace(appTag, `    <script src="/${pkg.file}" defer fetchpriority="high"></script>\n` + appTag);
fs.writeFileSync(htmlPath, html);

// 測試讀取清單：app.js 前加檔名
const listPath = `${wt}/scripts/lib/player-page-source.mjs`;
let list = fs.readFileSync(listPath, 'utf8');
list = list.replace(/(export const PLAYER_PAGE_FILES = Object\.freeze\(\[)([^\]]*)'app\.js'\]\);/, (m, a, b) => `${a}${b}'${pkg.file}', 'app.js']);`);
if (!list.includes(`'${pkg.file}', 'app.js']`)) throw new Error('PLAYER_PAGE_FILES not updated');
fs.writeFileSync(listPath, list);

// 發佈清單（產生器 --write 由 register.mjs 跑）
const staticPath = `${wt}/scripts/dashboard-static-files.json`;
const st = JSON.parse(fs.readFileSync(staticPath, 'utf8'));
// 清單不是全域排序：插在同一層（無斜線）中比它小的最大那一筆後面
const after = st.files.filter(f => !f.includes('/') && f < pkg.file).sort().at(-1);
st.files.splice(st.files.indexOf(after) + 1, 0, pkg.file);
fs.writeFileSync(staticPath, JSON.stringify(st, null, 2) + '\n');

// 檔案盤點（也不是全域排序）：同格式一筆，插在同一層比它小的最大那一筆後面
const invPath = `${wt}/tests/ops/dashboard-file-inventory.json`;
let inv = fs.readFileSync(invPath, 'utf8');
const prev = JSON.parse(inv).map(x => x.path).filter(f => !f.includes('/') && f < pkg.file).sort().at(-1);
const block = name => `  {\n    "path": "${name}",\n    "kind": "前端需要"\n  },\n`;
const at = inv.indexOf(block(prev));
if (at < 0) throw new Error('inventory anchor');
inv = inv.slice(0, at + block(prev).length) + block(pkg.file) + inv.slice(at + block(prev).length);
JSON.parse(inv);
fs.writeFileSync(invPath, inv);

// .oxlintrc.json：app.js 那組規則放寬（no-unused-vars 等）也套到新檔（搬過去的是同一段文字）
const oxPath = `${wt}/.oxlintrc.json`;
let ox = fs.readFileSync(oxPath, 'utf8');
const ruleBlock = /(\{\n      "files": \[\n)((?:        "ops\/ro-stack\/dashboard\/[^"]+",\n)*)(        "ops\/ro-stack\/dashboard\/app\.js"\n      \],\n      "rules": \{\n        "no-dupe-keys": "off",)/;
if (!ruleBlock.test(ox)) throw new Error('.oxlintrc app.js rules block');
ox = ox.replace(ruleBlock, (m, a, b, c) => `${a}${b}        "ops/ro-stack/dashboard/${pkg.file}",\n${c}`);
fs.writeFileSync(oxPath, ox);

console.log(`${pkg.id} ${pkg.file}: ${units.length} declarations (${units.reduce((s, u) => s + u.names.length, 0)} names), ${runs.length} runs, ${drop.size} lines moved`);
