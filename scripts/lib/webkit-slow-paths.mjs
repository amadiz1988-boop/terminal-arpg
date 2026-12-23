// G8L-211 g211-fps-main（12/24）：找「每格做一次就讓 iPhone Safari 的引擎（WebKit／JavaScriptCore）退回慢路」的寫法。Chrome 沒有這些慢路，在電腦上量時間量不到，所以數位置、數次數。
// 起因：舞台每格在 globalThis 上加 requestIdleCallback 又刪掉，整個舞台在 WebKit 27.2 慢 4～5 倍，以前一直以為是手機慢（gen-odin-rbl-bundle.mjs idleClean）。
// 規則照實測（WebKit 27.2，每輪做一次、旁邊同時跑三種常見工作）：
//   全域物件加名字再刪掉：那一下自己 0.15 毫秒，讀 Math 的算式慢 4～15 倍｜全域物件重新定義 getter：算式慢 300 倍｜gl 加方法再刪掉：讀 gl.任何東西 慢 100 倍以上
//   原型加名字再刪掉：讀物件慢 19 倍｜實體加名字再刪掉、換原型：讀同類物件慢 14～16 倍｜new Function：一次 0.05 毫秒
//   沒事的：只改值、一直加新名字不刪、換掉已經有的方法、document 上加了又刪、直接 eval、換掉 Math.random
import ts from 'typescript';
import { lineAt, parseScript } from '../flow-ast.mjs';

const unwrap = n => { while (n && ts.isParenthesizedExpression(n)) n = n.expression; return n; };
const nameOf = n => (ts.isIdentifier(n) ? n.text : ts.isPropertyAccessExpression(n) ? n.name.text : null);
// 大家每格都在讀的東西：全域物件、原型、WebGL 環境。own：這個檔自己宣告過的名字（const self = this 不是全域）
function shared(node, own) {
  const n = unwrap(node), name = n && nameOf(n); if (!name) return null;
  if (ts.isIdentifier(n) && /^(globalThis|window|self)$/.test(name) && !own.has(name)) return '全域物件';
  return name === 'prototype' || name === '__proto__' ? '原型' : /^_?gl$/.test(name) ? 'gl' : null;
}

// 一份程式 → [{ what, line, key, at, end }]。模組最外層只跑一次，不算。every：連「刪掉隨便一個物件上的名字」也列（數每格次數時用；靜態看不出那個物件熱不熱）
export function slowSites(code, file = 'x.js', { every = false } = {}) {
  if (!/\bdelete\b|definePropert|setPrototypeOf|__proto__|\beval\b|\bFunction\b|\bwith\b/.test(code)) return []; // 多數檔案不用解析
  const sf = parseScript(code, file), out = [], own = new Set();
  const names = n => { if ((ts.isVariableDeclaration(n) || ts.isParameter(n)) && ts.isIdentifier(n.name)) own.add(n.name.text); ts.forEachChild(n, names); }; names(sf);
  const say = (n, what) => out.push({ what, at: n.getStart(sf), end: n.getEnd(), line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, key: lineAt(code, n.getStart(sf)) });
  const look = n => {
    if (ts.isDeleteExpression(n)) { const k = shared(unwrap(n.expression).expression ?? n, own); if (k) say(n, `刪掉${k}上的名字`); else if (every) say(n, '刪掉物件上的名字'); }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && nameOf(unwrap(n.left)) === '__proto__') say(n, '換掉物件的原型');
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const f = unwrap(n.expression), name = nameOf(f), owner = ts.isPropertyAccessExpression(f) ? nameOf(unwrap(f.expression)) : null, k = n.arguments?.[0] && shared(n.arguments[0], own);
      if (/^(Object|Reflect)$/.test(owner)) { if (name === 'setPrototypeOf') say(n, '換掉物件的原型'); else if (k && name?.startsWith('definePropert')) say(n, `重新定義${k}上的名字`); else if (k && name === 'deleteProperty') say(n, `刪掉${k}上的名字`); }
      if (owner === null && name === 'Function') say(n, '現場編譯函式'); if (ts.isCallExpression(n) && owner === null && name === 'eval') say(n, '直接 eval');
    }
    if (ts.isWithStatement(n)) say(n, 'with');
  };
  const walk = (n, inside) => { if (inside) look(n); ts.forEachChild(n, c => walk(c, inside || ts.isFunctionLike(n))); };
  walk(sf, false); return out;
}

// 送給頁面的那一份：每個位置跑到就 globalThis.__slow[編號]++（頁面先放好 __slow = new Uint32Array(個數)）。跑 N 格，次數除以 N 就是每格幾次，上限 0。first：這個檔的編號從幾開始
export function countSlow(code, file = 'x.js', first = 0) {
  const sites = slowSites(code, file, { every: true }).map((s, i) => ({ ...s, file, id: first + i })), edits = [];
  for (const s of sites) { const mark = `globalThis.__slow[${s.id}]++`; if (s.what === 'with') edits.push([s.at, `${mark};`]); else edits.push([s.at, `(${mark},`], [s.end, ')']); }
  let out = '', from = 0; for (const [at, text] of edits.map((e, i) => [...e, i]).sort((a, b) => a[0] - b[0] || a[2] - b[2])) { out += code.slice(from, at) + text; from = at; } // 同一個位置照外層先開、內層先關的順序（外層先記）
  return { code: out + code.slice(from), sites };
}
