// G8L-211 P1 mutation table (lessons M36, M70): every judgment in the functions this port added or changed, as a deleted line and as a changed
// condition, run against the public-entry tests. A mutant is killed only by an assertion failure (not a tool error, a syntax error or a timeout).
// The vendor bodies are not mutated here: they are upstream's, held verbatim by test-g211-odin-entity-vendor.mjs and compared with the
// original by test-g211-odin-entity-port.mjs.
//   node --test scripts/test-g211-odin-entity-port-mutations.mjs            (MUT_ONLY=<regex> for a subset; ≤ 2 at a time)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { describe, test } from 'node:test';

const ROOT = new URL('..', import.meta.url);
const HOOK = new URL('./fixtures/odin-p1-mutation-hook.mjs', import.meta.url).href;
const SUITES = {
  P: 'scripts/test-g211-odin-entity-port.mjs', F: 'scripts/test-g211-odin-entity-port-perf.mjs', C: 'scripts/test-g211-odin-state-cues-legacy.mjs',
  H: 'tests/ops/odin-eye-hero-entity.test.ts', S: 'scripts/test-g211-sight-entities.mjs', V: 'scripts/test-odin-sight-view.mjs',
  D: 'scripts/test-g211-odin-state-draw-life.mjs', W: 'scripts/test-g211-odin-state-draw.mjs', I: 'scripts/test-odin-sight-view-interaction.mjs',
};
const A = 'odin-rbl-adapter.mjs', E = 'odin-entities.js', V = 'odin-sight-view.mjs', CV = 'odin-combat-view.mjs', A0 = 'odin-a0-combat.mjs',
  EYE = 'odin-eye.js', L = 'odin-sight-link.mjs', R = 'rift-viewer/rift-core.js';
