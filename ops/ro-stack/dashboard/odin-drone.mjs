// G8L-211 城鎮空拍機第 1 包（g211-drone-cam PLAN §2、§3、§5.1）：純計算，node 可直接測，不 import vendor。
// 規則：空拍機只動鏡頭；眼睛位置每幀都要通過同一個碰撞查詢（地面＋建物柱高圖＋飛行框）才能寫進 Legacy Camera（PLAN §0）。
// 原廠對照：roBrowserLegacy 的鏡頭繞人物轉、沒有任何碰撞（Renderer/Camera.js:26-37 只夾角度與 zoom、:490-547 update），所以碰撞沒有原廠可照抄（PLAN §1.2）；
//   資料照原廠：地面＝Altitude.getCellHeight（Renderer/Map/Altitude.js:125-152），建物＝MAP_MODELS 合併頂點（Loaders/MapLoader.js:539-604，每頂點 9 個 float、
//   前 3 個是 GL 座標 [x, −高, y]，同 odin-hunt-stage.mjs 的 tops）。偏航／俯仰同 Legacy 的 angle（Camera.js:384 拖曳一個畫面寬 720°，這裡 180°）。
// 借鏡（PLAN §1.4）：軟邊界照 Cinemachine Confiner3D（`t³+0.05` 減速＋硬夾）；掃掠＋分軸沿牆滑照 Unreal FloatingPawnMovement；dt 上限 0.1 s 與子步照
//   three-mesh-bvh characterMovement.js:473、:492；高空略過照 Cesium adjustHeightForTerrain；拖曳平滑 0.125 s／放開 0.25 s 照 camera-controls smoothDamp。

