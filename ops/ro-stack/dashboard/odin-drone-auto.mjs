// G8L-211 空拍機自動探索第 1 包（g211-drone-auto PLAN r3 §4～§6；使用者 12/10：要通用、每次去都不一樣、主體要有意義、要拍正面、不在無意義的東西上停）。
// 純計算，node 可直接測，不 import vendor。手機只做：讀烘焙表（主體＋正面＋安全觀看殼＋高度柱場，scripts/bake-odin-drone-auto.mjs）、
// 照「拍過降分＋隨機種子」挑下一個主體、在殼內隨機抽參數生成一鏡、每幀取樣給手動空拍機（odin-drone.mjs createDrone 的雲台與碰撞照用）。
// 不打射線、不分析地圖；殼烘焙時已驗過不撞、看得到、不對牆、不露白（Lino & Christie 2015 區間交集；Bézier 控制點都在盒內＝整條在盒內）。
// 原廠對照：roBrowser／Legacy 沒有閒置鏡頭、沒有自動運鏡（Renderer/Camera.js 只繞人物）；閒置判定照 rAthena：一個時間戳＋哪些輸入算數
//   （src/map/clif.cpp sd->idletime、conf/battle/player.conf idletime_option），門檻秒數（PLAN §6）。
// 常數照 g211-drone-cine GUIDE §3（自動偏航上限 10°/s、目標 5°/s、俯仰 8°/s）、§5（運鏡目錄）、§6（每鏡 6～12 秒、連續兩鏡景別交錯）。

export const AUTO = Object.freeze({
  idleChoices: [10, 30, 60, 0], idleDefault: 30, // 閒置幾秒接手（0＝關）；PLAN §6.2 預設 30 秒
  idleKey: 'ghost-island.drone-auto-idle.v1', // 本機偏好（localStorage），不送伺服器
  yawRate: 10, yawAccel: 20, pitchRate: 8, pitchAccel: 16, yawCruise: 5, // GUIDE §3：自動偏航上限 10°/s（目標 5°/s）、俯仰 8°/s、角加速度 2×上限
  look: 0.6, // 自動時雲台平滑時間（秒，同手動放開後的 lookTau）
  recent: 12, recentSubjects: 20, fresh: 5, seen: 150, // seen：最近 150 鏡（約 30 分鐘）的軌跡，擋近似重複
   cands: 18, tau: 0.6, tryMax: 400, step: 3, // 最近 12 鏡算新穎度；最近 20 鏡算「拍過降分」；每鏡 18 個候選（r4：轉速／轉向限制剔掉不少，12 個常不夠）；新穎度門檻（PLAN §5.2）
  cutGap: 12, cutGapMin: 10, sameMax: 1, // 兩次切至少隔 12 秒（前三輪；附近真的接不上時第四輪照切）、接手後 10 秒內不切（開場除外）；同一主體只拍 1 鏡就換（r5 中控：單一主體 8～12 秒含進出，r4 連拍 2 鏡約 18 秒太久）
  dwell: [9, 12], shotT: [5.5, 10], // r5：每個主體（連接段＝飛向它、一路看著它＋這一鏡）總長在 9～12 秒抽；這一鏡本身 5.5～10 秒（切過來的沒有連接段＝整段都是這一鏡）
  endPh: [30, 40], frameOff: [3, 5], endMax: 45, // r5：結尾仰角 30～40°＋構圖偏移 ±3～5°＝鏡頭俯角 25～45°；實際俯角（含不露白下限）> 45° 的候選不收（中控：結尾停點看得到正面且俯角 25～45°）
  topEvery: 8, // 正俯視：最近 8 鏡有過就不再用（r5：俯角 > 70° 的時間 ≤ 15%；一鏡最長 10 秒 ÷ 8 鏡約 80 秒 ≈ 12%）
  openKey: 'ghost-island.drone-auto-open.v1', openKeep: 3, // 本機記住最近 3 次的開場主體（城名:主體），下次開場避開（r5：每次都從噴水池開場）
   transitMax: 6.5, turnMax: 40, // 連接段轉向 ≤ 40°（超過能切就切，不能切就大幅降分） // 兩次切至少隔 30 秒；連接段超過 12 秒就改切（PLAN §5.4；GUIDE §6.2 > 14 秒切）
  blankMax: 4, // 主體之間的移動段：畫面中心沒有主體的時間 ≤ 4 秒（r4 使用者：不在無意義的東西上停留）
  phMax: 55, phTall: 45, // 鏡頭仰角上限（一般／高瘦主體），見 makeShot
  frontSpread: 60, // 結尾停點在正面 ±60°（r4）
  tierWeight: [0, 1, 2.2, 4], // 重要度 1／2／3 的出現權重
  // 運鏡（GUIDE §5 代號）：時間佔比權重（一般空拍為主）；FLY／LOW／TRK／穿越拱門需要管道（PLAN §3.4），第 1 包沒做
  tpl: { ORB: 24, SPI: 14, PSH: 14, PED: 14, DRN: 10, TOP: 5 }, // TIL 仰起揭幕：俯仰上限 8°/s 下從正俯視仰到主體要 9 秒以上、前 5 秒畫面中心沒有主體（r4 規則 3），第 1 包不用
  log: 50, // 每鏡記錄環形上限（留最新）
});
const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, u) => a + (b - a) * u;
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const smooth = u => u * u * u * (u * (u * 6 - 15) + 10); // smootherstep（GUIDE §3：每鏡起訖 5 次曲線）

// ---- 種子亂數（mulberry32）：同種子可重現（測試、回報問題），每次接手換種子（crypto）
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, range: (lo, hi) => lo + (hi - lo) * next(), pick: arr => arr[Math.floor(next() * arr.length)], sign: () => (next() < 0.5 ? -1 : 1) };
}
export function newSeed() { try { return globalThis.crypto.getRandomValues(new Uint32Array(1))[0]; } catch { return (Math.random() * 4294967296) >>> 0; } }
export function readIdle(storage) { try { const v = Number(storage?.getItem(AUTO.idleKey)); return AUTO.idleChoices.includes(v) && storage.getItem(AUTO.idleKey) !== null ? v : AUTO.idleDefault; } catch { return AUTO.idleDefault; } }
export function nextIdle(v) { const i = AUTO.idleChoices.indexOf(v); return AUTO.idleChoices[(i + 1) % AUTO.idleChoices.length]; }
// 最近幾次的開場主體（本機偏好，不送伺服器；壞值當沒有）
export function readOpen(storage) { try { return JSON.parse(storage?.getItem(AUTO.openKey) ?? '[]').filter(x => typeof x === 'string').slice(-AUTO.openKeep); } catch { return []; } } // 不是陣列（沒有 filter）也落到 catch
export function noteOpen(storage, name) { if (!name) return; try { storage?.setItem(AUTO.openKey, JSON.stringify([...readOpen(storage), name].slice(-AUTO.openKeep))); } catch { /* 存不了（隱私模式）就不記 */ } }
export const idleText = v => (v > 0 ? `自動探索：${v} 秒` : '自動探索：關');