// [id, file, from, to, suites]
export const MUTANTS = [
  // odin-rbl-adapter.mjs
  ['adapter.setClock.server', A, '  clock.server = serverAt;\n', '', 'PF'],
  ['adapter.setClock.local', A, 'export function setClock(localT, serverAt) {\n  clock.local = epochOf(localT);', 'export function setClock(localT, serverAt) {', 'PF'],
  ['adapter.setLocalClock', A, 'export function setLocalClock(localT) { clock.local = epochOf(localT); }', 'export function setLocalClock(localT) { }', 'PF'],
  ['adapter.Date.now', A, 'static now() { return clock.local; }', 'static now() { return globalThis.Date.now(); }', 'PF'],
  ['adapter.EntityManager.get', A, 'get: id => registry?.get(id) ?? null,', 'get: id => null,', 'PF'],
  ['adapter.EntityManager.add', A, 'add(entity) { registry?.set(entity.GID, entity); },', 'add(entity) { },', 'PF'],
  ['adapter.withStore.restore', A, '  try { return fn(arg); } finally { registry = was; Session.Entity = wasSelf; cells = wasCells; }', '  return fn(arg);', 'PF'],
  ['adapter.withStore.arg', A, '  try { return fn(arg); } finally { registry = was;', '  try { return fn(); } finally { registry = was;', 'PF'],
  ['adapter.withStore.bind', A, '  registry = map; Session.Entity = self; cells = source;', '  registry = map; cells = source;', 'PF'],
  ['adapter.currentGat.loader', A, '  if (gat) return gat;\n', '', 'PF'],
  ['adapter.currentGat.loader-cond', A, '  if (gat) return gat;\n', '  if (!gat) return gat;\n', 'PF'],
  ['adapter.withServerStart.set', A, '  straight = true; straightX = fx; straightY = fy;\n', '', 'PF'],
  ['adapter.withServerStart.set-x', A, '  straight = true; straightX = fx; straightY = fy;', '  straight = true; straightY = fy;', 'PF'],
  ['adapter.withServerStart.restore', A, '  try { return fn(arg); } finally { straight = was; straightX = wasX; straightY = wasY; }', '  return fn(arg);', 'PF'],
  ['adapter.withServerStart.arg', A, '  try { return fn(arg); } finally { straight = was;', '  try { return fn(); } finally { straight = was;', 'PF'],
  ['adapter.search.window-in', A, 'LegacyPathFinding.search(x0 - ox, y0 - oy, x1 - ox, y1 - oy, range, out);', 'LegacyPathFinding.search(x0, y0, x1, y1, range, out);', 'PF'],
  ['adapter.search.window-out', A, '    for (let i = 0; i < total * 2; i += 2) { out[i] += ox; out[i + 1] += oy; }\n', '', 'PF'],
  ['adapter.search.straight-delete', A, "    if (!total && straight && x0 === straightX && y0 === straightY) {", '    if (false) {', 'PF'],
  ['adapter.search.straight-total', A, "    if (!total && straight && x0 === straightX && y0 === straightY) {", '    if (straight && x0 === straightX && y0 === straightY) {', 'PF'],
  ['adapter.search.straight-start', A, "    if (!total && straight && x0 === straightX && y0 === straightY) {", '    if (!total && straight) {', 'PF'],
  ['adapter.search.straight-y', A, "    if (!total && straight && x0 === straightX && y0 === straightY) {", '    if (!total && straight && x0 === straightX) {', 'PF'],
  ['adapter.search.line-success', A, '      if (line.success) { total = line.pathLength + 1; counts.straightWalks++; }', '      { total = line.pathLength + 1; counts.straightWalks++; }', 'PF'],
  ['adapter.search.line-length', A, 'total = line.pathLength + 1;', 'total = line.pathLength;', 'PF'],
  ['adapter.setActView.frames', A, 'actView.animations.length = Math.max(1, Math.floor(frames) || 1);', 'actView.animations.length = 1;', 'PFH'],
  ['adapter.setActView.delay', A, 'actView.delay = Number.isFinite(delayMs) && delayMs > 0 ? delayMs : 0;', 'actView.delay = 0;', 'PFH'],
  ['adapter.setActView.delay-cond', A, 'actView.delay = Number.isFinite(delayMs) && delayMs > 0 ? delayMs : 0;', 'actView.delay = Number.isFinite(delayMs) && delayMs > 1e9 ? delayMs : 0;', 'PFH'],
  ['adapter.DB.weaponAction', A, 'getWeaponAction: weapon => weapon?.attack ?? 0,', 'getWeaponAction: weapon => 0,', 'P'],
  ['adapter.DB.attackSlice', A, 'getAttackSlice: (job, weapon) => weapon?.slice ?? null,', 'getAttackSlice: (job, weapon) => null,', 'P'],
  // odin-entities.js: OdinEntity
  ['entity.attack.hand', E, "const left = cue.hand === 'left';", 'const left = false;', 'P'],
  ['entity.attack.look', E, '    attackLook(this, target);\n', '', 'P'],
  ['entity.attack.leftDamage', E, 'leftDamage: left ? 1 : 0', 'leftDamage: 0', 'P'],
  ['entity.attack.until', E, 'attackMT: Number(cue.until) || 0', 'attackMT: 0', 'P'],
  ['entity.attack.speed', E, 'Number(cue.speed) || 0, 0);', '0, 0);', 'P'],
  ['entity.attack.clock', E, "  odinAttack(target, cue) {\n    setLocalClock(cue.t);\n", '  odinAttack(target, cue) {\n', 'P'],
  ['entity.arm', E, 'armSwing(swing) { this.weapon = swing; }', 'armSwing(swing) { }', 'P'],
  ['entity.skill.clock', E, "  odinSkill(target, cue) {\n    setLocalClock(cue.t);\n", '  odinSkill(target, cue) {\n', 'P'],
  ['entity.skill.unarmed', E, 'if (action === undefined || this.action === this.ACTION.DIE', 'if (this.action === this.ACTION.DIE', 'P'],
  ['entity.skill.die', E, '|| this.action === this.ACTION.DIE || this.action === this.ACTION.SIT) return;', '|| this.action === this.ACTION.SIT) return;', 'P'],
  ['entity.skill.sit', E, '|| this.action === this.ACTION.DIE || this.action === this.ACTION.SIT) return;', '|| this.action === this.ACTION.DIE) return;', 'P'],
  ['entity.skill.guard-delete', E, '    if (action === undefined || this.action === this.ACTION.DIE || this.action === this.ACTION.SIT) return;\n', '', 'P'],
  ['entity.skill.cap', E, 'Math.max(Math.min(9999, Number(cue.facts?.amo) || 0), 400)', 'Math.max(Number(cue.facts?.amo) || 0, 400)', 'P'],
  ['entity.skill.floor', E, 'Math.max(Math.min(9999, Number(cue.facts?.amo) || 0), 400)', 'Math.min(9999, Number(cue.facts?.amo) || 0)', 'P'],
  ['entity.skill.action-delete', E, '    this.setAction({ action, frame: 0, repeat: false, play: true,\n      next: { delay: Renderer.tick + hold, action: this.ACTION.IDLE, frame: 0, repeat: true, play: true, next: false } });\n', '', 'P'],
  ['entity.hurt', E, '    hurtAction(this, { attackedMT: Number(cue.next) || 0 });\n', '', 'P'],
  ['entity.hurt.next', E, 'attackedMT: Number(cue.next) || 0', 'attackedMT: 0', 'P'],
  ['entity.frame.clock', E, '    setLocalClock(t);\n    return calcAnimation(', '    return calcAnimation(', 'PH'],
  ['entity.hurt.clock', E, '  odinHurt(cue) {\n    setLocalClock(cue.t);\n', '  odinHurt(cue) {\n', 'P'],
  // odin-entities.js: store
  ['store.objecttype', E, "const objecttype = kd => kd === 'pc' ?", 'const objecttype = kd => true ?', 'PCSVDW'],
  ['store.speedOf.int', E, 'Number.isSafeInteger(spd) && spd > 0 ? spd : undefined', 'spd > 0 ? spd : undefined', 'PCSVDW'],
  ['store.speedOf.positive', E, 'Number.isSafeInteger(spd) && spd > 0 ? spd : undefined', 'Number.isSafeInteger(spd) ? spd : undefined', 'PCSVDW'],
  ['store.spam.in-speed', E, 'spamPacket(event.kd, event.cls, event, event.spd, false);', 'spamPacket(event.kd, event.cls, event, speedOf(event.spd), false);', 'PCSVDW'],
  ['store.spam.in-walk-speed', E, 'spamPacket(event.kd, event.cls, event, event.spd, true, event.x', 'spamPacket(event.kd, event.cls, event, speedOf(event.spd), true, event.x', 'PCSVDW'],
  ['store.spam.mv-speed', E, 'event, speed, true, event.fx, event.fy', 'event, undefined, true, event.fx, event.fy', 'PCSVDW'],
  ['store.spam.speed-delete', E, '  if (speed !== undefined) pkt.speed = speed;\n', '', 'PCSVDW'],
  ['store.spam.walking', E, '  if (walking) { pkt.moveStartTime', '  if (false) { pkt.moveStartTime', 'PCSVDW'],
  ['store.enter.newbody-delete', E, '    if (entity && (entity.kd !== event.kd || entity.cls !== event.cls)) active.delete(event.id);\n', '', 'PCSVDW'],
  ['store.enter.newbody-cls', E, 'if (entity && (entity.kd !== event.kd || entity.cls !== event.cls))', 'if (entity && (entity.kd !== event.kd))', 'PCSVDW'],
  ['store.enter.newbody-kd', E, 'if (entity && (entity.kd !== event.kd || entity.cls !== event.cls))', 'if (entity && (entity.cls !== event.cls))', 'PCSVDW'],
  ['store.enter.corpse-delete', E, "    if (!active.has(event.id)) for (const old of retired) if (old.id === event.id && old.kd === 'pc') retired.delete(old);\n", '', 'PCSVDW'],
  ['store.enter.corpse-pc', E, "if (old.id === event.id && old.kd === 'pc') retired.delete(old);", 'if (old.id === event.id) retired.delete(old);', 'PCSVDW'],
  ['store.enter.server-start', E, 'legacy(event.w ? otherWalk : onEntitySpam, pkt);', 'legacy(onEntitySpam, pkt);', 'PCSVDW'],
  ['store.enter.walk-packet', E, '    const pkt = event.w ? spamPacket(', '    const pkt = false ? spamPacket(', 'PCSVDW'],
  ['store.enter.own-keys', E, 'for (const key of Object.keys(event)) if (!OWN.has(key)) entity[key] = event[key];', "for (const key of Object.keys(event)) if (key !== 'e') entity[key] = event[key];", 'PCSVDW'],
  ['store.enter.copy-delete', E, '    for (const key of Object.keys(event)) if (!OWN.has(key)) entity[key] = event[key];\n', '', 'PCSVDW'],
  ['store.enter.look', E, 'entity.look = event.look ? [...event.look] : entity.look;', 'entity.look = event.look;', 'PCSVDW'],
  ['store.enter.walkFrom', E, 'entity.walkFrom = event.w ? event.at : null;', 'entity.walkFrom = null;', 'PCSVDW'],
  ['store.enter.statuses', E, '    entity.statuses ??= new Map();\n', '', 'PCSVDW'],
  ['store.move.self', E, '    if (entity.id === selfId) {\n      if (speed', '    if (false) {\n      if (speed', 'PCSVDW'],
  ['store.move.walk-speed', E, '      if (speed !== undefined) entity.walk.speed = speed;\n', '', 'PCSVDW'],
  ['store.move.spd', E, '    if (speed !== undefined) entity.spd = speed;', '', 'PCSVDW'],
  ['store.move.server-start-own', E, 'const ownWalk = pkt => withServerStart(pkt.MoveData[0], pkt.MoveData[1], onPlayerMove, pkt);', 'const ownWalk = pkt => onPlayerMove(pkt);', 'PCSVDW'],
  ['store.move.server-start-other', E, 'const otherWalk = pkt => withServerStart(pkt.MoveData[0], pkt.MoveData[1], onEntitySpam, pkt);', 'const otherWalk = pkt => onEntitySpam(pkt);', 'PCSVDW'],
  ['store.move.server-start-y', E, 'withServerStart(pkt.MoveData[0], pkt.MoveData[1], onEntitySpam, pkt);', 'withServerStart(pkt.MoveData[0], pkt.MoveData[3], onEntitySpam, pkt);', 'PCSVDW'],
  ['store.move.own-handler', E, 'legacy(ownWalk, { MoveData', 'legacy(otherWalk, { MoveData', 'PCSVDW'],
  ['store.move.walkFrom', E, '    entity.walkFrom = event.at;\n', '', 'PCSVDW'],
  ['store.stop', E, '        legacy(onEntityStopMove, { AID: entity.id, xPos: event.x, yPos: event.y });\n', '', 'PCSVDW'],
  ['store.setTime.guard', E, 'if (Number.isFinite(localTime) && Number.isFinite(at)) offset = localTime - at;', 'offset = localTime - at;', 'PFSVDW'],
  ['store.setTime.delete', E, 'if (Number.isFinite(localTime) && Number.isFinite(at)) offset = localTime - at;', '', 'PFSVDW'],
  ['store.step.once', E, '    if (steppedAt === at) return;\n', '', 'PFSVDW'],
  ['store.step.focus', E, '    if (cells && self && map) cells.focus(', '    if (false) cells.focus(', 'PFSVDW'],
  ['link.base.cells', L, "if (accepted && frame.k === 'base') { cellsFor(frame); baseArrived(); }", "if (accepted && frame.k === 'base') { baseArrived(); }", 'F'],
  ['link.flush.cells', L, "frame.k === 'base') { base = true; cellsFor(frame); }", "frame.k === 'base') { base = true; }", 'F'],
  ['store.step.retired', E, '      for (const entity of retired) frame(entity);\n', '', 'PFSVDW'],
  ['store.frame.process', E, '    entity.animations.process();\n', '', 'PFSVDW'],
  ['store.frame.walk', E, '    entity.walkProcess();\n', '', 'PFSVDW'],
  ['store.frame.save-delete', E, '    if (animation.save && animation.delay < clockNow()) entity.setAction(animation.save);\n', '', 'PFSVDW'],
  ['store.frame.save-cond', E, 'if (animation.save && animation.delay < clockNow())', 'if (animation.save && animation.delay > clockNow())', 'PFSVDW'],
  ['store.actionName.death', E, "    if (entity.deathAt !== undefined && at >= entity.deathAt) return 'die';\n", '', 'PFSVDW'],
  ['store.actionName.sit', E, "entity.action === entity.ACTION.SIT ? 'sit' : 'idle'", "'idle'", 'PFSVDW'],
  ['store.actionName.die', E, "return entity.action === entity.ACTION.DIE ? 'die' :", 'return', 'PFSVDW'],
  ['store.values.walking', E, 'walking: entity.action === entity.ACTION.WALK,', 'walking: entity.action === entity.ACTION.WALK && entity.walk.total > 0,', 'PFSVDW'],
  ['store.values.standAt', E, 'standAt: at - (now - entity.animation.tick),', 'standAt: at,', 'PFSVDW'],
  ['store.legacy.cells', E, 'withStore(active, active.get(selfId) ?? null, gat, fn, pkt)', 'withStore(active, active.get(selfId) ?? null, null, fn, pkt)', 'PFSVDW'],
  ['store.legacy.self', E, 'withStore(active, active.get(selfId) ?? null, gat, fn, pkt)', 'withStore(active, null, gat, fn, pkt)', 'PFSVDW'],
  ['store.legacy.pkt', E, 'withStore(active, active.get(selfId) ?? null, gat, fn, pkt)', 'withStore(active, active.get(selfId) ?? null, gat, fn)', 'PFSVDW'],
  // odin-sight-view.mjs
  ['view.onCue.skill', V, "if (cue.action === 'skill') source?.odinSkill?.(target, cue);", 'if (false) source?.odinSkill?.(target, cue);', 'PV'],
  ['view.onCue.attack', V, '        else source?.odinAttack?.(target, cue);\n', '', 'PV'],
  ['view.onCue.motion', V, "      if (cue.kind === 'motion') {\n        const source", "      if (false) {\n        const source", 'PV'],
  ['view.onCue.hurt', V, "} else if (cue.kind === 'hurt') onScreen(cue.entity)?.odinHurt?.(cue);", '}', 'PV'],
  ['view.onScreen', V, 'present?.find(entity => entity.id === id)?.identity ?? null', 'null', 'PV'],
  ['view.present', V, '      present = entities; // in sight', '      present = null; // in sight', 'PV'],
  ['view.paintHero.identity', V, 'if (entity === self) { paintHero(scale, self.identity); continue; }', 'if (entity === self) { paintHero(scale, null); continue; }', 'PVI'],
  ['view.paintHero.ground', V, "paintHero(odinSpriteScale(pxPerCell, null), self?.identity ?? null); return; }", 'paintHero(odinSpriteScale(pxPerCell, null), null); return; }', 'PV'],
  // odin-combat-view.mjs
  ['combat.showcase.walk', CV, "return action===ACTION.WALK?'walk':", 'return false?\'walk\':', 'P'],
  ['combat.showcase.sit', CV, "action===ACTION.SIT?'sit':", "false?'sit':", 'P'],
  ['combat.showcase.attack1', CV, "action===ACTION.ATTACK1 || action===ACTION.ATTACK2", 'action===ACTION.ATTACK2', 'P'],
  ['combat.showcase.attack2', CV, "action===ACTION.ATTACK1 || action===ACTION.ATTACK2 || action===ACTION.ATTACK3?", 'action===ACTION.ATTACK1 || action===ACTION.ATTACK3?', 'P'],
  ['combat.showcase.attack3', CV, "action===ACTION.ATTACK2 || action===ACTION.ATTACK3?'attack'", "action===ACTION.ATTACK2?'attack'", 'P'],
  ['combat.paintHero.painted', CV, '    if(painted)return;\n', '', 'P'],
  ['combat.paintHero.entity', CV, '    if(entity){\n', '    if(false){\n', 'P'],
  ['combat.paintHero.a0-entity', CV, 'hero?.draw(ctx,t,position,entity)', 'hero?.draw(ctx,t,position,null)', 'P'],
  ['combat.openHero.once', CV, 'if(hero || !heroOptions)return;', 'if(!heroOptions)return;', 'P'],
  // odin-a0-combat.mjs
  ['a0.draw.no-entity', A0, 'if(destroyed || !ready || !entity)return false;', 'if(destroyed || !ready)return false;', 'P'],
  ['a0.draw.dir', A0, 'const dir=entity.direction,action=entity.action*8;', 'const dir=0,action=entity.action*8;', 'P'],
  ['a0.draw.action', A0, 'const dir=entity.direction,action=entity.action*8;', 'const dir=entity.direction,action=0;', 'P'],
  ['a0.draw.cadence', A0, 'const cadence=ready.cadence[action+dir] ?? ready.cadence[dir];', 'const cadence=ready.cadence[dir];', 'P'],
  ['a0.draw.missing-action', A0, 'action:ready.cadence[action+dir]?action:0,', 'action,', 'P'],
  ['a0.draw.frame', A0, "const frame=entity.odinFrame(cadence.count,cadence.intervalMs,'body',t);", 'const frame=0;', 'P'],
  ['a0.swing.none', A0, '  if(!attack || !skill)return null;', '', 'P'],
  ['a0.swing.no-attack', A0, 'if(!attack || !skill)return null;', 'if(!skill)return null;', 'P'],
  ['a0.swing.no-skill', A0, 'if(!attack || !skill)return null;', 'if(!attack)return null;', 'P'],
  ['a0.swing.cache', A0, '  if(!swings.has(ready)){', '  if(true){', 'P'],
  ['a0.swing.attack', A0, 'attack:Math.max(0,ATTACKS.indexOf(Math.floor(attack.action/8))),', 'attack:0,', 'P'],
  ['a0.swing.slice', A0, 'slice:attack.length?Object.freeze', 'slice:false?Object.freeze', 'P'],
  ['a0.swing.skill', A0, 'skill:Math.floor(skill.action/8)}', 'skill:12}', 'P'],
  ['a0.arm.delete', A0, '    if(swing && entity.weapon!==swing)entity.armSwing(swing);\n', '', 'P'],
  ['a0.arm.cond', A0, 'if(swing && entity.weapon!==swing)entity.armSwing(swing);', 'if(entity.weapon!==swing)entity.armSwing(swing);', 'P'],
  // odin-eye.js (classic script: the vitest reads it, ODIN_P1_EYE_MUTANT)
  ['eye.hero.dir', EYE, 'const dir = entity ? entity.direction : 0,', 'const dir = 0,', 'H'],
  ['eye.hero.frame', EYE, "const frame = entity ? entityFrame(entity, body, dir, 'body', t) :", "const frame = false ? entityFrame(entity, body, dir, 'body', t) :", 'H'],
  ['eye.hero.layer', EYE, '        const layerFrame = !entity ?', '        const layerFrame = true ?', 'H'],
  ['eye.hero.head', EYE, "HEAD_LAYERS.has(name) ? 'head' : name", 'name', 'H'],
  ['eye.hero.row', EYE, 'ctx.drawImage(im, layerFrame * fw, dir * fh, fw, fh,', 'ctx.drawImage(im, layerFrame * fw, 0, fw, fh,', 'H'],
  ['eye.entityFrame.catch', EYE, '{ try { return entity.odinFrame(', '{ { return entity.odinFrame(', 'H'],
  ['eye.entityFrame.count', EYE, 'entity.odinFrame(Math.max(1, Number(asset.frameCounts?.[dir]) || 1),', 'entity.odinFrame(Math.max(1, Number(asset.frameCounts?.[0]) || 1),', 'H'],
  // odin-sight-link.mjs
  ['link.fallback.record', L, '      cellsFallback = { map: detail.map, reason: detail.reason };\n', '', 'F'],
  ['link.fallback.count', L, '      counts.map_cells_fallback += 1;\n', '', 'F'],
  ['link.fallback.trace-cap', L, 'if (traced.map_cells_fallback < TRACE_LIMIT)', 'if (true)', 'F'],
  ['link.fallback.trace-delete', L, "      if (traced.map_cells_fallback < TRACE_LIMIT) { traced.map_cells_fallback += 1; trace('map_cells_fallback', 1, cellsFallback); }\n", '', 'F'],
  ['link.close.cells', L, '    cells?.close(); // G8L-211 P1', '    // G8L-211 P1', 'F'],
  ['link.close.drop', L, '    cells = null;\n    session = null;', '    session = null;', 'F'],
  ['link.build.cells', L, 'createTimeline({ states, cells })', 'createTimeline({ states })', 'F'],
  ['link.diagnostics.cells', L, 'mapCells: cells?.state() ?? null, mapCellsFallback: cellsFallback', 'mapCells: null, mapCellsFallback: null', 'F'],
  // rift-viewer/rift-core.js
  ['rift.setTime', R, '    store.setTime(localTime, at);\n', '', 'F'],
  ['rift.cells', R, 'const store = createEntityStore({ cells });', 'const store = createEntityStore();', 'F'],
];

