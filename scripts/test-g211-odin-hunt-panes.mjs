// G8L-211 immersive-hunt-crash（任務條件 R4）：子畫面與小格在同一張 WebGL 畫布裡貼（odin-hunt-panes.mjs）。
// 規則：拷的是預設緩衝（最後成像：PostProcess.js:52/:73/:94）；每格只開外接框大小（舊 2D 畫布的座標，dpr 上限 2）；動到的 GL 狀態原樣還原；
// 分格結束／離開沉浸時刪貼圖（全部刪完連拷貝用的那張也刪）；context lost 後不碰舊 handle、下次用到時整套重建。
// 期望值出處：任務條件 R4 原文；GL 參數名照 WebGL2 規格。假 context 記下每個物件的配置與刪除、每個綁定與開關。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createPanes } from '../ops/ro-stack/dashboard/odin-hunt-panes.mjs';
import { trackGlState } from '../ops/ro-stack/dashboard/odin-gfx.mjs';

const W = 1170, H = 2532;
function fakeGl() {
  let id = 0, lost = false;
  const live = new Map(), calls = [];
  const s = { READ_FRAMEBUFFER_BINDING: 'legacyRead', DRAW_FRAMEBUFFER_BINDING: 'legacyDraw', ACTIVE_TEXTURE: 'TEXTURE3', TEXTURE_BINDING_2D: 'legacyTex', SAMPLER_BINDING: null,
    CURRENT_PROGRAM: 'legacyProg', VERTEX_ARRAY_BINDING: 'legacyVao', ARRAY_BUFFER_BINDING: 'legacyBuf', VIEWPORT: [0, 0, W, H], COLOR_WRITEMASK: [true, true, true, true], COLOR_CLEAR_VALUE: [0.1, 0.2, 0.3, 1], SCISSOR_BOX: [5, 6, 7, 8] };
  const on = { BLEND: true, DEPTH_TEST: true, CULL_FACE: false, SCISSOR_TEST: false, STENCIL_TEST: false };
  const tex = { TEXTURE0: 'legacyTex', TEXTURE3: 'legacyTex3' };
  const make = kind => { const o = { kind, id: ++id }; live.set(o, 0); return o; };
  let boundTex = null;
  const fns = {
    getParameter: k => (k === 'TEXTURE_BINDING_2D' ? tex[s.ACTIVE_TEXTURE] : s[k]),
    isEnabled: k => on[k], enable: k => { on[k] = true; }, disable: k => { on[k] = false; },
    activeTexture: u => { s.ACTIVE_TEXTURE = u; }, bindTexture: (_, t) => { tex[s.ACTIVE_TEXTURE] = t; boundTex = t; },
    bindFramebuffer: (target, f) => { if (target !== 'DRAW_FRAMEBUFFER') s.READ_FRAMEBUFFER_BINDING = f; if (target !== 'READ_FRAMEBUFFER') s.DRAW_FRAMEBUFFER_BINDING = f; },
    bindSampler: (_, x) => { s.SAMPLER_BINDING = x; }, useProgram: p => { s.CURRENT_PROGRAM = p; }, bindVertexArray: v => { s.VERTEX_ARRAY_BINDING = v; }, bindBuffer: (_, b) => { s.ARRAY_BUFFER_BINDING = b; },
    viewport: (...v) => { s.VIEWPORT = v; }, scissor: (...v) => { s.SCISSOR_BOX = v; }, clear: () => calls.push(['clear', on.SCISSOR_TEST, [...s.SCISSOR_BOX]]), blitFramebuffer: (...a) => calls.push(['blit', ...a.slice(0, 8)]), colorMask: (...v) => { s.COLOR_WRITEMASK = v; }, clearColor: (...v) => { s.COLOR_CLEAR_VALUE = v; },
    createTexture: () => make('tex'), createFramebuffer: () => make('fb'), createBuffer: () => make('buf'), createVertexArray: () => make('vao'), createProgram: () => make('prog'), createShader: () => make('shader'),
    texImage2D: (_t, _l, _f, w, h) => { live.set(boundTex, w * h * 4); calls.push(['texImage2D', w, h]); },
    deleteTexture: t => { if (lost) calls.push(['deleteAfterLost']); live.delete(t); },
    copyTexSubImage2D: (...a) => calls.push(['copy', s.READ_FRAMEBUFFER_BINDING, ...a.slice(2)]),
    drawArrays: () => calls.push(['draw', s.DRAW_FRAMEBUFFER_BINDING, on.BLEND, on.DEPTH_TEST, s.CURRENT_PROGRAM?.kind, tex.TEXTURE0]),
    getProgramParameter: () => { calls.push(['linkStatus']); return true; }, linkProgram: () => calls.push(['link']), getUniformLocation: (_, k) => k, getAttribLocation: () => 0, isContextLost: () => lost,
  };
  const gl = new Proxy({ drawingBufferWidth: W, drawingBufferHeight: H }, { get: (t, k) => (k in t ? t[k] : fns[k] ?? (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => {})) });
  const snapshot = () => JSON.stringify({ s, on, tex });
  return { gl, live, calls, snapshot, lose: () => { lost = true; }, restore: () => { lost = false; } };
}
const texBytes = f => [...f.live].filter(([o]) => o.kind === 'tex').reduce((a, [, b]) => a + b, 0);
// 一格 5 格分格的小格：主畫布 dpr 3，舊 2D 畫布 dpr 2（780×1688），目的框＝那一格的外接框
const CELL = { crop: [300.6, 900.3, 420.9, 600.45], dest: [400.4, 200.2, 280.9, 400.3], L: [780, 1688], R: [0, 0, W, H] };

