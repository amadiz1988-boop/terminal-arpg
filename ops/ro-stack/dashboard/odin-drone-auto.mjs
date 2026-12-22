// G8L-211 城鎮自動探索的導演（g211-town-auto PLAN；使用者 12/22「更通用、更多元、一鏡到底」）。純計算，node 可直接測，不 import vendor。
// 一次排一招（推進、環繞、升、降、貼街低飛、穿門洞、拉遠揭示、跟路人），每招＝幾個帶路點＋看誰；用限加速度的走法變成控制點，接在同一條滑軌（odin-rail.mjs）後面，
// 所以沒有「切」這種東西。每招排好先整條驗（不撞、框內、不露白、不貼牆、看得到主體），不過就換下一個候選；都不行就往最空的方向慢慢升（保底，不停死）。
// 尺度節奏照參考影片：盯著主體往前推、再一路往後拉（ref/m.npy：側移中位 1.5%／秒、縮放 25～75%／秒）：遠 → 中 → 近 → 再拉遠。
// 原廠對照：roBrowserLegacy 沒有自動運鏡（Renderer/Camera.js 只繞人物），RSW 也只有模型清單、沒有地標（Loaders/World.js:192-205），所以主體與運鏡自己定；
// 世界查詢（地面、建物、不露白）全部由呼叫端給，跟手動空拍機同一份（odin-drone.mjs）。
import { createRail, railAt, railStep } from './odin-rail.mjs';

export const AUTO = Object.freeze({
  openKey: 'ghost-island.drone-auto-open.v1', openKeep: 3, // 本機記住最近 3 次的開場主體，下次避開（不送伺服器）
  yawRate: 7, yawAccel: 3, pitchRate: 6, pitchAccel: 3, // 防暈上限 g211-drone-cine GUIDE §3 是偏航 10°/s、俯仰 8°/s，這裡再收到 7／6（直式一秒轉 7° 已是三分之一個畫面）；加速度 3＝2 秒多才到最快
  openYaw: 30, openAccel: 15, openPitch: 220, // 開場剛升起、還低頭看著角色時（俯角 40° 以上）可以轉快一點：低頭時轉動不暈（中控 12/22 依俯角分級）；抬頭之後照上面
  flow: 0.4, vMin: 1.2, vMax: 21, ramp: 2.2, // 速度＝0.4 × 離主體多遠（實飛的縮放約 20～40%／秒，參考影片 25～75%）；從停到全速 2.2 秒
  climb: 7, climbAccel: 3, // 升降每秒幾格、加速度
  // 貼地時另限 5＋0.7×離地高（屋頂高度一秒約 12 格，看得清楚也閃得開）
  low: 3.4, lowV: 6.5, // 貼街：離地 3.4 格（行人頭上一點；手動版下限 2 格＋餘量）、每秒 6.5 格
  far: 60, near: 34, farBy: 30, nearBy: 22, // 遠景／近景的門檻（鏡頭到主體幾格）；超過 30 秒沒遠景、22 秒沒近景就優先排
  blank: 3, // 俯仰比不露白下限多留幾度
  lead: 9, rate: 60000, tries: 40, keep: 3, // 剩 6 秒時開始排下一招；每秒查 6 萬次建物（60 fps 一幀 1000 次；剩 2.5 秒時三倍）：數查詢量不數步數，每一幀才會一樣輕；最多試 40 個候選、收滿 3 個就挑
  weight: { push: 7, wide: 4, orbit: 1.5, rise: 3, drop: 2, street: 4, gate: 6, follow: 6 },
  log: 60,
});
export const KIND = Object.freeze({ push: '遠景推進', wide: '拉遠揭示', orbit: '環繞', rise: '上升', drop: '下降', street: '貼街低飛', gate: '穿越門洞', follow: '跟路人', drift: '緩升' });
const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const turn = (a, b) => ((((b - a + 180) % 360) + 360) % 360) - 180; // 從 a 轉到 b 最短幾度（帶正負）
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// 種子亂數（mulberry32）：同種子可重現（測試、回報問題），每次開始換種子
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, range: (lo, hi) => lo + (hi - lo) * next() };
}
export function newSeed() { try { return globalThis.crypto.getRandomValues(new Uint32Array(1))[0]; } catch { return (Math.random() * 4294967296) >>> 0; } }
export function readOpen(storage) { try { return JSON.parse(storage?.getItem(AUTO.openKey) ?? '[]').filter(x => typeof x === 'string').slice(-AUTO.openKeep); } catch { return []; } } // 不是陣列也落到 catch
export function noteOpen(storage, name) { if (!name) return; try { storage?.setItem(AUTO.openKey, JSON.stringify([...readOpen(storage), name].slice(-AUTO.openKeep))); } catch { /* 存不了（隱私模式）就不記 */ } }

// ---- 表（scripts/lib/odin-drone-auto-bake.mjs encodeTable）：主體＋可穿的門洞
export const TABLE_ROOT = '/ro/client/drone-bake/';
export const tableUrl = entry => `${TABLE_ROOT}${entry.file}?v=${String(entry.sha256).slice(0, 12)}`; // 同 gfx-bake 的 ?v= 寫法
export function decodeTable(t) {
  if (t?.schema !== 'odin-drone-auto/3' || !Array.isArray(t.subjects)) return null;
  return { map: t.map, subjects: t.subjects.map(([kind, label, tier, x, y, z, R, H, front, spread, g]) => ({ kind, label, tier, x, y, z, R, H, front, spread, g })),
    gates: (t.gates ?? []).map(([x0, y0, x1, y1, g, top]) => ({ x0, y0, x1, y1, g, top })),
    kinds: { cw: t.kinds[0], data: Uint8Array.from(t.kinds[1].split(',').flatMap(r => Array(parseInt(r.slice(1), 36)).fill(+r[0]))) } };
}
// 沒有表（或表裡主體太少）：從碰撞柱高圖找高處當主體，間隔 30 格、最多 10 個；整張圖都是平的就用中央
export function terrainSubjects(w) {
  const b = w.box(-Infinity), found = [], out = [];
  for (let y = b.y0; y <= b.y1; y += 4) for (let x = b.x0; x <= b.x1; x += 4) { const g = w.ground(x, y), H = w.pillar(x, y) - g; if (H >= 5 && H < 90) found.push([H, x, y, g]); }
  for (const [H, x, y, g] of found.sort((p, q) => q[0] - p[0])) if (out.length < 10 && out.every(s => Math.hypot(s.x - x, s.y - y) >= 30)) out.push({ kind: 'high', label: '高處', tier: 1, x, y, z: g + H / 2, R: 6, H, front: 0, spread: 180, g });
  if (!out.length) { const x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2, g = w.ground(x, y); out.push({ kind: 'square', label: '廣場', tier: 1, x, y, z: g + 1, R: 8, H: 2, front: 0, spread: 180, g }); }
  return out;
}

