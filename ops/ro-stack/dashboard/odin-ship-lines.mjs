// G8L-211 鬼島航空、鬼島海運：每一站在哪裡登船、下船走到哪一格（g211-ship-events 航程設計.md 第二節）。時刻只在 odin-ship-motion.mjs。
// 頁面用它決定按鈕何時出現；網頁伺服器用同一份告訴遊戲伺服器（../ship-lines.mjs），能不能上下船由遊戲伺服器說了算。
import { DOCK, TRAVEL, flight } from './odin-ship-motion.mjs';

const at = (gate, exit) => Object.freeze({ gate: Object.freeze(gate), exit: Object.freeze(exit) }); // gate：[左, 下, 右, 上]
export const GATES = Object.freeze({
  air: Object.freeze({ einbroch: at([88, 270, 97, 278], [92, 278]), yuno: at([47, 203, 58, 209], [52, 207]), lighthalzen: at([260, 72, 267, 80], [265, 76]), izlude: at([198, 71, 208, 75], [200, 73]) }),
  ship: Object.freeze({ alberta: at([243, 76, 247, 84], [243, 82]), izlude: at([196, 207, 204, 212], [197, 210]) }),
});
// 登船和下船是同一個指令 {action: 'explore_enter', warpId}：在登船口是上船，在甲板上是下船（遊戲伺服器 persistent_agent_ship.hpp）
const LINE = Object.freeze({ air: 1, ship: 2 });
export const shipWarpId = kind => 900000 + LINE[kind];
export const inGate = (kind, map, x, y) => { const g = GATES[kind][map]?.gate; return Boolean(g) && x >= g[0] && x <= g[2] && y >= g[1] && y <= g[3]; };
export const lineOf = (kind, epoch) => ({ id: LINE[kind], epoch, dockSec: DOCK, travelSec: TRAVEL[kind],
  stops: Object.keys(GATES[kind]).map((_, n) => { const { from } = flight(kind, n, epoch); return { map: from, ...GATES[kind][from] }; }) });
