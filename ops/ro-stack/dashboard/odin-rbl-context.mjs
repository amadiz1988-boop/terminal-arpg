// G8L-211 resume-freeze（使用者 12/17，iPhone 主畫面網頁：開著奧丁之眼切去別的 App 再切回來，畫面停住、LOG 照跑）。
// 根因：iOS 把背景頁的 WebGL 環境收掉（webglcontextlost）。舞台在 boot 先自己建 gl 才呼叫 Renderer.init，而 Renderer.init 只在還沒有 gl 時掛
// lost／restored 監聽（Renderer/Renderer.js:136-150），所以舞台從來沒處理過環境被收：畫面停在最後一張，封包照套、LOG 照跑。
// 原廠（roBrowserLegacy b6ee6af5 src/Renderer/Renderer.js:183-240）：lost 停畫＋preventDefault，restored 時各模組自己重建（PostProcess.restartModules、
// SpriteBatch.contextRestored、EntityComposer.reset）。照搬做不到：stop() 把畫面回呼全清、restored 的 render() 空轉；Ground.js:24/:340、
// SpriteRenderer.js:394/:399、Damage.js _loadedSkinsData 的 GL 物件模組私有、只建一次、外面碰不到；而且 restored 要瀏覽器願意還（iOS 不保證）。
// 這裡：環境被收、頁面看得見時換一張新畫布＋新環境（不等 restored）。舊的 gl 物件——Legacy 與我們每個模組手上的那一個——變成轉發殼，之後每個呼叫都
// 轉到新環境；只建一次的 GL 物件照錄重放：boot 期間的每個呼叫、每支 shader／program 的建立、每個 uniform 位置。其他的由主人照原廠重建（地圖整張重進：
// MapRenderer.free＋setMap；各模組 contextRestored）。新環境也建不出來（瀏覽器不給 GPU）才交給頁面（dead）。
import PostProcess from './vendor/rbl/Renderer/Effects/PostProcess.js';
import SpriteBatch from './vendor/rbl/Renderer/SpriteBatch.js';
import SpriteRenderer from './vendor/rbl/Renderer/SpriteRenderer.js';
import EntityComposer from './vendor/rbl/Renderer/Entity/EntityComposer.js';
import MemoryManager from './vendor/rbl/Core/MemoryManager.js';
import Damage from './vendor/rbl/Renderer/Effects/Damage.js';
import Poison from './vendor/rbl/Renderer/Effects/PoisonEffect.js';
import Configs from './vendor/rbl/Core/Configs.js';
import Client from './vendor/rbl/Core/Client.js';
import PacketVer from './vendor/rbl/__stubs__/Network/PacketVerManager.js';
import { texturesReset } from './odin-rbl-textures.mjs';
import { laid, planChoice } from './odin-glass.mjs';

// 這些呼叫建立或描述一支 shader／program（boot 以外也要記）；其餘呼叫只在 boot 期間記。
const NOTED = new Set(['createShader', 'shaderSource', 'compileShader', 'createProgram', 'attachShader', 'bindAttribLocation', 'transformFeedbackVaryings',
  'linkProgram', 'getUniformLocation', 'deleteShader', 'deleteProgram', 'deleteTexture', 'deleteBuffer', 'deleteFramebuffer', 'deleteRenderbuffer', 'deleteVertexArray']);
const shells = new WeakMap();

