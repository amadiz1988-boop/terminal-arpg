// G8L-211 狩獵沉浸正式版 第 1 包：離場段的航線（DESIGN-B §4.6、§5.3、§6.5；B-MODE-SPEC 12/09：甲乙輪流）。純計算，不碰 Legacy。
// 原廠對照：roBrowserLegacy 的相機只有「朝目標值緩動」（Renderer/Camera.js:503-528），沒有沿路徑飛；rAthena 的 camerainfo 只有三個數字
// （src/map/clif.cpp:22222）。所以航線是本專案自己的：關鍵點＋對時間的三次 Hermite（借鏡 g211-cinema-b-design/tools/aerial-r5-path.js:6-19，
// 兩支 R5 樣片就是用它飛的），關鍵點的排法借鏡同資料夾 aerial-r5.mjs:53-127 的甲、乙兩條手排航線，改成由主角位置、地圖大小、地面高度算出來
// （執行時沒有逐圖路線資料；路線產生器是 DESIGN-B §13 的 B-2 包）。
// r2（藝術審查 REVIEW.md 擋合併 1、3＋中控 12/09「沿著地面快速穿梭」）：甲改成同一個旋向的螺旋（環繞 → 邊繞邊降 → 朝主角穿梭），不再停在原地轉頭；
// 高空的畫面四角都要落在地圖內（DESIGN-B §3.2 F 機「畫面四角落到地圖外（露黑）就降高度或換方向」）；回程整段看著主角；速度上限改看地面在畫面上的流速。
// 座標：[x, y, z]，x／y 是地圖格、z 是高度（與 Legacy entity.position[2]、Altitude.getCellHeight 同一個量）。
const DEG = Math.PI / 180, clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const FLIGHT = Object.freeze({
  speedPerHeight: 1.2, speedMax: 24, // 防暈（§7.5）：垂直往下看時速度（格／秒）≤ 離地高度 ×1.2，上限 24
  dipMin: 25, // 地面流速換算時，畫面下緣俯角與滑移角的下限（再平也當 25° 算：放寬最多 5.6 倍）
  turnDps: 24, // 畫面轉向、俯仰每秒 ≤ 24°
  cruise: 0.78, // 排時間用的巡航比例（佔速度上限）；X6 高空環繞刻意在八成以內，才能一直繞
  nearCap: 0.8, nearCapMs: 4000, // 貼限（≥ 上限八成）一次最長 4 秒（中控 R5 裁定）；速度與轉向都算
  x1GrowPerS: 0.35, // X1 起飛：到主角的距離每秒最多 +35%
  under: 2.6, // 樹冠底下穿過去時離地幾格
  lowClear: 14, // shortcut: 執行時沒有地物外形，不可走格（樹、牆、崖）上空一律拉到這個高度以上；路線產生器（B-2）有地物清單後改用真外形
  nearRad: 3, nearScan: 9, // 第 2 包（第 1 包遺留「近物流速」）：鏡頭附近（9 格：再遠上限就碰到每秒 24，所以接近時是慢慢減速、不是走到 5 格才急煞）最近的地物（樹幹、模型）擦過時，在畫面上的角速度 ≤ 每秒 3 弧度——速度上限＝3 × 到它的距離。3 是本專案訂的（地面流速 1.2 的 2.5 倍：擦過的東西只在畫面邊緣一閃，不是整片地面在流）
  edge: 40, fit: 30, // 航線（環繞、路線點、探索機）離地圖邊緣至少 40 格；高空關鍵點的畫面四角落在地圖內縮 30 格的範圍裡。野外圖最外圈 16～22 格是城牆、崖與牆外的黑底（prt_fild08 實量），貼上去畫面只剩石牆（DESIGN-B §5.3 X3：離邊緣的大型建築至少 30 格）
});
export const capAt = height => Math.min(FLIGHT.speedMax, FLIGHT.speedPerHeight * Math.max(0.5, height));
// 速度上限（r2）：§7.5 的「離地高度 ×1.2」是垂直往下看時地面在畫面上的流速（每秒 1.2 弧度）。鏡頭抬平之後，畫面裡最近的地面在下緣，
// 離鏡頭 高度 ÷ sin(下緣俯角)；它在畫面上的流速＝速度 × sin(下緣俯角) × sin(飛行方向與那條視線的夾角) ÷ 高度。守同一個流速，
// 上限就是 高度 ×1.2 ÷ (sin 下緣俯角 × sin 夾角)，最高仍是 24。往下看、橫著飛時兩個 sin 都是 1，就是原式。move：這一步的位移 [dx, dy, dz]（沒給＝當橫移）。
export function flowCap(height, view, move = null) {
  const [yaw, pitch] = bearing(view), dip = clamp(pitch + (view.fov ?? 50) / 2, FLIGHT.dipMin, 90) * DEG, len = move ? Math.hypot(move[0], move[1], move[2]) : 0;
  let slip = 1;
  if (len > 1e-9) { const c = (move[0] * Math.sin(yaw * DEG) * Math.cos(dip) + move[1] * Math.cos(yaw * DEG) * Math.cos(dip) - move[2] * Math.sin(dip)) / len; slip = Math.max(Math.sin(FLIGHT.dipMin * DEG), Math.sqrt(Math.max(0, 1 - c * c))); }
  return Math.min(FLIGHT.speedMax, capAt(height) / (Math.sin(dip) * slip));
}
// 畫面四角與上緣中點的視線方向（[左上, 上中, 右上, 左下, 右下]）。
function rays(view, aspect) {
  const [yaw, pitch] = bearing(view), cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG), cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG), k = Math.tan((view.fov / 2) * DEG);
  const f = [sy * cp, cy * cp, -sp], r = [cy, -sy, 0], u = [sy * sp, cy * sp, cp];
  return [[-1, 1], [0, 1], [1, 1], [-1, -1], [1, -1]].map(([x, y]) => [0, 1, 2].map(i => f[i] + r[i] * x * k * aspect + u[i] * y * k));
}
// 那五條視線落在高度 z0 的平面上哪裡；朝天的視線回 null（那裡畫的是天空）。
const hit = (eye, d, z0) => { if (d[2] >= 0) return null; const t = (z0 - eye[2]) / d[2]; return [eye[0] + d[0] * t, eye[1] + d[1] * t]; };
export const footprint = (view, aspect, z0 = 0) => rays(view, aspect).map(d => hit(view.eye, d, z0));
// 天際線（camera-polish 2，使用者 12/22 參考片「開場四分之一是天空」）：狩獵沉浸的遠處淡進天空（odin-gfx AIR：離鏡頭 30～190 格、飛多高再往外推多少），所以高空可以抬頭看地平線。
// dip：俯角＝鏡片 × 0.27，地平線落在畫面上緣往下約四分之一；reach：朝那個方向走「離地高度＋125 格」還在地圖裡才准抬頭——那裡霧已蓋掉六成多，地圖邊只剩一條淡淡的天際線。
export const SKYLINE = Object.freeze({ dip: 0.27, reach: 125 });
// 這五條視線都露不出地圖外：落在 inside(x, y) 裡，或那個方位的地圖邊比霧還遠（land(x, y)：在不在地圖裡；沒給＝不准抬頭：洞穴沒有空氣）。
export function framed(view, aspect, inside, z0 = 0, land = null) {
  const far = SKYLINE.reach + Math.max(0, view.eye[2] - z0);
  return rays(view, aspect).every(d => { const p = hit(view.eye, d, z0), l = Math.hypot(d[0], d[1]) || 1; return (p && inside(p[0], p[1])) || Boolean(land?.(view.eye[0] + (d[0] / l) * far, view.eye[1] + (d[1] / l) * far)); });
}
// 從 eye 朝 yaw（度，正北順時針）看，俯角從 want 起每次加 step 度壓到 framed 為止（最多 80°）；回傳注視點（在 z0 平面上）。
export function fitAim(eye, yaw, want, fov, aspect, inside, z0 = 0, step = 2, land = null) {
  for (let dip = want; ; dip += step) {
    const L = Math.max(1, eye[2] - z0) / Math.sin(dip * DEG), aim = [eye[0] + Math.sin(yaw * DEG) * Math.cos(dip * DEG) * L, eye[1] + Math.cos(yaw * DEG) * Math.cos(dip * DEG) * L, eye[2] - Math.sin(dip * DEG) * L];
    if (dip >= 80 || framed({ eye, aim, fov }, aspect, inside, z0, land)) return aim;
  }
}