export const DRONE = Object.freeze({
  r: 1.5, // 空拍機球半徑（格）：要包住近裁面四角（cornerDist，三種畫面 ≤ 1.31）＋0.1 以上（PLAN §2.2）
  clear: 2, // 離地下限（SPEC：離地約 2 格）
  roof: 0.5, // 屋頂上再留的餘量：停在 top + r + 0.5（PLAN 第 1 包驗收 4）
  per: 2, // 每格切 2×2 根柱子（0.5 格一根）
  unit: 10, // 柱高的單位：0.1 格（Int16）
  thinArea: 4, thinRise: 2, // 細物過濾：高出地面 2 格以上、面積小於 4 根柱子（1×1 格）的連通塊整塊清除（PLAN §2.3；使用者要「全部都擋」就改 0）
  buffer: 12, topBand: 0.1, slowFloor: 0.05, // 軟邊界：緩衝帶 12 格、高度上限最上面 10%；往外速度乘 (d/b)³ + 0.05（Cinemachine Confiner3D :106-110）
  walkPad: 6, edgePad: 2, // 飛行框＝可走格外接矩形外擴 6 格 ∩ 地圖內縮 2 格（PLAN §3.1）
  fov: 45, hmaxK: 1.1, farMin: 1000, farK: 1.3, near: 1, // 鏡片與高度上限（PLAN §3.3）；near 1 同 Legacy Renderer.js:321
  sub: 0.5, dtMax: 0.1, // 子步每步 ≤ 0.5 格；dt 上限 0.1 秒
  tau: 0.25, dragTau: 0.125, // 速度一階平滑 0.25 s；拖曳中轉向 0.125 s、放開 0.25 s
  pitchMin: 170, pitchMax: 269, yawPerWidth: 180, // Legacy 俯仰 180 平視、>180 俯看；拖曳一個畫面寬＝偏航 180°
  dolly: 0.04, // 雙指每 px 沿視線推多少格（再乘離地高度的倍率）
  aimDist: 10, // 寫給 Legacy 的注視點在眼睛前方幾格（只決定 zoom，畫面相同）
  noticeMs: 1500, touch: 0.5, // 貼邊字卡 1.5 秒；離邊界 0.5 格內算貼上（減速帶最後一段每秒只走 0.05 倍，不等它真的碰到）
});
export const EMPTY = -32768; // 柱子上沒有模型
const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---- 柱高圖（Worker 裡建，PLAN §2.1）
// 三角形在 XZ 平面（地圖平面）上碰到哪些柱子：先切成每列的長條，再切成每一根，切出來的多邊形頂點最高點就是這個三角形在這根柱子上的最高點
// （平面三角形的最高點一定在切出的多邊形頂點上）。邊界含等號：剛好壓線的三角形（垂直牆投影成一條線）兩邊柱子都算到，寧可多擋。
function clipAxis(src, n, axis, lo, hi, out) {
  let m = 0;
  for (let pass = 0; pass < 2; pass++) {
    const inside = pass === 0 ? v => v >= lo : v => v <= hi, edge = pass === 0 ? lo : hi;
    const from = pass === 0 ? src : out.tmp, to = pass === 0 ? out.tmp : out.dst, count = pass === 0 ? n : m;
    m = 0;
    for (let k = 0; k < count; k++) {
      const a = k * 3, b = ((k + 1) % count) * 3, ia = inside(from[a + axis]), ib = inside(from[b + axis]);
      if (ia) { to[m * 3] = from[a]; to[m * 3 + 1] = from[a + 1]; to[m * 3 + 2] = from[a + 2]; m++; }
      if (ia !== ib) {
        const t = (edge - from[a + axis]) / (from[b + axis] - from[a + axis]);
        for (let c = 0; c < 3; c++) to[m * 3 + c] = from[a + c] + (from[b + c] - from[a + c]) * t;
        to[m * 3 + axis] = edge; m++;
      }
    }
    if (!m) return 0;
  }
  return m;
}
// buffer：合併頂點（每頂點 9 個 float，連續 3 個頂點一個三角形）；W、H：地圖格數；ground：每格中心的地面高（W×H，找細物用）。
// 回傳每根柱子上模型的最高點（0.1 格、Int16，EMPTY＝沒有），大小 (W·per)×(H·per)，已做細物過濾。
export function buildTop(buffer, W, H, ground) {
  const P = DRONE.per, PW = W * P, PH = H * P, top = new Int16Array(PW * PH).fill(EMPTY);
  const tri = new Float64Array(9), row = new Float64Array(30), cell = new Float64Array(30), scratch = { tmp: new Float64Array(30), dst: row }, scratch2 = { tmp: new Float64Array(30), dst: cell };
  for (let i = 0; i + 26 < buffer.length; i += 27) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let v = 0; v < 3; v++) {
      const x = buffer[i + v * 9] * P, y = buffer[i + v * 9 + 2] * P, h = -buffer[i + v * 9 + 1];
      if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(h))) { x0 = Infinity; break; }
      tri[v * 3] = x; tri[v * 3 + 1] = y; tri[v * 3 + 2] = h;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    if (!(x0 <= x1)) continue;
    const ja = Math.max(0, Math.floor(y0)), jb = Math.min(PH - 1, Math.floor(y1));
    for (let j = ja; j <= jb; j++) {
      const n = clipAxis(tri, 3, 1, j, j + 1, scratch);
      if (!n) continue;
      let rx0 = Infinity, rx1 = -Infinity;
      for (let k = 0; k < n; k++) { rx0 = Math.min(rx0, row[k * 3]); rx1 = Math.max(rx1, row[k * 3]); }
      const ia = Math.max(0, Math.floor(rx0)), ib = Math.min(PW - 1, Math.floor(rx1));
      for (let c = ia; c <= ib; c++) {
        const m = clipAxis(row, n, 0, c, c + 1, scratch2);
        if (!m) continue;
        let hi = -Infinity;
        for (let k = 0; k < m; k++) hi = Math.max(hi, cell[k * 3 + 2]);
        const v = clamp(Math.ceil(hi * DRONE.unit), EMPTY + 1, 32767), at = j * PW + c;
        if (v > top[at]) top[at] = v;
      }
    }
  }
  if (ground) thin(top, PW, PH, ground, W);
  return top;
}
// 細物過濾（PLAN §2.1、§2.3）：高出地面 thinRise 以上的柱子找 8 連通塊，面積小於 thinArea 的整塊清除（路燈、招牌、旗桿）。
export function thin(top, PW, PH, ground, W, area = DRONE.thinArea) {
  if (!(area > 0)) return top;
  const P = DRONE.per, tall = at => top[at] !== EMPTY && top[at] / DRONE.unit - ground[Math.floor(Math.floor(at / PW) / P) * W + Math.floor((at % PW) / P)] >= DRONE.thinRise;
  const seen = new Uint8Array(PW * PH), stack = [], part = [];
  for (let s = 0; s < top.length; s++) {
    if (seen[s] || !tall(s)) continue;
    seen[s] = 1; stack.push(s); part.length = 0;
    while (stack.length) {
      const at = stack.pop(), x = at % PW, y = (at - x) / PW;
      part.push(at);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, k = ny * PW + nx;
        if (nx >= 0 && ny >= 0 && nx < PW && ny < PH && !seen[k] && tall(k)) { seen[k] = 1; stack.push(k); }
      }
    }
    if (part.length < area) for (const at of part) top[at] = EMPTY;
  }
  return top;
}
// 加寬（PLAN §2.1 topR）：以半徑 rad 根柱子做方形最大值濾波（先橫後直，可分離）。之後每次查詢只讀 1 個值。
export function dilate(top, PW, PH, rad = Math.ceil(DRONE.r * DRONE.per)) {
  const tmp = new Int16Array(top.length), out = new Int16Array(top.length);
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
    let v = EMPTY;
    for (let k = Math.max(0, x - rad), e = Math.min(PW - 1, x + rad); k <= e; k++) if (top[y * PW + k] > v) v = top[y * PW + k];
    tmp[y * PW + x] = v;
  }
  for (let x = 0; x < PW; x++) for (let y = 0; y < PH; y++) {
    let v = EMPTY;
    for (let k = Math.max(0, y - rad), e = Math.min(PH - 1, y + rad); k <= e; k++) if (tmp[k * PW + x] > v) v = tmp[k * PW + x];
    out[y * PW + x] = v;
  }
  return out;
}
export const topMaxOf = top => { let v = EMPTY; for (let i = 0; i < top.length; i++) if (top[i] > v) v = top[i]; return v === EMPTY ? -Infinity : v / DRONE.unit; };
// 實體座標 (x, y)（格；Legacy 實體 position，格中心是整數）的柱子值（格），沒有就 −∞。GL 座標＝實體＋0.5（Camera.js:538-540 的 −0.5）。
export function pillarAt(topR, W, H, x, y) {
  const P = DRONE.per, i = Math.floor((x + 0.5) * P), j = Math.floor((y + 0.5) * P);
  if (!topR || i < 0 || j < 0 || i >= W * P || j >= H * P) return -Infinity;
  const v = topR[j * W * P + i];
  return v === EMPTY ? -Infinity : v / DRONE.unit;
}

