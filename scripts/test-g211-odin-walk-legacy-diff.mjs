// G8L-211 odin walk resume (M71): differential test. The REAL Legacy Renderer/Entity/EntityWalk.js (walkTo, walkProcess) and the real Utils/PathFinding.js run the same
// packets as the sight store, on one test clock, and their shown position, direction and arrival must agree. Only Renderer/Map/Altitude.js (open ground, height 0),
// Engine/SessionStorage.js (serverTick) and DB/Status/StatusState.js are stood in. Needs the read-only Legacy snapshot (ODIN_LEGACY_ROOT, default below): skipped, with the reason printed, when absent.
// One change to the Legacy module as it loads: Float32Array is Float64Array, so that |delta| <= 1e-6 judges its rules and not 32-bit rounding at coordinates near 100 (one step is 7.6e-6).
// Declared differences, each counted and printed, none of them a tolerance:
// - No client pathfinding: where the Legacy path is not one straight line from the shown position, only the start, the end and the arrival time must agree; the middle is known to differ.
// - No clock-mismatch guard (EntityWalk.js:101 elapsed > 4 x path): those cells start at their fast-forward instead of now. The other cells of the grid hold us to everything else.
// - Shown on the end's own cell, Legacy's direction comes from a reset path entry (:471-476 reads path[2] = 0, the way to the map's corner): we compare the position, not that direction.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createEntityStore, walkStart } from '../ops/ro-stack/dashboard/odin-entities.js';

