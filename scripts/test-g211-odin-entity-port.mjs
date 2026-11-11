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
import { EntityManager, PathFinding, Session, withStore } from '../ops/ro-stack/dashboard/odin-rbl-adapter.mjs';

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
function world({ cells = null, gat = null, act = ACT_VIEW } = {}) {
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
      const a = snapshot(ours.identity, at, e => e.odinFrame(...act, 'body', at));
      const b = snapshot(theirs, at, e => L.calcAnimation(e, L.act(...act), 'body', L.now() - e.animation.tick));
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
    // A skill cue is ZC_NOTIFY_SKILL, Legacy onEntityUseSkillToAttack:1547-1741; its SkillActionTable action is P3 (REPORT, declared gap),
    // so the two are compared on facing alone and Legacy's caster gets its pre-skill action back.
    skill(at, facts) {
      const occurredAt = new Date(1e12 + at).toISOString();
      view.onCue({ kind: 'motion', t: at, entity: facts.s, action: 'skill', skill: facts.sk, facts, occurredAt });
      L.setClock(at, at);
      const caster = L.EntityManager.get(facts.s), action = caster.action, animation = { ...caster.animation };
      L.handlers.onEntityUseSkillToAttack({ SKID: facts.sk, AID: facts.s, targetID: facts.t, level: 1, attackMT: 0, attackedMT: 0, damage: 0, count: 1, action: 6 });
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

test('(p4) an entry speed is written as sent, even 0 (Entity.js:338-341); a later mv without a speed keeps it', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1000, ...unit(5, 'pc', 20, 20, { spd: 0 }) });
  frames(w, 1000, 1100);
  w.event({ e: 'mv', at: 1150, id: 5, fx: 20, fy: 20, tx: 22, ty: 20, t0: 1150 });
  frames(w, 1150, 1600);
  assert.equal(w.store.get(5).walk.speed, 0);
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

test('(p7) an attackMT longer than the swing: the last frame holds until attackMT, then READYFIGHT (Entity.js:868-881, EntityRender.js:1044-1049)', () => {
  // A 3-frame swing at the cue's speed (144 ms: 432 ms) under attackMT 864 (amo 1500 capped, combat-timeline MAX_ATTACKMT).
  const w = world({ act: [3, 75] });
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 13, 10, { spd: 200 }) });
  frames(w, 1000, 1100);
  w.act(1150, { s: SELF, t: 2, sk: 'pc', tk: 'mob', amo: 1500, dmg: 0 });
  frames(w, 1150, 3000);
  const self = w.log.filter(row => row.id === SELF);
  const ready = self.find(row => row.ours.action === 4);
  assert.ok(ready.at >= 1150 + 864, `READYFIGHT at ${ready.at}, not at the body end`);
  assert.equal(self.find(row => row.at === 1150 + 600).ours.action, 5, 'the last frame holds past the body end');
});

test('(p11) a frame asked at any page time is Legacy calcAnimation at that time, frame steps or not', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 13, 10, { spd: 200 }) });
  frames(w, 1000, 1100);
  w.act(1150, { s: SELF, t: 2, sk: 'pc', tk: 'mob', amo: 1500, dmg: 0 });
  w.frame(1150);
  const ours = w.store.get(SELF), theirs = w.L.EntityManager.get(SELF);
  for (const t of [1160, 1240, 1390, 1600]) {
    w.L.setClock(t, t);
    assert.equal(ours.odinFrame(8, 75, 'body', t), w.L.calcAnimation(theirs, w.L.act(8, 75), 'body', w.L.now() - theirs.animation.tick), `at ${t}`);
  }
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

test('(p9) a skill cue turns no one, on oneself or on another (onEntityUseSkillToAttack:1547-1741)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10, { dir: 4 }));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 13, 10, { spd: 200 }) });
  frames(w, 1000, 1100);
  w.skill(1150, { s: SELF, t: SELF, sk: 28 });
  frames(w, 1150, 1200);
  assert.equal(w.store.get(SELF).direction, 0);
  w.skill(1250, { s: SELF, t: 2, sk: 5 });
  frames(w, 1250, 1300);
  assert.equal(w.store.get(SELF).direction, 0);
  // An attack at the same target does turn (onEntityAction:695,700), so the mob sits where a turn would show.
  w.act(1350, { s: SELF, t: 2, sk: 'pc', tk: 'mob', amo: 300, dmg: 0 });
  frames(w, 1350, 1400);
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
  // Outside the store's calls nothing is left bound: no entity registry (a closed eye holds no entity), and no server walk, so a search
  // anyone else makes is Legacy's alone (the straight line is only ever the server start's).
  assert.equal(EntityManager.get(SELF), null);
  assert.equal(Session.Entity, null);
  assert.equal(withStore(new Map(), null, () => cells.gat(), () => PathFinding.search(74, 358, 86, 369, 0, new Int16Array(70))), 0);
  cells.close();
});

