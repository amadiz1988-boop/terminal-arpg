// G8L-211 hub-jawaii (user 12/02): g8l_hub (our own 40x32 server map) is shown on a window of the client's yggdrasil01. Rule under test: the client's files are
// yggdrasil01's (alias rows, the way resnametable.txt makes a copy map), and every cell that reaches Legacy is Native's cell + (dx, dy): the sight events
// (odin-rbl-feed shiftEvent), the hero's entry (odin-rbl-stage enter, scripts/test-g211-odin-rbl-missing.mjs 'mapShift'); the way back is toServer.
// Offline (CI has no client): the committed record, the hub's cell pack, a synthetic GAT; with RO_CLIENT_FULL the record's blocked list is re-read from yggdrasil01.gat.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { COORDS, ROUTES, createRblFeed, shiftEvent, shiftOf, toClient, toServer } from '../ops/ro-stack/dashboard/odin-rbl-feed.mjs';
import { encodePack } from './gen-odin-map-cells.mjs';
import { BORROWED_MAPS, BORROWED_PACK_DIR, borrowedAliases, borrowedShifts, gatWalkable, packWalkable } from './lib/odin-rbl-closure.mjs';
import { RECORD_PATH, SCOPE, buildRecord, payloadOf, verifyRecord } from './lib/odin-rbl-assets.mjs';

const repo = join(import.meta.dirname, '..');
const record = JSON.parse(readFileSync(join(repo, RECORD_PATH), 'utf8'));
const hubPack = () => new Uint8Array(readFileSync(join(repo, BORROWED_PACK_DIR, 'g8l_hub.bin')));
const SHIFT = { dx: 27, dy: 193 };
// A call that must answer, never throw: a throw is a failed assertion here (a mutant that crashes is killed by an assertion, never invalid).
const answers = fn => { let value; assert.doesNotThrow(() => { value = fn(); }); return value; };
const gat = (width, height, blockedAt = []) => { // a client .gat: 'GRAT' 1.2, width, height, 20 bytes a cell (type at +16; 0 walkable, 1 not)
  const bytes = Buffer.alloc(14 + width * height * 20);
  bytes.write('GRAT', 0, 'latin1'); bytes[4] = 1; bytes[5] = 2; bytes.writeInt32LE(width, 6); bytes.writeInt32LE(height, 10);
  for (const [x, y] of blockedAt) bytes.writeUInt32LE(1, 14 + (y * width + x) * 20 + 16);
  return bytes;
};

void test('shiftOf: the table\'s own integer rows only (a map without one, a prototype name, a half row: no shift)', () => {
  const table = { g8l_hub: { dx: 27, dy: 193 }, half: { dx: 1 }, text: { dx: '1', dy: 2 }, frac: { dx: 0.5, dy: 1 } };
  assert.deepEqual(answers(() => shiftOf(table, 'g8l_hub')), SHIFT);
  assert.deepEqual(answers(() => shiftOf({ zero: { dx: 0, dy: 0 } }, 'zero')), { dx: 0, dy: 0 }, '0 is a shift of nothing, not "no row"');
  for (const map of ['prontera', 'half', 'text', 'frac', '', undefined, null, 'toString', '__proto__', 'constructor', 'hasOwnProperty']) assert.equal(answers(() => shiftOf(table, map)), null, String(map));
  assert.equal(answers(() => shiftOf({ x: null, y: undefined, z: 0 }, 'x')), null, 'a row that is null');
  assert.equal(answers(() => shiftOf({ x: { dx: 1, dy: 'a' } }, 'x')), null, 'a half row the other way');
  assert.deepEqual(answers(() => shiftOf({ x: { dx: 1, dy: 2 } }, 'x')), { dx: 1, dy: 2 }, 'dx stays dx');
  for (const none of [null, undefined, 0, '', false]) assert.equal(answers(() => shiftOf(none, 'g8l_hub')), null, `table ${none}`);
});

