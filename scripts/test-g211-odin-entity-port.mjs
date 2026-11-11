// G8L-211 P1 (lesson M71): the Odin eye's entities against roBrowserLegacy 00018f7's REAL handlers, step by step, on the same events.
// Ours: the public entries the page uses: the sight store (createEntityStore apply / values, rift-core's own store) for in / mv / stop,
// and odin-sight-view onCue for the attack, skill and hurt cues combat-timeline makes. Legacy: scripts/lib/rbl-entity-legacy.mjs, the
// pinned original files run as they are, entered where Legacy enters (PLAN g211-odin-port-design §1.1): own mv = Main.js onPlayerMove,
// another's in / mv = MapEngine/Entity.js onEntitySpam (0x9fd / 0x9ff), stop = onEntityStopMove, act = onEntityAction, its hurt =
// onEntityWillBeHitSub's Events.setTimeout, skill = onEntityUseSkill. Expected values are whatever Legacy computes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLegacyWorld } from './lib/rbl-entity-legacy.mjs';
import { createEntityStore } from '../ops/ro-stack/dashboard/odin-entities.js';
import { createOdinSightView } from '../ops/ro-stack/dashboard/odin-sight-view.mjs';
import { expandAttackAct } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { createOdinMapCells } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';

const SELF = 1;
const unit = (id, kd, x, y, extra = {}) => ({ id, kd, cls: kd === 'pc' ? 0 : 1002, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 1, src: 'sight', ...extra });
const PC = 0, MOB = 5;

// The packets Legacy would have received for these sight events (PacketStructure.js:12749-12877 field order).
function legacyApply(L, event, selfId) {
  L.setClock(event.at, event.at);
  if (event.e === 'in') {
    const pkt = { objecttype: event.kd === 'pc' ? PC : MOB, GID: event.id, speed: event.spd, job: event.cls };
    if (event.w) Object.assign(pkt, { moveStartTime: event.w.t0, MoveData: [event.x, event.y, event.w.tx, event.w.ty] });
    else Object.assign(pkt, { PosDir: [event.x, event.y, event.dir], state: event.st });
    L.handlers.onEntitySpam(pkt);
    if (event.id === selfId) L.Session.Entity = L.EntityManager.get(event.id);
  } else if (event.e === 'mv') {
    const entity = L.EntityManager.get(event.id);
    if (event.id === selfId) {
      if (Number.isSafeInteger(event.spd) && event.spd > 0) entity.walk.speed = event.spd; // Main.js:227-228 SPEED
      L.handlers.onPlayerMove({ MoveData: [event.fx, event.fy, event.tx, event.ty], moveStartTime: event.t0 });
    } else {
      const pkt = { objecttype: entity.objecttype, GID: event.id };
      if (Number.isSafeInteger(event.spd) && event.spd > 0) pkt.speed = event.spd;
      Object.assign(pkt, { job: entity._job, moveStartTime: event.t0, MoveData: [event.fx, event.fy, event.tx, event.ty] });
      L.handlers.onEntitySpam(pkt);
    }
  } else if (event.e === 'stop') L.handlers.onEntityStopMove({ AID: event.id, xPos: event.x, yPos: event.y });
}
const ACT_VIEW = [8, 75]; // a walk-like action of 8 frames at 75 ms (showcase novice walk)
function snapshot(entity, now, calc) {
  const a = entity.animation, w = entity.walk;
  return { x: +entity.position[0].toFixed(4), y: +entity.position[1].toFixed(4), direction: entity.direction, headDir: entity.headDir, action: entity.action,
    anim: { tick: a.tick, frame: a.frame, play: a.play, repeat: a.repeat, delay: a.delay, speed: a.speed, save: a.save ? a.save.action : false,
      next: a.next ? a.next.action : false },
    walk: { dist: +w.dist.toFixed(4), index: w.index, total: w.total, speed: w.speed }, frame: calc(entity) };
}