// 一條軌＝一台虛擬空拍機的整段飛行。keys: { t, e, a, fov, stop?, seg?, follow?, fa? }（t 秒，遞增）。回傳 u => { eye, aim, fov, seg, follow, fa }。
// follow：鏡頭位置跟主角位移的比例；fa：注視點跟主角位移的比例（沒寫＝同 follow；看著主角的鏡頭 fa 是 1，位置可以還沒跟）。
// 切線取前後兩點的差（非等間隔 Catmull-Rom）：速度連續、不停死；stop 的點切線為零（定格、落地）。
export function track(keys) {
  const n = keys.length;
  const tan = (f, i) => { if (keys[i].stop || n < 2) return [0, 0, 0]; const a = keys[Math.max(0, i - 1)], b = keys[Math.min(n - 1, i + 1)], dt = b.t - a.t || 1; return [0, 1, 2].map(k => (b[f][k] - a[f][k]) / dt); };
  const me = keys.map((_, i) => tan('e', i)), ma = keys.map((_, i) => tan('a', i));
  const segAt = i => { for (let j = i; j >= 0; j--) if (keys[j].seg) return keys[j].seg; return null; };
  const fo = k => k.follow ?? 0, fa = k => k.fa ?? fo(k);
  const at = i => ({ eye: [...keys[i].e], aim: [...keys[i].a], fov: keys[i].fov, seg: segAt(i), follow: fo(keys[i]), fa: fa(keys[i]) });
  const fn = u => {
    if (u <= keys[0].t) return at(0);
    if (u >= keys[n - 1].t) return at(n - 1);
    let i = 0; while (keys[i + 1].t <= u) i++;
    const A = keys[i], B = keys[i + 1], d = B.t - A.t, s = (u - A.t) / d, s2 = s * s, s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2, ease = s2 * (3 - 2 * s);
    const mix = (f, m) => [0, 1, 2].map(k => h00 * A[f][k] + h10 * d * m[i][k] + h01 * B[f][k] + h11 * d * m[i + 1][k]);
    return { eye: mix('e', me), aim: mix('a', ma), fov: A.fov + (B.fov - A.fov) * ease, seg: segAt(i), follow: fo(A) + (fo(B) - fo(A)) * ease, fa: fa(A) + (fa(B) - fa(A)) * ease };
  };
  fn.end = keys[n - 1].t; fn.keys = keys;
  return fn;
}

// 依速度上限排時間：每一段的秒數＝長度 ÷（f × 兩端上限的平均）；dt 直接指定秒數。ground(x, y)：該格地面高度。上限照兩端各自的畫面（flowCap）。
export function timed(keys, ground, t0 = 0) {
  let t = t0;
  keys.forEach((k, i) => {
    if (i) {
      const p = keys[i - 1], move = [k.e[0] - p.e[0], k.e[1] - p.e[1], k.e[2] - p.e[2]], cap = q => flowCap(q.e[2] - ground(q.e[0], q.e[1]), { eye: q.e, aim: q.a, fov: q.fov }, move);
      t += k.dt ?? Math.hypot(...move) / ((k.f ?? FLIGHT.cruise) * (cap(p) + cap(k)) / 2);
    }
    k.t = t;
  });
  return keys;
}

