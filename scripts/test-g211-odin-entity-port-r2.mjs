// G8L-211 P1, PR #618 review R2 (REVIEW.md of 8199e8b8c): the tests R2 added to scripts/test-g211-odin-entity-port.mjs, in their own file
// (structure budget R5). Same worlds (scripts/lib/odin-entity-port-world.mjs), same public entries, Legacy 00018f7 the oracle.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLegacyWorld } from './lib/rbl-entity-legacy.mjs';
import { createEntityStore } from '../ops/ro-stack/dashboard/odin-entities.js';
import { createOdinMapCells } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { SELF, fileFetch, frames, unit, world } from './lib/odin-entity-port-world.mjs';

// ---------- PR #618 review R2 (MAJOR-3): every judgment the review's mutants showed untested, each through a public entry ----------
const { setActView } = await import('../ops/ro-stack/dashboard/odin-rbl-adapter.mjs');
const { createTimeline } = await import('../ops/ro-stack/dashboard/rift-viewer/rift-core.js');

test('(r2-window) a found path on a window whose origin is not 0 is in map cells on both axes (adapter search: x and y offset back)', async () => {
  const cells = createOdinMapCells({ fetch: fileFetch });
  cells.focus('prt_fild08', 150, 150);
  await cells.settled();
  const gat = cells.gat(), L = createLegacyWorld({ gat }), out = new Int16Array(70);
  assert.ok(gat.originX !== 0 && gat.originY !== 0, `the window is offset on both axes: ${gat.originX},${gat.originY}`);
  const walkable = (x, y) => (gat.cells[(x - gat.originX) + (y - gat.originY) * gat.width] & gat.types.WALKABLE) !== 0;
  let from = null, to = null, n = 0;
  search: for (let fy = 142; fy <= 158; fy++) for (let fx = 142; fx <= 158; fx++) {
    if (!walkable(fx, fy)) continue;
    for (const [dx, dy] of [[3, 2], [2, 3], [-3, 2], [3, -2], [-2, -3]]) {
      if (!walkable(fx + dx, fy + dy)) continue;
      n = L.PathFinding.search(fx - gat.originX, fy - gat.originY, fx + dx - gat.originX, fy + dy - gat.originY, 0, out);
      if (n >= 3) { from = [fx, fy]; to = [fx + dx, fy + dy]; break search; }
    }
  }
  assert.ok(from, 'a walk Legacy search finds inside this window');
  const store = createEntityStore({ cells });
  store.base({ map: 'prt_fild08', ts: 1000, self: unit(SELF, 'pc', ...from) });
  store.apply({ e: 'mv', at: 1100, id: SELF, fx: from[0], fy: from[1], tx: to[0], ty: to[1], t0: 1100 });
  const legacyPath = Array.from(out.subarray(0, n * 2), (v, i) => v + (i % 2 ? gat.originY : gat.originX));
  assert.deepEqual(Array.from(store.get(SELF).walk.path.subarray(0, n * 2)), legacyPath, 'the route is Legacy search\'s, in map cells');
  cells.close();
});

// A body walled in on its own cell, the server's start on its row three cells east (EntityWalk.js:380-386: from where it stands, then
// from the server's start). Legacy finds no way out from here and takes the start's path; only the start may take the straight line.
const boxGat = () => {
  const width = 30, height = 30, cells = new Uint8Array(width * height).fill(2 | 8);
  for (let y = 9; y <= 11; y++) for (let x = 4; x <= 6; x++) if (x !== 5 || y !== 10) cells[y * width + x] = 1;
  return { width, height, cells, types: { NONE: 1, WALKABLE: 2, WATER: 4, SNIPABLE: 8 }, originX: 0, originY: 0 };
};
test('(r2-box) walled in off the server start on its row: Legacy\'s walk from the start, frame by frame, no straight line from where it stands', () => {
  const gat = boxGat();
  const w = world({ cells: { gat: () => gat, focus() {} }, gat });
  w.base(unit(SELF, 'pc', 20, 20));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 5, 10) });
  const before = w.store.paths().straightWalks;
  w.event({ e: 'mv', at: 1100, id: 2, fx: 8, fy: 10, tx: 12, ty: 10, t0: 1100 });
  frames(w, 1100, 2500);
  assert.equal(w.store.paths().straightWalks, before, 'Legacy found the start\'s path: no line stood in');
  assert.deepEqual([w.log.find(r => r.id === 2).ours.x, w.log.at(-1).ours.x], [8, 12], 'snapped to the start, then walked on');
});

