// G8L-211 怪群開得起來（g211-swarm-ready）：每條規則一支檢查，正常版（test-g211-swarm-ready.mjs）與故意改壞的版本（test-g211-swarm-ready-mutations.mjs）跑同一套。
// 期望值出處：
// - 技能光：補畫要和以前「畫一筆、切過去補一筆」完全同一組筆、同一個順序（真舞台逐位元組比對：g211-swarm-ready REPORT §1）；換畫布次數固定，不隨特效變多（工作單第 1 項）。
//   原廠順序 EffectManager.js:515 beforeRender → :570 render → :582 free（這一格演完的）→ :590 afterRender → :594 類別 free。
// - 開關：iPhone 的 Safari 每問一次 gl.isEnabled 都是同步來回（WebKit RemoteGraphicsContextGLProxy::isEnabled＝sendSync）→ 記著的直接答。
// - 降級：穩定 999／1000／1001／3000 毫秒一格都要降；真的切背景、關眼再開不誤降（工作單【中控補充 12/22 22:0x】）；怪群 3 秒一級（odin-mob-swarm DOWN_MS）。
// - 換新繪圖環境：iPhone 收走環境後，舞台手上那個 gl 的每個呼叫都要轉到新的（odin-rbl-context.mjs 檔頭）；漏一個＝畫到舊環境＝全黑（g211-stress shots/std-恢復後.png）。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { effectLayer, rig } from './odin-gfx-test-rig.mjs';

// odin-rbl-context.mjs 的原廠模組（瀏覽器才載得動）換成什麼都不做的替身；這裡只驗轉發殼
const VENDOR = 'data:text/javascript,export default new Proxy(function () {}, { get: () => () => undefined }); export const texturesReset = () => {};';
registerHooks({ resolve: (to, context, next) => (/odin-rbl-context\.mjs/.test(context.parentURL ?? '') && to.startsWith('./') ? { url: VENDOR, shortCircuit: true } : next(to, context)) });
export const loadContext = (query = '') => import(`../../ops/ro-stack/dashboard/odin-rbl-context.mjs${query}`);

// ---- 技能光：一個舞台，記下每一次綁畫布與每一筆畫
function stage({ installGfx }, { native = false, keep = null } = {}) {
  const fx = effectLayer(); keep?.({ EffectManager: fx, now: () => 0 }); // 正式舞台先裝 installEffectKeep（odin-rbl-stage.mjs），它也包類別的 free
  const r = rig({ install: installGfx, io: { EffectManager: fx, doc: null } }), { gl } = r, log = [];
  r.gfx.forceWeather('clear'); r.frame(); r.frame();
  const bind = gl.bindFramebuffer, view = gl.viewport; let at = null, size = null;
  gl.bindFramebuffer = (t, f) => { if (t !== gl.READ_FRAMEBUFFER) at = f; log.push({ bind: f }); bind(t, f); };
  gl.viewport = (x, y, w, h) => { size = [w, h]; view(x, y, w, h); };
  if (!native) for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced']) gl[k] = (...a) => { log.push({ draw: k, id: a[1], at, size, args: a }); };
  const once = () => { log.length = 0; r.mods()[0].isActive(); fx.render(gl, 'MV', 'PJ', 'FOG', 7, false); return { log: [...log], fresh: r.gfx.diagnostics().light.fresh }; };
  const ready = () => { for (let i = 0; !once().fresh; i++) assert.ok(i < 3, '光場隔幀更新'); assert.equal(once().fresh, false); }; // 之後的下一格就是更新光場的那格（暫存也都配好了）
  const lit = () => { const f = once(); assert.ok(f.fresh, '這格要更新光場'); return f.log; };
  // 主畫面＝第一次換畫布目標以外畫的；補畫＝畫進「之前」那張 1/4 快照（390×844 → 97×211）的
  const parts = list => { const main = list.filter(x => x.draw && x.size?.[0] !== 97 && x.id !== 0), again = list.filter(x => x.draw && x.size?.[0] === 97 && x.id !== 0); return { main, again }; }; // id 0：全畫面四邊形（合成自發光）
  return { fx, r, gl, log, once, ready, lit, parts };
}
const PLAIN = 'ONE_MINUS_SRC_ALPHA', LIGHT = 'ONE';
// 一個特效類別：畫一筆（id 當起點頂點），記下每一個呼叫
function kind(events, name = 'Fx') {
  const C = { [name]: class {
    constructor(id, o = {}) { Object.assign(this, { id, dst: PLAIN, blend: true, how: 'drawArrays', ...o }); }
    render(g, tick) {
      events.push(`render ${this.id}`); if (this.boom) throw new Error('壞掉的特效');
      if (this.blend) g.enable(g.BLEND); else g.disable(g.BLEND);
      g.blendFunc(g.SRC_ALPHA, this.dst); if (this.own) g.bindFramebuffer(g.FRAMEBUFFER, this.own);
      if (this.how === 'drawElements') g.drawElements(g.TRIANGLES, this.id, 'SHORT', tick); else if (this.how === 'drawArraysInstanced') g.drawArraysInstanced(g.TRIANGLES, this.id, 6, 9); else g.drawArrays(g.TRIANGLES, this.id, 6);
      if (this.last) this.needCleanUp = true;
    }
    free() { events.push(`free ${this.id}`); }
    static beforeRender(...a) { events.push(`${name} before ${a.slice(1, 5).join()}`); }
    static afterRender() { events.push(`${name} after`); }
    static free() { events.push(`${name} free`); }
  } }[name];
  return C;
}

