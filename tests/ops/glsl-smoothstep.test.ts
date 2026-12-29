// G8L-211：著色器裡 smoothstep 的下界一定要小於上界。寫反時規格說「結果未定義」，桌機看起來正常，別的顯示卡不保證。
// 掃整個 dashboard（含舞台打包檔）；改法：smoothstep(大, 小, x) → (1.0 - smoothstep(小, 大, x))。
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import * as lib from '../../scripts/lib/glsl-smoothstep.mjs';

type Site = {line: number; key: string; call: string};
const {reversedIn, reversedSites} = lib as unknown as {reversedIn: (text: string) => {call: string}[]; reversedSites: (code: string, file?: string) => Site[]};
const DASH = join(import.meta.dirname, '../../ops/ro-stack/dashboard');
const calls = (code: string) => reversedSites(code).map(s => s.call);

describe('smoothstep 上下界', () => {
  it('整個 dashboard 沒有寫反的', () => {
    const files = readdirSync(DASH, {recursive: true}).map(String).filter(f => /\.m?js$/.test(f)), found: string[] = []; let seen = 0;
    for (const f of files) { const code = readFileSync(join(DASH, f), 'utf8'); if (/smoothstep\s*\(/.test(code)) seen++; for (const s of reversedSites(code, f)) found.push(`${f}:${s.line} ${s.call}`); }
    expect(found).toEqual([]); expect(seen).toBeGreaterThan(20); // 真的有掃到著色器，不是路徑錯了什麼都沒看
  }, 30_000);
  it('抓得到：數字、負數、相等、算式、樣板字串、字串相加、巢狀、換行', () => {
    expect(calls(`const F = 'void main() { o = smoothstep(0.5, 0.42, x); }';`)).toEqual(['smoothstep(0.5, 0.42, …)']);
    for (const pair of ['-0.1, -0.45', '1., .75', '0.3, 0.3', '1e-1, 5e-2', 'b, b - 0.06', '0.5 * uBox.x, 0.3 * uBox.x', '(uA.x + 2.0) * 3.0, uA.x', 'f(a, b) + 1.0, f(a, b)', 'k[i].x, 0.5 * k[i].x', '0.17 + 0.10 * dirt.g, 0.0', 'max(w, 0.1), min(w, 0.05)']) expect(reversedIn(`float a = smoothstep(${pair}, r);`), pair).toHaveLength(1);
    expect(calls('const F = `float a = smoothstep(${HI}, ${HI} - 0.1, r);`;')).toHaveLength(1);
    expect(calls(`const F = 'float a = smoothstep(' + HI + ', ' + HI + ' - 0.1, r);';`)).toHaveLength(1);
    expect(calls(`const F = ['a = smoothstep(0.0, 1.0,', 'smoothstep(1.0, 0.0, x));'].join(NL);`)).toHaveLength(1);
    expect(reversedIn('smoothstep(\n  1.0,\n  smoothstep(0.9, 0.1, y) * 0.0,\n  x)').map(r => r.call)).toEqual(['smoothstep(0.9, 0.1, …)']);
    expect(reversedSites(`const A = 1;\nconst F = ['ok', 'x = smoothstep(2.0, 1.0, y);'].join(NL);`)[0].line).toBe(2);
  });
  it('不該報的：順序對、JS 自己的函式、變數看不出正負、函式宣告、註解', () => {
    expect(calls(`const F = 'a = 1.0 - smoothstep(0.42, 0.5, x) * smoothstep(b - 0.06, b, y) * smoothstep(-0.7, 0.1, z);';`)).toEqual([]);
    expect(calls('const smoothstep = (a, b, x) => x; const v = smoothstep(1, 0, t); // smoothstep(1.0, 0.0, x)')).toEqual([]);
    expect(calls(`const F = 'float run = 2.0, edge = min(-0.02, y); c = smoothstep(edge, 0.0, h) + smoothstep(uFar, uNear, d) + smoothstep(noise(p), 0.0, e); float smoothstep(float a, float b, float x);';`)).toEqual([]);
  });
  it('改法的算式和「照字面倒著算」完全相同（28 處用到的上下界，各掃 2001 點）', () => {
    const code = readFileSync(join(DASH, 'odin-undersea-glsl.mjs'), 'utf8'), flat = [...code.matchAll(/\(1\.0 - smoothstep\((-?[\d.]+), (-?[\d.]+),/g)].map(m => [Number(m[1]), Number(m[2])]);
    const step = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    expect(flat.length).toBeGreaterThanOrEqual(26); // 另外 2 處的上下界是變數
    for (const [lo, hi] of flat) { expect(lo).toBeLessThan(hi); for (let i = 0; i <= 2000; i++) { const x = lo - (hi - lo) * 0.5 + (hi - lo) * i / 1000; expect(Math.abs(step(hi, lo, x) - (1 - step(lo, hi, x)))).toBeLessThan(1e-12); } }
  });
});