void test('toClient / toServer: every hub cell goes to the client and comes back; no shift is the same cell', () => {
  const hub = packWalkable(hubPack());
  assert.deepEqual([hub.width, hub.height], [40, 32]);
  for (let y = 0; y < hub.height; y++) for (let x = 0; x < hub.width; x++) {
    const [cx, cy] = toClient(SHIFT, x, y);
    assert.deepEqual([cx, cy], [x + 27, y + 193]);
    assert.deepEqual(toServer(SHIFT, cx, cy), [x, y], `(${x}, ${y})`);
    assert.deepEqual(answers(() => toClient(null, x, y)), [x, y]);
    assert.deepEqual(answers(() => toServer(null, x, y)), [x, y]);
  }
});

// One sample of every sight event the feed routes, with its cells; the expected packet cells are written out, not computed from the table under test.
const at = 1700000000000;
const SAMPLES = {
  in: [{ e: 'in', id: 20, kd: 'mob', cls: 1002, x: 10, y: 11, dir: 4, st: 0, spd: 200, opt: 0, lv: 3, src: 'sight' }, 'NOTIFY_STANDENTRY11', { PosDir: [13, 16, 4] }],
  inWalking: [{ e: 'in', id: 20, kd: 'mob', cls: 1002, x: 10, y: 11, dir: 4, st: 0, spd: 200, opt: 0, lv: 3, src: 'sight', w: { t0: at - 50, tx: 12, ty: 13 } }, 'NOTIFY_MOVEENTRY11', { MoveData: [13, 16, 15, 18] }],
  mv: [{ e: 'mv', id: 20, fx: 20, fy: 21, tx: 22, ty: 23, t0: at - 50 }, 'NOTIFY_MOVE', { MoveData: [23, 26, 25, 28] }],
  stop: [{ e: 'stop', id: 20, x: 5, y: 6 }, 'STOPMOVE', { xPos: 8, yPos: 11 }],
  slide: [{ e: 'slide', id: 20, x: 7, y: 8 }, 'HIGHJUMP', { xPos: 10, yPos: 13 }],
  unit: [{ e: 'unit', id: 30, src: 10, x: 9, y: 10, kind: 126 }, 'SKILL_ENTRY5', { xPos: 12, yPos: 15 }],
  gnd: [{ e: 'gnd', s: 10, sk: 89, lv: 2, x: 30, y: 31 }, 'NOTIFY_GROUNDSKILL', { xPos: 33, yPos: 36 }],
  cast: [{ e: 'cast', s: 10, t: 0, x: 14, y: 15, sk: 19, ms: 1500, el: 3 }, 'USESKILL_ACK3', { xPos: 17, yPos: 20 }],
  // events with no cell: the same packet with or without a shift
  hp: [{ e: 'hp', id: 20, hp: 0, mhp: 60 }, 'NOTIFY_MONSTER_HP', {}],
  unitdel: [{ e: 'unitdel', id: 30 }, 'SKILL_DISAPPEAR', {}],
  out: [{ e: 'out', id: 20, why: 1 }, 'NOTIFY_VANISH', {}],
  act: [{ e: 'act', s: 10, t: 20, dmg: 3, div: 1, ty: 0, amo: 1, dmo: 1 }, 'NOTIFY_ACT3', {}],
  skl: [{ e: 'skl', s: 10, t: 20, sk: 5, lv: 2, amo: 400, dmo: 300, dmg: 30, div: 1, ty: 6 }, 'NOTIFY_SKILL2', {}],
  opt: [{ e: 'opt', id: 20, body: 1, health: 2, effect: 65536 }, 'STATE_CHANGE3', {}],
  fx: [{ e: 'fx', id: 20, ef: 0 }, 'NOTIFY_EFFECT2', {}],
  emo: [{ e: 'emo', id: 20, emo: 2 }, 'EMOTION', {}],
  misc: [{ e: 'misc', id: 20, ty: 1 }, 'NOTIFY_EFFECT', {}],
  mvp: [{ e: 'mvp', id: 20 }, 'MVP', {}],
  use: [{ e: 'use', s: 10, t: 20, sk: 28, val: 70, ok: 1 }, 'USE_SKILL2', {}],
  rec: [{ e: 'rec', kind: 5, amt: 9 }, 'RECOVERY', {}],
  cancel: [{ e: 'cancel', id: 10 }, 'DISPEL', {}],
  sc: [{ e: 'sc', id: 20, type: 10, on: 1 }, 'MSG_STATE_CHANGE', {}],
  petact: [{ e: 'petact', id: 20, v: 30 }, 'PET_ACT', {}], // G8L-211 M1
  petstate: [{ e: 'petstate', id: 20, ty: 3, v: 10013 }, 'CHANGESTATE_PET', {}],
};
const SHIFT3 = { dx: 3, dy: 5 };
function packetOf(event, name, shift, entities = [10, 20]) {
  const got = [];
  const hooks = new Map([[name, pkt => got.push(pkt)]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC: { [name]: name } }, selfId: () => 99, hasEntity: id => entities.includes(id), shift: () => shift });
  assert.equal(feed.feed({ at, ...event }), true, `${event.e} is fed`);
  assert.equal(got.length, 1);
  return got[0];
}

