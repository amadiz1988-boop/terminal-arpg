// G8L-211 mem-growth：原廠特效每個實例在 init 用 WebGL.texture 建一張自己的貼圖（this.texture，3D 的 fileList 是 this.textureList），
// free 卻只設 ready = false（vendor/rbl/Renderer/Effects/ThreeDEffect.js:494-501、TwoDEffect.js:471-473、Cylinder.js:199-201 …；
// 原廠快照 robrowser-b6ee6af5 src/Renderer/Effects/TwoDEffect.js 同樣）。EffectManager 在特效結束時呼叫 free 後就把實例移出清單
// （EffectManager.js:580-587、clean :335-347），那張貼圖再也沒人刪：狩獵打一下、地圖環境特效每循環一次就漏一張（實測 prt_fild08 自動狩獵
// 約 +145 張／分）。原廠自己只替 EndureEffect 那一列改成共用貼圖（ThreeDEffect.js:14-66 sharedTexture / releaseSharedTexture）。
// 外包一層（原廠檔不改，同 odin-gfx-weather.mjs fixCloudEffectId）：free 之後刪掉這個實例自己建的貼圖。
// - 共用貼圖列（sharedTexture）由原廠 releaseSharedTexture 管，不碰。
// - 3D 特效有精靈（spriteRessource）時 this.texture 是 MemoryManager 的精靈幀貼圖（ThreeDEffect.js:535-537），不碰；特效表沒有同時有 file 與精靈的 3D 列。
// - 還在載就被 free（怪死了、換圖）：載好那一刻直接刪，不留在實例上。
// - buffers：init 另外建、free 也不刪的頂點緩衝（Cylinder.js:181 this.buffer）。
// - phone-std A3：同一個檔的實例共用一張（odin-rbl-textures.mjs shareTextures／releaseTexture）；鋪法分兩種，因為圓柱重複鋪時每格把貼圖改成 REPEAT（Cylinder.js:216-218）。
// 同一類：WebGL.createShaderProgram 連結成功後不刪兩個 shader（Utils/WebGL.js createShaderProgram，只在失敗時刪）；後製通道與特效類別在
// 檔位切換、最後一個實例結束時刪程式（PostProcess 各通道 static clean、EffectManager.js:592-595 constructor.free）、下次再重編（12/23 起不再重編，見 keepPrograms），shader 每輪留 2 個
// （實測下雨自動狩獵 15 分鐘 +126 個）。連結成功後就標記刪除：WebGL 規格上程式照常可用，程式刪掉時才一起釋放。

import { HeroMove } from './odin-hero-moves.mjs';
import ThreeDEffect from './vendor/rbl/Renderer/Effects/ThreeDEffect.js';
import TwoDEffect from './vendor/rbl/Renderer/Effects/TwoDEffect.js';
import Cylinder from './vendor/rbl/Renderer/Effects/Cylinder.js';
import GroundAura from './vendor/rbl/Renderer/Effects/GroundAura.js';
import Level99Bubble from './vendor/rbl/Renderer/Effects/Level99Bubble.js';
import MagicRing from './vendor/rbl/Renderer/Effects/MagicRing.js';
import PropertyGround from './vendor/rbl/Renderer/Effects/PropertyGround.js';
import SwirlingAura from './vendor/rbl/Renderer/Effects/SwirlingAura.js';
import BoltRain from './vendor/rbl/Renderer/Effects/BoltRain.js';
import CastCircle from './vendor/rbl/Renderer/Effects/CastCircle.js';
import CastCone from './vendor/rbl/Renderer/Effects/CastCone.js';
import CastFunnel from './vendor/rbl/Renderer/Effects/CastFunnel.js';
import CastRing from './vendor/rbl/Renderer/Effects/CastRing.js';
import EffectPrim from './vendor/rbl/Renderer/Effects/EffectPrim.js';
import IceSpikes from './vendor/rbl/Renderer/Effects/IceSpikes.js';
import LockOnTarget from './vendor/rbl/Renderer/Effects/LockOnTarget.js';
import LPEffect from './vendor/rbl/Renderer/Effects/LPEffect.js';
import MagicTarget from './vendor/rbl/Renderer/Effects/MagicTarget.js';
import QuadHorn from './vendor/rbl/Renderer/Effects/QuadHorn.js';
import RotateLine from './vendor/rbl/Renderer/Effects/RotateLine.js';
import RsmEffect from './vendor/rbl/Renderer/Effects/RsmEffect.js';
import SpiderWeb from './vendor/rbl/Renderer/Effects/SpiderWeb.js';
import SpiritSphere from './vendor/rbl/Renderer/Effects/SpiritSphere.js';
import StrEffect from './vendor/rbl/Renderer/Effects/StrEffect.js';
import WarlockSphere from './vendor/rbl/Renderer/Effects/WarlockSphere.js';
import WebGL from './vendor/rbl/Utils/WebGL.js';
import Renderer from './vendor/rbl/Renderer/Renderer.js';
import Client from './vendor/rbl/Core/Client.js';
import { releaseTexture, shareTextures } from './odin-rbl-textures.mjs';
import CloudWeatherEffect from './vendor/rbl/Renderer/Effects/CloudWeatherEffect.js';
import RainWeather from './vendor/rbl/Renderer/Effects/RainWeather.js';
import MapRenderer from './vendor/rbl/Renderer/MapRenderer.js';
import Water from './vendor/rbl/Renderer/Map/Water.js';
import Altitude from './vendor/rbl/Renderer/Map/Altitude.js';

