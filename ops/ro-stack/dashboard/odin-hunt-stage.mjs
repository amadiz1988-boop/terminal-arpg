// G8L-211 狩獵沉浸正式版 第 1 包：導演（odin-hunt-director.mjs）接到 Legacy 的那一層。舞台（odin-rbl-stage.mjs）只裝這一個；舊版導演
// （odin-immersive.mjs、odin-film.mjs）封存不呼叫。共用底層沿用 odin-cinema-stage.mjs 的天空、傷害數字縮放、景深、鏡片（film: false）。
// 原廠對照：
//   寫相機：Legacy 的 Camera.update（Renderer/Camera.js:503-551）每幀從 target.position、angle、zoom 組 modelView；導演的「鏡頭位置＋注視點」
//     換算成它讀的三個量（轉角、俯仰、zoom＝距離×2，借鏡 g211-cinema-b-design/tools/shoot.mjs:113-117 的 camOf，試拍 60 張都用這條式子），
//     現值與目標值一起寫（同 Camera.init :275-282 的「一次到位」），所以 Legacy 自己的緩動沒有東西可追，防暈上限由導演算、寫出去就是畫出來的。
//   子母畫面：Legacy 只有一個 Camera、一張畫布、一個把更新與繪製寫在一起的 MapRenderer.onRender（MapRenderer.js:311-427），沒有多視窗。
//     不改 vendor：同一幀把 onRender 多跑一次、先換相機，畫完 drawImage 到疊在上面的小畫布（借鏡 shoot.mjs:69-90 的 paneRender；DESIGN-B §8.4）。
//     多跑那一次要跳過的副作用照 §8.4 的表：Effects.spam（地圖特效加倍）、Sounds.render、OccluderFade.beginFrame（跨幀累積的遮蔽淡化）、
//     MemoryManager.clean；景深那一次全清楚、降級取樣只算主畫面（cinema.sharp）。主畫面一定最後畫（實體頭上的 DOM 跟最後一次的相機）。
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
import MemoryManager from './vendor/rbl/Core/MemoryManager.js';
import Models from './vendor/rbl/Renderer/Map/Models.js';
import glMatrix from './vendor/rbl/Utils/gl-matrix.js';
import DB from './vendor/rbl/DB/DBManager.js';
import { installCinema, reducedMotion } from './odin-cinema-stage.mjs';
import { createHuntDirector, createPipPacer, legacyCamera, pipCrop, pipRect, eyeProjection } from './odin-hunt-director.mjs';
import { inset, bbox } from './odin-hunt-comic.mjs';

