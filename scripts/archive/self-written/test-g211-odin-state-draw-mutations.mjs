// G8L-211 S16-B: every judgement and comparison of the functions S16-B changed, one line deleted and one condition changed, each reached from a
// public entry: the lane (rift-core createTimeline + createSightStates), the scene (createOdinSightView), the mounted eye (roOdinEye.mount) and,
// for the link and app.js, the shipped page in a real browser (test-g211-odin-state-draw-browser.mjs; its fixture server reads each dashboard
// file through fs, so the same in-memory hook mutates what the page loads).
// Mutants live in memory (registerHooks, readFileSync and fs.promises.readFile), never in the product tree. Two run at a time, each with its
// own time limit and an RSS watchdog (> 2 GB: killed, MEMHOG, INVALID). KILLED is a case that failed against an applied mutant; anything else
// (a crash, a timeout, a mutant not applied) says nothing about the mutant and leaves the table red.
// A pull request that touched no input prints SKIP_NOT_TOUCHED (lib/mutation-scope.mjs); a push to main always runs.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { freemem } from 'node:os';
import { before, describe, it, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scopeDecision } from './lib/mutation-scope.mjs';
import '../ops/ro-stack/dashboard/odin-state-tables.generated.js';
import { stateCues } from '../ops/ro-stack/dashboard/odin-state-cues.mjs';

const REPO = fileURLToPath(new URL('../', import.meta.url));
const DRAW = 'scripts/test-g211-odin-state-draw.mjs', LIFE = 'scripts/test-g211-odin-state-draw-life.mjs', PERF = 'scripts/test-g211-odin-state-draw-perf.mjs', PAGE = 'scripts/test-g211-odin-state-draw-browser.mjs';
const SUITES = [DRAW, LIFE, PERF, PAGE];
const dash = name => new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url);
const S = 'odin-sight-states.mjs', V = 'archive/self-written/odin-sight-view.mjs', CORE = 'rift-viewer/rift-core.js', LINK = 'odin-sight-link.mjs', APP = 'app.js', EYE = 'odin-eye.js', FX = 'archive/self-written/odin-fx-engine.mjs';
// The suites that load each file: a suite that never loads it can neither kill nor clear a mutant.
const RUN_BY = { [S]: [DRAW, LIFE, PERF, PAGE], [V]: [DRAW, PERF, PAGE], [CORE]: [DRAW, LIFE, PERF, PAGE], [LINK]: [PAGE], [APP]: [PAGE], [EYE]: [DRAW, LIFE, PAGE], [FX]: [DRAW, LIFE, PAGE] };
// A row with a named killer runs only that suite and only its matching cases: R2 (review f748ac7be MAJOR-R1-1) wants the Legacy differential
// of onEntityVanish to kill the no-split mutant by itself. It needs the read-only Legacy snapshot, as that suite does.
const LEGACY = 'scripts/test-g211-odin-state-cues-legacy.mjs';
const LEGACY_MISSING = existsSync(`${(process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/')}/src/Engine/MapEngine/Entity.js`)
  ? false : 'the Legacy snapshot is not on this machine (ODIN_LEGACY_ROOT)';
const KILLER = { 'vanish: no reason split, against the real onEntityVanish': { suite: LEGACY, pattern: 'vanish reason' } };
export const INPUTS = ['package-lock.json', ...Object.keys(RUN_BY).map(name => `ops/ro-stack/dashboard/${name}`), 'ops/ro-stack/dashboard/odin-state-cues.mjs',
  'ops/ro-stack/dashboard/odin-state-tables.generated.js', 'ops/ro-stack/dashboard/odin-entities.js', ...SUITES, LEGACY, 'scripts/test-g211-odin-state-draw-mutations.mjs',
  'scripts/lib/odin-sight-browser.mjs', 'scripts/lib/odin-fx-fixture.mjs', 'scripts/lib/odin-state-lane.mjs', 'scripts/lib/odin-eye-alloc-meter.mjs', 'tests/ops/odin-eye-fixture.ts'];

