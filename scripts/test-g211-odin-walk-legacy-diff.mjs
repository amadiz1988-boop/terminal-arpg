// G8L-211 odin walk resume (M71): differential test. The same packets go to the sight store and to the REAL Legacy code, on one test clock, and the shown position, direction and arrival must agree.
// Entries, traced from the packet: someone else's walk is rAthena clif_move -> unit_walkingType -> clif_sight.inc:254-255 `mv`, and in Legacy Engine/MapEngine/Entity.js:3010,:116 onEntitySpam -> Renderer/Entity/Entity.js:229 set.
// Our own is ZC_NOTIFY_PLAYERMOVE -> clif_sight.inc `mv`, and in Legacy Engine/MapEngine/Main.js:45 onPlayerMove -> walkTo. set, walkTo, walkProcess and PathFinding are the real modules; the row's `kd: 'self'` picks the second entry.
// Only what set and the walk do not read is stood in: Altitude (open ground, height 0), SessionStorage (serverTick), StatusState, Client, gl-matrix, EntityAction (setAction, ACTION), EntityView (files), EntityLife, and the other mixins, empty.
// Needs the read-only Legacy snapshot (ODIN_LEGACY_ROOT, default below): skipped, with the reason printed, when absent.
// One change to the Legacy modules as they load: Float32Array is Float64Array, so that |delta| <= 1e-6 judges their rules and not 32-bit rounding at coordinates near 100 (one step is 7.6e-6).
// Declared differences, each counted and printed, none of them a tolerance:
// - No client pathfinding: where the Legacy path is not one straight line from the shown position, the start, the end, the arrival time and the direction of every frame must agree; the position in the middle is known to differ.
//   So a further change after a bent walk starts from a shown position that already differs: "the start agrees" holds for the first change only; the end and the arrival time generally agree, and do not where a clamp, the floor or the 16 / 32 cell limit comes in. Obstacles are out of this grid: on open ground the first waypoint and the 32-cell limit need no search, on a real map they would.
// - No clock-mismatch guard (EntityWalk.js:101 elapsed > 4 x path): those cells start at their fast-forward instead of now. The other cells of the grid hold us to everything else.
// - Shown on the end's own cell, Legacy's direction comes from a reset path entry (:471-476 reads path[2] = 0, the way to the map's corner): we compare the position, not that direction.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createEntityStore, lookTo, walkStart } from '../ops/ro-stack/dashboard/odin-entities.js';

