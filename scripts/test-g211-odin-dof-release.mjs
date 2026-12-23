// G8L-211 immersive-hunt-crash（FINDINGS #1）：景深不畫的時候，它多配的 GPU 記憶體要放掉。
// 規則：深度貼圖（DEPTH24，Legacy DEPTH16 renderbuffer 的兩倍大）只在沉浸開著時掛在 Legacy 的後製緩衝上，其餘時間換回 Legacy 自己的
// DEPTH16 renderbuffer（vendor/rbl/Renderer/Effects/PostProcess.js:292-296）；關著時半解析度模糊緩衝也放掉。開回來時照舊讀得到深度。
// 畫質平衡器（odin-balance.mjs，使用者 12/22）收到 0 時整趟不畫，但緩衝留著：回來那一格不重配（工作單 9f「換等級不准重配大貼圖」）。
// 期望值出處：位元組＝寬×高×每像素位元組（DEPTH24 以 4、DEPTH16 以 2、RGBA8 以 4 計，同 WebGL 規格的格式大小）。
// 假 context 記下每個物件的配置與刪除（installDof 只呼叫 WebGL 方法、讀常數）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { installDof as real } from '../ops/ro-stack/dashboard/odin-dof.mjs';

const W = 1170, H = 2532; // 390×844 × DPR 3
const BPP = { DEPTH_COMPONENT24: 4, DEPTH_COMPONENT16: 2, RGBA8: 4, RGB: 4 };

function world(opts = {}, installDof = real) {
  const live = new Map(), state = { tex: null, rb: null, fb: null, attach: new Map(), peak: 0, u: {} };
  const high = () => { state.peak = Math.max(state.peak, [...live.values()].reduce((a, b) => a + b, 0)); };
  let id = 0;
  const make = kind => { const o = { kind, id: ++id }; live.set(o, 0); return o; };
  const gone = o => { if (o) live.delete(o); };
  const gl = new Proxy({ drawingBufferWidth: W, drawingBufferHeight: H }, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k !== 'string' || /^[A-Z0-9_]+$/.test(k)) return k; // constants: their own names
      return {
        createTexture: () => make('tex'), createRenderbuffer: () => make('rb'), createFramebuffer: () => make('fb'), createBuffer: () => make('buf'),
        bindTexture: (_, o) => { state.tex = o; }, bindRenderbuffer: (_, o) => { state.rb = o; }, bindFramebuffer: (_, o) => { state.fb = o; },
        texImage2D: (_t, _l, fmt, w, h) => { if (state.tex && live.has(state.tex)) live.set(state.tex, w * h * (BPP[fmt] ?? 4)); high(); },
        renderbufferStorage: (_t, fmt, w, h) => { if (state.rb && live.has(state.rb)) live.set(state.rb, w * h * (BPP[fmt] ?? 4)); high(); },
        framebufferTexture2D: (_t, at, _tt, o) => { state.attach.set(`${state.fb?.id}:${at}`, o); },
        framebufferRenderbuffer: (_t, at, _rt, o) => { state.attach.set(`${state.fb?.id}:${at}`, o); },
        deleteTexture: gone, deleteRenderbuffer: gone, deleteFramebuffer: gone, deleteBuffer: gone,
        isTexture: o => live.has(o), isRenderbuffer: o => live.has(o), isFramebuffer: o => live.has(o),
        checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE', uniform1f: (at, v) => { state.u[at] = v; },
      }[k] ?? (() => null);
    },
  });
  // Legacy's own createFramebuffer (PostProcess.js:261-315): an RGB colour texture and a DEPTH16 renderbuffer, the old one's freed first.
  let pass = null;
  const PostProcess = {
    createFramebuffer(g, w, h, old) {
      if (old) { for (const o of [old.texture, old.rbo, old.framebuffer]) if (o && live.has(o)) live.delete(o); }
      const framebuffer = g.createFramebuffer(); g.bindFramebuffer('FRAMEBUFFER', framebuffer);
      const texture = g.createTexture(); g.bindTexture('TEXTURE_2D', texture); g.texImage2D('TEXTURE_2D', 0, 'RGB', w, h, 0, 'RGB', 'UNSIGNED_BYTE', null);
      g.framebufferTexture2D('FRAMEBUFFER', 'COLOR_ATTACHMENT0', 'TEXTURE_2D', texture, 0);
      const rbo = g.createRenderbuffer(); g.bindRenderbuffer('RENDERBUFFER', rbo); g.renderbufferStorage('RENDERBUFFER', 'DEPTH_COMPONENT16', w, h);
      g.framebufferRenderbuffer('FRAMEBUFFER', 'DEPTH_ATTACHMENT', 'RENDERBUFFER', rbo);
      g.bindFramebuffer('FRAMEBUFFER', null);
      return { framebuffer, texture, rbo, width: w, height: h };
    },
    register: m => { pass = m; }, restartModules() {}, beforeRenderPass() {}, afterRenderPass() {},
  };
  const program = () => ({ attribute: { aPosition: 0 }, uniform: new Proxy({}, { get: (_, k) => `u:${String(k)}` }) });
  const dof = installDof({ gl, PostProcess, amount: opts.amount, layered: opts.layered, createProgram: program });
  pass.init(gl);
  const bytes = () => [...live.values()].reduce((a, b) => a + b, 0);
  const depthOf = fbo => state.attach.get(`${fbo.framebuffer.id}:DEPTH_ATTACHMENT`);
  // Legacy's PostProcess.validateBuffers: two full-size ping-pong buffers.
  const fbos = [PostProcess.createFramebuffer(gl, W, H, null), PostProcess.createFramebuffer(gl, W, H, null)];
  const untold = state.attach.get(`${fbos[0].framebuffer.id}:DEPTH_ATTACHMENT`)?.kind; // before the stage's first set(): as before R2
  if (!opts.untold) dof.set(false); // the stage: installed on its first on/off (odin-cinema-stage.mjs:154-155)
  const frame = (mode = 2) => { dof.aim({ mode, strength: mode ? 1 : 0 }); pass.render(gl, fbos[0].texture, null); };
  const peakFrom = () => { state.peak = bytes(); return () => state.peak; }; // peakFrom() then read(): the most bytes held at once since
  return { gl, live, PostProcess, dof, pass, fbos, bytes, depthOf, frame, untold, peakFrom, strength: () => state.u['u:uStrength'] };
}