void test('panes: the copy reads the default framebuffer, sized to the box only; every GL binding and switch is given back as found', () => {
  const f = fakeGl(), p = createPanes(), before = f.snapshot();
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R);
  assert.equal(f.snapshot(), before, 'state after take');
  const copy = f.calls.find(c => c[0] === 'copy');
  assert.deepEqual(copy, ['copy', null, 0, 0, 299, H - 1502, 424, 603], 'default framebuffer (null), the crop rounded out plus 1 px each side (x 299..723, rows 1030..1633 bottom-up): a fractional edge samples the real neighbour row');
  assert.deepEqual(f.calls.filter(c => c[0] === 'texImage2D').at(-1), ['texImage2D', 282, 401], 'the cell\'s own texture: its box in the old 2D canvas (dpr 2), not the screen');
  p.show('c1', [[10, 10], [500, 10], [500, 900], [10, 900]]);
  p.draw(f.gl);
  assert.equal(f.snapshot(), before, 'state after draw');
  assert.deepEqual(f.calls.filter(c => c[0] === 'draw').at(-1).slice(0, 5), ['draw', null, false, false, 'prog'], 'pasted on the screen, no blend, no depth test');
});

void test('panes (phone-std 8c): on a phone the pane was drawn into the scene buffer (its canvas has no depth): the copy reads that one, and the bindings still go back', () => {
  const f = fakeGl(), p = createPanes(), before = f.snapshot();
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R, 'sceneBuffer');
  assert.equal(f.snapshot(), before, 'state after take');
  assert.deepEqual(f.calls.find(c => c[0] === 'copy'), ['copy', 'sceneBuffer', 0, 0, 299, H - 1502, 424, 603], 'the same box, from the scene buffer');
});