export const MUTANTS = [
  // odin-sight-states.mjs blankCue / paint
  ['blankCue: a new cue starts hidden', S, 'alpha: 1, visible: true, pose: null', 'alpha: 1, visible: false, pose: null'],
  ['paint: virtue layer dropped', S, '* effect[c] * virtue[c]', '* effect[c]'],
  ['paint: alpha channel not multiplied', S, 'for (let c = 0; c < 4; c++)', 'for (let c = 0; c < 3; c++)'],
  ['paint: white test inverted', S, 'const white = color[0] === 1 &&', 'const white = color[0] !== 1 &&'],
  ['paint: blue ignored by the white test', S, ' && color[2] === 1;', ';'],
  ['paint: delete tint', S, "cue.tint = white ? null : `rgb(${Math.round(color[0] * 255)},${Math.round(color[1] * 255)},${Math.round(color[2] * 255)})`;", ''],
  ['paint: delete alpha', S, 'cue.alpha = color[3];', ''],
  // enqueue
  ['enqueue: delete the cap', S, 'if (queue.length >= MAX_QUEUED) { counts.dropped++; return; }', ''],
  ['enqueue: cap off by one', S, 'if (queue.length >= MAX_QUEUED)', 'if (queue.length > MAX_QUEUED)'],
  // take
  ["take: tint kind inverted", S, "if (cue.kind === 'tint') continue;", "if (cue.kind !== 'tint') continue;"],
  ["take: tint not skipped", S, "if (cue.kind === 'tint') continue;", "if (false) continue;"],
  ["take: delete visibility", S, "else if (cue.kind === 'visibility') entity.cue.visible = cue.visible;", "else if (cue.kind === 'visibility') { }"],
  ["take: DIE taken as a pose", S, "if (cue.action !== 'DIE') {", "if (true) {"],
  ["take: DIE test inverted", S, "if (cue.action !== 'DIE') {", "if (cue.action === 'DIE') {"],
  ["take: pose always plays", S, "play: cue.play !== false", "play: true"],
  ["take: pose never repeats", S, "repeat: cue.repeat !== false", "repeat: false"],
  ["take: pose frame wrong", S, "frame: cue.frame,", "frame: 1,"],
  ["take: a pose keeps the stop", S, "entity.cue.still = 0; } }", "} }"],
  ["take: animation stop inverted", S, "entity.cue.still = cue.play ? 0 : ++seq;", "entity.cue.still = cue.play ? ++seq : 0;"],
  ["take: delete animation", S, "else if (cue.kind === 'animation') entity.cue.still = cue.play ? 0 : ++seq;", "else if (cue.kind === 'animation') { }"],
  ["take: delete intravision", S, "else if (cue.kind === 'intravision') sight = cue.value;", "else if (cue.kind === 'intravision') { }"],
  ["take: delete undrawn skip", S, "else if (!cue.draw) counts.skipped[cue.reason] = (counts.skipped[cue.reason] ?? 0) + 1;", ""],
  ["take: undrawn test inverted", S, "else if (!cue.draw) counts", "else if (cue.draw) counts"],
  ["take: sounds not queued", S, "else if (cue.kind === 'effect' || cue.kind === 'sound') enqueue", "else if (cue.kind === 'effect') enqueue"],
  ["take: effects not queued", S, "else if (cue.kind === 'effect' || cue.kind === 'sound') enqueue", "else if (cue.kind === 'sound') enqueue"],
  ["take: delete no-painter count", S, "else counts.skipped['no-painter'] = (counts.skipped['no-painter'] ?? 0) + 1;", ""],
  ["take: paint unguarded", S, "    if (entity) paint(entity.cue);\n", "    paint(entity.cue);\n"],
  ["take: delete paint", S, "    if (entity) paint(entity.cue);\n", ""],
  ["run: state on no entity", S, "if (entity) (entity.cue ??= blankCue()).state = result.state;", "if (true) (entity.cue ??= blankCue()).state = result.state;"],
  ["run: delete state write", S, "if (entity) (entity.cue ??= blankCue()).state = result.state;", ""],
  ["run: cue never created", S, "(entity.cue ??= blankCue()).state", "entity.cue.state"],
  ["run: attack speed ignored", S, "if (result.attackSpeed) store.get", "if (false) store.get"],
  ["run: attack speed test dropped", S, "if (result.attackSpeed) store.get(result.attackSpeed.id)", "store.get(result.attackSpeed?.id)"],
  ["run: delete take", S, "    take(entity, result, at, event.e === 'in');\n", ""],
  ["run: every event an entry", S, "take(entity, result, at, event.e === 'in');", "take(entity, result, at, true);"],
  ["run: entry test inverted", S, "take(entity, result, at, event.e === 'in');", "take(entity, result, at, event.e !== 'in');"],
  ["take: entry never kept", S, "repeat: cue.repeat !== false, at, entry };", "repeat: cue.repeat !== false, at, entry: false };"],
  ["take: every pose an entry", S, "repeat: cue.repeat !== false, at, entry };", "repeat: cue.repeat !== false, at, entry: true };"],
  ["run: delete applied count", S, "    counts.applied++;\n", ""],
  ["refreshAll: delete run", S, "for (const row of store.values(at)) run({ e: 'refresh', id: row.id }, row.identity, at);", ""],
  ['apply: delete store', S, '      store = lane;\n', ''],
  ['apply: frame test inverted', S, '      if (frame) {\n', '      if (!frame) {\n'],
  ['apply: base does not clear', S, '        enqueue({ clear: true });\n', ''],
  ["apply: base self not run", S, "        run({ ...frame.self, e: 'in' }, store.get(frame.self.id), frame.ts);", ""],
  ['apply: delete out', S, "if (e === 'out') { enqueue({ actor: event.id, why: event.why }); return; }", ''],
  ['apply: out reason not passed', S, 'enqueue({ actor: event.id, why: event.why })', 'enqueue({ actor: event.id })'],
  ['apply: out test inverted', S, "if (e === 'out') {", "if (e !== 'out') {"],
  ['apply: delete the kind filter', S, "if (e !== 'in' && e !== 'opt' && e !== 'sc' && e !== 'emo' && e !== 'act') return;", ''],
  ['apply: in filtered out', S, "if (e !== 'in' && e !== 'opt'", "if (e !== 'opt'"],
  ['apply: opt filtered out', S, "e !== 'in' && e !== 'opt' && e !== 'sc'", "e !== 'in' && e !== 'sc'"],
  ['apply: sc filtered out', S, "e !== 'opt' && e !== 'sc' && e !== 'emo'", "e !== 'opt' && e !== 'emo'"],
  ['apply: emo filtered out', S, "e !== 'sc' && e !== 'emo' && e !== 'act'", "e !== 'sc' && e !== 'act'"],
  ['apply: act filtered out', S, "e !== 'emo' && e !== 'act') return;", "e !== 'emo') return;"],
  ["apply: act runs on the source", S, "store.get(e === 'act' ? event.t : event.id)", "store.get(event.id)"],
  ["apply: delete the no-entity skip", S, "      if (!entity && e !== 'act') return;\n", ""],
  ["apply: an act on nobody skipped", S, "if (!entity && e !== 'act') return;", "if (!entity) return;"],
  ["apply: every non-act skipped", S, "if (!entity && e !== 'act') return;", "if (e !== 'act') return;"],
  ['apply: delete refresh', S, 'if (sight !== before) refreshAll(event.at);', ''],
  ['apply: refresh test inverted', S, 'if (sight !== before) refreshAll', 'if (sight === before) refreshAll'],
  // present
  ['present: delete the guard', S, 'if (!eye || !store) return;', ''],
  ['present: no-eye test dropped', S, 'if (!eye || !store) return;', 'if (!store) return;'],
  ['present: no-store test dropped', S, 'if (!eye || !store) return;', 'if (!eye) return;'],
  ['present: era test inverted', S, 'if (era !== lastEra) {', 'if (era === lastEra) {'],
  ['present: delete era', S, 'if (era !== lastEra) { lastEra = era; tokens.clear(); resume(view, t); }', ''],
  ['present: era not recorded', S, '{ lastEra = era; tokens.clear(); resume(view, t); }', '{ tokens.clear(); resume(view, t); }'],
  ['present: era keeps stale tokens', S, '{ lastEra = era; tokens.clear(); resume(view, t); }', '{ lastEra = era; resume(view, t); }'],
  ['present: era does not resume', S, '{ lastEra = era; tokens.clear(); resume(view, t); }', '{ lastEra = era; tokens.clear(); }'],
  ['present: level test inverted', S, 'if (lv !== lastLv) {', 'if (lv === lastLv) {'],
  ['present: level not recorded', S, '        lastLv = lv;\n', ''],
  ["present: self run unguarded", S, "if (self) run({ e: 'lv'", "run({ e: 'lv'"],
  ["present: delete self level run", S, "if (self) run({ e: 'lv', id: store.selfId, lv }, self, t);", ""],
  ["present: delete dropped-table stop", S, "      if (store.map === null) stopAll(eye, null);\n", ""],
  ["present: dropped-table test inverted", S, "if (store.map === null) stopAll(eye, null);", "if (store.map !== null) stopAll(eye, null);"],
  ["present: dropped-table stop before placing", S, "      for (let n = 0; n < queue.length; n++) place(eye, queue[n], t);\n      queue.length = 0;\n      // After what this frame placed: rift-core dropped its table without a base (an end frame, a rejected or over-budget lane), so Legacy's\n      // entities and their effects go with it. Nothing held, nothing to walk.\n      if (store.map === null) stopAll(eye, null);\n", "      if (store.map === null) stopAll(eye, null);\n      for (let n = 0; n < queue.length; n++) place(eye, queue[n], t);\n      queue.length = 0;\n      // After what this frame placed: rift-core dropped its table without a base (an end frame, a rejected or over-budget lane), so Legacy's\n      // entities and their effects go with it. Nothing held, nothing to walk.\n"],
  ["present: last item not placed", S, "for (let n = 0; n < queue.length; n++) place(eye, queue[n], t);", "for (let n = 0; n < queue.length - 1; n++) place(eye, queue[n], t);"],
  ["present: queue not emptied", S, "      queue.length = 0;\n      // After", "      // After"],
  // release / resume / stopAll
  ["release: queue kept", S, "release(eye) { queue.length = 0; if", "release(eye) { if"],
  ["release: nothing stopped", S, "if (eye) stopAll(eye, null); tokens.clear(); },", "tokens.clear(); },"],
  ["release: no-eye test dropped", S, "if (eye) stopAll(eye, null); tokens.clear(); },", "stopAll(eye, null); tokens.clear(); },"],
  ["release: tokens kept", S, "stopAll(eye, null); tokens.clear(); },", "stopAll(eye, null); },"],
  ["resume: no entity walked", S, 'for (const row of view.entities) {', 'for (const row of []) {'],
  ["resume: unguarded", S, "if (held) for (const key of Object.keys(held))", "for (const key of Object.keys(held))"],
  ["resume: delete enqueue", S, "enqueue({ cue: held[key], at: t, pc: row.identity.kd === 'pc' });", "{ }"],
  ["resume: a player's loop taken for a monster's", S, "at: t, pc: row.identity.kd === 'pc' });", "at: t, pc: false });"],
  ["resume: kind test inverted", S, "at: t, pc: row.identity.kd === 'pc' });", "at: t, pc: row.identity.kd !== 'pc' });"],
  ["take: a player's effect taken for a monster's", S, "enqueue({ cue, at, pc: entity?.kd === 'pc' });", "enqueue({ cue, at, pc: false });"],
  ["take: kind test inverted", S, "enqueue({ cue, at, pc: entity?.kd === 'pc' });", "enqueue({ cue, at, pc: entity?.kd !== 'pc' });"],
  ['stopAll: a clear stops nothing', S, 'if (prefix === null || key.startsWith(prefix))', 'if (key.startsWith(prefix))'],
  ['stopAll: an actor stops everything', S, 'if (prefix === null || key.startsWith(prefix))', 'if (true)'],
  ['stopAll: count any stop', S, 'if (prefix === null || key.startsWith(prefix)) { counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; tokens.delete(key); }', 'if (prefix === null || key.startsWith(prefix)) { counts.stopped += 1; eye.stop(held.token); tokens.delete(key); }'],
  ['stopAll: tokens kept', S, 'if (prefix === null || key.startsWith(prefix)) { counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; tokens.delete(key); }', 'if (prefix === null || key.startsWith(prefix)) { counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; }'],
  // vanish (Engine/MapEngine/Entity.js:328-370 by out.why, and the ownerless-loop rule)
  ['vanish: every reason ends all', S, '    if (why !== 1 && why !== 4) { stopAll(eye, prefix); return; }\n', "    { stopAll(eye, prefix); return; }\n"],
  ['vanish: no reason split, against the real onEntityVanish', S, '    if (why !== 1 && why !== 4) { stopAll(eye, prefix); return; }\n', '    stopAll(eye, prefix); return;\n'],
  ['vanish: delete the all-ends reasons', S, '    if (why !== 1 && why !== 4) { stopAll(eye, prefix); return; }\n', ''],
  ['vanish: reason test inverted', S, 'if (why !== 1 && why !== 4) {', 'if (why === 1 || why === 4) {'],
  ['vanish: DEAD ends all', S, 'if (why !== 1 && why !== 4) {', 'if (why !== 4) {'],
  ['vanish: TRICKDEAD ends all', S, 'if (why !== 1 && why !== 4) {', 'if (why !== 1) {'],
  ['vanish: other actors\' loops end', S, 'if (key.startsWith(prefix) && held.loop && !(why === 1 && held.pc)) {', 'if (held.loop && !(why === 1 && held.pc)) {'],
  ['vanish: a run with its own end ends too', S, 'if (key.startsWith(prefix) && held.loop && !(why === 1 && held.pc)) {', 'if (key.startsWith(prefix) && !(why === 1 && held.pc)) {'],
  ['vanish: a dead player loses its loops', S, 'if (key.startsWith(prefix) && held.loop && !(why === 1 && held.pc)) {', 'if (key.startsWith(prefix) && held.loop) {'],
  ['vanish: a dead monster keeps its loops', S, 'held.loop && !(why === 1 && held.pc)) {', 'held.loop && !held.pc) {'],
  ['vanish: TRICKDEAD keeps a player\'s loops', S, 'held.loop && !(why === 1 && held.pc)) {', 'held.loop && !(why === 1 || held.pc)) {'],
  ['vanish: a dead player is any entity', S, 'held.loop && !(why === 1 && held.pc)) {', 'held.loop && !(why === 1)) {'],
  ['vanish: count any stop', S, '      counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; tokens.delete(key);\n    }\n  }', '      counts.stopped += 1; eye.stop(held.token); tokens.delete(key);\n    }\n  }'],
  ['vanish: tokens kept', S, '      counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; tokens.delete(key);\n    }\n  }', '      counts.stopped += eye.stop(held.token) > 0 ? 1 : 0;\n    }\n  }'],
  // place
  ['place: delete clear', S, 'if (item.clear) { stopAll(eye, null); return; }', ''],
  ['place: delete actor stop', S, 'if (item.actor !== undefined && !item.cue) { vanish(eye, item.actor, item.why); return; }', ''],
  ['place: actor test inverted', S, 'if (item.actor !== undefined && !item.cue)', 'if (item.actor === undefined && !item.cue)'],
  ['place: delete sound', S, "if (cue.kind === 'sound') { eye.sound?.(cue.file, cue.actor, t); return; }", ''],
  ['place: sound test inverted', S, "if (cue.kind === 'sound') {", "if (cue.kind !== 'sound') {"],
  ['place: stop test inverted', S, "if (cue.op === 'stop') {", "if (cue.op !== 'stop') {"],
  ['place: delete stop', S, 'if (held !== undefined) { counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; tokens.delete(slot); }', ''],
  ['place: stop token test inverted', S, 'if (held !== undefined) { counts.stopped', 'if (held === undefined) { counts.stopped'],
  ['place: stopped token kept', S, 'counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; tokens.delete(slot); }', 'counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; }'],
  ['place: stop keeps the record', S, 'if (owner?.cue?.held) delete owner.cue.held[cue.key];', ''],
  ['place: one-shot test inverted', S, 'if (cue.oneShot) {', 'if (!cue.oneShot) {'],
  ['place: one-shot delay ignored', S, 't + (cue.delayMs ?? 0)', 't'],
  ['place: one-shot always counted placed', S, 'if (count > 0) counts.placed++; else counts.unplaced++;', 'counts.placed++;'],
  ['place: one-shot count test inverted', S, 'if (count > 0) counts.placed++;', 'if (count <= 0) counts.placed++;'],
  ['place: two of one key', S, 'if (old !== undefined) { eye.stop(old.token); tokens.delete(slot); }', ''],
  ['place: old test inverted', S, 'if (old !== undefined) { eye.stop(old.token);', 'if (old === undefined) { eye.stop(old?.token);'],
  ['place: aura99 not persistent', S, "cue.persistent || cue.source === 'aura99' ?", 'cue.persistent ?'],
  ['place: persistent row not persistent', S, "cue.persistent || cue.source === 'aura99' ?", "cue.source === 'aura99' ?", 'EQUIVALENT: no drawn effect cue is persistent (every status loop is a named STR), see the proof case'],
  ['place: nothing persistent', S, "cue.persistent || cue.source === 'aura99' ? { persistent: true } : { until: OPEN_ENDED }", '{ until: OPEN_ENDED }'],
  ['place: open end bounded', S, 'const OPEN_ENDED = Number.MAX_SAFE_INTEGER;', 'const OPEN_ENDED = 5000;'],
  ['place: token test dropped', S, "if (placed?.token) { tokens.set(slot, { token: placed.token, loop: life.persistent === true, pc: item.pc }); counts.placed++; } else counts.unplaced++;", "tokens.set(slot, { token: placed?.token, loop: life.persistent === true, pc: item.pc }); counts.placed++;"],
  ['place: token not kept', S, "if (placed?.token) { tokens.set(slot, { token: placed.token, loop: life.persistent === true, pc: item.pc });", 'if (placed?.token) {'],
  ['place: every held effect a loop', S, 'loop: life.persistent === true, pc: item.pc }', 'loop: true, pc: item.pc }'],
  ['place: no held effect a loop', S, 'loop: life.persistent === true, pc: item.pc }', 'loop: false, pc: item.pc }'],
  ['place: loop test inverted', S, 'loop: life.persistent === true, pc: item.pc }', 'loop: life.persistent !== true, pc: item.pc }'],
  ['place: every owner a player', S, 'loop: life.persistent === true, pc: item.pc }', 'loop: life.persistent === true, pc: true }'],
  ['place: no owner a player', S, 'loop: life.persistent === true, pc: item.pc }', 'loop: life.persistent === true, pc: false }'],
  // R1 judgement map (gates/r1/JUDGEMENT-MAP-*.txt): the cue walk and the previous state handed to S16-A
  ['take: no cue walked', S, 'for (const cue of result.cues) {', 'for (const cue of []) {'],
  ['run: prev unguarded', S, 'stateCues(event, entity?.cue?.state ?? null, context())', 'stateCues(event, entity.cue.state ?? null, context())'],
  ['run: prev fallback dropped', S, 'stateCues(event, entity?.cue?.state ?? null, context())', 'stateCues(event, entity?.cue?.state, context())', 'EQUIVALENT: S16-A takes null and undefined alike for "no state yet" (odin-state-cues.mjs stateCues / enter); see the differential proof case'],
  // The review's rows (REVIEW 2894bee05 MAJOR-2, extra-mutation-table): every judgement of the context, the stop count and eye.sound.
  ['X01 context: known always true', S, 'known: id => store.get(id) !== undefined', 'known: () => true'],
  ['X01b context: known test inverted', S, 'known: id => store.get(id) !== undefined', 'known: id => store.get(id) === undefined'],
  ['X02 context: attackSpeedOf never answers', S, 'attackSpeedOf: id => store.get(id)?.cue?.attackSpeed', 'attackSpeedOf: () => undefined'],
  ['X03 context: selfId dropped', S, 'selfId: store.selfId,', 'selfId: null,'],
  ['X04 context: selfLv dropped', S, 'selfLv: selfLv(), intravision', 'selfLv: null, intravision'],
  ['X05 context: intravision always false', S, 'intravision: sight, assets', 'intravision: false, assets'],
  ['X06 intravision starts on', S, 'lastLv, sight = false;', 'lastLv, sight = true;'],
  ['X07 place: actor stop without cue test', S, 'if (item.actor !== undefined && !item.cue)', 'if (item.actor !== undefined)', 'EQUIVALENT: a queued cue item ({ cue, at, pc }) has no actor of its own, only an out item does; see the differential proof case'],
  ['X08 place: replaced aura not stopped', S, 'if (old !== undefined) { eye.stop(old.token); tokens.delete(slot); }', 'if (old !== undefined) { tokens.delete(slot); }'],
  ['X09 place: stop counts a no-op stop', S, 'if (held !== undefined) { counts.stopped += eye.stop(held.token) > 0 ? 1 : 0;', 'if (held !== undefined) { counts.stopped += eye.stop(held.token) >= 0 ? 1 : 0;'],
  ['X10 place: one-shot 0 counted placed', S, 'if (count > 0) counts.placed++;', 'if (count >= 0) counts.placed++;'],
  ['X11 drawMark: alpha test inverted', V, '    if (cue && cue.alpha !== 1) ctx.globalAlpha = before * cue.alpha;\n    ctx.drawImage(image, x - MARK', '    if (cue && cue.alpha === 1) ctx.globalAlpha = before * cue.alpha;\n    ctx.drawImage(image, x - MARK'],
  ['X12 drawBody: alpha unguarded', V, '    if (cue && cue.alpha !== 1) ctx.globalAlpha = before * cue.alpha;\n    ctx.drawImage(source', '    if (cue.alpha !== 1) ctx.globalAlpha = before * cue.alpha;\n    ctx.drawImage(source'],
  ['X13 eye: sound while hidden', EYE, 'if (st.opened && visible() && !st.destroyed) options.playEffect?.(file, tick', 'if (st.opened && !st.destroyed) options.playEffect?.(file, tick'],
  ['X14 eye: sound after destroy', EYE, 'if (st.opened && visible() && !st.destroyed) options.playEffect?.(file, tick', 'if (st.opened && visible()) options.playEffect?.(file, tick', 'EQUIVALENT: destroy() runs finishClose(), so st.opened is false after it (odin-eye.js destroy); see the draw-life case "a destroyed eye plays no state sound for any argument"'],
  ['X15 eye: sound kept when hidden', EYE, 'options.playEffect?.(file, tick, () => st.opened && visible(), view', 'options.playEffect?.(file, tick, () => st.opened, view'],
  ['X16 link: states kept after drop', LINK, '    states?.release(eye()); // S16-B: what this lane placed ends with it\n    states = null;\n', '    states?.release(eye()); // S16-B: what this lane placed ends with it\n'],
  ["place: delete held record", S, "if (owner && life.persistent) (owner.cue.held ??= {})[cue.key] = cue;", ""],
  ["place: open-ended run recorded", S, "if (owner && life.persistent) (owner", "if (owner) (owner"],
  ["place: held record unguarded", S, "if (owner && life.persistent) (owner", "if (life.persistent) (owner"],
  // odin-sight-view.mjs
  ['view: forget keeps poses', V, 'posed.clear(); stills.clear();', ''],
  ['view: delete prune', V, '      pruneStates();\n', ''],
  ['view: delete takePose', V, 'if (cue) takePose(entity, cue, t, at);', ''],
  ['view: takePose unguarded', V, 'if (cue) takePose(entity, cue, t, at);', 'takePose(entity, cue, t, at);'],
  ['view: stop never held', V, 'const held = cue?.still ? stills.get(entity.id) : null', 'const held = null'],
  ['view: stop test inverted', V, 'const held = cue?.still ? stills.get(entity.id) : null', 'const held = cue?.still ? null : stills.get(entity.id) ?? null'],
  ["view: delete the held clocks", V, "    if (held) { t = held[1]; at = held[2]; }\n", ""],
  ["view: held frame clock only", V, "if (held) { t = held[1]; at = held[2]; }", "if (held) { t = held[1]; }"],
  ["view: held lane clock only", V, "if (held) { t = held[1]; at = held[2]; }", "if (held) { at = held[2]; }"],
  ["view: tint never drawn", V, "const source = cue?.tint ? tinted(image, rect, cue.tint) : image", "const source = image"],
  ["view: tint test inverted", V, "const source = cue?.tint ? tinted(image, rect, cue.tint) : image", "const source = !cue?.tint ? image : image"],
  ["view: tinted frame read at the atlas corner", V, "source === image ? sx : 0, source === image ? sy : 0", "sx, sy"],
  ["view: body alpha ignored", V, "    if (cue && cue.alpha !== 1) ctx.globalAlpha = before * cue.alpha;\n    ctx.drawImage(source", "    ctx.drawImage(source"],
  ["view: body alpha replaces the fade", V, "if (cue && cue.alpha !== 1) ctx.globalAlpha = before * cue.alpha;\n    ctx.drawImage(source", "if (cue && cue.alpha !== 1) ctx.globalAlpha = cue.alpha;\n    ctx.drawImage(source"],
  ["view: body alpha test inverted", V, "if (cue && cue.alpha !== 1) ctx.globalAlpha = before * cue.alpha;\n    ctx.drawImage(source", "if (cue && cue.alpha === 1) ctx.globalAlpha = before * cue.alpha;\n    ctx.drawImage(source"],
  ["view: body alpha kept after it", V, "    ctx.drawImage(source, source === image ? sx : 0, source === image ? sy : 0, w, h, x - ox * scale, y - oy * scale, w * scale, h * scale);\n    ctx.globalAlpha = before;\n", "    ctx.drawImage(source, source === image ? sx : 0, source === image ? sy : 0, w, h, x - ox * scale, y - oy * scale, w * scale, h * scale);\n"],
  ["drawMark: tint ignored", V, "image = cue?.tint ? tinted(markTexture(), MARK_RECT, cue.tint) : markTexture()", "image = markTexture()"],
  ["drawMark: mark alpha ignored", V, "    if (cue && cue.alpha !== 1) ctx.globalAlpha = before * cue.alpha;\n    ctx.drawImage(image, x - MARK", "    ctx.drawImage(image, x - MARK"],
  ["drawMark: mark alpha kept after it", V, "MARK.half * 2 * scale);\n    ctx.globalAlpha = before;\n", "MARK.half * 2 * scale);\n"],
  ["draw: hidden body drawn", V, "        if (entity.cue?.alpha === 0) continue; // EntityRender.js:129: no body while effectColor[3] is 0\n", ""],
  ["draw: body alpha 0 test inverted", V, "if (entity.cue?.alpha === 0) continue; // EntityRender.js:129: no body", "if (entity.cue?.alpha !== 0) continue; // EntityRender.js:129: no body"],
  ["draw: body gated on isVisible", V, "if (entity.cue?.alpha === 0) continue; // EntityRender.js:129: no body", "if (entity.cue?.visible === false) continue; // EntityRender.js:129: no body"],
  ["draw: mark reads no entity", V, "        marking = entity;\n", ""],
  ['takePose: every frame', V, 'if (p && posed.get(entity.id) !== p.n) {', 'if (p) {'],
  ['takePose: pose test inverted', V, 'if (p && posed.get(entity.id) !== p.n) {', 'if (p && posed.get(entity.id) === p.n) {'],
  ['takePose: no-pose test dropped', V, 'if (p && posed.get(entity.id) !== p.n) {', 'if (posed.get(entity.id) !== p?.n) {'],
  ['takePose: delete posed record', V, '      posed.set(entity.id, p.n);\n', ''],
  ["takePose: entry ignored", V, "      if (p.entry) motions.delete(entity.id);\n      else if (motions.get", "      if (motions.get"],
  ["takePose: entry test inverted", V, "if (p.entry) motions.delete(entity.id);", "if (!p.entry) motions.delete(entity.id);"],
  ["takePose: entry keeps the older pose", V, "if (p.entry) motions.delete(entity.id);", "if (p.entry) {}"],
  ['takePose: a death is posed over', V, "if (motions.get(entity.id)?.action !== 'die') motions.set", 'motions.set'],
  ['takePose: die test inverted', V, "if (motions.get(entity.id)?.action !== 'die') motions.set", "if (motions.get(entity.id)?.action === 'die') motions.set"],
  ['takePose: pose always plays', V, 'play:p.play, frame:p.frame', 'play:true, frame:p.frame'],
  ['takePose: pose frame wrong', V, 'play:p.play, frame:p.frame', 'play:p.play, frame:1'],
  ['takePose: pose repeat ignored', V, 'repeat:p.repeat, hold:0', 'repeat:true, hold:0', 'EQUIVALENT: no action cue plays once (play true, repeat false), see the proof case'],
  ['takePose: pose clock from the frame', V, 'from:p.at});', 'from:at});'],
  ['takePose: delete stop', V, 'if (cue.still && stills.get(entity.id)?.[0] !== cue.still) stills.set(entity.id, [cue.still, t, at]);', ''],
  ['takePose: stop taken with no stop', V, 'if (cue.still && stills.get(entity.id)?.[0] !== cue.still)', 'if (stills.get(entity.id)?.[0] !== cue.still)'],
  ['takePose: stop retaken every frame', V, 'if (cue.still && stills.get(entity.id)?.[0] !== cue.still)', 'if (cue.still)'],
  ['takePose: stop test inverted', V, 'if (cue.still && stills.get(entity.id)?.[0] !== cue.still)', 'if (cue.still && stills.get(entity.id)?.[0] === cue.still)'],
  ['prune: poses always dropped', V, 'if (!slots.some(entity => entity.id === id)) posed.delete(id);', 'posed.delete(id);'],
  ['prune: pose test inverted', V, 'if (!slots.some(entity => entity.id === id)) posed.delete(id);', 'if (slots.some(entity => entity.id === id)) posed.delete(id);'],
  ['prune: stops always dropped', V, 'if (!slots.some(entity => entity.id === id)) stills.delete(id);', 'stills.delete(id);'],
  ['prune: stop test inverted', V, 'if (!slots.some(entity => entity.id === id)) stills.delete(id);', 'if (slots.some(entity => entity.id === id)) stills.delete(id);'],
  ['tinted: delete cache hit', V, '    if (canvas) return canvas;\n', ''],
  ['tinted: cache hit inverted', V, '    if (canvas) return canvas;\n', '    if (!canvas) return canvas;\n'],
  ['tinted: no image map', V, 'if (!byRect) tints.set(image, byRect = new WeakMap());', 'byRect ??= new WeakMap();'],
  ['tinted: no rect map', V, 'if (!byColor) byRect.set(rect, byColor = new Map());', 'byColor ??= new Map();'],
  ['tinted: delete the bound', V, 'if (tintCount >= TINTS_MAX) { tints = new WeakMap(); tintCount = 0; tints.set(image, byRect = new WeakMap()); byRect.set(rect, byColor = new Map()); }', ''],
  ['tinted: bound off by one', V, 'if (tintCount >= TINTS_MAX)', 'if (tintCount > TINTS_MAX)'],
  ['tinted: bound test inverted', V, 'if (tintCount >= TINTS_MAX)', 'if (tintCount < TINTS_MAX)'],
  ['tinted: no-context test inverted', V, '    if (g) {\n      g.drawImage(image, sx, sy, w, h, 0, 0, w, h);', '    if (!g) {\n      g.drawImage(image, sx, sy, w, h, 0, 0, w, h);'],
  ['tinted: colour drawn over, not multiplied', V, "g.globalCompositeOperation = 'multiply';", "g.globalCompositeOperation = 'source-over';"],
  ['tinted: no alpha mask', V, "g.globalCompositeOperation = 'destination-in'; g.drawImage(image, sx, sy, w, h, 0, 0, w, h);", ''],
  ['tinted: not counted', V, 'byColor.set(css, canvas); tintCount++;', 'byColor.set(css, canvas);'],
  ["draw: hidden casts a shadow", V, "        if (entity !== self && entity.cue?.alpha === 0) continue;\n", ""],
  ["draw: hidden self casts no shadow", V, "if (entity !== self && entity.cue?.alpha === 0) continue;", "if (entity.cue?.alpha === 0) continue;"],
  ["draw: shadow alpha test inverted", V, "if (entity !== self && entity.cue?.alpha === 0) continue;", "if (entity !== self && entity.cue?.alpha !== 0) continue;"],
  ["draw: shadow gated on isVisible", V, "if (entity !== self && entity.cue?.alpha === 0) continue;", "if (entity !== self && entity.cue?.visible === false) continue;"],
  ['close: tinted frames kept', V, 'tints = new WeakMap(); tintCount = 0; // the tinted frames go with the eye', '// the tinted frames go with the eye'],
  // rift-core.js advance
  ['core: delete the states hook', CORE, '      states?.apply(item.event, store, item.frame);\n', ''],
  ['core: base frame not passed', CORE, 'states?.apply(item.event, store, item.frame);', 'states?.apply(item.event, store, null);'],
  // odin-sight-link.mjs
  ['link: drop does not release', LINK, 'states?.release(eye()); // S16-B: what this lane placed ends with it', '// release deleted'],
  ['link: no own level', LINK, 'states = createSightStates({ selfLv });', 'states = createSightStates({});'],
  ['link: states not in the lane', LINK, 'timeline: createTimeline({ states, cells })', 'timeline: createTimeline({ cells })'],
  ['link: delete present', LINK, 'states.present(eye(), t, seen);', ''],
  ['link: no diagnostics', LINK, 'stateDiagnostics: () => states?.diagnostics() ?? null,', 'stateDiagnostics: () => null,'],
  // app.js
  ['app: no eye', APP, 'eye: () => odinDamageView, selfLv:', 'eye: () => null, selfLv:'],
  ['app: no own level', APP, 'selfLv: () => lastState?.character?.baseLevel,', 'selfLv: () => null,'],
  ['app: no states accessor', APP, 'states: () => odinSightLink?.stateDiagnostics() ?? null,', 'states: () => null,'],
  // odin-eye.js / odin-fx-engine.mjs
  ['eye: sound while closed', EYE, 'if (st.opened && visible() && !st.destroyed) options.playEffect?.(file, tick', 'options.playEffect?.(file, tick'],
  ['eye: sound never withdrawn', EYE, 'options.playEffect?.(file, tick, () => st.opened && visible(), view', 'options.playEffect?.(file, tick, () => true, view'],
  ['eye: state sound heard from nowhere', EYE, 'view => options.soundCell?.(entity, view) || null, true)', 'view => null, true)'],
  ['eye: state sound cell left undefined', EYE, 'view => options.soundCell?.(entity, view) || null, true)', 'view => options.soundCell?.(entity, view), true)'],
  ['eye: era fixed', EYE, 'fxEra: () => fx?.era() ?? 0,', 'fxEra: () => 0,'],
  ['engine: era fixed', FX, 'era: () => generation,', 'era: () => 0,'],
];

