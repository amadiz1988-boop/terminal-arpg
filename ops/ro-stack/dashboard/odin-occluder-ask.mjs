// FPS-4 a（使用者 12/23：手機穩 60 格、不發燙）：原廠判斷「主角有沒有被樹、房子擋住」是把全部模型再畫一遍、問顯示卡有沒有畫到（Renderer/Map/OccluderFade.js:250 renderQuery），
// 一有答案就再問；而且每一格都問一次「算好了沒」（:168 pollQuery），iPhone 的 Safari 每問一次主程式都要停下來等。這裡只管「多久問一次、幾時看答案」，怎麼判斷、怎麼淡入淡出照原廠：
//   有動＝0.1 秒一次（60 格是每 6 格）；問完隔 3 格（0.05 秒，30 格時隔 2 格）才看答案，那時一定算好了，不必每格問。答案變了就馬上再問一次：只是擦過去的，快點收回。
//   鏡頭和主角從上次問完「完全」沒動＝房子樹木的答案不會變，2 秒補問一次就好。差一點點都算有動：滑到定位的最後那一點剛好跨過邊界時，要等 2 秒才還原（12/23 同格對照抓到晚 44 格）。
//   會動的模型（旗子、風車）自己會動，站著也照 0.1 秒問；它們很少（世界樹 72 萬點裡的 4 千點，野外多半沒有）。站在同一個地方答案卻變了，要再問一次、兩次一樣才信：旗子掃過一格就整片淡掉 2 秒，也是同格對照抓到的。
//   iPhone 以前是每格都問、下一格就有答案，所以變透明最多比以前晚 7 格（0.12 秒）。房子樹木本身每格照畫，沒有一格會少。
// 兩段式（FPS-8；使用者 12/23：「這個感覺真的很浪費，一定有好的解法吧」）：輪到要問時先用算的——眼睛到主角那條線旁邊有沒有模型的外框（near()，odin-map-chunks.mjs）。一個都沒有＝沒擋，
//   照原廠的流程走一遍但什麼都不送顯示卡；有才問，而且只送碰到的那幾段（樹葉的洞還是由顯示卡判斷）。幾時收答案、兩次確認、淡入淡出都和問顯示卡時一樣。沒有切塊資料時 near 是空的，照舊。
// 靜態模型與會動的模型各問各的（原廠兩個 slot），不排在同一格：問的那一格不會兩份一起重。
// 原廠檔不改，外包幾個靜態函式（同 odin-hunt-stage.mjs 的 SKIPS；子畫面那一次把它們換成空函式，不會進來）。
export const ASK = Object.freeze({ movingMs: 90, stillMs: 2000, waitMs: 40 }); // movingMs、waitMs 比 100、50 毫秒少一點：每格的快慢不齊
// loading()：貼圖還在載（模型一個一個冒出來）：那時問到的不算數，照「有動」的節奏問到載完為止。
// waits：讀結果本身就會等到算完（iPhone 的 WebKit），一次就夠；Chrome 還沒算完時會回「沒擋」，要先問好了沒（Chrome 問這句不用等）。
export function installOccluderAsk({ OccluderFade, Camera, Session = null, loading = () => false, waits = /iPhone|iPad|iPod/.test(globalThis.navigator?.userAgent ?? '') }) {
  const { beginFrame, pollQuery, renderQuery, setUniforms, free, QUERY } = OccluderFade, here = new Float64Array(6);
  let frame = 0, now = 0, busy = 0, held = false, slots = [];
  const slotOf = k => (slots[k] ??= { at: -Infinity, frame: 0, loose: true, same: false, clear: false, hit: false, doubt: false, here: new Float64Array(6) }); // 上一次問：幾時、第幾格、算不算數、是不是和再上一次同一個地方、是不是算過就知道沒擋；信了哪個答案、是不是正在確認；眼睛與主角在哪
  const peek = { gl: null, s: null, QUERY_RESULT_AVAILABLE: 0, QUERY_RESULT: 1, getQueryParameter(query, what) { // 原廠 pollQuery 透過它看答案
    const { gl, s } = peek; if (what === 0 && s.clear) return true; if (what === 0) return waits || gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE);
    const hit = !s.clear && Boolean(gl.getQueryParameter(query, gl.QUERY_RESULT)), flip = hit !== s.hit;
    s.doubt = flip && s.same && !s.doubt; if (flip) s.at = -Infinity; if (!s.doubt) s.hit = hit; return s.hit;
  } };
  const hush = { gl: null, createQuery: () => hush.gl.createQuery(), beginQuery() {}, endQuery() {}, colorMask() {}, uniform1i() {}, uniform1f() {}, uniform3f() {}, uniform3fv() {} }; // 不用問顯示卡時代替 gl：原廠那一段照走，什麼都不送
  OccluderFade.beginFrame = function (gl, m, tick) {
    frame++; now = tick;
    for (let i = 0; i < 3; i++) { here[i] = -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]); here[i + 3] = Camera.focus[i]; } // 眼睛由 modelView 反推
    return beginFrame.call(this, gl, m, tick);
  };
  OccluderFade.pollQuery = function (gl, k) {
    const s = slotOf(k); if (held || frame - s.frame < 2 || now - s.at < ASK.waitMs) return;
    peek.gl = gl; peek.s = s; pollQuery.call(this, peek, k);
  };
  OccluderFade.renderQuery = function (gl, uniform, draw, k, near) {
    const s = slotOf(k), same = !s.loose && s.here.every((v, i) => v === here[i]);
    if (held || busy === frame || now - s.at < (same && k !== QUERY.ANIMATED ? ASK.stillMs : ASK.movingMs) || !OccluderFade.isActive()) return;
    const clear = Boolean(near) && !near(); hush.gl = gl;
    renderQuery.call(this, clear ? hush : gl, uniform, () => { busy = s.frame = frame; s.at = now; s.same = same; s.loose = loading(); s.here.set(here); s.clear = clear; if (!clear) draw(); }, k); // 上一題還沒看答案時原廠自己不問，就不記
  };
  // 小東西整個一起淡（odin-map-stacks.mjs WHOLE_VS）看主角真正站的地方
  OccluderFade.setUniforms = function (gl, uniform, mode) { setUniforms.call(this, gl, uniform, mode); const p = Session?.Entity?.position; if (p && uniform.uG8lHero) gl.uniform3f(uniform.uG8lHero, p[0] + 0.5, -p[2], p[1] + 0.5); };
  OccluderFade.free = function (gl) { slots = []; return free.call(this, gl); }; // 換圖、換 WebGL 環境：馬上重問
  return { hold(on) { held = on; } }; // 手機一鍵實測比較時：答案凍住，不問也不看（問的那一格多畫一遍全部模型，會算到別項頭上）
}