export const CHECKS = {
  '技能光：換畫布次數固定，不隨特效變多（1、30、300 個一樣），主畫面一筆接一筆不中斷': ({ gfx }) => {
    const seen = [1, 30, 300].map(n => {
      const s = stage(gfx), Fx = kind([]); for (let i = 1; i <= n; i++) s.fx.add(new Fx(i));
      s.ready(); const log = s.lit(), { main, again } = s.parts(log);
      assert.deepEqual([main.length, again.length], [n, n], '每個都畫一次、補一次');
      const from = log.indexOf(main[0]), to = log.indexOf(main.at(-1));
      assert.equal(log.slice(from, to).filter(x => 'bind' in x).length, 0, '主畫面中間沒有換畫布');
      return log.filter(x => 'bind' in x).length;
    });
    assert.equal(new Set(seen).size, 1, `換畫布 ${seen.join('／')}`);
    assert.ok(seen[0] <= 9, `一格最多 9 次綁畫布（以前每個特效 2 次）：${seen[0]}`);
  },
  '技能光：補畫的筆、參數、順序和主畫面一樣，只少了光（疊加混色）': ({ gfx }) => {
    const s = stage(gfx), events = [], A = kind(events, 'A'), B = kind(events, 'B');
    for (const e of [new A(1), new A(2, { dst: LIGHT }), new A(3, { blend: false, dst: LIGHT }), new A(4, { how: 'drawElements' }), new B(5), new B(6, { how: 'drawElements', dst: LIGHT }), new B(7)]) s.fx.add(e);
    s.ready(); events.length = 0; const { main, again } = s.parts(s.lit());
    assert.deepEqual(main.map(x => x.id), [1, 2, 3, 4, 5, 6, 7]);
    assert.deepEqual(again.map(x => [x.id, x.draw, x.args]), [1, 3, 4, 5, 7].map(id => main.find(x => x.id === id)).map(x => [x.id, x.draw, x.args]), '沒開混色的不是光（照補），疊加的是光（不補）');
    assert.deepEqual(again.map(x => x.size), Array(5).fill([97, 211]), '畫進 1/4 快照');
    assert.equal(new Set(again.map(x => x.at)).size, 1);
    const half = events.length / 2; assert.deepEqual(events.slice(half), events.slice(0, half), '前後設定（beforeRender／afterRender）也照同樣順序再叫一次');
    assert.equal(events[0], 'A before MV,PJ,FOG,7', '給原廠的參數原樣');
  },
  '技能光：畫到自己離屏畫布的特效、instanced 的（瀑布水珠）不補，照舊': ({ gfx }) => {
    const s = stage(gfx), Fx = kind([]); s.fx.add(new Fx(1, { how: 'drawArraysInstanced' })); s.fx.add(new Fx(2, { own: { offscreen: true } }));
    s.ready(); const log = s.lit().filter(x => x.draw && x.id !== 0);
    assert.deepEqual(log.map(x => x.id), [1, 2], '各只畫一次');
  },
  '技能光：這一格剛演完的特效也補到，補完才放它的貼圖；類別最後一個演完也一樣': ({ gfx }) => {
    const s = stage(gfx), events = [], Fx = kind(events); s.fx.add(new Fx(1)); s.ready(); events.length = 0;
    s.fx.add(new Fx(2, { last: true })); // 只畫這一格就演完
    assert.deepEqual(s.parts(s.lit()).again.map(x => x.id), [1, 2], '演完的那一格還是有補（不然它會被當成光閃一下）');
    assert.deepEqual(events.filter(x => /2$/.test(x)), ['render 2', 'render 2', 'free 2'], '補畫完才放，只放一次'); s.ready(); s.lit(); assert.equal(events.filter(x => x === 'free 2').length, 1, '之後不會再放一次');
    const t = stage(gfx), seen = [], One = kind(seen, 'One'), Other = kind([], 'Other'); t.fx.add(new Other(9)); t.ready(); t.fx.add(new One(4, { last: true }));
    assert.deepEqual(t.parts(t.lit()).again.map(x => x.id), [9, 4]); assert.deepEqual(seen.slice(-2), ['free 4', 'One free'], '類別的著色器也等補畫完'); assert.equal(seen.filter(x => x === 'One free').length, 1);
  },
  '技能光：沒更新光場的那一格、光關掉時，演完立刻放，不留到以後': ({ gfx }) => {
    const s = stage(gfx), events = [], Fx = kind(events); s.fx.add(new Fx(1)); s.ready(); s.lit(); events.length = 0;
    s.fx.add(new Fx(2, { last: true })); const f = s.once();
    assert.equal(f.fresh, false); assert.deepEqual(events.filter(x => /render 2|free 2/.test(x)), ['render 2', 'free 2']);
    s.r.advance(5000); events.length = 0; const late = new Fx(3, { last: true }); s.fx.add(late); s.r.settings.enabled = false; s.r.frame(); s.once();
    assert.deepEqual(events.filter(x => /3/.test(x)), ['render 3', 'free 3']);
  },
  '技能光：子類別用 super.render 的只補一次；同一類別只包一層': ({ gfx, swarm }) => {
    const s = stage(gfx, { keep: swarm.installEffectKeep }), events = [], Base = kind(events, 'Base'); class Arc extends Base { render(g, tick) { super.render(g, tick); } static beforeRender(...a) { super.beforeRender(...a); } }
    s.fx.add(new Base(1)); s.fx.add(new Arc(2)); s.fx.add(new Arc(3)); s.ready();
    assert.deepEqual(s.parts(s.lit()).again.map(x => x.id), [1, 2, 3]);
    const was = [Base.prototype.render, Arc.prototype.render, Base.free, Arc.free]; for (let i = 0; i < 5; i++) { s.fx.add(new Base(9)); s.fx.add(new Arc(9)); }
    assert.deepEqual([Base.prototype.render, Arc.prototype.render, Base.free, Arc.free], was, '每加一個特效不會多包一層');
  },
  '技能光：特效自己丟錯，顯示卡方法、記錄、該放的都還回去': ({ gfx }) => {
    const s = stage(gfx), events = [], Fx = kind(events), bad = new Fx(2, { boom: true }), draw = s.gl.drawArrays; s.fx.add(new Fx(1)); s.ready();
    events.length = 0; s.fx.add(new Fx(3, { last: true })); s.fx.add(bad); assert.throws(() => s.once(), /壞掉的特效/);
    assert.equal(s.gl.drawArrays, draw); assert.equal(events.filter(x => x === 'free 3').length, 1, '丟錯之前演完的照樣放掉');
    bad.boom = false; bad.last = true; s.once(); assert.equal(events.filter(x => x === 'free 2').length, 1, '沒更新光場的格照樣立刻放');
    assert.deepEqual(s.parts(s.lit()).again.map(x => x.id), [1], '下一次照常補畫');
  },
  '技能光：用完不在 gl 上留原生方法（留著的話換新環境後會一直畫到舊環境＝全黑）': ({ gfx }) => {
    const s = stage(gfx, { native: true }), Fx = kind([]); s.fx.add(new Fx(1)); const own = k => Object.getOwnPropertyDescriptor(s.gl, k); // 假 gl 的方法在原型那層，gl 自己身上沒有
    assert.deepEqual(['drawArrays', 'drawElements', 'drawArraysInstanced'].map(own), [undefined, undefined, undefined]);
    s.once(); s.once(); s.once();
    assert.deepEqual(['drawArrays', 'drawElements', 'drawArraysInstanced'].map(own), [undefined, undefined, undefined]);
  },
  '開關：記著的直接答，不問顯示卡；沒在記的照問；換新環境重查': ({ gfx }) => {
    const on = new Set([3042]), asked = [], sent = []; let ctx = on;
    const gl = { BLEND: 3042, DEPTH_TEST: 2929, CULL_FACE: 2884, SCISSOR_TEST: 3089, STENCIL_TEST: 2960, getParameter: () => null, isEnabled: c => { asked.push(c); return ctx.has(c); }, enable: c => { sent.push(['enable', c]); ctx.add(c); }, disable: c => { sent.push(['disable', c]); ctx.delete(c); } };
    for (const k of ['bindFramebuffer', 'useProgram', 'bindBuffer', 'viewport', 'blendFunc', 'blendFuncSeparate', 'depthMask']) gl[k] = () => {};
    const st = gfx.trackGlState(gl); asked.length = 0;
    assert.deepEqual([gl.isEnabled(3042), gl.isEnabled(2929)], [true, false], '裝的時候查過一次');
    gl.disable(3042); gl.enable(2929); gl.enable(32823);
    assert.deepEqual([gl.isEnabled(3042), gl.isEnabled(2929)], [false, true]);
    assert.deepEqual(asked, [], '一次都沒問顯示卡'); assert.deepEqual(sent, [['disable', 3042], ['enable', 2929], ['enable', 32823]], '開關照送');
    assert.equal(gl.isEnabled(32823), true); assert.deepEqual(asked, [32823], '沒在記的（POLYGON_OFFSET_FILL）照問');
    ctx = new Set([2884]); st.reread(); assert.deepEqual([3042, 2929, 2884].map(c => gl.isEnabled(c)), [false, false, true], '新環境的狀態');
  },
  '畫面增強：穩定慢格 999／1000／1001 毫秒 4 秒內降一級，3000 毫秒第二格就降，再 3 秒再降一級；從順變卡也一樣快': ({ gfx }) => {
    for (const ms of [999, 1000, 1001, 3000]) for (const before of [0, 150]) {
      const r = rig({ install: gfx.installGfx, io: { doc: null } }); r.frame(); for (let i = 0; i < before; i++) r.frame(16.7);
      const fall = () => { const from = r.gfx.level(); let t = 0; while (r.gfx.level() === from && t < 60000) { r.frame(ms); t += ms; } return t; };
      const first = fall(); assert.ok(first <= Math.max(4000, 2 * ms), `每格 ${ms} 毫秒、之前順 ${before} 格：${first} 毫秒才降`); assert.ok(first >= 3000, '不是一格就降');
      const second = fall(); assert.ok(second <= Math.max(4000, 2 * ms) && second >= 3000, `一次一級，重新累計：第二級 ${second}`); assert.equal(r.gfx.level(), gfx.LEVEL.LEGACY_SHADOW);
    }
  },
  '畫面增強：一次偶發的長格不降（這支降了不回升）；穩定 30 格、499 毫秒不走快的那條': ({ gfx }) => {
    const r = rig({ install: gfx.installGfx, io: { doc: null } }); r.frame(); for (let i = 0; i < 1500; i++) r.frame(i % 400 === 200 ? 5000 : 16.7);
    assert.equal(r.gfx.level(), gfx.LEVEL.FULL, '偶發 5 秒');
    const s = rig({ install: gfx.installGfx, io: { doc: null } }); s.frame(); for (let i = 0; i < 1200; i++) s.frame(33.3); assert.equal(s.gfx.level(), gfx.LEVEL.FULL, '穩定 30 格');
    const u = rig({ install: gfx.installGfx, io: { doc: null } }); u.frame(); let t = 0; while (u.gfx.level() === gfx.LEVEL.FULL) { u.frame(499); t += 499; } assert.ok(t > 9000, `499 毫秒照舊兩個 5 秒窗：${t}`);
  },
  '畫面增強：切到背景（事件）、關眼再開（hold）回來都不誤降，回來後 3 秒的卡頓也不算': ({ gfx }) => {
    const page = new EventTarget(), r = rig({ install: gfx.installGfx, io: { doc: page } }); r.frame(); for (let i = 0; i < 100; i++) r.frame(16.7);
    for (let k = 0; k < 6; k++) { page.dispatchEvent(new Event('visibilitychange')); r.frame(k % 2 ? 30000 : 2000); r.frame(900); r.frame(700); for (let i = 0; i < 400; i++) r.frame(16.7); }
    assert.equal(r.gfx.level(), gfx.LEVEL.FULL, '切背景 6 次');
    for (let k = 0; k < 6; k++) { r.advance(8000); r.gfx.hold(); r.frame(16.7); r.frame(900); r.frame(700); // 重新打開的那一刻呼叫 hold（odin-rbl-stage.mjs enter）
      for (let i = 0; i < 400; i++) r.frame(16.7); }
    assert.equal(r.gfx.level(), gfx.LEVEL.FULL, '關眼再開 6 次');
    // 離開前正在卡：回來後重新累計，第一個長格不能接著算
    r.frame(1000); r.frame(1000); page.dispatchEvent(new Event('visibilitychange')); r.frame(9000); for (let i = 0; i < 170; i++) r.frame(16.7); r.frame(1200); r.frame(16.7);
    assert.equal(r.gfx.level(), gfx.LEVEL.FULL, '離開前的不接著算');
    let t = 0; while (r.gfx.level() === gfx.LEVEL.FULL && t < 60000) { r.frame(1000); t += 1000; } assert.ok(t <= 4000, `切過背景之後照樣會降：${t}`);
  },
  '怪群上限：穩定慢格 999／1000／1001／3000 毫秒都 4 秒內降一級、再 4 秒到最省；從順變卡也一樣': ({ swarm }) => {
    for (const ms of [999, 1000, 1001, 3000]) for (const before of [0, 150]) {
      const r = mobs(swarm); for (let i = 0; i < before; i++) r.frame(16.7);
      const fall = () => { const from = r.level(); let t = 0; while (r.level() === from && t < 60000) { r.frame(ms); t += ms; } return t; };
      const a = fall(); assert.ok(a <= 4000, `每格 ${ms} 毫秒、之前順 ${before} 格：${a} 毫秒`); const b = fall(); assert.ok(b <= 4000, `第二級 ${b}`); assert.equal(r.level(), 2);
    }
  },
  '怪群上限：切到背景（事件）、關眼再開（rest）回來都不誤降': ({ swarm }) => {
    for (const away of ['event', 'rest']) for (const gap of [1500, 30000]) {
      const r = mobs(swarm); for (let k = 0; k < 6; k++) { for (let i = 0; i < 100; i++) r.frame(16.7); if (away === 'event') r.page.dispatchEvent(new Event('visibilitychange')); else r.handle.rest(); r.frame(gap); }
      for (let i = 0; i < 100; i++) r.frame(16.7); assert.equal(r.level(), 0, `${away} ${gap}`);
    }
  },
};
CHECKS['換新繪圖環境：每個呼叫都到新環境（含有人留在 gl 上的原生方法），自己包了一層的照舊在最外面'] = ({ context }) => {
  class Ctx { constructor(name) { this.name = name; } isContextLost() { return false; } getError() { return 0; } get canvas() { return this.name; } } const log = [];
  for (const k of ['viewport', 'clearDepth', 'enable', 'depthFunc', 'blendFunc', 'drawArrays', 'drawElements', 'uniform1f', 'useProgram']) Ctx.prototype[k] = function (...a) { log.push([this.name, k, ...a]); };
  const old = new Ctx('舊'), fresh = new Ctx('新'), heard = {}, sheet = () => ({ style: {}, hasAttribute: () => false, addEventListener: (k, f) => { heard[k] = f; }, dispatchEvent() {}, replaceWith() {}, ownerDocument: { createElement: sheet } });
  const Renderer = { gl: context.shellGl(old), canvas: sheet() }, { gl } = Renderer; let counted = 0;
  const under = gl.uniform1f; gl.uniform1f = function (...a) { counted++; return under.apply(this, a); }; // 開機時包一層的（odin-hunt-diary countGl、odin-gfx trackGlState 同型）
  context.watchContext({ Renderer, getContext: () => fresh, on() {}, doc: { hidden: false, addEventListener() {} } });
  gl.drawArrays(1); assert.deepEqual(log.at(-1), ['舊', 'drawArrays', 1], '還沒換：照舊直接畫');
  gl.drawArrays = gl.drawArrays; // 有人暫時包一層，用完把拿到的（原生的）存回去
  heard.webglcontextlost({ isTrusted: true }); log.length = 0;
  gl.drawArrays(2); gl.drawElements(3); gl.uniform1f(4); gl.useProgram(5);
  assert.deepEqual(log, [['新', 'drawArrays', 2], ['新', 'drawElements', 3], ['新', 'uniform1f', 4], ['新', 'useProgram', 5]]); assert.equal(counted, 1, '包的那一層還在'); assert.equal(gl.canvas, '新');
};
function mobs({ installMobSwarm }) {
  let t = 1e6; const page = new EventTarget(), Damage = { TYPE: {}, add() {}, render() {} }, handle = installMobSwarm({ Damage, EffectManager: { add() {} }, Entity: { TYPE_MOB: 5 }, now: () => t, enabled: () => true, doc: page });
  Damage.render(); return { page, handle, frame: ms => { t += ms; Damage.render(); }, level: () => handle.state().level };
}
