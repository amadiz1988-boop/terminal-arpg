// G8L-211 怪群開得起來（g211-swarm-ready）：每條規則一支檢查，正常版（test-g211-swarm-ready.mjs）與故意改壞的版本（test-g211-swarm-ready-mutations.mjs）跑同一套。
// 期望值出處：
// - 技能光（FPS-10，12/23）：場景一口氣畫完，中途換畫布 0 次；畫完再把同一組筆、同一個順序重畫進 1/4 小圖，換畫布次數固定，不隨特效變多。真的顯示卡上算得對不對：test-g211-odin-gfx-light。
//   原廠順序 EffectManager.js:515 beforeRender → :570 render → :582 free（這一格演完的）→ :590 afterRender → :594 類別 free。
// - 開關：iPhone 的 Safari 每問一次 gl.isEnabled 都是同步來回（WebKit RemoteGraphicsContextGLProxy::isEnabled＝sendSync）→ 記著的直接答。
// - 降級（穩定 999／1000／1001／3000 毫秒一格都要降、真的切背景不誤降）：兩支自己的降級都併進畫質平衡器，檢查在 test-g211-balance。
// - 換新繪圖環境：iPhone 收走環境後，舞台手上那個 gl 的每個呼叫都要轉到新的（odin-rbl-context.mjs 檔頭）；漏一個＝畫到舊環境＝全黑（g211-stress shots/std-恢復後.png）。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { effectLayer, rig } from './odin-gfx-test-rig.mjs';

// odin-rbl-context.mjs 的原廠模組（瀏覽器才載得動）換成什麼都不做的替身；傷害數字（Damage.js）、設定（Configs.js）、版本樁用真的，它們要的葉子（解碼、畫精靈、檔案）在 LEAF
const VENDOR = 'data:text/javascript,export default new Proxy(function () {}, { get: () => () => undefined }); export const texturesReset = () => {};', REAL = /\/(Damage|Configs|PacketVerManager)\.js$/;
const getFiles = (list, done) => { LEAF.files.push(list[0]); done(...list); }, LEAF = globalThis.__swarmReadyLeaf = { files: [], used: null, gl: null,
  'WebGL.js': { toPowerOfTwo: n => n }, 'Client.js': { getFiles }, 'Sprite.js': class { getCanvasFromFrame() { return { width: 8, height: 8 }; } }, 'Action.js': class {},
  'SpriteRenderer.js': { position: [], size: [], offset: [], image: {}, color: { set() {} }, bind3DContext() {}, unbind() {}, runWithDepth: (a, b, c, draw) => draw(), render() { LEAF.used.push(this.image.texture.by); } }, 'Renderer.js': { get gl() { return LEAF.gl; } }, 'Map.js': { miss: true }, 'Graphics.js': {} };
registerHooks({ resolve: (to, context, next) => {
  if (!/odin-rbl-context\.mjs|Effects\/Damage\.js$/.test(context.parentURL ?? '') || !to.startsWith('.') || REAL.test(to)) return next(to, context);
  const name = to.split('/').at(-1), leaf = name === 'Client.js' || (name in LEAF && context.parentURL.endsWith('Damage.js')); return { url: leaf ? `data:text/javascript,export default globalThis.__swarmReadyLeaf[${JSON.stringify(name)}];` : VENDOR, shortCircuit: true };
} });
const PAGE = { window: { devicePixelRatio: 1 }, document: { createElement: () => ({ getContext: () => ({ drawImage() {}, clearRect() {} }) }) } }; // Damage.js:29-32、:199 讀的兩個瀏覽器全域；只在用到的時候借放
const paged = run => {
  const was = Object.keys(PAGE).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]), back = () => { for (const [k, d] of was) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; };
  for (const k of Object.keys(PAGE)) Object.defineProperty(globalThis, k, { configurable: true, value: PAGE[k] });
  let r; try { r = run(); } catch (error) { back(); throw error; } if (typeof r?.then === 'function') return r.finally(back); back(); return r;
};
export const loadContext = (query = '') => paged(() => import(`../../ops/ro-stack/dashboard/odin-rbl-context.mjs${query}`));

