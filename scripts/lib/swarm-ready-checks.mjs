// G8L-211 怪群開得起來（g211-swarm-ready）：每條規則一支檢查，正常版（test-g211-swarm-ready.mjs）與故意改壞的版本（test-g211-swarm-ready-mutations.mjs）跑同一套。
// 期望值出處：
// - 技能光：補畫要和以前「畫一筆、切過去補一筆」完全同一組筆、同一個順序（真舞台逐位元組比對：g211-swarm-ready REPORT §1）；換畫布次數固定，不隨特效變多（工作單第 1 項）。
//   原廠順序 EffectManager.js:515 beforeRender → :570 render → :582 free（這一格演完的）→ :590 afterRender → :594 類別 free。
//   有兩種算法（odin-gfx-light.mjs mode.late），這裡是預設的舊算法；新的那種自己的規則在 light-late-checks.mjs，標 on = stage 的這幾條兩種都跑（on＝用哪一種舞台）。
// - 開關：iPhone 的 Safari 每問一次 gl.isEnabled 都是同步來回（WebKit RemoteGraphicsContextGLProxy::isEnabled＝sendSync）→ 記著的直接答。
// - 降級（穩定 999／1000／1001／3000 毫秒一格都要降、真的切背景不誤降）：兩支自己的降級都併進畫質平衡器，檢查在 test-g211-balance。
// - 換新繪圖環境：iPhone 收走環境後，舞台手上那個 gl 的每個呼叫都要轉到新的（odin-rbl-context.mjs 檔頭）；漏一個＝畫到舊環境＝全黑（g211-stress shots/std-恢復後.png）。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { effectLayer, rig } from './odin-gfx-test-rig.mjs';

// odin-rbl-context.mjs 的原廠模組（瀏覽器才載得動）換成什麼都不做的替身；玻璃畫法的開關（odin-glass.mjs）用真的；傷害數字（Damage.js）、設定（Configs.js）、版本樁用真的，它們要的葉子（解碼、畫精靈、檔案）在 LEAF
const VENDOR = 'data:text/javascript,export default new Proxy(function () {}, { get: () => () => undefined }); export const texturesReset = () => {};', REAL = /\/(Damage|Configs|PacketVerManager)\.js$|\/odin-glass\.mjs$/;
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

