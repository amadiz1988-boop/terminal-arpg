// G8L-211 看不到的那幾塊不畫（g211-fps-covered SEEN，odin-unseen.mjs）：漫畫小格、離場小視窗、半開眼沒崩開的 LOG 蓋住的地方，開畫前寫上最近的深度。
// 規則：看得到的每一點和以前相同——所以邊緣要縮、讀得遠的後製在跑就不開、半透明與沒貼滿的不算、眼睛一動就還回去；GL 狀態原樣還。真頁同一格逐點比在 g211-fps-covered/bench/unseen.mjs（報告）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url), read = name => readFileSync(new URL(name, DASH), 'utf8'), UNSEEN = read('odin-unseen.mjs'), EYE = read('odin-eye.js'), POST = read('odin-eye-post.js');
const load = text => import(`data:text/javascript;charset=utf-8,${encodeURIComponent(text)}`);
const inside = (p, poly) => { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]); if (Math.abs(c) < 1e-6) continue; if (s && Math.sign(c) !== s) return false; s = Math.sign(c); } return true; };
const segment = (p, a, b) => { const x = b[0] - a[0], y = b[1] - a[1], k = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1))); return Math.hypot(p[0] - a[0] - x * k, p[1] - a[1] - y * k); };

function shapes({ shrink, inBox }) {
  const W = 1170, H = 2097, quads = [[[0, 1100], [750, 1160], [660, H], [0, H]], [[750, 1160], [W, 1130], [W, H], [660, H]], [[540, 300], [900, 340], [870, 700], [500, 640]]]; // 直式三格的兩個小格、不貼邊的一塊
  for (const q of quads) for (const poly of [q, q.toReversed()]) {
    const out = shrink(poly, 32, W, H); assert.ok(out.length >= 3);
    for (const p of out) { assert.ok(inside(p, poly)); for (let i = 0; i < 4; i++) { const a = poly[i], b = poly[(i + 1) % 4], rim = [0, 1].some(k => (a[k] <= 0 && b[k] <= 0) || (a[k] >= [W, H][k] && b[k] >= [W, H][k])); if (!rim) assert.ok(segment(p, a, b) >= 32 - 1e-6, '離每一條看得到的邊至少 32 點'); } }
  }
  const left = shrink(quads[0], 32, W, H); assert.ok(left.some(p => p[0] === 0) && left.some(p => Math.abs(p[1] - H) < 1e-6), '貼著畫布邊的不縮');
  assert.deepEqual(shrink([[0, 0], [60, 0], [60, 40], [0, 40]].map(([x, y]) => [x + 100, y + 100]), 32, W, H), [], '太小：縮沒了'); assert.deepEqual(shrink([[5, 5], [9, 9], [20, 20]], 1, W, H), [], '一條線的格（剛長出來）');
  const cut = inBox(quads[2], [600, 0, 700, H]); assert.ok(cut.every(p => p[0] >= 600 - 1e-9 && p[0] <= 700 + 1e-9) && cut.length >= 4); assert.deepEqual(inBox(quads[2], [0, 0, 100, 100]).length > 2, false);
}