// first：舞台的 WebGL 環境。回傳同一個物件，方法換成轉發殼；boot 結束前（endBoot）每個呼叫都記下來。
export function shellGl(first) {
  if (!first) return first;
  const proto = Object.getPrototypeOf(first);
  let target = first, map = null; // map：前面環境的物件 → 目前環境裡重放出來的那個
  // programs：舊 program → { calls（boot 裡建的是 null）, locs: 名字 → 舊位置 }，以弱參照收：持有者丟掉舊的（例如 SpriteBatch 換環境後自己再建一支）
  // 就不再重放（否則每換一次多一支，leak-probe 實測）。dead：已刪的 shader（連結完就刪的那種：重放後也刪）
  const boot = [], made = new WeakSet(), gone = [], shaders = new WeakMap(), programs = new WeakMap(), handles = new Set(), dead = new WeakSet();
  const state = { boot: true };
  const track = (handle, calls) => { programs.set(handle, { calls, locs: new Map() }); handles.add(new WeakRef(handle)); };
  function note(name, args, result) {
    if (state.boot) { boot.push([name, args, result]); if (result && typeof result === 'object') made.add(result); if (name === 'createProgram' && result) track(result, null); return; }
    if (name === 'createShader') shaders.set(result, [[name, args, result]]);
    else if (name === 'createProgram') { if (result) track(result, [[name, args, result]]); }
    else if (name === 'shaderSource' || name === 'compileShader') shaders.get(args[0])?.push([name, args, result]);
    else if (name === 'attachShader') { const p = programs.get(args[0]); if (p?.calls) p.calls.push(...(shaders.get(args[1]) ?? []), [name, args, result]); }
    else if (name === 'getUniformLocation') { if (result) programs.get(args[0])?.locs.set(args[1], result); }
    else if (name === 'deleteShader') { if (args[0]) dead.add(args[0]); }
    else if (name === 'deleteProgram') programs.delete(args[0]);
    else if (!name.startsWith('delete')) programs.get(args[0])?.calls?.push([name, args, result]); // bindAttribLocation／transformFeedbackVaryings／linkProgram
    if (name.startsWith('delete') && made.has(args[0])) gone.push([name, args[0]]); // boot 建的、後來刪了：重放完也刪
  }
  const own = new Map(); // 名字 → 殼裝在 first 上的描述（boot 後不記的拆掉，換新環境時裝回）
  for (const name of Object.getOwnPropertyNames(proto)) {
    const real = Object.getOwnPropertyDescriptor(proto, name);
    if (name === 'constructor') continue;
    if (real.get) { own.set(name, { configurable: true, get: () => real.get.call(target) }); continue; } // canvas、drawingBufferWidth…
    if (typeof real.value !== 'function') continue;
    const fn = real.value, kept = NOTED.has(name);
    own.set(name, { configurable: true, enumerable: true, writable: true, value: function (...args) {
      const orig = map && (kept || state.boot) ? args.slice() : args;
      if (map) for (let i = 0; i < args.length; i++) { const f = map.get(args[i]); if (f !== undefined) args[i] = f; }
      const result = fn.apply(target, args);
      if (kept || state.boot) note(name, orig, result);
      return result;
    } });
  }
  for (const [name, d] of own) Object.defineProperty(first, name, d);
  // 別人包在殼外面的方法（trackGlState、odin-rbl-textures lazyFrames；GL_LOW）：登記它往下呼叫的那一層（殼的，或 boot 後已拆回的原生方法），
  // boot 結束換成原生方法、換新環境時換回殼（熱路徑不多繞殼一層；boot 後才包的也不會在換環境後還打到舊環境）
  const lows = [];
  first[Symbol.for('odin.gl.low')] = (name, fn, set) => { if (own.has(name) && (own.get(name).value === fn || (!state.boot && fn === proto[name]))) lows.push([name, set]); };
  // boot 結束、環境還沒被收過：不記的方法（每幀上千次的 draw／uniform／bind…）換成原型的原生方法，不付轉發的陣列與 apply。
  // 只換仍是殼自己的那個；別人之後再包的（countGl、trackGlState）不動，它們底下照樣是殼。
  // 是「換成」不是刪掉：一個物件刪過幾百個屬性，WebKit 就不再快取它，之後每次讀 gl.任何東西 都走慢路（g211-fps-main 12/24，同 gen-odin-rbl-bundle.mjs idleClean）。
  const native = name => { const real = Object.getOwnPropertyDescriptor(proto, name), what = real.get ? 'get' : 'value'; return { ...own.get(name), [what]: real[what] }; }; // 其他屬性照殼的：連可不可列舉都不變
  function endBoot() {
    state.boot = false;
    for (const [name, d] of own) {
      if (NOTED.has(name)) continue;
      const now = Object.getOwnPropertyDescriptor(first, name);
      if (now && (d.get ? now.get === d.get : now.value === d.value)) Object.defineProperty(first, name, native(name));
    }
    if (!map) for (const [name, set] of lows) if (!NOTED.has(name)) set(proto[name].bind(first));
  }
  // next：新環境。boot 的呼叫、還在的 program 照順序重放到 next，舊物件 → 新物件；Legacy program 物件上的位置表就地換成新的。
  function renew(next) {
    const m = new WeakMap();
    const run = ([name, args, result]) => {
      let r;
      try { r = proto[name].apply(next, args.map(a => m.get(a) ?? a)); } catch { return; }
      if (result && typeof result === 'object' && r && typeof r === 'object') m.set(result, r);
    };
    boot.forEach(run);
    for (const [name, handle] of gone) { const f = m.get(handle); if (f) try { proto[name].call(next, f); } catch { /* 已經不在 */ } }
    const drop = new Set();
    for (const ref of handles) {
      const handle = ref.deref(), p = handle && programs.get(handle);
      if (!p) { handles.delete(ref); continue; }
      p.calls?.forEach(run);
      for (const [name, , result] of p.calls ?? []) if (name === 'createShader' && dead.has(result) && m.get(result)) drop.add(m.get(result));
      const fresh = m.get(handle);
      if (!fresh) continue;
      for (const [name, loc] of p.locs) { const f = proto.getUniformLocation.call(next, fresh, name); if (f) m.set(loc, f); }
      if (handle.attribute) for (const key of Object.keys(handle.attribute)) handle.attribute[key] = proto.getAttribLocation.call(next, fresh, key); // WebGL.createShaderProgram 的表（Utils/WebGL.js）
    }
    for (const shader of drop) proto.deleteShader.call(next, shader); // 全部 program 都重放完才刪（同一支 shader 可能接在好幾支 program 上）
    // 換過環境之後每個呼叫都要轉發。gl 自己身上掛著原生方法的（有人暫時包一層、用完把拿到的原生方法存回去：odin-gfx 技能光場的 drawArrays）也要換掉，不然會一直畫到舊環境＝整個畫面全黑
    for (const [name, d] of own) { const now = Object.getOwnPropertyDescriptor(first, name), real = native(name); if (!now || (d.get ? now.get === real.get : now.value === real.value)) Object.defineProperty(first, name, d); }
    for (const [name, set] of lows) set(own.get(name).value);
    target = next; map = m;
  }
  shells.set(first, { state, renew, endBoot, stats: () => ({ boot: boot.length, programs: handles.size, gone: gone.length, low: lows.map(([name]) => name), direct: !state.boot && !map }) });
  return first;
}
export const shellStats = gl => shells.get(gl)?.stats() ?? null;
export const shellEndBoot = gl => shells.get(gl)?.endBoot(); // boot 結束：熱路徑回到原生方法（watchContext 的第一步；量測頁也用）

