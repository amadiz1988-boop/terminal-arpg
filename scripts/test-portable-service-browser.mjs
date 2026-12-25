// G8L-211: the portable storage and shop, opened over 道具 while the character hunts (user, 12/24).
import test from 'node:test';
import {runPortableChecks} from './lib/portable-service-check.mjs';

for (const paged of [true, false]) test(`${paged ? 'Native sends one storage page' : 'the older Native sends them all'}: 存入、取出、購買、販賣 over 道具, and every way out ends there`, {timeout: 200000}, async () => {
  console.log('MEASURE', JSON.stringify(await runPortableChecks({paged, shotDir: !paged ? null : process.env.SERVICE_SHOT_DIR || null})));
});
