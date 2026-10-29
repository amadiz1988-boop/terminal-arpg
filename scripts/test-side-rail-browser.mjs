// G8L-211 P1-D: lobby-only right-side rail (地圖情報／排行榜 switch page, 拍賣場／組隊 are greyed "即將開放").
import test from 'node:test';
import {runSideRailChecks} from './lib/side-rail-check.mjs';

test('side rail shows only in the lobby on phone, landscape phone and desktop', {timeout: 300000}, async () => {
  await runSideRailChecks({shotDir: process.env.LOBBY_SHOT_DIR || null});
});
