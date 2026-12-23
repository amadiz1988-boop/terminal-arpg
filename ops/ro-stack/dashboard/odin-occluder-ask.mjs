// FPS-4 a（使用者 12/23：手機穩 60 格、不發燙）：原廠判斷「主角有沒有被樹、房子擋住」是把全部模型再畫一遍、問顯示卡有沒有畫到（Renderer/Map/OccluderFade.js:250 renderQuery），
// 一有答案就再問；而且每一格都問一次「算好了沒」（:168 pollQuery），iPhone 的 Safari 每問一次主程式都要停下來等。這裡只管「多久問一次、幾時看答案」，怎麼判斷、怎麼淡入淡出照原廠：
//   鏡頭和主角都沒動＝答案不會變，2 秒補問一次就好（樹會擺、門會開）；有動＝0.1 秒一次（60 格是每 6 格）；問完隔 3 格（0.05 秒，30 格時隔 2 格）才看答案，那時一定算好了，不必每格問。
//   iPhone 以前是每格都問、下一格就有答案，所以變透明最多比以前晚 7 格（0.12 秒）。房子樹木本身每格照畫，沒有一格會少。
// 靜態模型與會動的模型各問各的（原廠兩個 slot），不排在同一格：問的那一格不會兩份一起重。
// 原廠檔不改，外包幾個靜態函式（同 odin-hunt-stage.mjs 的 SKIPS；子畫面那一次把它們換成空函式，不會進來）。
export const ASK = Object.freeze({ movingMs: 90, stillMs: 2000, waitMs: 40, moved: 0.05 }); // movingMs、waitMs 比 100、50 毫秒少一點：每格的快慢不齊；moved：眼睛或主角離上次問的時候幾格以內算沒動（視線那根柱子的半徑是 0.7 格）
// loading()：貼圖還在載（模型一個一個冒出來）：那時問到的不算數，照「有動」的節奏問到載完為止。
// waits：讀結果本身就會等到算完（iPhone 的 WebKit），一次就夠；Chrome 還沒算完時會回「沒擋」，要先問好了沒（Chrome 問這句不用等）。
export function installOccluderAsk({ OccluderFade, Camera, loading = () => false, waits = /iPhone|iPad|iPod/.test(globalThis.navigator?.userAgent ?? '') }) {
  const { beginFrame, pollQuery, renderQuery, free } = OccluderFade, here = new Float64Array(6);
  const once = { gl: null, QUERY_RESULT_AVAILABLE: 0, QUERY_RESULT: 1, getQueryParameter(query, what) { return what === 0 || this.gl.getQueryParameter(query, this.gl.QUERY_RESULT); } };
  let frame = 0, now = 0, busy = 0, held = false, slots = [];
  const slotOf = k => (slots[k] ??= { at: -Infinity, frame: 0, loose: true, here: new Float64Array(6) }); // 上一次問：幾時、第幾格、算不算數、眼睛與主角在哪
  OccluderFade.beginFrame = function (gl, m, tick) {
    frame++; now = tick;
    for (let i = 0; i < 3; i++) { here[i] = -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]); here[i + 3] = Camera.focus[i]; } // 眼睛由 modelView 反推
    return beginFrame.call(this, gl, m, tick);
  };
  OccluderFade.pollQuery = function (gl, k) {
    const s = slotOf(k); if (held || frame - s.frame < 2 || now - s.at < ASK.waitMs) return;
    if (waits) once.gl = gl;
    pollQuery.call(this, waits ? once : gl, k);
  };
  OccluderFade.renderQuery = function (gl, uniform, draw, k) {
    const s = slotOf(k), still = !s.loose && s.here.every((v, i) => Math.abs(v - here[i]) <= ASK.moved);
    if (held || busy === frame || now - s.at < (still ? ASK.stillMs : ASK.movingMs)) return;
    renderQuery.call(this, gl, uniform, () => { busy = s.frame = frame; s.at = now; s.loose = loading(); s.here.set(here); draw(); }, k); // 上一題還沒看答案時原廠自己不問，就不記
  };
  OccluderFade.free = function (gl) { slots = []; return free.call(this, gl); }; // 換圖、換 WebGL 環境：馬上重問
  return { hold(on) { held = on; } }; // 手機一鍵實測比較時：答案凍住，不問也不看（問的那一格多畫一遍全部模型，會算到別項頭上）
}