// world: { size: [w, h], ground(x, y), walkable(x, y), tops(x, y) 地物頂離地幾格（沒給＝都沒有） }。hero: [x, y, z]。from: 起飛前的畫面 { eye, aim, fov }（餘韻鏡，不切，接著動）。
// n: 第幾段離場（0 起）：偶數甲、奇數乙（兩種都是一條飛到底）；環繞方向每兩段對調；回程的方位每段換（偏好 n×135°，挑沿途開闊的）。aspect：畫面寬÷高（算畫面四角用）。
export function planDeparture({ world, hero, from, n, aspect = 0.46 }) {
  const [W, H] = world.size, S = Math.min(W, H), g = world.ground, tops = world.tops ?? (() => 0), variant = n % 2 ? 'b' : 'a', spin = n % 4 < 2 ? 1 : -1, oz = hero[2];
  const R = variant === 'a' ? 56 : 62, r = Math.min(72, Math.max(25, S * 0.2)), top = r * 0.6, E = FLIGHT.edge; // R：路線點（回程的起點）離主角多遠；r：環繞半徑；top：環繞高度（r2：43 格。§5.3 寫 80～105 格、俯 30° 看到地平線——畫面四角不准出圖之後，80 格高要俯 50° 以上才裝得下，等於從正上方看著轉；降到 43 格俯 35°～45°，一樣看得到 150 格外，是斜的）
  const inside = (x, y, m = E) => x >= m && y >= m && x <= W - m && y <= H - m;
  const dir = th => [Math.sin(th * DEG), Math.cos(th * DEG)], polar = (c, th, rad) => { const d = dir(th); return [c[0] + d[0] * rad, c[1] + d[1] * rad]; }; // th：從正北順時針
  const walkTo = (a, b, s) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s], turn = (a, b) => Math.abs(turnTo(a, b));
  const C = [clamp(hero[0], r + E, W - r - E), clamp(hero[1], r + E, H - r - E)]; // 環繞圓心：主角（靠邊時往地圖裡收，整圈都在圖內）
  const blocked = (x, y, pad = 2) => { for (let dx = -pad; dx <= pad; dx += pad) for (let dy = -pad; dy <= pad; dy += pad) if (!world.walkable(Math.round(x + dx), Math.round(y + dy))) return true; return false; };
  // 回程的路（X8）：從 A 到落點的曲線（側向擺幅 5 格，sign：往哪一側擺），s 是 0～1 的進度。
  const lane = (A, land, sign, s) => { const p = walkTo(A, land, s), d = dir(toward(A, land) + 90 * sign), sway = Math.sin(s * Math.PI) * 5; return [p[0] + d[0] * sway, p[1] + d[1] * sway]; };
  // 回程走哪個方位（th：路線點在主角的哪一邊）：這條曲線上沒有被樹幹、樹冠、牆擋到的比例；路線點要在地圖內縮 40 格以內。
  // 回程是朝主角平視的：他背後到地圖邊緣要有 150 格以上（room），地平線上才看不到地圖外的黑邊。回傳 [方位, 擺哪一側] 或 null。
  const clear = (th, sign) => { const A = polar(hero, th, R); if (!inside(A[0], A[1])) return -1; let ok = 0; for (let i = 0; i < 15; i++) { const p = lane(A, hero, sign, (i / 15) * 0.85); if (!blocked(p[0], p[1]) && !crown(p[0], p[1], g(p[0], p[1]) + 5)) ok++; } return ok / 15; };
  const room = th => { const d = dir(th + 180); return Math.min(d[0] > 1e-6 ? (W - hero[0]) / d[0] : d[0] < -1e-6 ? -hero[0] / d[0] : Infinity, d[1] > 1e-6 ? (H - hero[1]) / d[1] : d[1] < -1e-6 ? -hero[1] / d[1] : Infinity); };
  const pick = list => { const rows = list.flatMap(th => [spin, -spin].map(sign => [th, sign, clear(th, sign)])).filter(row => row[2] >= 0);
    const key = row => (room(row[0]) >= 150 ? 2 : 0) + row[2], best = rows.sort((a, b) => key(b) - key(a))[0]; return best ? [best[0], best[1]] : null; }; // 先看背後夠不夠深，再看哪條最空；一樣好就照傳進來的順序（偏好的方位在前）。沒有任何路線點在圖內（地圖太小）＝null，這一段不飛
  // 上空 z（絕對高度）有沒有樹冠、屋頂擋著：頂高只記在有頂點的格子，所以看周圍 pad 格。
  const crown = (x, y, z, pad = 1) => { for (let dx = -pad; dx <= pad; dx++) for (let dy = -pad; dy <= pad; dy++) { const i = Math.round(x) + dx, j = Math.round(y) + dy, t = tops(i, j); if (t > 0 && g(i, j) + t > z) return true; } return false; };
  // 低空的關鍵點：不可走格（樹幹、牆、崖）附近拉高（FLIGHT.lowClear）；樹幹之間只有樹冠蓋著的，壓低從樹冠底下穿（FLIGHT.under）。
  const K = (x, y, h, ax, ay, ah, o = {}) => { const low = h < FLIGHT.lowClear && !o.land && blocked(x, y), z = low ? FLIGHT.lowClear : h < FLIGHT.lowClear && !o.land && crown(x, y, g(x, y) + h - 1) ? Math.min(h, FLIGHT.under) : h; return { e: [x, y, g(x, y) + z], a: [ax, ay, g(ax, ay) + ah], fov: 50, ...o }; };
  // 高空的關鍵點：高度從主角腳下量，但至少高過附近 18 格的地面 10 格（山區：主角在谷底時，環繞那一圈的山比他高幾十格，以前鏡頭會鑽進山裡慢慢爬四十幾秒）；朝 yaw 看，俯角壓到畫面四角不出圖；壓到 80° 還出圖（橫式畫面寬、主角靠邊）就降高度再試，最低 20 格。
  const fits = (x, y) => inside(x, y, FLIGHT.fit), land = (x, y) => inside(x, y, 0);
  const crest = p => { let m = -Infinity; for (let dx = -18; dx <= 18; dx += 6) for (let dy = -18; dy <= 18; dy += 6) if (dx * dx + dy * dy <= 330) m = Math.max(m, g(clamp(p[0] + dx, 0, W - 1), clamp(p[1] + dy, 0, H - 1))); return m; };
  const high = (p, h, yaw, want, o = {}) => { const floor = crest(p) + 10; for (let hh = h; ; hh *= 0.85) { const e = [p[0], p[1], Math.max(oz + hh, floor)], fov = o.fov ?? 50, a = fitAim(e, yaw, want, fov, aspect, fits, oz, 2, land); if (hh < 20 || framed({ eye: e, aim: a, fov }, aspect, fits, oz, land)) return { e, a, fov: 50, ...o }; } };
  const toward = (p, q) => Math.atan2(q[0] - p[0], q[1] - p[1]) / DEG;
  const ring = (th, h, o) => { const p = polar(C, th, r); return high(p, h, toward(p, C), (o?.fov ?? 50) * SKYLINE.dip, o); };
  const heroAim = [hero[0], hero[1], 1.2];
  const start = { e: [...from.eye], a: [...from.aim], fov: from.fov, stop: true, seg: 'X1', follow: 1 }; // 起飛段跟著主角：他走動時仍在畫面裡越來越小
  // 起飛（X1，camera-polish 2）：往後退著升——看主角的俯角一直在 30° 以內、鏡頭抬著（地平線留在上緣往下四分之一），他在畫面下半越來越小；以前貼著他往上爬，俯角壓到 55°，整段只看得到腳邊的地。
  // 退的方向：現在這台機那一側 ±90° 內，挑「回頭看過去不是地圖邊（不然鏡頭要壓低、看不到天）、沿路樹冠少、轉得少」的。回傳關鍵點與最後那一點的位置。
  const takeoff = (fov, hold) => {
    const d0 = Math.hypot(from.eye[0] - hero[0], from.eye[1] - hero[1]) || 1, th = toward(hero, from.eye), h0 = from.eye[2] - oz, r1 = Math.max(d0 * 1.5, 10), r2 = Math.max(d0 * 2.6, 26), h1 = Math.max(h0, Math.min(h0 + 4, r1 * 0.4)), h2 = Math.max(h1 + 2, r2 / 2);
    const foul = off => { let n = 0; for (let i = 1; i <= 10; i++) { const s = i / 10, p = polar(hero, th + off * Math.min(1, s * 1.5), d0 + (r2 - d0) * s); if (crown(p[0], p[1], oz + h0 + (h2 - h0) * s - 1)) n++; } const e = polar(hero, th + off, r2), v = polar(e, th + off + 180, SKYLINE.reach + h2); return n + (land(v[0], v[1]) ? 0 : 6) + Math.abs(off) / 45; };
    const off = [0, 15, -15, 30, -30, 45, -45, 60, -60, 75, -75, 90, -90].map(a => [a, foul(a)]).reduce((b, a) => (a[1] < b[1] - 1e-9 ? a : b))[0];
    const at = (rad, k, h, o) => { const p = polar(hero, th + off * k, rad), e = [p[0], p[1], Math.max(oz + h, g(p[0], p[1]) + h / 2)], see = Math.atan2(e[2] - oz - 0.8, rad) / DEG, sky = fov * SKYLINE.dip, dip = see <= sky ? see : Math.max(sky, see - fov * 0.26), yaw = toward(p, hero) * DEG;
      return { e, a: [e[0] + Math.sin(yaw) * rad, e[1] + Math.cos(yaw) * rad, e[2] - Math.tan(dip * DEG) * rad], fov, follow: 1, ...o }; }; // 他在畫面中線下最多 fov × 0.26
    const grow = (a, b) => Math.log(b / a) / 0.3; // 到主角的距離每秒最多 +35%（FLIGHT.x1GrowPerS）：照這個排時間，播放時不必再壓慢
    return { keys: [{ ...start }, { ...start, dt: hold }, at(r1, 0.8, h1, { dt: Math.max(1.6, grow(d0, r1)) }), at(r2, 1, h2, { dt: grow(r1, r2) })], end: polar(hero, th + off, r2) };
  };
  // 回程（X8 貼地穿梭）：從路線點 A 朝主角飛，曲線（側向擺幅 5 格）、高 4.2～6.5 格、整段看著主角（fa 1：他走動也在畫面裡）；位置的 follow 0 → 1：落點跟著他（§4.6）。
  const racer = (A, land, landH, sign) => {
    const keys = [], side = dir(toward(A, land) + 90); let off = 0; // off：上一點往旁邊讓了幾格
    for (const [s, h, follow] of [[0, 6.5, 0], [0.22, 6, 0.25], [0.45, 5.5, 0.5], [0.66, 5, 0.8], [0.84, 4.2, 1]]) {
      const c = lane(A, land, sign, s), from0 = keys.at(-1)?.e, bad = o => { const q = [c[0] + side[0] * o, c[1] + side[1] * o], mid = from0 ? walkTo(from0, q, 0.5) : q; return [q, mid].reduce((n, z) => n + (blocked(z[0], z[1]) ? 3 : 0) + (crown(z[0], z[1], g(z[0], z[1]) + h - 1) ? 1 : 0), 0) + Math.abs(o) * 0.05 + Math.abs(o - off) * 0.05; };
      off = [0, 3, -3, 6, -6, 9, -9].map(o => [o, bad(o)]).reduce((b, a) => (a[1] < b[1] - 1e-9 ? a : b))[0]; // 樹擋在路上就往旁邊讓，從樹與樹之間穿過去（一樣空就不讓）
      keys.push(K(c[0] + side[0] * off, c[1] + side[1] * off, h, ...heroAim, { follow, fa: 1, f: s ? 0.85 : undefined, seg: s ? undefined : 'X8' }));
    }
    keys.push(K(land[0], land[1], landH, ...heroAim, { follow: 1, land: true, stop: true, f: 0.6, seg: 'LAND' }), K(land[0], land[1], landH, ...heroAim, { follow: 1, land: true, stop: true, dt: 0.9 }));
    return keys;
  };
  const prefer = (n * 135) % 360;
  if (variant === 'a') { // 甲：一機一鏡到底（50° 一顆鏡頭，0 次換機）。同一個旋向的螺旋：爬升進環繞 → 繞 → 邊繞邊降到路線點 → 朝主角穿梭 → 落點。
    // 進環繞的那一點取在「現在這台機」那一側：鏡頭往外退著爬升，視線一路朝著主角與圓心，不必大轉。
    const up = takeoff(50, 0.3), th0 = toward(C, up.end), sweeps = [150, 172.5, 195, 217.5, 240, 262.5].sort((a, b) => turn(prefer, th0 + spin * a) - turn(prefer, th0 + spin * b));
    const way = pick(sweeps.map(a => th0 + spin * a));
    if (!way) return null;
    const beta = way[0], total = ((spin * (beta - th0)) % 360 + 360) % 360, down = Math.max(50, total - 100), P = polar(hero, beta, R), land = polar(hero, beta, 15), th = a => th0 + spin * a;
    const keys = [...up.keys,
      ring(th(8), top * 0.5, { seg: 'X6' }), ring(th(22), top * 0.92), ring(th(36), top)]; // 邊爬邊抬頭（樣片自評第 4 點）
    for (let a = 50; a < down - 1; a += Math.min(28, down - a)) keys.push(ring(th(a), top));
    // 下降（X3）：繼續同方向繞，半徑收到路線點、高度降到樹梢；視線從圓心往飛行方向帶一點（繼續探索），到路線點時正對主角。全程在前進，不在原地轉頭。
    for (const [s, w, h, lead, want] of [[0, 0, top, 0, 13.5], [0.32, 0.25, top * 0.72, 6, 14], [0.6, 0.55, top * 0.5, 0, 15], [0.82, 0.85, 14, 0, 0]]) {
      const a = down + (total - down) * s, p = walkTo(polar(C, th(a), r), polar(hero, th(a), R), w);
      keys.push(want ? high(p, h, toward(p, hero) - spin * lead, want, { f: 0.62, fa: 1, seg: s ? undefined : 'X3' }) : K(p[0], p[1], h, ...heroAim, { f: 0.62, fa: 1 })); // 最後一點（樹梢）起正對主角
    }
    keys.push(...racer(P, land, 2.4, way[1]));
    return { variant, track: track(timed(keys, g)), point: P };
  }
  // 乙（camera-polish 4，使用者 12/22 選定「三機接力接成一條飛行」）：吊臂升空 → 高空環繞 → 降到怪的高度看別處 → 貼地穿梭回主角，一條軌不剪（40°，貼地才放寬到 50°）。以前是三台機各飛各的、換三次機＝三刀。
  // 繞的方向與路線點一起挑：繞過去就是下降的方向（從環繞切線直接滑進去，不必掉頭），而且往前看是內陸（一路看得到天）；再看回程夠不夠空。
  const up = takeoff(40, 0.5), th0 = toward(C, up.end), tangent = (beta, s) => { const d = dir(beta + 90); return [d[0] * s, d[1] * s]; };
  const deep = (beta, s) => { const p = polar(hero, beta, R), v = tangent(beta, s); return land(p[0] + v[0] * (SKYLINE.reach + 20), p[1] + v[1] * (SKYLINE.reach + 20)); };
  const ways = [spin, -spin].flatMap(s => [120, 142.5, 165, 187.5, 210, 232.5].map(a => [th0 + s * a, s, a])).sort((x, y) => (deep(y[0], y[1]) ? 1 : 0) - (deep(x[0], x[1]) ? 1 : 0) || turn(prefer, x[0]) - turn(prefer, y[0]));
  let pickB = null, wayB = null; for (const need of [true, false]) { const list = ways.filter(w => deep(w[0], w[1]) === need); if (!list.length) continue; wayB = pick(list.map(w => w[0])); if (wayB) { pickB = list.find(w => w[0] === wayB[0]); break; } }
  if (!wayB) return null;
  const [beta, sB] = pickB, P = polar(hero, beta, R), ahead = tangent(beta, sB), into = (x, y) => [clamp(x, E, W - E), clamp(y, E, H - E)], back = k => [P[0] - ahead[0] * k, P[1] - ahead[1] * k];
  const far = into(...back(40)), mid = into(...back(26)), sweep = ((sB * (toward(C, far) - th0)) % 360 + 360) % 360, steps = Math.max(2, Math.round(sweep / 28)), keys = [...up.keys];
  for (let i = 1; i <= steps; i++) { const s = i / (steps + 1); keys.push(ring(th0 + sB * sweep * s, top * (i === 1 ? 0.55 : s < 0.7 ? 1 : 0.78), { fov: 40, seg: i === 1 ? 'X6' : undefined })); }
  const at = (k, h, look, ah, o) => K(...back(k), h, ...back(k - look), ah, { fov: 40, f: 0.5, ...o });
  keys.push(high(far, 21, toward(far, P), 40 * SKYLINE.dip, { fov: 40, seg: 'X3' }), high(mid, 17, toward(mid, P), 40 * SKYLINE.dip, { fov: 40, f: 0.5 }), // 慢慢降（使用者 12/09）；往前看、不盯著腳下
    at(13, 13, 38, 4), at(6, 8, 24, 2), at(2, 3.6, 10, 1, { seg: 'X4' }), at(0.5, 1.8, 9.5, 0.8, { dt: 2 }), at(-1, 1.7, 9, 0.8, { dt: 2.4 })); // 降到怪的高度停一下看別處；不准完全靜止：每秒 0.3～0.5 格的漂移
  // 落點（r2，審查擋合併 3）：主角 10.5 格外、高 3 格、朝他看——全身與身邊的怪都在畫面裡；從來的方向偏 25°，繞到位的弧在遠處飛完，不貼臉轉。
  const home = racer(polar(hero, beta, 50), polar(hero, beta + 25 * wayB[1], 10.5), 3, wayB[1]);
  return { variant, track: track(timed([...keys, ...home], g)), point: P };
}

