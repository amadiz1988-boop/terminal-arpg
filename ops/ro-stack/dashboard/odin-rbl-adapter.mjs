// G8L-211 P1: what roBrowserLegacy's entity code (vendor/robrowser-legacy, PLAN g211-odin-port-design §3.2) imports, bound to the Odin eye.
// The vendor files import from here instead of Legacy's own modules (V1); nothing here decides a walk, a facing or an action: that is the
// vendor code. This module only answers the environment Legacy reads: its clocks, the map cells, the entity registry and the asset tables.
// Loaded only through rift-core -> odin-entities after the first open intent (ROBROWSER-MAP rule 4), never with the page.
import LegacyPathFinding from './vendor/robrowser-legacy/Utils/PathFinding.js';

// Two clocks (PLAN §1.2-2). local is Legacy's Date.now()/Renderer.tick: an epoch ms, because EntityAction.js:83 tells a relative delay from an
// absolute one by `delay < 1e9`. server is Session.serverTick (Engine/MapEngine.js:466): sight's own `at`. The caller sets both before each step.
const clock = { local: 0, server: 0 };
const ORIGIN = Number.isFinite(globalThis.performance?.timeOrigin) ? globalThis.performance.timeOrigin : 0;
// A page-clock time (performance.now(), what the eye draws with) as Legacy's epoch Date.now().
export const epochOf = t => ORIGIN + t;
export function setClock(localT, serverAt) {
  clock.local = epochOf(localT);
  clock.server = serverAt;
}
// A cue or a drawing at page time t: Date.now() only; serverTick is read only while a packet is applied (computeWalkStartTick), set by setClock.
export function setLocalClock(localT) { clock.local = epochOf(localT); }
export const clockNow = () => clock.local;

// Legacy reads `Date.now()`: the set clock. Shadowing the global in the vendor modules' scope is what lets the function bodies stay verbatim.
// `new Date()` (only the timestamp of a debug console line, EntityWalk.js:692) stays the wall clock.
class AdapterDate extends globalThis.Date {
  static now() { return clock.local; }
}
export { AdapterDate as Date };
// Renderer.js:398-401: tick is Date.now() of the frame.
export const Renderer = Object.freeze({ get tick() { return clock.local; } });
// Engine/SessionStorage.js: serverTick for computeWalkStartTick (EntityWalk.js:89-111), Entity for onPlayerMove (Main.js:44-54).
export const Session = { get serverTick() { return clock.server; }, Entity: null, AdminList: [] };
// Renderer/Map/Altitude.js:359-364. A top-down 2D stage has no height (PLAN §1.2-3).
export const Altitude = Object.freeze({ TYPE: Object.freeze({ NONE: 1, WALKABLE: 2, WATER: 4, SNIPABLE: 8 }), getCellHeight: () => 0 });
// DB/Status/StatusState.js:43-60, the bits EntityWalk.js:28-36 reads at load.
export const StatusState = Object.freeze({ EffectState: Object.freeze({ RIDING: 0x20, DRAGON1: 0x80000, WUGRIDER: 0x200000, MADOGEAR: 0x400000,
  DRAGON2: 0x800000, DRAGON3: 0x1000000, DRAGON4: 0x2000000, DRAGON5: 0x4000000 }) });
// DB/Jobs/JobConst.js:253-265, the jobs MapEngine/Entity.js:850-854 names.
export const JobId = Object.freeze({ KAGEROU: 4211, OBORO: 4212, KAGEROU_B: 4223, OBORO_B: 4224 });
// DB/DBManager.js getWeaponAction / getAttackSlice (EntityAction.js:92-108). What Legacy keeps in entity.weapon (a view id it looks up)
// is here the answer already looked up from the entity's look in the generated WeaponAction / AttackSlice tables (combat-act-profile,
// DECISIONS:1403; odin-entities armSwing). An entity nobody armed gets Legacy's "No action loaded yet" (EntityAction.js:110-112): ATTACK1, no slice.
export const DB = Object.freeze({
  getWeaponAction: weapon => weapon?.attack ?? 0,
  getAttackSlice: (job, weapon) => weapon?.slice ?? null,
});
// Core/Client.js: set() asks for the shadow sprite; files are this project's manifests, not Client's.
export const Client = Object.freeze({ loadFile() {} });

// Renderer/EntityManager.js: the store's own map of live entities, bound for the length of one store call (withStore).
let registry = null;
export const EntityManager = {
  get: id => registry?.get(id) ?? null,
  add(entity) { registry?.set(entity.GID, entity); },
  pendingTransformations: {},
  getFocusEntity: () => null,
};