// 動畫模型（風車、鐘塔、旗子；原廠 AnimatedModels.add 收的 modelData：box 是模型空間、instances 是 4×4 實例矩陣，AnimatedModels.js:218-235、:477-489；
// Loaders/Model.js:1155-1176 calcBoundingBox）：盒子 8 個角乘上實例矩陣得到世界 AABB（實體座標：GL − 0.5，高＝−Y），當實心柱子（PLAN §2.1）。
// 細物同 thin：腳印不到 1 格²、或上下不到 thinRise（飄的花瓣、細告示牌）不擋。回傳 [x0, y0, x1, y1, top]。
export function boxesOf(box, instances) {
  const out = [];
  for (const m of instances ?? []) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, h0 = Infinity, h1 = -Infinity;
    for (let c = 0; c < 8; c++) {
      const p = [c & 1 ? box.max[0] : box.min[0], c & 2 ? box.max[1] : box.min[1], c & 4 ? box.max[2] : box.min[2]];
      const gx = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], gy = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], gz = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
      x0 = Math.min(x0, gx - 0.5); x1 = Math.max(x1, gx - 0.5); y0 = Math.min(y0, gz - 0.5); y1 = Math.max(y1, gz - 0.5); h0 = Math.min(h0, -gy); h1 = Math.max(h1, -gy);
    }
    if (![x0, x1, y0, y1, h0, h1].every(Number.isFinite)) continue;
    if ((x1 - x0) * (y1 - y0) >= DRONE.thinArea / (DRONE.per * DRONE.per) && h1 - h0 >= DRONE.thinRise) out.push([x0, y0, x1, y1, h1]);
  }
  return out;
}
// 動畫模型盒子在 (x, y) 的最高點：盒子外擴 r（同 dilate），沒有就 −∞。
export function boxTop(boxes, x, y) {
  let v = -Infinity;
  for (const [x0, y0, x1, y1, top] of boxes) if (x >= x0 - DRONE.r && x <= x1 + DRONE.r && y >= y0 - DRONE.r && y <= y1 + DRONE.r && top > v) v = top;
  return v;
}