test('(r2-cue) only a hurt cue puts its entity in HURT: no other kind of cue moves it (onEntityWillBeHitSub alone, Entity.js:2817-2834)', () => {
  for (const kind of ['sound', 'hit', 'combo', 'lucky', 'logRow', 'die', 'damage', null, undefined, '__proto__', 'constructor']) {
    const w = world();
    w.base(unit(SELF, 'pc', 10, 10));
    w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10) });
    frames(w, 1000, 1100);
    const facts = { s: 2, t: SELF, sk: 'mob', tk: 'pc', amo: 500, dmg: 10 }, occurredAt = new Date(1e12 + 1150).toISOString();
    for (const entity of [2, SELF]) w.view.onCue({ kind, t: 1150, entity, next: 300, facts, occurredAt });
    assert.deepEqual([w.store.get(2).action, w.store.get(SELF).action], [0, 0], `a ${String(kind)} cue leaves both standing`);
  }
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10) });
  frames(w, 1000, 1100);
  for (const cue of w.act(1150, { s: 2, t: SELF, sk: 'mob', tk: 'pc', amo: 500, dmg: 10 })) w.hurt(cue);
  frames(w, 1150, 1400);
  assert.ok(w.log.some(r => r.id === SELF && r.ours.action === w.store.get(SELF).ACTION.HURT), 'control: the hurt cue is Legacy\'s HURT on the target');
});

test('(r2-self-out) the hero leaving sight with map cells: a frame asks nothing of a hero that is not there and draws what is left', () => {
  const focus = [];
  const store = createEntityStore({ cells: { gat: () => null, focus: (...args) => focus.push(args) } });
  store.base({ map: 'prontera', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10) });
  store.values(1050);
  assert.equal(focus.length, 1, 'control: a frame with the hero focuses the cells on it');
  store.apply({ e: 'out', at: 1100, id: SELF, why: 2 });
  assert.deepEqual(store.values(1150).map(row => row.id), [2]);
  assert.equal(focus.length, 1, 'no focus without the hero');
});

test('(r2-no-map) a base with no map name focuses no cells (the loader is only ever asked for a map)', () => {
  const focus = [];
  const store = createEntityStore({ cells: { gat: () => null, focus: (...args) => focus.push(args) } });
  store.base({ ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.values(1050);
  assert.deepEqual(focus, []);
});

test('(r2-rift-base) rift-core focuses the cells on the base\'s own x, y as it arrives', () => {
  const focus = [];
  const timeline = createTimeline({ cells: { gat: () => null, focus: (...args) => focus.push(args), close() {} } });
  timeline.ingest({ v: 1, t: 'sight', cid: 9, aid: 8, epoch: 'a', k: 'base', ts: 1000, ss: 0, map: 'prt_fild08', self: unit(SELF, 'pc', 74, 358) }, 1000);
  assert.deepEqual(focus[0], ['prt_fild08', 74, 358]);
});

test('(r2-base) a base with no frame or no self is refused, counted, and leaves the store as it was', () => {
  const store = createEntityStore();
  store.base({ map: 'prontera', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  for (const frame of [null, undefined, { map: 'prontera', ts: 1000 }, { map: 'prontera', self: null, ts: 1000 }]) {
    const rejected = store.diagnostics.rejected;
    assert.equal(store.base(frame), false, JSON.stringify(frame));
    assert.equal(store.diagnostics.rejected, rejected + 1);
    assert.equal(store.selfId, SELF, 'the store keeps its base');
  }
});

test('(r2-rebase) a new base at the at last stepped is stepped at that at: as a store that never saw the old one', () => {
  const self = unit(SELF, 'pc', 30, 30, { w: { tx: 35, ty: 30, t0: 1400 } });
  const store = createEntityStore();
  store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'mv', at: 1000, id: SELF, fx: 10, fy: 10, tx: 15, ty: 10, t0: 1000 });
  store.values(1500);
  store.base({ map: 'm2', ts: 1500, self });
  const fresh = createEntityStore();
  fresh.base({ map: 'm2', ts: 1500, self });
  const at = s => s.values(1500).map(row => [row.id, row.x, row.y, row.walking, row.walked]);
  assert.deepEqual(at(store), at(fresh));
  assert.ok(at(fresh)[0][4] > 0, 'control: the walk began before the base, so 1500 is a step into it');
});

test('(r2-stop) a stop ends the walk the view keys a later motion against (walkFrom), as an mv starts it', () => {
  const store = createEntityStore();
  store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10) });
  store.apply({ e: 'mv', at: 1100, id: 2, fx: 12, fy: 10, tx: 16, ty: 10, t0: 1100 });
  assert.equal(store.get(2).walkFrom, 1100);
  store.apply({ e: 'stop', at: 1200, id: 2, x: 13, y: 10 });
  assert.equal(store.get(2).walkFrom, null);
});