function rig({ installUnseen }, start = true) {
  const calls = [], on = { DEPTH_TEST: false, CULL_FACE: true }, state = { program: 'legacy', buffer: 'legacyBuffer', vao: 'legacyVao', depthMask: false }; let mask = [true, true, true, true];
  const make = kind => () => ({ kind }), gl = new Proxy({ TRIANGLES: 'TRIANGLES' }, { get: (t, k) => ({ createProgram: make('program'), createShader: make('shader'), createBuffer: make('buffer'), createVertexArray: make('vao'), isEnabled: c => on[c], enable: c => { on[c] = true; }, disable: c => { on[c] = false; }, colorMask: (...m) => { mask = m; }, depthMask: m => { state.depthMask = m; },
    useProgram: p => { state.program = p; }, bindBuffer: (_, b) => { state.buffer = b; }, bindVertexArray: v => { state.vao = v; }, bufferData: (_, d) => calls.push(['upload', d.length]), drawArrays: (_m, first, n) => calls.push(['draw', first, n, on.DEPTH_TEST, on.CULL_FACE, state.depthMask, [...mask]]) }[k] ?? (typeof k === 'string' && /^[A-Z_]+$/.test(k) ? k : () => {})) });
  let modules = []; const PostProcess = { register(m) { modules.push(m); }, prepare() { modules.filter(m => m.isActive()); return 'out'; }, clean() { modules = []; } };
  const unseen = installUnseen({ PostProcess, track: () => state, start }), look = () => JSON.stringify([state, on, mask]);
  return { unseen, PostProcess, calls, gl, look, modules: () => modules, frame() { calls.length = 0; assert.equal(PostProcess.prepare(gl), 'out'); return calls.filter(c => c[0] === 'draw'); }, module: (active, reach) => { const m = { on: active, isActive() { return this.on; } }; if (reach) m.reach = reach; PostProcess.register(m); return m; } };
}
function gate(mod) {
  const r = rig(mod), { MARGIN } = mod, sq = [{ poly: [[0, 0], [100, 0], [100, 50], [0, 50]], box: [0, 0, 200, 100] }], before = r.look();
  r.unseen.next([{ ...sq[0], box: [150, 60, 200, 100] }], 200, 100); assert.deepEqual(r.frame(), [], '框和多邊形不相交：沒有真的蓋住'); r.unseen.next([], 200, 100);
  assert.deepEqual(r.frame(), [], '沒有東西蓋著：什麼都不畫'); r.unseen.next(sq, 200, 100);
  assert.deepEqual(r.frame(), [['draw', 0, 6, true, false, true, [false, false, false, false]]], '一個四邊形兩個三角形：只寫深度、不寫顏色'); assert.equal(r.look(), before, 'GL 狀態原樣還'); assert.deepEqual(r.frame(), [], 'next 只管一格');
  const near = r.module(true, () => MARGIN), far = r.module(false, () => MARGIN + 1), silent = r.module(false); const drawn = () => { r.unseen.next(sq, 200, 100); return r.frame().length; };
  assert.equal(drawn(), 1, '讀得不遠的在跑：照開'); far.on = true; assert.equal(drawn(), 0, '讀得遠的在跑：整張照畫'); far.on = false; assert.equal(drawn(), 1); silent.on = true; assert.equal(drawn(), 0, '沒說讀多遠的在跑：整張照畫'); near.reach = () => Infinity; silent.on = false; assert.equal(drawn(), 0, '每格重問');
  near.reach = () => 0; silent.on = true; assert.equal(drawn(), 0); r.PostProcess.clean(); assert.equal(drawn(), 1, '換圖清掉的後製不再算在跑');
  const list = new Float32Array(12); r.unseen.keep(list); assert.deepEqual([r.frame().length, r.calls.filter(c => c[0] === 'upload').length], [1, 1]); assert.deepEqual([r.frame().length, r.calls.filter(c => c[0] === 'upload').length], [1, 0], '同一份只上傳一次'); r.unseen.keep(null); assert.equal(r.frame().length, 0, '收回：下一格就是整張');
}

// 半開眼：真的 odin-eye.js 在手動時鐘的夾具上
const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../tests/ops/odin-eye-fixture.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, { exports: fixtureModule.exports, module: fixtureModule });
for (const name of ['damage', 'text']) await import(`../ops/ro-stack/dashboard/odin-eye-${name}.js`);
function half({ eye = EYE, post = POST } = {}) {
  vm.runInThisContext(post, { filename: 'odin-eye-post.js' }); vm.runInThisContext(eye, { filename: 'odin-eye.js' });
  const p = fixtureModule.exports.fixture(), step = p.step; p.step = ms => { step(ms); p.calls.length = 0; }; Object.assign(globalThis, p.globals); p.document.documentElement = p.element('html');
  Object.getPrototypeOf(p.log).cloneNode ??= function () { const n = p.element(this.tagName); n.className = this.className; return n; };
  let given = null, ready = true; const stage = { canvas: p.element('canvas'), active: () => ready, ready: () => true, size() {}, syncVolume() {}, music() {}, away() {}, unseen(list) { given = list; } }, e = globalThis.roOdinEye.mount({ ...p.options, legacyScene: () => stage });
  const settle = () => { for (let i = 0; i < 400 && p.button.disabled; i++) p.step(); p.step(); p.step(); p.step(); };
  e.open(true); for (let i = 0; i < 60; i++) { p.step(); assert.equal(given, null, '崩解動畫中：整張照畫'); } settle(); assert.equal(e.state().level, 'half'); assert.ok(given instanceof Float32Array, '半開穩定：給舞台');
  const f = e.field(), at = i => [(given[i] + 1) / 2 * f.W, (1 - given[i + 1]) / 2 * f.H], hidden = []; for (let i = 0; i < given.length; i += 6) hidden.push([at(i), at(i + 2), at(i + 4)]);
  const area = t => Math.abs((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1])) / 2, share = hidden.reduce((s, t) => s + area(t), 0) / (f.W * f.H);
  let least = Infinity; for (const t of hidden) for (const s of f.revShards) for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) least = Math.min(least, segment(t[i], s.p[k], s.p[(k + 1) % 3]), segment(s.p[i], t[k], t[(k + 1) % 3]));
  assert.ok(least >= 34 - 1e-3, `離每一片露出來的都至少 34 點（${least.toFixed(1)}）`); assert.ok(share > 0.35 && share < 0.59, `藏得到的有四成左右（${share.toFixed(2)}）`);
  const again = given; p.step(); assert.equal(given, again, '同一份，不重算');
  const back = (what, act) => { assert.ok(given, what); act(); assert.equal(given, null, `${what}：當下就還回去，不等下一格`); };
  back('換尺寸', () => { p.log.offsetWidth = 420; p.resize(); }); p.step(); p.step(); p.step(); assert.ok(given && given !== again, '新尺寸另算一份');
  back('切走', () => { p.document.visibilityState = 'hidden'; p.step(); }); p.document.visibilityState = 'visible'; p.listeners.get('visibilitychange')(); p.step(); p.step(); p.step(); assert.ok(given, '回來再給');
  ready = false; p.step(); assert.equal(given, null, '舞台還沒有畫面'); ready = true; p.step(); assert.ok(given);
  p.step(500); back('往全開', () => p.button.click()); settle(); assert.equal(e.state().level, 'full'); assert.equal(given, null, '全開：沒有東西蓋著'); p.step(500); p.button.click(); settle(); e.open(true); settle(); p.step(500); assert.equal(e.state().level, 'half'); back('關眼', () => e.close());
}

