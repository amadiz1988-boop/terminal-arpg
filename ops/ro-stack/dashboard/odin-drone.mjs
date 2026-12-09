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
  thinArea: 16, thinRise: 2, thinWidth: 3, wallLen: 8, // 細物過濾：高出地面 2 格以上、面積小於 16 根柱子（2×2 格）的連通塊整塊清除；動畫模型盒子窄邊 < 1.5 格（3 根）
  // 且長邊 < 4 格（8 根）也清（PLAN §2.3；r2 使用者 12/09：旗幟、招牌等薄細物件不擋，只有建築、牆、樹擋——r1 是 4 根，旗面和 1 格招牌會擋；長的薄牆照擋。
  // 使用者要「全部都擋」就改 0）
  buffer: 12, topBand: 0.1, slowFloor: 0.05, // 軟邊界：緩衝帶 12 格、高度上限最上面 10%；往外速度乘 (d/b)³ + 0.05（Cinemachine Confiner3D :106-110）
  walkPad: 6, edgePad: 2, // 飛行框＝可走格外接矩形外擴 6 格 ∩ 地圖內縮 2 格（PLAN §3.1）
  fov: 45, hmaxK: 1.1, farMin: 1000, farK: 1.3, near: 1, // 鏡片與高度上限（PLAN §3.3）；near 1 同 Legacy Renderer.js:321
  sub: 0.5, dtMax: 0.1, // 子步每步 ≤ 0.5 格；dt 上限 0.1 秒
  // r3（12/09 22:45 中控：常數照 g211-drone-cine GUIDE §3、§9.1 電影檔，空拍沉浸預設）：r1 是 tau 0.25／拖曳 0.125、拖一個畫面寬 180°、可仰到水平上 10°，
  // GUIDE §0：「拖一個畫面寬就轉 180°、平移反應只有 0.25 秒，飛起來像玩具」；直式水平視角只有 26.6°，同樣轉速看起來快 2.8 倍。
  tau: 0.7, brakeTau: 1, dragTau: 0.35, lookTau: 0.6, // 平移時間常數 0.7 s、放桿滑停 1.0 s（DJI Cine 滑停）；轉向：拖曳中 0.35 s、放開 0.6 s（DJI Yaw Smoothness）
  pitchMin: 185, pitchMax: 269, yawPerWidth: 90, // Legacy 俯仰 180 平視、>180 俯看；電影檔俯 5～89°；拖曳一個畫面寬＝偏航 90°（GUIDE §9.1）
  expo: 0.35, flowK: 0.12, flowMin: 2, flowMax: 16, // 搖桿曲線 x·0.65＋x³·0.35（DJI EXP）；平移速度＝0.12 × 斜距（畫面流速約 0.1 rad/s），夾 2～16 格/s
  dolly: 0.04, // 雙指每 px 沿視線推多少格（再乘離地高度的倍率）
  aimDist: 10, // 寫給 Legacy 的注視點在眼睛前方幾格（只決定 zoom，畫面相同）
  noticeMs: 1500, touch: 0.5, // 貼邊字卡 1.5 秒；離邊界 0.5 格內算貼上（減速帶最後一段每秒只走 0.05 倍，不等它真的碰到）
  // ---- r2 雲台（12/09 使用者：「不要晃動機身…正常空拍機都有穩定鏡頭的裝置」）：鏡頭姿態和機身分開，水平線鎖平（Legacy 鏡頭沒有 roll 這個量，
  // Camera.js:530-532 只轉 X、Y），俯仰／偏航只跟玩家輸入，用「限速限加速度的臨界阻尼追隨」follow()；鏡頭位置也用同一種追隨跟機身（碰撞、沿牆滑、
  // 邊界只影響機身），所以機身被牆擋住的急停、沿牆滑的逐格修正，在畫面上都是緩停。上限出處見 REPORT「穩定度門檻」：
  yawRate: 20, pitchRate: 12, turnAccel: 40, pitchAccel: 24, floorLead: 4, // r3 照 GUIDE §3／§9.1 電影檔：偏航 ≤ 20°/s、角加速度 40°/s²；俯仰 ≤ 12°/s、角加速度 24°/s²（2×上限）；
  // 俯仰目標比不露白下限多留 4°，彈簧先跟上、硬夾很少用到（硬夾那一幀角速度會跳）
  camTime: 1, camRamp: 0.45, // 鏡頭位置追機身：平滑時間 1 s（穩態落後 0.5 s 的路程）；加速度 ≤ 當下速度上限 ÷ 0.45 s（從靜止到全速 ≥ 0.45 s；
  //   落後量必須 ≥ 煞車距離，鏡頭才不會在機身撞牆急停時衝過去：落後 v/ω ≥ v²/a ⇔ a ≥ v·ω＝2v，取 v÷0.45＝2.2v）
  autoTurn: 8, // 貼邊自動轉回城內：每秒 ≤ 8°（GUIDE §9.1「轉回角速度 ≤ 8°/s」；r2 是 20）
  liftTime: 6, liftBase: 10, // 上升（r2 中控 ①）：速度＝c·(離地＋10)，c 照 6 秒算；加上 r3 平移時間常數 0.7 s 與鏡頭追機身的落後，實測「離地 2 → 上限 90%」約 8 秒（指數爬升：越高越快）
  blankInset: 0.5, // 畫面不露地圖外（r2 中控 ②）：視線要落在地圖內縮 0.5 格裡（地面網格畫到 −0.5…W−0.5，Legacy Ground 每格中心是整數）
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
    if (Math.min(x1 - x0, y1 - y0) < DRONE.thinWidth / DRONE.per && Math.max(x1 - x0, y1 - y0) < DRONE.wallLen / DRONE.per) continue; // 短薄片（動畫旗幟、看板）：窄邊 < 1.5 格、長邊 < 4 格不擋（r2 ③）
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
// r3 電影檔（GUIDE §9.1）：水平速度跟斜距走，畫面流速固定約 0.12 rad/s，不論高低；斜距＝離地 ÷ sin(俯角)，俯角 < 5° 當 5°。speedH 留給巡航檔（本包沒有切檔 UI）。
export const speedCine = (agl, pitch) => clamp(DRONE.flowK * Math.max(1, agl) / Math.sin(Math.max(5, pitch - 180) * DEG), DRONE.flowMin, DRONE.flowMax);
// 搖桿曲線（DJI EXP 0.35）：小幅推桿更細，推到底仍是 1。
export const expo = v => v * (1 - DRONE.expo) + v * v * v * DRONE.expo;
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
  const agl = Math.max(0, h - world.ground(x, y)), sh = speedCine(agl, pose.pitch), sv = world.liftK > 0 ? world.liftK * (agl + DRONE.liftBase) : speedV(agl); // r2 ①：控制器給 liftK 時升降隨高度指數加快
  const yaw = pose.yaw * DEG, fx = -Math.sin(yaw), fy = Math.cos(yaw), rx = fy, ry = -fx; // 搖桿跟鏡頭朝向平移（水平）
  const mx = expo(clamp(Number(input.mx) || 0, -1, 1)), my = expo(clamp(Number(input.my) || 0, -1, 1)), lift = clamp(Number(input.lift) || 0, -1, 1);
  const k = dt > 0 ? 1 - Math.exp(-dt / (mx || my || lift ? DRONE.tau : DRONE.brakeTau)) : 0; // 放桿滑停較長（DJI Cine）
  vx += ((rx * mx - fx * my) * sh - vx) * k; vy += ((ry * mx - fy * my) * sh - vy) * k; vh += (lift * sv - vh) * k;
  // 軟邊界（Cinemachine Confiner3D :106-110 壓的是這一幀的位移，不是存著的速度）：緩衝帶內只壓往外的分量；往內與平行不動。
  const bh = world.hBand ?? DRONE.topBand * Math.max(1, world.hTop - (world.gMax ?? 0)); // r2：控制器給全圖的帶寬（局部上限貼邊時變低，帶寬不跟著縮）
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