// G8L-211 iphone-hang 18:00（Fable 第二意見 D）：kept() 每格每幀約 18 個 getParameter／isEnabled，Chrome／WebKit 要等 GPU 程序同步。
// 給了 odin-gfx 的 trackGlState，take／draw 一次都不查，還原後的狀態和查 GL 的版本一樣。
void test('panes (iphone-hang): with odin-gfx trackGlState, take and draw ask GL nothing and still give every binding and switch back', () => {
  const f = fakeGl(), raw = f.gl.getParameter;
  let asked = 0; // FRAMEBUFFER_BINDING is DRAW_FRAMEBUFFER_BINDING in WebGL2 (one enum); the fake keeps the DRAW name
  f.gl.getParameter = k => { asked++; return raw(k === 'FRAMEBUFFER_BINDING' ? 'DRAW_FRAMEBUFFER_BINDING' : k); };
  const isOn = f.gl.isEnabled; f.gl.isEnabled = k => { asked++; return isOn(k); };
  trackGlState(f.gl);
  const p = createPanes({ track: trackGlState }), before = f.snapshot();
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R); // the first take builds the program: its link status is asked once (prepare / build)
  asked = 0;
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R);
  assert.equal(f.snapshot(), before, 'state after take');
  p.show('c1', [[10, 10], [500, 10], [500, 900], [10, 900]]); p.draw(f.gl);
  assert.equal(f.snapshot(), before, 'state after draw');
  assert.equal(asked, 0, 'no getParameter / isEnabled in a frame');
  Object.assign(f.gl, { bindTexture: f.gl.bindTexture }); f.gl.activeTexture('TEXTURE0'); f.gl.bindTexture('TEXTURE_2D', 'other'); f.gl.activeTexture('TEXTURE3');
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R);
  assert.equal(JSON.parse(f.snapshot()).tex.TEXTURE0, 'other', 'a binding changed by Legacy since is the one given back');
});

void test('panes: hidden or not yet taken is not pasted; the comic ending frees every texture, the scratch one too', () => {
  const f = fakeGl(), p = createPanes();
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R); p.take(f.gl, 'c2', CELL.crop, CELL.dest, CELL.L, CELL.R);
  const draws = () => f.calls.filter(c => c[0] === 'draw' && c[1] === null).length;
  p.draw(f.gl); assert.equal(draws(), 0, 'nothing shown yet');
  p.show('c1', [[0, 0], [1, 0], [1, 1]]); p.show('c3', [[0, 0], [1, 0], [1, 1]]); p.draw(f.gl); assert.equal(draws(), 1, 'only the taken and shown one');
  p.show('c1', null); p.draw(f.gl); assert.equal(draws(), 1, 'hidden: not pasted');
  assert.ok(texBytes(f) > 0);
  p.drop(f.gl, 'c1'); assert.equal(p.count(), 1);
  p.drop(f.gl, 'c2'); assert.equal(p.count(), 0); assert.equal(texBytes(f), 0, 'all gone, the scratch copy too');
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R); p.drop(f.gl); assert.equal(texBytes(f), 0, 'drop() with no key: everything (leaving immersive)');
});

void test('panes: 10 comics on and off end at the same bytes; a cell keeps what it showed outside a new box (the old 2D canvas did), growing to the union only', () => {
  const f = fakeGl(), p = createPanes(), base = texBytes(f);
  for (let i = 0; i < 10; i++) { for (const k of ['c1', 'c2', 'c3', 'c4']) p.take(f.gl, k, CELL.crop, CELL.dest, CELL.L, CELL.R); p.drop(f.gl); assert.equal(texBytes(f), base, `round ${i + 1}`); }
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R); const one = texBytes(f), made = f.calls.filter(c => c[0] === 'texImage2D').length;
  p.take(f.gl, 'c1', CELL.crop, [450, 250, 100, 100], CELL.L, CELL.R);
  assert.equal(f.calls.filter(c => c[0] === 'clear').length, 0, 'never cleared: a pixel whose centre is outside the box keeps what it showed (Chrome clearRect+drawImage on a fractional box, tools/fracdest.mjs)');
  assert.deepEqual(f.calls.filter(c => c[0] === 'draw').at(-1).slice(1, 3), [f.calls.filter(c => c[0] === 'draw').at(-1)[1], false], 'into the texture, no blend: the shader keeps pixels whose centre is outside the box');
  assert.equal(texBytes(f), one, 'a box inside: the same texture'); assert.equal(f.calls.filter(c => c[0] === 'texImage2D').length, made);
  p.take(f.gl, 'c1', CELL.crop, [300, 200.2, 100, 100], CELL.L, CELL.R);
  assert.deepEqual(f.calls.filter(c => c[0] === 'texImage2D').at(-1), ['texImage2D', 382, 401], 'grown to the union (x 300..682, y 200..601)');
  assert.deepEqual(f.calls.filter(c => c[0] === 'blit').at(-1), ['blit', 0, 0, 282, 401, 100, 0, 382, 401], 'what it showed, moved over at its place');
  assert.equal(texBytes(f), one + 100 * 401 * 4 + 0, 'the smaller one freed (one cell texture + the scratch copy)');
});

