// G8L-211 P1-I: bottom five keys in the NIKKE look (no panel, bottom gradient, thin line on the selected key, NIKKE sizes).
import test from 'node:test';
import {runNavNikkeChecks} from './lib/lobby-nav-nikke-check.mjs';
import {measureNavGlass, assertNoNavGlass} from './lib/lobby-nav-glass-check.mjs';

// Existing notify lane entry: install engines with `npx playwright install chromium webkit`.
for (const engine of ['webkit', 'chromium']) await test(`${engine}: lobby icons have no rectangular backdrop outside their silhouettes`, {timeout: 240000}, async () => {
  for (const insets of [{top: 59, bottom: 34}, {top: 0, bottom: 0}]) assertNoNavGlass(await measureNavGlass({engine, insets}));
});

await test('bottom keys have no panel and follow the NIKKE sizes on phone and desktop', {timeout: 240000}, async () => {
  await runNavNikkeChecks({shotDir: process.env.LOBBY_SHOT_DIR || null});
});