// g211-fps-main：uniform 送的值和上次一樣就不送。iPhone 的 Safari 每個 GL 呼叫都要交給另一個程序；量到世界樹晴天抬頭每格 854 個呼叫裡約 130 個、30 隻怪 1,794 個裡約 430 個是重送同一個值。
// 原廠同一招：SpriteRenderer.js:40-41 記著上次送的、一樣就跳過。值是程式自己的狀態，送過就一直在，所以記在位置物件上；換新環境（程式都是重放的，值全沒了）時底下那層會被換掉，
// 記的就全部作廢（age）。同一個 uniform 只准有一個位置物件：建程式時列好的那張表裡有就給那個（Utils/WebGL.js:164），不然兩邊各記各的會對不上。超過 16 個數的陣列（燈、骨頭）不比、照送。
export function sameUniforms(gl) {
  if (!gl) return;
  const hook = gl[Symbol.for('odin.gl.low')], low = {}; let age = 0;
  const under = name => { const f = gl[name]; low[name] = f.bind(gl); hook?.(name, f, to => { low[name] = to; age++; }); };
  for (const name of ['getUniformLocation', 'uniform1f', 'uniform1i', 'uniform2f', 'uniform3f', 'uniform4f', 'uniform2fv', 'uniform3fv', 'uniform4fv', 'uniformMatrix4fv']) under(name);
  const sent = (at, n) => { if (at.odinAge !== age || at.odinSent.length !== n) { at.odinAge = age; at.odinSent = new Float64Array(n).fill(NaN); } return at.odinSent; };
  const fresh = (at, n, a, b, c, d) => { const k = sent(at, n); if (k[0] === a && (n < 2 || k[1] === b) && (n < 3 || k[2] === c) && (n < 4 || k[3] === d)) return false; k[0] = a; if (n > 1) k[1] = b; if (n > 2) k[2] = c; if (n > 3) k[3] = d; return true; };
  const list = (at, v) => { const n = v.length; if (n > 16) { at.odinAge = -1; return true; } const k = sent(at, n); let changed = false; for (let i = 0; i < n; i++) if (k[i] !== v[i]) { k[i] = v[i]; changed = true; } return changed; };
  gl.getUniformLocation = (p, name) => p?.uniform?.[name] ?? p?.uniform?.[`${name}[0]`] ?? low.getUniformLocation(p, name);
  gl.uniform1f = (at, a) => { if (at && fresh(at, 1, a)) low.uniform1f(at, a); };
  gl.uniform1i = (at, a) => { a = +a; if (at && fresh(at, 1, a)) low.uniform1i(at, a); }; // +：Legacy 送的是真假值（霧開不開、深度修正），記的是數
  gl.uniform2f = (at, a, b) => { if (at && fresh(at, 2, a, b)) low.uniform2f(at, a, b); };
  gl.uniform3f = (at, a, b, c) => { if (at && fresh(at, 3, a, b, c)) low.uniform3f(at, a, b, c); };
  gl.uniform4f = (at, a, b, c, d) => { if (at && fresh(at, 4, a, b, c, d)) low.uniform4f(at, a, b, c, d); };
  gl.uniform2fv = (at, v) => { if (at && list(at, v)) low.uniform2fv(at, v); };
  gl.uniform3fv = (at, v) => { if (at && list(at, v)) low.uniform3fv(at, v); };
  gl.uniform4fv = (at, v) => { if (at && list(at, v)) low.uniform4fv(at, v); };
  gl.uniformMatrix4fv = (at, turn, v) => { if (at && list(at, v)) low.uniformMatrix4fv(at, turn, v); };
}