const depth24 = W * H * 4, depth16 = W * H * 2, halves = 2 * Math.ceil(W / 2) * Math.ceil(H / 2) * 4;

void test('dof release: off holds Legacy\'s own DEPTH16 renderbuffer; on puts the depth texture in; off again gives every extra byte back', () => {
  const w = world(), base = w.bytes();
  assert.equal(w.depthOf(w.fbos[0]).kind, 'rb', 'off: Legacy\'s renderbuffer on the buffer');
  w.dof.set(true); w.frame(2);
  assert.equal(w.depthOf(w.fbos[0]).kind, 'tex', 'on: the depth texture the pass reads');
  assert.equal(w.bytes() - base, 2 * (depth24 - depth16) + halves, 'on: two depth textures in place of two renderbuffers, and the two half-size blur buffers');
  w.dof.set(false);
  assert.equal(w.depthOf(w.fbos[0]).kind, 'rb', 'off: a renderbuffer back on the buffer (the scene keeps its depth test)');
  assert.equal(w.bytes(), base, 'off: back to the bytes before');
});

// G8L-211 iphone-hang 17:15（使用者：一按狩獵沉浸就卡死）：換深度時先刪舊的再建新的；舊寫法先建後刪，兩組各多一份深度（DPR3 全螢幕約 +27 MB 的瞬間峰值）。
void test('dof release (iphone-hang): swapping the depth never holds the old and the new at once (on, off)', () => {
  const w = world(), base = w.bytes();
  let read = w.peakFrom(); w.dof.set(true); w.frame(2);
  assert.equal(read(), w.bytes(), 'on: the peak is the end state (renderbuffer freed before the depth texture is made)');
  const on = w.bytes(); read = w.peakFrom(); w.dof.set(false);
  assert.ok(read() <= on, 'off: never above the state before');
  assert.equal(w.bytes(), base);
});

void test('dof release: 10 times on and off, the same bytes every time; on again the depth path still reads its depth texture', () => {
  const w = world(), base = w.bytes();
  w.dof.set(true); w.frame(2); const on = w.bytes(), objects = w.live.size;
  for (let i = 0; i < 10; i++) {
    w.dof.set(false); assert.equal(w.bytes(), base, `off #${i + 1}`);
    w.dof.set(true); w.frame(2); assert.equal(w.bytes(), on, `on #${i + 1}`);
  }
  assert.equal(w.dof.diagnostics().depth, 2, 'both buffers carry a depth texture while on');
  assert.equal(w.live.size, objects, 'no object left behind');
});

void test('dof release: the quality balancer (odin-balance.mjs) scales the look and stands the pass down at 0; ten times over, not one buffer freed or made again; off still gives everything back', () => {
  let amount = 1; const w = world({ amount: () => amount }), base = w.bytes();
  w.dof.set(true); w.frame(2); assert.deepEqual([w.pass.isActive(), w.strength()], [true, 1]);
  const kept = [...w.live.keys()], on = w.bytes();
  for (let i = 0; i < 10; i++) {
    amount = 0.25; w.frame(2); assert.equal(w.strength(), 0.25, 'fading: the look times the amount');
    amount = 0; assert.equal(w.pass.isActive(), false, 'at 0 the pass is not drawn at all');
    amount = 1; w.frame(2); assert.deepEqual([w.pass.isActive(), w.strength()], [true, 1], 'back exactly');
  }
  assert.deepEqual([...w.live.keys()], kept); assert.equal(w.bytes(), on);
  amount = 0; w.dof.set(false); assert.equal(w.bytes(), base, 'off while at 0: nothing above the start');
});

