// G8L-211 plan B (B3, first map): Legacy's own screen — Renderer, MapRenderer (ground and altitude; no model is in the asset tree, 11/04),
// EntityManager, Damage, EffectManager, SoundManager — mounted as the eye's one visible scene where the private raw tree covers it.
// Boot, map entry and leave follow Legacy's engine: Thread.init / Renderer.init (Engine/GameEngine.js:137,145), the handlers register themselves (EntityEngine /
// SkillEngine), MapRenderer.onLoad adds the hero and aims the camera (Engine/MapEngine.js:626-700), MapRenderer.setMap; leaving is Renderer.stop + MapRenderer.free
// (which stops SoundManager; Engine/MapEngine.js:864-866) and a cleared currentMap so the next entry loads the map again (:169). Packets come one by one from the sight lane (odin-rbl-feed.mjs); this module only gives them a stage.
// Browser only: the vendor tree has import-time side effects (test-g211-rbl-vendor).
import Thread from './vendor/rbl/Core/Thread.js'; import Client from './vendor/rbl/Core/Client.js'; import { HUB_NPCS } from './odin-hub-npcs.mjs'; // R7 preloadLooks
import MapRenderer from './vendor/rbl/Renderer/MapRenderer.js';
import Renderer from './vendor/rbl/Renderer/Renderer.js';
import Session from './vendor/rbl/Engine/SessionStorage.js'; import Sky from './vendor/rbl/Renderer/Effects/Sky.js'; import { photoSun, skyLook } from './odin-sky.mjs'; import { ownSky } from './odin-water.mjs'; import { tuneEnvironment } from './odin-gfx-sky.mjs'; // 後四個：weather()
import Entity from './vendor/rbl/Renderer/Entity/Entity.js'; import EntityManager from './vendor/rbl/Renderer/EntityManager.js';
import EntityOverlay from './vendor/rbl/Renderer/Entity/EntityOverlay.js';
import Camera from './vendor/rbl/Renderer/Camera.js';
import CameraPreferences from './vendor/rbl/Preferences/Camera.js'; // the zoom Camera.save keeps (Camera.js:554-561)
import KEYS from './vendor/rbl/__stubs__/Controls/KeyEventHandler.js';
import Mouse from './vendor/rbl/__stubs__/Controls/MouseEventHandler.js';
import EntityEngine from './vendor/rbl/Engine/MapEngine/Entity.js';
import SkillEngine from './vendor/rbl/Engine/MapEngine/Skill.js';
import ItemEngine from './vendor/rbl/Engine/MapEngine/Item.js'; // G8L-211 H3: floor items (ITEM_ENTRY / FALL_ENTRY / DISAPPEAR)
import PetEngine from './vendor/rbl/Engine/MapEngine/Pet.js'; // G8L-211 M1: a pet's emotion (PET_ACT) and accessory / performance (CHANGESTATE_PET)
import SoundManager from './vendor/rbl/Audio/SoundManager.js';
import BGM from './vendor/rbl/Audio/BGM.js';
import AudioPreferences from './vendor/rbl/Preferences/Audio.js';
import GraphicsSettings from './vendor/rbl/Preferences/Graphics.js';
import PostProcess from './vendor/rbl/Renderer/Effects/PostProcess.js';
import glMatrix from './vendor/rbl/Utils/gl-matrix.js';
import WebGL, { getContext } from './vendor/rbl/Utils/WebGL.js';
import { hooks } from './vendor/rbl/__stubs__/Network/NetworkManager.js';
import Background from './vendor/rbl/__stubs__/UI/Background.js';
import Guild from './vendor/rbl/__stubs__/Engine/MapEngine/Guild.js'; // G8L-211 guild emblem (odin-rbl-env/Guild.js)
import Texture from './vendor/rbl/Utils/Texture.js'; import { releaseTexture, texturesLoading, texturesReset } from './odin-rbl-textures.mjs'; import { TURNS } from './odin-rbl-uploads.mjs';
import PACKET from './vendor/rbl/__stubs__/Network/PacketStructure.js';
import Damage from './vendor/rbl/Renderer/Effects/Damage.js'; import SpriteRenderer from './vendor/rbl/Renderer/SpriteRenderer.js'; import { installTwDamage, loadTwDamage, uploadTwDamage, twMobIds } from './odin-tw-damage.mjs'; import { installMobHpBar } from './odin-mob-hpbar.mjs'; import { installEffectKeep, installMobSwarm } from './odin-mob-swarm.mjs'; import { createHeroMoves } from './odin-hero-moves.mjs'; import { createPotionFx, placeLight } from './odin-potion-fx.mjs'; import { installTwMobSound } from './odin-tw-mob-sound.mjs'; // G8L-211 TW damage numbers
import EffectManager from './vendor/rbl/Renderer/EffectManager.js'; import { installEffectFree, keepPrograms, warmEffects } from './odin-rbl-effect-free.mjs'; // G8L-211 mem-growth: an effect's own texture goes when it ends
import EffectConst from './vendor/rbl/DB/Effects/EffectConst.js';
import { createRblFeed, entryLook } from './odin-rbl-feed.mjs';
import DB from './vendor/rbl/DB/DBManager.js';
import { installRecovery } from './odin-rbl-recovery.mjs';
import { countMissing, missing, watchMissing } from './odin-rbl-missing.mjs';
import { EARLY } from './odin-early-programs.mjs'; import { contextOptions, sameUniforms, shellGl, watchContext } from './odin-rbl-context.mjs'; // G8L-211 resume-freeze: a WebGL context the phone took back is replaced (odin-rbl-context.mjs)
import { installSoundGuard, shareAudioContext } from './odin-rbl-sound-guard.mjs';
import { eyeProjection } from './odin-hunt-director.mjs';
import { CROWD, createCrowdGate } from './odin-crowd-gate.mjs'; import { createTwChatter, createTwGate, aheadLooks, freeLook, keepLooks, lookDecoded, preloadLooks, removeWithoutQuery } from './odin-tw-chatter.mjs'; import SpriteAtlas from './vendor/rbl/Renderer/SpriteAtlas.js'; import SpriteBatch from './vendor/rbl/Renderer/SpriteBatch.js'; import { installSpriteSmooth } from './odin-rbl-sprite-smooth.mjs'; installSpriteSmooth({ api: WebGL, Batch: SpriteBatch, Renderer: SpriteRenderer }); import { installLazyPost } from './odin-rbl-post-lazy.mjs'; const lazyPost = installLazyPost({ PostProcess, keep: () => !balance.idle }); import { installUnseen } from './odin-unseen.mjs'; import { trackGlState } from './odin-gfx.mjs'; const unseen = installUnseen({ PostProcess, track: trackGlState }); /* 小格、小視窗、沒崩開的 LOG 蓋住的那幾塊不畫 */ import { installGroundFree } from './odin-rbl-ground-free.mjs'; installGroundFree({ Ground, Texture }); // G8L-211 mem-budget B：怪物／NPC 索引圖的 LINEAR 著色器（在 odin-gfx 注入之前裝）；C：後製緩衝用到才建；E：地面拼圖畫布上傳後放掉
import { createTownLife, lifeChoice } from './odin-town-life.mjs'; import { indoorMap } from './odin-look.mjs'; import { DECK_CELLS, createViewAim } from './odin-view-camera.mjs'; import { aboard, DECK } from './odin-ship-now.mjs'; import { useSeaTreadHeight } from './odin-sea-deck-profile.mjs'; import { FLIGHTS_ON } from './odin-ship-on.mjs'; import { installViewVolcano, VOLCANO } from './odin-view-volcano.mjs'; import { lookPicture } from './odin-look-picture.mjs'; import { createDyes, palettePicture } from './odin-town-dye.mjs'; import * as townSight from './odin-actor-view.mjs'; import { serverNow } from './odin-gfx-sky.mjs'; // G8L-211 會生活的城鎮（預設開，?life=old 關）
import OccluderFade from './vendor/rbl/Renderer/Map/OccluderFade.js'; import { installOccluderAsk } from './odin-occluder-ask.mjs'; const occluderAsk = installOccluderAsk({ OccluderFade, Camera, Session, loading: texturesLoading }); // FPS-4 a（12/23）：主角有沒有被擋住，少問幾次
import { BAKE_INDEX, BAKE_ROOT, WORLD_PACK, texLimit, texOn, worldOn } from './odin-gfx-glsl.mjs'; import { texNow } from './odin-map-textures.mjs'; import { MAP } from './odin-map-chunks.mjs'; import { installHunt } from './odin-hunt-stage.mjs'; import { countGl, live, noteDiary } from './odin-hunt-diary.mjs'; import { createEventGuard } from './odin-event-guard.mjs'; import { installStageGfx, installStageWeather } from './odin-gfx-stage.mjs'; import { createBalance } from './odin-balance.mjs'; import { createDots, dotsChoice, noteLevel } from './odin-balance-feed.mjs'; import Events from './vendor/rbl/Core/Events.js'; import { installStageGlass } from './odin-glass-stage.mjs'; // G8L-211 畫面增強（第三段：鏡頭玻璃層）
import ShadowTable from './vendor/rbl/DB/Monsters/ShadowTable.js'; import HatTable from './vendor/rbl/DB/Items/HatTable.js'; import RobeTable from './vendor/rbl/DB/Items/RobeTable.js'; import ClassTable from './vendor/rbl/DB/Jobs/JobNameTable.js'; import PaletteTable from './vendor/rbl/DB/Jobs/PalNameTable.js'; import ItemTable from './vendor/rbl/DB/Items/ItemTable.js'; import MonsterTable from './vendor/rbl/DB/Monsters/MonsterTable.js';
import { resolveEntityWeapons } from './vendor/rbl/Engine/MapEngine/OffhandWeapon.js';
import Inventory from './vendor/rbl/__stubs__/UI/Components/Inventory/Inventory.js';
import Equipment from './vendor/rbl/__stubs__/UI/Components/Equipment/Equipment.js';
import MemoryManager from './vendor/rbl/Core/MemoryManager.js';
import Altitude from './vendor/rbl/Renderer/Map/Altitude.js'; import Ground from './vendor/rbl/Renderer/Map/Ground.js'; import GridSelector from './vendor/rbl/Renderer/Map/GridSelector.js';
// G8L-211 gap 20 (user 11/04 Q4, DECISIONS 11/04 18:09): the guardian follows the hero as a paperdoll at half the player's size, with walking and directions, on by default
// (no switch in this version). In Legacy's screen it is a picture only: one more Legacy Entity that nothing sends packets to, that the hero's own walk step drags after it, and that no click or hover can pick.
//   Legacy does this for its companions in the hero's walk step: Renderer/Entity/EntityWalk.js:849 entitiesWalkProcess (called each frame from
//   EntityRender.js:121) walks the falcon and wug entities after their owner (:918-1000, every second at most, A* walkTo first and a straight
//   walkToNonWalkableGround when the path fails). Those two are tied to their own entity types and sprites, so the guardian, a player-sprite entity, gets the same step from here: the hero's entitiesWalkProcess is wrapped once, the follow is the wug branch's.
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
    speed: Math.max(owner.walk.speed - 50, 1), name: '', hp: -1, maxhp: -1 }); // its shadow: Legacy's switch as every entity's (Entity.hideShadow, odin-gfx.mjs)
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