// Damage 的數字貼圖：Damage.init 只在設定變了才重載（Damage.js:114-160 confChange）。先用相反的設定跑一次、不給它檔案（不建任何東西，只換掉舊的表），
// 再換回原設定跑一次：爆擊底圖、MISS 這些字樣在新環境重載。設定只在記憶體（Configs.js:46-48），不存檔。
// 版本早於 20220821（我們固定 20211103）時，表裡已經有東西就一套也不載（Damage.js:139），所以這一下當成新版；只放行第一套，畫面只用那套（:277），其他套的檔不在我們的素材裡。
function reloadDamage(gl) {
  const key = 'enableDmgSuffix', was = Configs.get(key), getFiles = Reflect.get(Client, 'getFiles'), version = PacketVer.value;
  let sets = 0;
  Configs.set(key, !was);
  PacketVer.value = 20220821;
  Client.getFiles = () => {};
  try {
    Damage.init(gl);
    Configs.set(key, was);
    Client.getFiles = (...args) => { if (sets++ === 0) getFiles.apply(Client, args); };
    Damage.init(gl);
  } finally {
    Client.getFiles = getFiles;
    Configs.set(key, was);
    PacketVer.value = version;
  }
}

// boot 的最後一步：記錄結束（原廠只建一次的精靈四邊形也在裡面：SpriteRenderer.init，MapRenderer.js:622 之後每次載圖都是空轉），開始看環境。
// 手機（DPR 2 以上）關掉畫布的 4 倍取樣：iPhone 14 Pro 全螢幕 1290×2796 要多占約 87 MB（推算，g211-phone-std OSS-RESEARCH.md），特效開時場景畫進後製緩衝根本用不到。
// powerPreference 用 default（WebKit bug 276959：iPhone 上 high-performance 可能只剩約 20 fps）。
// phone-std 8c：preserveDrawingBuffer 開著，WebKit 另留一張整個畫布的顏色，每格多拷一次（推估 14.4 MB）；畫布自己的深度也約 14.4 MB。兩樣都不要：拍照改在畫完一格的
// 當下取（odin-hunt-stage.mjs drawn），場景一律畫進有深度的後製緩衝再上畫布（odin-rbl-post-lazy.mjs）。其他值照原廠預設（Utils/WebGL.js:28-37）；電腦（DPR 1）整組照原廠。
// G8L-211 變熱（12/25）：乾玻璃直接疊在畫布上（odin-glass.mjs planChoice 'dry'）時場景直接畫進畫布，畫布就要自己的深度；那時平常的格子用不到後製緩衝（少一張顏色＋深度約 20 MB，多這張深度約 12 MB，推算）。
export const contextOptions = (dpr = globalThis.devicePixelRatio, deep = typeof planChoice === 'function' && laid(planChoice())) => (dpr >= 2
  ? { alpha: false, depth: deep, stencil: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'default' } : undefined);
