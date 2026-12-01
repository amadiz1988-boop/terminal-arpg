// G8L-211 P1: the two worlds of scripts/test-g211-odin-entity-port.mjs (and its R2 file, -r2.mjs): ours through the page's public entries,
// Legacy 00018f7's real handlers (scripts/lib/rbl-entity-legacy.mjs) on the same events, every entity compared every frame.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLegacyWorld } from './rbl-entity-legacy.mjs';
import { createEntityStore } from '../../ops/ro-stack/dashboard/odin-entities.js';
import { createOdinSightView } from '../../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs';
import { expandAttackAct } from '../../ops/ro-stack/dashboard/combat-timeline.mjs';

export const SELF = 1;
export const unit = (id, kd, x, y, extra = {}) => ({ id, kd, cls: kd === 'pc' ? 0 : 1002, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 1, src: 'sight', ...extra });
const PC = 0, MOB = 5;

// The packets Legacy would have received for these sight events (PacketStructure.js:12749-12877 field order).
export function legacyApply(L, event, selfId) {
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
  else if (event.e === 'slide') L.handlers.onEntityJump({ AID: event.id, xPos: event.x, yPos: event.y });
}
export const ACT_VIEW = [8, 75]; // a walk-like action of 8 frames at 75 ms (showcase novice walk)
export function snapshot(entity, now, calc) {
  const a = entity.animation, w = entity.walk;
  return { x: +entity.position[0].toFixed(4), y: +entity.position[1].toFixed(4), direction: entity.direction, headDir: entity.headDir, action: entity.action,
    anim: { tick: a.tick, frame: a.frame, play: a.play, repeat: a.repeat, delay: a.delay, speed: a.speed, save: a.save ? a.save.action : false,
      next: a.next ? a.next.action : false },
    walk: { dist: +w.dist.toFixed(4), index: w.index, total: w.total, speed: w.speed }, frame: calc(entity) };
}

// One world of each, the same script. steps: [at, event | {cue} | null (a frame)]. Every frame compares every entity.
export function world({ cells = null, gat = null, act = ACT_VIEW } = {}) {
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
export const frames = (w, from, to, step = 50) => { for (let at = from; at <= to; at += step) w.frame(at); };
// A map-cells loader that reads the committed cells (public/ro/data/odin-map-cells) instead of fetching them.
export const fileFetch = url => Promise.resolve(new Response(readFileSync(new URL(`../../public/ro/data/odin-map-cells/${url.split('/').pop()}`, import.meta.url))));
