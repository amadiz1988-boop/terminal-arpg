// G8L-211 狩獵沉浸正式版 第 1 包：導演（odin-hunt-director.mjs）接到 Legacy 的那一層。舞台（odin-rbl-stage.mjs）只裝這一個；舊版導演
// （odin-immersive.mjs、odin-film.mjs）封存不呼叫。共用底層沿用 odin-cinema-stage.mjs 的天空、傷害數字縮放、景深、鏡片（film: false）。
// 原廠對照：
//   寫相機：Legacy 的 Camera.update（Renderer/Camera.js:503-551）每幀從 target.position、angle、zoom 組 modelView；導演的「鏡頭位置＋注視點」
//     換算成它讀的三個量（轉角、俯仰、zoom＝距離×2，借鏡 g211-cinema-b-design/tools/shoot.mjs:113-117 的 camOf，試拍 60 張都用這條式子），
//     現值與目標值一起寫（同 Camera.init :275-282 的「一次到位」），所以 Legacy 自己的緩動沒有東西可追，防暈上限由導演算、寫出去就是畫出來的。
//   子母畫面：Legacy 只有一個 Camera、一張畫布、一個把更新與繪製寫在一起的 MapRenderer.onRender（MapRenderer.js:311-427），沒有多視窗。
//     不改 vendor：同一幀把 onRender 多跑一次、先換相機（借鏡 shoot.mjs:69-90 的 paneRender；DESIGN-B §8.4）。g211-hunt-rail（12/22 小視窗卡頓）：那一次只畫
//     那一格實際大小的視埠（以前是整張畫布全解析度畫完再裁一塊），所以夠便宜、每幀都更新，不再因為幀率低而隔幀或關掉。
//     多跑那一次要跳過的副作用照 §8.4 的表：Effects.spam（地圖特效加倍）、Sounds.render、OccluderFade.beginFrame（跨幀累積的遮蔽淡化）、
//     MemoryManager.clean，加上後製（景深、玻璃、光場：小格全清楚）。人物只畫那顆鏡頭看得到的，走路、動作、頭上的 DOM 都不做第二次（odin-actor-view.mjs）。主畫面一定最後畫。
import Renderer from './vendor/rbl/Renderer/Renderer.js';
import Session from './vendor/rbl/Engine/SessionStorage.js';
import Entity from './vendor/rbl/Renderer/Entity/Entity.js';
import EntityManager from './vendor/rbl/Renderer/EntityManager.js';
import Camera from './vendor/rbl/Renderer/Camera.js';
import MapRenderer from './vendor/rbl/Renderer/MapRenderer.js';
import Altitude from './vendor/rbl/Renderer/Map/Altitude.js';
import Effects from './vendor/rbl/Renderer/Map/Effects.js';
import Sounds from './vendor/rbl/Renderer/Map/Sounds.js';
import OccluderFade from './vendor/rbl/Renderer/Map/OccluderFade.js';
import PostProcess from './vendor/rbl/Renderer/Effects/PostProcess.js';
import MemoryManager from './vendor/rbl/Core/MemoryManager.js';
import EntityOverlay from './vendor/rbl/Renderer/Entity/EntityOverlay.js';
import entityAttachments from './vendor/rbl/Renderer/Entity/EntityAttachments.js';
import Models from './vendor/rbl/Renderer/Map/Models.js';
import AnimatedModels from './vendor/rbl/Renderer/Map/AnimatedModels.js';
import glMatrix from './vendor/rbl/Utils/gl-matrix.js';
import WebGL from './vendor/rbl/Utils/WebGL.js';
import DB from './vendor/rbl/DB/DBManager.js';
import GraphicsSettings from './vendor/rbl/Preferences/Graphics.js';
import { installCinema } from './odin-cinema-stage.mjs';
import { isCave, setSkyCave } from './odin-gfx-sky.mjs';
import { createHuntDirector, enclosed, createPipPacer, legacyCamera, pipRect, eyeProjection, spriteSize, bring, SIZE } from './odin-hunt-director.mjs';
import { LAYOUTS, inset, bbox, createComicGuard } from './odin-hunt-comic.mjs';
import { createHuntDiary } from './odin-hunt-diary.mjs';
import { createPanes } from './odin-hunt-panes.mjs'; import { createKeyGlass } from './odin-key-glass.mjs';
import { trackGlState } from './odin-gfx.mjs';
import { setAir, setDeep } from './odin-sky.mjs';
import { feedBalance } from './odin-balance-feed.mjs';
import { createReel } from './odin-strike-camera.mjs';
import { installLook } from './odin-look-stage.mjs';
import SpriteRenderer from './vendor/rbl/Renderer/SpriteRenderer.js';
import SpriteBatch from './vendor/rbl/Renderer/SpriteBatch.js';
import EntityComposer from './vendor/rbl/Renderer/Entity/EntityComposer.js';
import Client from './vendor/rbl/Core/Client.js';
import Mouse from './vendor/rbl/__stubs__/Controls/MouseEventHandler.js';
import { ACTOR_SHADOW, pickCast } from './odin-actor-shadow.mjs';
import { installActorView } from './odin-actor-view.mjs';
import { installActorSame } from './odin-actor-same.mjs';
import { installActorStill } from './odin-actor-still.mjs';
import Damage from './vendor/rbl/Renderer/Effects/Damage.js';
import { LOOK } from './odin-look.mjs';
import { createDrone, DRONE, bounds, pillarAt, farClip, forward, boxesOf, boxIndex, createGyro, GYRO } from './odin-drone.mjs';
import { createAutoPilot, decodeTable, noteOpen, readOpen, tableUrl, TABLE_ROOT } from './odin-drone-auto.mjs';

// 地圖外圈的純黑地面（BLACK／BACKSIDE 貼圖，中控 12/22「不准露出黑面」）：空拍機開著時不畫，露出後面的天空與地平線霧色——原廠「沒有地面」的格子本來就是這樣顯示；
// 人物視角照原廠畫。做法同 odin-rbl-sprite-smooth.mjs：包 WebGL.createShaderProgram、加一個自己的 uniform，不改 vendor；模組載入時就包（在 odin-gfx 之內層，它比對的是原文）。
// 中心是純黑、而且斜向 12 個貼圖點外至少一處也是純黑才算（一格貼圖 256 點；地面花紋裡的小黑點不會破洞）。編不過就用原文（黑面照舊，路線仍會避開）。
const voids = { program: null, on: false };
export function hideVoid(fs) {
  const at = 'if (textureSample.a < 0.1)', head = 'uniform sampler2D uTileColor;';
  if (typeof fs !== 'string' || fs.split(at).length !== 2 || fs.split(head).length !== 2) return null;
  const fn = 'float g211Black(vec2 uv) { vec3 c = texture(uDiffuse, uv).rgb; return step(max(c.r, max(c.g, c.b)), 0.03); }'; // 0.03＝亮度 7（滿分 255）以下：室內與洞穴的黑地磚有極淡的雜訊，原本的 3 會留下一塊塊黑片
  const far = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([x, y]) => `g211Black(vTextureCoord.st + vec2(${x}.0, ${y}.0) * g211Px)`).join(' + ');
  return fs.replace(head, `${head} uniform float uG211Void; ${fn}`).replace(at, `vec2 g211Px = 12.0 / vec2(textureSize(uDiffuse, 0)); if (textureSample.a < 0.1 || (uG211Void > 0.5 && g211Black(vTextureCoord.st) > 0.5 && ${far} > 0.5))`);
}
function setVoid(on) {
  voids.on = on; const gl = Renderer.gl, loc = voids.program?.uniform?.uG211Void; if (!gl || !loc) return;
  try { const was = gl.getParameter(gl.CURRENT_PROGRAM); gl.useProgram(voids.program); gl.uniform1f(loc, on ? 1 : 0); gl.useProgram(was); } catch { /* 換環境中 */ }
}
const compile = WebGL.createShaderProgram;
WebGL.createShaderProgram = function (gl, vs, fs, ...rest) {
  const x = hideVoid(fs);
  if (x) try { voids.program = compile.call(this, gl, vs, x, ...rest); if (voids.on) setVoid(true); return voids.program; } catch { voids.program = null; }
  return compile.call(this, gl, vs, fs, ...rest);
};

