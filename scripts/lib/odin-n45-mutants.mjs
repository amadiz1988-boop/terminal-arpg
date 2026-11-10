// G8L-211 odin-n45-web (Native N4 in.virtue, N5 mv.spd): one mutant per decision / comparison of every function the change touched
// (odin-entities.js walk + apply, odin-state-cues.mjs enter + virtueCues + status), each a deleted line or a changed condition (lesson M36).
// Mutated in memory by a registerHooks preload (lesson C8); the tests that kill them are reached only through the public entries.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const E = 'odin-entities.js', S = 'odin-state-cues.mjs';
// walk direction is drawn by the sight view: its own public tests (the targets of test-odin-sight-view-mutations.mjs:16) kill those mutants.
const ENTITY_TESTS = ['scripts/test-g211-sight-entities.mjs', 'scripts/test-g211-odin-state-cues-legacy.mjs', 'scripts/test-odin-sight-view.mjs',
  'scripts/test-odin-sight-view-interaction.mjs', 'scripts/test-odin-sight-view-legacy-rules.mjs', 'scripts/test-odin-sight-view-survivors.mjs', 'scripts/test-odin-sight-view-review-r2.mjs'];
const STATE_TESTS = ['scripts/test-g211-odin-n45-virtue.mjs', 'scripts/test-g211-odin-state-cues.mjs', 'scripts/test-g211-odin-state-cues-legacy.mjs'];
export const TESTS = { [E]: ENTITY_TESTS, [S]: STATE_TESTS };
// What a verdict depends on (scripts/lib/mutation-scope.mjs): the mutated files, their imports, the tests, this table.
export const INPUTS = ['ops/ro-stack/dashboard/odin-entities.js', 'ops/ro-stack/dashboard/odin-state-cues.mjs', 'ops/ro-stack/dashboard/combat-timeline.mjs',
  'ops/ro-stack/dashboard/odin-state-tables.generated.js', 'ops/ro-stack/dashboard/rift-viewer/rift-core.js', 'ops/ro-stack/dashboard/command-outcome.mjs',
  ...new Set([...ENTITY_TESTS, ...STATE_TESTS]), 'scripts/lib/odin-n45-mutants.mjs', 'scripts/test-g211-odin-n45-mutations.mjs'];

