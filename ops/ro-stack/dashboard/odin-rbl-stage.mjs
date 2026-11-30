// G8L-211 plan B (B3, first map): Legacy's own screen — Renderer, MapRenderer (ground and altitude; no model is in the asset tree, 11/04),
// EntityManager, Damage, EffectManager, SoundManager — mounted as the eye's one visible scene where the private raw tree covers it.
// Boot, map entry and leave follow Legacy's engine: Thread.init / Renderer.init (Engine/GameEngine.js:137,145), the handlers register themselves
// (EntityEngine / SkillEngine), MapRenderer.onLoad adds the hero and aims the camera (Engine/MapEngine.js:626-700), MapRenderer.setMap; leaving
// is Renderer.stop + MapRenderer.free (which stops SoundManager; Engine/MapEngine.js:864-866) and a cleared currentMap so the next entry loads the
// map again (:169). Packets come one by one from the sight lane (odin-rbl-feed.mjs); this module only gives them a stage.
// Browser only: the vendor tree has import-time side effects (test-g211-rbl-vendor).
import Thread from './vendor/rbl/Core/Thread.js';
import MapRenderer from './vendor/rbl/Renderer/MapRenderer.js';
import Renderer from './vendor/rbl/Renderer/Renderer.js';
import Session from './vendor/rbl/Engine/SessionStorage.js';
import Entity from './vendor/rbl/Renderer/Entity/Entity.js';
import EntityManager from './vendor/rbl/Renderer/EntityManager.js';
import EntityOverlay from './vendor/rbl/Renderer/Entity/EntityOverlay.js';
import Camera from './vendor/rbl/Renderer/Camera.js';
import CameraPreferences from './vendor/rbl/Preferences/Camera.js';
import EntityEngine from './vendor/rbl/Engine/MapEngine/Entity.js';
import SkillEngine from './vendor/rbl/Engine/MapEngine/Skill.js';
import SoundManager from './vendor/rbl/Audio/SoundManager.js';
import PostProcess from './vendor/rbl/Renderer/Effects/PostProcess.js';
import glMatrix from './vendor/rbl/Utils/gl-matrix.js';
import { getContext } from './vendor/rbl/Utils/WebGL.js';
import { hooks } from './vendor/rbl/__stubs__/Network/NetworkManager.js';
import PACKET from './vendor/rbl/__stubs__/Network/PacketStructure.js';
import Damage from './vendor/rbl/Renderer/Effects/Damage.js';
import EffectManager from './vendor/rbl/Renderer/EffectManager.js';
import EffectConst from './vendor/rbl/DB/Effects/EffectConst.js';
import { createRblFeed, entryLook } from './odin-rbl-feed.mjs';
import DB from './vendor/rbl/DB/DBManager.js';
import WeaponType from './vendor/rbl/DB/Items/WeaponType.js';
import { installRecovery } from './odin-rbl-recovery.mjs';
import { installSoundGuard } from './odin-rbl-sound-guard.mjs';
import HatTable from './vendor/rbl/DB/Items/HatTable.js';
import RobeTable from './vendor/rbl/DB/Items/RobeTable.js';
import ClassTable from './vendor/rbl/DB/Jobs/JobNameTable.js';
import PaletteTable from './vendor/rbl/DB/Jobs/PalNameTable.js';

// G8L-211 gap 20 (user 11/04 Q4, DECISIONS 11/04 18:09): the guardian follows the hero as a paperdoll at half the player's size, with walking and
// directions, on by default (no switch in this version). In Legacy's screen it is a picture only: one more Legacy Entity that nothing sends
// packets to, that the hero's own walk step drags after it, and that no click or hover can pick.
//   Legacy does this for its companions in the hero's walk step: Renderer/Entity/EntityWalk.js:849 entitiesWalkProcess (called each frame from
//   EntityRender.js:121) walks the falcon and wug entities after their owner (:918-1000, every second at most, A* walkTo first and a straight
//   walkToNonWalkableGround when the path fails). Those two are tied to their own entity types and sprites, so the guardian, a player-sprite
//   entity, gets the same step from here: the hero's entitiesWalkProcess is wrapped once, the follow is the wug branch's.
//   Half size is Legacy's own Mini size: Entity xSize/ySize 5 -> 2.5 (DB/Effects/EffectTable.js:9458-9478).

