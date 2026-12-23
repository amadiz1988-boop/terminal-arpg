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
  // drone-easy（12/16 使用者「難度很高…要專心駕駛…不能好好看風景」）：改成 DJI Normal 檔的手感——推桿 0.4 s 到速、放桿 0.08 s 煞停懸停（鏡頭連同追隨約 0.48 s 內剩 5%，規則「drone-easy 放手就停」）；
  // 視線（拖曳、體感）不再限速、不再 0.35～0.6 s 追隨，只留 aimTau 0.04 s 的一階平滑（去逐幀鋸齒，50% 反應約 30 ms；Google Earth／Apple 地圖行動版拖曳即跟手）。
  tau: 0.4, brakeTau: 0.08, aimTau: 0.04,
  pitchMin: 150, pitchMax: 269, yawPerWidth: 135, // Legacy 俯仰 180 平視、<180 仰看、>180 俯看；drone-easy：可仰 30°（看天空，原 185＝最多平視下 5°）～俯 89°；拖曳一個畫面寬＝偏航 135°
  expo: 0.35, flowK: 0.18, flowMin: 3, flowMax: 24, // 搖桿曲線 x·0.65＋x³·0.35（DJI EXP）；平移速度＝0.18 × 斜距，夾 3～24 格/s（R3：原 0.12／2～16 ×1.5）
  dolly: 0.04, // 雙指每 px 沿視線推多少格（再乘離地高度的倍率）
  aimDist: 10, // 寫給 Legacy 的注視點在眼睛前方幾格（只決定 zoom，畫面相同）
  noticeMs: 1500, touch: 0.5, // 貼邊字卡 1.5 秒；離邊界 0.5 格內算貼上（減速帶最後一段每秒只走 0.05 倍，不等它真的碰到）
  // ---- r2 雲台（12/09 使用者：「不要晃動機身…正常空拍機都有穩定鏡頭的裝置」）：鏡頭姿態和機身分開，水平線鎖平（Legacy 鏡頭沒有 roll 這個量，
  // Camera.js:530-532 只轉 X、Y），俯仰／偏航只跟玩家輸入（drone-easy 起是 aimTau 一階平滑，不再限速）；鏡頭位置也用同一種追隨跟機身（碰撞、沿牆滑、
  // 邊界只影響機身），所以機身被牆擋住的急停、沿牆滑的逐格修正，在畫面上都是緩停。上限出處見 REPORT「穩定度門檻」：
  floorLead: 4, // 俯仰目標比不露白下限多留 4°（drone-easy 拿掉 r3 的偏航 30°/s、俯仰 18°/s 與角加速度上限：那是「轉不動」的主因，見 REPORT 改前表）
  camTime: 0.2, camRamp: 0.09, // 鏡頭位置追機身：平滑時間 0.2 s（drone-easy：原 1 s，放手後鏡頭還要滑 1 秒多）；加速度 ≤ 速度上限 ÷ 0.09 s
  //   （落後量必須 ≥ 煞車距離，機身急停時鏡頭才不衝過去：落後 v/ω ≥ v²/a ⇔ a ≥ v·ω＝10v，取 v÷0.09＝11.1v）
  autoTurn: 8, // 貼邊自動轉回城內：每秒 ≤ 8°（GUIDE §9.1「轉回角速度 ≤ 8°/s」；r2 是 20）
  liftTime: 6, liftBase: 10, // 上升（r2 中控 ①）：速度＝c·(離地＋10)，c 照 6 秒算；加上 r3 平移時間常數 0.7 s 與鏡頭追機身的落後，實測「離地 2 → 上限 90%」約 8 秒（指數爬升：越高越快）
  blankInset: 0.5, // 畫面不露地圖外（r2 中控 ②）：視線要落在地圖內縮 0.5 格裡（地面網格畫到 −0.5…W−0.5，Legacy Ground 每格中心是整數）
  // drone-easy 高度自動照顧（DJI APAS「遇障礙爬升越過」）：沿搖桿要去的方向看 0.25～2 秒後的位置，地面＋建物需要多高就提前爬；沒擋了以 descend 秒的時間常數
  // 降回玩家的離地高度（按過升降就以按完的高度為準）；只在推桿時降，放手原地懸停。
  ahead: Object.freeze([0.25, 0.5, 1, 1.5, 2]), descend: 2,
  haze: 15, // 看天空時地平線那圈霧色最寬幾度（seen；12／15／25 的取捨與截圖見 REPORT「天空」節）
  home: 200, // 回正：平視下 20°（偏航不動）
  // town-auto（使用者 12/22）：自動探索中玩家只換視角——停手 4 秒後用 2～3 秒滑回（差越多越久）；雙指＝拉近鏡片（最多 2.2 倍，路線不變）；
  // 體感每秒轉不到 2.5° 算手抖、不算操作。滑進（角色視角 → 空拍）1.6 秒；滑回角色視角 1.4～2.8 秒（越遠越久）；自動 → 主動時煞車放軟 2 秒。
  handIdle: 4, handBack: Object.freeze([2, 3]), zoomMax: 2.2, zoomPx: 0.005, gyroIdle: 2.5, intro: 1.6, land: Object.freeze([1.4, 2.8]), glide: 2, glideTau: 0.7,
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
// 每一格地物的頂與底（離地幾格，0.25 格一級，Uint8 各 W×H）：抬頭看天空的鏡頭臂用（odin-look.mjs reach）。頂 0＝沒有；底＝樹冠、屋簷離地多高（下面站得進去）。
// 整片離地不到 1 格的三角形（鋪面、花草）不算。
export function coverOf(buffer, W, H, ground) {
  const cap = new Uint8Array(W * H), gap = new Uint8Array(W * H).fill(255), tri = new Float64Array(9), row = new Float64Array(30), cell = new Float64Array(30), scratch = { tmp: new Float64Array(30), dst: row }, scratch2 = { tmp: new Float64Array(30), dst: cell };
  for (let i = 0; i + 26 < buffer.length; i += 27) {
    for (let v = 0; v < 3; v++) { tri[v * 3] = buffer[i + v * 9]; tri[v * 3 + 1] = buffer[i + v * 9 + 2]; tri[v * 3 + 2] = -buffer[i + v * 9 + 1]; }
    const y0 = Math.min(tri[1], tri[4], tri[7]), y1 = Math.max(tri[1], tri[4], tri[7]), high = Math.max(tri[2], tri[5], tri[8]);
    for (let j = Math.max(0, Math.floor(y0)); j <= Math.min(H - 1, Math.floor(y1)); j++) {
      const n = clipAxis(tri, 3, 1, j, j + 1, scratch); let x0 = Infinity, x1 = -Infinity;
      for (let k = 0; k < n; k++) { x0 = Math.min(x0, row[k * 3]); x1 = Math.max(x1, row[k * 3]); }
      for (let c = Math.max(0, Math.floor(x0)); c <= Math.min(W - 1, Math.floor(x1)); c++) {
        const m = clipAxis(row, n, 0, c, c + 1, scratch2), at = j * W + c, g = ground[at]; let lo = Infinity, hi = -Infinity;
        for (let k = 0; k < m; k++) { lo = Math.min(lo, cell[k * 3 + 2]); hi = Math.max(hi, cell[k * 3 + 2]); }
        if (!m || !(high > g + 1)) continue;
        cap[at] = Math.max(cap[at], clamp(Math.ceil((hi - g) * 4), 1, 255)); gap[at] = Math.min(gap[at], clamp(Math.floor((lo - g) * 4), 0, 255));
      }
    }
  }
  return { cap, gap };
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
// 同一件事、先分好 16 格一桶：自動探索一幀查幾千次，朱諾有 436 棵會搖的樹，不能每次逐一比。回傳 (x, y) → 最高點
export function boxIndex(boxes) {
  const at = new Map(), k = (i, j) => j * 4096 + i, r = DRONE.r;
  for (const b of boxes) for (let j = (b[1] - r) >> 4; j <= (b[3] + r) >> 4; j++) for (let i = (b[0] - r) >> 4; i <= (b[2] + r) >> 4; i++) { const list = at.get(k(i, j)); if (list) list.push(b); else at.set(k(i, j), [b]); }
  return (x, y) => { const list = at.get(k(x >> 4, y >> 4)); return list ? boxTop(list, x, y) : -Infinity; };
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
// drone-easy：俯角最少算 home 的 20°（原 5°）——視線立刻跟手後，抬頭看天空不會讓速度瞬間衝到上限（低空 24 格/秒），速度目標也不隨拖曳跳。
export const speedCine = (agl, pitch) => clamp(DRONE.flowK * Math.max(1, agl) / Math.sin(Math.max(DRONE.home - 180, pitch - 180) * DEG), DRONE.flowMin, DRONE.flowMax);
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
  const agl = Math.max(0, h - world.ground(x, y)), spd = Number(input.speed) > 0 ? Number(input.speed) : 1, sh = speedCine(agl, pose.pitch) * spd, sv = (world.liftK > 0 ? world.liftK * (agl + DRONE.liftBase) : speedV(agl)) * spd; // r2 ①：控制器給 liftK 時升降隨高度指數加快
  const yaw = pose.yaw * DEG, fx = -Math.sin(yaw), fy = Math.cos(yaw), rx = fy, ry = -fx; // 搖桿跟鏡頭朝向平移（水平）
  const mx = expo(clamp(Number(input.mx) || 0, -1, 1)), my = expo(clamp(Number(input.my) || 0, -1, 1)), lift = clamp(Number(input.lift) || 0, -1, 1);
  const k = dt > 0 ? 1 - Math.exp(-dt / (mx || my || lift ? DRONE.tau : input.brake || DRONE.brakeTau)) : 0; // 放桿滑停較長（DJI Cine）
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
// drone-easy：一維 follow（限速限加速度的雲台追隨）拿掉了——視線改成 aimTau 一階平滑（createDrone frame）；鏡頭位置追機身仍用下面的 follow3。
// 限速限加速度的臨界阻尼追隨（三維，鏡頭位置追機身）：想要的速度＝誤差×ω（ω＝2÷平滑時間）、大誤差平滑過渡到煞車曲線 √(a·|誤差|)，再不超過 vMax；
// 速度每幀變化 ≤ a·dt；誤差、速度用向量長度（直線還是直線）。業界：Unity SmoothDamp、camera-controls smoothDamp（CameraControls.ts:2650-2721）。p、v、t 都是 [x, y, h]。
export function follow3(p, t, v, time, vMax, aMax, dt) {
  const e = [t[0] - p[0], t[1] - p[1], t[2] - p[2]], n = Math.hypot(...e);
  const w = 2 / Math.max(1e-3, time), lim = Math.min(vMax, (w * n) / Math.sqrt(1 + (w * w * n) / aMax)), want = e.map(c => (n > 0 ? (c / n) * lim : 0)); // k·|e| ÷ √(1＋k²·|e|÷a)：小誤差＝k·e、大誤差→√(a·|e|)，不過衝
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
  if (rect.ground) { // 自動探索：查視線離開地圖那一點的真地面（四周是高崖的城不必當成平地）——離開時已經低於那裡的地面＝中途就落地了
    const out = (e, v, lo, hi) => (v > 0 ? (hi - e) / v : v < 0 ? (lo - e) / v : Infinity), t = Math.min(out(eye[0], d[0], rect.x0, rect.x1), out(eye[1], d[1], rect.y0, rect.y1));
    if (t < 0) return false;
    return eye[2] + d[2] * t <= rect.ground(eye[0] + d[0] * t, eye[1] + d[1] * t);
  }
  const t = (z0 - eye[2]) / d[2], x = eye[0] + d[0] * t, y = eye[1] + d[1] * t;
  return x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1;
}
// 地圖四邊的地面（自動探索的不露白用）：每一點取左右 18 格內最低的——畫面上緣相鄰兩條檢查線落在遠處邊界上可能相隔三十格，中間的缺口也要算進去。整張圖算一次。
// 邊界的地面＝最外那一格，或再往內一格低 0.3（視線往外一格最多降 0.27 格，先碰到內側那格也是落地）。
export const edgeGround = (ground, { x0, y0, x1, y1 }) => (x, y) => { const s = x <= x0 + 1e-3 ? [-1, 0] : x >= x1 - 1e-3 ? [1, 0] : y <= y0 + 1e-3 ? [0, -1] : [0, 1], p = [clamp(x, x0, x1), clamp(y, y0, y1)]; return Math.max(ground(p[0] + s[0] * 0.49, p[1] + s[1] * 0.49), ground(p[0] - s[0] * 0.51, p[1] - s[1] * 0.51) - 0.3); };
export function rimOf(real, rect) {
  const { x0, y0, x1, y1 } = rect, ground = edgeGround(real, rect);
  const w = Math.ceil(x1 - x0), h = Math.ceil(y1 - y0), n = 2 * (w + h), g = Array.from({ length: n }, (_, i) => (i < w ? ground(x0 + i, y0) : i < w + h ? ground(x1, y0 + i - w) : i < 2 * w + h ? ground(x1 - (i - w - h), y1) : ground(x0, y1 - (i - 2 * w - h)))); // 繞一圈（轉角兩邊也算相鄰）
  const low = g.map((_, i) => { let v = Infinity; for (let k = -18; k <= 18; k++) v = Math.min(v, g[(i + k + n) % n]); return v; });
  return (x, y) => low[Math.round(y <= y0 + 1e-6 ? x - x0 : x >= x1 - 1e-6 ? w + y - y0 : y >= y1 - 1e-6 ? w + h + x1 - x : 2 * w + h + y1 - y) % n];
}
// drone-easy 看天空（使用者 12/16）：比水平下 haze 度還高的視線不算空白——那裡是沉浸模式的天空穹頂（odin-sky.mjs：水平以上畫天空、以下畫地圖的霧色，
// 跟 Legacy 的霧同色），這一圈霧色就是遠方的地平線；只要同一方位水平下 haze 度那條視線還落在地圖內，霧帶就不超過 haze 度。更低的視線照舊要落在地圖內。
export function seen(eye, d, z0, rect) {
  const n = Math.hypot(d[0], d[1], d[2]), lo = -Math.sin(DRONE.haze * DEG), flat = Math.hypot(d[0], d[1]);
  if (d[2] / n <= lo || !(flat > 0)) return lands(eye, d, z0, rect);
  const c = Math.cos(DRONE.haze * DEG) / flat;
  return lands(eye, [d[0] * c, d[1] * c, lo], z0, rect);
}
// 不露白：畫面上緣九點、兩側四段、下緣兩角的視線都落在地圖內（或地平線那一圈，seen）。邊界地面高高低低，而且俯看時越下面的列張得越開，所以上緣中間和兩側也要查，不能只查四角。
// 等於 TOP 每一點都 seen(eye, ray(…), z0, rect)，但三角函數只算一次、不建陣列：排路時一秒要問上千次，佔掉一半的時間（rules「不露白快算」對過一樣）
export const TOP = [[-1, 1], [-0.75, 1], [-0.5, 1], [-0.25, 1], [0, 1], [0.25, 1], [0.5, 1], [0.75, 1], [1, 1], [-1, 0.8], [1, 0.8], [-1, 0.6], [1, 0.6], [-1, 0.2], [1, 0.2], [-1, -0.2], [1, -0.2], [-1, -1], [1, -1]];
export function clearView(eye, yaw, pitch, aspect, rect) {
  const y = yaw * DEG, p = (pitch - 180) * DEG, tV = Math.tan((DRONE.fov / 2) * DEG), tH = tV * aspect, sy = Math.sin(y), cy = Math.cos(y), sp = Math.sin(p), cp = Math.cos(p), lo = -Math.sin(DRONE.haze * DEG), ch = Math.cos(DRONE.haze * DEG);
  for (const [a, b] of TOP) {
    let dx = -sy * cp + cy * a * tH - sy * sp * b * tV, dy = cy * cp + sy * a * tH + cy * sp * b * tV, dz = -sp + cp * b * tV; const flat = Math.sqrt(dx * dx + dy * dy);
    if (dz > lo * Math.sqrt(flat * flat + dz * dz) && flat > 0) { dx *= ch / flat; dy *= ch / flat; dz = lo; }
    if (!(dz < 0)) return false;
    const t = Math.min(dx > 0 ? (rect.x1 - eye[0]) / dx : dx < 0 ? (rect.x0 - eye[0]) / dx : Infinity, dy > 0 ? (rect.y1 - eye[1]) / dy : dy < 0 ? (rect.y0 - eye[1]) / dy : Infinity);
    if (t < 0 || !(eye[2] + dz * t <= rect.ground(eye[0] + dx * t, eye[1] + dy * t))) return false;
  }
  return true;
}
// 畫面空白佔比（r2 中控 ② 的斷言）：把畫面切 cols×rows 格，每格中心的視線不 seen 就算空白（地圖外的地面、比霧帶更寬的霧）。z0 取全圖最低地面（保守：
// 平面越低、視線落點越遠）。
export function blankFrac(eye, yaw, pitch, aspect, rect, z0, cols = 24, rows = 42, fov = DRONE.fov) {
  let n = 0;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) if (!seen(eye, ray(yaw, pitch, ((i + 0.5) / cols) * 2 - 1, 1 - ((j + 0.5) / rows) * 2, aspect, fov), z0, rect)) n++;
  return n / (cols * rows);
}
// 俯仰下限：從 eye 朝 yaw 看，畫面四角的視線都落在 rect 裡的最小俯仰（Legacy 寫法，180 平視）。地圖 rect 是凸的、平面上畫面是凸四邊形，
// 四角在裡面＝整個畫面在裡面（空白 0）。往下壓越多四角越收（正下方時腳印最小），二分搜尋；正下方都不行回 pitchMax（飛行框內縮保證不會發生）。
export function pitchFloor(eye, yaw, aspect, rect, z0, fov = DRONE.fov) {
  const ok = pitch => [[-1, 1], [1, 1], [-1, -1], [1, -1]].every(([sx, sy]) => seen(eye, ray(yaw, pitch, sx, sy, aspect, fov), z0, rect));
  if (!ok(DRONE.pitchMax)) return DRONE.pitchMax;
  let lo = DRONE.pitchMin, hi = DRONE.pitchMax;
  for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (ok(m)) hi = m; else lo = m; }
  return hi;
}
// 正下方時畫面四角離眼睛正下方多遠（每 1 格離地高）：√(tV² + tH²)。飛行框依高度往內縮這麼多（任何偏航都裝得下），多留 3%。
export const footK = (aspect, fov = DRONE.fov) => 1.03 * Math.hypot(...halfTan(fov, aspect));
// 上升係數（r2 中控 ①）：速度＝c·(離地＋liftBase)；從離地 clear 到離地 top，指數爬升要 liftTime 秒：c＝ln((top＋base)÷(clear＋base))÷T。
export const liftK = topAgl => Math.max(0.05, Math.log((Math.max(DRONE.clear, topAgl) + DRONE.liftBase) / (DRONE.clear + DRONE.liftBase)) / DRONE.liftTime);
const wrap180 = a => ((((a + 180) % 360) + 360) % 360) - 180;
const smooth = u => { const v = clamp(u, 0, 1); return v * v * v * (v * (v * 6 - 15) + 10); };
const cot = fov => 1 / Math.tan((fov / 2) * DEG);
const lens = c => (2 * Math.atan(1 / c)) / DEG;
// 兩個鏡頭 { eye, yaw, pitch, fov } 之間（k：0 → 1）：鏡片用 1/tan 內插，所以沿視線進退時主體大小照比例走、不會先縮再放
function between(a, b, k) { return { eye: a.eye.map((v, i) => v + (b.eye[i] - v) * k), yaw: a.yaw + wrap180(b.yaw - a.yaw) * k, pitch: a.pitch + (b.pitch - a.pitch) * k, fov: lens(cot(a.fov) + (cot(b.fov) - cot(a.fov)) * k) }; }
// 門洞（烘焙表 gates：兩端 (x0,y0)-(x1,y1)、洞頂 top；scripts/lib/odin-drone-auto-bake.mjs gatesOf 驗過整條淨空）：在軸線左右 0.8 格、洞頂以下就不算撞到上面的城門
export const inGate = (gates, x, y, h) => (gates ?? []).some(g => {
  const dx = g.x1 - g.x0, dy = g.y1 - g.y0, L = Math.hypot(dx, dy), u = ((x - g.x0) * dx + (y - g.y0) * dy) / L;
  return h <= g.top + 0.05 && u >= 0 && u <= L && Math.abs((x - g.x0) * dy - (y - g.y0) * dx) / L <= 0.8;
});

