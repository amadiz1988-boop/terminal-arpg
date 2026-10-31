// G8L-211 P1-I: bottom five keys in the NIKKE look (no panel, bottom gradient, thin line on the selected key, NIKKE sizes).
import test from 'node:test';
import {runNavNikkeChecks} from './lib/lobby-nav-nikke-check.mjs';

test('bottom keys have no panel and follow the NIKKE sizes on phone and desktop', {timeout: 240000}, async () => {
  await runNavNikkeChecks({shotDir: process.env.LOBBY_SHOT_DIR || null});
});
