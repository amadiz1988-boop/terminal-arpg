// G8L-211 mem-budget E（12/17 使用者：壓記憶體）：Legacy 的地面把所有地表貼圖畫進一張 2D 畫布再上傳（Renderer/Map/Ground.js:265-317 initTextures →
// onTextureAtlasComplete），那張畫布是模組常駐的 procCanvas（:18），上傳後一直留著整張圖集的像素（手機南門 2048×2048×4＝16 MB），到下一張圖才重設尺寸。
// 這裡在 Ground.init 發出的 Texture.load 回呼裡（:281-290 onTextureCompleteBuildAtlas 用 procCtx.drawImage）認出 procCanvas，它上傳（gl.texImage2D）
// 完就把尺寸設 0 放掉像素。Ground.js 下一次用它前本來就會比對尺寸重設（:199-202、:272-275）並整張重畫，畫面不變。
// 原廠對照：原版客戶端地表貼圖各自上傳，沒有 2D 拼圖畫布；roBrowser 的 procCanvas 只為拼圖集，上傳後不再讀。

// phone-std 上傳轉送區（12/22 中控：開眼後多三塊 16.8 MB，Chrome 與 Android 才有）：瀏覽器把要給顯示卡的資料先放進一塊和顯示卡程序共用的轉送區，一次送多大它就長到多大（2 的次方、最多 16 MB），
// 送完一直留著。烘焙光影圖（2048²＝剛好 16 MB）、地面圖集、大廳的模型頂點都是一次整包送。改成一段 ≤1 MB，轉送區就停在 2 MB；送到顯示卡的內容一樣。iPhone 的 Safari 沒有這塊區，不省也不影響。
import { packTexture } from './odin-tex-pack.mjs';
const PIECE = 1 << 20;
export function sendBuffer(gl, target, data) { // ＝gl.bufferData(target, data, gl.STATIC_DRAW)，緩衝要先綁好
  if (data.byteLength <= PIECE) { gl.bufferData(target, data, gl.STATIC_DRAW); return; }
  gl.bufferData(target, data.byteLength, gl.STATIC_DRAW);
  const size = data.BYTES_PER_ELEMENT, step = PIECE / size;
  for (let at = 0; at < data.length; at += step) gl.bufferSubData(target, at * size, data, at, Math.min(step, data.length - at));
}
// 把整張圖（畫布或 ImageBitmap）一條一條寫進已經配好的貼圖；每條之後停一下，呼叫的人可以讓出主執行緒（同 odin-sky.mjs upload：WebGL2 的解包參數也套用在這兩種來源）。
export function* imagePieces(gl, texture, image) {
  const { width, height } = image, rows = Math.max(1, Math.floor(PIECE / (width * 4)));
  for (let y = 0; y < height; y += rows) {
    gl.bindTexture(gl.TEXTURE_2D, texture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, width, Math.min(rows, height - y), gl.RGBA, gl.UNSIGNED_BYTE, image); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    yield;
  }
}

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
      const src = more[more.length - 1];
      if (!owned.has(src)) return upload.apply(this, more);
      owned.delete(src); const { width, height } = src;
      const atlas = gl.getParameter(gl.TEXTURE_BINDING_2D); upload.call(this, gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); for (const _ of imagePieces(gl, atlas, src)) { /* 一次送完 */ }
      packTexture(atlas, width, height, { atlas: true });
      state.bytes += width * height * 4; src.width = src.height = 0; state.freed++;
      return undefined;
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