// ---- 表（scripts/lib/odin-drone-auto-bake.mjs encodeTable）
export const TABLE_ROOT = '/ro/client/drone-bake/';
export const tableUrl = entry => `${TABLE_ROOT}${entry.file}?v=${String(entry.sha256).slice(0, 12)}`; // 同 gfx-bake 的 ?v= 寫法（odin-gfx-glsl.mjs bakeImageUrl）
const b64 = s => { const bin = globalThis.atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i); return u; };
export function decodeTable(t) {
  if (t?.schema !== 'odin-drone-auto/1' || !Array.isArray(t.subjects)) return null;
  const subjects = t.subjects.map(([kind, label, tier, x, y, z, R, H, front, spread, g], i) => ({ i, kind, label, tier, x, y, z, R, H, front, spread, g, boxes: [], top: null }));
  for (const [si, ta, tb, pa, pb, da, db, q] of t.shells ?? []) if (subjects[si] && tb > ta && pb >= pa && db > da) subjects[si].boxes.push({ ta, tb, pa, pb, da, db, q });
  for (const [si, a, b] of t.tops ?? []) if (subjects[si] && b > a) subjects[si].top = [a, b];
  const c = t.col;
  return { map: t.map, subjects: subjects.filter(s => s.boxes.length || s.top), safeY: t.safeY, col: c ? { ...c, data: b64(c.data) } : null };
}
// 高度柱場：這塊（8×8 格）裡任何位置只要 y ≥ 它就不撞（保守），O(1)
export function colY(col, x, y) {
  if (!col) return Infinity;
  const i = clamp(Math.floor(x / col.cell), 0, col.w - 1), j = clamp(Math.floor(y / col.cell), 0, col.h - 1);
  return col.base + col.data[j * col.w + i] / 2;
}

// ---- 幾何（Legacy 寫法：pitch 180 平視、>180 俯看；yaw 同 odin-drone forward）
export function lookAt(e, t) {
  const dx = t[0] - e[0], dy = t[1] - e[1], dz = t[2] - e[2];
  return { yaw: Math.atan2(-dx, dy) / DEG, pitch: 180 + Math.atan2(-dz, Math.hypot(dx, dy)) / DEG };
}
// 環面座標（主體錨點為中心：θ＝眼睛在主體的哪個方位（北 0、東 90）、φ＝仰角、d＝水平距離）→ 眼睛位置
export const torus = (s, th, ph, d) => [s.x + Math.sin(th * DEG) * d, s.y + Math.cos(th * DEG) * d, s.z + Math.tan(ph * DEG) * d];
const bez = (p, u) => { const v = 1 - u; return p[0] * v * v * v + 3 * p[1] * v * v * u + 3 * p[2] * v * u * u + p[3] * u * u * u; };
// 一鏡的時間曲線：前段等速、最後 ease 秒線性減速到 0（停在構圖上：USER-QUOTES 12/09 硬規則 4）；起點速度不為 0，好讓連接段以同速度接進來（不停頓）
export function easeOut(x, T, ease = 1.5) {
  const x0 = clamp(1 - ease / Math.max(T, 1e-3), 0.3, 1), c = 1 / (1 - (1 - x0) / 2);
  if (x <= x0) return c * x;
  const r = x - x0; return c * x0 + c * r - (c * r * r) / (2 * (1 - x0));
}
export const easeOutD = (x, T, ease = 1.5) => { const x0 = clamp(1 - ease / Math.max(T, 1e-3), 0.3, 1), c = 1 / (1 - (1 - x0) / 2); return x <= x0 ? c : c * (1 - (x - x0) / (1 - x0)); };