export const GUARDIAN_SIZE = 2.5; // half of Legacy's 5
const RANGE = 3; // the wug follows at 4, the falcon at 2: a step behind, never on top of the hero
const REPEAT_MS = 1000; // EntityWalk.js:918 lastWalkTick + 1000
const SNAP = 12; // farther than this (a teleport, a slow load) it is put beside the hero at once

// The client files the roster names that Legacy's tables have no row for (scripts/lib/odin-rbl-guardians.mjs): each gets a reserved id and a
// row of the same form as its table's other rows, so the usual path rules (DB.getHatPath, getRobePath, getBodyPath, getBodyPalPath) build its path.
export function installGuardianNames({ hat = {}, robe = {}, job = {} } = {}) {
  for (const [id, name] of Object.entries(hat)) HatTable[id] = name;
  for (const [id, name] of Object.entries(robe)) RobeTable[id] = name;
  for (const [id, name] of Object.entries(job)) ClassTable[id] = PaletteTable[id] = name;
}

// The Entity fields of the lobby's guardian (index.guardians: lobby version id -> spec key -> look), or null: no choice, or a version the
// roster has no paperdoll for (the lobby's other characters, draconia and the like): nothing is drawn for those.
export function guardianLook(guardians, versionId) {
  const row = guardians?.looks?.[guardians.versions?.[versionId]];
  return row ? { sex: 0, weapon: 0, shield: 0, ...row.look } : null;
}

// No path in the eye picks it: EntityManager.intersect (the only pick, Renderer/MapRenderer.js:419) tests the mouse against boundingRect, and
// a rectangle that is never there (NaN) holds no point; the renderer's own writes to it are dropped.
function unpickable(entity) {
  for (const side of ['x1', 'y1', 'x2', 'y2']) Object.defineProperty(entity.boundingRect, side, { get: () => NaN, set() {}, configurable: true });
}

// The follow step: the wug branch of EntityWalk.js:946-993.
function follow(owner, guardian, state) {
  const [x, y] = [Math.round(owner.position[0]), Math.round(owner.position[1])];
  if (guardian.xSize !== GUARDIAN_SIZE) guardian.xSize = guardian.ySize = GUARDIAN_SIZE;
  guardian.walk.speed = Math.max(owner.walk.speed - 50, 1);
  const dist = Math.floor(owner.distance(owner, guardian));
  if (dist > SNAP) {
    guardian.position[0] = x; guardian.position[1] = y;
    guardian.position[2] = owner.position[2];
    guardian.resetRoute?.(false);
    return;
  }
  if (dist < RANGE || (state.tick && state.tick + REPEAT_MS > Date.now())) return;
  state.tick = Date.now();
  // A path search that cannot run (the cells are not there) must not stop the frame: the same straight line as no route.
  try { guardian.walkTo(guardian.position[0], guardian.position[1], x, y, RANGE - 1, Date.now()); } catch { guardian.walk.total = 0; }
  // No walkable route (the hero stands where the guardian cannot reach): a straight line, so it is not stranded.
  if (!guardian.walk.total) guardian.walkToNonWalkableGround(guardian.position[0], guardian.position[1], x, y, RANGE - 1, false, false, Date.now());
}

// Put the guardian beside `owner` (a Legacy Entity already in the map) and make the owner's walk step bring it along. Returns the guardian entity.
export function spawnGuardian(owner, look) {
  const guardian = new Entity();
  guardian.set({ objecttype: Entity.TYPE_PC, GID: `${owner.GID}_GUARDIAN`, ...look, PosDir: [owner.position[0], owner.position[1], 4], // dir 4 faces the camera, as the roster previews do
    speed: Math.max(owner.walk.speed - 50, 1), name: '', hp: -1, maxhp: -1, hideShadow: false });
  guardian.xSize = guardian.ySize = GUARDIAN_SIZE;
  unpickable(guardian);
  EntityManager.add(guardian);
  const state = { tick: 0 };
  const step = owner.entitiesWalkProcess;
  owner.entitiesWalkProcess = function () {
    step.call(this);
    follow(this, guardian, state);
  };
  return guardian;
}