// ---- 體感（G8L-211 drone-gyro；使用者 12/10「歪手機轉鏡頭」）：只產生「這一下要加多少偏航／俯仰」，加進同一個雲台目標（turn），之後跟拖曳一樣只過 aimTau 一階平滑（drone-easy 起不限速；roll 0）。
// 原廠對照：Legacy 沒有體感；它的轉鏡頭是輸入改 Camera.angleFinal（目標）、update 再追過去（Camera.js:361、:384），這裡同型：體感只改 yawT／pitchT。
// 演算法照 GyroWiki（Jibb Smart）：角速度（devicemotion rotationRate，不用 alpha 絕對角＝避開 iOS 指南針）；Player Space（blog:player-space-gyro-and-alternatives-explained：
// worldYaw＝ω 的 yaw、roll 兩軸與「上」的內積，yaw＝sign(worldYaw)·min(|worldYaw|·1.41, |(ω.y, ω.z)|)，pitch＝ω.x）；靈敏度＝自然倍率（1＝手機轉 1°、鏡頭轉 1°）。
// drone-easy（12/16 使用者「手機往前傾、往後仰，鏡頭沒有跟著變化很多」）：拿掉 tightening（慢轉被壓掉一截）與 ×1.5 倍率，改成 1:1；去手抖改用
// One Euro filter（Casiez、Roussel、Vogel，CHI 2012；VR／AR 追蹤去抖的通用做法）濾累積角度：慢的時候截止頻率低（抖動濾掉）、快的時候截止頻率隨速度升高
// （跟手），停下後收斂到真值（不留偏差＝1:1）。之後不再經雲台限速，只過畫面的 aimTau 平滑。
// 座標：W3C DeviceOrientation 裝置座標 x 右、y 上、z 出螢幕；rotationRate.beta／gamma／alpha 是繞 x／y／z（°/s）。「上」由 deviceorientation 的 beta、gamma 算
// （跨平台一致，不用 accelerationIncludingGravity：iOS 與 Android 正負號相反）。螢幕座標＝裝置座標繞 z 轉 screen.orientation.angle（three.js DeviceOrientationControls 的 screenTransform 同理）。
export const GYRO = Object.freeze({ relax: 1.41, gap: 0.25, sens: 1, minCut: 1, beta: 0.2, dCut: 1 }); // One Euro：靜止截止 1 Hz、速度係數 0.2、導數截止 1 Hz（work/tune-gyro.mjs 網格：落後 ≤ 58 ms、手抖 0.36 px、1 秒後誤差 0）
const toScreen = ([x, y, z], angle) => { const a = (Number(angle) || 0) * DEG, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c, z]; };
// beta、gamma（°）→ 裝置座標裡的「上」（Z-X'-Y'' 歐拉角的 Rᵀ·ẑ；alpha 只轉水平，不影響「上」）
export const upOf = (beta, gamma) => { const b = beta * DEG, g = gamma * DEG; return [-Math.sin(g) * Math.cos(b), Math.sin(b), Math.cos(g) * Math.cos(b)]; };
// rate：rotationRate；up：upOf 的結果（null＝還沒收到方向：當作手機直立，上＝螢幕上）；angle：螢幕轉角。回傳 [偏航, 俯仰] 角速度（°/s，偏航往左正、俯仰抬頭正）。
export function gyroRates(rate, up, angle) {
  const w = toScreen([Number(rate?.beta) || 0, Number(rate?.gamma) || 0, Number(rate?.alpha) || 0], angle), u = up ? toScreen(up, angle) : [0, 1, 0];
  const n = Math.hypot(u[0], u[1], u[2]) || 1, world = (w[1] * u[1] + w[2] * u[2]) / n; // GyroWiki：「dot product but just yaw and roll」
  return [Math.sign(world) * Math.min(Math.abs(world) * GYRO.relax, Math.hypot(w[1], w[2])), w[0]];
}
// One Euro filter 一個軸（Casiez 2012 原式）：x 新值、dt 秒；回傳濾過的值。
const lowK = (fc, dt) => 1 / (1 + 1 / (2 * Math.PI * fc * dt));
function oneEuro() {
  let x0 = null, dx = 0;
  return (x, dt) => {
    if (x0 === null || !(dt > 0)) { x0 ??= x; return x0; }
    dx += ((x - x0) / dt - dx) * lowK(GYRO.dCut, dt);
    x0 += (x - x0) * lowK(GYRO.minCut + GYRO.beta * Math.abs(dx), dt);
    return x0;
  };
}
// 一支手機的體感狀態：orient(beta, gamma) 記「上」；motion(rate, t 毫秒, angle) 回傳這一下要加的 [Δ偏航, Δ俯仰]（°，Legacy 寫法：俯仰變大＝往下看）。
export function createGyro(sens = GYRO.sens) {
  let up = null, last = null, raw = [0, 0], out = [0, 0];
  const fy = oneEuro(), fp = oneEuro();
  return {
    orient(beta, gamma) { if (Number.isFinite(beta) && Number.isFinite(gamma)) up = upOf(beta, gamma); },
    motion(rate, t, angle) {
      // 第一筆只記時間；沒資料（rotationRate null 或三軸都 null：沒有陀螺儀，Chromium 加監聽時也會先送一筆）不記時間；間隔 > 0.25 s（切走再回來、感測器停過）當重新開始，不補算
      if (![rate?.alpha, rate?.beta, rate?.gamma].some(Number.isFinite)) { last = null; return [0, 0]; } // Chromium 的空資料是三軸都 null 的物件
      const gap = last === null ? Infinity : (t - last) / 1000, dt = gap > GYRO.gap ? 0 : Math.max(0, gap); last = t;
      const w = gyroRates(rate, up, angle);
      raw = [raw[0] + w[0] * sens * dt, raw[1] - w[1] * sens * dt];
      const next = [fy(raw[0], dt), fp(raw[1], dt)], d = [next[0] - out[0], next[1] - out[1]];
      out = next;
      return d;
    },
  };
}