// ---- r2 雲台與畫面（12/09 使用者：「鏡頭為什麼這麼不穩」「畫面大半是天空／地圖外空白」）
// 限速限加速度的臨界阻尼追隨（一維）：想要的速度＝誤差×ω（ω＝2÷平滑時間，臨界阻尼的指數收尾），大誤差時平滑過渡到煞車曲線 √(a·|誤差|)，再不超過 vMax
// （用一半加速度規畫煞車，收尾需要的減速剛好 ≤ a，不會過衝）；速度每幀變化 ≤ a·dt。業界：Unity SmoothDamp（maxSpeed）、camera-controls smoothDamp
// （CameraControls.ts:2650-2721）只限速不限加速度，這裡多限加速度（角速度逐幀變化有上限＝r2 驗收的 jerk）。回傳 [新值, 新速度]。
export function follow(cur, target, vel, time, vMax, aMax, dt) { // dt 0：速度變化 0、位移 0，原地（不用另外判）
  // r3：想要的速度用一條平滑曲線 k·|e| ÷ √(1＋k²·|e|÷a)（小誤差＝k·e、大誤差→√(a·|e|)，兩者都不超過＝不過衝）。r2 取 min(k·e, √(a·e))，
  // 兩段在 v＝a÷k（拖曳時約 7°/s）交接有折角，速度斜率跳一階＝角加速度逐幀跳（樣片實測 jerk p99 2132°/s³ > GUIDE §3 的 600）。
  const e = target - cur, k = 2 / Math.max(1e-3, time), m = Math.abs(e), want = Math.sign(e) * Math.min(vMax, (k * m) / Math.sqrt(1 + (k * k * m) / aMax));
  const v = vel + clamp(want - vel, -aMax * dt, aMax * dt), out = cur + v * dt;
  if (e === 0 ? v === 0 : (out - target) * e >= 0) return [target, 0]; // 到了（或這一步會越過）：停在目標，不過衝
  return [out, v];
}
// 三維版（鏡頭位置追機身）：同上，誤差、速度用向量長度（直線還是直線，不會一軸先到）。p、v、t 都是 [x, y, h]。
export function follow3(p, t, v, time, vMax, aMax, dt) {
  const e = [t[0] - p[0], t[1] - p[1], t[2] - p[2]], n = Math.hypot(...e);
  const w = 2 / Math.max(1e-3, time), lim = Math.min(vMax, (w * n) / Math.sqrt(1 + (w * w * n) / aMax)), want = e.map(c => (n > 0 ? (c / n) * lim : 0)); // 同 follow 的平滑曲線
  const d = want.map((c, i) => c - v[i]), dn = Math.hypot(...d), k = dn > aMax * dt ? (aMax * dt) / dn : 1, nv = v.map((c, i) => c + d[i] * k), out = p.map((c, i) => c + nv[i] * dt);
  if (n > 0 && (out[0] - t[0]) * e[0] + (out[1] - t[1]) * e[1] + (out[2] - t[2]) * e[2] >= 0) return [[...t], [0, 0, 0]];
  return [out, nv];
}
// 畫面某一點（sx、sy ∈ [−1, 1]，右、上）的視線方向（實體座標，z 往上）。roll 恆 0：右向量永遠水平（Legacy modelView 只有俯仰、偏航兩個旋轉）。
export function ray(yaw, pitch, sx, sy, aspect, fov = DRONE.fov) {
  const y = yaw * DEG, p = (pitch - 180) * DEG, tV = Math.tan((fov / 2) * DEG), tH = tV * aspect;
  const f = [-Math.sin(y) * Math.cos(p), Math.cos(y) * Math.cos(p), -Math.sin(p)], r = [Math.cos(y), Math.sin(y), 0], u = [-Math.sin(y) * Math.sin(p), Math.cos(y) * Math.sin(p), Math.cos(p)];
  return [0, 1, 2].map(i => f[i] + r[i] * sx * tH + u[i] * sy * tV);
}
// 這條視線落在高度 z0 的平面上、在 rect（實體座標 { x0, y0, x1, y1 }）裡嗎？朝天或平的（打不到地面＝天空）不算。
function lands(eye, d, z0, rect) {
  if (!(d[2] < 0)) return false;
  const t = (z0 - eye[2]) / d[2], x = eye[0] + d[0] * t, y = eye[1] + d[1] * t;
  return x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1;
}
// 畫面空白佔比（r2 中控 ② 的斷言）：把畫面切 cols×rows 格，每格中心的視線打不到地圖內的地面（天空、地圖外）就算空白。z0 取全圖最低地面（保守：
// 平面越低、視線落點越遠）。建物擋住的天空也算空白（保守）。
export function blankFrac(eye, yaw, pitch, aspect, rect, z0, cols = 24, rows = 42, fov = DRONE.fov) {
  let n = 0;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) if (!lands(eye, ray(yaw, pitch, ((i + 0.5) / cols) * 2 - 1, 1 - ((j + 0.5) / rows) * 2, aspect, fov), z0, rect)) n++;
  return n / (cols * rows);
}
// 俯仰下限：從 eye 朝 yaw 看，畫面四角的視線都落在 rect 裡的最小俯仰（Legacy 寫法，180 平視）。地圖 rect 是凸的、平面上畫面是凸四邊形，
// 四角在裡面＝整個畫面在裡面（空白 0）。往下壓越多四角越收（正下方時腳印最小），二分搜尋；正下方都不行回 pitchMax（飛行框內縮保證不會發生）。
export function pitchFloor(eye, yaw, aspect, rect, z0, fov = DRONE.fov) {
  const ok = pitch => [[-1, 1], [1, 1], [-1, -1], [1, -1]].every(([sx, sy]) => lands(eye, ray(yaw, pitch, sx, sy, aspect, fov), z0, rect));
  if (!ok(DRONE.pitchMax)) return DRONE.pitchMax;
  let lo = 180, hi = DRONE.pitchMax;
  for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (ok(m)) hi = m; else lo = m; }
  return hi;
}
// 正下方時畫面四角離眼睛正下方多遠（每 1 格離地高）：√(tV² + tH²)。飛行框依高度往內縮這麼多（任何偏航都裝得下），多留 3%。
export const footK = (aspect, fov = DRONE.fov) => 1.03 * Math.hypot(...halfTan(fov, aspect));
// 上升係數（r2 中控 ①）：速度＝c·(離地＋liftBase)；從離地 clear 到離地 top，指數爬升要 liftTime 秒：c＝ln((top＋base)÷(clear＋base))÷T。
export const liftK = topAgl => Math.max(0.05, Math.log((Math.max(DRONE.clear, topAgl) + DRONE.liftBase) / (DRONE.clear + DRONE.liftBase)) / DRONE.liftTime);
const lookAtPoint = (e, t) => { const dx = t[0] - e[0], dy = t[1] - e[1], dz = t[2] - e[2]; return { yaw: Math.atan2(-dx, dy) / DEG, pitch: 180 + Math.atan2(-dz, Math.hypot(dx, dy)) / DEG }; };
const wrap180 = a => ((((a + 180) % 360) + 360) % 360) - 180;

