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
  // PR #618 R2: the suites the review's mutants were killed by (MUT-TABLE)
  L: 'scripts/test-odin-sight-view-legacy-rules.mjs', M: 'scripts/test-odin-a0-combat.mjs', T: 'scripts/test-odin-sight-view-review-r2.mjs',
  R: 'scripts/test-g211-odin-state-draw-perf.mjs', Q: 'scripts/test-g211-odin-entity-port-r2.mjs',
};
const A = 'odin-rbl-adapter.mjs', E = 'odin-entities.js', V = 'archive/self-written/odin-sight-view.mjs', CV = 'archive/self-written/odin-combat-view.mjs', A0 = 'archive/self-written/odin-a0-combat.mjs',
  EYE = 'odin-eye.js', L = 'odin-sight-link.mjs', R = 'rift-viewer/rift-core.js';
// [id, file, from, to, suites]
export const MUTANTS = [
  // odin-rbl-adapter.mjs
  ['adapter.setClock.server', A, '  clock.server = serverAt;\n', '', 'PQF'],
  ['adapter.setClock.local', A, 'export function setClock(localT, serverAt) {\n  clock.local = epochOf(localT);', 'export function setClock(localT, serverAt) {', 'PQF'],
  ['adapter.setLocalClock', A, 'export function setLocalClock(localT) { clock.local = epochOf(localT); }', 'export function setLocalClock(localT) { }', 'PQF'],
  ['adapter.Date.now', A, 'static now() { return clock.local; }', 'static now() { return globalThis.Date.now(); }', 'PQF'],
  ['adapter.EntityManager.get', A, 'get: id => registry?.get(id) ?? null,', 'get: id => null,', 'PQF'],
  ['adapter.EntityManager.add', A, 'add(entity) { registry?.set(entity.GID, entity); },', 'add(entity) { },', 'PQF'],
  ['adapter.withStore.restore', A, '  try { return fn(arg); } finally { registry = was; Session.Entity = wasSelf; cells = wasCells; }', '  return fn(arg);', 'PQF'],
  ['adapter.withStore.arg', A, '  try { return fn(arg); } finally { registry = was;', '  try { return fn(); } finally { registry = was;', 'PQF'],
  ['adapter.withStore.bind', A, '  registry = map; Session.Entity = self; cells = source;', '  registry = map; cells = source;', 'PQF'],
  ['adapter.currentGat.loader', A, '  if (gat) return gat;\n', '', 'PQF'],
  ['adapter.currentGat.loader-cond', A, '  if (gat) return gat;\n', '  if (!gat) return gat;\n', 'PQF'],
  ['adapter.withServerStart.set', A, '  straight = true; straightX = fx; straightY = fy;\n', '', 'PQF'],
  ['adapter.withServerStart.set-x', A, '  straight = true; straightX = fx; straightY = fy;', '  straight = true; straightY = fy;', 'PQF'],
  ['adapter.withServerStart.restore', A, '  try { return fn(arg); } finally { straight = was; straightX = wasX; straightY = wasY; }', '  return fn(arg);', 'PQF'],
  ['adapter.withServerStart.arg', A, '  try { return fn(arg); } finally { straight = was;', '  try { return fn(); } finally { straight = was;', 'PQF'],
  ['adapter.search.window-in', A, 'LegacyPathFinding.search(x0 - ox, y0 - oy, x1 - ox, y1 - oy, range, out);', 'LegacyPathFinding.search(x0, y0, x1, y1, range, out);', 'PQF'],
  ['adapter.search.window-out', A, '    for (let i = 0; i < total * 2; i += 2) { out[i] += ox; out[i + 1] += oy; }\n', '', 'PQF'],
  ['adapter.search.straight-delete', A, "    if (!total && straight && x0 === straightX && y0 === straightY) {", '    if (false) {', 'PQF'],
  ['adapter.search.straight-total', A, "    if (!total && straight && x0 === straightX && y0 === straightY) {", '    if (straight && x0 === straightX && y0 === straightY) {', 'PQF'],
  ['adapter.search.straight-start', A, "    if (!total && straight && x0 === straightX && y0 === straightY) {", '    if (!total && straight) {', 'PQF'],
  ['adapter.search.straight-y', A, "    if (!total && straight && x0 === straightX && y0 === straightY) {", '    if (!total && straight && x0 === straightX) {', 'PQF'],
  ['adapter.search.line-success', A, '      if (line.success) { total = line.pathLength + 1; counts.straightWalks++; }', '      { total = line.pathLength + 1; counts.straightWalks++; }', 'PQF'],
  ['adapter.search.line-length', A, 'total = line.pathLength + 1;', 'total = line.pathLength;', 'PQF'],
  ['adapter.setActView.frames', A, 'actView.animations.length = Math.max(1, Math.floor(frames) || 1);', 'actView.animations.length = 1;', 'PQFH'],
  ['adapter.setActView.delay', A, 'actView.delay = Number.isFinite(delayMs) && delayMs > 0 ? delayMs : 0;', 'actView.delay = 0;', 'PQFH'],
  ['adapter.setActView.delay-cond', A, 'actView.delay = Number.isFinite(delayMs) && delayMs > 0 ? delayMs : 0;', 'actView.delay = Number.isFinite(delayMs) && delayMs > 1e9 ? delayMs : 0;', 'PQFH'],
  ['adapter.DB.weaponAction', A, 'getWeaponAction: weapon => weapon?.attack ?? 0,', 'getWeaponAction: weapon => 0,', 'PQ'],
  ['adapter.DB.attackSlice', A, 'getAttackSlice: (job, weapon) => weapon?.slice ?? null,', 'getAttackSlice: (job, weapon) => null,', 'PQ'],
  // odin-entities.js: OdinEntity
  ['entity.attack.hand', E, "const left = cue.hand === 'left';", 'const left = false;', 'PQ'],
  ['entity.attack.look', E, '    attackLook(this, target);\n', '', 'PQ'],
  ['entity.attack.leftDamage', E, 'leftDamage: left ? 1 : 0', 'leftDamage: 0', 'PQ'],
  ['entity.attack.until', E, 'attackMT: Number(cue.until) || 0', 'attackMT: 0', 'PQ'],
  ['entity.attack.speed', E, 'Number(cue.speed) || 0, 0);', '0, 0);', 'PQ'],
  ['entity.attack.clock', E, "  odinAttack(target, cue) {\n    setLocalClock(cue.t);\n", '  odinAttack(target, cue) {\n', 'PQ'],
  ['entity.arm', E, 'armSwing(swing) { this.weapon = swing; }', 'armSwing(swing) { }', 'PQ'],
  ['entity.skill.clock', E, "  odinSkill(target, cue) {\n    setLocalClock(cue.t);\n", '  odinSkill(target, cue) {\n', 'PQ'],
  ['entity.skill.unarmed', E, 'if (action === undefined || this.action === this.ACTION.DIE', 'if (this.action === this.ACTION.DIE', 'PQ'],
  ['entity.skill.die', E, '|| this.action === this.ACTION.DIE || this.action === this.ACTION.SIT) return;', '|| this.action === this.ACTION.SIT) return;', 'PQ'],
  ['entity.skill.sit', E, '|| this.action === this.ACTION.DIE || this.action === this.ACTION.SIT) return;', '|| this.action === this.ACTION.DIE) return;', 'PQ'],
  ['entity.skill.guard-delete', E, '    if (action === undefined || this.action === this.ACTION.DIE || this.action === this.ACTION.SIT) return;\n', '', 'PQ'],
  ['entity.skill.cap', E, 'Math.max(Math.min(9999, Number(cue.facts?.amo) || 0), 400)', 'Math.max(Number(cue.facts?.amo) || 0, 400)', 'PQ'],
  ['entity.skill.floor', E, 'Math.max(Math.min(9999, Number(cue.facts?.amo) || 0), 400)', 'Math.min(9999, Number(cue.facts?.amo) || 0)', 'PQ'],
  ['entity.skill.action-delete', E, '    this.setAction({ action, frame: 0, repeat: false, play: true,\n      next: { delay: Renderer.tick + hold, action: this.ACTION.IDLE, frame: 0, repeat: true, play: true, next: false } });\n', '', 'PQ'],
  ['entity.hurt', E, '    hurtAction(this, { attackedMT: Number(cue.next) || 0 });\n', '', 'PQ'],
  ['entity.hurt.next', E, 'attackedMT: Number(cue.next) || 0', 'attackedMT: 0', 'PQ'],
  ['entity.frame.clock', E, '    setLocalClock(t);\n    return calcAnimation(', '    return calcAnimation(', 'PQH'],
  ['entity.hurt.clock', E, '  odinHurt(cue) {\n    setLocalClock(cue.t);\n', '  odinHurt(cue) {\n', 'PQ'],
  // odin-entities.js: store
  ['store.objecttype', E, "const objecttype = kd => kd === 'pc' ?", 'const objecttype = kd => true ?', 'PQCSVDW'],
  ['store.speedOf.int', E, 'Number.isSafeInteger(spd) && spd > 0 ? spd : undefined', 'spd > 0 ? spd : undefined', 'PQCSVDW'],
  ['store.speedOf.positive', E, 'Number.isSafeInteger(spd) && spd > 0 ? spd : undefined', 'Number.isSafeInteger(spd) ? spd : undefined', 'PQCSVDW'],
  ['store.spam.in-speed', E, 'spamPacket(event.kd, event.cls, event, event.spd, false);', 'spamPacket(event.kd, event.cls, event, speedOf(event.spd), false);', 'PQCSVDW'],
  ['store.spam.in-walk-speed', E, 'spamPacket(event.kd, event.cls, event, event.spd, true, event.x', 'spamPacket(event.kd, event.cls, event, speedOf(event.spd), true, event.x', 'PQCSVDW'],
  ['store.spam.mv-speed', E, 'event, speed, true, event.fx, event.fy', 'event, undefined, true, event.fx, event.fy', 'PQCSVDW'],
  ['store.spam.speed-delete', E, '  if (speed !== undefined) pkt.speed = speed;\n', '', 'PQCSVDW'],
  ['store.spam.walking', E, '  if (walking) { pkt.moveStartTime', '  if (false) { pkt.moveStartTime', 'PQCSVDW'],
  ['store.enter.newbody-delete', E, '    if (entity && (entity.kd !== event.kd || entity.cls !== event.cls)) active.delete(event.id);\n', '', 'PQCSVDW'],
  ['store.enter.newbody-cls', E, 'if (entity && (entity.kd !== event.kd || entity.cls !== event.cls))', 'if (entity && (entity.kd !== event.kd))', 'PQCSVDW'],
  ['store.enter.newbody-kd', E, 'if (entity && (entity.kd !== event.kd || entity.cls !== event.cls))', 'if (entity && (entity.cls !== event.cls))', 'PQCSVDW'],
  ['store.enter.corpse-delete', E, "    if (!active.has(event.id)) for (const old of retired) if (old.id === event.id && old.kd === 'pc') retired.delete(old);\n", '', 'PQCSVDW'],
  ['store.enter.corpse-pc', E, "if (old.id === event.id && old.kd === 'pc') retired.delete(old);", 'if (old.id === event.id) retired.delete(old);', 'PQCSVDW'],
  ['store.enter.server-start', E, 'legacy(event.w ? otherWalk : onEntitySpam, pkt);', 'legacy(onEntitySpam, pkt);', 'PQCSVDW'],
  ['store.enter.walk-packet', E, '    const pkt = event.w ? spamPacket(', '    const pkt = false ? spamPacket(', 'PQCSVDW'],
  ['store.enter.own-keys', E, '    entity.lv = event.lv; entity.src = event.src; entity.at = event.at;\n', '    entity.lv = event.lv; entity.src = event.src; entity.at = event.at;\n    for (const key of Object.keys(event)) if (key !== \'e\' && key !== \'dir\') entity[key] = event[key];\n', 'PQCSVDW'],
  ['store.enter.copy-delete', E, '    entity.id = event.id; entity.kd = event.kd; entity.cls = event.cls; entity.st = event.st; entity.spd = event.spd; entity.opt = event.opt;\n    entity.lv = event.lv; entity.src = event.src; entity.at = event.at;\n', '', 'PQCSVDW'],
  ['store.enter.look', E, 'entity.look = event.look ? [...event.look] : entity.look;', 'entity.look = event.look;', 'PQCSVDW'],
  ['store.enter.walkFrom', E, 'entity.walkFrom = event.w ? event.at : null;', 'entity.walkFrom = null;', 'PQCSVDW'],
  ['store.enter.statuses', E, '    entity.statuses ??= new Map();\n', '', 'PQCSVDW'],
  ['store.move.self', E, '    if (entity.id === selfId) {\n      if (speed', '    if (false) {\n      if (speed', 'PQCSVDW'],
  ['store.move.walk-speed', E, '      if (speed !== undefined) entity.walk.speed = speed;\n', '', 'PQCSVDW'],
  ['store.move.spd', E, '    if (speed !== undefined) entity.spd = speed;', '', 'PQCSVDW'],
  ['store.move.server-start-own', E, 'const ownWalk = pkt => withServerStart(pkt.MoveData[0], pkt.MoveData[1], onPlayerMove, pkt);', 'const ownWalk = pkt => onPlayerMove(pkt);', 'PQCSVDW'],
  ['store.move.server-start-other', E, 'const otherWalk = pkt => withServerStart(pkt.MoveData[0], pkt.MoveData[1], onEntitySpam, pkt);', 'const otherWalk = pkt => onEntitySpam(pkt);', 'PQCSVDW'],
  ['store.move.server-start-y', E, 'withServerStart(pkt.MoveData[0], pkt.MoveData[1], onEntitySpam, pkt);', 'withServerStart(pkt.MoveData[0], pkt.MoveData[3], onEntitySpam, pkt);', 'PQCSVDW'],
  ['store.move.own-handler', E, 'legacy(ownWalk, { MoveData', 'legacy(otherWalk, { MoveData', 'PQCSVDW'],
  ['store.move.walkFrom', E, '    entity.walkFrom = event.at;\n', '', 'PQCSVDW'],
  ['store.stop', E, '        legacy(onEntityStopMove, { AID: entity.id, xPos: event.x, yPos: event.y });\n', '', 'PQCSVDW'],
  ['store.setTime.guard', E, 'if (Number.isFinite(localTime) && Number.isFinite(at)) offset = localTime - at;', 'offset = localTime - at;', 'PQFSVDW'],
  ['store.setTime.delete', E, 'if (Number.isFinite(localTime) && Number.isFinite(at)) offset = localTime - at;', '', 'PQFSVDW'],
  ['store.step.once', E, '    if (steppedAt === at) return;\n', '', 'PQFSVDW'],
  ['store.step.focus', E, '    if (cells && self && map) cells.focus(', '    if (false) cells.focus(', 'PQFSVDW'],
  ['rift.base.cells', R, '      cells?.focus(frame.map, frame.self.x, frame.self.y);\n', '', 'F'],
  ['store.step.retired', E, '    active.forEach(frame);\n    retired.forEach(frame);', '    active.forEach(frame);', 'PQFSVDW'],
  ['store.frame.process', E, '    entity.animations.process();\n', '', 'PQFSVDW'],
  ['store.frame.walk', E, '    entity.walkProcess();\n', '', 'PQFSVDW'],
  ['store.frame.save-delete', E, '    if (animation.save && animation.delay < clockNow()) entity.setAction(animation.save);\n', '', 'PQFSVDW'],
  ['store.frame.save-cond', E, 'if (animation.save && animation.delay < clockNow())', 'if (animation.save && animation.delay > clockNow())', 'PQFSVDW'],
  ['store.actionName.death', E, "    if (entity.deathAt !== undefined && at >= entity.deathAt) return 'die';\n", '', 'PQFSVDW'],
  ['store.actionName.sit', E, "entity.action === entity.ACTION.SIT ? 'sit' : 'idle'", "'idle'", 'PQFSVDW'],
  ['store.actionName.die', E, "return entity.action === entity.ACTION.DIE ? 'die' :", 'return', 'PQFSVDW'],
  ['store.values.walking', E, 'row.walking = entity.action === entity.ACTION.WALK;', 'row.walking = entity.action === entity.ACTION.WALK && entity.walk.total > 0;', 'PQFSVDW'],
  ['store.values.standAt', E, 'row.standAt = rowAt - (rowNow - entity.animation.tick);', 'row.standAt = rowAt;', 'PQFSVDW'],
  ['store.legacy.cells', E, 'withStore(active, active.get(selfId) ?? null, gat, fn, pkt)', 'withStore(active, active.get(selfId) ?? null, null, fn, pkt)', 'PQFSVDW'],
  ['store.legacy.self', E, 'withStore(active, active.get(selfId) ?? null, gat, fn, pkt)', 'withStore(active, null, gat, fn, pkt)', 'PQFSVDW'],
  ['store.legacy.pkt', E, 'withStore(active, active.get(selfId) ?? null, gat, fn, pkt)', 'withStore(active, active.get(selfId) ?? null, gat, fn)', 'PQFSVDW'],
  // odin-sight-view.mjs
  ['view.onCue.skill', V, "if (cue.action === 'skill') source?.odinSkill?.(target, cue);", 'if (false) source?.odinSkill?.(target, cue);', 'PQV'],
  ['view.onCue.attack', V, '        else source?.odinAttack?.(target, cue);\n', '', 'PQV'],
  ['view.onCue.motion', V, "      if (cue.kind === 'motion') {\n        const source", "      if (false) {\n        const source", 'PQV'],
  ['view.onCue.hurt', V, "} else if (cue.kind === 'hurt') onScreen(cue.entity)?.odinHurt?.(cue);", '}', 'PQV'],
  ['view.onScreen', V, 'present?.find(entity => entity.id === id)?.identity ?? null', 'null', 'PQV'],
  ['view.present', V, '      present = entities; // in sight', '      present = null; // in sight', 'PQV'],
  ['view.paintHero.identity', V, 'if (entity === self) { paintHero(scale, self.identity); continue; }', 'if (entity === self) { paintHero(scale, null); continue; }', 'PQVI'],
  ['view.paintHero.ground', V, "paintHero(odinSpriteScale(pxPerCell, null), self?.identity ?? null); return; }", 'paintHero(odinSpriteScale(pxPerCell, null), null); return; }', 'PQV'],
  // odin-combat-view.mjs
  ['combat.showcase.walk', CV, "return action===ACTION.WALK?'walk':", 'return false?\'walk\':', 'PQ'],
  ['combat.showcase.sit', CV, "action===ACTION.SIT?'sit':", "false?'sit':", 'PQ'],
  ['combat.showcase.attack1', CV, "action===ACTION.ATTACK1 || action===ACTION.ATTACK2", 'action===ACTION.ATTACK2', 'PQ'],
  ['combat.showcase.attack2', CV, "action===ACTION.ATTACK1 || action===ACTION.ATTACK2 || action===ACTION.ATTACK3?", 'action===ACTION.ATTACK1 || action===ACTION.ATTACK3?', 'PQ'],
  ['combat.showcase.attack3', CV, "action===ACTION.ATTACK2 || action===ACTION.ATTACK3?'attack'", "action===ACTION.ATTACK2?'attack'", 'PQ'],
  ['combat.paintHero.painted', CV, '    if(painted)return;\n', '', 'PQ'],
  ['combat.paintHero.entity', CV, '    if(entity){\n', '    if(false){\n', 'PQ'],
  ['combat.paintHero.a0-entity', CV, 'hero?.draw(ctx,t,position,entity)', 'hero?.draw(ctx,t,position,null)', 'PQ'],
  ['combat.openHero.once', CV, 'if(hero || !heroOptions)return;', 'if(!heroOptions)return;', 'PQ'],
  // odin-a0-combat.mjs
  ['a0.draw.no-entity', A0, 'if(destroyed || !ready || !entity)return false;', 'if(destroyed || !ready)return false;', 'PQ'],
  ['a0.draw.dir', A0, 'const dir=entity.direction,action=entity.action*8;', 'const dir=0,action=entity.action*8;', 'PQ'],
  ['a0.draw.action', A0, 'const dir=entity.direction,action=entity.action*8;', 'const dir=entity.direction,action=0;', 'PQ'],
  ['a0.draw.cadence', A0, 'const cadence=ready.cadence[action+dir] ?? ready.cadence[dir];', 'const cadence=ready.cadence[dir];', 'PQ'],
  ['a0.draw.missing-action', A0, 'drawArgs.action=ready.cadence[action+dir]?action:0;', 'drawArgs.action=action;', 'PQ'],
  ['a0.draw.frame', A0, "const frame=entity.odinFrame(cadence.count,cadence.intervalMs,'body',t);", 'const frame=0;', 'PQ'],
  ['a0.swing.none', A0, '  if(!attack || !skill)return null;', '', 'PQ'],
  ['a0.swing.no-attack', A0, 'if(!attack || !skill)return null;', 'if(!skill)return null;', 'PQ'],
  ['a0.swing.no-skill', A0, 'if(!attack || !skill)return null;', 'if(!attack)return null;', 'PQ'],
  ['a0.swing.cache', A0, '  if(!swings.has(ready)){', '  if(true){', 'PQ'],
  ['a0.swing.attack', A0, 'attack:Math.max(0,ATTACKS.indexOf(Math.floor(attack.action/8))),', 'attack:0,', 'PQ'],
  ['a0.swing.slice', A0, 'slice:attack.length?Object.freeze', 'slice:false?Object.freeze', 'PQ'],
  ['a0.swing.skill', A0, 'skill:Math.floor(skill.action/8)}', 'skill:12}', 'PQ'],
  ['a0.arm.delete', A0, '    if(swing && entity.weapon!==swing)entity.armSwing(swing);\n', '', 'PQ'],
  ['a0.arm.cond', A0, 'if(swing && entity.weapon!==swing)entity.armSwing(swing);', 'if(entity.weapon!==swing)entity.armSwing(swing);', 'PQ'],
  // odin-eye.js (classic script: the vitest reads it, ODIN_P1_EYE_MUTANT)
  ['eye.hero.dir', EYE, 'const dir = entity ? entity.direction : 0,', 'const dir = 0,', 'H'],
  ['eye.hero.frame', EYE, "const frame = entity ? entityFrame(entity, body, dir, 'body', t) :", "const frame = false ? entityFrame(entity, body, dir, 'body', t) :", 'H'],
  ['eye.hero.layer', EYE, '        const layerFrame = !entity ?', '        const layerFrame = true ?', 'H'],
  ['eye.hero.head', EYE, "HEAD_LAYERS.has(name) ? 'head' : name", 'name', 'H'],
  ['eye.hero.row', EYE, 'ctx.drawImage(im, layerFrame * fw, dir * fh, fw, fh,', 'ctx.drawImage(im, layerFrame * fw, 0, fw, fh,', 'H'],
  ['eye.entityFrame.catch', EYE, '} catch { return 0; } }', '} catch (error) { throw error; } }', 'H'],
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
  // PR #618 R2: the in's record by name (MINOR-2), the frame's rows (MAJOR-2), the A0 update gate (MINOR-1), the view's slot rows
  ['r2.enter.id', E, 'entity.id = event.id; entity.kd', 'entity.kd', 'QPS'],
  ['r2.enter.kd', E, ' entity.kd = event.kd;', '', 'QPS'],
  ['r2.enter.cls', E, ' entity.cls = event.cls;', '', 'QPS'],
  ['r2.enter.st', E, ' entity.st = event.st;', '', 'QPS'],
  ['r2.enter.spd', E, ' entity.spd = event.spd;', '', 'QPS'],
  ['r2.enter.opt', E, ' entity.opt = event.opt;\n', '\n', 'QPS'],
  ['r2.enter.lv', E, '    entity.lv = event.lv; entity.src', '    entity.src', 'QPS'],
  ['r2.enter.src', E, ' entity.src = event.src;', '', 'QPS'],
  ['r2.enter.at', E, ' entity.at = event.at;\n', '\n', 'QPS'],
  ['r2.enter.nm-delete', E, '    if (event.nm !== undefined) entity.nm = event.nm;\n', '', 'QPS'],
  ['r2.enter.nm-cond', E, 'if (event.nm !== undefined) entity.nm', 'if (true) entity.nm', 'QPS'],
  ['r2.enter.hp-delete', E, '    if (event.hp !== undefined) entity.hp = event.hp;\n', '', 'QPS'],
  ['r2.enter.hp-cond', E, 'if (event.hp !== undefined) entity.hp', 'if (true) entity.hp', 'QPS'],
  ['r2.enter.mhp-delete', E, '    if (event.mhp !== undefined) entity.mhp = event.mhp;\n', '', 'QPS'],
  ['r2.enter.mhp-cond', E, 'if (event.mhp !== undefined) entity.mhp', 'if (true) entity.mhp', 'QPS'],
  ['r2.enter.all-keys', E, '    entity.lv = event.lv; entity.src = event.src; entity.at = event.at;\n', '    entity.lv = event.lv; entity.src = event.src; entity.at = event.at;\n    for (const key of Object.keys(event)) if (key !== \'e\' && key !== \'dir\') entity[key] = event[key];\n', 'QPS'],
  ['r2.reset.list', E, 'steppedAt = null; list = [];', 'steppedAt = null;', 'QP'],
  ['r2.frame.retired', E, '    active.forEach(frame);\n    retired.forEach(frame);', '    active.forEach(frame);', 'QPFSVDW'],
  ['r2.rows.create', E, 'if (row === undefined) { row = {}; rows.set(entity, row); }', 'if (true) { row = {}; rows.set(entity, row); }', 'QP'],
  ['r2.rows.set', E, 'if (row === undefined) { row = {}; rows.set(entity, row); }', 'if (row === undefined) { row = {}; }', 'QP'],
  ['r2.rows.assign', E, '    Object.assign(row, entity);\n', '', 'QPSV'],
  ['r2.rows.x', E, 'row.x = entity.position[0];', 'row.x = entity.position[1];', 'QPSV'],
  ['r2.rows.x-stale', E, '    row.x = entity.position[0]; row.y', '    row.y', 'QPSV'],
  ['r2.rows.y-stale', E, ' row.y = entity.position[1];\n', '\n', 'QPSV'],
  ['r2.rows.walking-stale', E, '    row.walking = entity.action === entity.ACTION.WALK; row.walked', '    row.walked', 'QPSV'],
  ['r2.rows.walked-stale', E, ' row.walked = entity.walk.dist;\n', '\n', 'QPSV'],
  ['r2.rows.standAt', E, 'row.standAt = rowAt - (rowNow - entity.animation.tick);', 'row.standAt = rowAt;', 'QPSV'],
  ['r2.rows.standAt-stale', E, '    row.standAt = rowAt - (rowNow - entity.animation.tick);\n', '', 'QPSV'],
  ['r2.rows.action', E, '    row.action = actionName(entity, rowAt);\n', '', 'QPSVDW'],
  ['r2.rows.opacity-stale', E, '    row.opacity = entity.out === 0 ? clamp((entity.removeAt - rowAt) / 1000) : 1;\n', '', 'QPSVDW'],
  ['r2.rows.opacity-cond', E, 'row.opacity = entity.out === 0 ?', 'row.opacity = entity.out !== 0 ?', 'QPSVDW'],
  ['r2.rows.same-row', E, '    if (row !== list[rowIndex++]) rowSame = false;\n', '    rowIndex++;\n', 'QP'],
  ['r2.rows.same-index', E, 'if (row !== list[rowIndex++]) rowSame', 'if (row !== list[rowIndex]) rowSame', 'QP'],
  ['r2.values.same-size', E, 'rowSame = list.length === active.size + retired.size;', 'rowSame = true;', 'QP'],
  ['r2.values.same-never', E, '    if (rowSame) return list;\n', '', 'QP'],
  ['r2.values.new-list', E, '    if (rowSame) return list;\n    list = [];\n', '    if (rowSame) return list;\n    list.length = 0;\n', 'QP'],
  ['r2.values.listed-retired', E, '    active.forEach(listed);\n    retired.forEach(listed);', '    active.forEach(listed);', 'QPSV'],
  ['r2.values.rows-retired', E, '    active.forEach(rowOf);\n    retired.forEach(rowOf);', '    active.forEach(rowOf);', 'QPSV'],
  ['r2.values.expire', E, '    retired.forEach(expire);\n', '', 'QPSV'],
  ['r2.values.at', E, '    rowAt = at;\n', '', 'QPSV'],
  // PR #618 review R1 (MAJOR-3 left over): the sub-conditions of rowSame each on their own, the reset's list and the frame's binding.
  ['r3.values.same-noretired', E, 'rowSame = list.length === active.size + retired.size;', 'rowSame = list.length === active.size;', 'QP'],
  ['r3.values.same-noactive', E, 'rowSame = list.length === active.size + retired.size;', 'rowSame = list.length === retired.size;', 'QP'],
  ['r3.values.same-ne', E, 'rowSame = list.length === active.size + retired.size;', 'rowSame = list.length !== active.size + retired.size;', 'QP'],
  ['r3.reset.list-truncate', E, 'steppedAt = null; list = [];', 'steppedAt = null; list.length = 0;', 'QP'],
  ['r3.step.frameAll-bare', E, '    legacy(frameAll);\n', '    frameAll();\n', 'QP'],
  ['r2.expire.boundary', E, 'if (entity.removeAt > rowAt) return;', 'if (entity.removeAt >= rowAt) return;', 'QPSV'],
  ['r2.expire.reused-gid', E, '    if (active.get(entity.id) === entity) active.delete(entity.id);\n', '    active.delete(entity.id);\n', 'QPSV'],
  ['r2.expire.retired', E, '    retired.delete(entity);\n  }\n  function listed', '  }\n  function listed', 'QPSV'],
  ['r2.a0.update-delete', A0, '    if(actor.update && !actor.update(NO_STATE))return false;\n', '', 'QP'],
  ['r2.a0.update-has', A0, 'if(actor.update && !actor.update(NO_STATE))', 'if(false && !actor.update(NO_STATE))', 'QP'],
  ['r2.a0.update-neg', A0, 'if(actor.update && !actor.update(NO_STATE))', 'if(actor.update && actor.update(NO_STATE))', 'QP'],
  ['r2.view.slotY-moved', V, 'if (slotY[slot] !== entity.y) moved = true;', 'if (false) moved = true;', 'VLTIQP'],
  ['r2.view.slotY-sort', V, '{ slotOf.set(slots[i].identity, i); slotY[i] = slots[i].y; }', '{ slotOf.set(slots[i].identity, i); }', 'VLTIQP'],
  ['r2.view.slotY-read', V, 'if (slotY[slot] !== entity.y) moved = true;', 'if (slots[slot].y !== entity.y) moved = true;', 'VLTIQP'],
  // PR #618 review (E:/codex-task-data/g211-pr618-review/mut/mutants.mjs), the review's killing suite first; R2 re-anchored own.*, step.active, values.*
  ['r.adapter.origin.zero', A, 'const ORIGIN = Number.isFinite(globalThis.performance?.timeOrigin) ? globalThis.performance.timeOrigin : 0;', 'const ORIGIN = 0;', 'QPFV'],
  ['r.adapter.origin.cond', A, 'Number.isFinite(globalThis.performance?.timeOrigin) ?', '!Number.isFinite(globalThis.performance?.timeOrigin) ?', 'QPFV'],
  ['r.adapter.epochOf', A, 'export const epochOf = t => ORIGIN + t;', 'export const epochOf = t => t;', 'QPFV'],
  ['r.adapter.clockNow', A, 'export const clockNow = () => clock.local;', 'export const clockNow = () => clock.server;', 'QPFV'],
  ['r.adapter.Renderer.tick', A, 'get tick() { return clock.local; }', 'get tick() { return clock.server; }', 'QPFV'],
  ['r.adapter.Session.serverTick', A, 'get serverTick() { return clock.server; }', 'get serverTick() { return clock.local; }', 'QPFV'],
  ['r.adapter.DB.weaponAction-default', A, 'weapon?.attack ?? 0,', 'weapon?.attack ?? 1,', 'QPI'],
  ['r.adapter.DB.weaponAction-optional', A, 'getWeaponAction: weapon => weapon?.attack', 'getWeaponAction: weapon => weapon.attack', 'QPI'],
  ['r.adapter.DB.attackSlice-optional', A, 'weapon?.slice ?? null', 'weapon.slice ?? null', 'QPI'],
  ['r.adapter.EntityManager.get-optional', A, 'get: id => registry?.get(id)', 'get: id => registry.get(id)', 'QPF'],
  ['r.adapter.bindEntity.entity', A, 'Entity = EntityClass; entityAction = actionInit;', 'entityAction = actionInit;', 'QPF'],
  ['r.adapter.bindEntity.action', A, 'Entity = EntityClass; entityAction = actionInit;', 'Entity = EntityClass;', 'QPF'],
  ['r.adapter.withStore.bind-registry', A, '  registry = map; Session.Entity = self; cells = source;', '  Session.Entity = self; cells = source;', 'QPF'],
  ['r.adapter.withStore.bind-cells', A, '  registry = map; Session.Entity = self; cells = source;', '  registry = map; Session.Entity = self;', 'QPF'],
  ['r.adapter.withStore.restore-registry', A, 'finally { registry = was; Session.Entity = wasSelf; cells = wasCells; }', 'finally { Session.Entity = wasSelf; cells = wasCells; }', 'QPF'],
  ['r.adapter.withStore.restore-self', A, 'finally { registry = was; Session.Entity = wasSelf; cells = wasCells; }', 'finally { registry = was; cells = wasCells; }', 'QPF'],
  ['r.adapter.currentGat.optional', A, 'const gat = cells?.();', 'const gat = cells();', 'QPF'],
  ['r.adapter.withServerStart.set-y', A, '  straight = true; straightX = fx; straightY = fy;', '  straight = true; straightX = fx;', 'QPF'],
  ['r.adapter.withServerStart.set-flag', A, '  straight = true; straightX = fx; straightY = fy;', '  straightX = fx; straightY = fy;', 'QPF'],
  ['r.adapter.search.count', A, '    counts.searches++;\n', '', 'QPF'],
  ['r.adapter.search.setGat', A, '    LegacyPathFinding.setGat(gat);\n', '', 'QPF'],
  ['r.adapter.search.window-in-y', A, 'y0 - oy, x1 - ox, y1 - oy', 'y0, x1 - ox, y1', 'QPF'],
  ['r.adapter.search.window-out-y', A, 'out[i + 1] += oy;', '', 'QPF'],
  ['r.adapter.search.window-out-bound', A, 'i < total * 2; i += 2', 'i < total * 2 - 2; i += 2', 'QPF'],
  ['r.adapter.search.straight-x', A, 'if (!total && straight && x0 === straightX && y0 === straightY)', 'if (!total && straight && y0 === straightY)', 'QPF'],
  ['r.adapter.search.straight-x-neg', A, 'x0 === straightX && y0', 'x0 !== straightX && y0', 'QPF'],
  ['r.adapter.search.straight-count', A, 'counts.straightWalks++; }', '}', 'QPF'],
  ['r.adapter.setActView.min', A, 'Math.max(1, Math.floor(frames) || 1)', '(Math.floor(frames) || 1)', 'QPF'],
  ['r.adapter.setActView.finite', A, 'Number.isFinite(delayMs) && delayMs > 0', 'delayMs > 0', 'QPF'],
  ['r.entity.ctor.life', E, '    this.life = { hp: -1, hp_max: -1 };\n', '', 'QPV'],
  ['r.entity.ctor.sound', E, '    this.sound = NO_SOUND;\n', '', 'QPV'],
  ['r.entity.ctor.files', E, '    this.files = NO_FILES;\n', '', 'QPV'],
  ['r.entity.ctor.position', E, 'this.position = new Float32Array(3);', 'this.position = [0, 0, 0];', 'QPFV'],
  ['r.entity.job.set', E, 'set job(value) { this._job = value; }', 'set job(value) { }', 'MQPV'],
  ['r.entity.dir.getter', E, 'get dir() { return this.direction; }', 'get dir() { return 0; }', 'VQPI'],
  ['r.entity.attack.hand-neg', E, 'cue.hand === \'left\'', 'cue.hand !== \'left\'', 'QPV'],
  ['r.entity.attack.leftDamage-neg', E, 'leftDamage: left ? 1 : 0', 'leftDamage: left ? 0 : 1', 'QPV'],
  ['r.entity.skill.weapon-optional', E, 'const action = this.weapon?.skill;', 'const action = this.weapon.skill;', 'QPVI'],
  ['r.entity.skill.nextDelay', E, 'delay: Renderer.tick + hold', 'delay: hold', 'QPV'],
  ['r.entity.skill.next-action', E, 'action: this.ACTION.IDLE, frame: 0, repeat: true', 'action: this.ACTION.SIT, frame: 0, repeat: true', 'QPV'],
  ['r.entity.frame.tick', E, 'clockNow() - this.animation.tick);', 'clockNow());', 'QPVI'],
  ['r.entity.frame.type', E, 'setActView(frames, delayMs), type,', 'setActView(frames, delayMs), \'body\',', 'HQPVI'],
  ['r.entity.proto.lookTo', E, 'OdinEntity.prototype.lookTo = lookTo;\n', '', 'QPV'],
  ['r.entity.bind', E, 'bindEntity(OdinEntity, initAction);\n', '', 'QPV'],
  ['r.store.own.dir', E, 'entity.lv = event.lv; entity.src = event.src;', 'entity.lv = event.lv; entity.dir = event.dir; entity.src = event.src;', 'QPSV'],
  ['r.store.own.xy', E, 'entity.lv = event.lv; entity.src = event.src;', 'entity.lv = event.lv; entity.x = event.x; entity.y = event.y; entity.src = event.src;', 'QPCSVDW'],
  ['r.store.own.w', E, 'entity.lv = event.lv; entity.src = event.src;', 'entity.lv = event.lv; entity.w = event.w; entity.src = event.src;', 'QPCSVDW'],
  ['r.store.speedOf.boundary', E, 'spd > 0 ? spd : undefined', 'spd >= 0 ? spd : undefined', 'CQPSVDW'],
  ['r.store.spam.job', E, '  pkt.job = cls;\n', '', 'SQPCVDW'],
  ['r.store.spam.moveStart', E, 'pkt.moveStartTime = t0; ', '', 'QPCSVDW'],
  ['r.store.spam.posdir-dir', E, 'pkt.PosDir = [event.x, event.y, event.dir];', 'pkt.PosDir = [event.x, event.y, 0];', 'QPCSVDW'],
  ['r.store.spam.state', E, 'pkt.state = event.st; }', '}', 'QPCSVDW'],
  ['r.store.reset.steppedAt', E, 'recovery = null; steppedAt = null;', 'recovery = null;', 'QPFCSVDW'],
  ['r.store.at2local', E, 'const at2local = at => at + offset;', 'const at2local = at => at;', 'FQPV'],
  ['r.store.playAt.server', E, 'const playAt = at => setClock(at2local(at), at);', 'const playAt = at => setClock(at2local(at), 0);', 'QPFCSVDW'],
  ['r.store.enter.playAt', E, '    playAt(event.at);\n    const pkt', '    const pkt', 'QPFCSVDW'],
  ['r.store.enter.walkFrom-cond', E, 'entity.walkFrom = event.w ? event.at : null;', 'entity.walkFrom = event.at;', 'QPCSVDWI'],
  ['r.store.enter.look-keep', E, '[...event.look] : entity.look;', '[...event.look] : undefined;', 'QPCSVDWI'],
  ['r.store.enter.newbody-neg', E, 'if (entity && (entity.kd !== event.kd ||', 'if (entity && (entity.kd === event.kd ||', 'QPCSVDW'],
  ['r.store.base.reject', E, '    if (reason) { reject(reason); return false; }\n    reset();', '    reset();', 'QPFCSVDW'],
  ['r.store.base.reset', E, '    reset();\n    map = frame.map;', '    map = frame.map;', 'SQPFCVDW'],
  ['r.store.base.map', E, 'map = frame.map; selfId = frame.self.id;', 'selfId = frame.self.id;', 'FQPCSVDW'],
  ['r.store.base.selfId', E, 'map = frame.map; selfId = frame.self.id;', 'map = frame.map;', 'QPFCSVDW'],
  ['r.store.base.optional', E, 'validate({ ...frame?.self, e: \'in\', at: frame?.ts })', 'validate({ ...frame.self, e: \'in\', at: frame.ts })', 'QPFCSVDW'],
  ['r.store.move.playAt', E, '    playAt(event.at);\n    entity.walkFrom = event.at;', '    entity.walkFrom = event.at;', 'QPFCSVDW'],
  ['r.store.move.spd-neg', E, 'if (speed !== undefined) entity.spd = speed;', 'if (speed === undefined) entity.spd = speed;', 'CQPFSVDW'],
  ['r.store.move.self-neg', E, 'if (entity.id === selfId) {', 'if (entity.id !== selfId) {', 'QPFCSVDW'],
  ['r.store.move.walk-speed-neg', E, 'if (speed !== undefined) entity.walk.speed = speed;', 'if (speed === undefined) entity.walk.speed = speed;', 'QPFCSVDW'],
  ['r.store.move.own-from', E, 'legacy(ownWalk, { MoveData: [event.fx, event.fy, event.tx, event.ty]', 'legacy(ownWalk, { MoveData: [event.tx, event.ty, event.tx, event.ty]', 'QPFCSVDW'],
  ['r.store.move.own-t0', E, 'moveStartTime: event.t0 });', 'moveStartTime: event.at });', 'SQPFCVDW'],
  ['r.store.stop.playAt', E, '        playAt(event.at);\n        entity.walkFrom = null;', '        entity.walkFrom = null;', 'QPFCSVDW'],
  ['r.store.stop.walkFrom', E, '        entity.walkFrom = null;\n', '', 'QPFCSVDWI'],
  ['r.store.step.mark', E, '    steppedAt = at;\n', '', 'FQPCSVDW'],
  ['r.store.step.clock', E, '    steppedAt = at;\n    setClock(at2local(at), at);', '    steppedAt = at;', 'QPFCSVDW'],
  ['r.store.step.focus-self', E, 'if (cells && self && map) cells.focus(', 'if (cells && map) cells.focus(', 'QPF'],
  ['r.store.step.focus-map', E, 'if (cells && self && map) cells.focus(', 'if (cells && self) cells.focus(', 'QPF'],
  ['r.store.step.focus-xy', E, 'cells.focus(map, self.position[0], self.position[1]);', 'cells.focus(map, self.position[1], self.position[0]);', 'QPF'],
  ['r.store.step.active', E, '    active.forEach(frame);\n    retired.forEach(frame);', '    retired.forEach(frame);', 'QPFCSVDW'],
  ['r.store.frame.save-flag', E, 'if (animation.save && animation.delay < clockNow())', 'if (animation.delay < clockNow())', 'QPFCSVDW'],
  ['r.store.frame.save-boundary', E, 'animation.delay < clockNow()', 'animation.delay <= clockNow()', 'MQPFCSVDW'],
  ['r.store.actionName.death-boundary', E, 'at >= entity.deathAt) return', 'at > entity.deathAt) return', 'SQPFCVDW'],
  ['r.store.actionName.sit-neg', E, 'entity.action === entity.ACTION.SIT ? \'sit\'', 'entity.action !== entity.ACTION.SIT ? \'sit\'', 'SQPFCVDW'],
  ['r.store.actionName.die-neg', E, 'return entity.action === entity.ACTION.DIE ? \'die\'', 'return entity.action !== entity.ACTION.DIE ? \'die\'', 'SQPFCVDW'],
  ['r.store.values.walked', E, 'row.walked = entity.walk.dist;', 'row.walked = 0;', 'SQPFCVDW'],
  ['r.store.values.identity', E, '    row.identity = entity;\n', '', 'QPFCSVDWI'],
  ['r.store.values.y', E, 'row.y = entity.position[1];', 'row.y = entity.position[0];', 'QPFCSVDW'],
  ['r.store.values.walking-neg', E, 'row.walking = entity.action === entity.ACTION.WALK;', 'row.walking = entity.action !== entity.ACTION.WALK;', 'QPFCSVDW'],
  ['r.store.values.now', E, 'rowNow = clockNow();', 'rowNow = rowAt;', 'VQPFCSDW'],
  ['r.view.onScreen.id-neg', V, 'present?.find(entity => entity.id === id)', 'present?.find(entity => entity.id !== id)', 'QPVI'],
  ['r.view.onCue.target-null', V, 'target = onScreen(facts.t);', 'target = null;', 'QPVI'],
  ['r.view.onCue.skill-neg', V, 'if (cue.action === \'skill\') source?.odinSkill', 'if (cue.action !== \'skill\') source?.odinSkill', 'QPVI'],
  ['r.view.onCue.hurt-cond', V, '} else if (cue.kind === \'hurt\') onScreen', '} else if (cue.kind !== \'motion\') onScreen', 'QPVI'],
  ['r.view.onCue.hurt-entity', V, 'onScreen(cue.entity)?.odinHurt?.(cue);', 'onScreen(facts.s)?.odinHurt?.(cue);', 'QPVI'],
  ['r.view.forget.present', V, 'slots.length = 0; present = null;', 'slots.length = 0;', 'TQPVI'],
  ['r.view.walkFrom.boundary', V, 'entity.identity.walkFrom >= motion.from', 'entity.identity.walkFrom > motion.from', 'TQPVI'],
  ['r.view.walkFrom.delete', V, 'if (motion && entity.identity.walkFrom >= motion.from) {', 'if (false) {', 'LQPVI'],
  ['r.view.present.only-drawn', V, '      present = entities; // in sight', '      if (self && cell) present = entities; // in sight', 'QPVI'],
  ['r.combat.paintHero.fallback-entity', CV, 'heroArgs.action=showcaseAction(entity);heroArgs.entity=entity;', 'heroArgs.action=showcaseAction(entity);heroArgs.entity=null;', 'QPIV'],
  ['r.combat.paintHero.fallback-action', CV, 'heroArgs.action=showcaseAction(entity);', 'heroArgs.action=\'stand\';', 'QPIV'],
  ['r.combat.paintHero.painted-cond', CV, 'const painted=hero?.draw(ctx,t,position,entity)===true;', 'const painted=hero?.draw(ctx,t,position,entity)!==false;', 'QPIV'],
  ['r.combat.onCue.world', CV, '    world.onCue(cue); // the hero', '    // the hero', 'IQPV'],
  ['r.combat.showcase.default', CV, '\'attack\':\'stand\';', '\'attack\':\'walk\';', 'QPIV'],
  ['r.eye.entityFrame.delay', EYE, 'Number(asset.delay) || 0, type, t)', '0, type, t)', 'H'],
  ['r.eye.entityFrame.type', EYE, 'Number(asset.delay) || 0, type, t)', 'Number(asset.delay) || 0, \'body\', t)', 'H'],
  ['r.eye.hero.anchor-dir', EYE, 'h.anchor(asset, body, dir, layerFrame, frame)', 'h.anchor(asset, body, 0, layerFrame, frame)', 'H'],
  ['r.eye.hero.layer-asset', EYE, 'entityFrame(entity, asset, dir, HEAD_LAYERS', 'entityFrame(entity, body, dir, HEAD_LAYERS', 'H'],
  ['r.eye.hero.dir-none', EYE, 'const dir = entity ? entity.direction : 0,', 'const dir = entity ? entity.direction : 2,', 'H'],
  ['r.a0.swing.attack-max', A0, 'Math.max(0,ATTACKS.indexOf(Math.floor(attack.action/8)))', 'ATTACKS.indexOf(Math.floor(attack.action/8))', 'QPI'],
  ['r.a0.swing.frame', A0, 'frame:attack.frame??0', 'frame:0', 'QPI'],
  ['r.a0.swing.length', A0, 'length:attack.length})', 'length:1})', 'QPI'],
  ['r.a0.draw.cadence-fallback', A0, 'ready.cadence[action+dir] ?? ready.cadence[dir];', 'ready.cadence[action+dir];', 'QPI'],
  ['r.a0.ATTACKS', A0, 'const ATTACKS=[5,10,11];', 'const ATTACKS=[5,11,10];', 'QPI'],
  ['r.a0.swing.skill-floor', A0, 'skill:Math.floor(skill.action/8)}', 'skill:skill.action}', 'QPI'],
  ['r.link.cells.fetch', L, 'cells = createOdinMapCells({ fetch: mapCellsFetch, diagnose', 'cells = createOdinMapCells({ diagnose', 'F'],
  ['r.link.diagnostics.mapCells', L, 'mapCells: cells?.state() ?? null,', 'mapCells: null,', 'F'],
  ['r.link.diagnostics.fallback', L, 'mapCellsFallback: cellsFallback }', 'mapCellsFallback: null }', 'F'],
  ['r.link.fallback.reason', L, 'cellsFallback = { map: detail.map, reason: detail.reason };', 'cellsFallback = { map: detail.map };', 'F'],
  ['r.link.fallback.trace-count', L, '{ traced.map_cells_fallback += 1; trace(', '{ trace(', 'F'],
  ['r.link.fallback.trace-bound', L, 'traced.map_cells_fallback < TRACE_LIMIT)', 'traced.map_cells_fallback <= TRACE_LIMIT)', 'F'],
  ['r.rift.base.focus-xy', R, 'cells?.focus(frame.map, frame.self.x, frame.self.y);', 'cells?.focus(frame.map, frame.self.y, frame.self.x);', 'QPF'],
  ['r.rift.base.focus-optional', R, 'cells?.focus(frame.map, frame.self.x, frame.self.y);', 'cells.focus(frame.map, frame.self.x, frame.self.y);', 'RF'],
  ['r.rift.setTime.args', R, 'store.setTime(localTime, at);', 'store.setTime(at, at);', 'F'],
  // G8L-211 walk-resume MINOR-1: a mv the picture has already passed arrives at the frame that applies it (test-g211-odin-entity-port-r2 late-mv)
  ['late.move.delete', E, '    if (steppedAt !== null && event.at < steppedAt) playAt(Math.max(steppedAt, frameAt));\n', '', 'Q'],
  ['late.move.back-to-event-at', E, 'playAt(Math.max(steppedAt, frameAt));', 'playAt(event.at);', 'Q'],
  ['late.move.never', E, 'if (steppedAt !== null && event.at < steppedAt) playAt(', 'if (false) playAt(', 'Q'],
  ['late.move.always', E, 'if (steppedAt !== null && event.at < steppedAt) playAt(', 'if (steppedAt !== null) playAt(', 'Q'],
  ['late.move.nothing-drawn', E, 'if (steppedAt !== null && event.at < steppedAt) playAt(', 'if (event.at < steppedAt) playAt(', 'Q'],
  ['late.move.boundary', E, 'if (steppedAt !== null && event.at < steppedAt) playAt(', 'if (steppedAt !== null && event.at <= steppedAt) playAt(', 'Q'],
  ['late.move.inverted', E, 'if (steppedAt !== null && event.at < steppedAt) playAt(', 'if (steppedAt !== null && event.at >= steppedAt) playAt(', 'Q'],
  ['late.move.walking-only', E, 'if (steppedAt !== null && event.at < steppedAt) playAt(', 'if (entity.walk.total > 0 && steppedAt !== null && event.at < steppedAt) playAt(', 'Q'],
  ['late.move.standing-only', E, 'if (steppedAt !== null && event.at < steppedAt) playAt(', 'if (entity.walk.total === 0 && steppedAt !== null && event.at < steppedAt) playAt(', 'Q'],
  ['late.move.last-drawn-only', E, 'playAt(Math.max(steppedAt, frameAt));', 'playAt(steppedAt);', 'Q'],
  ['late.move.frame-only', E, 'playAt(Math.max(steppedAt, frameAt));', 'playAt(frameAt);', 'Q'],
  ['late.move.min', E, 'playAt(Math.max(steppedAt, frameAt));', 'playAt(Math.min(steppedAt, frameAt));', 'Q'],
  ['late.setTime.frame-delete', E, '    if (Number.isFinite(localTime) && Number.isFinite(at)) frameAt = at;\n', '', 'Q'],
  ['late.setTime.frame-guard', E, 'if (Number.isFinite(localTime) && Number.isFinite(at)) frameAt = at;', 'frameAt = at;', 'Q'],
  ['late.setTime.frame-local', E, 'if (Number.isFinite(localTime) && Number.isFinite(at)) frameAt = at;', 'if (Number.isFinite(at)) frameAt = at;', 'Q'],
  ['late.setTime.frame-at', E, 'if (Number.isFinite(localTime) && Number.isFinite(at)) frameAt = at;', 'if (Number.isFinite(localTime)) frameAt = at;', 'Q'],
  ['late.setTime.frame-local-time', E, 'if (Number.isFinite(localTime) && Number.isFinite(at)) frameAt = at;', 'if (Number.isFinite(localTime) && Number.isFinite(at)) frameAt = localTime;', 'Q'],
  // PR #626 review (9433675d8) MINOR-1..3: the frame's at goes down with the server clock, a reset clears it, and it starts as no frame
  ['late.setTime.frame-max', E, 'if (Number.isFinite(localTime) && Number.isFinite(at)) frameAt = at;', 'if (Number.isFinite(localTime) && Number.isFinite(at)) frameAt = Math.max(frameAt, at);', 'Q'],
  ['late.reset.frame-delete', E, '    frameAt = -Infinity; // the cleared picture', '    // the cleared picture', 'Q'],
  ['late.reset.frame-zero', E, '    frameAt = -Infinity; // the cleared picture', '    frameAt = 0; // the cleared picture', 'Q'],
  ['late.init.zero', E, 'let frameAt = -Infinity;', 'let frameAt = 0;', 'Q'],
];