// The client's own name rows (scope.json tables, scripts/lib/odin-rbl-universe.mjs lookTables): what Legacy's lazyInit puts into its tables from
// accname / spriterobename (DBManager.js:647-666 Object.assign(HatTable / RobeTable)) and iteminfo's ClassNum (:5921-5934), as JSON rows because
// the eye does not run Lua (plan B.5). The tree holds the paths those rows name; once per page, before Legacy draws anyone.
// hatEffects: HatEffectInfo rows by effect id (G8L-211 A4).
// items: iteminfo AddItem rows by item id, [unidentified name, unidentified resource, identified name, identified resource] (G8L-211 H3, the ground items ItemObject.add draws: DB.getItemInfo / getItemPath); msg: msgstringtable rows by id (183, the ground item's name "%s: %d ea").
let tablesSet = false;
export function installLookTables({ hat = {}, robe = {}, classNum = {}, hatEffects = {}, items = {}, msg = {}, npc = {}, mob = {}, shadow = {} } = {}) {
  if (tablesSet) return;
  tablesSet = true;
  // G8L-211 A4: HatEffectInfo (hateffectinfo.lub, DBManager.js:6775-6915 loadHatEffectInfo) is filled by DB.init, which the stage does not run; its rows
  // (scripts/lib/odin-rbl-hatfx.mjs) answer DB.getHatResource :4539, the one call Legacy's onHatEffects (Entity.js:2943) makes for an effect id.
  DB.getHatResource = id => Object.hasOwn(hatEffects, id) ? hatEffects[id] : null;
  Object.assign(HatTable, hat);
  Object.assign(RobeTable, robe);
  Object.assign(MonsterTable, npc); // G8L-211 TW NPC looks: npcidentity rows DB.init merges (DBManager.js:669-697), so getBodyPath names data/sprite/npc/<row> (:1490-1491)
  Object.assign(MonsterTable, mob); Object.assign(ShadowTable, shadow); // the monsters newer than the vendored tables (scripts/lib/odin-rbl-universe.mjs mobTable), the same merge; without them Legacy draws the Scorpion (:1551)
  for (const [id, ClassNum] of Object.entries(classNum)) ItemTable[id] = { ...(typeof ItemTable[id] === 'object' && ItemTable[id]), ClassNum };
  // G8L-211 H3: what AddItem puts in (DBManager.js:5911-5931, names already decoded by the generator) and loadTable's `_` to space (:909, :938).
  for (const [id, [unidName, unidRes, idName, idRes]] of Object.entries(items)) ItemTable[id] = { ...(typeof ItemTable[id] === 'object' && ItemTable[id]),
    unidentifiedDisplayName: unidName.replace(/_/g, ' '), unidentifiedResourceName: unidRes, identifiedDisplayName: idName.replace(/_/g, ' '),
    identifiedResourceName: idRes, unidentifiedDescriptionName: [], identifiedDescriptionName: [] };
  // TW monster cards (61000 + card number) are not in the client: on the ground they lie as RO cards do (4001's sprite), under their own name, never as Legacy's unknown item (an apple, DBManager.js:451).
  if (items[4001]) for (const card of globalThis.roAssetResolver?.twCards?.() ?? []) ItemTable[card.itemId] = { ...ItemTable[4001], unidentifiedDisplayName: card.name, identifiedDisplayName: card.name };
  const getMessage = DB.getMessage; // oxlint-disable-line typescript/unbound-method -- called as getMessage.call(DB); MsgStringTable (:277) is filled by DB.init only; its rows answer getMessage (:3099-3105)
  DB.getMessage = (id, defaultText) => (Object.hasOwn(msg, id) ? msg[id] : getMessage.call(DB, id, defaultText));
}

// G8L-211 A1 R3 (user 12/02: the self-written eye is retired, Legacy is always the eye's scene): every look is Legacy's to draw. A layer the tree
// lacks is a layer Legacy draws nothing for (Renderer/Entity/EntityRender.js:789 `if (!spr || !act) return`), the original client's own picture.
// What stays is whether this base can be entered at all: the hero's own base, with a look, on a map the tree holds whole (scope.maps); a map it
// does not hold is "地圖準備中" (odin-eye.js), never Legacy's error box (MapRenderer.js:600-603).
export function covers(scope, frame, look) {
  const self = frame?.self;
  if (!scope || frame?.k !== 'base' || self?.kd !== 'pc' || !(self.look ?? stateLook(look, self.cls))) return false;
  return Boolean(scope.maps?.includes(frame.map));
}

// A monster whose sprite the tree lacks (scope.mobsAbsent) is drawn as Legacy's own stand-in for a mob model it cannot find, the Poring
// (Renderer/Entity/EntityView.js:43-45 GR2_FALLBACK_JOB 1002), not as nothing: DB.getBodyPath (DBManager.js:1446) is asked with that job instead.
let standInSet = false;
function standInMobs(absent) {
  if (standInSet || !absent?.length) return;
  standInSet = true;
  const ids = new Set(absent), getBodyPath = DB.getBodyPath.bind(DB);
  DB.getBodyPath = (id, ...rest) => {
    if (!ids.has(id)) return getBodyPath(id, ...rest);
    countMissing('monster', `job ${id}`);
    return getBodyPath(STAND_IN_JOB, ...rest);
  };
}
export const STAND_IN_JOB = 1002;

// G8L-211 12/03 (browser froze on iz_dun03): an effect that is already over when it is added is not repeated. Legacy's StrEffect removes an effect
// none of whose files exist (Renderer/Effects/StrEffect.js:274-286), but a load the memory already knows failed answers at once (Core/Client.js:115-121,
// Core/MemoryItem.js:90-95), so the copy is born with needCleanUp; a persistent one (a map effect, Map/Effects.js:60-69) is then repeated at the
// same tick (EffectManager.js:299-323) and render takes the copy in the same pass (:576 size += repeatEffect): one frame that never ends. The tree has bubble%d_1.str, not the bubble%d.str EffectTable.js:3506-3513 asks for map effect 109, so every map with it hung. Legacy's own lever,
// _AlreadyRepeated (:286,:323), marks such a copy as having no successor; a copy that loads or fails later is repeated as Legacy does.
let endingCopy = false; // set while a chain's third copy of a frame is made (below)
const addEffect = EffectManager.add.bind(EffectManager);
EffectManager.add = function (effect, Params) {
  if (effect?.needCleanUp) effect._AlreadyRepeated = true;
  if (endingCopy) effect._AlreadyRepeated = true;
  return addEffect(effect, Params);
};
// G8L-211 R2 (crash audit): a repeat chain makes at most two copies in one frame. repeatEffect (EffectManager.js:286-323) spams a copy and
// render takes it in the same pass (:578), so two same-frame loops remain: (1) after a long gap (tab hidden, eye shut) the first branch restarts
// at the old endTick + repeatDelay (:288-297), a copy already over, so one frame replays every missed cycle (a portal 316/317, 200 ms a cycle:
// 18000 copies after an hour); (2) a copy that ends in its first render (EffectPrim.js:47-66 init answers a known failed texture at once) is
// repeated at the same tick (:298-305) forever. A chain is its Init, table row and duplicate (what repeatEffect copies; a first spam is alone
// with its key in a tick, spam makes one per duplicate, :640-662). Its second copy of a frame starts now (the missed cycles are skipped, Legacy's
// phase kept otherwise); a third gets no successor: the chain ends, as a copy born ended does above.
let chainTick = null, chains = new Map();
const spamEffect = EffectManager.spamEffect.bind(EffectManager);
EffectManager.spamEffect = function (Params, ...rest) {
  if (chainTick !== Renderer.tick) { chainTick = Renderer.tick; chains = new Map(); }
  const rows = chains.get(Params.Init) ?? chains.set(Params.Init, new Map()).get(Params.Init);
  const dups = rows.get(Params.effect) ?? rows.set(Params.effect, new Map()).get(Params.effect);
  const made = (dups.get(Params.Inst.duplicateID) ?? 0) + 1;
  dups.set(Params.Inst.duplicateID, made);
  if (made === 2) Params.Inst.startTick = Math.max(Params.Inst.startTick, Renderer.tick);
  endingCopy = made > 2;
  try { return spamEffect(Params, ...rest); } finally { endingCopy = false; }
};
// G8L-211 R2: iOS Safari has no requestIdleCallback, which MemoryManager.clean needs: the bundler gives that call its own fallback (scripts/gen-odin-rbl-bundle.mjs idleClean).

// web-perf-bisect r3: Legacy's remove() asks gl.isTexture() per texture (Core/MemoryManager.js:228-233, a GPU round trip; its cleanChunk too): textures go first.
MemoryManager.remove = removeWithoutQuery(MemoryManager.remove, MemoryManager, releaseTexture); const keptLooks = keepLooks(MemoryManager), unwornLooks = keepLooks(MemoryManager); // r4: looks decoded ahead (primeLooks) wait for the hero (enter)
// r3: a look decoded ahead (preloadLooks) is packed into the sprite atlas then, not on its first draw, as SpriteBatch does on first use (open :250 init,
// atlasFor :289 frame -> pack); batching off or no instancing: nothing. lookIdle: an idle moment (Legacy's cleanChunk; its timeout fallback, NetworkManager.js:92-97).
function packLook(spr) {
  const gl = Renderer.getContext();
  if (!SpriteBatch.enabled || !spr?.frames?.length || typeof gl?.drawArraysInstanced !== 'function') return;
  SpriteAtlas.init(gl);
  SpriteAtlas.frame(spr, spr.frames[0]); if (spr.texture && spr.palette) SpriteAtlas.paletteRow(spr.texture, spr.palette); // r5: its palette's row too (SpriteRenderer.js:153 uploads it on first draw; the look is its own palette, EntityRender.js:794)
}
const lookIdle = run => (typeof globalThis.requestIdleCallback === 'function' ? globalThis.requestIdleCallback(() => run(), { timeout: 200 }) : setTimeout(() => run(), 1));
// Legacy's entry step for a player (Engine/MapEngine/Entity.js:212-221): the weapon pair through resolveEntityWeapons (an Assassin's two weapons
// become one combined type, a shield item its view), then the body style, which set() has no key for.
function dressHero(entity, tuple) {
  const resolved = resolveEntityWeapons(tuple[2], tuple[3], entity, Session.Entity, Inventory, Equipment);
  entity.weapon = resolved.weapon;
  entity.shield = resolved.shield;
  const body = tuple[11] ?? 0;
  if (entity.body !== body) entity.body = body;
}