// lens(fov)：舞台的鏡片（Legacy vFov，只重算投影）。panel()：舞台的畫面 { width, height, dpr, cx, cy, scaleH }。
export function installHunt({ lens, panel }) {
  let director = null;
  const cinema = installCinema({ director: () => director, lens, film: false });
  const pacer = createPipPacer(), look = { position: [0, 0, 0] };
  let pip = null, pipShown = false, lastTick = 0, drawn = 0;
  // 第 2 包：每格地物最高點（原廠 MAP_MODELS 的模型頂點：Loaders/MapLoader.js:601 送出、Renderer/Map/Models.js:87-104 收下的同一份 buffer，
  // 每個頂點 9 個 float、前 3 個是世界座標 [x, −高, y]，同 Altitude.js:219 的換算）。導演用它判樹冠與近物（tops），取代「可走格估」。包 init 不改 vendor。
  let top = null, topW = 0;
  const init = Models.init;
  Models.init = function hookedInit(gl, data) {
    try {
      const b = data?.buffer; let w = 0, h = 0;
      for (let i = 0; i + 2 < (b?.length ?? 0); i += 9) { w = Math.max(w, Math.round(b[i]) + 1); h = Math.max(h, Math.round(b[i + 2]) + 1); }
      top = w > 0 && w <= 2048 && h <= 2048 ? new Float32Array(w * h).fill(-1e9) : null; topW = w;
      if (top) for (let i = 0; i + 2 < b.length; i += 9) { const x = Math.round(b[i]), y = Math.round(b[i + 2]); if (x >= 0 && y >= 0) { const k = y * w + x; if (-b[i + 1] > top[k]) top[k] = -b[i + 1]; } }
    } catch { top = null; }
    return init.call(this, gl, data);
  };
  const tops = (x, y) => { if (!top || x < 0 || y < 0 || x >= topW) return 0; const v = top[y * topW + x]; return v > -1e8 ? Math.max(0, v - safe(() => Altitude.getCellHeight(x, y), 0)) : 0; };
  const safe = (fn, fallback) => { try { const v = fn(); return Number.isFinite(v) ? v : fallback; } catch { return fallback; } };
  director = createHuntDirector({
    hero: () => Session.Entity, entity: id => EntityManager.get(id), selfId: () => Session.AID,
    // 畫面上活著的怪：Legacy 自己的實體清單（EntityManager.js:85 forEach；Entity.TYPE_MOB），正在倒下的不算（同原廠攻擊路徑 Engine/MapEngine/Entity.js:1431）。
    mobs: () => { const list = []; EntityManager.forEach(e => { if (e.objecttype === Entity.TYPE_MOB && e.action !== e.ACTION.DIE && e.GID > 0) list.push({ id: e.GID, position: e.position }); }); return list; },
    ground: (x, y) => safe(() => Altitude.getCellHeight(x, y), 0),
    walkable: (x, y) => Boolean(Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE),
    size: () => [Altitude.width || 400, Altitude.height || 400],
    aspect: () => Renderer.width / Math.max(1, Renderer.height),
    reduced: reducedMotion, indoor: () => DB.isIndoor(Camera.currentMap), hpLow: cinema.hooks.hpLow, hide: cinema.hooks.hide, pip: () => pacer.available(),
    blocked: () => OccluderFade.getStrength() >= 0.5, // 原廠的遮擋查詢（OccluderFade.js:150-160）：連續 75 ms 以上有地物在鏡頭與注視點之間
    panels: () => [0, 5, 3, 0][pacer.level()], tops, // 漫畫分格的格數上限照子畫面同一個量幀器（DESIGN-B §5.6.6：每幀最多多畫一格；降一級只剩 3 格、每 3 幀一次；再降不出）
  });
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
  function place() {
    const canvas = Renderer.canvas, p = panel(), r = pipRect(p.width / Math.max(1, p.height));
    if (!pip) { pip = document.createElement('canvas'); pip.className = 'odin-hunt-pip'; pip.setAttribute('aria-hidden', 'true'); }
    if (pip.parentNode !== canvas.parentNode) canvas.after(pip);
    const w = Math.round(r[2] * p.width), h = Math.round(r[3] * p.height), dpr = Math.min(p.dpr || 1, 2);
    if (pip.width !== Math.round(w * dpr) || pip.height !== Math.round(h * dpr)) { pip.width = Math.round(w * dpr); pip.height = Math.round(h * dpr); }
    Object.assign(pip.style, { left: `${canvas.offsetLeft + r[0] * p.width}px`, top: `${canvas.offsetTop + r[1] * p.height}px`, width: `${w}px`, height: `${h}px` });
    return w / Math.max(1, h);
  }
  const legacy = MapRenderer.onRender.bind(MapRenderer);
  // 多跑的那一次：跳過 §8.4 表列的副作用（暫時換成空函式，畫完還原；和包 Sky.render、Damage.render 同一種做法，不改 vendor）。
  const SKIPS = [[Effects, 'spam'], [Sounds, 'render'], [OccluderFade, 'beginFrame'], [OccluderFade, 'renderQuery'], [MemoryManager, 'clean']]; // renderQuery：遮擋查詢只問主畫面的機位
  // target：畫到哪張畫布的 [x, y, w, h]（畫布像素）；aspect：那一格的寬÷高。子畫面與漫畫的小格都走這一條。
  // place：注視點落在格內哪裡（預設正中）——從主畫布裁的那一塊往反方向移（等於鏡頭平移，不改透視；DESIGN-B §5.6.5 規則 3），不出畫布。
  function second(view, tick, gl, target, dest, aspect, place = null) {
    const p = panel(), crop = pipCrop(p, aspect, view.fov);
    if (place) { crop.x = Math.min(p.width - crop.w, Math.max(0, crop.x - (place[0] - 0.5) * crop.w)); crop.y = Math.min(p.height - crop.h, Math.max(0, crop.y - (place[1] - 0.5) * crop.h)); }
    const kept = SKIPS.map(([owner, name]) => owner[name]), dpr = Renderer.canvas.width / Math.max(1, p.width);
    SKIPS.forEach(([owner, name]) => { owner[name] = () => {}; });
    try { write(view); project(crop.fov); cinema.sharp(() => legacy(tick, gl)); }
    finally { SKIPS.forEach(([owner, name], i) => { owner[name] = kept[i]; }); }
    const g = target.getContext('2d'); g.clearRect(...dest); g.drawImage(Renderer.canvas, crop.x * dpr, crop.y * dpr, crop.w * dpr, crop.h * dpr, ...dest);
    drawn++;
  }
  // ---- 漫畫分格（第 2 包，DESIGN-B §5.6.7）：每個小格一張全畫面大小的畫布（變形時不重設大小，不閃），CSS clip-path 裁成那一格的四邊形；
  // 一張疊層畫格間距（米白，5 px）與格緣（深色 2 px）。主格就是 Legacy 的主畫布（投影中心移到主格）。疊層的寫法同子畫面（不吃煙燻玻璃，odin-eye.css）。
  const cells = [], drawnRole = []; let frameLayer = null, rr = 0, comicShown = false, lastPolys = '';
  const layer = cls => { const c = document.createElement('canvas'); c.className = cls; c.setAttribute('aria-hidden', 'true'); return c; };
  function comicLayers(count) {
    const canvas = Renderer.canvas, p = panel(), dpr = Math.min(p.dpr || 1, 2), W = Math.round(p.width * dpr), H = Math.round(p.height * dpr);
    while (cells.length < count) cells.push(layer('odin-hunt-comic'));
    frameLayer ??= layer('odin-hunt-comic-frame');
    for (const c of [...cells, frameLayer]) {
      if (c.parentNode !== canvas.parentNode) canvas.after(c);
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      Object.assign(c.style, { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${p.width}px`, height: `${p.height}px` });
    }
  }
  function comicHide() { if (!comicShown) return; comicShown = false; for (const c of [...cells, frameLayer]) if (c) c.hidden = true; drawnRole.length = 0; lastPolys = ''; }
  function comicDraw(comic, tick, gl) {
    const p = panel(), n = comic.panels.length, polys = comic.panels.map(x => inset(x.poly, 2.5, p.width, p.height));
    comicLayers(n - 1);
    if (!comicShown) { comicShown = true; for (const c of cells) c.getContext('2d').clearRect(0, 0, c.width, c.height); drawnRole.length = 0; }
    cells.forEach((c, i) => { const on = i < n - 1; if (c.hidden === on) c.hidden = !on; if (on) { const pts = polys[i + 1].map(([x, y]) => `${(x * 100).toFixed(2)}% ${(y * 100).toFixed(2)}%`).join(','); c.style.clipPath = `polygon(${pts})`; c.dataset.poly = JSON.stringify(polys[i + 1]); } });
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
    // 每幀最多多畫一格：先畫剛換了拍什麼的格，否則輪流（DESIGN-B §5.6.6）；降級時（量幀器 2 級）每 3 幀才畫一次。
    if (n > 1 && pacer.due()) {
      let i = comic.panels.findIndex((x, j) => j > 0 && x.view && drawnRole[j] !== x.role);
      if (i < 0) i = 1 + (rr++ % (n - 1));
      const x = comic.panels[i], c = cells[i - 1];
      if (x?.view && c) { const [x0, y0, x1, y1] = bbox(polys[i]), dest = [x0 * c.width, y0 * c.height, Math.max(1, (x1 - x0) * c.width), Math.max(1, (y1 - y0) * c.height)];
        second(x.view, tick, gl, c, dest, dest[2] / dest[3], x.place); drawnRole[i] = x.role; }
    }
    const [x0, y0, x1, y1] = bbox(comic.panels[0].poly), [px, py] = comic.panels[0].place ?? [0.5, 0.5]; // 主格的投影：注視點放在主格外接框的 place、以框高為基準
    return { cx: (x0 + (x1 - x0) * px) * p.width, cy: (y0 + (y1 - y0) * py) * p.height, scaleH: Math.max(1, (y1 - y0) * p.height) };
  }
  // Legacy 每幀的繪製（地圖載入時註冊的就是這個屬性，MapRenderer.js:253、:647）：先讓導演寫這一幀的相機，需要時先畫子畫面，再畫主畫面。
  MapRenderer.onRender = function huntRender(tick, gl) {
    const show = director.on() ? director.frame(tick) : null;
    if (show) {
      if (show.pip || show.comic) { if (lastTick) pacer.sample(tick - lastTick, tick); } else pacer.idle(tick);
      if (show.pip && pacer.due()) { const a = place(); second(show.pip, tick, gl, pip, [0, 0, pip.width, pip.height], a); }
      if (pip && pipShown !== Boolean(show.pip)) { pipShown = Boolean(show.pip); pip.hidden = !pipShown; }
      const rect = show.comic ? comicDraw(show.comic, tick, gl) : null;
      if (!show.comic) comicHide();
      write(show.main);
      if (rect || shifted) project(show.main.fov, rect); else lens(show.main.fov);
    } else { if (pip && pipShown) { pipShown = false; pip.hidden = true; } comicHide(); if (shifted) project(Renderer.vFov); }
    lastTick = tick;
    return legacy(tick, gl);
  };
  return {
    on: () => director.on(),
    set(on, tick = Renderer.tick) {
      if (Boolean(on) === director.on()) return;
      director.set(on, tick); cinema.set(Boolean(on));
      if (!on) { if (pip) { pip.hidden = true; pipShown = false; } comicHide(); if (shifted) project(Renderer.vFov); if (Session.Entity) Camera.setTarget(Session.Entity); }
    },
    map: (tick, teleport) => director.map(tick, teleport),
    event: (event, tick) => director.event(event, tick),
    hold: tick => director.hold(tick),
    frame: tick => cinema.frame(tick), // 每幀畫完之後：鏡片與景深（焦點在誰由導演逐鏡給，含 dir）
    diagnostics: () => ({ immersive: { ...director.diagnostics(Renderer.tick), pipLevel: pacer.level(), pipDrawn: drawn, pipShown }, ...cinema.diagnostics() }),
  };
}
