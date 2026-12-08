// G8L-211 狩獵沉浸正式版 第 1 包：離場段的航線（DESIGN-B §4.6、§5.3、§6.5；B-MODE-SPEC 12/09：甲乙輪流）。純計算，不碰 Legacy。
// 原廠對照：roBrowserLegacy 的相機只有「朝目標值緩動」（Renderer/Camera.js:503-528），沒有沿路徑飛；rAthena 的 camerainfo 只有三個數字
// （src/map/clif.cpp:22222）。所以航線是本專案自己的：關鍵點＋對時間的三次 Hermite（借鏡 g211-cinema-b-design/tools/aerial-r5-path.js:6-19，
// 兩支 R5 樣片就是用它飛的），關鍵點的排法借鏡同資料夾 aerial-r5.mjs:53-127 的甲、乙兩條手排航線，改成由主角位置、地圖大小、地面高度算出來
// （執行時沒有逐圖路線資料；路線產生器是 DESIGN-B §13 的 B-2 包）。
// 座標：[x, y, z]，x／y 是地圖格、z 是高度（與 Legacy entity.position[2]、Altitude.getCellHeight 同一個量）。
const DEG = Math.PI / 180;
export const FLIGHT = Object.freeze({
  speedPerHeight: 1.2, speedMax: 24, // 防暈（§7.5）：速度（格／秒）≤ 離地高度 ×1.2，上限 24
  turnDps: 24, // 畫面轉向、俯仰每秒 ≤ 24°
  cruise: 0.78, // 排時間用的巡航比例（佔速度上限）；X6 高空環繞刻意在八成以內，才能一直繞
  nearCap: 0.8, nearCapMs: 4000, // 貼限（≥ 上限八成）一次最長 4 秒（中控 R5 裁定）
  x1GrowPerS: 0.35, // X1 起飛：到主角的距離每秒最多 +35%
  lowClear: 14, // shortcut: 執行時沒有地物外形，不可走格（樹、牆、崖）上空一律拉到這個高度以上；路線產生器（B-2）有地物清單後改用真外形
});
export const capAt = height => Math.min(FLIGHT.speedMax, FLIGHT.speedPerHeight * Math.max(0.5, height));

// 一條軌＝一台虛擬空拍機的整段飛行。keys: { t, e, a, fov, stop?, seg?, follow? }（t 秒，遞增）。回傳 u => { eye, aim, fov, seg, follow }。
// 切線取前後兩點的差（非等間隔 Catmull-Rom）：速度連續、不停死；stop 的點切線為零（定格、落地）。
export function track(keys) {
  const n = keys.length;
  const tan = (f, i) => { if (keys[i].stop || n < 2) return [0, 0, 0]; const a = keys[Math.max(0, i - 1)], b = keys[Math.min(n - 1, i + 1)], dt = b.t - a.t || 1; return [0, 1, 2].map(k => (b[f][k] - a[f][k]) / dt); };
  const me = keys.map((_, i) => tan('e', i)), ma = keys.map((_, i) => tan('a', i));
  const segAt = i => { for (let j = i; j >= 0; j--) if (keys[j].seg) return keys[j].seg; return null; };
  const at = i => ({ eye: [...keys[i].e], aim: [...keys[i].a], fov: keys[i].fov, seg: segAt(i), follow: keys[i].follow ?? 0 });
  const fn = u => {
    if (u <= keys[0].t) return at(0);
    if (u >= keys[n - 1].t) return at(n - 1);
    let i = 0; while (keys[i + 1].t <= u) i++;
    const A = keys[i], B = keys[i + 1], d = B.t - A.t, s = (u - A.t) / d, s2 = s * s, s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2, ease = s2 * (3 - 2 * s);
    const mix = (f, m) => [0, 1, 2].map(k => h00 * A[f][k] + h10 * d * m[i][k] + h01 * B[f][k] + h11 * d * m[i + 1][k]);
    return { eye: mix('e', me), aim: mix('a', ma), fov: A.fov + (B.fov - A.fov) * ease, seg: segAt(i), follow: (A.follow ?? 0) + ((B.follow ?? 0) - (A.follow ?? 0)) * ease };
  };
  fn.end = keys[n - 1].t; fn.keys = keys;
  return fn;
}

