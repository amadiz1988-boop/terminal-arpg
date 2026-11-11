// G8L-211 S15: skill events reach eye.effect / eye.stop through the existing combat and sight entries.
// Literals are the Legacy table rows (SkillEffect / SkillUnit, roBrowserLegacy), not values computed by the product.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mountFx, settled } from './lib/odin-fx-fixture.mjs';
import '../ops/ro-stack/dashboard/odin-skill-tables.generated.js';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/odin-combat-view.mjs';
import { combatSkillHitCues } from '../ops/ro-stack/dashboard/odin-skill-cues.mjs';

const counts = h => [0, 1].map(id => h.stats().effects.filter(effect => effect.effectId === id).length);
const ofId = (h, id) => h.stats().effects.filter(effect => effect.effectId === id);

function sceneOf() {
  return createOdinCombatView({
    timeline: { offset: () => 0, subscribe() { return () => {}; } },
    identity: () => ({ charId: 150160, heroId: 10, session: 'skillfx' }),
    now: () => 0,
    hero: { draw() { return false; }, reset() {}, destroy() {} },
    loadMonsters: async () => ({ monsters: {} }),
    loadImage: async () => ({}),
  });
}

function mountWired(t, sight) {
  const scene = sceneOf();
  const saved = globalThis.roOdinEye;
  globalThis.roOdinEye = { ...saved, mount: options => saved.mount({ ...options, scene, ...(sight ? { sight } : {}) }) };
  let host;
  try { host = mountFx(); } finally { globalThis.roOdinEye = saved; }
  t.after(() => host.cleanup());
  return host;
}

function hitCue(h, patch, facts) {
  return { kind: 'hit', eventId: 'skillfx:hit', entity: 20, damage: 120, t: h.now(), segment: 0, hand: 0,
    facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: 1, dmo: 1, dmg: 120, dmg2: 0, div: 1, ty: 0, skl: 5, lv: 1, ...facts },
    ...patch };
}

function recorder() {
  const calls = [], stops = [];
  let token = 40;
  const eye = {
    effect(id, actor, t, related, last) {
      calls.push({ id, actor, t, related, last });
      return last && last.persistent ? { count: 1, token: ++token } : 1;
    },
    stop(value) { stops.push(value); return 1; },
  };
  return { calls, stops, eye };
}

const pc = (id, extra) => ({ id, kd: id === 20 ? 'mob' : 'pc', action: 'idle', cls: id === 20 ? 1002 : 0, ...extra });