// ---- 控制器（舞台用；狀態在這裡，世界與時間由呼叫端給）
// world()：上面那個 world 少 hTop、gMax 以外的部分＋{ gMax }（地面最高）；aspect()：畫面寬÷高。回傳 { on, start, stop, stick, lift, look, dolly, frame, optics, diagnostics }。
// frame(tick) 回傳 { view: { eye, aim, fov }, far, notice }；notice：這一幀第一次貼上邊界（每次貼上只一次，離開緩衝帶才重新計次）。
export const DEEP = Object.freeze({ mode: 0, a: null, b: null, rack: 0, strength: 0, dir: 'far', range: 0.16 }); // 全清楚（FOCUS-RULES 第 42 列：空拍／鳥瞰＝全清楚）
// auto：自動探索模組（odin-drone-auto.mjs 的 { createAutoPilot, recentOpen, noteOpen, walkers }，由舞台傳入；這個檔不 import，純計算規則表／變異測試照舊用 data: URL 載入）
export function createDrone({ world = () => null, aspect = () => 1, auto = null } = {}) {
  // 自動探索：table 這城的主體與門洞（null＝現場找）、exploring 自動段、pilot 自動駕駛、clock 累計秒數（切走 App 不走）、hand 玩家正在看別處 { at 最後一次操作, diff 和自動差幾度 }、
  // zoom 雙指拉近的倍率、shift 正在滑進來或滑回去的鏡頭、glide 剛從自動接手剩幾秒軟煞車
  let table = null, exploring = false, pilot = null, clock = 0, hand = null, zoom = 1, zoomT = 1, shift = null, glide = 0, rim = null; const autoStats = { blocked: 0, frames: 0, hands: 0 };
  let on = false, pose = null, last = 0, mx = 0, my = 0, lift = 0, dollyPx = 0, drag = null, yawT = 0, pitchT = 0, hold = 0, armed = true, notices = 0; // hold：玩家要的離地高度
  let cam = null, camV = [0, 0, 0], view = null; // r2：鏡頭（雲台）位置與速度；pose 是機身（碰撞解算的那一個），yaw／pitch 是雲台的
  const stats = { frames: 0, edges: 0, floorHits: 0, autoTurn: 0 };
  function worldNow() {
    let w = world();
    if (!w) return null;
    if (table?.gates.length) { const solid = w.pillar; w = { ...w, pillar: (x, y) => (pose && inGate(table.gates, x, y, pose.h) ? -Infinity : solid(x, y)), solid }; } // 人在門洞裡：上面的城門不算擋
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
  const look = (eye, yaw, pitch, fov = eyeFov()) => { const f = forward(yaw, pitch); return { eye, aim: eye.map((v, i) => v + f[i] * DRONE.aimDist), fov, yaw, pitch }; };
  // drone-easy 高度自動照顧（DRONE.ahead 註解）：回傳給 step 的 { mx, my, lift }。按著升降＝玩家自己管，放開那一刻的離地高度記成 hold；
  // 推桿時沿要去的方向看 0.25～2 秒後，算「要及時越過」的爬升速度，爬不及就把搖桿等比放慢（不撞停）；前面沒擋就以 descend 秒降回 hold。放手不動高度（懸停）。
  function care(w, body, agl) {
    hold ??= agl;
    if (lift) { hold = agl; return { mx, my, lift }; }
    if (!mx && !my) return { mx, my, lift: 0 };
    const sh = speedCine(agl, pose.pitch), sv = w.liftK > 0 ? w.liftK * (agl + DRONE.liftBase) : speedV(agl);
    const yr = pose.yaw * DEG, fx = -Math.sin(yr), fy = Math.cos(yr), ex = expo(mx), ey = expo(my), dx = (fy * ex - fx * ey) * sh, dy = (-fx * ex - fy * ey) * sh;
    let up = (w.ground(pose.x, pose.y) + hold - pose.h) / DRONE.descend;
    for (const s of DRONE.ahead) up = Math.max(up, (Math.min(body.hTop, floorAt(w, pose.x + dx * s, pose.y + dy * s, -Infinity) + 1) - pose.h) / s);
    const slow = up > sv ? sv / up : 1;
    return { mx: mx * slow, my: my * slow, lift: clamp(up / sv, -1, 1) };
  }
  // ---- 自動探索：位置照自動駕駛的滑軌走（同一套碰撞再過一次），玩家操作只換「看哪裡」
  const eyeFov = () => (zoom > 1.0005 ? lens(cot(DRONE.fov) * zoom) : DRONE.fov);
  const clearOf = (w, eye, yaw, pitch) => { if (!w.rect) return true; w.edge ??= { ...w.rect, ground: (rim ??= rimOf(w.ground, w.rect)) }; return clearView(eye, yaw, pitch, aspect(), w.edge); };
  function floorOf(w, yaw, eye = cam) { // 同 pitchFloor 的二分搜尋，判定換成上面那一個
    let lo = DRONE.pitchMin, hi = DRONE.pitchMax; if (!w.rect) return lo;
    for (let k = 0; k < 11; k++) { const m = (lo + hi) / 2; if (clearOf(w, eye, yaw, m)) hi = m; else lo = m; }
    return hi;
  }
  function touch() { if (!exploring || !pose) return; if (!hand) autoStats.hands++; if (!hand || clock - hand.at > DRONE.handIdle) { yawT = pose.yaw; pitchT = pose.pitch; } hand = { at: clock, diff: null }; } // 放手後正在滑回去時再碰：從現在的角度接
  function pilotStart(w) {
    const solid = w.solid ?? w.pillar, open = { ...w, pillar: () => -Infinity }, whole = { ...w, pillar: solid };
    const view3 = { size: w.map ?? { W: 1e4, H: 1e4 }, aspect: aspect(), kind: w.kind ?? ((x, y) => (solid(x, y) > w.ground(x, y) + 5 ? 2 : 0)), ground: w.ground, pillar: solid, floor: (x, y, h) => floorAt(inGate(table?.gates, x, y, h) ? open : whole, x, y, h) + 0.2, ceil: (x, y) => (w.ceilAt ? w.ceilAt(x, y) : w.hTop), box: h => (w.boxAt ? w.boxAt(Math.max(h, w.g0)) : w.box), pitchMin: (eye, yaw) => floorOf(w, yaw, eye), clear: (eye, yaw, pitch) => clearOf(w, eye, yaw, pitch), walkers: () => auto.walkers?.() ?? [] };
    pilot = auto.createAutoPilot(table, { world: view3, seed: auto.seed?.(), avoid: auto.recentOpen?.() ?? [] });
    pilot.start({ eye: [...cam], vel: [...camV], yaw: pose.yaw, pitch: Math.max(pose.pitch, floorOf(w, pose.yaw)) }, clock);
  }
  function autoFrame(w, t) {
    if (!pilot) pilotStart(w);
    clock += t; autoStats.frames++;
    const s = pilot.sample(clock);
    if (Math.hypot(...s.eye.map((v, i) => v - cam[i])) > 3) shift ??= { from: view ?? look([...cam], pose.yaw, pose.pitch), t: 0, T: DRONE.intro }; // 起點被挪到能飛的地方：畫面用滑的過去
    if (pilot.opening() && !pilot.noted) { pilot.noted = true; auto.noteOpen?.(pilot.opening()); }
    const lowest = floorAt(inGate(table?.gates, ...s.eye) ? { ...w, pillar: () => -Infinity } : w, ...s.eye), h = s.eye[2]; if (h < lowest - 0.01) autoStats.blocked++; // 排路時每 1/80 秒驗過；兩點之間擦到加寬 1.5 格的那一圈不是真的碰到牆，只記下來（硬抬會讓畫面跳）
    cam = [...s.eye]; camV = s.vel;
    pose = { ...pose, x: cam[0], y: cam[1], h, vx: camV[0], vy: camV[1], vh: camV[2] };
    const auto0 = { yaw: s.yaw, pitch: s.pitch };
    if (hand && drag?.moved) hand.at = clock; // 手指還按著：不算放手
    if (hand) {
      const past = clock - hand.at - DRONE.handIdle;
      if (past <= 0) { const k = 1 - Math.exp(-t / DRONE.aimTau); pose.yaw += (yawT - pose.yaw) * k; pose.pitch += (pitchT - pose.pitch) * k; }
      else {
        hand.diff = hand.diff === null ? wrap180(yawT - auto0.yaw) : hand.diff + wrap180(yawT - auto0.yaw - hand.diff); hand.T ??= DRONE.handBack[0] + (DRONE.handBack[1] - DRONE.handBack[0]) * Math.min(1, Math.abs(hand.diff) / 90); zoomT = 1;
        const k = 1 - smooth(past / hand.T); pose.yaw = auto0.yaw + hand.diff * k; pose.pitch = auto0.pitch + (pitchT - auto0.pitch) * k;
        if (k <= 0) hand = null;
      }
    } else { pose.yaw = auto0.yaw; pose.pitch = auto0.pitch; }
    if (!hand) { yawT = pose.yaw; pitchT = pose.pitch; }
    const lo = !hand || clearOf(w, cam, pose.yaw, pose.pitch) ? 0 : floorOf(w, pose.yaw); // 自動的角度排路時驗過；玩家自己轉的才夾
    if (pose.pitch < lo) { pose.pitch = lo; stats.floorHits++; }
    return { view: look([...cam], pose.yaw, pose.pitch), far: farOf(w.hTop), notice: false, auto: s };
  }
  // 滑進（角色視角 → 空拍機，目的地每幀在動）與滑回（空拍機 → 角色視角）：同一個函式；滑回會越過中間的建築。done：滑完了。
  function slide(view1, t) {
    shift.t += t; const u = clamp(shift.t / shift.T, 0, 1), k = smooth(u), v = between(shift.from, view1, k);
    if (shift.lift) v.eye[2] += shift.lift * 4 * u * (1 - u);
    if (shift.w?.rect) v.pitch += Math.max(0, floorOf(shift.w, v.yaw, v.eye) - v.pitch) * (1 - smooth((u - 0.6) / 0.4)); // 途中不露白；最後照角色視角原來的樣子
    if (u >= 1) shift = null;
    return look(v.eye, v.yaw, v.pitch, v.fov);
  }
  return {
    on: () => on,
    // 進場：眼睛、偏航、俯仰從 Legacy 當下的鏡頭來（無縫接上）。
    // from：畫面現在的鏡頭（角色視角，或正在滑回的途中）；給了就從它滑進來，不硬切。
    start(eye, yaw, pitch, tick = 0, from = null) {
      on = true; exploring = false; pilot = rim = null; hand = null; zoom = zoomT = 1; glide = clock = 0; shift = from ? { from, t: 0, T: DRONE.intro } : null; last = tick; mx = my = lift = dollyPx = 0; drag = null; armed = true;
      const p = clamp(Number(pitch) || 220, DRONE.pitchMin, DRONE.pitchMax), y = Number(yaw) || 0;
      pose = { x: eye[0], y: eye[1], h: eye[2], yaw: y, pitch: p, vx: 0, vy: 0, vh: 0 }; yawT = y; pitchT = p; hold = null;
      cam = [eye[0], eye[1], eye[2]]; camV = [0, 0, 0]; view = null;
    },
    stop() { on = exploring = false; pilot = shift = hand = null; pose = null; cam = null; view = null; drag = null; mx = my = lift = dollyPx = 0; },
    // 自動探索（true）／主動（false）：從自動切到主動＝從現在的位置、角度、速度接手，煞車放軟 2 秒
    explore(v) { if (!on || exploring === Boolean(v)) return; exploring = Boolean(v); mx = my = lift = dollyPx = 0; drag = null; hand = null; zoomT = 1; if (!exploring) { pilot = null; hold = null; yawT = pose.yaw; pitchT = pose.pitch; glide = DRONE.glide; const lag = DRONE.camTime / 2; pose.x += camV[0] * lag; pose.y += camV[1] * lag; pose.h += camV[2] * lag; } }, // lag：鏡頭追機身有固定落後（follow3），機身先放到前面，鏡頭才接著原速走
    exploring: () => exploring,
    landing: () => Boolean(shift?.to),
    view: () => (view ? { eye: [...view.eye], yaw: view.yaw, pitch: view.pitch, fov: view.fov } : null),
    table(t) { table = t ?? null; pilot = rim = null; }, // 換圖或表晚到：自動駕駛從現在的位置重新起步
    // 滑回角色視角：to() 每幀回目的地 { eye, yaw, pitch, fov }（人物可能還在走）；滑完 frame 回 done
    land(to) {
      if (!on || !cam || !view) return false;
      const w = worldNow(), e = view.eye, g = to().eye, d = Math.hypot(e[0] - g[0], e[1] - g[1], e[2] - g[2]); let rise = 0;
      if (w) for (let k = 1; k < 20; k++) { const u = k / 20, s = smooth(u), x = e[0] + (g[0] - e[0]) * s, y = e[1] + (g[1] - e[1]) * s, need = floorAt(w, x, y, -Infinity) + 1 - (e[2] + (g[2] - e[2]) * s); if (need > 0) rise = Math.max(rise, Math.min(80, need / (4 * u * (1 - u)))); }
      exploring = false; pilot = null; hand = null; mx = my = lift = 0; drag = null;
      shift = { from: { eye: [...e], yaw: view.yaw, pitch: view.pitch, fov: view.fov }, to, t: 0, T: clamp(DRONE.land[0] + d / 80, ...DRONE.land), lift: rise, w };
      return true;
    },
    stick(x, y) { if (exploring) return; mx = clamp(Number(x) || 0, -1, 1); my = clamp(Number(y) || 0, -1, 1); },
    lift(v) { if (exploring) return; lift = clamp(Number(v) || 0, -1, 1); },
    // 單指拖曳：(x, y) 螢幕座標、width 畫面寬；null 放開。往右拖＝往右看、往上拖＝抬頭（同 Legacy Camera.js:384、:361 的正負；使用者 12/23：三種視角同一個方向，原本往下拖才是抬頭）。偏航不夾（360° 自由轉）。
    look(x, y, width = 1) {
      if (x === null) { if (drag?.moved && hand) hand.at = clock; drag = null; return; }
      if (drag && (x !== drag.x || y !== drag.y)) touch(); // 自動中：真的拖動才算操作（點一下不算）
      const moved = Boolean(drag);
      if (drag) { yawT -= ((x - drag.x) / Math.max(1, width)) * DRONE.yawPerWidth; pitchT = clamp(pitchT + ((y - drag.y) / Math.max(1, width)) * DRONE.yawPerWidth, DRONE.pitchMin, DRONE.pitchMax); }
      drag = { x, y, moved };
    },
    dolly(px) { const d = Number(px) || 0; if (!exploring) dollyPx += d; else if (d) { touch(); zoomT = clamp(zoomT * Math.exp(d * DRONE.zoomPx), 1, DRONE.zoomMax); } }, // 自動中雙指只拉近鏡片，路線不變
    // 體感（createGyro 的輸出）：加進拖曳用的同一個雲台目標（疊加，不另開鏡頭路徑）。回傳實際加上的 [Δ偏航, Δ俯仰]（俯仰會被夾），關掉時減回去＝歸零。
    turn(dYaw, dPitch) {
      if (!on || (exploring && !hand && !(Math.hypot(Number(dYaw) || 0, Number(dPitch) || 0) > DRONE.gyroIdle * 0.016))) return [0, 0]; // 自動中：手抖不算
      if (exploring && (Math.hypot(dYaw, dPitch) > DRONE.gyroIdle * 0.016 || !hand)) touch();
      const p = pitchT; yawT += Number(dYaw) || 0; pitchT = clamp(pitchT + (Number(dPitch) || 0), DRONE.pitchMin, DRONE.pitchMax);
      return [Number(dYaw) || 0, pitchT - p];
    },
    level() { if (on && !exploring) pitchT = DRONE.home; }, // 回正：俯仰回平視下 20°，偏航不動
    frame(tick) {
      if (!on || !pose) return null;
      const dt = last ? (tick - last) / 1000 : 0; last = tick;
      const w = worldNow(), t = clamp(dt, 0, DRONE.dtMax), slid = out => { if (shift) out.view = view = slide(out.view, t); return out; };
      if (shift?.to) { const to = shift.to; view = slide(to(), t); return { view, far: w ? farOf(w.hTop) : DRONE.farMin, notice: false, done: !shift }; }
      zoom += (zoomT - zoom) * (1 - Math.exp(-t / 0.25)); glide = Math.max(0, glide - t);
      if (w && exploring && auto) { const out = autoFrame(w, t); view = out.view; return slid(out); }
      if (w) {
        // 1. 機身：搖桿跟雲台偏航；碰撞、沿牆滑、邊界只在這裡（r1 的 step 原封不動）。r2 ②：上限用這一點的局部上限、水平框用這個高度的框。
        const agl = Math.max(0, pose.h - w.ground(pose.x, pose.y)), dolly = dollyPx * DRONE.dolly * Math.max(1, agl / 10); dollyPx = 0;
        const ceil = w.boxAt ? Math.max(w.ceilAt(pose.x, pose.y), Math.min(w.hTop, pose.h)) : 0;
        // 帶寬：全圖上限的 10%，但不超過這一點可升高度的 30%（貼邊時上限很低，整段都在減速帶裡會升不上去）
        const body = w.boxAt ? { ...w, hTop: ceil, box: w.boxAt(pose.h), hBand: Math.min(w.hBand, Math.max(1, 0.3 * (ceil - (w.gMax ?? 0)))) } : w;
        const out = step(pose, { ...care(w, body, agl), dolly, brake: glide > 0 ? DRONE.glideTau : 0 }, dt, body);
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
        const k = 1 - Math.exp(-t / (glide > 0 ? 0.5 : DRONE.aimTau)); // 視線：一階平滑跟上目標（drone-easy：不限速、不限加速度）；剛從自動接手的 2 秒放軟
        pose.yaw += (yawT - pose.yaw) * k;
        const floorP = w.rect ? pitchFloor(cam, pose.yaw, aspect(), w.rect, w.g0) : DRONE.pitchMin;
        // 預判：爬升中下限會一直漲，俯仰目標取「現在、0.25／0.5／1／2 秒後（照鏡頭速度外推）、偏航目標」幾個姿態裡最高的下限再加 4°，提前壓低；硬夾只在預判也追不上時用。
        let ahead = floorP;
        if (w.rect) for (const s of [0.25, 0.5, 1, 2]) ahead = Math.max(ahead, pitchFloor(cam.map((c, i) => c + camV[i] * s), yawT, aspect(), w.rect, w.g0));
        if (w.rect) ahead = Math.max(ahead, pitchFloor(cam, yawT, aspect(), w.rect, w.g0));
        const lead = w.rect ? DRONE.floorLead : 0; if (pitchT < ahead + lead) pitchT = Math.min(DRONE.pitchMax, ahead + lead); // 目標也夾（留 4°）：抬頭到底再往回拖立刻有反應（沒有死區）
        pose.pitch += (pitchT - pose.pitch) * k;
        if (pose.pitch < floorP && !(glide > 0)) { pose.pitch = floorP; stats.floorHits++; } // 追不上下限（剛飛近邊）那幾幀：硬夾（下限本身隨位置連續變）
        view = look([...cam], pose.yaw, pose.pitch);
        return slid({ view, far: farOf(w.hTop), notice });
      }
      // 碰撞資料還沒好（地圖剛載入、Worker 還在建）：原地不動
      return slid({ view: look(cam ? [...cam] : [pose.x, pose.y, pose.h], pose.yaw, pose.pitch), far: DRONE.farMin, notice: false });
    },
    optics: () => ({ fov: view?.fov ?? DRONE.fov, dof: DEEP, damage: 1 }),
    // 給呼叫端看的是畫面上那一個（雲台）：位置＝鏡頭、角度＝雲台；機身另放在 body。
    pose: () => (pose ? { ...pose, ...(cam ? { x: cam[0], y: cam[1], h: cam[2] } : {}), body: { x: pose.x, y: pose.y, h: pose.h } } : null),
    diagnostics: () => ({ auto: { on: exploring, hand: Boolean(hand), zoom: +zoom.toFixed(2), landing: Boolean(shift?.to), ...autoStats, table: table?.map ?? null, pilot: pilot?.diagnostics() ?? null, log: pilot?.log() ?? [] }, on, pose: pose ? { x: +(cam?.[0] ?? pose.x).toFixed(2), y: +(cam?.[1] ?? pose.y).toFixed(2), h: +(cam?.[2] ?? pose.h).toFixed(2), yaw: +pose.yaw.toFixed(2), pitch: +pose.pitch.toFixed(2), bx: +pose.x.toFixed(2), by: +pose.y.toFixed(2), bh: +pose.h.toFixed(2) } : null, notices, ...stats }),
  };
}
