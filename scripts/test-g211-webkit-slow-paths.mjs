// G8L-211 g211-fps-main（12/24）：「每格做一次就讓 iPhone Safari 的引擎退回慢路」的寫法抓得到、不誤報、數次數準（lib/webkit-slow-paths.mjs、check-webkit-slow-paths.mjs）。不開瀏覽器。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInThisContext } from 'node:vm';
import { ONCE, audit, pageFiles } from './check-webkit-slow-paths.mjs';
import { countSlow, slowSites } from './lib/webkit-slow-paths.mjs';

// 12/24 找到的那一個：舞台每格在全域物件上借 requestIdleCallback、用完刪掉（拿掉之前的原文）
const LEND = "const lend = run => { globalThis.requestIdleCallback = idle; try { return run(); } finally { delete globalThis.requestIdleCallback; } };";
const what = (code, o) => slowSites(code, 'x.js', o).map(s => s.what);

void test('抓得到：全域物件、原型、gl 上刪名字或重新定義、換原型、現場編譯、with、eval；起因那一行也抓得到', () => {
  assert.deepEqual(what(LEND), ['刪掉全域物件上的名字']);
  const body = 'delete window.a; delete self["b"]; delete P.prototype.c; delete gl[k]; delete this._gl.d; Object.defineProperty(globalThis, "e", d); Reflect.defineProperty(P.prototype, "f", d); Reflect.deleteProperty(gl, "g"); Object.setPrototypeOf(x, y); x.__proto__ = y; new Function("a"); Function("a"); eval("a"); with (x) { a; }';
  assert.deepEqual(what(`function each() { ${body} }`), ['刪掉全域物件上的名字', '刪掉全域物件上的名字', '刪掉原型上的名字', '刪掉gl上的名字', '刪掉gl上的名字', '重新定義全域物件上的名字', '重新定義原型上的名字', '刪掉gl上的名字', '換掉物件的原型', '換掉物件的原型', '現場編譯函式', '現場編譯函式', '直接 eval', 'with']);
});
void test('不誤報：模組最外層只跑一次；自己宣告的 self；實測沒事的寫法（改值、加新名字、換方法、自己的物件）；字串與註解', () => {
  assert.deepEqual(what('delete globalThis.once; Object.defineProperty(globalThis, "a", {});'), []);
  assert.deepEqual(what('function f() { const self = this; delete self.x; }'), []);
  assert.deepEqual(what('function f() { globalThis.kept = 1; gl.draw = g; P.prototype.flag = true; window["n" + i] = i; Object.defineProperty(own, "a", d); delete own.b; return "delete window.a"; /* delete window.a */ }'), []);
  assert.deepEqual(what('function f() { delete own.b; }', { every: true }), ['刪掉物件上的名字'], '數次數時才連自己的物件也列');
});
void test('數次數：結果和沒插的一樣，跑到幾次就記幾次', () => {
  const src = 'const f = (n) => { const m = {}; for (let i = 0; i < n; i++) { m[i] = i; if (i % 2) delete m[i]; } delete m[0]; const g = { gl: { a: 1 } }; delete g.gl.a; return JSON.stringify([m, g]); }; return f(6);';
  const { code, sites } = countSlow(src), slow = globalThis.__slow = new Uint32Array(8); let plain, counted; try { plain = runInThisContext(`(() => { ${src} })()`); counted = runInThisContext(`(() => { ${code} })()`); } finally { delete globalThis.__slow; }
  assert.equal(counted, plain); assert.deepEqual(sites.map(s => [s.what, slow[s.id]]), [['刪掉物件上的名字', 3], ['刪掉物件上的名字', 1], ['刪掉gl上的名字', 1]]);
  assert.deepEqual(countSlow('function f() { delete a.b; }', 'y.js', 40).sites.map(s => [s.file, s.id]), [['y.js', 40]], '好幾個檔接著編號');
});
void test('現在的頁面程式：每一處都登記了什麼時候跑，沒有多的也沒有過期的；把起因那一行放回舞台就紅', () => {
  const files = pageFiles(), names = files.map(([f]) => f); for (const f of ['app.js', 'odin-rbl-stage.mjs', 'vendor/rbl/Renderer/Renderer.js']) assert.ok(names.includes(f), f);
  assert.deepEqual(audit(files), { found: [], stale: [] });
  const back = files.map(([f, code]) => [f, f === 'odin-rbl-stage.mjs' ? `${code}\n${LEND}` : code]); assert.match(audit(back).found.join(), /odin-rbl-stage\.mjs:\d+ 刪掉全域物件上的名字/);
  assert.deepEqual(audit(files, { ...ONCE, 'app.js': { with: '測試' } }).stale, ['app.js with']);
});
void test('改壞也抓得到：規則少一條就漏掉', async () => {
  const src = readFileSync(new URL('./lib/webkit-slow-paths.mjs', import.meta.url), 'utf8').replace("'../flow-ast.mjs'", JSON.stringify(new URL('./flow-ast.mjs', import.meta.url).href)).replace("import ts from 'typescript'", `import ts from ${JSON.stringify(import.meta.resolve('typescript'))}`);
  for (const [name, a, b, code] of [
    ['全域物件認不得', '/^(globalThis|window|self)$/', '/^(window|self)$/', LEND], ['自己宣告的也當全域', '&& !own.has(name)', '', 'function f() { const self = this; delete self.x; }'],
    ['原型認不得', "name === 'prototype' || ", '', 'function f() { delete P.prototype.a; }'], ['最外層也算', 'walk(sf, false)', 'walk(sf, true)', 'delete globalThis.a;'], ['重新定義不算', "else if (k && name?.startsWith('definePropert'))", 'else if (false)', 'function f() { Object.defineProperty(window, "a", d); }'],
  ]) { assert.equal(src.split(a).length, 2, name); const bad = await import(`data:text/javascript;base64,${Buffer.from(src.replace(a, () => b)).toString('base64')}`); assert.notDeepEqual(bad.slowSites(code).map(s => s.what), what(code), name); }
});