const legacyRoot = (process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/');
const src = `${legacyRoot}/src`;
const hasLegacy = existsSync(`${src}/Renderer/Entity/EntityWalk.js`);
const skip = !hasLegacy && `no Legacy snapshot at ${src}`;
if (!hasLegacy) console.log(`SKIP test-g211-odin-walk-legacy-diff: Legacy snapshot not found at ${src} (set ODIN_LEGACY_ROOT)`);
const LEGACY_COMMIT = '00018f7';

const stub = {
  'Renderer/Map/Altitude.js': 'export default { getCellHeight() { return 0; } };',
  'Engine/SessionStorage.js': 'export default { serverTick: 0, AdminList: [] };',
  'DB/Status/StatusState.js': 'export default { EffectState: { RIDING: 1, DRAGON1: 2, DRAGON2: 4, DRAGON3: 8, DRAGON4: 16, DRAGON5: 32, WUGRIDER: 64, MADOGEAR: 128 } };',
  'Utils/gl-matrix.js': 'export default { vec3: { create() { return new Float64Array(3); } }, mat4: { create() { return new Float64Array(16); } } };',
  'Core/Client.js': 'export default { loadFile() {} };',
  'Renderer/Entity/EntityAction.js': 'export default function () { this.ACTION = { IDLE: 0, WALK: 1, DIE: 8 }; this.action = 0; this.animation = {}; this.setAction = ({ action }) => { this.action = action; }; };',
  'Renderer/Entity/EntityView.js': 'export default function () { this.files = { shadow: {} }; };',
  'Renderer/Entity/EntityLife.js': 'export default function () { this.life = { hp: -1, hp_max: -1 }; };',
};
const REAL = new Set(['Renderer/Entity/Entity.js', 'Renderer/Entity/EntityWalk.js', 'Utils/PathFinding.js']);
let loaded;
const legacy = () => loaded ??= (async () => {
  const base = pathToFileURL(src).href;
  registerHooks({
    resolve(specifier, context, next) {
      if (/^(DB|Renderer|Engine|Core|Utils|Controls|UI|Audio|Network|Vendors|Loaders|Preferences)\//.test(specifier)) return { url: `${base}/${specifier}`, shortCircuit: true };
      if (specifier.startsWith('.') && context.parentURL?.startsWith(base)) return { url: new URL(specifier, context.parentURL).href, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (!url.startsWith(base)) return next(url, context);
      const rel = url.slice(base.length + 1);
      if (Object.hasOwn(stub, rel)) return { format: 'module', source: stub[rel], shortCircuit: true };
      if (REAL.has(rel)) return { format: 'module', source: `const Float32Array = Float64Array;${readFileSync(fileURLToPath(url), 'utf8')}`, shortCircuit: true };
      return { format: 'module', source: 'export default function () {};', shortCircuit: true };
    },
  });
  const { default: Entity } = await import(`${base}/Renderer/Entity/Entity.js`);
  const { default: PathFinding } = await import(`${base}/Utils/PathFinding.js`);
  const { default: session } = await import(`${base}/Engine/SessionStorage.js`);
  const SIZE = 400, TYPE = { NONE: 0, WALKABLE: 1, SNIPABLE: 2 };
  PathFinding.setGat({ width: SIZE, height: SIZE, cells: new Uint8Array(SIZE * SIZE).fill(TYPE.WALKABLE), types: TYPE });
  const actorOf = (kd, spd, x, y) => {
    const actor = new Entity();
    actor.objecttype = kd === 'mob' ? Entity.TYPE_MOB : Entity.TYPE_PC;
    actor.walk.speed = spd;
    actor.position[0] = x; actor.position[1] = y;
    return actor;
  };
  return { actorOf, session };
})();
const realNow = Date.now, realWarn = console.warn, realTrace = console.trace;
let clock = 0;
// walkProcess warns on a route left under an idle action: that is what set does to a walk it stops, and no finding here.
const onClock = fn => { Date.now = () => clock; console.warn = console.trace = () => {}; try { return fn(); } finally { Date.now = realNow; console.warn = realWarn; console.trace = realTrace; } };
const START = 100000;
const SELF = { id: 1, kd: 'pc', cls: 0, x: 50, y: 50, dir: 0, st: 0, spd: 150, opt: 0, lv: 1, src: 'sight' };
const ID = 2;
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1e-6, `${label}: ours ${actual}, Legacy ${expected}`);

// Both sides of one row of the table, moved together: a store and a Legacy entity. kd 'self' is our own character, the others someone else's.
function pair(env, { kd, spd, x, y }) {
  const store = createEntityStore();
  if (kd === 'self') store.base({ ts: START, map: 'prontera', self: { ...SELF, id: ID, x, y, spd } });
  else {
    store.base({ ts: START, map: 'prontera', self: SELF });
    store.apply({ e: 'in', at: START, id: ID, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 0, st: 0, spd, opt: 0, lv: 1, src: 'sight' });
  }
  const actor = env.actorOf(kd, spd, x, y);
  const mv = (fx, fy, tx, ty, t0, at, packetSpd) => {
    clock = at; env.session.serverTick = at;
    onClock(() => {
      if (kd === 'self') actor.walkTo(fx, fy, tx, ty, undefined, t0, undefined); // Main.js:45
      else actor.set({ ...(packetSpd === undefined ? {} : { speed: packetSpd }), moveStartTime: t0, MoveData: [fx, fy, tx, ty] }); // Network/PacketStructure.js: speed, moveStartTime, MoveData, in this order
    });
    store.apply({ e: 'mv', id: ID, fx, fy, tx, ty, t0, at, ...(packetSpd === undefined ? {} : { spd: packetSpd }) });
  };
  const show = t => { clock = t; onClock(() => actor.walkProcess()); return store.values(t).find(e => e.id === ID); };
  return { store, actor, mv, show };
}
// What the Legacy path is, from what walkTo left: its waypoints, whether the shown position starts a straight line through all of them, and its own numbers.
function pathOf(actor) {
  const { walk, position } = actor, n = walk.total / 2;
  const points = [];
  for (let i = 1; i < n; i++) points.push([walk.path[i * 2], walk.path[i * 2 + 1]]);
  const [ex, ey] = points.at(-1) ?? [walk.path[0], walk.path[1]], dx = ex - position[0], dy = ey - position[1];
  const straight = points.every(([x, y]) => Math.abs((x - position[0]) * dy - (y - position[1]) * dx) < 1e-9);
  let client = 0;
  let last = [position[0], position[1]];
  for (const [i, [x, y]] of points.entries()) {
    const sx = x - last[0], sy = y - last[1];
    client += (i === 0 ? Math.hypot(sx, sy) : sx && sy ? 1.414 : 1) * walk.speed;
    last = [x, y];
  }
  let arrival = walk.tick;
  const ends = [];
  for (let i = 0; i < points.length; i++) { arrival += walk.segmentDurations[i] || 1; ends.push(arrival); }
  return { cells: points.length, straight, client, arrival, ends, firstMs: walk.segmentDurations[0] || 1, end: [ex, ey] };
}

// Where the entity is shown when the new walk arrives, relative to the server's start of that walk. `walked` gets there on a Legacy-and-store walk, in cells along `along`, from `back` cells behind the server's start (or from `off`); `at` stands there.
const SERVER = { x: 100, y: 100 };
const DISPLAYS = [
  { name: 'on the server start', at: [0, 0] },
  ...[[0.5, 1], [1.5, 2], [3.2, 4]].map(([walked, ahead]) => ({ name: `walked ${walked} along x, server cell ahead`, walked, along: [1, 0], back: ahead })),
  ...[[1.5, 1], [3.2, 3]].map(([walked, behind]) => ({ name: `walked ${walked} along x, server cell behind`, walked, along: [1, 0], back: behind })),
  ...[[0.5, 1], [1.5, 2], [3.2, 4]].map(([walked, ahead]) => ({ name: `walked ${walked} on the diagonal`, walked, along: [1, 1], back: ahead })),
  { name: 'walked 2.3 along y', walked: 2.3, along: [0, 1], back: 2 },
  { name: 'walked 2.6 along y', walked: 2.6, along: [0, 1], back: 3 },
  ...[[-16, 0], [16, 0], [-17, 0], [17, 0], [0, 16], [0, -17], [16, 1], [11, 11], [12, 12]].map(at => ({ name: `standing at ${at.join()}`, at })),
  // The two 16-cell rules. Someone else's packet looks at the real position first (Entity.js:375), then walkTo at the rounded cell (EntityWalk.js:342); our own has only the second.
  ...[16.1, 16.2, 16.4, 16.5, 16.6].flatMap(walked => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(along => ({ name: `walked to ${walked} cells along ${along.join()}`, walked, along, back: 0 }))),
  { name: 'walked to 11.4 cells on the diagonal: real 16.12, rounded 15.56', walked: 11.4, along: [1, 1], back: 0 },
  { name: 'walked to 11.3 cells on the diagonal: both under 16', walked: 11.3, along: [1, 1], back: 0 },
  // Real distance under 16 with the rounded cell over it: hypot(15.6, 3) = 15.89, hypot(16, 3) = 16.28.
  { name: 'walked 15.6 along x, three rows off: real under 16, rounded over', walked: 15.6, along: [1, 0], off: [0, 3] },
  { name: 'walked 15.8 along x, three rows off: both over', walked: 15.8, along: [1, 0], off: [0, 3] },
  { name: 'walked 15.4 along x, three rows off: both under', walked: 15.4, along: [1, 0], off: [0, 3] },
];
const ROUTES = [['same way', 6, 0], ['back', -6, 0], ['across', 0, 6], ['diagonal', 4, 4], ['knight', 5, 2], ['one cell', 1, 0], ['far', 14, 0], ['south', 0, -6], ['south west', -4, -4], ['knight back', -2, -5]];
const SPEEDS = [100, 150, 300];
const LATES = [['now', 0], ['1 cell late', -1], ['5 cells late', -5], ['1 cell early', 1]];
const KINDS = ['mob', 'pc', 'self'];

function samples(at, spd, { arrival, ends, firstMs }) {
  const out = [at];
  const unit = Math.max(spd, 1);
  for (let k = 0.25; at + k * unit < arrival; k += spd >= 300 ? 0.5 : 0.75) out.push(at + k * unit);
  // The edges of every cell: the direction changes there, and within 0.001 of the first waypoint (EntityWalk.js:782-790).
  for (const end of ends) out.push(end - 1e-3, end + 1e-3);
  // A first segment of 1 cell is inside the window at 0.1% of its time left; off the axis, at up to 0.2% on one axis and not yet the other.
  if (ends.length) out.push(ends[0] - firstMs * 0.0015, ends[0] - firstMs * 0.0025);
  return [...out, arrival + 5000].filter(t => t >= at).sort((a, b) => a - b);
}
const tally = { rows: 0, straight: 0, bent: 0, clockGuard: 0, ownCell: 0, display: 0, server: 0, realOverRoundedUnder: 0, fellBack: 0, noPath: 0, stopped: 0, ignored: 0, oneCell: 0, changedSpeed: 0, timeZero: 0 };
// Before the row's new walk: the same shown position on both sides.
function bring(env, { kd, spd, display, server }) {
  let at = START, w;
  if (display.walked !== undefined) {
    const [ox, oy] = display.off ?? [-display.along[0] * display.back, -display.along[1] * display.back];
    const sx = server.x + ox, sy = server.y + oy;
    w = pair(env, { kd, spd, x: sx, y: sy });
    const unit = display.along[0] && display.along[1] ? 1.414 : 1;
    w.mv(sx, sy, sx + display.along[0] * 25, sy + display.along[1] * 25, at, at);
    at += display.walked * unit * spd;
    w.show(at);
  } else {
    w = pair(env, { kd, spd, x: server.x + display.at[0], y: server.y + display.at[1] });
  }
  const before = w.show(at);
  near(before.x, w.actor.position[0], 'shown x before the new walk');
  near(before.y, w.actor.position[1], 'shown y before the new walk');
  return { w, at, before };
}
// A packet that starts no walk: Legacy leaves the entity as it is at the end of set/walkTo; `moving` tells whether an old walk goes on (ours and Legacy's alike).
function heldRow(w, at, spd, label, moving) {
  for (const t of [at, at + spd / 2, at + spd * 3, at + spd * 40]) {
    const ours = w.show(t);
    near(ours.x, w.actor.position[0], `x at ${t} ${label}`); near(ours.y, w.actor.position[1], `y at ${t} ${label}`);
    assert.equal(ours.dir, w.actor.direction, `dir at ${t} ${label}`);
    assert.equal(ours.headDir ?? 0, w.actor.headDir, `head at ${t} ${label}`);
    if (!moving) assert.equal(ours.walking, false, `walking at ${t} ${label}`);
  }
}
// One row. Returns nothing: every disagreement is an assertion.
function row(env, { kd, spd, display, route: [, dx, dy], late: [, lateCells], server = SERVER, packetSpd }) {
  const tx = server.x + dx, ty = server.y + dy;
  const { w, at, before } = bring(env, { kd, spd, display, server });
  const t0 = lateCells === 'zero' ? 0 : Math.round(at + lateCells * spd);
  const speed = packetSpd ?? spd;
  w.mv(server.x, server.y, tx, ty, t0, at, packetSpd);
  const label = `${kd} spd ${spd}${packetSpd === undefined ? '' : ` then ${packetSpd}`} ${display.name} ${server.x},${server.y} to ${dx},${dy} t0 ${lateCells}`;
  assert.equal(w.store.diagnostics.rejected, 0, `rejected ${w.store.diagnostics.lastReason}: ${label}`);
  tally.rows++;
  const realFar = Math.hypot(before.x - server.x, before.y - server.y) > 16;
  const roundedFar = Math.hypot(Math.round(before.x) - server.x, Math.round(before.y) - server.y) > 16;
  if (kd !== 'self' && realFar && !roundedFar) tally.realOverRoundedUnder++;
  if (dx === 0 && dy === 0) {
    tally[kd === 'self' ? 'ignored' : 'stopped']++;
    heldRow(w, at, spd, label, kd === 'self');
    return;
  }
  if (w.actor.walk.total === 0) {
    tally.noPath++;
    heldRow(w, at, speed, label, false);
    return;
  }
  const legacyPath = pathOf(w.actor);
  tally[(kd === 'self' ? roundedFar : realFar || roundedFar) ? 'server' : 'display']++;
  if (!roundedFar && !realFar && (w.actor.position[0] !== before.x || w.actor.position[1] !== before.y)) tally.fellBack++;
  if (packetSpd !== undefined && packetSpd !== spd) tally.changedSpeed++;
  if (t0 === 0) tally.timeZero++;
  if (legacyPath.cells === 1) tally.oneCell++;
  const shownFrom = w.store.values(-Infinity).find(e => e.id === ID);
  near(shownFrom.x, w.actor.position[0], `start x ${label}`);
  near(shownFrom.y, w.actor.position[1], `start y ${label}`);
  const elapsed = at - t0;
  if (t0 !== 0 && elapsed > 0 && elapsed > legacyPath.client * 4 && legacyPath.cells > 0) { tally.clockGuard++; return; }
  for (const t of samples(at, speed, legacyPath)) {
    const ours = w.show(t);
    const finished = t >= legacyPath.arrival;
    if (finished) {
      near(ours.x, legacyPath.end[0], `end x at ${t} ${label}`); near(ours.y, legacyPath.end[1], `end y at ${t} ${label}`);
      near(w.actor.position[0], legacyPath.end[0], `Legacy end x ${label}`);
    }
    assert.equal(ours.headDir ?? 0, w.actor.headDir, `head at ${t} ${label}`);
    if (legacyPath.cells > 0) {
      if (Math.abs(t - legacyPath.arrival) > 1e-6) assert.equal(ours.walking, !finished, `walking at ${t} of ${legacyPath.arrival}: ${label}`);
      assert.equal(ours.dir, w.actor.direction, `dir at ${t} ${label}`);
    }
    if (legacyPath.straight) {
      near(ours.x, w.actor.position[0], `x at ${t} ${label}`);
      near(ours.y, w.actor.position[1], `y at ${t} ${label}`);
    }
  }
  tally[legacyPath.cells === 0 ? 'ownCell' : legacyPath.straight ? 'straight' : 'bent']++;
}

test('the Legacy snapshot is the commit these rows were checked against', { skip }, () => {
  const head = execFileSync('git', ['-c', `safe.directory=${legacyRoot}`, '-C', legacyRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
  assert.ok(head.startsWith(LEGACY_COMMIT), `snapshot at ${head}, expected ${LEGACY_COMMIT}`);
});
test('Legacy differential: a new walk from every shown position, route, speed, kind and lateness (Entity.js:229-391, EntityWalk.js:331-477,:649-800)', { skip, timeout: 240000 }, async () => {
  const env = await legacy();
  for (const display of DISPLAYS) for (const route of ROUTES) for (const spd of SPEEDS) for (const kd of KINDS) for (const late of LATES)
    row(env, { kd, spd, display, route, late });
  // Unset positions: Legacy reads any exact 0,0 as never placed; only both zero counts (:339).
  for (const { x, y, server } of [{ x: 0, y: 0, server: { x: 5, y: 5 } }, { x: 0, y: 7, server: { x: 3, y: 7 } }, { x: 7, y: 0, server: { x: 7, y: 3 } }]) for (const route of ROUTES.slice(0, 4)) for (const kd of KINDS)
    row(env, { kd, spd: 150, display: { name: `standing at ${x},${y}`, at: [x - server.x, y - server.y] }, route, late: LATES[0], server });
  // A server start whose x and y differ, near the limit on both axes.
  for (const at of [[3, 0], [-3, 0], [0, 3], [16, 0], [17, 0], [0, 16], [0, 17]]) for (const route of ROUTES) for (const kd of KINDS)
    row(env, { kd, spd: 150, display: { name: `standing at ${at.join()} of 120,90`, at }, route, late: LATES[0], server: { x: 120, y: 90 } });
  // On the diagonal across 128, x and y round differently, and the straight line still has to read as straight.
  for (const walked of [2.1, 2.3, 2.7, 2.9, 3.1]) for (const kd of KINDS)
    row(env, { kd, spd: 150, display: { name: `walked ${walked} across 128`, walked, along: [1, 1], back: 3 }, route: ROUTES[3], late: LATES[0], server: { x: 129, y: 128 } });
  console.log(`LEGACY-DIFF ${JSON.stringify(tally)}`);
  // The grid has to reach what it claims, or a rule of it was never compared.
  assert.ok(tally.straight > 1000 && tally.bent > 1000 && tally.display > 1000 && tally.server > 100 && tally.clockGuard > 0 && tally.ownCell > 0 && tally.realOverRoundedUnder > 0, JSON.stringify(tally));
});

// The cell's direction on arrival (EntityWalk.js:782-790): every one of the 8 ways, shown off the cell's centre on each side of it, and at its edge.
test('Legacy differential: a one-cell walk in all 8 directions, from everywhere in the cell, faces as Legacy on every frame', { skip, timeout: 60000 }, async () => {
  const env = await legacy();
  const WAYS = [[0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1]].map(([dx, dy]) => [`${dx},${dy}`, dx, dy]);
  const OFFSETS = [{ name: 'on the cell', at: [0, 0] }, ...[0.2, 0.4, 0.4999, 1.4999].flatMap(walked => [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]].map(along => ({ name: `${walked} along ${along.join()}`, walked, along, back: 0 })))];
  for (const display of OFFSETS) for (const route of WAYS) for (const spd of [100, 150]) for (const kd of KINDS) {
    const round = v => display.walked === undefined ? 0 : Math.round(v);
    // The server's start is the cell the entity rounds to, so that the walk is one cell from it.
    const server = { x: SERVER.x + round((display.along?.[0] ?? 0) * (display.walked ?? 0)), y: SERVER.y + round((display.along?.[1] ?? 0) * (display.walked ?? 0)) };
    row(env, { kd, spd, display: display.walked === undefined ? display : { ...display, off: [SERVER.x - server.x, SERVER.y - server.y] }, route, late: LATES[0], server });
  }
  console.log(`LEGACY-DIFF one cell ${tally.oneCell}`);
  assert.ok(tally.oneCell > 500, JSON.stringify(tally));
});

// The gap reaches its clamp, so that the arrival depends on the real first segment (:407-410, :462): shown off the cell's centre on the axis the walk does not move along.
test('Legacy differential: a shown position off the column of the walk, the gap past the clamp, arrives on Legacy time', { skip, timeout: 60000 }, async () => {
  const env = await legacy();
  for (const kd of KINDS) for (const spd of [300, 500, 1000]) for (const walked of [0.2, 0.4]) for (const sign of [1, -1]) for (const [from, to] of [[116, 90], [116, 110], [84, 110], [84, 90], [115, 90], [115, 112], [85, 110], [85, 88]]) {
    row(env, { kd, spd, display: { name: `walked ${sign * walked} across a column`, walked, along: [sign, 0], off: [0, 100 - from] }, route: ['clamp', 0, to - from], late: LATES[0], server: { x: 100, y: from } });
    row(env, { kd, spd, display: { name: `walked ${sign * walked} across a row`, walked, along: [0, sign], off: [100 - from, 0] }, route: ['clamp', to - from, 0], late: LATES[0], server: { x: from, y: 100 } });
  }
});

// EntityWalk.js:777-800: shown off a diagonal, the first waypoint is in another of the 8 ways than the cells after it.
test('Legacy differential: shown across the way of a diagonal walk, the direction changes at the first waypoint as Legacy', { skip, timeout: 60000 }, async () => {
  const env = await legacy();
  const ways = [[1, -1], [-1, 1], [1, 1], [-1, -1]];
  for (const along of ways) for (const walked of [0.4, 0.45, 0.49]) for (const [dx, dy] of [[4, 4], [-4, -4], [4, -4], [-4, 4], [5, 2], [-2, 5], [3, 3], [2, 2]]) for (const kd of KINDS) for (const spd of [100, 300])
    row(env, { kd, spd, display: { name: `walked ${walked} along ${along.join()}`, walked, along, back: 0 }, route: ['diagonal', dx, dy], late: LATES[0] });
  assert.ok(tally.bent > 1000, JSON.stringify(tally));
});

// RBL Entity.js:338: the packet's speed comes before its MoveData. Native does not send it yet (declared in the report); the store takes it when it is there.
test('Legacy differential: a walking packet with a speed walks this walk at it (Entity.js:338)', { skip, timeout: 60000 }, async () => {
  const env = await legacy();
  const displays = [DISPLAYS[0], DISPLAYS[1], DISPLAYS[4], DISPLAYS[6], DISPLAYS.find(d => d.name.includes('16.4 cells along 1,0'))];
  for (const display of displays) for (const route of ROUTES) for (const [spd, packetSpd] of [[150, 150], [150, 300], [150, 75], [300, 100], [100, 1000], [150, 0]]) for (const kd of ['mob', 'pc']) for (const late of LATES.slice(0, 2))
    row(env, { kd, spd, packetSpd, display, route, late });
  assert.ok(tally.changedSpeed > 100, JSON.stringify(tally));
});

test('Legacy differential: t0 = 0 is no time, the walk starts now (EntityWalk.js:90)', { skip, timeout: 60000 }, async () => {
  const env = await legacy();
  for (const display of DISPLAYS.slice(0, 7)) for (const route of ROUTES) for (const spd of SPEEDS) for (const kd of KINDS)
    row(env, { kd, spd, display, route, late: ['zero', 'zero'] });
  assert.ok(tally.timeZero > 100, JSON.stringify(tally));
  // Only 0 is no time: t0 = 1 is an early start like any other, on a clock that has barely begun.
  for (const kd of KINDS) {
    const w = pair(env, { kd, spd: 150, x: 100, y: 100 });
    w.mv(100, 100, 104, 100, 1, 200);
    for (const t of [200, 300, 500, 700, 900]) { const ours = w.show(t); near(ours.x, w.actor.position[0], `${kd} x at ${t}`); assert.equal(ours.walking, w.actor.walk.total > 0, `${kd} walking at ${t}`); }
  }
});

// PathFinding.js:23,:235: from the shown cell first, then from the server's start, then no path at all (EntityWalk.js:374-390).
test('Legacy differential: past 32 cells from the shown position the walk falls back to the server start, and past 32 from that there is none', { skip, timeout: 60000 }, async () => {
  const env = await legacy();
  const server0 = { x: 200, y: 200 };
  for (const kd of KINDS) for (const back of [0, 1, 5, 10, 16, 20]) for (const cells of [20, 31, 32, 33, 40]) for (const [rx, ry] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 1], [1, 2]]) {
    const side = Math.max(Math.abs(rx), Math.abs(ry));
    const server = { x: server0.x + Math.trunc(rx / side * back), y: server0.y + Math.trunc(ry / side * back) };
    row(env, { kd, spd: 150, display: { name: `standing ${back} before the start`, at: [server0.x - server.x, server0.y - server.y] }, route: ['long', Math.trunc(rx / side * cells), Math.trunc(ry / side * cells)], late: LATES[0], server });
  }
  // The limit counts from the cell the entity rounds to, on either side of it: 100.6 rounds to 101, 99.4 to 99.
  for (const kd of KINDS) for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const walked of [0.4, 0.6]) for (const cells of [31, 32, 33, 34]) {
    const route = ['long from a shown cell', ax * cells, ay * cells];
    row(env, { kd, spd: 150, display: { name: `walked ${walked} along ${ax},${ay}`, walked, along: [ax, ay], back: 0 }, route, late: LATES[0], server: server0 });
  }
  console.log(`LEGACY-DIFF long ${JSON.stringify({ fellBack: tally.fellBack, noPath: tally.noPath })}`);
  assert.ok(tally.fellBack > 0 && tally.noPath > 0, JSON.stringify(tally));
});