// ---- 技能光：一個舞台，記下每一次綁畫布與每一筆畫
function stage({ installGfx }, { native = false, keep = null, amount, attrs = null } = {}) {
  const fx = effectLayer(); keep?.({ EffectManager: fx, now: () => 0 }); // 正式舞台先裝 installEffectKeep（odin-rbl-stage.mjs），它也包類別的 free
  const r = rig({ install: installGfx, attrs, io: { EffectManager: fx, amount } }), { gl } = r, log = [];
  r.gfx.forceWeather('clear'); r.frame(); r.frame();
  const bind = gl.bindFramebuffer, view = gl.viewport; let at = null, size = null, left = 0;
  gl.bindFramebuffer = (t, f) => { if (t !== gl.READ_FRAMEBUFFER) at = f; log.push({ bind: f }); bind(t, f); };
  gl.viewport = (x, y, w, h) => { size = [w, h]; left = x; view(x, y, w, h); };
  let func = []; const f2 = gl.blendFunc, f4 = gl.blendFuncSeparate; gl.blendFunc = (a, b) => { func = [a, b, a, b]; f2(a, b); }; gl.blendFuncSeparate = (...a) => { func = a; f4(...a); };
  if (!native) for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced']) gl[k] = (...a) => { log.push({ draw: k, id: a[1], at, size, block: left / size[0], args: a, mix: gl.isEnabled(gl.BLEND) ? func.join() : '不混' }); };
  // 一格：PostProcess.prepare 問要不要跑 → 場景（特效層）→ 場景畫完 → 要跑的才 render（PostProcess.js:41-88）。scene：場景畫的時候發生的事
  const SCENE = { scene: true }, once = () => { const M = r.mods()[0], on = M.isActive(); gl.bindFramebuffer(gl.FRAMEBUFFER, SCENE); gl.viewport(0, 0, 390, 844); log.length = 0; fx.render(gl, 'MV', 'PJ', 'FOG', 7, false); const scene = [...log], held = r.PostProcess.depthReaders.some(f => f()); if (on) M.render(gl, 'IN', null); return { log: [...log], scene, held, fresh: r.gfx.diagnostics().light.fresh }; };
  const ready = () => { for (let i = 0; !once().fresh; i++) assert.ok(i < 3, '光場隔幀更新'); assert.equal(once().fresh, false); }; // 之後的下一格就是更新光場的那格（暫存也都配好了）
  const lit = () => { const f = once(); assert.ok(f.fresh, '這格要更新光場'); return f; };
  const parts = f => ({ main: f.scene.filter(x => x.draw), ...(late => ({ again: late.filter(x => x.block === 0), before: late.filter(x => x.block > 0) }))(f.log.slice(f.scene.length).filter(x => x.draw && x.id !== 0)) }); // 場景畫完之後重畫的：again 第①塊（場景怎麼變）、before 第②③塊（以前那張「原來」怎麼變）；id 0＝全畫面四邊形（算亮度、模糊、合成）
  return { fx, r, gl, log, once, ready, lit, parts, SCENE, at: () => at };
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
  '技能光：場景畫到一半不換畫布（以前一格兩次整張存出去再讀回來）；畫完再重畫，換畫布次數固定，不隨特效變多（1、30、300 個一樣）': ({ gfx }) => {
    const seen = [1, 30, 300].map(n => {
      const s = stage(gfx), Fx = kind([]); for (let i = 1; i <= n; i++) s.fx.add(new Fx(i));
      s.ready(); const f = s.lit(), { main, again } = s.parts(f); assert.deepEqual([main.length, again.length], [n, n], '每個都畫一次、重畫一次');
      assert.equal(f.scene.filter(x => 'bind' in x).length, 0, '場景中途換畫布 0 次'); return f.log.filter(x => 'bind' in x).length;
    });
    assert.equal(new Set(seen).size, 1, `換畫布 ${seen.join('／')}`); assert.ok(seen[0] <= 8, `一格最多 8 次綁畫布（搬深度 2、重畫 1、算亮度 1、模糊 4）：${seen[0]}`);
  },
  '技能光：重畫的筆、參數、順序和主畫面一樣，特效的程式只多跑一次；煙、霧、不透明的在「場景」和「原來」兩邊一樣（相減就沒了），光（目的因子 ONE）只加在「場景」': ({ gfx }) => {
    const s = stage(gfx), events = [], A = kind(events, 'A'), B = kind(events, 'B'), N = [`SRC_ALPHA,${PLAIN},ZERO,${PLAIN}`, `SRC_ALPHA,${PLAIN},SRC_ALPHA,${PLAIN}`, `ZERO,${PLAIN},SRC_ALPHA,${PLAIN}`], ADD = 'SRC_ALPHA,ONE,ZERO,ONE', ALL = ['ONE,ZERO,ZERO,ZERO', 'ONE,ZERO,ONE,ZERO', 'ZERO,ZERO,ONE,ZERO'];
    for (const e of [new A(1), new A(2, { dst: LIGHT }), new A(3, { blend: false, dst: LIGHT }), new A(4, { how: 'drawElements' }), new B(5), new B(6, { how: 'drawElements', dst: LIGHT }), new B(7)]) s.fx.add(e);
    s.ready(); events.length = 0; const { main, again, before } = s.parts(s.lit());
    assert.deepEqual(main.map(x => x.id), [1, 2, 3, 4, 5, 6, 7]); assert.deepEqual(again.map(x => [x.id, x.draw, x.args]), main.map(x => [x.id, x.draw, x.args]), '同一組筆、同一個順序');
    assert.deepEqual(again.map(x => x.mix), [N[0], ADD, ALL[0], N[0], N[0], ADD, N[0]], '①顏色照場景、透明度＝原來的場景透過來多少'); assert.deepEqual(before.map(x => [x.id, x.block, x.mix]), [1, 3, 4, 5, 7].flatMap(id => [1, 2].map(k => [id, k, (id === 3 ? ALL : N)[k]])), '②③沒有光那幾筆'); assert.deepEqual([main[1].mix, main[2].mix], ['SRC_ALPHA,ONE,SRC_ALPHA,ONE', '不混'], '主畫面那次原樣');
    for (const x of [...again, ...before]) assert.deepEqual([x.size, x.at], [[97, 211], again[0].at], '畫進同一張 1/4 小圖');
    const half = events.length / 2; assert.deepEqual(events.slice(half), events.slice(0, half), '前後設定（beforeRender／afterRender）也照同樣順序再叫一次');
    assert.equal(events[0], 'A before MV,PJ,FOG,7', '給原廠的參數原樣');
  },
  '技能光：一次送一批的（瀑布水珠）照舊一直算光；.str 的疊加層（目的因子 DST_ALPHA）在「場景」是往上加、在「原來」照透明度乘淡（以前那張快照的樣子）；畫到自己離屏畫布的不重畫': ({ gfx }) => {
    const s = stage(gfx), Fx = kind([]), Odd = class { render(g) { g.enable(g.BLEND); g.blendFunc('DST_ALPHA', 'ONE_MINUS_DST_ALPHA'); g.drawArrays(g.TRIANGLES, 5, 6); } free() {} };
    s.fx.add(new Fx(1, { how: 'drawArraysInstanced' })); s.fx.add(new Fx(2, { how: 'drawArraysInstanced', dst: LIGHT })); s.fx.add(new Fx(3, { dst: 'DST_ALPHA' })); s.fx.add(new Odd()); const Off = kind([], 'Off'); s.fx.add(new Off(4, { own: { offscreen: true } }));
    s.ready(); const { main, again, before } = s.parts(s.lit()); assert.deepEqual(main.map(x => x.id), [1, 2, 3, 5, 4], '主畫面各畫一次');
    assert.deepEqual(again.map(x => [x.id, x.mix]), [[1, `SRC_ALPHA,${PLAIN},ZERO,${PLAIN}`], [2, 'SRC_ALPHA,ONE,ZERO,ONE'], [3, 'SRC_ALPHA,ONE,ZERO,ONE'], [5, 'ONE,ZERO,ZERO,ZERO']], '場景沒有透明度：DST_ALPHA 就是 1');
    assert.deepEqual(before.map(x => [x.id, x.block, x.mix]), [[3, 1, 'SRC_ALPHA,DST_ALPHA,SRC_ALPHA,DST_ALPHA'], [3, 2, 'ZERO,DST_ALPHA,SRC_ALPHA,DST_ALPHA'], [5, 1, 'DST_ALPHA,ONE_MINUS_DST_ALPHA,DST_ALPHA,ONE_MINUS_DST_ALPHA'], [5, 2, 'ZERO,ONE_MINUS_DST_ALPHA,DST_ALPHA,ONE_MINUS_DST_ALPHA']]);
  },
  '技能光：牆和角色擋得住光——場景的深度縮成 1/4 搬進小圖才重畫，格式跟著場景（16、24 位元）；要用的那一格深度先留著；搬深度和重畫是同一趟，中間不回頭綁場景（手機的分塊顯示卡會把小圖先存出去再讀回來）': ({ gfx }) => {
    const s = stage(gfx), Fx = kind([]), { gl, r } = s, seq = [], fbs = [], tests = []; s.fx.add(new Fx(2)); s.fx.add(new Fx(3)); s.fx.add(new Fx(1, { dst: LIGHT })); let bits = 'DEPTH_COMPONENT16'; r.PostProcess.depthFormat = fb => { fbs.push(fb); return bits; };
    gl.blitFramebuffer = (...a) => seq.push(['blit', ...a.slice(4)]); gl.renderbufferStorage = (t, f, w, h) => seq.push(['storage', f, w, h]); gl.invalidateFramebuffer = (t, list) => seq.push(['drop', s.at() === s.SCENE ? '場景' : '小圖', ...list]); const draw = gl.drawArrays; gl.drawArrays = (...a) => { if (a[1] === 1) seq.push(['draw', 1]); else if (a[1]) tests.push(gl.isEnabled(gl.DEPTH_TEST)); draw(...a); };
    s.ready(); gl.enable(gl.DEPTH_TEST); seq.length = tests.length = 0; const f = s.lit(); assert.equal(f.held, true, '場景剛畫完：深度還要用'); assert.deepEqual(tests, [true, true, true, false, false, true, false, false], '主畫面兩筆、之後每筆：第①塊看深度，②③不看（以前那張「原來」沒有深度），下一筆又看');
    assert.deepEqual(seq, [['draw', 1], ['blit', 0, 0, 97, 211, 'DEPTH_BUFFER_BIT', 'NEAREST'], ['draw', 1], ['drop', '小圖', 'DEPTH_ATTACHMENT']], '深度搬到第①塊、重畫、小圖的深度用完就丟'); const turns = f.log.slice(f.scene.length).filter(x => 'bind' in x).map(x => (x.bind === s.SCENE ? '場景' : '別張')); assert.deepEqual([turns[0], turns.lastIndexOf('場景')], ['場景', 0], '只在搬深度時讀場景一次，之後不再綁它'); assert.equal(s.once().held, false, '沿用的那一格不用');
    bits = 'DEPTH_COMPONENT24'; seq.length = 0; s.lit(); assert.deepEqual(seq.filter(e => e[0] === 'storage'), [['storage', 'DEPTH_COMPONENT24', 291, 211]], '場景換成 24 位元：小圖跟著換'); s.once(); seq.length = 0; s.lit(); assert.deepEqual(seq.filter(e => e[0] === 'storage'), [], '沒換就不重配');
    r.PostProcess.depthReaders.push(() => true); s.once(); seq.length = 0; s.lit(); assert.deepEqual(seq.filter(e => e[1] === '場景'), [], '場景的深度不歸這裡丟（景深等一下可能還要讀；下一格一開始就會清掉）'); assert.ok(fbs.length && fbs.every(fb => fb === s.SCENE), '問的是場景那張');
  },
  '技能光：同一個特效混色只設一次、連畫好幾筆（.str 以外的都這樣寫）：重畫時換過的混色與開關，每一筆畫完都要還回去': ({ gfx }) => {
    const s = stage(gfx), Many = class { constructor(on, d) { Object.assign(this, { on, d }); } render(g) { if (this.on) g.enable(g.BLEND); else g.disable(g.BLEND); g.blendFunc(g.SRC_ALPHA, this.d); g.drawArrays(g.TRIANGLES, 5, 6); g.drawArraysInstanced(g.TRIANGLES, 6, 6, 9); g.drawElements(g.TRIANGLES, 7, 'SHORT', 0); } free() {} };
    s.fx.add(new Many(true, PLAIN)); s.fx.add(new Many(false, PLAIN)); s.ready(); const mix = `SRC_ALPHA,${PLAIN},ZERO,${PLAIN}`, all = 'ONE,ZERO,ZERO,ZERO', { again, before } = s.parts(s.lit());
    assert.deepEqual(again.map(x => [x.id, x.mix]), [[5, mix], [6, mix], [7, mix], [5, all], [6, all], [7, all]]); assert.deepEqual(before.map(x => x.id), [5, 5, 7, 7, 5, 5, 7, 7], '一次送一批的一直都算光');
  },
  '技能光：這一格剛演完的特效也重畫到，畫完才放它的貼圖；類別最後一個演完也一樣': ({ gfx }) => {
    const s = stage(gfx), events = [], Fx = kind(events); s.fx.add(new Fx(1)); s.ready(); events.length = 0;
    s.fx.add(new Fx(2, { last: true })); // 只畫這一格就演完
    assert.deepEqual(s.parts(s.lit()).again.map(x => x.id), [1, 2], '演完的那一格還是有補（不然它會被當成光閃一下）');
    assert.deepEqual(events.filter(x => /2$/.test(x)), ['render 2', 'render 2', 'free 2'], '補畫完才放，只放一次'); s.ready(); s.lit(); assert.equal(events.filter(x => x === 'free 2').length, 1, '之後不會再放一次');
    const t = stage(gfx), seen = [], One = kind(seen, 'One'), Other = kind([], 'Other'); t.fx.add(new Other(9)); t.ready(); t.fx.add(new One(4, { last: true }));
    assert.deepEqual(t.parts(t.lit()).again.map(x => x.id), [9, 4]); assert.deepEqual(seen.slice(-2), ['free 4', 'One free'], '類別的著色器也等補畫完'); assert.equal(seen.filter(x => x === 'One free').length, 1);
  },
  '技能光：這一格場景畫完了、後製卻沒輪到（丟錯、換圖），下一格開頭就把該放的放掉，不會一直欠著': ({ gfx }) => {
    const s = stage(gfx), events = [], Fx = kind(events), M = s.r.mods()[0], part = () => { M.isActive(); s.gl.bindFramebuffer(s.gl.FRAMEBUFFER, s.SCENE); s.fx.render(s.gl, 'MV', 'PJ', 'FOG', 7, false); }; s.fx.add(new Fx(1)); s.ready(); events.length = 0;
    s.fx.add(new Fx(2, { last: true })); part(); assert.deepEqual(events.filter(x => /2$/.test(x)), ['render 2'], '還沒重畫，先不放'); M.isActive(); assert.deepEqual(events.filter(x => /2$/.test(x)), ['render 2', 'free 2']); assert.equal(s.r.PostProcess.depthReaders.some(f => f()), false);
    const gone = new Fx(5); s.fx.add(gone); s.ready(); events.length = 0; part(); gone.free(s.gl); assert.deepEqual(events.filter(x => /5$/.test(x)), ['render 5'], '場景畫完到重畫之間被收掉（實體離場）：也等重畫完'); M.render(s.gl, 'IN', null); assert.deepEqual(events.filter(x => /5$/.test(x)), ['render 5', 'render 5', 'free 5']); gone.needCleanUp = true; s.once();
    s.ready(); events.length = 0; s.fx.add(new Fx(3, { last: true })); part(); s.fx.free(s.gl); assert.equal(events.filter(x => x === 'free 3').length, 1, '換圖');
  },
  '技能光：沒更新光場的那一格、光關掉時，演完立刻放，不留到以後': ({ gfx }) => {
    const s = stage(gfx), events = [], Fx = kind(events); s.fx.add(new Fx(1)); s.ready(); s.lit(); events.length = 0;
    s.fx.add(new Fx(2, { last: true })); const f = s.once();
    assert.equal(f.fresh, false); assert.deepEqual(events.filter(x => /render 2|free 2/.test(x)), ['render 2', 'free 2']);
    s.r.advance(5000); events.length = 0; const late = new Fx(3, { last: true }); s.fx.add(late); s.r.settings.enabled = false; s.r.frame(); s.once();
    assert.deepEqual(events.filter(x => /3/.test(x)), ['render 3', 'free 3']);
  },
  '技能光：每畫一次就往前一步的特效（氣功彈淡入）不會因為補畫變快，補的那筆和主畫面一樣': ({ gfx }) => {
    const s = stage(gfx), seen = [], Ball = class { initialAlpha = 0; render(g) { seen.push(this.initialAlpha); g.blendFunc(g.SRC_ALPHA, PLAIN); g.drawArrays(g.TRIANGLES, 1, 6); this.initialAlpha = Math.min(this.initialAlpha + 0.005, 1); } }, ball = new Ball(); // SpiritSphere.js:226-228
    s.fx.add(ball); s.ready(); const from = ball.initialAlpha; for (let i = 0; i < 4; i++) { seen.length = 0; s.lit(); assert.equal(seen.length, 2); assert.equal(seen[0], seen[1], '補的那筆用同一個透明度'); s.once(); }
    assert.equal(Math.round((ball.initialAlpha - from) / 0.005), 8, '8 格走 8 步');
  },
  '技能光：原廠特效裡「每畫一次就往前一步」的欄位只有 initialAlpha，其餘都照時間（同一刻再畫一次不變）': () => {
    // 補畫會把 render 再叫一次，所以這是做法的前提；原廠檔更新時多一個就紅，要先看它是不是照時間算。下面是逐支讀過、照時間補到現在為止的（第二次叫不動）
    const byTime = ['AreaSpawner.spawned', 'BoltRain.nextSpark', 'CastRing.ticks', 'GroundAura._accumTime', 'PokJukWeatherEffect._accumTime', 'RainWeather.lastEmitTick', 'RotateLine.age', 'SnowWeather.lastEmitTick', 'Trail.nextSpawnTick'];
    const dir = new URL('../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/', import.meta.url), found = [];
    for (const file of readdirSync(dir).filter(f => /^\w+\.js$/.test(f))) {
      const text = readFileSync(new URL(file, dir), 'utf8').replaceAll('\r\n', '\n'), body = /\n\trender\([^)]*\) \{\n([\s\S]*?)\n\t\}\n/.exec(text)?.[1] ?? '';
      for (const m of body.matchAll(/\b(?:this|self)\.(\w+)(?:\+\+|--| [+*-]= | = (?:Math\.\w+\()?(?:this|self)\.\1 [+*-])/g)) found.push(file.slice(0, -3) + '.' + m[1]);
    }
    assert.deepEqual([...new Set(found)].filter(x => !byTime.includes(x)), ['SpiritSphere.initialAlpha', 'WarlockSphere.initialAlpha']); assert.deepEqual(byTime.filter(x => !found.includes(x)), [], '清單上的都還掃得到（掃描沒有失效）');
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
  '技能光：沒有會發光的特效就整段不做，場景中途換畫布 0 次（以前最後一個特效加進來之後還跑 4 秒，煙囪冒煙的地圖從來不停）；一有光當格就拍，光沒了最後那張用完就停': ({ gfx }) => {
    const binds = f => f.log.filter(x => 'bind' in x).length, made = (name, dst, more = {}) => { const C = { [name]: class { constructor() { Object.assign(this, more); } render(g) { g.blendFunc(g.SRC_ALPHA, dst); g.drawArrays(g.TRIANGLES, 7, 6); } free() {} } }[name]; return new C(); };
    const s = stage(gfx), smoke = () => made('ThreeDEffect', PLAIN, { blendMode: undefined }), spark = () => made('ThreeDEffect', LIGHT, { blendMode: 2 }), quiet = (what, n = 6) => { for (let i = 0; i < n; i++) { const f = s.once(); assert.deepEqual([binds(f), f.fresh, s.r.gfx.diagnostics().light.active], [0, false, false], what + ' 第 ' + i + ' 格'); } };
    s.fx.add(smoke()); quiet('只有煙'); s.fx.add(made('EffectPrim', PLAIN)); s.fx.add(made('Cylinder', PLAIN, { blendMode: 8 })); quiet('EffectPrim、一般混色的圓柱'); s.fx.add(made('GroundAura', LIGHT, { renderBeforeEntities: true, before: true })); quiet('腳下那層的光環本來就不算');
    const light = spark(); s.fx.add(light); const first = s.once(); assert.ok(first.fresh, '一有光，當格就拍'); assert.deepEqual([1, 2, 3, 4].map(() => s.once().fresh), [false, true, false, true], '亮著的時候照舊隔一格拍一次');
    light.needCleanUp = true; const last = [1, 2].map(() => { const f = s.once(); return [f.fresh, binds(f), s.r.gfx.diagnostics().light.active]; }); assert.deepEqual(last, [[false, 0, true], [false, 0, false]], '演完：上一張光場那一格還要用，用完就停（以前是再拍一張全黑，畫面一樣）'); quiet('光演完');
    const mk = s.gl.createTexture; let fresh = 0; s.gl.createTexture = (...a) => { fresh++; return mk(...a); }; s.fx.add(spark()); assert.ok(s.once().fresh, '再放一次：當格就亮'); assert.equal(fresh, 0, '4 秒內不重配暫存');
    const t = stage(gfx); for (const name of ['StrEffect', 'SpiritSphere', 'Mystery']) { const u = stage(gfx); u.fx.add(made(name, LIGHT)); assert.ok(u.once().fresh, name + '：混色寫在檔案裡、寫死是光、不認得的，一律當會發光'); }
    const loose = made('LPEffect', LIGHT); loose.free = undefined; t.fx.add(loose); assert.ok(t.once().fresh); t.once(); loose.needCleanUp = true; t.once(); t.once(); const off = t.once(); assert.deepEqual([binds(off), t.r.gfx.diagnostics().light.active], [0, false], '沒有 free 的類別演完也不會卡著');
    const web = made('SpiderWeb', LIGHT); web.free = undefined; t.fx.add(web); assert.ok(t.once().fresh); t.fx.free(t.gl); t.once(); t.once(); assert.equal(t.r.gfx.diagnostics().light.active, false, '沒有 free 的類別，換圖清掉之後也不會一直算活著');
    const pc = stage(gfx, { attrs: { antialias: true } }); pc.fx.add(smoke()); assert.equal([1, 2, 3, 4].filter(() => pc.once().fresh).length, 2, '電腦的畫布有 4 倍取樣，開關會換掉邊緣的樣子：照舊跟著 4 秒');
  },
  '技能光：小圖（貼圖、畫布、深度）開了又關都還回去，不會越積越多：技能演完、換圖、改尺寸': ({ gfx }) => {
    const s = stage(gfx), { gl, r } = s, live = { Texture: 0, Framebuffer: 0, Renderbuffer: 0 }, FULL = { Texture: 6, Framebuffer: 6, Renderbuffer: 1 }, NONE = { ...live }, Fx = kind([]), M = r.mods()[0];
    for (const k of Object.keys(live)) { gl['create' + k] = () => { live[k]++; return { k }; }; gl['delete' + k] = x => { if (x) live[k]--; }; }
    for (let i = 0; i < 3; i++) for (const [name, end] of [['演完 4 秒後', e => { e.needCleanUp = true; r.advance(gfx.GFX.holdMs + 1); M.isActive(); }], ['換圖', e => { M.clean(gl); M.init(gl); e.needCleanUp = true; }]]) {
      const e = new Fx(1, { dst: LIGHT }); s.fx.add(e); s.ready(); assert.deepEqual(live, FULL, '亮著：小圖六張、深度一塊'); gl.canvas.width += 40; s.ready(); assert.deepEqual(live, FULL, '改尺寸：舊的還了才開新的'); end(e); assert.deepEqual(live, NONE, name + '都還回去');
    }
  },
  '技能光：小圖整張蓋掉之前先清（手機的分塊顯示卡沒清就要先把舊的整張讀回來）；重畫的那張從「什麼都還沒加」開始，不管頁面的清屏色': ({ gfx }) => {
    const s = stage(gfx), Fx = kind([]), seq = [], under = s.gl.bindFramebuffer; let at = null; s.fx.add(new Fx(1)); s.fx.add(new Fx(2, { dst: LIGHT })); s.ready();
    s.gl.bindFramebuffer = (t, f) => { if (t !== s.gl.READ_FRAMEBUFFER) at = f; under(t, f); }; s.gl.clear = () => seq.push(['clear', at]); s.gl.clearBufferfv = (what, i, v) => seq.push(['fill', at, s.gl.isEnabled(s.gl.SCISSOR_TEST) ? cut : 'all', [...v]]); let cut = null; s.gl.scissor = (...a) => { cut = a.join(); }; const quad = s.gl.drawArrays; s.gl.drawArrays = (...a) => { seq.push(['draw', at]); assert.equal(s.gl.isEnabled(s.gl.SCISSOR_TEST), false, '畫的時候沒有剪裁框'); quad(...a); };
    s.lit(); const clears = seq.map((e, i) => (e[0] === 'clear' ? i : -1)).filter(i => i >= 0);
    assert.equal(clears.length, 5, '算亮度、四趟模糊各清一次'); for (const i of clears) assert.deepEqual(seq[i + 1], ['draw', seq[i][1]], '清完接著就把同一張整張蓋掉');
    const from = seq.findIndex(e => e[0] === 'fill'), at0 = seq[from][1]; assert.deepEqual([seq.filter(e => e[0] === 'fill').length, ...seq.slice(from, from + 3)], [2, ['fill', at0, 'all', [0, 0, 0, 1]], ['fill', at0, '194,0,97,211', [1, 1, 1, 1]], ['draw', at0]], '①②從全黑、透明度 1 開始（同以前那張快照的底），③從 1 開始（原來的場景全在）');
  },
  '技能光：用完不在 gl 上留原生方法（留著的話換新環境後會一直畫到舊環境＝全黑）': ({ gfx }) => {
    const s = stage(gfx, { native: true }), Fx = kind([]); s.fx.add(new Fx(1)); const own = k => Object.getOwnPropertyDescriptor(s.gl, k); // 假 gl 的方法在原型那層，gl 自己身上沒有
    assert.deepEqual(['drawArrays', 'drawElements', 'drawArraysInstanced'].map(own), [undefined, undefined, undefined]);
    for (let i = 0; i < 3; i++) s.once();
    assert.deepEqual(['drawArrays', 'drawElements', 'drawArraysInstanced'].map(own), [undefined, undefined, undefined]);
  },
  '開關：記著的直接答，不問顯示卡；沒在記的照問；換新環境重查': ({ gfx }) => {
    const on = new Set([3042]), asked = [], sent = []; let ctx = on;
    const gl = { BLEND: 3042, DEPTH_TEST: 2929, CULL_FACE: 2884, SCISSOR_TEST: 3089, STENCIL_TEST: 2960, getParameter: () => null, isEnabled: c => { asked.push(c); return ctx.has(c); }, enable: c => { sent.push(['enable', c]); ctx.add(c); }, disable: c => { sent.push(['disable', c]); ctx.delete(c); } };
    for (const k of ['bindFramebuffer', 'useProgram', 'bindBuffer', 'viewport', 'blendFunc', 'blendFuncSeparate', 'depthMask']) gl[k] = () => {};
    gl.deleteBuffer = () => {}; const st = gfx.trackGlState(gl), buf = {}; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.deleteBuffer(buf); assert.equal(st.buffer, null, '刪掉正綁著的頂點緩衝＝解除綁定，還原時不綁一個已經刪掉的'); asked.length = 0;
    assert.deepEqual([gl.isEnabled(3042), gl.isEnabled(2929)], [true, false], '裝的時候查過一次');
    gl.disable(3042); gl.enable(2929); gl.enable(32823);
    assert.deepEqual([gl.isEnabled(3042), gl.isEnabled(2929)], [false, true]);
    assert.deepEqual(asked, [], '一次都沒問顯示卡'); assert.deepEqual(sent, [['disable', 3042], ['enable', 2929], ['enable', 32823]], '開關照送');
    assert.equal(gl.isEnabled(32823), true); assert.deepEqual(asked, [32823], '沒在記的（POLYGON_OFFSET_FILL）照問');
    ctx = new Set([2884]); st.reread(); assert.deepEqual([3042, 2929, 2884].map(c => gl.isEnabled(c)), [false, false, true], '新環境的狀態');
  },
  '技能光：畫質平衡器收到 0 就整段不做（不拍、不補、不換畫布），暫存留著、4 秒沒有特效才放；淡的時候照幾成加；回到 1 和原來一樣、不重配': ({ gfx }) => {
    let k = 1; const s = stage(gfx, { amount: name => (name === 'glow' ? k : 1) }), Fx = kind([]), made = []; for (let i = 1; i <= 5; i++) s.fx.add(new Fx(i));
    const gain = () => { let v = null; s.gl.uniform2f = (at, ...x) => { v = x; }; s.r.mods()[0].render(s.gl, 'IN', null); s.gl.uniform2f = () => {}; return v; }, binds = f => f.log.filter(x => 'bind' in x).length; // 合成那一趟最後一個 uniform2f＝(照亮, 泛光)
    s.ready(); const full = s.lit(), at1 = gain(); assert.deepEqual(at1, [gfx.GFX.spill, gfx.GFX.glow]); s.gl.deleteTexture = t => made.push(t);
    k = 0.5; s.once(); s.once(); assert.deepEqual(gain(), at1.map(v => v / 2)); assert.equal(made.length, 0);
    k = 0; const none = [s.once(), s.once()]; for (const f of none) { assert.deepEqual([binds(f), f.log.filter(x => x.draw).length], [0, 5], '特效照畫一次，其他都沒有'); } assert.equal(s.r.mods()[0].isActive(), false); assert.equal(made.length, 0, '暫存留著'); const mk = s.gl.createTexture; let fresh = 0; s.gl.createTexture = (...a) => { fresh++; return mk(...a); };
    k = 1; s.ready(); assert.deepEqual([binds(s.lit()), gain(), fresh], [binds(full), at1, 0], '回來不重配'); k = 0; s.r.advance(gfx.GFX.holdMs + 1); s.r.mods()[0].isActive(); assert.equal(made.length, 6, '特效沒了：放掉');
  },
};
// 一個舊環境、一個新環境；lose()＝舊的被收走、當場換成新的
function contexts(context, wrap) {
  const log = [], told = []; class Ctx { constructor(name) { this.name = name; } isContextLost() { return false; } getError() { return 0; } get canvas() { return this.name; } createTexture() { return { by: this.name }; } }
  for (const k of ['viewport', 'clearDepth', 'enable', 'depthFunc', 'blendFunc', 'drawArrays', 'drawElements', 'uniform1f', 'uniform1i', 'uniform2f', 'uniform3f', 'uniform4f', 'uniform2fv', 'uniform3fv', 'uniform4fv', 'uniformMatrix4fv', 'getUniformLocation', 'useProgram', 'bindTexture', 'texImage2D', 'texParameteri', 'deleteTexture']) Ctx.prototype[k] = function (...a) { log.push([this.name, k, ...a]); };
  const old = new Ctx('舊'), fresh = new Ctx('新'), heard = {}, sheet = () => ({ style: {}, hasAttribute: () => false, addEventListener: (k, f) => { heard[k] = f; }, dispatchEvent() {}, replaceWith() {}, ownerDocument: { createElement: sheet } });
  const Renderer = { gl: context.shellGl(old), canvas: sheet() }, { gl } = Renderer; wrap?.(gl);
  context.watchContext({ Renderer, getContext: () => fresh, on: kind => { told.push(kind); }, doc: { hidden: false, addEventListener() {} } });
  return { gl, log, told, lose() { paged(() => heard.webglcontextlost({ isTrusted: true })); log.length = 0; } };
}
CHECKS['換新繪圖環境：每個呼叫都到新環境（含有人留在 gl 上的原生方法），自己包了一層的照舊在最外面'] = ({ context }) => {
  let counted = 0; const { gl, log, lose } = contexts(context, g => { const under = g.uniform1f; g.uniform1f = function (...a) { counted++; return under.apply(this, a); }; }); // 開機時包一層的（odin-hunt-diary countGl、odin-gfx trackGlState 同型）
  gl.drawArrays(1); assert.deepEqual(log.at(-1), ['舊', 'drawArrays', 1], '還沒換：照舊直接畫');
  gl.drawArrays = gl.drawArrays; // 有人暫時包一層，用完把拿到的（原生的）存回去
  lose();
  gl.drawArrays(2); gl.drawElements(3); gl.uniform1f(4); gl.useProgram(5);
  assert.deepEqual(log, [['新', 'drawArrays', 2], ['新', 'drawElements', 3], ['新', 'uniform1f', 4], ['新', 'useProgram', 5]]); assert.equal(counted, 1, '包的那一層還在'); assert.equal(gl.canvas, '新');
};
CHECKS['開機收尾：殼換成原生方法，不是刪掉（一個物件刪過幾百個屬性，WebKit 之後每次讀它都走慢路）；環境被收之後照樣轉到新的'] = ({ context }) => {
  let boot = null; const { gl, log, lose } = contexts(context, g => { boot = Object.getOwnPropertyNames(g).sort(); }), proto = Object.getPrototypeOf(gl), own = k => Object.getOwnPropertyDescriptor(gl, k);
  assert.ok(boot.includes('drawElements') && boot.includes('canvas')); assert.deepEqual(boot.filter(k => !own(k)), [], '開機時裝在 gl 身上的一個都沒少');
  assert.equal(gl.drawElements, proto.drawElements, '熱路徑是原生方法'); assert.equal(own('canvas').get, Object.getOwnPropertyDescriptor(proto, 'canvas').get); assert.equal(gl.canvas, '舊');
  delete gl.viewport; lose(); assert.notEqual(gl.drawElements, proto.drawElements); gl.drawElements(1); gl.viewport(2); assert.deepEqual(log, [['新', 'drawElements', 1], ['新', 'viewport', 2]], '有人把 gl 身上的刪掉（露出原型的）也裝回'); assert.equal(gl.canvas, '新');
};
CHECKS['同一個參數送一樣的值就不送（g211-fps-main）：變了才送、一個參數只有一個位置、換新環境全部重送'] = ({ context }) => {
  const { gl, log, lose } = contexts(context, g => context.sameUniforms(g)), a = {}, b = {}, c = {}, d = {}, v = Float32Array.of(1, 2, 3), m = new Float32Array(16).fill(0.1);
  const sent = run => { log.length = 0; run(); return log.map(([where, name]) => `${where} ${name}`); };
  const all = () => { gl.uniform1f(a, 0.5); gl.uniform1i(b, 3); gl.uniform3f(c, 1, 2, 3); gl.uniformMatrix4fv(d, false, m); }, each = where => ['uniform1f', 'uniform1i', 'uniform3f', 'uniformMatrix4fv'].map(k => `${where} ${k}`);
  assert.deepEqual(sent(all), each('舊'), '第一次都送'); assert.deepEqual(sent(all), [], '一樣就不送');
  assert.deepEqual(sent(() => { gl.uniform3fv(c, v); v[2] = 4; gl.uniform3fv(c, v); gl.uniform3fv(c, v); gl.uniform3f(c, 1, 5, 4); gl.uniform3f(c, 0, 5, 4); gl.uniform1f(a, 0.6); gl.uniform1f(a, 0.5); m[15] = 0.2; gl.uniformMatrix4fv(d, false, m); }),
    ['舊 uniform3fv', '舊 uniform3f', '舊 uniform3f', '舊 uniform1f', '舊 uniform1f', '舊 uniformMatrix4fv'], '任何一個數變了就送（同一個陣列改內容也算），改回來也送');
  const f = {}; assert.deepEqual(sent(() => { gl.uniform1i(f, true); gl.uniform1i(f, true); gl.uniform1i(f, 1); gl.uniform1i(f, false); gl.uniform1i(f, 0); }), ['舊 uniform1i', '舊 uniform1i'], '真假值也認得一樣');
  const e = {}, long = new Float32Array(32); assert.equal(sent(() => { gl.uniform4fv(e, long); gl.uniform4fv(e, long); }).length, 2, '長的陣列不比、照送'); assert.deepEqual(sent(() => { gl.uniform1f(null, 1); gl.uniform4fv(null, long); }), [], '著色器沒有的參數不必送');
  const p = { uniform: { uA: a, 'uL[0]': e } }; assert.deepEqual([gl.getUniformLocation(p, 'uA'), gl.getUniformLocation(p, 'uL')], [a, e], '建程式時列好的那個位置'); assert.equal(gl.getUniformLocation(p, 'uA'), a);
  assert.deepEqual(sent(() => gl.getUniformLocation(p, 'uB')), ['舊 getUniformLocation'], '表裡沒有的才問');
  lose(); assert.deepEqual(sent(all), each('新'), '新環境的程式是重放的，值全沒了'); assert.deepEqual(sent(all), []);
};
CHECKS['換新繪圖環境：爆擊底圖與 MISS 字樣在新環境重建（只重載畫面用的那一套），設定、版本、讀檔都還原'] = async ({ context }) => {
  const { default: Damage } = await paged(() => import('../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Damage.js')), { default: Configs } = await import('../../ops/ro-stack/dashboard/vendor/rbl/Core/Configs.js'), { default: version } = await import('../../ops/ro-stack/dashboard/vendor/rbl/__stubs__/Network/PacketVerManager.js');
  const mob = { objecttype: 5, constructor: { TYPE_PC: 0 }, position: [0, 0, 0], GID: 1 };
  LEAF['Client.js'].getFiles = getFiles; version.value = 20211103; Configs.set('enableDmgSuffix', undefined); // 模組是共用的：改壞版可能沒還原
  const shown = gl => { LEAF.used = []; LEAF.gl = gl; Damage.add(0, mob, 0); Damage.add(9, mob, 0, 0, Damage.TYPE.COMBO_B | Damage.TYPE.COMBO_FINAL); Damage.render(gl, null, null, null, 10); Damage.free(gl); return LEAF.used; }; // MISS 字樣、連擊的藍色底圖
  const { gl, lose } = contexts(context); paged(() => Damage.init(gl)); // 第一次載圖（MapRenderer.js:624）
  lose(); LEAF.files.length = 0; paged(() => Damage.init(gl)); assert.deepEqual(LEAF.files, [], '換好之後再載圖照舊什麼都不做');
  assert.deepEqual([version.value, Configs.get('enableDmgSuffix')], [20211103, undefined]); assert.equal(LEAF['Client.js'].getFiles, getFiles);
  const again = contexts(context); LEAF.files.length = 0; again.lose(); assert.equal(LEAF.files.length, 1, '只重載第一套：其他套的檔不在我們的素材裡'); assert.match(LEAF.files[0], /\.spr$/); assert.doesNotMatch(LEAF.files[0], /NewNumber|Han/);
  assert.deepEqual(again.told, ['lost', 'renewed']);
  const seen = paged(() => shown(again.gl)); assert.equal(seen.length, 3); assert.deepEqual(seen, ['新', '新', '新'], '底圖還是舊環境的：顯示卡拒絕，畫成上一張貼圖');
};
CHECKS['換新繪圖環境：字樣重載時讀檔器丟錯，環境照樣換好（不能為了幾個字讓整個畫面回不來）'] = ({ context }) => {
  LEAF['Client.js'].getFiles = () => { throw new Error('讀檔器還沒好'); }; const said = [], error = console.error; console.error = (...a) => { said.push(a.join(' ')); };
  try { const c = contexts(context); c.lose(); assert.deepEqual(c.told, ['lost', 'renewed']); assert.match(said.join('\n'), /讀檔器還沒好/, '有留下紀錄'); c.gl.drawArrays(1); assert.deepEqual(c.log.at(-1), ['新', 'drawArrays', 1]); } finally { console.error = error; LEAF['Client.js'].getFiles = getFiles; }
};
