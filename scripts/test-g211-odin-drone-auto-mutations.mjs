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
  ['轉速：不檢查', 'if (!Ts.some(T => { sh.T = T; return steady(sh, link); })) {', 'if (!Ts.some(T => { sh.T = T; return true; })) {'],
  ['移動段：注視點整段慢慢轉（中段畫面中央沒有主體）', 'const k = trap(clamp((x * L.T) / (L.Tt ?? L.T), 0, 1)), a = shotAim(L.shot, 0), e = linkEye(L, x)', 'const k = trap(clamp(x, 0, 1)), a = shotAim(L.shot, 0), e = linkEye(L, x)'],
  // ---- r5 新判斷點（LESSONS M36：每個判斷／比較一個）
  ['r5 同一組：可以連拍 2 鏡', 'sameMax: 1,', 'sameMax: 2,'],
  ['r5 停留：不照 dwell 調這一鏡長度', 'Ts = [clamp(dwell - lt, AUTO.shotT[0], AUTO.shotT[1]), Math.min(T0, AUTO.dwell[1] - lt)].filter(x => x >= AUTO.shotT[0]);', 'Ts = [T0];'],
  ['r5 停留：轉太快時改用原長度但不設總長上限', 'Math.min(T0, AUTO.dwell[1] - lt)].filter', 'T0].filter'],
  ['r5 開場那一鏡不延長到 10 秒', 'pick.sh.T = Math.max(pick.sh.T, AUTO.cutGapMin - (pick.link?.T ?? 0));', ''],
  ['r5 結尾仰角：盒內任意（不夾 30～40°）', 'return lo <= hi ? R.range(lo, hi) : clamp(35, b.pa, b.pb);', 'return R.range(b.pa, b.pb);'],
  ['r5 結尾仰角高於 40° 不改下三分', "if (p3[1] > AUTO.endPh[1]) fr = { third: '下三分'", "if (false) fr = { third: '下三分'"],
  ['r5 結尾仰角低於 30° 不改上三分', "else if (p3[1] < AUTO.endPh[0]) fr = { third: '上三分'", "else if (false) fr = { third: '上三分'"],
  ['r5 盒子最低仰角 > 45° 也用', 'c && c.pa <= 45 && c.pb >= 25 && frontRange(s, c)', 'c && c.pb >= 25 && frontRange(s, c)'],
  ['r5 盒子最高仰角 < 25° 也用', 'c && c.pa <= 45 && c.pb >= 25 && frontRange(s, c)', 'c && c.pa <= 45 && frontRange(s, c)'],
  ['r5 構圖偏移回到 5～7°', 'frameOff: [3, 5]', 'frameOff: [5, 7]'],
  ['r5 正俯視不限次數', "(t === 'TOP' && !tops.slice(-AUTO.topEvery).includes(true) && s.top", "(t === 'TOP' && s.top"],
  ['r5 開場不避開記住的', "const fresh = groups.filter(g => !avoid.includes(`${table.map}:${g.split('|')[0]}`))", 'const fresh = groups.filter(g => true)'],
  ['r5 開場不限重要度', 'subs.filter(s => s.tier >= 2 && shootable(s))', 'subs.filter(s => shootable(s))'],
  ['r5 沒有開場（照一般規則＝離接手點最近的）', 'segs = drain(opener({ ...from, aim }, t)) ?? drain(plan({ ...from, aim }, t));', 'segs = drain(plan({ ...from, aim }, t));'],
  ['r5 開場記憶：不濾非字串', ".filter(x => typeof x === 'string').slice(-AUTO.openKeep); } catch", ".slice(-AUTO.openKeep); } catch"],
  ['r5 開場記憶：壞值不當沒有（丟出去）', '} catch { return []; } } // 不是陣列', '} finally { /* */ } } // 不是陣列'],
  ['r5 開場記憶：不限 3 個', 'JSON.stringify([...readOpen(storage), name].slice(-AUTO.openKeep))', 'JSON.stringify([...readOpen(storage), name])'],
  ['r5 開場記憶：空名也記', 'export function noteOpen(storage, name) { if (!name) return;', 'export function noteOpen(storage, name) {'],
  ['r5 移動段注視：回到盯著上一個主體的一點（飛離時視角被帶著轉）', 'const d = unit([0, 1, 2].map(i => lerp(d0[i], d1[i], k))), r = Math.hypot(a[0] - e[0], a[1] - e[1], a[2] - e[2]);\n  return [0, 1, 2].map(i => e[i] + d[i] * r);', 'return [0, 1, 2].map(i => lerp(L.aim0[i], a[i], k));'],
  ['r5 一輪全沒過的主體，後面幾輪照抽', 'for (const s of list) if (!out.some(c => c.sh.s === s)) dud.add(s.i);', ''],
  ['r5 加權遊走不排除剛拍過的那一組', 'if (!shootable(s) || dud.has(s.i) || run(grp(s)) >= AUTO.sameMax) return 0;', 'if (!shootable(s) || dud.has(s.i)) return 0;'],
  ['r5 要切了仍偏好附近、眼前的主體', '(cutting ? 1 : Math.exp(-d / 90)', '(false ? 1 : Math.exp(-d / 90)'],
  ['r5 切的那兩輪只抽 3 個主體', 'pickSubjects(from, force ? 8 : 3, near, force)', 'pickSubjects(from, 3, near, force)'],
  ['r5 排鏡不分幀（一幀排完）', '      yield; //', '      //'],
  ['r5 每幀不限候選數', 'for (let k = 1; k < AUTO.step && !r.done; k++) r = job.next();', 'while (!r.done) r = job.next();'],
  ['r5 播到一半還沒排完也不一次排完', 'if (!r.done && t >= (last.t0 + last.t1) / 2) {', 'if (false) {'],
  ['r5 排好下一鏡還繼續往後排', "segs.filter(x => x.kind === 'shot').length === 1) {", 'true) {'],
  ['不重複：不擋近似重複', 'if (same.some(x => nearDup(fp, x))) {', 'if (false) {'],
  ['正俯視：高塔也給', "s.top && s.spread >= 180 && s.H < 1.5 * s.R) || (t === 'TIL'", "s.top && s.spread >= 180) || (t === 'TIL'"],
  ['退路：往上升不查', 'for (let k = 1; k <= 12 && okAt(e[0], e[1], e[2] + k); k++) h = e[2] + k;', 'h = e[2] + 12;'],
  ['閒置門檻：不循環', 'return AUTO.idleChoices[(i + 1) % AUTO.idleChoices.length];', 'return AUTO.idleChoices[Math.min(i + 1, AUTO.idleChoices.length - 1)];'],
  ['前饋：方向反了', 'return Math.sign(v) * Math.min(15,', 'return -Math.sign(v) * Math.min(15,'],
  ['前饋：沒有', 'const off = cur.t1 - cur.t0 > 2 * h ?', 'const off = false ?'],
  ['r5 結尾實際俯角（含不露白下限）不查', '      if (!endOk(sh)) { stats.rejects++; stats.why.floor++; continue; }\n', ''],
  ['r5 結尾實際俯角上限 45 → 50', 'endMax: 45,', 'endMax: 50,'],
  ['r5 最近 5 鏡拍過的那一組不降分', '(lastSubj.slice(-AUTO.fresh).some(i => grp(subs[i]) === grp(s)) ? 0.03 : 1) *', ''],
  ['r5 轉速檢查只比 0.25 秒格點（漏掉格點之間的峰值）', '    if (link) for (let t = 0; t <= link.T + 1e-9; t += 0.125) { const x = t / link.T; look.push(lookAt(linkEye(link, x), linkAim(link, x))); }\n    for (let t = 0; t <= sh.T + 1e-9; t += 0.125) { const x = easeOut(Math.min(1, t / sh.T), sh.T); look.push(lookAt(shotEye(sh, x), shotAim(sh, x))); }\n    const nl = link ? Math.floor(link.T / 0.125) + 1 : 0;\n    for (let i = 2; i < look.length; i++) { const k = i < nl ? 1.6 : 1; if (angDiff(look[i].yaw, look[i - 2].yaw) > AUTO.yawRate * 0.25 * k || Math.abs(look[i].pitch - look[i - 2].pitch) > AUTO.pitchRate * 0.25 * k) return false; }', '    if (link) for (let t = 0; t <= link.T + 1e-9; t += 0.25) { const x = t / link.T; look.push(lookAt(linkEye(link, x), linkAim(link, x))); }\n    for (let t = 0; t <= sh.T + 1e-9; t += 0.25) { const x = easeOut(Math.min(1, t / sh.T), sh.T); look.push(lookAt(shotEye(sh, x), shotAim(sh, x))); }\n    const nl = link ? Math.floor(link.T / 0.25) + 1 : 0;\n    for (let i = 1; i < look.length; i++) { const k = i < nl ? 1.6 : 1; if (angDiff(look[i].yaw, look[i - 1].yaw) > AUTO.yawRate * 0.25 * k || Math.abs(look[i].pitch - look[i - 1].pitch) > AUTO.pitchRate * 0.25 * k) return false; }'],
  ['r5 轉向超過 4 秒也不改切', 'if (!cut && link.Tt > blankMax && cutOk) cut = true;', 'if (false) cut = true;'],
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