// 畫質平衡器：整個舞台唯一的「現在第幾級」（odin-balance.mjs）。手機（觸控、兩倍密度以上）在重頭戲前先讓位，電腦只看實際快慢。
const PHONE = globalThis.devicePixelRatio >= 2 && globalThis.matchMedia?.('(pointer: coarse)').matches === true, balance = createBalance({ phone: PHONE, onLevel: (level, why, now, ms) => { noteLevel(level, why, now, ms, work); gfxLevel(level); } });
let busy = 0, work = 0; // 主程式自己花幾毫秒：上一格、最近二十格左右的平均（只看自己的時鐘，不問顯示卡）。日記分「畫面太重」還是「主程式忙」用
let artOn = null, twDamage = null, mobHpBar = null, mobSwarm = null, hunt = null, twSound = null, viewHill = null, viewOn = () => false, booted = false, onContext = null, loadFailed = null, gfx = null, gfxOn = () => true, glassOn = () => 'std', glassAway = () => false, gfxLevel = () => {}, loading = () => false, glass = null, heroUv = [0.5, 0.5]; // gfxOn: the page's 畫面增強 setting (createRblStage enhance); heroUv: where the hero stands on the canvas (uv, y up; size)
let strike = null, storyMarks = null, heroField = null, heroMoves = null, potionFx = null, weatherArt = null; // heroMoves：天翼主角放的招（odin-hero-moves.mjs）。heroField：野外的天翼主角（odin-hero-field.mjs），第一次開狩獵沉浸才載。strike： // 諸神黃昏斷界（odin-strike-stage.mjs）：Native 推了神力欄位，頁面才載、才裝（strike 下面）
// G8L-211 explore touch: the tapped walk's cell (Native's to) gets GridSelector after the ground, as Legacy's hover cell (MapRenderer.js:338-358).
let marked = null;
// A map the worker could not load (ThreadEventHandler.js:145-150 onload(false, error)): Legacy shows its error box and stays on the loading
// screen (MapRenderer.js:600-603); the eye has neither (UIManager is a shell, __stubs__/UI/UIManager.js), so the failure step is not run:
// the stage leaves Legacy's map and the eye shows 地圖準備中 (R3: a necessary departure, it must not cover the page). A load replaced since (setMap / cancelLoad bump _loadId) says nothing
// about the current one: Legacy's own rule for its load steps (MapRenderer.js:442-448 loadStep).
function watchMapLoad(callback, loadId) {
  return (success, ...rest) => {
    if (success) return callback(success, ...rest);
    if (loadId === MapRenderer._loadId) loadFailed?.(rest[0]);
  };
}
// Legacy's DOM overlays (name, life bar, cast bar, emblem, chat bubble: Renderer/Entity/EntityCast.js:139-153, EntityDisplay.js:408-422,
// EntityDialog.js:178-192, EntityLife.js:178-200, EntityEmblem.js:93-107, EntityRoom.js:153-167) take window.innerWidth/innerHeight as the
// scene's size and go into EntityOverlay's layer, a position:fixed box over the whole window (Renderer/Entity/EntityOverlay.js:28-47): Legacy's canvas is the window.
// The eye's canvas is the LOG's box, so while Legacy draws its entities (EntityManager.render, the one caller of those renders: EntityRender.js:198-218) the window's size
// reads as the scene's own (Renderer.width/height, the size the projection is built for, fit below), and the layer is a box laid on the canvas: same place, size and reveal clip, clipped like Legacy's. Outside that call nothing changes.
const overlay = globalThis.document?.createElement('div');
const PARK_HIDDEN_MS = 5 * 60 * 1000; const PARK_CLOSED_MS = 60 * 60 * 1000; // a closed eye's kept map is freed once the tab has been hidden this long (phones are short of memory), or closed this long in sight (M15, user 12/18: at least an hour)
let drawing = false, drawn = 0; // drawn: Legacy frames since the current map's onLoad (createRblStage ready)
// g211-fps-main: the box is written again only when the canvas's own style or hidden changed (five style reads, twice a frame, were 2% of the main thread).
// takeRecords() sees a change made earlier in this very task, before the observer is called. A canvas the eye has not placed (offset* below) is measured every time.
let boxed = null; const boxWatch = overlay ? new globalThis.MutationObserver(() => { boxed = null; }) : null; // boxed: the canvas whose box the layer has now
function placeOverlay(canvas) {
  if (!canvas.parentNode) { overlay.hidden = true; boxed = null; return; }
  if (overlay.previousSibling !== canvas) canvas.after(overlay);
  if (boxed === canvas && !boxWatch.takeRecords().length) return;
  // The eye gives the canvas its box in px (odin-eye.js showLegacy); reading that back costs no layout. offset* would force style and layout every
  // Legacy frame, right after the eye's frame wrote its masks: only a canvas the eye has not placed yet is measured.
  const s = canvas.style, box = s.left && s.top && s.width && s.height ? { left: s.left, top: s.top, width: s.width, height: s.height, clipPath: s.clipPath }
    : { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${canvas.offsetWidth}px`, height: `${canvas.offsetHeight}px`, clipPath: s.clipPath };
  if (overlay.dataset.holes) box.clipPath = overlay.dataset.holes; for (const [key, value] of Object.entries(box)) if (overlay.style[key] !== value) overlay.style[key] = value; // holes: G8L-211 R4 狩獵沉浸的子畫面與小格畫在主畫布裡，疊層在那裡挖洞（odin-hunt-stage.mjs holes）
  overlay.hidden = canvas.hidden;
  boxWatch.disconnect(); boxWatch.observe(canvas, { attributes: true, attributeFilter: ['style', 'hidden'] });
  boxed = s.left && s.top && s.width && s.height ? canvas : null;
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
    drawing = true; drawn++;
    try { return render.apply(this, args); } finally { drawing = false; }
  };
}
// Engine/GameEngine.js:137,145. The context is made here, before Renderer.init: Legacy's first init would also hook window resize and
// contextmenu for a full-window client; the eye is a panel of the page, so the stage sizes the canvas (size below) and the page keeps its menu.
let programs = null, prepared = null;
function openGl() {
  if (programs) return;
  Renderer.gl = shellGl(getContext(Renderer.canvas, contextOptions())); countGl(Renderer.gl); sameUniforms(Renderer.gl); // G8L-211 crash-report: live textures / buffers (odin-hunt-diary.mjs), from the context's first object
  if (!Renderer.gl) throw new Error('WebGL is not available');
  programs = keepPrograms(Renderer.gl); // FPS-1（12/23）：同一支著色器一頁只編一次
}
// 開機前先等大支著色器在背景編好（odin-early-programs.mjs），頁面這段時間照常動。最多等 PREPARE_MS，還沒好就照舊開機。frames：畫面增強開著才用得到這些
const PREPARE_MS = 12000;
export function prepareStage(frames = true) {
  return (prepared ??= (async () => {
    if (booted || !frames) return; openGl(); const done = programs.send(EARLY), from = performance.now(); if (!done) return;
    while (!done() && performance.now() - from < PREPARE_MS) await new Promise(resolve => setTimeout(resolve, 30));
  })());
}
function boot(aliases) {
  if (booted) return;
  if (FLIGHTS_ON) useSeaTreadHeight(Altitude, () => MapRenderer.currentMap);
  installEffectFree(); installSoundGuard({ prefix: `${ASSET_ROOT}data/wav/` }); // a wav the tree lacks or a browser cannot decode: asked once, no page error
  Thread.init();
  const send = Thread.send;
  Thread.send = (type, data, callback) => send(type, data, type === 'LOAD_MAP' && callback ? watchMapLoad(callback, MapRenderer._loadId) : callback);
  Thread.send('SET_HOST', ASSET_ROOT); // Core/Client.js:54-55
  // R3: a map that is another map's copy (data/resnametable.txt; DBManager.js:591-597 loadTable -> DB.mapalias) reads that map's files: Legacy
  // hands its alias table to the thread at start (GameEngine.js:98 Thread.send('CLIENT_FILES_ALIAS', DB.mapalias)) and MapLoader.js:292-296 asks
  // data/<alias>. The stage runs no DB.init, so it hands the tree's scope.json rows (generator: mapAliases, the same parse) the same way.
  Thread.send('CLIENT_FILES_ALIAS', Thread.g8lAlias = aliases ?? {}); /* 主程式也要查（odin-ground-light.mjs） */ const baked = worldOn(); if (baked) Thread.send('G8L_BAKE', { wide: WORLD_PACK.wide, maps: baked }); // 世界光影包開著才說：頂點怎麼合併要和離線算的一樣（odin-rbl-worker-loads.mjs sharedVertices）
  openGl();
  const drawn = texOn(), most = drawn ? texLimit(Renderer.gl) : 0; if (most) Thread.send('G8L_TEX', { limit: most, maps: navigator.connection?.saveData ? [] : drawn, index: BAKE_INDEX, root: BAKE_ROOT }); // 場景貼圖包（odin-map-textures.mjs）：開著、顯示卡收 ASTC 才說；省流量模式照舊用原本的小圖（水面的包比 32 張 JPG 小，照用）
  const draw = Renderer._render; // oxlint-disable-line typescript/unbound-method -- 存著原本的，用 .apply(this) 呼叫
  Renderer._render = function (...args) { const tick = this.tick, from = performance.now(); try { return draw.apply(this, args); } finally { if (this.tick !== tick) { busy = performance.now() - from; work += (busy - work) * 0.05; } } }; // 沒畫的那幾次（高更新率螢幕照 60 格限速）不算
  Renderer.init(); gfx = installStageWeather(installStageGfx(Renderer.gl, () => gfxOn(), k => balance.amount(k), balance)); if (artOn) gfx.coat.wanted = artOn; viewHill = installViewVolcano({ gl: Renderer.gl, Ground, Sky, on: () => viewOn(), env: () => gfx.shadowLight.env, steam: () => !GraphicsSettings.performanceMode }); glass = installStageGlass(Renderer.gl, () => gfxOn(), () => hunt?.heroUv() ?? heroUv, () => glassOn(), () => glassAway(), () => gfx.lamps(), k => balance.amount(k)); // before the first map: Legacy compiles the ground / model / sprite shaders once; the glass compiles and draws its programs once here (the warm, behind the logo)
  hunt?.warm(Renderer.gl); warmEffects(Renderer.gl, lookIdle); // FPS-1（12/23）：天空與技能特效的著色器也在 logo 期間編好，第一次抬頭、第一次放技能不再當場編
  scopeOverlays();
  EntityEngine();
  SkillEngine();
  ItemEngine();
  PetEngine();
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
  installRecovery({ hooks, PACKET, Damage, EffectManager, EffectConst, Session, Renderer }); twDamage?.hook(hooks, PACKET); // G8L-211 TW numbers: each attack packet knows whether its target is a TW monster (odin-tw-damage.mjs)
  const ground = Ground.render;
  Ground.render = function (gl, modelView, projection, normalMat, fog, light) { ground.call(this, gl, modelView, projection, normalMat, fog, light);
    if (marked && Altitude.getCellType(marked.x, marked.y) & Altitude.TYPE.WALKABLE) GridSelector.render(gl, modelView, projection, fog, marked.x, marked.y);
  };
  watchContext({ Renderer, getContext, parts: () => [gfx, viewHill, glass, twDamage, hunt, strike, weatherArt], on: kind => onContext?.(kind) }); // the last step: what boot made once is recorded up to here
  booted = true;
}

// guardians: index.guardians (the roster's looks and the name rows Legacy lacks); guardian(): the lobby's current guardian version id, or null.
// music (G8L-211 11/30, the user: "開眼換原版"): while Legacy is the eye's scene, Legacy's own BGM plays the map's original track and the lobby's music rests.
//   music.track(name): the map's track from the page's copy of the client's mp3nametable (name is the .rsw, as DBManager.js:3137 getMap is asked); music.volume(): 0..1 from the page's music setting, 0 when it is off or muted; music.lobby(): the page's own music element; music.audio(): an element the page unlocked in the open click.
//   music.lobbyOwns(map) (G8L-211 hub-bgm, the user's 10/04 and 10/09 lists): true on a map whose music is the lobby's own list (app.js userMapPlaylists):
//   Legacy's switch stays off there (no file is asked) and the lobby is not held, eye open or not.
// Legacy does the playing: MapRenderer.js:607 asks BGM.play(mapInfo.mp3) when a map has loaded, :183 and :291 BGM.stop when it is left; Audio/BGM.js loops (:46-49)
// and loads `BGM/<file>` from the tree (rbl-client-static.mjs). The stage only gives it the map row (the table is not loaded: DB.init is not run), the page's
// volume (BGM.volume only: setVolume would save Legacy's preferences) and Legacy's own switch, Preferences.BGM.play (BGM.js:109), on the live object (never saved).
// diagnose(kind, file): each missing piece once (countMissing), for the page's observability channel (app.js loadOdinRblStage).
// mapAlias: scope.json's copy-map rows (R3, boot: CLIENT_FILES_ALIAS); g8l_hub is a copy of splendide (G8L-211 hub-splendide), same size and cells.
// onLoading(on): another map starts (true) / ends (false) loading - upstream removes its UI, the stick too, for that time (MapRenderer.js:153, MapEngine.js:626-719); the page hides its stick the same way (odin-explore mapLoading).
export function createRblStage({ scope, mapAlias = null, tables = null, volume = () => 1, selfLook = () => null, guardians = null, guardian = () => null, music = null, diagnose = null, audioContext = null, onLoading = null, rebase = null, onDead = null, enhance = null, glassStrength = null, glassCovered = null, onGfxLevel = null, exploring = () => false, viewing = () => false, weather = null }) {
  missing.report = diagnose; if (weather) artOn = weather; if (enhance) gfxOn = enhance; if (glassStrength) glassOn = glassStrength; if (glassCovered) glassAway = glassCovered; if (onGfxLevel) gfxLevel = onGfxLevel; // 畫面增強／擋風玻璃 settings; onGfxLevel: 標準 stepped down (the settings line)
  if (audioContext) shareAudioContext(SoundManager, audioContext); // the page's unlocked AudioContext (see shareAudioContext)
  let feed = null, map = null, self = null, appearance = null, failure = null, follower = null;
  // Events that arrive while the map loads. The real client's server sends the units only after the map has loaded (the client's
  // NOTIFY_ACTORINIT, sent from MapRenderer.onLoad's side, Engine/MapEngine.js:626-700), so the GAT PathFinding reads is not there before it.
  let queue = null, drain = () => {};
  // R3: while Legacy is the eye's scene, what hides the hero (trees, roofs) is dithered through (OccluderFade.js:98-107, Preferences/Graphics.js:83).
  // Set on the live object only, never saved (Preferences.save is explicit), and given back in leave().
  let occluderWas = null;
  // G8L-211 explore minimap (odin-minimap.mjs): Legacy's MiniMap draws in each Renderer frame (UI/Components/MiniMap/MiniMapCommon.js:209) from
  // Session.Entity.position / direction over Altitude's size (:458-468, :542); the page's view takes that frame, one reused object, no timer of its own.
  let minimapView = null;
  const minimapAt = { map: '', x: 0, y: 0, dir: 0, width: 0, height: 0 };
  // 沉浸模式＝狩獵沉浸正式版 (odin-hunt-stage.mjs: the director odin-hunt-director.mjs reads the events the feed gets and writes Legacy's camera before each
  // frame; the sky, the numbers, the depth of field, the lens are odin-cinema-stage.mjs's). The first version (odin-immersive.mjs, odin-film.mjs) is kept, sealed, not called.
  if (!twSound) { const twMobs = twMobIds(tables?.npc); twSound = installTwMobSound({ EntityManager, Client, each: cb => EntityManager.forEach(cb), isTw: entity => entity?.objecttype === Entity.TYPE_MOB && twMobs.has(entity._job) }); } // G8L-211 R5 天翼怪受擊音效進場就備好（odin-tw-mob-sound.mjs）
  if (!twDamage) { const twMobs = twMobIds(tables?.npc); twDamage = installTwDamage({ Damage, SpriteRenderer, EntityManager, Sound: SoundManager, DB, isTw: entity => entity?.objecttype === Entity.TYPE_MOB && twMobs.has(entity._job), load: () => loadTwDamage(), upload: uploadTwDamage }); } if (!mobHpBar) mobHpBar = installMobHpBar({ EntityManager, Entity, load: name => globalThis.CommandTracking.readClassicAsset('/ro/data/map-info/' + encodeURIComponent(name) + '.json', {cache: 'default'}) }); if (!mobSwarm) { mobSwarm = installMobSwarm({ Damage, EffectManager, Entity, cap: () => balance.effects(), self: () => Session.AID }); installEffectKeep({ EffectManager }); heroMoves = createHeroMoves({ EntityManager, EffectManager, gl: () => Renderer.gl, tick: () => Renderer.tick, takesAstc: () => texLimit(Renderer.gl) >= 2048 });
    potionFx = createPotionFx({ EntityManager, EffectManager, gl: () => Renderer.gl, tick: () => Renderer.tick, takesAstc: () => texLimit(Renderer.gl) >= 2048, self: () => Session.AID, level: () => balance.level, light: who => placeLight(gfx?.shadowLight, who.position), audio: audioContext, volume: () => (AudioPreferences.Sound.play ? SoundManager.volume : 0) }); } /* G8L-211 海量怪 P2（R3：特效類別演完先留 10 秒不重編）：怪身上的傷害數字／戰鬥特效上限＋低幀降級（odin-mob-swarm.mjs；在天翼數字之外包，兩種數字一起算） */ /* G8L-211 海量怪 P1（D-MOB-HPBAR）：一般怪血條只在畫面內怪少時顯示，精英照舊；精英名單＝該圖 map-info，換圖讀一次（odin-mob-hpbar.mjs） */ const immersive = (hunt = installHunt({ balance, layered: () => gfx.layered() || glass.on(), storm: () => glass?.storm() === true, cast: () => strike?.busy() === true, loading: () => loading(), busy: () => busy, away: () => away, lens: fov => lens(fov), panel: () => fitted, exploring, where: () => { const g = gfx?.diagnostics?.(); return { map, gfx: g?.level, bake: Number(g?.bake?.world === true), astc: texNow.on, dry: Number(glass?.diagnostics().plan === 'direct'), cut: Object.values(MAP).filter(Boolean).length }; }, scene: gl => lazyPost.scene(gl), unseen, light: () => (gfx?.actorShadow ? gfx.shadowLight : null) })); // 城鎮導覽只在探索（待機）時播（DESIGN-CINEMA §5.1 第一列）. G8L-211 TW numbers (odin-tw-damage.mjs) once per page, before the cinema's and the glass's wraps of Damage.render: a close view scales them, the glass defers them
  // G8L-211 會生活的城鎮：名單上的天翼 NPC 照劇本走，只畫鏡頭附近的（odin-town-life.mjs）。關著＝null，下面每一處都和以前一樣。走動的人不參加站著的人的隨機表情（那一段動作對他們是走路）
  const dyes = createDyes({ memory: MemoryManager, kept: unwornLooks, texture: palette => palettePicture(Renderer.getContext(), palette), remove: name => MemoryManager.remove(Renderer.getContext(), name) }), lookPath = cls => DB.getBodyPath(cls, 0), holdLook = (cls, on) => { for (const ext of ['.spr', '.act']) unwornLooks[on ? 'add' : 'delete'](lookPath(cls) + ext); }, dropLook = cls => { freeLook(Renderer.getContext(), ['.spr', '.act'].map(ext => lookPath(cls) + ext), MemoryManager); SpriteAtlas.g8lTidy?.(); }, lookReady = cls => lookDecoded(MemoryManager, lookPath(cls)), decodeLook = (cls, done) => lookIdle(() => preloadLooks({ rows: [[cls, 0, 0, lookPath(cls)]], at: [0, 0], client: Client, pack: packLook, idle: lookIdle, done })), life = lifeChoice() ? createTownLife({ loading: texturesLoading, map: HUB_NPCS.map, clock: () => serverNow(), hero: () => Session.Entity, view: () => Camera, others: () => { const L = []; EntityManager.forEach(e => { if (e.objecttype === Entity.TYPE_PC && e !== Session.Entity) L.push(e.position); }); return L; }, things: () => { const L = []; EntityManager.forEach(e => { if (e.objecttype === Entity.TYPE_MOB) L.push([e.position]); else if (e.objecttype === Entity.TYPE_ITEM) L.push([e.position, 0.6]); }); return L; }, tired: () => balance.level >= 3, unseen: townSight, keep: holdLook, free: dropLook, walkable: (x, y) => (Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE) !== 0, get: id => EntityManager.get(id), drop: id => EntityManager.remove(id), emit: event => feed?.local(event), evict: id => feed?.evict(id), restore: event => feed?.restore(event),
    height: (x, y) => Altitude.getCellHeight(x, y), path: lookPath, loaded: lookReady, decode: decodeLook, picture: (cls, who) => { if (!lookReady(cls)) return null; const [spr, act] = ['.spr', '.act'].map(ext => MemoryManager.get(lookPath(cls) + ext)); return lookPicture(dyes.wear(who, spr), act); }, dye: (cls, who) => (lookReady(cls) ? dyes.file(who, MemoryManager.get(lookPath(cls) + '.spr')) : null), undye: () => dyes.clear(), seats: () => feed?.room?.('mob') ?? Infinity, warn: (...a) => globalThis.console?.warn?.(...a) }) : null;
  const hubRows = (name, at) => { const own = name === HUB_NPCS.map ? HUB_NPCS.npcs : []; return life?.rows(name, own, at) ?? own; };
  const chatter = createTwChatter({ each: cb => EntityManager.forEach(life ? one => { if (!life.owns(one)) cb(one); } : cb), hero: () => (life?.loud() ? null : Session.Entity), emit: event => { life?.heard(); return feed?.local(event); }, release: dropLook, hold: holdLook }); // G8L-211 R4/R6 odin-tw-chatter.mjs
  let shown = -1; // 上一格的 drawn：這一格場景沒畫（諸神黃昏斷界定格約 7 秒，odin-strike-stage.mjs freeze），回來那格的長間隔不是卡，平衡器不算它（導演鏡頭同一件事：reel.froze）
  function minimapFrame(tick) {
    immersive.frame(tick); life?.frame(); heroField?.frame();
    chatter.frame(tick); twSound.frame(tick); feed?.admit(tick); // TW emotions / feature actions, then the next waiting TW NPC (odin-tw-chatter createTwGate)
    if (drawn === shown) balance.hold(1, performance.now()); else dots.frame(); shown = drawn; // 場景沒畫的那一格不換倍率
    const pos = Session.Entity?.position;
    if (!minimapView || !pos || map === null) return;
    minimapAt.map = map; minimapAt.x = pos[0]; minimapAt.y = pos[1]; minimapAt.dir = Session.Entity.direction; minimapAt.width = Altitude.width; minimapAt.height = Altitude.height;
    minimapView(minimapAt, tick);
  }
  // Legacy's singletons make one stage per page: the latest one hears the worker's load failures (watchMapLoad).
  loadFailed = error => {
    failure = String(error ?? 'map load failed');
    countMissing('map', `${map}: ${failure}`); // the worker's map load (MapLoader.js:303-336): a file the tree lacks or cannot parse
    leave();
  };
  // want: the eye shows Legacy's screen (odin-eye showLegacy); ready: the map has loaded (so BGM.filename is this map's); held: the lobby element this stage paused.
  let away = true; // FPS-4 g（12/23）：眼睛沒在跑（切到背包等頁、還沒排版）＝沒人看得到這個畫面，一秒畫一格就好（odin-hunt-stage.mjs huntRender）。眼睛每格都叫 size，暫停時叫 away(true)
  let want = false, ready = false, held = null, musicSet = false, looks = null, ahead = null; // looks: R7 preloadLooks under way (its stop); ahead: r4 primeLooks' progress
  // G8L-211 odin-smooth A: a closed eye keeps the one map it showed (parsed data and GL), as Legacy keeps the map it is on (Renderer/MapRenderer.js:180-181
  // reloads nothing for the same map); another map (setMap frees the old one, :230) or the tab hidden for PARK_HIDDEN_MS frees it, or (G8L-211 M15) the
  // eye closed PARK_CLOSED_MS in sight on a map played (a base entered it; never a primed one). awaited: the session opened has had no base yet.
  let parked = false, parkTimer = null, awaited = false, played = false;
  // Armed as the eye closes (played) or the tab hides, re-armed on every visibilitychange (the hidden time then counts from the hiding); one timeout, no polling.
  const armPark = () => {
    clearTimeout(parkTimer);
    if (parked && (played || globalThis.document?.hidden)) parkTimer = setTimeout(() => { if (parked) leave(); }, globalThis.document?.hidden ? PARK_HIDDEN_MS : PARK_CLOSED_MS);
  };
  globalThis.document?.addEventListener('visibilitychange', armPark);
  // The lobby's music rests while the original plays and comes back to the state it was in (playing or not) when that stops.
  function holdLobby(on) {
    if (on && !held) {
      const element = music.lobby?.();
      if (element) { held = { element, was: !element.paused }; element.pause(); }
    } else if (!on && held) {
      const { element, was } = held;
      held = null;
      if (was) element.play?.()?.catch?.(() => {}); // a browser that refuses it leaves it paused; the page's next gesture plays it (unlockAudio)
    }
  }
  function setupMusic() {
    if (musicSet || !music) return;
    musicSet = true;
    const element = music.audio?.();
    if (element) BGM.audio = element;
    BGM.init(); // BGM.js:46-49: the element loops
    AudioPreferences.BGM.play = false;
    BGM.audio.addEventListener('playing', () => { if (want) holdLobby(true); }); // rests only once the original really sounds: a refused or missing track leaves the lobby's
    const getMap = DB.getMap; // oxlint-disable-line typescript/unbound-method -- saved original, called back with .call/.apply(this)
    DB.getMap = function (name) {
      const info = getMap.call(this, name);
      const mp3 = music.track?.(String(name).replace(/\.gat$/i, '.rsw'));
      return mp3 ? { ...info, mp3 } : info;
    };
  }
  function musicVolume() {
    const level = Math.max(0, Math.min(1, Number(music.volume()) || 0));
    if (BGM.volume !== level) BGM.volume = level; // BGM.js:132 takes it when it loads
    if (BGM.audio.volume !== level) BGM.audio.volume = level;
    if (BGM.audio.muted !== (level === 0)) BGM.audio.muted = level === 0; // 0 is silence, not a whisper
  }
  // the original is the eye's music, except on a map the lobby's own list owns; muted (volume 0) it is not even loaded (bgm-loop; BGM.js:111 with Preferences.BGM.play off)
  const sounds = () => want && !music.lobbyOwns?.(map) && (Number(music.volume()) || 0) > 0;
  let hushed = false; // stopped already: the eye asks every frame (syncVolume), and each BGM.stop reads and writes the media element again
  function musicPlayback() {
    if (!musicSet) return;
    musicVolume();
    AudioPreferences.BGM.play = sounds();
    if (hushed && !AudioPreferences.BGM.play && BGM.audio.paused && !held) return;
    hushed = !AudioPreferences.BGM.play;
    if (!sounds()) { BGM.stop(); holdLobby(false); return; }
    if (ready && BGM.filename) BGM.play(BGM.filename); // already playing it: BGM.js:99 returns
  }
  Renderer.show = () => {}; // 畫布放哪裡由眼睛決定（下面自己掛回去）。原廠在地圖載完時，看畫布沒掛著就掛到 body：記得開眼的人登入後馬上切到別頁，頁面底下就留一塊 300×150 的黑框（正式機 12/24）
  Background.host = () => Renderer.canvas;
  loading = () => texturesLoading() || looks !== null || gfx?.baking?.() === true; // 畫質平衡器：這段的長格是在載圖，不是畫質太重
  Background.shown = () => want; Background.settled = () => !life?.waiting() && !feed?.twWaiting?.() && !texturesLoading() && (!Background.behind || (!looks && !gfx?.baking?.())); // r5: a map just entered stays black till its decoded TW NPCs are in (Background hold); r8: and its textures; r9: behind the eye's loading page, the looks in sight decoded (preloadLooks) and the bake on the GPU too
  Object.assign(Guild, { EntityManager, Texture });
  // The eye's idle mouse point: NaN, inside no rectangle. Its Mouse is the Controls shell (point 0, 0), and Legacy's hover pick (MapRenderer.js:418-421,
  // turned on again by every teleport and map load, :254, :658) found any sprite over the canvas's corner and threw out the rest of each frame (R18 實掛).
  const idleScreen = Mouse.screen = { x: NaN, y: NaN, width: 0, height: 0 }, lookScreen = { x: 0, y: 0, width: 0, height: 0 };
  // g211-fps-main: NaN hits nothing, yet Legacy walks its floor ray 200 steps and then every entity's box, each frame (MapRenderer.js:338, :418): answered at once. 手指按著鏡頭時也一樣（lookHeld）：換圖、瞬移會把原廠的選取打開（:254、:658），選到手指下的角色就叫 onMouseOver，眼睛沒裝，之後每一格都出錯、畫面停住
  for (const [owner, miss] of [[Altitude, false], [EntityManager, null]]) { const pick = owner.intersect; owner.intersect = function (...args) { if (lookHeld) return miss; return Number.isNaN(Mouse.screen.x) ? miss : pick.apply(this, args); }; }
  Object.assign(CameraPreferences, { zoom: 125, indoorZoom: 125 }); let lookHeld = null, zoomHome = null; // zoomHome: the saved zoom before the first pinch (cameraZoom), given back by every cameraReset; a page closed while pinched out in full screen never gave the zoom back: each page starts at Legacy's default
  let canvas = Renderer.canvas, panel = { width: 0, height: 0, dpr: 1, cx: 0, cy: 0, scaleH: 0 }, fitted = { ...panel }; const SIDES = Object.keys(panel);
  // Renderer.resize (Renderer/Renderer.js:291-334) with the eye's panel in place of the window. Legacy's camera looks at the hero from the
  // middle of the screen; the eye's hole is off centre (its field's win point), so the projection is shifted, not the canvas: the canvas keeps
  // the LOG's box and with it the reveal clip the other layers use.
  let ownDpr = 1; const dots = createDots({ on: PHONE && dotsChoice(), want: () => balance.amount('dots') < 0.5, covered: () => Background.behind, busy: () => balance.shows.includes('strike'), later: fn => Events.setTimeout(fn, 0), // ownDpr：頁面給的倍率
    apply: () => { panel.dpr = dots.cap(ownDpr); fit(); balance.hold(500, performance.now()); } }); // 重配畫布那一格的長間隔不算慢
  function fit() {
    const { width, height, dpr } = panel;
    if (!Renderer.gl || !(width > 0 && height > 0)) return;
    if (SIDES.every(key => fitted[key] === panel[key])) return;
    Object.assign(fitted, panel);
    Renderer.width = width;
    Renderer.height = height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    Renderer.gl.viewport(0, 0, canvas.width, canvas.height);
    project();
    PostProcess.recreateFbo(Renderer.gl, canvas.width, canvas.height);
  }
  // The projection for the eye's panel (odin-hunt-director.mjs eyeProjection: Legacy's Renderer.resize line, shifted and scaled for the panel).
  function project() { if (fitted.width > 0 && fitted.height > 0) eyeProjection(glMatrix.mat4.perspective, Camera.projection, Renderer.vFov, fitted); }
  // 包 1 the lens: Legacy's own vFov (Renderer.js:125; 30 its third person, Camera.js:452-465) without its Renderer.resize to the window
  // (Camera.updateState, :436-483): only the projection is made again, the canvas (and the picture on it) is left as it is.
  function lens(fov) { if (Renderer.vFov !== fov) { Renderer.vFov = fov; project(); } }
  // G8L-211 resume-freeze: the context taken back -> the map goes (the eye shows its wait screen); a new one (each part has rebuilt what it made once) -> an open session asks Native for a new base (rebase: the map enters anew); none to be had -> onDead
  onContext = kind => {
    if (kind === 'lost') leave();
    else if (kind === 'dead') onDead?.();
    else { canvas = Renderer.canvas; if (feed) rebase?.(); }
  };
  // Leave the map as Legacy leaves it (Engine/MapEngine.js:864-866, :169); the canvas stays where the eye put it.
  function leave(keep = false) {
    if (map === null) return;
    marked = null; life?.clear(); // the walk's marker belongs to the map it was on
    onLoading?.(false); // a load given up (closed, failed, 地圖準備中) gives the stick back
    if (occluderWas !== null) { GraphicsSettings.occluderFade = occluderWas; occluderWas = null; } // give back the player's own setting
    follower = null;
    queue = null;
    Background.uncover(true); Background.cancel(); // a same-map teleport's black fade under way: its callback must not restart the frame loop; r6: a travel's cover goes with the map
    parked = keep && !MapRenderer.loading; // only a map that has loaded is kept: one Legacy is still loading is let go, as before
    if (parked) { Renderer.stop(); SoundManager.stop(); BGM.stop(); armPark(); } // MapRenderer.js:171-172 and the sound end of free (:290-291), without the free
    else {
      map = null; mobHpBar.map(null); mobSwarm.reset(); chatter.flush(); looks?.(); looks = null;
      if (MapRenderer.loading) MapRenderer.cancelLoad();
      Renderer.stop();
      MapRenderer.free(); // its last step is SoundManager.stop (Renderer/MapRenderer.js:290), BGM.stop (:291)
      ready = false;
      MapRenderer.currentMap = '';
    }
    holdLobby(false);
  } const view = createViewAim({ Camera, prefs: CameraPreferences, viewing: () => viewing() || Object.hasOwn(DECK_CELLS, map), settled: () => import('./vendor/rbl/Renderer/MapRenderer.js'), place: () => { const at = Session.Entity?.position; return ready && at && Camera.target ? [map, at[0], at[1]] : null; } }); viewOn = () => map === VOLCANO.map && viewing(); // 觀賞點進場的鏡頭（odin-view-camera.mjs）、平時的火山（odin-view-volcano.mjs）
  // A base: the hero and the map (Engine/MapEngine.js:626-700 onLoad, Renderer/MapRenderer.js:149 setMap). A base the tree does not cover
  // leaves Legacy's map: the eye shows 地圖準備中 for it.
  function enter(frame) {
    const opening = awaited; awaited = false; gfx?.prefetchBake?.(frame?.map); if (frame?.map === HUB_NPCS.map) keptLooks.clear(); // R2e G: the bake first, high priority (odin-gfx prefetchBake) // r4: the tree's looks are this map's now; Legacy's 30 s rule again
    const look = frame.self?.look ? null : selfLook();
    const followerLook = guardianLook(guardians, guardian());
    if (!covers(scope, frame, look)) {
      if (frame?.k === 'base' && frame.self?.kd === 'pc' && scope && !scope.maps?.includes(frame.map)) countMissing('map', `${frame.map}.rsw`);
      leave(); return;
    }
    const tuple = frame.self.look ?? stateLook(look, frame.self.cls);
    appearance = entryLook(tuple);
    boot(mapAlias);
    watchMissing();
    standInMobs(scope.mobsAbsent);
    installLookTables(tables ?? {});
    setupMusic();
    // A new base of the map already shown is Legacy's same-map teleport (Renderer/MapRenderer.js:180 the same map, :243-252 basic TP): Renderer.stop (:172)
    // leaves its last frame on the screen under the black fade (UI/Background.js:339-372 remove), so the eye keeps showing it; only another map waits for a first frame.
    const teleport = ready && map === frame.map;
    if (!teleport) ready = false;
    Background.reveal = !teleport || parked; // nothing of this map is on the screen: its first frame comes up from black, with no fade to black first
    Background.cut = immersive.on(); // R20: 沉浸模式 cuts a same-map teleport, no black fade (Background.remove: a reveal - another map, a parked one - goes first); the god view keeps upstream's
    if (parked) drawn = 0; played = true; // the kept map is shown again only once Legacy has drawn this session's frame
    parked = false;
    if (occluderWas === null) occluderWas = GraphicsSettings.occluderFade;
    GraphicsSettings.occluderFade = 'dither';
    if (followerLook) installGuardianNames(guardians.names);
    fit();
    const at = frame.self; view.enter(teleport, at);
    self = at;
    Session.AID = Session.GID = at.id;
    Session.Entity = new Entity();
    Session.Entity.set({ objecttype: Entity.TYPE_PC, GID: at.id, ...appearance, PosDir: [at.x, at.y, at.dir], speed: at.spd, clevel: at.lv, state: at.st });
    dressHero(Session.Entity, tuple);
    MapRenderer.onLoad = () => {
      ready = true; if (!teleport) drawn = 0; looks ??= preloadLooks({ rows: hubRows(map, [self.x, self.y]), at: [self.x, self.y], client: Client, pack: packLook, idle: lookIdle, done: () => { looks = null; } }); // MapRenderer.js:607 has just asked BGM.play for this map. R7: a base that loaded the map itself decodes the looks in sight too (prime)
      musicPlayback();
      Session.Entity.set({ PosDir: [self.x, self.y, self.dir], GID: Session.AID });
      EntityManager.add(Session.Entity);
      follower = followerLook ? spawnGuardian(Session.Entity, followerLook) : null;
      Camera.setTarget(Session.Entity);
      Camera.init();
      // Legacy's first Camera.updateState (Camera.js:469-481) would Renderer.resize to the whole window (Renderer.js:291-321) over the eye's panel
      // (fit): the state is the one it already draws (vFov 15, Renderer.js:125; no 3rd person, Camera.js:269), so a turn changes nothing else.
      Camera.state = Camera.states.isometric;
      // Camera.init writes its zoom (indoors its angles too) late, from its own import of MapRenderer (Camera.js:296-305): the director's cut comes
      // after that write (the same module asked for later settles later), or Legacy would ease the cut's zoom back towards its own.
      void import('./vendor/rbl/Renderer/MapRenderer.js').then(() => { immersive.map(Renderer.tick, teleport); view.aim(); });
      dots.enter(); Renderer.render(minimapFrame); // every map load: Renderer.stop (MapRenderer.js:172) has dropped the last map's callbacks
      drain(); // the map is there: now the units that came while it loaded, in order
      onLoading?.(false); // MapEngine.js:719 JoystickUI.append
    };
    // A new base of the map already entered is Legacy's own same-map teleport (MapRenderer.setMap: EntityManager.free, then onLoad).
    // bridge-hold: a map still loading is this base's (a primed destination: its onLoad is now this one) or is let go, as setMap ignores a call while loading (:151).
    if (MapRenderer.loading && map !== frame.map) MapRenderer.cancelLoad();
    map = frame.map; mobHpBar.map(map); life?.enter(map);
    queue = []; if (Background.reveal && !opening) Background.cover(); // r6: another map (not the eye opening, its own wait screen): black from its load on, lifted by its reveal
    // setMap's loading step takes the canvas off document.body (Renderer.remove); the eye's layer is not body, so it steps aside meanwhile.
    // An earlier map's reveal may still be fading, its veil the canvas's next sibling: setLoading takes the veil away (Background.js), so it goes first.
    if (!teleport) Background.cancel();
    const parent = canvas.parentNode, next = canvas.nextSibling;
    if (!teleport) onLoading?.(true);
    canvas.remove();
    texturesReset(); try { MapRenderer.setMap(`${frame.map}.gat`); } finally { parent?.insertBefore(canvas, next); }
  }
  function prime(name, covered = false) { // covered (r7): a travel sent from the page has covered the eye (travelSent): leave takes the cover down, it goes back up
    if (!scope?.maps?.includes(name) || map === name) return; gfx?.prefetchBake?.(name); // R2e G: a trip sent: its bake first
    boot(mapAlias);
    const lobby = held; held = null; // the film has paused the lobby's music (app.js pauseBgm): it stays held, not played over the film
    leave(true); if (covered) Background.cover();
    held = lobby;
    if (MapRenderer.loading) MapRenderer.cancelLoad();
    played = false; armPark(); looks?.(); looks = null; chatter.flush(); map = name; ready = false; parked = true; drawn = 0; // ready() stays false: nothing of it is drawn until a base enters it
    Session.Entity ??= new Entity(); // Sky.setUpCloudData lays the clouds around the hero (Sky.js:112-128); enter makes the real one
    MapRenderer.onLoad = () => { // a base entering meanwhile has put its own onLoad in place of this one
      ready = true; looks = preloadLooks({ rows: hubRows(name, HUB_NPCS.arrival), at: HUB_NPCS.arrival, client: Client, pack: packLook, idle: lookIdle, done: () => { looks = null; } }); // R7: then the looks of the NPCs in sight of the arrival (odin-tw-chatter); mapState stays 'loading' meanwhile
      // onMapComplete starts the frame loop right after this (MapRenderer.js:646-647): stopped again as leave(true) stops a kept map. r7: its reveal (:650) is no one's yet: the cover stays.
      queueMicrotask(() => { Renderer.stop(); BGM.stop(); SoundManager.stop(); armPark(); if (covered) Background.cover(); });
    };
    Background.reveal = true; // nothing is on the screen to fade away
    const parent = canvas.parentNode, next = canvas.nextSibling;
    canvas.remove();
    texturesReset(); try { MapRenderer.setMap(`${name}.gat`); } finally { parent?.insertBefore(canvas, next); }
  }
  return {
    get canvas() { return canvas; }, // a new one after the context was replaced (odin-rbl-context.mjs)
    // The packet feed of one sight session (odin-sight-link rbl): a base enters its map, every other event is a packet (odin-rbl-feed).
    // Closing it is the eye closing: Legacy stops and frees everything the session drew.
    open() {
      feed?.close();
      awaited = true;
      const playerDialog = id => {
        const actor = EntityManager.get(id);
        return actor && (actor.objecttype === Entity.TYPE_PC || actor.objecttype === Entity.TYPE_DISGUISED) ? actor.dialog : null;
      };
      const packets = createRblFeed({ hooks, PACKET, playerDialog, selfId: () => Session.AID, hasEntity: id => Boolean(EntityManager.get(id)) });
      const twGate = () => createTwGate({ hero: () => Session.Entity, loaded: event => lookDecoded(MemoryManager, DB.getBodyPath(event.cls, 0)), decode: (event, done, path = DB.getBodyPath(event.cls, 0)) => (path ? lookIdle(() => preloadLooks({ rows: [[event.cls, event.x, event.y, path]], at: [event.x, event.y], client: Client, pack: packLook, idle: lookIdle, done })) : done()) }); let failed = null, gate = twGate(), crowd = null; // R6: TW NPCs enter Legacy one at a time, at most TW_CAP at once. r9: one coming into sight is decoded at an idle moment first
      // 畫面人數天花板（odin-crowd-gate.mjs）：沒超過上限時事件原封不動；外圈的收掉影子（Legacy 自己的開關）與等級光環
      const crowdGate = () => createCrowdGate({ self: () => Session.AID, hero: () => Session.Entity?.position, level: () => balance.level, elite: job => mobHpBar.elite(job), guild: () => self?.gu,
        plain(id, on) { const e = EntityManager.get(id); if (!e) return; if (on) { e.hideShadow = true; e.aura.remove(EffectManager); } else { delete e.hideShadow; e.aura.load(EffectManager); } } }); crowd = crowdGate(); const yieldTo = event => { const e = event.soon ? EntityManager.get(event.id) : null; give(event); if (e?.remove_tick) e.remove_delay = CROWD.fadeMs; }; // 讓位的人快點淡掉；離場之後他的編號就變成 -1，要先抓住
      const fail = error => {
        failed = error;
        globalThis.console?.warn?.('Odin Legacy stage failed', error);
        try { leave(); } catch { map = null; }
      };
      const guard = createEventGuard({ self: () => Session.AID, forget: id => { EntityManager.remove(id); EffectManager.remove(null, id, null); }, note: msg => noteDiary('skip', { msg, map }) }), show = one => { if (gfx.bodies.take(one)) return true; const shown = packets.feed(one); heroMoves.after(one); return shown; }, draw = event => { if (potionFx.take(event)) return true; const one = heroMoves.before(event); return heroField ? heroField.draw(one, show) : show(one); }, give = one => guard.give(one, draw); // 一個事件丟錯只跳過那一個（odin-event-guard.mjs）
      const apply = event => { Session.serverTick = event.at; guard.give(event, one => immersive.event(one, Renderer.tick), false); if (life?.take(event)) return true; const out = crowd.pass(event).flatMap(one => gate.pass(one)); return out.length ? out.map(give).some(Boolean) : true; }; // a waiting TW entry is taken, not drawn yet
      const own = {
        // Runs inside the lane's apply step (rift-core listen): a failure here leaves Legacy's map for the session (the eye shows 地圖準備中
        // instead) and never reaches the lane.
        feed(event, frame) {
          if (own !== feed || failed) return false;
          try {
            if (event === undefined) { heroField?.reset(); gate = twGate(); crowd = crowdGate(); enter(frame); return false; }
            if (map === null || parked) return false; // a kept or primed map is not this session's scene until a base enters it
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
          leave(true);
        },
        diagnostics: () => ({ map, failed: failed ? String(failed) : null, ...packets.diagnostics(), tw: gate.counts(), guard: guard.counts(), crowd: crowd.counts() }), room: kind => crowd.room(kind), hit: ids => crowd.hit(ids),
        evict: id => { gate.pass({ e: 'out', id }); EntityManager.remove(id); }, restore: event => { if (own === feed && !failed) give(event); }, // 會生活的城鎮：收掉、還原伺服器送來的那一位（當下就放回去，不重新排隊）
        local: event => own === feed && !failed && map !== null && !parked && !queue && give(event), // a picture-only event (odin-tw-chatter)
        admit: now => { if (own === feed && !failed && map !== null && !parked && !queue) try { for (const one of crowd.admit()) for (const event of gate.pass(one)) yieldTo(event); for (const event of gate.admit(now)) give(event); } catch (error) { fail(error); } }, twWaiting: () => gate.waiting(), // in minimapFrame
      };
      // Runs at the end of MapRenderer.onLoad, outside the lane's apply step: its failure leaves the map the same way.
      drain = () => {
        const events = queue;
        queue = null;
        if (own !== feed || failed || !events) return;
        try { crowd.expect(events); for (const event of events) apply(event); } catch (error) { fail(error); }
      };
      feed = own;
      return own;
    },
    // True while Legacy's map is the eye's scene (entered or loading).
    active: () => map !== null && !parked, room: kind => feed?.room(kind) ?? CROWD.people[0], // room()：自己要加的路人現在最多可以有幾位（room('mob')：怪、小東西；odin-crowd-gate.mjs）
    strikeHit: ids => feed?.hit(ids), // 斷界的收據到了：打到的都要畫出來（odin-crowd-gate.mjs hit）
    // G8L-211 odin-smooth B: a session is open and its first frame may still come (no base yet, or its map is loading): the eye holds its shatter for it.
    waiting: () => feed !== null && (awaited || (map !== null && !(ready && drawn > 0 && !Background.behind))), // r9: and through a reveal's hold behind the eye's loading page (Background behind)
    loadPercent: () => (ready ? 100 : Background.percent),
    // G8L-211 bridge-hold: the Heimdall film is Legacy's loading screen - Legacy loads the next map behind its picture, parsed and on the GPU, before the
    // picture goes (Renderer/MapRenderer.js:193-232, :630-650). The destination is loaded so while the film plays and kept as a closed eye keeps its map
    // (one map); the base that follows enters it as the same map (enter: no reload). mapState(name): 'ready', 'loading', or null (not this map: failed, replaced).
    mapState: name => (map !== name ? null : ready && !looks ? 'ready' : 'loading'), prime,
    primeLooks(name) { if (!ahead && name === HUB_NPCS.map && scope?.maps?.includes(name) && map !== name) { boot(mapAlias); ahead = aheadLooks(keptLooks, { rows: hubRows(name, HUB_NPCS.arrival), at: HUB_NPCS.arrival, client: Client, pack: packLook, idle: lookIdle }); } }, // r4 (user 12/09 「利用這個畫面去載該載的東西」): a hero elsewhere at login (prime covers one on the tree) gets the World Tree's looks decoded behind the logo all the same (odin-tw-chatter aheadLooks). Once a page.
    looksAhead: () => ahead?.() ?? null, // { loaded, total } bytes while primeLooks runs (the logo's bar and hold), else null
    loading: () => MapRenderer.loading === true, // R5: Legacy's map requests are under way (the opening preload waits: opening-preload.mjs busy)
    loadingImage: () => Background.picture(), // a loading picture for the eye's wait screen once the hold has run out (odin-eye.js preparing)
    // 12/02 C: the page warms the stage while idle, before the first open (app.js scheduleOdinRblWarmup): the worker, the WebGL context and Legacy's
    // GL state (boot) are made then, not in the open's transition. Renderer.init starts Legacy's empty frame loop (Renderer.js:186 render(null));
    // with no map it stops again, as Legacy stops it before each map (MapRenderer.js:172 Renderer.stop): nothing is drawn until a base enters.
    warm() {
      boot(mapAlias);
      if (map === null) Renderer.stop();
    },
    // True once that map has loaded and Legacy has drawn it once: Legacy loads behind its loading image (MapRenderer.js:221-232) and draws the first
    // frames, with their set-up costs, before the image goes (:630-650). The eye has no loading image: its own picture stays until then (odin-eye.js legacy).
    ready: () => map !== null && ready && drawn > 0 && !Background.behind,
    // A map primed before the hero exists (app.js primeOdinMapEarly) has no self yet: nothing to dress. The look is not lost: the page keeps it
    // (lastState) and the base that makes the hero reads it (enter: selfLook), as Legacy dresses the player when its entity is made (MapEngine.js onLoad).
    updateSelfLook(look) {
      if (map === null || !self) return;
      const tuple = stateLook(look, self.cls);
      if (!tuple) { leave(); return; }
      const next = entryLook(tuple);
      for (const key of Object.keys(next)) if (next[key] !== appearance[key]) Session.Entity[key] = next[key];
      if (next.weapon !== appearance.weapon || next.shield !== appearance.shield || (tuple[11] ?? 0) !== Session.Entity.body) dressHero(Session.Entity, tuple);
      appearance = next;
    },
    // The eye's panel (CSS px), its device pixel ratio and where in it the hero stands (cx, cy; the middle by default). Kept until Legacy has
    // its context (the first covered base), then applied; an unchanged panel costs a comparison.
    away(on) { away = on === true; },
    ...(unseen.on ? { unseen: list => unseen.keep(list) } : {}), // 預設關：眼睛看不到這個就不算。 半開的眼睛：畫布上沒露出來的三角形（裁切座標），null＝整張都看得到
    size(width, height, dpr, cx = width / 2, cy = height / 2, scaleH = height) {
      away = false;
      panel.width = width; panel.height = height; ownDpr = dpr > 0 ? dpr : 1; panel.dpr = dots.cap(ownDpr); panel.cx = cx; panel.cy = cy; panel.scaleH = scaleH; if (width > 0 && height > 0) heroUv = [cx / width, 1 - cy / height];
      fit();
    },
    // The page's sound setting (SoundManager.play scales by its volume, Audio/SoundManager.js:121-127); not saved to Legacy's preferences.
    syncVolume() {
      SoundManager.volume = Math.max(0, Math.min(1, Number(volume()) || 0));
      if (musicSet && want) musicPlayback(); // bgm-loop: unmuting loads the track, muting stops it
    },
    // The eye shows (true) or no longer shows (false: closed, paused, tab hidden) Legacy's screen: the original BGM and the lobby's music take turns.
    music(on) {
      if (Boolean(on) === want) return;
      want = Boolean(on);
      if (want) Background.sync(); // a reveal's black veil is over the canvas before the eye unhides it
      musicPlayback();
    },
    // A gesture after the browser refused the track: ask again (autoplay rules); the lobby's own unlock (app.js unlockAudio) skips while this holds it.
    // bgm-loop R2: the element already holding this track (refused, or paused by iOS) is only played again; BGM.play on a paused element sets its src anew
    // (BGM.js:99, :141) and each tap fetched the track from the start (Tokyo log: rbl/BGM/13.mp3 every 3 s). A failed track waits for the next map or opening.
    resumeMusic() {
      if (!(musicSet && sounds() && ready && BGM.audio.paused) || BGM.audio.error) return;
      musicVolume();
      if (BGM.audio.src.endsWith(`/BGM/${BGM.filename}`)) BGM.audio.play()?.catch?.(() => {});
      else BGM.play(BGM.filename);
    },
    lobbyHeld: () => held !== null,
    // G8L-211 town explore: the map change an explore enter asked for shows Legacy's loading screen (Background.arm; 0 disarms), and the
    // stick turns with Legacy's camera (Renderer/Camera.js:533 direction, read by JoystickCharacterControl.js:34).
    exploreLoading: (ms, name) => Background.arm(ms, name), travelSent: (url, body, id) => want && Background.travel(url, body, id, map, HUB_NPCS.map) && (prime(Background.travelTo, true), true), travelRefused: id => Background.refused(id), // r6 (app.js roTravelCover; want: the eye shows this map). r7 (中控 12/10): the destination loads from the send on, under the cover (bridge-hold prime)
    // G8L-211 explore touch: the cell under client (x, y), Legacy's floor pick (MapRenderer.js:338-345 Altitude.intersect). null: no ground.
    explorePick(x, y) {
      if (map === null || parked || !ready || !Camera.target) return null;
      const box = canvas.getBoundingClientRect(), was = Mouse.screen, at = [0, 0];
      if (!(box.width > 0 && box.height > 0)) return null;
      Mouse.screen = { x: x - box.left, y: y - box.top, width: box.width, height: box.height };
      try {
        if (!Altitude.intersect(Camera.modelView, Camera.projection, at)) return null;
        const x = Math.floor(at[0]), y = Math.floor(at[1]);
        // The shared scene GAT also has walkable cells outside the Native sea-deck mask.
        if ((map === DECK.ship.scene || map === 'g8lv_sea') && (!aboard(DECK.ship, x, y) || !(Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE))) return null;
        return { x, y };
      }
      finally { Mouse.screen = was; }
    },
    exploreMark(cell) { marked = Number.isInteger(cell?.x) && Number.isInteger(cell?.y) ? { x: cell.x, y: cell.y } : null; },
    cameraDirection: () => Camera.direction,
    // G8L-211 搖桿帶動鏡頭（odin-explore.mjs follow）：鏡頭的左右角（室內原廠不讓轉、還沒有地圖、鏡頭在導演手上＝null）；拇指的角度
    cameraYaw: () => (map === null || parked || !ready || !Camera.target || indoorMap(map) ? null : immersive.heading()),
    cameraFollow: (deg, held) => { if (held) view.touch(); immersive.follow(deg, held); }, viewCamera: view.flag,
    // 諸神黃昏斷界：另一支檔（不在打包檔裡），要用的 Legacy 物件就是這一份；一頁裝一次。
    strike(install) {
      boot(mapAlias);
      strike ??= install({ Renderer, MapRenderer, EntityManager, Entity, SpriteRenderer, SpriteBatch, Camera, PostProcess, Damage, GraphicsSettings, Client, DB,
        SoundManager, AudioPreferences, Session, Altitude, lazyPost, reel: immersive.reel, flying: immersive.flying, elite: job => mobHpBar.elite(job), race: job => mobHpBar.race(job), glass, npc: tables?.npc,
        rested: () => balance.level <= 1 }); // 現在不吃力：斷界自己降的分級可以回來了。用 ≤1：怪群在的時候手機固定讓在第 1 級，要 12 隻以上才能出招，等 0 就永遠等不到
      return strike;
    }, weather(install) { boot(mapAlias); return weatherArt ??= install({ Renderer, Camera, MapRenderer, Sky, EffectManager, EntityManager, elite: job => mobHpBar.elite(job), Session, Altitude, GraphicsSettings, gfx, balance, skyLook, photoSun, tuneEnvironment, sky: () => !ownSky && gfx.shadowLight.env !== null, map: () => (parked ? null : map), local: event => feed?.local(event), watch: (id, way, ms) => life?.watch(id, way, ms) === true, figure(version, gid, x, y) { const look = guardianLook(guardians, version); if (!look) return null; installGuardianNames(guardians.names); if (EntityManager.get(gid)) EntityManager.remove(gid); const one = new Entity(); one.set({ objecttype: Entity.TYPE_PC, GID: gid, ...look, PosDir: [x, y, 4], speed: 200, name: '', hp: -1, maxhp: -1 }); unpickable(one); EntityManager.add(one); return one; }, turn(yaw, pitch) { immersive.hold(Renderer.tick); Camera.angleFinal[1] = yaw; Camera.angleFinal[0] = pitch; } }); }, // 全服氣象事件（odin-weather-stage.mjs，不在打包檔裡，?weatherart=1 而且伺服器開著才會叫）。turn：鏡頭轉向現場，同玩家自己拖。figure：甲板上的空服員（odin-ship-crew.mjs），大廳守護者那份全身圖
    heroField(install) { boot(mapAlias); return heroField ??= install({ Camera, EntityManager, Entity, Session, Altitude, local: event => feed?.local(event), look: { loaded: lookReady, decode: decodeLook, keep: holdLook }, clock: serverNow, npc: tables?.npc, place: () => (immersive.flying() || map === null || parked || life?.deck() ? null : map === 'g8l_hub' || map === 'prontera' ? 'home' : mobHpBar.town() ? 'town' : immersive.on() && !exploring() ? 'field' : 'eye'), striking: () => strike?.busy() === true || immersive.reel.steady() === 'held', playing: () => strike?.busy() === true || Boolean(immersive.reel.steady()), amount: k => balance.amount(k), elite: job => mobHpBar.elite(job) }); }, // 野外的天翼主角：另一支檔（不在打包檔裡），一頁裝一次。draw：每一筆事件真的畫的那一刻；frame：每格；reset：換圖、重連
    story(install) { boot(mapAlias); if (!storyMarks) immersive.crown(storyMarks = install({ EntityManager, Camera, Session, Altitude, track: trackGlState, map: () => (parked ? null : map), walker: who => life?.gidOf(who) ?? null, spot: who => life?.spot(who) ?? null, stay: (name, list) => life?.stay(name, list), hidden: () => immersive.flying() || strike?.busy() === true || loading() })); return storyMarks; }, /* 頭上的驚嘆號（odin-story-marks.mjs，不在打包檔裡，伺服器開著劇情才會叫） */ probe(install) { return install({ stage: this, balance, parts: () => ({ gfx, glass, gl: Renderer.gl, renderer: Renderer, settings: GraphicsSettings, camera: Camera, ask: occluderAsk, turns: TURNS, unseen, ridge: immersive.ridge, pose: fn => immersive.pose(fn) }), strength: fn => { const was = glassOn; glassOn = fn; return was; }, local: event => feed?.local(event), hero: () => ({ id: Session.AID, x: Session.Entity?.position[0] ?? 0, y: Session.Entity?.position[1] ?? 0 }), counts: () => ({ prog: live.prog, tex: live.tex, bytes: live.texBytes, load: loading() }) }); }, // 手機一鍵實測（odin-fxprobe.mjs；網址帶 ?fxprobe=1，app.js 才載）
    // G8L-211 camera drag: a finger at (x, y) turns Legacy's camera as its right-button drag does (Controls/MapControl.js:200-202, Core/Mobile.js:336-351
    // fill Mouse.screen and call Camera.rotate; Camera.js:384 turns 720 deg a screen width, :322-346 a second press within 500 ms back to straight);
    // null lets go (:317-319). The eye has no click-to-walk: while held the floor ray and the hover pick are off (MapRenderer.js:338, :418), and
    // afterwards Mouse.screen is the shell again, as it was. A drag turns and tilts at once (user 12/23, in place of 12/06 §7-1's turn only: odin-look-stage.mjs), never zooms (KEYS.CTRL false).
    cameraLook(x, y) { if (immersive.look(x, y)) return; // G8L-211 空拍機：拖曳是它的偏航／俯仰（g211-drone-cam PLAN §5.1），不轉 Legacy 的鏡頭
      if (x === null) { Camera.rotate(false); if (lookHeld) { Mouse.screen = idleScreen; Mouse.intersect = lookHeld.intersect; lookHeld = null; } return; }
      view.touch(); lookHeld ??= { intersect: Mouse.intersect };
      immersive.hold(Renderer.tick); // the player's finger: the director lets go
      Mouse.screen = lookScreen; Mouse.intersect = false; KEYS.SHIFT = true; KEYS.CTRL = false; // SHIFT 只給下面那次按下：原廠連點兩下連俯仰一起回正（Camera.js:330-346）
      lookScreen.x = x; lookScreen.y = y; lookScreen.width = Renderer.width; lookScreen.height = Renderer.height;
      if (!Camera.action.active) Camera.rotate(true);
      KEYS.SHIFT = false; // 拖曳照原廠是左右轉；上下由 odin-look-stage.mjs 同時加（原廠第三人稱也是一起，Camera.js:402-406）
    },
    // 12/06 user: the turn lives in full screen only; leaving it (odin-fullscreen.mjs set, every way out) puts the view back as a map entry does
    // (Camera.init, Camera.js:267-303: angle, height and zoom from the start; the stage's onLoad calls the same). 2nd package's pinch zoom resets here too.
    cameraReset() {
      immersive.set(false, Renderer.tick, true);
      this.cameraLook(null);
      if (zoomHome) { Object.assign(CameraPreferences, zoomHome); CameraPreferences.save(); } // Camera.init reads it (Camera.js:299-303)
      if (Camera.target) view.home(); // no map yet: nothing turned
    },
    // 2nd package (12/06 user: full screen only, odin-explore.mjs zoom): two fingers spread by px (closer: negative) zoom Legacy's camera in by
    // Camera.setZoom (Camera.js:421-434: its bounds, altitude range x MIN_ZOOM .. MAX_ZOOM or MAX_ZOOM_INDOOR, and its save), at the rate of its
    // drag zoom (Camera.js:373: zoomStep / 10 per px). Legacy's phone pinch is Mobile.js:355-363. The save is taken back by cameraReset.
    cameraZoom(px) { if (immersive.zoom(px)) return; // G8L-211 空拍機：雙指是沿視線推拉（PLAN §5.1），不改 Legacy 的 zoom
      if (!Camera.target) return; // no map yet (setZoom ignores 0 / NaN itself: Camera.js:422)
      view.touch(); zoomHome ??= { zoom: view.zoomBefore, indoorZoom: CameraPreferences.indoorZoom };
      immersive.hold(Renderer.tick);
      Camera.setZoom(-px / 10);
    },
    // 沉浸模式's switch (odin-fullscreen.mjs, full screen only). Off is a cut back to Legacy's own view, as a map entry puts it (Camera.init).
    immersive(on) { const flew = immersive.flying() || immersive.landed(); // G8L-211 空拍機（odin-hunt-stage.mjs）結束時已把鏡頭還原成進入前的樣子（PLAN 驗收 16），不重設
      immersive.set(on, Renderer.tick);
      if (flew) return;
      if (!on && Camera.target) view.home();
    },
    greet: make => life?.greet(make), npcAround: (name, at) => life?.around(name, at) ?? [], sights: v => life?.sights(v), elsewhere: (id, out) => life?.elsewhere(id, out), drawn: fn => immersive.drawn(fn), drone: () => immersive.pad(), minimap: view => { minimapView = typeof view === 'function' ? view : null; }, glassClaims: (x, y) => glass?.claims(x, y) ?? false, glassRub: (id, x, y) => glass?.rub(id, x, y), // drone: 空拍機開著時的操作面（搖桿、升降、回到角色），沒開是 null; the explore minimap's frame (null: none); 鏡頭玻璃層（使用者 12/09 ①）：起點在霧／水上＝擦、不轉鏡頭（odin-explore wipe），擦的手指移動（rub）
    diagnostics: () => ({ map, parked, booted, failure, settle: { tex: texturesLoading(), looks: looks !== null, baking: Boolean(gfx?.baking?.()), behind: Background.behind, held: Background.held }, ...immersive.diagnostics(), gfx: gfx?.diagnostics() ?? null, glass: glass?.diagnostics() ?? null, unseen: unseen.diagnostics(), balance: balance.diagnostics(), dpr: fitted.dpr, missing: { ...missing.counts }, follower: follower?.GID ?? null, feed: feed?.diagnostics() ?? null,
      music: musicSet ? { want, ready, file: BGM.filename, playing: !BGM.audio.paused, lobbyHeld: held !== null } : null }),
  };
}
