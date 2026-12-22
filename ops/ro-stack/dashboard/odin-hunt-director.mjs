// G8L-211 狩獵沉浸「正式版」第 1 包（原 B 模式；B-MODE-SPEC.md、DESIGN-B.md §3 六台攝影機與導播、§4 章節循環、§5.2 N 系列、§5.3 X 系列、
// §5.4 子母畫面、§7 規則）。舊版（odin-immersive.mjs，節奏型，已封存）不被這裡引用；A 的教訓只當驗收條件（亮度、看得見才算入框、怪物視角不空景）。
// 原廠對照：roBrowserLegacy 沒有導演，鏡頭只有玩家手動（Renderer/Camera.js:358-434 拖曳、滾輪）；rAthena 的 camerainfo（src/map/clif.cpp:22222）
// 只有距離、轉角、緯度三個數，且每換一鏡要伺服器送一包（違反「不加推送」）。所以導演放前端，只讀 Native 已推的視野事件（act／skl／cast／out／mv）、
// 只輸出「鏡頭位置＋注視點＋鏡片」，由舞台（odin-hunt-stage.mjs）寫進 Legacy 的 Camera。借鏡：Legacy 第一人稱隱藏自己的精靈、注視點抬高
// （Camera.js:436-483）、視野 15／30／50；事件判讀與「同一事件只走一條管線」同 odin-rbl-feed 的 ROUTES。
// 純邏輯：世界由 hooks 給，node 可測，不 import vendor。
import { planDeparture, planOverlook, pace, bearing, turnTo, flowCap, fitAim, nearCap, FLIGHT, RAIL, createRail, glideEase, glideView } from './odin-hunt-flight.mjs';
import { createComic, roleView, lensOf, bbox, ROLES, COMIC } from './odin-hunt-comic.mjs';

export const HUNT = Object.freeze({
  cutsPer10s: 3, // 防暈配額（§3.3 規則 7）：每 10 秒最多 3 次切，瞬移（世界自己的切）與出事回主機不計
  minShotMs: 2000, subBeatMs: 800, maxShotMs: 8000, // 最短鏡頭 2 秒（一組連續鏡頭的子拍 0.8 秒），同一鏡最長 8 秒（§7.5、§4.4）
  turnDps: FLIGHT.turnDps, // 鏡內轉動、俯仰每秒 ≤ 24°
  hitQuietMs: 150, // 出手瞬間不切：命中後 150 ms 才是切點（§3.3 規則 3）
  povMs: 2400, povGapMs: 50000, starveCutMs: 60000, // POV 每次 ≤ 2.4 秒、兩次至少隔 50 秒
  safeMs: 3000, holdMs: 3000, // 出事解除後 3 秒才恢復排鏡；手指碰畫面導演放手 3 秒
  windowMs: 120000, departGapMs: 35000, // 配額記帳 120 秒滾動視窗（§7.1）；兩段離場至少隔 35 秒（§4.6）
  pipOpen: 0.05, pipClose: 0.065, pipAheadS: 6, pipFadeMs: 400, fightQuietMs: 4000, bigMs: 2100, bigInMs: 450, bigOutMs: 600, // 子母畫面（§5.4）；big：離場中擊殺，小視窗放大再縮回（共幾毫秒、放大、縮回）
  swarm: 3, swarmMs: 3000, lockCells: 2, lookCps: 9, wingBurst: 3, wingWindowMs: 10000,
  safe: Object.freeze({ x: 0.8, up: 0.5, down: -0.62 }), // 入鏡安全框（§7.2）
});
// 主畫面的目標佔比（§7.1）。X＝離開角色的整段航線。B7 三分之一：R5 起回望不再單獨切一鏡（§5.3 X5），原本算在離場裡的遠 4% 併回近的旁觀（N7）。
// B2：規格要弧佔 ≥ 8%；配額寫 8% 時長跑 25 分鐘實際只有 6.4%（camera-polish 量），寫 10% 才穩定達到。
export const QUOTA = Object.freeze({ X: 0.30, B7: 0.33, B4: 0.10, B2: 0.10, B1: 0.08, B3: 0.07, B5: 0.04, B6: 0.04 });
// 仰角環繞（N8）：眼睛離地、到主角距離（格）、鏡片、仰角（目標→下限）、一段轉幾度與幾毫秒、目標佔比 [洞穴, 野外]（使用者 12/17：洞穴約 15～20%、野外約 10～15%）
// on＝一鍵關閉開關（上線用：改 false 就整台不排，鏡頭序列和加這台之前完全相同，見 odin-hunt-field-golden.json 規則）
export const UPSHOT = Object.freeze({ on: true, eye: 0.8, dist: Object.freeze([5, 6, 4]), fov: 90, pitch: Object.freeze([45, 25]), sweep: 80, sky: Object.freeze({ up: Object.freeze([15, 27, 39]), side: Object.freeze([-15, 0, 15]), reach: 20, open: 4 }), ms: 5000, share: Object.freeze([0.2, 0.14]) });
const STARVE = Object.freeze({ B7: 40000, B4: 60000, B2: 60000, B1: 80000, B3: 80000, B5: 120000, B6: 90000 }); // 最長沒出現（12/22 少切多滑：一鏡長了一倍，除了怪物視角與最難滑進去的巡迴弧都跟著加倍，不然人人都「太久沒播」、配額失效）
export const LINE = Object.freeze({ A: 'hunter', B: 'hunter', C: 'prey', D: 'prey', E: 'land', F: 'land' }); // 三條線各兩台（§3.1）
const DEG = Math.PI / 180, DEAD = 1, PICKUP = 1, SIT = 2, STAND = 3;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const DEEP = Object.freeze({ mode: 0, a: null, b: null, rack: 0, strength: 0, dir: 'far', range: 0.16 }); // 全清楚（FOCUS-RULES R1：預設）

// 針孔投影：p 在 view 的畫面上哪裡（sx、sy：−1～1 是畫面邊緣；z：鏡頭前方的距離）。
export function project(view, p, aspect) {
  const [yaw, pitch] = bearing(view), cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG), cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG);
  const f = [sy * cp, cy * cp, -sp], r = [cy, -sy, 0], u = [sy * sp, cy * sp, cp];
  const d = [p[0] - view.eye[0], p[1] - view.eye[1], p[2] - view.eye[2]], z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2], k = Math.tan((view.fov / 2) * DEG);
  return z > 0.5 ? { z, sx: (d[0] * r[0] + d[1] * r[1]) / (z * k * aspect), sy: (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / (z * k), size: 1.6 / (2 * z * k) } : { z, sx: 9, sy: 9, size: 0 };
}
// 奧丁之眼的投影（舞台的 fit／lens 用）：Legacy 自己的那一行 Renderer.resize（Renderer/Renderer.js:307：mat4.perspective(vFov, 寬÷高, 1, 1000)），
// 再把畫面中心移到面板的 (cx, cy)、比 scaleH 高的面板照同一比例多露一些。置中且 scaleH＝高時就是 Legacy 的矩陣。perspective：gl-matrix 的 mat4.perspective。
// （與封存的 odin-immersive.mjs eyeProjection 同式；舞台改從這裡取，舊檔不再被載入。）
export function eyeProjection(perspective, out, vFov, { width, height, cx, cy, scaleH }) {
  const projection = perspective(vFov, width / height, 1, 1000, out);
  projection[8] -= 2 * cx / width - 1;
  projection[9] -= 1 - 2 * cy / height;
  projection[0] *= scaleH / height; projection[5] *= scaleH / height;
  return projection;
}
// 洞穴判斷（g211-hunt-cave-cam，用實際幾何、不寫地圖名）：每個可走格（每 4 格取一個）周圍 21×21 格裡（每 2 格取一個），地面比它高 3 格以上（牆、岩壁）的比例，
// 全圖中位數 ≥ 0.1＝洞穴類。門檻出處：改前量測 tools/wall-all.mjs、enclosed-step.mjs 掃素材範圍——野外 156 張 0 張達標、地下城類 309 張 108 張達標
// （gef_dun00、pay_dun00 是，prt_fild08 不是）；換圖時算一次，400×400 的野外約 4 ms。原廠的室內旗標（DB.isIndoor，indoorrswtable.txt）只列建築室內，洞穴不在表上，所以另算。
export function enclosed(W, H, height, walkable) {
  const v = [];
  for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) {
    if (!walkable(x, y)) continue;
    const c = height(x, y); let n = 0, m = 0;
    for (let yy = Math.max(0, y - 10); yy <= Math.min(H - 1, y + 10); yy += 2) for (let xx = Math.max(0, x - 10); xx <= Math.min(W - 1, x + 10); xx += 2) { m++; if (height(xx, yy) - c >= 3) n++; }
    v.push(n / m);
  }
  return v.sort((a, b) => a - b)[v.length >> 1] >= 0.1; // 沒有可走格：undefined >= 0.1 是 false
}
const HOLD = Object.freeze({ x: 0.77, up: 0.48, down: -0.6 }); // 構圖守門的框：比安全框小一點，留給滑軌追的那一下
const inSafe = at => Math.abs(at.sx) <= HUNT.safe.x && at.sy <= HUNT.safe.up && at.sy >= HUNT.safe.down;

// ---- 舞台用的純計算（odin-hunt-stage.mjs 寫相機、畫子畫面時用；放這裡 node 才測得到）。
// 導演的畫面 { eye, aim } → Legacy 相機讀的量。俯仰 180 是平視、大於 180 是俯看（Camera.js:26-37 的寫法）。
export function legacyCamera(view, altitudeFrom = 0) {
  const dx = view.aim[0] - view.eye[0], dy = view.aim[1] - view.eye[1], dz = view.eye[2] - view.aim[2], dist = Math.hypot(dx, dy, dz) || 1;
  return { yaw: Math.atan2(-dx, dy) / DEG, pitch: 180 + Math.asin(dz / dist) / DEG, zoom: 2 * dist + altitudeFrom }; // modelView 的後退量是 (altitudeFrom − zoom) ÷ 2（Camera.js:531）
}
// 子畫面的版位（§5.4）：直式 寬 40%、高 28%，右上（距上緣 6.5%，避開全螢幕列）；橫式 寬 24%、高 44%，右下。回傳佔主畫布的比例 [left, top, width, height]。
// big（0～1）：離場中擊殺那一拍放大到約三分之一畫面（使用者 12/22：主畫面不再剪接，把主角那一格放大給他看）；靠外側的那個角不動，寬高比不變。
export const pipRect = (aspect, big = 0) => { const k = 0.68 * big; return aspect < 1 ? [0.57 - 0.4 * k, 0.065, 0.4 + 0.4 * k, 0.28 + 0.28 * k] : [0.745 - 0.24 * k, 0.53 - 0.44 * k, 0.24 + 0.24 * k, 0.44 + 0.44 * k]; };
// 量幀器（漫畫分格用；子畫面每幀都更新，不看它）：主畫面最近 2 秒幀間隔的中位數。level 1＝順（≤ 28 ms，分格最多 5 格）、2＝幀率低（最多 3 格）；
// cells(n)：這一幀要重畫幾個小格，讓每一格每秒至少 15 次（輪流，間隔平均），最多兩格。用中位數：偶發一幀長不算，幀率低也不關（使用者 12/22）。
export const PIP = Object.freeze({ slowMs: 28, windowMs: 2000, everyMs: 70 });
export function createPipPacer() {
  let mid = 16, from = 0, list = [];
  return {
    level: () => (mid > PIP.slowMs ? 2 : 1),
    cells: n => clamp(Math.ceil((n * mid) / PIP.everyMs), 1, 2),
    sample(ms, tick) { from ||= tick; list.push(ms); if (tick - from < PIP.windowMs) return; mid = list.sort((a, b) => a - b)[list.length >> 1]; list = []; from = tick; },
  };
}

