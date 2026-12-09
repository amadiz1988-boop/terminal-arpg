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
import DB from './vendor/rbl/DB/DBManager.js';
import { installCinema, reducedMotion } from './odin-cinema-stage.mjs';
import { createHuntDirector, createPipPacer, legacyCamera, pipCrop, pipRect } from './odin-hunt-director.mjs';

// lens(fov)：舞台的鏡片（Legacy vFov，只重算投影）。panel()：舞台的畫面 { width, height, dpr, cx, cy, scaleH }。
export function installHunt({ lens, panel }) {
  let director = null;
  const cinema = installCinema({ director: () => director, lens, film: false });
  const pacer = createPipPacer(), look = { position: [0, 0, 0] };
  let pip = null, pipShown = false, lastTick = 0, drawn = 0;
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
  });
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
  function second(view, tick, gl) {
    const p = panel(), crop = pipCrop(p, place(), view.fov), kept = SKIPS.map(([owner, name]) => owner[name]), dpr = Renderer.canvas.width / Math.max(1, p.width);
    SKIPS.forEach(([owner, name]) => { owner[name] = () => {}; });
    try { write(view); lens(crop.fov); cinema.sharp(() => legacy(tick, gl)); }
    finally { SKIPS.forEach(([owner, name], i) => { owner[name] = kept[i]; }); }
    pip.getContext('2d').drawImage(Renderer.canvas, crop.x * dpr, crop.y * dpr, crop.w * dpr, crop.h * dpr, 0, 0, pip.width, pip.height);
    drawn++;
  }
  // Legacy 每幀的繪製（地圖載入時註冊的就是這個屬性，MapRenderer.js:253、:647）：先讓導演寫這一幀的相機，需要時先畫子畫面，再畫主畫面。
  MapRenderer.onRender = function huntRender(tick, gl) {
    const show = director.on() ? director.frame(tick) : null;
    if (show) {
      if (show.pip) { if (lastTick) pacer.sample(tick - lastTick, tick); if (pacer.due()) second(show.pip, tick, gl); } else pacer.idle(tick);
      if (pip && pipShown !== Boolean(show.pip)) { pipShown = Boolean(show.pip); pip.hidden = !pipShown; }
      write(show.main); lens(show.main.fov);
    } else if (pip && pipShown) { pipShown = false; pip.hidden = true; }
    lastTick = tick;
    return legacy(tick, gl);
  };
  return {
    on: () => director.on(),
    set(on, tick = Renderer.tick) {
      if (Boolean(on) === director.on()) return;
      director.set(on, tick); cinema.set(Boolean(on));
      if (!on) { if (pip) { pip.hidden = true; pipShown = false; } if (Session.Entity) Camera.setTarget(Session.Entity); }
    },
    map: (tick, teleport) => director.map(tick, teleport),
    event: (event, tick) => director.event(event, tick),
    hold: tick => director.hold(tick),
    frame: tick => cinema.frame(tick), // 每幀畫完之後：鏡片與景深（焦點在誰由導演逐鏡給，含 dir）
    diagnostics: () => ({ immersive: { ...director.diagnostics(Renderer.tick), pipLevel: pacer.level(), pipDrawn: drawn, pipShown }, ...cinema.diagnostics() }),
  };
}
