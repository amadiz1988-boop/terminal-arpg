// G8L-211 氣象三之二：龍捲風把怪物和東西捲進去（只有畫面：不改怪物真正的位置、血量、掛機；不打網路、不輪詢）。
// 樣子＝f(事件, 伺服器時間, 編號)：每個編號一趟趟重來「吸著在地上滑 → 離地繞圈、越升越高圈越大、翻滾 → 甩出去 → 落地彈一下」，任何時候進場都一樣；LOOP 秒整數趟，繞回來不跳。
// 每格 2 次繪製：① 漏斗之前畫實心的（怪物＋大小物件，寫深度），漏斗接著畫，所以轉到後面真的被塵壁蓋住；② 漏斗之後一次畫完半透明的（殘影、外圍碎屑、地上往中心拉的塵線）。第 4 級只剩 ①。
// 大件算一次大家用：形狀開事件時建好一份頂點，每格只送每件的位置和轉角（最多 24 件，CPU 算）；碎屑和塵線全在頂點著色器裡算。
import { landKeep, FUNNELS, HEAD, LIGHT, LOOP, VS_COMMON, eyeOf, funnelLevel, funnelShape, kit, leadOf, loopTime, noiseTexture, progressOf, smooth } from './odin-gfx-funnel.mjs';
const NL = JSON.parse('"\\n"'), TAU = Math.PI * 2, mix = (a, b, t) => a + (b - a) * t, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
// 每一級：mobs 怪物、big 大件（沒有怪物時；有怪物時最多 2 件）、mid 中層、fly 外圍碎屑、ray 地上塵線、gust 掠過主角身上的沙粒
export const DEBRIS_TIERS = Object.freeze([
  Object.freeze({ mobs: 5, big: 5, mid: 14, fly: 90, ray: 64, gust: 30 }), Object.freeze({ mobs: 4, big: 4, mid: 10, fly: 56, ray: 40, gust: 20 }),
  Object.freeze({ mobs: 3, big: 3, mid: 6, fly: 26, ray: 20, gust: 10 }), Object.freeze({ mobs: 2, big: 3, mid: 0, fly: 0, ray: 0, gust: 0 }),
]);
const MOBS = 5, BIG = 5, MID = 14, ALL = MOBS + BIG + MID, SEGS = 4; export const ITEMS = ALL; // 編號固定：0～4 怪物、5～9 大件、10～23 中層
// 每種漏斗的尺度：reach 風場、high 捲多高、thing 物件大小、quick 轉多快
const KIND = Object.freeze({ tornado: Object.freeze({ reach: 1, high: 1, thing: 1, quick: 1, mobs: 1 }), spout: Object.freeze({ reach: 0.8, high: 0.85, thing: 1, quick: 1.1, mobs: 1 }), devil: Object.freeze({ reach: 0.34, high: 0.36, thing: 0.4, quick: 1.35, mobs: 0 }) });
// 一趟：want 幾秒一趟、slide 滑、orbit 繞、start 從多遠被吸來、near 貼多近、wide 頂端多大圈、top 升多高、quick 每秒幾弧度（越小件越快、越靠中心越快）
const LANE = Object.freeze({
  mob: Object.freeze({ want: 12, slide: [1.9, 2.5], orbit: [4.6, 5.8], start: [8.5, 12], near: [3.3, 4.3], wide: [5.2, 7.2], top: [7, 12], quick: [2.5, 3] }),
  big: Object.freeze({ want: 12.5, slide: [2.2, 2.8], orbit: [5, 6.2], start: [8, 12], near: [3.4, 4.4], wide: [5.4, 7.8], top: [6, 12], quick: [2.1, 2.6] }),
  mid: Object.freeze({ want: 10, slide: [1.1, 1.6], orbit: [3.6, 4.8], start: [6, 11], near: [2.3, 3.8], wide: [3.8, 8.5], top: [6, 19], quick: [3.2, 4.4] }),
});
const GRAVITY = 17, HOP = 0.46, REST = 0.9; // 格／秒²、落地彈一下幾秒、躺多久才淡掉
const hash = (...n) => { let h = 0x9e3779b9; for (const x of n) { h = Math.imul(h ^ (x | 0), 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16; } return (h >>> 0) / 4294967296; };
const idNumber = id => { const n = Number(id); if (Number.isFinite(n)) return n | 0; let h = 0; for (const c of String(id)) h = Math.imul(h, 31) + c.charCodeAt(0) | 0; return h; };

// ---- 一趟的路線。前兩段用極座標（繞著漏斗的軸），回 { r 半徑, a 角度, y 離地, w 角速度, vr, vy }；接縫處位置與速度都連續
function swirl(L, s) {
  if (s < L.slide) { const x = s / L.slide, e = x * x * (3 - 2 * x); return { r: mix(L.start, L.near, e), a: L.a0 - L.quick * L.slide * x * x * x / 3, y: 0, w: L.quick * x * x, vr: 0, vy: 0 }; }
  const z = Math.min(1, (s - L.slide) / L.orbit); // 升高時圈越大、轉得越慢（裡圈快、外圈慢才看得出在轉）
  return { r: mix(L.near, L.wide, z * z), a: L.a0 - L.quick * (L.slide / 3 + L.orbit * (z - 0.28 * z * z)), y: L.top * z * z * (2 - z), w: L.quick * (1 - 0.56 * z), vr: (L.wide - L.near) * 2 * z / L.orbit, vy: L.top * (4 * z - 3 * z * z) / L.orbit };
}
function lane(kind, name, seed, ...more) { const L = LANE[name], K = KIND[kind], pick = (key, i) => mix(...L[key], hash(seed, i, ...more)); return { slide: pick('slide', 1), orbit: pick('orbit', 2), start: pick('start', 3) * K.reach, near: pick('near', 4) * K.reach, wide: pick('wide', 5) * K.reach, top: pick('top', 6) * K.high, quick: pick('quick', 7) * K.quick, a0: hash(seed, 8, ...more) * TAU, seed: hash(seed, 9, ...more) }; }
// 極座標 → 世界：軸會彎，塵壁上寬下窄，所以圈要跟著讓開
function world(G, p) { const h = clamp(p.y / G.H), c = G.axis(h), r = p.r + Math.max(0, G.radius(h) - G.radius(0)), x = Math.cos(p.a), z = Math.sin(p.a); return { x: c[0] + x * r, y: p.y, z: c[1] + z * r, c, vx: x * p.vr + z * r * p.w, vy: p.vy, vz: z * p.vr - x * r * p.w }; }
const spinOf = (L, s, end) => { const t = Math.min(s, end); return t < L.slide ? L.slide * (t / L.slide) ** 3 / 3 : L.slide / 3 + t - L.slide; };

// 同一趟的路線、放手那一刻，一趟只算一次（純粹省算：清掉也得到一樣的答案）
const memo = new Map();
function plan(event, name, id, group, i, lap) {
  const key = group * 100 + i, m = memo.get(key); if (m && m.event === event && m.lap === lap && m.start === event.start) return m;
  const n = { event, lap, start: event.start, L: lane(event.kind, name, id, group, i, lap), from: null }; memo.set(key, n); return n;
}
// 幽靈怪與物件（event 裡第 i 件）這一刻在哪裡：null＝這一刻不在場。groundAt(x, z)＝那一格地面高（往上為正），不給就當平地
// G＝這一刻的漏斗（一格只算一次，大家共用）
export function debrisAt(event, name, i, now, groundAt = null, G = funnelShape(event, now)) {
  const K = KIND[event?.kind]; if (!K || !G || !LANE[name]) return null;
  const laps = Math.floor(LOOP / LANE[name].want), period = LOOP / laps, id = idNumber(event.id ?? event.start / 1000), group = { mob: 1, big: 2, mid: 3 }[name];
  const phase = loopTime(now) / period + (i * 0.618 + hash(id, group)) % 1, s = (phase - Math.floor(phase)) * period, lap = Math.floor(phase) % laps, trip = plan(event, name, id, group, i, lap), L = trip.L, out = L.slide + L.orbit;
  const began = progressOf(event, now - s * 1000), ends = progressOf(event, now + (period - s) * 1000) ?? 1; if (!(began > 0.07) || ends > 0.88) return null; // 漏斗成形前、開始消散後不再捲新的
  const flat = G.ground, floor = (x, z) => (groundAt ? (groundAt(x, z) ?? flat) : flat) - flat;
  if (s < out) {
    const q = swirl(L, s), p = world(G, q), z = clamp((s - L.slide) / L.orbit * 3); if (z < 1) p.y += floor(p.x, p.z) * (1 - z);
    return { ...p, w: q.w, stage: s < L.slide ? 'slide' : 'orbit', turn: spinOf(L, s, out), fade: smooth(0, 0.5, s), squash: 1, seed: L.seed, lap, pull: s < L.slide ? s / L.slide : 1 };
  }
  // 甩出去：從放手那一刻的位置和速度算拋物線（放手那一刻的漏斗重算一次，所以隨時可以重來）
  const from = trip.from ??= world(funnelShape(event, now - (s - out) * 1000) ?? G, swirl(L, out)), t = s - out, dx = from.vx, dz = from.vz;
  let fall = (from.vy + Math.sqrt(from.vy ** 2 + 2 * GRAVITY * from.y)) / GRAVITY; const down = floor(from.x + dx * fall, from.z + dz * fall); fall = (from.vy + Math.sqrt(Math.max(0, from.vy ** 2 + 2 * GRAVITY * (from.y - down)))) / GRAVITY;
  const air = Math.min(t, fall), slow = clamp((t - fall) / HOP), hop = t > fall, far = air + 0.22 * HOP * (slow * (2 - slow)), end = fall + HOP;
  const x = from.x + dx * far, z = from.z + dz * far, y = hop ? floor(x, z) + 1.3 * K.thing * 4 * slow * (1 - slow) : from.y + from.vy * t - GRAVITY * t * t / 2;
  if (t > end + REST) return null;
  return { x, y, z, c: from.c, vx: hop ? 0 : dx, vy: hop ? 0 : from.vy - GRAVITY * t, vz: hop ? 0 : dz, w: 0, stage: hop ? 'land' : 'throw', turn: spinOf(L, s, out + end), fade: 1 - smooth(end + 0.3, end + REST, t), squash: hop ? 1 - 0.35 * Math.exp(-((t - fall) * 9)) * Math.cos((t - fall) * 22) : 1, seed: L.seed, lap, pull: 1 };
}

// 一隻從地上被捲走的（當地的怪，odin-wild-mobs.mjs）：從牠當下的位置接上繞圈的路線，飛夠了甩出去，落地。回 at(now)＝{ x, y（離地）, z, turn, stage }；落地之後 stage 'down'
export function rideOf(event, id, at, now0) {
  const G0 = funnelShape(event, now0), K = KIND[event?.kind]; if (!G0 || !K) return null;
  const L = { ...lane(event.kind, 'mob', idNumber(event.id ?? event.start / 1000), idNumber(id), Math.floor(now0 / 1000)) }, dx = at.x - G0.at.pos[0], dz = at.z - G0.at.pos[1]; L.start = Math.max(L.near + 0.5, Math.hypot(dx, dz)); L.a0 = Math.atan2(dz, dx); L.slide = Math.min(L.slide, 1.6);
  const out = L.slide + L.orbit; let from = null;
  return now => {
    const s = (now - now0) / 1000, G = funnelShape(event, now); if (s < out && G) { const q = swirl(L, s), w = world(G, q); return { x: w.x, y: w.y, z: w.z, turn: spinOf(L, s, out) * 5, stage: s < L.slide ? 'slide' : 'orbit' }; }
    from ??= { ...world(funnelShape(event, Math.min(now, now0 + out * 1000)) ?? G0, swirl(L, Math.min(s, out))), s: Math.min(s, out) }; const t = s - from.s, fall = (from.vy + Math.sqrt(from.vy ** 2 + 2 * GRAVITY * Math.max(0, from.y))) / GRAVITY, k = Math.min(t, fall);
    return { x: from.x + from.vx * k, y: Math.max(0, from.y + from.vy * k - GRAVITY * k * k / 2), z: from.z + from.vz * k, turn: (spinOf(L, from.s, out) + k) * 5, stage: t < fall ? 'throw' : 'down', since: t - fall };
  };
}

// ---- 真的怪物：只回「畫的時候要偏移多少」。{ x, y, z 格（y 往上）, roll 弧度, squash }；不在被捲＝null（完全在原位）。
// mob：{ id, x, z, ground?, boss?, owner?, hitAt? }（x、z＝牠真正的位置）。頭目、有主人、三秒內被打的不捲；捲到一半被打就快快放回去。
export function createLift() {
  const held = new Map(); let owner = null;
  const LAP = 15, HOME = 1.9, CATCH = 12.5, BACK = 0.45; // 幾秒輪一次、飛回家幾秒、多近才被吸到、臨時放手幾秒歸位
  return {
    clear() { held.clear(); }, size: () => held.size,
    lift(mob, now, event) {
      const key = event ? `${event.id ?? ''}|${event.kind}|${event.start}` : ''; if (key !== owner) { held.clear(); owner = key; }
      const K = KIND[event?.kind]; if (!K?.mobs || !(progressOf(event, now) >= 0)) return null;
      const n = idNumber(mob.id), phase = loopTime(now) / LAP + hash(n, 77), s = (phase - Math.floor(phase)) * LAP, lap = Math.floor(phase) % Math.round(LOOP / LAP), busy = Boolean(mob.boss || mob.owner || now - (mob.hitAt ?? -Infinity) < 3000);
      const L = lane(event.kind, 'mob', idNumber(event.id ?? event.start / 1000), n, lap), out = L.slide + L.orbit, end = out + HOME + HOP; let h = held.get(mob.id);
      if (!h || h.lap !== lap) { // 每輪開頭決定一次：夠近、這輪輪到牠、沒有在忙
        const G = funnelShape(event, now - s * 1000), began = progressOf(event, now - s * 1000), ends = progressOf(event, now + (end - s) * 1000) ?? 1, dx = G ? mob.x - G.at.pos[0] : 0, dz = G ? mob.z - G.at.pos[1] : 0, far = Math.hypot(dx, dz);
        h = { lap, on: Boolean(G && !busy && s < end && began > 0.1 && ends < 0.88 && far < CATCH * K.reach * G.size && hash(n, lap, 5) < 0.8), start: far, a0: Math.atan2(dz, dx), off: null, last: null };
        if (held.size > 400) for (const [k, v] of held) if (v.lap !== lap && !v.last) held.delete(k);
        held.set(mob.id, h);
      }
      if (busy && h.on && s < end) { h.on = false; h.off = h.last && { ...h.last, at: now }; }
      if (!h.on) { const t = h.off ? (now - h.off.at) / 1000 / BACK : 1; if (!(t >= 0 && t < 1)) { h.off = h.last = null; return null; } const k = (1 - t) ** 2; return { x: h.off.x * k, y: h.off.y * k, z: h.off.z * k, roll: h.off.roll * k, squash: 1 }; }
      if (s >= end) { h.last = null; return null; }
      const G = funnelShape(event, now); if (!G) { h.last = null; return null; }
      Object.assign(L, { start: h.start, a0: h.a0, near: Math.min(L.near, Math.max(h.start, 2.4)) });
      const flat = G.ground, home = (mob.ground ?? flat) - flat; let p;
      if (s < out) { p = world(G, swirl(L, s)); if (s < L.slide) p.y = home; else { const z = clamp((s - L.slide) / L.orbit * 3); p.y += home * (1 - z); } }
      else if (s < out + HOME) { // 甩出去：順著原來的方向飛一段，繞回自己的位置落地
        const q = world(funnelShape(event, now - (s - out) * 1000) ?? G, swirl(L, out)), t = (s - out) / HOME, a = 2 * t ** 3 - 3 * t * t + 1, b = (t ** 3 - 2 * t * t + t) * HOME, c = 1 - a, g = 2 * (q.y - home + q.vy * HOME) / HOME ** 2, T = t * HOME;
        p = { x: a * q.x + b * q.vx + c * mob.x, z: a * q.z + b * q.vz + c * mob.z, y: q.y + q.vy * T - g * T * T / 2 };
      } else { const t = (s - out - HOME) / HOP; p = { x: mob.x, z: mob.z, y: home + 1.1 * 4 * t * (1 - t) }; }
      const land = clamp((s - out - HOME) / HOP), full = Math.round(spinOf(L, out + HOME, 1e9) * 3.1 / TAU) * TAU, whole = spinOf(L, out + HOME, 1e9), dir = L.seed < 0.5 ? -1 : 1; // 落地時剛好轉整數圈：站著回家
      return h.last = { x: p.x - mob.x, y: p.y - home, z: p.z - mob.z, roll: dir * full * Math.min(1, spinOf(L, s, out + HOME) / whole), squash: land > 0 ? 1 - 0.3 * Math.sin(land * Math.PI * 3) * (1 - land) : 1 };
    },
  };
}

// 站在旁邊的人被風帶到多少（只有畫面）：k 0～1（離中心 16 格起、4 格內全滿）、dir 風往哪吹（繞著轉＋往裡吸）、lean 往風的方向歪幾度（2～4 度，一陣一陣）、dust 身上蒙多少塵
export function gustOn(event, now, x, z, G = funnelShape(event, now)) {
  if (!G) return null; const dx = G.at.pos[0] - x, dz = G.at.pos[1] - z, d = Math.hypot(dx, dz) || 1, k = (1 - smooth(4, 16, d)) * G.look.dust * G.look.alpha, t = loopTime(now), w = TAU / LOOP;
  return k > 0.01 ? { k, dir: norm([dx * 0.45 - dz, 0, dz * 0.45 + dx]).filter((_, i) => i !== 1), lean: k * (2.9 + 0.75 * Math.sin(t * w * Math.round(5.2 / w)) + 0.35 * Math.sin(t * w * Math.round(11.7 / w))), dust: 0.32 * k } : null;
}

// ---- 形狀：程式畫的低面數小物，單位＝格（人約 1.9 格高）。中心在原點
const sub = (a, b) => a.map((x, i) => x - b[i]), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], norm = v => { const n = Math.hypot(...v) || 1; return v.map(x => x / n); };
function maker() {
  const v = [], stack = [p => p], put = p => stack[stack.length - 1](p);
  const tri = (a, b, c, col, two = false) => { const A = put(a), B = put(b), C = put(c), n = norm(cross(sub(B, A), sub(C, A))); for (const p of [A, B, C]) v.push([...p, ...n, ...col]); if (two) for (const p of [A, C, B]) v.push([...p, ...n.map(x => -x), ...col]); };
  const quad = (a, b, c, d, col, two) => { tri(a, b, c, col, two); tri(a, c, d, col, two); };
  const T = { v, tri, quad,
    at(pos, [rx, ry, rz] = [0, 0, 0], draw = () => {}) { const [a, b, c, d, e, f] = [rx, ry, rz].flatMap(x => [Math.cos(x), Math.sin(x)]), up = stack[stack.length - 1]; stack.push(([x, y, z]) => { [y, z] = [y * a - z * b, y * b + z * a]; [x, z] = [x * c + z * d, z * c - x * d]; [x, y] = [x * e - y * f, x * f + y * e]; return up([x + pos[0], y + pos[1], z + pos[2]]); }); draw(); stack.pop(); return T; },
    box(w, h, d, col, pos = [0, 0, 0], rot) { return T.at(pos, rot, () => { const x = w / 2, y = h / 2, z = d / 2, dark = col.map(c => c * 0.86); quad([-x, y, -z], [-x, y, z], [x, y, z], [x, y, -z], col); quad([-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z], dark); quad([-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z], col); quad([x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z], col); quad([x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z], dark); quad([-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z], dark); }); },
    // 一節一節的圓柱：rings＝[[高, 半徑, 顏色], …]；caps 兩頭封起來
    tube(n, rings, pos, rot, caps = true) { return T.at(pos ?? [0, 0, 0], rot, () => { const p = (k, i) => [Math.cos(i / n * TAU) * rings[k][1], rings[k][0], Math.sin(i / n * TAU) * rings[k][1]]; for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < n; i++) quad(p(k, i), p(k + 1, i), p(k + 1, i + 1), p(k, i + 1), rings[k][2]); if (caps) for (let i = 0; i < n; i++) { const a = rings.length - 1; tri([0, rings[0][0], 0], p(0, i), p(0, i + 1), rings[0][2]); tri([0, rings[a][0], 0], p(a, i + 1), p(a, i), rings[a][2]); } }); },
    ball(size, rough, seed, col, col2 = col) { const g = (1 + Math.sqrt(5)) / 2, P = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map((p, i) => norm(p).map((x, k) => x * size[k] * (1 - rough * hash(seed, i)))); [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]].forEach((f, i) => tri(P[f[0]], P[f[1]], P[f[2]], hash(seed, i, 3) < 0.5 ? col : col2)); return T; },
    // 飄著的布：中間拱起來的波浪
    cloth(w, d, wave, cols, n = 6) { for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) { const p = (a, b) => [(a / n - 0.5) * w, Math.sin(a / n * 7 + b * 0.8) * wave - (b / 3 - 0.5) ** 2 * wave * 2, (b / 3 - 0.5) * d]; quad(p(i, j), p(i, j + 1), p(i + 1, j + 1), p(i + 1, j), cols[i % cols.length], true); } return T; },
  };
  return T;
}
const WOOD = [0.5, 0.35, 0.21], WOOD2 = [0.62, 0.47, 0.3], BARK = [0.33, 0.24, 0.17], IRON = [0.3, 0.3, 0.32], LEAF = [0.3, 0.44, 0.15], LEAF2 = [0.42, 0.52, 0.2], SNOW = [0.9, 0.94, 1], SNOW2 = [0.76, 0.85, 0.96], RED = [0.72, 0.24, 0.17], CREAM = [0.9, 0.83, 0.68], STRAW = [0.7, 0.55, 0.32], ROCK = [0.58, 0.47, 0.35], ROCK2 = [0.66, 0.54, 0.4];
const branch = (T, len, tip) => { T.tube(5, [[-len / 2, 0.11, BARK], [0, 0.085, BARK], [len / 2, 0.035, BARK]], [0, 0, 0], [0, 0, 1.5]); for (const [x, a, l] of [[-0.18, 0.8, 0.42], [0.1, -0.9, 0.36], [0.26, 0.7, 0.3]]) { T.tube(4, [[0, 0.05, BARK], [len * l, 0.02, BARK]], [x * len, 0, 0], [0, a * 2, a]); if (tip) for (let k = 0; k < 3; k++) T.at([x * len - Math.sin(a) * len * l * (0.6 + k * 0.2), Math.cos(a) * len * l * (0.6 + k * 0.2), (k - 1) * 0.12], [k, a + k * 2, k * 1.3], () => T.quad([-0.17, 0, 0], [0, 0, 0.11], [0.2, 0.04, 0], [0, 0, -0.11], tip[k % tip.length], true)); } };
const barrel = (T, r = 0.42, h = 1.15) => T.tube(18, [[-h / 2, r * 0.8, WOOD], [-h * 0.3, r * 0.96, IRON], [-h * 0.22, r, WOOD2], [h * 0.22, r, IRON], [h * 0.3, r * 0.96, WOOD], [h / 2, r * 0.8, WOOD2]]);
const tumble = (T, R) => { for (let k = 0; k < 13; k++) { const n = 9, rr = R * mix(0.7, 1, hash(k, 1)), a = [hash(k, 2) * TAU, hash(k, 3) * TAU, hash(k, 4) * TAU], w = R * 0.045; T.at([0, 0, 0], a, () => { for (let i = 0; i < n; i++) { const p = (j, s) => { const t = j / n * TAU, q = rr * (1 + 0.16 * Math.sin(t * 3 + k)); return [Math.cos(t) * q, s * w + 0.14 * R * Math.sin(t * 2 + k), Math.sin(t) * q]; }; T.quad(p(i, -1), p(i, 1), p(i + 1, 1), p(i + 1, -1), k % 3 ? STRAW : [0.52, 0.39, 0.22], true); } }); } };
const fish = (T, L, back, belly) => { const R = [[-0.5, 0.02], [-0.32, 0.12], [-0.05, 0.2], [0.22, 0.17], [0.42, 0.08], [0.5, 0.015]], n = 8, p = (k, i) => { const a = i / n * TAU; return [R[k][0] * L, Math.sin(a) * R[k][1] * L, Math.cos(a) * R[k][1] * L * 0.55]; };
  for (let k = 0; k < R.length - 1; k++) for (let i = 0; i < n; i++) T.quad(p(k, i), p(k, i + 1), p(k + 1, i + 1), p(k + 1, i), i < n / 2 ? back : belly);
  T.quad([-0.46 * L, 0, 0], [-0.74 * L, 0.2 * L, 0.04 * L], [-0.62 * L, 0, 0], [-0.74 * L, -0.2 * L, -0.04 * L], back, true); T.tri([-0.12 * L, 0.18 * L, 0], [-0.2 * L, 0.33 * L, 0], [0.14 * L, 0.18 * L, 0], back, true); for (const s of [-1, 1]) T.quad([0.36 * L, 0.05 * L, s * 0.075 * L], [0.39 * L, 0.08 * L, s * 0.068 * L], [0.42 * L, 0.05 * L, s * 0.055 * L], [0.39 * L, 0.02 * L, s * 0.068 * L], [0.04, 0.04, 0.05], true); };
