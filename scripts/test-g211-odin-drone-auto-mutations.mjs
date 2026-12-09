// G8L-211 空拍機自動探索第 1 包：odin-drone-auto.mjs 的判斷、odin-drone.mjs 新增的接手／交還判斷逐個在記憶體內變異（不寫檔：data: URL 載入，LESSONS C8），
// 必須被規則表 scripts/lib/odin-drone-auto-rules.mjs 殺掉。一個判斷／比較／守衛一個變異（LESSONS M36）。寫法同 test-g211-odin-drone-mutations.mjs。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import * as auto from '../ops/ro-stack/dashboard/odin-drone-auto.mjs';
import { AUTO_RULES, droneAutoRules } from './lib/odin-drone-auto-rules.mjs';

const read = f => readFileSync(join(import.meta.dirname, '../ops/ro-stack/dashboard', f), 'utf8').replaceAll('\r\n', '\n');
const AUTO_SRC = read('odin-drone-auto.mjs'), DRONE_SRC = read('odin-drone.mjs');
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
async function verdict(rules, mod) {
  for (const [name, rule] of rules) { try { await rule(mod); } catch (error) { return String(name) + (error instanceof assert.AssertionError ? '' : ` (threw ${String(error?.name)})`); } }
  return null;
}

// [名稱, 原文（檔內恰一次）, 變異]
const AUTO_MUTANTS = [
  ['表：不檢查 schema', "if (t?.schema !== 'odin-drone-auto/1' || !Array.isArray(t.subjects)) return null;", 'if (!t) return null;'],
  ['可重現：構圖用 Math.random（同種子每次不一樣）', 'const up = R.next() < 0.5;', 'const up = Math.random() < 0.5;'],
  ['正面：扇形放到 180°（背面也收）', '<= Math.min(s.spread, AUTO.frontSpread)) { run ??= [t, t];', '<= 180) { run ??= [t, t];'],
  ['正面：兩段合成一段（把背面包進來）', 'else run = null;', ''],
  ['仰角：不設上限', 'export const lowBox = (s, b) => (b.pa > phMaxOf(s) ? null : { ...b, pb: Math.min(b.pb, phMaxOf(s)) });', 'export const lowBox = (s, b) => b;'],
  ['仰角：高瘦主體不用較低的上限', 'const phMaxOf = s => (s.H > 2 * s.R ? AUTO.phTall : AUTO.phMax);', 'const phMaxOf = s => AUTO.phMax;'],
  ['殼內：Bézier 內部控制點不夾回盒內', 'const w = [b.tb - b.ta, b.pb - b.pa, b.db - b.da], mid = k => p0.map((v, i) => clamp(lerp(v, p3[i], k) + R.range(-0.15, 0.15) * w[i], [b.ta, b.pa, b.da][i], [b.tb, b.pb, b.db][i]));', 'const w = [b.tb - b.ta, b.pb - b.pa, b.db - b.da], mid = k => p0.map((v, i) => lerp(v, p3[i], k) + R.range(-0.6, 0.6) * w[i]);'],
  ['轉速：不檢查', '      if (!steady(sh, cut ? null : link)) { stats.rejects++; stats.why.rate++; continue; }\n', ''],
  ['移動段：注視點整段慢慢轉（中段畫面中央沒有主體）', 'const k = trap(clamp((x * L.T) / (L.Tt ?? L.T), 0, 1)), a = shotAim(L.shot, 0);', 'const k = trap(clamp(x, 0, 1)), a = shotAim(L.shot, 0);'],
  ['移動段：轉向超過 4 秒也收', 'if (!cut && link.Tt > blankMax) {', 'if (false) {'],
  ['不重複：不擋近似重複', 'if (same.some(x => nearDup(fp, x))) {', 'if (false) {'],
  ['同一個東西：不限連拍', 'if (!stay && run(grp(s)) >= AUTO.sameMax) {', 'if (false) {'],
  ['正俯視：高塔也給', "(t === 'TOP' && s.top && s.spread >= 180 && s.H < 1.5 * s.R)", "(t === 'TOP' && s.top && s.spread >= 180)"],
  ['退路：往上升不查', 'for (let k = 1; k <= 12 && okAt(e[0], e[1], e[2] + k); k++) h = e[2] + k;', 'h = e[2] + 12;'],
  ['閒置門檻：不循環', 'return AUTO.idleChoices[(i + 1) % AUTO.idleChoices.length];', 'return AUTO.idleChoices[Math.min(i + 1, AUTO.idleChoices.length - 1)];'],
  ['前饋：方向反了', 'return Math.sign(v) * Math.min(15,', 'return -Math.sign(v) * Math.min(15,'],
  ['前饋：沒有', 'const off = cur.t1 - cur.t0 > 2 * h ?', 'const off = false ?'],
  // 不列「接手後 10 秒內也能切」（force 輪的 cutGapMin）：接手後第一次排下一鏡已在 10 秒後（第一段連接＋鏡頭的一半），真實表上碰不到，規則表殺不到；保留守衛當保險，A14 仍檢查結果
];
const DRONE_MUTANTS = [
  ['沒給自動模組也接手（呼叫端沒傳就炸／就接）', 'if (w && auto && !pilot && table && idleSec > 0', 'if (w && !pilot && table && idleSec > 0'],
  ['閒置不用滿門檻', 'tick - lastInput >= idleSec * 1000) takeOver(w, tick);', 'tick - lastInput >= 0) takeOver(w, tick);'],
  ['輸入不交還', 'function touch() { lastInput = last; handBack(); }', 'function touch() { lastInput = last; }'],
  ['輸入不重新計時', 'function touch() { lastInput = last; handBack(); }', 'function touch() { handBack(); }'],
  ['門檻 0 不交還', "idle(sec) { idleSec = Math.max(0, Number(sec) || 0); lastInput = last; if (!idleSec) handBack(); },", 'idle(sec) { idleSec = Math.max(0, Number(sec) || 0); lastInput = last; },'],
];

const DRONE_RULES_FOR = droneAutoRules(auto);
const baseAuto = await import(url(AUTO_SRC)), baseDrone = await import(url(DRONE_SRC));
void test('未變異：規則表全過（否則下面的「被殺」沒有意義）', async () => {
  assert.equal(await verdict(AUTO_RULES, baseAuto), null);
  assert.equal(await verdict(DRONE_RULES_FOR, baseDrone), null);
});
for (const [name, from, to] of AUTO_MUTANTS) void test(`mutant killed: 自動探索：${name}`, { timeout: 120000 }, async () => {
  assert.equal(AUTO_SRC.split(from).length, 2, `anchor must be in odin-drone-auto.mjs exactly once: ${from}`);
  assert.ok(await verdict(AUTO_RULES, await import(url(AUTO_SRC.replace(from, () => to)))), `SURVIVED: ${name}`);
});
for (const [name, from, to] of DRONE_MUTANTS) void test(`mutant killed: 空拍機接手：${name}`, { timeout: 120000 }, async () => {
  assert.equal(DRONE_SRC.split(from).length, 2, `anchor must be in odin-drone.mjs exactly once: ${from}`);
  assert.ok(await verdict(DRONE_RULES_FOR, await import(url(DRONE_SRC.replace(from, () => to)))), `SURVIVED: ${name}`);
});
