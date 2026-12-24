#!/usr/bin/env node
// G8L-211：著色器的 smoothstep(a, b, x) 規定 a < b；a >= b 規格上結果未定義（GLSL ES 3.00 §8.3），每家顯示晶片可以不一樣。
// 要「越大越淡」就寫 1.0 - smoothstep(小, 大, x)。這裡掃全部著色器字串，擋新的反寫。
// 數字直接比；有變數的拿四十組正數代進去，每一組都是左邊大（例如 w, -w、r, r * 0.55）才算反寫；看不出大小的（uFogNear, uFogFar）不管。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const DASH = resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const GL = { max: Math.max, min: Math.min, abs: Math.abs, sqrt: Math.sqrt, mix: (a, b, t) => a + (b - a) * Math.min(1, t), clamp: (x, a, b) => Math.min(b, Math.max(a, x)) };
const value = (text, seed) => { // 算不出來（別的函式）＝NaN
  const names = new Map(); let r = seed;
  const js = text.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, s => `_${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)}`).replace(/[A-Za-z_][\w.]*(?:\[\d+\])?(\s*\()?/g, (s, call, at, all) => { // 變數；1e-4 的 e 不是
    if (/[\d.]$/.test(all.slice(0, at))) return s; const name = s.replace(/\s*\($/, ''); if (call) return GL[name] ? `GL.${name}(` : 'NaN*(';
    let h = seed * 2654435761; for (const c of name) h = Math.imul(h ^ c.charCodeAt(0), 16777619); if (!names.has(name)) names.set(name, 0.1 + ((h ^ (h >>> 13)) >>> 0) / 4294967296 * (r % 3 ? 1 : 8)); return `(${names.get(name)})`; });
  try { return Function('GL', `"use strict"; return (${js});`)(GL); } catch { return NaN; }
};
export function reversed(text) { // → [{ at, end, args }]，照出現的位置
  const out = [];
  for (const m of text.matchAll(/\bsmoothstep\s*\(/g)) {
    const args = []; let i = m.index + m[0].length, from = i, deep = 1;
    for (; deep && i < text.length; i++) { const c = text[i]; if (c === '(' || c === '[') deep++; else if (c === ')' || c === ']') deep--; if ((c === ',' && deep === 1) || !deep) { args.push(text.slice(from, i).trim()); from = i + 1; } }
    if (args.length !== 3) continue; // JS 自己的同名函式（別種引數）
    let all = true; for (let s = 1; s <= 40 && all; s++) all = value(args[0], s) >= value(args[1], s);
    if (all) out.push({ at: m.index, end: i, args });
  }
  return out;
}
const files = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(join(dir, e.name)) : /\.m?js$/.test(e.name) ? [join(dir, e.name)] : []));

void test('抓得到反寫的，不誤抓正的', () => {
  for (const s of ['smoothstep(1.0, 0.5, x)', 'smoothstep(.85, .4, k)', 'smoothstep(w, -w, d)', 'smoothstep(r, r * 0.55, ds)', 'smoothstep(J.w + 0.02, J.w - 0.02, by)', 'smoothstep(1.0, 1.0 - px * 1.6 - 0.02, e)', 'smoothstep(0.17 + 0.10 * dirt.g, 0.0, ed)', 'smoothstep(0.5, 0.5, x)', 'smoothstep(w + 4.6 * uUnit, w + 0.4 * uUnit, f(x, y))']) assert.equal(reversed(s).length, 1, s);
  for (const s of ['smoothstep(0.0, 1.0, x)', 'smoothstep( uFogNear, uFogFar, depth )', 'smoothstep(-w, w, d)', 'smoothstep(th, th + ${A.b.toFixed(4)}, n)', 'smoothstep(${A[0].toFixed(2)}, ${A[1].toFixed(2)}, l)', 'smoothstep(lobe - 0.07, lobe, r)', 'smoothstep(-0.1 * uSoft, 0.5, l)', '1.0 - smoothstep(0.0, max(m * 1.6, 1e-4), smoothstep(0.1, 0.2, y))']) assert.equal(reversed(s).length, 0, s);
  assert.equal(reversed('smoothstep(0.0, 1.0, smoothstep(1.0, 0.0, x))').length, 1, '包在裡面的也抓');
});
void test('著色器裡沒有反寫的 smoothstep（改成 1.0 - smoothstep(小, 大, x)）', () => {
  let seen = 0; const bad = files(DASH).flatMap(f => { const text = readFileSync(f, 'utf8'); seen += (text.match(/\bsmoothstep\s*\(/g) ?? []).length; return reversed(text).map(r => `${f.slice(DASH.length + 1)}:${text.slice(0, r.at).split('\n').length} smoothstep(${r.args.join(', ')})`); });
  assert.ok(seen > 300, `只看到 ${seen} 個，沒掃到檔`); assert.deepEqual(bad, []);
});