const only = process.env.MUT_ONLY ? new RegExp(process.env.MUT_ONLY) : null;
function run(command, args, env) {
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd: ROOT, env, windowsHide: true, shell: process.platform === 'win32' && command === 'npx' });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const timer = setTimeout(() => { child.kill(); output += '\nTIMEOUT'; }, 240000);
    child.on('close', status => { clearTimeout(timer); resolve({ status, output }); });
  });
}
async function suite(key, [, file, from, to]) {
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
  delete env.NODE_TEST_CONTEXT;
  if (key === 'H') return run('npx', ['vitest', 'run', SUITES.H], { ...env, ODIN_P1_EYE_MUTANT: JSON.stringify([file, from, to]) });
  return run(process.execPath, ['--import', HOOK, SUITES[key]], { ...env, ODIN_P1_MUTANT: JSON.stringify([file, from, to]) });
}
// Killed: a public-entry test failed (an assertion, or the code under test threw); never a tool error, a syntax error or a timeout.
const killedBy = ({ status, output }, key) => status !== 0 && !/MUTATION_TOOL_ERROR|TIMEOUT|SyntaxError/.test(output) &&
  (key === 'H' ? /Tests\s+\d+ failed/.test(output) : /^\s*(?:not ok \d+|✖ )/m.test(output));