// odin-rbl-stage.mjs boot：每個 init 建自己貼圖、free 不刪的原廠特效類別都包一次。
export function installEffectFree() {
  for (const Effect of [ThreeDEffect, TwoDEffect, GroundAura, Level99Bubble, MagicRing, PropertyGround, SwirlingAura]) freeOwnTextures(Effect);
  freeOwnTextures(Cylinder, { buffers: ['buffer'] });
  freeLinkedShaders(WebGL);
  freeCloudTextures(CloudWeatherEffect);
  for (const W of [CloudWeatherEffect, RainWeather]) freeDroppedWeather(W);
  freeMapData({ MapRenderer, Water, Altitude });
}

// G8L-211 記憶體第三批 6：地圖上傳之後不再用的 CPU 資料（原廠檔不改）。
// - water.mesh：Water.init 傳成自己的 _buffer 後（Water.js:93-95），只剩 MapRenderer.water.mesh 掛著（MapRenderer.js:512）；沒有別的讀者，
//   原廠情境恢復也不重傳水面（Renderer.js:214-251）。
// - Altitude 格表：原廠 free 不清（Altitude.js 沒有 free；MapRenderer.js:273-300），離圖後舊圖的格表與 PathFinding 的型別表還在。free 之後用
//   公開的 init 換成空表：查詢都有邊界檢查（高度 0、型別 NONE，Altitude.js:70-100），換圖時新圖的 init 照常蓋過。
const EMPTY_GAT = Object.freeze({ cells: new Float32Array(0), width: 0, height: 0 });
export function freeMapData({ MapRenderer, Water, Altitude }) {
  if (Water.init.dropsMesh) return;
  const init = Water.init, free = MapRenderer.free;
  Water.init = Object.assign(function (gl, water) { const r = init.apply(this, arguments); if (water) water.mesh = null; return r; }, { dropsMesh: true }); // oxlint-disable-line prefer-rest-params
  MapRenderer.free = function () { const r = free.apply(this, arguments); Altitude.init(EMPTY_GAT); return r; }; // oxlint-disable-line prefer-rest-params
}