// ---- 技能光：一個舞台，記下每一次綁畫布與每一筆畫（畫在畫布的第幾塊、實際怎麼混色）
export function stage({ installGfx }, { native = false, keep = null, amount, attrs = null } = {}) {
  const fx = effectLayer(); keep?.({ EffectManager: fx, now: () => 0 }); // 正式舞台先裝 installEffectKeep（odin-rbl-stage.mjs），它也包類別的 free
  const r = rig({ install: installGfx, attrs, io: { EffectManager: fx, amount } }), { gl } = r, log = [];
  r.gfx.forceWeather('clear'); r.frame(); r.frame();
  const bind = gl.bindFramebuffer, view = gl.viewport, f2 = gl.blendFunc, f4 = gl.blendFuncSeparate; let at = null, size = null, left = 0, func = [];
  gl.bindFramebuffer = (t, f) => { if (t !== gl.READ_FRAMEBUFFER) at = f; log.push({ bind: f }); bind(t, f); };
  gl.viewport = (x, y, w, h) => { size = [w, h]; left = x; view(x, y, w, h); }; gl.blendFunc = (a, b) => { func = [a, b, a, b]; f2(a, b); }; gl.blendFuncSeparate = (...a) => { func = a; f4(...a); };
  if (!native) for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced']) gl[k] = (...a) => { log.push({ draw: k, id: a[1], at, size, args: a, block: left / size?.[0], mix: gl.isEnabled(gl.BLEND) ? func.join() : '不混' }); };
  const once = () => { log.length = 0; r.mods()[0].isActive(); fx.render(gl, 'MV', 'PJ', 'FOG', 7, false); return { log: [...log], fresh: r.gfx.diagnostics().light.fresh }; };
  const ready = () => { for (let i = 0; !once().fresh; i++) assert.ok(i < 3, '光場隔幀更新'); assert.equal(once().fresh, false); }; // 之後的下一格就是更新光場的那格（暫存也都配好了）
  const lit = () => { const f = once(); assert.ok(f.fresh, '這格要更新光場'); return f.log; };
  // 主畫面＝第一次換畫布目標以外畫的；補畫＝畫進「之前」那張 1/4 快照（390×844 → 97×211）的
  const parts = list => { const main = list.filter(x => x.draw && x.size?.[0] !== 97 && x.id !== 0), again = list.filter(x => x.draw && x.size?.[0] === 97 && x.id !== 0); return { main, again }; }; // id 0：全畫面四邊形（合成自發光）
  return { fx, r, gl, log, once, ready, lit, parts, at: () => at };
}
export const PLAIN = 'ONE_MINUS_SRC_ALPHA', LIGHT = 'ONE';
// 一個特效類別：畫一筆（id 當起點頂點），記下每一個呼叫
export function kind(events, name = 'Fx') {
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
  '技能光：這一格剛演完的特效也補到，補完才放它的貼圖；類別最後一個演完也一樣': ({ gfx, on = stage }) => {
    const s = on(gfx), events = [], Fx = kind(events); s.fx.add(new Fx(1)); s.ready(); events.length = 0;
    s.fx.add(new Fx(2, { last: true })); // 只畫這一格就演完
    assert.deepEqual(s.parts(s.lit()).again.map(x => x.id), [1, 2], '演完的那一格還是有補（不然它會被當成光閃一下）');
    assert.deepEqual(events.filter(x => /2$/.test(x)), ['render 2', 'render 2', 'free 2'], '補畫完才放，只放一次'); s.ready(); s.lit(); assert.equal(events.filter(x => x === 'free 2').length, 1, '之後不會再放一次');
    const t = on(gfx), seen = [], One = kind(seen, 'One'), Other = kind([], 'Other'); t.fx.add(new Other(9)); t.ready(); t.fx.add(new One(4, { last: true }));
    assert.deepEqual(t.parts(t.lit()).again.map(x => x.id), [9, 4]); assert.deepEqual(seen.slice(-2), ['free 4', 'One free'], '類別的著色器也等補畫完'); assert.equal(seen.filter(x => x === 'One free').length, 1);
  },
  '技能光：最後畫的那個特效演完連頂點緩衝也刪掉時，不再綁回那個已經刪掉的': ({ gfx }) => {
    const s = stage(gfx), dead = new Set(), wrong = [], under = s.gl.bindBuffer, Fx = class { constructor(last) { this.buf = { last }; this.last = last; } render(g) { g.bindBuffer(g.ARRAY_BUFFER, this.buf); g.drawArrays(g.TRIANGLES, 1, 6); this.needCleanUp = this.last; } free(g) { dead.add(this.buf); g.deleteBuffer(this.buf); } };
    s.gl.bindBuffer = (t, b) => { if (dead.has(b)) wrong.push(b); under(t, b); }; const keep = new Fx(false); s.fx.add(keep); s.ready(); s.fx.add(new Fx(true)); s.lit(); assert.equal(dead.size, 1); assert.deepEqual(wrong, []);
    s.ready(); const last = []; s.gl.bindBuffer = (t, b) => { last.push(b); under(t, b); }; s.lit(); assert.equal(last.at(-1), keep.buf, '還在的照舊綁回去');
  },
  '技能光：沒更新光場的那一格、光關掉時，演完立刻放，不留到以後': ({ gfx, on = stage }) => {
    const s = on(gfx), events = [], Fx = kind(events); s.fx.add(new Fx(1)); s.ready(); s.lit(); events.length = 0;
    s.fx.add(new Fx(2, { last: true })); const f = s.once();
    assert.equal(f.fresh, false); assert.deepEqual(events.filter(x => /render 2|free 2/.test(x)), ['render 2', 'free 2']);
    s.r.advance(5000); events.length = 0; const late = new Fx(3, { last: true }); s.fx.add(late); s.r.settings.enabled = false; s.r.frame(); s.once();
    assert.deepEqual(events.filter(x => /3/.test(x)), ['render 3', 'free 3']);
  },
  '技能光：每畫一次就往前一步的特效（氣功彈淡入）不會因為補畫變快，補的那筆和主畫面一樣': ({ gfx, on = stage }) => {
    const s = on(gfx), seen = [], Ball = class { initialAlpha = 0; render(g) { seen.push(this.initialAlpha); g.blendFunc(g.SRC_ALPHA, PLAIN); g.drawArrays(g.TRIANGLES, 1, 6); this.initialAlpha = Math.min(this.initialAlpha + 0.005, 1); } }, ball = new Ball(); // SpiritSphere.js:226-228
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
  '技能光：子類別用 super.render 的只補一次；同一類別只包一層': ({ gfx, swarm, on = stage }) => {
    const s = on(gfx, { keep: swarm.installEffectKeep }), events = [], Base = kind(events, 'Base'); class Arc extends Base { render(g, tick) { super.render(g, tick); } static beforeRender(...a) { super.beforeRender(...a); } }
    s.fx.add(new Base(1)); s.fx.add(new Arc(2)); s.fx.add(new Arc(3)); s.ready();
    assert.deepEqual(s.parts(s.lit()).again.map(x => x.id), [1, 2, 3]);
    const was = [Base.prototype.render, Arc.prototype.render, Base.free, Arc.free]; for (let i = 0; i < 5; i++) { s.fx.add(new Base(9)); s.fx.add(new Arc(9)); }
    assert.deepEqual([Base.prototype.render, Arc.prototype.render, Base.free, Arc.free], was, '每加一個特效不會多包一層');
  },
  '技能光：特效自己丟錯，顯示卡方法、記錄、該放的都還回去': ({ gfx, on = stage }) => {
    const s = on(gfx), events = [], Fx = kind(events), bad = new Fx(2, { boom: true }), draw = s.gl.drawArrays; s.fx.add(new Fx(1)); s.ready();
    events.length = 0; s.fx.add(new Fx(3, { last: true })); s.fx.add(bad); assert.throws(() => s.once(), /壞掉的特效/);
    assert.equal(s.gl.drawArrays, draw); assert.equal(events.filter(x => x === 'free 3').length, 1, '丟錯之前演完的照樣放掉');
    bad.boom = false; bad.last = true; s.once(); assert.equal(events.filter(x => x === 'free 2').length, 1, '沒更新光場的格照樣立刻放');
    assert.deepEqual(s.parts(s.lit()).again.map(x => x.id), [1], '下一次照常補畫');
  },
  '技能光：沒有會發光的特效就整段不做，場景中途換畫布 0 次（以前最後一個特效加進來之後還跑 4 秒，煙囪冒煙的地圖從來不停）；一有光當格就拍，光沒了最後那張用完就停': ({ gfx, on = stage }) => {
    const binds = f => f.log.filter(x => 'bind' in x).length, made = (name, dst, more = {}) => { const C = { [name]: class { constructor() { Object.assign(this, more); } render(g) { g.blendFunc(g.SRC_ALPHA, dst); g.drawArrays(g.TRIANGLES, 7, 6); } free() {} } }[name]; return new C(); };
    const s = on(gfx), smoke = () => made('ThreeDEffect', PLAIN, { blendMode: undefined }), spark = () => made('ThreeDEffect', LIGHT, { blendMode: 2 }), quiet = (what, n = 6) => { for (let i = 0; i < n; i++) { const f = s.once(); assert.deepEqual([binds(f), f.fresh, s.r.gfx.diagnostics().light.active], [0, false, false], what + ' 第 ' + i + ' 格'); } };
    s.fx.add(smoke()); quiet('只有煙'); s.fx.add(made('EffectPrim', PLAIN)); s.fx.add(made('Cylinder', PLAIN, { blendMode: 8 })); quiet('EffectPrim、一般混色的圓柱'); s.fx.add(made('GroundAura', LIGHT, { renderBeforeEntities: true, before: true })); quiet('腳下那層的光環本來就不算');
    const light = spark(); s.fx.add(light); const first = s.once(); assert.ok(first.fresh, '一有光，當格就拍'); assert.deepEqual([1, 2, 3, 4].map(() => s.once().fresh), [false, true, false, true], '亮著的時候照舊隔一格拍一次');
    light.needCleanUp = true; const last = [1, 2].map(() => { const f = s.once(); return [f.fresh, binds(f), s.r.gfx.diagnostics().light.active]; }); assert.deepEqual(last, [[false, 0, true], [false, 0, false]], '演完：上一張光場那一格還要用，用完就停（以前是再拍一張全黑，畫面一樣）'); quiet('光演完');
    const mk = s.gl.createTexture; let fresh = 0; s.gl.createTexture = (...a) => { fresh++; return mk(...a); }; s.fx.add(spark()); assert.ok(s.once().fresh, '再放一次：當格就亮'); assert.equal(fresh, 0, '4 秒內不重配暫存');
    const t = on(gfx); for (const name of ['StrEffect', 'SpiritSphere', 'Mystery']) { const u = on(gfx); u.fx.add(made(name, LIGHT)); assert.ok(u.once().fresh, name + '：混色寫在檔案裡、寫死是光、不認得的，一律當會發光'); }
    const loose = made('LPEffect', LIGHT); loose.free = undefined; t.fx.add(loose); assert.ok(t.once().fresh); t.once(); loose.needCleanUp = true; t.once(); t.once(); const off = t.once(); assert.deepEqual([binds(off), t.r.gfx.diagnostics().light.active], [0, false], '沒有 free 的類別演完也不會卡著');
    const web = made('SpiderWeb', LIGHT); web.free = undefined; t.fx.add(web); assert.ok(t.once().fresh); t.fx.free(t.gl); t.once(); t.once(); assert.equal(t.r.gfx.diagnostics().light.active, false, '沒有 free 的類別，換圖清掉之後也不會一直算活著');
    const pc = on(gfx, { attrs: { antialias: true } }); pc.fx.add(smoke()); assert.equal([1, 2, 3, 4].filter(() => pc.once().fresh).length, 2, '電腦的畫布有 4 倍取樣，開關會換掉邊緣的樣子：照舊跟著 4 秒');
  },
  '技能光：小圖整張蓋掉之前先清（手機的分塊顯示卡沒清就要先把舊的整張讀回來）；要在上面補畫的那張，拍下來的底不能清掉': ({ gfx }) => {
    const s = stage(gfx), Fx = kind([]), seq = [], under = s.gl.bindFramebuffer; let at = null; s.fx.add(new Fx(1)); s.fx.add(new Fx(2, { dst: LIGHT })); s.ready();
    s.gl.bindFramebuffer = (t, f) => { if (t !== s.gl.READ_FRAMEBUFFER) at = f; under(t, f); }; s.gl.clear = () => seq.push(['clear', at]); s.gl.blitFramebuffer = () => seq.push(['blit', at]); const quad = s.gl.drawArrays; s.gl.drawArrays = (...a) => { seq.push(['draw', at]); quad(...a); };
    s.lit(); s.r.mods()[0].render(s.gl, 'IN', null); const clears = seq.map((e, i) => (e[0] === 'clear' ? i : -1)).filter(i => i >= 0);
    assert.equal(clears.length, 7, '前後兩張快照、自發光、四趟模糊各清一次'); for (const i of clears) assert.deepEqual([seq[i + 1][0] === 'clear', seq[i + 1][1]], [false, seq[i][1]], '清完接著就把同一張整張蓋掉');
    const base = seq.findIndex(e => e[0] === 'blit'), again = seq.findIndex((e, i) => i > base && e[0] === 'draw' && e[1] === seq[base][1]); assert.ok(again > base); assert.ok(!seq.slice(base, again).some(e => e[0] === 'clear' && e[1] === seq[base][1]), '補畫前沒有把底清掉');
  },
  '技能光：用完不在 gl 上留原生方法（留著的話換新環境後會一直畫到舊環境＝全黑）': ({ gfx, on = stage }) => {
    const s = on(gfx, { native: true }), Fx = kind([]); s.fx.add(new Fx(1)); const names = ['drawArrays', 'drawElements', 'drawArraysInstanced'], own = () => names.map(k => Object.getOwnPropertyDescriptor(s.gl, k)?.value), was = own(); // 假 gl 的原生方法在原型那層；gl 自己身上的是記狀態那層（trackGlState）包的
    assert.ok(was.every((f, i) => typeof f === 'function' && f !== Object.getPrototypeOf(s.gl)[names[i]])); s.once(); s.once(); s.once();
    own().forEach((f, i) => assert.equal(f, was[i], names[i] + ' 還成原來那個'));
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
  '少送指令（FPS-10，12/24：主程式的錢）：深度遮罩到要畫、要清深度才送，貼圖、貼圖單元、頂點欄位一樣就不送；不管什麼順序，畫的那一刻顯示卡的狀態和一個不漏照送的一樣': ({ gfx }) => {
    const DEPTH = 256, make = () => ({ n: Math.random() }), DRAWN = ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'clearBufferfi']; let seed = 11; const rnd = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 12) % n; // 取高位元：低位元一直輪同幾個，有的動作永遠抽不到
    let renewals = 0;
    const card = () => { // 會記狀態的假顯示卡：畫、清深度的那一刻把真正的狀態拍下來
      const shots = [], sent = [], swaps = [], dead = new Set(); let c; const fresh = (mask = true, unit = 10, vao = null) => { c = { mask, unit, tex: new Map(), vao, on: new Map(), mix: [1, 0, 1, 0] }; }, now = mask => shots.push([mask ? c.mask : '—', c.unit, [...c.tex].filter(([, x]) => x).sort((a, b) => a[0] - b[0]), c.on.get(c.vao) ?? 0, c.mix.join()]); fresh();
      const gl = { TEXTURE0: 10, TEXTURE_2D: 9, TEXTURE_BINDING_2D: 11, ACTIVE_TEXTURE: 12, DEPTH_WRITEMASK: 13, VERTEX_ARRAY_BINDING: 14, DEPTH_BUFFER_BIT: DEPTH, DEPTH: 6145, BLEND_SRC_RGB: 21, BLEND_DST_RGB: 22, BLEND_SRC_ALPHA: 23, BLEND_DST_ALPHA: 24, getParameter: k => ({ 11: c.tex.get(c.unit), 12: c.unit, 13: c.mask, 14: c.vao, 21: c.mix[0], 22: c.mix[1], 23: c.mix[2], 24: c.mix[3] })[k] ?? null, [gfx.GL_LOW]: (name, fn, set) => { swaps.push(() => set(fn)); } };
      const does = { depthMask: m => { c.mask = m; }, blendFunc: (a, b) => { c.mix = [a, b, a, b]; }, blendFuncSeparate: (...a) => { c.mix = a; }, activeTexture: u => { c.unit = u; }, bindTexture: (t, x) => { if (t === 9 && !dead.has(x)) c.tex.set(c.unit, x); }, deleteTexture: x => { dead.add(x); for (const [u, y] of c.tex) if (y === x) c.tex.set(u, null); }, // 刪掉的再綁：WebGL 拒絕，綁著的不變
        bindVertexArray: v => { c.vao = v; }, deleteVertexArray: v => { c.on.delete(v); if (c.vao === v) c.vao = null; }, enableVertexAttribArray: i => { c.on.set(c.vao, (c.on.get(c.vao) ?? 0) | 1 << i); }, disableVertexAttribArray: i => { c.on.set(c.vao, (c.on.get(c.vao) ?? 0) & ~(1 << i)); },
        clear: bits => now(bits & DEPTH), clearBufferfv: what => now(what === 6145), ...Object.fromEntries(DRAWN.map(k => [k, () => now(true)])) };
      for (const k of ['bindFramebuffer', 'useProgram', 'bindBuffer', 'viewport']) does[k] = () => {}; for (const [k, f] of Object.entries(does)) gl[k] = (...a) => { sent.push([k, ...a]); f(...a); }; return { gl, shots, sent, fresh, renewed() { for (const f of swaps) f(); } };
    };
    for (let run = 0; run < 60; run++) { // 同一串隨機指令：a 有省、b 一個不漏
      const a = card(), b = card(), st = gfx.trackGlState(a.gl), tex = [make(), make(), make()], vaos = [null, null, make(), make()], both = (k, ...args) => { a.gl[k](...args); b.gl[k](...args); };
      const OPS = [() => both('depthMask', rnd(2) === 1), () => both('depthMask', rnd(2) === 1), () => both('blendFunc', rnd(2), rnd(2)), () => both('blendFuncSeparate', 1, 0, rnd(2), 0), () => both('activeTexture', 10 + rnd(3)), () => both('bindTexture', 9, [null, ...tex][rnd(4)]), () => both('bindTexture', 9, tex[rnd(3)]), () => both('bindTexture', 7, tex[0]), () => { const i = rnd(3); both('deleteTexture', tex[i]); if (rnd(2)) tex[i] = make(); },
        () => both('enableVertexAttribArray', rnd(4)), () => both('enableVertexAttribArray', rnd(4)), () => both('disableVertexAttribArray', rnd(4)), () => both('bindVertexArray', vaos[rnd(4)]), () => { const i = 2 + rnd(2); both('deleteVertexArray', vaos[i]); vaos[i] = make(); }, () => both('clear', [DEPTH, 16384, DEPTH | 16384][rnd(3)]), () => both('clearBufferfv', [6145, 6144][rnd(2)], 0, [1]),
        ...DRAWN.map(k => () => both(k, 4, 0, 3, 0, 1)), () => { if (!rnd(20)) st.extend(); }, () => { if (!rnd(10)) st.reread(); }, () => { if (!rnd(12)) { const x = [rnd(2) === 1, 10 + rnd(3), vaos[rnd(4)]]; a.fresh(...x); b.fresh(...x); a.renewed(); renewals++; } }]; // 最後三個：第一次進沉浸多記幾樣、重查；換了新的繪圖環境（停在開機重放完的樣子，各模組先重建、之後才重查）
      for (let i = 0; i < 500; i++) OPS[rnd(OPS.length)](); assert.deepEqual(a.shots, b.shots, '第 ' + run + ' 串'); assert.ok(a.sent.length < b.sent.length);
    }
    assert.ok(renewals > 40, `換環境真的抽到 ${renewals} 次`);
    const { gl, sent } = card(), st = gfx.trackGlState(gl), T = make(), count = k => sent.filter(x => x[0] === k).length; sent.length = 0; // 原廠一個接一個的特效：關深度、綁自己的貼圖、開兩個欄位、畫、開深度
    for (let i = 0; i < 50; i++) { gl.depthMask(false); assert.equal(st.depthMask, false, '問的時候答程式要的值'); gl.activeTexture(10); gl.bindTexture(9, T); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.drawElements(4, 3, 0, 0); gl.depthMask(true); }
    assert.deepEqual(['depthMask', 'activeTexture', 'bindTexture', 'enableVertexAttribArray', 'drawElements'].map(count), [1, 0, 1, 2, 50]); assert.equal(st.depthMask, true); gl.clear(16384); assert.equal(count('depthMask'), 1, '只清顏色不必送'); gl.clear(DEPTH); assert.deepEqual(sent.slice(-2), [['depthMask', true], ['clear', DEPTH]], '清深度前送');
  },
  '技能光：畫質平衡器收到 0 就整段不做（不拍、不補、不換畫布），暫存留著、4 秒沒有特效才放；淡的時候照幾成加；回到 1 和原來一樣、不重配': ({ gfx, on = stage }) => {
    let k = 1; const s = on(gfx, { amount: name => (name === 'glow' ? k : 1) }), Fx = kind([]), made = []; for (let i = 1; i <= 5; i++) s.fx.add(new Fx(i));
    const gain = () => { let v = null; s.gl.uniform2f = (at, ...x) => { v = x; }; s.r.mods()[0].render(s.gl, 'IN', null); s.gl.uniform2f = () => {}; return v; }, binds = list => list.filter(x => 'bind' in x).length; // 合成那一趟最後一個 uniform2f＝(照亮, 泛光)
    s.ready(); const full = s.lit(), at1 = gain(); assert.deepEqual(at1, [gfx.GFX.spill, gfx.GFX.glow]); s.gl.deleteTexture = t => made.push(t);
    k = 0.5; s.once(); s.once(); assert.deepEqual(gain(), at1.map(v => v / 2)); assert.equal(made.length, 0);
    k = 0; const none = [s.once(), s.once()]; for (const f of none) { assert.deepEqual([binds(f.log), f.log.filter(x => x.draw).length], [0, 5], '特效照畫一次，其他都沒有'); } assert.equal(s.r.mods()[0].isActive(), false); assert.equal(made.length, 0, '暫存留著'); const mk = s.gl.createTexture; let fresh = 0; s.gl.createTexture = (...a) => { fresh++; return mk(...a); };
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
