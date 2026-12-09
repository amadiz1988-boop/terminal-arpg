// G8L-211 城鎮導覽：導演（ops/ro-stack/dashboard/odin-tour-director.mjs）與普隆德拉鏡頭表（odin-tour-cities.mjs）的規則。
// 規則表在 scripts/lib/odin-tour-rules.mjs（同一張表殺 test-g211-odin-tour-mutations.mjs 的變異體）。純邏輯、假時鐘：沒有瀏覽器、沒有牆鐘。
import test from 'node:test';
import * as director from '../ops/ro-stack/dashboard/odin-tour-director.mjs';
import * as cities from '../ops/ro-stack/dashboard/odin-tour-cities.mjs';
import { RULES } from './lib/odin-tour-rules.mjs';

for (const [name, rule] of RULES) void test(name, { timeout: 60000 }, () => rule(director, cities));