// [id, file, from, to]: from must occur exactly once.
export const MUTANTS = [
  // odin-entities.js walk()
  ['walk.before.always-null', E, 'const before = entity.walk ? position(entity, at) : null;', 'const before = null;'],
  ['walk.before.cond-negated', E, 'const before = entity.walk ? position(entity, at) : null;', 'const before = !entity.walk ? position(entity, at) : null;'],
  ['walk.spd.delete-line', E, '  if (Number.isSafeInteger(spd) && spd > 0) entity.spd = spd;\n', ''],
  ['walk.spd.gt-to-ge', E, 'Number.isSafeInteger(spd) && spd > 0)', 'Number.isSafeInteger(spd) && spd >= 0)'],
  ['walk.spd.and-to-or', E, 'Number.isSafeInteger(spd) && spd > 0)', 'Number.isSafeInteger(spd) || spd > 0)'],
  ['walk.spd.no-integer-check', E, 'Number.isSafeInteger(spd) && spd > 0)', 'spd > 0)'],
  ['walk.spd.no-sign-check', E, 'Number.isSafeInteger(spd) && spd > 0)', 'Number.isSafeInteger(spd))'],
  ['walk.spd.finite-not-integer', E, 'Number.isSafeInteger(spd) && spd > 0)', 'Number.isFinite(spd) && spd > 0)'],
  ['walk.spd.after-catch-up', E, '  if (Number.isSafeInteger(spd) && spd > 0) entity.spd = spd;\n  entity.x = fx; entity.y = fy;\n  // RBL EntityWalk.js:449-462: mobs fast-forward at most one cell on entry.\n  const start = entity.kd === \'mob\' ? Math.max(t0, at - entity.spd) : t0;\n',
    '  entity.x = fx; entity.y = fy;\n  const start = entity.kd === \'mob\' ? Math.max(t0, at - entity.spd) : t0;\n  if (Number.isSafeInteger(spd) && spd > 0) entity.spd = spd;\n'],
  ['walk.spd.before-distance', E, '  const before = entity.walk ? position(entity, at) : null;\n  // RBL Entity.js:338-339',
    '  if (Number.isSafeInteger(spd) && spd > 0) entity.spd = spd;\n  const before = entity.walk ? position(entity, at) : null;\n  // RBL Entity.js:338-339'],
  ['walk.catch-up.kind-negated', E, "entity.kd === 'mob' ? Math.max(t0, at - entity.spd) : t0", "entity.kd !== 'mob' ? Math.max(t0, at - entity.spd) : t0"],
  ['walk.catch-up.delete', E, "entity.kd === 'mob' ? Math.max(t0, at - entity.spd) : t0", 't0'],
  ['walk.walked.always-0', E, 'walked: before?.walking ? before.walked : 0', 'walked: 0'],
  ['walk.walked.cond-before-only', E, 'walked: before?.walking ? before.walked : 0', 'walked: before ? before.walked : 0'],
  ['walk.dir.delete-line', E, '  if (tx !== fx || ty !== fy) { entity.dir = walkDirection(tx - fx, ty - fy); entity.headDir = 0; }\n', ''],
  ['walk.dir.always', E, 'if (tx !== fx || ty !== fy) {', 'if (true) {'],
  ['walk.dir.x-only', E, 'if (tx !== fx || ty !== fy) {', 'if (tx !== fx) {'],
  ['walk.dir.y-only', E, 'if (tx !== fx || ty !== fy) {', 'if (ty !== fy) {'],
  // odin-entities.js apply()
  ['apply.mv.spd-not-passed', E, 'event.t0, event.at, event.spd); break;', 'event.t0, event.at); break;'],
  ['apply.mv.delete-line', E, "      case 'mv': walk(entity, event.fx, event.fy, event.tx, event.ty, event.t0, event.at, event.spd); break;\n", ''],
  ['apply.reason.ignored', E, '    if (reason) { reject(reason); return []; }\n    if (event.e === \'in\')', "    if (event.e === 'in')"],
  ['apply.in.cond-negated', E, "if (event.e === 'in') { enter(event); return []; }", "if (event.e !== 'in') { enter(event); return []; }"],
  ['apply.in.delete-line', E, "    if (event.e === 'in') { enter(event); return []; }\n", ''],
  ['apply.unit.cond-false', E, "if (event.e === 'unit') {", 'if (false) {'],
  ['apply.unitdel.cond-false', E, "if (event.e === 'unitdel') {", 'if (false) {'],
  ['apply.rec.cond-false', E, "if (event.e === 'rec') {", 'if (false) {'],
  ['apply.combat.act-only', E, "if (event.e === 'act' || event.e === 'skl') return combat(event);", "if (event.e === 'act') return combat(event);"],
  ['apply.combat.skl-only', E, "if (event.e === 'act' || event.e === 'skl') return combat(event);", "if (event.e === 'skl') return combat(event);"],
  ['apply.lookup.use-negated', E, "event.id ?? (event.e === 'use' ? event.t : event.s)", "event.id ?? (event.e !== 'use' ? event.t : event.s)"],
  ['apply.entity.missing-continues', E, '    if (!entity) return [];\n    switch', '    switch'],
  ['apply.use.recipient-always', E, 'if (recipient) recipient.use = { ...event }; break;', 'if (true) entity.use = { ...event }; break;'],
  ['apply.sc.on-negated', E, 'if (event.on) entity.statuses.set(event.type, { ...event });', 'if (!event.on) entity.statuses.set(event.type, { ...event });'],
  // odin-state-cues.mjs virtueCues()
  ['virtue.same-mask.delete-line', S, '  if (mask === next.virtue) return [];\n  next.virtue = mask;', '  next.virtue = mask;'],
  ['virtue.same-mask.negated', S, 'if (mask === next.virtue) return [];', 'if (mask !== next.virtue) return [];'],
  ['virtue.mask.not-stored', S, '  next.virtue = mask;\n  next.layers.virtue = virtueColor(mask, tables);\n  return', '  next.layers.virtue = virtueColor(mask, tables);\n  return'],
  ['virtue.color.not-stored', S, '  next.layers.virtue = virtueColor(mask, tables);\n  return [layerCue', '  return [layerCue'],
  ['virtue.cue.dropped', S, "  return [layerCue(actor, 'virtue', next.layers.virtue)];", '  return [];'],
  // odin-state-cues.mjs enter()
  ['enter.virtue.delete-line', S, '  if (Number.isInteger(event.virtue)) cues.push(...virtueCues(next, event.virtue, tables, actor));\n', ''],
  ['enter.virtue.defined-not-integer', S, 'if (Number.isInteger(event.virtue))', 'if (event.virtue !== undefined)'],
  ['enter.virtue.finite-not-integer', S, 'if (Number.isInteger(event.virtue))', 'if (Number.isFinite(event.virtue))'],
  ['enter.virtue.always', S, 'if (Number.isInteger(event.virtue))', 'if (true)'],
  ['enter.virtue.after-pose', S, '  if (Number.isInteger(event.virtue)) cues.push(...virtueCues(next, event.virtue, tables, actor));\n  const kept = cues.filter(cue => cue.kind !== \'action\' && cue.kind !== \'animation\');\n',
    "  const kept = cues.filter(cue => cue.kind !== 'action' && cue.kind !== 'animation');\n"],
  ['enter.prev.null-only', S, 'const next = prev === null || prev === undefined ? initialState() : copy(prev);', 'const next = prev === null ? initialState() : copy(prev);'],
  ['enter.prev.undefined-only', S, 'const next = prev === null || prev === undefined ? initialState() : copy(prev);', 'const next = prev === undefined ? initialState() : copy(prev);'],
  ['enter.self.or', S, 'actor === context.selfId && Number.isFinite(context.selfLv)', 'actor === context.selfId || Number.isFinite(context.selfLv)'],
  ['enter.self.no-level-check', S, 'actor === context.selfId && Number.isFinite(context.selfLv)', 'actor === context.selfId'],
  ['enter.self.no-id-check', S, 'actor === context.selfId && Number.isFinite(context.selfLv)', 'Number.isFinite(context.selfLv)'],
  ['enter.self.delete-line', S, '  if (self) next.lv = context.selfLv;\n  else if', '  if'],
  ['enter.lv.always', S, 'else if (Number.isFinite(event.lv)) next.lv = event.lv;', 'else next.lv = event.lv;'],
  ['enter.body.always', S, '  if (Number.isInteger(event.body)) cues.push(...bodyCues(next, event.body, tables, actor, assets));\n  if (Number.isInteger(event.health)) cues.push(...healthCues(next, event.health, tables, actor, assets));\n  if (Number.isInteger(event.opt))',
    '  cues.push(...bodyCues(next, event.body, tables, actor, assets));\n  if (Number.isInteger(event.health)) cues.push(...healthCues(next, event.health, tables, actor, assets));\n  if (Number.isInteger(event.opt))'],
  ['enter.health.always', S, '  if (Number.isInteger(event.health)) cues.push(...healthCues(next, event.health, tables, actor, assets));\n  if (Number.isInteger(event.opt))',
    '  cues.push(...healthCues(next, event.health, tables, actor, assets));\n  if (Number.isInteger(event.opt))'],
  ['enter.opt.always', S, 'if (Number.isInteger(event.opt)) cues.push(...applyEffect(next, event.opt, tables, actor, context, scope, true));', 'cues.push(...applyEffect(next, event.opt, tables, actor, context, scope, true));'],
  ['enter.opt.delete-line', S, '  if (Number.isInteger(event.opt)) cues.push(...applyEffect(next, event.opt, tables, actor, context, scope, true));\n', ''],
  ['enter.kept.actions-kept', S, "cues.filter(cue => cue.kind !== 'action' && cue.kind !== 'animation');", "cues.filter(cue => cue.kind !== 'animation');"],
  ['enter.kept.animations-kept', S, "cues.filter(cue => cue.kind !== 'action' && cue.kind !== 'animation');", "cues.filter(cue => cue.kind !== 'action');"],
  ['enter.pose.no-integer-check', S, 'const pose = Number.isInteger(event.st) ? POSES[event.st] : undefined;', 'const pose = POSES[event.st] ?? POSES[0];'],
  ['enter.pose.never', S, '  if (pose) kept.push(', '  if (false) kept.push('],
  ['enter.pose.repeat-always', S, 'repeat: event.st !== 1, play: true', 'repeat: true, play: true'],
  ['enter.aura.delete-line', S, '  kept.push(...auraCues(next, tables, actor, scope));\n  return { state: next, cues: kept };', '  return { state: next, cues: kept };'],
  // odin-state-cues.mjs status()
  ['status.on.truthy', S, '  const on = event.on === 1;', '  const on = Boolean(event.on);'],
  ['status.truthy.strict', S, '  const truthy = Boolean(event.on);', '  const truthy = event.on === 1;'],
  ['status.statuses.negated', S, 'if (on) next.statuses[type] = 1; else delete next.statuses[type];', 'if (!on) next.statuses[type] = 1; else delete next.statuses[type];'],
  ['status.spawn.never', S, '  if (has(sc.spawn, type)) {', '  if (false) {'],
  ['status.spawn.on-off-swapped', S, 'const raw = on ? sc.spawn[type].on : sc.spawn[type].off;', 'const raw = on ? sc.spawn[type].off : sc.spawn[type].on;'],
  ['status.spawn.null-played', S, '    if (raw !== null) cues.push(', '    cues.push('],
  ['status.attachment.never', S, '  if (has(sc.attachments, type)) {', '  if (false) {'],
  ['status.attachment.on-negated', S, '    const item = sc.attachments[type];\n    if (on) {', '    const item = sc.attachments[type];\n    if (!on) {'],
  ['status.tint.never', S, '  if (sc.tint.includes(type)) {', '  if (false) {'],
  ['status.tint.delete-line', S, '    cues.push(...virtueCues(next, truthy ? next.virtue | bit : next.virtue & ~bit, tables, actor));\n', ''],
  ['status.tint.on-off-swapped', S, 'truthy ? next.virtue | bit : next.virtue & ~bit', 'truthy ? next.virtue & ~bit : next.virtue | bit'],
  ['status.tint.or-to-xor', S, 'truthy ? next.virtue | bit : next.virtue & ~bit', 'truthy ? next.virtue ^ bit : next.virtue & ~bit'],
  ['status.tint.clear-to-xor', S, 'truthy ? next.virtue | bit : next.virtue & ~bit', 'truthy ? next.virtue | bit : next.virtue ^ bit'],
  ['status.tint.strict-on', S, 'truthy ? next.virtue | bit : next.virtue & ~bit', 'on ? next.virtue | bit : next.virtue & ~bit'],
  ['status.truth-only.never', S, '  if (has(sc.truthOnly, type)) {', '  if (false) {'],
  ['status.truth-only.negated', S, 'next.flags[sc.truthOnly[type]] = on ? 1 : 0;', 'next.flags[sc.truthOnly[type]] = on ? 0 : 1;'],
  ['status.truth-only.no-visibility', S, '    cues.push(...visibilityCues(next, tables, actor, context));\n  }\n  // value-dependent', '  }\n  // value-dependent'],
  ['status.needs-val.never', S, '  if (has(sc.needsVal, type)) {', '  if (false) {'],
  ['status.needs-val.known-always', S, 'const known = Number.isInteger(event.v1);', 'const known = true;'],
  ['status.needs-val.store-off', S, 'if (on && known) next.vals[type] = event.v1;', 'if (known) next.vals[type] = event.v1;'],
  ['status.needs-val.store-unknown', S, 'if (on && known) next.vals[type] = event.v1;', 'if (on) next.vals[type] = event.v1;'],
  ['status.needs-val.reason-known', S, "const reason = on && !known ? 'needs-val' : 'val-visual-pending';", "const reason = on ? 'needs-val' : 'val-visual-pending';"],
  ['status.needs-val.op-negated', S, "cues.push({ ...base, op: on ? 'start' : 'stop', kind: 'status'", "cues.push({ ...base, op: on ? 'stop' : 'start', kind: 'status'"],
  ['status.needs-val.value-always', S, "...(on && known ? { value: event.v1 } : {})", "...(known ? { value: event.v1 } : {})"],
  ['status.effects.never', S, '  if (has(sc.effects, type)) {', '  if (false) {'],
  ['status.effects.absent-is-on', S, 'const state = event.on === undefined ? 1 : event.on;', 'const state = event.on;'],
  ['status.effects.start-truthy', S, '    if (state === 1) {', '    if (state) {'],
  ['status.effects.loop-repeat', S, '        if (next.loops.includes(key)) continue;\n', ''],
  ['status.effects.stop-any', S, '    } else if (state === 0) {', '    } else {'],
  ['status.guard.never', S, '  if (tables.guard.statuses.includes(type)) {', '  if (false) {'],
  ['status.guard.duplicate', S, 'if (truthy && !next.guards.includes(type)) next.guards.push(type);', 'if (truthy) next.guards.push(type);'],
  ['status.guard.remove-always', S, '    else if (!truthy) next.guards = next.guards.filter(item => item !== type);', '    else next.guards = next.guards.filter(item => item !== type);'],
  ['status.clairvoyance.anyone', S, "if (name === 'CLAIRVOYANCE' && actor === context.selfId)", "if (name === 'CLAIRVOYANCE')"],
  ['status.clairvoyance.never', S, "if (name === 'CLAIRVOYANCE' && actor === context.selfId)", 'if (false)'],
  // PR #614 review (R1): decisions / statements the table missed, and the hot path (M52 / M53) allocating once more per mv or walking the scene
  ['x.walk.xy.delete-line', E, '  entity.x = fx; entity.y = fy;\n  // RBL EntityWalk.js:449-462', '  // RBL EntityWalk.js:449-462'],
  ['x.walk.catch-up.max-to-min', E, 'Math.max(t0, at - entity.spd)', 'Math.min(t0, at - entity.spd)'],
  ['x.walk.catch-up.minus-to-plus', E, 'Math.max(t0, at - entity.spd)', 'Math.max(t0, at + entity.spd)'],
  ['x.walk.spd.gt0-to-gt1', E, 'Number.isSafeInteger(spd) && spd > 0)', 'Number.isSafeInteger(spd) && spd > 1)'],
  ['x.walk.spd.gt0-to-ne0', E, 'Number.isSafeInteger(spd) && spd > 0)', 'Number.isSafeInteger(spd) && spd !== 0)'],
  ['x.enter.assets.context-ignored', S, '  const assets = context.assets ?? new Set();\n  const self = actor === context.selfId', '  const assets = new Set();\n  const self = actor === context.selfId'],
  ['x.enter.pose.repeat-negated', S, 'repeat: event.st !== 1, play: true', 'repeat: event.st === 1, play: true'],
  ['x.status.attachment.shown-always', S, 'const shown = assets.has(item.file);', 'const shown = true;'],
  ['x.status.loops.stop-filter-negated', S, '        next.loops = next.loops.filter(item => item !== key);', '        next.loops = next.loops.filter(item => item === key);'],
  ['x.status.guard.filter-negated', S, 'next.guards = next.guards.filter(item => item !== type);', 'next.guards = next.guards.filter(item => item === type);'],
  ['x.status.clairvoyance.value-strict', S, "key: 'intravision', value: truthy, draw: true", "key: 'intravision', value: on, draw: true"],
  ['x.status.tint.bit-zero', S, '    const bit = tables.virtue.statuses[type].bit;', '    const bit = 0;'],
  ['h.alloc.new-key', E, '  entity.x = fx; entity.y = fy;\n', '  entity.x = fx; entity.y = fy; entity.lastMv = { spd };\n'],
  ['h.alloc.nested-in-walk', E, 'walked: before?.walking ? before.walked : 0 };', 'walked: before?.walking ? before.walked : 0, meta: { spd } };'],
  ['h.alloc.module-history', E, '  if (Number.isSafeInteger(spd) && spd > 0) entity.spd = spd;\n', '  if (Number.isSafeInteger(spd) && spd > 0) entity.spd = spd;\n  (globalThis.__mvHistory ??= []).push({ spd });\n'],
  ['h.alloc.temp-copy', E, 'const before = entity.walk ? position(entity, at) : null;', 'const before = entity.walk ? { ...position(entity, at) } : null;'],
  ['h.on.scene-scan', E, "      case 'mv': walk(", "      case 'mv': void [...active.values()].length; walk("],
];
// Not in the table, equivalent on the Native contract (lesson M70: shown by running both versions through store.apply / values, every
// event kind x id / s / t in {known, unknown, null, undefined}: 125 contract cases equal; REPORT has the log). Only an off-contract
// event carrying both an unknown id and an s differs. Removing the fallback instead makes test-g211-sight-entity-mutations'
// 'use misdirected to caster' unreachable, so it stays as it was.
export const EQUIVALENT = [
  ['apply.lookup.no-source-fallback', E, "(event.e === 'use' ? event.t : event.s)) ?? active.get(event.s);", "(event.e === 'use' ? event.t : event.s));"],
  // R1 (lesson M70, REPORT has both logs): equivalent in the steady state (TurboFan), the hot path's tier: there V8 scalar-replaces the
  // one-element array, so the measured bytes per mv equal head's; the value written is the same number for every spd. Cold or after a
  // deopt (Maglev / Sparkplug / interpreter) each mv with spd allocates the array, about 56-72 B more (R1 review m1).
  ['h.alloc.boxed-spd', E, 'spd > 0) entity.spd = spd;', 'spd > 0) entity.spd = [spd][0];'],
  // R1: next.virtue is always an integer the setter wrote (initialState 0, or a mask an earlier in / sc stored), and mask is an integer,
  // so == and === agree; only a caller handing stateCues a prev whose virtue is not a number tells them apart.
  ['x.virtue.same-mask.loose', S, 'if (mask === next.virtue) return [];', 'if (mask == next.virtue) return [];'],
];