void test('COORDS has a row for every routed sight event (a new event cannot reach Legacy unclassified)', () => {
  assert.deepEqual(Object.keys(COORDS).sort(), Object.keys(ROUTES).sort());
  const sampled = new Set(Object.values(SAMPLES).map(([event]) => event.e));
  assert.deepEqual([...sampled, 'look'].sort(), Object.keys(ROUTES).sort(), 'and every one has a sample here (look: below)');
});

for (const [label, [event, name, shifted]] of Object.entries(SAMPLES)) {
  void test(`feed: ${label} reaches Legacy at the client's cells (hub + offset); without a shift it is the hub's own`, () => {
    const frozen = structuredClone({ at, ...event });
    const plain = packetOf(event, name, null);
    const moved = packetOf(event, name, SHIFT3);
    assert.deepEqual(moved, { ...plain, ...shifted }, 'only the cells differ');
    // The expected cells are the unshifted ones plus (3, 5): written out in SAMPLES, and the unshifted packet is the lane's own numbers.
    for (const [key, value] of Object.entries(shifted)) assert.notDeepEqual(plain[key], value, `${key} moved`);
    assert.deepEqual({ at, ...event }, frozen, 'the lane\'s event is never touched');
  });
}

void test('feed: with no shift given a cell reaches Legacy as it is', () => {
  const got = [];
  const feed = createRblFeed({ hooks: new Map([['STOPMOVE', pkt => got.push(pkt)]]), PACKET: { ZC: { STOPMOVE: 'STOPMOVE' } } });
  feed.feed({ at, e: 'stop', id: 20, x: 5, y: 6 });
  assert.deepEqual(got, [{ AID: 20, xPos: 5, yPos: 6 }]);
});

void test('feed: a look change (no cell) is the same packet with or without a shift', () => {
  const run = shift => {
    const got = [];
    const hooks = new Map([['NOTIFY_STANDENTRY11', pkt => got.push(pkt)], ['SPRITE_CHANGE2', pkt => got.push(pkt)]]);
    const feed = createRblFeed({ hooks, PACKET: { ZC: { NOTIFY_STANDENTRY11: 'NOTIFY_STANDENTRY11', SPRITE_CHANGE2: 'SPRITE_CHANGE2' } }, shift: () => shift });
    const tuple = [1, 3, 1, 1, 0, 940, 0, 2, 2, 42, 1, 0];
    feed.feed({ at, e: 'in', id: 20, kd: 'pc', cls: 1, x: 10, y: 11, dir: 4, st: 0, spd: 150, opt: 0, lv: 3, src: 'sight', look: tuple });
    feed.feed({ at, e: 'look', id: 20, look: [...tuple.slice(0, 4), 0, 941, ...tuple.slice(6)] });
    return got;
  };
  const [plain, moved] = [run(null), run(SHIFT3)];
  assert.equal(moved.length, plain.length);
  assert.ok(plain.length >= 2, 'the entry and a view change');
  assert.deepEqual(moved[0], { ...plain[0], PosDir: [13, 16, 4] });
  assert.deepEqual(moved.slice(1), plain.slice(1));
});

