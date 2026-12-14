// G8L-211 城鎮空拍機 backport（正式機 fc1ebf22 版）：沉浸鈕接到 Legacy 的那一層，只放空拍機的掛點。
// main 上這個檔是 #823 狩獵沉浸正式版的導演層（odin-hunt-director.mjs、子畫面、漫畫分格）；正式機沒有 #823，導演仍是 odin-immersive.mjs
// （舞台 odin-rbl-stage.mjs 建好後交進來 director），天空／景深／鏡片仍是舞台裝的 odin-cinema-stage.mjs（cinema 的 director 取 flying() 時的 flyer）。
// 這裡從 #823 搬來的只有空拍機要用的掛點：包 Models.init（地圖模型頂點）、包 MapRenderer.onRender（Legacy 每幀繪製前寫相機）、
// write()／project()（把眼睛寫成 Legacy Camera 的轉角、俯仰、zoom；鏡片只重算投影）、legacyCamera（odin-hunt-director.mjs:52-55 的四行換算）。
// 原廠對照：寫相機＝Legacy Camera.update（Renderer/Camera.js:503-551）每幀從 target.position、angle、zoom 組 modelView，現值與目標值一起寫（同 Camera.init :275-282）。
import Renderer from './vendor/rbl/Renderer/Renderer.js';
import Session from './vendor/rbl/Engine/SessionStorage.js';
import Camera from './vendor/rbl/Renderer/Camera.js';
import MapRenderer from './vendor/rbl/Renderer/MapRenderer.js';
import Altitude from './vendor/rbl/Renderer/Map/Altitude.js';
import Models from './vendor/rbl/Renderer/Map/Models.js';
import AnimatedModels from './vendor/rbl/Renderer/Map/AnimatedModels.js';
import glMatrix from './vendor/rbl/Utils/gl-matrix.js';
import GraphicsSettings from './vendor/rbl/Preferences/Graphics.js';
import { eyeProjection } from './odin-immersive.mjs';
import { createDrone, DRONE, bounds, pillarAt, farClip, forward, boxesOf, boxTop, createGyro, GYRO, SPEED } from './odin-drone.mjs';

const DEG = Math.PI / 180;
// #823 odin-hunt-director.mjs legacyCamera：畫面 { eye, aim } → Legacy 相機讀的量。俯仰 180 是平視、大於 180 是俯看（Camera.js:26-37 的寫法）。
export function legacyCamera(view, altitudeFrom = 0) {
  const dx = view.aim[0] - view.eye[0], dy = view.aim[1] - view.eye[1], dz = view.eye[2] - view.aim[2], dist = Math.hypot(dx, dy, dz) || 1;
  return { yaw: Math.atan2(-dx, dy) / DEG, pitch: 180 + Math.asin(dz / dist) / DEG, zoom: 2 * dist + altitudeFrom }; // modelView 的後退量是 (altitudeFrom − zoom) ÷ 2（Camera.js:531）
}