const shipped = await load(UNSEEN), PANES = read('odin-hunt-panes.mjs'), panesOf = load;
function panes({ createPanes }) { // 小格：半透明的、沒有貼圖的、貼圖沒畫滿的
  const gl = new Proxy({ drawingBufferWidth: 1000, drawingBufferHeight: 2000 }, { get: (t, k) => (k in t ? t[k] : { getParameter: () => [0, 0, 0, 0], isEnabled: () => false, getProgramParameter: () => true, isContextLost: () => false, createTexture: () => ({}), createFramebuffer: () => ({}), createProgram: () => ({}), createShader: () => ({}), createVertexArray: () => ({}), createBuffer: () => ({}) }[k] ?? (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => {})) });
  const p = createPanes(), full = [[0, 1000], [1000, 1000], [1000, 2000], [0, 2000]]; p.show('a', full); assert.deepEqual(p.covers(), [], '還沒有貼圖');
  p.take(gl, 'a', [0, 0, 500, 500], [0, 500, 500, 250], [500, 1000], [0, 0, 1000, 2000]); assert.deepEqual(p.covers(), [], '沒說貼在哪'); p.show('a', full); // 舊畫布 500×1000 → 主畫布 1000×2000：畫過的是 y 1000～1500
  assert.deepEqual(p.covers(), [{ poly: full, box: [0, 1000, 1000, 1500] }], '框＝真的畫過的那一段（框外會透出主畫面）');
  assert.deepEqual(p.covers('a'), [], '這一幀不會再貼的那一格'); p.fade('a', 0.99); assert.deepEqual(p.covers(), [], '淡入淡出：看得到後面'); p.fade('a', 1); assert.equal(p.covers().length, 1); p.show('a', null); assert.deepEqual(p.covers(), [], '這一格不貼');
}