function hookFor(file, from, to) {
  const target = dash(file).href, path = fileURLToPath(dash(file)).toLowerCase();
  return `import { registerHooks, syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';
    import { resolve } from 'node:path';
    const swap = text => { const source = String(text), from = ${JSON.stringify(from)};
      if (source.split(from).length !== 2) throw Error('mutation anchor drift');
      console.log('MUTANT_APPLIED');
      return source.replace(from, () => ${JSON.stringify(to)}); };
    const ours = name => name instanceof URL ? name.href === ${JSON.stringify(target)} : typeof name === 'string' && resolve(name).toLowerCase() === ${JSON.stringify(path)};
    const swapValue = value => typeof value === 'string' ? swap(value) : Buffer.isBuffer(value) ? Buffer.from(swap(value.toString('utf8')), 'utf8') : value;
    registerHooks({ load(url, context, next) { const result = next(url, context);
      return url === ${JSON.stringify(target)} ? { ...result, source: swap(result.source) } : result; } });
    const read = fs.readFileSync;
    fs.readFileSync = function (name, ...rest) { const value = read.call(this, name, ...rest); return ours(name) ? swapValue(value) : value; };
    const readAsync = fs.promises.readFile;
    fs.promises.readFile = async function (name, ...rest) { const value = await readAsync.call(this, name, ...rest); return ours(name) ? swapValue(value) : value; };
    syncBuiltinESMExports();`;
}
const GB = 1024 ** 3, MEMHOG_BYTES = 2 * GB, MIN_FREE_BYTES = 3 * GB, WATCH_MS = 1000, BLIND_READS = 5;
const LIMIT_MS = { [DRAW]: 120000, [LIFE]: 120000, [PERF]: 120000, [PAGE]: 240000, [LEGACY]: 120000 };
const FIRST_FAILURE = /^\s*(?:✖|not ok \d+ -) (.+?)(?: \(\d|$)/mu;
function readRss(pid) {
  const [file, args] = process.platform === 'win32' ? ['tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']] : ['ps', ['-o', 'rss=', '-p', String(pid)]];
  return new Promise(resolve => execFile(file, args, { windowsHide: true, timeout: 5000 }, (error, stdout) => {
    const kb = process.platform === 'win32' ? /"([\d,.\s]+?)\s*K"\s*$/.exec(stdout)?.[1] : stdout;
    const digits = error ? '' : String(kb ?? '').replace(/\D/g, '');
    resolve(digits ? Number(digits) * 1024 : null);
  }));
}
function watchMemory(child, breach) {
  let reading = false, blind = 0;
  const timer = setInterval(async () => {
    if (freemem() < MIN_FREE_BYTES) return breach(`LOW_MEMORY free=${(freemem() / GB).toFixed(2)}GB`);
    if (reading) return;
    reading = true;
    const bytes = await readRss(child.pid);
    reading = false;
    if (bytes === null) { if (++blind >= BLIND_READS) breach(`WATCHDOG_BLIND ${blind} reads`); return; }
    blind = 0;
    if (bytes > MEMHOG_BYTES) breach(`MEMHOG rss=${(bytes / GB).toFixed(2)}GB`);
  }, WATCH_MS);
  return () => clearInterval(timer);
}
// One suite in its own process (NODE_TEST_CONTEXT removed, so it runs as a test file of its own), stopped at its first failure.
function runSuite(suite, { hook, pattern } = {}) {
  return new Promise(resolve => {
    const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, [...(hook ? ['--import', hook] : []), '--test', '--test-reporter=spec', ...(pattern ? ['--test-name-pattern', pattern] : []), suite], { cwd: REPO, windowsHide: true, env });
    let output = '', timedOut = false, stopped = false, invalid = '';
    const settled = () => stopped || timedOut || invalid;
    const kill = () => { if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {}); else child.kill('SIGKILL'); };
    const stopWatch = watchMemory(child, reason => { if (settled()) return; invalid = reason; kill(); });
    const take = chunk => { if (output.length < 4 * 1024 * 1024) output += chunk; if (!settled() && FIRST_FAILURE.test(output)) { stopped = true; kill(); } };
    child.stdout.on('data', take);
    child.stderr.on('data', chunk => { if (output.length < 4 * 1024 * 1024) output += chunk; });
    const timer = setTimeout(() => { if (settled()) return; timedOut = true; kill(); }, LIMIT_MS[suite]);
    child.on('close', (status, signal) => { clearTimeout(timer); stopWatch(); resolve({ status, signal, output, timedOut, stopped, invalid }); });
  });
}
export function classify(child) {
  const invalid = reason => ({ verdict: 'INVALID', reason, by: '' });
  if (child.invalid) return invalid(child.invalid);
  if (child.timedOut) return { verdict: 'TIMEOUT', reason: 'TIMEOUT', by: '' };
  if (/mutation anchor drift/.test(child.output)) return invalid('ANCHOR_DRIFT');
  if (/SyntaxError/.test(child.output)) return invalid('BROKEN_MUTANT');
  if (!child.output.includes('MUTANT_APPLIED')) return invalid('NOT_APPLIED');
  const failed = FIRST_FAILURE.exec(child.output)?.[1] ?? '';
  if (failed && (child.stopped || child.status === 1)) return { verdict: 'KILLED', reason: '', by: failed };
  if (child.status === 0 && !child.signal && !failed) return { verdict: 'SURVIVED', reason: '', by: '' };
  return invalid(child.signal ? `SIGNAL ${child.signal}` : `EXIT ${child.status}`);
}
async function run(name, file, from, to) {
  const hook = `data:text/javascript,${encodeURIComponent(hookFor(file, from, to))}`;
  const killer = KILLER[name];
  let result, suite;
  for (suite of killer ? [killer.suite] : RUN_BY[file]) {
    result = classify(await runSuite(suite, { hook, pattern: killer?.pattern }));
    if (result.verdict !== 'SURVIVED') break;
  }
  return { ...result, suite };
}