// One world of each, the same script. steps: [at, event | {cue} | null (a frame)]. Every frame compares every entity.
function world({ cells = null, gat = null } = {}) {
  const store = createEntityStore({ cells }), L = createLegacyWorld({ gat });
  const view = createOdinSightView({ monsterOf: () => null, imageOf: () => null, makeCanvas: () => ({ getContext: () => null }) });
  const ctx = { save() {}, restore() {}, drawImage() {}, set globalAlpha(v) {}, get globalAlpha() { return 1; }, imageSmoothingEnabled: false };
  const stage = { pxPerCell: 35, feet: 0, paintHero() {}, heroShadow: false };
  const log = [];
  function frame(at) {
    const values = store.values(at);
    view.draw(ctx, at, { entities: values, selfId: store.selfId, at }, stage);
    L.setClock(at, at);
    L.runTimers();
    for (const entity of L.hosts.values()) L.frame(entity);
    for (const ours of values) {
      const theirs = L.EntityManager.get(ours.id);
      if (!theirs) continue;
      const a = snapshot(ours.identity, at, e => e.odinFrame(...ACT_VIEW, 'body', at));
      const b = snapshot(theirs, at, e => L.calcAnimation(e, L.act(...ACT_VIEW), 'body', L.now() - e.animation.tick));
      log.push({ at, id: ours.id, ours: a, legacy: b });
      assert.deepEqual(a, b, `entity ${ours.id} at ${at}`);
    }
    return values;
  }
  return {
    store, L, view, log, frame,
    base(self, ts = 1000) { store.base({ map: 'prontera', ts, self }); legacyApply(L, { ...self, e: 'in', at: ts }, self.id); },
    event(event) { store.apply(event); legacyApply(L, event, store.selfId); },
    // An ATTACK_ACT at server `at`: our cues are combat-timeline's (expandAttackAct), played at the same local time.
    act(at, facts) {
      const plan = expandAttackAct({ skl: 0, dmg2: 0, div: 1, ty: 0, dmo: 288, ...facts }, {});
      const occurredAt = new Date(1e12 + at).toISOString();
      view.onCue({ kind: 'motion', t: at, ...plan.motion, facts, occurredAt });
      L.setClock(at, at);
      L.handlers.onEntityAction({ GID: facts.s, targetGID: facts.t, action: facts.ty ?? 0, damage: facts.dmg, leftDamage: facts.dmg2 ?? 0,
        attackMT: facts.amo, attackedMT: facts.dmo ?? 288, count: facts.div ?? 1 });
      return plan.hurts.map(h => ({ kind: 'hurt', t: at + h.at, entity: h.entity, next: h.next, facts, occurredAt }));
    },
    // Our hurt cue and Legacy's Events.setTimeout (onEntityWillBeHitSub), both at the cue's time.
    hurt(cue) { view.onCue(cue); L.setClock(cue.t, cue.t); L.runTimers(); },
    // A skill: P1 ports only its turn (onEntityUseSkill:1473-1476); its SkillActionTable action is P3 (REPORT, declared gap), so the
    // two are compared on facing alone and Legacy's caster gets its pre-skill action back.
    skill(at, facts) {
      const occurredAt = new Date(1e12 + at).toISOString();
      view.onCue({ kind: 'motion', t: at, entity: facts.s, action: 'skill', skill: facts.sk, facts, occurredAt });
      L.setClock(at, at);
      const caster = L.EntityManager.get(facts.s), action = caster.action, animation = { ...caster.animation };
      L.handlers.onEntityUseSkill({ SKID: facts.sk, srcAID: facts.s, targetAID: facts.t, level: 1, result: 1 });
      caster.action = action;
      Object.assign(caster.animation, animation);
      const ours = store.get(facts.s);
      assert.deepEqual([ours.direction, ours.headDir], [caster.direction, caster.headDir], `skill ${facts.sk} facing`);
    },
  };
}
const frames = (w, from, to, step = 50) => { for (let at = from; at <= to; at += step) w.frame(at); };

const WALKS = [
  ['(p1) own straight walk', [10, 10, 14, 10]], ['(p1) own diagonal walk', [10, 10, 13, 13]], ['(p1) own walk 3,1 (diagonal first, then straight)', [10, 10, 13, 11]],
  ['(p1) own walk 1,3', [10, 10, 11, 13]], ['(p1) own walk -3,-1', [10, 10, 7, 9]], ['(p1) own walk -1,-3', [10, 10, 9, 7]],
];
for (const [name, [fx, fy, tx, ty]] of WALKS) test(`${name}: position, facing and walk frames are Legacy's every 50 ms`, () => {
  const w = world();
  w.base(unit(SELF, 'pc', fx, fy));
  w.event({ e: 'mv', at: 1100, id: SELF, fx, fy, tx, ty, t0: 1100 });
  frames(w, 1100, 2000);
  const end = w.log.at(-1).ours;
  assert.deepEqual([end.x, end.y], [tx, ty], 'arrives on the server cell');
  assert.equal(end.action, 0, 'stands again (finishWalk IDLE)');
  assert.ok(w.log.some(row => row.ours.action === 1), 'took the WALK action on the way');
});