// The preload a mutant child runs with: the in-memory change, plus a memory watchdog (lesson 11/07: --max-old-space-size does not bound
// memory outside the V8 heap) that ends a child over 2 GiB with MEMHOG, so it is classified INVALID, never KILLED.
export function preload(mutant) {
  const head = `setInterval(() => { if (process.memoryUsage().rss > 2 * 2 ** 30) { process.stderr.write('MEMHOG\\n'); process.exit(97); } }, 500).unref();`;
  if (!mutant) return head;
  return `${head}
    import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) {
      const result = next(url, context);
      if (!url.endsWith('/${mutant[1]}')) return result;
      const source = String(result.source).replaceAll('\\r\\n', '\\n');
      const from = ${JSON.stringify(mutant[2])};
      if (source.split(from).length !== 2) throw Error('mutation anchor drift: ${mutant[0]}');
      return {...result, source: source.replace(from, () => ${JSON.stringify(mutant[3])})};
    }});`;
}

// One mutant (or the baseline, mutant null) against its test files, sequentially; resolves { verdict, ms, output } with verdict
// BASELINE-GREEN / BASELINE-RED / KILLED / SURVIVED / INVALID (anchor drift, load error, signal, MEMHOG, TIMEOUT).
export function runMutant(mutant, { file = mutant?.[1], timeoutMs = 120000, env = {} } = {}) {
  const tests = mutant ? TESTS[mutant[1]] : [...new Set([...ENTITY_TESTS, ...STATE_TESTS])];
  const childEnv = { ...process.env, ODIN_STATE_FUZZ_SEQ: '40', ...env };
  delete childEnv.NODE_TEST_CONTEXT;
  const started = Date.now();
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', `data:text/javascript;base64,${Buffer.from(preload(mutant)).toString('base64')}`,
      '--test', '--test-concurrency=1', '--test-timeout=100000', ...tests], { cwd: ROOT, env: childEnv, windowsHide: true });
    let output = '', timedOut = false;
    const keep = chunk => { if (output.length < 4 * 2 ** 20) output += chunk; };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const ms = Date.now() - started;
      let verdict;
      if (timedOut) verdict = 'TIMEOUT';
      else if (/MEMHOG/.test(output) || code === 97) verdict = 'MEMHOG';
      else if (signal || /mutation anchor drift|SyntaxError|ERR_MODULE_NOT_FOUND|out of memory/.test(output)) verdict = 'INVALID';
      else if (!mutant) verdict = code === 0 ? 'BASELINE-GREEN' : 'BASELINE-RED';
      else if (code === 0) verdict = 'SURVIVED';
      else verdict = /ERR_ASSERTION|AssertionError/.test(output) ? 'KILLED' : 'INVALID';
      resolve({ id: mutant?.[0] ?? 'baseline', file: file ?? null, verdict, code, signal, ms, output });
    });
  });
}