// 洞穴的離場（g211-hunt-cave-cam；使用者 12/17 01:59「用上帝视角去鸟看整个场景，然后环绕」）：爬升 → 俯角 65° 緩慢環繞 100° → 從上方降回主角。
// 原廠對照：Legacy 室內只有鎖高俯角（Camera.js:295-305 angle 230、:363-396 限轉角與 zoom），沒有離場；所以照甲的關鍵點＋Hermite（track／timed／pace 同一套防暈）。
// 取景（R2-6「黑色虛空佔比越小越好」）：畫面 5×9 個點落到地面，離可走格 3 格內（通道與兩旁的岩壁）＝地圖，其餘（洞穴中間的黑坑、地圖外）＝虛空。
// 高度依地圖大小（R2-6）：從「直式畫面的寬＝可走範圍 5%～95% 短邊的一半」起，往下（每次 ×0.85）到地圖佔 ≥ 60% 為止；中心先試可走格重心最近的可走格、再試主角。
// 都不到 60% 就取佔比最高的，低於 50%＝這一段跳過（null）。
// 高度也至少高過通道與兩旁岩壁的最高處（牆頂）10 格。avoid：上一段的起點，離它不到 30° 就錯開 40°。起點、旋向每段不同（現在這台機那一側 ±60° 內，n×77° 取 120 的餘數：相鄰幾段差 34°～77°；單雙段反向）；沒有可走格＝null：
// 起點在鏡頭這一側；爬升、環繞、下降的關鍵點都是俯角 ≤ 65°——不從注視點正上方往下看（那裡一點點平移就是整個畫面在轉，會撞每秒 24° 的轉向上限）。可走格太少（< 20 個取樣）也是 null。
export function planOverlook({ world, hero, from, n, aspect = 0.46, avoid = null }) {
  // 可走格只記旗標與 x／y 計數直方圖（R4-6：不再建每格一個 [x, y] 陣列再排序，輸出逐值相同）；重心、最近格照原本的列優先順序走。
  const [W, H] = world.size, oz = hero[2], DIP = 65, SWEEP = 100, spin = n % 2 ? -1 : 1, map = new Uint8Array(W * H), walk = new Uint8Array(W * H), hx = new Uint32Array(W), hy = new Uint32Array(H);
  let count = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (world.walkable(x, y)) { walk[y * W + x] = 1; hx[x]++; hy[y]++; count++; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < W && y + dy < H) map[(y + dy) * W + x + dx] = 1; }
  if (!count) return null;
  const q = (h, p) => { const at = Math.floor((count - 1) * p); for (let v = 0, s = 0; v < h.length; v++) if ((s += h[v]) > at) return v; }; // 排序後第 at 個值
  const span = Math.min(q(hx, 0.95) - q(hx, 0.05), q(hy, 0.95) - q(hy, 0.05));
  const mid = [0, 0]; for (let i = 0; i < walk.length; i++) if (walk[i]) { mid[0] += (i % W) / count; mid[1] += Math.floor(i / W) / count; }
  let core = null; for (let i = 0; i < walk.length; i++) if (walk[i]) { const c = [i % W, Math.floor(i / W)]; if (!core || Math.hypot(c[0] - mid[0], c[1] - mid[1]) < Math.hypot(core[0] - mid[0], core[1] - mid[1])) core = c; }
  let wall = -Infinity; for (let i = 0; i < map.length; i++) if (map[i]) wall = Math.max(wall, world.ground(i % W, Math.floor(i / W))); // 牆頂：通道與兩旁 3 格內的岩壁最高處
  const th1 = Math.atan2(from.eye[0] - mid[0], from.eye[1] - mid[1]) / DEG + ((n * 77) % 120) - 60, th0 = avoid !== null && Math.abs(turnTo(th1, avoid)) < 30 ? avoid + 40 * spin : th1, th = a => th0 + spin * a, k = Math.tan(25 * DEG);
  const at = (C, a, D) => { const t = th(a) * DEG, r = D * Math.cos(DIP * DEG); return { e: [C[0] + Math.sin(t) * r, C[1] + Math.cos(t) * r, oz + D * Math.sin(DIP * DEG)], a: [C[0], C[1], oz], fov: 50 }; };
  const share = (C, D) => { let hit = 0, all = 0; // 環繞 0、50、100° 三個位置，畫面 5×9 個點落在地圖上的比例
    for (const a of [0, 50, 100]) { const v = at(C, a, D), [yaw, pitch] = bearing({ eye: v.e, aim: v.a }), cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG), cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG);
      for (let i = 0; i < 5; i++) for (let j = 0; j < 9; j++) { const x = -1 + i / 2, y = -1 + j / 4, d = [sy * cp + cy * x * k * aspect + sy * sp * y * k, cy * cp - sy * x * k * aspect + cy * sp * y * k, -sp + cp * y * k]; all++;
        if (d[2] < 0) { const t = (oz - v.e[2]) / d[2], px = Math.round(v.e[0] + d[0] * t), py = Math.round(v.e[1] + d[1] * t); if (px >= 0 && py >= 0 && px < W && py < H && map[py * W + px]) hit++; } } }
    return hit / all; };
  const low = Math.max(30, (wall - oz + 10) / Math.sin(DIP * DEG)); let best = null;
  for (const C of [core, [hero[0], hero[1]]]) for (let D = Math.max(low, span / (4 * k * aspect)); D >= low - 1e-9; D = D * 0.85 < low && D > low ? low : D * 0.85) { const v = share(C, D); if (!best || v > best.q + 1e-9 || (best.q >= 0.6 && v >= 0.6 && D > best.D)) best = { C, D, q: v }; if (v >= 0.6) break; }
  if (best.q < 0.5) return null;
  const { C, D } = best, back = unit2(from.eye[0] - hero[0], from.eye[1] - hero[1]), top = oz + Math.max(30, wall - oz + 10), flat = (top - oz) / Math.tan(DIP * DEG);
  const aim = [hero[0], hero[1], oz + 1.2], open = [0, 45, 90, 135, 180, 225, 270, 315].map(a => a * DEG).find(t => [1, 2, 3, 4].every(s => world.walkable(Math.round(hero[0] + Math.sin(t) * s), Math.round(hero[1] + Math.cos(t) * s)))) ?? 0;
  const keys = [{ e: [...from.eye], a: [...from.aim], fov: from.fov, stop: true, seg: 'X1', follow: 1 }, { e: [...from.eye], a: [...from.aim], fov: from.fov, dt: 0.3, follow: 1 },
    { e: [hero[0] + back[0] * 6, hero[1] + back[1] * 6, oz + 12], a: aim, fov: 50, dt: 1.6, follow: 1 },
    { ...at(C, 0, D * 0.8), seg: 'X2', follow: 0.5 }]; // 沿環繞起點那條 65° 的線爬上去（每個關鍵點都是同一個俯角，不經過正上方往下看）
  for (let a = 0; a <= SWEEP; a += 20) keys.push({ ...at(C, a, D), dt: a ? 2.4 : undefined, seg: a ? undefined : 'X6' }); // 環繞：每 20° 2.4 秒（每秒約 8°，慢慢繞；速度與轉向仍由 pace 壓在上限內）
  keys.push({ e: [hero[0] + Math.sin(open) * Math.max(8, flat), hero[1] + Math.cos(open) * Math.max(8, flat), top], a: aim, fov: 50, f: 0.62, fa: 1, follow: 1, seg: 'X3' },
    { e: [hero[0] + Math.sin(open) * 4, hero[1] + Math.cos(open) * 4, oz + 8], a: aim, fov: 50, f: 0.6, follow: 1, stop: true, seg: 'LAND' }, { e: [hero[0] + Math.sin(open) * 4, hero[1] + Math.cos(open) * 4, oz + 8], a: aim, fov: 50, follow: 1, stop: true, dt: 0.9 });
  return { variant: 'cave', ring: th0, track: track(timed(keys, world.ground)), point: C, share: best.q, height: D * Math.sin(DIP * DEG) };
}
const unit2 = (x, y) => { const l = Math.hypot(x, y); return l > 0.01 ? [x / l, y / l] : [0, 1]; };
// 這一幀航線時間可以走多少（0～1 倍的 dt）：照航線在 u 的實際速度與轉向，壓到速度上限的 share 倍與每秒 turnDps × turnShare 度以內。
// 這是防暈的保證來源：不管航線怎麼排，播放都不超速；view 是 u 的畫面，next 是 u + step 的畫面。
// near：近物的速度上限（nearCap；沒有近物＝Infinity）。
export function pace(view, next, step, height, share = 0.97, turnShare = 0.92, near = Infinity) {
  if (!(step > 0)) return 1;
  const m = [next.eye[0] - view.eye[0], next.eye[1] - view.eye[1], next.eye[2] - view.eye[2]], move = Math.hypot(m[0], m[1], m[2]) / step;
  const [y0, p0] = bearing(view), [y1, p1] = bearing(next);
  const turn = Math.max(Math.abs(turnTo(y0, y1)), Math.abs(p1 - p0)) / step;
  return Math.min(1, move > 0 ? (Math.min(flowCap(height, view, m), near) * share) / move : 1, turn > 0 ? (FLIGHT.turnDps * turnShare) / turn : 1);
}
// 近物的速度上限：dist＝鏡頭到最近地物的水平距離（格）。擦過時角速度＝速度 ÷ 距離，守 nearRad。
export const nearCap = dist => FLIGHT.nearRad * Math.max(0.5, dist);
export const turnTo = (from, to) => ((((to - from + 540) % 360) + 360) % 360) - 180;
// 畫面朝向：[水平轉角, 俯角]（度；俯角正的是往下看）。
export function bearing(view) {
  const dx = view.aim[0] - view.eye[0], dy = view.aim[1] - view.eye[1], dz = view.aim[2] - view.eye[2], flat = Math.hypot(dx, dy);
  return [Math.atan2(dx, dy) / DEG, Math.atan2(-dz, flat) / DEG, Math.hypot(flat, dz)];
}