test('every anchor is live and unique', () => {
  for (const [name, file, from] of MUTANTS) assert.equal(readFileSync(dash(file), 'utf8').split(from).length, 2, `anchor of ${name}`);
  assert.equal(new Set(MUTANTS.map(([name]) => name)).size, MUTANTS.length, 'names are unique');
});
// The two EQUIVALENT rows: through S16-A's public entry (stateCues), every event kind the lane hands it, every table value and the absent ones
// (undefined, null), on a fresh, a changed and no previous state. What would tell the mutant apart never occurs:
//  persistent: a drawn (draw true) effect cue with persistent true; repeat: an action cue that reaches the scene (not DIE) with play true and repeat false.
// R2 (review f748ac7be MINOR-2, M70): every value list, the event id and the context (selfId, selfLv, intravision, known) also take prototype
// keys and unknown numbers.
test('equivalence proof (public entry, every parameter incl. null / undefined, prototype keys, unknown numbers): no drawn persistent effect cue, no play-once pose', () => {
  const T = globalThis.roOdinStateTables;
  const absent = [undefined, null, '__proto__', 'constructor', 'toString', 'hasOwnProperty', 9999, -1];
  const bodies = [...Object.keys(T.body.enter).map(Number), 0, ...absent], healths = [0, ...Object.values(T.health.bits), 3, 511, ...absent];
  const effects = [0, ...Object.values(T.effect.bits), ...absent], virtues = [0, ...Object.values(T.virtue.bits), ...absent];
  const scTypes = [...new Set([...Object.keys(T.sc.names), ...Object.keys(T.sc.effects)].map(Number)), ...absent], ons = [1, 0, ...absent];
  const contexts = [];
  for (const selfId of [10, 20, '__proto__', null]) for (const selfLv of [50, 99, null, undefined, 'constructor']) for (const intravision of [false, true]) for (const known of [true, false])
    contexts.push({ selfId, selfLv, intravision, assets: new Set(), known: () => known, attackSpeedOf: () => undefined });
  let cues = 0, events = 0;
  const bad = { persistent: [], playOnce: [] };
  for (const ctx of contexts) for (const id of [20, '__proto__', 'constructor', 9999]) {
    const unit = extra => ({ e: 'in', at: 1, id, kd: 'mob', cls: 1002, x: 1, y: 1, dir: 0, spd: 1, opt: 0, lv: 7, ...extra });
    const fresh = stateCues(unit({ st: 0 }), null, ctx).state, changed = stateCues({ e: 'opt', at: 1, id, body: 2, health: 3, effect: 2 }, fresh, ctx).state;
    const look = (event, prev) => {
      const result = stateCues(event, prev, ctx);
      events++;
      for (const cue of result.cues) {
        cues++;
        if (cue.kind === 'effect' && cue.persistent && cue.draw) bad.persistent.push([event, cue]);
        if (cue.kind === 'action' && cue.action !== 'DIE' && cue.play !== false && cue.repeat === false) bad.playOnce.push([event, cue]);
      }
    };
    for (const prev of [null, undefined, fresh, changed]) {
      for (const st of [0, 1, 2, ...absent]) for (const body of bodies) look(unit({ st, body }), prev);
      for (const health of healths) for (const opt of effects) look(unit({ st: 0, health, opt }), prev);
      for (const virtue of virtues) for (const lv of [1, 98, 99, ...absent]) look(unit({ st: 0, virtue, lv }), prev);
      if (!prev) continue; // opt / sc on an entity nobody holds never runs (odin-sight-states apply)
      for (const body of bodies) for (const health of healths) look({ e: 'opt', at: 1, id, body, health, effect: 0 }, prev);
      for (const effect of effects) look({ e: 'opt', at: 1, id, body: 0, health: 0, effect }, prev);
      for (const type of scTypes) for (const on of ons) look({ e: 'sc', at: 1, id, type, on }, prev);
      for (const emo of [3, ...absent]) look({ e: 'emo', at: 1, id, emo }, prev);
      for (const ty of [0, 8, 10, ...absent]) look({ e: 'act', at: 1, s: 21, t: id, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty }, prev);
    }
  }
  console.log(`EQUIVALENCE-PROOF contexts=${contexts.length} events=${events} cues=${cues} scTypes=${scTypes.length} persistentDrawn=${bad.persistent.length} playOnce=${bad.playOnce.length}`);
  assert.deepEqual([bad.persistent.slice(0, 3), bad.playOnce.slice(0, 3)], [[], []]);
});
// X07 and "run: prev fallback dropped" (EQUIVALENT): the lane's own entry (rift-core createTimeline + createSightStates), the real module and
// the mutant side by side in this process (both read from disk and changed in memory, nothing written), the same frames into both: every
// out reason 0..4 and null / undefined, ids held / unknown / 0 / null / undefined (out, and the target of an act), with in (new and known) /
// opt / sc / emo / act / an own level change / a base / an end in the same frame and around it. Each pair must hand the eye the very same
// calls and end with the same diagnostics. (A sensitivity check of this harness: tools/x07-harness-sensitivity.mjs, task folder.)
async function loadStates(mutate) {
  const url = dash(S), base = new URL('./', url).href;
  let source = readFileSync(url, 'utf8').replaceAll("from './", `from '${base}`).replaceAll("import './", `import '${base}`);
  if (mutate) source = mutate(source);
  return import(`data:text/javascript,${encodeURIComponent(source)}`);
}
for (const name of ['X07 place: actor stop without cue test', 'run: prev fallback dropped']) test(`${name}: differential proof (public entry, every out reason, id and own level incl. null / undefined, prototype keys, unknown numbers), the mutant hands the eye what the real one does`, async () => {
  const [, , from, to] = MUTANTS.find(row => row[0] === name);
  const real = await loadStates(), mutant = await loadStates(source => { assert.equal(source.split(from).length, 2); return source.replace(from, to); });
  const { createTimeline } = await import(new URL('../ops/ro-stack/dashboard/rift-viewer/rift-core.js', import.meta.url).href);
  const fakeEye = () => { let token = 0; const calls = [];
    return { calls, fxEra: () => 0, effect: (...args) => { calls.push(['effect', ...args]); return args[4] === undefined ? 1 : { count: 1, token: ++token }; },
      stop: t => { calls.push(['stop', t]); return 1; }, sound: (...args) => { calls.push(['sound', ...args]); } }; };
  const drive = (module, why, id, level) => {
    const eye = fakeEye();
    let lv = 50, ss = 0;
    const states = module.createSightStates({ selfLv: () => lv }), tl = createTimeline({ delayMs: 0, states });
    const unit = (uid, kd, extra = {}) => ({ e: 'in', at: 1000, id: uid, kd, cls: kd === 'mob' ? 1002 : 0, x: 100 + (uid % 7), y: 100, dir: 2, st: 0, spd: 150, opt: 0, lv: 99, src: 'sight', ...extra });
    const frame = (k, rest) => tl.ingest({ v: 1, t: 'sight', cid: 9, aid: 3, epoch: 'e', k, ts: 1000, ...rest }, 1000);
    const ev = (...list) => frame('ev', { ss: ++ss, ev: list.map(event => ({ at: 1000, ...event })) });
    const tick = t => { tl.due(t); states.present(eye, t, tl.view(t)); };
    frame('base', { ss: 0, map: 'prt_fild08', self: unit(10, 'pc') });
    ev(unit(20, 'mob'), unit(30, 'pc'), unit(21, 'mob'), { e: 'opt', id: 20, body: 0, health: 1, effect: 1 }, { e: 'opt', id: 30, body: 0, health: 0, effect: 1 },
      { e: 'sc', id: 21, type: 19, on: 1 });
    tick(1100);
    ev({ e: 'act', s: 20, t: id, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 }, { e: 'out', id, why },
      { e: 'act', s: 20, t: 21, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 }, unit(22, 'mob'), { e: 'emo', id: 21, emo: 3 },
      { e: 'opt', id: 21, body: 2, health: 0, effect: 1 }, { e: 'out', id, why });
    lv = level;
    tick(1200);
    ev({ e: 'act', s: 21, t: 20, amo: 0, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 }, { e: 'act', s: 20, t: 21, amo: 0, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 });
    tick(1250);
    const cues = JSON.stringify(tl.view(1250).entities.map(entity => [entity.id, entity.identity.cue]));
    ev({ e: 'out', id: 21, why }, unit(20, 'mob'));
    tick(1300);
    frame('end', { ss: ++ss, why: 'CLOSE' });
    tick(1400);
    return JSON.stringify([eye.calls, states.diagnostics(), cues]);
  };
  let pairs = 0, calls = 0;
  const differ = [];
  // R2 (review f748ac7be MINOR-2, M70): prototype keys and unknown numbers too, for the reason, the id and the own level
  const odd = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];
  for (const why of [0, 1, 2, 3, 4, null, undefined, 5, -1, ...odd]) for (const id of [20, 30, 99, 0, null, undefined, 1e9, -1, ...odd]) for (const level of [50, 99, null, undefined, 9999, ...odd]) {
    const a = drive(real, why, id, level), b = drive(mutant, why, id, level);
    pairs++; calls += JSON.parse(a)[0].length;
    if (a !== b) differ.push({ why, id, level });
  }
  console.log(`DIFFERENTIAL-PROOF ${name}: pairs=${pairs} eyeCalls=${calls} differences=${differ.length}`);
  assert.ok(calls > pairs * 4, 'the scripts reached the eye');
  assert.deepEqual(differ, []);
});
test('the verdict rules: only a failed case against an applied mutant is a kill', () => {
  const APPLIED = 'MUTANT_APPLIED', FAILED = `${APPLIED}\n✖ a case (1ms)`;
  for (const [child, verdict, reason] of [
    [{ invalid: 'MEMHOG rss=2.10GB', output: FAILED, status: 1 }, 'INVALID', 'MEMHOG rss=2.10GB'],
    [{ timedOut: true, output: APPLIED, status: null, signal: 'SIGTERM' }, 'TIMEOUT', 'TIMEOUT'],
    [{ output: APPLIED, status: 134 }, 'INVALID', 'EXIT 134'],
    [{ output: APPLIED, status: 1 }, 'INVALID', 'EXIT 1'],
    [{ output: `${FAILED}\nSyntaxError: x`, status: 1 }, 'INVALID', 'BROKEN_MUTANT'],
    [{ output: 'mutation anchor drift', status: 1 }, 'INVALID', 'ANCHOR_DRIFT'],
    [{ output: 'no marker', status: 0 }, 'INVALID', 'NOT_APPLIED'],
    [{ output: FAILED, status: 1 }, 'KILLED', ''],
    [{ output: FAILED, status: null, signal: 'SIGTERM', stopped: true }, 'KILLED', ''],
    [{ output: APPLIED, status: 0 }, 'SURVIVED', ''],
  ]) assert.deepEqual([classify(child).verdict, classify(child).reason], [verdict, reason], JSON.stringify(child));
});
const scope = scopeDecision({ inputs: INPUTS, cwd: REPO });
const only = process.env.G211_STATE_MUTANTS ? new RegExp(process.env.G211_STATE_MUTANTS) : null; // a subset by name, for a rerun by hand
if (scope.skip) console.log(`SKIP_NOT_TOUCHED ${scope.files}`);
else {
  console.log(`MUTATION_TABLE_RUNS ${scope.reason} ${scope.touched.join(' ')}`);
  describe('S16-B state draw mutants', { concurrency: 2 }, () => {
    before(async () => {
      for (const suite of SUITES) {
        const child = await runSuite(suite);
        assert.equal(child.status, 0, `the suites must be green before a failure can count as a kill\n${child.output.slice(-3000)}`);
      }
      for (const { suite, pattern } of LEGACY_MISSING ? [] : Object.values(KILLER)) {
        const child = await runSuite(suite, { pattern });
        assert.ok(child.status === 0 && /^ℹ pass [1-9]/mu.test(child.output), `a named killer must run its cases green first\n${child.output.slice(-3000)}`);
      }
    }, { timeout: 600000 });
    for (const [name, file, from, to, equivalent] of MUTANTS.filter(([name]) => !only || only.test(name))) it(name, { timeout: 900000, skip: KILLER[name] ? LEGACY_MISSING : false }, async () => {
      const { verdict, reason, by, suite } = await run(name, file, from, to);
      console.log(`${verdict} | ${name} | ${file} | ${suite} | ${by || reason}${equivalent ? ` | ${equivalent}` : ''}`);
      // An EQUIVALENT row must survive (its proof case above holds); one that is killed is no longer equivalent and its mark has to go.
      assert.equal(verdict, equivalent ? 'SURVIVED' : 'KILLED', `${name}: ${verdict} ${reason}`);
    });
  });
}
