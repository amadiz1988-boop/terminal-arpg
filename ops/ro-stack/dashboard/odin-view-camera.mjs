// G8L-211 觀賞點：站的地方，和進場時鏡頭怎麼擺（轉向主景、放平）。伺服器的 view-spots.mjs 也讀這一份，站位只寫在這裡。
// 鏡頭就是原廠 Camera 的三個目標值（odin-look-stage.mjs 照著畫，和玩家自己拖出來的一樣）：
//   yaw 左右（0 北、90 西、180 南、-90 東＝主景的方位）、pitch 俯仰（230 原廠俯視、180 平視、再小往上看）、zoom 遠近（原廠 125）。
const at = (x, y, yaw, pitch, zoom = 125) => Object.freeze({ x, y, yaw, pitch, zoom });
export const VIEW_CELLS = Object.freeze({
  xmas_fild01: [at(118, 167, -45, 178), at(184, 203, -135, 178), at(109, 83, 90, 178)], // 天空（極光、暴風雪）
  prt_fild08: [at(238, 65, 90, 180), at(349, 260, 75, 180), at(108, 228, 90, 180)], // 龍捲風
  pay_fild08: [at(147, 111, 180, 180), at(206, 208, 31, 180)], // 龍捲風
  prt_fild05: [at(336, 105, -15, 186), at(217, 338, 75, 186), at(228, 243, 149, 186)], // 塵捲風
  yuno_fild03: [at(74, 268, 17.4, 172, 165), at(100, 278, 32.5, 172, 165)], // 火山口 (42,369)：整座山不被樹和近處的坡擋住；第一個和核可影片同一個方向，往前 22 格
});
// 船和飛空艇的甲板：一上船就看得到天空和船外（原廠俯視只看得到木地板）。和觀賞點同一套機制，不在觀賞圖清單裡（伺服器不讀這份）
export const DECK_CELLS = Object.freeze({
  airplane2: [at(224, 64, 0, 205, 200)],
  guild_vs3: [at(46, 36, 0, 205, 200)],
});
// 站在 (x, y) 該用哪一組：最近的那個站位；不是觀賞圖、甲板＝null
export function viewCamera(map, x, y) {
  let best = null, far = Infinity;
  for (const c of [VIEW_CELLS, DECK_CELLS].flatMap(all => (Object.hasOwn(all, map) ? all[map] : []))) { const d = Math.hypot(c.x - x, c.y - y); if (d < far) { far = d; best = c; } }
  return best;
}
// 舞台用（odin-rbl-stage.mjs）：進場時把那一組寫進原廠鏡頭；玩家在這裡動過鏡頭或搖桿之後就照他的，不拉回來。
// Camera：原廠鏡頭；prefs：原廠存遠近的地方（拖一下鏡頭，隔幾秒就把這裡的遠近存進去；真的離開了才還原，觀賞點的遠近不可以帶去別張圖）；settled()：原廠 Camera.init 晚一步寫的 zoom 寫完（它自己 import 地圖那一支之後）；place()：[圖, x, y]，地圖還沒好＝null
export function createViewAim({ Camera, prefs, viewing, settled, place }) {
  let aimed = false, mine = false, kept = null, saved = null; // saved：進觀賞點之前存的遠近
  const back = () => { if (saved === null) return; if (Camera.zoomFinal === prefs.zoom) Camera.zoomFinal = saved; prefs.zoom = saved; saved = null; }; // 室內圖用的是另一個遠近，不動它
  const self = {
    get zoomBefore() { return saved ?? prefs.zoom; },
    // 進地圖之前：換地方了就重新擺；同一個地方重連，留著玩家自己的角度
    enter(same, at) {
      const now = same ? place() : null; if (!now || Math.hypot(now[1] - at.x, now[2] - at.y) > 12) aimed = mine = false;
      kept = mine && viewing() ? { pitch: Camera.angleFinal[0], yaw: Camera.angleFinal[1], zoom: Camera.zoomFinal } : null;
    },
    aim() {
      if (!viewing()) back(); const at = viewing() ? place() : null, v = at && (kept ?? (mine ? null : viewCamera(...at))); kept = null; if (!v) return; saved ??= prefs.zoom;
      Camera.angle[0] = Camera.angleFinal[0] = v.pitch; Camera.angle[1] = Camera.angleFinal[1] = v.yaw; Camera.zoom = Camera.zoomFinal = v.zoom; aimed = true;
    },
    // 鏡頭回到進場的樣子（離開全螢幕、關沉浸）
    home() { mine = false; Camera.init(); void settled().then(self.aim); },
    touch() { mine = viewing(); },
    // 觀賞點的旗標到了（比地圖晚），或離開了（狩獵圖同名，只有它分得出來）
    flag() { if (viewing()) { if (!aimed) self.aim(); } else if (aimed) { aimed = false; self.home(); } else back(); },
  };
  return self;
}