describe('wiring', { concurrency: false }, () => {
test('skillfx bash hit plays hitEffectId on the target once', async t => {
  const h = mountWired(t);
  await settled();
  h.attack({ skl: 5, lv: 1 });
  h.step(1); await settled(); h.step(1);
  assert.deepEqual(counts(h), [0, 8], 'SM_BASH hitEffectId [0,1]: 0 is outside fx scope, 1 is eight 2D layers on the target');
  assert.ok(ofId(h, 1).every(effect => effect.entity === 20));
  assert.equal(ofId(h, 16).length, 0, 'spamSkillMotion is not this package');
  const again = h.cues.find(cue => cue.kind === 'hit');
  h.eye.onCombatCue(again);
  assert.deepEqual(counts(h), [0, 8], 'one event id plays once');
});

test('skillfx a basic hit and an incoming pc hit stay on the old path', async t => {
  const h = mountWired(t);
  await settled();
  h.attack({ ty: 0 });
  h.step(1); await settled(); h.step(1);
  assert.deepEqual(counts(h), [4, 0]);
  const before = h.stats().active;
  h.attack({ s: 20, t: 10, sk: 'mob', tk: 'pc', sc: 1002, tc: 0, ty: 10 });
  h.step(1); await settled(); h.step(1);
  assert.equal(h.stats().active, before, 'tk pc is not a basic hit');
});

test('skillfx without the combat scene a skill hit still does not become F11', async t => {
  const h = mountFx();
  t.after(() => h.cleanup());
  h.attack({ skl: 5, lv: 1, ty: 10 });
  h.step(1); await settled(); h.step(1);
  assert.equal(h.stats().active, 0);
  assert.equal(h.sounds.length, 0);
});

test('skillfx hitEffectOnce, first hit, caster hit, unknown id and a missing event id', async t => {
  const h = mountWired(t);
  await settled();
  h.eye.onCombatCue(hitCue(h, { eventId: 'bash-0', segment: 0 }));
  assert.equal(h.stats().active, 8);
  h.eye.onCombatCue(hitCue(h, { eventId: 'bash-0', segment: 1 }));
  assert.equal(h.stats().active, 16, 'Bash is not hitEffectOnce: the second segment plays');
  h.eye.onCombatCue(hitCue(h, { eventId: 'bash-0', segment: 1 }));
  assert.equal(h.stats().active, 16, 'the same segment does not play again');
  const mark = h.stats().active;
  h.eye.onCombatCue(hitCue(h, { eventId: 'fire-0', segment: 0 }, { skl: 17, lv: 5, ty: 8, dmg: 40, div: 3 }));
  const once = h.stats().active - mark;
  assert.ok(once > 0, 'MG_FIREBALL segment 0 plays');
  h.eye.onCombatCue(hitCue(h, { eventId: 'fire-0', segment: 1, damage: 40 }, { skl: 17, lv: 5, ty: 8, dmg: 40, div: 3 }));
  assert.equal(h.stats().active - mark, once, 'hitEffectOnce plays on segment 0 only');
  const beforeFirst = h.stats().active;
  h.eye.onCombatCue(hitCue(h, { eventId: 'first-0', segment: 0 }, { skl: 13 }));
  assert.equal(h.stats().active - beforeFirst, 8, 'skill 13 firstHitEffectId 1; hitEffectId 0 is not drawn');
  h.eye.onCombatCue(hitCue(h, { eventId: 'first-0', segment: 1 }, { skl: 13 }));
  assert.equal(h.stats().active - beforeFirst, 8, 'firstHitEffectId does not play after segment 0');
  const beforeCaster = h.stats().active;
  h.eye.onCombatCue(hitCue(h, { eventId: 'cast-hit', entity: 20 }, { skl: 86, s: 10, t: 20 }));
  assert.equal(h.stats().active, beforeCaster, 'skill 86 hitEffectIdOnCaster 117 is fromSrc, so this engine does not instance it');
  assert.ok(h.sounds.some(sound => sound.wav === 'effect/wizard_waterball_chulung'));
  assert.equal(ofId(h, 116).length, 0, 'before-hit is not spamSkillHit');
  const at = h.stats().active;
  assert.doesNotThrow(() => h.eye.onCombatCue(hitCue(h, { eventId: 'missing' }, { skl: 99999 })));
  assert.equal(h.stats().active, at);
  assert.doesNotThrow(() => h.eye.onCombatCue(hitCue(h, { eventId: undefined }, { skl: 5 })));
  assert.equal(h.stats().active, at);
  assert.doesNotThrow(() => h.eye.onCombatCue(hitCue(h, { damage: 0 }, { skl: 5, dmg: 0 })));
  assert.equal(h.stats().active, at);
  assert.doesNotThrow(() => h.eye.onCombatCue(hitCue(h, { eventId: 'basic-miss', damage: 0 }, { skl: 0, dmg: 0 })));
  assert.equal(h.stats().active, at, 'a zero-damage basic hit does not enter F11');
  const faults = h.diagnoses.length;
  const saved = globalThis.roOdinSkillTables;
  try {
    delete globalThis.roOdinSkillTables;
    assert.doesNotThrow(() => h.eye.onCombatCue(hitCue(h, { eventId: 'late' })));
    assert.equal(h.diagnoses.length, faults, 'a missing table is not a cue fault');
    assert.equal(h.stats().active, at);
  } finally {
    globalThis.roOdinSkillTables = saved;
  }
  h.eye.onCombatCue(hitCue(h, { eventId: 'late' }));
  assert.equal(h.stats().active - at, 8, 'the hit was not remembered before the table loaded');
  assert.deepEqual(combatSkillHitCues(null, 120), []);
  assert.deepEqual(combatSkillHitCues({ skl: 5, s: 10, t: 20, ty: 0, lv: 1 }, 0), []);
  const heard = h.sounds.length;
  h.eye.onCombatCue(hitCue(h, { eventId: 'off-map', entity: 999 }, { skl: 86, s: 20, t: 999 }));
  assert.ok(h.sounds.length > heard, 'hitEffectIdOnCaster still sounds from the caster when the target cannot be projected');
});

test('skillfx use, cast, ground and unit go through presentSkillSight once', () => {
  const scene = sceneOf();
  const rec = recorder();
  const row = pc(10);
  const view = { entities: [row, pc(20)], units: [] };
  row.use = { e: 'use', s: 10, t: 20, sk: 57, ok: 0 };
  assert.equal(scene.presentSkillSight(view, rec.eye, 1000), 2);
  assert.deepEqual(rec.calls.map(call => [call.id, call.actor, call.last]), [[70, 20, null], [144, 10, null]]);
  assert.equal(scene.presentSkillSight(view, rec.eye, 1016), 0, 'the same use object does not play again');
  row.use = null;
  assert.doesNotThrow(() => scene.presentSkillSight(view, rec.eye, 1032));
  assert.equal(rec.calls.length, 2);

  const cast = sceneOf();
  const castRec = recorder();
  const caster = pc(10, { cast: { e: 'cast', s: 10, sk: 271, ms: 0 } });
  assert.equal(cast.presentSkillSight({ entities: [caster], units: [] }, castRec.eye, 5), 1);
  assert.deepEqual(castRec.calls.map(call => [call.id, call.actor]), [[12, 10]]);
  assert.equal(cast.presentSkillSight({ entities: [caster], units: [] }, castRec.eye, 6), 0);

  const ground = sceneOf();
  const groundRec = recorder();
  const cell = pc(10, { gnd: { e: 'gnd', s: 10, sk: 21, lv: 1, x: 40, y: 41 } });
  assert.equal(ground.presentSkillSight({ entities: [cell], units: [] }, groundRec.eye, 7), 1);
  assert.deepEqual(groundRec.calls[0], { id: 30, actor: 10, t: 7, related: false, last: { position: { x: 40, y: 41 } } });
  const origin = pc(10, { gnd: { e: 'gnd', s: 10, sk: 21, lv: 1, x: 0, y: 0 } });
  const originRec = recorder();
  assert.equal(sceneOf().presentSkillSight({ entities: [origin], units: [] }, originRec.eye, 8), 1);
  assert.deepEqual(originRec.calls[0].last, { position: { x: 0, y: 0 } });
  const half = pc(10, { gnd: { e: 'gnd', s: 10, sk: 21, lv: 1, x: 40 } });
  const halfRec = recorder();
  sceneOf().presentSkillSight({ entities: [half], units: [] }, halfRec.eye, 9);
  assert.equal(halfRec.calls[0].last, null, 'one finite axis is not a cell');

  const unit = { e: 'unit', id: 50, x: 3, y: 4, kind: 127, src: 10, lv: 1 };
  const units = sceneOf();
  const unitRec = recorder();
  const board = { entities: [], units: [unit] };
  assert.equal(units.presentSkillSight(board, unitRec.eye, 10), 1);
  assert.equal(unitRec.calls[0].id, 25);
  assert.equal(unitRec.calls[0].actor, 50);
  assert.equal(unitRec.calls[0].last.persistent, true);
  assert.deepEqual(unitRec.calls[0].last.position, { x: 3, y: 4 });
  assert.equal(units.presentSkillSight(board, unitRec.eye, 11), 0);
  assert.deepEqual(unitRec.stops, []);
  board.units = [];
  assert.equal(units.presentSkillSight(board, unitRec.eye, 12), 0);
  assert.deepEqual(unitRec.stops, [41]);
  assert.equal(units.presentSkillSight(board, unitRec.eye, 13), 0);
  assert.deepEqual(unitRec.stops, [41], 'a gone unit stops once');

  const hidden = sceneOf();
  const hiddenRec = recorder();
  const trap = { e: 'unit', id: 51, x: 1, y: 1, kind: 126, src: 10, lv: 1 };
  assert.equal(hidden.presentSkillSight({ entities: [], units: [trap] }, hiddenRec.eye, 14), 0, 'kind 126 effect 315 is outside fx scope');
  assert.equal(hiddenRec.calls.length, 0);

  const unknown = sceneOf();
  const unknownRec = recorder();
  const who = pc(10, { use: { e: 'use', s: 10, t: 20, sk: 99999, ok: 0 } });
  assert.doesNotThrow(() => unknown.presentSkillSight({ entities: [who, pc(20)], units: [] }, unknownRec.eye, 15));
  assert.equal(unknownRec.calls.length, 0);
});

test('skillfx a sight event waits until the skill table is loaded', () => {
  const saved = globalThis.roOdinSkillTables;
  const scene = sceneOf();
  const rec = recorder();
  const row = pc(10, { use: { e: 'use', s: 10, t: 20, sk: 57, ok: 0 } });
  const view = { entities: [row, pc(20)], units: [] };
  try {
    delete globalThis.roOdinSkillTables;
    assert.equal(scene.presentSkillSight(view, rec.eye, 1), 0);
    assert.equal(rec.calls.length, 0);
  } finally {
    globalThis.roOdinSkillTables = saved;
  }
  assert.equal(scene.presentSkillSight(view, rec.eye, 2), 2, 'the event was not consumed while the table was missing');
});

test('skillfx the open eye presents sight skills and a throwing sight does not stop the frame', async t => {
  const cast = { e: 'cast', s: 10, sk: 271, ms: 0 };
  const view = { entities: [pc(10, { cast })], units: [] };
  const h = mountWired(t, () => view);
  await settled();
  h.step(20);
  assert.ok(h.sounds.some(sound => sound.wav === 'effect/ef_beginspell'), 'frame called presentSkillSight');
  const heard = h.sounds.length;
  const alive = h.stats().active;
  h.step(20);
  assert.equal(h.sounds.length, heard);
  assert.equal(h.stats().active, alive);
  const boom = mountWired(t, () => { throw new Error('sight down'); });
  await settled();
  assert.doesNotThrow(() => boom.step(20));
  assert.ok(boom.eye.state().frames > 1);
});

const CHILD = process.env.ODIN_SKILLFX_MUTANT_CHILD === '1';
const CUES = 'odin-skill-cues.mjs';
const ENGINE = 'odin-fx-engine.mjs';
const SIGHT = 'odin-sight-view.mjs';
const EYE = 'odin-eye.js';
const COMBAT = 'odin-combat-view.mjs';
// Each changed decision: delete the line, and change the comparison. The public tests above are what kills them.
const MUTANTS = [
  ['hit slots dropped', CUES, `    if (cue.slot !== 'hitEffectId' && cue.slot !== 'hitEffectIdOnCaster' && cue.slot !== 'firstHitEffectId') continue;\n`, ``],
  ['hit slots inverted', CUES, `cue.slot !== 'hitEffectId'`, `cue.slot === 'hitEffectId'`],
  ['first hit later segments kept', CUES, `    if (cue.slot === 'firstHitEffectId' && segment > 0) continue;\n`, ``],
  ['first hit also skipped on segment 0', CUES, `cue.slot === 'firstHitEffectId' && segment > 0`, `cue.slot === 'firstHitEffectId' && segment >= 0`],
  ['hitEffectOnce ignored', CUES, `  if (segment > 0 && entry && entry.hitEffectOnce) return [];\n`, ``],
  ['every later segment skipped', CUES, `segment > 0 && entry && entry.hitEffectOnce`, `segment > 0`],
  ['hitEffectOnce includes segment 0', CUES, `segment > 0 && entry && entry.hitEffectOnce`, `segment >= 0 && entry && entry.hitEffectOnce`],
  ['missing table still builds rows', CUES, `  if (!tables) return null;\n`, ``],
  ['skill row gates dropped', CUES, `  if (!facts || !(facts.skl > 0) || !(damage > 0)) return [];\n`, ``],
  ['skill id gate inverted', CUES, `!(facts.skl > 0)`, `facts.skl > 0`],
  ['damage gate inverted', CUES, `!(damage > 0)`, `damage > 0`],
  ['undrawable hit rows kept', CUES, `    if (!cue.draw) continue;\n`, ``],
  ['hit actor is always the caster', ENGINE, `const actor = row.on === 'target' ? cue.entity : f.s;`, `const actor = f.s;`],
  ['hit actor is always the target', ENGINE, `const actor = row.on === 'target' ? cue.entity : f.s;`, `const actor = cue.entity;`],
  ['skill hit call removed', ENGINE, `      if (f.skl > 0) { playSkillHit(cue, f); return; }\n`, ``],
  ['skill hit gate inverted', ENGINE, `if (f.skl > 0) { playSkillHit(cue, f); return; }`, `if (!(f.skl > 0)) { playSkillHit(cue, f); return; }`],
  ['basic-hit mob gate removed', ENGINE, `      if (f.tk !== 'mob') return;\n`, ``],
  ['basic-hit mob gate inverted', ENGINE, `if (f.tk !== 'mob') return;`, `if (f.tk === 'mob') return;`],
  ['zero damage still enters onCue', ENGINE, `if (!enabled() || cue.kind !== 'hit' || !f || !(cue.damage > 0)) return;`, `if (!enabled() || cue.kind !== 'hit' || !f) return;`],
  ['skill hit plays with no event id', ENGINE, `      if (rows == null) return;\n      if (cue.eventId === undefined || cue.eventId === null) return;\n`, `      if (rows == null) return;\n`],
  ['skill hit remembers nothing', ENGINE, `      if (!remember(events, cue.eventId + '|' + (cue.segment ?? 0) + '|sk')) return;\n`, ``],
  ['unloaded table is remembered', ENGINE, `      if (rows == null) return;\n`, ``],
  ['ground position dropped', SIGHT, `      if (positioned) last.position = { x: cue.x, y: cue.y };\n`, ``],
  ['ground position inverted', SIGHT, `if (positioned) last.position = { x: cue.x, y: cue.y };`, `if (!positioned) last.position = { x: cue.x, y: cue.y };`],
  ['one axis is enough for a cell', SIGHT, `Number.isFinite(cue.x) && Number.isFinite(cue.y)`, `Number.isFinite(cue.x) || Number.isFinite(cue.y)`],
  ['position object requires both flags', SIGHT, `if (positioned || cue.persistent)`, `if (positioned && cue.persistent)`],
  ['undrawable sight rows kept', SIGHT, `    if (!cue.draw) return 0;\n`, ``],
  ['motion effect is drawn', SIGHT, `    if (cue.slot === 'motionEffect') return 0;\n`, ``],
  ['non-effect cues are sent to the eye', SIGHT, `    if (kind !== 'effect' && kind !== 'ring' && kind !== 'lockon' && kind !== 'groundSample' && kind !== 'groundUnit') return 0;\n`, ``],
  ['persistent flag dropped', SIGHT, `      if (cue.persistent) last.persistent = true;\n`, ``],
  ['unit stop removed', SIGHT, `    for (let i = 0; i < tokens.length; i++) if (typeof eye.stop === 'function') eye.stop(tokens[i]);\n`, ``],
  ['unit stop inverted', SIGHT, `typeof eye.stop === 'function'`, `typeof eye.stop !== 'function'`],
  ['living units are stopped', SIGHT, `if (rec.gen !== unitGen) deadIds.push(id);`, `if (rec.gen === unitGen) deadIds.push(id);`],
  ['gone units are not collected', SIGHT, `  function collectDead(rec, id) { if (rec.gen !== unitGen) deadIds.push(id); }\n`, `  function collectDead() {}\n`],
  ['unit end pass removed', SIGHT, `      if (unitSeen.size) endUnits(eye);\n`, ``],
  ['seen event plays every frame', SIGHT, `    if (prev === next || (prev === undefined && next === null)) return 0;\n`, ``],
  ['new event is treated as already seen', SIGHT, `prev === next || (prev === undefined && next === null)`, `prev !== next || (prev === undefined && next === null)`],
  ['cleared event is played', SIGHT, `    if (!next) return 0;\n`, ``],
  ['table-less frame consumes the event', SIGHT, `      if (!globalThis.roOdinSkillTables) return 0;\n`, ``],
  ['frame no longer presents skills', EYE, `try { scene.presentSkillSight(skillView, skillSink, t); } catch (error) { if (fx) fxFault(fx.cueFailed, error); }`, ``],
  ['a throwing sight aborts the frame', EYE, `try { skillView = options.sight(t); } catch { skillView = null; }`, `skillView = options.sight(t);`],
  ['combat view drops the sight call', COMBAT, `  function presentSkillSight(view, eye, t) { return world.presentSkillSight(view, eye, t); }`, `  function presentSkillSight(view, eye, t) { return 0; }`],
  ['scene does not install skill hits', EYE, `if (typeof value?.skillHitCues === 'function') fx?.setSkillHits(value.skillHitCues); `, ``],
];

const EQUIVALENT = new Set(['motion effect is drawn']);
if (!CHILD) test('mutant catalog kills every changed decision', { timeout: 600000 }, () => {
  const hook = new URL('./fixtures/odin-skillfx-mutation-hook.mjs', import.meta.url).href;
  const file = fileURLToPath(import.meta.url);
  const killed = [];
  const survived = [];
  const equivalent = [];
  for (const [name, target, anchor, replacement] of MUTANTS) {
    const env = { ...process.env, ODIN_SKILLFX_MUTANT: JSON.stringify([target, anchor, replacement]), ODIN_SKILLFX_MUTANT_CHILD: '1' };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import', hook, '--test', '--test-isolation=none', '--test-timeout=60000', file], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env,
      encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
    });
    const out = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    const tool = out.includes('MUTATION_TOOL_ERROR') || !out.includes('MUTATION_APPLIED');
    const dead = !tool && result.status !== 0;
    const line = `${tool ? 'TOOL' : EQUIVALENT.has(name) ? 'EQUIVALENT' : dead ? 'KILLED' : 'SURVIVED'} ${result.status} ${name}`;
    console.log(line);
    if (EQUIVALENT.has(name)) {
      if (!dead && !tool) equivalent.push(name);
      else survived.push({ name, status: result.status, tail: out.slice(-500) });
    } else if (dead) killed.push(name);
    else survived.push({ name, status: result.status, tail: out.slice(-500) });
  }
  const proof = [
    'EQUIVALENT motion effect is drawn',
    'Public presentSkillSight calls for use 57, cast 271, ground 21 and unit 127 stay the same with the motionEffect skip removed.',
    'Those events do not carry slot motionEffect (spamSkillMotion is P3 and is not on cast/use/gnd/unit).',
    'Bash through onCombatCue still has zero effect 16.',
  ];
  writeFileSync('E:/codex-task-data/g211-skillfx-wiring/mutation-log.txt', [
    ...killed.map(name => `KILLED ${name}`),
    ...equivalent.map(name => `EQUIVALENT ${name}`),
    ...survived.map(item => `SURVIVED ${item.status} ${item.name}`),
    ...proof,
  ].join('\n') + '\n', 'utf8');
  assert.deepEqual(survived.map(item => item.name), []);
  assert.deepEqual(equivalent, ['motion effect is drawn']);
  assert.equal(killed.length, MUTANTS.length - EQUIVALENT.size);
});
});