// Renderer：Legacy 的；getContext：Utils/WebGL.js 的；parts()：我們自己只建一次東西的模組（各有 contextRestored）；on(kind)：'lost'（舞台放掉地圖）、'renewed'（新環境好了：各模組重建、要新的 base）、'dead'（建不出新環境）。
export function watchContext({ Renderer, getContext, parts = () => [], on, doc = globalThis.document }) {
  const gl = Renderer.gl, shell = shells.get(gl), first = Renderer.canvas;
  if (!shell) return null;
  SpriteRenderer.init(gl);
  shellEndBoot(gl);
  let lost = false, renewals = 0;
  function renew() {
    if (!lost || doc?.hidden) return; // 背景裡不建：iOS 背景頁拿不到 GPU，回到前景（visibilitychange）再建
    const old = Renderer.canvas, c = old.ownerDocument.createElement('canvas');
    Object.assign(c, { className: old.className, hidden: old.hidden, width: old.width, height: old.height });
    c.style.cssText = old.style.cssText;
    if (old.hasAttribute('aria-hidden')) c.setAttribute('aria-hidden', old.getAttribute('aria-hidden'));
    let next = null;
    try { next = getContext(c, contextOptions()); } catch { /* Utils/WebGL.js:63-65 拿不到就丟：下面 dead */ }
    if (!next || next.isContextLost()) {
      lost = false; // 交給頁面一次（app.js 整頁重載），之後的 visibilitychange 不再叫
      on('dead');
      return;
    }
    old.replaceWith(c);
    Renderer.canvas = c;
    listen(c);
    shell.renew(next);
    lost = false;
    renewals++;
    for (let i = 0; i < 64 && next.getError() !== next.NO_ERROR; i++) { /* 重放時失敗的呼叫（boot 物件後來被改過）：不留給畫面的錯誤計數 */ }
    // Legacy 的 restored 那一段（Renderer.js:211-240，render() 除外：地圖重進時才開始畫）＋ lost 那段的快取清理（:190-197）。
    // viewport：重放停在 boot 時設的那個（畫布還沒量尺寸，4×4）；舊環境之後由舞台 fit() 設，fit 只在面板尺寸變了才設（實測：沒這行主角畫不出來）
    gl.viewport(0, 0, c.width, c.height);
    gl.clearDepth(1.0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    void MemoryManager.forceClean(null, /\.(bmp|jpg|png|spr|pal|str)$/i);
    PostProcess.recreateFbo(gl, c.width, c.height);
    SpriteBatch.contextRestored();
    SpriteRenderer.contextRestored?.(); // M43：單畫路徑的 uniform 快取（打包時加，scripts/gen-odin-rbl-bundle.mjs spriteRestore）
    Poison.contextRestored?.(); // 中毒畫面那張 1×1 白圖：打包後不再每格問還在不在，換了環境要說一聲（gen-odin-rbl-bundle.mjs poisonKeep）
    EntityComposer.reset();
    try { reloadDamage(gl); } catch (error) { console.error('damage glyphs not reloaded', error); } // 幾個字樣讀不到，不能讓整個畫面回不來
    texturesReset(); // odin-rbl-textures 的解碼／上傳快取
    for (const part of parts()) part?.contextRestored?.();
    on('renewed');
  }
  function onLost(event) {
    if (!event.isTrusted) return; // 下面轉給第一張畫布的那一個
    lost = true;
    if (Renderer.canvas !== first) first.dispatchEvent(new Event('webglcontextlost')); // 掛在第一張畫布上的（odin-hunt-stage 的子畫面）也知道
    on('lost');
    renew();
  }
  function listen(c) { c.addEventListener('webglcontextlost', onLost); }
  listen(first);
  doc?.addEventListener('visibilitychange', renew);
  return { lost: () => lost, renewals: () => renewals };
}