const SHAPES = Object.freeze({
  fence: T => { for (const x of [-0.8, 0.8]) T.box(0.16, 1.3, 0.16, WOOD, [x, 0, 0]); for (const y of [-0.15, 0.33]) T.box(2, 0.17, 0.07, WOOD2, [0, y, 0.1], [0, 0, y * 0.12]); },
  barrel: T => barrel(T), bucket: T => barrel(T, 0.22, 0.42),
  planks: T => { for (let k = 0; k < 4; k++) T.box(1.9 - k * 0.13, 0.08, 0.3, k % 2 ? WOOD : WOOD2, [k * 0.05, 0, k * 0.33 - 0.5], [0, 0.03 * k, 0]); for (const x of [-0.55, 0.55]) T.box(0.16, 0.08, 1.35, WOOD, [x, -0.09, 0]); },
  plank: T => T.box(1.15, 0.07, 0.24, WOOD2), stick: T => branch(T, 1.1, null), branch: T => branch(T, 2.2, [LEAF, LEAF2]), twig: T => branch(T, 1, [LEAF2, LEAF]),
  leaves: T => { for (let k = 0; k < 7; k++) T.at([hash(k, 1) - 0.5, hash(k, 2) - 0.5, hash(k, 3) - 0.5].map(x => x * 0.75), [k, k * 2.1, k * 0.7], () => T.quad([-0.2, 0, 0], [0, 0.03, 0.12], [0.22, 0, 0], [0, 0.03, -0.12], k % 2 ? LEAF : LEAF2, true)); },
  tumble: T => tumble(T, 0.75), weed: T => tumble(T, 0.36), rock: T => T.ball([0.62, 0.48, 0.55], 0.32, 5, ROCK, ROCK2), stone: T => T.ball([0.3, 0.22, 0.26], 0.35, 9, ROCK2, ROCK),
  cactus: T => { const G = [0.3, 0.46, 0.24], H = [0.36, 0.53, 0.28]; T.tube(7, [[-0.9, 0.17, G], [0.7, 0.21, H], [0.9, 0.1, G]]); for (const s of [-1, 1]) { T.tube(6, [[0, 0.11, G], [0.42, 0.12, H]], [0, s * 0.12, 0], [0, 0, -s * 1.57]); T.tube(6, [[0, 0.12, H], [0.45, 0.12, G], [0.55, 0.05, H]], [s * 0.42, s * 0.12, 0]); } },
  sheet: T => T.cloth(1.7, 1.2, 0.17, [[0.78, 0.64, 0.42], [0.7, 0.5, 0.3]]), rag: T => T.cloth(0.75, 0.5, 0.1, [[0.8, 0.68, 0.48]], 4),
  sign: T => { T.box(0.13, 1.8, 0.13, WOOD, [-0.62, 0, 0]); T.box(1.35, 0.1, 0.1, WOOD, [0, 0.75, 0]); T.box(1, 0.66, 0.08, CREAM, [0.12, 0.28, 0]); T.box(1.08, 0.09, 0.12, RED, [0.12, 0.62, 0]); T.box(1.08, 0.09, 0.12, RED, [0.12, -0.06, 0]); T.at([0.12, 0.28, 0], [0, 0, 0.78], () => T.box(0.27, 0.27, 0.12, [0.85, 0.62, 0.2])); },
  crate: T => { T.box(0.95, 0.95, 0.95, WOOD2); for (const y of [-0.42, 0.42]) for (const s of [-1, 1]) { T.box(1.05, 0.14, 0.07, WOOD, [0, y, s * 0.49]); T.box(0.07, 0.14, 1.05, WOOD, [s * 0.49, y, 0]); } for (const s of [-1, 1]) T.box(1.15, 0.13, 0.06, WOOD, [0, 0, s * 0.49], [0, 0, 0.72]); },
  awning: T => { T.cloth(2.1, 1.3, 0.16, [RED, CREAM], 8); T.box(2.1, 0.07, 0.07, WOOD, [0, -0.04, 0.66]); }, box: T => { T.box(0.5, 0.44, 0.5, WOOD2); T.box(0.55, 0.08, 0.55, WOOD, [0, 0.18, 0]); },
  tile: T => { for (let i = 0; i < 4; i++) { const p = (k, z) => [Math.cos(k / 4 * Math.PI) * 0.24, Math.sin(k / 4 * Math.PI) * 0.17, z]; T.quad(p(i, -0.3), p(i, 0.3), p(i + 1, 0.3), p(i + 1, -0.3), i % 2 ? [0.7, 0.33, 0.22] : [0.62, 0.28, 0.19], true); } },
  hat: T => { T.tube(10, [[0, 0.44, STRAW], [0.05, 0.22, STRAW], [0.1, 0.21, RED], [0.16, 0.2, STRAW], [0.32, 0.14, [0.78, 0.63, 0.38]]]); },
  bigfish: T => fish(T, 1.55, [0.2, 0.42, 0.6], [0.82, 0.88, 0.9]), redfish: T => fish(T, 1.25, [0.86, 0.38, 0.2], [0.96, 0.8, 0.62]), fish: T => fish(T, 0.75, [0.38, 0.55, 0.66], [0.88, 0.92, 0.94]),
  log: T => { T.tube(14, [[-0.95, 0.21, [0.4, 0.33, 0.26]], [0.1, 0.19, [0.44, 0.37, 0.3]], [0.95, 0.17, [0.42, 0.35, 0.28]]], [0, 0, 0], [0, 0, 1.45]); T.tube(5, [[0, 0.08, [0.5, 0.43, 0.35]], [0.4, 0.04, [0.5, 0.43, 0.35]]], [0.3, 0.1, 0], [0.5, 0, -0.5]); },
  drift: T => T.ball([0.8, 0.55, 0.66], 0.3, 12, SNOW, SNOW2), lump: T => T.ball([0.34, 0.26, 0.3], 0.3, 14, SNOW, SNOW2), snowbranch: T => { branch(T, 2.1, [SNOW, SNOW2]); T.box(1.5, 0.05, 0.13, SNOW, [0, 0.11, 0], [0, 0, -0.07]); }, snowtwig: T => branch(T, 1, [SNOW]),
  pine: T => { T.tube(5, [[-1, 0.1, BARK], [-0.5, 0.1, BARK]]); for (let k = 0; k < 3; k++) { T.tube(7, [[-0.62 + k * 0.45, 0.58 - k * 0.14, [0.2, 0.36, 0.26]], [-0.3 + k * 0.45, 0.34 - k * 0.1, SNOW], [0.02 + k * 0.45, 0.05, SNOW2]]); } },
});
// 每種地面捲什麼：big 依編號輪流、mid 依編號輪流；fly 外圍碎屑的兩種顏色＋長寬比（0.8＝水珠、雪粒：邊緣是軟的）；soft 地上塵線的濃淡
export const THEMES = Object.freeze({
  meadow: Object.freeze({ big: ['fence', 'barrel', 'branch', 'planks', 'barrel'], mid: ['plank', 'leaves', 'twig', 'bucket', 'leaves'], fly: [[0.36, 0.44, 0.17], [0.34, 0.25, 0.16], 0.5] }),
  desert: Object.freeze({ big: ['tumble', 'rock', 'sheet', 'cactus', 'tumble'], mid: ['weed', 'stone', 'rag', 'stick', 'stone'], fly: [[0.66, 0.53, 0.36], [0.45, 0.34, 0.22], 0.7] }),
  town: Object.freeze({ big: ['sign', 'crate', 'awning', 'barrel', 'sign'], mid: ['tile', 'hat', 'box', 'plank', 'tile'], fly: [[0.62, 0.3, 0.2], [0.78, 0.7, 0.56], 0.6] }),
  sea: Object.freeze({ big: ['bigfish', 'log', 'redfish', 'barrel', 'bigfish'], mid: ['fish', 'stick', 'plank', 'fish', 'stick'], fly: [[0.88, 0.94, 0.97], [0.66, 0.8, 0.86], 0.8] }),
  snow: Object.freeze({ big: ['drift', 'snowbranch', 'pine', 'drift', 'snowbranch'], mid: ['lump', 'snowtwig', 'lump', 'plank', 'lump'], fly: [[0.95, 0.97, 1], [0.8, 0.87, 0.95], 0.8] }),
});
const themeOf = (theme, kind) => (THEMES[theme] ? theme : kind === 'spout' ? 'sea' : kind === 'devil' ? 'desert' : 'meadow');
// 一種地面的整份頂點：[位置 3, 法線 3, 顏色 3, 編號]；ends[k]＝編號 k 結束在第幾個頂點。怪物是一片方塊（顏色 −1 當記號）
export function debrisMesh(theme) {
  const S = THEMES[theme], out = [], ends = [], add = (list, id) => { for (const v of list) out.push(...v, id); ends.push(out.length / 10); };
  for (let i = 0; i < MOBS; i++) add([[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x, y, 0, 0, 0, 1, -1, 0, 0]), i);
  for (let i = 0; i < BIG + MID; i++) { const T = maker(), list = i < BIG ? S.big : S.mid; SHAPES[list[(i < BIG ? i : i - BIG) % list.length]](T); add(T.v, MOBS + i); }
  return { data: new Float32Array(out), ends };
}