test('(p2) a walk more than 16 cells from where the entity stands starts on the server start (EntityWalk.js:345-350)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'mv', at: 1100, id: SELF, fx: 40, fy: 10, tx: 43, ty: 10, t0: 1100 });
  frames(w, 1100, 1700);
  assert.equal(w.log[0].ours.x, 40);
});

test('(p2) a new mv in mid-walk keeps the distance on a route it takes over (EntityWalk.js:357,395-397)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'mv', at: 1100, id: SELF, fx: 10, fy: 10, tx: 15, ty: 10, t0: 1100 });
  frames(w, 1100, 1350);
  w.event({ e: 'mv', at: 1360, id: SELF, fx: 11, fy: 10, tx: 11, ty: 14, t0: 1360, spd: 100 });
  frames(w, 1360, 2200);
  assert.ok(w.log.find(row => row.at === 1410).ours.walk.dist > 1, 'the distance went on');
});

test('(p3) stop: a walking entity stands, one that is not walking keeps its action; both snap to the stop cell (MapEngine/Entity.js:436-453)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 14, 10, { spd: 200 }) });
  w.event({ e: 'mv', at: 1100, id: SELF, fx: 10, fy: 10, tx: 14, ty: 10, t0: 1100 });
  frames(w, 1100, 1300);
  w.event({ e: 'stop', at: 1310, id: SELF, x: 12, y: 10 });
  frames(w, 1310, 1400);
  assert.deepEqual([w.log.at(-1).ours.action, w.log.at(-2).ours.x], [0, 12]);
  const hurts = w.act(1500, { s: 2, t: SELF, sk: 'mob', tk: 'pc', amo: 400, dmg: 3 });
  w.event({ e: 'stop', at: 1510, id: 2, x: 15, y: 10 });
  frames(w, 1510, 1600);
  assert.equal(w.store.get(2).action, 2, 'the attacking mob keeps ATTACK');
  for (const cue of hurts) w.hurt(cue);
});

test('(p4) another PC walking into sight (0x9fd): set() faces 4 and stands first, then walks from the server start (Entity.js:233-239,371-395)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1000, ...unit(5, 'pc', 20, 20, { w: { tx: 23, ty: 20, t0: 800 } }) });
  frames(w, 1000, 1600);
  w.event({ e: 'mv', at: 1700, id: 5, fx: 23, fy: 20, tx: 23, ty: 17, t0: 1700, spd: 300 });
  frames(w, 1700, 2800);
});

for (let dir = 0; dir < 8; dir++) test(`(p5) F-DIR: standing entry dir ${dir} faces [4,3,2,1,0,7,6,5][${dir}] (Entity.js:303)`, () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10, { dir }));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 12, 10, { dir }) });
  w.frame(1000);
  assert.equal(w.store.get(2).direction, [4, 3, 2, 1, 0, 7, 6, 5][dir]);
});

test('(p6) walking entry: a monster fast-forwards at most one cell, a PC its whole elapsed path (EntityWalk.js:449-462 computeWalkStartTick)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 20, 10, { spd: 200, w: { tx: 25, ty: 10, t0: 400 } }) });
  w.event({ e: 'in', at: 1000, ...unit(3, 'pc', 20, 12, { spd: 200, w: { tx: 25, ty: 12, t0: 400 } }) });
  frames(w, 1000, 2400);
  const first = w.log.filter(row => row.at === 1000);
  assert.ok(first.find(row => row.id === 3).ours.x > first.find(row => row.id === 2).ours.x, 'the PC is further along');
});

