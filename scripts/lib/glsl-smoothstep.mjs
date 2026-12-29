// G8L-211：找著色器裡上下界寫反（或相等）的 smoothstep(下界, 上界, x)。GLSL ES 3.00 規格 8.3：下界 >= 上界時「結果未定義」，桌機剛好會倒過來，別的顯示卡可以給任何數字。
// 合法又一樣的寫法：smoothstep(大, 小, x) → (1.0 - smoothstep(小, 大, x))，兩者的算式完全相同。
// 只看程式裡的字串（著色器都放在字串裡），JS 自己的 smoothstep 函式不算。上下界可以是算式（b, b - 0.06）：變數用幾組正數代進去，每一組都是下界 >= 上界才算寫反；看不出大小的（uFogNear, uFogFar）不管。
// 上下界只寫一個名字、而前面有它的算式（edge = min(-0.02, …)）就用那個算式。不認得的函式只出現在一邊時，不判斷。
import ts from 'typescript';
import { lineAt, parseScript } from '../flow-ast.mjs';

const GLSL = { max: Math.max, min: Math.min, abs: Math.abs, sqrt: Math.sqrt, clamp: (x, a, b) => Math.min(b, Math.max(a, x)), mix: (a, b, t) => a + (b - a) * t };
function split(text, from) { // 從 from 起、到這一層括號（或這一句）結束，用逗號分開；括號裡的逗號不算
  const args = []; let n = 0, i = from, at = from;
  for (; i < text.length; i++) { const c = text[i]; if ('([{'.includes(c)) n++; else if (')]}'.includes(c)) { if (n-- === 0) break; } else if (n === 0 && c === ';') break; else if (n === 0 && c === ',') { args.push(text.slice(at, i).trim()); at = i + 1; } }
  return [...args, text.slice(at, i).trim()];
}
// 一段算式 → 用第 seed 組數字代入的值；看不懂＝NaN。變數、${…} 都當成一個 0.05～2.05 的數（同樣的字同一個數）；不認得的函式也是，並記進 calls
export function evaluate(text, seed = 1, calls = new Set()) {
  const src = text.replace(/\/\*.*?\*\//gs, ' ').trim(); let i = 0;
  const skip = () => { while (/\s/.test(src[i] ?? '')) i++; };
  const close = (open, end) => { let n = 0; for (; i < src.length; i++) { if (src[i] === open) n++; else if (src[i] === end && --n === 0) { i++; return; } } i = Infinity; };
  const random = s => { const word = s.replace(/\s+/g, ''); if (/\w\(/.test(word)) calls.add(word); let h = 2166136261 ^ Math.imul(seed, 2654435761); for (const c of word) h = Math.imul(h ^ c.codePointAt(0), 16777619); h = Math.imul(h ^ (h >>> 15), 2246822519); return 0.05 + ((h ^ (h >>> 13)) >>> 0) / 2147483648; };
  const atom = () => {
    skip(); const c = src[i], at = i;
    if (c === '-') { i++; return -atom(); } if (c === '+') { i++; return atom(); }
    if (c === '(') { close('(', ')'); if (!/^(\.\w|\[)/.test(src.slice(i))) return evaluate(src.slice(at + 1, i - 1), seed, calls); }
    const num = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?f?/i.exec(src.slice(i)); if (num && i === at) { i += num[0].length; return Number(num[0].replace(/f$/i, '')); }
    const known = /^(\w+)\s*\(/.exec(src.slice(i)); if (known && i === at && Object.hasOwn(GLSL, known[1])) { const args = split(src, i + known[0].length); i += known[0].length - 1; close('(', ')'); return GLSL[known[1]](...args.map(a => evaluate(a, seed, calls))); }
    for (;;) { if (src.startsWith('${', i)) { i++; close('{', '}'); } else if (src[i] === '(') close('(', ')'); else if (src[i] === '[') close('[', ']'); else { const w = /^[\w.$]+/.exec(src.slice(i)); if (!w) break; i += w[0].length; } }
    return i > at && i !== Infinity ? random(src.slice(at, i)) : NaN;
  };
  const chain = (next, ops) => { let v = next(); for (;;) { skip(); const f = ops[src[i]]; if (!f) return v; i++; v = f(v, next()); } };
  const v = chain(() => chain(atom, { '*': (a, b) => a * b, '/': (a, b) => a / b }), { '+': (a, b) => a + b, '-': (a, b) => a - b });
  skip(); return i >= src.length ? v : NaN;
}

// 著色器文字 → 寫反的 [{ at, call }]
export function reversedIn(text) {
  const out = [];
  for (const m of text.matchAll(/\bsmoothstep\s*\(/g)) {
    const args = split(text, m.index + m[0].length); if (args.length < 3) continue; // 註解、沒寫完
    const [low, high] = args.map(a => { const set = /^[A-Za-z_]\w*$/.test(a) && [...text.slice(0, m.index).matchAll(new RegExp(`\\b${a}\\s*=(?!=)`, 'g'))].at(-1); return set ? split(text, set.index + set[0].length)[0] : a; });
    const calls = [low, high].map(a => { const c = new Set(); evaluate(a, 1, c); return [...c].sort().join(); });
    if (calls[0] === calls[1] && [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].every(seed => evaluate(low, seed) >= evaluate(high, seed))) out.push({ at: m.index, call: `smoothstep(${args[0]}, ${args[1]}, …)` });
  }
  return out;
}

// 一份 JS → 寫反的 [{ line, key, call }]。字串相加、樣板字串（含 ${…}）、[ … ].join() 的每一行都看
export function reversedSites(code, file = 'x.js') {
  if (!/\bsmoothstep\s*\(/.test(code)) return []; // 多數檔案不用解析
  const sf = parseScript(code, file), out = [];
  const plus = n => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken, isText = n => ts.isStringLiteralLike(n) || ts.isTemplateExpression(n), hasText = n => isText(n) || (plus(n) && (hasText(n.left) || hasText(n.right)));
  const pieces = n => (plus(n) && hasText(n) ? [...pieces(n.left), ...pieces(n.right)] : isText(n) ? [[n.getText(sf).slice(1, -1), n.getStart(sf) + 1]] : [[`\${${n.getText(sf)}}`, n.getStart(sf)]]);
  const walk = n => {
    if (!hasText(n)) return ts.forEachChild(n, walk);
    const parts = pieces(n), text = parts.map(p => p[0]).join('');
    for (const r of reversedIn(text)) { let left = r.at, k = 0; while (left >= parts[k][0].length) left -= parts[k++][0].length; const at = parts[k][1] + left; out.push({ line: sf.getLineAndCharacterOfPosition(at).line + 1, key: lineAt(code, at), call: r.call }); }
    const inner = c => { if (ts.isTemplateExpression(c)) c.templateSpans.forEach(s => walk(s.expression)); else if (plus(c)) { inner(c.left); inner(c.right); } else if (!isText(c)) walk(c); }; inner(n); // ${…} 裡面的字串
  };
  walk(sf); return out;
}