// ---- 飛行框、高度上限、鏡片（PLAN §3）
// walk：可走格的外接矩形 [x0, y0, x1, y1]；W、H：地圖格數。
export function bounds(walk, W, H, pad = DRONE.walkPad, edge = DRONE.edgePad) {
  const box = { x0: Math.max(walk[0] - pad, edge), y0: Math.max(walk[1] - pad, edge), x1: Math.min(walk[2] + pad, W - 1 - edge), y1: Math.min(walk[3] + pad, H - 1 - edge) };
  if (!(box.x0 <= box.x1 && box.y0 <= box.y1)) return { x0: edge, y0: edge, x1: Math.max(edge, W - 1 - edge), y1: Math.max(edge, H - 1 - edge) };
  return box;
}
const halfTan = (fov, aspect) => { const tV = Math.tan((fov / 2) * DEG); return [tV, tV * aspect]; };
// 高度上限：在上限往正下看時，整個飛行框（任何偏航）都在畫面內：Hmax＝地面最高點＋1.1 × (對角線/2) ÷ min(tV, tH)。
export function hmax(box, groundMax, aspect, fov = DRONE.fov) {
  const [tV, tH] = halfTan(fov, aspect), D = Math.hypot(box.x1 - box.x0, box.y1 - box.y0);
  return groundMax + (DRONE.hmaxK * (D / 2)) / Math.min(tV, tH);
}
export const farOf = top => Math.max(DRONE.farMin, DRONE.farK * top);
// 近裁面四角離眼睛多遠（近裁面在 1 單位，Renderer.js:321）：√(1 + tV² + tH²)。
export function cornerDist(aspect, fov = DRONE.fov) { const [tV, tH] = halfTan(fov, aspect); return DRONE.near * Math.hypot(1, tV, tH); }
// gl-matrix 的 perspective 只把遠裁面寫在 [10]、[14]（mat4.perspective）：換遠裁面只改這兩格，畫面中心的平移（eyeProjection 的 [8]、[9]）不動。
export function farClip(m, near, far) { const nf = 1 / (near - far); m[10] = (far + near) * nf; m[14] = 2 * far * near * nf; return m; }

