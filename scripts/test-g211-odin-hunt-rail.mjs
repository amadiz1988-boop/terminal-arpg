// G8L-211 狩獵沉浸：電影滑軌與小視窗（g211-hunt-rail，使用者 2026-12-22）。規則表與軌跡量尺在 scripts/lib/odin-hunt-rail-rules.mjs；變異體在
// test-g211-odin-hunt-rail-mutations.mjs。純邏輯、假時鐘：沒有瀏覽器、沒有牆鐘。
import test from 'node:test';
import * as director from '../ops/ro-stack/dashboard/odin-hunt-director.mjs';
import * as flight from '../ops/ro-stack/dashboard/odin-hunt-flight.mjs';
import { RAIL_RULES } from './lib/odin-hunt-rail-rules.mjs';

for (const [name, rule] of RAIL_RULES) void test(name, { timeout: 300000 }, () => rule(director, flight));