test('(r2-searches) every Legacy search the store makes is counted (paths().searches)', () => {
  const store = createEntityStore();
  store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  const before = store.paths().searches;
  store.apply({ e: 'mv', at: 1100, id: SELF, fx: 10, fy: 10, tx: 14, ty: 10, t0: 1100 });
  assert.ok(store.paths().searches > before);
});

test('(r2-actview) an ACT view stands for at least one frame and a finite positive delay, whatever it is handed', () => {
  for (const frames of [-1, 0, NaN, null, undefined, '__proto__', -Infinity]) assert.equal(setActView(frames, 75).animations.length, 1, String(frames));
  assert.equal(setActView(2.7, 75).animations.length, 2);
  for (const delay of [Infinity, -Infinity, NaN, null, undefined, 0, -5, '__proto__', 'constructor']) assert.equal(setActView(3, delay).delay, 0, String(delay));
  assert.equal(setActView(3, 75).delay, 75);
});

// EntityRender.js:949-969: a standing PC's body is its head turn, its head plays the head turn's third of the act (doridori).
test('(r2-frame-type) a layer\'s frame is calcAnimation\'s for that layer: a standing PC\'s head and body, every 50 ms, as Legacy\'s', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  let differ = 0;
  for (let at = 1000; at <= 2000; at += 50) {
    w.frame(at);
    const ours = w.store.get(SELF), theirs = w.L.EntityManager.get(SELF);
    assert.equal(ours.action, ours.ACTION.IDLE);
    const legacy = type => w.L.calcAnimation(theirs, w.L.act(6, 100), type, w.L.now() - theirs.animation.tick);
    assert.deepEqual([ours.odinFrame(6, 100, 'head', at), ours.odinFrame(6, 100, 'body', at)], [legacy('head'), legacy('body')], `at ${at}`);
    if (legacy('head') !== legacy('body')) differ++;
  }
  assert.ok(differ > 0, 'control: the two layers differ on some frame');
});

test('(r2-swing) a look whose attack is none of the three swings arms ATTACK1, as Legacy\'s "no action loaded yet" (EntityAction.js:102,110-112)', async () => {
  const { createOdinA0Hero } = await import('../ops/ro-stack/dashboard/odin-a0-combat.mjs');
  for (const attackAction of [0, 96, 7, 200]) {
    const store = createEntityStore();
    store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
    const cadence = Array.from({ length: 104 }, () => ({ count: 3, intervalMs: 100 }));
    const hero = createOdinA0Hero({ lookOf: () => Array(12).fill(0), prepare: async () => ({ loader: {}, cadence, profile: { motions: { attack: { action: attackAction }, skill: { action: 96 } } }, dispose() {} }),
      createActor: () => ({ prepare: async () => {}, draw: () => true, destroy() {} }) });
    assert.equal(await hero.refresh(), true);
    const entity = store.get(SELF);
    hero.draw({}, 1000, { x: 0, y: 0 }, entity);
    assert.equal(entity.weapon.attack, 0, `attack action ${attackAction}`);
    entity.odinAttack(null, { t: 1100, until: 500, speed: 0 });
    assert.equal(entity.action, entity.ACTION.ATTACK1);
  }
});

