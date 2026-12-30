// G8L-211 觀賞區：野外天氣事件「去看看」到的地方。伺服器上是那張野外圖的空白複製（沒有怪、只能走動），
// 內部代號只在這裡出現：送指令時換成代號，讀資料庫時換回原圖名，玩家只會看到原圖。
// 座標和代號的來源是伺服器 repo 的 tools/view-spot/views.json；改一邊要改另一邊。
import { VIEW_CELLS } from './dashboard/odin-view-camera.mjs'; // 站位（和進場的鏡頭寫在一起）
const CODES = { xmas_fild01: 'g8lv_xmas1', prt_fild08: 'g8lv_prt08', pay_fild08: 'g8lv_pay08', prt_fild05: 'g8lv_prt05', yuno_fild03: 'g8lv_yuno3' };
export const VIEW_SPOTS = Object.freeze(Object.fromEntries(Object.entries(CODES).map(([scene, targetMap]) => [scene,
  Object.freeze({ targetMap, spots: Object.freeze(VIEW_CELLS[scene].map(({ x, y }) => Object.freeze({ x, y }))) })])));
// 船的甲板：只能從登船口上去（ship-lines.mjs），不是「去看看」的地方，所以不在上面那張表。own：伺服器那張圖的走路格子和來源不同，頁面照伺服器的（scripts/gen-odin-map-cells.mjs）
export const DECKS = Object.freeze({ air: Object.freeze({ targetMap: 'g8lv_air', scene: 'airplane2' }), ship: Object.freeze({ targetMap: 'g8lv_sea', scene: 'guild_vs3', own: true }) });
const SCENES = new Map([...Object.entries(VIEW_SPOTS).map(([scene, view]) => [view.targetMap, scene]), ...Object.values(DECKS).map(deck => [deck.targetMap, deck.scene])]);
// 指令要的那一列（command-admission.mjs mapRow('view', …)，請求要帶 view: true）；不是觀賞區的圖回 null
export const viewRow = map => (Object.hasOwn(VIEW_SPOTS, map)
  ? { map, targetMap: VIEW_SPOTS[map].targetMap, landing: VIEW_SPOTS[map].spots[0], townTeleportAvailable: true } : null);
export const sceneOf = map => SCENES.get(map) ?? map;