// lens(fov)：舞台的鏡片（Legacy vFov，只重算投影）。panel()：舞台的畫面 { width, height, dpr, cx, cy, scaleH }。
// exploring()：城鎮、Native 推 explore.allowed（可探索，有搖桿）。這時沉浸鈕開的是空拍機（g211-drone-cam PLAN §5.2），否則是狩獵導演。
export function installHunt({ lens, panel, exploring = () => false, where = () => ({}), scene = () => null, balance = null, storm = () => false, cast = () => false, layered = () => false, loading = () => false, busy = () => 0, away = () => false, light = () => null, unseen = null }) { // busy()：上一格主程式花幾毫秒；away()：沒人看得到這個畫面；light()：人形影子這一刻的光（都在 odin-rbl-stage.mjs）
  let director = null, wanted = false;
  // 空拍機只借 cinema 的天空穹頂（抬頭看得到地平線以上，Legacy 那裡是清屏黑）；不呼叫 cinema.set，所以不裝景深管線＝全清楚（FOCUS-RULES 第 42 列）。
  const flyer = { on: () => true, optics: () => drone.optics() }, gazer = { on: () => true, optics: () => ({ fov: Renderer.vFov, dof: tilt.focus(director.optics().dof), damage: Math.min(1, Math.max(0.3, (Camera.zoom * Math.tan((Renderer.vFov * Math.PI) / 360)) / 16.5)) }) }; // gazer：玩家抬頭看（odin-look-stage.mjs），全清楚；近鏡頭傷害數字縮小：照畫面框住幾格高和原廠俯視（125 × tan 7.5°＝16.5 格）的比例，最小同導演的 0.3
  const cinema = installCinema({ director: () => (drone.on() ? flyer : tilt.on() ? gazer : director), lens, film: false, layered, amount: k => balance?.amount(k) ?? 1, map: () => String(MapRenderer.currentMap ?? '').replace(/\.(gat|rsw)$/i, '') });
  const pacer = createPipPacer(), look = { position: [0, 0, 0] };
  // 分格保護（R3）：分格中嚴重卡住就收回、這次沉浸停用一段時間（odin-hunt-comic.mjs GUARD）。切回前景的第一幀間隔是背景暫停，不算（只記旗標，下一幀才定時間）。
  const guard = createComicGuard(); let comicWas = false, resumed = false;
  // 真機紀錄（odin-hunt-diary.mjs，G8L-211 crash-report）：地圖畫面每一幀都記（開頁前 90 秒每 5 秒、之後每 10 秒一筆水位；iphone-hang 加 texMB／canvasMB）；where()：舞台給地圖與畫面增強等級；模式在這裡判。
  const diary = createHuntDiary({ loading, storage: (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })(), snap: () => { const d = director.diagnostics(); return { ...where(), ...alike.odd(), mode: director.on() ? 'immersive' : drone.on() || exploring() ? 'explore' : globalThis.document?.documentElement?.classList.contains('odin-fs') ? 'full' : 'hunt', lv: balance?.level ?? null, pipLevel: pacer.level(), canvasM: (Renderer.canvas?.width ?? 0) * (Renderer.canvas?.height ?? 0) / 1e6, canvasMB: (Renderer.canvas?.width ?? 0) * (Renderer.canvas?.height ?? 0) * 4 / 1048576, samples: canvasSamples(), load: Number(loading()), mobs: mobs().length, full: Number(globalThis.document?.documentElement?.classList.contains('odin-fs') === true), look: Number(tilt.on()), keys: Number(keys.diagnostics().live === true), heapMB: (globalThis.performance?.memory?.usedJSHeapSize ?? NaN) / 1048576, comics: d.comics, shot: d.shot }; } });
  // R4：子畫面與小格在同一張 WebGL 畫布裡貼（odin-hunt-panes.mjs）；context lost 時 handle 全作廢，下次用到時重建。
  let crown = null; const panes = createPanes({ track: trackGlState }), keys = createKeyGlass({ track: trackGlState }); // iphone-hang 18:00：GL 狀態讀 odin-gfx 記下的值
  try { Renderer.canvas?.addEventListener('webglcontextlost', () => { diary.note('lost'); panes.lost(); keys.lost(); }); Renderer.canvas?.addEventListener('webglcontextrestored', () => diary.note('restored')); } catch { /* no canvas yet */ }
  // iphone-hang 17:15（一按沉浸就卡死）：進場後第一次畫子畫面／分格各記一筆（step pip1／comic1），下次卡死看得到死在哪一步。
  // iphone-hang 18:00：主畫布實際的多重取樣數（gl.SAMPLES 問的是目前綁的繪製緩衝，所以只在綁著預設緩衝時問、記下來；切全螢幕／視窗時畫布換大小，同樣在水位列裡）
  let samples = null;
  const canvasSamples = (at => () => { const g = Renderer.gl; try { const size = g ? `${g.drawingBufferWidth}x${g.drawingBufferHeight}` : ''; if (g && size !== at && !trackGlState(g).fb) { samples = g.getParameter(g.SAMPLES); at = size; } } catch { /* lost */ } return samples; })(''); // 海量怪 R3：繪製緩衝讀 odin-gfx 記下的值、SAMPLES 只在畫布換大小時問（每次問 gl.getParameter 會同步等 GPU，群怪時 43～80 ms/s）
  let firstPip = false, firstComic = false;
  // iphone-hang 17:15：全螢幕（odin-fs）穩定 WARM_MS、沒開沉浸時，等一個閒置時段先編好沉浸要用的著色器（景深 cinema.warm、合成 panes.prepare；只編譯，不配置緩衝），
  // 按下時不再同步編譯。一次性（同 odin-rbl-stage lookIdle 的閒置寫法）；沒等到就照舊在按下時編。
  const WARM_MS = 3000; let warmFrom = 0, warmed = false;
  const warmIdle = run => (typeof globalThis.requestIdleCallback === 'function' ? globalThis.requestIdleCallback(() => run(), { timeout: 1000 }) : setTimeout(() => run(), 1));
  function warmUp(tick) {
    if (warmed || wanted) return;
    const full = Boolean(globalThis.document?.documentElement?.classList.contains('odin-fs'));
    warmFrom = full ? warmFrom || tick : 0;
    if (!full || tick - warmFrom < WARM_MS) return;
    warmed = true;
    warmIdle(() => { if (wanted) return; try { cinema.warm(); panes.prepare(Renderer.getContext()); diary.mark('step', 'warm'); } catch { /* not warmed: compiled on the press, as before */ } });
  }
  try { globalThis.document?.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resumed = true; }); } catch { /* no DOM */ }
  let pip = null, pipShown = false, pipAt = null, pipRoom = null, lastTick = 0, drawn = 0;
  // 第 2 包：每格地物最高點（原廠 MAP_MODELS 的模型頂點：Loaders/MapLoader.js:601 送出、Renderer/Map/Models.js:87-104 收下的同一份 buffer，
  // 每個頂點 9 個 float、前 3 個是世界座標 [x, −高, y]，同 Altitude.js:219 的換算）。導演用它判樹冠與近物（tops），取代「可走格估」。包 init 不改 vendor。
  let top = null, topW = 0, cave = false; // cave：這張圖是不是洞穴類（isCave：climateOf 室內且非建築室內，或 enclosed；換圖時算一次，Altitude 已就緒）
  const init = Models.init;
  Models.init = function hookedInit(gl, data) {
    try {
      const b = data?.buffer; let w = 0, h = 0;
      for (let i = 0; i + 2 < (b?.length ?? 0); i += 9) { w = Math.max(w, Math.round(b[i]) + 1); h = Math.max(h, Math.round(b[i + 2]) + 1); }
      top = w > 0 && w <= 2048 && h <= 2048 ? new Float32Array(w * h).fill(-1e9) : null; topW = w;
      if (top) for (let i = 0; i + 2 < b.length; i += 9) { const x = Math.round(b[i]), y = Math.round(b[i + 2]); if (x >= 0 && y >= 0) { const k = y * w + x; if (-b[i + 1] > top[k]) top[k] = -b[i + 1]; } }
    } catch { top = null; }
    let shut = false; try { shut = enclosed(Altitude.width, Altitude.height, (x, y) => Altitude.getCellHeight(x, y), (x, y) => Boolean(Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE)); } catch { shut = false; }
    cave = isCave(String(MapRenderer.currentMap ?? '').replace(/\.(gat|rsw)$/i, ''), { building: DB.isIndoor(MapRenderer.currentMap) === true, enclosed: shut }); setSkyCave(MapRenderer.currentMap, cave); // 12/17 cave-nebula：洞穴＝地下城規則或幾何（中控 12/17 之三）
    droneJob(data?.buffer);
    pulse?.load(); // 載圖中、剛載完的長格不算慢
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
    if (m.error) { jobStats.error = m.error; coarse(); return; }
    col = { ...pending, topR: m.topR, topMax: m.topMax, cover: m.cover }; pending = null;
    jobStats.buildMs = m.ms; jobStats.bytes = m.topR.byteLength; jobStats.maps++;
  };
  if (worker) worker.onerror = event => { event?.preventDefault?.(); jobStats.error = 'worker'; coarse(); }; // Worker 檔載不進來：等它也不會有回音
  // 細的柱高圖建不出來（沒有 Worker、Worker 出錯）：用上面那份每格最高點，8 格一塊、連鄰塊取最高（寬鬆的牆），自動探索與空拍機照樣能飛，不會按了沒反應
  function coarse() {
    if (!pending) return;
    const { W, H } = pending, cw = Math.ceil(W / 8), ch = Math.ceil(H / 8), block = new Float32Array(cw * ch).fill(-Infinity); let topMax = -Infinity;
    if (top) for (let y = 0; y * topW < top.length && y < H; y++) for (let x = 0; x < topW && x < W; x++) { const v = top[y * topW + x], k = (y >> 3) * cw + (x >> 3); if (v > -1e8 && v > block[k]) { block[k] = v; topMax = Math.max(topMax, v); } }
    const at = (x, y) => { let v = -Infinity; const i = Math.floor(x / 8), j = Math.floor(y / 8); for (let b = Math.max(0, j - 1); b <= Math.min(ch - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(cw - 1, i + 1); a++) v = Math.max(v, block[b * cw + a]); return v; };
    col = { ...pending, topR: null, topMax, coarse: at }; pending = null;
  }
  // G8L-211 自動探索：換圖時讀這城的烘焙表（主體＋門洞，約 1 KB；同 gfx-bake 的 manifest＋?v= 網址與時機，odin-gfx.mjs loadBake）。沒有表或讀不到：自動駕駛現場找高處當主體。
  let tableManifest = null; const tableStats = { map: null, subjects: 0, error: null };
  async function loadTable(id) {
    const name = String(MapRenderer.currentMap || '').replace(/\.(gat|rsw)$/i, '');
    try {
      tableManifest ??= fetch(`${TABLE_ROOT}manifest.json`).then(r => (r.ok ? r.json() : { maps: {} })).catch(() => ({ maps: {} }));
      const entry = (await tableManifest)?.maps?.[name];
      if (!entry?.file || id !== job) return;
      const t = decodeTable(await (await fetch(tableUrl(entry))).json());
      if (id !== job || !t) return;
      drone.table(t); tableStats.map = name; tableStats.subjects = t.subjects.length;
    } catch (error) { tableStats.error = String(error?.message ?? error).slice(0, 120); }
  }
  // 走動中的人（跟路人那一招用）：Legacy 自己的實體清單與走路路徑（EntityManager.js:85；EntityWalk.js:127-140 path／total／speed＝每格幾毫秒），往路徑終點的方向、每秒幾格
  function walkers() {
    const list = [];
    EntityManager.forEach(e => {
      if (e === Session.Entity || ![Entity.TYPE_PC, Entity.TYPE_NPC, Entity.TYPE_MOB].includes(e.objecttype) || e.action !== e.ACTION?.WALK || !(e.walk?.total >= 4) || !(e.walk.speed > 0)) return;
      const dx = e.walk.path[e.walk.total - 2] - e.position[0], dy = e.walk.path[e.walk.total - 1] - e.position[1], n = Math.hypot(dx, dy);
      if (n >= 3) list.push({ x: e.position[0], y: e.position[1], vx: ((dx / n) * 1000) / e.walk.speed, vy: ((dy / n) * 1000) / e.walk.speed, secs: (n * e.walk.speed) / 1000 });
    });
    return list;
  }
  function droneJob(buffer) {
    col = null; pending = null; job++; anims = [];
    drone.table(null); tableStats.map = null; void loadTable(job);
    if (!(buffer?.length > 0)) return;
    try {
      const t0 = performance.now(), W = Altitude.width, H = Altitude.height;
      if (!(W > 0 && H > 0)) return;
      // 水面：RSW 的水位（MapRenderer.water，World.js compile；GL 的 Y 往下為正，所以高＝−level），有水的圖才算（onGroundComplete 的 vertCount）。
      const water = MapRenderer.water?.vertCount > 0 && Number.isFinite(MapRenderer.water.level) ? -MapRenderer.water.level : -Infinity;
      const ground = new Float32Array(W * H), walk = [W, H, -1, -1], cw = Math.ceil(W / 8), lit = new Uint8Array(cw * Math.ceil(H / 8)); // lit：8 格一塊，有可走的格子
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        ground[y * W + x] = Altitude.getCellHeight(x, y);
        if (Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE) { if (x < walk[0]) walk[0] = x; if (y < walk[1]) walk[1] = y; if (x > walk[2]) walk[2] = x; if (y > walk[3]) walk[3] = y; lit[(y >> 3) * cw + (x >> 3)] = 1; }
      }
      const box = bounds(walk[2] >= 0 ? walk : [0, 0, W - 1, H - 1], W, H);
      let gMax = -Infinity, gMin = Infinity;
      for (let y = Math.floor(box.y0); y <= box.y1; y++) for (let x = Math.floor(box.x0); x <= box.x1; x++) gMax = Math.max(gMax, ground[y * W + x], water);
      for (let i = 0; i < ground.length; i++) if (ground[i] < gMin) gMin = ground[i]; // r2 ②：畫面不露白用的地面平面（全圖最低，保守）
      pending = { W, H, box, gMax, gMin: Number.isFinite(gMin) ? gMin : 0, water, lit, cw };
      if (!worker || jobStats.error === 'worker') { coarse(); return; }
      const t1 = performance.now(), copy = buffer.slice(); // 複製不轉移：odin-gfx.mjs 會留著 modelsData 晚點建頂點表
      jobStats.scanMs = Math.round(t1 - t0); jobStats.sliceMs = Math.round(performance.now() - t1);
      worker.postMessage({ id: job, buffer: copy, W, H, ground }, [copy.buffer, ground.buffer]);
    } catch (error) { jobStats.error = String(error?.message ?? error); coarse(); }
  }
  // 動畫模型（鐘塔、風車）不在合併頂點裡（MapLoader.js:675 另送 MAP_ANIMATED_MODEL，在 MAP_MODELS 之後）：收下時算世界盒子（boxesOf），包 add 不改 vendor。
  const addAnimated = AnimatedModels.add;
  AnimatedModels.add = function hookedAdd(gl, data) {
    try { anims = anims.concat(boxesOf(data.box, data.instances)); } catch { /* a model without a box: not solid */ }
    return addAnimated.call(this, gl, data);
  };
  let animAt = null, animOf = null; const animTop = (x, y) => { if (animOf !== anims) { animOf = anims; animAt = boxIndex(anims); } return animAt(x, y); };
  const animMax = () => anims.reduce((v, b) => Math.max(v, b[4]), -Infinity);
  function kind(x, y) { // 自動探索沒有烘焙表時的粗估（表在 odin-drone-auto.mjs decodeTable）
    const i = Math.floor(x / 8), j = Math.floor(y / 8); if (top && top[Math.round(y) * topW + Math.round(x)] - Altitude.getCellHeight(x, y) > 5) return 2;
    for (let b = j - 2; b <= j + 2; b++) for (let a = i - 2; a <= i + 2; a++) if (a >= 0 && a < col.cw && col.lit[b * col.cw + a]) return 0;
    return 1;
  }
  const drone = createDrone({ aspect: () => Renderer.width / Math.max(1, Renderer.height), auto: { createAutoPilot, walkers, recentOpen: () => readOpen(globalThis.localStorage), noteOpen: name => noteOpen(globalThis.localStorage, name) },
    world: () => (col ? { ground: (x, y) => Math.max(safe(() => Altitude.getCellHeight(x, y), 0), col.water), pillar: (x, y) => Math.max(col.coarse ? col.coarse(x, y) : pillarAt(col.topR, col.W, col.H, x, y), animTop(x, y)), topMax: Math.max(col.topMax, animMax()), box: col.box, gMax: col.gMax, gMin: col.gMin, map: { W: col.W, H: col.H }, kind } : null) });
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
  // 角色視角的鏡頭（進空拍機之前那一個，繞著人物現在的位置）：Legacy 的 zoom＝距離×2（見檔頭）；fov 給了就換成那個鏡片、距離照取景大小縮放
  function heroView(t, fov = before.fov) {
    if (fov === before.fov && before.angle[0] < LOOK.down) return tilt.at(before, t); // 進來之前玩家正抬著頭：回到那個角度
    const dist = (Math.max(1, (before.zoom - Camera.altitudeFrom) / 2) * Math.tan((before.fov * Math.PI) / 360)) / Math.tan((fov * Math.PI) / 360), f = forward(before.angle[1], before.angle[0]);
    return { eye: [t[0] - f[0] * dist, t[1] - f[1] * dist, t[2] - f[2] * dist], yaw: before.angle[1], pitch: before.angle[0], fov };
  }
  // 滑回角色視角（按鈕第三段、回到角色、Esc）：頁面立刻放開搖桿與按鈕，畫面再滑 1.4～2.8 秒；滑完由 droneFrame 收尾
  function droneLand(auto) {
    if (!before || drone.landing() || !drone.land(() => heroView(Session.Entity?.position ?? look.position))) return false;
    wanted = false; landed = auto; if (note) note.hidden = true;
    emit(false, auto);
    return true;
  }
  function droneStart(_tick) { // r3：時鐘改用 frameTime()，參數留著（呼叫端與既有變異錨點不動）
    const low = tilt.on() ? tilt.drawn() : null, back = drone.landing() ? drone.view() : low, t = Camera.target?.position ?? Session.Entity?.position; // back：正在滑回角色視角時又按下去、或正抬著頭，從畫面現在的樣子接
    if (!t) return false;
    if (!back || low) before = { angle: [...Camera.angle], angleFinal: [...Camera.angleFinal], zoom: Camera.zoom, zoomFinal: Camera.zoomFinal, fov: low ? LOOK.lens : Renderer.vFov };
    // town-auto：不硬切。空拍機從「同樣取景、45° 鏡片」的那一點起飛，畫面從角色視角的鏡片與距離滑過去（odin-drone.mjs slide）
    const from = back ?? { eye: heroView(t).eye, yaw: Camera.angle[1], pitch: Camera.angle[0], fov: Renderer.vFov };
    drone.start(back ? back.eye : heroView(t, DRONE.fov).eye, from.yaw, from.pitch, frameTime(), { eye: [...from.eye], yaw: from.yaw, pitch: from.pitch, fov: from.fov }); // r3：空拍機用畫面幀時間（見 droneFrame）
    drone.explore(true); // 按鈕第一段＝自動探索
    tilt.reset(); landed = false; fadeOff(); setVoid(true); emit(true);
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
    const told = drone.landing();
    drone.stop(); wanted = false; landed = auto; fadeBack(); fogDown(); setVoid(false);
    if (note) { note.hidden = true; clearTimeout(noteTimer); }
    if (before) { Camera.angle.set(before.angle); Camera.angleFinal.set(before.angleFinal); Camera.zoom = before.zoom; Camera.zoomFinal = before.zoomFinal; project(before.fov); before = null; }
    if (Session.Entity) Camera.setTarget(Session.Entity);
    if (!told) emit(false, auto); // 滑回時頁面已經知道了
  }
  const tops = (x, y) => { if (!top || x < 0 || y < 0 || x >= topW) return 0; const v = top[y * topW + x]; return v > -1e8 ? Math.max(0, v - safe(() => Altitude.getCellHeight(x, y), 0)) : 0; };
  const safe = (fn, fallback) => { try { const v = fn(); return Number.isFinite(v) ? v : fallback; } catch { return fallback; } };
  // 圖有多大（camera-polish 3）：原廠每畫完一個角色的身體就畫牠的附掛圖（EntityRender.js:130-131），那時 boundingRect 還是那張圖的像素（接著才換成螢幕座標，:313）——這時記下來，導演取景與「誰蓋住誰」用（換算與出處見 spriteSize）。
  // 掛在附掛圖管理器共用的 render：renderEntity 是每個實體自己帶一份（:1167），包原型不會被叫到，而且人形影子（odin-actor-shadow.mjs watch）也在包它。
  const bodies = new WeakMap(), owner = {}; entityAttachments.call(owner); const attached = Object.getPrototypeOf(owner.attachments), drawAttached = attached.render;
  attached.render = function renderMeasured(tick) {
    const e = this.entity, b = e.boundingRect;
    if (director?.on() && b.x2 > b.x1 && b.y1 > b.y2) { const at = Renderer.tick; let m = bodies.get(e); if (!m) bodies.set(e, m = { at, size: [0, 0] }); spriteSize(b, e.xSize, e.ySize, e.objecttype === Entity.TYPE_PC, m.size, at - m.at); m.at = at; }
    return drawAttached.call(this, tick);
  };
  const reel = createReel({ hero: () => Session.Entity?.position, bring: view => { const e = Session.Entity; if (!e?.position) return null; // 諸神黃昏斷界：出招時導演的鐘慢慢停、演完慢慢走（odin-strike-camera.mjs）；沒出招＝原樣。bring：主角整個留在畫面裡，鏡頭不鑽地
    const m = bring(view, [...e.position], bodies.get(e)?.size ?? SIZE.hero, Renderer.width / Math.max(1, Renderer.height)), x = view.eye[0] + m[0], y = view.eye[1] + m[1]; m[2] = Math.max(m[2], Math.min(0, safe(() => Altitude.getCellHeight(x, y), 0) + 0.5 - view.eye[2])); return m; } });
  // 畫面上活著的怪：Legacy 自己的實體清單（EntityManager.js:85 forEach；Entity.TYPE_MOB），正在倒下的不算（同原廠攻擊路徑 Engine/MapEngine/Entity.js:1431）。
  const mobs = () => { const list = []; EntityManager.forEach(e => { if (e.objecttype === Entity.TYPE_MOB && e.action !== e.ACTION.DIE && e.GID > 0) list.push({ id: e.GID, position: e.position }); }); return list; };
  director = reel.wrap(createHuntDirector({
    hero: () => Session.Entity, entity: id => EntityManager.get(id), selfId: () => Session.AID,
    mobs,
    ground: (x, y) => safe(() => Altitude.getCellHeight(x, y), 0),
    walkable: (x, y) => Boolean(Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE),
    size: () => [Altitude.width || 400, Altitude.height || 400],
    steady: () => reel.steady(), // 諸神黃昏斷界的圈正在縮：不換鏡、不離場（看不到主角、出事回主機照樣切；手指按下之後只剩出事會切）
    aspect: () => Renderer.width / Math.max(1, Renderer.height),
    indoor: () => DB.isIndoor(Camera.currentMap), cave: () => cave, hpLow: cinema.hooks.hpLow, hide: cinema.hooks.hide,
    blocked: () => OccluderFade.getStrength() >= 0.5, // 原廠的遮擋查詢（OccluderFade.js:150-160）：連續 75 ms 以上有地物在鏡頭與注視點之間
    pip: () => !reel.busy() && !tilt.on(), pov: () => !reel.busy() && !tilt.on(), // 霧出現後不離場、不進怪物視角：主角要在畫面裡；鏡頭正從玩家手上接回來也先不要
    panels: () => (!reel.busy() && !tilt.on() && guard.allowed(Renderer.tick) ? [0, 5, 3][pacer.level()] : 0), tops, body: id => bodies.get(id === 'hero' ? Session.Entity : EntityManager.get(id))?.size ?? null, // 漫畫分格的格數上限：順的 5 格、幀率低的 3 格（真的卡死由 guard 收回）
  }));
  // 投影：Legacy Renderer.resize 那一行（eyeProjection）；rect＝把畫面中心移到主格外接框的中心、以它的高為基準（分格時主畫布只露出主格）。
  let shifted = false;
  function project(fov, rect = null) { const p = panel(); Renderer.vFov = fov; eyeProjection(glMatrix.mat4.perspective, Camera.projection, fov, rect ? { ...p, ...rect } : p); shifted = Boolean(rect); }
  function write(view) {
    const c = legacyCamera(view, Camera.altitudeFrom);
    Camera.angle[0] = Camera.angleFinal[0] = c.pitch; Camera.angle[1] = Camera.angleFinal[1] = c.yaw; Camera.zoom = Camera.zoomFinal = c.zoom;
    look.position[0] = view.aim[0]; look.position[1] = view.aim[1]; look.position[2] = view.aim[2];
    if (Camera.target !== look) Camera.setTarget(look);
    Camera.position[0] = -view.aim[0]; Camera.position[1] = -view.aim[1]; Camera.position[2] = view.aim[2];
  }
  // 子畫面的小畫布：疊在 Legacy 畫布上、同一個父層（.combat-window 的直屬子元素；不吃煙燻玻璃的寫法同 #820，見 odin-eye.css .odin-hunt-pip）。
  // big：離場中擊殺的放大（0～1）；room：放大到底時的像素大小——開始放大那一刻貼圖就開到這麼大，之後每幀變大不重配（收起時才還）。
  function place(big = 0) {
    const canvas = Renderer.canvas, p = panel(), r = pipRect(p.width / Math.max(1, p.height), big);
    if (!pip) { pip = document.createElement('canvas'); pip.className = 'odin-hunt-pip'; pip.setAttribute('aria-hidden', 'true'); }
    if (pip.parentNode !== canvas.parentNode) canvas.after(pip);
    const w = Math.round(r[2] * p.width), h = Math.round(r[3] * p.height), dpr = Math.min(p.dpr || 1, 2);
    // R4：外框放在整數 CSS 像素（整數 dpr 時也是整數裝置像素），瀏覽器排版和 GL 貼內容用同一個位置（小數位置時 Chrome 的 1/64 精度與取整和 Math.round 差 1 像素）
    const lx = Math.round(r[0] * p.width), ly = Math.round(r[1] * p.height);
    if (pip.width !== Math.round(w * dpr) || pip.height !== Math.round(h * dpr)) { pip.width = Math.round(w * dpr); pip.height = Math.round(h * dpr); }
    Object.assign(pip.style, { left: `${canvas.offsetLeft + lx}px`, top: `${canvas.offsetTop + ly}px`, width: `${w}px`, height: `${h}px` });
    pipAt = [lx, ly, w, h]; // 外框（CSS px）；內容框在 second() 算
    const full = big > 0 ? pipRect(p.width / Math.max(1, p.height), 1) : null; pipRoom = full && [Math.round(full[2] * p.width) * dpr, Math.round(full[3] * p.height) * dpr];
  }
  // 全螢幕拖曳抬頭看天空（odin-look-stage.mjs）。world：地面、可走格、每格地物的頂與底（Worker 還沒算好就用 tops）；玩家的低視角期間黑地面不畫（同空拍機）、天空穹頂照畫、全清楚。
  const cell = (x, y) => (x < 0 || y < 0 || x >= Altitude.width || y >= Altitude.height ? -1 : y * Altitude.width + x);
  const around = { ground: (x, y) => (cell(Math.round(x), Math.round(y)) < 0 ? 1e6 : safe(() => Altitude.getCellHeight(x, y), 0)), walkable: (x, y) => Boolean(Altitude.getCellType(Math.round(x), Math.round(y)) & Altitude.TYPE.WALKABLE),
    cap: (x, y) => { const k = cell(Math.round(x), Math.round(y)); return k < 0 ? 0 : col?.cover ? col.cover.cap[k] / 4 : tops(Math.round(x), Math.round(y)); }, gap: (x, y) => { const k = cell(Math.round(x), Math.round(y)); return k < 0 || !col?.cover ? 99 : col.cover.gap[k] / 4; } };
  const tilt = installLook({ project: fov => project(fov), world: () => (Altitude.width > 0 ? around : null), solo: on => setVoid(on) });
  const directing = reel.directing; reel.directing = () => directing() || tilt.on(); // 斷界數怪（odin-strike-stage.mjs crowd）：鏡頭壓低時和導演在拍一樣，身邊的都算，不看在不在畫面裡——抬著頭也能斬
  const legacy = MapRenderer.onRender.bind(MapRenderer); let directed = null;
  // 每格白工第 3、4 條（g211-fps-actors）：畫不到的人和怪只走路、推進動作、出聲；小視窗、分格那一遍只畫看得到的。picking：滑鼠在畫面上、或人形影子沒裝成（舊影子照外框的高度拉長）才要每人的外框
  // 人形影子這一刻最長伸身高的幾倍：沒有燈時大家背的都是同一個太陽（月亮），照它的仰角；有燈時每個人背的不一樣，用上限。平衡器收掉、省電、關著就沒有
  function casting() { const l = light(), lamps = l?.lamps.length; if (!l?.on || !((balance?.amount('shadow') ?? 1) > 0)) return null; const c = lamps ? null : pickCast([0, 0, 0], { dir: l.sun, power: 1 }, []); return { reach: lamps ? ACTOR_SHADOW.reach : c ? Math.hypot(c.dx, c.dz) : 0, most: ACTOR_SHADOW.most, toward: p => (lamps ? [pickCast([0, 0, 0], { dir: l.sun, power: 1 }, []), pickCast([p[0] + 0.5, -p[2], p[1] + 0.5], null, l.lamps)] : [c]).filter(Boolean) }; } // toward：站在 p 的人影子會往哪倒（日月、最亮的那盞燈）
  const actors = installActorView({ EntityManager, Entity, EntityComposer, SpriteRenderer, SpriteBatch, Client, Camera, Session, rest: true, shadow: casting, picking: () => !Number.isNaN(Mouse.screen.x) || !light() });
  installActorStill({ Entity, Camera, Session, Client, SpriteBatch, SpriteRenderer, Damage }); // 動作圖沒換就沿用、亮度與環境色隔幾格問
  const alike = installActorSame({ EntityComposer, SpriteRenderer, Camera, Session }); // 玩家的圖層沒變就不重抓；小視窗各記自己的合成圖（以前和主畫面共用一張，開著時每格互相蓋掉重拼）
  // 多跑的那一次：跳過 §8.4 表列的副作用（暫時換成空函式，畫完還原；和包 Sky.render、Damage.render 同一種做法，不改 vendor）。
  const SKIPS = [[Effects, 'spam'], [Sounds, 'render'], [OccluderFade, 'beginFrame'], [OccluderFade, 'renderQuery'], [MemoryManager, 'clean'], [PostProcess, 'prepare'], [PostProcess, 'render']]; // renderQuery：遮擋查詢只問主畫面的機位
  // 小視窗打洞（camera-polish 5；使用者 12/22 要小視窗留久一點，樹多的圖卻整格都是樹葉）：原廠的遮蔽淡化（點陣打洞，Renderer/Map/OccluderFade.js）只認主畫面的視線；子畫面那一遍換成它自己的眼睛，
  // 擋在它和主角之間的樹、屋頂就透過去。半徑比主畫面小（玩家的設定是給六十格外的俯視用的，小視窗離主角才十格半）。主畫面、遮擋查詢都不動。
  const eyeOf = glMatrix.mat4.create(), HOLE = [[OccluderFade, 'opaqueMode', () => OccluderFade.MODE.DITHER], [OccluderFade, 'needsBlendPass', () => false], [OccluderFade, 'setUniforms', (g, u, mode) => {
    glMatrix.mat4.invert(eyeOf, Camera.modelView); g.uniform1i(u.uOccluderFadeMode, mode); g.uniform3f(u.uOccluderFadeEye, eyeOf[12], eyeOf[13], eyeOf[14]); g.uniform3fv(u.uOccluderFadeFocus, Camera.focus);
    g.uniform1f(u.uOccluderFadeRadius, 3.5); g.uniform1f(u.uOccluderFadeOpacity, 0.1); g.uniform1f(u.uOccluderFadeStrength, 1); const h = Session.Entity?.position; if (h && u.uG8lHero) g.uniform3f(u.uG8lHero, h[0] + 0.5, -h[2], h[1] + 0.5); }]];
  // 遮蔽淡化與遮擋查詢看的是主角（原廠的本意，OccluderFade.js:3-13「鏡頭和玩家之間」）：Legacy 的 focus＝鏡頭的目標，導演把目標設成注視點（常是主角和怪的正中間），柱子擋在那一點就會當成看不到主角、一直換鏡。
  // 不是離場時換回他的胸口，洞也開在他身上（同 odin-look-stage.mjs）；子畫面那一遍的注視點本來就是他。
  const beginFade = OccluderFade.beginFrame; let gaze = false; // oxlint-disable-line typescript/unbound-method -- saved original, called back with .apply(this)
  OccluderFade.beginFrame = function (...a) { const h = gaze && Session.Entity?.position; if (h) { Camera.focus[0] = h[0] + 0.5; Camera.focus[1] = -(h[2] + 0.8); Camera.focus[2] = h[1] + 0.5; } return beginFade.apply(this, a); };
  const nothing = () => {}, HOLED = [...SKIPS, ...HOLE]; // 兩張表各建一次重用
  // target：這一格的鍵（子畫面的外框、小格）；dest：畫進它的哪一塊 [x, y, w, h]（像素）；aspect 就是 w÷h。子畫面與漫畫的小格都走這一條。
  // place：注視點落在格內哪裡（預設正中）＝投影中心移過去（等於鏡頭平移，不改透視；DESIGN-B §5.6.5 規則 3）。
  // room：漫畫小格變形完會到的框（odin-hunt-panes.mjs take）。
  function second(view, tick, gl, target, dest, place = [0.5, 0.5], room = null) {
    const canvas = Renderer.canvas, dpr = canvas.width / Math.max(1, panel().width), w = Math.min(canvas.width, Math.max(1, Math.round(dest[2]))), h = Math.min(canvas.height, Math.max(1, Math.round(dest[3])));
    const skips = target === pip && OccluderFade.isActive() ? HOLED : SKIPS, kept = skips.map(([owner, name]) => owner[name]);
    skips.forEach(([owner, name, own]) => { owner[name] = own ?? nothing; });
    // 直接畫在預設緩衝的左下角、只有這一格那麼大（剪裁框擋住清屏與畫），拷走之後主畫面照常整張重畫。手機的畫布沒有深度（phone-std 8c）：畫在主畫面等一下要用的那張場景緩衝
    const from = scene(gl), glState = trackGlState(gl);
    // FPS-4 e：先整張清、再開剪裁框（主畫面等一下整張重畫）。開了剪裁框才清，手機的分塊顯示卡要先把整張舊畫面讀回來，只為了留住框外；畫完深度沒人要，也不必存。
    PostProcess.prepare = g => { g.bindFramebuffer(g.FRAMEBUFFER, from); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT); g.viewport(0, 0, w, h); g.enable(g.SCISSOR_TEST); g.scissor(0, 0, w, h); };
    try { write(view); Renderer.vFov = view.fov; eyeProjection(glMatrix.mat4.perspective, Camera.projection, view.fov, { width: w, height: h, cx: place[0] * w, cy: place[1] * h, scaleH: h }); shifted = true; glState.aside = true; actors.pane(true); alike.view(target); legacy(tick, gl); }
    finally { glState.aside = false; actors.pane(false); alike.view(null); gl.disable(gl.SCISSOR_TEST); skips.forEach(([owner, name], i) => { owner[name] = kept[i]; }); }
    if (from) { gl.bindFramebuffer(gl.FRAMEBUFFER, from); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); }
    // R4：拷進這一格自己的貼圖，主畫面畫完再貼回（odin-hunt-panes.mjs）。
    // 子畫面的版面框：瀏覽器把外框對齊整數裝置像素，再內縮 2 px 線（odin-eye.css .odin-hunt-pip：border-box）＝舊畫布放大到的內容框
    const b = pipAt?.map(v => v * dpr), bx = b && Math.round(b[0]), by = b && Math.round(b[1]);
    const R = target === pip ? [bx + 2 * dpr, by + 2 * dpr, Math.round(b[0] + b[2]) - bx - 4 * dpr, Math.round(b[1] + b[3]) - by - 4 * dpr] : [0, 0, canvas.width, canvas.height];
    panes.take(gl, target, [0, canvas.height - h, w, h], dest, [target.width, target.height], R, from, room ?? (target === pip && pipRoom ? [0, 0, ...pipRoom] : null));
    if (target === pip) panes.show(pip, [[R[0], R[1]], [R[0] + R[2], R[1]], [R[0] + R[2], R[1] + R[3]], [R[0], R[1] + R[3]]], [R[0], R[1], R[0] + R[2], R[1] + R[3], 4 * dpr]); // 內圓角＝6 px 外圓角減 2 px 線
    drawn++;
  }
  // ---- 漫畫分格（第 2 包，DESIGN-B §5.6.7）：每個小格一個全畫面大小的座標（R4 起不再是 2D 畫布：貼圖在 odin-hunt-panes.mjs），用那一格的四邊形貼回主畫布；
  // 一張疊層畫格間距（米白，5 px）與格緣（深色 2 px）。主格就是 Legacy 的主畫布（投影中心移到主格）。疊層的寫法同子畫面（不吃煙燻玻璃，odin-eye.css）。
  // M21（g211-mem-idle R4）：退出沉浸時格框疊層縮成 0×0（全畫面 RGBA，iPhone 2x 約 5 MB）；下次分格 comicLayers 換回大小、lastPolys 已空所以重畫。
  const cells = [], drawnRole = []; let frameLayer = null, rr = 0, comicShown = false, lastPolys = '', cellPolys = null;
  const layer = cls => { const c = document.createElement('canvas'); c.className = cls; c.setAttribute('aria-hidden', 'true'); return c; };
  const dropCells = () => { const g = Renderer.getContext(); for (const c of cells) panes.drop(g, c); };
  function comicLayers(count) {
    const canvas = Renderer.canvas, p = panel(), dpr = Math.min(p.dpr || 1, 2), W = Math.round(p.width * dpr), H = Math.round(p.height * dpr);
    while (cells.length < count) cells.push({ width: 0, height: 0 });
    for (const c of cells) { c.width = W; c.height = H; }
    frameLayer ??= layer('odin-hunt-comic-frame');
    for (const c of [frameLayer]) {
      if (c.parentNode !== canvas.parentNode) canvas.after(c);
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      Object.assign(c.style, { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${p.width}px`, height: `${p.height}px` });
    }
  }
  (PostProcess.sceneReaders ??= []).push(() => pipShown || comicShown); // 有子畫面的格：主畫面照舊先畫到別張（乾玻璃提早算的那一半讀 Camera，這時還是子畫面的機位，光暈會跑掉）
  function comicHide() { cellPolys = null; if (!comicShown) return; comicShown = false; if (frameLayer) frameLayer.hidden = true; dropCells(); drawnRole.length = 0; lastPolys = ''; }
  const spread = (c, poly, pad = 0) => { const [x0, y0, x1, y1] = bbox(poly); return [x0 * c.width - pad, y0 * c.height - pad, Math.max(1, (x1 - x0) * c.width) + 2 * pad, Math.max(1, (y1 - y0) * c.height) + 2 * pad]; }; // 四邊形的外接框 [x, y, w, h]（小格自己的座標）
  function comicDraw(comic, tick, gl) {
    const p = panel(), n = comic.panels.length, polys = comic.panels.map(x => inset(x.poly, 2.5, p.width, p.height));
    comicLayers(n - 1);
    if (!comicShown) { comicShown = true; dropCells(); drawnRole.length = 0; }
    frameLayer.hidden = false;
    const key = JSON.stringify(polys);
    if (key !== lastPolys) { // 格間距與格緣：整張塗米白，挖掉每一格（內縮後的）四邊形，再描格緣
      lastPolys = key; const g = frameLayer.getContext('2d'), W = frameLayer.width, H = frameLayer.height, k = W / Math.max(1, p.width);
      g.clearRect(0, 0, W, H); g.fillStyle = '#f4f1e6'; g.fillRect(0, 0, W, H);
      const path = poly => { g.beginPath(); poly.forEach(([x, y], i) => (i ? g.lineTo(x * W, y * H) : g.moveTo(x * W, y * H))); g.closePath(); };
      g.globalCompositeOperation = 'destination-out'; for (const poly of polys) { path(poly); g.fill(); }
      g.globalCompositeOperation = 'source-over'; g.strokeStyle = '#17130f'; g.lineWidth = 2 * k; for (const poly of polys) { path(poly); g.stroke(); }
      if (n === 1) g.clearRect(0, 0, W, H); // 合回一格：沒有格框
    }
    // 每幀畫一格（DESIGN-B §5.6.6）：先畫剛換了拍什麼的格，否則輪流；幀率低時一幀畫兩格，每格仍有每秒 15 次以上（pacer.cells）。
    for (let k = n > 1 ? pacer.cells(n - 1) : 0; k > 0; k--) {
      let i = comic.panels.findIndex((x, j) => j > 0 && x.view && drawnRole[j] !== x.role);
      if (i < 0) i = 1 + (rr++ % (n - 1));
      const x = comic.panels[i], c = cells[i - 1], goal = LAYOUTS[comic.id]?.panels[i]?.poly; // goal：變形完的樣子；多留 6 像素：剛長出來的細格內縮 2.5 px（兩倍密度）會翻到框外一點
      if (x?.view && c) { second(x.view, tick, gl, c, spread(c, polys[i]), x.place, goal ? spread(c, goal, 6) : null); drawnRole[i] = x.role; }
    }
    const CW = Renderer.canvas.width, CH = Renderer.canvas.height; // 這一幀每格露出的四邊形（舊 clip-path 同一個），沒有的格不貼
    cells.forEach((c, i) => panes.show(c, i < n - 1 ? polys[i + 1].map(([x, y]) => [x * CW, y * CH]) : null, null, -i)); // 第 1 格最後貼（最上面），同舊的 DOM 順序
    cellPolys = polys.slice(1, Math.min(n, cells.length + 1));
    const [x0, y0, x1, y1] = bbox(comic.panels[0].poly), [px, py] = comic.panels[0].place ?? [0.5, 0.5]; // 主格的投影：注視點放在主格外接框的 place、以框高為基準
    return { cx: (x0 + (x1 - x0) * px) * p.width, cy: (y0 + (y1 - y0) * py) * p.height, scaleH: Math.max(1, (y1 - y0) * p.height) };
  }
  // Legacy 每幀的繪製（地圖載入時註冊的就是這個屬性，MapRenderer.js:253、:647）：先讓導演寫這一幀的相機，需要時先畫子畫面，再畫主畫面。
  // 空拍機的一幀：不能探索了（掛機、另一裝置）就結束、鏡頭回人物（PLAN §5.2 結束條件 5）；否則碰撞解算後的眼睛寫進 Legacy Camera，
  // 鏡片 45°、遠裁面跟著高度上限放大（PLAN §3.3；只改投影的遠裁面兩格）。
  // 這一幀的畫面時間：Legacy _render 記的 rAF 時間戳（Renderer.js:344、:384-387；有限幀時是節拍器排的那一拍）。rAF 沒給時間（Date.now 備援，值 > 1e11）就用 performance.now。
  const frameTime = () => { const t = Renderer._lastFrameTime; return t > 0 && t < 1e11 ? t : performance.now(); };
  function droneFrame() {
    if (!exploring() && !drone.landing()) { droneEnd(true); return false; }
    // r3（12/09 使用者「一直卡頓」、中控「與 Legacy 畫面更新同步」）：Renderer.tick 是 Date.now（Renderer.js:395，毫秒取整），16／17 ms 交錯讓每幀步長差 ±6%，
    // 轉向時逐幀角加速度在 0 上下跳。改用這一幀的畫面時間（frameTime）：步長跟畫面更新一致。tick 本身照舊給導演、霧與其他 Legacy 事件。
    const out = drone.frame(frameTime());
    if (!out) return false;
    if (out.done) { droneEnd(false); return false; } // 滑到了：這一幀就是角色視角
    write(out.view); project(out.view.fov); farClip(Camera.projection, DRONE.near, out.far);
    const [x, y, h] = out.view.eye; fogUp(Math.max(0, h - safe(() => Altitude.getCellHeight(x, y), 0)));
    if (out.notice) notice();
    return true;
  }
  // R4：Legacy 的 DOM 疊層（名字、血條、技能名、對話泡泡；EntityOverlay，z-index 0）以前被子畫面與小格的 2D 畫布（z-index 2）蓋住；
  // 現在它們畫在主畫布裡，疊層就在那些地方挖洞（evenodd 路徑，同舊畫布的範圍：子畫面整個外框、小格的四邊形）。主畫布自己有裁切（揭露中）時不挖。
  function holes() {
    const layer = EntityOverlay.layer, own = Renderer.canvas.style.clipPath, p = panel();
    if (!layer) return;
    const list = (cellPolys ?? []).map(q => q.map(([x, y]) => [x * p.width, y * p.height]));
    if (pipShown && pipAt) { const [x, y, w, h] = pipAt; list.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]); }
    const path = list.length && (!own || own === 'none') ? `path(evenodd, "M0 0H${p.width}V${p.height}H0Z${list.map(q => `M${q.map(([x, y]) => `${+x.toFixed(2)} ${+y.toFixed(2)}`).join('L')}Z`).join('')}")` : '';
    if (layer.dataset.holes !== path) { layer.dataset.holes = path; layer.style.clipPath = path || own; }
  }
  const shots = [], AWAY_MS = 1000; let paintedAt = -Infinity;
  // 畫質平衡器（odin-balance.mjs）：每幀一次；怪數只數活著的（同 director mobs）
  const pulse = balance ? feedBalance(balance, { storm, strike: cast, loading, mobs: () => mobs().length }) : null;
  MapRenderer.onRender = function huntRender(tick, gl) {
    // FPS-4 g（12/23 切頁不畫）：迴圈、事件照跑，只跳過畫。一秒還是畫一格：怪離場、特效與數字演完、檔案快取，原廠都是在畫的時候收的，完全不畫會一直積。沒畫的那幾格不算慢（minimapFrame 的 balance.hold、lastTick 歸零）
    if (away() && tick >= paintedAt && tick - paintedAt < AWAY_MS) { lastTick = 0; return undefined; }
    paintedAt = tick;
    if (reel.skipped()) lastTick = 0; // 斷界定格過：回來的第一格隔了好幾秒，不是卡（平衡器那邊由 odin-rbl-stage.mjs minimapFrame 說）
    pulse?.frame();
    const flown = drone.on() && droneFrame();
    if (tilt.finger() && director.on()) director.hold(tick); // 手指還按著（沒在動也算）：導演不回來
    const show = director.on() ? director.frame(tick) : null; // 空拍機開著時導演是關的（set 只開其中一個）
    tilt.begin(tick, flown || show ? 'theirs' : director.on() ? 'held' : '');
    setAir((director.on() || tilt.on()) && !cave); setDeep(0); // camera-polish 2：狩獵沉浸、玩家抬頭看時遠處淡進天空；一般俯視、城鎮空拍機、洞穴不加
    alike.tally(lastTick); if (balance?.pinned) diary.rest(); else if (lastTick) diary.frame(tick, tick - lastTick, comicWas, busy()); // 每一幀（comicWas：上一幀是分格；導演關著時 set 已歸 false）
    if (flown) { if (pip && pipShown) { pipShown = false; pip.hidden = true; } comicHide(); }
    else if (show) {
      if (resumed) { resumed = false; guard.quiet(tick); }
      if (lastTick && guard.sample(tick - lastTick, tick, comicWas)) { director.fold(tick); diary.note('fold'); }
      if (comicWas !== Boolean(show.comic)) diary.note(show.comic ? 'comicStart' : 'comicEnd');
      comicWas = Boolean(show.comic);
      if (lastTick) pacer.sample(tick - lastTick, tick);
      if (show.pip && firstPip) { firstPip = false; diary.mark('step', 'pip1'); }
      if (show.pip) { place(show.pipBig); second(show.pip, tick, gl, pip, [0, 0, pip.width, pip.height]); pip.style.opacity = show.pipAlpha; panes.fade(pip, show.pipAlpha); }
      if (pip && pipShown !== Boolean(show.pip)) { pipShown = Boolean(show.pip); pip.hidden = !pipShown; }
      if (show.comic && firstComic) { firstComic = false; diary.mark('step', 'comic1'); }
      const rect = show.comic ? comicDraw(show.comic, tick, gl) : null;
      if (!show.comic) comicHide();
      if (show.lift > 0) fogUp(show.lift); else if (!drone.on()) fogDown(); // 洞穴俯瞰：霧往後推（同空拍機 fogUp；Legacy 的霧從眼睛算，飛高了地面全在霧裡）
      setDeep(Math.min(1, Math.max(0, show.lift) / 15)); // camera-polish 6：洞穴俯瞰的主畫面（小視窗那一遍已經畫完，照舊）
      write(show.main);
      if (rect || shifted) project(show.main.fov, rect); else lens(show.main.fov);
      if (tilt.on()) { const v = tilt.give(show.main, show.cut, reel.state().pace); write(v); lens(v.fov); } // 導演剛從玩家手上接回來：路上畫的是兩邊之間的畫面
    } else { if (pip && pipShown) { pipShown = false; pip.hidden = true; } comicHide(); if (shifted) project(Renderer.vFov); }
    gaze = Boolean(show) && !show.flying; if (!flown && !show) warmUp(tick);
    lastTick = tick;
    if (unseen?.on) unseen.next(panes.covers(pipShown ? null : pip), gl.drawingBufferWidth, gl.drawingBufferHeight); // 小格、小視窗等一下整個蓋掉的地方，主畫面不畫（odin-unseen.mjs；預設關）
    const out = legacy(tick, gl); tilt.end();
    if (!pipShown) panes.drop(gl, pip); // 子畫面收起：刪它的貼圖
    panes.draw(gl); // R4：主畫面整幀（含後製）畫完，子畫面與小格貼回同一張畫布
    holes();
    for (const take of shots.splice(0)) take(); // phone-std 8c：畫布不留拷貝，拍照只能在畫完這一格的當下讀
    crown?.draw(gl); // 頭上的驚嘆號（odin-story-marks.mjs，伺服器開著劇情才裝）：照片裡沒有，圓鈕蓋得住
    keys.draw(gl); // 浮在畫面上的圓鈕底下那一小塊毛玻璃（odin-key-glass.mjs）：排在拍照後面，照片裡沒有
    return out;
  };
  return {
    on: () => wanted, reel,
    pose(fn) { directed ??= director.frame; director.frame = fn ? function (...a) { const show = directed.apply(this, a); return show && fn(show); } : directed; }, // 測試頁（phone-lab ?ab=covered）：導演的每一格換成固定的擺法；null＝照導演的。平常不叫
    crown(part) { crown = part; }, drawn(fn) { shots.push(fn); }, // 下一格畫完的當下叫一次（畫布這時有整張畫面）
    ridge: cinema.ridge, warm: gl => { cinema.warmSky(gl); unseen?.warm(gl); }, // 舞台 boot（logo 期間）叫一次
    contextRestored() { pulse?.load(); panes.lost(); unseen?.contextRestored(); keys.lost(); crown?.lost(); cinema.contextRestored(); }, // G8L-211 iphone-hang（接 #911 換新 WebGL 環境，odin-rbl-stage parts）：分格 handle 作廢、景深與天空重建
    flying: () => drone.on(),
    landed: () => { const was = landed; landed = false; return was; },
    // 沉浸鈕（PLAN §5.2）：城鎮＋可探索 → 空拍機；否則 → 狩獵導演（現狀）。關：兩者都結束。
    // cut：不滑、立刻還原（離開全螢幕、關眼）。
    set(on, tick = Renderer.tick, cut = false) {
      if (cut && drone.on()) { droneEnd(false); return; }
      if (Boolean(on) === wanted) return;
      if (on && drone.on() && !exploring()) droneEnd(false); // 還在滑回來就去打怪了
      wanted = Boolean(on);
      if (on && exploring() && droneStart(tick)) return;
      if (!on && drone.on()) { if (!droneLand(false)) droneEnd(false); return; }
      if (on) { diary.mark('enterPress', 'press'); firstPip = firstComic = true; pulse?.enter(); } // 按下當下、任何配置之前（iphone-hang 17:15）
      tilt.reset(); director.set(on, tick); if (on) diary.mark('step', 'director');
      cinema.set(Boolean(on)); if (on) diary.mark('step', 'cinema');
      guard.reset(); comicWas = false;
      if (on) { diary.note('enter'); panes.prepare(Renderer.getContext()); diary.mark('step', 'panes'); } else diary.note('exit'); // prepare：先送出合成著色器的編譯（odin-hunt-panes.mjs start）
      if (!on) { fogDown(); if (pip) { pip.hidden = true; pipShown = false; } comicHide(); if (frameLayer) frameLayer.width = frameLayer.height = 0; panes.drop(Renderer.getContext()); if (shifted) project(Renderer.vFov); if (Session.Entity) Camera.setTarget(Session.Entity); }
    },
    // 空拍機開著時給頁面的操作面（搖桿、升降、回到角色；odin-explore.mjs、odin-fullscreen.mjs），沒開是 null。
    // 體感（drone-gyro）：turn 加進雲台目標（同拖曳），gyro(靈敏度) 給一支手機的換算器（純計算在 odin-drone.mjs，頁面不另外 import）。
    // auto／explore：按鈕三段（自動 → 主動）；自動中 stick、lift 不作用，turn、look、zoom 只換視角。
    pad: () => (drone.on() && !drone.landing() ? { auto: () => drone.exploring(), explore: on => { drone.explore(on); emit(true); }, stick: (x, y) => drone.stick(x, y), lift: v => drone.lift(v), home: () => { if (!droneLand(true)) droneEnd(true); }, turn: (dy, dp) => drone.turn(dy, dp), level: () => drone.level(), gyro: createGyro, GYRO } : null),
    // 單指拖曳與雙指（舞台的 cameraLook／cameraZoom 先問這裡）：空拍機開著就是它的轉向與推拉，回 true。
    heading: () => (wanted || drone.on() ? null : tilt.heading()), follow: (deg, on) => tilt.follow(deg, on), // 搖桿帶動鏡頭（odin-stick-follow.mjs）：沉浸與空拍機開著時沒有
    look(x, y) { if (!drone.on()) return false; drone.look(x, y, Renderer.width); return true; },
    zoom(px) { if (!drone.on()) return false; drone.dolly(px); return true; },
    map(tick, teleport) { if (teleport) pulse?.hold(3000); else pulse?.load(); droneEnd(true); tilt.reset(); director.map(tick, teleport); guard.quiet(tick); }, // 伺服器換圖或傳送人物 → 鏡頭回人物（PLAN §5.3 狀態表）
    event: (event, tick) => director.event(event, tick),
    hold: tick => director.hold(tick), heroUv: () => tilt.uv(),
    frame: tick => cinema.frame(tick), // 每幀畫完之後：鏡片與景深（焦點在誰由導演逐鏡給，含 dir）
    // camera：r2 量測用，Legacy 這一幀實際用的 modelView／projection（量測腳本自己反推水平線傾角與畫面空白，不經空拍機的計算）。
    diagnostics: () => ({ keys: keys.diagnostics(), drone: { ...drone.diagnostics(), table: { ...tableStats }, coarse: Boolean(col?.coarse), camera: drone.on() ? { mv: Array.from(Camera.modelView), pj: Array.from(Camera.projection) } : null, ready: Boolean(col), topMax: col?.topMax ?? null, animated: anims.length, box: col?.box ?? null, gMax: col?.gMax ?? null, W: col?.W ?? null, H: col?.H ?? null, worker: Boolean(worker), ...jobStats }, immersive: { ...director.diagnostics(Renderer.tick), pipLevel: pacer.level(), pipDrawn: drawn, pipShown, panes: panes.count(), paneBytes: panes.bytes() }, ...cinema.diagnostics() }),
  };
}