describe('G8L-211 P1 mutants', { concurrency: 2 }, () => {
  test('every mutant names its own file and suites', () => {
    assert.equal(new Set(MUTANTS.map(m => m[0])).size, MUTANTS.length);
    for (const m of MUTANTS) assert.ok(m[4].length > 0 && m[4].split('').every(k => k in SUITES), m[0]);
  });
  for (const mutant of MUTANTS) {
    if (only && !only.test(mutant[0])) continue;
    test(`mutant ${mutant[0]} is killed`, { timeout: 600000 }, async () => {
      const results = [];
      for (const key of mutant[4].split('')) {
        const result = await suite(key, mutant);
        if (key !== 'H') assert.match(result.output, /MUTATION_APPLIED/, `${mutant[0]}: not applied\n${result.output.slice(-2000)}`);
        assert.doesNotMatch(result.output, /MUTATION_TOOL_ERROR/, result.output.slice(-2000));
        results.push(`${key}:${result.status}`);
        if (killedBy(result, key)) { console.log(`MUTANT ${mutant[0]} KILLED by ${SUITES[key]} (rc=${result.status})`); return; }
      }
      console.log(`MUTANT ${mutant[0]} SURVIVED (${results.join(' ')})`);
      assert.fail(`${mutant[0]} survived ${results.join(' ')}`);
    });
  }
});