// 依速度上限排時間：每一段的秒數＝長度 ÷（f × 兩端上限的平均）；dt 直接指定秒數。ground(x, y)：該格地面高度。
export function timed(keys, ground, t0 = 0) {
  let t = t0;
  keys.forEach((k, i) => {
    if (i) {
      const p = keys[i - 1], len = Math.hypot(k.e[0] - p.e[0], k.e[1] - p.e[1], k.e[2] - p.e[2]);
      t += k.dt ?? len / ((k.f ?? FLIGHT.cruise) * (capAt(p.e[2] - ground(p.e[0], p.e[1])) + capAt(k.e[2] - ground(k.e[0], k.e[1]))) / 2);
    }
    k.t = t;
  });
  return keys;
}

// world: { size: [w, h], ground(x, y), walkable(x, y) }。hero: [x, y, z]。from: 起飛前的畫面 { eye, aim, fov }（餘韻鏡，不切，接著動）。
// n: 第幾段離場（0 起）：偶數甲、奇數乙；環繞方向每段對調；路線方位每段換一個，八個方位都去過才重來（§4.6）。
// front: 主角面對的方向 [dx, dy]（落點 N1 用）。mob: 主角附近一隻沒在打的真怪 [x, y, z] 或 null（X4 只拍視野內真怪，§4.7 甲）。
export function planDeparture({ world, hero, from, n, front = [0, 1], mob = null }) {
  const [W, H] = world.size, S = Math.min(W, H), g = world.ground, variant = n % 2 ? 'b' : 'a', spin = n % 4 < 2 ? 1 : -1;
  // 甲的路線點近一點：一台機來回要在 35 秒內（§4.6）
  const R = Math.min(variant === 'a' ? 56 : 62, Math.max(25, S * 0.17)), r = Math.min(72, Math.max(25, S * 0.2)), top = r * 1.12, margin = Math.min(30, S * 0.12);
  const inMap = (x, y, m = margin) => x >= m && y >= m && x <= W - m && y <= H - m;
  const clampIn = (x, y, m) => [Math.min(W - m, Math.max(m, x)), Math.min(H - m, Math.max(m, y))];
  const dir = th => [Math.sin(th * DEG), Math.cos(th * DEG)]; // th：從正北順時針
  // 路線點 P：離主角 R 格、這一段的方位；落在地圖外就換下一個方位（最多八個）。
  let th = (n * 135) % 360, P = null;
  // 開闊度（§4.8 第 2 步）：周圍 8 格內七成以上是可走格才去——落在樹林或崖上，低空段只看得到樹冠。第二輪放寬（整張圖都是林子時照樣飛）。
  const open = (x, y) => { let ok = 0; for (let dx = -8; dx <= 8; dx += 4) for (let dy = -8; dy <= 8; dy += 4) if (world.walkable(Math.round(x + dx), Math.round(y + dy))) ok++; return ok >= 18; };
  for (let i = 0; i < 16 && !P; i++, th = (th + 45) % 360) { const d = dir(th), x = hero[0] + d[0] * R, y = hero[1] + d[1] * R; if (inMap(x, y) && (i >= 8 || open(x, y))) P = [x, y]; }
  if (!P) return null; // 地圖太小：沒有離主角夠遠的地方可去，這一段不飛
  const out = [(P[0] - hero[0]) / R, (P[1] - hero[1]) / R], side = [out[1] * spin, -out[0] * spin], oz = hero[2];
  // 低空的關鍵點：不可走格（樹、牆、崖）附近拉高（FLIGHT.lowClear）。
  const blocked = (x, y) => { for (let dx = -2; dx <= 2; dx += 2) for (let dy = -2; dy <= 2; dy += 2) if (!world.walkable(Math.round(x + dx), Math.round(y + dy))) return true; return false; };
  const K = (x, y, h, ax, ay, ah, o = {}) => { const low = !o.abs && h < FLIGHT.lowClear && !o.land && blocked(x, y); return { e: [x, y, o.abs ? oz + h : g(x, y) + (low ? FLIGHT.lowClear : h)], a: [ax, ay, g(ax, ay) + ah], fov: 50, ...o }; };
  const C = clampIn(hero[0] + out[0] * R * 0.45, hero[1] + out[1] * R * 0.45, Math.min(r * 0.6, S * 0.3)); // 環繞圓心：主角與路線點之間，往地圖裡收
  const ring = (deg, h, see, o) => { const d = dir(deg); return K(C[0] + d[0] * r, C[1] + d[1] * r, h, C[0] - d[0] * see, C[1] - d[1] * see, 0, { abs: true, ...o }); }; // 注視點放在圓心再過去 see 格：俯角壓到 30°～37°，看得到地平線
  const heroAim = [hero[0], hero[1], 1.2];
  const start = { e: [...from.eye], a: [...from.aim], fov: from.fov, stop: true, seg: 'X1', follow: 1 }; // 起飛段跟著主角：他走動時仍在畫面裡越來越小
  const d0 = Math.hypot(from.eye[0] - hero[0], from.eye[1] - hero[1]) || 1, back = [(from.eye[0] - hero[0]) / d0, (from.eye[1] - hero[1]) / d0];
  const h0 = Math.max(2, from.eye[2] - g(from.eye[0], from.eye[1]));
  const walkTo = (a, b, s) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
  // 回程（X8 貼地穿梭）：從 A 到落點，曲線（側向擺幅）、高 4～8.5 格；follow 0 → 1：主角途中走動，落點跟著他（§4.6）。
  const racer = (A, land, landAim, landH, lead) => {
    const keys = [], steps = [[0, 6.5, 0], [0.22, 7.5, 0.25], [0.45, 8, 0.5], [0.66, 6.2, 0.8], [0.84, 4.4, 1]];
    for (const [s, h, follow] of steps) {
      const p = walkTo(A, land, s), sway = Math.sin(s * Math.PI) * 5, x = p[0] + side[0] * sway, y = p[1] + side[1] * sway, ahead = walkTo(A, land, Math.min(1, s + 0.45));
      const look = s >= 0.66 ? (mob && s < 0.8 ? [mob[0], mob[1], 0.6] : heroAim) : [ahead[0], ahead[1], 2]; // 最後一段看主角；途中有真怪就先看牠（X4 滑過）
      keys.push(K(x, y, h, ...look, { follow, f: s ? 0.85 : undefined, dt: s ? undefined : 0, seg: s ? undefined : 'X8' }));
    }
    if (lead) keys.splice(1, 0, { ...K(...walkTo(A, land, 0.08), 6.5, ...walkTo(A, land, 0.4), 2, { follow: 0 }), dt: lead }); // 切過去時它已經在飛（§2.8）
    keys.push(K(land[0], land[1], landH, ...landAim, { follow: 1, land: true, stop: true, f: 0.6, seg: 'LAND' }), K(land[0], land[1], landH, ...landAim, { follow: 1, land: true, stop: true, dt: 0.9 }));
    return keys;
  };
  if (variant === 'a') { // 甲：一機一鏡到底（50° 一顆鏡頭，0 次換機）
    // 進環繞的那一點取在「現在這台機」那一側：鏡頭往外退著爬升，視線一路朝著主角與圓心，不必大轉（每秒 24° 的上限下，大轉就是在原地耗秒數）。
    const th0 = Math.atan2(from.eye[0] - C[0], from.eye[1] - C[1]) / DEG, land = [hero[0] + out[0] * 15, hero[1] + out[1] * 15];
    // 下降從側面切進路線點（先繞到側邊 Q，再朝路線點降）：到了之後只要再轉 90° 就朝著主角，不必原地掉頭（每秒 24° 掉頭要 7.5 秒，樣片 §6.5.4 第 3 點）。
    const Q = clampIn(P[0] + side[0] * 34 + out[0] * 6, P[1] + side[1] * 34 + out[1] * 6, 6), low = [P[0] + side[0] * 7, P[1] + side[1] * 7], beyond = clampIn(P[0] - side[0] * 20 - out[0] * 4, P[1] - side[1] * 20 - out[1] * 4, 2);
    const keys = [start, { ...start, dt: 0.3 },
      K(hero[0] + back[0] * d0 * 1.35, hero[1] + back[1] * d0 * 1.35, h0 + 4, ...heroAim, { dt: 1.6, follow: 1 }),
      K(hero[0] + back[0] * d0 * 1.8, hero[1] + back[1] * d0 * 1.8, Math.max(16, h0 + 10), ...heroAim, { dt: 1.4, seg: 'X6', follow: 1 }),
      ring(th0 + 8 * spin, top * 0.5, r * 0.8, { dt: 2.4 }), ring(th0 + 22 * spin, top * 0.92, r), ring(th0 + 36 * spin, top, r * 1.1), ring(th0 + 50 * spin, top, r * 1.1), // 邊爬邊抬頭（樣片自評第 4 點）
      K(...walkTo(C, Q, 0.6), top * 0.7, ...walkTo(C, Q, 1.25), 2, { abs: true, f: 0.72, seg: 'X3' }), // 往前看著飛（注視點不准從鏡頭正下方掃過去：那一瞬間畫面會甩）
      K(Q[0], Q[1], 30, ...P, 2, { f: 0.7 }), K(...walkTo(Q, low, 0.6), 13, ...beyond, 2, { f: 0.7 }),
      K(low[0], low[1], 6, ...beyond, 1.5, { f: 0.75, seg: 'X4' }),
      K(P[0] + side[0] * 1, P[1] + side[1] * 1, 3.8, P[0] - side[0] * 12 - out[0] * 14, P[1] - side[1] * 12 - out[1] * 14, 1.6, { f: 0.78 }),
      ...racer([P[0] - side[0] * 4 - out[0] * 4, P[1] - side[1] * 4 - out[1] * 4], land, heroAim, 2.4, 0),
    ];
    keys[keys.findIndex(k => k.seg === 'X8')].dt = undefined; // 甲的回程接在 X4 後面，不是另一台機
    return { variant, tracks: { F: track(timed(keys, g)) }, clips: [{ track: 'F', from: 0 }], point: P };
  }
  // 乙：三機接力（吊臂 40° → 高空機 40° → 探索機 40° → 穿越機 50°；3 次換機）。三格同時呈現用漫畫分格的機制，在第 2 包（工作單第 4 點）。
  const F = [{ ...start }, { ...start, dt: 0.5 }, K(hero[0] + back[0] * d0 * 1.2, hero[1] + back[1] * d0 * 1.2, Math.max(22, h0 + 16), ...heroAim, { dt: 3, fov: 40, follow: 1 }), K(hero[0] + back[0] * d0 * 1.3, hero[1] + back[1] * d0 * 1.3, Math.max(28, h0 + 22), ...heroAim, { dt: 1.2, fov: 40, follow: 1 })];
  const thB = Math.atan2(hero[0] - C[0], hero[1] - C[1]) / DEG + 40 * spin, orbit = [];
  for (let i = 0; i <= 8; i++) orbit.push(ring(thB - 20 * i * spin, top * (1.1 - 0.012 * i), r * 0.75, { fov: 40, dt: i ? undefined : 0, seg: i ? undefined : 'X6' })); // 逆著甲的方向繞；後半是配額滿時繼續繞的餘裕
  const far = [P[0] + side[0] * 40, P[1] + side[1] * 40], E = [
    K(...clampIn(far[0], far[1], 4), 21, ...P, 6, { fov: 40, dt: 0, seg: 'X3' }),
    K(...clampIn(P[0] + side[0] * 26, P[1] + side[1] * 26, 4), 17, ...P, 5, { fov: 40, f: 0.7 }), K(P[0] + side[0] * 13, P[1] + side[1] * 13, 13, ...P, 4, { fov: 40, f: 0.7 }),
    K(P[0] + side[0] * 6, P[1] + side[1] * 6, 8, P[0] - side[0] * 4, P[1] - side[1] * 4, 1.5, { fov: 40, f: 0.75 }),
    K(P[0] + side[0] * 2, P[1] + side[1] * 2, 3.6, P[0] - side[0] * 8, P[1] - side[1] * 8, 1, { fov: 40, f: 0.7, seg: 'X4' }),
    K(P[0] + side[0] * 0.5, P[1] + side[1] * 0.5, 1.8, P[0] - side[0] * 9, P[1] - side[1] * 9, 0.8, { fov: 40, f: 0.7 }),
    K(P[0], P[1], 1.7, P[0] - side[0] * 9, P[1] - side[1] * 9, 0.8, { fov: 40, dt: 2 }), K(P[0] - side[0] * 2, P[1] - side[1] * 2, 1.7, P[0] - side[0] * 10, P[1] - side[1] * 10, 0.8, { fov: 40, dt: 5 }), // 不准完全靜止：每秒 0.3～0.5 格的漂移
  ];
  const fl = Math.hypot(front[0], front[1]) || 1, f = [front[0] / fl, front[1] / fl], land = [hero[0] - f[0] * 4.2 - f[1] * 1.9, hero[1] - f[1] * 4.2 + f[0] * 1.9]; // 落點 N1：主角左後 4.6 格
  const V = racer([hero[0] + out[0] * 50 + side[0] * 12, hero[1] + out[1] * 50 + side[1] * 12], land, [hero[0] + f[0] * 1.5, hero[1] + f[1] * 1.5, 1.1], 2.8, 1.5);
  return { variant, tracks: { F: track(timed(F, g)), H: track(timed(orbit, g)), E: track(timed(E, g)), V: track(timed(V, g)) },
    clips: [{ track: 'F', from: 0 }, { track: 'H', from: 0.6 }, { track: 'E', from: 0 }, { track: 'V', from: 1.5 }], point: P };
}