// FPS-1（使用者 12/23：忽然卡）：同一份著色器原始碼一頁只編一次。原廠的特效類別在最後一個實例演完時、地圖與後製通道在換圖時都丟掉自己的程式，下次要用再編
// （EffectManager.js:592-595、:509；CAS.js:47-75；MapRenderer.js:276-294、:574-586）：停打 10 秒再打、換圖、斷線重連、切背景回來都頓一下。這裡刪的時候不刪、
// 再要就給原來那一支，留到關頁（全部六十來支，不佔貼圖記憶體；原廠後製通道的 clean 不刪程式，以前每換一次圖各漏一支，現在也不會了）。貼圖、緩衝照原廠的時機放。
// 可以共用：原廠和我們的模組每次畫之前都自己設 uniform。換 WebGL 環境由殼重放（odin-rbl-context.mjs）。gl：舞台的環境，建好就裝（第一支程式之前）。
export function keepPrograms(gl, api = WebGL) {
  const made = new Map(), create = api.createShaderProgram, drop = gl.deleteProgram; // made：原始碼 → 程式
  gl.deleteProgram = program => { if (![...made.values()].includes(program)) drop.call(gl, program); };
  api.createShaderProgram = function (g, vs, fs, ...rest) {
    if (g !== gl) return create.call(this, g, vs, fs, ...rest);
    const source = `${vs}\n${fs}`;
    if (!made.has(source)) made.set(source, taken(source) ?? create.call(this, g, vs, fs, ...rest));
    return made.get(source);
  };
  // 先送去編、還沒人要的程式（odin-early-programs.mjs）。連不過就當沒送過，照原廠再編一次（錯誤訊息也由原廠那條路說）
  const sent = new Map(), ext = gl.getExtension('KHR_parallel_shader_compile');
  function taken(source) {
    const p = sent.get(source); if (!p) return null; sent.delete(source); const ok = gl.getProgramParameter(p, gl.LINK_STATUS);
    for (const shader of gl.getAttachedShaders(p) ?? []) gl.deleteShader(shader);
    if (!ok) { drop.call(gl, p); return null; }
    p.attribute = {}; p.uniform = {}; // 原廠 Utils/WebGL.js createShaderProgram 的兩張表
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i-- > 0;) { const { name } = gl.getActiveAttrib(p, i); p.attribute[name] = gl.getAttribLocation(p, name); }
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i-- > 0;) { const { name } = gl.getActiveUniform(p, i); p.uniform[name] = gl.getUniformLocation(p, name); }
    return p;
  }
  return {
    // 回傳 done()：全部編好了嗎（問這一句不會等）。瀏覽器不能這樣問（沒有這個擴充）就不送，回 null
    send(list) {
      if (!ext) return null; const mine = [];
      for (const [vs, fs] of list) { const source = `${vs}\n${fs}`; if (made.has(source) || sent.has(source)) continue; const p = gl.createProgram();
        for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, text.replace(/^\s+/, '')); gl.compileShader(s); gl.attachShader(p, s); }
        gl.linkProgram(p); sent.set(source, p); mine.push(p); }
      return () => mine.every(p => gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR));
    },
  };
}

HeroMove.compile = (...args) => WebGL.createShaderProgram(...args); // G8L-211 天翼主角的招式（odin-hero-moves.mjs）
// FPS-1：原廠等第一個實例要畫了才編（EffectManager.js:509），第一次放某種技能就頓一下。logo 期間先編好，放進上面那張表；idle：一個閒置時段編一類，不連成一個長停頓。
// 只編程式：init 一編完就打斷，它的貼圖幾時載、畫在角色前面還是腳下（renderBeforeEntities 是 init 設的）照舊等真的用到才來。瀑布（地圖物件，載圖時就用到）與單色地磚（工廠函式，沒有現成的類別）不在這裡。
export function warmEffects(gl, idle) {
  StrEffect.init(gl); // 編之前會先建自己的緩衝：在 boot 裡做，換 WebGL 環境時殼才會重放
  const list = [EffectPrim, Cylinder, BoltRain, LockOnTarget, MagicTarget, CastCircle, CastRing, CastCone, CastFunnel, MagicRing, QuadHorn, RotateLine, IceSpikes, PropertyGround, SpiritSphere, WarlockSphere, LPEffect, SpiderWeb, GroundAura, SwirlingAura, Level99Bubble, RsmEffect, HeroMove];
  const next = () => {
    const Effect = list.shift(), create = WebGL.createShaderProgram;
    WebGL.createShaderProgram = function (...args) { create.apply(this, args); throw new Error('compiled'); };
    try { Effect.init(gl); } catch { /* 編好了；編不過的，第一次用到時照原廠 */ } finally { WebGL.createShaderProgram = create; }
    if (list.length) idle(next);
  };
  idle(next);
}