// Entity.js:233-239 then EntityWalk.js:333-335: set stops and turns someone else, and for our own character walkTo changes nothing.
test('Legacy differential: a packet to its own server cell stops someone else, facing 4, and leaves our own walk going', { skip, timeout: 60000 }, async () => {
  const env = await legacy();
  for (const display of DISPLAYS) for (const spd of SPEEDS) for (const kd of KINDS) for (const cell of [SERVER, { x: 90, y: 90 }])
    row(env, { kd, spd, display, route: ['own', 0, 0], late: LATES[0], server: cell });
  assert.ok(tally.stopped > 100 && tally.ignored > 100, JSON.stringify(tally));
});

test('Legacy differential: speed 0 has no server time to fix to, each cell takes 1 ms (EntityWalk.js:459,:578-584)', { skip }, async () => {
  const env = await legacy();
  for (const kd of ['mob', 'pc']) for (const [tx, ty] of [[104, 100], [103, 103]]) {
    const w = pair(env, { kd, spd: 0, x: 100, y: 100 });
    w.mv(100, 100, tx, ty, START, START);
    for (const t of [0, 0.5, 1, 1.5, 2.5, 3, 3.5, 4, 5].map(ms => START + ms)) {
      const ours = w.show(t);
      near(ours.x, w.actor.position[0], `${kd} x at ${t}`); near(ours.y, w.actor.position[1], `${kd} y at ${t}`);
    }
  }
});