test('(c1) standing off the server start on a path Legacy misses: walkTo second try from the start takes the straight line and snaps there (EntityWalk.js:384-392)', async () => {
  const cells = createOdinMapCells({ fetch: fileFetch });
  cells.focus('prt_fild08', 74, 358);
  await cells.settled();
  const gat = cells.gat(), L = createLegacyWorld({ gat }), out = new Int16Array(70);
  const walkable = (x, y) => (gat.cells[(x - gat.originX) + (y - gat.originY) * gat.width] & gat.types.WALKABLE) !== 0;
  const misses = (x, y) => L.PathFinding.search(x - gat.originX, y - gat.originY, 86 - gat.originX, 369 - gat.originY, 0, out) === 0;
  // Same x as the start, another y: a check of x alone, or none, would take the straight line from here instead.
  const from = [357, 359, 356, 360, 355, 361].map(y => [74, y]).find(([x, y]) => walkable(x, y) && misses(x, y));
  assert.ok(from, 'a walkable cell beside the start whose path Legacy also misses');
  const store = createEntityStore({ cells });
  store.base({ map: 'prt_fild08', ts: 1000, self: unit(SELF, 'pc', ...from) });
  store.apply({ e: 'mv', at: 1100, id: SELF, fx: 74, fy: 358, tx: 86, ty: 369, t0: 1100 });
  const self = store.get(SELF);
  assert.deepEqual([...self.walk.path.slice(0, 2)], [74, 358], 'the route starts at the server start');
  assert.deepEqual([self.position[0], self.position[1]], [74, 358], 'usedFallback snaps to the server start');
  cells.close();
});

test('(p13) a mv beyond Legacy MAX_WALKPATH: what Legacy does, frame by frame (the straight line is capped the same)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  const before = w.store.paths().straightWalks;
  w.event({ e: 'mv', at: 1100, id: SELF, fx: 10, fy: 10, tx: 60, ty: 10, t0: 1100 });
  frames(w, 1100, 3000, 100);
  assert.equal(w.store.paths().straightWalks, before);
  assert.deepEqual([w.log.at(-1).ours.x, w.log.at(-1).ours.action], [10, 0], 'Legacy stands: no path, no line');
});

test('(p13) mid-walk, a mv with no path keeps Legacy\'s WALK on an empty route (EntityWalk.js:359 resetRoute, :478 WALK only on a path): walking is its action', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'mv', at: 1100, id: SELF, fx: 10, fy: 10, tx: 14, ty: 10, t0: 1100 });
  frames(w, 1100, 1300);
  w.event({ e: 'mv', at: 1350, id: SELF, fx: 11, fy: 10, tx: 60, ty: 10, t0: 1350 });
  let stuck = 0;
  for (let at = 1350; at <= 2000; at += 50) {
    const ours = w.frame(at).find(v => v.id === SELF), theirs = w.L.EntityManager.get(SELF);
    assert.equal(ours.walking, theirs.action === theirs.ACTION.WALK, `walking at ${at}`);
    if (theirs.action === theirs.ACTION.WALK && theirs.walk.total === 0) stuck++;
  }
  assert.ok(stuck > 0, 'Legacy is in WALK with no route');
});

test('(p14) an in, walking or standing, hands Legacy its speed as it is, 0 too (set() speed, excerpts.js:44; only an mv speed is filtered, N5-a)', () => {
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10));
  w.event({ e: 'in', at: 1100, ...unit(2, 'mob', 20, 10, { spd: 0, w: { tx: 24, ty: 10, t0: 1100 } }) });
  w.event({ e: 'in', at: 1100, ...unit(3, 'mob', 30, 10, { spd: 0 }) });
  frames(w, 1100, 1300);
  assert.deepEqual([w.store.get(2).walk.speed, w.store.get(3).walk.speed], [0, 0]);
});