// 這一幀航線時間可以走多少（0～1 倍的 dt）：照航線在 u 的實際速度與轉向，壓到速度上限的 share 倍與每秒 turnDps 度以內。
// 這是防暈的保證來源：不管航線怎麼排，播放都不超速；view 是 u 的畫面，next 是 u + step 的畫面。
export function pace(view, next, step, height, share = 0.97) {
  if (!(step > 0)) return 1;
  const move = Math.hypot(next.eye[0] - view.eye[0], next.eye[1] - view.eye[1], next.eye[2] - view.eye[2]) / step;
  const [y0, p0] = bearing(view), [y1, p1] = bearing(next);
  const turn = Math.max(Math.abs(turnTo(y0, y1)), Math.abs(p1 - p0)) / step;
  return Math.min(1, move > 0 ? (capAt(height) * share) / move : 1, turn > 0 ? (FLIGHT.turnDps * 0.92) / turn : 1);
}
export const turnTo = (from, to) => ((((to - from + 540) % 360) + 360) % 360) - 180;
// 畫面朝向：[水平轉角, 俯角]（度；俯角正的是往下看）。
export function bearing(view) {
  const dx = view.aim[0] - view.eye[0], dy = view.aim[1] - view.eye[1], dz = view.aim[2] - view.eye[2], flat = Math.hypot(dx, dy);
  return [Math.atan2(dx, dy) / DEG, Math.atan2(-dz, flat) / DEG, Math.hypot(flat, dz)];
}