// ---- 一鏡（樣板 × 盒子 × 隨機參數）
// spec：{ tpl, s（主體）, T（秒）, ctl：[θ[4], φ[4], d[4]]（三次 Bézier 控制點，全在同一個盒子裡＝整條在盒內）, off：[偏航, 俯仰] 構圖偏移, third, dir }
// TOP／TIL 另用 top：{ e:[x,y,h], yaw0, yaw1 }
export function shotEye(spec, u) {
  if (spec.top) return spec.top.e;
  const [T, P, D] = spec.ctl; return torus(spec.s, bez(T, u), bez(P, u), bez(D, u));
}
export function shotAim(spec, u) {
  const s = spec.s;
  if (spec.tpl === 'TOP') { const y = lerp(spec.top.yaw0, spec.top.yaw1, u) * DEG, e = spec.top.e; return [e[0] - Math.sin(y) * 0.3, e[1] + Math.cos(y) * 0.3, e[2] - 60]; } // 正下方（俯 89.7°）、偏航慢轉
  if (spec.tpl === 'TIL') { const e = spec.top.e, k = smooth(clamp(u / 0.85, 0, 1)), below = [e[0] + (s.x - e[0]) * 0.02, e[1] + (s.y - e[1]) * 0.02, e[2] - 60]; return [lerp(below[0], s.x, k), lerp(below[1], s.y, k), lerp(below[2], s.z, k)]; }
  return [s.x, s.y, s.z];
}
// 眼睛速度（每秒，世界座標）：u 對時間的導數 × 路徑對 u 的導數
function shotVel(spec, x) {
  if (spec.top) return [0, 0, 0];
  const du = easeOutD(x, spec.T) / spec.T, u = easeOut(x, spec.T), h = 1e-3, a = shotEye(spec, Math.max(0, u - h)), b = shotEye(spec, Math.min(1, u + h)), k = du / (Math.min(1, u + h) - Math.max(0, u - h));
  return [0, 1, 2].map(i => (b[i] - a[i]) * k);
}
const inBox = (b, th, ph, d) => [clamp(th, b.ta, b.tb), clamp(ph, b.pa, b.pb), clamp(d, b.da, b.db)];
// 正面扇形和盒子的交集（θ 區間）；沒有交集回 null
function frontRange(s, b) {
  if (s.spread >= 180) return [b.ta, b.tb];
  // 盒子跨過背面時正面會斷成兩段（例：盒 30～330、正面 0 → 30～60 和 300～330），只取最長的一段連續區間，不能把中間的背面包進來
  let best = null, run = null;
  for (let t = b.ta; t <= b.tb + 1e-9; t += 1) {
    if (angDiff(t, s.front) <= Math.min(s.spread, AUTO.frontSpread)) { run ??= [t, t]; run[1] = t; if (!best || run[1] - run[0] > best[1] - best[0]) best = run.slice(); } else run = null;
  }
  return best;
}
// 環繞弧：結尾固定在 end，起點往 dir 反方向掃 sweep；盒子那邊放不下就換方向，再放不下就縮到盒邊（結尾不動）
function arcTo(b, end, sweep, dir) {
  for (const k of [dir, -dir]) { const t0 = end - k * sweep; if (t0 >= b.ta && t0 <= b.tb) return [t0, end]; }
  const room = Math.max(end - b.ta, b.tb - end), k = end - b.ta >= b.tb - end ? 1 : -1;
  return [end - k * Math.min(sweep, room), end];
}
// 三次 Bézier：兩端點＋兩個內部點（端點連線的 1/3、2/3 處，各軸在盒內隨機偏移 ≤ 15% 盒寬），全部夾在盒內
function curve(R, b, p0, p3) {
  const w = [b.tb - b.ta, b.pb - b.pa, b.db - b.da], mid = k => p0.map((v, i) => clamp(lerp(v, p3[i], k) + R.range(-0.15, 0.15) * w[i], [b.ta, b.pa, b.da][i], [b.tb, b.pb, b.db][i]));
  const p1 = mid(1 / 3), p2 = mid(2 / 3);
  return [0, 1, 2].map(i => [p0[i], p1[i], p2[i], p3[i]]);
}
// 構圖：錨點放上三分或下三分（直式畫面 GUIDE §4：y ∈ {1/3, 2/3}，x ∈ [0.4, 0.6]）＝俯仰偏移 ±5～7°、偏航偏移 ±2°
function framing(R) { const up = R.next() < 0.5; return { third: up ? '上三分' : '下三分', off: [R.range(-2, 2), (up ? 1 : -1) * R.range(...AUTO.frameOff)] }; }
// 結尾仰角（r5）：盒子和 30～40° 有交集就在交集裡抽；沒有（只剩高處或低處安全）就取盒子裡最接近 35° 的一端，構圖再往回拉（makeShot）
function endPh(R, b) { const lo = Math.max(b.pa, AUTO.endPh[0]), hi = Math.min(b.pb, AUTO.endPh[1]); return lo <= hi ? R.range(lo, hi) : clamp(35, b.pa, b.pb); }
const TPL_NAME = { ORB: '環繞', SPI: '螺旋接近', PSH: '推進', PED: '爬升揭幕', DRN: '拉遠', TIL: '仰起揭幕', TOP: '正俯視' };
const phMaxOf = s => (s.H > 2 * s.R ? AUTO.phTall : AUTO.phMax);
export const lowBox = (s, b) => (b.pa > phMaxOf(s) ? null : { ...b, pb: Math.min(b.pb, phMaxOf(s)) });
// 這個盒子拍得了嗎：切掉太陡的部分後還有正面（候選只從這些盒子抽，免得抽到注定失敗的）
// r5：盒子最低仰角 > 45° 或最高 < 25° 的不用（結尾俯角要 25～45°；構圖偏移 3～5° 往回拉）
export const usableBox = (s, b) => { const c = lowBox(s, b); return Boolean(c && c.pa <= 45 && c.pb >= 25 && frontRange(s, c)); };
export function makeShot(R, s, tpl, b) {
  let fr = framing(R);
  if (tpl === 'TOP' || tpl === 'TIL') {
    if (!s.top) return null;
    if (tpl === 'TOP') { const h = R.range(s.top[0], s.top[1]), y0 = R.range(0, 360), dir = R.sign(), sweep = R.range(15, 30), T = R.range(6, 8); return { tpl, s, T, top: { e: [s.x, s.y, h], yaw0: y0, yaw1: y0 + dir * sweep }, off: [0, 0], third: '正中', dir, th0: y0, th1: y0 + dir * sweep, ph: 89, d: 0 }; }
    // TIL：眼睛在主體正面的高處（盒子裡 φ 最高的那層），先正俯視、再仰起看主體
    const box = (s.boxes.filter(x => x.pb >= 44 && frontRange(s, x)).sort((a, c) => c.pb - a.pb))[0];
    if (!box) return null;
    const fr2 = frontRange(s, box), th = R.range(fr2[0], fr2[1]), ph = R.range(Math.max(box.pa, box.pb - 6), box.pb), d = R.range(box.da, box.db), T = R.range(6, 8.5);
    return { tpl, s, T, top: { e: torus(s, th, ph, d) }, off: [fr.off[0], Math.abs(fr.off[1])], third: '上三分', dir: 1, th0: th, th1: th, ph, d };
  }
  // 仰角上限：一般 55°、高瘦主體（高 > 2 倍半徑，例：鐘樓）45°；太陡只看得到屋頂、看不到正面（r4 樣片：100 格高往下看鐘樓只剩一個藍屋頂）。
  // 在原盒子裡切出低段，Bézier 控制點都在小盒子裡＝仍在原盒子裡（凸包）
  b = lowBox(s, b);
  if (!b) return null;
  const fr2 = frontRange(s, b);
  if (!fr2) return null;
  const tw = b.tb - b.ta, pw = b.pb - b.pa, dr = b.db / b.da, dir = R.sign();
  const end = R.range(fr2[0], fr2[1]); // 結尾停點：正面 ±60°（r4）
  let p0, p3, T;
  if (tpl === 'ORB') { // 環繞：掃 25～70°、角速度 4～6°/s（GUIDE §5 ORB），結尾剛好停在正面範圍裡
    if (tw < 25) return null;
    const sweep = R.range(25, Math.min(70, tw)), [t0, t1] = arcTo(b, end, sweep, dir), d = R.range(b.da, b.db);
    const pe = endPh(R, b); p0 = [t0, clamp(pe + R.range(-6, 6), b.pa, b.pb), d]; p3 = inBox(b, t1, pe, d * R.range(0.9, 1.1)); T = clamp(Math.abs(t1 - t0) / R.range(4, 6), 6, 10);
  } else if (tpl === 'SPI') { // 螺旋接近：掃 40～90°、半徑由遠到近
    if (tw < 40 || dr < 1.5) return null;
    const [t0, t1] = arcTo(b, end, R.range(40, Math.min(90, tw)), dir);
    const pe = endPh(R, b); p0 = [t0, R.range(Math.max(pe, lerp(b.pa, b.pb, 0.4)), Math.max(pe, b.pb)), R.range(lerp(b.da, b.db, 0.7), b.db)]; p3 = [t1, pe, R.range(b.da, lerp(b.da, b.db, 0.35))]; T = R.range(8, 10);
  } else if (tpl === 'PSH') { // 推進：方位幾乎不變、距離由遠到近
    if (dr < 1.4) return null;
    const t0 = clamp(end + R.range(-8, 8), b.ta, b.tb), pe = endPh(R, b);
    p0 = [t0, clamp(pe + R.range(-4, 4), b.pa, b.pb), R.range(lerp(b.da, b.db, 0.75), b.db)]; p3 = [end, pe, R.range(b.da, lerp(b.da, b.db, 0.3))]; T = R.range(6, 9);
  } else if (tpl === 'DRN') { // 拉遠：由近到遠、仰角加大
    if (dr < 1.4 || pw < 6) return null;
    const t0 = clamp(end - dir * R.range(0, 20), b.ta, b.tb), pe = endPh(R, b); // 拉遠：由近到遠、仰角由低到結尾仰角（r5：結尾不超過 40°）
    if (pe - b.pa < 6) return null;
    p0 = [t0, R.range(b.pa, pe - 6), R.range(b.da, lerp(b.da, b.db, 0.3))]; p3 = [end, pe, R.range(lerp(b.da, b.db, 0.7), b.db)]; T = R.range(7, 10);
  } else if (tpl === 'PED') { // 爬升揭幕：距離不變、由低到高
    const pe = endPh(R, b); // 爬升揭幕：由低爬到結尾仰角（r5：結尾 30～40°）
    if (pe - b.pa < 10) return null;
    const d = R.range(b.da, b.db), t0 = clamp(end - dir * R.range(0, 15), b.ta, b.tb);
    p0 = [t0, R.range(b.pa, pe - 10), d]; p3 = [end, pe, clamp(d * R.range(0.95, 1.05), b.da, b.db)]; T = R.range(7, 10);
  } else return null;
  if (p3[1] > AUTO.endPh[1]) fr = { third: '下三分', off: [fr.off[0], -Math.abs(fr.off[1])] }; // 結尾仰角高於 40°（只剩高處安全）：主體放下三分＝鏡頭往上抬 3～5°
  else if (p3[1] < AUTO.endPh[0]) fr = { third: '上三分', off: [fr.off[0], Math.abs(fr.off[1])] }; // 低於 30°（只剩低處安全）：主體放上三分＝鏡頭往下壓 3～5°
  return { tpl, s, T, ctl: curve(R, b, p0, p3), off: fr.off, third: fr.third, dir, th0: p0[0], th1: p3[0], ph: (p0[1] + p3[1]) / 2, d: Math.sqrt(p0[2] * p3[2]), box: b };
}
// 每鏡描述向量（PLAN §5.2）與兩鏡距離
export const describe = sh => ({ s: sh.s.i, tpl: sh.tpl, th0: sh.th0, th1: sh.th1, ph: sh.ph, ld: Math.log(Math.max(1, sh.d)), dir: sh.dir, third: sh.third });
export function distance(v, w) {
  return 1.0 * (v.s !== w.s) + 0.5 * (v.tpl !== w.tpl) + 0.5 * Math.min(1, angDiff(v.th0, w.th0) / 90) + 0.5 * Math.min(1, angDiff(v.th1, w.th1) / 90)
    + 0.5 * Math.min(1, Math.abs(v.ph - w.ph) / 20) + 0.3 * Math.min(1, Math.abs(v.ld - w.ld) / Math.log(1.5)) + 0.2 * (v.dir !== w.dir) + 0.1 * (v.third !== w.third);
}
export function novelty(v, recent) {
  if (!recent.length) return 3;
  const ds = recent.map(w => distance(v, w)).sort((a, b) => a - b), k = Math.min(3, ds.length);
  return ds.slice(0, k).reduce((a, b) => a + b, 0) / k;
}
// 近似重複（PLAN §5.6，r3 量法）：同主體、同樣板，且兩條眼睛軌跡（每鏡 16 點）的離散 Fréchet ≤ max(4, 0.15×平均距離)
export function frechet(a, b) {
  const n = a.length, m = b.length, ca = new Float64Array(n * m), d = (i, j) => Math.hypot(a[i][0] - b[j][0], a[i][1] - b[j][1], a[i][2] - b[j][2]);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const c = d(i, j);
    ca[i * m + j] = i === 0 && j === 0 ? c : i === 0 ? Math.max(ca[j - 1], c) : j === 0 ? Math.max(ca[(i - 1) * m], c) : Math.max(Math.min(ca[(i - 1) * m + j], ca[(i - 1) * m + j - 1], ca[i * m + j - 1]), c);
  }
  return ca[n * m - 1];
}
export const shotPath = sh => Array.from({ length: 16 }, (_, k) => shotEye(sh, k / 15));
export const nearDup = (a, b) => a.si === b.si && a.tpl === b.tpl && frechet(a.path, b.path) <= Math.max(4, (0.15 * (a.d + b.d)) / 2);
const band = sh => { const h = sh.top ? 99 : shotEye(sh, 1)[2] - sh.s.g; return [h > 30 ? 2 : h > 8 ? 1 : 0, sh.d > 70 ? 2 : sh.d > 30 ? 1 : 0, sh.ph > 50 ? 2 : sh.ph > 30 ? 1 : 0]; };