test('Legacy differential: a walk straightens a turned head, and a packet that starts none leaves it (EntityWalk.js:476)', { skip }, async () => {
  const env = await legacy();
  for (const kd of KINDS) for (const [tx, ty] of [[104, 100], [100, 100], [160, 100]]) {
    const w = pair(env, { kd, spd: 100, x: 100, y: 100 });
    w.store.get(ID).headDir = 2; w.actor.headDir = 2;
    w.mv(100, 100, tx, ty, 1000, 1000);
    assert.equal(w.show(1100).headDir, w.actor.headDir, `${kd} to ${tx},${ty}`);
  }
});
test('Legacy differential: a stop after the direction moved on keeps it (Engine/MapEngine/Entity.js:436)', { skip }, async () => {
  const env = await legacy();
  const w = pair(env, { kd: 'mob', spd: 100, x: 100, y: 100 });
  w.mv(100, 100, 106, 102, 1000, 1000);
  for (const t of [1200, 1500]) assert.equal(w.show(t).dir, w.actor.direction, `dir at ${t}`);
  w.actor.resetRoute(); w.actor.position[0] = 104; w.actor.position[1] = 101;
  w.store.apply({ e: 'stop', id: ID, x: 104, y: 101, at: 1500 });
  const ours = w.show(1600);
  assert.deepEqual([ours.x, ours.y, ours.dir], [w.actor.position[0], w.actor.position[1], w.actor.direction]);
});

