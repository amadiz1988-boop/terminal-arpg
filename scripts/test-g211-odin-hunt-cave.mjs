// G8L-211 狩獵沉浸：洞穴鏡頭（g211-hunt-cave-cam）。規則表在 scripts/lib/odin-hunt-cave-rules.mjs；變異體在 test-g211-odin-hunt-cave-mutations.mjs。
//純邏輯、假時鐘：沒有瀏覽器、沒有牆鐘。
import test from 'node:test';
import * as director from '../ops/ro-stack/dashboard/odin-hunt-director.mjs';
import * as flight from '../ops/ro-stack/dashboard/odin-hunt-flight.mjs';
import { CAVE_RULES } from './lib/odin-hunt-cave-rules.mjs';

for (const [name, rule] of CAVE_RULES) void test(name, { timeout: 300000 }, () => rule(director, flight));