void test('dof release: a buffer Legacy freed itself (restart / clean) is let go, not touched again', () => {
  const w = world();
  w.dof.set(true);
  w.gl.deleteTexture(w.fbos[0].texture);
  const before = w.depthOf(w.fbos[0]);
  w.dof.set(false);
  assert.equal(w.depthOf(w.fbos[0]), before, 'the freed buffer is not rewired');
  assert.equal(w.depthOf(w.fbos[1]).kind, 'rb', 'the live one is');
  assert.equal([...w.live.keys()].filter(o => o.kind === 'tex' && w.live.get(o) === W * H * 4 && o !== w.fbos[1].texture).length, 0, 'its depth texture freed with it');
});

void test('dof release: before the stage first says on or off, Legacy buffers get the depth texture as before (a caller that draws depth first still reads it)', () => {
  const w = world({ untold: true });
  assert.equal(w.untold, 'tex');
  w.dof.set(true); w.frame(2);
  assert.equal(w.depthOf(w.fbos[0]).kind, 'tex', 'on: the same depth texture, its content kept');
  w.dof.set(false);
  assert.equal(w.depthOf(w.fbos[0]).kind, 'rb', 'off: released from then on');
});

// iphone-hang（接 #911 換新 WebGL 環境，odin-rbl-context.mjs）：舊環境的物件全不在了；contextRestored 放掉半解析度模糊緩衝、重建四邊形，下一幀照常重建
void test('dof release (iphone-hang): a new context (#911) -> contextRestored lets the old blur buffers go and makes a new quad; the next frame builds the blur again', () => {
  const w = world();
  w.dof.set(true); w.frame(2);
  w.live.clear(); // the phone took the context back: nothing of the old one is alive
  w.dof.contextRestored();
  assert.deepEqual([...w.live.keys()].map(o => o.kind), ['buf'], 'a new quad, nothing else yet');
  w.frame(2);
  assert.equal(w.bytes(), halves, 'the two half-size blur buffers made again in the new context');
});