// hooks：hero()／entity(id)：Legacy 實體（{ position }）；selfId()；mobs()：畫面上活著的怪 [{ id, position }]；ground(x, y)／walkable(x, y)／
// size()：Legacy Altitude 的地面高度、可走格、地圖大小；aspect()：畫面寬÷高；reduced()：減少動態；indoor()；
// hpLow()：主角低血；pip()：准不准離場（子畫面一定畫；測試用來關掉離場）；hide(id, on)：POV 隱藏那隻怪自己（Legacy hideEntity）。
// blocked()：鏡頭到注視點之間現在有沒有地物擋著——原廠遮蔽物淡化的 GPU 遮擋查詢（Renderer/Map/OccluderFade.js:150-160，眼睛到 Camera.focus 的視線膠囊），
// 對的是模型真正的外形；「入框＝真的看得見」以它為準（機位選好之前只能用可走格估，播出後由它驗，擋住就換機）。
// 第 2 包：panels()：這支手機現在可以出幾格漫畫分格（0＝不出；舞台由量幀器給 5／3，卡死過就 0）；tops(x, y)：那一格上的地物（原廠 MAP_MODELS 的模型頂點）最高離地幾格，0＝沒有。
export function createHuntDirector({ hero, entity, selfId, mobs = () => [], ground = () => 0, walkable = () => true, size = () => [400, 400], aspect = () => 0.46,
  reduced = () => false, indoor = () => false, cave = () => false, upshot = () => UPSHOT.on, hpLow = () => false, pip = () => true, hide = () => {}, blocked = () => false, panels = () => 0, tops = () => 0 }) {
  let on = false, lastTick = 0, holdUntil = 0, since = 0, shown = null, last = null; // shown：最後輸出的節目；last：最後寫出的主畫面（防暈的基準）
  let foe = null, struck = false, lastAct = -1e9, lastHit = -1e9, dead = false, attackers = new Map(), wings = [];
  let take = null, takeAt = 0, wantCut = false, lineRun = 0, opening = 3, side = 1, arc = 0, badSince = null;
  let killAt = -1e9, kills = 0, safeUntil = 0, wasSafe = false, lastPov = -1e9, hidden = null;
  let dep = null, lastDepart = -1e9, departures = 0, askedKill = -1e9, lastArc = null;
  let comic = null, comicEnd = -1e9, comics = 0; const comicLog = []; // 漫畫分格：進行中的序列、上一段結束的時間、每段 [起, 迄]
  let off = 0, cutAt = -1e9, ringAt = null, rush = false, nextTry = 0, lostSince = null, heroAt = null; // off：寫出去的朝向離想要的還差幾度；cutAt：上一次切；ringAt：上一段洞穴俯瞰從哪個方位起；rush：主角正要走出畫面，鏡頭馬上跟；nextTry：滑不過去、先留著時下一次再試的時間；heroAt：上一幀主角在哪（瞬移判斷）
  const sour = {}; // 剛被地物擋過的機（rig → 到什麼時候先別回去）
  const cuts = [], ledger = [], seenAt = {}, firstBlow = new Map(), ttk = new Map();
  const counts = { cuts: 0, forced: 0, shots: {}, rigs: {}, rejected: {}, glides: 0, glideNo: {}, reframes: 0, departSkip: 0, bigs: 0, pipOn: 0, pipOff: 0, pipMoves: 0, variants: [], comicAsk: [], pitches: [] }; // pitches：仰角環繞最近 8 次實際用的仰角
  const optic = { fov: 15, dof: DEEP, damage: 1 }, rail = createRail();

  const pos = id => { const p = (id === 'hero' ? hero() : entity(id))?.position; return p ? [p[0], p[1], p[2]] : null; };
  const flat = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const unit = (dx, dy, fallback = [0, 1]) => { const l = Math.hypot(dx, dy); return l > 0.01 ? [dx / l, dy / l] : fallback; };
  const up = (p, h) => [p[0], p[1], p[2] + h];
  const liftEye = e => { e[2] = Math.max(e[2], ground(e[0], e[1]) + 0.25); return e; }; // 鏡頭不鑽地（G3）
  // 分格小格的貼地機位（第 2 包）：離周圍 3×3 格最高的地面至少 1 格——Legacy 的投影近裁面是 1（Renderer.js:321），眼睛太貼地時
  // 窄格下緣的地面被裁掉、露出清屏色（實錄 71.4、119.9 秒的淡藍條；抬到 1 格後消失）
  const liftLow = e => { let g = -Infinity; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) g = Math.max(g, ground(e[0] + dx, e[1] + dy)); e[2] = Math.max(e[2], g + 1.0); return e; };
  // 看得見才算入框（A 的教訓）——選機位時的估計：鏡頭到主體之間，貼地的視線穿過不可走格（樹、牆、崖）＝被擋。shortcut: 可走格不是模型外形，樹冠會漏；播出後由 blocked() 驗真的，B-2 的地物清單到位後換掉這個估計。
  // pad：視線兩旁幾格內也不准有不可走格（樹幹旁邊就是樹冠；高位鏡與子畫面用）；主體腳邊 pad＋1 格內不算（他本來就可以站在樹旁）。roof：視線離地多高以上不算被擋。
  // tall（第 2 包，高位鏡）：視線穿過模型柱（那一格地物頂高過視線）也算擋——樹冠的真外形來自原廠模型頂點（tops），不再只靠可走格估。
  function sees(eye, p, pad = 0, roof = 8, tall = false) {
    const n = Math.ceil(flat(eye, p));
    for (let i = 1; i < n; i++) {
      const s = i / n, x = eye[0] + (p[0] - eye[0]) * s, y = eye[1] + (p[1] - eye[1]) * s, z = eye[2] + (p[2] - eye[2]) * s;
      if (tall && (pad ? n - i > pad + 1 : true) && tops(Math.round(x), Math.round(y)) > z - ground(x, y)) return false;
      if (z - ground(x, y) >= roof || (pad && n - i <= pad + 1)) continue;
      for (let dx = -pad; dx <= pad; dx++) for (let dy = -pad; dy <= pad; dy++) if (!walkable(Math.round(x) + dx, Math.round(y) + dy)) return false;
    }
    return true;
  }
  const stand = e => { for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (!walkable(Math.round(e[0]) + dx, Math.round(e[1]) + dy)) return false; return true; }; // 低機位四周都要是可站的格子
  // 主角頭頂有沒有樹冠（審查擋合併 4）。shortcut: 執行時沒有樹冠外形，用「3 格內有不可走格（樹幹）」估；B-2 的地物清單到位後換成真外形。
  // 第 2 包：再加原廠模型頂點的頂高（tops）——主角 3 格內有地物高過他頭頂 2.5 格＝在樹冠下（可走格估不到的樹冠，審查擋合併 4 的遺留）。
  const canopy = p => { for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) { const x = Math.round(p[0]) + dx, y = Math.round(p[1]) + dy; if (dx * dx + dy * dy <= 9 && (!walkable(x, y) || tops(x, y) > p[2] - ground(x, y) + 2.5)) return true; } return false; };
  // 離場鏡頭 5 格內最近的地物（第 2 包）：原廠模型頂高過鏡頭的格，或鏡頭貼地（3 格內）時的不可走格（樹幹、牆）。回傳那一格的速度上限（nearCap），沒有＝Infinity。
  function near(e, R = FLIGHT.nearScan) {
    const x0 = Math.round(e[0]), y0 = Math.round(e[1]), low = e[2] - ground(e[0], e[1]) < 3; let best = Infinity;
    for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) { const d = Math.hypot(dx, dy), x = x0 + dx, y = y0 + dy; if (d >= best || d > R) continue; const over = tops(x, y) + ground(x, y) - e[2]; if (over > -0.5 && !(low && over > 3 && walkable(x, y)) || (low && !walkable(x, y))) best = d; } // 貼地從樹冠底下穿：頭頂三格以上的樹冠不算擦身
    return best === Infinity ? Infinity : nearCap(best - 0.5);
  }
  const cutsIn10 = now => { while (cuts.length && cuts[0] <= now - 10000) cuts.shift(); return cuts.length; };
  const quiet = now => now - lastAct >= HUNT.hitQuietMs || now < lastAct;
  const emergency = () => dead || hpLow() || attackers.size >= HUNT.swarm;
  const share = (key, now) => { let sum = 0, all = 0; for (const row of ledger) { const ms = Math.min(row.to, now) - Math.max(row.from, now - HUNT.windowMs); if (ms > 0) { all += ms; if (row.key === key) sum += ms; } } return all ? sum / all : 0; };
  const skyShare = () => UPSHOT.share[cave() ? 0 : 1]; // 仰角環繞的目標佔比
  const predict = id => { const list = ttk.get(entity(id)?.job ?? 0); if (!list?.length) return 4000; const s = [...list].sort((a, b) => a - b); return s[(s.length - 1) >> 1]; };
  // 「下一隻」（C 機的主體，§4.5）：離主角 4～10 格、沒在打人、最靠近目標的那隻；只有目標一隻時回 null（改越過目標自己的肩）。
  function bystander(h) {
    const f = pos(foe); let best = null, score = Infinity;
    for (const m of mobs()) { if (m.id === foe || attackers.has(m.id)) continue; const d = flat(h, m.position); if (d < 4 || d > 10) continue; const s = f ? flat(f, m.position) : d; if (s < score) { score = s; best = m.id; } }
    return best;
  }

  // ---- 六台機位的鏡型（§3.2、§5.2）。每個回傳一個 take：{ id, rig, key, fov, len, min, view(now), dof(now), needs(): 必須入框的點, pov }，排不出來回 null。
  // 對焦逐鏡照 FOCUS-RULES 決策表（#＝表的列，R＝依據）：寫在每個鏡型旁。
  const mk = (id, rig, key, fov, o) => ({ id, rig, key, fov, len: 3500, min: HUNT.minShotMs, dof: () => DEEP, needs: () => [], side, push: 1, ...o }); // side：這個機位站在軸線哪一側；push：定住時慢慢推近的快慢（frameOf；0＝不推）
  const axis = (h, f) => unit(f[0] - h[0], f[1] - h[1]);
  function n4(h, f, high) { // A 主機：雙人主鏡（N4）；高位版（出事回主機、N2b 的機位）。對焦：全清楚｜#6 雙人鏡｜R1：兩者的關係讓觀眾自己看
    const d = axis(h, f), sep = flat(h, f), mid = [(h[0] + f[0]) / 2, (h[1] + f[1]) / 2, (h[2] + f[2]) / 2];
    const tall = aspect() < 1 && sep > 3, dist = high ? 15 : Math.max(14, sep * (tall ? 1.6 : 2.2)), height = high ? 13 : tall ? 4 + sep * 0.35 : 1.8;
    // 直式太窄：軸線橫放只裝得下 3 格以內，遠的目標把軸線斜放朝畫面深處（§5.1）
    const off = tall ? [-d[0] * 0.92 + d[1] * 0.39 * side, -d[1] * 0.92 - d[0] * 0.39 * side] : [d[1] * side, -d[0] * side];
    const eye = liftEye([mid[0] + off[0] * dist, mid[1] + off[1] * dist, mid[2] + height]);
    return mk(high ? 'N4-high' : 'N4', 'A', 'B4', 30, { len: high ? 4000 : 4200, view: () => { const a = pos('hero') ?? h, b = pos(foe) ?? f; return { eye, aim: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 + 1] }; }, needs: () => [pos('hero'), pos(foe)] });
  }
  function n1(h, f) { // B 人物機：貼肩（N1）。對焦：遠焦｜目標（約 5.8 格）｜糊近：主角的肩｜#7 越肩、R4：肩是框，要看的是他看到的
    if (cave()) return follow(h, f);
    const d = f ? axis(h, f) : facing(h), off = [-d[0] * 3.5 - d[1] * 1.7 * side, -d[1] * 3.5 + d[0] * 1.7 * side, 2.6], target = foe;
    return mk('N1', 'B', 'B1', 40, { view: () => { const a = pos('hero') ?? h, b = pos(target); return { eye: liftEye([a[0] + off[0], a[1] + off[1], a[2] + off[2]]), aim: b && flat(a, b) < 14 ? up(b, 0.8) : [a[0] + d[0] * 2, a[1] + d[1] * 2, a[2] + 0.8] }; },
      dof: () => (pos(target) ? { mode: 2, a: target, b: target, rack: 0, strength: 0.8, dir: 'far', range: 0.35 } : DEEP), needs: () => [pos(target)], edge: () => pos('hero') }); // 主角在畫面邊緣當前景（§5.2 N1）
  }
  // 洞穴的近身跟拍（取代越肩；使用者 12/16「洞穴內很常看不到主角」，改前量測 N1 出框佔 15～23%）：主角背後 4.2 格、高 3 格，注視點是主角往目標 1.5 格，
  // 主角必須在安全框內、看得見（needs）。對焦：全清楚｜主角是主體不是前景框，#7 不適用｜R1 預設。
  // 窄通道裡正後方常是牆：機位繞主角轉 0、±34°、±69° 依序試，取第一個驗得過的（注視點跟著轉，主角留在畫面中間；直式畫面左右只有 ±9.5°）；都不過回正後方那個（由排鏡照常驗退）。
  function follow(h, f) {
    const d = f ? axis(h, f) : facing(h); let first = null;
    for (const k of [0, 1, -1, 2, -2]) {
      const c = Math.cos(k * 0.6), s = Math.sin(k * 0.6), b = [d[0] * c - d[1] * s, d[0] * s + d[1] * c], off = [-b[0] * 4.2 - b[1] * 1.0 * side, -b[1] * 4.2 + b[0] * 1.0 * side, 3];
      const t = mk('N1', 'B', 'B1', 40, { view: () => { const a = pos('hero') ?? h; return { eye: liftEye([a[0] + off[0], a[1] + off[1], a[2] + off[2]]), aim: [a[0] + b[0] * 1.5, a[1] + b[1] * 1.5, a[2] + 1.0] }; }, needs: () => [pos('hero')] });
      first ??= t; if (!why(t, lastTick, false, true)) return t;
    }
    return first;
  }
  // 洞穴裡鏡頭被擋之後回近身跟拍（R2 第 2 點：遠景中途被擋就切回近身）；跟拍也排不進就照排。野外照排。
  // 被擋的那台記成 sour（6 秒別回去）；近身跟拍是另一個機位，不受同一台 B 機的 sour 限制——除非被擋的就是跟拍本身。
  const fallback = now => { const h = pos('hero'), t = cave() && h && take?.id !== 'N1' ? follow(h, pos(foe)) : null; if (!t || why(t, now, false, true)) return choose(now, true); t.glide = glidePlan(t, now); return t; };
  function n3(h, f) { // B 人物機：反打正面（N3）。對焦：遠焦｜主角（5.8 格）｜糊近：前景怪的背影｜#5 例外（主角前面有東西擋）、R4：怪是框，背景清楚
    const d = axis(h, f), eye = liftEye([f[0] + d[0] * 4.2 + d[1] * 1.3 * side, f[1] + d[1] * 4.2 - d[0] * 1.3 * side, f[2] + 0.8]);
    return mk('N3', 'B', 'B3', 40, { view: () => ({ eye, aim: up(pos('hero') ?? h, 1.4) }), dof: () => ({ mode: 2, a: 'hero', b: 'hero', rack: 0, strength: 0.9, dir: 'far', range: 0.25 }), needs: () => [pos('hero')] });
  }
  function n7(h, c, id) { // C 獵物機：旁觀（N7a→b→c 一顆長鏡頭，鏡頭不動）。對焦：近焦推焦一次｜前景的怪（3.5 格）→ 主角｜糊遠 → 全清楚｜
    // #9 居民在前景、R5 揭示（因果：牠抬頭，那邊出事了）：dir 整段 near，一次命中後才推（動機），800 ms，推過去就留著
    const d = unit(c[0] - h[0], c[1] - h[1]), eye = liftEye([c[0] + d[0] * 3.5 + d[1] * 1.0 * side, c[1] + d[1] * 3.5 - d[0] * 1.0 * side, c[2] + 1.4]);
    const look = () => { const a = pos('hero') ?? h, b = id === foe ? null : pos(foe); return b && flat(a, b) < 4 ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 + 1.2] : up(a, 1.2); }; // 看主角與牠正在打的那隻的中間
    let rackAt = null;
    const t = mk('N7', 'C', 'B7', 40, { len: 6000, c: id, view: () => ({ eye, aim: look() }),
      dof: now => { const born = t.at + (t.glide?.ms ?? 0); if (rackAt === null && now - born >= HUNT.subBeatMs && lastAct > born && now - lastAct <= 100) rackAt = now; const s = rackAt === null ? 0 : clamp((now - rackAt) / 800, 0, 1); return { mode: 2, a: id, b: 'hero', rack: s * s * (3 - 2 * s), strength: 0.9, dir: 'near', range: 0.22 }; },
      needs: () => [pos('hero')], edge: () => pos(id) }); // 前景的怪是框（R4）：在畫面內即可，不必在安全框裡。born：到位的時刻（滑的時候不推焦）
    return t;
  }
  function n6(h, f) { // D 獵物眼睛：POV（N6a 腳 → N6b 抬頭，俯仰由防暈上限每秒 24° 帶上去）。對焦：全清楚｜#8 貼臉廣角｜R1、R9（50° 廣角不開近焦）
    const d = axis(f, h), eye = [f[0], f[1], f[2] + 0.45], born = lastTick, id = foe;
    return mk('N6', 'D', 'B6', 50, { len: HUNT.povMs, min: HUNT.subBeatMs, pov: id, push: 0, damage: 0.35,
      view: now => { const a = pos('hero') ?? h; return { eye, aim: now - born < 1100 ? [f[0] + d[0] * 3, f[1] + d[1] * 3, f[2] + 0.45] : up(a, 1.5) }; }, needs: () => [up(pos('hero') ?? h, 0.3)] });
  }
  function n6c(h) { // F：POV 收尾拉遠（N6c）。對焦：全清楚｜#2 高俯｜R1：內容是「牠原來的位置空了」
    const d = facing(h), eye = liftEye([h[0] - d[0] * 12.4, h[1] - d[1] * 12.4, h[2] + 9]);
    return mk('N6c', 'F', 'B6', 30, { len: 2000, min: 1500, view: () => ({ eye, aim: up(pos('hero') ?? h, 0.8) }), needs: () => [pos('hero')] });
  }
  function n5(h, highShot, d = facing(h)) { // F 空拍組：土地（N5a 高遠 15°、N5b 地平線 30°）。對焦：全清楚｜#1 空拍、#4 地標遠景｜R1、R2、R9
    const s = [d[1] * side, -d[0] * side]; // d：從主角的哪一邊的對面看（預設順著他的面向；滑過去時順著鏡頭現在的方向＝一路拉遠）
    const eye = highShot ? liftEye([h[0] - d[0] * 68, h[1] - d[1] * 68, h[2] + 40]) : liftEye([h[0] + s[0] * 26, h[1] + s[1] * 26, h[2] + 2.4]);
    return mk(highShot ? 'N5a' : 'N5b', 'F', 'B5', highShot ? 15 : 30, { view: () => ({ eye, aim: up(pos('hero') ?? h, 1.2) }), needs: () => [pos('hero')] });
  }
  // 巡迴弧（N2a 貼地 0.45 格、N2b 吊臂 13 格）：繞主角水平轉 4.4 秒（貼地的規格寫 0.3 格；Legacy 的近裁面是 1 格，0.3 格高時畫面最底的地面被裁掉、露出一條天色——審查七之 7——所以抬到 0.45），每段接著上一段同方向。對焦：全清楚｜#2 高俯環繞、R10 移動中不准近焦
  // r2（審查擋合併 5）：圓心是主角本人（原本是主角與目標的中點——走向下一隻時中點在幾格外，主角出框，真地圖上 30 次都因此排不進去）；
  // 整段弧要掃過的機位先驗（path）；一段弧是一個完整的動作，最短 4 秒（換目標不打斷它）。from：這一段從哪個方位角起。
  function n2(h, low, from = arc) {
    const dist = low ? 7 : 12.3, height = low ? 0.45 : 13, born = lastTick, sweep = reduced() ? 0 : 20, th = now => { const e = (now - born) / 1000; return from + sweep * (e < t.lead ? (e * e) / (2 * t.lead) : t.lead / 2 + Math.min(4.4, e - t.lead)); }; // lead：滑進來要幾秒——那幾秒慢慢轉起來，到位時正好是全速，不停一下再轉
    const eyeAt = (c, a) => liftEye([c[0] + Math.sin(a * DEG) * dist, c[1] + Math.cos(a * DEG) * dist, c[2] + height]);
    const t = mk(low ? 'N2a' : 'N2b', low ? 'A' : 'F', 'B2', low ? 40 : 30, { len: 4400, min: 4000, th, push: 0, lead: 0, view: now => { const c = pos('hero') ?? h; return { eye: eyeAt(c, th(now)), aim: up(c, 0.9) }; },
      needs: () => [pos('hero')], path: () => [0.25, 0.5, 0.75, 1].map(s => eyeAt(pos('hero') ?? h, from + sweep * 4.4 * s)) });
    return t;
  }
  // 仰角環繞（N8，使用者 12/17「從玩家第三人稱角度、從地面向上 45 度…可以看到天空、人物、戰鬥」；洞穴與野外共用）：眼睛離地 0.8 格、主角側後 5 格，
  // 由主角背後一側起、繞主角緩起緩停轉 80°（5 秒，同 n2 的弧：圓心是主角、整段機位先驗；一段是一個完整的動作，最短就是 5 秒）；注視點偏向主角那邊（主角 6、怪 4），往上抬 UPSHOT.pitch。
  // 仰角從 45° 往下試到 25°，取整段（5 個時刻）主角與怪都在安全框內、看得見（含模型頂高 tops）、到兩者的視線不鑽地、不穿地物的最大角；都不行＝不排。
  // 只在交手後（struck）、不連續兩次、畫面上方看得到天（skyOpen：樹、房屋、岩壁擋住就不排）、不是建築室內；減少動態不轉。對焦：全清楚｜#3 低角仰拍、R10 移動中不准近焦。
  // 看得到天：從眼睛往畫面上方打 9 條線（仰角＋15／27／39°、左右 ±15°），20 格內沒碰到地形或地物頂（ground＋tops）的線要 ≥4 條（約上方 40%，使用者 12/17：天空佔上方 ≥40%）
  const skyOpen = (v, pitch) => { const a = Math.atan2(v.aim[0] - v.eye[0], v.aim[1] - v.eye[1]), need = UPSHOT.sky.open, all = UPSHOT.sky.up.length * UPSHOT.sky.side.length; let open = 0, shut = 0;
    for (const de of UPSHOT.sky.up) for (const ds of UPSHOT.sky.side) { const b = a + ds * DEG, k = Math.tan((pitch + de) * DEG); let hit = false;
      for (let d = 1; d <= UPSHOT.sky.reach && !hit; d++) { const x = v.eye[0] + Math.sin(b) * d, y = v.eye[1] + Math.cos(b) * d; hit = ground(x, y) + tops(Math.round(x), Math.round(y)) > v.eye[2] + k * d; }
      if (hit) shut++; else open++; if (open >= need || all - shut < need) return open >= need; } // 夠了或再也湊不夠就停
    return open >= need; };
  function n8(h, f) {
    if (!upshot() || indoor() || !struck) return null;
    const no = why => { counts.rejected[`N8:${why}`] = (counts.rejected[`N8:${why}`] ?? 0) + 1; return null; }; // 排不進的原因記在診斷（量測台列各圖主因）
    if (take?.id === 'N8') return no('again'); // 不連續兩次
    const d = axis(h, f), id = foe, born = lastTick, sweep = reduced() ? 0 : UPSHOT.sweep * side, from = Math.atan2(-d[0], -d[1]) / DEG - sweep / 2;
    const yawAt = s => from + sweep * s * s * (3 - 2 * s), eyeAt = (c, a, r) => { const x = c[0] + Math.sin(a * DEG) * r, y = c[1] + Math.cos(a * DEG) * r; return [x, y, ground(x, y) + UPSHOT.eye]; };
    const dug = (e, p) => { const n = Math.ceil(flat(e, p) * 2); for (let i = 1; i < n; i++) { const s = i / n, x = e[0] + (p[0] - e[0]) * s, y = e[1] + (p[1] - e[1]) * s, z = e[2] + (p[2] - e[2]) * s - ground(x, y); if (z < 0.1 || (flat([x, y], p) > 1 && tops(Math.round(x), Math.round(y)) > z)) return true; } return false; }; // 視線鑽地，或穿過地物（模型頂高 tops；目標腳邊 1 格內不算）
    let miss = '';
    for (const r of UPSHOT.dist) { // 5 格排不進（眼睛處不可站、出框、視線被擋）就試 6 格、再試 4 格
      for (let pitch = UPSHOT.pitch[0]; pitch >= UPSHOT.pitch[1]; pitch -= 2.5) {
        const view = now => { const c = pos('hero') ?? h, q = pos(id), m = q && flat(c, q) < 8 ? q : c, e = eyeAt(c, yawAt(clamp((now - born) / UPSHOT.ms, 0, 1)), r), g = [c[0] * 0.6 + m[0] * 0.4, c[1] * 0.6 + m[1] * 0.4], u = unit(g[0] - e[0], g[1] - e[1]), D = Math.max(1, flat(e, g));
          return { eye: e, aim: [e[0] + u[0] * D, e[1] + u[1] * D, e[2] + Math.tan(pitch * DEG) * D] }; };
        const t = mk('N8', 'A', 'B8', UPSHOT.fov, { len: UPSHOT.ms, min: UPSHOT.ms, push: 0, pitch, view, alive: () => pos(id) !== null, needs: () => [pos('hero'), pos(id)] }); // alive：滑到之前怪就倒了＝不必到位（沒有戰鬥可看），重排
        miss = [0, 0.25, 0.5, 0.75, 1].map(s => { const v = view(born + s * UPSHOT.ms); return why(t, born + s * UPSHOT.ms, false, true) || ([h, f].some(p => project(v, up(p, 0.8), aspect()).sy < HUNT.safe.down + 0.01) ? 'frame' : [h, f].some(p => dug(v.eye, up(p, 0.8))) ? 'dug' : ''); }).find(Boolean) ?? '';
        if (!miss && ![0, 0.5, 1].every(s => skyOpen(view(born + s * UPSHOT.ms), pitch))) miss = 'roof'; // 天空最貴（9 條線）：整段其他都過了才驗，取頭、中、尾
        if (!miss) return t;
        if (miss !== 'frame') break; // 只有出框跟仰角有關（天空被擋 roof 降仰角只會更擋），其他原因降仰角也沒用
      }
    }
    return no(miss); // 最低的 25° 也排不進（或遇到跟仰角無關的原因）：記那一次的原因（why() 的 stand 眼睛處不可站、frame 出安全框、sight 視線被擋；dug 視線鑽地或穿過地物）
  }
  let heading = [0, 1];
  const facing = h => { const f = pos(foe); return f && flat(h, f) > 0.3 ? axis(h, f) : heading; };

  // 分格的主格自己算鏡片（由格的大小反推）。定住的鏡頭（push）沿視線慢慢推近：視線已驗過沒東西擋，所以不會撞進牆或樹（使用者 12/22 滑軌感；減少動態不推）。
  function frameOf(t, now) {
    const v = { fov: t.fov, ...t.view(now) }; if (!t.push || reduced()) return v;
    const k = t.push * Math.min(RAIL.pushMax, (Math.max(0, now - (t.at ?? now)) / 1000) * RAIL.pushPerS); return { ...v, eye: liftEye(v.eye.map((x, i) => x + (v.aim[i] - x) * k)) };
  }
  // 先濾（§3.3 規則 5）：機位在可站的地方、該入框的都在安全框內、而且真的看得見。POV 例外：目標就是鏡頭，但主角必須在畫面裡（怪物視角不准空景）。
  // picking：排鏡的當下（多驗弧的整段路徑）。高位鏡（比主體高 6 格以上、從上往下看）：主體頭頂有樹冠就不排、視線兩旁 2 格內不准有樹（審查擋合併 4）。
  function why(t, now, picking = false, fresh = false) { // 驗不過的原因（空字串＝過）；記在診斷裡，實掛時看得出哪台為什麼排不進去。fresh：不看 sour（洞穴的近身跟拍是新機位）
    const v = frameOf(t, now), a = aspect(), low = e => e[2] - ground(e[0], e[1]) < 6;
    if (!fresh && now < (sour[t.rig] ?? 0)) return 'sour'; // 這台剛被地物擋過：先別回去
    if (!t.pov && low(v.eye) && !stand(v.eye)) return 'stand';
    for (const p of t.needs()) {
      if (!p) continue;
      const at = project(t.pov ? { ...v, aim: up(p, 1.2) } : v, up(p, 0.8), a), over = !t.pov && v.eye[2] - p[2] > 6;
      if (!(t.pov ? at.z > 0.5 : inSafe(at))) return 'frame';
      if (over && canopy(p)) return 'roof';
      if (!sees(v.eye, up(p, 0.8), over ? 2 : 0, over ? 10 : 8, over)) return 'sight';
      if (picking) for (const e of t.path?.() ?? []) { if (low(e) && !stand(e)) return 'stand'; if (!sees(e, up(p, 0.8), over ? 2 : 0, over ? 10 : 8, e[2] - p[2] > 6)) return 'sight'; }
    }
    const e = t.edge?.(); if (e) { const at = project(v, up(e, 0.4), a); if (Math.abs(at.sx) > 1.35 || Math.abs(at.sy) > 1.1) return 'edge'; } // 前景的精靈約一格寬：中心略出框時仍有一半在畫面邊緣
    return '';
  }
  const valid = (t, now) => Boolean(t) && why(t, now) === '';
  // 再排：離配額目標差最多的優先；同一條線已連播 2 鏡的不選；新目標的固定開場是寬 → 緊 → 反應（規則 6）。
  function choose(now, bridge = false) {
    const h = pos('hero'), f = pos(foe);
    if (!h) return null;
    if (emergency()) return n4(h, f ?? [h[0] + heading[0], h[1] + heading[1], h[2]], true);
    const list = [], c = bystander(h), cp = pos(c);
    if (f) {
      list.push(n4(h, f, false), n1(h, f), n3(h, f), cp ? n7(h, cp, c) : n7(h, f, foe), arcFrom(h, true, now), arcFrom(h, false, now), n5(h, false), n5(h, true));
      const spent = firstBlow.has(foe) ? now - firstBlow.get(foe) : 0;
      if (now - lastPov >= HUNT.povGapMs && flat(h, f) <= 6 && !reduced() && predict(foe) - spent >= HUNT.povMs) list.push(n6(h, f)); // 牠還活得過這一鏡才進牠的眼睛
      const low = n8(h, f); if (low) list.push(low); // 仰角環繞：排得進才進候選（upshot 關掉＝改前的序列）
    } else { list.push(n5(h, false), n5(h, true), arcFrom(h, false, now), n1(h, null)); if (cp) list.push(n7(h, cp, c)); }
    let ok = list.filter(t => { const r = why(t, now, true); if (r) counts.rejected[`${t.id}:${r}`] = (counts.rejected[`${t.id}:${r}`] ?? 0) + 1; return !r; });
    if (!ok.length) { // 都驗不過：升高成高位鏡（§3.2 A 的「驗不過時」）——兩側都試，挑驗得過的；都不過就挑主角至少在框內的那一側
      const lift = () => (f ? n4(h, f, true) : n5(h, true)), one = lift(); side = -side; const two = lift();
      ok = [[one, two].find(t => !why(t, now)) ?? [one, two].find(t => why(t, now) !== 'frame') ?? two];
    }
    const fresh = ok.filter(t => t.id !== take?.id), pool = fresh.length ? fresh : ok, via = t => { t.glide = glidePlan(t, now); return t; };
    const opener = f && opening < 2 ? pool.find(t => t.id === ['N4', 'N1'][opening]) : null; // 寬 → 緊：各 2.6 秒，後面還排得進反應鏡
    if (opener) { opener.len = 2600; return bridge ? via(opener) : opener; }
    const prey = f && opening === 2 ? pool.filter(t => LINE[t.rig] === 'prey') : []; // 反應：怪這一側的兩台（C、D）裡照配額挑
    const lines = prey.length ? prey : pool.filter(t => !(lineRun >= 2 && take && LINE[t.rig] === LINE[take.rig]));
    const score = t => (t.key === 'B8' ? skyShare() : QUOTA[t.key]) - share(t.key, now) + (now - (seenAt[t.key] ?? since) > STARVE[t.key] ? 1 : 0) - (t.key === 'B2' && t.id === lastArc ? 0.01 : 0); // 低的與高的弧輪流。第 2 包：弧的圓心是主角（r2），換目標不打斷它，不再因預估擊殺 <6 秒扣分（貼地弧 205 秒只出現 2 次的主因）
    const rows = (lines.length ? lines : pool).sort((a, b) => score(b) - score(a));
    if (!bridge) return rows[0];
    // 怪物的眼睛只能切進去；太久沒播的（STARVE；離上一刀 60 秒以上）與欠太多的仰角環繞也可以切進去（must：滑不過去也不留在原鏡）
    if (rows[0].pov || (score(rows[0]) > 1 && now - cutAt >= HUNT.starveCutMs) || (rows[0].key === 'B8' && score(rows[0]) > (cave() ? 0.03 : 0.05))) { rows[0].must = true; return via(rows[0]); }
    // 先找滑得過去的（使用者 12/22）：照分數排，另外加上「站另一側、別隻旁觀的怪、順著鏡頭現在的方向」的同一批鏡型；已經播夠的鏡型（分數 ≤ 0）不拿來當便橋，不然好滑的遠景會越播越多；都滑不過去才回分數最高的那個（硬切）。
    // 只建還欠的鏡型、一次最多試 GLIDE_TRIES 條路（手機上找路不准變成卡頓；半秒後會再找）。
    const more = [], keep = side, owe = key => badSince !== null || score({ key }) > 0, add = (key, make) => { if (!owe(key)) return; const t = make(); if (t && t.id !== take?.id && !(lineRun >= 2 && take && LINE[t.rig] === LINE[take.rig])) more.push(t); };
    const away = last ? unit(h[0] - last.eye[0], h[1] - last.eye[1]) : [0, 1], near8 = mobs().filter(m => { const d = flat(h, m.position); return m.id !== foe && !attackers.has(m.id) && d >= 4 && d <= 10; }).slice(0, 4);
    for (const flip of [1, -1]) { side = keep * flip;
      if (flip < 0 && f) for (const [key, make] of [['B4', n4], ['B1', n1], ['B3', n3], ['B8', n8]]) add(key, () => make(h, f));
      if (flip < 0 && f) add('B7', () => n7(h, f, foe));
      for (const m of near8) add('B7', () => n7(h, [...m.position], m.id));
      add('B5', () => n5(h, false, away)); add('B5', () => n5(h, false, [away[1] * side, -away[0] * side])); }
    side = keep;
    add('B5', () => n5(h, true, away)); for (const low of [true, false]) add('B2', () => n2(h, low, bearing({ eye: h, aim: last?.eye ?? h })[0]));
    let tries = 0;
    for (const t of [...rows, ...more].sort((x, y) => score(y) - score(x))) { if (tries >= GLIDE_TRIES) break; if (owe(t.key) && t.id !== lastArc && (rows.includes(t) || !why(t, now, true))) { tries++; if (via(t).glide) return t; } }
    return rows[0];
  }
  // 從現在寫出去的畫面一路滑到 t（繞著主角，glideView）：時間由路自己決定——每一段都不超過轉向上限與地面流速（flowCap、近物）所需的最短時間，RAIL.minMs～maxMs 之外不滑；路上不進牆、不穿地、不穿地物，
  // 主角與目標看得見、都在安全框裡（兩頭本來就在框外的——越肩鏡的主角是前景——不比兩頭差）。排不出來回 null＝硬切。lift：平著過不去就中途升高越過去。
  const GLIDE_N = 14, GLIDE_TRIES = 8;
  function glidePlan(t, now) {
    if (!last || reduced() || t.pov || t.id === 'K' || take?.pov) return null;
    const a = last, h = pos('hero'), f = pos(foe), asp = aspect(), who = [h, f && flat(h, f) <= 8 ? f : null].filter(Boolean).map(p => up(p, 0.8));
    const no = k => { counts.glideNo[k] = (counts.glideNo[k] ?? 0) + 1; return null; }; let miss = 'far';
    const most = Math.min(RAIL.maxMs, t.alive ? predict(foe) - (now - (firstBlow.get(foe) ?? now)) : Infinity); // 仰角環繞要拍的是交手：滑到之前怪就倒了的不滑
    const at0 = project(a, who[0], asp); if (Math.abs(at0.sx) > 1.5 || Math.abs(at0.sy) > 1) return no('lost'); // 主角已經離畫面很遠：滑著找他太慢，直接切
    // 這條路最快幾毫秒走得完。貼地時流速上限小到幾乎不能動：一般至少給每秒 3 格；弧自己就繞 2.4～4.3 格，給 5。
    const needMs = path => { let s = 0; for (let i = 1; i < path.length; i++) { const p = path[i - 1], v = path[i], m = v.eye.map((x, k) => x - p.eye[k]), [y0, p0] = bearing(p), [y1, p1] = bearing(v), high = v.eye[2] - ground(v.eye[0], v.eye[1]);
      s = Math.max(s, Math.abs(turnTo(y0, y1)) / RAIL.turn, Math.abs(p1 - p0) / RAIL.turn, Math.hypot(...m) / Math.min(Math.max(t.th ? 5 : 3, flowCap(high, v, m)), high < 12 ? near(v.eye, 5) : Infinity)); } return s * GLIDE_N * 1000; };
    for (const lift of [0, 5]) {
      let ms = RAIL.minMs, path = null; const still = t.th ? null : frameOf(t, now);
      for (let k = 0; k < 4 && !path; k++) { // 弧在滑的時候也在轉，路跟著時間變：最多重算三次
        if (t.th) t.lead = ms / 1000;
        const list = Array.from({ length: GLIDE_N + 1 }, (_, i) => glideView(a, still ?? frameOf(t, now + ms * (i / GLIDE_N)), glideEase(i / GLIDE_N), h, h, lift)), need = needMs(list);
        if (Math.max(ms, need) > most) break;
        if (need <= ms || !t.th) { path = list; ms = Math.max(ms, need); } else ms = need * 1.05;
      }
      if (!path) continue;
      const box = who.map(p => [path[0], path[GLIDE_N]].map(v => project(v, p, asp)));
      const bad = path.slice(1).some(v => { const high = v.eye[2] - ground(v.eye[0], v.eye[1]);
        if (high < 0.2 || (high < 6 && !stand(v.eye)) || tops(Math.round(v.eye[0]), Math.round(v.eye[1])) > high) { miss = 'wall'; return true; }
        return who.some((p, k) => { const at = project(v, p, asp), x = Math.max(HUNT.safe.x, ...box[k].map(b => Math.abs(b.sx))), top = Math.max(HUNT.safe.up, ...box[k].map(b => b.sy)), low = Math.min(HUNT.safe.down, ...box[k].map(b => b.sy));
          if (Math.abs(at.sx) > x + 0.02 || at.sy > top + 0.02 || at.sy < low - 0.02) { miss = 'frame'; return true; }
          if (!sees(v.eye, p, 0, 8, true)) { miss = 'sight'; return true; } return false; }); });
      if (bad || (t.th && [0.25, 0.5, 0.75, 1].some(k => why(t, now + ms + k * 4400, false, true)))) continue;
      return { ms, lift, a, h, dof: optic.dof };
    }
    if (t.th) t.lead = 0;
    return no(miss);
  }
  // 巡迴弧從哪裡起：接著上一段的方位；那一段弧被擋就往前跳 90° 再試（旋向不變）。
  const arcFrom = (h, low, now) => { const list = [0, 90, 180, 270].map(a => n2(h, low, arc + a)); return list.find(t => !why(t, now, true)) ?? list[0]; };
  // POV 之後的拉遠（N6c）：是高位鏡，主角在樹下就改照排（怪物視角的收尾不准是整格樹冠）。
  const afterPov = (h, now) => { const t = n6c(h); return valid(t, now) ? t : choose(now); };
  function unhide() { if (hidden !== null) { hide(hidden, false); hidden = null; } }
  // ---- 漫畫分格（第 2 包；DESIGN-B §5.6、odin-hunt-comic.mjs）。進：交手 2 秒、預估還要打 ≥2 秒、隔上一段 30 秒、佔 120 秒 ≤15%、不在 POV／出事（離場中不會走到這裡：frame() 只在沒有離場時問）。
  const comicShare = now => comicLog.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, now) - Math.max(a, now - COMIC.windowMs)), 0) / COMIC.windowMs;
  function comicDue(now) {
    if (comic || foe === null || !struck || take?.pov || emergency() || panels() < 2 || !firstBlow.has(foe) || now - comicEnd < COMIC.gapMs) return false;
    const spent = now - firstBlow.get(foe), left = predict(foe) - spent;
    return spent >= COMIC.fightMs && left >= COMIC.minLeftMs && comicShare(now) + Math.min(COMIC.maxMs, left) / COMIC.windowMs <= COMIC.share && cutsIn10(now) < HUNT.cutsPer10s && quiet(now) && Boolean(take) && now - takeAt >= take.min;
  }
  function startComic(now) {
    const h = pos('hero'), next = bystander(h), land = aspect() > 1.2;
    const others = mobs().filter(m => m.id !== foe && m.id !== next && flat(h, m.position) <= 12).sort((a, b) => flat(h, a.position) - flat(h, b.position)).slice(0, 2);
    const ids = { foe, next, by1: others[0]?.id ?? null, by2: others[1]?.id ?? null }, cast = () => ({ hero: pos('hero'), foe: pos(ids.foe), next: pos(ids.next), by1: pos(ids.by1), by2: pos(ids.by2) });
    const c0 = cast(), seen = {};
    // 這一格排得出來：錨點都在、機位不在不可走格上、要看的主體都看得見（入框＝真的看得見）。主格另外要主角在格裡（同 why 的安全框）。
    const can = role => seen[role] ??= (() => { const v = roleView(role, c0, side), ok = Boolean(v) && walkable(Math.round(v.eye[0]), Math.round(v.eye[1])) && ROLES[role].subj.every(k => c0[k] && sees(v.eye, up(c0[k], 0.5)));
      if (!ok) counts.rejected[`comic:${role}`] = (counts.rejected[`comic:${role}`] ?? 0) + 1; return ok; })();
    const n = Math.min(panels(), 2 + (next !== null ? 1 : 0) + others.length), left = predict(foe) - (now - firstBlow.get(foe));
    counts.comicAsk.push(`${n}:${Math.round(left)}`); if (counts.comicAsk.length > 12) counts.comicAsk.shift();
    const seq = createComic({ now, left, n, land, reduced: reduced(), can });
    if (!seq) return false;
    comic = { seq, cast, land, role: null, from: now, out: seq.frame(now), held: [], heldRole: [] }; comics++;
    let shot = comic.out, held = null; // 序列結束後（合回一格）主畫面留在最後的機位；目標死了（錨點沒了）就停在最後一個畫面
    const main = () => { if (comic) shot = comic.out; const p = shot.panels[0], [x0, y0, x1, y1] = bbox(p.poly), v = roleView(p.role, cast(), side) ?? held; held = v;
      return { eye: liftEye([...v.eye]), aim: [...v.aim], fov: lensOf(v, p, ((x1 - x0) / Math.max(0.01, y1 - y0)) * aspect()) }; };
    // 主格的對焦照它原本的鏡型（FOCUS-RULES #11）：雙人鏡＝全清楚（#6、R1）；越過獵物看主角正面（front）＝遠焦、焦點主角、糊近的獵物背影（#5 例外、R4，同 N3）。
    start(mk('K', 'A', 'B4', 30, { len: COMIC.maxMs + 3000, min: HUNT.subBeatMs, push: 0.25, view: main,
      dof: () => (comic?.out.panels[0].role === 'front' ? { mode: 2, a: 'hero', b: 'hero', rack: 0, strength: 0.9, dir: 'far', range: 0.25 } : DEEP) }), now);
    return true;
  }
  // 每一幀的分格：小格的鏡頭與鏡片（主格就是主畫面）。換拍時主格換了機位＝格內的一次切（不佔配額，防暈從新機位重算）。
  // 小格的錨點沒了（獵物剛死、合一中）：那格留在最後的機位（held）。
  // 一段收掉（合一收完，或被別的鏡頭打斷）都記帳：30 秒間隔與 120 秒 15% 從這裡算。
  function closeComic(now) { comicLog.push([comic.from, now]); while (comicLog.length > 8) comicLog.shift(); comicEnd = now; comic = null; }
  function comicFrame(now) {
    const out = comic.seq.frame(now), role = out.panels[0].role;
    if (comic.role !== null && role !== comic.role) last = null;
    comic.role = role; comic.out = out;
    if (out.done) { closeComic(now); return null; }
    const c = comic.cast(), a = aspect();
    return { id: out.id, beat: out.beat, land: comic.land, panels: out.panels.map((p, i) => { if (!i) return { role: p.role, poly: p.poly, place: p.place, focus: comic?.out.panels[0].role === 'front' ? 'far' : 'deep' };
      const v = (comic.held[i] = roleView(p.role, c, side) ?? (comic.heldRole[i] === p.role ? comic.held[i] : null)), [x0, y0, x1, y1] = bbox(p.poly); comic.heldRole[i] = p.role; return { role: p.role, poly: p.poly, place: p.place, focus: 'deep', view: v && { eye: liftLow([...v.eye]), aim: v.aim, fov: lensOf(v, p, ((x1 - x0) / Math.max(0.01, y1 - y0)) * a) } }; }) };
  }
  // 景深跟著滑軌走（FOCUS-RULES R10：移動中不准近焦）：起步 0.4 秒把上一鏡的淡掉、路上全清楚、到位後 0.8 秒帶進來；硬切的照舊一開鏡就有。
  const sliding = now => Boolean(take?.glide) && (!take.landed || now - takeAt < take.glide.ms + (take.dof(now).mode ? RAIL.settleMs : 0));
  function focus(now) {
    const go = take.glide, d = take.dof(now); if (!go) return d;
    const soft = (x, k) => (x.mode && k > 0 ? { ...x, strength: x.strength * Math.min(1, k) } : DEEP), age = now - takeAt;
    return age < go.ms ? soft(go.dof, 1 - age / 400) : soft(d, (age - go.ms) / RAIL.settleMs);
  }
  // 播一個鏡頭。world：世界自己的切（瞬移、換圖、出事回主機、手指放開），不佔配額；silent：不切（落點＝下一章第一鏡）。
  function start(t, now, world = false, silent = false) {
    if (!t) return;
    unhide();
    if (take) lineRun = LINE[t.rig] === LINE[take.rig] ? lineRun + 1 : 1;
    if (t.id !== 'K' && comic) closeComic(now); // 別的鏡頭接手（出事回主機；手指放開、換圖、開關之後 take 是空的，第一幀就從這裡重排）＝分格立刻收掉
    if (world || silent) t.glide = null; else if (t.glide) { counts.glides++; }
    take = t; takeAt = t.at = now; side = t.side; wantCut = rush = false; badSince = lostSince = null; nextTry = 0;
    if (foe !== null && opening < 3) opening++;
    if (t.pov) { hidden = t.pov; hide(hidden, true); lastPov = now; }
    if (t.key === 'B2') lastArc = t.id;
    if (t.id === 'N8') { counts.pitches.push(t.pitch); if (counts.pitches.length > 8) counts.pitches.shift(); }
    counts.shots[t.id] = (counts.shots[t.id] ?? 0) + 1; counts.rigs[t.rig] = (counts.rigs[t.rig] ?? 0) + 1;
    if (!silent && !t.glide) cut(now, world);
  }
  function cut(now, world) { if (world) counts.forced++; else cuts.push(now); counts.cuts++; cutAt = now; last = null; }

  // ---- 第七章「離場」（§4.6）：一條航線；甲一機一鏡到底、乙三機接力，輪流。子母畫面留住主角戰況（§5.4）。
  function departDue(now) { // 高遠鏡（N5a：68 格外、40 格高）不起飛：從那裡繞進去畫面會露出地圖外，等下一隻
    return !dep && !take?.pov && take?.id !== 'N5a' && !emergency() && !indoor() && !reduced() && pip() && shown && now - lastDepart >= HUNT.departGapMs && share('X', now) + (departures % 2 ? 20000 : 40000) / HUNT.windowMs <= QUOTA.X + 0.05 // 飛完這一段也不超過上限 35%（§7.1）
      && wings.filter(t => t > now - HUNT.wingWindowMs).length < HUNT.wingBurst;
  }
  function depart(now) {
    const h = pos('hero');
    const plan = (cave() ? planOverlook : planDeparture)({ world: { size: size(), ground, walkable, tops }, hero: h, from: shown.main, n: departures, aspect: aspect(), avoid: ringAt });
    if (!plan) { lastDepart = now; counts.departSkip++; return; }
    unhide();
    dep = { plan, clip: 0, u: 0, from: now, hero0: h, delta: [0, 0, 0], pip: false, bigAt: null, nearMs: 0, turnMs: 0, coolMs: 0, anchor: [...h], cam: null, camAt: 0, camK: -1, badMs: 0, fade: 0, pace: 0.3, ease: 1 };
    take = null; ringAt = plan.ring ?? null; departures++; counts.variants.push(plan.variant); if (counts.variants.length > 8) counts.variants.shift();
  }
  function endDepart(now, how) { // how：'land' 落點（不切）｜'abort' 世界的切（出事回主機）
    const d = dep; dep = null; lastDepart = now;
    if (d.pip) counts.pipOff++;
    if (how === 'land') { const v = shown.main, h = pos('hero'), off = [v.eye[0] - h[0], v.eye[1] - h[1], v.eye[2] - h[2]], aim = [v.aim[0] - h[0], v.aim[1] - h[1], v.aim[2] - h[2]];
      start(mk('N5b', 'F', 'B5', v.fov, { len: HUNT.minShotMs, view: () => { const p = pos('hero') ?? h; return { eye: [p[0] + off[0], p[1] + off[1], p[2] + off[2]], aim: [p[0] + aim[0], p[1] + aim[1], p[2] + aim[2]] }; } }), now, false, true); return; }
    start(choose(now), now, how === 'abort');
  }
  // 子畫面的來源：A 主機的近版（距主角 10.5 格、高 1.7 格、40°，§5.4）。對焦：全清楚｜#12 子母畫面｜R11
  // r2（審查擋合併 2、4）：這台機是架好的（dep.cam＝相對主角的機位），不跟著目標或面向每幀重算——換目標時不瞬移、放大時構圖不變；
  // 跟主角用限速的錨點（dep.anchor，每秒最多 9 格）。架機時八個方位挑一個站得住、看得見主角的（視線兩旁一格內沒有樹）；被擋 0.5 秒就換到別的方位。
  // 第 2 包：注視點往主角實際位置偏（最多 2.5 格）——錨點限速落後時，走動中的主角不貼到畫面邊（對調時只在框內 91% 的那一段）；瞬到的主角不會把畫面甩過去。
  const pipView = () => { const a = dep.anchor, c = dep.cam, h = pos('hero') ?? a, g = [h[0] - a[0], h[1] - a[1]], l = Math.hypot(...g), k = l > 2.5 ? 2.5 / l : 1;
    return { eye: liftLow([a[0] + c[0], a[1] + c[1], a[2] + c[2]]), aim: [a[0] + g[0] * k, a[1] + g[1] * k, a[2] + 1.2], fov: 40 }; };
  const pipBig = now => { if (!dep || dep.bigAt === null) return 0; const t = now - dep.bigAt, e = clamp(Math.min(t / HUNT.bigInMs, (HUNT.bigMs - t) / HUNT.bigOutMs), 0, 1); return e * e * (3 - 2 * e); };
  function pipPlace(d, now) {
    const a = d.anchor, bx = heading[1] * side, by = -heading[0] * side; let pick = null;
    for (const k of [0, 4, 1, 7, 2, 6, 3, 5]) {
      if (k === d.camK) continue;
      const c = Math.cos(k * 45 * DEG), s = Math.sin(k * 45 * DEG), off = [(bx * c - by * s) * 10.5, (bx * s + by * c) * 10.5, 1.7], eye = liftEye([a[0] + off[0], a[1] + off[1], a[2] + off[2]]);
      pick ??= [off, k];
      if (stand(eye) && sees(eye, up(a, 0.8), 1)) { pick = [off, k]; break; }
    }
    [d.cam, d.camK] = pick; d.camAt = now; d.badMs = 0;
  }
  // 主角在這個畫面裡多大、在不在框內、看不看得見。
  function heroIn(view) { const h = pos('hero'), at = project(view, up(h, 0.8), aspect()); return { size: at.size, clear: Math.abs(at.sx) < 0.85 && Math.abs(at.sy) < 0.8 && sees(view.eye, up(h, 0.8)) }; }
  function departFrame(now, dt) {
    const d = dep, clip = d.plan.clips[d.clip], tr = d.plan.tracks[clip.track], h = pos('hero'), s = dt / 1000;
    // 跟主角：每秒最多 9 格，而且緩起緩停（時間常數 0.25 秒）——他走走停停時，跟著他的鏡頭不跟著一頓一頓。
    const chase = gap => clamp(gap * (1 - Math.exp(-s / 0.25)), -HUNT.lookCps * s, HUNT.lookCps * s);
    for (let i = 0; i < 3; i++) { d.delta[i] += chase(h[i] - d.hero0[i] - d.delta[i]); d.anchor[i] += chase(h[i] - d.anchor[i]); }
    const spot = (t, u) => { const v = t(u); return { ...v, eye: v.eye.map((x, i) => x + d.delta[i] * v.follow), aim: v.aim.map((x, i) => x + d.delta[i] * v.fa) }; }; // 位置與注視點各自跟主角（看著他的鏡頭 fa＝1）
    const at = u => spot(tr, u);
    const now0 = at(d.u), next = at(d.u + s), height = now0.eye[2] - ground(now0.eye[0], now0.eye[1]);
    d.ease = clamp(d.ease + (d.coolMs > 0 ? -s : s) * 0.8, 0.75, 1); // 冷卻段：慢慢降到七成五、再慢慢回來（不是一幀掉四分之一的速度）
    let k = pace(now0, next, s, height, 0.97 * d.ease, 0.92 * d.ease, near(now0.eye));
    if (now0.seg === 'X1') { const far = v => Math.hypot(v.eye[0] - h[0], v.eye[1] - h[1], v.eye[2] - h[2] - 0.8), a = far(now0) + 1e-6, b = far(next); if (b > a) k = Math.min(k, (FLIGHT.x1GrowPerS * 0.88 * s * a) / (b - a)); } // 到主角的距離（含高度）每秒最多 +35%
    k = d.pace = Math.min(k, d.pace + s * 1.5); // 放慢立刻放慢，加快慢慢加（滑軌車推起來要一兩秒）
    const view = at(d.u += s * k), was = d.was ?? last ?? view, now1 = last ?? view, m = now1.eye.map((x, i) => x - was.eye[i]), moved = Math.hypot(...m) / Math.max(s, 1e-6); // 上一幀實際走了多少（量寫出去的畫面，滑軌會補一點）
    const b0 = bearing(was), b1 = bearing(now1), turned = Math.max(Math.abs(turnTo(b0[0], b1[0])), Math.abs(b1[1] - b0[1])) / Math.max(s, 1e-6); d.was = last;
    // 貼限（≥ 上限八成）一次最長 4 秒，之後降到八成以下一段（§7.5 R5）；r2：轉向貼著每秒 24° 也一樣（審查第六節）
    if (moved >= flowCap(was.eye[2] - ground(was.eye[0], was.eye[1]), was, m) * FLIGHT.nearCap) d.nearMs += dt; else d.nearMs = 0;
    if (turned >= HUNT.turnDps * FLIGHT.nearCap) d.turnMs += dt; else d.turnMs = 0;
    if (d.nearMs >= FLIGHT.nearCapMs - 800 || d.turnMs >= FLIGHT.nearCapMs - 800) { d.coolMs = 1000; d.nearMs = 0; d.turnMs = 0; } else d.coolMs = Math.max(0, d.coolMs - dt);
    let switched = false;
    const ended = d.u >= tr.end - 1e-3, lastClip = d.clip === d.plan.clips.length - 1, mid = tr.keys[Math.min(tr.keys.length - 1, clip.track === 'F' ? tr.keys.length - 2 : clip.track === 'H' ? 4 : 6)].t;
    const cue = lastClip ? ended : d.u >= mid || (clip.track === 'F' && heroIn(view).size < HUNT.pipOpen);
    const behind = last && d.u < tr.end + 4 && Math.hypot(...view.eye.map((x, i) => x - last.eye[i])) > 4; // 落點還差 4 格以上（一路貼著樹、滑軌被近物上限拖住）：最多再等 4 秒讓它飛到，不在半路就算降落
    if (cue && lastClip && !behind) { endDepart(now, 'land'); return null; }
    const free = cutsIn10(now) < HUNT.cutsPer10s && quiet(now);
    if (cue && !lastClip && free) { d.clip++; d.was = null; d.u = d.plan.clips[d.clip].from; cut(now, false); switched = true; } // 換機：事件觸發；配額滿了就留在原機繼續飛（軌有餘裕）
    // 高空（比主角高 12 格以上）的每一幀：畫面四角不出圖（地圖最外圈內縮 20 格，這裡用排航線時的 30 格，多的留給滑軌的前後，所以起飛時高 5 格就開始壓、下降時留到 11 格；外面是城牆與黑底）——排航線時關鍵點已經壓過，這裡管關鍵點之間與主角走遠之後。
    const [mw, mh] = size(), inMap = (x, y) => x >= FLIGHT.fit && y >= FLIGHT.fit && x <= mw - FLIGHT.fit && y <= mh - FLIGHT.fit;
    const fit = v => { if (v.eye[2] - h[2] < (v.seg === 'X1' ? 9 : 11)) return v; const [yaw, dip] = bearing(v); return { ...v, aim: fitAim(v.eye, yaw, dip, v.fov + 6, aspect(), inMap, h[2], 0.5, cave() ? null : (x, y) => x >= 0 && y >= 0 && x <= mw && y <= mh) }; };
    const main = fit(switched ? spot(d.plan.tracks[d.plan.clips[d.clip].track], d.u) : view);
    // 子畫面的開關（§5.4 R5 三條）：開＝主角小於畫面 5% 或出框；關＝主角 ≥ 6.5%、在框內、看得見，而且之後 6 秒都如此（航線是排好的，導播先看後面）。
    const see = heroIn(switched || !last ? main : last), tr2 = d.plan.tracks[d.plan.clips[d.clip].track];
    const ahead = u => heroIn(spot(tr2, u));
    const good = x => x.size >= HUNT.pipClose && x.clear, home = main.seg === 'X8' || main.seg === 'LAND', stays = (home || main.seg === 'X3') && good(see) && [2, 4, HUNT.pipAheadS].every(a => good(ahead(d.u + a)));
    // 使用者 12/22「出現久一點，直到鏡頭回到角色近處」：主角在主畫面裡小或看不見就一直留著（停手、走路也留），只有飛回來的那一段（X8、落點；洞穴是下降 X3）夠大、看得見、之後也都是（stays）才收；開關是淡入淡出，不是主畫面的切，不佔配額。
    const wantPip = d.pip ? !stays : see.size < HUNT.pipOpen || (!see.clear && !home);
    if (wantPip !== d.pip) { d.pip = wantPip; counts[wantPip ? 'pipOn' : 'pipOff']++; if (wantPip && !d.fade) { d.camK = -1; pipPlace(d, now); } }
    d.fade = clamp(d.fade + (d.pip ? dt : -dt) / HUNT.pipFadeMs, 0, 1);
    if (d.pip) { // 子畫面那台也要看得見主角：被擋 0.5 秒、而且這個機位已經播了 2 秒，就換方位（子畫面裡的一次切，不佔主畫面配額）
      d.badMs = sees(pipView().eye, up(h, 0.8), 1) ? 0 : d.badMs + dt;
      if (d.badMs >= 500 && now - d.camAt >= HUNT.minShotMs) { pipPlace(d, now); counts.pipMoves++; }
    }
    const rig = clip.track === 'E' || main.seg === 'X4' ? 'E' : 'F'; // 第二攝製組（E）：降到怪的高度看別處的那一段；其餘是空拍組（F）
    d.seg = main.seg;
    if (rig !== d.rig) { d.rig = rig; counts.rigs[rig] = (counts.rigs[rig] ?? 0) + 1; }
    return { main, seg: main.seg, cap: d.ease }; // cap：速度上限的幾成（冷卻段連追趕都壓在八成以下）
  }

  // ---- 防暈（§7.5）＋電影滑軌（g211-hunt-rail）：寫出去的每一幀都過 createRail——兩次切之間位置、朝向、鏡片的速度連續，畫面轉向與俯仰每秒 ≤ 24°；
  // 離場另加速度上限（flowCap：地面流速同「往下看時 離地高度 ×1.2」，最高 24）× speedCap 成。last 是 null＝剛切過，從新機位重新起算。
  function settle(view, dt, speedCap, keep) {
    if (!last) rail.reset();
    const was = last, close = was && speedCap !== null ? near(was.eye) : Infinity, floor = was ? ground(was.eye[0], was.eye[1]) : 0;
    const v = rail.step(view, dt, { aspect: aspect(), keep, lens: !comic, turn: speedCap ?? 1, slow: speedCap === null ? RAIL.slow : RAIL.turn, cap: was && speedCap !== null ? (eye, move) => speedCap * Math.min(flowCap(Math.min(was.eye[2] - floor, eye[2] - ground(eye[0], eye[1])), was, move), close) : null });
    const [y0, p0] = bearing(view), [y1, p1] = bearing(v); off = Math.max(Math.abs(turnTo(y0, y1)), Math.abs(p1 - p0));
    const up = speedCap === null ? liftEye([...v.eye])[2] - v.eye[2] : 0; // 滑過地面的起伏時不鑽地：整個畫面一起抬（離場的航線自己有高度與速度上限）
    return (last = up > 0 ? { ...v, eye: [v.eye[0], v.eye[1], v.eye[2] + up], aim: [v.aim[0], v.aim[1], v.aim[2] + up] } : v);
  }
  function note(key, now) { const row = ledger.at(-1); if (row && row.key === key && now - row.to < 200) row.to = now; else ledger.push({ key, from: lastTick, to: now }); while (ledger.length && ledger[0].to < now - HUNT.windowMs) ledger.shift(); seenAt[key] = now; }
  function setFoe(id, now, blow) {
    if (id === foe) { if (blow && !struck) { struck = true; if (take?.c === id || (take && LINE[take.rig] === 'land') ) wantCut = true; if (upshot() && share('B8', now) < skyShare()) wantCut = true; } return; } // 第一下：旁觀鏡的主角被打到、土地鏡遇到出手、還欠仰角環繞（交手後才排得進），都是換鏡點
    // 固定開場（規則 6）只給平靜後的第一隻；連著打的跨怪接續、照配額排（§4.4）。每隻都重來的話，配額每 10 秒 3 切，10 秒一隻時每隻怪都是同樣三鏡。
    if (now - lastHit > HUNT.fightQuietMs) opening = 0;
    foe = id; struck = blow;
    const h = pos('hero'), f = pos(id);
    if (h && f && flat(h, f) > 0.3) heading = axis(h, f);
    if (take?.c !== id) wantCut = true; // 旁觀鏡的主角成了目標：鏡頭留著，看他走過來（N7c）
  }

  return {
    set(value, tick = Date.now()) {
      if (Boolean(value) === on) return;
      on = Boolean(value);
      unhide(); dep = null; take = null; shown = null; last = null;
      if (!on) return;
      lastTick = since = tick; holdUntil = 0; for (const k of Object.keys(seenAt)) delete seenAt[k]; foe = null; struck = false; dead = false; attackers = new Map(); wantCut = false; opening = 3; lineRun = 0; safeUntil = 0; wasSafe = false;
      lastDepart = tick - HUNT.departGapMs + 12000; // 開沉浸後先看 12 秒的戰鬥，才可能第一次離場
    },
    on: () => on,
    // 進圖／同圖瞬移（舞台 onLoad 之後）：世界自己的切，從第一章開始。
    map(tick = Date.now(), teleport = false) {
      if (teleport) { wings.push(tick); while (wings.length > 8) wings.shift(); } else { firstBlow.clear(); ttk.clear(); wings = []; }
      if (!on) return;
      unhide(); dep = null; foe = null; struck = false; dead = false; attackers = new Map(); take = null; last = null; opening = 3;
    },
    // 分格保護（R3）：舞台量到分格中嚴重卡住時呼叫，走跟遮擋、逾時同一個合格收尾（合回單格）。
    fold(tick = Date.now()) { comic?.seq.end(tick); },
    hold(tick = Date.now()) { if (on) { holdUntil = tick + HUNT.holdMs; if (dep) { dep = null; lastDepart = tick; } unhide(); take = null; } },
    // 一則視野事件（只讀 id、種類、格子）。
    event(event, tick = Date.now()) {
      const self = selfId(), blow = (event.e === 'act' && !(event.ty >= PICKUP && event.ty <= STAND)) || event.e === 'skl';
      const mine = blow && event.s === self && event.t && event.t !== self ? event.t : event.e === 'cast' && event.s === self && event.t && event.t !== self ? event.t : null;
      if (mine !== null && !firstBlow.has(mine)) { firstBlow.set(mine, tick); if (firstBlow.size > 64) firstBlow.delete(firstBlow.keys().next().value); }
      if (event.e === 'out' && event.why === DEAD && firstBlow.has(event.id)) { // 學這種怪打多久（同種最近 10 次，§4.4）
        const cls = entity(event.id)?.job ?? 0, list = ttk.get(cls) ?? []; list.push(tick - firstBlow.get(event.id)); while (list.length > 10) list.shift(); ttk.set(cls, list); if (ttk.size > 32) ttk.delete(ttk.keys().next().value); firstBlow.delete(event.id);
      }
      if (!on) return;
      if (event.e === 'out') {
        attackers.delete(event.id);
        if (event.id === self) { if (event.why === DEAD) dead = true; return; }
        if (hidden === event.id) unhide();
        if (take?.c === event.id && event.id !== foe) wantCut = true;
        if (event.id !== foe) return;
        foe = null; struck = false;
        if (event.why !== DEAD) { wantCut = true; return; }
        killAt = tick; kills++;
        comic?.seq.kill(tick); // 擊殺那一幀：合回一格（§5.6.3 第 5 拍，120 ms）
        if (dep) { // 離場中的擊殺（§3.3 規則 2）：過了三分之二直接回戰鬥；否則小視窗放大再縮回（使用者 12/22：以前主畫面與小視窗對調 1.2 秒＝兩刀，太生硬），空拍不中斷，一段離場一次
          const progress = (dep.clip + Math.min(1, dep.u / dep.plan.tracks[dep.plan.clips[dep.clip].track].end)) / dep.plan.clips.length;
          if (progress > 2 / 3) return; // 已過三分之二：不放大，回程本身就朝著主角飛（擊殺在子畫面裡）
          if (dep.pip && dep.bigAt === null && dep.badMs === 0) { counts.bigs++; dep.bigAt = tick; }
          return;
        }
        // 擊殺那一拍（§4.3，不靠特效）：鏡頭留在原地慢慢推、讓牠消失（12/22 起不再切到反打正面）。從 POV 進來的切拉遠（N6c）。
        const h = pos('hero');
        if (take?.pov && h) { start(afterPov(h, tick), tick, cutsIn10(tick) >= HUNT.cutsPer10s); return; }
        return;
      }
      if (blow && event.t === self && event.s !== self) { attackers.set(event.s, tick); lastHit = tick; }
      if (event.e === 'act' && event.s === self && (event.ty === SIT || event.ty === STAND)) return;
      if (mine !== null) { if (blow) { lastAct = tick; lastHit = tick; } setFoe(mine, tick, blow); }
      else if (event.e === 'mv' && event.id === self) { // 鎖定：走路的終點貼著一隻怪（§4.1）
        const h = pos('hero'); if (!h) return;
        const tx = h[0] + event.tx - event.fx, ty = h[1] + event.ty - event.fy; heading = unit(tx - h[0], ty - h[1], heading);
        if (last && !dep) rush = Math.abs(project(last, [tx, ty, h[2] + 0.8], aspect()).sx) > 1; // 這一步會走出畫面：不等這一鏡播滿，跟他一起起步
        let best = null, far = HUNT.lockCells; for (const m of mobs()) { const dd = Math.hypot(m.position[0] - tx, m.position[1] - ty); if (dd <= far) { far = dd; best = m.id; } }
        if (best !== null && !dead) setFoe(best, tick, false);
      }
    },
    // 每一幀：回傳要播的節目 { main: { eye, aim, fov }, pip: 子畫面的鏡頭或 null, cut }；null＝這一幀導演不寫（關著、沒有主角、玩家的手指）。
    frame(tick) {
      const dt = clamp(tick - lastTick, 0, 100), h = on ? pos('hero') : null;
      if (!h || tick < holdUntil) { lastTick = tick; if (on && h) { take = null; last = null; } return null; }
      for (const [id, seen] of attackers) if (tick - seen > HUNT.swarmMs) attackers.delete(id);
      const danger = emergency(), was = counts.cuts;
      if (heroAt && !dep && flat(h, heroAt) > Math.max(2.5, dt * 0.03)) rail.hop(); heroAt = h; // 主角一幀跳 2.5 格以上（擊退、伺服器拉回）＝瞬移：跟著他的鏡頭直接到位，不拖著滑過去
      if (danger && !wasSafe) { if (dep) endDepart(tick, 'abort'); else start(choose(tick), tick, true); } // 出事回主機：同一幀硬切，收掉子畫面，離場結束
      if (!danger && wasSafe) safeUntil = tick + HUNT.safeMs;
      wasSafe = danger;
      let view, key, keep = null, pipOut = null, cap = null, panelsOut = null;
      if (dep) {
        const out = departFrame(tick, dt);
        if (out) { cap = out.cap; view = out.main; key = 'X'; if (inSafe(project(view, up(h, 0.8), aspect()))) keep = { at: up(h, 0.8), ...HOLD }; if (dep.fade > 0) pipOut = pipView(); }
      }
      if (!dep) {
        if (!take) start(choose(tick), tick, true);
        const age = tick - takeAt, calm = !danger && tick >= safeUntil, slideMs = take.glide?.ms ?? 0, hold = age - slideMs, clock = take.th ? tick : Math.max(takeAt, tick - slideMs); // hold：滑到定位之後過了多久；clock：這一鏡自己的時間（滑的時候停在開頭，巡迴弧邊滑邊轉）
        // 擊殺那一拍之後：留 0.9 秒；然後餘韻——該離場就從這裡起飛（§4.6 觸發），否則照排。
        if (calm && killAt !== askedKill && tick - killAt >= 900) { askedKill = killAt; if (departDue(tick)) depart(tick); }
        if (dep) return this.frame(tick);
        const hid = !take?.pov && blocked();
        // 主格被擋（持續 400 ms，同其他鏡頭換機的門檻：遮擋查詢偶發一幀不算）、轉向：合回單格（§5.6.5 規則 8）。出事、手指、換圖：別的鏡頭接手時 start() 立刻收掉（規則 9）
        if (comic) comic.hidSince = hid ? comic.hidSince ?? tick : null;
        if (comic && ((comic.hidSince !== null && tick - comic.hidSince >= 400) || comic.land !== aspect() > 1.2)) comic.seq.end(tick);
        if (!comic && comicDue(tick)) startComic(tick);
        if (comic) panelsOut = comicFrame(tick);
        // lost：寫出去的畫面裡真的看不到主角（被擋、出框）——滑不過去就得切；只是這一鏡的構圖不成立了（換了目標、他走遠）就重新找一條滑過去的路，找不到先留著
        const seen = !take || take.pov || !last || comic || (at => Math.abs(at.sx) <= 1 && Math.abs(at.sy) <= 1 && sees(last.eye, up(h, 0.8)))(project(last, up(h, 0.8), aspect()));
        lostSince = hid || !seen ? lostSince ?? tick : null;
        if (take && !take.pov && (lostSince !== null || !valid(take, clock))) { if (badSince === null) { badSince = tick; counts.reframes++; } if (hid) sour[take.rig] = tick + 6000; } else badSince = null;
        const povOver = Boolean(take.pov) && age >= HUNT.povMs; // POV 每次 ≤ 2.4 秒是硬上限：配額滿了也照切（記為世界的切）
        if (hold >= 0 && !take.landed && take.alive && !take.alive()) badSince = Math.min(badSince ?? tick, tick - 400);
        if (hold >= 0 && badSince === null && (!take.alive || off < 1.5)) take.landed = true; // 仰角環繞：朝向也追到了才算到位
        const lost = lostSince !== null && tick - lostSince >= 400, bad = badSince !== null && tick - badSince >= 400 && age >= (lost ? HUNT.subBeatMs : HUNT.minShotMs); // 看不到主角 0.8 秒就換，只是構圖不成立的至少播 2 秒
        const due = comic ? false : povOver || bad || (rush && take.push && hold >= HUNT.subBeatMs) || (hold >= take.min && (age >= take.len || take.id === 'K' || wantCut || (killAt > takeAt && tick - killAt >= 1500)));
        // 洞穴：主角被擋 0.4 秒以上的換機不等配額（記為世界的切，同出事回主機；改前量測洞穴被擋多在等配額的那幾秒）
        const room = cutsIn10(tick) < HUNT.cutsPer10s;
        const stuck = cave() && badSince !== null && tick - badSince >= 400;
        if ((calm && due && tick >= nextTry) || povOver) {
          const hp = pos('hero'), t = take.pov ? afterPov(hp, tick) : bad || lostSince !== null ? fallback(tick) : choose(tick, true);
          // 滑得過去就滑（不佔切的配額、不必避開出手）；滑不過去：定住的鏡頭先留著慢慢推、半秒後再找，最長 8 秒才硬切
          if (t?.glide) start(t, tick);
          else if (!lost && !povOver && !t?.must && take.push && !reduced() && hold < HUNT.maxShotMs) nextTry = tick + 500;
          else if (((room || stuck) && quiet(tick)) || povOver) start(t, tick, !room);
        }
        // 洞穴的仰角環繞目標高（使用者 12/17：約 15～20%），一隻怪只活幾秒、等這一鏡播滿就來不及：欠很多時一交手就換過去
        else if (calm && !comic && lostSince === null && struck && cave() && take.push && hold >= HUNT.subBeatMs && tick >= nextTry && skyShare() - share('B8', tick) > 0.08) {
          const t = n8(h, pos(foe) ?? h); nextTry = tick + 500;
          if (t && !why(t, tick, true) && ((t.glide = glidePlan(t, tick)) || (room && quiet(tick)))) start(t, tick);
        }
        const go = take.glide, u = go ? (tick - takeAt) / go.ms : 1, now = take.th ? tick : Math.max(takeAt, tick - (go?.ms ?? 0));
        view = frameOf(take, now); if (u < 1) view = glideView(go.a, view, glideEase(u), h, go.h, go.lift);
        if (!take.pov && take.id !== 'K') keep = { at: up(h, 0.8), ...HOLD };
        key = take.key; if (take.th) arc = take.th(tick);
      }
      const cutNow = counts.cuts !== was || !last, main = settle(view, dt, dep ? cap : null, keep);
      note(key === 'B8' && sliding(tick) ? 'G' : key, tick); // 仰角環繞的佔比只算真的在環繞的時間（滑過去的路上看不到天）
      optic.fov = main.fov; optic.dof = dep || !take ? DEEP : focus(tick); optic.damage = take?.damage ?? clamp(Math.hypot(main.eye[0] - h[0], main.eye[1] - h[1], main.eye[2] - h[2]) / 28, 0.3, 1); // 近鏡頭把世界大小的傷害數字縮小（Damage.js:574-653）
      lastTick = tick;
      shown = { main, pip: pipOut, comic: panelsOut, cut: cutNow, pipAlpha: dep?.fade ?? 0, pipBig: pipBig(tick), corner: 'tr', lift: dep?.plan.variant === 'cave' ? Math.max(0, main.eye[2] - h[2]) : 0 }; // lift：洞穴俯瞰時霧往後推多少（舞台 fogUp，同空拍機）
      return shown;
    },
    optics: () => optic,
    diagnostics: now => ({ on, shot: dep ? `X:${dep.plan.clips[dep.clip].track}` : take ? (sliding(now ?? lastTick) ? `G:${take.id}` : take.id) : null, // G:＝正滑向這一鏡
       rig: dep ? dep.rig ?? 'F' : take?.rig ?? null, foe, departing: Boolean(dep), variant: dep?.plan.variant ?? null, seg: dep?.seg ?? null, pip: Boolean(dep?.pip),
      departures, kills, wings: wings.length, comic: comic?.out.id ?? null, comicBeat: comic?.out.beat ?? null, comics, focus: optic.dof.strength > 0 ? optic.dof.dir : 'deep', cutsIn10: now === undefined ? cuts.length : cutsIn10(now), shares: now === undefined ? null : Object.fromEntries(Object.keys(QUOTA).map(k => [k, +share(k, now).toFixed(3)])), ...counts }),
  };
}