test('蓋住的形狀：每一條看得到的邊往內縮，貼著畫布邊的不縮', () => shapes(shipped));
test('開不開：讀得遠的、沒說讀多遠的後製在跑就整張照畫；GL 狀態原樣還；只上傳一次', () => gate(shipped));
test('半開眼：走完才給、一動就當下收回；離露出來的每一片都夠遠', () => half());
// 預設關：每格做的事和沒有這個功能時一模一樣
function off(mod) {
  const plain = { prepare() {}, clean() {}, register() {} }, was = { ...plain }, unseen = mod.installUnseen({ PostProcess: plain, track() { assert.fail('關著不該問狀態'); } }); assert.equal(unseen.on, false, '沒有網址參數＝關'); assert.equal(plain.prepare, was.prepare, 'prepare 是原來那一個'); assert.equal(plain.clean, was.clean);
  const pass = { isActive() { return true; } }, ask = pass.isActive; plain.register(pass, null); assert.equal(pass.isActive, ask, '後製模組沒被包'); unseen.warm({ createProgram() { assert.fail('關著不該編'); } });
  const r = rig(mod, false), sq = [{ poly: [[0, 0], [100, 0], [100, 50], [0, 50]], box: [0, 0, 200, 100] }], m = r.module(true, () => 0), own = m.isActive, { prepare } = r.PostProcess; r.unseen.keep(new Float32Array(6)); r.unseen.next(sq, 200, 100); assert.deepEqual([r.frame(), r.calls], [[], []], '一個 GL 指令都沒有');
  r.unseen.turn(true); assert.equal(r.frame().length, 1, '打開：之前登記過的後製也認得'); m.reach = undefined; assert.equal(r.frame().length, 0); r.unseen.turn(false); assert.equal(r.PostProcess.prepare, prepare, '再關：還回原來那一個'); assert.equal(m.isActive, own); assert.deepEqual(r.frame(), []);
}
test('預設關：prepare、後製模組、GL 指令和沒有這個功能時相同；開了再關也還原', () => off(shipped));
test('預設關：半開的眼睛連算都不算', () => {
  let asked = 0; const spy = POST.replace('function hiddenTriangles(gap) {', 'function hiddenTriangles(gap) { globalThis.__asked();'); assert.notEqual(spy, POST); globalThis.__asked = () => { asked++; };
  vm.runInThisContext(spy, { filename: 'odin-eye-post.js' }); vm.runInThisContext(EYE, { filename: 'odin-eye.js' }); const p = fixtureModule.exports.fixture(); Object.assign(globalThis, p.globals);
  const e = globalThis.roOdinEye.mount({ ...p.options, legacyScene: () => stage }), stage = { canvas: p.element('canvas'), active: () => true, ready: () => true, size() {}, syncVolume() {}, music() {}, away() {} }; e.open(true); for (let i = 0; i < 260; i++) { p.step(); p.calls.length = 0; } assert.equal(e.state().level, 'half'); assert.equal(asked, 0); delete globalThis.__asked;
});
test('小格：只算不透明、真的貼滿的那一塊', async () => panes(await panesOf(PANES)));
const EYES = [
  ['動畫中就給', 'eye', 'hideFrom(rbl.unseen && was && !st.full', 'hideFrom(rbl.unseen && !st.full'], ['往全開沒收回', 'eye', '      hideFrom(null); const t = now(); motionValue', '      const t = now(); motionValue'], ['換尺寸沒收回', 'eye', 'st.settled = st.still = false; hideFrom(null);', 'st.settled = st.still = false;'], ['關眼、切走沒收回', 'eye', '      hideFrom(null);\n', ''],
  ['沒有留邊', 'post', 'const clear = (p, q) => p.every(', 'const clear = (p, q) => true || p.every('], ['換尺寸沿用舊的', 'post', 'if (hiddenOf === f && hiddenGap === gap)', 'if (hiddenOf)'],
];
const swap = (text, from, to) => { assert.equal(text.split(from).length, 2, `錨點要剛好一處：${from}`); return text.replace(from, () => to); }, red = { code: 'ERR_ASSERTION' };
for (const [what, file, from, to] of EYES) test(`故意改壞必須紅：${what}`, () => { const text = swap(file === 'eye' ? EYE : POST, from, to); assert.throws(() => half({ [file]: text }), red); });
for (const [what, check, from, to] of [['邊緣不縮', shapes, '(rim(p, q) ? 0 : by)', '0'], ['畫布邊也縮', shapes, '(rim(p, q) ? 0 : by)', 'by'], ['沒看框', gate, 'shrink(inBox(poly, box), MARGIN', 'shrink(poly, MARGIN'], ['順逆時針弄反', shapes, 'const side = Math.sign(area)', 'const side = 1'], ['讀得遠也開', gate, '!(pass.reach?.() <= MARGIN)', 'false'], ['沒說讀多遠也開', gate, 'pass.reach?.() <= MARGIN)) return false', '(pass.reach?.() ?? 0) <= MARGIN)) return false'],
  ['顏色也寫', gate, 'gl.colorMask(false, false, false, false);', ''], ['深度遮罩沒還', gate, 'gl.depthMask(was.mask);', ''], ['顏色遮罩沒還', gate, 'gl.colorMask(true, true, true, true);', ''], ['一格的留到下一格', gate, '    frame = null;\n', ''], ['每格重傳', gate, 'if (sent.of !== list)', 'if (true)'], ['換圖沒清', gate, 'for (const pass of active.keys()) active.set(pass, false);', ''],
  ['預設開', off, "get('covered') === '1'", "get('covered') !== '1'"], ['關著也包模組', off, 'if (on) listen(pass);', 'listen(pass);'], ['關著也編', off, 'if (on) build(gl);', 'build(gl);'], ['關了沒還原', off, 'Object.assign(PostProcess, { prepare, clean });', '']])
  test(`故意改壞必須紅：${what}`, async () => { const mod = await load(swap(UNSEEN, from, to)); assert.throws(() => check(mod), red); });
