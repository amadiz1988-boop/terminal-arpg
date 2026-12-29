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

// 每格做就會拖慢手機的另外幾種（docs/PERF_RULES.md；登記同一張表 check-webkit-slow-paths.mjs ONCE）：
//   問顯示晶片：主程式停下來等它把手上的事做完才有答案（WebKit 每問一次就等 GPU 程序回話）。getParameter 問「現在綁著誰」（…_BINDING、CURRENT_PROGRAM）與固定的上限（MAX_…）瀏覽器自己記得，不列
//   拿畫布上傳：畫布的像素要先搬出來再傳進貼圖。只寫了來源、看不出是不是畫布的（函式參數、this）也列；確定是 Image、ImageBitmap、ImageData 的不列
//   解圖：toDataURL、getImageData 把整張畫布的像素讀回主程式
// 只看得到寫出名字的：gl[變數]() 看不出來。模組最外層只跑一次，不算。→ [{ what, line, key }]
const ASKS = /^(readPixels|getError|checkFramebufferStatus|isTexture|isFramebuffer|isRenderbuffer|getTexParameter|fenceSync|getQueryParameter|isEnabled)$/;
const STATE = /^(BLEND(_.+)?|DEPTH_(TEST|FUNC|WRITEMASK|RANGE|CLEAR_VALUE)|COLOR_(WRITEMASK|CLEAR_VALUE)|STENCIL_.+|SCISSOR_(BOX|TEST)|CULL_FACE(_MODE)?|VIEWPORT|ACTIVE_TEXTURE)$/;
const STATE_NUMBERS = new Set([0x0ba2, 0x84e0, 0x0c10, 0x0c11, 0x0c22, 0x0c23, 0x0b70, 0x0b71, 0x0b72, 0x0b73, 0x0b74, 0x0be2, 0x8005, 0x8009, 0x883d, 0x80c8, 0x80c9, 0x80ca, 0x80cb, 0x0b44, 0x0b45, 0x0b90, 0x0b91, 0x0b98]);
const QUICK = /readPixels|getError|checkFramebufferStatus|isTexture|isFramebuffer|isRenderbuffer|getTexParameter|fenceSync|getQueryParameter|isEnabled|getParameter|tex(Sub)?Image[23]D|toDataURL|getImageData/;
export function costSites(code, file = 'x.js') {
  if (!QUICK.test(code)) return [];
  const sf = parseScript(code, file), out = [], made = new Map(); // 名字 → 這個檔裡給過它的值
  const say = (n, what) => { const at = n.getStart(sf); out.push({ what, line: sf.getLineAndCharacterOfPosition(at).line + 1, key: lineAt(code, at) }); };
  const gave = (name, value) => { if (ts.isIdentifier(name) && value) made.set(name.text, [...(made.get(name.text) ?? []), value.getText(sf)]); };
  const names = n => { if (ts.isVariableDeclaration(n)) gave(n.name, n.initializer); if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) gave(n.left, n.right); ts.forEachChild(n, names); }; names(sf);
  const values = n => (ts.isIdentifier(n) ? made.get(n.text) ?? [] : [n.getText(sf)]);
  const picture = n => { const v = values(n); return v.length > 0 && v.every(t => /^(await\s+)?(new\s+(window\.|globalThis\.)?Image(Data)?\b|(window\.|globalThis\.)?createImageBitmap\()/.test(t)); };
  const canvas = n => /canvas/i.test(n.getText(sf)) || values(n).some(t => /createElement\(\s*['"]canvas['"]|OffscreenCanvas|[cC]anvas\(/.test(t));
  const member = n => (ts.isPropertyAccessExpression(n) ? n.name.text : ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) ? n.argumentExpression.text : null);
  const label = name => (ASKS.test(name) ? `問顯示晶片 ${name}` : name === 'toDataURL' || name === 'getImageData' ? `解圖 ${name}` : null);
  const call = n => {
    const f = unwrap(n.expression), name = member(f), args = n.arguments, first = args[0] && unwrap(args[0]), spread = args.some(ts.isSpreadElement);
    if (!name) return;
    if (/^(bind|call|apply)$/.test(name)) { const of = member(unwrap(f.expression)), what = of && label(of); if (what) say(n, what); return; } // gl.readPixels.call(gl, …)
    if (name === 'getParameter' && first) { const k = member(first); if (ts.isNumericLiteral(first) ? STATE_NUMBERS.has(Number(first.text)) : k ? STATE.test(k) : true) say(n, '問顯示晶片 getParameter 的狀態'); return; } // 變數：看不出問什麼，也列
    if (/^tex(Sub)?Image[23]D$/.test(name) && args.length) {
      const source = unwrap(args.at(-1)), short = { texImage2D: 6, texSubImage2D: 7 }[name]; // 只有來源、沒有寬高的那一種
      if (args.length === short ? !spread && !picture(source) : canvas(source) && !picture(source)) say(n, '拿畫布上傳貼圖'); return;
    }
    if (name === 'isEnabled' && first && ts.isStringLiteralLike(first)) return; // 別人的 isEnabled('名字')
    if (name === 'getImageData' && args.length < 4 && !spread) return; // 別人的同名函式（畫布的要給四個數字）
    const what = label(name); if (what) say(n, what);
  };
  const look = n => {
    if (ts.isCallExpression(n)) call(n);
    if ((ts.isVariableDeclaration(n) || ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken)) { const v = ts.isBinaryExpression(n) ? n.right : n.initializer, name = v && member(unwrap(v)), what = name && label(name); if (what) say(n, what); } // const ask = gl.isEnabled
    if (ts.isBindingElement(n) && ts.isIdentifier(n.propertyName ?? n.name)) { const what = label((n.propertyName ?? n.name).text); if (what) say(n, what); } // const { readPixels } = gl
  };
  const visit = (n, inside) => { if (inside) look(n); ts.forEachChild(n, c => visit(c, inside || ts.isFunctionLike(n))); };
  visit(sf, false); return out;
}

// 送給頁面的那一份：每個位置跑到就 globalThis.__slow[編號]++（頁面先放好 __slow = new Uint32Array(個數)）。跑 N 格，次數除以 N 就是每格幾次，上限 0。first：這個檔的編號從幾開始
export function countSlow(code, file = 'x.js', first = 0) {
  const sites = slowSites(code, file, { every: true }).map((s, i) => ({ ...s, file, id: first + i })), edits = [];
  for (const s of sites) { const mark = `globalThis.__slow[${s.id}]++`; if (s.what === 'with') edits.push([s.at, `${mark};`]); else edits.push([s.at, `(${mark},`], [s.end, ')']); }
  let out = '', from = 0; for (const [at, text] of edits.map((e, i) => [...e, i]).sort((a, b) => a[0] - b[0] || a[2] - b[2])) { out += code.slice(from, at) + text; from = at; } // 同一個位置照外層先開、內層先關的順序（外層先記）
  return { code: out + code.slice(from), sites };
}