void test('shiftEvent: a copy; no shift or no cell returns the event itself; a missing or non-number cell is left alone', () => {
  const walking = SAMPLES.inWalking[0];
  assert.equal(answers(() => shiftEvent(walking, null)), walking);
  assert.equal(answers(() => shiftEvent(SAMPLES.hp[0], SHIFT3)), SAMPLES.hp[0]);
  assert.equal(answers(() => shiftEvent({ e: 'nope', x: 1, y: 1 }, SHIFT3)).x, 1, 'an event the table does not know is not moved');
  for (const name of ['toString', 'constructor', '__proto__']) assert.equal(answers(() => shiftEvent({ e: name, x: 1, y: 1 }, SHIFT3)).x, 1, `nor by the prototype name ${name}`);
  assert.equal(answers(() => shiftEvent(undefined, SHIFT3)), undefined);
  assert.equal(answers(() => shiftEvent(null, SHIFT3)), null);
  const out = shiftEvent(walking, SHIFT3);
  assert.notEqual(out, walking);
  assert.notEqual(out.w, walking.w, 'the nested walk is a copy too');
  assert.deepEqual([out.x, out.y, out.w.tx, out.w.ty, out.w.t0], [13, 16, 15, 18, at - 50]);
  const half = answers(() => shiftEvent({ e: 'in', x: 10, y: undefined, w: { tx: 'a', ty: 4 } }, SHIFT3));
  assert.deepEqual([half.x, half.y, half.w.tx, half.w.ty], [10, undefined, 'a', 4]);
  // a cell that is not there does not stop the next one, and a walk that is not there is no walk
  const skip = answers(() => shiftEvent({ e: 'in', x: 10, y: undefined, w: { tx: 12, ty: 13 } }, SHIFT3));
  assert.deepEqual([skip.x, skip.y, skip.w.tx, skip.w.ty], [10, undefined, 15, 18]);
  const nowalk = answers(() => shiftEvent({ e: 'in', x: 10, y: 11 }, SHIFT3));
  assert.deepEqual([nowalk.x, nowalk.y, 'w' in nowalk], [13, 16, false]);
  for (const w of [null, undefined, 0]) assert.equal(answers(() => shiftEvent({ e: 'in', x: 10, y: 11, w }, SHIFT3)).x, 13, `w ${w}`);
  const from = answers(() => shiftEvent({ e: 'mv', fx: undefined, fy: 1, tx: 5, ty: 6 }, SHIFT3));
  assert.deepEqual([from.fx, from.fy, from.tx, from.ty], [undefined, 1, 8, 11]);
  assert.deepEqual(shiftEvent({ e: 'in', x: 0, y: 0 }, SHIFT3).x, 3, '0 is a cell');
});

void test('the hero\'s own walk ack (mv of the viewer) is shifted like everyone\'s', () => {
  const got = [];
  const hooks = new Map([['NOTIFY_PLAYERMOVE', pkt => got.push(pkt)]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC: { NOTIFY_PLAYERMOVE: 'NOTIFY_PLAYERMOVE' } }, selfId: () => 10, shift: () => SHIFT });
  feed.feed({ e: 'mv', id: 10, fx: 19, fy: 16, tx: 20, ty: 18, t0: at });
  assert.deepEqual(got[0].MoveData, [46, 209, 47, 211]);
});