// ---- 連接段（PLAN §5.4）：上一鏡結尾 → 這一鏡起點，三次 Hermite（起點速度＝目前速度、終點速度＝這一鏡起點速度＝不停頓）；
// 中間被擋（高度柱場）就把高度往上拱；注視點照梯形剖面由上一個主體轉到這一個（候選優先挑轉向小的；轉向大的能切就切）。
export function makeLink(from, shot, col, ok) {
  const p0 = from.eye, v0 = from.vel ?? [0, 0, 0], p1 = shotEye(shot, 0), v1 = shotVel(shot, 0);
  const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
  const yaw0 = from.yaw, yaw1 = lookAt(p1, shotAim(shot, 0)).yaw + shot.off[0], turn = angDiff(yaw0, yaw1);
  // 速度上限：畫面流速 ≤ 0.25 rad/s（GUIDE §3 FLOW_MAX）× 連接段中點到這個主體的斜距；Hermite 峰值約 1.5 倍平均。r4 規則 3：主體之間的移動用上限、越短越好
  const mid = [0, 1, 2].map(i => (p0[i] + p1[i]) / 2), vCap = clamp(0.5 * Math.hypot(mid[0] - shot.s.x, mid[1] - shot.s.y, mid[2] - shot.s.z), 4, 40); // r5：0.25→0.5 rad/s、上限 24→40 格/s（主體之間要短，含進出 ≤ 12 秒；r4 的 0.25 連接段中位 11 秒）
  // 轉向：一開始就照梯形速度剖面（峰值＝平均 × 1/(1−0.15)，不超過雲台自動上限 10°/s、8°/s）把注視點轉到新主體，花 Tt 秒；
  // 之後一路看著目的地飛過去（主體在畫面中央）。畫面中央沒有主體的時間 ≈ Tt（r4 規則 3：≤ 4 秒）
  const dPitch = Math.abs(from.pitch - lookAt(p1, shotAim(shot, 0)).pitch), peak = 1 / (1 - LINK_RAMP);
  const Tt = Math.max(1, (turn * peak) / AUTO.yawRate, (dPitch * peak) / AUTO.pitchRate);
  const T = Math.max(2.5, (dist / vCap) * 1.3, Tt + 1.5);
  // 拱高：直線每 4 格查一次高度柱場，低於就把整段加一個 4u(1−u) 的拱（拱頂剛好越過＋2）
  let lift = 0;
  for (let k = 1; k < 24; k++) { const u = k / 24, x = lerp(p0[0], p1[0], u), y = lerp(p0[1], p1[1], u), h = lerp(p0[2], p1[2], u), need = colY(col, x, y) + 2 - h; if (need > 0) lift = Math.max(lift, need / (4 * u * (1 - u))); }
  const link = { T, Tt, p0, v0, p1, v1, lift, aim0: from.aim, off0: from.off ?? [0, 0], shot, turn };
  for (let x = 0.05; x < 1; x += 0.1) { const e = linkEye(link, x); if (!ok(e[0], e[1], e[2])) return null; }
  return link;
}
export function linkEye(L, x) {
  const h00 = 2 * x ** 3 - 3 * x * x + 1, h10 = x ** 3 - 2 * x * x + x, h01 = -2 * x ** 3 + 3 * x * x, h11 = x ** 3 - x * x;
  return [0, 1, 2].map(i => h00 * L.p0[i] + h10 * L.v0[i] * L.T + h01 * L.p1[i] + h11 * L.v1[i] * L.T + (i === 2 ? L.lift * 4 * x * (1 - x) : 0));
}
const LINK_RAMP = 0.15; // 梯形剖面：前後各 15% 等加速／等減速，中段等速
export const trap = x => { const r = LINK_RAMP, v = 1 / (1 - r); return x < r ? (0.5 * v * x * x) / r : x > 1 - r ? 1 - (0.5 * v * (1 - x) ** 2) / r : v * (x - r / 2); };
// 注視：起點的「視線方向」（固定角度，不是固定一點）照梯形剖面轉到「從現在的眼睛看新主體」。r5：連接段變快後，盯著上一個主體的一點飛離它，
// 視角每秒轉 20° 以上（超過雲台 10°/s）；改成固定方向起步，眼睛怎麼移動都不會帶動視角，只剩轉向本身的角速度
const unit = v => { const n = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };
const linkAim = (L, x) => {
  const k = trap(clamp((x * L.T) / (L.Tt ?? L.T), 0, 1)), a = shotAim(L.shot, 0), e = linkEye(L, x), d0 = unit(L.aim0.map((v, i) => v - L.p0[i])), d1 = unit(a.map((v, i) => v - e[i]));
  const d = unit([0, 1, 2].map(i => lerp(d0[i], d1[i], k))), r = Math.hypot(a[0] - e[0], a[1] - e[1], a[2] - e[2]);
  return [0, 1, 2].map(i => e[i] + d[i] * r);
};