// The class set() builds and its action table: odin-entities binds them once (an import of its own would be a module cycle,
// odin-entities -> vendor -> this file -> odin-entities). Live bindings: the vendor reads them only when called.
export let Entity = null;
export let entityAction = null;
export function bindEntity(EntityClass, actionInit) { Entity = EntityClass; entityAction = actionInit; }

// Map cells (PLAN §3.2, 中控補充 A): PathFinding.setGat takes the window the map-cells loader holds (odin-map-cells.mjs, PR #617); while it
// loads or after it failed that window is all walkable. With no loader at all (a store used on its own) one all-walkable map of rAthena's
// largest size stands in, built once (a store on its own is a test's; the page's always has the loader, whose own fallback is all walkable).
const MAX_MAP = 512;
// straight: a server start is set (withServerStart), at straightX, straightY. Plain values: nothing is allocated per walk.
let fallback = null, cells = null, straight = false, straightX = 0, straightY = 0;
const counts = { searches: 0, straightWalks: 0 };
// One store call into Legacy: its EntityManager, Session.Entity (onPlayerMove, Main.js:44-54) and map cells, bound for that call only, so
// nothing here holds an entity or a loader once the call returns (a closed eye holds nothing, ROBROWSER-MAP rule 4).
export function withStore(map, self, source, fn, arg) {
  const was = registry, wasSelf = Session.Entity, wasCells = cells;
  registry = map; Session.Entity = self; cells = source;
  try { return fn(arg); } finally { registry = was; Session.Entity = wasSelf; cells = wasCells; }
}
function currentGat() {
  const gat = cells?.();
  if (gat) return gat;
  fallback ??= Object.freeze({ width: MAX_MAP, height: MAX_MAP, cells: new Uint8Array(MAX_MAP * MAX_MAP).fill(Altitude.TYPE.WALKABLE | Altitude.TYPE.SNIPABLE),
    types: Altitude.TYPE, originX: 0, originY: 0 });
  return fallback;
}
// The server start of the walk being applied: Native already walked from there to its destination on server cells.
export function withServerStart(fx, fy, fn, arg) {
  const was = straight, wasX = straightX, wasY = straightY;
  straight = true; straightX = fx; straightY = fy;
  try { return fn(arg); } finally { straight = was; straightX = wasX; straightY = wasY; }
}
// Legacy's search, on the window's own coordinates. Deviation (中控補充 C, REPORT): Legacy 00018f7 search returns 0 for some paths
// rAthena walks around a wall (8 of 36 in the #617 review, the original file on a full-map GAT too), and EntityWalk.walkTo then does not
// move at all while the server walks. When walkTo's last try, the one from the server's start (EntityWalk.js:418-423), finds nothing,
// Legacy's own straight line (PathFinding.searchLongIgnoreCellType, the one walkToNonWalkableGround uses) takes the server's route.
export const PathFinding = Object.freeze({
  MAX_HEAP: LegacyPathFinding.MAX_HEAP,
  MAX_WALKPATH: LegacyPathFinding.MAX_WALKPATH,
  search(x0, y0, x1, y1, range, out) {
    counts.searches++;
    const gat = currentGat(), ox = gat.originX, oy = gat.originY;
    LegacyPathFinding.setGat(gat);
    let total = LegacyPathFinding.search(x0 - ox, y0 - oy, x1 - ox, y1 - oy, range, out);
    for (let i = 0; i < total * 2; i += 2) { out[i] += ox; out[i + 1] += oy; }
    if (!total && straight && x0 === straightX && y0 === straightY) {
      const line = LegacyPathFinding.searchLongIgnoreCellType(x0, y0, x1, y1, range, out);
      if (line.success) { total = line.pathLength + 1; counts.straightWalks++; }
    }
    return total;
  },
});
export const pathStats = () => ({ ...counts });

// calcAnimation reads only act.animations.length and act.delay (EntityRender.js:922-1056). Our three asset formats (monster atlas,
// showcase manifest, A0 cadence) are not ACT objects: one view object, rewritten per call, stands for the one action (PLAN §1.2-4).
export const actView = { animations: { length: 1 }, delay: 0 };
export function setActView(frames, delayMs) {
  actView.animations.length = Math.max(1, Math.floor(frames) || 1);
  actView.delay = Number.isFinite(delayMs) && delayMs > 0 ? delayMs : 0;
  return actView;
}
// The leaf stubs set() and setAction/calcAnimation reach on an entity (mixins Legacy has and this port does not: GL, UI, sound).
export const NO_SOUND = Object.freeze({ free() {}, freeOnAnimationEnd() {} });
export const NO_FILES = Object.freeze({ shadow: Object.freeze({ spr: null, act: null }) });
