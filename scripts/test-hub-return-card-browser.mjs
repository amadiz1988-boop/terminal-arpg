// G8L-211 P1-H: 地圖情報 is the 4th 掛機 toolbar slot; 回世界樹 is a World Tree service card; the 世界樹 tab alone never travels.
import test from 'node:test';
import {runHubReturnCardChecks} from './lib/hub-return-card-check.mjs';

test('toolbar 地圖情報, 回世界樹 service card and a tab that does not travel', {timeout: 300000}, async () => {
  await runHubReturnCardChecks({shotDir: process.env.LOBBY_SHOT_DIR || null});
});