for (const [what, from, to] of [['半透明也算', '(p.alpha ?? 1) >= 1', 'true'], ['沒畫過的也算', 'box: drawnBox(p)', 'box: [0, 0, 1e4, 1e4]']]) test(`故意改壞必須紅：${what}`, async () => { const mod = await panesOf(swap(PANES, from, to)); assert.throws(() => panes(mod), red); });

test('接線：主畫面之前給這一格的小格，退場的小視窗先丟掉；舞台、眼睛、換環境都接上', () => {
  const HUNT = read('odin-hunt-stage.mjs'), STAGE = read('odin-rbl-stage.mjs');
  assert.match(HUNT, /\n    if \(unseen\?\.on\) unseen\.next\(panes\.covers\(pipShown \? null : pip\), gl\.drawingBufferWidth, gl\.drawingBufferHeight\);[^\n]*\n    const out = legacy\(tick, gl\)/); assert.match(HUNT, /panes\.lost\(\); unseen\?\.contextRestored\(\);/);
  assert.match(STAGE, /const lazyPost = installLazyPost\([^;]*\); import \{ installUnseen \} from '\.\/odin-unseen\.mjs';[^;]*;? ?const unseen = installUnseen\(/, '包在緩衝池外面：清完、綁好畫面之後才寫'); assert.match(STAGE, /\.\.\.\(unseen\.on \? \{ unseen: list => unseen\.keep\(list\) \} : \{\}\)/); assert.match(STAGE, /scene: gl => lazyPost\.scene\(gl\), unseen, /);
});
test('真的顯示程式：蓋住的一點都沒畫，其餘逐點相同', { timeout: 120000 }, async () => {
  const { chromium } = await import('playwright'), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage(), out = await page.evaluate(async text => {
      const { installUnseen } = await import(URL.createObjectURL(new Blob([text], { type: 'text/javascript' }))), W = 200, H = 100, gl = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('webgl2', { depth: true, antialias: false });
      const PostProcess = { register() {}, clean() {}, prepare(g) { g.clearColor(0, 0, 0, 1); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT); } }, track = g => ({ program: g.getParameter(g.CURRENT_PROGRAM), buffer: g.getParameter(g.ARRAY_BUFFER_BINDING), vao: g.getParameter(g.VERTEX_ARRAY_BINDING), depthMask: g.getParameter(g.DEPTH_WRITEMASK) }), unseen = installUnseen({ PostProcess, track, start: true });
      const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); return x; }, P = gl.createProgram(); gl.attachShader(P, sh(gl.VERTEX_SHADER, '#version 300 es\nout vec2 v; uniform float z; void main() { vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); v = p; gl_Position = vec4(p, z, 1.0); }')); gl.attachShader(P, sh(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; in vec2 v; out vec4 o; void main() { o = vec4(fract(v * 7.0), 0.5, 0.6); }')); gl.linkProgram(P);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      const draw = () => { PostProcess.prepare(gl); gl.useProgram(P); for (const [z, mix] of [[0.9, false], [0.2, true], [-0.99, true]]) { gl.uniform1f(gl.getUniformLocation(P, 'z'), z); mix ? gl.enable(gl.BLEND) : gl.disable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLES, 0, 3); } const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
      const all = draw(); unseen.next([{ poly: [[-1, 0], [300, 0], [300, H], [-1, H]], box: [50 - 32, 0, 150 + 32, H] }], W, H); const some = draw(), back = draw(); let wrong = 0, inked = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = ((H - 1 - y) * W + x) * 4, hid = x >= 50 && x < 150; for (let k = 0; k < 3; k++) { if (hid) inked += some[i + k]; else if (some[i + k] !== all[i + k]) wrong++; } }
      return { wrong, inked, back: back.every((v, i) => v === all[i]), error: gl.getError() };
    }, UNSEEN);
    assert.deepEqual(out, { wrong: 0, inked: 0, back: true, error: 0 });
  } finally { await browser.close(); }
});
