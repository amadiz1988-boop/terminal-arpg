// G8L-211 狩獵沉浸：電影滑軌與小視窗（g211-hunt-rail，使用者 2026-12-22）。規則表與軌跡量尺在 scripts/lib/odin-hunt-rail-rules.mjs；先跑真程式，再用同一張表
// 逐個殺變異體（不寫檔：從 data: URL 載入，同 test-g211-odin-hunt-upshot.mjs）。純邏輯、假時鐘：沒有瀏覽器、沒有牆鐘。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import * as director from '../ops/ro-stack/dashboard/odin-hunt-director.mjs';
import * as flight from '../ops/ro-stack/dashboard/odin-hunt-flight.mjs';
import { RAIL_RULES } from './lib/odin-hunt-rail-rules.mjs';

for (const [name, rule] of RAIL_RULES) void test(name, { timeout: 300000 }, () => rule(director, flight));

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const DIRECTOR = read('odin-hunt-director.mjs'), FLIGHT = read('odin-hunt-flight.mjs'), COMIC = read('odin-hunt-comic.mjs');
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const load = async (d, f) => [await import(url(d.replace("from './odin-hunt-flight.mjs';", `from ${JSON.stringify(url(f))};`).replace("from './odin-hunt-comic.mjs';", `from ${JSON.stringify(url(COMIC))};`))), await import(url(f))];
const verdict = (mod, fl) => { for (const [name, rule] of RAIL_RULES) { try { rule(mod, fl); } catch (error) { return error instanceof assert.AssertionError ? name : `${name} (threw ${error?.name})`; } } return null; };

// [名稱, 檔, 原文（檔內恰一次）, 變異]
const MUTANTS = [
  ['滑軌：直接到目標（沒有濾波）', FLIGHT, 'c.v += c.a * h;', 'c.v = dp / h; c.a = 0;'],
  ['滑軌：加速度不連續（二階、沒有 a）', FLIGHT, '- 3 * w * c.a) * h;', '- 3 * w * c.a) * h; c.a = 2 * w * (dp / h - c.v) + w * w * (c.p - c.x);'],
  ['滑軌：沒有前饋（等速走時落後）', FLIGHT, 'lead: 0.9,', 'lead: 0,'],
  ['滑軌：每幀只走一步（和影格率有關）', FLIGHT, 'n = Math.ceil(ms / 8)', 'n = 1'],
  ['滑軌：注視點跳開時全速甩過去、不壓速度', FLIGHT, 'const lim = RAIL.turn * share * h, track', 'const lim = 9 * h * 57, track'],
  ['滑軌：切過去時從零起步', FLIGHT, 'eye.forEach((c, j) => { c.v = (goal.eye[j] - c.x) * per; });', ''],
  ['滑軌：瞬移時拖著滑過去', FLIGHT, 'if (hopped) { hopped = false;', 'if (hopped && false) { hopped = false;'],
  ['滑軌：俯仰過 90° 會翻', FLIGHT, 'tilt = clamp(pitch.x, -88, 88) * DEG', 'tilt = pitch.x * DEG'],
  ['滑軌：不守速度上限', FLIGHT, 'if (go > most) eye.forEach', 'if (false) eye.forEach'],
  ['滑軌：沒有構圖守門', FLIGHT, '        if (keep) {', '        if (false) {'],
  ['滑行：頭尾不緩', FLIGHT, 'export const glideEase = s => {', 'export const glideEase = s => { if (s > 0 && s < 1) return s;'],
  ['滑行：走直線（從主角身上穿過去）', FLIGHT, 'eye: [at[0] + Math.sin(t) * R, at[1] + Math.cos(t) * R,', 'eye: [mix(a.eye[0], b.eye[0]), mix(a.eye[1], b.eye[1]),'],
  ['滑行：起點不跟主角', FLIGHT, 'const p = [a.eye[0] - from[0], a.eye[1] - from[1]]', 'const p = [a.eye[0] - at[0], a.eye[1] - at[1]]'],
  ['減少動態照滑', DIRECTOR, "if (!last || reduced() || t.pov", 'if (!last || t.pov'],
  ['減少動態照推', DIRECTOR, 'if (!t.push || reduced()) return v;', 'if (!t.push) return v;'],
  ['定住的鏡頭不推（死停）', DIRECTOR, 'if (!t.push || reduced()) return v;', 'return v;'],
  ['一律用切（不滑）', DIRECTOR, 'for (const lift of [0, 5]) {', 'for (const lift of []) {'],
  ['滑不過去就馬上切（不先留著）', DIRECTOR, '&& hold < HUNT.maxShotMs) nextTry = tick + 500;', '&& false) nextTry = tick + 500;'],
  ['已經播夠的鏡型也拿來當便橋', DIRECTOR, 'owe = key => badSince !== null || score({ key }) > 0', 'owe = () => true'],
  ['滑的路不看樹', DIRECTOR, "if (high < 0.2 || (high < 6 && !stand(v.eye)) || tops(Math.round(v.eye[0]), Math.round(v.eye[1])) > high) { miss = 'wall'; return true; }", ''],
  ['滑到一半景深還開著', DIRECTOR, 'return age < go.ms ? soft(go.dof, 1 - age / 400) :', 'return age < go.ms ? go.dof :'],
  ['分格主格的鏡片慢半拍', FLIGHT, 'if (!lens) fov = chan(goal.fov);', ''],
  ['分格主格也慢慢推近', DIRECTOR, 'min: HUNT.subBeatMs, push: false, view: main,', 'min: HUNT.subBeatMs, view: main,'],
  ['小視窗：主角停手或短暫看得見就收', DIRECTOR, 'const wantPip = d.pip ? !stays :', 'const wantPip = d.pip ? !good(see) && now - lastHit < 1000 :'],
  ['主角走出畫面也不跟（不先起步）', DIRECTOR, '|| (rush && take.push && hold >= HUNT.subBeatMs)', ''],
];
void test('滑軌與小視窗的變異全被規則表殺掉', { timeout: 1800000 }, async () => {
  assert.equal(verdict(...await load(DIRECTOR, FLIGHT)), null, '前提：未變異的導演通過整張規則表');
  const alive = [];
  for (const [name, file, from, to] of MUTANTS) {
    assert.equal(file.split(from).length, 2, `anchor must be there exactly once: ${from}`);
    const cut = file.replace(from, () => to), killer = verdict(...await load(file === DIRECTOR ? cut : DIRECTOR, file === FLIGHT ? cut : FLIGHT));
    if (!killer) alive.push(name); else console.log(`KILLED ${name} ← ${killer.slice(0, 40)}`);
  }
  assert.deepEqual(alive, [], 'SURVIVED');
});