// ---- 電影滑軌（g211-hunt-rail，使用者 12/22「絲滑一些、滑軌感」）。原廠 Camera.update（Renderer/Camera.js:501-551）是每幀走剩餘距離的一個比例（lerp）：
// 起步速度瞬間到頂、只有收尾緩。這裡改成「先限速、再過三階臨界阻尼（三個相同的實極點）」：目標先以 turn／eye 為上限的速度追（跳變變成等速），
// 濾波器讓加速度也連續（加加速度有限），並把目標的速度往前餵 lead 成：主角等速走時鏡頭幾乎不落後，起步與停下最多差約 0.9×速度÷角頻率。
// 步長固定 ≤ 8 ms、目標在兩幀之間直線內插，所以 15／30／60 fps 走同一條軌跡。
export const RAIL = Object.freeze({
  wEye: 8, wTurn: 6.5, wFov: 4, lead: 0.9, // 角頻率（每秒）：速度變化約 3÷w 秒走完；lead：目標速度的前饋
  turn: 23, eye: 24, fov: 16, // 追目標的上限：轉向與俯仰（度／秒，防暈 24 之內）、位置（格／秒）、鏡片（度／秒）
  drift: 1.6, slow: 15, // 注視點跳到別的地方（換目標、目標倒下）時：差多少慢慢補——每秒補 1.6 倍的差、最快每秒 15°，不是全速甩過去
  minMs: 2000, maxMs: 6500, // 兩個機位之間滑過去要多久（參考影片每次加減速 2～5 秒）；超過就不滑
  ramp: 0.3, // 滑的速度曲線：頭尾各三成在加減速
  settleMs: 800, // 滑到之後景深慢慢帶進來
  pushPerS: 0.014, pushMax: 0.1, // 定住的鏡頭：沿視線慢慢推近，每秒 1.4%、最多一成
});
// 一個軸走一步：goal 以每步最多 dp 的速度追（dp 已限速），x 照三階臨界阻尼跟著 p；top：速度的硬上限（前饋的過衝不准超過它）。
function spring(c, dp, w, h, top) {
  c.p += dp; c.a += (w * w * w * (c.p - c.x) + 3 * w * w * ((RAIL.lead * dp) / h - c.v) - 3 * w * c.a) * h;
  c.v += c.a * h; if (Math.abs(c.v) > top) { c.v = Math.sign(c.v) * top; c.a = 0; }
  c.x += c.v * h;
}
export function createRail() {
  let eye = null, yaw, pitch, fov, was, cold = false, hopped = false; // 每個軸 { x, v, a }；p：限速後的目標
  const chan = x => ({ x, v: 0, a: 0, p: x, to: x }); // to：上一步的目標；目標在動就跟（to 的變化），跳開的那一段留在 to − p 慢慢補
  const pan = (c, to, h, share, slow) => { const lim = RAIL.turn * share * h, track = clamp(turnTo(c.to, to), -lim, lim); c.to = to; const left = turnTo(c.p + track, to); spring(c, clamp(track + clamp(left * RAIL.drift, -slow, slow) * h, -lim, lim), RAIL.wTurn, h, FLIGHT.turnDps); };
  return {
    reset() { eye = null; },
    hop() { hopped = true; }, // 主角瞬移：下一步位置直接到位，朝向照樣慢慢轉過去
    // goal：這一幀想要的畫面；cap(eye, move)：這一刻位置的速度上限（離場的地面流速；沒有＝RAIL.eye）。回傳寫出去的畫面。
    // lens：鏡片也過滑軌（分格的主格不過：鏡片跟著格形變，慢半拍就把人擠出格外）。
    // turn：轉向上限的幾成（離場的冷卻段）；slow：注視點跳開時最快補多快（離場照轉向上限：爬升時俯角要來得及壓，畫面四角才不出圖）。keep：構圖守門 { at 主角、x／up／down 安全框 }——從鏡頭「實際」的位置看，主角快出框（走動、換目標時注視點拉到別處）就把畫面朝他轉過去、讓他留在框邊。
    step(goal, ms, { cap = null, keep = null, aspect = 1, turn = 1, slow = RAIL.slow, lens = true } = {}) {
      if (!eye) { const [y, p] = bearing(goal); eye = goal.eye.map(chan); yaw = chan(y); pitch = chan(p); fov = chan(goal.fov); was = goal; cold = true; } // 剛切過：直接到位
      else if (cold && ms > 0) { // 切過之後的第二幀：接上目標的速度（切過去時鏡頭已經在動，不是從零加速）
        const [y, p] = bearing(goal), per = 1000 / ms, rate = d => clamp(d * per, -RAIL.turn, RAIL.turn);
        eye.forEach((c, j) => { c.v = (goal.eye[j] - c.x) * per; }); yaw.v = rate(turnTo(yaw.x, y)); pitch.v = rate(p - pitch.x); cold = false;
      }
      if (hopped) { hopped = false; eye = goal.eye.map(chan); was = { ...goal, aim: was.aim }; }
      if (ms > 0) for (let i = 1, n = Math.ceil(ms / 8), h = ms / n / 1000; i <= n; i++) {
        const mix = k => goal[k].map((x, j) => was[k][j] + ((x - was[k][j]) * i) / n), to = mix('eye'), aim = mix('aim');
        const gap = to.map((x, j) => x - eye[j].p), len = Math.hypot(...gap), k = Math.min(1, (RAIL.eye * h) / (len || 1)), from = eye.map(c => c.x);
        eye.forEach((c, j) => spring(c, gap[j] * k, RAIL.wEye, h, Infinity));
        const move = eye.map((c, j) => c.x - from[j]), go = Math.hypot(...move), most = cap ? cap(from, move) * h : Infinity;
        if (go > most) eye.forEach((c, j) => { c.x = from[j] + (move[j] * most) / go; c.v *= most / go; });
        const e = eye.map(c => c.x); let [y, p] = bearing({ eye: e, aim });
        if (keep) { const [hy, hp] = bearing({ eye: e, aim: keep.at }), k = Math.tan((fov.x / 2) * DEG), deg = v => Math.atan(v * k) / DEG, wide = deg(keep.x * aspect); let lo = -wide, hi = wide;
          if (keep.also) { const z = Math.max(1, Math.hypot(keep.also.at[0] - e[0], keep.also.at[1] - e[1])), room = deg(Math.max(0.05, 0.96 - keep.also.w / (z * k * aspect)) * aspect), off = turnTo(hy, bearing({ eye: e, aim: keep.also.at })[0]); if (Math.abs(off) < 60) { const a = Math.max(lo, off - room), b = Math.min(hi, off + room); if (a <= b) { lo = a; hi = b; } else if (off > 0) lo = hi; else hi = lo; } } // also：另一個也要留著的（近身的怪）；兩個塞不下就讓主角留在框邊
          y = hy + clamp(turnTo(hy, y), lo, hi); p = clamp(p, hp + deg(keep.down), hp + deg(keep.up)); }
        pan(yaw, y, h, turn, slow); pan(pitch, p, h, turn, slow);
        spring(fov, clamp(was.fov + ((goal.fov - was.fov) * i) / n - fov.p, -RAIL.fov * h, RAIL.fov * h), RAIL.wFov, h, Infinity);
      }
      if (!lens) fov = chan(goal.fov);
      was = goal;
      const e = eye.map(c => c.x), D = Math.max(1, Math.hypot(...goal.aim.map((x, j) => x - e[j]))), tilt = clamp(pitch.x, -88, 88) * DEG, cp = Math.cos(tilt); // 俯仰過 90° 畫面會翻過去：濾波的過衝不准到那裡
      return { eye: e, aim: [e[0] + Math.sin(yaw.x * DEG) * cp * D, e[1] + Math.cos(yaw.x * DEG) * cp * D, e[2] - Math.sin(tilt) * D], fov: fov.x };
    },
  };
}
// 滑的進度：頭尾各 ramp 在加減速、中間等速（最快是平均的 1÷(1−ramp) 倍）。
export const glideEase = s => { const r = RAIL.ramp, v = 1 / (1 - r); return s <= 0 ? 0 : s >= 1 ? 1 : s < r ? (v * s * s) / (2 * r) : s > 1 - r ? 1 - (v * (1 - s) ** 2) / (2 * r) : v * (s - r / 2); };
// 從畫面 a 滑到畫面 b、進度 e（0～1）：繞著主角走（方位、半徑、高度各自內插），不從他身上穿過去。at：主角現在的位置；from：起滑時他的位置（a 跟著他平移）。lift：中途升高幾格（越過矮物）。
export function glideView(a, b, e, at, from, lift = 0) {
  const p = [a.eye[0] - from[0], a.eye[1] - from[1]], r = [b.eye[0] - at[0], b.eye[1] - at[1]], ta = Math.atan2(p[0], p[1]) / DEG, ra = Math.hypot(...p), t = (ta + turnTo(ta, Math.atan2(r[0], r[1]) / DEG) * e) * DEG, R = ra + (Math.hypot(...r) - ra) * e;
  const z = a.eye[2] - from[2] + at[2], mix = (x, y) => x + (y - x) * e;
  return { eye: [at[0] + Math.sin(t) * R, at[1] + Math.cos(t) * R, mix(z, b.eye[2]) + lift * Math.sin(Math.PI * e) ** 2], aim: a.aim.map((x, i) => mix(x - from[i] + at[i], b.aim[i])), fov: mix(a.fov, b.fov) };
}