// MUT-TABLE §4a (review of 8199e8b8c): equivalent at every public entry, so not run here. Counter-evidence on this head, with and without
// each: the task folder's logs/r2/equiv-<head>.log (tools/r2-equiv/run-equiv.mjs: the review's diff / a0 probes plus an eye probe; inputs carry
// prototype keys, null and undefined). The review's reasons, row by row: MUT-TABLE.md §4a.
export const EQUIVALENT = [
  ['r.adapter.EntityManager.add-optional', A, 'add(entity) { registry?.set(', 'add(entity) { registry.set(', 'QPF'],
  ['r.adapter.withStore.restore-cells', A, 'finally { registry = was; Session.Entity = wasSelf; cells = wasCells; }', 'finally { registry = was; Session.Entity = wasSelf; }', 'QPF'],
  ['r.adapter.currentGat.cache', A, 'fallback ??= Object.freeze(', 'fallback = Object.freeze(', 'QPF'],
  ['r.adapter.currentGat.walkable', A, '.fill(Altitude.TYPE.WALKABLE | Altitude.TYPE.SNIPABLE)', '.fill(0)', 'QPF'],
  ['r.adapter.withServerStart.restore-flag', A, 'finally { straight = was; straightX = wasX; straightY = wasY; }', 'finally { straightX = wasX; straightY = wasY; }', 'QPF'],
  ['r.adapter.search.straight-flag', A, 'if (!total && straight && x0 === straightX', 'if (!total && x0 === straightX', 'QPF'],
  ['r.adapter.setActView.boundary', A, 'delayMs > 0 ? delayMs : 0', 'delayMs >= 0 ? delayMs : 0', 'QPF'],
  ['r.store.step.self-null', E, 'const self = selfId === null ? null : active.get(selfId);', 'const self = active.get(selfId);', 'QPF'],
  ['r.store.actionName.death-defined', E, 'if (entity.deathAt !== undefined && at >= entity.deathAt)', 'if (at >= entity.deathAt)', 'QPFCSVDW'],
  ['r.eye.entityFrame.min', EYE, 'entity.odinFrame(Math.max(1, Number(asset.frameCounts?.[dir]) || 1),', 'entity.odinFrame(Number(asset.frameCounts?.[dir]) || 1,', 'QPH'],
  ['r.eye.entityFrame.nullish', EYE, 'type, t) ?? 0; }', 'type, t); }', 'QPH'],
  ['r.a0.arm.same', A0, 'if(swing && entity.weapon!==swing)', 'if(swing)', 'QPI'],
  ['r.a0.draw.destroyed', A0, 'if(destroyed || !ready || !entity)', 'if(!ready || !entity)', 'QPI'],
];