// ---- 自動駕駛：world { ok(x, y, h)（不撞、在這個高度的飛行框內、不超過局部上限）, floor?(eye, yaw)（不露白的最小俯角，同 odin-drone pitchFloor；沒給就不查）}；回傳 { start, sample, log, diagnostics }
// avoid：最近幾次的開場主體名（本機偏好 readOpen），開場時避開；pilot.opening＝這次開場的主體名（呼叫端記下來）
export function createAutoPilot(table, { seed = newSeed(), world, avoid = [] } = {}) {
  const R = rng(seed), subs = table.subjects, seen = [], recent = [], lastSubj = [], endTheta = new Map(), cov = new Map(), log = [];
  const tplW = AUTO.tpl;
  const dud = new Set(); let tries = 0, job = null;
  const drain = g => { let r; do r = g.next(); while (!r.done); return r.value; };
  let opening = null, tops = [], segs = [], n = 0, lastCut = -Infinity, startT = 0, prevShot = null, prevTpl = null, streak = 0, stats = { shots: 0, cuts: 0, fallbacks: 0, rejects: 0, genMs: 0, drains: 0, tries: 0, why: { hidden: 0, dup: 0, floor: 0, band: 0, front: 0, insure: 0, link: 0, long: 0, rate: 0 } };
  const okAt = (x, y, h) => world.ok(x, y, h);
  // r5：結尾那一幀的鏡頭俯角＝max(注視＋構圖, 不露白下限＋2)（odin-drone autoFrame）；> 45° 不收（中控：結尾俯角 25～45°；實測斐揚 22% 的結尾被下限壓到 46～52°）
  const endOk = sh => { if (!world.floor || sh.tpl === 'TOP') return true; const e = shotEye(sh, 1), l = lookAt(e, shotAim(sh, 1)); return Math.max(l.pitch + sh.off[1], world.floor(e, l.yaw + sh.off[0]) + 2) - 180 <= AUTO.endMax; };
  // 保險（PLAN §5.3）：這一鏡每 0.5 秒取一點，查不撞＋飛行框（O(1)，不打射線）
  const insured = sh => { for (let t = 0; t <= sh.T + 1e-9; t += 0.5) { const e = shotEye(sh, easeOut(Math.min(1, t / sh.T), sh.T)); if (!okAt(e[0], e[1], e[2])) return false; } return true; };
  // 轉速（r4 規則 3）：連接段＋這一鏡每 0.25 秒算一次「眼睛→注視點」的偏航／俯仰，角速度超過雲台自動上限（10°/s、8°/s；連接段容許 1.6 倍（r5：連接段變快；雲台硬上限照 10°/s，超過的部分落後、之後追回，中央無主體另外量），雲台落後一點會追回）就不收；
  // 否則雲台追不上，主體會被甩出畫面中央（例：連接段從主體旁邊掠過，方位一秒轉 30°）
  // 看得到主體（高度柱場沿視線取點；離主體 R 以內不查＝主體自己）：主體中段或頂端任一點沒被擋
  const sees = (e, s) => [s.z, s.g + s.H * 0.9].some(z => { const d = Math.hypot(s.x - e[0], s.y - e[1]); for (let k = 1; k < 12; k++) { const u = k / 12; if (d * (1 - u) < s.R) break; const x = lerp(e[0], s.x, u), y = lerp(e[1], s.y, u), h = lerp(e[2], z, u); if (colY(table.col, x, y) > h) return false; } return true; });
  // 連接段轉完之後主體被擋住的時間（r4 規則 3：中央沒主體的時間 ≤ 4 秒；轉向本身 Tt 已算，這裡再限被擋 ≤ 2 秒）
  const hidden = link => { let run = 0, worst = 0; for (let t = link.Tt; t <= link.T + 1e-9; t += 0.5) { if (sees(linkEye(link, t / link.T), link.shot.s)) run = 0; else worst = Math.max(worst, (run += 0.5)); } return worst; };
  const steady = (sh, link) => {
    const look = [];
    // 每 0.125 秒取一點、比相隔 0.25 秒的兩點（r5：只比 0.25 秒格點會漏掉格點之間的峰值，普隆德拉種子 6 實測超過上限）
    if (link) for (let t = 0; t <= link.T + 1e-9; t += 0.125) { const x = t / link.T; look.push(lookAt(linkEye(link, x), linkAim(link, x))); }
    for (let t = 0; t <= sh.T + 1e-9; t += 0.125) { const x = easeOut(Math.min(1, t / sh.T), sh.T); look.push(lookAt(shotEye(sh, x), shotAim(sh, x))); }
    const nl = link ? Math.floor(link.T / 0.125) + 1 : 0;
    for (let i = 2; i < look.length; i++) { const k = i < nl ? 1.6 : 1; if (angDiff(look[i].yaw, look[i - 2].yaw) > AUTO.yawRate * 0.25 * k || Math.abs(look[i].pitch - look[i - 2].pitch) > AUTO.pitchRate * 0.25 * k) return false; }
    return true;
  };
  // 同一個模型重複擺（同名、同大小：普隆德拉兩座鐘樓、兩間圖書館）算同一個主體：近期降分、連拍上限都按這一組（r4：不在同一個東西上 focus 太久）；
  // 同名但大小不同（斐揚宮殿群的 5 棟）是不同建築，分開算
  const grp = s => `${s.label}|${Math.round(s.R)}`;
  const run = g => { let k = 0; for (let i = lastSubj.length - 1; i >= 0 && grp(subs[lastSubj[i]]) === g; i--) k++; return k; };
  // 拍不了的主體（烘焙沒有任何安全殼、也不能正俯視；例：普隆德拉大聖堂、城門靠地圖邊）不抽，免得候選白費
  const shootable = s => usable.get(s).length > 0 || Boolean(s.top && s.spread >= 180 && s.H < 1.5 * s.R);
  function pickSubjects(from, k, near = false, cutting = false) { // 加權隨機遊走（PLAN §5.1）；near：第二輪只在轉向最小的 4 個主體裡抽；cutting：要切了，距離和轉向不算
    if (near) { const by = subs.filter(s => shootable(s) && run(grp(s)) < AUTO.sameMax).map(s => [angDiff(Math.atan2(-(s.x - from.eye[0]), s.y - from.eye[1]) / DEG, from.yaw), s]).sort((a, b) => a[0] - b[0]).slice(0, 4).map(x => x[1]); return Array.from({ length: k }, () => R.pick(by)); }
    const w = subs.map(s => {
      if (!shootable(s) || dud.has(s.i) || run(grp(s)) >= AUTO.sameMax) return 0; // 剛拍過的那一組不抽（r5：不然切的那兩輪一直抽到它、全被擋掉，掉到「留在同一個主體」）
      const cnt = lastSubj.filter(i => grp(subs[i]) === grp(s)).length, d = Math.hypot(s.x - from.eye[0], s.y - from.eye[1]);
      const brg = Math.atan2(-(s.x - from.eye[0]), s.y - from.eye[1]) / DEG, turn = angDiff(brg, from.yaw);
      // r5：最近 5 鏡拍過的那一組 × 0.03（中控：90 秒至少 6 個主體；普隆德拉 90 秒窗不到 6 棟從 25% → 9%）
      return AUTO.tierWeight[s.tier] * 0.35 ** cnt * (lastSubj.slice(-AUTO.fresh).some(i => grp(subs[i]) === grp(s)) ? 0.03 : 1) * (prevShot && prevShot.s.label === s.label ? 0.15 : 1) * (cutting ? 1 : Math.exp(-d / 90) * (0.03 + Math.exp(-turn / 25)));
    });
    const out = [];
    for (let j = 0; j < k; j++) { const sum = w.reduce((a, b) => a + b, 0); let r = R.next() * sum, i = 0; for (; i < w.length - 1 && r > w[i]; i++) r -= w[i]; out.push(subs[i]); }
    return out;
  }
  // 正俯視只給扁平寬大的圓形主體（噴水池、市集；高 < 1.5 倍半徑）：高塔從正上方只看得到屋頂（r4 樣片）
  function pickTpl(s) {
    const can = Object.keys(tplW).filter(t => t !== prevTpl && ((t === 'TOP' && !tops.slice(-AUTO.topEvery).includes(true) && s.top && s.spread >= 180 && s.H < 1.5 * s.R) || (t === 'TIL' && s.boxes.some(b => b.pb >= 44)) || (t !== 'TOP' && t !== 'TIL' && usable.get(s).length)));
    if (!can.length) return null;
    const sum = can.reduce((a, t) => a + tplW[t], 0); let r = R.next() * sum;
    for (const t of can) { r -= tplW[t]; if (r <= 0) return t; }
    return can.at(-1);
  }
  const usable = new Map(subs.map(s => [s, s.boxes.filter(b => usableBox(s, b))]));
  function pickBox(s) { const bs = usable.get(s), sum = bs.reduce((a, b) => a + (b.tb - b.ta) * (b.db - b.da) * b.q, 0); let r = R.next() * sum; for (const b of bs) { r -= (b.tb - b.ta) * (b.db - b.da) * b.q; if (r <= 0) return b; } return bs.at(-1); }
  // near：只在轉向最小的主體裡抽；stay：留在同一個主體；force：不管上次切多久都能切（接手後 10 秒內除外）；
  // relax：不管高度帶、同主體結尾方位這兩條新穎度條件（安全、轉速條件不放）；free：接手那一刻其他輪都不行時（畫面本來就是玩家的視角，沒有「上一個主體」）：轉向空檔不設限，太遠、轉太多就切過去
  function* candidates(from, t, { near = false, stay = null, force = false, free = false, relax = false, only = null } = {}) { // only：開場指定的主體（可以切、轉向上限照舊）
    const cutOk = free || only !== null || (force ? t - startT >= AUTO.cutGapMin : t - lastCut >= AUTO.cutGap), blankMax = free ? Infinity : AUTO.blankMax;
    const out = [], maxT = AUTO.transitMax; // r5：連接段 ≤ 6.5 秒＝每個主體最長 12 秒 − 這一鏡最短 5.5 秒（r4 第二輪起放寬 1.6 倍，會超過 12 秒）
    const list = stay ? [stay, stay, stay] : only ? [only, only, only] : pickSubjects(from, force ? 8 : 3, near, force); // 切的那兩輪多抽幾個主體（r5：3 個常抽不到能拍的，掉到退路）
    for (const s of list) for (let k = 0; k < AUTO.cands / 3; k++) {
      yield; // r5：排鏡分到多幀做（sample 每幀最多試 AUTO.step 個候選）；一次排完桌機最慢 94 ms＝手機卡好幾幀
      if (tries++ >= AUTO.tryMax) break; stats.tries++; // 每次排鏡最多試 tryMax 個候選（用次數不用計時，同種子可重現；最差 tryMax ÷ step 幀排完）
      const tpl = pickTpl(s); if (!tpl) continue;
      const sh = makeShot(R, s, tpl, tpl === 'TOP' || tpl === 'TIL' ? null : pickBox(s));
      if (!sh) continue;
      // 硬條件（PLAN §5.2）：和上一鏡不同樣板；高度帶／距離檔／俯角至少兩項不同；同主體結尾方位差 ≥ 60°
      if (prevShot && !stay && !relax) { const a = band(prevShot), b = band(sh); if (a.filter((v, i) => v !== b[i]).length < 2 && sh.s === prevShot.s) { stats.why.band++; continue; } }
      if (!stay && !relax && endTheta.has(s.i) && s.spread < 180 && angDiff(endTheta.get(s.i), sh.th1) < 40 && sh.tpl !== 'TOP') { stats.why.front++; continue; }
      if (!insured(sh)) { stats.rejects++; stats.why.insure++; continue; }
      if (!endOk(sh)) { stats.rejects++; stats.why.floor++; continue; }
      const fp = { si: s.i, tpl: sh.tpl, d: sh.d || 20, path: null }, same = seen.filter(x => x.si === fp.si && x.tpl === fp.tpl);
      if (same.length) fp.path = shotPath(sh); // 軌跡只在近期有同主體同樣板時才算（省時間）；記錄時一定補上
      if (same.some(x => nearDup(fp, x))) { stats.rejects++; stats.why.dup++; continue; } // 和最近 150 鏡近似重複就不收（r3 驗收：30 分鐘 ≤ 3%）
      let link = makeLink(from, sh, table.col, okAt), cut = false;
      // r5：每個主體（連接段＋這一鏡）抽 9～12 秒；連接段太長就切，不能切就不收
      const dwell = R.range(...AUTO.dwell);
      if (!link || link.T > maxT) { if (cutOk) cut = true; else { stats.rejects++; stats.why[link ? 'long' : 'link']++; continue; } }
      if (!cut && link.Tt > blankMax && cutOk) cut = true; // r5：只有轉向要轉超過 4 秒（畫面中心沒有主體）才改切；r4 轉向 > 40° 就切，切的間隔改 10 秒後幾乎每鏡都切，像幻燈片
      // 不能切時轉向 4～5 秒也收（連接段 ≤ 6.5 秒＝轉向 ≤ 5 秒；r4 的「不能切就不收」＋第三輪「放寬到 5 秒」合起來就是這樣，r5 拿掉）
      if (cut && link) link = null;
      // 只改播放長度（路徑不變）：先試「總長＝抽到的 dwell」，轉太快（環繞弧被壓短）就試原本的長度，但總長不超過 dwell 上限 12 秒
      const lt = cut ? 0 : link.T, T0 = sh.T, Ts = [clamp(dwell - lt, AUTO.shotT[0], AUTO.shotT[1]), Math.min(T0, AUTO.dwell[1] - lt)].filter(x => x >= AUTO.shotT[0]);
      if (!Ts.some(T => { sh.T = T; return steady(sh, link); })) { stats.rejects++; stats.why.rate++; continue; }
      if (!cut && hidden(link) > 2) { stats.rejects++; stats.why.hidden++; continue; }
      const v = describe(sh), N = novelty(v, recent), key = `${s.i}:${Math.round(sh.th1 / 15)}:${Math.round(sh.ph / 15)}`, c = 1 / (1 + (cov.get(key) ?? 0));
      const q = sh.box ? sh.box.q : 1.5, turn = cut ? 0 : link.turn;
      out.push({ sh, fp, link: cut ? null : link, cut, cutOk, v, N, value: q * tplW[sh.tpl] * (0.3 + N) * (0.5 + c) * Math.exp(-Math.max(0, turn - AUTO.turnMax) / 15) * (cut ? 0.5 : 1) / (cut ? 1 : 1 + link.T / 8), key });
    }
    for (const s of list) if (!out.some(c => c.sh.s === s)) dud.add(s.i); // 這一輪一個候選都沒過的主體，這次排鏡後面幾輪不再抽（r5：普隆德拉三座城門盒子小，切的那兩輪一直抽到它們）
    return out;
  }
  // 產下一鏡（連接段＋這一鏡）：12 候選，丟掉新穎度 < τ 的，剩下價值前 3 名加權抽一個（PLAN §5.2 Mitchell 最佳候選＋Lehman 新穎度）
  function* plan(from, t) {
    dud.clear(); tries = 0;
    let c = yield* candidates(from, t);
    if (!c.length) c = yield* candidates(from, t, { near: true }); // 第二輪：挑轉向最小的主體
    if (!c.length) c = yield* candidates(from, t, { force: true }); // 第四輪：直接切到別的主體（比往上升看空地好）；接手後 10 秒內不切
    if (!c.length) c = yield* candidates(from, t, { force: true, relax: true }); // 第五輪：同上，放寬新穎度條件（小城選項少）
    if (!c.length && prevShot) c = yield* candidates(from, t, { stay: prevShot.s }); // 第六輪：留在同一個主體換個拍法（r5：同主體只拍 1 鏡，這是退路前最後一招）
    if (!c.length && t - startT < AUTO.cutGapMin) c = yield* candidates(from, t, { free: true }); // 接手那一刻：轉向不設限，太遠就切
    let pick = null;
    if (c.length) {
      const fresh = c.filter(x => x.N >= AUTO.tau), pool = (fresh.length ? fresh : [c.reduce((a, b) => (b.N > a.N ? b : a))]).sort((a, b) => b.value - a.value).slice(0, 3);
      const sum = pool.reduce((a, b) => a + b.value, 0); let r = R.next() * sum; pick = pool.at(-1);
      for (const x of pool) { r -= x.value; if (r <= 0) { pick = x; break; } }
    }
    if (!pick) return fallback(from, t);
    return commit(pick, t);
  }
  function commit(pick, t) {
    const { sh, link, cut } = pick;
    sh.canCut = pick.cutOk; // 排這一鏡時能不能切（規則表 A7 用：轉向 > 4 秒的連接段只能出現在不能切的時候）
    pick.fp.path ??= shotPath(sh); seen.push(pick.fp); if (seen.length > AUTO.seen) seen.shift();
    recent.push(pick.v); if (recent.length > AUTO.recent) recent.shift();
    lastSubj.push(sh.s.i); if (lastSubj.length > AUTO.recentSubjects) lastSubj.shift();
    endTheta.set(sh.s.i, sh.th1); cov.set(pick.key, (cov.get(pick.key) ?? 0) + 1); tops.push(sh.tpl === 'TOP');
    streak = prevShot?.s === sh.s ? streak + 1 : 0; prevShot = sh; prevTpl = sh.tpl; n++;
    const out = [];
    if (cut) { lastCut = t; stats.cuts++; out.push({ kind: 'cut', t0: t, t1: t, shot: sh }); }
    else out.push({ kind: 'link', t0: t, t1: t + link.T, link, shot: sh });
    const s0 = out.at(-1).t1;
    out.push({ kind: 'shot', t0: s0, t1: s0 + sh.T, shot: sh, rec: record(sh, s0, cut ? '換主體（切）' : '連續', cut ? 0 : link.T) });
    stats.shots++;
    return out;
  }
  // 開場（r5 中控：每次都從噴水池開場）：從重要度前段（地標、次地標）的主體群裡等機率抽一群（同款成對的算一群），避開本機記住的最近幾次開場；
  // 近就飛過去、遠就直接切過去。抽不到能拍的就照一般規則
  function* opener(from, t) {
    const groups = [...new Map(subs.filter(s => s.tier >= 2 && shootable(s)).map(s => [grp(s), s])).keys()];
    const fresh = groups.filter(g => !avoid.includes(`${table.map}:${g.split('|')[0]}`)), pool = fresh.length ? fresh : groups;
    for (let k = 0; k < 3 && pool.length; k++) {
      const g = pool.splice(Math.floor(R.next() * pool.length), 1)[0], ss = subs.filter(s => grp(s) === g && shootable(s));
      const c = yield* candidates(from, t, { only: R.pick(ss), relax: true });
      if (!c.length) continue;
      const pick = c.reduce((a, b) => (b.value > a.value ? b : a));
      pick.sh.T = Math.max(pick.sh.T, AUTO.cutGapMin - (pick.link?.T ?? 0)); // 開場這一鏡至少播到接手後 10 秒（之前不切；只放慢、路徑不變）
      opening = `${table.map}:${pick.sh.s.label}`;
      return commit(pick, t);
    }
    return null;
  }
  // 退路（PLAN §5.3）：原地往上升最多 12 格、看著上一個主體（逐格查不撞＋飛行框；升不了就停在原地，不會撞、不出框）
  function fallback(from, t) {
    stats.fallbacks++;
    const s = prevShot?.s ?? subs[0], e = from.eye; let h = e[2];
    for (let k = 1; k <= 12 && okAt(e[0], e[1], e[2] + k); k++) h = e[2] + k; // 逐格往上試：飛行框隨高度內縮，貼邊時升高會出框，碰到不合格就停在最後合格的高度
    const up = [e[0], e[1], h];
    const sh = { tpl: 'PED', s, T: 6, top: { e: up }, off: [0, 0], third: '正中', dir: 1, th0: 0, th1: 0, ph: 45, d: 0, fallback: true };
    const link = { T: 6, p0: e, v0: from.vel ?? [0, 0, 0], p1: up, v1: [0, 0, 0], lift: 0, aim0: from.aim, shot: sh, turn: 0 };
    return [{ kind: 'link', t0: t, t1: t + 6, link, shot: sh }, { kind: 'shot', t0: t + 6, t1: t + 6.01, shot: sh, rec: record(sh, t + 6, '退路') }];
  }
  function record(sh, t, why, linkT = 0) {
    const what = `${TPL_NAME[sh.tpl]}${sh.s.label}`, endEye = shotEye(sh, 1);
    const r = { n, seed, t: +t.toFixed(2), tpl: sh.tpl, name: TPL_NAME[sh.tpl], subject: sh.s.label, si: sh.s.i, tier: sh.s.tier, what, th0: Math.round(sh.th0), th1: Math.round(sh.th1),
      ph: Math.round(sh.ph), d: Math.round(sh.d), T: +sh.T.toFixed(1), end: `${sh.third}、距 ${Math.round(Math.hypot(endEye[0] - sh.s.x, endEye[1] - sh.s.y))} 格`,
      why: sh.tpl === 'TOP' ? '正上方看全貌' : sh.s.spread >= 180 ? '四面都是正面（圓形主體），停在主體構圖上' : `看得到正面（偏離正面 ${Math.round(angDiff(sh.th1, sh.s.front))}°）`, cut: why, link: +linkT.toFixed(1), endPh: Math.round(shotEye(sh, 1)[2] > sh.s.z ? Math.atan2(endEye[2] - sh.s.z, Math.hypot(endEye[0] - sh.s.x, endEye[1] - sh.s.y)) / DEG : 0), opening: n === 1, focus: '全清楚' };
    log.push(r); if (log.length > AUTO.log) log.shift();
    return r;
  }
  function stateAt(seg, t) {
    // 連接段的構圖偏移：轉向時由上一鏡的三分構圖平滑回到正中、中段主體在畫面正中（r4 規則 3）、最後 25% 才帶到這一鏡的三分構圖
    if (seg.kind === 'link') { const L = seg.link, x = clamp((t - seg.t0) / (seg.t1 - seg.t0), 0, 1), k = trap(clamp((x * L.T) / (L.Tt ?? L.T), 0, 1)), e = smooth(clamp((x - 0.75) / 0.25, 0, 1)); return { eye: linkEye(L, x), aim: linkAim(L, x), off: seg.shot.off.map((v, i) => (L.off0?.[i] ?? 0) * (1 - k) + v * e) }; }
    const sh = seg.shot, x = clamp((t - seg.t0) / Math.max(1e-3, seg.t1 - seg.t0), 0, 1), u = easeOut(x, sh.T);
    return { eye: shotEye(sh, u), aim: shotAim(sh, u), off: sh.off };
  }
  function endState(seg) { const st = stateAt(seg, seg.t1), l = lookAt(st.eye, st.aim); return { eye: st.eye, aim: st.aim, off: st.off, vel: [0, 0, 0], yaw: l.yaw + st.off[0], pitch: l.pitch + st.off[1] }; }
  return {
    seed,
    opening: () => opening,
    // 接手：from { eye, vel, yaw, pitch }（手動版這一幀的鏡頭）
    start(from, t) {
      const aim = from.aim ?? (() => { const y = from.yaw * DEG, p = (from.pitch - 180) * DEG; return [from.eye[0] - Math.sin(y) * Math.cos(p) * 30, from.eye[1] + Math.cos(y) * Math.cos(p) * 30, from.eye[2] - Math.sin(p) * 30]; })();
      lastCut = startT = t; // 接手後 10 秒內不切（開場那一鏡除外）
      segs = drain(opener({ ...from, aim }, t)) ?? drain(plan({ ...from, aim }, t)); // 接手那一刻一次排完（畫面還是玩家原本的視角）
    },
    // 這一刻的眼睛、注視點、構圖偏移；cut＝這一幀是切點（呼叫端直接換位置、不平滑）
    sample(t) {
      let cut = false;
      while (segs.length > 1 && (t > segs[0].t1 || segs[0].kind === 'cut')) { if (segs[0].kind === 'cut') cut = true; segs.shift(); }
      const seg = segs[0];
      if (!seg) return null;
      // 這一鏡一開始就排下一鏡，每幀試 AUTO.step 個候選（r5）；播到一半還沒排完就一次排完（保險；PLAN §5.5：交界那一幀不做計算）
      const last = segs.at(-1);
      if (last.kind === 'shot' && segs.filter(x => x.kind === 'shot').length === 1) { // 排好的只剩播放中（或連接段後面）那一鏡才排
        const t0 = globalThis.performance?.now?.() ?? 0;
        job ??= plan(endState(last), last.t1);
        let r = job.next();
        for (let k = 1; k < AUTO.step && !r.done; k++) r = job.next();
        if (!r.done && t >= (last.t0 + last.t1) / 2) { stats.drains++; while (!r.done) r = job.next(); }
        if (r.done) { segs.push(...r.value); job = null; }
        stats.genMs = Math.max(stats.genMs, (globalThis.performance?.now?.() ?? 0) - t0); // 單幀排鏡最久幾毫秒
      }
      const cur = seg, st = stateAt(cur, t);
      // 前饋：雲台 follow（odin-drone.mjs）追等速轉動時有固定落後 m（解 k·m ÷ √(1＋k²·m ÷ a)＝v，k＝2 ÷ look）；9°/s 時落後 5.4°＝主體偏離中央 0.4 個半寬（r4 實測）。
      // 目標角度先加上這個落後量（同一段內取 0.1 秒差分估角速度），追上後主體就在構圖點上
      const h = 0.1, ta = Math.min(t, cur.t1 - h), la = lookAt(...(s0 => [s0.eye, s0.aim])(stateAt(cur, ta))), lb = lookAt(...(s1 => [s1.eye, s1.aim])(stateAt(cur, ta + h)));
      const lead = (v, a) => { const k = 2 / AUTO.look, w = Math.abs(v); if (w < 1e-6) return 0; const B = (w * w * k * k) / a; return Math.sign(v) * Math.min(15, (B + Math.sqrt(B * B + 4 * k * k * w * w)) / (2 * k * k)); };
      const off = cur.t1 - cur.t0 > 2 * h ? [st.off[0] + lead((((lb.yaw - la.yaw + 540) % 360) - 180) / h, AUTO.yawAccel), st.off[1] + lead((lb.pitch - la.pitch) / h, AUTO.pitchAccel)] : st.off;
      return { ...st, off, cut, kind: cur.kind, shot: cur.shot, rec: cur.rec ?? null };
    },
    log: () => log.slice(),
    diagnostics: () => ({ seed, ...stats, n, current: segs[0]?.shot ? { tpl: segs[0].shot.tpl, subject: segs[0].shot.s.label, kind: segs[0].kind } : null }),
  };
}