// G8L-211 leak-guard：原廠雲霧／雨是單例，換圖時直接把舊實例丟掉不叫 free（CloudWeatherEffect.js:73-76、:97-100；RainWeather.js:446-448、
// :468-470，原廠快照同樣），只有自己播完（needCleanUp）才 free。雲霧每進一張有雲的圖多 3 張貼圖（free 也只設 null，:248-252）；
// 雨每換一次圖多一個 AudioContext、雨聲還在響（free 才會 stop＋close，:1166-1180）。守門測試 test-g211-leak-guard.mjs 天氣情境實測。
// 外包：記住目前的實例，被換掉（startOrRestart 回了別的）或被丟掉（renderAll 之後 isActive 不是它；ScreenEffectManager.js:223-227 每幀都呼叫）就補叫 free。
export function freeDroppedWeather(W) {
  const start = W?.startOrRestart, render = W?.renderAll;
  if (typeof start !== 'function' || typeof render !== 'function' || start.freesDropped) return;
  let live = null;
  W.startOrRestart = Object.assign(function (...args) { const inst = start.apply(this, args); if (live && live !== inst) live.free(); live = inst; return inst; }, { freesDropped: true });
  W.renderAll = function (...args) { const result = render.apply(this, args); if (live && W.isActive() !== live) { live.free(); live = null; } return result; };
}

// 雲霧實例自己的 3 張貼圖（loadCloudTexture 寫進 this._textures，CloudWeatherEffect.js:136-142）：free 時刪；還在載就被 free 的，載好那一刻刪。
// 原廠 free 可能被呼叫兩次（自己播完一次、上面補一次），第二次不做事。
export function freeCloudTextures(Cloud) {
  const proto = Cloud?.prototype, free = proto?.free;
  if (typeof free !== 'function' || free.ownTextures) return;
  proto.free = Object.assign(function (...args) {
    if (this.g211Freed) return undefined;
    this.g211Freed = true;
    const gl = Renderer.getContext(), own = Array.isArray(this._textures) ? this._textures : [];
    const result = free.apply(this, args);
    for (const t of own) if (t) gl.deleteTexture(t);
    this._textures = new Proxy([], { set: (list, key, t) => { if (t && typeof t === 'object') gl.deleteTexture(t); else list[key] = t; return true; } });
    return result;
  }, { ownTextures: true });
}

export function freeLinkedShaders(api) {
  const create = api?.createShaderProgram;
  if (typeof create !== 'function' || create.freesShaders) return;
  const wrapped = function (gl, ...rest) {
    const program = create.call(this, gl, ...rest);
    for (const shader of (program && gl.getAttachedShaders(program)) || []) gl.deleteShader(shader);
    return program;
  };
  wrapped.freesShaders = true;
  api.createShaderProgram = wrapped;
}

export function freeOwnTextures(Effect, { buffers = [] } = {}) {
  const proto = Effect?.prototype, free = proto?.free, init = proto?.init;
  if (typeof free !== 'function' || free.ownTextures) return;
  if (typeof init === 'function') proto.init = function (...args) { // 這個實例載的檔：回來時（可能就在這裡面、也可能晚一點）標成要共用
    if (this.sharedTexture) return init.apply(this, args); // 原廠自己共用、自己刪的那幾列
    const load = Client.loadFile, kind = this.repeatTextureX > 1 ? 'repeat' : 'clamp'; // oxlint-disable-line typescript/unbound-method -- saved original, called back with .call(this)
    Client.loadFile = function (name, done, ...rest) { return load.call(this, name, typeof done === 'function' ? (...got) => shareTextures(kind, () => done(...got)) : done, ...rest); };
    try { return init.apply(this, args); } finally { Client.loadFile = load; }
  };
  const wrapped = function (gl) {
    const result = free.call(this, gl);
    if (!gl || this.sharedTexture) return result;
    const own = Array.isArray(this.textureList) ? this.textureList.filter(Boolean) : []; // 同一個檔列兩次＝載了兩次、數了兩次，要放兩次
    if (!this.spriteRessource && this.texture && !own.includes(this.texture)) own.push(this.texture); // 3D 的 this.texture 是清單裡正在演的那格
    for (const t of own) releaseTexture(gl, t);
    for (const key of buffers) if (this[key]) { gl.deleteBuffer(this[key]); this[key] = null; }
    // 之後才載好的（WebGL.texture 的回呼還沒回來）：一回來就刪
    Object.defineProperty(this, 'texture', { configurable: true, enumerable: true, get: () => null, set: t => { if (t) releaseTexture(gl, t); } });
    if (Array.isArray(this.textureList)) this.textureList = new Proxy([], { set: (list, key, t) => { if (t && typeof t === 'object') releaseTexture(gl, t); else list[key] = t; return true; } });
    return result;
  };
  wrapped.ownTextures = true;
  proto.free = wrapped;
}