// ---- 速度與手感（PLAN §3.2、§3.4）
export const speedH = agl => clamp(8 + 0.08 * agl, 8, 80);
export const speedV = agl => clamp(6 + 0.05 * agl, 6, 60);
// 緩衝帶內往外的速度倍率（Cinemachine Confiner3D :106-110）：(d/b)³ + 0.05，帶外 1；取 min(1, …) 讓帶緣連續（偏離理由見 REPORT）。
export function edgeScale(d, b) { if (!(b > 0) || d >= b) return 1; const t = Math.max(0, d) / b; return Math.min(1, t * t * t + DRONE.slowFloor); }
// 臨界阻尼追目標（Unity SmoothDamp，camera-controls CameraControls.ts:2650-2721 同式）。回傳 [新值, 新速度]。
export function smoothDamp(cur, target, vel, time, dt) {
  const omega = 2 / Math.max(1e-4, time), x = omega * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x), change = cur - target, temp = (vel + omega * change) * dt;
  let out = target + (change + temp) * e, v = (vel - omega * temp) * e;
  if ((target - cur > 0) === (out > target)) { out = target; v = (out - target) / Math.max(dt, 1e-6); }
  return [out, v];
}
// 偏航 yaw、俯仰 pitch（Legacy 的寫法：180 平視）→ 視線單位向量（實體座標，z 往上）。同 odin-hunt-director.mjs legacyCamera 的反函數。
export function forward(yaw, pitch) { const y = yaw * DEG, p = (pitch - 180) * DEG; return [-Math.sin(y) * Math.cos(p), Math.cos(y) * Math.cos(p), -Math.sin(p)]; }