test('(p7) act: the hero turns to the monster it hits, the monster to the hero, each with its ATTACK and READYFIGHT next (Entity.js:700,848-885)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 14, 7, { spd: 200 }) });
  frames(w, 1000, 1100);
  const hurtsOnMob = w.act(1150, { s: SELF, t: 2, sk: 'pc', tk: 'mob', amo: 500, dmg: 10 });
  frames(w, 1150, 1400);
  for (const cue of hurtsOnMob) w.hurt(cue);
  frames(w, 1650, 2400);
  const hurtsOnHero = w.act(2450, { s: 2, t: SELF, sk: 'mob', tk: 'pc', amo: 400, dmg: 3 });
  frames(w, 2450, 2800);
  for (const cue of hurtsOnHero) w.hurt(cue);
  frames(w, 2850, 3500);
  assert.ok(w.log.some(row => row.id === SELF && row.ours.action === 5), 'the hero swung ATTACK1');
  assert.ok(w.log.some(row => row.id === SELF && row.ours.action === 6), 'the hero was hurt');
});

test('(p7) act on a target out of sight: the attacker swings without turning (Entity.js:695 dstEntity null)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10, { dir: 4 }));
  frames(w, 1000, 1100);
  w.act(1150, { s: SELF, t: 99, sk: 'pc', amo: 500, dmg: 0 }); // dmg 0: Legacy's battle chat line reads dstEntity.display (:950)
  frames(w, 1150, 1800);
  assert.equal(w.log.at(-1).ours.direction, 0);
});

test('(p8) a left-hand hit swings ATTACK3 and turns READYFIGHT at attackMT + delayTime (Entity.js:848-865)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 9, 13, { spd: 200 }) });
  frames(w, 1000, 1100);
  const plan = expandAttackAct({ s: SELF, t: 2, sk: 'pc', tk: 'mob', amo: 500, dmo: 288, dmg: 10, dmg2: 5, div: 1, ty: 0, skl: 0 }, {});
  // Legacy's left hand: next at Renderer.tick + attackMT + delayTime; the cue carries that sum as until (combat-timeline :102-103).
  w.view.onCue({ kind: 'motion', t: 1150, ...plan.motion, facts: { s: SELF, t: 2, sk: 'pc' }, occurredAt: new Date(1e12 + 1150).toISOString() });
  w.L.setClock(1150, 1150);
  w.L.handlers.onEntityAction({ GID: SELF, targetGID: 2, action: 0, damage: 10, leftDamage: 5, attackMT: plan.motion.until - (plan.motion.until - 500), attackedMT: 288, count: 1 });
  frames(w, 1150, 1100 + 50 * 5);
  assert.equal(w.store.get(SELF).action, 11);
});

test('(p9) a skill on oneself does not turn, one on another does (onEntityUseSkill:1473-1476)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10, { dir: 4 }));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 13, 10, { spd: 200 }) });
  frames(w, 1000, 1100);
  w.skill(1150, { s: SELF, t: SELF, sk: 28 });
  frames(w, 1150, 1200);
  assert.equal(w.store.get(SELF).direction, 0);
  w.skill(1250, { s: SELF, t: 2, sk: 5 });
  frames(w, 1250, 1300);
  assert.notEqual(w.store.get(SELF).direction, 0);
});

test('(p10) a hurt in mid-walk leaves WALK, which ends the route (EntityAction.js:116-128 resetRoute); a later mv walks again', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 16, 10, { spd: 200 }) });
  w.event({ e: 'mv', at: 1100, id: SELF, fx: 10, fy: 10, tx: 14, ty: 10, t0: 1100 });
  frames(w, 1100, 1200);
  const hurts = w.act(1210, { s: 2, t: SELF, sk: 'mob', tk: 'pc', amo: 100, dmg: 3 });
  for (const cue of hurts) { frames(w, 1250, cue.t - 1); w.hurt(cue); }
  frames(w, 1350, 1700);
  assert.equal(w.store.get(SELF).walk.total, 0);
  w.event({ e: 'mv', at: 1750, id: SELF, fx: 11, fy: 10, tx: 14, ty: 10, t0: 1750 });
  frames(w, 1750, 2400);
});

test('(p11) a standing PC body shows its head turn (doridori, EntityRender.js:949-958); calcAnimation is Legacy\'s for every action', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10, { dir: 4 }));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 11, 13, { spd: 200 }) });
  frames(w, 1000, 1100);
  w.act(1150, { s: SELF, t: 2, sk: 'pc', tk: 'mob', amo: 500, dmg: 0 });
  frames(w, 1150, 2400);
  const self = w.store.get(SELF), theirs = w.L.EntityManager.get(SELF);
  assert.equal(self.headDir, 2, 'lookTo turned the head (Entity.js:661-663)');
  // Standing again (each through its own setAction), head left / right / straight: the body frame is Legacy calcAnimation's.
  for (const headDir of [2, 1, 0]) {
    for (const entity of [self, theirs]) { entity.setAction({ action: entity.ACTION.IDLE, frame: 0, repeat: true, play: true }); entity.headDir = headDir; }
    w.L.setClock(2450, 2450);
    const legacy = w.L.calcAnimation(theirs, w.L.act(3, 100), 'body', w.L.now() - theirs.animation.tick);
    assert.equal(self.odinFrame(3, 100, 'body', 2450), legacy, `head ${headDir}`);
    assert.equal(legacy, headDir, 'Legacy shows the head turn on the body');
  }
});