// ---- 控制器（舞台用；狀態在這裡，世界與時間由呼叫端給）
// world()：上面那個 world 少 hTop、gMax 以外的部分＋{ gMax }（地面最高）；aspect()：畫面寬÷高。回傳 { on, start, stop, stick, lift, look, dolly, frame, optics, diagnostics }。
// frame(tick) 回傳 { view: { eye, aim, fov }, far, notice }；notice：這一幀第一次貼上邊界（每次貼上只一次，離開緩衝帶才重新計次）。
// G8L-211 自動探索（g211-drone-auto PLAN r3 §6）：閒置滿門檻（預設 30 秒，可設 10／30／60／關）就由 odin-drone-auto.mjs 的自動駕駛接手；
// 自動時位置照生成的路線走（仍過同一個 move 碰撞與隨高度內縮的飛行框），雲台照用 follow（自動上限：偏航 10°/s、俯仰 8°/s，GUIDE §3）、roll 恆 0、
// 俯仰照樣夾在不露白下限。任何輸入（搖桿、升降、拖曳、雙指、畫面任何一處按下）同一幀交還：位置、角度原封不動，手動的速度初值＝自動這一幀的速度。
export const DEEP = Object.freeze({ mode: 0, a: null, b: null, rack: 0, strength: 0, dir: 'far', range: 0.16 }); // 全清楚（FOCUS-RULES 第 42 列：空拍／鳥瞰＝全清楚）
// auto：自動探索模組（odin-drone-auto.mjs 的 { AUTO, createAutoPilot, newSeed }，由舞台傳入；這個檔不 import，純計算規則表／變異測試照舊用 data: URL 載入）；沒給就不接手
export function createDrone({ world = () => null, aspect = () => 1, autoSeed = null, auto = null } = {}) {
  let table = null, idleSec = 0, lastInput = 0, pilot = null, autoRec = null; // 自動探索：表、閒置門檻、最後一次輸入（幀時間 ms）、自動駕駛
  const autoStats = { takeovers: 0, handbacks: 0, blocked: 0, frames: 0 };
  let on = false, pose = null, last = 0, mx = 0, my = 0, lift = 0, dollyPx = 0, drag = null, yawT = 0, pitchT = 0, yawV = 0, pitchV = 0, armed = true, notices = 0;
  let cam = null, camV = [0, 0, 0], view = null; // r2：鏡頭（雲台）位置與速度；pose 是機身（碰撞解算的那一個），yaw／pitch 是雲台的
  const stats = { frames: 0, edges: 0, floorHits: 0, autoTurn: 0 };
  function worldNow() {
    const w = world();
    if (!w) return null;
    const hTop = hmax(w.box, w.gMax, aspect());
    if (!w.map) return { ...w, hTop };
    // r2 ②：地圖 rect（{ W, H }）給了就算「畫面不露白」：高度上限再壓到「正下方腳印放得進地圖」，飛行框依高度往內縮（box(h)）。
    const a = aspect(), k = footK(a), g0 = w.gMin ?? 0, I = DRONE.blankInset, rect = { x0: I, y0: I, x1: w.map.W - 1 - I, y1: w.map.H - 1 - I };
    const half = Math.min(rect.x1 - rect.x0, rect.y1 - rect.y0) / 2, top = Math.min(hTop, g0 + (half - DRONE.edgePad - 1) / k);
    const boxAt = h => { const m = DRONE.edgePad + Math.max(0, h - g0) * k; return { x0: Math.max(w.box.x0, rect.x0 + m), y0: Math.max(w.box.y0, rect.y0 + m), x1: Math.min(w.box.x1, rect.x1 - m), y1: Math.min(w.box.y1, rect.y1 - m) }; };
    // 這一點的局部上限：box(h) 還包得住 (x, y) 的最高 h（貼近地圖邊時上不去，而不是升高時被往內推＝不瞬移）
    const ceilAt = (x, y) => Math.min(top, g0 + (Math.min(x - rect.x0, rect.x1 - x, y - rect.y0, rect.y1 - y) - DRONE.edgePad) / k);
    return { ...w, hTop: top, rect, g0, k, boxAt, ceilAt, liftK: liftK(top - (w.gMax ?? 0)), hBand: DRONE.topBand * Math.max(1, top - (w.gMax ?? 0)) };
  }
  const look = (eye, yaw, pitch) => { const f = forward(yaw, pitch); return { eye, aim: eye.map((v, i) => v + f[i] * DRONE.aimDist), fov: DRONE.fov }; };
  // ---- 自動探索
  function touch() { lastInput = last; handBack(); }
  function handBack() { // 交還（PLAN §6.4）：位置、角度不動；手動速度初值＝自動這一幀的速度（pose.vx…已寫好）；目標角度＝現在的角度
    if (!pilot) return;
    pilot = null; autoRec = null; autoStats.handbacks++;
    if (pose) { yawT = pose.yaw; pitchT = pose.pitch; }
  }
  const bodyOf = (w, h) => (w.boxAt ? { ...w, hTop: Math.max(w.ceilAt(pose.x, pose.y), Math.min(w.hTop, h)), box: w.boxAt(h) } : w);
  const okOf = w => (x, y, h) => { const b = w.boxAt ? w.boxAt(h) : w.box; return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && h <= (w.ceilAt ? w.ceilAt(x, y) : w.hTop) && h >= floorAt(w, x, y, h) + 0.5; };
  function takeOver(w, tick) { // 接手（PLAN §6.3）：從這一幀的鏡頭位置、速度、角度接（不跳）
    if (!cam) return;
    pilot = auto.createAutoPilot(table, { seed: autoSeed ?? auto.newSeed(), world: { ok: okOf(w), floor: (e, yaw) => (w.rect ? pitchFloor(e, yaw, aspect(), w.rect, w.g0) : DRONE.pitchMin) }, avoid: auto.recentOpen?.() ?? [] });
    pilot.start({ eye: [...cam], vel: [...camV], yaw: pose.yaw, pitch: pose.pitch }, tick / 1000);
    auto.noteOpen?.(pilot.opening?.()); // r5：記下這次的開場主體，下次避開
    mx = my = lift = dollyPx = 0; drag = null; autoStats.takeovers++;
  }
  function autoFrame(w, tick, t) {
    const s = pilot.sample(tick / 1000);
    if (!s) { handBack(); return null; }
    autoStats.frames++; autoRec = s.rec ?? autoRec;
    if (s.cut) { pose.x = s.eye[0]; pose.y = s.eye[1]; pose.h = s.eye[2]; cam = [...s.eye]; camV = [0, 0, 0]; }
    else {
      const m = move({ x: pose.x, y: pose.y, h: pose.h }, s.eye[0] - pose.x, s.eye[1] - pose.y, s.eye[2] - pose.h, bodyOf(w, Math.min(pose.h, s.eye[2])));
      if (Math.hypot(m.x - s.eye[0], m.y - s.eye[1], m.h - s.eye[2]) > 0.05) autoStats.blocked++; // 碰撞或飛行框改了位置（殼不該讓這發生；記下來）
      camV = t > 0 ? [(m.x - cam[0]) / t, (m.y - cam[1]) / t, (m.h - cam[2]) / t] : camV;
      pose.x = m.x; pose.y = m.y; pose.h = m.h; cam = [m.x, m.y, m.h];
    }
    [pose.vx, pose.vy, pose.vh] = camV;
    const l = lookAtPoint(cam, s.aim), floorP = w.rect ? pitchFloor(cam, pose.yaw, aspect(), w.rect, w.g0) : DRONE.pitchMin;
    yawT = pose.yaw + wrap180(l.yaw + s.off[0] - pose.yaw);
    pitchT = clamp(Math.max(l.pitch + s.off[1], floorP + 2), DRONE.pitchMin, DRONE.pitchMax);
    if (s.cut) { pose.yaw = yawT; pose.pitch = pitchT; yawV = pitchV = 0; }
    [pose.yaw, yawV] = follow(pose.yaw, yawT, yawV, auto.AUTO.look, auto.AUTO.yawRate, auto.AUTO.yawAccel, t);
    [pose.pitch, pitchV] = follow(pose.pitch, pitchT, pitchV, auto.AUTO.look, auto.AUTO.pitchRate, auto.AUTO.pitchAccel, t);
    if (floorP > pose.pitch) { pose.pitch = floorP; pitchV = Math.max(0, pitchV); stats.floorHits++; } // 自動也硬夾不露白下限（同手動）
    view = look([...cam], pose.yaw, pose.pitch);
    return { view, far: farOf(w.hTop), notice: false, auto: s };
  }
  return {
    on: () => on,
    // 進場：眼睛、偏航、俯仰從 Legacy 當下的鏡頭來（無縫接上）。
    start(eye, yaw, pitch, tick = 0) {
      on = true; last = tick; lastInput = tick; pilot = null; mx = my = lift = dollyPx = 0; drag = null; armed = true;
      const p = clamp(Number(pitch) || 220, DRONE.pitchMin, DRONE.pitchMax), y = Number(yaw) || 0;
      pose = { x: eye[0], y: eye[1], h: eye[2], yaw: y, pitch: p, vx: 0, vy: 0, vh: 0 }; yawT = y; pitchT = p; yawV = pitchV = 0;
      cam = [eye[0], eye[1], eye[2]]; camV = [0, 0, 0]; view = null;
    },
    stop() { pilot = null; on = false; pose = null; cam = null; view = null; drag = null; mx = my = lift = dollyPx = 0; },
    stick(x, y) { mx = clamp(Number(x) || 0, -1, 1); my = clamp(Number(y) || 0, -1, 1); if (mx || my) touch(); },
    lift(v) { lift = clamp(Number(v) || 0, -1, 1); if (lift) touch(); },
    // 單指拖曳：(x, y) 螢幕座標、width 畫面寬；null 放開。往右拖＝偏航減（同 Legacy Camera.js:384 的正負），往下拖＝抬頭。偏航不夾（360° 自由轉）。
    look(x, y, width = 1) {
      if (x === null) { drag = null; return; }
      touch();
      if (drag) { yawT -= ((x - drag.x) / Math.max(1, width)) * DRONE.yawPerWidth; pitchT = clamp(pitchT - ((y - drag.y) / Math.max(1, width)) * DRONE.yawPerWidth, DRONE.pitchMin, DRONE.pitchMax); }
      drag = { x, y };
    },
    dolly(px) { dollyPx += Number(px) || 0; if (px) touch(); },
    // 自動探索：表（odin-drone-auto.mjs decodeTable；null＝這城沒有表＝不接手）、閒置門檻（秒，0＝關）、畫面任何一處的輸入
    table(t) { table = t ?? null; if (!table) handBack(); },
    idle(sec) { idleSec = Math.max(0, Number(sec) || 0); lastInput = last; if (!idleSec) handBack(); },
    touch,
    auto: () => Boolean(pilot),
    autoLog: () => pilot?.log() ?? [],
    frame(tick) {
      if (!on || !pose) return null;
      const dt = last ? (tick - last) / 1000 : 0; last = tick;
      const w = worldNow();
      if (w && auto && !pilot && table && idleSec > 0 && tick - lastInput >= idleSec * 1000) takeOver(w, tick);
      if (w && pilot) { const out = autoFrame(w, tick, clamp(dt, 0, DRONE.dtMax)); if (out) return out; }
      if (w) {
        const t = clamp(dt, 0, DRONE.dtMax), time = drag ? DRONE.dragTau : DRONE.lookTau;
        // 1. 機身：搖桿跟雲台偏航；碰撞、沿牆滑、邊界只在這裡（r1 的 step 原封不動）。r2 ②：上限用這一點的局部上限、水平框用這個高度的框。
        const agl = Math.max(0, pose.h - w.ground(pose.x, pose.y)), dolly = dollyPx * DRONE.dolly * Math.max(1, agl / 10); dollyPx = 0;
        const ceil = w.boxAt ? Math.max(w.ceilAt(pose.x, pose.y), Math.min(w.hTop, pose.h)) : 0;
        // 帶寬：全圖上限的 10%，但不超過這一點可升高度的 30%（貼邊時上限很低，整段都在減速帶裡會升不上去）
        const body = w.boxAt ? { ...w, hTop: ceil, box: w.boxAt(pose.h), hBand: Math.min(w.hBand, Math.max(1, 0.3 * (ceil - (w.gMax ?? 0)))) } : w;
        const out = step(pose, { mx, my, lift, dolly }, dt, body);
        pose = out.pose;
        let notice = false;
        if (out.edge && armed) { armed = false; notice = true; notices++; } else if (!out.inBand) armed = true;
        stats.frames++; if (out.edge) stats.edges++;
        // 2. 鏡頭位置追機身（限速限加速度），再過一次同一套碰撞（鏡頭落後機身、走的是機身走過的路，只有切彎角時才會用到）。
        const ag = Math.max(0, pose.h - w.ground(pose.x, pose.y)), vCap = Math.max(speedCine(ag, pose.pitch), w.liftK > 0 ? w.liftK * (ag + DRONE.liftBase) : speedV(ag));
        const [want, nv] = follow3(cam, [pose.x, pose.y, pose.h], camV, DRONE.camTime, Infinity, vCap / DRONE.camRamp, t);
        const camWorld = { ...body, box: w.boxAt ? w.boxAt(Math.min(cam[2], want[2])) : w.box, hTop: Math.max(body.hTop, cam[2], want[2]) };
        const m = move({ x: cam[0], y: cam[1], h: cam[2] }, want[0] - cam[0], want[1] - cam[1], want[2] - cam[2], camWorld);
        camV = nv; cam = [m.x, m.y, m.h]; // 速度用追隨算的（不能用「擋下後的位移÷dt」：被夾回框內那一下會變成每秒幾百格）
        // 3. 雲台：偏航只跟玩家（＋貼邊自動轉回城內），俯仰只跟玩家（＋不露白下限）。
        if (w.rect) {
          const b = w.boxAt(cam[2]), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, room = Math.min(cam[0] - b.x0, b.x1 - cam[0], cam[1] - b.y0, b.y1 - cam[1]);
          const inward = Math.atan2(-(cx - cam[0]), cy - cam[1]) / DEG, off = wrap180(yawT - inward), band = clamp(1 - room / (2 * DRONE.buffer), 0, 1);
          const sOff = clamp((Math.abs(off) - 45) / 45, 0, 1), turn = DRONE.autoTurn * band * sOff * sOff * (3 - 2 * sOff) * t;
          if (turn > 0) { yawT -= Math.sign(off) * turn; stats.autoTurn++; } // 夾角 ≤ 45° 時 turn 是 0，不會轉過頭
        }
        [pose.yaw, yawV] = follow(pose.yaw, yawT, yawV, time, DRONE.yawRate, DRONE.turnAccel, t);
        const floorP = w.rect ? pitchFloor(cam, pose.yaw, aspect(), w.rect, w.g0) : DRONE.pitchMin;
        // 預判：轉向、爬升中下限會一直漲（轉向地圖角落時每秒可漲 60°），俯仰目標取「現在、0.25／0.5／1／2 秒後（r3 加 2 秒：上升加快後 1 秒追不上）（照當下角速度、鏡頭速度外推）、偏航目標」
        // 幾個姿態裡最高的下限再加 4°，彈簧提前壓低；硬夾只在預判也追不上時用。
        let ahead = floorP;
        if (w.rect) for (const k of [0.25, 0.5, 1, 2]) ahead = Math.max(ahead, pitchFloor(cam.map((c, i) => c + camV[i] * k), pose.yaw + yawV * k, aspect(), w.rect, w.g0));
        if (w.rect) ahead = Math.max(ahead, pitchFloor(cam, yawT, aspect(), w.rect, w.g0));
        const lead = w.rect ? DRONE.floorLead : 0; if (pitchT < ahead + lead) pitchT = Math.min(DRONE.pitchMax, ahead + lead); // 目標也夾（留 4°）：往上拖到底再往下拖立刻有反應（沒有死區）
        [pose.pitch, pitchV] = follow(pose.pitch, pitchT, pitchV, time, DRONE.pitchRate, DRONE.pitchAccel, t);
        if (pose.pitch < floorP) { pose.pitch = floorP; pitchV = Math.max(0, pitchV); stats.floorHits++; } // 追不上下限（剛飛近邊）那幾幀：硬夾（下限本身隨位置連續變）
        view = look([...cam], pose.yaw, pose.pitch);
        return { view, far: farOf(w.hTop), notice };
      }
      // 碰撞資料還沒好（地圖剛載入、Worker 還在建）：原地不動
      return { view: look(cam ? [...cam] : [pose.x, pose.y, pose.h], pose.yaw, pose.pitch), far: DRONE.farMin, notice: false };
    },
    optics: () => ({ fov: DRONE.fov, dof: DEEP, damage: 1 }),
    // 給呼叫端看的是畫面上那一個（雲台）：位置＝鏡頭、角度＝雲台；機身另放在 body。
    pose: () => (pose ? { ...pose, ...(cam ? { x: cam[0], y: cam[1], h: cam[2] } : {}), body: { x: pose.x, y: pose.y, h: pose.h } } : null),
    diagnostics: () => ({ auto: { on: Boolean(pilot), idle: idleSec, table: table?.map ?? null, rec: autoRec, ...autoStats, pilot: pilot?.diagnostics() ?? null }, on, pose: pose ? { x: +(cam?.[0] ?? pose.x).toFixed(2), y: +(cam?.[1] ?? pose.y).toFixed(2), h: +(cam?.[2] ?? pose.h).toFixed(2), yaw: +pose.yaw.toFixed(2), pitch: +pose.pitch.toFixed(2), bx: +pose.x.toFixed(2), by: +pose.y.toFixed(2), bh: +pose.h.toFixed(2) } : null, notices, ...stats }),
  };
}