test('walkStart agrees with what Legacy did to the shown position, including positions no public packet can produce (Entity.js:372-375, EntityWalk.js:337-345)', { skip }, async () => {
  const env = await legacy();
  const CASES = [[NaN, 100], [100, NaN], [NaN, NaN], [Infinity, 100], [100, -Infinity], [0, 0], [0, 100], [100, 0], [100.4, 100], [83.6, 100], [83.4, 100], [116.4, 100], [116.6, 100],
    [100, 116.4], [100, 116.6], [111, 111], [112, 112], [115, 106], [116, 101], [111.3, 111.3], [111.4, 111.4], [115.6, 103], [115.8, 103]];
  for (const kd of ['mob', 'self']) for (const [x, y] of CASES) {
    const actor = env.actorOf(kd, 150, x, y);
    clock = 1000; env.session.serverTick = 1000;
    onClock(() => { if (kd === 'self') actor.walkTo(100, 100, 104, 100, undefined, 1000); else actor.set({ moveStartTime: 1000, MoveData: [100, 100, 104, 100] }); });
    const stayed = Object.is(actor.position[0], x) && Object.is(actor.position[1], y);
    assert.equal(walkStart({ x, y }, 100, 100, kd === 'self'), stayed ? 'display' : 'server', `${kd} ${x},${y}`);
  }
});

