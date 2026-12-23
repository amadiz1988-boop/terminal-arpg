// G8L-211 全螢幕拖曳抬頭看天空：鏡頭站哪裡、往哪看（純計算，規則與出處：lib/look-sky-checks.mjs；故意改壞：test-g211-look-sky-mutations.mjs；真瀏覽器：test-g211-look-sky-stage.mjs）。
import test from 'node:test';
import * as drone from '../ops/ro-stack/dashboard/odin-drone.mjs';
import * as look from '../ops/ro-stack/dashboard/odin-look.mjs';
import { CHECKS } from './lib/look-sky-checks.mjs';

for (const [name, check] of Object.entries(CHECKS)) test(name, { timeout: 120000 }, () => check({ look, drone }));