const legacyRoot = (process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/');
const src = `${legacyRoot}/src`;
const hasLegacy = existsSync(`${src}/Renderer/Entity/EntityWalk.js`);
const skip = !hasLegacy && `no Legacy snapshot at ${src}`;
if (!hasLegacy) console.log(`SKIP test-g211-odin-walk-legacy-diff: Legacy snapshot not found at ${src} (set ODIN_LEGACY_ROOT)`);

const stub = {
  'Renderer/Map/Altitude.js': 'export default { getCellHeight() { return 0; } };',
  'Engine/SessionStorage.js': 'export default { serverTick: 0 };',
  'DB/Status/StatusState.js': 'export default { EffectState: { RIDING: 1, DRAGON1: 2, DRAGON2: 4, DRAGON3: 8, DRAGON4: 16, DRAGON5: 32, WUGRIDER: 64, MADOGEAR: 128 } };',
};
const legacy = async () => {
  registerHooks({
    resolve(specifier, context, next) {
      if (Object.hasOwn(stub, specifier)) return { url: `legacy-stub:///${specifier}`, shortCircuit: true };
      if (/^(DB|Renderer|Engine|Core|Utils)\//.test(specifier)) return { url: pathToFileURL(`${src}/${specifier}`).href, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith('legacy-stub:///')) return { format: 'module', source: stub[url.slice('legacy-stub:///'.length)], shortCircuit: true };
      if (url.startsWith(pathToFileURL(src).href)) return { format: 'module', source: `const Float32Array = Float64Array;${readFileSync(fileURLToPath(url), 'utf8')}`, shortCircuit: true };
      return next(url, context);
    },
  });
  const { default: Init } = await import(pathToFileURL(`${src}/Renderer/Entity/EntityWalk.js`).href);
  const { default: PathFinding } = await import(pathToFileURL(`${src}/Utils/PathFinding.js`).href);
  const session = (await import('legacy-stub:///Engine/SessionStorage.js')).default;
  const SIZE = 400, TYPE = { NONE: 0, WALKABLE: 1, SNIPABLE: 2 };
  PathFinding.setGat({ width: SIZE, height: SIZE, cells: new Uint8Array(SIZE * SIZE).fill(TYPE.WALKABLE), types: TYPE });
  class Actor {
    static TYPE_PC = 0; static TYPE_DISGUISED = 1; static TYPE_PET = 2; static TYPE_HOM = 3; static TYPE_MERC = 4; static TYPE_MOB = 5; static TYPE_FALCON = 6; static TYPE_WUG = 7;
    position = new Float64Array(3);
    ACTION = { IDLE: 0, WALK: 1, DIE: 8 };
    action = 0;
    direction = 0;
    headDir = 0;
    constructor(kd, spd, x, y) {
      Init.call(this);
      this.objecttype = kd === 'mob' ? Actor.TYPE_MOB : Actor.TYPE_PC;
      this.walk.speed = spd;
      this.position[0] = x; this.position[1] = y;
    }
    setAction({ action }) { this.action = action; }
  }
  return { Actor, session };
};

const realNow = Date.now;
let clock = 0;
const onClock = fn => { Date.now = () => clock; try { return fn(); } finally { Date.now = realNow; } };
const START = 100000;
const SELF = { id: 1, kd: 'pc', cls: 0, x: 50, y: 50, dir: 0, st: 0, spd: 150, opt: 0, lv: 1, src: 'sight' };
const ID = 2;
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1e-6, `${label}: ours ${actual}, Legacy ${expected}`);

// Both sides of one row of the table, moved together: a store and a Legacy actor.
function pair(env, { kd, spd, x, y }) {
  const store = createEntityStore();
  store.base({ ts: START, map: 'prontera', self: SELF });
  store.apply({ e: 'in', at: START, id: ID, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 0, st: 0, spd, opt: 0, lv: 1, src: 'sight' });
  const actor = new env.Actor(kd, spd, x, y);
  const mv = (fx, fy, tx, ty, t0, at) => {
    clock = at; env.session.serverTick = at;
    onClock(() => actor.walkTo(fx, fy, tx, ty, 0, t0));
    store.apply({ e: 'mv', id: ID, fx, fy, tx, ty, t0, at });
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
  for (let i = 0; i < points.length; i++) arrival += walk.segmentDurations[i];
  return { cells: points.length, straight, client, arrival, end: [ex, ey] };
}

// Where the entity is shown when the new walk arrives, relative to the server's start of that walk. `walked` gets there on a Legacy-and-store walk, in cells along `along`; `at` stands there.
const SERVER = { x: 100, y: 100 };
const DISPLAYS = [
  { name: 'on the server start', at: [0, 0] },
  ...[[0.5, 1], [1.5, 2], [3.2, 4]].map(([walked, ahead]) => ({ name: `walked ${walked} along x, server cell ahead`, walked, along: [1, 0], back: ahead })),
  ...[[1.5, 1], [3.2, 3]].map(([walked, behind]) => ({ name: `walked ${walked} along x, server cell behind`, walked, along: [1, 0], back: behind })),
  ...[[0.5, 1], [1.5, 2], [3.2, 4]].map(([walked, ahead]) => ({ name: `walked ${walked} on the diagonal`, walked, along: [1, 1], back: ahead })),
  { name: 'walked 2.3 along y', walked: 2.3, along: [0, 1], back: 2 },
  { name: 'walked 2.6 along y', walked: 2.6, along: [0, 1], back: 3 },
  ...[[-16, 0], [16, 0], [-17, 0], [17, 0], [0, 16], [0, -17], [16, 1], [11, 11], [12, 12]].map(at => ({ name: `standing at ${at.join()}`, at })),
  // Rounding decides these: 83.6 rounds to 16 away, floor to 17; 116.4 rounds to 16 away, ceil to 17.
  { name: 'walked to 16.4 cells away', walked: 16.4, along: [-1, 0], back: 0 },
  { name: 'walked to 16.6 cells away', walked: 16.6, along: [-1, 0], back: 0 },
  { name: 'walked to 16.4 cells east', walked: 16.4, along: [1, 0], back: 0 },
];
const ROUTES = [['same way', 6, 0], ['back', -6, 0], ['across', 0, 6], ['diagonal', 4, 4], ['knight', 5, 2], ['one cell', 1, 0], ['far', 14, 0], ['south', 0, -6], ['south west', -4, -4], ['knight back', -2, -5]];
const SPEEDS = [100, 150, 300];
const LATES = [['now', 0], ['1 cell late', -1], ['5 cells late', -5], ['1 cell early', 1]];

function samples(at, spd, arrival) {
  const out = [at];
  for (let k = 0.25; at + k * spd < arrival; k += spd >= 300 ? 0.5 : 0.75) out.push(at + k * spd);
  return [...out, arrival - 1e-3, arrival + 1e-3, arrival + 5000].filter(t => t >= at).sort((a, b) => a - b);
}
const tally = { rows: 0, straight: 0, bent: 0, clockGuard: 0, ownCell: 0, display: 0, server: 0 };
// One row. Returns nothing: every disagreement is an assertion.
function row(env, { kd, spd, display, route: [, dx, dy], late: [, lateCells], server = SERVER }) {
  const tx = server.x + dx, ty = server.y + dy;
  let w;
  let at = START;
  if (display.walked !== undefined) {
    const sx = server.x - display.along[0] * display.back, sy = server.y - display.along[1] * display.back;
    w = pair(env, { kd, spd, x: sx, y: sy });
    const unit = display.along[0] && display.along[1] ? 1.414 : 1;
    w.mv(sx, sy, sx + display.along[0] * 25, sy + display.along[1] * 25, at, at);
    at += display.walked * unit * spd;
    w.show(at);
  } else {
    w = pair(env, { kd, spd, x: server.x + display.at[0], y: server.y + display.at[1] });
  }
  const t0 = Math.round(at + lateCells * spd);
  const before = w.show(at);
  near(before.x, w.actor.position[0], 'shown x before the new walk');
  near(before.y, w.actor.position[1], 'shown y before the new walk');
  w.mv(server.x, server.y, tx, ty, t0, at);
  const label = `${kd} spd ${spd} ${display.name} to ${dx},${dy} t0 ${lateCells}`;
  const legacyPath = pathOf(w.actor);
  assert.ok(w.actor.walk.total > 0, `no Legacy path: ${label}`);
  tally.rows++;
  tally[Math.hypot(Math.round(before.x) - server.x, Math.round(before.y) - server.y) <= 16 ? 'display' : 'server']++;
  const shownFrom = w.store.values(-Infinity).find(e => e.id === ID);
  assert.equal(w.store.diagnostics.rejected, 0, `rejected ${w.store.diagnostics.lastReason}: ${label}`);
  near(shownFrom.x, w.actor.position[0], `start x ${label}`);
  near(shownFrom.y, w.actor.position[1], `start y ${label}`);
  const elapsed = at - t0;
  if (elapsed > 0 && elapsed > legacyPath.client * 4 && legacyPath.cells > 0) { tally.clockGuard++; return; }
  for (const t of samples(at, spd, legacyPath.arrival)) {
    const ours = w.show(t);
    const finished = t >= legacyPath.arrival;
    if (finished) {
      near(ours.x, legacyPath.end[0], `end x at ${t} ${label}`); near(ours.y, legacyPath.end[1], `end y at ${t} ${label}`);
      near(w.actor.position[0], legacyPath.end[0], `Legacy end x ${label}`);
    }
    assert.equal(ours.headDir, w.actor.headDir, `head at ${t} ${label}`);
    if (legacyPath.cells > 0 && Math.abs(t - legacyPath.arrival) > 1e-6) assert.equal(ours.walking, !finished, `walking at ${t} of ${legacyPath.arrival}: ${label}`);
    if (!legacyPath.straight) continue;
    near(ours.x, w.actor.position[0], `x at ${t} ${label}`);
    near(ours.y, w.actor.position[1], `y at ${t} ${label}`);
    if (legacyPath.cells > 0) assert.equal(ours.dir, w.actor.direction, `dir at ${t} ${label}`);
  }
  tally[legacyPath.cells === 0 ? 'ownCell' : legacyPath.straight ? 'straight' : 'bent']++;
}

test('Legacy differential: a new walk from every shown position, route, speed, kind and lateness (EntityWalk.js:331-477,:649-793)', { skip, timeout: 240000 }, async () => {
  const env = await legacy();
  for (const display of DISPLAYS) for (const route of ROUTES) for (const spd of SPEEDS) for (const kd of ['mob', 'pc']) for (const late of LATES)
    row(env, { kd, spd, display, route, late });
  // Unset positions: Legacy reads any exact 0,0 as never placed; only both zero counts (:339).
  for (const { x, y, server } of [{ x: 0, y: 0, server: { x: 5, y: 5 } }, { x: 0, y: 7, server: { x: 3, y: 7 } }, { x: 7, y: 0, server: { x: 7, y: 3 } }]) for (const route of ROUTES.slice(0, 4)) for (const kd of ['mob', 'pc'])
    row(env, { kd, spd: 150, display: { name: `standing at ${x},${y}`, at: [x - server.x, y - server.y] }, route, late: LATES[0], server });
  // A server start whose x and y differ, near the limit on both axes.
  for (const at of [[3, 0], [-3, 0], [0, 3], [16, 0], [17, 0], [0, 16], [0, 17]]) for (const route of ROUTES) for (const kd of ['mob', 'pc'])
    row(env, { kd, spd: 150, display: { name: `standing at ${at.join()} of 120,90`, at }, route, late: LATES[0], server: { x: 120, y: 90 } });
  // On the diagonal across 128, x and y round differently, and the straight line still has to read as straight.
  for (const walked of [2.1, 2.3, 2.7, 2.9, 3.1]) for (const kd of ['mob', 'pc'])
    row(env, { kd, spd: 150, display: { name: `walked ${walked} across 128`, walked, along: [1, 1], back: 3 }, route: ROUTES[3], late: LATES[0], server: { x: 129, y: 128 } });
  console.log(`LEGACY-DIFF ${JSON.stringify(tally)}`);
  // The grid has to reach what it claims, or a rule of it was never compared.
  assert.ok(tally.straight > 1000 && tally.bent > 1000 && tally.display > 1000 && tally.server > 100 && tally.clockGuard > 0 && tally.ownCell > 0, JSON.stringify(tally));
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

test('Legacy differential: a walk to its own server cell is ignored mid-walk: the old walk goes on, direction and all (EntityWalk.js:333-335)', { skip }, async () => {
  const env = await legacy();
  const w = pair(env, { kd: 'mob', spd: 100, x: 100, y: 100 });
  w.mv(100, 100, 110, 100, 1000, 1000);
  w.show(1150);
  w.mv(90, 90, 90, 90, 1150, 1150);
  for (const t of [1150, 1400, 2000, 2100]) {
    const ours = w.show(t);
    near(ours.x, w.actor.position[0], `x at ${t}`); near(ours.y, w.actor.position[1], `y at ${t}`);
    assert.equal(ours.dir, w.actor.direction, `dir at ${t}`);
  }
});

test('walkStart agrees with what Legacy did to the shown position, including positions no public packet can produce (:337-345)', { skip }, async () => {
  const env = await legacy();
  const CASES = [[NaN, 100], [100, NaN], [NaN, NaN], [Infinity, 100], [100, -Infinity], [0, 0], [0, 100], [100, 0], [100.4, 100], [83.6, 100], [83.4, 100], [116.4, 100], [116.6, 100],
    [100, 116.4], [100, 116.6], [111, 111], [112, 112], [115, 106], [116, 101]];
  for (const [x, y] of CASES) {
    const actor = new env.Actor('mob', 150, x, y);
    clock = 1000; env.session.serverTick = 1000;
    onClock(() => actor.walkTo(100, 100, 104, 100, 0, 1000));
    const stayed = Object.is(actor.position[0], x) && Object.is(actor.position[1], y);
    assert.equal(walkStart({ x, y }, 100, 100), stayed ? 'display' : 'server', `${x},${y}`);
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
});
