#!/usr/bin/env node
// G8L-211：著色器的 smoothstep(a, b, x) 規定 a < b；a >= b 規格上結果未定義（GLSL ES 3.00 §8.3），每家顯示晶片可以不一樣。
// 要「越大越淡」就寫 1.0 - smoothstep(小, 大, x)。這裡掃全部著色器字串，擋新的反寫。
// 怎麼判斷在 lib/glsl-smoothstep.mjs（tests/ops/glsl-smoothstep.test.ts 用同一支）。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { reversedIn as reversed, reversedSites } from './lib/glsl-smoothstep.mjs';

const DASH = resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const files = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(join(dir, e.name)) : /\.m?js$/.test(e.name) ? [join(dir, e.name)] : []));

void test('抓得到反寫的，不誤抓正的', () => {
  for (const s of ['smoothstep(1.0, 0.5, x)', 'smoothstep(.85, .4, k)', 'smoothstep(w, -w, d)', 'smoothstep(r, r * 0.55, ds)', 'smoothstep(J.w + 0.02, J.w - 0.02, by)', 'smoothstep(1.0, 1.0 - px * 1.6 - 0.02, e)', 'smoothstep(0.17 + 0.10 * dirt.g, 0.0, ed)', 'smoothstep(0.5, 0.5, x)', 'smoothstep(w + 4.6 * uUnit, w + 0.4 * uUnit, f(x, y))']) assert.equal(reversed(s).length, 1, s);
  for (const s of ['smoothstep(0.0, 1.0, x)', 'smoothstep( uFogNear, uFogFar, depth )', 'smoothstep(-w, w, d)', 'smoothstep(th, th + ${A.b.toFixed(4)}, n)', 'smoothstep(${A[0].toFixed(2)}, ${A[1].toFixed(2)}, l)', 'smoothstep(lobe - 0.07, lobe, r)', 'smoothstep(-0.1 * uSoft, 0.5, l)', 'float edge = min(-0.02, -drop / sqrt(drop * drop + run * run)); return smoothstep(edge, 0.0, h)', '1.0 - smoothstep(0.0, max(m * 1.6, 1e-4), smoothstep(0.1, 0.2, y))']) assert.equal(reversed(s).length, 0, s);
  assert.equal(reversed('smoothstep(0.0, 1.0, smoothstep(1.0, 0.0, x))').length, 1, '包在裡面的也抓');
});
void test('著色器裡沒有反寫的 smoothstep（改成 1.0 - smoothstep(小, 大, x)）', () => {
  let seen = 0; const bad = files(DASH).flatMap(f => { const text = readFileSync(f, 'utf8'); seen += (text.match(/\bsmoothstep\s*\(/g) ?? []).length; return reversedSites(text, f).map(r => `${f.slice(DASH.length + 1)}:${r.line} ${r.call}`); });
  assert.ok(seen > 300, `只看到 ${seen} 個，沒掃到檔`); assert.deepEqual(bad, []);
});