test('(r2-reopen) an appearance asked for before the eye closed is not this open\'s: its answer is false', async () => {
  const { createOdinCombatView } = await import('../ops/ro-stack/dashboard/odin-combat-view.mjs');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const a0 = { refresh: async () => true, draw: () => false, reset() {}, destroy() {} };
  const cv = createOdinCombatView({ timeline: { subscribe: () => () => {}, offset: () => 0 }, identity: () => ({ charId: 7, heroId: SELF, session: 's' }),
    now: () => 1000, loadMonsters: async () => ({ monsters: {} }), loadImage: async () => null, makeCanvas: () => ({ getContext: () => null }),
    heroOptions: {}, loadHero: () => gate.then(() => ({ createOdinA0Hero: () => a0 })) });
  cv.setActive(true);
  const stale = cv.updateAppearance();
  cv.setActive(false); cv.setActive(true);
  const current = cv.updateAppearance();
  release();
  assert.deepEqual([await stale, await current], [false, true]);
  cv.setActive(false);
});

// MUT-TABLE §4c (r.store.own.xy / own.w): an in's cell, facing and walk are Legacy's to hold (position, direction, walk); the entity keeps
// no second copy of them under the event's names, standing or walking in.
test('(r2-own) an in leaves no x / y / w / e / dir of its own on the entity: Legacy\'s position, direction and walk hold them', () => {
  const store = createEntityStore();
  store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10, { dir: 3 }) });
  store.apply({ e: 'in', at: 1000, ...unit(3, 'mob', 14, 10, { w: { tx: 18, ty: 10, t0: 950 } }) });
  for (const id of [SELF, 2, 3]) {
    const entity = store.get(id);
    assert.deepEqual(['x', 'y', 'w', 'e', 'dir'].filter(key => Object.hasOwn(entity, key)), [], `entity ${id}`);
    assert.deepEqual(Array.from(entity.position.slice(0, 2), Math.round), [[10, 10], [12, 10], [14, 10]][id === SELF ? 0 : id - 1].map(Math.round), `entity ${id} stands where the in put it`);
  }
  assert.equal(store.get(3).walk.total > 0, true, 'the walking in walks');
});

// MINOR-2: sight's JSON may carry any key. The entity takes the in's own record by name and nothing else: a __proto__ or constructor key
// leaves it the Legacy entity it is (its walk, attack and frame), as main's plain record was unharmed by them.
test('(r2-proto) an in carrying __proto__ / constructor keys (JSON.parse) leaves a working Legacy entity: it walks, attacks, is hurt and is drawn', () => {
  for (const extra of ['{"__proto__":{},"constructor":1}', '{"__proto__":null}', '{"constructor":{"x":1}}', '{"foo":1}']) {
    const store = createEntityStore();
    store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
    store.apply({ ...JSON.parse(JSON.stringify({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10, { nm: 'poring', hp: 5, mhp: 9 }) })), ...JSON.parse(extra) });
    const mob = store.get(2);
    assert.equal(typeof mob.set, 'function', `${extra}: still a Legacy entity`);
    assert.equal(Object.hasOwn(mob, 'constructor') || Object.hasOwn(mob, 'foo'), false, `${extra}: no key of its own beyond the record`);
    assert.deepEqual([mob.nm, mob.hp, mob.mhp, mob.lv, mob.src, mob.at], ['poring', 5, 9, 1, 'sight', 1000], 'the in\'s record');
    store.apply({ e: 'mv', at: 1100, id: 2, fx: 12, fy: 10, tx: 15, ty: 10, t0: 1100 });
    const rows = store.values(1500);
    assert.ok(rows.find(row => row.id === 2).x > 12, `${extra}: it walks`);
    mob.odinAttack(store.get(SELF), { t: 1600, until: 400, speed: 0 });
    assert.equal(mob.action, mob.ACTION.ATTACK, 'a monster\'s attack (ACTION.ATTACK, EntityAction.js:101)');
    mob.odinHurt({ t: 1700, next: 0 });
    assert.equal(typeof mob.odinFrame(3, 100, 'body', 1800), 'number');
  }
  // An in without nm / hp / mhp keeps what the entity had: the in's record has them only when sent (sight-contract §6.2).
  const store = createEntityStore();
  store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10, { nm: 'poring', hp: 5, mhp: 9 }) });
  store.apply({ e: 'in', at: 1100, ...unit(2, 'mob', 12, 10, { st: 1, opt: 4, lv: 3, spd: 120 }) });
  const mob = store.get(2);
  assert.deepEqual([mob.nm, mob.hp, mob.mhp, mob.st, mob.opt, mob.lv, mob.spd, mob.at, mob.kd, mob.cls, mob.id], ['poring', 5, 9, 1, 4, 3, 120, 1100, 'mob', 1002, 2]);
});

