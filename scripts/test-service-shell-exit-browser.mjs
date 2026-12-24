// G8L-211: every way out of the seven World Tree services ends on the seven cards, in the same page and on the same connection.
import test from 'node:test';
import {runServiceExitChecks} from './lib/service-shell-exit-check.mjs';

test('×, 上一頁, the menu, a refused entry: seven services, one way home', {timeout: 300000}, async () => {
  console.log('MEASURE', JSON.stringify(await runServiceExitChecks({shotDir: process.env.SERVICE_SHOT_DIR || null})));
});