test('Legacy differential: a mid-walk change of a monster, worked in the numbers the entity tests expect', { skip }, async () => {
  const env = await legacy();
  const w = pair(env, { kd: 'mob', spd: 150, x: 100, y: 100 });
  w.mv(100, 100, 110, 100, 1000, 1000);
  w.show(1225);
  w.mv(102, 100, 106, 100, 1225, 1225);
  const rows = [1225, 1525, 1825].map(t => { const ours = w.show(t); near(ours.x, w.actor.position[0], `x at ${t}`); return [t, ours.x]; });
  console.log(`LEGACY-VALUES mid-walk ${JSON.stringify(rows)}`);
  // test-g211-sight-entities.mjs: shown at 1,0 with a server walk 0,0 to 2,2. The path bends, so its numbers are the start, the end and the arrival.
  const bent = pair(env, { kd: 'mob', spd: 100, x: 0, y: 0 });
  bent.mv(0, 0, 4, 0, START, START + 300);
  bent.show(START + 300);
  bent.mv(0, 0, 2, 2, START + 300, START + 300);
  const { arrival, end } = pathOf(bent.actor);
  const shown = bent.show(START + 300);
  near(shown.x, bent.actor.position[0], 'bent start x'); near(shown.y, bent.actor.position[1], 'bent start y');
  bent.show(arrival + 1e-3);
  console.log(`LEGACY-VALUES bent ${JSON.stringify({ start: [shown.x, shown.y], arrivalAfterT0: arrival - (START + 300), end, finalPosition: Array.from(bent.actor.position.slice(0, 2)) })}`);
  near(arrival, START + 300 + 282.8, 'arrives on the server time');
  assert.deepEqual(Array.from(bent.actor.position.slice(0, 2)), [2, 2]);
  // test-odin-sight-view.mjs "3 walking dx,dy faces dir": 4 times the way, 100 ms along at speed 150.
  const faces = [[0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [2, 1], [3, 1], [1, 2], [1, 3], [-3, -1], [-1, -3], [1, -3], [-3, 1]].map(([dx, dy]) => {
    const walk = pair(env, { kd: 'mob', spd: 150, x: 100, y: 100 });
    walk.mv(100, 100, 100 + dx * 4, 100 + dy * 4, 1000, 1000);
    const ours = walk.show(1100);
    assert.equal(ours.dir, walk.actor.direction, `${dx},${dy}`);
    return [dx, dy, walk.actor.direction];
  });
  console.log(`LEGACY-VALUES faces ${JSON.stringify(faces)}`);
  // test-odin-sight-view.mjs "someone else's walking packet to its own cell".
  const stopped = pair(env, { kd: 'mob', spd: 150, x: 100, y: 100 });
  stopped.actor.direction = 3;
  stopped.mv(100, 100, 100, 100, 1000, 1000);
  console.log(`LEGACY-VALUES own cell ${JSON.stringify({ dir: stopped.show(1100).dir, legacy: stopped.actor.direction })}`);
  assert.equal(stopped.actor.direction, 4);
});

// Our side of the declared differences, so that "not compared" never means "anything goes".
const storeWith = (x, y, spd = 150) => {
  const store = createEntityStore();
  store.base({ ts: 1000, map: 'prontera', self: SELF });
  store.apply({ e: 'in', at: 1000, id: ID, kd: 'mob', cls: 0, x, y, dir: 0, st: 0, spd, opt: 0, lv: 1, src: 'sight' });
  return store;
};
test('declared: with no path a bent walk is one even line, start to end, however slightly it bends', () => {
  const flat = storeWith(100, 100);
  flat.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 105, ty: 102, t0: 1000, at: 1000 });
  const half = flat.values(1000 + 5.828 * 150 / 2).find(e => e.id === ID);
  near(half.x, 102.5, 'knight x'); near(half.y, 101, 'knight y');
  // Shown at 101,100.9; the first waypoint 102,101 is 0.03 cells off the line to 104,101.
  const slight = storeWith(101, 100);
  slight.apply({ e: 'mv', id: ID, fx: 101, fy: 100, tx: 101, ty: 110, t0: 1000, at: 1000 });
  slight.apply({ e: 'mv', id: ID, fx: 101, fy: 101, tx: 104, ty: 101, t0: 1135, at: 1135 });
  const middle = slight.values(1135 + 225).find(e => e.id === ID);
  near(middle.x, 102.5, 'slight x'); near(middle.y, 100.95, 'slight y');
});
test('declared: only a really straight walk has a first segment: a bend of a hundred-thousandth of a cell is a bend', () => {
  const store = storeWith(100, 100);
  // A hair north of the row, then on along the row, to 100.4 and still a hair north: the first waypoint is off the line by about 9e-5 in the cross product.
  store.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 100, ty: 110, t0: 1000, at: 1000 });
  store.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 110, ty: 100, t0: 1000, at: 1000.0015 });
  const along = store.get(ID).walk, then = along.t0 + along.duration * 0.04;
  store.values(then);
  store.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 110, ty: 100, t0: Math.floor(then), at: then });
  const w = store.get(ID).walk;
  assert.ok(w.fy > 100 && w.fy < 100.00002 && w.fx > 100.3 && w.fx < 100.5, `shown ${w.fx},${w.fy}`);
  near(store.values(w.t0 + w.duration * 0.05).find(e => e.id === ID).x, w.fx + (w.tx - w.fx) * 0.05, 'an even line');
});
test('declared: no clock guard, so a walk far older than its path fast-forwards as far as the kind allows', () => {
  for (const [kd, expected] of [['mob', 101], ['pc', 102]]) {
    const store = createEntityStore();
    store.base({ ts: 1000, map: 'prontera', self: SELF });
    store.apply({ e: 'in', at: 1000, id: ID, kd, cls: 0, x: 100, y: 100, dir: 0, st: 0, spd: 100, opt: 0, lv: 1, src: 'sight' });
    store.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 102, ty: 100, t0: 1000, at: 2000 });
    near(store.values(2000).find(e => e.id === ID).x, expected, kd);
  }
});
test('declared: shown on the end cell, the walk is over at once and the direction comes from where it stood', () => {
  const store = createEntityStore();
  store.base({ ts: 1000, map: 'prontera', self: SELF });
  store.apply({ e: 'in', at: 1000, id: ID, kd: 'mob', cls: 0, x: 100, y: 100, dir: 3, st: 0, spd: 100, opt: 0, lv: 1, src: 'sight' });
  store.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 110, ty: 100, t0: 1000, at: 1000 });
  store.apply({ e: 'mv', id: ID, fx: 105, fy: 100, tx: 108, ty: 100, t0: 1760, at: 1760 });
  const shown = store.values(1760).find(e => e.id === ID);
  near(shown.x, 108, 'x'); assert.equal(shown.walking, false); assert.equal(shown.dir, 6);
  // From where it stood, not from the server's start 5 rows south of it.
  const across = createEntityStore();
  across.base({ ts: 1000, map: 'prontera', self: SELF });
  across.apply({ e: 'in', at: 1000, id: ID, kd: 'mob', cls: 0, x: 100, y: 100, dir: 3, st: 0, spd: 100, opt: 0, lv: 1, src: 'sight' });
  across.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 110, ty: 100, t0: 1000, at: 1000 });
  across.apply({ e: 'mv', id: ID, fx: 108, fy: 95, tx: 108, ty: 100, t0: 1760, at: 1760 });
  assert.equal(across.values(1760).find(e => e.id === ID).dir, 6);
});
test('declared: a direction someone turned to during a walk stays until the walk changes it', () => {
  const store = storeWith(100, 100);
  store.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 106, ty: 102, t0: 1000, at: 1000 });
  assert.equal(store.values(1100).find(e => e.id === ID).dir, 5);
  lookTo(store.get(ID), 100, 90, 100, 100);
  const turned = store.get(ID).dir;
  assert.notEqual(turned, 5);
  assert.equal(store.values(3000).find(e => e.id === ID).dir, turned);
});
test('declared: `in` carrying a walk starts from its own x,y: Native sends it only for an id it has not shown (clif_sight.inc), which Legacy walks from the same cell', () => {
  const store = storeWith(100, 100);
  store.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 110, ty: 100, t0: 1000, at: 1000 });
  store.apply({ e: 'in', at: 1300, id: ID, kd: 'mob', cls: 0, x: 105, y: 100, dir: 0, st: 0, spd: 150, opt: 0, lv: 1, src: 'sight', w: { tx: 110, ty: 100, t0: 1300 } });
  near(store.values(1300).find(e => e.id === ID).x, 105, 'x');
});
test('declared: only a walking packet changes the speed', () => {
  const store = storeWith(100, 100);
  store.apply({ e: 'hp', id: ID, hp: 1, mhp: 1, at: 1000, spd: 500 });
  store.apply({ e: 'stop', id: ID, x: 100, y: 100, at: 1000, spd: 500 });
  assert.equal(store.get(ID).spd, 150);
  store.apply({ e: 'hp', id: ID, hp: 2, mhp: 2, at: 1000, spd: 'fast' });
  assert.equal(store.diagnostics.rejected, 0);
  assert.equal(store.get(ID).hp, 2);
});
test('declared: a speed that is not a whole number, or is below 0, is rejected with the packet, and the walk goes on at the old one (PacketStructure.js:12753 readShort; `in` rejects below 0 too)', () => {
  for (const spd of ['fast', 150.5, -1, 2 ** 53]) {
    const store = storeWith(100, 100);
    store.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 110, ty: 100, t0: 1000, at: 1000, spd });
    assert.equal(store.diagnostics.lastReason, 'invalid_fields', `spd ${spd}`);
    assert.equal(store.get(ID).spd, 150, `spd ${spd}`);
    assert.equal(store.get(ID).walk, null, `spd ${spd}`);
  }
});
test('declared, no snapshot needed: a shown position off the cell faces the first waypoint, rounded and wrapped to 0 (the value of the real Legacy set + walkProcess)', () => {
  const store = storeWith(100, 100, 100);
  store.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 75, ty: 125, t0: 1000, at: 1000 });
  store.values(1070.7);
  store.apply({ e: 'mv', id: ID, fx: 100, fy: 100, tx: 100, ty: 94, t0: 1071, at: 1070.7 });
  assert.equal(store.values(1070.7).find(e => e.id === ID).dir, 0);
});