// MAJOR-2: the frame's rows (EntityRender.js:147-151 reads the entity itself, no copy per frame).
test('(r2-rows) each entity has one row for every frame, rewritten in place; the list is the same while nobody comes or goes, a new one when anyone does', () => {
  const store = createEntityStore();
  store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10) });
  store.apply({ e: 'mv', at: 1000, id: 2, fx: 12, fy: 10, tx: 16, ty: 10, t0: 1000 });
  const first = store.values(1100), firstRows = [...first], firstX = first.find(row => row.id === 2).x;
  const second = store.values(1300);
  assert.equal(second, first, 'nobody came or went: the same list');
  assert.deepEqual([...second], firstRows, 'the same row of each entity');
  const mob = second.find(row => row.id === 2);
  assert.ok(mob.x > firstX, 'rewritten: this frame\'s position');
  assert.equal(mob.identity, store.get(2));
  assert.deepEqual([mob.hp, mob.kd, mob.direction], [store.get(2).hp, 'mob', store.get(2).direction], 'every other field reads through to the entity');
  store.apply({ e: 'in', at: 1300, ...unit(3, 'mob', 14, 14) });
  const third = store.values(1400);
  assert.notEqual(third, first, 'someone came: a new list');
  assert.deepEqual(first.map(row => row.id), [SELF, 2], 'the kept list still holds the frame it was');
  assert.deepEqual(third.map(row => row.id), [SELF, 2, 3]);
  assert.equal(third[1], mob, 'who stayed keeps its row');
  store.apply({ e: 'out', at: 1400, id: 3, why: 2 });
  const fourth = store.values(1500);
  assert.notEqual(fourth, third, 'someone went (the last one): a new list');
  assert.deepEqual(fourth.map(row => row.id), [SELF, 2]);
  store.apply({ e: 'out', at: 1500, id: 2, why: 0 });
  const fifth = store.values(1600);
  assert.deepEqual(fifth.map(row => [row.id, row.out]), [[SELF, undefined], [2, 0]], 'a body fading out is listed after the living');
  assert.equal(fifth[1], mob, 'its row went with it');
  assert.equal(store.values(2500).length, 1, 'gone once faded');
  store.reset();
  assert.deepEqual(store.values(2600), []);
});
test('(r2-rows) one leaves and another comes between two frames: as many rows as before, but a new list with the newcomer in it', () => {
  const store = createEntityStore();
  store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10) });
  const before = store.values(1100);
  store.apply({ e: 'out', at: 1150, id: 2, why: 2 });
  store.apply({ e: 'in', at: 1150, ...unit(3, 'mob', 14, 10) });
  const after = store.values(1200);
  assert.equal(after.length, before.length);
  assert.notEqual(after, before, 'not the last list');
  assert.deepEqual(after.map(row => row.id), [SELF, 3]);
  assert.equal(after[1].identity, store.get(3));
  assert.deepEqual(before.map(row => row.id), [SELF, 2], 'the kept list still holds the frame it was');
});
// PR #618 review R1 (MAJOR-3 left over): the retired bodies count in "nobody came or went" too: a PC corpse stays for good (removeAt
// Infinity), so a list that counted only the living would be rebuilt every frame for as long as one lies there.
test('(r3-rows) a corpse and a body fading out, nobody coming or going: the same list every frame; a new one only when the fade ends', () => {
  const store = createEntityStore();
  store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'pc', 12, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(3, 'mob', 14, 10) });
  store.apply({ e: 'out', at: 1000, id: 2, why: 1 });
  store.apply({ e: 'out', at: 1000, id: 3, why: 0 });
  const first = store.values(1100);
  assert.deepEqual(first.map(row => [row.id, row.out]), [[SELF, undefined], [2, 1], [3, 0]]);
  for (const at of [1200, 1500, 1900]) assert.equal(store.values(at), first, `${at}: a corpse and a fading body, nobody came or went: the same list`);
  const faded = store.values(2100);
  assert.notEqual(faded, first, 'the fade ended (someone went): a new list');
  assert.deepEqual(faded.map(row => row.id), [SELF, 2], 'the PC corpse stays');
  for (const at of [2200, 9000]) assert.equal(store.values(at), faded, `${at}: the corpse alone with the living: the same list`);
});
test('(r3-reset) a list a caller kept still holds the frame it was after a reset and after a new base', () => {
  const store = createEntityStore();
  store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10) });
  const kept = store.values(1100);
  store.reset();
  assert.deepEqual(kept.map(row => row.id), [SELF, 2], 'reset: the kept list is untouched');
  assert.deepEqual(store.values(1200), []);
  store.base({ map: 'm', ts: 1300, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1300, ...unit(4, 'mob', 11, 10) });
  const keptToo = store.values(1300);
  store.base({ map: 'n', ts: 1400, self: unit(SELF, 'pc', 20, 20) });
  assert.deepEqual(store.values(1400).map(row => row.id), [SELF]);
  assert.deepEqual([kept.map(row => row.id), keptToo.map(row => row.id)], [[SELF, 2], [SELF, 4]], 'a new base: both kept lists untouched');
});
// Legacy's frame runs with its globals there: EntityManager and Session.Entity (Renderer/EntityManager.js, Main.js:44-54); a callback an
// entity's animations run that frame (EntityAnimations.js:46-55) reads them. The store's frame binds its own for the length of the frame.
test('(r3-frame-bound) a frame\'s animation callbacks see the store\'s entities and hero as Legacy\'s EntityManager and Session.Entity', async () => {
  const { EntityManager, Session } = await import('../ops/ro-stack/dashboard/odin-rbl-adapter.mjs');
  const store = createEntityStore();
  store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10) });
  const seen = [];
  store.get(2).animations.add(() => { seen.push([EntityManager.get(2), EntityManager.get(SELF), Session.Entity]); return true; });
  store.values(1100);
  assert.deepEqual(seen, [[store.get(2), store.get(SELF), store.get(SELF)]], 'one frame, inside the store\'s binding');
  assert.deepEqual([EntityManager.get(2), Session.Entity], [null, null], 'nothing held once the frame returns');
});

