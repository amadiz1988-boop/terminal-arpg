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
import GraphicsSettings from './vendor/rbl/Preferences/Graphics.js';
import SoundManager from './vendor/rbl/Audio/SoundManager.js';
import { installCinema, reducedMotion } from './odin-cinema-stage.mjs';
import { createHuntDirector, createPipPacer, legacyCamera, pipCrop, pipRect } from './odin-hunt-director.mjs';
import { createTourDirector } from './odin-tour-director.mjs';
import { TOURS } from './odin-tour-cities.mjs';
// 12/09 使用者：城鎮導覽暫時擱置（「先不要做了」）；程式保留，入口關閉。恢復時改回 true。
const TOUR_ENABLED = false;

// lens(fov)：舞台的鏡片（Legacy vFov，只重算投影）。panel()：舞台的畫面 { width, height, dpr, cx, cy, scaleH }。
export function installHunt({ lens, panel, exploring = () => false }) {
  let director = null, tour = null, wanted = false, fadeWas = null;
  // 城鎮導覽（odin-tour-director.mjs，DESIGN-CINEMA §5.1）：導覽播放中它就是「導演」——天空、鏡片、景深照樣由 cinema 讀它的 optics()。
  const cinema = installCinema({ director: () => (tour?.on() ? tour : director), lens, film: false });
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
  // 已推送、主角以外的實體（Legacy 的實體清單 EntityManager.js:85；正在倒下的不算）：導覽的現場人數與避讓（CITY-prontera §8、REVIEW-r2 N1）。
  const others = () => { const list = []; EntityManager.forEach(e => { if (e !== Session.Entity && e.position && e.action !== e.ACTION?.DIE) list.push([e.position[0], e.position[1], e.position[2]]); }); return list; };
  tour = createTourDirector({
    ground: (x, y) => safe(() => Altitude.getCellHeight(x, y), 0), people: others, reduced: reducedMotion,
    hero: () => { const p = Session.Entity?.position; return p ? [p[0], p[1], p[2]] : null; },
    sound: (file, volume) => SoundManager.play(file, volume), // 原廠 SoundManager.play（不經依主角距離衰減的 playPosition，SoundManager.js:190-193），只在切點播一次
  });
  // 導覽期間照原廠第一人稱的規則關掉遮蔽淡化（OccluderFade.js:98 第一人稱不做；CITY §9.2-5），結束還原；只在還是我們設的 off 時才還原。
  const fadeOff = () => { if (fadeWas === null) { fadeWas = GraphicsSettings.occluderFade; GraphicsSettings.occluderFade = 'off'; } };
  const fadeBack = () => { if (fadeWas !== null) { if (GraphicsSettings.occluderFade === 'off') GraphicsSettings.occluderFade = fadeWas; fadeWas = null; } };
  // 導覽播完、被跳過或中止：沉浸還開著就交回狩獵導演（DESIGN §5.1「整支播完 → 回到主角」，之後是現有的沉浸鏡頭）。
  const handBack = tick => { fadeBack(); if (wanted) director.set(true, tick); };
  const mapName = () => String(MapRenderer.currentMap ?? '').replace(/.(gat|rsw)$/i, '');
  // 自己出手、被打、詠唱：戰鬥事件（DESIGN §5.1「戰鬥事件 → 立即中止，交給戰鬥」）。撿東西、坐、站不算（同狩獵導演 ty 1～3）。
  const fight = (event, self) => (event.e === 'act' && !(event.ty >= 1 && event.ty <= 3) || event.e === 'skl' || event.e === 'cast') && (event.s === self || event.t === self);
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
    const toured = tour.on() ? tour.frame(tick) : null; // 導覽（沒有子畫面）先寫這一幀
    if (toured) { pacer.idle(tick); if (pip && pipShown) { pipShown = false; pip.hidden = true; } write(toured.main); lens(toured.main.fov); lastTick = tick; return legacy(tick, gl); }
    if (fadeWas !== null) handBack(tick); // 導覽這一幀結束了：同一幀交回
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
    on: () => wanted,
    set(on, tick = Renderer.tick) {
      if (Boolean(on) === wanted) return;
      wanted = Boolean(on);
      if (on && TOUR_ENABLED && exploring() && TOURS[mapName()] && tour.start(TOURS[mapName()], tick)) fadeOff(); else if (on) director.set(true, tick);
      if (!on) { tour.stop('off'); fadeBack(); director.set(false, tick); }
      cinema.set(Boolean(on));
      if (!on) { if (pip) { pip.hidden = true; pipShown = false; } if (Session.Entity) Camera.setTarget(Session.Entity); }
    },
    map(tick, teleport) { if (tour.on()) { tour.stop(teleport ? 'teleport' : 'map'); handBack(tick); } director.map(tick, teleport); },
    event(event, tick) { if (tour.on() && fight(event, Session.AID)) { tour.stop('fight'); handBack(tick); } director.event(event, tick); },
    hold: tick => (tour.on() ? tour.skip(tick) : director.hold(tick)), // 手指：導覽中＝跳過（1.2 秒回主角），否則導演放手 3 秒
    frame: tick => cinema.frame(tick), // 每幀畫完之後：鏡片與景深（焦點在誰由導演逐鏡給，含 dir）
    diagnostics: () => ({ tour: tour.diagnostics(Renderer.tick), immersive: { ...director.diagnostics(Renderer.tick), pipLevel: pacer.level(), pipDrawn: drawn, pipShown }, ...cinema.diagnostics() }),
  };
}
