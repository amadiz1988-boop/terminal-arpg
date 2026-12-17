// G8L-211 immersive-hunt-crash（FINDINGS #1）：景深不畫的時候，它多配的 GPU 記憶體要放掉。
// 規則：深度貼圖（DEPTH24，Legacy DEPTH16 renderbuffer 的兩倍大）只在「沉浸開著且景深還沒降到移軸」時掛在 Legacy 的後製緩衝上，其餘時間換回 Legacy 自己的
// DEPTH16 renderbuffer（vendor/rbl/Renderer/Effects/PostProcess.js:292-296）；景深整個不畫（關著或降到 NONE）時半解析度模糊緩衝也放掉。開回來時照舊讀得到深度。
// 期望值出處：位元組＝寬×高×每像素位元組（DEPTH24 以 4、DEPTH16 以 2、RGBA8 以 4 計，同 WebGL 規格的格式大小）；降級規則 odin-dof.mjs nextLevel（5 秒內 >10% 幀超過 25 ms 降一級）。
// 假 context 記下每個物件的配置與刪除（installDof 只呼叫 WebGL 方法、讀常數）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { installDof, LEVEL } from '../ops/ro-stack/dashboard/odin-dof.mjs';

const W = 1170, H = 2532; // 390×844 × DPR 3
const BPP = { DEPTH_COMPONENT24: 4, DEPTH_COMPONENT16: 2, RGBA8: 4, RGB: 4 };

function world(opts = {}) {
  const live = new Map(), state = { tex: null, rb: null, fb: null, attach: new Map(), peak: 0 };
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
        checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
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
  const dof = installDof({ gl, PostProcess, createProgram: program });
  pass.init(gl);
  const bytes = () => [...live.values()].reduce((a, b) => a + b, 0);
  const depthOf = fbo => state.attach.get(`${fbo.framebuffer.id}:DEPTH_ATTACHMENT`);
  // Legacy's PostProcess.validateBuffers: two full-size ping-pong buffers.
  const fbos = [PostProcess.createFramebuffer(gl, W, H, null), PostProcess.createFramebuffer(gl, W, H, null)];
  const untold = state.attach.get(`${fbos[0].framebuffer.id}:DEPTH_ATTACHMENT`)?.kind; // before the stage's first set(): as before R2
  if (!opts.untold) dof.set(false); // the stage: installed on its first on/off (odin-cinema-stage.mjs:154-155)
  const frame = (mode = 2) => { dof.aim({ mode, strength: mode ? 1 : 0 }); pass.render(gl, fbos[0].texture, null); };
  // a bad 5 s window (every frame 40 ms) steps the level down once
  let tick = 1;
  const badWindow = () => { for (let i = 0; i <= 130; i++) dof.sample(40, (tick += 40)); };
  const peakFrom = () => { state.peak = bytes(); return () => state.peak; }; // peakFrom() then read(): the most bytes held at once since
  return { gl, live, dof, pass, fbos, bytes, depthOf, frame, badWindow, untold, peakFrom };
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
void test('dof release (iphone-hang): swapping the depth never holds the old and the new at once (on, degrade, off)', () => {
  const w = world(), base = w.bytes();
  let read = w.peakFrom(); w.dof.set(true); w.frame(2);
  assert.equal(read(), w.bytes(), 'on: the peak is the end state (renderbuffer freed before the depth texture is made)');
  const on = w.bytes(); read = w.peakFrom(); w.badWindow(); w.frame(1);
  assert.equal(read(), on, 'degrade to tilt: depth texture freed before the renderbuffer is made');
  w.dof.set(false); w.dof.set(true); read = w.peakFrom(); w.dof.set(false);
  assert.ok(read() <= Math.max(on, base + halves), 'off: never above the state before');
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

void test('dof release: degraded to tilt drops the depth textures (tilt needs no depth) but keeps the blur; degraded to none drops the blur too', () => {
  const w = world(), base = w.bytes();
  w.dof.set(true); w.frame(2);
  w.badWindow();
  assert.equal(w.dof.level(), LEVEL.TILT);
  assert.equal(w.depthOf(w.fbos[0]).kind, 'rb', 'tilt: renderbuffer back');
  w.frame(1);
  assert.equal(w.bytes(), base + halves, 'tilt: only the blur buffers above the start');
  w.badWindow();
  assert.equal(w.dof.level(), LEVEL.NONE);
  assert.equal(w.bytes(), base, 'none: nothing above the start');
  w.dof.set(false); w.dof.set(true);
  assert.equal(w.bytes(), base, 'on again at none: still nothing (the pass never draws)');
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