// MAJOR-2 measured (scripts/fixtures/odin-store-values-alloc.mjs, the review's tools/values-alloc.mjs method: values alone, a young space no
// window fills, every frame's list kept). Main 7506707a at 50 entities: 30350 B allocated per frame (default), 34660 (--max-opt=1), 14370
// retained; 8199e8b8c 104422 / 109816 / 25696. Log: logs/r2/values-alloc-main-7506707a-head-8199e8b8c-wip.log.
const MAIN_VALUES_ALLOCATED = { default: 30350, '--max-opt=1': 34660 };
/** @type {Array<[string, string[]]>} */
const ALLOC_TIERS = [['default', []], ['--max-opt=1', ['--max-opt=1']]];
for (const [tierName, tier] of ALLOC_TIERS) test(`(r2-alloc) values at ${tierName}: no byte kept per entity per frame, all of it below main; a reset lets every entity go`, { timeout: 120000 }, async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  // As N5 (test-g211-sight-entities.mjs): this process's preloads, and no NODE_TEST_CONTEXT, so the child answers in JSON.
  const preloads = process.execArgv.flatMap((arg, at, all) => (arg === '--import' ? [arg, all[at + 1]] : arg.startsWith('--import=') ? [arg] : []));
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  const url = new URL('../ops/ro-stack/dashboard/odin-entities.js', import.meta.url).href;
  const fixture = fileURLToPath(new URL('./fixtures/odin-store-values-alloc.mjs', import.meta.url));
  const child = (...args) => JSON.parse(execFileSync(process.execPath, [...tier, '--expose-gc', '--min-semi-space-size=128', '--max-semi-space-size=128',
    '--max-old-space-size=512', ...preloads, fixture, url, ...args], { encoding: 'utf8', timeout: 60000, env }).trim().split('\n').at(-1));
  const { perFrame1, perFrame50 } = child(), detail = JSON.stringify({ tierName, perFrame1, perFrame50 });
  assert.ok((perFrame50.retained - perFrame1.retained) / 49 < 1, `0 B kept per entity per frame: ${detail}`);
  assert.ok(perFrame50.retained < 64, `a kept frame is the same list, nothing new: ${detail}`);
  assert.ok(perFrame50.allocated <= MAIN_VALUES_ALLOCATED[tierName], `50 entities x 600 frames allocate no more than main: ${detail}`);
  assert.deepEqual(child('release'), { released: true });
});