void test('panes: after a context loss the old handles are never touched, and the next take builds everything again', () => {
  const f = fakeGl(), p = createPanes();
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R);
  const progs = () => [...f.live.keys()].filter(o => o.kind === 'prog').length;
  f.lose(); p.drop(f.gl, 'c1'); // lost but the event not handled yet (it comes as a task)
  p.lost(); p.drop(f.gl);
  assert.equal(f.calls.filter(c => c[0] === 'deleteAfterLost').length, 0, 'no delete on dead handles');
  f.restore(); const n = progs();
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R); p.show('c1', [[0, 0], [1, 0], [1, 1]]); p.draw(f.gl);
  assert.equal(progs(), n + 1, 'a new program'); assert.equal(p.count(), 1);
});

void test('panes: overlapping cells while they morph: the first cell goes on last (on top), as the old 2D canvases stacked (each canvas.after the scene)', () => {
  const f = fakeGl(), p = createPanes(), tri = [[0, 0], [1, 0], [1, 1]];
  for (const k of ['c3', 'c1', 'c2']) p.take(f.gl, k, CELL.crop, CELL.dest, CELL.L, CELL.R); // taken in the director's order, not the cells'
  const texOf = k => { const before = f.calls.length; p.show(k, tri, null, 0); p.draw(f.gl); const d = f.calls.slice(before).filter(c => c[0] === 'draw' && c[1] === null); p.show(k, null); return d.at(-1)[5]; };
  const ids = Object.fromEntries(['c1', 'c2', 'c3'].map(k => [k, texOf(k)]));
  p.show('c1', tri, null, -0); p.show('c2', tri, null, -1); p.show('c3', tri, null, -2);
  const from = f.calls.length; p.draw(f.gl);
  assert.deepEqual(f.calls.slice(from).filter(c => c[0] === 'draw' && c[1] === null).map(c => c[5]), [ids.c3, ids.c2, ids.c1]);
});

void test('panes: prepare (entering immersive) only sends the compile and link; the first take asks for the result once and does not compile again', () => {
  const f = fakeGl(), p = createPanes(), n = k => f.calls.filter(c => c[0] === k).length;
  p.prepare(f.gl);
  assert.deepEqual([n('link'), n('linkStatus')], [1, 0], 'no wait for the link while entering');
  p.prepare(f.gl); assert.equal(n('link'), 1, 'once');
  p.take(f.gl, 'c1', CELL.crop, CELL.dest, CELL.L, CELL.R);
  assert.deepEqual([n('link'), n('linkStatus')], [1, 1], 'first use: the result, no second compile');
  p.lost(); p.prepare(f.gl); assert.equal(n('link'), 2, 'context lost: compiled again on the next entry');
});

void test('panes: 子畫面淡入淡出（g211-hunt-rail，使用者 12/22）：不透明度 <1 才開混色，1 時照舊直接蓋；混色狀態做完還原', () => {
  const f = fakeGl(), p = createPanes(), uniforms = [], blends = []; f.gl.uniform1f = (k, v) => uniforms.push([k, v]); f.gl.blendFuncSeparate = (...a) => blends.push(a);
  p.take(f.gl, 'pip', CELL.crop, CELL.dest, CELL.L, CELL.R); p.show('pip', [[10, 10], [500, 10], [500, 900], [10, 900]]);
  const paste = alpha => { p.fade('pip', alpha); uniforms.length = blends.length = 0; const before = f.snapshot(); p.draw(f.gl); assert.equal(f.snapshot(), before, `state after draw at ${alpha}`); return [f.calls.filter(c => c[0] === 'draw').at(-1)[2], uniforms.filter(([k]) => k === 'uAlpha').at(-1)[1], blends]; };
  const half = paste(0.5); assert.deepEqual(half.slice(0, 2), [true, 0.5]); assert.deepEqual(half[2][0], ['SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA', 'ZERO', 'ONE']); assert.equal(half[2].length, 2, 'then given back');
  assert.deepEqual(paste(1).slice(0, 2), [false, 1]); p.fade('none', 0.5);
});