// ---- 碰撞（PLAN §2.2）
// world：{ ground(x, y)（含水面）, pillar(x, y)（topR，格；沒有 −∞）, topMax（柱子最高，格）, box, hTop }。
// floor＝max(地面＋2, topR＋r＋0.5)；地面取中心與 ±r 四角的最高（球的腳下）。高度在全圖柱子最高＋r＋0.5 以上就不讀柱子（Cesium 高空不查）。
export function floorAt(world, x, y, h) {
  const r = DRONE.r, g = Math.max(world.ground(x, y), world.ground(x - r, y - r), world.ground(x + r, y - r), world.ground(x - r, y + r), world.ground(x + r, y + r)) + DRONE.clear;
  if (h >= world.topMax + r + DRONE.roof) return g;
  return Math.max(g, world.pillar(x, y) + r + DRONE.roof);
}
// 這一幀的位移 (dx, dy, dh)：切子步（每步 ≤ 0.5 格），每步先試整步，不行只走 X、再只走 Y（沿牆滑），都不行就不動；水平夾在飛行框內（硬邊）；
// 垂直往下夾在 floor、往上夾在 hTop。回傳新位置與哪一軸被擋。
export function move(pose, dx, dy, dh, world) {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dh)) / DRONE.sub)), b = world.box;
  let { x, y, h } = pose, hitX = false, hitY = false;
  for (let k = 0; k < n; k++) {
    const nx = clamp(x + dx / n, b.x0, b.x1), ny = clamp(y + dy / n, b.y0, b.y1);
    if (floorAt(world, nx, ny, h) <= h) { x = nx; y = ny; }
    else if (floorAt(world, nx, y, h) <= h) { x = nx; hitY = true; }
    else if (floorAt(world, x, ny, h) <= h) { y = ny; hitX = true; }
    else { hitX = hitY = true; }
    const nh = Math.min(world.hTop, h + dh / n);
    h = Math.max(nh, floorAt(world, x, y, nh));
  }
  return { x, y, h, hitX, hitY };
}
// 一幀（純函式）：pose { x, y, h, yaw, pitch, vx, vy, vh }；input { mx, my（搖桿，螢幕右、下，長度 ≤ 1）, lift（−1～1）, dolly（格，沿視線） }。
// 回傳新 pose 與 edge（貼上飛行框或高度上限）。dt 秒，先夾到 0.1。
export function step(pose, input, dt, world) {
  dt = clamp(Number(dt) || 0, 0, DRONE.dtMax);
  let { x, y, h, vx = 0, vy = 0, vh = 0 } = pose;
  const b = world.box;
  x = clamp(x, b.x0, b.x1); y = clamp(y, b.y0, b.y1);
  const f0 = floorAt(world, x, y, h);
  h = Math.min(h, Math.max(world.hTop, f0)); // 出生在牆內（h 低於 floor）不在這裡拉：move 每個子步都把 h 抬到 floor（脫困）
  const agl = Math.max(0, h - world.ground(x, y)), sh = speedH(agl), sv = speedV(agl);
  const yaw = pose.yaw * DEG, fx = -Math.sin(yaw), fy = Math.cos(yaw), rx = fy, ry = -fx; // 搖桿跟鏡頭朝向平移（水平）
  const mx = clamp(Number(input.mx) || 0, -1, 1), my = clamp(Number(input.my) || 0, -1, 1), lift = clamp(Number(input.lift) || 0, -1, 1);
  const k = dt > 0 ? 1 - Math.exp(-dt / DRONE.tau) : 0;
  vx += ((rx * mx - fx * my) * sh - vx) * k; vy += ((ry * mx - fy * my) * sh - vy) * k; vh += (lift * sv - vh) * k;
  // 軟邊界（Cinemachine Confiner3D :106-110 壓的是這一幀的位移，不是存著的速度）：緩衝帶內只壓往外的分量；往內與平行不動。
  const bh = DRONE.topBand * Math.max(1, world.hTop - (world.gMax ?? 0));
  const ux = vx * (vx < 0 ? edgeScale(x - b.x0, DRONE.buffer) : edgeScale(b.x1 - x, DRONE.buffer));
  const uy = vy * (vy < 0 ? edgeScale(y - b.y0, DRONE.buffer) : edgeScale(b.y1 - y, DRONE.buffer));
  const uh = vh > 0 ? vh * edgeScale(world.hTop - h, bh) : vh;
  const d = Number(input.dolly) || 0, f = forward(pose.yaw, pose.pitch);
  const moved = move({ x, y, h }, ux * dt + f[0] * d, uy * dt + f[1] * d, uh * dt + f[2] * d, world);
  if (moved.hitX) vx = 0; if (moved.hitY) vy = 0;
  if (moved.h <= floorAt(world, moved.x, moved.y, moved.h) + 1e-9 && vh < 0) vh = 0;
  const t = DRONE.touch, edge = moved.x - b.x0 <= t || b.x1 - moved.x <= t || moved.y - b.y0 <= t || b.y1 - moved.y <= t || world.hTop - moved.h <= t;
  const inBand = moved.x - b.x0 < DRONE.buffer || b.x1 - moved.x < DRONE.buffer || moved.y - b.y0 < DRONE.buffer || b.y1 - moved.y < DRONE.buffer || world.hTop - moved.h < bh;
  return { pose: { ...pose, x: moved.x, y: moved.y, h: moved.h, vx, vy, vh }, edge, inBand };
}

