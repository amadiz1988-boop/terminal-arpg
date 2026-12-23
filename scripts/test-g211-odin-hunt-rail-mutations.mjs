// G8L-211 狩獵沉浸：電影滑軌與小視窗的變異（規則表在 scripts/lib/odin-hunt-rail-rules.mjs）。變異體從 data: URL 載入，不寫檔（同 test-g211-odin-hunt-cave-mutations.mjs）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { RAIL_RULES } from './lib/odin-hunt-rail-rules.mjs';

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
  ['減少動態照推', DIRECTOR, 'if (!(t.push || t.done) || reduced()) return v;', 'if (!(t.push || t.done)) return v;'],
  ['定住的鏡頭不推（死停）', DIRECTOR, 'if (!(t.push || t.done) || reduced()) return v;', 'return v;'],
  ['推到底就死停（不退回來）', DIRECTOR, 'RAIL.pushMax - Math.abs((s % (2 * RAIL.pushMax)) - RAIL.pushMax)', 'Math.min(RAIL.pushMax, s)'],
  ['弧轉完就死停', DIRECTOR, 'if (!(t.push || t.done) || reduced()) return v;', 'if (!t.push || reduced()) return v;'],
  ['一律用切（不滑）', DIRECTOR, 'for (const lift of [0, 5]) {', 'for (const lift of []) {'],
  ['滑不過去就馬上切（不先留著）', DIRECTOR, '(tick - cutAt < HUNT.restMs || (!t?.must && hold < HUNT.maxShotMs && !(afar() && badSince !== null)))) nextTry = tick + 500;', 'false) nextTry = tick + 500;'],
  ['自願的刀不隔 24 秒（滿 8 秒就切）', DIRECTOR, '(tick - cutAt < HUNT.restMs || (!t?.must', '((!t?.must'],
  ['已經播夠的鏡型也拿來當便橋', DIRECTOR, 'owe = key => badSince !== null || score({ key }) > 0', 'owe = () => true'],
  ['滑的路不看樹', DIRECTOR, "if (high < 0.2 || (high < 6 && !out && !stand(v.eye)) || tops(Math.round(v.eye[0]), Math.round(v.eye[1])) > high) { miss = 'wall'; return true; }", ''],
  ['滑到一半景深還開著', DIRECTOR, 'return age < go.ms ? soft(go.dof, 1 - age / 400) :', 'return age < go.ms ? go.dof :'],
  ['小視窗：主角小到看不見才開', DIRECTOR, 'see.size < HUNT.pipOpen || (d.goneMs >= HUNT.pipLateMs && !home);', 'see.size < 0.02;'],
  ['小視窗：他就在眼前、只是柱子隔著也開', DIRECTOR, 'd.goneMs = big || see.clear ? 0', 'd.goneMs = see.clear ? 0'],
  ['小視窗：一走出框馬上開', DIRECTOR, 'd.goneMs >= HUNT.pipLateMs', 'd.goneMs > 0'],
  ['小視窗：飛回到眼前也不收', DIRECTOR, '(big || (good(see) &&', '((good(see) &&'],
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
