// G8L-211 mem-budget E（12/17 使用者：壓記憶體）：Legacy 的地面把所有地表貼圖畫進一張 2D 畫布再上傳（Renderer/Map/Ground.js:265-317 initTextures →
// onTextureAtlasComplete），那張畫布是模組常駐的 procCanvas（:18），上傳後一直留著整張圖集的像素（手機南門 2048×2048×4＝16 MB），到下一張圖才重設尺寸。
// 這裡在 Ground.init 發出的 Texture.load 回呼裡（:281-290 onTextureCompleteBuildAtlas 用 procCtx.drawImage）認出 procCanvas，它上傳（gl.texImage2D）
// 完就把尺寸設 0 放掉像素。Ground.js 下一次用它前本來就會比對尺寸重設（:199-202、:272-275）並整張重畫，畫面不變。
// 原廠對照：原版客戶端地表貼圖各自上傳，沒有 2D 拼圖畫布；roBrowser 的 procCanvas 只為拼圖集，上傳後不再讀。
export function installGroundFree({ Ground, Texture, Canvas2D = globalThis.CanvasRenderingContext2D }) {
  const state = { freed: 0, bytes: 0 };
  if (typeof Ground?.init !== 'function' || typeof Texture?.load !== 'function' || !Canvas2D) return state;
  const owned = new Set();
  // 回呼裡第一次 drawImage 的目標畫布＝procCanvas（Ground.js:285-286 procCtx.drawImage(this, …)）；最後一張圖的回呼裡接著就上傳（:287 → onTextureAtlasComplete）。
  // gl.texImage2D 只在回呼執行期間包、結束照原樣還原：boot 後的熱路徑仍是原生方法；換 WebGL 環境（odin-rbl-context.mjs）時殼裝回的轉發也不被蓋掉（測試 E3）。
  const capturing = (gl, done) => function (...args) {
    const draw = Canvas2D.prototype.drawImage; // oxlint-disable-line typescript/unbound-method -- saved original, called back with .apply(this)
    const had = Object.getOwnPropertyDescriptor(gl, 'texImage2D'), upload = gl.texImage2D;
    Canvas2D.prototype.drawImage = function (...more) { Canvas2D.prototype.drawImage = draw; owned.add(this.canvas); return draw.apply(this, more); };
    gl.texImage2D = function (...more) {
      const out = upload.apply(this, more), src = more[more.length - 1];
      if (owned.has(src)) { owned.delete(src); state.bytes += src.width * src.height * 4; src.width = src.height = 0; state.freed++; }
      return out;
    };
    try { return done.apply(this, args); } finally {
      Canvas2D.prototype.drawImage = draw;
      if (had) Object.defineProperty(gl, 'texImage2D', had); else delete gl.texImage2D;
    }
  };
  const init = Ground.init;
  Ground.init = function (gl, ...rest) {
    const load = Texture.load;
    Texture.load = function (data, done, ...more) { return load.call(this, data, gl && typeof done === 'function' ? capturing(gl, done) : done, ...more); };
    try { return init.call(this, gl, ...rest); } finally { Texture.load = load; }
  };
  return state;
}