const only = process.env.MUT_ONLY ? new RegExp(process.env.MUT_ONLY) : null;
function run(command, args, env) {
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd: ROOT, env, windowsHide: true, shell: process.platform === 'win32' && command === 'npx' });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const timer = setTimeout(() => { child.kill(); output += '\nTIMEOUT'; }, 240000);
    child.on('close', status => { clearTimeout(timer); resolve({ status, output: plain(output) }); });
  });
}
// CI's runner colours vitest's summary (`Tests \x1b[22m \x1b[1m\x1b[31m3 failed`, PR #618 review R1 MAJOR-5): read the text without colour.
// eslint-disable-next-line no-control-regex
export const plain = output => output.replace(/\x1b\[[0-9;]*m/g, '');
async function suite(key, [, file, from, to]) {
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024', NO_COLOR: '1' };
  delete env.NODE_TEST_CONTEXT;
  delete env.FORCE_COLOR;
  if (key === 'H') return run('npx', ['vitest', 'run', SUITES.H], { ...env, ODIN_P1_EYE_MUTANT: JSON.stringify([file, from, to]) });
  return run(process.execPath, ['--import', HOOK, SUITES[key]], { ...env, ODIN_P1_MUTANT: JSON.stringify([file, from, to]) });
}
// A suite's own per-test failure: vitest's summary, node:test's not ok / ✖.
const testFailed = (output, key) => (key === 'H' ? /Tests\s+\d+ failed/.test(plain(output)) : /^\s*(?:not ok \d+|✖ )/m.test(plain(output)));
// Killed: a public-entry test failed (an assertion, or the code under test threw); never a tool error, a syntax error or a timeout.
const killedBy = ({ status, output }, key) => status !== 0 && !/MUTATION_TOOL_ERROR|TIMEOUT|SyntaxError/.test(output) && testFailed(output, key);
// KILLED, PASSED (the suite stayed green), or INVALID: vitest exited non-zero with no failed test to show for it (it never ran the cases),
// which says nothing about the mutant either way.
export function verdict(result, key) {
  if (killedBy(result, key)) return 'KILLED';
  if (key === 'H' && result.status !== 0) return 'INVALID';
  return 'PASSED';
}

describe('G8L-211 P1 mutants', { concurrency: 2 }, () => {
  test('every mutant names its own file and suites', () => {
    assert.equal(new Set(MUTANTS.map(m => m[0])).size, MUTANTS.length);
    for (const m of MUTANTS) assert.ok(m[4].length > 0 && m[4].split('').every(k => k in SUITES), m[0]);
  });
  // PR #618 review R1 MAJOR-5: CI's lane a judged 12 eye rows SURVIVED (H:1) on a summary it could not read through the colour codes.
  test('the verdict reads vitest\'s summary with or without colour, and calls a non-zero vitest with no failed test INVALID', () => {
    const coloured = ' \x1b[2m Test Files \x1b[22m \x1b[1m\x1b[31m1 failed\x1b[39m\x1b[22m\x1b[90m (1)\x1b[39m\n\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[31m3 failed\x1b[39m\x1b[22m\x1b[2m | \x1b[22m\x1b[1m\x1b[32m1 passed\x1b[39m\x1b[22m\x1b[90m (4)\x1b[39m\n';
    assert.equal(verdict({ status: 1, output: coloured }, 'H'), 'KILLED');
    assert.equal(verdict({ status: 1, output: plain(coloured) }, 'H'), 'KILLED');
    assert.equal(verdict({ status: 1, output: 'Error: [vitest-pool]: Timeout starting forks runner.\n' }, 'H'), 'INVALID');
    assert.equal(verdict({ status: 1, output: `${coloured}MUTATION_TOOL_ERROR anchor not unique` }, 'H'), 'INVALID');
    assert.equal(verdict({ status: 0, output: '      Tests  4 passed (4)\n' }, 'H'), 'PASSED');
    assert.equal(verdict({ status: 1, output: '\x1b[31m✖ a case\x1b[39m\n' }, 'P'), 'KILLED');
    assert.equal(verdict({ status: 1, output: 'TIMEOUT' }, 'P'), 'PASSED');
  });
  test('every equivalent mutant is out of the run and still names one place in this head', async () => {
    const { readFile } = await import('node:fs/promises');
    const ids = new Set(MUTANTS.map(m => m[0]));
    for (const [id, file, from] of EQUIVALENT) {
      assert.equal(ids.has(id), false, id);
      const source = await readFile(new URL(`ops/ro-stack/dashboard/${file}`, ROOT), 'utf8');
      assert.equal(source.split(from).length - 1, 1, id);
    }
  });
  for (const mutant of MUTANTS) {
    if (only && !only.test(mutant[0])) continue;
    test(`mutant ${mutant[0]} is killed`, { timeout: 600000 }, async () => {
      const results = [];
      let last = null;
      for (const key of mutant[4].split('')) {
        const result = await suite(key, mutant);
        if (key !== 'H') assert.match(result.output, /MUTATION_APPLIED/, `${mutant[0]}: not applied\n${result.output.slice(-2000)}`);
        assert.doesNotMatch(result.output, /MUTATION_TOOL_ERROR/, result.output.slice(-2000));
        results.push(`${key}:${result.status}`);
        const outcome = verdict(result, key);
        if (outcome === 'KILLED') { console.log(`MUTANT ${mutant[0]} KILLED by ${SUITES[key]} (rc=${result.status})`); return; }
        if (outcome === 'INVALID') {
          console.log(`MUTANT ${mutant[0]} INVALID (${results.join(' ')})`);
          assert.fail(`${mutant[0]} INVALID: ${SUITES[key]} exited ${result.status} with no failed test\n${result.output.slice(-2000)}`);
        }
        last = result;
      }
      console.log(`MUTANT ${mutant[0]} SURVIVED (${results.join(' ')})`);
      assert.fail(`${mutant[0]} survived ${results.join(' ')}\n${last?.output.slice(-2000) ?? ''}`);
    });
  }
});
