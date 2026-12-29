// G8L-211 g211-fps-main（12/24）：「每格做一次就讓 iPhone Safari 的引擎退回慢路」的寫法抓得到、不誤報、數次數準（lib/webkit-slow-paths.mjs、check-webkit-slow-paths.mjs）。不開瀏覽器。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInThisContext } from 'node:vm';
import { ONCE, audit, pageFiles, unsure } from './check-webkit-slow-paths.mjs';
import { costSites, countSlow, slowSites } from './lib/webkit-slow-paths.mjs';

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
// ---- 每格做就拖慢手機的另外幾種（docs/PERF_RULES.md）
const cost = code => costSites(`function each() { ${code} }`).map(s => s.what);
// 每一類：[加進去要紅的, 不該報的]
const COSTS = {
  等顯示晶片: [
    [...['readPixels(0, 0, 1, 1, f, t, p)', 'getError()', 'checkFramebufferStatus(gl.FRAMEBUFFER)', 'isTexture(t)', 'isFramebuffer(f)', 'isRenderbuffer(r)', 'getTexParameter(a, b)', 'fenceSync(c, 0)', 'getQueryParameter(q, gl.QUERY_RESULT)', 'isEnabled(gl.BLEND)'].flatMap(c => [`gl.${c};`, `this.g?.${c};`]),
    ...['BLEND', 'BLEND_SRC_RGB', 'DEPTH_TEST', 'DEPTH_WRITEMASK', 'DEPTH_FUNC', 'COLOR_WRITEMASK', 'COLOR_CLEAR_VALUE', 'SCISSOR_BOX', 'VIEWPORT', 'ACTIVE_TEXTURE'].map(k => `gl.getParameter(gl.${k});`),
    'gl.getParameter(0x0ba2);', 'keys.map(k => gl.getParameter(k));', "gl['isEnabled'](gl.BLEND);", 'gl.isEnabled.call(gl, c);', 'const ask = gl.isEnabled; ask(c);', 'const { readPixels } = gl;'],
    [...['CURRENT_PROGRAM', 'FRAMEBUFFER_BINDING', 'TEXTURE_BINDING_2D', 'VERTEX_ARRAY_BINDING', 'MAX_TEXTURE_SIZE', 'VERSION'].map(k => `gl.getParameter(gl.${k});`), "Commands.isEnabled('d_fps');", "return 'gl.readPixels()'; // gl.getError()", 'gl.isContextLost(); gl.getUniformLocation(p, n); gl.getProgramParameter(p, x);']],
  拿畫布上傳: [
    ['gl.texImage2D(t, 0, f, f, u, canvas);', 'const c = document.createElement("canvas"); gl.texSubImage2D(t, 0, 0, 0, f, u, c);', 'let c; c = new OffscreenCanvas(1, 1); gl.texSubImage2D(t, 0, 0, 0, 4, 4, f, u, c);', 'gl.texImage2D(t, 0, f, f, u, ctx.canvas);', 'gl.texImage2D(t, 0, f, f, u, this);', 'gl.texImage2D(t, 0, f, f, u, source);'],
    ['gl.texImage2D(t, 0, f, 4, 4, 0, f, u, null);', 'gl.texSubImage2D(t, 0, 0, 0, 4, 4, f, u, bytes);', 'const b = await createImageBitmap(x); gl.texImage2D(t, 0, f, f, u, b);', 'const i = new Image(); gl.texImage2D(t, 0, f, f, u, i);', 'gl.compressedTexImage2D(t, 0, f, 4, 4, 0, d);']],
  解圖: [
    ['c.toDataURL();', "c.toDataURL('image/png');", 'ctx.getImageData(0, 0, w, h);', 'this.pen?.getImageData(...box);'],
    ['ctx.putImageData(d, 0, 0);', 'ctx.createImageData(4, 4);', 'atlas.getImageData(name);', 'c.toBlob(done);']],
};
void test('每一類都抓得到，不該報的不報；模組最外層只跑一次不算', () => {
  for (const [kind, [bad, fine]] of Object.entries(COSTS)) { for (const c of bad) assert.equal(cost(c).length, 1, `${kind} 沒抓到：${c}`); for (const c of fine) assert.deepEqual(cost(c), [], `${kind} 誤報：${c}`); }
  assert.deepEqual(costSites('gl.readPixels(0); c.toDataURL();'), []);
});
void test('把每一類加進真的每格會跑的檔就紅：沒登記過的檔、登記過的檔多一處都抓得到；寫反的 smoothstep 也是', () => {
  const files = pageFiles(), add = (file, code) => audit([[file, `${files.find(([f]) => f === file)[1]}\n${code}`]]).found.join('\n');
  for (const [kind, [[c]]] of Object.entries(COSTS)) assert.match(add('odin-rbl-stage.mjs', `const each = () => { ${c} };`), /^odin-rbl-stage\.mjs:\d+ (問顯示晶片|拿畫布|解圖)/, kind);
  assert.match(add('odin-gfx-rain.mjs', 'const each = gl => gl.isEnabled(gl.BLEND);'), /odin-gfx-rain\.mjs:\S+ 問顯示晶片 isEnabled（登記 2 處，現在第 3 處）/);
  assert.match(add('odin-gfx-rain.mjs', "const FS = 'float a = smoothstep(1.0, 0.5, x);';"), /odin-gfx-rain\.mjs:\d+ 寫反的 smoothstep/); assert.equal(add('odin-gfx-rain.mjs', "const FS = 'float a = 1.0 - smoothstep(0.5, 1.0, x);';"), '');
});
void test('登記表：每一處寫明什麼時候跑；登記了不存在的、少了一處都紅；「未確認」列得出來', () => {
  for (const [file, list] of Object.entries(ONCE)) for (const [what, ok] of Object.entries(list)) { const [n, when] = Array.isArray(ok) ? ok : [1, ok]; assert.ok(n > 0 && when.length > 2, `${file} ${what}`); }
  const files = pageFiles(), rain = ONCE['odin-gfx-rain.mjs'], key = '問顯示晶片 isEnabled', stale = more => audit(files, { ...ONCE, ...more }).stale;
  assert.deepEqual(stale({ 'app.js': { '問顯示晶片 readPixels': [1, '測試'] } }), ['app.js 問顯示晶片 readPixels']);
  assert.deepEqual(stale({ 'odin-gfx-rain.mjs': { [key]: [rain[key][0] + 1, '測試'] } }), [`odin-gfx-rain.mjs ${key}（登記 3 處，只剩 2 處）`]);
  assert.deepEqual(unsure({ a: { b: [1, '未確認：甲'], c: '一次' } }), ['a b：甲']); assert.ok(unsure().length > 0);
});
const each = c => `function each() { ${c} }`;
const ASK_MUTANTS = [
  ['少一種問法', 'ASKS = /^(readPixels|', 'ASKS = /^(', each('gl.readPixels(0);')], ['狀態少一種', '|VIEWPORT|', '|', each('gl.getParameter(gl.VIEWPORT);')], ['綁著誰也報', 'k ? STATE.test(k) : true', 'true', each('gl.getParameter(gl.CURRENT_PROGRAM);')],
  ['變數問的不報', 'k ? STATE.test(k) : true', 'k ? STATE.test(k) : false', each('gl.getParameter(k);')], ['別人的 isEnabled 也報', "if (name === 'isEnabled' && first && ts.isStringLiteralLike(first)) return;", '', each("Commands.isEnabled('a');")],
  ['已解好的圖也報', '&& v.every(', '&& !v.every(', each('const b = new Image(); gl.texImage2D(t, 0, f, f, u, b);')], ['有寬高的畫布漏掉', ': canvas(source) &&', ': false &&', each('gl.texSubImage2D(t, 0, 0, 0, 4, 4, f, u, canvas);')],
  ['取別名漏掉', 'name = v && member(unwrap(v))', 'name = null', each('const ask = gl.isEnabled;')], ['解構漏掉', 'if (ts.isBindingElement(n) &&', 'if (false &&', each('const { readPixels } = gl;')], ['最外層也算（新的幾種）', 'visit(sf, false)', 'visit(sf, true)', 'gl.readPixels(0);'],
  ['解圖漏掉', "name === 'toDataURL' || ", '', each('c.toDataURL();')],
];
void test('改壞也抓得到：規則少一條就漏掉', async () => {
  const src = readFileSync(new URL('./lib/webkit-slow-paths.mjs', import.meta.url), 'utf8').replace("'../flow-ast.mjs'", JSON.stringify(new URL('./flow-ast.mjs', import.meta.url).href)).replace("import ts from 'typescript'", `import ts from ${JSON.stringify(import.meta.resolve('typescript'))}`);
  for (const [name, a, b, code] of [
    ['全域物件認不得', '/^(globalThis|window|self)$/', '/^(window|self)$/', LEND], ['自己宣告的也當全域', '&& !own.has(name)', '', 'function f() { const self = this; delete self.x; }'],
    ['原型認不得', "name === 'prototype' || ", '', 'function f() { delete P.prototype.a; }'], ['最外層也算', 'walk(sf, false)', 'walk(sf, true)', 'delete globalThis.a;'], ['重新定義不算', "else if (k && name?.startsWith('definePropert'))", 'else if (false)', 'function f() { Object.defineProperty(window, "a", d); }'],
    ...ASK_MUTANTS,
  ]) { assert.equal(src.split(a).length, 2, name); const bad = await import(`data:text/javascript;base64,${Buffer.from(src.replace(a, () => b)).toString('base64')}`); const all = m => [...m.slowSites(code), ...m.costSites(code)].map(s => s.what); assert.notDeepEqual(all(bad), all({ slowSites, costSites }), name); }
});