// ---- 著色器
export const SOLID_VS = [
  HEAD, VS_COMMON, `uniform vec4 uX[${ALL * 3}]; uniform vec4 uR[${MOBS}]; // 每件 (x, 高, z, 大小)、轉角（四元數；怪物＝(轉, 寬, 高, 0)）、(顯出多少, 沾塵, 0, 0)；怪物在圖上的框`,
  'layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec3 aC; layout(location=3) in float aI; out vec3 vN; out vec3 vC; out vec4 vT; out float vD; flat out vec2 vF;',
  'vec3 rot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }',
  'void main() {',
  '  int k = int(aI + 0.5) * 3; vec4 A = uX[k], B = uX[k + 1], C = uX[k + 2]; if (C.x <= 0.0) { hide(); return; }',
  '  vF = C.xy; vec4 v; vN = vec3(0.0, 1.0, 0.0); vC = aC; vT = vec4(0.0);',
  '  if (aC.x < 0.0) { vec4 r = uR[k / 3]; v = eyeSpace(A.xyz); float c = cos(B.x), s = sin(B.x); v.xy += mat2(c, s, -s, c) * (aP.xy * B.yz * 0.5); vec2 q = aP.xy * 0.5 + 0.5; vT = vec4(mix(r.x, r.z, q.x), mix(r.w, r.y, q.y), 0.0, 1.0); }',
  '  else { v = eyeSpace(A.xyz + rot(B, aP) * A.w); vN = rot(B, aN); vec3 n = abs(aN); vT = vec4((n.x > n.y && n.x > n.z ? aP.zy : n.y > n.z ? aP.xz : aP.xy) * vec2(0.13, 0.9), 0.0, 0.0); }',
  '  vD = -v.z; gl_Position = uP * v;',
  '}',
].join(NL);
export const SOLID_FS = [
  HEAD, 'in vec3 vN; in vec3 vC; in vec4 vT; in float vD; flat in vec2 vF; out vec4 o; uniform sampler2D uN; uniform sampler2D uD; uniform vec3 uL; uniform vec3 uSun; uniform vec3 uSky; uniform vec4 uFog; uniform vec2 uFr; uniform vec3 uDust;',
  'void main() {',
  '  if (vF.x < 1.0 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) >= vF.x) discard; // 淡入淡出用點點，不用半透明：這一趟要寫深度',
  '  vec4 t = texture(uN, vT.xy); vec3 c, day = uSky + uSun * 0.5;',
  '  if (vT.w > 0.5) { t = texture(uD, vT.xy); if (t.a < 0.4) discard; c = t.rgb / t.a * min(vec3(1.0), day * 1.15); }',
  '  else { float l = max(dot(normalize(vN), uL), 0.0); c = vC * (0.72 + 0.5 * t.a) * (uSky * (0.8 + 0.25 * vN.y) + uSun * l); }',
  '  c = mix(c, uDust * day, vF.y); o = vec4(mix(c, uFog.rgb, uFog.a * smoothstep(uFr.x, uFr.y, vD)), 1.0);',
  '}',
].join(NL);
// 半透明那一趟：先塵線、再碎屑、最後殘影（每件 SEGS 段）。被塵壁擋住的由 veil 算淡（這時漏斗已經畫了，不能靠深度）
export const DUST_VS = [
  HEAD, VS_COMMON, `uniform vec4 uX[${ALL * 3}]; uniform vec4 uG[${ALL * 2}]; uniform vec4 uO; uniform vec4 uC; uniform vec4 uQ; uniform ivec3 uM; uniform vec3 uFa; uniform vec3 uFb; uniform vec3 uDust; uniform vec2 uZ; uniform vec4 uH; uniform vec4 uHd;`,
  '// uG 每件 (軸 x, 軸 z, 角速度, 濃淡)、(速度 xyz, 半寬)；uO (x, z, 地面, 塵土量)；uC 高處的軸 (x, z)、低處與高處的塵壁半徑；uQ (風場尺度, 捲多高, 轉速倍率, 碎屑長寬比)；uM (塵線, 碎屑, 殘影件數)；uZ (高處是幾格, 每格幾像素)；uH 主角 (x, 地面, z, 多強)、uHd (風向 x, z, 幾顆, 0)',
  'out vec2 vQ; out vec4 vC; out float vD; flat out int vP;',
  'float veil(vec3 w, vec4 v) { float h = clamp((w.y - uO.z) / uZ.x, 0.0, 1.4); vec2 m = mix(uO.xy, uC.xy, h); float R = mix(uC.z, uC.w, h); vec4 c = eyeSpace(vec3(m.x, w.y, m.y)); return mix(1.0, 0.06, smoothstep(-0.1, 0.5, (c.z - v.z) / max(R, 0.1)) * (1.0 - smoothstep(0.75, 1.15, abs(v.x - c.x) / max(R, 0.1)))); }',
  'void ribbon(vec4 a, vec4 b, float w0, float w1, vec2 q) { vec2 d = b.xy / b.z - a.xy / a.z; d = dot(d, d) > 1e-12 ? normalize(-d) : vec2(1.0, 0.0); vec4 v = q.x < 0.0 ? a : b; v.xy += vec2(-d.y, d.x) * q.y * (q.x < 0.0 ? w0 : w1); vD = -v.z; gl_Position = uP * v; }',
  'void main() {',
  '  int p = gl_VertexID / 6; vec2 q = corner(gl_VertexID % 6); vQ = q; vP = 0; uint s = uint(p) * 16u + 4241u; float r0 = hf(s), r1 = hf(s + 1u), turn;',
  '  if (p < int(uHd.z)) { // 掠過主角身上的沙粒：順著風從一側飛過去，拉成短線',
  '    float life = 0.42 + 0.4 * r1, g = cycle(life, r0, turn); uint t = hu(s + uint(turn) * 7919u); vec2 n = vec2(-uHd.y, uHd.x); float x = mix(-2.8, 2.8, g), len = mix(0.18, 0.6, hf(t + 2u)); vec3 c = vec3(uH.x, uH.y + mix(0.05, 2.1, hf(t + 1u)) + 0.25 * g, uH.z); c.xz += uHd.xy * x + n * mix(-0.9, 0.9, hf(t));',
  '    vec4 A = eyeSpace(c), B = eyeSpace(c - vec3(uHd.x, 0.12, uHd.y).xyz * len); if (A.z > -1.0 || B.z > -1.0) { hide(); return; } float w = mix(0.012, 0.04, r0 * r0); ribbon(A, B, w, w * 0.4, q);',
  '    vC = vec4(uDust * mix(0.8, 2.0, hf(t + 3u)), uH.w * 0.85 * smoothstep(0.0, 0.2, g) * (1.0 - smoothstep(0.75, 1.0, g))); return;',
  '  }',
  '  p -= int(uHd.z);',
  '  if (p < uM.x) { // 地上的塵被吸過去：從外圈越跑越快拉向中心，微微帶旋',
  '    float life = 1.5 + 1.1 * r1, g = cycle(life, r0, turn); uint t = hu(s + uint(turn) * 7919u); float a = hf(t) * 6.2831853, far = mix(9.0, 17.0, hf(t + 1u)) * uQ.x, near = uC.z + 0.6 * uQ.x, len = mix(0.03, 0.08, hf(t + 2u)) + 0.05 * g;',
  '    float g0 = clamp(g + len, 0.0, 1.0), g1 = max(g - len * 0.6, 0.0); vec3 W[2]; for (int i = 0; i < 2; i++) { float x = i == 0 ? g0 : g1, r = mix(far, near, x * x), b = a - 1.5 * x * x * x; W[i] = vec3(uO.x + cos(b) * r, uO.z + 0.12 + 0.5 * uQ.x * hf(t + 3u) * x * x, uO.y + sin(b) * r); }',
  '    vec4 A = eyeSpace(W[0]), B = eyeSpace(W[1]); if (A.z > -2.0 || B.z > -2.0) { hide(); return; } float w = mix(0.08, 0.26, hf(t + 4u)) * uQ.x; ribbon(A, B, w, w * 0.5, q); vec4 f = gl_Position; f.z -= 0.0006 * f.w; gl_Position = f;',
  '    vC = vec4(uDust * mix(0.65, 1.7, r1), uO.w * 0.62 * (1.0 - 0.7 * dot(uDust, vec3(0.333))) * smoothstep(0.0, 0.25, g) * (1.0 - smoothstep(0.85, 1.0, g)) * veil(W[0], A)); return;',
  '  }',
  '  p -= uM.x;',
  '  if (p < uM.y) { // 外圍一群碎的：越靠中心越快，沿著飛的方向拉長',
  '    float life = 2.6 * (0.75 + 0.6 * r1), g = cycle(life, r0, turn); uint t = hu(s + uint(turn) * 7919u); float k = hf(t), r = uC.z + mix(0.5, 9.0, k * k) * uQ.x, w = uQ.z * 5.6 / (0.75 + 0.22 * r / uQ.x), a = hf(t + 1u) * 6.2831853 - w * g * life, y = uQ.y * (0.03 + 1.1 * hf(t + 2u)) * (0.25 + 0.75 * g);',
  '    vec3 e = vec3(cos(a), 0.0, sin(a)), c = vec3(uO.x, uO.z + y, uO.y); c.xz += (uC.xy - uO.xy) * min(y / uZ.x, 1.4) + e.xz * r; vec4 v = eyeSpace(c), b = eyeSpace(c - vec3(e.z, 0.0, -e.x) * (r * w * 0.065)); if (v.z > -2.0) { hide(); return; }',
  '    float size = mix(0.05, 0.12, r1 * r1) * mix(0.6, 1.0, uQ.x), px = size * uZ.y / -v.z, flap = 0.35 + 0.65 * abs(sin(hf(t + 3u) * 6.0 + g * life * 9.0)); size *= max(1.0, 0.8 / px); vec2 d = v.xy - b.xy; float L = max(length(d), 1e-4); d /= L; v.xy += d * q.x * (size + L * 0.5) + vec2(-d.y, d.x) * q.y * size * uQ.w * flap;',
  '    vD = -v.z; gl_Position = uP * v; vP = uQ.w > 0.75 ? 3 : 1; vC = vec4(mix(uFa, uFb, step(0.5, hf(t + 4u))) * (0.75 + 0.5 * r0), uO.w * 0.95 * min(1.0, px / 0.8) * smoothstep(0.0, 0.1, g) * (1.0 - smoothstep(0.75, 1.0, g)) * veil(c, v)); return;',
  '  }',
  `  p -= uM.y; int k = p / ${SEGS}, i = p % ${SEGS}; vec4 C = uG[k * 2], V = uG[k * 2 + 1], X = uX[k * 3]; if (C.w <= 0.0) { hide(); return; }`,
  `  vec4 E[2]; vec3 P; for (int j = 0; j < 2; j++) { float b = float(i + j) / ${SEGS.toFixed(1)} * 0.26; if (C.z > 0.0) { vec2 d = X.xz - C.xy; float c = cos(C.z * b), n = sin(C.z * b); P = vec3(C.xy + mat2(c, n, -n, c) * d, 0.0).xzy; } else P = vec3(X.x - V.x * b, 0.0, X.z - V.z * b); P.y = X.y - V.y * b; E[j] = eyeSpace(P); }`,
  `  if (E[0].z > -2.0 || E[1].z > -2.0) { hide(); return; } float f0 = float(i) / ${SEGS.toFixed(1)}, f1 = float(i + 1) / ${SEGS.toFixed(1)}; ribbon(E[0], E[1], V.w * (1.0 - 0.75 * f0), V.w * (1.0 - 0.75 * f1), q); vQ.x = 0.0; vP = 2;`,
  '  vC = vec4(uDust * 1.15, uO.w * C.w * pow(1.0 - (q.x < 0.0 ? f0 : f1), 1.6) * veil(P, E[1]));',
  '}',
].join(NL);
export const DUST_FS = [
  HEAD, 'in vec2 vQ; in vec4 vC; in float vD; flat in int vP; out vec4 o; uniform vec3 uSun; uniform vec3 uSky; uniform vec4 uFog; uniform vec2 uFr;',
  'void main() {',
  '  float a = vC.a * (vP == 3 ? (1.0 - smoothstep(0.1, 1.0, dot(vQ, vQ))) : vP == 1 ? (1.0 - smoothstep(0.75, 1.0, abs(vQ.x) + 0.3 * abs(vQ.y))) : (1.0 - vQ.y * vQ.y) * (vP == 0 ? 1.0 - vQ.x * vQ.x : 1.0)); if (a < 0.006) discard;',
  '  o = vec4(mix(vC.rgb * (uSky + uSun * 0.5), uFog.rgb, uFog.a * smoothstep(uFr.x, uFr.y, vD)) * a, a);',
  '}',
].join(NL);

