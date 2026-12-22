// G8L-211 諸神黃昏斷界：蓄力時要備的東西，一格只做一件（只有邏輯，node 可測）。
// 「開始蓄滿」那一格以前全擠在一起：13 支著色器一起建、四十幾個檔同時去要、按鈕圖示整批轉檔、三張大圖整張上傳、24 個盧恩一口氣畫完，霧的畫布與著色器也在第一次要畫時才開。
// 現在神力七成就排進來，每幀拿一件；全部備好才會就緒。
// 借鏡：odin-sky.mjs upload（一幀傳一條）；Legacy 清記憶體也是分批（Core/MemoryManager.js:144 一次最多 5 件）。
export const STRIPS = 8; // 大圖切幾條上傳

export function createPrep() {
  let jobs = [];
  const run = job => { try { job(); } catch (error) { console.warn('[odin-strike] prepare', error); } };
  return {
    add(...list) { jobs.push(...list); },
    next(...list) { jobs.unshift(...list); }, // 接在這一件後面馬上做
    turn: () => new Promise(ok => { jobs.push(ok); }), // 輪到了才開始（下載、解碼後的加工）
    step() { if (!jobs.length) return false; run(jobs.shift()); return true; },
    finish() { while (jobs.length) run(jobs.shift()); }, // 等不及了（已經要出招）：剩下的一次做完
    left: () => jobs.length,
    clear() { jobs = []; },
  };
}
// 一張大圖 → { tex, jobs }：貼圖先開好，內容分 STRIPS 條傳（texSubImage2D＋UNPACK_SKIP_ROWS，解包參數對 ImageBitmap 也有效，同 odin-sky.mjs）。one：只取一個通道（字圖）
export function strips(gl, image, { one = false } = {}) {
  const { width: w, height: h } = image, rows = Math.ceil(h / STRIPS), tex = gl.createTexture(), jobs = [];
  const bind = t => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); };
  bind(tex); gl.texStorage2D(gl.TEXTURE_2D, 1, one ? gl.R8 : gl.RGBA8, w, h);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  bind(null);
  for (let y = 0; y < h; y += rows) jobs.push(() => {
    bind(tex); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, w, Math.min(rows, h - y), one ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); bind(null);
  });
  return { tex, jobs };
}