void test('panes（camera-polish，離場中擊殺的放大）：給了 room，那一格的貼圖與拷貝用的那張一次開到最大，放大、縮回的每一幀都不再重配；沒給照舊', () => {
  const run = make => { const f = fakeGl(), p = make(), room = [0, 0, 524, 795], allocs = () => f.calls.filter(c => c[0] === 'texImage2D').length;
    const frame = (k, r) => { const w = Math.round(312 * k), h = Math.round(473 * k); p.take(f.gl, 'pip', [0, H - h, w, h], [0, 0, w, h], [w, h], [500, 160, w * 1.5, h * 1.5], null, r); };
    frame(1, null); assert.deepEqual(f.calls.filter(c => c[0] === 'texImage2D').at(-1), ['texImage2D', 312, 473], '平常：只開自己那麼大');
    const small = allocs(); frame(1.02, room); assert.deepEqual(f.calls.filter(c => c[0] === 'texImage2D').slice(small).map(c => c.slice(1)).sort(), [[524, 795], [526, 797]], '開始放大：兩張各重開一次，直接開到最大');
    const n = allocs(); for (let k = 1; k <= 1.68; k += 0.02) frame(k, room); for (let k = 1.68; k >= 1; k -= 0.02) frame(k, room); frame(1, null); assert.equal(allocs(), n, `放大與縮回之間又配了 ${allocs() - n} 次`);
    p.drop(f.gl, 'pip'); assert.equal(texBytes(f), 0, '收起時兩張都還'); };
  run(createPanes);
  const wrap = edit => () => { const p = createPanes(); return { ...p, take: (...a) => p.take(...edit(a)) }; };
  for (const [name, edit] of [['沒有 room', a => a.slice(0, 7)], ['只開一半', a => [...a.slice(0, 7), a[7] && a[7].map(v => v / 2)]]]) assert.throws(() => run(wrap(edit)), assert.AssertionError, `變異沒被抓到：${name}`);
});