// The raw client tree (scripts/generate-odin-rbl-assets.mjs) and its scope: Legacy asks for data/... under the root (FileManager.getHTTP
// remoteClient + path); the dashboard resolves each path through the tree's index (rbl-client-static.mjs).
export const ASSET_ROOT = '/ro/client/rbl/';
export const INDEX_URL = `${ASSET_ROOT}index.json`;

// The state push owns the hero's later look changes (sight-contract §6.2); an older base may also lack its entry tuple.
function stateLook(look, job) {
  return look && [look.job ?? job, look.hair, look.weapon ?? 0, look.shield ?? 0, look.headBottom ?? 0, look.headTop ?? 0,
    look.headMid ?? 0, look.hairColor ?? 0, look.clothesColor ?? 0, look.robe ?? 0, look.sex, look.body ?? 0];
}

export function covers(scope, frame, look) {
  const self = frame?.self;
  const tuple = self?.look ?? stateLook(look, self?.cls);
  if (!scope || frame?.k !== 'base' || self?.kd !== 'pc' || !tuple) return false;
  return Boolean(scope.maps?.includes(frame.map) && coversLook(scope, tuple));
}

function coversLook(scope, [job, hair, weapon, shield, bottom, top, mid, , , , sex, body]) {
  // Keep the existing A0 scene for its special body, offhand weapon and the two custom hats; never draw both scenes.
  return scope.jobs?.includes(job) && scope.sexes?.includes(sex) && scope.hairs?.includes(hair)
    && !body && !(shield > 0 && !DB.isShield(shield, job))
    && !(weapon >= WeaponType.SHORTSWORD_SHORTSWORD && weapon <= WeaponType.SWORD_AXE)
    && ![bottom, top, mid].some(id => id === 2308 || id === 2309);
}