test('(p15) the store\'s own record of an in: a new kind on an id is a new body, its look is its own copy, walkFrom is a walking in\'s at', () => {
  const store = createEntityStore();
  store.base({ map: 'prontera', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1100, ...unit(5, 'mob', 12, 10) });
  const mob = store.get(5);
  store.apply({ e: 'in', at: 1200, ...unit(5, 'pc', 12, 10, { cls: 1002 }) });
  assert.notEqual(store.get(5), mob, 'kind alone changed: a new body');
  const look = Array.from({ length: 12 }, (_, i) => i);
  store.apply({ e: 'in', at: 1300, ...unit(6, 'pc', 14, 10, { look }) });
  look[0] = 99;
  assert.equal(store.get(6).look[0], 0, 'the in\'s array is not kept');
  store.apply({ e: 'in', at: 1400, ...unit(6, 'pc', 14, 10) });
  assert.deepEqual(store.get(6).look, Array.from({ length: 12 }, (_, i) => i), 'an in without a look keeps the one it had');
  store.apply({ e: 'in', at: 1500, ...unit(7, 'mob', 16, 10, { w: { tx: 18, ty: 10, t0: 1500 } }) });
  assert.deepEqual([store.get(7).walkFrom, store.get(6).walkFrom], [1500, null]);
});