void test('buildRecord keeps a borrowed map\'s shift in the record (and none when there is none)', () => {
  const manifest = { sha256: 'x', count: 0, rows: new Map() }, selection = { scope: SCOPE, requested: [] };
  const world = { maps: ['g8l_hub'], found: [], absent: [], covered: ['g8l_hub'], uncovered: {}, aliases: borrowedAliases(['g8l_hub']) };
  const shifts = { g8l_hub: { as: 'yggdrasil01', ...SHIFT, blocked: [[1, 1]] } };
  assert.deepEqual(buildRecord({ selection, manifest, world: { ...world, shifts } }).world.shifts, shifts);
  assert.equal('shifts' in buildRecord({ selection, manifest, world }).world, false);
  assert.equal('shifts' in buildRecord({ selection, manifest, world: { ...world, shifts: {} } }).world, false);
});

void test('the record: g8l_hub is drawn (covered, not uncovered) from yggdrasil01\'s files at the offset, and the stage is told both', () => {
  assert.ok(record.world.covered.includes('g8l_hub') && record.scope.maps.includes('g8l_hub'));
  assert.equal(record.world.uncovered.g8l_hub, undefined);
  assert.deepEqual(Object.fromEntries(Object.entries(record.world.aliases).filter(([key]) => key.startsWith('g8l_hub.'))), borrowedAliases(['g8l_hub']));
  assert.deepEqual(borrowedAliases(['prontera', 'g8l_hub', 'toString']), { 'g8l_hub.rsw': 'yggdrasil01.rsw', 'g8l_hub.gnd': 'yggdrasil01.gnd', 'g8l_hub.gat': 'yggdrasil01.gat' });
  assert.deepEqual(BORROWED_MAPS.g8l_hub, { as: 'yggdrasil01', ...SHIFT });
  assert.deepEqual(Object.keys(record.world.shifts), ['g8l_hub']);
  assert.deepEqual({ ...record.world.shifts.g8l_hub, blocked: undefined }, { as: 'yggdrasil01', ...SHIFT, blocked: undefined });
  const scope = JSON.parse(payloadOf(record).scope);
  assert.deepEqual(scope.mapShift, { g8l_hub: SHIFT }, 'scope.json names only the offset');
  assert.equal(scope.mapAlias['g8l_hub.gat'], 'yggdrasil01.gat');
  assert.ok(scope.scope.maps.includes('yggdrasil01') && scope.scope.maps.includes('g8l_hub'), 'the original stays drawn too');
  assert.deepEqual(verifyRecord(record).filter(problem => /g8l_hub|shift/.test(problem)), []);
});

void test('verifyRecord refuses a shifted map that is not drawn, not aliased to its original, or has a bad offset', () => {
  const variant = change => { const copy = { ...record, scope: { ...record.scope }, world: { ...record.world, covered: [...record.world.covered], shifts: structuredClone(record.world.shifts), aliases: { ...record.world.aliases } } }; change(copy); return verifyRecord(copy).join('\n'); };
  assert.match(variant(r => { r.world.aliases['g8l_hub.gnd'] = 'prt_fild08.gnd'; }), /g8l_hub\.gnd is not aliased to yggdrasil01\.gnd/);
  assert.match(variant(r => { delete r.world.aliases['g8l_hub.rsw']; }), /g8l_hub\.rsw is not aliased to yggdrasil01\.rsw/);
  assert.match(variant(r => { r.world.shifts.g8l_hub.dx = 1.5; }), /g8l_hub has a bad shift \(1\.5, 193\)/);
  assert.match(variant(r => { r.world.shifts.g8l_hub.dx = -1; }), /g8l_hub has a bad shift \(-1, 193\)/);
  assert.match(variant(r => { r.world.shifts.g8l_hub.dy = 2.5; }), /g8l_hub has a bad shift \(27, 2\.5\)/);
  assert.equal(variant(r => { r.world.shifts.g8l_hub.dx = 0; r.world.shifts.g8l_hub.dy = 0; }).includes('bad shift'), false, 'a shift of nothing is a shift');
  assert.match(variant(r => { r.world.shifts.g8l_hub.dy = -1; }), /g8l_hub has a bad shift \(27, -1\)/);
  assert.match(variant(r => { r.world.shifts.nowhere = { as: 'yggdrasil01', dx: 0, dy: 0, blocked: [] }; }), /nowhere is shifted but not covered/);
});