// ---- 幾何（Legacy 寫法：俯仰 180 平視、> 180 往下看；偏航同 odin-drone forward）
export function lookAt(e, t) { const dx = t[0] - e[0], dy = t[1] - e[1]; return { yaw: Math.atan2(-dx, dy) / DEG, pitch: 180 + Math.atan2(e[2] - t[2], Math.hypot(dx, dy)) / DEG }; }
const bearing = (s, e) => Math.atan2(e[0] - s.x, e[1] - s.y) / DEG; // 鏡頭在主體的哪個方位（北 0、東 90）
const spot = (s, th, d, ph) => [s.x + Math.sin(th * DEG) * d, s.y + Math.cos(th * DEG) * d, s.z + Math.tan(ph * DEG) * d];
export const closeTo = s => Math.max(12, s.R * 1.15 + 9, s.H * 1.25) * (s.kind === 'gate' || s.kind === 'castle' ? 1.25 : 1); // 近看站多遠：看得出是整座；城門、城堡再退一點，不要停在門洞前（使用者 12/09 硬規則 1）
const eyeOn = s => [s.x, s.y, s.g + s.H * 0.55];

// world：{ ground(x, y), pillar(x, y), floor(x, y, h)（這一點最低能飛多高，門洞已算進去）, ceil(x, y), box(h), pitchMin(eye, yaw)、clear(eye, yaw, pitch)（不露白）, walkers()（走動中的人 [{ x, y, vx, vy, secs 還會走幾秒 }]）}
export const legal = (w, p) => { const b = w.box(p[2]); return p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1 && p[2] <= w.ceil(p[0], p[1]) && p[2] >= w.floor(p[0], p[1], p[2]); };
// 從鏡頭看得到這個主體嗎：沿視線查建物柱高，進到主體自己的範圍就算看到
export function sees(w, e, s) {
  const t = eyeOn(s), d = Math.hypot(t[0] - e[0], t[1] - e[1]), n = Math.ceil(d / 2);
  for (let k = 1; k < n; k++) { const u = k / n; if (d * (1 - u) <= s.R + 2) return true; if (w.pillar(e[0] + (t[0] - e[0]) * u, e[1] + (t[1] - e[1]) * u) > e[2] + (t[2] - e[2]) * u) return false; }
  return true;
}
// 畫面認得出主體：在框內（直式半寬 10.8°、半高 22.5°，各留一點邊）、不會太小、也不會近到只剩一面牆、沒被擋
export function inFrame(w, e, yaw, pitch, s) {
  const l = lookAt(e, eyeOn(s)), d = Math.hypot(s.x - e[0], s.y - e[1]), wide = Math.atan2(s.R * 0.6, Math.max(1, d)) / DEG;
  return Math.abs(turn(yaw, l.yaw)) <= 9 + wide && Math.abs(pitch - l.pitch) <= 19 && Math.max(s.R, s.H) / Math.max(1, d) > 0.07 && (s.kind === 'walker' || d > closeTo(s) * 0.6) && sees(w, e, s);
}
// 這個角度看得到什麼（中控 12/22：不准只剩城牆與天空、不准露出地圖外圈的黑地、近物不准貼滿畫面）：每個方位各由近到遠掃一次，記住目前最高的仰角，
// 高過它的那一截才看得到＝精確的遮蔽。grow：柱高圖加寬了幾格（碰撞用的那份 1.5；近側早碰到、遠側晚放掉，照真的邊算，才不會把後面的黑地算成被擋住）。回傳各佔畫面幾成：sky 天空、black 黑地、near 7 格內的東西、house 房子與地標（其餘是牆、樹、地面）。
// kind(x, y)：1 黑地、2 房子、3 牆與樹、0 一般（烘焙表 kindsOf；沒有表由呼叫端的 w.kind 粗估）。
export function survey(w, kind, e, yaw, pitch, cols = 5, aspect = 0.4614, half = 22.5, grow = 1.5, step = 0.05) {
  const top = 180 - pitch + half, bot = top - half * 2, out = { sky: 0, black: 0, near: 0, house: 0 }, tan = Math.tan(half * DEG) * aspect / Math.max(0.3, Math.cos((pitch - 180) * DEG));
  for (let c = 0; c < cols; c++) {
    const y = yaw * DEG - Math.atan(tan * ((c / (cols - 1)) * 2 - 1)), dx = -Math.sin(y), dy = Math.cos(y); let hi = bot;
    for (let s = 0.75; s < 280 && hi < top; s += Math.max(0.75, s * step)) {
      const x = e[0] + dx * s, yy = e[1] + dy * s; if (x < 0 || yy < 0 || x > w.size.W - 1 || yy > w.size.H - 1) break;
      const g = w.ground(x, yy), a = Math.atan2(g - e[2], s) / DEG; if (a > hi) { if (kind(x, yy) === 1) out.black += Math.min(a, top) - hi; hi = a; }
      const p = w.pillar(x, yy); if (!(p > g + 1)) continue;
      const b = Math.atan2(p - e[2], Math.max(0.5, p > e[2] ? s + grow : s - grow)) / DEG; if (b > hi) { const part = Math.min(b, top) - hi; if (Math.hypot(s, Math.min(0, p - e[2])) < 7) out.near += part; else if (kind(x, yy) === 2) out.house += part; hi = b; }
    }
    out.sky += Math.max(0, top - hi);
  }
  for (const k in out) out[k] /= half * 2 * cols;
  return out;
}
// 眼前是不是一片牆：中央與四個斜角的視線，10 格內打到建物的有幾條
export function walled(w, e, yaw, pitch) {
  let n = 0;
  for (const [a, b] of [[0, 0], [-8, -12], [8, -12], [-8, 12], [8, 12]]) {
    const y = (yaw + a) * DEG, p = (pitch - 180 + b) * DEG, c = Math.cos(p);
    for (let r = 1; r <= 10; r++) if (w.pillar(e[0] - Math.sin(y) * c * r, e[1] + Math.cos(y) * c * r) > e[2] - Math.sin(p) * r) { n++; break; }
  }
  return n;
}