// director：舞台的 odin-immersive 導演（createImmersive）。panel()：舞台的畫面 { width, height, dpr, cx, cy, scaleH }。
// exploring()：城鎮、Native 推 explore.allowed（可探索，有搖桿）。這時沉浸鈕開的是空拍機（g211-drone-cam PLAN §5.2），否則是導演（現狀）。
// 回傳舞台原本對導演用的 on／set／map／event／hold／frame／diagnostics，加上空拍機的 flying／landed／pad／look／zoom，及給 cinema 的 flyer。
export function installHunt({ director, panel, exploring = () => false }) {
  let wanted = false;
  // 空拍機只借 cinema 的天空穹頂（抬頭看得到地平線以上，Legacy 那裡是清屏黑）；舞台不對它呼叫 cinema.set，所以不裝景深管線＝全清楚（FOCUS-RULES 第 42 列）。
  const flyer = { on: () => true, optics: () => drone.optics() };
  const look = { position: [0, 0, 0] };
  const init = Models.init;
  Models.init = function hookedInit(gl, data) {
    droneJob(data?.buffer);
    return init.call(this, gl, data);
  };
  // ---- G8L-211 城鎮空拍機第 1 包（g211-drone-cam PLAN §2、§5）：碰撞柱高圖在地圖載入時（同一個 Models.init，模型頂點剛到、高度表已到：
  // MapRenderer.js:213-216 的 MAP_ALTITUDE 先於 MAP_MODELS）交給 Worker 建，主執行緒只複製一次頂點＋掃一次格子（diagnostics drone.sliceMs）。
  // Worker 在舞台裝好時就開（logo／閒置預熱期間，app.js scheduleOdinRblWarmup），第一次開空拍機不再載任何東西（零卡頓鐵律）。
  const worker = (() => { try { return typeof Worker === 'function' ? new Worker(new URL('./odin-drone-worker.mjs', import.meta.url), { type: 'module' }) : null; } catch { return null; } })();
  let col = null, job = 0, pending = null, anims = [];
  const jobStats = { sliceMs: null, scanMs: null, buildMs: null, bytes: 0, maps: 0, error: null };
  if (worker) worker.onmessage = event => {
    const m = event.data;
    if (m?.id !== job || !pending) return; // 已換圖：舊圖的結果不要
    if (m.error) { jobStats.error = m.error; pending = null; return; }
    col = { ...pending, topR: m.topR, topMax: m.topMax }; pending = null;
    jobStats.buildMs = m.ms; jobStats.bytes = m.topR.byteLength; jobStats.maps++;
  };
  function droneJob(buffer) {
    col = null; pending = null; job++; anims = [];
    if (!worker || !(buffer?.length > 0)) return;
    try {
      const t0 = performance.now(), W = Altitude.width, H = Altitude.height;
      if (!(W > 0 && H > 0)) return;
      // 水面：RSW 的水位（MapRenderer.water，World.js compile；GL 的 Y 往下為正，所以高＝−level），有水的圖才算（onGroundComplete 的 vertCount）。
      const water = MapRenderer.water?.vertCount > 0 && Number.isFinite(MapRenderer.water.level) ? -MapRenderer.water.level : -Infinity;
      const ground = new Float32Array(W * H), walk = [W, H, -1, -1];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        ground[y * W + x] = Altitude.getCellHeight(x, y);
        if (Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE) { if (x < walk[0]) walk[0] = x; if (y < walk[1]) walk[1] = y; if (x > walk[2]) walk[2] = x; if (y > walk[3]) walk[3] = y; }
      }
      const box = bounds(walk[2] >= 0 ? walk : [0, 0, W - 1, H - 1], W, H);
      let gMax = -Infinity, gMin = Infinity;
      for (let y = Math.floor(box.y0); y <= box.y1; y++) for (let x = Math.floor(box.x0); x <= box.x1; x++) gMax = Math.max(gMax, ground[y * W + x], water);
      for (let i = 0; i < ground.length; i++) if (ground[i] < gMin) gMin = ground[i]; // r2 ②：畫面不露白用的地面平面（全圖最低，保守）
      const t1 = performance.now(), copy = buffer.slice(); // 複製不轉移：odin-gfx.mjs 會留著 modelsData 晚點建頂點表
      jobStats.scanMs = Math.round(t1 - t0); jobStats.sliceMs = Math.round(performance.now() - t1);
      pending = { W, H, box, gMax, gMin: Number.isFinite(gMin) ? gMin : 0, water };
      worker.postMessage({ id: job, buffer: copy, W, H, ground }, [copy.buffer, ground.buffer]);
    } catch (error) { pending = null; jobStats.error = String(error?.message ?? error); }
  }
  // 動畫模型（鐘塔、風車）不在合併頂點裡（MapLoader.js:675 另送 MAP_ANIMATED_MODEL，在 MAP_MODELS 之後）：收下時算世界盒子（boxesOf），包 add 不改 vendor。
  const addAnimated = AnimatedModels.add;
  AnimatedModels.add = function hookedAdd(gl, data) {
    try { anims = anims.concat(boxesOf(data.box, data.instances)); } catch { /* a model without a box: not solid */ }
    return addAnimated.call(this, gl, data);
  };
  const animMax = () => anims.reduce((v, b) => Math.max(v, b[4]), -Infinity);
  const drone = createDrone({ aspect: () => Renderer.width / Math.max(1, Renderer.height),
    world: () => (col ? { ground: (x, y) => Math.max(safe(() => Altitude.getCellHeight(x, y), 0), col.water), pillar: (x, y) => Math.max(pillarAt(col.topR, col.W, col.H, x, y), boxTop(anims, x, y)), topMax: Math.max(col.topMax, animMax()), box: col.box, gMax: col.gMax, gMin: col.gMin, map: { W: col.W, H: col.H } } : null) });
  // 進入前的鏡頭、鏡片、遮蔽淡化（PLAN 驗收 16：結束後全部還原）。遮蔽淡化照原廠第一人稱的規則關掉（OccluderFade.js:98；PLAN §1.1），只在還是我們設的 off 時才還原。
  let before = null, fadeWas = null, note = null, noteTimer = null, landed = false; // landed：舞台自己結束的（頁面接著會關沉浸鈕，鏡頭已還原，不再重設）
  const fadeOff = () => { if (fadeWas === null) { fadeWas = GraphicsSettings.occluderFade; GraphicsSettings.occluderFade = 'off'; } };
  const fadeBack = () => { if (fadeWas !== null) { if (GraphicsSettings.occluderFade === 'off') GraphicsSettings.occluderFade = fadeWas; fadeWas = null; } };
  // 空拍機開／關告訴頁面（全螢幕列的升降鈕、搖桿改送空拍機）：auto＝舞台自己結束的（回到角色、不能探索了、換圖），頁面把沉浸鈕也放開。
  const emit = (on, auto = false) => { try { globalThis.document?.dispatchEvent(new CustomEvent('odin-drone', { detail: { on, auto } })); } catch { /* no DOM */ } };
  // 貼邊字卡「已到城鎮邊界」1.5 秒（PLAN §3.2 改動 7，參考 DJI 上限提示）。
  function notice() {
    const canvas = Renderer.canvas;
    if (!canvas?.parentNode) return;
    if (!note) { note = document.createElement('div'); note.className = 'odin-drone-notice'; note.setAttribute('role', 'status'); note.textContent = '已到城鎮邊界'; }
    if (note.parentNode !== canvas.parentNode) canvas.after(note);
    note.hidden = false; clearTimeout(noteTimer); noteTimer = setTimeout(() => { note.hidden = true; }, DRONE.noticeMs);
  }
  function droneStart(_tick) { // r3：時鐘改用 frameTime()，參數留著（呼叫端與既有變異錨點不動）
    const t = Camera.target?.position ?? Session.Entity?.position;
    if (!t) return false;
    before = { angle: [...Camera.angle], angleFinal: [...Camera.angleFinal], zoom: Camera.zoom, zoomFinal: Camera.zoomFinal, fov: Renderer.vFov };
    const dist = Math.max(1, (Camera.zoom - Camera.altitudeFrom) / 2), f = forward(Camera.angle[1], Camera.angle[0]);
    drone.start([t[0] - f[0] * dist, t[1] - f[1] * dist, t[2] - f[2] * dist], Camera.angle[1], Camera.angle[0], frameTime()); // r3：空拍機用畫面幀時間（見 droneFrame）
    landed = false; fadeOff(); emit(true);
    return true;
  }
  // 霧（PLAN §3.3 風險條）：Legacy 的霧距離從眼睛算（地面／模型／精靈著色器都讀 MapRenderer.fog.near／far，例 AnimatedModels.js:846-847），畫面增強的
  // 霧天每幀改寫它（odin-gfx.mjs applyFog）；飛高了地面全在霧裡。空拍機期間讀到的起訖距離加上離地高度（寫入照存，誰寫都不擋），結束時還原成原本的值。
  let fogRaw = null, fogLift = 0;
  function fogUp(lift) {
    const f = MapRenderer.fog;
    if (!fogRaw) {
      fogRaw = { near: f.near, far: f.far };
      for (const k of ['near', 'far']) Object.defineProperty(f, k, { configurable: true, enumerable: true, get: () => fogRaw[k] + fogLift, set: v => { fogRaw[k] = v; } });
    }
    fogLift = lift;
  }
  function fogDown() {
    if (!fogRaw) return;
    for (const k of ['near', 'far']) Object.defineProperty(MapRenderer.fog, k, { configurable: true, enumerable: true, writable: true, value: fogRaw[k] });
    fogRaw = null; fogLift = 0;
  }
  function droneEnd(auto) {
    if (!drone.on()) return;
    drone.stop(); wanted = false; landed = auto; fadeBack(); fogDown();
    if (note) { note.hidden = true; clearTimeout(noteTimer); }
    if (before) { Camera.angle.set(before.angle); Camera.angleFinal.set(before.angleFinal); Camera.zoom = before.zoom; Camera.zoomFinal = before.zoomFinal; project(before.fov); before = null; }
    if (Session.Entity) Camera.setTarget(Session.Entity);
    emit(false, auto);
  }
  const safe = (fn, fallback) => { try { const v = fn(); return Number.isFinite(v) ? v : fallback; } catch { return fallback; } };
  function project(fov) { Renderer.vFov = fov; eyeProjection(glMatrix.mat4.perspective, Camera.projection, fov, panel()); }
  function write(view) {
    const c = legacyCamera(view, Camera.altitudeFrom);
    Camera.angle[0] = Camera.angleFinal[0] = c.pitch; Camera.angle[1] = Camera.angleFinal[1] = c.yaw; Camera.zoom = Camera.zoomFinal = c.zoom;
    look.position[0] = view.aim[0]; look.position[1] = view.aim[1]; look.position[2] = view.aim[2];
    if (Camera.target !== look) Camera.setTarget(look);
    Camera.position[0] = -view.aim[0]; Camera.position[1] = -view.aim[1]; Camera.position[2] = view.aim[2];
  }
  const legacy = MapRenderer.onRender.bind(MapRenderer);
  // 空拍機的一幀：不能探索了（掛機、另一裝置）就結束、鏡頭回人物（PLAN §5.2 結束條件 5）；否則碰撞解算後的眼睛寫進 Legacy Camera，
  // 鏡片 45°、遠裁面跟著高度上限放大（PLAN §3.3；只改投影的遠裁面兩格）。
  // 這一幀的畫面時間：Legacy _render 記的 rAF 時間戳（Renderer.js:344、:384-387；有限幀時是節拍器排的那一拍）。rAF 沒給時間（Date.now 備援，值 > 1e11）就用 performance.now。
  const frameTime = () => { const t = Renderer._lastFrameTime; return t > 0 && t < 1e11 ? t : performance.now(); };
  function droneFrame() {
    if (!exploring()) { droneEnd(true); return false; }
    // r3（12/09 使用者「一直卡頓」、中控「與 Legacy 畫面更新同步」）：Renderer.tick 是 Date.now（Renderer.js:395，毫秒取整），16／17 ms 交錯讓每幀步長差 ±6%，
    // 轉向時逐幀角加速度在 0 上下跳。改用這一幀的畫面時間（frameTime）：步長跟畫面更新一致。tick 本身照舊給導演、霧與其他 Legacy 事件。
    const out = drone.frame(frameTime());
    if (!out) return false;
    write(out.view); project(out.view.fov); farClip(Camera.projection, DRONE.near, out.far);
    const [x, y, h] = out.view.eye; fogUp(Math.max(0, h - safe(() => Altitude.getCellHeight(x, y), 0)));
    if (out.notice) notice();
    return true;
  }
  // Legacy 每幀的繪製（地圖載入時註冊的就是這個屬性，MapRenderer.js:253、:647）：空拍機開著時先寫這一幀的相機，再畫。導演照舊在舞台的 minimapFrame 寫目標。
  MapRenderer.onRender = function huntRender(tick, gl) {
    if (drone.on()) droneFrame();
    return legacy(tick, gl);
  };
  return {
    flyer,
    on: () => wanted,
    flying: () => drone.on(),
    landed: () => { const was = landed; landed = false; return was; },
    // 沉浸鈕（PLAN §5.2）：城鎮＋可探索 → 空拍機；否則 → 導演（現狀；cinema.set 由舞台照舊呼叫）。關：兩者都結束。
    set(on, tick = Renderer.tick) {
      if (Boolean(on) === wanted) return;
      wanted = Boolean(on);
      if (on && exploring() && droneStart(tick)) return;
      if (!on && drone.on()) { droneEnd(false); return; }
      director.set(on, tick);
    },
    // 空拍機開著時給頁面的操作面（搖桿、升降、回到角色；odin-explore.mjs、odin-fullscreen.mjs），沒開是 null。
    // 體感（drone-gyro）：turn 加進雲台目標（同拖曳），gyro(靈敏度) 給一支手機的換算器（純計算在 odin-drone.mjs，頁面不另外 import）。
    pad: () => (drone.on() ? { stick: (x, y) => drone.stick(x, y), lift: v => drone.lift(v), home: () => droneEnd(true), turn: (dy, dp) => drone.turn(dy, dp), speed: v => drone.speed(v), gyro: createGyro, GYRO, SPEED } : null),
    // 單指拖曳與雙指（舞台的 cameraLook／cameraZoom 先問這裡）：空拍機開著就是它的轉向與推拉，回 true。
    look(x, y) { if (!drone.on()) return false; drone.look(x, y, Renderer.width); return true; },
    zoom(px) { if (!drone.on()) return false; drone.dolly(px); return true; },
    map(tick, teleport) { droneEnd(true); director.map(tick, teleport); }, // 伺服器換圖或傳送人物 → 鏡頭回人物（PLAN §5.3 狀態表）
    event: (event, tick) => director.event(event, tick),
    hold: tick => director.hold(tick),
    frame: tick => director.frame(tick),
    // camera：r2 量測用，Legacy 這一幀實際用的 modelView／projection（量測腳本自己反推水平線傾角與畫面空白，不經空拍機的計算）。
    diagnostics: () => ({ drone: { ...drone.diagnostics(), camera: drone.on() ? { mv: Array.from(Camera.modelView), pj: Array.from(Camera.projection) } : null, ready: Boolean(col), topMax: col?.topMax ?? null, animated: anims.length, box: col?.box ?? null, gMax: col?.gMax ?? null, W: col?.W ?? null, H: col?.H ?? null, worker: Boolean(worker), ...jobStats }, immersive: director.diagnostics() }),
  };
}
