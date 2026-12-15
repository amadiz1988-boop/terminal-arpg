// G8L-211 城鎮空拍機第 1 包：純計算（ops/ro-stack/dashboard/odin-drone.mjs）的規則（g211-drone-cam PLAN §6 第 1 包驗收 1～9、7a、7b）。
// 規則表在 scripts/lib/odin-drone-rules.mjs（同一張表殺 test-g211-odin-drone-mutations.mjs 的變異體）。純邏輯、假時鐘：沒有瀏覽器、沒有牆鐘。
import test from 'node:test';
import * as drone from '../ops/ro-stack/dashboard/odin-drone.mjs';
import { DRONE_RULES } from './lib/odin-drone-rules.mjs';

for (const [name, rule] of DRONE_RULES) void test(name, () => rule(drone));