let booted = false, loadFailed = null;
// A map the worker could not load (ThreadEventHandler.js:145-150 onload(false, error)): Legacy shows its error box and stays on the loading
// screen (MapRenderer.js:600-603); the eye has neither (UIManager is a shell, __stubs__/UI/UIManager.js), so the failure step is not run:
// the stage leaves Legacy's map and the eye draws its own picture. A load replaced since (setMap / cancelLoad bump _loadId) says nothing
// about the current one: Legacy's own rule for its load steps (MapRenderer.js:442-448 loadStep).
function watchMapLoad(callback, loadId) {
  return (success, ...rest) => {
    if (success) return callback(success, ...rest);
    if (loadId === MapRenderer._loadId) loadFailed?.(rest[0]);
  };
}
// Legacy's DOM overlays (name, life bar, cast bar, emblem, chat bubble: Renderer/Entity/EntityCast.js:139-153, EntityDisplay.js:408-422,
// EntityDialog.js:178-192, EntityLife.js:178-200, EntityEmblem.js:93-107, EntityRoom.js:153-167) take window.innerWidth/innerHeight as the
// scene's size and go into EntityOverlay's layer, a position:fixed box over the whole window (Renderer/Entity/EntityOverlay.js:28-47): Legacy's
// canvas is the window. The eye's canvas is the LOG's box, so while Legacy draws its entities (EntityManager.render, the one caller of those
// renders: EntityRender.js:198-218) the window's size reads as the scene's own (Renderer.width/height, the size the projection is built for, fit
// below), and the layer is a box laid on the canvas: same place, size and reveal clip, clipped like Legacy's. Outside that call nothing changes.
const overlay = globalThis.document?.createElement('div');
let drawing = false;
function placeOverlay(canvas) {
  if (!canvas.parentNode) { overlay.hidden = true; return; }
  if (overlay.previousSibling !== canvas) canvas.after(overlay);
  const box = { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${canvas.offsetWidth}px`, height: `${canvas.offsetHeight}px`, clipPath: canvas.style.clipPath };
  for (const [key, value] of Object.entries(box)) if (overlay.style[key] !== value) overlay.style[key] = value;
  overlay.hidden = canvas.hidden;
}
function scopeOverlays() {
  overlay.className = 'entity-overlay';
  Object.assign(overlay.style, { position: 'absolute', overflow: 'hidden', pointerEvents: 'none', zIndex: '0' });
  EntityOverlay.layer = overlay;
  for (const [key, side] of [['innerWidth', 'width'], ['innerHeight', 'height']]) {
    const own = Object.getOwnPropertyDescriptor(globalThis, key);
    if (!own?.get || !own.configurable) continue; // a browser that keeps it elsewhere: the overlays stay as Legacy places them
    Object.defineProperty(globalThis, key, { configurable: true, enumerable: own.enumerable,
      get() { return drawing ? Renderer[side] : own.get.call(this); }, set(value) { own.set?.call(this, value); } });
  }
  const render = EntityManager.render;
  EntityManager.render = function (...args) {
    placeOverlay(Renderer.canvas);
    drawing = true;
    try { return render.apply(this, args); } finally { drawing = false; }
  };
}
// G8L-211 R2 (11/30, MISS): the eye's hero stands near the LOG's top (~90px under it), so Legacy's MISS (Renderer/Effects/Damage.js:635-641,
// z + 3.5 rising 7 more in 800ms) leaves the canvas within a third of a second at Legacy's default zoom 125 (Preferences/Camera.js:20). The eye
// uses Legacy's own zoom-out instead: Camera.init takes zoomFinal from these preferences (Renderer/Camera.js:296-304), the camera backs off
// (zoom - altitudeFrom) / 2 (:538), and the player's wheel reaches up to |altitudeRange| * MAX_ZOOM = 65 * 5 = 325 (:26-27, :117, :285, :427).
// The least zoom keeping the whole 800ms rise inside a 760x420 box with the hero 90px under its top is 258 (it touches row 1; measured, REPORT R2): 265 leaves a few pixels;
// sprites draw at 62.5/132.5 = 0.47 of their default size. Only while Legacy holds the eye: kept in memory (Legacy writes these preferences
// back only from its mouse drag and wheel, Camera.js:413,432, which the eye does not load) and put back when Legacy leaves.
export const EYE_ZOOM = 265;
let zoomBefore = null;
function zoomOut() {
  zoomBefore ??= { zoom: CameraPreferences.zoom, indoorZoom: CameraPreferences.indoorZoom, camera: Camera.zoom };
  CameraPreferences.zoom = CameraPreferences.indoorZoom = EYE_ZOOM;
  Camera.zoom = Camera.zoomFinal = EYE_ZOOM; // no lerp in from the last zoom: Legacy's camera starts at its preference (Camera.js:68-73)
}
function zoomBack() {
  if (!zoomBefore) return;
  const { zoom, indoorZoom, camera } = zoomBefore;
  zoomBefore = null;
  CameraPreferences.zoom = zoom;
  if (indoorZoom === undefined) delete CameraPreferences.indoorZoom; else CameraPreferences.indoorZoom = indoorZoom;
  Camera.zoom = Camera.zoomFinal = camera;
}
// Engine/GameEngine.js:137,145. The context is made here, before Renderer.init: Legacy's first init would also hook window resize and
// contextmenu for a full-window client; the eye is a panel of the page, so the stage sizes the canvas (size below) and the page keeps its menu.
function boot() {
  if (booted) return;
  installSoundGuard({ prefix: `${ASSET_ROOT}data/wav/` }); // a wav the tree lacks or a browser cannot decode: asked once, no page error
  Thread.init();
  const send = Thread.send;
  Thread.send = (type, data, callback) => send(type, data, type === 'LOAD_MAP' && callback ? watchMapLoad(callback, MapRenderer._loadId) : callback);
  Thread.send('SET_HOST', ASSET_ROOT); // Core/Client.js:54-55
  Renderer.gl = getContext(Renderer.canvas);
  if (!Renderer.gl) throw new Error('WebGL is not available');
  Renderer.init();
  scopeOverlays();
  EntityEngine();
  SkillEngine();
  // A partial mv cannot use MOVEENTRY11: onEntitySpam also reapplies PC equipment and body.
  const move = hooks.get(PACKET.ZC.NOTIFY_MOVE);
  hooks.set(PACKET.ZC.NOTIFY_MOVE, pkt => {
    if (pkt.speed !== undefined) EntityManager.get(pkt.GID)?.set({ speed: pkt.speed });
    move(pkt);
  });
  // Legacy Main.js:44-54,1005. The eye does not load Main's input/UI engine.
  hooks.set(PACKET.ZC.NOTIFY_PLAYERMOVE, pkt => Session.Entity.walkTo(
    pkt.MoveData[0], pkt.MoveData[1], pkt.MoveData[2], pkt.MoveData[3], undefined, pkt.moveStartTime, pkt.moveEndTime || pkt.moveServerEndTime));
  // ZC_RECOVERY: Legacy registers it in MapEngine/Main.js (not vendored), so its handler is registered here beside the engines (#658).
  installRecovery({ hooks, PACKET, Damage, EffectManager, EffectConst, Session, Renderer });
  booted = true;
}

// guardians: index.guardians (the roster's looks and the name rows Legacy lacks); guardian(): the lobby's current guardian version id, or null.
export function createRblStage({ scope, volume = () => 1, selfLook = () => null, guardians = null, guardian = () => null }) {
  let feed = null, map = null, self = null, appearance = null, failure = null, follower = null;
  // Events that arrive while the map loads. The real client's server sends the units only after the map has loaded (the client's
  // NOTIFY_ACTORINIT, sent from MapRenderer.onLoad's side, Engine/MapEngine.js:626-700), so the GAT PathFinding reads is not there before it.
  let queue = null, drain = () => {};
  // Legacy's singletons make one stage per page: the latest one hears the worker's load failures (watchMapLoad).
  loadFailed = error => {
    failure = String(error ?? 'map load failed');
    leave();
  };
  const canvas = Renderer.canvas, panel = { width: 0, height: 0, dpr: 1, cx: 0, cy: 0 }, fitted = { ...panel };
  // Renderer.resize (Renderer/Renderer.js:291-334) with the eye's panel in place of the window. Legacy's camera looks at the hero from the
  // middle of the screen; the eye's hole is off centre (its field's win point), so the projection is shifted, not the canvas: the canvas keeps
  // the LOG's box and with it the reveal clip the other layers use.
  function fit() {
    const { width, height, dpr, cx, cy } = panel;
    if (!Renderer.gl || !(width > 0 && height > 0)) return;
    if (Object.keys(panel).every(key => fitted[key] === panel[key])) return;
    Object.assign(fitted, panel);
    Renderer.width = width;
    Renderer.height = height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    Renderer.gl.viewport(0, 0, canvas.width, canvas.height);
    const projection = glMatrix.mat4.perspective(Renderer.vFov, width / height, 1, 1000, Camera.projection);
    // Clip x' = x + dx * w with w = -z: the view's centre lands at (cx, cy) of the panel.
    projection[8] -= 2 * cx / width - 1;
    projection[9] -= 1 - 2 * cy / height;
    PostProcess.recreateFbo(Renderer.gl, canvas.width, canvas.height);
  }
  // Leave the map as Legacy leaves it (Engine/MapEngine.js:864-866, :169); the canvas stays where the eye put it.
  function leave() {
    if (map === null) return;
    map = null;
    follower = null;
    queue = null;
    if (MapRenderer.loading) MapRenderer.cancelLoad();
    Renderer.stop();
    MapRenderer.free(); // its last step is SoundManager.stop (Renderer/MapRenderer.js:290)
    MapRenderer.currentMap = '';
    zoomBack();
  }
  // A base: the hero and the map (Engine/MapEngine.js:626-700 onLoad, Renderer/MapRenderer.js:149 setMap). A base the tree does not cover
  // leaves Legacy's map: the eye draws its own picture for it.
  function enter(frame) {
    const look = frame.self?.look ? null : selfLook();
    const followerLook = guardianLook(guardians, guardian());
    if (!covers(scope, frame, look)) { leave(); return; }
    appearance = entryLook(frame.self.look ?? stateLook(look, frame.self.cls));
    boot();
    if (followerLook) installGuardianNames(guardians.names);
    fit();
    const at = frame.self;
    self = at;
    Session.AID = Session.GID = at.id;
    Session.Entity = new Entity();
    Session.Entity.set({ objecttype: Entity.TYPE_PC, GID: at.id, ...appearance, PosDir: [at.x, at.y, at.dir], speed: at.spd, clevel: at.lv, state: at.st });
    MapRenderer.onLoad = () => {
      Session.Entity.set({ PosDir: [self.x, self.y, self.dir], GID: Session.AID });
      EntityManager.add(Session.Entity);
      follower = followerLook ? spawnGuardian(Session.Entity, followerLook) : null;
      Camera.setTarget(Session.Entity);
      zoomOut();
      Camera.init();
      drain(); // the map is there: now the units that came while it loaded, in order
    };
    // A new base of the map already entered is Legacy's own same-map teleport (MapRenderer.setMap: EntityManager.free, then onLoad).
    map = frame.map;
    queue = [];
    // setMap's loading step takes the canvas off document.body (Renderer.remove); the eye's layer is not body, so it steps aside meanwhile.
    const parent = canvas.parentNode, next = canvas.nextSibling;
    canvas.remove();
    try { MapRenderer.setMap(`${frame.map}.gat`); } finally { parent?.insertBefore(canvas, next); }
  }
  return {
    canvas,
    // The packet feed of one sight session (odin-sight-link rbl): a base enters its map, every other event is a packet (odin-rbl-feed).
    // Closing it is the eye closing: Legacy stops and frees everything the session drew.
    open() {
      feed?.close();
      const packets = createRblFeed({ hooks, PACKET, selfId: () => Session.AID, hasEntity: id => Boolean(EntityManager.get(id)) });
      let failed = null;
      const fail = error => {
        failed = error;
        globalThis.console?.warn?.('Odin Legacy stage failed', error);
        try { leave(); } catch { map = null; }
      };
      const apply = event => { Session.serverTick = event.at; return packets.feed(event); };
      const own = {
        // Runs inside the lane's apply step (rift-core listen): a failure here leaves Legacy's map for the session (the eye draws its own
        // picture again) and never reaches the lane.
        feed(event, frame) {
          if (own !== feed || failed) return false;
          try {
            if (event === undefined) { enter(frame); return false; }
            if (map === null) return false;
            if (queue) { queue.push(event); return true; }
            return apply(event);
          } catch (error) {
            fail(error);
            return false;
          }
        },
        close() {
          packets.close();
          if (own !== feed) return;
          feed = null;
          drain = () => {};
          leave();
        },
        diagnostics: () => ({ map, failed: failed ? String(failed) : null, ...packets.diagnostics() }),
      };
      // Runs at the end of MapRenderer.onLoad, outside the lane's apply step: its failure leaves the map the same way.
      drain = () => {
        const events = queue;
        queue = null;
        if (own !== feed || failed || !events) return;
        try { for (const event of events) apply(event); } catch (error) { fail(error); }
      };
      feed = own;
      return own;
    },
    // True while Legacy's map is the eye's scene (entered or loading).
    active: () => map !== null,
    updateSelfLook(look) {
      if (map === null) return;
      const tuple = stateLook(look, self.cls);
      if (!tuple || !coversLook(scope, tuple)) { leave(); return; }
      const next = entryLook(tuple);
      for (const key of Object.keys(next)) if (next[key] !== appearance[key]) Session.Entity[key] = next[key];
      appearance = next;
    },
    // The eye's panel (CSS px), its device pixel ratio and where in it the hero stands (cx, cy; the middle by default). Kept until Legacy has
    // its context (the first covered base), then applied; an unchanged panel costs a comparison.
    size(width, height, dpr, cx = width / 2, cy = height / 2) {
      panel.width = width; panel.height = height; panel.dpr = dpr > 0 ? dpr : 1; panel.cx = cx; panel.cy = cy;
      fit();
    },
    // The page's sound setting (SoundManager.play scales by its volume, Audio/SoundManager.js:121-127); not saved to Legacy's preferences.
    syncVolume() { SoundManager.volume = Math.max(0, Math.min(1, Number(volume()) || 0)); },
    diagnostics: () => ({ map, booted, failure, follower: follower?.GID ?? null, feed: feed?.diagnostics() ?? null }),
  };
}