// Native tools/shared-service-hub/hub.json: the three services, where the player stands to use each (approach), and the arrival cell. The wall is the 1-cell border.
const SERVICE_CELLS = { merchant: [14, 20], refine: [24, 20], kafra: [19, 24], merchantApproach: [14, 19], refineApproach: [24, 19], kafraApproach: [19, 23], arrival: [19, 16] };

void test('the hub\'s NPCs, their approach cells and the arrival cell stand on cells that are walkable in the hub and in yggdrasil01', () => {
  const hub = packWalkable(hubPack());
  const blocked = new Set(record.world.shifts.g8l_hub.blocked.map(cell => cell.join()));
  for (const [what, [x, y]] of Object.entries(SERVICE_CELLS)) {
    assert.ok(hub.walkable(x, y), `${what} (${x}, ${y}) is walkable in the hub`);
    assert.equal(blocked.has(`${x},${y}`), false, `${what} (${x}, ${y}) is not a rock in yggdrasil01`);
  }
  // blocked is exactly what the record says it is: hub cells a player can stand on, none of them the wall.
  for (const [x, y] of record.world.shifts.g8l_hub.blocked) assert.ok(hub.walkable(x, y), `blocked (${x}, ${y}) is a hub cell`);
  assert.ok(record.world.shifts.g8l_hub.blocked.length <= 369, 'the chosen window has the fewest unwalkable cells (369) of the windows whose seven service cells are walkable in yggdrasil01.gat (REPORT)');
});

void test('borrowedShifts: the hub cells whose client cell is not walkable, at the offset; a window outside the original is refused', () => {
  const [dx, dy] = [BORROWED_MAPS.g8l_hub.dx, BORROWED_MAPS.g8l_hub.dy];
  const original = gat(340, 360, [[dx + 5, dy + 6], [dx + 39, dy + 31], [dx, dy], [dx - 1, dy + 4], [dx + 40, dy + 4]]);
  const out = answers(() => borrowedShifts({ maps: ['g8l_hub', 'prontera'], readCells: () => hubPack(), readGat: name => (assert.equal(name, 'yggdrasil01'), original) }));
  // (5, 6) is a floor cell; (39, 31) and (0, 0) are the hub's wall (not a cell a player stands on); the two just outside the window are not the hub's.
  assert.deepEqual(out, { g8l_hub: { as: 'yggdrasil01', dx, dy, blocked: [[5, 6]] } });
  assert.deepEqual(answers(() => borrowedShifts({ maps: ['prontera', 'toString', 'constructor'], readCells: () => assert.fail('no cells'), readGat: () => assert.fail('no gat') })), {});
  assert.deepEqual(answers(() => borrowedAliases(['constructor', '__proto__'])), {});
  for (const small of [gat(dx + 39, 360), gat(340, dy + 31)]) {
    assert.throws(() => borrowedShifts({ maps: ['g8l_hub'], readCells: () => hubPack(), readGat: () => small }), /g8l_hub does not fit inside yggdrasil01/);
  }
  assert.deepEqual(answers(() => borrowedShifts({ maps: ['g8l_hub'], readCells: () => hubPack(), readGat: () => gat(dx + 40, dy + 32) })).g8l_hub.blocked, [], 'a window ending exactly at the edge fits');
  for (const [bx, by] of [[-1, 0], [0, -1]]) {
    assert.throws(() => borrowedShifts({ maps: ['g8l_hub'], table: { g8l_hub: { as: 'yggdrasil01', dx: bx, dy: by } }, readCells: () => hubPack(), readGat: () => gat(340, 360) }), /does not fit/, `(${bx}, ${by}) starts outside`);
  }
  assert.deepEqual(answers(() => borrowedShifts({ maps: ['g8l_hub'], table: { g8l_hub: { as: 'yggdrasil01', dx: 0, dy: 0 } }, readCells: () => hubPack(), readGat: () => gat(340, 360) })).g8l_hub.blocked, [], 'from the corner is inside');
});

