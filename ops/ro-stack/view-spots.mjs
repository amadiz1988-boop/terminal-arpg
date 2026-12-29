// G8L-211 觀賞區：野外天氣事件「去看看」到的地方。伺服器上是那張野外圖的空白複製（沒有怪、只能走動），
// 內部代號只在這裡出現：送指令時換成代號，讀資料庫時換回原圖名，玩家只會看到原圖。
// 座標和代號的來源是伺服器 repo 的 tools/view-spot/views.json；改一邊要改另一邊。
const spot = (targetMap, ...cells) => Object.freeze({ targetMap, spots: Object.freeze(cells.map(([x, y]) => Object.freeze({ x, y }))) });
export const VIEW_SPOTS = Object.freeze({
  xmas_fild01: spot('g8lv_xmas1', [118, 167], [184, 203], [109, 83]),
  prt_fild08: spot('g8lv_prt08', [238, 65], [349, 260], [108, 228]),
  pay_fild08: spot('g8lv_pay08', [147, 111], [206, 208]),
  prt_fild05: spot('g8lv_prt05', [336, 105], [217, 338], [228, 243]),
  yuno_fild03: spot('g8lv_yuno3', [100, 278], [77, 245]), // 火山口 (42,369) 山腳下
});
// 船的甲板：只能從登船口上去（ship-lines.mjs），不是「去看看」的地方，所以不在上面那張表。海船等地圖做好再加
export const DECKS = Object.freeze({ air: Object.freeze({ targetMap: 'g8lv_air', scene: 'airplane2' }) });
const SCENES = new Map([...Object.entries(VIEW_SPOTS).map(([scene, view]) => [view.targetMap, scene]), ...Object.values(DECKS).map(deck => [deck.targetMap, deck.scene])]);
// 指令要的那一列（command-admission.mjs mapRow('view', …)，請求要帶 view: true）；不是觀賞區的圖回 null
export const viewRow = map => (Object.hasOwn(VIEW_SPOTS, map)
  ? { map, targetMap: VIEW_SPOTS[map].targetMap, landing: VIEW_SPOTS[map].spots[0], townTeleportAvailable: true } : null);
export const sceneOf = map => SCENES.get(map) ?? map;