// ---- 自動駕駛：start(state, t)、sample(t) → { eye, yaw, pitch, kind, subject }。t 是呼叫端累計的秒數（停住就不走）。avoid：最近幾次的開場主體名。
export function createAutoPilot(table, { seed = newSeed(), world, avoid = [] } = {}) {
  let load = 0; const w = { ...world, pillar: (x, y) => { load++; return world.pillar(x, y); }, floor: (x, y, h) => { load += 4; return world.floor(x, y, h); }, clear: (e, y, p) => { load += 2; return world.clear(e, y, p); }, pitchMin: (e, y) => { load += 20; return world.pitchMin(e, y); } }; // 重的查詢多算幾次
  const R = rng(seed), base = table?.subjects ?? [], subs = base.length < 5 ? [...base, ...terrainSubjects(w).filter(t => base.every(s => Math.hypot(s.x - t.x, s.y - t.y) > 25))] : base, gates = table?.gates ?? [];
  const pick = list => { let r = R.next() * list.reduce((n, x) => n + x[0], 0); for (const x of list) if ((r -= x[0]) <= 0) return x[1]; return list.at(-1)?.[1]; };
  const K = table?.kinds, kind = K ? (x, y) => K.data[(Math.max(0, y) >> 2) * K.cw + (Math.max(0, x) >> 2)] ?? 1 : w.kind, view = q => survey(w, kind, q, q[3], q[4], 5, w.aspect);
  let rail = null, t0 = 0, clock = 0, job = null, rush = false, // rush：快接不上了，有一個能用的就用
    now = null, farAt = 0, nearAt = 0, opening = null;
  const queue = [], log = [], stats = { moves: 0, drifts: 0, stuck: 0, tried: 0, drains: 0 };

  // 把帶路點收進可以飛的範圍：高度不超過這裡的上限、水平在這個高度的框內、不低於地面與建物
  function fit(p) {
    let [x, y, h] = p;
    for (let k = 0; k < 3; k++) { const b = w.box(h); x = clamp(x, b.x0 + 1, b.x1 - 1); y = clamp(y, b.y0 + 1, b.y1 - 1); h = Math.min(h, w.ceil(x, y) - 1); }
    return [x, y, Math.max(h, w.floor(x, y, h) + 1)];
  }
  const lit = K ? !K.data.includes(1) : true, // 沒有表：黑地只是粗估（離可走處 16 格外都算），不拿來擋，小地圖才飛得起來
     around = (x, y) => ([[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].some(([a, b]) => kind(x + a, y + b) === 1) ? 1 : 0), dark = q => !lit && survey(w, around, q, q[3], q[4], 9, w.aspect * 1.08, 24).black > 0.001; // 黑地旁邊 3 格也當黑地：方位與方位之間、秒與秒之間才不會漏
  const fine = v => (!K || v.black < 0.001) && v.near < 0.25; // 黑地、貼臉的東西：一格都不收
  // 停點：在範圍裡抽最多 10 次，要「看著主體時不露白、看得到」才用（地圖邊緣與高處：天空那一圈放不下就得往下看，抽到了也飛不過去）
  function* stand(s, th, d, ph) {
    for (let k = 0; k < 10; k++) { yield; const p = fit(spot(s, R.range(...th), R.range(...d), R.range(...ph))), l = lookAt(p, eyeOn(s)); if (w.clear(p, l.yaw, l.pitch + 1) && sees(w, p, s) && fine(view([...p, l.yaw, l.pitch]))) return p; }
    return null;
  }
  const all0 = w.box(-Infinity), mid = [(all0.x0 + all0.x1) / 2, (all0.y0 + all0.y1) / 2];
  const recent = (key, n) => log.slice(-n).filter(r => r.kind === key || r.subject === key).length;
  // 下一個主體：重要的、近的、不用轉頭的優先，剛拍過的少抽；這一輪一直排不出來就放寬轉頭
  const empty = subs.every(s => s.kind === 'square'); // 一棟高的都沒有的地圖：沒有房子可看，就不拿這條擋
  const apart = (s, o) => !o || Math.hypot(s.x - o.x, s.y - o.y) > 25; // 並排的城門、連棟的宮殿算同一處
  const nextSubject = (e, yaw, except, fails) => pick((subs.some(s => apart(s, except)) ? subs.filter(s => apart(s, except)) : subs).map(s => {
    const d = Math.hypot(s.x - e[0], s.y - e[1]), off = Math.abs(turn(yaw, lookAt(e, eyeOn(s)).yaw));
    return [[0, 0.6, 2.2, 5][s.tier] * (recent(s.label, 4) >= 3 ? 0.01 : 1) * 0.25 ** recent(s.label, 5) * 0.5 ** (fails[s.label] ?? 0) * Math.exp(-off / (18 + 5 * Object.values(fails).reduce((n, x) => n + x, 0))) * Math.exp(-d / 160) + 1e-6, s];
  }));
  const farthest = () => { const b = w.box(w.ground(...eyeOn(subs[0])) + 30); return clamp(0.66 * Math.min(b.x1 - b.x0, b.y1 - b.y0), 34, 130); };

  // 一招的候選：wps 帶路點、look(k, p) 第 k 秒看哪裡、s 主體、v 速度上限、must 一定要走完、max 最多幾秒
  function* draft(from, fails) {
    const e = from.q, s0 = now && now.s.kind !== 'gate' && now.s.kind !== 'walker' && recent(now.s.label, 4) < 3 ? now.s : null, here = now?.s ?? null, d0 = s0 ? Math.hypot(s0.x - e[0], s0.y - e[1]) : Infinity, t = rail.end(), low = e[2] - w.ground(e[0], e[1]) < 20;
    const W = AUTO.weight, wantFar = t - farAt > AUTO.farBy, wantNear = t - nearAt > AUTO.nearBy, since = log.length - 1 - log.findLastIndex(r => r.kind === 'wide'), walkers = recent('follow', 6) ? [] : w.walkers().filter(o => Math.hypot(o.x - e[0], o.y - e[1]) < 60);
    const s1 = nextSubject(e, from.q[3], s0 ?? here, fails), near = gates.filter(g => Math.hypot((g.x0 + g.x1) / 2 - e[0], (g.y0 + g.y1) / 2 - e[1]) < 70), damp = k => 0.35 ** (fails[k] ?? 0) * (k === 'wide' ? 1 : recent(k, 2) > 1 ? 0 : 0.3 ** recent(k, 3) * 0.75 ** recent(k, 8)); // 用過的少抽；拉遠是節奏，不降
    const can = [['wide', t < 5 || (d0 < AUTO.far && since > 0) ? W.wide * (wantFar || since >= 2 ? 8 : 0.4) : 0], ['push', W.push * (since === 0 ? 1 : 0.3)], ['orbit', s0 && d0 < 2.6 * closeTo(s0) ? W.orbit : 0],
      ['rise', s0 && low && d0 < 2.4 * closeTo(s0) ? W.rise : 0], ['drop', !low ? W.drop * (wantNear ? 3 : 1) : 0], ['street', recent('street', 3) ? 0 : W.street * (wantNear ? 3 : 1)], ['gate', near.length && !recent('gate', 5) ? W.gate : 0], ['follow', walkers.length ? W.follow : 0]];
    const kind = pick(can.map(([k, v]) => [v * (t < 5 && k !== 'wide' ? 0.1 : 1) * damp(k), k]));
    const miss = (...keys) => { for (const k of [keys[0], keys[1].label]) fails[k] = (fails[k] ?? 0) + 0.5; }; // 這一輪排不出來的招式、主體，後面少抽
    const on = s => () => eyeOn(s), arc = (s, lim) => { const th = bearing(s, e), b = s.spread >= 180 ? 0 : clamp(turn(th, s.front), -lim, lim); return [th + b - (s.spread >= 180 ? lim : 12), th + b + (s.spread >= 180 ? lim : 12)]; }; // arc：從現在的方位往正面轉最多 lim 度
    const go = (kind, s, p, more) => { if (p && dist(Array.isArray(p[0]) ? p.at(-1) : p, e) >= 14) return { // 終點離現在不到 14 格＝沒在動，換一招
      kind, s, wps: Array.isArray(p[0]) ? p : [p], look: on(s), ...more }; miss(kind, s); return null; };
    if (kind === 'wide') { // 從現在的主體往後拉；那個主體在這裡拉不開（貼地圖邊）就換一個看
      const d = farthest(); let s = null, p = null;
      const x0 = t < 5 || !s0 || d0 > 45 ? s1 : s0; // 先試看得到天際線的低角度，放不下（會露白）才從高處往下看
      for (const [x, side, near, high] of [[x0, 16, 0.75, 24], [x0, 45, 0.7, 30], [s0 ?? s1, 75, 0.58, 46], [nextSubject(e, from.q[3], s1, fails), 60, 0.58, 46]]) if ((p = yield* stand(s = x, [bearing(x, e) - side, bearing(x, e) + side], [d * near, d], [10, high]))) break;
      return go(kind, s, p, { max: 13 });
    }
    if (kind === 'push') { const s = s0 && d0 > 45 && R.next() < 0.25 ? s0 : s1; const d = closeTo(s); return go(kind, s, yield* stand(s, arc(s, 26), [d, d * 1.3], [6, 26]), { max: 15 }); }
    if (kind === 'orbit') { // 繞到「下一個主體剛好在這個主體後面」的那一側停：接下去推過去不用轉頭
      const th = bearing(s0, e), to = turn(th, bearing(s1, [s0.x, s0.y])), dir = Math.abs(to) > 150 ? Math.sign(R.next() - 0.5) || 1 : Math.sign(to) || 1, sweep = clamp(Math.abs(to), 35, 70), d = clamp(d0, closeTo(s0) * 0.75, closeTo(s0) * 1.6), ph = R.range(12, 32);
      const ring = Array.from({ length: Math.ceil(sweep / 18) }, (_, k) => fit(spot(s0, th + dir * 18 * (k + 1), d, ph)));
      return go(kind, s0, ring.every(p => { const l = lookAt(p, eyeOn(s0)); return w.clear(p, l.yaw, l.pitch + 1); }) ? ring : null, { v: d * 5 * DEG, max: 14 });
    }
    if (kind === 'rise') { const d = clamp(d0, closeTo(s0), 40), th = bearing(s0, e); return go(kind, s0, yield* stand(s0, [th - 25, th + 25], [d * 0.9, d * 1.1], [34, 48]), { v: 7, max: 11 }); }
    if (kind === 'drop') { const s = d0 < 70 && s0 && R.next() < 0.4 ? s0 : s1, d = closeTo(s) * 1.25, high = yield* stand(s, arc(s, 40), [d, d * 1.25], [34, 46]), th = high && bearing(s, high), foot = high && (yield* stand(s, [th - 12, th + 12], [d, d], [4, 12])); return go(kind, s, foot && [high, foot], { max: 16 }); }
    if (kind === 'street') { // 對著主體的那條街：從主體往外找一段貼地能直飛的路，從那頭低低飛進來
      const s = s1, end = closeTo(s) * 0.9, at = (th, d) => { const p = spot(s, th, d, 0), g = w.ground(p[0], p[1]); return [p[0], p[1], g + AUTO.low]; }; let best = null;
      for (let k = 0; k < 10; k++) {
        const th = s.spread >= 180 ? R.range(0, 360) : s.front + R.range(-75, 75); let d = end; while (d < end + 46 && legal(w, at(th, d))) d += 1.5;
        if (d - end >= 16 && (!best || d > best.d)) best = { th, d };
      }
      return go(kind, s, best && [at(best.th, best.d - 2), at(best.th, end)], { lowFrom: 1, v: AUTO.lowV, must: true, max: 19 });
    }
    if (kind === 'gate') { // 沿門洞的軸：從外面 → 穿過 → 出去，一路平視看前面
      const g = near[Math.floor(R.next() * near.length)], near0 = Math.hypot(g.x1 - e[0], g.y1 - e[1]) < Math.hypot(g.x0 - e[0], g.y0 - e[1]), ends = [[g.x0, g.y0], [g.x1, g.y1]], out = (p, q) => view([...q, w.ground(...q) + AUTO.low + 2, lookAt([...p, 0], [...q, 0]).yaw, 184]).house >= 0.08;
      const flip = [near0, !near0].find(z => out(ends[z ? 1 : 0], ends[z ? 0 : 1])); if (flip === undefined && !empty) return miss(kind, { label: '門洞' }), null; // 出口要看得到房子：不准穿到城外對著空地
      const a = ends[flip ? 1 : 0], b = ends[flip ? 0 : 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], h = (x, y) => Math.min(g.top, w.ground(x, y) + AUTO.low), at = d => { const x = a[0] + u[0] * d, y = a[1] + u[1] * d; return [x, y, h(x, y)]; };
      const s = { kind: 'gate', label: '門洞', tier: 2, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, z: g.g + 5, R: 6, H: 10, front: 0, spread: 180, g: g.g };
      return { kind, s, wps: [at(0), at(L / 2), at(L)], look: (_, p) => { const q = at(Math.max(L / 2, clamp((p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1], -30, L) + 22)); return [q[0], q[1], g.g + 5]; }, lowFrom: 1, v: AUTO.lowV, must: true, max: 19 };
    }
    const o = walkers[Math.floor(R.next() * walkers.length)], n = Math.hypot(o.vx, o.vy) || 1, wait = t - clock, ahead = k => { const sec = Math.min(k + wait, o.secs); return [o.x + o.vx * sec, o.y + o.vy * sec]; }; // 跟路人：在他身後 9 格、離地 4.5 格，看著他的背；wait：這一招幾秒後才開始；走到路徑終點（secs）就停在那裡
    const back = k => { const [x, y] = ahead(k); return [x - (o.vx / n) * 9, y - (o.vy / n) * 9, w.ground(x, y) + 4.5]; };
    return { kind: 'follow', s: { kind: 'walker', label: '路人', tier: 1, x: o.x, y: o.y, z: w.ground(o.x, o.y) + 1, R: 1.5, H: 2, front: 0, spread: 180, g: w.ground(o.x, o.y) }, chase: back, look: k => { const [x, y] = ahead(k); return [x, y, w.ground(x, y) + 1.2]; }, wps: [back(6)], v: 11, must: true, max: 12 };
  }

  // 走一遍：每秒一步，速度往下一個帶路點靠（限加速度），前面 1～4 秒會撞的先爬升、爬不及就放慢；回傳控制點 [x, y, 高, 偏航, 俯仰]，不行回 null
  const stride = (c, u) => { const i = Math.floor(u); return clamp(0.25 / Math.max(...[0, 1, 2].map(k => dist(c[i + k + 1], c[i + k]))), 0.0125, 0.1); }; // 撞不撞：每走四分之一格查一次（這一段最快不超過相鄰控制點的差）
  function* fly(m, from) {
    let p = from.q.slice(0, 3), v = from.v.slice(0, 3), j = 0, done = false; const path = [];
    for (let n = 0; n < m.max && !done; n++) {
      yield;
      if (m.chase) m.wps[0] = m.chase(n + 1);
      const top = Math.min(clamp(AUTO.flow * dist(p, m.look(n, p)), 3, AUTO.vMax), 5 + 0.7 * Math.max(0, p[2] - w.ground(p[0], p[1])), j >= (m.lowFrom ?? 0) ? m.v ?? 99 : 99);
      while (j < m.wps.length - 1 && Math.hypot(m.wps[j][0] - p[0], m.wps[j][1] - p[1]) < Math.max(3, Math.hypot(v[0], v[1]) * 1.1)) j++;
      const g = m.wps[j], d = dist(g, p), last = j === m.wps.length - 1;
      const sp = last && !m.chase ? clamp(0.6 * d, AUTO.vMin * 2, top) : top;
      let want = g.map((x, k) => ((x - p[k]) / Math.max(d, 1e-3)) * sp);
      if (Math.abs(want[2]) > AUTO.climb) want = want.map(x => (x * AUTO.climb) / Math.abs(want[2]));
      let up = -Infinity;
      for (let k = 0.5; k <= 4; k += 0.5) { const a = Math.min(k, 1), x = p[0] + v[0] * a + want[0] * (k - a), y = p[1] + v[1] * a + want[1] * (k - a); up = Math.max(up, (w.floor(x, y, p[2]) + 0.6 - p[2]) / k); }
      if (up > want[2]) { if (up > AUTO.climb) { want[0] *= AUTO.climb / up; want[1] *= AUTO.climb / up; } want[2] = Math.min(up, AUTO.climb); }
      const [vx, vy] = railStep([v[0], v[1]], [want[0], want[1]], Math.max(1.2, top / AUTO.ramp)), [vh] = railStep([v[2]], [want[2]], AUTO.climbAccel);
      v = [vx, vy, vh]; p = p.map((x, k) => x + v[k]);
      const lack = w.floor(...p) + 0.3 - p[2]; if (lack > 0 && lack < 3) { p[2] += lack; v[2] += lack; } // 差一點點：這一步多爬一些
      if (!legal(w, p)) return null;
      path.push(p);
      done = last && !m.chase && d < Math.max(4, Math.hypot(...v) * 1.3) && path.length >= 5; // 還在動就接下一招：招與招之間不慢下來等
    }
    if (m.must ? !(done || (m.chase && dist(p, m.wps[0]) < 9)) : path.length < 5) return null;
    // 控制點之間掠過屋角：把那附近的點抬高一點再看，抬超過 4 格就換一招
    const head = rail.last().map(q => q.slice(0, 3)), bump = path.map(() => 0);
    for (let round = 0, hit = true; hit; round++) {
      if (round > 3) return null;
      yield; hit = false; const c = [...head, ...path];
      for (let u = 0, n = 0; u < c.length - 3; u += stride(c, u)) {
        if (++n % 80 === 0) yield;
        const q = railAt(c, u), lack = w.floor(...q) + 0.05 - q[2]; if (!(lack > 0)) continue;
        hit = true;
        for (const i of [Math.floor(u) - 2, Math.floor(u) - 1, Math.floor(u)]) if (i >= 0 && i < path.length && bump[i] < lack + 0.4) { path[i][2] += lack + 0.4 - bump[i]; bump[i] = lack + 0.4; if (bump[i] > 4) return null; }
      }
    }
    // 看哪裡：偏航、俯仰各自限速、限加速度（先加目標自己的轉速，所以環繞時主體不會落後出框）
    const out = [], want = [from.q, ...path].map((q, k) => (k <= m.hold ? { yaw: from.q[3], pitch: from.q[4] } : lookAt(q, m.look(k, q)))); // hold：先不轉頭幾秒（貼著地圖邊時，一轉就會露白）
    let yaw = from.q[3], pitch = from.q[4], vy = from.v[3], vp = from.v[4], seen = 0, blind = 0, blindMax = 0, wall = 0, slow = 0, bare = barren, bareMax = 0, house = 0;
    const ease = (e, feed, rate, a) => clamp(feed + Math.sign(e) * Math.min(0.5 * Math.abs(e), Math.sqrt(1.6 * a * Math.abs(e))), -rate, rate);
    for (let k = 1; k < want.length; k++) {
      [vy] = railStep([vy], [ease(turn(yaw, want[k - 1].yaw), turn(want[k - 1].yaw, want[k].yaw), AUTO.yawRate, AUTO.yawAccel)], AUTO.yawAccel); yaw += vy;
      out.push([...path[k - 1], yaw, 0]);
    }
    const lows = out.map(q => w.pitchMin(q, q[3]) + AUTO.blank); for (let k = lows.length - 2; k >= 0; k--) lows[k] = Math.max(lows[k], lows[k + 1] - 3.5); // 後面要壓低的，提早用每秒 3.5° 慢慢壓
    for (let k = 0; k < out.length; k++) {
      yield;
      const lo = Math.max(...lows.slice(k, k + 2)), prev = Math.max(want[k].pitch, lo), next = Math.max(want[k + 1].pitch, lo);
      [vp] = railStep([vp], [ease(prev - pitch, next - prev, AUTO.pitchRate, AUTO.pitchAccel)], AUTO.pitchAccel); pitch += vp; out[k][4] = pitch;
      const see = view(out[k]), through = m.kind === 'gate' && k < out.length - 1; if (!through && see.near >= 0.25) return null;
      const q = out[k], ok = m.kind === 'gate' || m.kind === 'follow' ? Math.abs(turn(q[3], want[k + 1].yaw)) < 9 : inFrame(w, q, q[3], q[4], m.s);
      house += see.house / out.length; bare = see.house < 0.08 && !(ok && see.sky < 0.7 && (m.kind !== 'gate' || (Math.hypot(m.s.x - q[0], m.s.y - q[1]) < 45 && Math.abs(turn(q[3], lookAt(q, [m.s.x, m.s.y, m.s.z]).yaw)) < 9))) ? bare + 1 : 0; bareMax = Math.max(bareMax, bare); if (!empty && bare > (bare === k + 1 + barren ? 8 : 5)) return null; // 三秒都看不到像樣的房子、也看不到主體＝只剩牆、天空、地板：算次等，沒別的才用；五秒以上不收，起點本來就空的寬到八秒（不然卡在空地上每條出路都不合格）（正對著城門飛過去時，城門就是主體）；收尾停在空的地方也算次等
      if (ok) { seen++; blind = 0; } else blindMax = Math.max(blindMax, ++blind);
      wall = (m.kind !== 'gate' || k === out.length - 1) && walled(w, q, q[3], q[4]) >= 3 ? wall + 1 : 0; slow = Math.hypot(...path[k].map((x, i) => x - (path[k - 1] ?? from.q)[i])) < 0.8 ? slow + 1 : 0;
      if (wall > 1 || slow > 1 || (wall && k === out.length - 1)) return null; // 貼著牆看、停住兩秒、收尾對著牆的不要
    }
    const all = [...rail.last(), ...out]; let clean = false, at = 0; // 起點本來就看得到黑地：給 4 秒離開，乾淨之後就不准再看到
    for (let n = 0; n < (all.length - 3) * 80; n++) { if (n % 20 === 0) yield; if (n % 4 && n < at) continue; const q = railAt(all, n / 80); if (n % 20 === 0 && (n >= 160 || stats.moves)) { if (!dark(q)) clean = true; else if (clean || n >= 320) return null; } if (n >= at) { if (!legal(w, q)) return null; at = n + Math.floor(80 * stride(all, n / 80)); } if ((n % 4 === 0 && !w.clear(q, q[3], q[4] - (n < 80 ? 0.1 : 0.8)))) return null; } // 撞不撞每四分之一格、露白每 1/20 秒
    const exit = yield* coast(all, false, true); if (!exit.ok) return null; // 收尾的地方一定接得了保底那一招：後面排不出來也不會撞、不會露白、不會停死
    return { m, out, seen: seen / out.length, blind: blindMax, bare, weak: !empty && (bareMax > 3 || bare > 1), house, exit: exit.out };
  }
  // 保底：從控制點 c 的尾巴往 16 個方向慢慢飄、頭轉向最近又不用大轉頭的主體，驗 8 秒都行的第一個就用（只飛前 4 秒，後 4 秒留著：再排不出來也接得下去）；速度不低於 vMin，所以畫面不會停死
  // choosy：順便看畫面（黑地、貼臉、對牆、有沒有房子），分幀做；不給就只求走得通（收尾檢查、來不及時用，很便宜）
  // 開場朝城外（前方 40° 內一個主體都沒有）：趁低頭先轉向靠城中央的主體，轉到差不多、慢下來了才接第一招；轉不成（會露白、撞到）就照原本的保底
  function about() {
    const q = rail.last().at(-1); if (subs.some(o => Math.abs(turn(q[3], lookAt(q, eyeOn(o)).yaw)) < 40)) return null;
    const s = subs.reduce((a, b) => (Math.hypot(b.x - mid[0], b.y - mid[1]) < Math.hypot(a.x - mid[0], a.y - mid[1]) ? b : a)), out = []; let p = q.slice(0, 3), yaw = q[3], pitch = q[4], vy = 0, vp = 0, v = [0, 0, 0];
    for (let n = 0; n < 12; n++) {
      const left = turn(yaw, lookAt(p, eyeOn(s)).yaw); if (n > 2 && Math.abs(left) < 25 && Math.abs(vy) <= AUTO.yawRate) break;
      [vy] = railStep([vy], [clamp(0.5 * left, -AUTO.openYaw, AUTO.openYaw)], AUTO.openAccel); yaw += vy;
      [vp] = railStep([vp], [clamp(Math.max(AUTO.openPitch + 4, w.pitchMin(p, yaw) + AUTO.blank) - pitch, -AUTO.pitchRate, AUTO.pitchRate)], AUTO.pitchAccel); pitch += vp;
      v = railStep(v, [0, 0, 1.5], 1.5); p = p.map((x, k) => x + v[k]); out.push([...p, yaw, pitch]);
    }
    const all = [...rail.last(), ...out]; for (let n = 0; n < (all.length - 3) * 20; n++) { const r = railAt(all, n / 20); if (!legal(w, r) || !w.clear(r, r[3], r[4])) return null; }
    return { m: { kind: 'drift', s }, out, seen: 0, blind: 0 };
  }
  const rest = (c, choosy = false, calm = false) => { const g = coast(c, choosy, calm); let r; do r = g.next(); while (!r.done); return r.value; };
  function* coast(c, choosy, calm = false) {
    const q0 = c.at(-1), v0 = q0.map((x, k) => x - c.at(-2)[k]), lost = !calm && Boolean(stuckOn.all), cost = o => (lost ? Math.hypot(o.x - mid[0], o.y - mid[1]) : Math.hypot(o.x - q0[0], o.y - q0[1]) + 0.7 * Math.abs(turn(q0[3], lookAt(q0, eyeOn(o)).yaw))), tries = lost ? Math.round(stuckOn.all / 6) : 0, near = [...subs].sort((a, b) => cost(a) - cost(b)), s = near[Math.floor(tries / 3) % near.length], to = tries > 2 ? [s.x, s.y] : mid, pace = lost ? 5 : 2, head = lost ? Math.atan2(to[0] - q0[0], to[1] - q0[1]) / DEG : Math.atan2(v0[0], v0[1]) / DEG; // lost：整輪都排不出招＝卡在死角，往城中央快一點升上去（已經高過 38 格就往下降）、頭也轉向靠城中央的主體：在角落老看著外側那棟，其他的都在背後，永遠排不出來；每失敗三輪換一個主體飛過去（維因斯中央是座山，一直往中央會繞著它打轉）
    let most = { ok: false, out: [] }, spareWall = null; const facing = lost || walled(w, q0, q0[3], q0[4]) >= 3; // 正對著牆：先往上爬，越過去再說
    for (const hold of [0, 1, 2]) for (const up of lost && q0[2] - w.ground(q0[0], q0[1]) > 38 ? [-3, -1.5, 0, 1.2] : facing ? [4, 1.2, 0, -1.5] : [1.2, 0, 3, -1.5]) for (let k = 0; k < 16; k += hold ? 1 : 2) { yield; // hold：轉頭會露白就先不轉（1），再不行就低頭看下面（2）
      const th = (head + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 22.5) * DEG, want = [Math.sin(th) * pace, Math.cos(th) * pace, up], out = [];
      let p = q0.slice(0, 3), v = v0.slice(0, 3), yaw = q0[3], pitch = q0[4], vy = v0[3], vp = v0[4], good = true;
      for (let n = 0; n < 8 && good; n++) {
        v = railStep(v, want, 2.5); p = p.map((x, i) => x + v[i]); if (!legal(w, p)) { good = false; break; }
        const l = hold ? { yaw, pitch: q0[4] + (hold > 1 ? 14 : 0) } : lookAt(p, eyeOn(s));
        [vy] = railStep([vy], [clamp(0.4 * turn(yaw, l.yaw), -AUTO.yawRate, AUTO.yawRate)], AUTO.yawAccel); yaw += vy;
        [vp] = railStep([vp], [clamp(0.5 * (Math.max(l.pitch, w.pitchMin(p, yaw) + AUTO.blank) - pitch), -AUTO.pitchRate, AUTO.pitchRate)], AUTO.pitchAccel); pitch += vp;
        out.push([...p, yaw, pitch]);
      }
      const all = [...c.slice(-3), ...out]; for (let n = 0; good && n < (all.length - 3) * 40; n++) { if (n % 40 === 39) yield; const q = railAt(all, n / 40); good = legal(w, q) && (n % 5 > 0 || w.clear(q, q[3], q[4])); }
      if (!good) { if (out.length > most.out.length) most = { ok: false, s, out }; continue; }
      if (!choosy) return { ok: true, s, out };
      const sees4 = [0, 2, 4, 7].map(i => view(out[i])), black = !lit && [0, 1, 2, 3, 4, 5].some(i => dark(railAt(all, i + 0.99))), clean = sees4.every(fine) && !black && walled(w, out.at(-1), out.at(-1)[3], out.at(-1)[4]) < 3, house = Math.min(...sees4.map(v => v.house));
      if (clean && house >= 0.08) return { ok: true, s, out };
      const rank = (black ? -2 : 0) + (clean ? 1 : 0) + sees4[1].house + sees4[2].house + sees4[3].house; if (!spareWall || rank > spareWall.rank) spareWall = { ok: true, s, out, rank }; // 能走但對著牆、看得到黑地、或沒有房子：都沒有更好的才用，挑其中後段房子最多的
    }
    if (spareWall) return spareWall;
    return most.out.length ? most : { ok: false, s, out: [[q0[0], q0[1], Math.max(q0[2], w.floor(q0[0], q0[1], q0[2])), q0[3], q0[4]]] }; // 四面都不能走（起點在牆裡）：原地
  }
  let spare = [], stuckOn = {}, barren = 0;
  function drift(found = rest(rail.last())) {
    let r = found; stats.drifts++;
    if (!r.ok && !spare.length) r = rest(rail.last(), false, true);
    if (!r.ok && spare.length) r = { ...r, out: spare }; else if (!r.ok) stats.stuck++;
    spare = r.out.slice(4); r.out = r.out.slice(0, 4);
    return { m: { kind: 'drift', s: r.s }, out: r.out, seen: 0, blind: 0 };
  }
  const worth = g => g.seen + g.house - (g.weak ? 0.5 : 0);
  function* plan() {
    const from = rail.tail(), good = [], fails = { ...stuckOn }; let tried = 0, poor = null; // poor：主體看得少的，沒別的才用
    for (let k = 0; k < AUTO.tries * 4 && tried < AUTO.tries && good.length < (rush ? 1 : AUTO.keep); k++) {
      yield;
      const m = yield* draft(from, fails); if (!m) continue;
      tried++;
      m.hold = R.next() < 0.4 ? Math.ceil(R.range(0, 4)) : 0;
      const got = yield* fly(m, from); if (!got) fails[m.kind] = (fails[m.kind] ?? 0) + 1;
      if (got && (got.seen < 0.3 || got.weak)) { if (!poor || worth(got) > worth(poor)) poor = got; } else if (got) good.push([(0.15 + got.seen) ** 2 * (0.1 + Math.min(0.5, got.house)) * Math.exp(-Math.max(0, got.blind - 2) / 2), got]);
    }
    stats.tried += tried;
    if (!good.length) stuckOn = { all: (stuckOn.all ?? 0) + 6 }; else stuckOn = {}; // 上一輪整輪失敗：下一輪一開始就放寬
    return good.length ? pick(good) : poor?.seen > 0.12 ? poor : drift(yield* coast(rail.last(), true));
  }
  function commit({ m, out, seen, bare = 0, exit = [] }) {
    barren = m.kind === 'drift' ? 0 : Math.min(2, bare); // 上一招收尾已經空了幾秒，接著算；保底之後不接（再嚴就更排不出來，只會空更久）
    const at = rail.end(); for (const q of out) rail.push(q);
    now = m; if (m.kind !== 'drift') { stats.moves++; spare = exit; } // 這一招收尾驗過的那條退路留著：之後排不出來、別的保底也找不到時就走它
    out.forEach((q, k) => { const d = Math.hypot(m.s.x - q[0], m.s.y - q[1]); if (d >= Math.min(AUTO.far, farthest() * 0.7)) farAt = at + k; if (d <= Math.max(AUTO.near, closeTo(m.s) * 1.3)) nearAt = at + k; });
    if (!opening && m.kind !== 'drift') opening = `${table?.map ?? ''}:${m.s.label}`;
    const rec = { n: stats.moves, t: at, T: out.length, kind: m.kind, name: KIND[m.kind], subject: m.s.label, seen: +seen.toFixed(2), focus: '全清楚' };
    queue.push(rec); log.push(rec); if (log.length > AUTO.log) log.shift();
  }
  function work(budget) { job ??= plan(); for (load = 0; load < budget; load++) { const r = job.next(); if (r.done) { job = null; commit(r.value); return; } } }
  return {
    seed, subjects: () => subs, opening: () => opening, log: () => log.slice(),
    // 接手：state { eye, vel, yaw, pitch }；先飄兩秒（排第一招的時間），所以按下的那一幀就在動、也不卡
    start(state, t) {
      const fresh = subs.filter(s => s.tier >= 2 && !avoid.includes(`${table?.map ?? ''}:${s.label}`)); if (fresh.length) now = { kind: 'drift', s: fresh[Math.floor(R.next() * fresh.length)] };
      t0 = t; farAt = nearAt = 0;
      let e = [...state.eye], v = [...state.vel, 0, 0];
      for (let k = 0; k < 48; k++) { // 起點在牆裡、框外、或抬頭就露白：往上、往城中央挪到能飛的地方（畫面由呼叫端用滑的蓋過去）
        const p = k ? fit([state.eye[0] + (mid[0] - state.eye[0]) * (k / 40), state.eye[1] + (mid[1] - state.eye[1]) * (k / 40), state.eye[2] + (k % 6) * 5]) : e;
        rail = createRail([...p, state.yaw, Math.max(state.pitch, w.pitchMin(p, state.yaw) + AUTO.blank)], v);
        if (legal(w, p) && rest(rail.last()).ok) break;
        e = p; v = [0, 0, 0, 0, 0];
      }
      const back = about(); if (back) { commit(back); now = null; return; }
      const first = drift(); spare = [...first.out.slice(2), ...spare]; first.out.length = Math.min(2, first.out.length); // 開頭只飄兩秒，第一招一排好就接上
      commit(first); now = null;
    },
    sample(t) {
      const x = t - t0;
      const left = rail.end() - x, budget = Math.max(1, Math.min(0.1, x - clock) * AUTO.rate); clock = x; rush = left < 2.5;
      if (left < AUTO.lead || log.at(-1)?.kind === 'drift') work(rush ? budget * 3 : budget);
      if (rail.end() - x < 0.2) { stats.drains++; if (job) job = null; commit(drift()); } // 排不及：先用保底接住，不等
      while (queue.length > 1 && queue[1].t <= x) queue.shift();
      const q = rail.at(x), v = rail.speed(x), rec = queue[0];
      return { eye: q.slice(0, 3), vel: v.slice(0, 3), yaw: q[3], pitch: q[4], kind: rec.kind, subject: rec.subject, rec };
    },
    diagnostics: () => ({ seed, ...stats, subjects: subs.length, gates: gates.length, kind: queue[0]?.kind ?? null, subject: queue[0]?.subject ?? null }),
  };
}
