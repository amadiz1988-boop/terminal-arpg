// G8L-211 狩獵沉浸正式版 第 1、2 包：導演（ops/ro-stack/dashboard/odin-hunt-director.mjs）與航線（odin-hunt-flight.mjs）的規則。
// 規則表在 scripts/lib/odin-hunt-rules.mjs（同一張表殺 test-g211-odin-hunt-mutations.mjs 的變異體）。純邏輯、假時鐘：沒有瀏覽器、沒有牆鐘。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as director from '../ops/ro-stack/dashboard/odin-hunt-director.mjs';
import * as flight from '../ops/ro-stack/dashboard/odin-hunt-flight.mjs';
import * as comic from '../ops/ro-stack/dashboard/odin-hunt-comic.mjs';
import * as sealed from '../ops/ro-stack/dashboard/odin-immersive.mjs';
import { RULES } from './lib/odin-hunt-rules.mjs';
import { FLIGHT_RULES } from './lib/odin-hunt-flight-rules.mjs';
import { COMIC_RULES } from './lib/odin-hunt-comic-rules.mjs';

for (const [name, rule] of RULES) void test(name, () => rule(director));
for (const [name, rule] of FLIGHT_RULES) void test(name, () => rule(flight));
for (const [name, rule] of COMIC_RULES) void test(name, () => rule(director, comic)); // 第 2 包：漫畫分格與第 1 包三項遺留

void test('投影與封存的舊版同式（舞台改從正式版取，畫面不變）', () => {
  const perspective = (fov, aspect, near, far, out) => { for (let i = 0; i < 16; i++) out[i] = (i + 1) * fov * aspect / (near + far); return out; };
  for (const panel of [{ width: 390, height: 844, cx: 195, cy: 422, scaleH: 844 }, { width: 844, height: 390, cx: 300, cy: 120, scaleH: 300 }])
    for (const fov of [15, 30, 40, 50]) assert.deepEqual(director.eyeProjection(perspective, [], fov, panel), sealed.eyeProjection(perspective, [], fov, panel));
});