// FPS-1（使用者 12/23：忽然卡）：漫畫展開時，每一格的貼圖以前每一幀重開一張更大的再搬過去；現在知道它最後多大（room），一次開好。畫面要和不給 room（＝以前的做法）逐點相同
// （貼圖大小不同，取樣座標的捨入差一點點：允許滿分 255 裡差 1；真顯示卡 162 幀裡只有 69 個數值差 1）。
// 真的 WebGL、真的版型與變形（odin-hunt-comic.mjs createComic：裂開→展開→碎裂→合一），一幀畫一格、其他格留著舊的，和舞台 comicDraw 同一個順序。mutate：改壞給 room 的那一邊。
const code = file => readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), asUrl = text => `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`;
async function unfold(page, mutate = text => text) {
  return page.evaluate(async ([plain, roomy, comicUrl]) => {
    const { LAYOUTS, bbox, createComic, inset } = await import(comicUrl), CW = 60, CH = 130, W = CW * 3, H = CH * 3, LW = CW * 2, LH = CH * 2; // 手機三倍密度；小格的座標兩倍
    const side = async (url, withRoom) => {
      const gl = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('webgl2', { alpha: false, preserveDrawingBuffer: true }), panes = (await import(url)).createPanes(), made = { count: 0, bytes: 0 }, tex = gl.texImage2D; let last = [], turn = 0;
      gl.texImage2D = (...a) => { made.count++; made.bytes += a[3] * a[4] * 4; return tex.apply(gl, a); };
      // 一張看得出位置的假畫面：棋盤格，顏色跟著是哪一格、第幾幀
      const paint = (w, h, k, t) => { gl.enable(gl.SCISSOR_TEST); for (let y = 0; y < 8; y++) for (let x = 0; x < 6; x++) { gl.scissor(Math.floor(w * x / 6), Math.floor(h * y / 8), Math.ceil(w / 6), Math.ceil(h / 8)); gl.clearColor(((x * 5 + k * 3 + t) % 11) / 10, ((y * 3 + k * 7) % 9) / 8, ((x + y + t) % 5) / 4, 1); gl.clear(gl.COLOR_BUFFER_BIT); } gl.disable(gl.SCISSOR_TEST); };
      const box = (poly, pad = 0) => { const [x0, y0, x1, y1] = bbox(poly); return [x0 * LW - pad, y0 * LH - pad, Math.max(1, (x1 - x0) * LW) + 2 * pad, Math.max(1, (y1 - y0) * LH) + 2 * pad]; };
      return { made, frame(out, t) {
        const polys = out.panels.map(p => inset(p.poly, 2.5, CW, CH)), n = polys.length;
        if (n > 1) { let i = out.panels.findIndex((p, j) => j > 0 && last[j] !== p.role); if (i < 0) i = 1 + turn++ % (n - 1); last[i] = out.panels[i].role;
          const dest = box(polys[i]), w = Math.min(W, Math.max(1, Math.round(dest[2]))), h = Math.min(H, Math.max(1, Math.round(dest[3]))), goal = LAYOUTS[out.id]?.panels[i]?.poly;
          paint(w, h, i, t); panes.take(gl, i, [0, H - h, w, h], dest, [LW, LH], [0, 0, W, H], null, withRoom && goal ? box(goal, 6) : null); }
        paint(W, H, 9, t); for (let i = 1; i < 5; i++) panes.show(i, i < n ? polys[i].map(([x, y]) => [x * W, y * H]) : null, null, -i); panes.draw(gl);
        const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; } };
    };
    const a = await side(plain, false), b = await side(roomy, true), comic = createComic({ now: 0, left: 5000, n: 5, land: false }); let worst = 0, frames = 0, cells = 0;
    for (let t = 0; t < 6000; t += 33) { if (t > 5200) comic.kill(t); const out = comic.frame(t); if (out.done) break; const p = a.frame(out, frames), q = b.frame(out, frames); let d = 0; for (let i = 0; i < p.length; i++) if (Math.abs(p[i] - q[i]) > 1) d++; worst = Math.max(worst, d); cells = Math.max(cells, out.panels.length); frames++; }
    return { worst, frames, cells, before: a.made, after: b.made };
  }, [asUrl(code('odin-hunt-panes.mjs')), asUrl(mutate(code('odin-hunt-panes.mjs'))), asUrl(code('odin-hunt-comic.mjs'))]);
}
void test('panes（FPS-1）：漫畫展開時每格的貼圖一次開到最後的大小，不再每一幀重開；畫面和以前一樣（真的 WebGL）', { timeout: 180000 }, async () => {
  const { chromium } = await import('playwright'), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage(), out = await unfold(page), brief = JSON.stringify(out);
    assert.deepEqual([out.worst, out.cells], [0, 5], `每一幀都一樣：${brief}`); assert.ok(out.frames > 100, brief);
    assert.ok(out.after.count <= 14 && out.before.count > 40, `開貼圖的次數：${brief}`); assert.ok(out.after.bytes * 2 < out.before.bytes, `新配的量：${brief}`); // 14：四格 × 三個版型＋拷貝用的那張最多兩次。33 毫秒一格的比例；手機大小、每秒 60 格是最多的一秒 43～69 → 10～15 MB
    const swap = (from, to) => text => { assert.equal(text.split(from).length, 2, '變異錨點'); return text.replace(from, () => to); };
    for (const [name, mutate] of [['沒畫過的地方也貼', swap('g.uniform4f(u.uD, ...V); g.uniform4f(u.uSrc, (V[0] - O[0]) / w, (V[1] - O[1]) / h, V[2] / w, V[3] / h);', 'g.uniform4f(u.uD, ...O); g.uniform4f(u.uSrc, 0, 0, 1, 1);')], ['邊上混進沒畫過的', swap('g.uniform2f(u.uPad, 0.5 / V[2], 0.5 / V[3]);', 'g.uniform2f(u.uPad, 0, 0);')]])
      assert.ok((await unfold(page, mutate)).worst > 0, `改壞要看得出來：${name}`);
    console.log(brief);
  } finally { await browser.close(); }
});