// MINOR-1: Legacy takes a layer's frame only for a body it draws (EntityRender.js:796-800). An actor with nothing prepared yet (its update
// answers false) draws nothing and leaves the entity's calcAnimation alone: the attack ends where an undrawn twin's ends.
test('(r2-a0-unready) an A0 actor not yet prepared draws nothing and takes no frame: the attack runs as on an entity A0 never drew; a ready one takes it', async () => {
  const { createOdinA0Hero } = await import('../ops/ro-stack/dashboard/odin-a0-combat.mjs');
  const run = async ready => {
    const cadence = {};
    for (const action of [0, 1, 5, 6, 10, 11, 12]) for (let dir = 0; dir < 8; dir++) cadence[action * 8 + dir] = { count: 2, intervalMs: 40 };
    const drawn = [];
    let updates = 0;
    const hero = createOdinA0Hero({ lookOf: () => Array(12).fill(0), prepare: async () => ({ loader: {}, cadence, profile: null, dispose() {} }),
      createActor: () => ({ prepare: async () => {}, update: () => { updates++; return ready; }, draw: args => { drawn.push(args); return true; }, destroy() {} }) });
    await hero.refresh();
    const twins = [0, 1].map(() => { const store = createEntityStore(); store.base({ map: 'm', ts: 1000, self: unit(SELF, 'pc', 10, 10) }); return store.get(SELF); });
    const [self, twin] = twins;
    let frames = 0;
    const odinFrame = self.odinFrame;
    self.odinFrame = function (...args) { frames++; return odinFrame.apply(this, args); };
    for (const entity of twins) entity.odinAttack(null, { t: 1000, until: 600, speed: 0 });
    const actions = [];
    for (let t = 1000; t <= 1800; t += 20) {
      assert.equal(hero.draw({}, t, { x: 0, y: 0 }, self), ready, `draw at ${t}`);
      const state = entity => JSON.stringify([entity.action, entity.animation.frame, entity.animation.play, entity.animation.tick, entity.animation.next]);
      actions.push([state(self), state(twin)]);
    }
    return { drawn, updates, frames, actions };
  };
  const unready = await run(false);
  assert.ok(unready.updates > 0, 'the actor was asked');
  assert.deepEqual([unready.drawn.length, unready.frames], [0, 0], 'nothing drawn, no frame taken');
  for (const [at, [ours, twin]] of unready.actions.entries()) assert.equal(ours, twin, `step ${at}: as the undrawn twin`);
  const ready = await run(true);
  assert.equal(ready.frames, ready.drawn.length, 'control: a ready actor takes the frame of every body it draws');
  assert.ok(ready.drawn.length > 0);
  assert.ok(ready.actions.some(([ours, twin]) => ours !== twin), 'control: a ready actor takes the frames, and at the last one (calcAnimation :575-582) the attack stops playing, its next set; the undrawn twin still plays');
});