void test('packWalkable: a map of several 64-cell blocks reads every cell where the server has it (rAthena gat values 0 walkable, 1 not, 3 water, 5 shootable)', () => {
  const [width, height] = [130, 70];
  const raw = Buffer.alloc(width * height);
  const at = (x, y) => { const v = (x * 7 + y * 3 + (x >> 6) + 2 * (y >> 6)) % 5; return v < 2 ? 1 : v === 2 ? 5 : x % 2 ? 3 : 0; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw[y * width + x] = at(x, y);
  const map = answers(() => packWalkable(encodePack({ name: 'big', width, height, compressed: deflateSync(raw) }).bytes));
  assert.deepEqual([map.width, map.height], [width, height]);
  let walkable = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const want = at(x, y) === 0 || at(x, y) === 3;
    walkable += want ? 1 : 0;
    if (map.walkable(x, y) !== want) assert.fail(`(${x}, ${y}) gat ${at(x, y)}: walkable ${map.walkable(x, y)}`);
  }
  assert.ok(walkable > 3000 && walkable < width * height - 3000, 'a mix, not all one kind');
});

void test('gatWalkable: rAthena\'s cell codes over the client .gat, and a file that is not one is refused', () => {
  const bytes = gat(3, 2, [[1, 0]]);
  bytes.writeUInt32LE(3, 14 + (1 * 3 + 2) * 20 + 16); // type 3 is water: walkable (map_gat2cell)
  bytes.writeUInt32LE(5, 14 + (1 * 3 + 0) * 20 + 16); // type 5: shootable only
  const map = gatWalkable(bytes);
  assert.deepEqual([map.width, map.height], [3, 2]);
  assert.deepEqual([[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]].map(([x, y]) => map.walkable(x, y)), [true, false, true, false, true, true]);
  assert.throws(() => gatWalkable(Buffer.from('GRATxxxxxxxxxxxxxxxx')), /GAT size/);
  assert.throws(() => gatWalkable(Buffer.from('nope')), /not a GAT/);
  const wrong = gat(3, 2); wrong.write('GRAB', 0, 'latin1');
  assert.throws(() => gatWalkable(wrong), /not a GAT/, 'the magic is GRAT');
  for (const [w, h] of [[0, 2], [3, 0], [-1, -2]]) {
    const empty = Buffer.alloc(14 + Math.max(0, w * h * 20)); empty.write('GRAT', 0, 'latin1'); empty.writeInt32LE(w, 6); empty.writeInt32LE(h, 10);
    assert.throws(() => gatWalkable(empty), /GAT size/, `${w}x${h}`);
  }
  assert.throws(() => gatWalkable(Buffer.concat([bytes, Buffer.alloc(1)])), /GAT size/);
});

const CLIENT = process.env.RO_CLIENT_FULL;
void test('with the client: the record\'s blocked cells are what yggdrasil01.gat says at the offset', { skip: !(CLIENT && existsSync(join(CLIENT, 'extract/raw/data0/data/yggdrasil01.gat'))) }, () => {
  const out = borrowedShifts({ maps: ['g8l_hub'], readCells: () => hubPack(), readGat: name => readFileSync(join(CLIENT, 'extract/raw/data0/data', `${name}.gat`)) });
  assert.deepEqual(out, record.world.shifts);
});