test('(p16) setTime with a clock that is not a number keeps the offset it had: the walk is where it would be without the call', () => {
  const run = extra => {
    const store = createEntityStore();
    store.base({ map: 'prontera', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
    store.setTime(1500, 1000);
    if (extra) { store.setTime(NaN, 1000); store.setTime(1500, Infinity); }
    store.apply({ e: 'mv', at: 1100, id: SELF, fx: 10, fy: 10, tx: 14, ty: 10, t0: 1100 });
    return [1200, 1400, 1600].map(at => store.values(at).find(v => v.id === SELF).x);
  };
  const plain = run(false);
  assert.ok(plain.every(Number.isFinite) && plain[2] > 10);
  assert.deepEqual(run(true), plain);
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

// Until P3 vendors DB/Skills/SkillAction.js, an entity its look armed (A0: combat-act-profile's rows) plays Legacy's default skill action
// through Legacy setAction: makeGenericSkillAction (SkillAction.js:39-57, 00018f7) chosen as MapEngine/Entity.js:1600-1612 does
// (DEFAULT SKILL, DEFAULT_MONK IDLE, DEFAULT_DORAM ATTACK2), IDLE after max(attackMT, 400); the 9999 cap is the old A0's (N15).
function skillWorld(swing) {
  const store = createEntityStore();
  const view = createOdinSightView({ monsterOf: () => null, imageOf: () => null, makeCanvas: () => ({ getContext: () => null }) });
  const ctx = { save() {}, restore() {}, drawImage() {}, globalAlpha: 1, imageSmoothingEnabled: false };
  store.base({ map: 'prontera', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'mob', 13, 10, { spd: 200 }) });
  // The hero's body is drawn every frame (A0 draw -> calcAnimation, a 3-frame action at 100 ms): Legacy takes `next` at the body's last frame
  // (EntityRender.js:1044-1049), then the saved action when its delay has passed (EntityRender.js:350-352, the store's frame).
  const draw = at => {
    view.draw(ctx, at, { entities: store.values(at), selfId: SELF, at }, { pxPerCell: 35, feet: 0, paintHero() {}, heroShadow: false });
    store.get(SELF).odinFrame(3, 100, 'body', at);
  };
  draw(1000);
  if (swing) store.get(SELF).armSwing(swing);
  const skill = (at, t, amo) => view.onCue({ kind: 'motion', t: at, entity: SELF, action: 'skill', skill: 5, facts: { s: SELF, t, amo }, occurredAt: new Date(1e12 + at).toISOString() });
  return { store, draw, skill, self: () => store.get(SELF) };
}
for (const [name, swing, action] of [['SKILL 12', { attack: 0, slice: null, skill: 12 }, 12], ['Monk IDLE 0', { attack: 0, slice: null, skill: 0 }, 0],
  ['Doram ATTACK2 10', { attack: 1, slice: null, skill: 10 }, 10]]) {
  test(`(p9) an armed skill plays ${name}, then IDLE after max(attackMT, 400) (SkillAction.js:39-57)`, () => {
    for (const [amo, hold] of [[50, 400], [700, 700], [20000, 9999]]) {
      const w = skillWorld(swing);
      w.draw(1100);
      w.skill(1120, 2, amo); // the cue's own time, not the last frame's
      assert.equal(w.self().action, action, `amo ${amo}`);
      for (let at = 1150; at < 1120 + hold; at += 50) w.draw(at);
      w.draw(1120 + hold - 1);
      assert.equal(w.self().action, action, `still at ${hold - 1}`);
      w.draw(1120 + hold + 1);
      assert.equal(w.self().action, 0, `IDLE after ${hold}`);
    }
  });
}
test('(p9) a skill does not change the action of an entity nobody armed (P3), nor of a dead or sitting one (MapEngine/Entity.js:1597)', () => {
  const w = skillWorld(null);
  w.store.apply({ e: 'mv', at: 1050, id: SELF, fx: 10, fy: 10, tx: 10, ty: 16, t0: 1050 });
  w.draw(1100);
  w.skill(1100, 2, 500);
  assert.equal(w.self().action, 1, 'still walking');
  for (const state of ['DIE', 'SIT']) {
    const armed = skillWorld({ attack: 0, slice: null, skill: 12 });
    armed.self().setAction({ action: armed.self().ACTION[state], frame: 0, repeat: false, play: true });
    armed.skill(1100, 2, 500);
    assert.equal(armed.self().action, armed.self().ACTION[state], state);
  }
});

test('(c1) walking into sight on a path Legacy search misses: the entry walks the server\'s straight route too', async () => {
  const cells = createOdinMapCells({ fetch: fileFetch });
  cells.focus('prt_fild08', 74, 358);
  await cells.settled();
  const store = createEntityStore({ cells });
  store.base({ map: 'prt_fild08', ts: 1000, self: unit(SELF, 'pc', 70, 355) });
  const before = store.paths().straightWalks;
  store.apply({ e: 'in', at: 1000, ...unit(9, 'pc', 74, 358, { w: { tx: 86, ty: 369, t0: 1000 } }) });
  assert.equal(store.paths().straightWalks, before + 1);
  let last = null;
  for (let at = 1000; at <= 5000; at += 100) last = store.values(at).find(entity => entity.id === 9);
  assert.deepEqual([last.x, last.y], [86, 369]);
  cells.close();
});

// odin-combat-view: the hero's sight entity goes to A0 first; when A0 does not paint, the showcase draws that entity with the showcase
// sheet of its Legacy action (walk / sit / attack, anything else stands).
async function combatView({ hero = null, heroOptions, loadHero } = {}) {
  const { createOdinCombatView } = await import('../ops/ro-stack/dashboard/odin-combat-view.mjs');
  const store = createEntityStore();
  store.base({ map: 'prontera', ts: 1000, self: unit(SELF, 'pc', 10, 10) });
  const drawn = [];
  const cv = createOdinCombatView({ timeline: { subscribe: () => () => {}, offset: () => 0 }, identity: () => ({ charId: 7, heroId: SELF, session: 's' }),
    now: () => 1000, loadMonsters: async () => ({ monsters: {} }), loadImage: async () => null, hero, heroOptions, loadHero,
    sight: t => ({ entities: store.values(t), selfId: SELF, at: t }), makeCanvas: () => ({ getContext: () => null }) });
  const ctx = { save() {}, restore() {}, drawImage() {}, globalAlpha: 1, imageSmoothingEnabled: false };
  const draw = t => cv.draw(ctx, t, (c, at, pose) => drawn.push({ ...pose }), { pxPerCell: 35, feet: 80 });
  return { cv, store, drawn, draw, self: () => store.get(SELF) };
}
test('(v) no A0 picture: the showcase draws the hero entity with its Legacy action\'s sheet', async () => {
  const v = await combatView();
  v.cv.setActive(true);
  const self = v.self();
  for (const [action, sheet] of [['IDLE', 'stand'], ['WALK', 'walk'], ['SIT', 'sit'], ['ATTACK1', 'attack'], ['ATTACK2', 'attack'], ['ATTACK3', 'attack'],
    ['READYFIGHT', 'stand'], ['HURT', 'stand'], ['DIE', 'stand']]) {
    self.action = self.ACTION[action];
    v.drawn.length = 0;
    v.draw(1100);
    assert.equal(v.drawn.length, 1, action);
    assert.equal(v.drawn[0].action, sheet, action);
    assert.equal(v.drawn[0].entity, self);
    assert.equal(v.drawn[0].y, 80);
  }
});
test('(v) an A0 that painted suppresses the showcase; one that did not leaves it; A0 is imported once however often the eye opens', async () => {
  let painted = true, loads = 0;
  const a0 = { draw: (ctx, t, position, entity) => (entity === v.self() ? painted : false), ready: () => true, refresh: async () => true, reset() {}, destroy() {} };
  const v = await combatView({ heroOptions: {}, loadHero: async () => { loads++; return { createOdinA0Hero: () => a0 }; } });
  v.cv.setActive(true);
  await new Promise(resolve => setTimeout(resolve, 0));
  v.draw(1100);
  assert.equal(v.drawn.length, 0, 'A0 painted the hero');
  painted = false;
  v.draw(1150);
  assert.equal(v.drawn.length, 1, 'the showcase stands in');
  v.cv.setActive(false); v.cv.setActive(true); v.cv.setActive(false); v.cv.setActive(true);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(loads, 1);
});

// odin-a0-combat: A0 draws what the hero's entity is (EntityRender.js:796-800): ACT action * 8 + direction at calcAnimation's frame for that
// action's cadence; an action the prepared sheet does not have is drawn as IDLE (:365). Its look arms the entity's DB answers.
async function a0World(profile) {
  const { createOdinA0Hero } = await import('../ops/ro-stack/dashboard/odin-a0-combat.mjs');
  const cadence = {};
  for (const action of [0, 1, 4, 5, 6, 10, 11, 12]) for (let dir = 0; dir < 8; dir++) cadence[action * 8 + dir] = { count: 3 + dir + action, intervalMs: 50 + action };
  const actorCalls = [];
  const snapshot = { loader: {}, cadence, profile, dispose() {} };
  const hero = createOdinA0Hero({ lookOf: () => Array(12).fill(0), prepare: async () => snapshot,
    createActor: () => ({ prepare: async () => {}, draw: args => { actorCalls.push(args); return true; }, destroy() {} }) });
  await hero.refresh();
  const store = createEntityStore();
  store.base({ map: 'prontera', ts: 1000, self: unit(SELF, 'pc', 10, 10, { dir: 2 }) });
  store.apply({ e: 'in', at: 1000, ...unit(2, 'mob', 13, 12, { spd: 200 }) });
  return { hero, store, actorCalls, cadence, self: () => store.get(SELF) };
}
const SWORD = { motions: { attack: { action: 10 * 8 + 4 }, skill: { action: 12 * 8 + 4 } } };
test('(a0) no entity: A0 draws nothing (the showcase stands in); with one it draws action*8+direction at the entity\'s calcAnimation frame', async () => {
  const w = await a0World(SWORD);
  assert.equal(w.hero.draw({}, 1000, { x: 1, y: 2 }, null), false);
  assert.equal(w.actorCalls.length, 0);
  const self = w.self();
  for (const [action, at] of [[0, 1000], [1, 1100], [4, 1200]]) {
    self.setAction({ action, frame: 0, repeat: true, play: true });
    w.actorCalls.length = 0;
    assert.equal(w.hero.draw({}, at, { x: 1, y: 2 }, self), true);
    const c = w.cadence[action * 8 + self.direction];
    assert.deepEqual(w.actorCalls[0], { scale: 0.5, action: action * 8, dir: self.direction, frame: self.odinFrame(c.count, c.intervalMs, 'body', at), x: 1, y: 2 });
  }
  self.setAction({ action: self.ACTION.SIT, frame: 0, repeat: true, play: true });
  w.actorCalls.length = 0;
  w.hero.draw({}, 1300, { x: 0, y: 0 }, self);
  const idle = w.cadence[self.direction];
  assert.deepEqual([w.actorCalls[0].action, w.actorCalls[0].frame], [0, self.odinFrame(idle.count, idle.intervalMs, 'body', 1300)], 'SIT is not in the sheet: drawn as IDLE');
});
test('(a0) the look arms Legacy DB: a sword swings ATTACK2, a sliced fist plays its slice; no profile, or one without both swings, stays Legacy\'s ATTACK1', async () => {
  for (const [profile, action, slice] of [[SWORD, 10, null], [{ motions: { attack: { action: 11 * 8 + 4 }, skill: { action: 0 * 8 + 4 } } }, 11, null],
    [{ motions: { attack: { action: 5 * 8 + 4, frame: 2, length: 3 }, skill: { action: 12 * 8 + 4 } } }, 5, { frame: 2, length: 3 }], [null, 5, null],
    [{ motions: { skill: { action: 12 * 8 + 4 } } }, 5, null], [{ motions: { attack: { action: 10 * 8 + 4 } } }, 5, null]]) {
    const w = await a0World(profile);
    const self = w.self();
    w.hero.draw({}, 1000, { x: 0, y: 0 }, self);
    const armed = self.weapon;
    w.hero.draw({}, 1010, { x: 0, y: 0 }, self);
    assert.equal(self.weapon, armed, 'armed once per prepared look');
    self.odinAttack(w.store.get(2), { t: 1100, hand: 'right', until: 500, speed: 0 });
    assert.equal(self.action, action);
    assert.deepEqual(self.animation.length ? { frame: self.animation.frame, length: self.animation.length } : null, slice);
    if (profile?.motions.attack && profile.motions.skill) assert.equal(armed.skill, Math.floor(profile.motions.skill.action / 8));
    else assert.equal(armed, Object.getPrototypeOf(self).weapon, 'never armed: the Legacy field as set() left it');
  }
});

// R1 item 3 (D31 b): the hero's facing is decided by its own sight entity alone, at the eye's public draw (odin-combat-view draw): A0 is
// handed that entity and draws its direction; with no A0 the showcase pose carries it. Expected: Legacy's hero direction at the same time.
test('(face) the eye draws the hero facing its walk, then the monster it hits: A0 and the showcase show Legacy\'s hero direction every frame', async () => {
  const { createOdinCombatView } = await import('../ops/ro-stack/dashboard/odin-combat-view.mjs');
  const w = world();
  w.base(unit(SELF, 'pc', 10, 10, { dir: 0 }));
  w.event({ e: 'in', at: 1000, ...unit(2, 'mob', 14, 13, { spd: 200 }) });
  const cadence = {};
  // The world's own oracle draws ACT_VIEW: A0's cadence is the same act, so calcAnimation sees one act on both sides.
  for (let action = 0; action < 13; action++) for (let dir = 0; dir < 8; dir++) cadence[action * 8 + dir] = { count: ACT_VIEW[0], intervalMs: ACT_VIEW[1] };
  const actorDirs = [], poses = [];
  const heroOptions = { lookOf: () => Array(12).fill(0), prepare: async () => ({ loader: {}, cadence, profile: null, dispose() {} }),
    createActor: () => ({ prepare: async () => {}, draw: args => { actorDirs.push(args.dir); return true; }, destroy() {} }) };
  const view = options => createOdinCombatView({ timeline: { subscribe: () => () => {}, offset: () => 0 },
    identity: () => ({ charId: 7, heroId: SELF, session: 's' }), now: () => 1000, loadMonsters: async () => ({ monsters: {} }),
    loadImage: async () => null, makeCanvas: () => ({ getContext: () => null }), sight: t => ({ entities: w.store.values(t), selfId: SELF, at: t }), ...options });
  const a0 = view({ heroOptions, loadHero: () => import('../ops/ro-stack/dashboard/odin-a0-combat.mjs') }), showcase = view({});
  a0.setActive(true); showcase.setActive(true);
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
  const ctx = { save() {}, restore() {}, drawImage() {}, globalAlpha: 1, imageSmoothingEnabled: false };
  const seen = new Map();
  function drawFrames(from, to) {
    for (let at = from; at <= to; at += 50) {
      w.frame(at);
      const legacy = w.L.EntityManager.get(SELF).direction;
      actorDirs.length = 0; poses.length = 0;
      a0.draw(ctx, at, () => {}, { pxPerCell: 35, feet: 80 });
      showcase.draw(ctx, at, (c, t, pose) => poses.push(pose), { pxPerCell: 35, feet: 80 });
      assert.deepEqual(actorDirs, [legacy], `A0 draws Legacy's hero direction at ${at}`);
      assert.equal(poses.length, 1, `the showcase draws once at ${at}`);
      assert.equal(poses[0].entity.direction, legacy, `the showcase pose faces as Legacy's hero at ${at}`);
      seen.set(at, legacy);
    }
  }
  const stood = w.L.EntityManager.get(SELF).direction;
  w.event({ e: 'mv', at: 1100, id: SELF, fx: 10, fy: 10, tx: 6, ty: 10, t0: 1100 });
  drawFrames(1100, 2200);
  const hurts = w.act(2250, { s: SELF, t: 2, sk: 'pc', tk: 'mob', amo: 500, dmg: 10 });
  drawFrames(2250, 2400);
  for (const cue of hurts) w.hurt(cue);
  drawFrames(2450, 2800);
  // Each phase turned the hero (Legacy's own numbers, read back above): the walk off its standing facing, the attack off the walk's.
  assert.notEqual(seen.get(1300), stood, 'the walk turned the hero');
  assert.notEqual(seen.get(2800), seen.get(2200), 'the attack turned the hero again, toward the monster');
  a0.setActive(false); showcase.setActive(false);
});