export function installDebris({ gl, glState = null, WebGL = null }) {
  const K = kit(gl, glState, WebGL), landOf = landKeep(), meshes = new Map(), X = new Float32Array(ALL * 12), R = new Float32Array(MOBS * 4), T = new Float32Array(ALL * 8); let made = null, broken = null, last = { things: 0, mobs: 0, draws: 0, vertices: 0 };
  function mesh(theme) {
    if (meshes.has(theme)) return meshes.get(theme);
    const { data, ends } = debrisMesh(theme), vao = gl.createVertexArray(), vbo = gl.createBuffer(), was = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    [3, 3, 3, 1].forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 40, i * 12); }); gl.bindBuffer(gl.ARRAY_BUFFER, was);
    const m = { vao, vbo, ends }; meshes.set(theme, m); return m;
  }
  // 預報期先叫一次：編著色器、建雜訊表和這種地面的頂點，開場才不會卡一下
  function prepare(theme, kind) {
    if (broken) return false;
    if (made && meshes.has(themeOf(theme, kind))) return true;
    const s = K.save();
    try { made ??= { solid: K.build(SOLID_VS, SOLID_FS), dust: K.build(DUST_VS, DUST_FS), noise: noiseTexture(gl), vao: gl.createVertexArray() }; mesh(themeOf(theme, kind)); } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s); return !broken;
  }
  // 每件這一刻的位置填進 X／R／T；回場上有幾件
  function place(o, tier, G) {
    const S = DEBRIS_TIERS[tier], k = KIND[o.event.kind], sheets = k.mobs ? o.mobs?.list ?? [] : [], mobs = o.mobs?.tex && sheets.length ? S.mobs : 0, big = mobs ? Math.min(2, S.big) : S.big; let n = 0, seen = 0; X.fill(0); T.fill(0); R.fill(0);
    const one = (name, i, id) => {
      const p = debrisAt(o.event, name, i, o.now, o.groundAt, G); if (!p || !(p.fade > 0)) return; n++;
      const x = id * 12, t = id * 8, spin = p.turn * mix(2.2, 4.2, p.seed) * (p.seed < 0.5 ? -1 : 1), fast = Math.hypot(p.vx, p.vy, p.vz), low = name === 'mob' ? 0 : k.thing * (name === 'big' ? mix(0.95, 1.2, p.seed) : mix(0.7, 1.15, p.seed)); let half;
      if (name === 'mob') {
        const M = sheets[(i + p.lap) % sheets.length], f = M.frames[Math.floor(loopTime(o.now) * (M.fps ?? 9) + i * 3) % M.frames.length], tug = p.stage === 'slide' ? 0.35 * p.pull * Math.sin(p.pull * 26) : 0; seen++;
        half = M.h / 2; X.set([p.x, G.ground + p.y + half * p.squash, p.z, 1, p.stage === 'slide' ? tug : spin, M.w * (2 - p.squash), M.h * p.squash, 0, p.fade, 0.12], x); R.set(f, id * 4);
      } else {
        half = low * (name === 'big' ? 0.5 : 0.22); const a = p.seed * TAU, up = Math.sin(p.seed * 9), q = norm([Math.cos(a), up, Math.sin(a)]), h = (spin + p.seed * 5) / 2;
        X.set([p.x, G.ground + p.y + half, p.z, low, ...q.map(v => v * Math.sin(h)), Math.cos(h), p.fade, name === 'big' ? 0.1 : 0.16], x);
      }
      T.set([p.c[0], p.c[1], p.w, (name === 'mid' ? 0.36 : 0.32) * p.fade * smooth(4, 11, fast), p.vx, p.vy, p.vz, half * 0.6], t);
    };
    for (let i = 0; i < mobs; i++) one('mob', i, i); for (let i = 0; i < big; i++) one('big', i, MOBS + i); for (let i = 0; i < S.mid; i++) one('mid', i, MOBS + BIG + i);
    return { n, seen, mobs, to: S.mid ? MOBS + BIG + S.mid : MOBS + big };
  }
  return {
    prepare,
    lost() { made = null; broken = null; meshes.clear(); }, // WebGL 環境換新：舊的物件都不算數
    dispose() { if (made) { gl.deleteProgram(made.solid); gl.deleteProgram(made.dust); gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); } for (const m of meshes.values()) { gl.deleteVertexArray(m.vao); gl.deleteBuffer(m.vbo); } made = null; meshes.clear(); },
    diagnostics: () => ({ ...last, ready: Boolean(made), error: broken }),
    // o＝給 installFunnel().frame 的同一份，另外可給 theme（meadow｜desert｜town｜sea｜snow）、groundAt(x, z)、mobs：{ tex（預乘透明度的貼圖）, list: [{ w, h 幾格, frames: [[u0, v0, u1, v1]…]（v0＝上緣）, fps? }] }、hero：[x, z]（主角在哪，附近有風沙掠過；不給就沒有）。
    // drawFunnel：中間呼叫一次，把漏斗畫出來（順序不能換）。回這支多畫了幾次。
    frame(o, drawFunnel = () => {}) {
      last = { things: 0, mobs: 0, draws: 0, vertices: 0 };
      const tier = funnelLevel(o?.level, o?.performanceMode), S = DEBRIS_TIERS[tier], G = S && o.view && o.proj ? funnelShape(o.event, o.now) : null, theme = themeOf(o?.theme, o?.event?.kind);
      if (!G || leadOf(o.event, o.now) !== null || !prepare(theme, o.event.kind)) { drawFunnel(); return 0; }
      const k = KIND[o.event.kind], M = mesh(theme), at = place(o, tier, G), dust = G.F.puff[4] ? G.F.dust : landOf(o.event, o.now, o.theme, o.groundOf, G.F.dust).soil, c = { view: o.view, proj: o.proj, eye: eyeOf(o.view), now: o.now, light: o.light ?? LIGHT, fog: o.fog }; let p, s;
      const U = n => K.at(p, n);
      if (at.n) {
        s = K.save(); p = made.solid; K.begin(M.vao, made.noise, o.mobs); gl.depthMask(true); K.common(p, c);
        gl.uniform4fv(U('uX[0]'), X.subarray(0, at.to * 12)); if (at.mobs) gl.uniform4fv(U('uR[0]'), R); gl.uniform3f(U('uDust'), ...dust);
        const from = at.mobs ? 0 : M.ends[MOBS - 1], count = M.ends[at.to - 1] - from; gl.drawArrays(gl.TRIANGLES, from, count); K.restore(s); last = { things: at.n, mobs: at.seen, draws: 1, vertices: count };
      }
      drawFunnel();
      if (S.ray + S.fly) {
        const high = 12 * k.high, h = clamp(high / G.H), a = G.axis(h), F = THEMES[theme].fly, trails = at.to * SEGS, me = o.hero && S.gust ? gustOn(o.event, o.now, ...o.hero, G) : null, gust = me ? S.gust : 0, count = (gust + S.ray + S.fly + trails) * 6;
        s = K.save(); p = made.dust; K.begin(made.vao, made.noise, null); K.common(p, c);
        gl.uniform4fv(U('uX[0]'), X.subarray(0, at.to * 12)); gl.uniform4fv(U('uG[0]'), T.subarray(0, at.to * 8)); gl.uniform4f(U('uO'), ...G.at.pos, G.ground, G.look.dust * G.look.alpha); gl.uniform4f(U('uC'), ...a, G.base * 1.15, G.radius(h));
        gl.uniform4f(U('uQ'), k.reach * G.size, 15 * k.high, k.quick, F[2]); gl.uniform3i(U('uM'), S.ray, S.fly, at.to); gl.uniform2f(U('uZ'), high, o.proj[5] * (o.height ?? 844) / 2); gl.uniform3f(U('uFa'), ...F[0]); gl.uniform3f(U('uFb'), ...F[1]); gl.uniform3f(U('uDust'), ...dust);
        gl.uniform4f(U('uHd'), me?.dir[0] ?? 0, me?.dir[1] ?? 0, gust, 0); if (me) gl.uniform4f(U('uH'), o.hero[0], o.groundAt?.(...o.hero) ?? G.ground, o.hero[1], me.k);
        gl.drawArrays(gl.TRIANGLES, 0, count); K.restore(s); last.draws++; last.vertices += count;
      }
      return last.draws;
    },
  };
}
