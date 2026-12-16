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
// 同一類：WebGL.createShaderProgram 連結成功後不刪兩個 shader（Utils/WebGL.js createShaderProgram，只在失敗時刪）；後製通道與特效類別在
// 檔位切換、最後一個實例結束時刪程式（PostProcess 各通道 static clean、EffectManager.js:592-595 constructor.free）、下次再重編，shader 每輪留 2 個
// （實測下雨自動狩獵 15 分鐘 +126 個）。連結成功後就標記刪除：WebGL 規格上程式照常可用，程式刪掉時才一起釋放。

import ThreeDEffect from './vendor/rbl/Renderer/Effects/ThreeDEffect.js';
import TwoDEffect from './vendor/rbl/Renderer/Effects/TwoDEffect.js';
import Cylinder from './vendor/rbl/Renderer/Effects/Cylinder.js';
import GroundAura from './vendor/rbl/Renderer/Effects/GroundAura.js';
import Level99Bubble from './vendor/rbl/Renderer/Effects/Level99Bubble.js';
import MagicRing from './vendor/rbl/Renderer/Effects/MagicRing.js';
import PropertyGround from './vendor/rbl/Renderer/Effects/PropertyGround.js';
import SwirlingAura from './vendor/rbl/Renderer/Effects/SwirlingAura.js';
import WebGL from './vendor/rbl/Utils/WebGL.js';

// odin-rbl-stage.mjs boot：每個 init 建自己貼圖、free 不刪的原廠特效類別都包一次。
export function installEffectFree() {
  for (const Effect of [ThreeDEffect, TwoDEffect, GroundAura, Level99Bubble, MagicRing, PropertyGround, SwirlingAura]) freeOwnTextures(Effect);
  freeOwnTextures(Cylinder, { buffers: ['buffer'] });
  freeLinkedShaders(WebGL);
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
  const proto = Effect?.prototype, free = proto?.free;
  if (typeof free !== 'function' || free.ownTextures) return;
  const wrapped = function (gl) {
    const result = free.call(this, gl);
    if (!gl || this.sharedTexture) return result;
    const own = new Set(Array.isArray(this.textureList) ? this.textureList : []);
    if (!this.spriteRessource && this.texture) own.add(this.texture);
    for (const t of own) if (t) gl.deleteTexture(t);
    for (const key of buffers) if (this[key]) { gl.deleteBuffer(this[key]); this[key] = null; }
    // 之後才載好的（WebGL.texture 的回呼還沒回來）：一回來就刪
    Object.defineProperty(this, 'texture', { configurable: true, enumerable: true, get: () => null, set: t => { if (t) gl.deleteTexture(t); } });
    if (Array.isArray(this.textureList)) this.textureList = new Proxy([], { set: (list, key, t) => { if (t && typeof t === 'object') gl.deleteTexture(t); else list[key] = t; return true; } });
    return result;
  };
  wrapped.ownTextures = true;
  proto.free = wrapped;
}