// phone-std A3（12/23）：後製鏈的第二張緩衝（場景不畫進去，odin-rbl-post-lazy.mjs 建它時帶 plain）不掛深度貼圖；前面還有別層後製（玻璃、技能光）時，依深度的景深讀不到場景深度、
// 本來就完全不糊，整趟不跑、模糊緩衝也不建。移軸不讀深度，照畫。暖機兩格（為了先編譯）用 4×4 的小圖。同一格逐像素比對在 PR 內文。
function layeredRules(install) {
  let layered = true; const w = world({ layered: () => layered }, install), second = w.PostProcess.createFramebuffer(w.gl, W, H, null, true), base = w.bytes(), look = (mode, strength) => { w.dof.aim({ mode, strength }); return w.pass.isActive(); };
  w.dof.set(true); assert.equal(w.depthOf(second).kind, 'rb', '第二張照 Legacy 原樣'); const on = w.bytes(); assert.equal(on - base, 2 * (depth24 - depth16), '只有場景那幾張換成深度貼圖');
  for (let i = 0; i < 2; i++) { assert.equal(look(2, 0), true, '暖機的兩格照畫'); w.pass.render(w.gl, second.texture, null); }
  const warm = w.bytes(); assert.equal(warm - on, 2 * 4 * 4 * 4, '暖機只用兩張 4×4');
  assert.equal(look(2, 1), false, '依深度：整趟不跑'); assert.equal(look(1, 0), false, '沒有要糊：也不跑'); assert.equal(look(1, 1), true, '移軸照畫');
  layered = false; assert.equal(look(2, 1), true, '前面沒有別層：照舊'); w.pass.render(w.gl, second.texture, null);
  assert.deepEqual([w.strength(), w.bytes()], [0, warm], '萬一還是拿到第二張（Legacy 自己的銳利化開著）：不糊，也不退成移軸');
  w.frame(2); assert.deepEqual([w.strength(), w.bytes() - on], [1, halves], '真的要糊時才建半解析度那兩張'); w.dof.set(false); assert.equal(w.bytes(), base, '關掉全還');
}
void test('dof release (phone-std A3): the second buffer of the chain carries no depth texture; with another layer before ours a depth look is not drawn and builds nothing, a tilt look is', () => layeredRules(real));
// FPS-4 e（12/23）：沉浸時場景深度是貼圖，以前每格都存回記憶體（手機約 11.85 MB），玻璃或技能光讓景深根本沒跑的時候也存。depthRead()＝這一格景深真的有跑；看的是那一格開頭的決定，中途才有特效進來不能改口（不然已經排好要畫的那趟讀到丟掉的深度）
function depthRules(install) {
  let layered = false; const w = world({ layered: () => layered }, install), kept = () => w.PostProcess.depthRead(), begin = () => w.pass.isActive();
  assert.equal(kept(), false, '沒開沉浸'); w.dof.set(true); w.frame(0); w.frame(0); w.dof.aim({ mode: 2, strength: 1 }); assert.equal(begin(), true); assert.equal(kept(), true, '景深要讀'); layered = true; assert.equal(kept(), true, '這一格已經決定要畫了');
  assert.equal(begin(), false); assert.equal(kept(), false, '前面有別層：這一格沒跑，深度可以丟'); layered = false; begin(); assert.equal(kept(), true); w.dof.set(false); begin(); assert.equal(kept(), false);
}
void test('FPS-4 e：這一格景深真的有跑才留場景的深度；半解析度模糊的每一趟先清再畫', () => {
  depthRules(real); const w = world(), seq = []; let at = null; w.dof.set(true); w.frame(2); w.dof.aim({ mode: 2, strength: 1 }); const g = new Proxy(w.gl, { get: (t, k) => (k === 'bindFramebuffer' ? (_, f) => { at = f; } : k === 'clear' ? () => seq.push(['clear', at]) : k === 'drawArrays' ? () => seq.push(['draw', at]) : t[k]) });
  Object.assign(w.gl, { bindFramebuffer: g.bindFramebuffer, clear: g.clear, drawArrays: g.drawArrays }); w.frame(1); const blurs = seq.slice(0, 8); assert.deepEqual(blurs.map(e => e[0]), Array(4).fill(['clear', 'draw']).flat()); blurs.forEach((e, i) => { if (i % 2) assert.equal(e[1], blurs[i - 1][1]); });
});
const SOURCE = readFileSync(new URL('../ops/ro-stack/dashboard/odin-dof.mjs', import.meta.url), 'utf8');
void test('FPS-4 e 故意改壞都要紅', async t => {
  for (const [name, from, to] of [['一直說要讀', 'PostProcess.depthRead = () => ran;', 'PostProcess.depthRead = () => true;'], ['中途改口', 'PostProcess.depthRead = () => ran;', 'PostProcess.depthRead = () => Module.isActive();'], ['沒開也說要讀', 'PostProcess.depthRead = () => ran;', 'PostProcess.depthRead = () => ran || !resident;']]) await t.test(name, async () => {
    assert.equal(SOURCE.split(from).length, 2, '錨點要剛好一處'); const { installDof } = await import(`data:text/javascript;base64,${Buffer.from(SOURCE.replace(from, () => to)).toString('base64')}`); assert.throws(() => depthRules(installDof), assert.AssertionError);
  });
});
void test('dof release (phone-std A3): 故意改壞都要紅', async t => {
  for (const [name, from, to] of [
    ['第二張也掛深度', 'if (!fbo || plain) return fbo;', 'if (!fbo) return fbo;'],
    ['有別層照跑', '(warm > 0 || !layered() || ', '(true || '],
    ['移軸也不畫', ' || (want.mode === 1 && want.strength > 0))', ')'],
    ['沒要糊也跑', '(want.mode === 1 && want.strength > 0)', 'want.mode === 1'],
    ['不暖機', '(warm > 0 || !layered()', '(!layered()'],
    ['暖機建大的', ': [4, 4];', ': [g.drawingBufferWidth, g.drawingBufferHeight].map(n => Math.ceil(n / 2));'],
    ['退成移軸', '!fbos.has(input) || want.tilt', 'want.tilt'],
  ]) await t.test(name, async () => {
    assert.equal(SOURCE.split(from).length, 2, '錨點要剛好一處'); const { installDof } = await import(`data:text/javascript;base64,${Buffer.from(SOURCE.replace(from, () => to)).toString('base64')}`);
    assert.throws(() => layeredRules(installDof), assert.AssertionError);
  });
});
void test('phone-std A3 接線：緩衝池第二張起帶 plain；景深問得到前面有沒有別層', () => {
  const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8');
  for (const [file, text] of [['odin-rbl-post-lazy.mjs', 'createFramebuffer(gl, p.width, p.height, null, pool.length > 0)'], ['odin-rbl-stage.mjs', 'layered: () => gfx.layered() || glass.on()'], ['odin-hunt-stage.mjs', 'film: false, layered,'], ['odin-cinema-stage.mjs', 'PostProcess, layered,']]) assert.ok(read(file).includes(text), file);
});
