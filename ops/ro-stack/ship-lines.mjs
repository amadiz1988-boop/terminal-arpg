// G8L-211 鬼島航空、鬼島海運：連上遊戲伺服器時把班次表送一次（走自然力那條線，FORCE），開關改變時再送。之後船在哪裡由兩邊各自照時間算，不推播、不輪詢。
// {"ships": true} 營運；沒開也照送 on:false：遊戲伺服器停止登船，甲板上的人在下一次停妥時送下船（伺服器重啟後甲板上可能還有人）。
import { GAME_EPOCH } from './dashboard/odin-gfx-sky.mjs';
import { lineOf } from './dashboard/odin-ship-lines.mjs';
import { DECKS } from './view-spots.mjs';

export const shipMessage = on => ({ type: 'ship', lines: Object.entries(DECKS).map(([kind, { targetMap }]) => ({ ...lineOf(kind, GAME_EPOCH), on, deck: targetMap })) });