test('(p12) walk frames follow walk.dist (EntityRender.js:986-1015): the phase only moves with the ground covered', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10, { spd: 300 }));
  w.event({ e: 'mv', at: 1100, id: SELF, fx: 10, fy: 10, tx: 13, ty: 10, t0: 1100 });
  frames(w, 1100, 2100, 25);
  const walking = w.log.filter(row => row.ours.action === 1);
  assert.ok(new Set(walking.map(row => row.ours.frame)).size > 3, 'several walk frames');
});

// 中控補充 C: a path rAthena walks around a wall that Legacy 00018f7's search does not find (review #617: prt_fild08 (74 358)->(86 369)).
const fileFetch = url => Promise.resolve(new Response(readFileSync(new URL(`../public/ro/data/odin-map-cells/${url.split('/').pop()}`, import.meta.url))));
test('(c1) a server path Legacy search misses: Legacy stands still, the eye walks the server\'s route on Legacy\'s straight line (declared deviation)', async () => {
  const cells = createOdinMapCells({ fetch: fileFetch });
  cells.focus('prt_fild08', 74, 358);
  await cells.settled();
  const gat = cells.gat();
  assert.equal(gat.complete, true, 'real cells loaded');
  const store = createEntityStore({ cells });
  store.base({ map: 'prt_fild08', ts: 1000, self: unit(SELF, 'pc', 74, 358) });
  const before = store.paths().straightWalks;
  store.apply({ e: 'mv', at: 1100, id: SELF, fx: 74, fy: 358, tx: 86, ty: 369, t0: 1100 });
  assert.equal(store.paths().straightWalks, before + 1, 'Legacy search found nothing, the straight line stood in');
  const self = store.get(SELF);
  assert.equal(self.action, self.ACTION.WALK);
  let last = null;
  for (let at = 1100; at <= 5000; at += 100) last = store.values(at).find(entity => entity.id === SELF);
  assert.deepEqual([last.x, last.y], [86, 369], 'arrives where the server walked to');
  // Legacy on the same window: its search returns 0, so walkTo leaves the entity where it was (the reason for the deviation).
  const L = createLegacyWorld({ gat: { width: gat.width, height: gat.height, cells: gat.cells, types: gat.types } });
  const out = new Int16Array(70);
  assert.equal(L.PathFinding.search(74 - gat.originX, 358 - gat.originY, 86 - gat.originX, 369 - gat.originY, 0, out), 0);
  cells.close();
});

test('(c1) a path Legacy search does find is Legacy\'s, never the straight line', async () => {
  const cells = createOdinMapCells({ fetch: fileFetch });
  cells.focus('prt_fild08', 125, 80);
  await cells.settled();
  const store = createEntityStore({ cells });
  store.base({ map: 'prt_fild08', ts: 1000, self: unit(SELF, 'pc', 125, 80) });
  const before = store.paths().straightWalks;
  store.apply({ e: 'mv', at: 1100, id: SELF, fx: 125, fy: 80, tx: 119, ty: 81, t0: 1100 });
  assert.equal(store.paths().straightWalks, before, 'the straight line did not stand in');
  const self = store.get(SELF);
  const gat = cells.gat(), L = createLegacyWorld({ gat }), out = new Int16Array(70);
  const n = L.PathFinding.search(125 - gat.originX, 80 - gat.originY, 119 - gat.originX, 81 - gat.originY, 0, out);
  assert.ok(n > 0);
  const legacyPath = [...out.slice(0, n * 2)].map((v, i) => v + (i % 2 ? gat.originY : gat.originX));
  assert.deepEqual([...self.walk.path.slice(0, n * 2)], legacyPath, 'the route is Legacy search\'s, in map cells');
  cells.close();
});