// ---- 控制器（舞台用；狀態在這裡，世界與時間由呼叫端給）
// world()：上面那個 world 少 hTop、gMax 以外的部分＋{ gMax }（地面最高）；aspect()：畫面寬÷高。回傳 { on, start, stop, stick, lift, look, dolly, frame, optics, diagnostics }。
// frame(tick) 回傳 { view: { eye, aim, fov }, far, notice }；notice：這一幀第一次貼上邊界（每次貼上只一次，離開緩衝帶才重新計次）。
export const DEEP = Object.freeze({ mode: 0, a: null, b: null, rack: 0, strength: 0, dir: 'far', range: 0.16 }); // 全清楚（FOCUS-RULES 第 42 列：空拍／鳥瞰＝全清楚）
export function createDrone({ world = () => null, aspect = () => 1 } = {}) {
  let on = false, pose = null, last = 0, mx = 0, my = 0, lift = 0, dollyPx = 0, drag = null, yawT = 0, pitchT = 0, yawV = 0, pitchV = 0, armed = true, notices = 0;
  const stats = { frames: 0, edges: 0 };
  function worldNow() {
    const w = world();
    if (!w) return null;
    const hTop = hmax(w.box, w.gMax, aspect());
    return { ...w, hTop };
  }
  return {
    on: () => on,
    // 進場：眼睛、偏航、俯仰從 Legacy 當下的鏡頭來（無縫接上）。
    start(eye, yaw, pitch, tick = 0) {
      on = true; last = tick; mx = my = lift = dollyPx = 0; drag = null; armed = true;
      const p = clamp(Number(pitch) || 220, DRONE.pitchMin, DRONE.pitchMax), y = Number(yaw) || 0;
      pose = { x: eye[0], y: eye[1], h: eye[2], yaw: y, pitch: p, vx: 0, vy: 0, vh: 0 }; yawT = y; pitchT = p; yawV = pitchV = 0;
    },
    stop() { on = false; pose = null; drag = null; mx = my = lift = dollyPx = 0; },
    stick(x, y) { mx = clamp(Number(x) || 0, -1, 1); my = clamp(Number(y) || 0, -1, 1); },
    lift(v) { lift = clamp(Number(v) || 0, -1, 1); },
    // 單指拖曳：(x, y) 螢幕座標、width 畫面寬；null 放開。往右拖＝偏航減（同 Legacy Camera.js:384 的正負），往下拖＝抬頭。
    look(x, y, width = 1) {
      if (x === null) { drag = null; return; }
      if (drag) { yawT -= ((x - drag.x) / Math.max(1, width)) * DRONE.yawPerWidth; pitchT = clamp(pitchT - ((y - drag.y) / Math.max(1, width)) * DRONE.yawPerWidth, DRONE.pitchMin, DRONE.pitchMax); }
      drag = { x, y };
    },
    dolly(px) { dollyPx += Number(px) || 0; },
    frame(tick) {
      if (!on || !pose) return null;
      const dt = last ? (tick - last) / 1000 : 0; last = tick;
      const w = worldNow();
      if (w) {
        const t = clamp(dt, 0, DRONE.dtMax), time = drag ? DRONE.dragTau : DRONE.tau;
        [pose.yaw, yawV] = smoothDamp(pose.yaw, yawT, yawV, time, t);
        [pose.pitch, pitchV] = smoothDamp(pose.pitch, pitchT, pitchV, time, t);
        const agl = Math.max(0, pose.h - w.ground(pose.x, pose.y)), dolly = dollyPx * DRONE.dolly * Math.max(1, agl / 10); dollyPx = 0;
        const out = step(pose, { mx, my, lift, dolly }, dt, w);
        pose = out.pose;
        let notice = false;
        if (out.edge && armed) { armed = false; notice = true; notices++; } else if (!out.inBand) armed = true;
        stats.frames++; if (out.edge) stats.edges++;
        const f = forward(pose.yaw, pose.pitch), eye = [pose.x, pose.y, pose.h];
        return { view: { eye, aim: eye.map((v, i) => v + f[i] * DRONE.aimDist), fov: DRONE.fov }, far: farOf(w.hTop), notice };
      }
      // 碰撞資料還沒好（地圖剛載入、Worker 還在建）：原地不動
      const f = forward(pose.yaw, pose.pitch), eye = [pose.x, pose.y, pose.h];
      return { view: { eye, aim: eye.map((v, i) => v + f[i] * DRONE.aimDist), fov: DRONE.fov }, far: DRONE.farMin, notice: false };
    },
    optics: () => ({ fov: DRONE.fov, dof: DEEP, damage: 1 }),
    pose: () => (pose ? { ...pose } : null),
    diagnostics: () => ({ on, pose: pose ? { x: +pose.x.toFixed(2), y: +pose.y.toFixed(2), h: +pose.h.toFixed(2), yaw: +pose.yaw.toFixed(1), pitch: +pose.pitch.toFixed(1) } : null, notices, ...stats }),
  };
}
