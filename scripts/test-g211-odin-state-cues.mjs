// G8L-211 odin S16-A: sight state events -> cue descriptions (data layer only; no DOM, engine or browser).
// Expected values are literals read from roBrowserLegacy 00018f7 (Legacy path:line beside each case), never computed by
// the product. Legacy root = src/ of E:/codex-task-data/upstream/roBrowserLegacy.
import assert from 'node:assert/strict';
import test from 'node:test';
import '../ops/ro-stack/dashboard/odin-state-tables.generated.js';
import { initialState, stateCues } from '../ops/ro-stack/dashboard/odin-state-cues.mjs';

const tables = globalThis.roOdinStateTables;
// Status ids: DB/Status/StatusConst.js (name: id).
const SC = { KYRIE: 19, AUTOGUARD: 58, PARRYING: 104, HIDING: 4, RUN: 133, TING: 134, STOP: 95, CLAIRVOYANCE: 184, SKE: 160,
  ROLLINGCUTTER: 339, CAMOUFLAGE: 360, SUMMON1: 363, STEALTHFIELD: 379, SHADOWFORM: 394, MONSTER_TRANSFORM: 621, C_MARKER: 755,
  UNLIMIT: 722, EXPLOSIONSPIRITS: 86, TWOHANDQUICKEN: 2, ENERGYCOAT: 31 };
// DB/Status/StatusState.js: BodyState, HealthState, EffectState.
const BODY = { STONE: 1, FREEZE: 2, STUN: 3, SLEEP: 4, STONEWAIT: 6 };
const HEALTH = { POISON: 1, CURSE: 2, SILENCE: 4, BLIND: 16 };
const EFFECT = { SIGHT: 1, HIDE: 2, CLOAK: 4, INVISIBLE: 0x40, RUWACH: 0x2000, CHASEWALK: 0x4000 };
const ALL_SCOPE = [...tables.fxScope, '202', '200', '201', '33', '215'];
const widened = { ...tables, fxScope: ALL_SCOPE };
// The scope gate (an id odin-fx-scope.json does not list is not drawn, it says why): the shipped scope with the given ids taken out.
const without = (...ids) => ({ tables: { ...tables, fxScope: tables.fxScope.filter(id => !ids.map(String).includes(String(id))) } });

const known = (extra = {}) => ({ ...initialState(), ...extra });
const run = (event, prev = known(), context = {}) => stateCues(event, prev, context);
const opt = (patch, prev, context) => run({ e: 'opt', at: 0, id: 7, body: 0, health: 0, effect: 0, ...patch }, prev, context);
const sc = (patch, prev, context) => run({ e: 'sc', at: 0, id: 7, type: SC.KYRIE, on: 1, ...patch }, prev, context);
const act = (patch, prev, context) => run({ e: 'act', at: 0, s: 1, t: 7, amo: 500, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0, ...patch }, prev, context);
const of = (list, kind) => list.filter(cue => cue.kind === kind);
const chain = (...steps) => steps.reduce((state, step) => step(state), known());
const withSc = (patch, context) => state => sc(patch, state, context).state;
const withOpt = (patch, context) => state => opt(patch, state, context).state;

test('guard: Kyrie + a normal hit with zero damage on both hands plays effect 336 on the target (Entity.js:706-709, StatusConst.js:32)', () => {
  const state = sc({ type: SC.KYRIE }).state;
  const [cue] = act({}, state).cues;
  assert.deepEqual(cue, { op: 'start', kind: 'effect', actor: 7, key: 'guard', source: 'guard', oneShot: true, delayMs: 500, effectId: 336, draw: true });
});

test('guard statuses are exactly Kyrie 19, Auto Guard 58, Parrying 104 (Entity.js:2967; StatusConst.js:32,71,117)', () => {
  assert.deepEqual([...tables.guard.statuses], [19, 58, 104]);
  for (const type of [19, 58, 104]) assert.equal(act({}, sc({ type }).state).cues.length, 1, `type ${type}`);
  for (const type of [18, 20, 57, 59, 103, 105]) assert.deepEqual(act({}, sc({ type }).state).cues, [], `type ${type}`);
});

test('guard needs action 0 and both damages 0 (Entity.js:706 pkt.action == 0 && damage == 0 && leftDamage == 0)', () => {
  const state = sc({ type: SC.AUTOGUARD }).state;
  for (const ty of [4, 8, 9, 10, 11, 13]) assert.deepEqual(act({ ty }, state).cues, [], `ty ${ty}`);
  assert.deepEqual(act({ dmg: 1 }, state).cues, [], 'right hand damage');
  assert.deepEqual(act({ dmg2: 1 }, state).cues, [], 'left hand damage');
  assert.equal(act({ ty: 0, dmg: 0, dmg2: 0 }, state).cues.length, 1);
});

test('guard without a guard status, unknown target or unknown attacker plays nothing (Entity.js:706 isGuard; :596 EntityManager.get)', () => {
  assert.deepEqual(act({}, known()).cues, []);
  assert.deepEqual(act({}, null).cues, []);
  assert.deepEqual(act({}, undefined).cues, []);
  assert.deepEqual(act({}, sc({ type: SC.PARRYING }).state, { known: id => id !== 1 }).cues, []);
});

test('guard: on:0 removes that status; isGuard stays while another guard status is on (Entity.js:2966-2975)', () => {
  const both = chain(withSc({ type: SC.KYRIE }), withSc({ type: SC.PARRYING }));
  assert.deepEqual(both.guards, [19, 104]);
  const once = sc({ type: SC.KYRIE, on: 0 }, both).state;
  assert.deepEqual(once.guards, [104]);
  assert.equal(act({}, once).cues.length, 1);
  const none = sc({ type: SC.PARRYING, on: 0 }, once).state;
  assert.deepEqual(none.guards, []);
  assert.deepEqual(act({}, none).cues, []);
  assert.deepEqual(sc({ type: SC.KYRIE, on: 1 }, sc({ type: SC.KYRIE, on: 1 }).state).state.guards, [19], 'a refresh does not add twice');
  assert.deepEqual(sc({ type: SC.KYRIE, on: undefined }, both).state.guards, [104], 'no state is falsy in processBlockStatus');
});

test('guard start tick is the attack motion, capped at 864 (432 x 2); no amo: the attacker attack_speed, 300 by default, 432 when that is 0 (Entity.js:103-105,616-630,709; Renderer/Entity/Entity.js:771)', () => {
  const state = sc({ type: SC.KYRIE }).state;
  assert.equal(act({ amo: 100 }, state).cues[0].delayMs, 100);
  assert.equal(act({ amo: 5000 }, state).cues[0].delayMs, 864);
  assert.equal(act({ amo: 864 }, state).cues[0].delayMs, 864);
  assert.equal(act({ amo: 0 }, state).cues[0].delayMs, 300, 'a fresh attacker has the prototype attack_speed 300 (Entity.js:771), not 432');
  assert.equal(act({ amo: 0 }, state, { attackSpeedOf: () => 250 }).cues[0].delayMs, 250, 'the attacker own attack_speed (:622)');
  assert.equal(act({ amo: 0 }, state, { attackSpeedOf: () => 5000 }).cues[0].delayMs, 864, 'the cap applies to the fallback too (:623)');
  assert.equal(act({ amo: 0 }, state, { attackSpeedOf: () => 0 }).cues[0].delayMs, 432, 'attack_speed 0 is falsy: AVG_ATTACK_SPEED (:622)');
  assert.equal(act({ amo: 0 }, state, { attackSpeedOf: () => undefined }).cues[0].delayMs, 300, 'the caller knows nothing: prototype default');
  assert.equal(act({}, state, { attackSpeedOf: () => 250 }).cues[0].delayMs, 500, 'a packet amo wins over attack_speed');
  assert.equal(act({ amo: 0, s: 5 }, state, { attackSpeedOf: id => (id === 5 ? 111 : 222) }).cues[0].delayMs, 111, 'asked for the attacker (s), not the target');
});

test('the attacker attack_speed is written back for every attack action, guarded or not (Entity.js:593-602,630)', () => {
  const state = sc({ type: SC.KYRIE }).state;
  assert.deepEqual(act({ amo: 700 }, state).attackSpeed, { id: 1, value: 700 });
  assert.deepEqual(act({ amo: 5000 }, state).attackSpeed, { id: 1, value: 864 }, 'stored capped');
  assert.deepEqual(act({ amo: 0 }, state, { attackSpeedOf: () => 250 }).attackSpeed, { id: 1, value: 250 });
  assert.deepEqual(act({ amo: 700, dmg: 5 }, state).attackSpeed, { id: 1, value: 700 }, 'a damaging hit stores it too');
  assert.deepEqual(act({ amo: 700 }, known()).attackSpeed, { id: 1, value: 700 }, 'a target without a guard status too');
  assert.deepEqual(act({ amo: 700 }, null).attackSpeed, { id: 1, value: 700 }, 'a target that is not in the table does not stop the write (:630 comes before the dst check at :656)');
  for (const ty of [0, 4, 8, 9, 10, 11, 13]) assert.deepEqual(act({ ty, amo: 700 }, state).attackSpeed, { id: 1, value: 700 }, `ty ${ty}`);
  for (const ty of [1, 2, 3, 5, 6, 7, 12]) assert.equal(act({ ty, amo: 700 }, state).attackSpeed, undefined, `ty ${ty} is not an attack`);
  assert.equal(act({ amo: 700 }, state, { known: () => false }).attackSpeed, undefined, 'no attacker, no write (:596)');
  assert.deepEqual([...tables.guard.attackActions], [0, 4, 8, 9, 10, 11, 13]);
  assert.equal(tables.guard.defaultAttackSpeed, 300);
});

test('opt.body freeze: blue tint and the pose stops on FREEZE2 (EntityState.js:261-275 FREEZE case)', () => {
  const { cues, state } = opt({ body: BODY.FREEZE });
  assert.deepEqual(of(cues, 'tint'), [{ op: 'set', kind: 'tint', actor: 7, key: 'tint:body', layer: 'body', color: [0, 0.4, 0.8, 1], draw: true }]);
  assert.deepEqual(of(cues, 'action').map(({ action, frame, repeat, play }) => [action, frame, repeat, play]), [['FREEZE2', 0, false, false]]);
  assert.equal(state.body, 2);
});

test('opt.body thaw: explosion sound, tint back to white, ReadyFight loops (EntityState.js:211-222)', () => {
  const frozen = opt({ body: BODY.FREEZE }).state;
  const { cues } = opt({ body: 0 }, frozen);
  assert.deepEqual(of(cues, 'sound').map(cue => [cue.file, cue.positional]), [['_frozen_explosion.wav', true]]);
  assert.deepEqual(of(cues, 'tint')[0].color, [1, 1, 1, 1]);
  assert.deepEqual(of(cues, 'action').map(({ action, repeat, play }) => [action, repeat, play]), [['READYFIGHT', true, true]]);
});

test('opt.body stone: dark tint and animation stops; stone-wait is grey with a curse sound (EntityState.js:232-250)', () => {
  const stone = opt({ body: BODY.STONE });
  assert.deepEqual(of(stone.cues, 'tint')[0].color, [0.1, 0.1, 0.1, 1]);
  assert.deepEqual(of(stone.cues, 'animation').map(cue => cue.play), [false]);
  const wait = opt({ body: BODY.STONEWAIT });
  assert.deepEqual(of(wait.cues, 'tint')[0].color, [0.3, 0.3, 0.3, 1]);
  assert.deepEqual(of(wait.cues, 'sound').map(cue => cue.file), ['_stonecurse.wav']);
  const broken = opt({ body: 0 }, stone.state);
  assert.deepEqual(of(broken.cues, 'sound').map(cue => cue.file), ['_stone_explosion.wav']);
  assert.deepEqual(of(broken.cues, 'animation').map(cue => cue.play), [true]);
});

test('opt.body stun and sleep: head attachments, stun sound; they need their sprite to exist (EntityState.js:206-208,252-285)', () => {
  const stun = opt({ body: BODY.STUN });
  assert.deepEqual(of(stun.cues, 'sound').map(cue => cue.file), ['_stun.wav']);
  assert.deepEqual(of(stun.cues, 'attachment').map(cue => [cue.key, cue.file, cue.draw, cue.reason]), [['status-stun', 'status-stun', false, 'asset-missing']]);
  const shown = opt({ body: BODY.STUN }, known(), { assets: new Set(['status-stun']) });
  assert.deepEqual(of(shown.cues, 'attachment').map(cue => [cue.draw, cue.head, cue.repeat]), [[true, true, true]]);
  const sleep = opt({ body: BODY.SLEEP }, known(), { assets: new Set(['status-sleep']) });
  assert.deepEqual(of(sleep.cues, 'attachment').map(cue => [cue.key, cue.draw]), [['status-sleep', true]]);
  assert.deepEqual(of(opt({ body: 0 }, sleep.state).cues, 'attachment').map(cue => [cue.op, cue.key]), [['stop', 'status-sleep']]);
  assert.deepEqual(of(opt({ body: 0 }, stun.state).cues, 'attachment').map(cue => [cue.op, cue.key]), [['stop', 'status-stun']]);
});

test('opt.body replaced: the old state is left before the new one is entered; same value does nothing (EntityState.js:194-196,206-231)', () => {
  const frozen = opt({ body: BODY.FREEZE }).state;
  assert.deepEqual(opt({ body: BODY.FREEZE }, frozen).cues, [], 'same value is skipped');
  const { cues } = opt({ body: BODY.STONE }, frozen);
  const order = cues.map(cue => cue.kind);
  assert.ok(order.indexOf('sound') < order.indexOf('tint'), 'thaw sound comes before the new tint');
  assert.deepEqual(of(cues, 'tint')[0].color, [0.1, 0.1, 0.1, 1]);
});

test('opt.health: curse, poison, blind, silence sounds and tints (EntityState.js:300-362)', () => {
  const sound = health => of(opt({ health }).cues, 'sound').map(cue => cue.file);
  assert.deepEqual(sound(HEALTH.CURSE), ['_curse.wav']);
  assert.deepEqual(sound(HEALTH.POISON), ['_poison.wav']);
  assert.deepEqual(sound(HEALTH.BLIND), ['_blind.wav']);
  assert.deepEqual(sound(HEALTH.SILENCE), ['_silence.wav']);
  const tint = health => of(opt({ health }).cues, 'tint')[0].color;
  assert.deepEqual(tint(HEALTH.POISON), [0.9, 0.4, 0.8, 1]);
  assert.deepEqual(tint(HEALTH.CURSE), [0.5, 0.15, 0.1, 1]);
  assert.deepEqual(tint(HEALTH.BLIND), [1, 1, 1, 1]);
  const both = tint(HEALTH.CURSE | HEALTH.POISON);
  assert.deepEqual(both.map(value => Number(value.toFixed(6))), [0.45, 0.06, 0.08, 1], 'curse and poison multiply (:322-324, :336-338)');
});

test('opt.health: only a newly set bit sounds; a repeat is silent; clearing curse / silence removes the attachment (EntityState.js:310-318,328-335,349-360)', () => {
  const poisoned = opt({ health: HEALTH.POISON }).state;
  const more = opt({ health: HEALTH.POISON | HEALTH.BLIND }, poisoned);
  assert.deepEqual(of(more.cues, 'sound').map(cue => cue.file), ['_blind.wav']);
  assert.deepEqual(opt({ health: HEALTH.POISON | HEALTH.BLIND }, more.state).cues, [], 'same value');
  const cursed = opt({ health: HEALTH.CURSE }, known(), { assets: new Set(['status-curse']) });
  assert.deepEqual(of(cursed.cues, 'attachment').map(cue => [cue.key, cue.opacity, cue.draw]), [['status-curse', 0.5, true]]);
  assert.deepEqual(of(opt({ health: 0 }, cursed.state).cues, 'attachment').map(cue => [cue.op, cue.key]), [['stop', 'status-curse']], 'only the cleared bit removes its own attachment (:324-326)');
  const silent = opt({ health: HEALTH.SILENCE }, known(), { assets: new Set(['emotion']) });
  assert.deepEqual(of(silent.cues, 'attachment').map(cue => [cue.key, cue.frame, cue.depth, cue.draw]), [['status-silence', 10, 5, true]]);
  assert.deepEqual(of(opt({ health: 0 }, silent.state).cues, 'attachment').map(cue => [cue.op, cue.key]), [['stop', 'status-silence']]);
  assert.equal(of(opt({ health: HEALTH.SILENCE }).cues, 'attachment')[0].draw, false, 'emotion sprite missing -> not drawn');
});

test('Sight and Ruwach: bit clear -> set starts, set -> clear stops, unchanged is silent (Entity.js:2526-2534; EffectConst.js:34,45)', () => {
  const sight = opt({ effect: EFFECT.SIGHT });
  assert.deepEqual(of(sight.cues, 'effect'), [{ op: 'start', kind: 'effect', actor: 7, key: 'option:SIGHT', source: 'effectState:SIGHT', effectId: 22, draw: true }]);
  assert.deepEqual(of(opt({ effect: EFFECT.SIGHT }, sight.state).cues, 'effect'), []);
  const off = of(opt({ effect: 0 }, sight.state).cues, 'effect');
  assert.deepEqual(off.map(cue => [cue.op, cue.effectId, cue.draw]), [['stop', 22, true]]);
  const ruwach = of(opt({ effect: EFFECT.RUWACH }).cues, 'effect');
  assert.deepEqual(ruwach.map(cue => [cue.op, cue.effectId, cue.draw, cue.reason]), [['start', 33, true, undefined]], 'effect 33 is in odin-fx-scope.json (S16-B)');
  const outside = of(opt({ effect: EFFECT.RUWACH }, undefined, without(33)).cues, 'effect');
  assert.deepEqual(outside.map(cue => [cue.op, cue.effectId, cue.draw, cue.reason]), [['start', 33, false, 'not-in-scope']], 'effect 33 is not in odin-fx-scope.json');
  const both = of(opt({ effect: EFFECT.SIGHT | EFFECT.RUWACH }).cues, 'effect').map(cue => cue.effectId);
  assert.deepEqual(both, [22, 33]);
});

test('entry never plays Sight / Ruwach: Legacy only does it in onEntityOptionChange (Entity.js:2526-2534)', () => {
  const entered = run({ e: 'in', id: 7, opt: EFFECT.SIGHT | EFFECT.RUWACH, lv: 1 }, null);
  assert.deepEqual(of(entered.cues, 'effect'), []);
  assert.equal(entered.state.effect, EFFECT.SIGHT | EFFECT.RUWACH);
});

test('hiding: invisible, hide, cloak, chase walk make the entity invisible; clearing shows it (EntityState.js:429-446)', () => {
  for (const [name, bit] of Object.entries({ INVISIBLE: EFFECT.INVISIBLE, HIDE: EFFECT.HIDE, CLOAK: EFFECT.CLOAK, CHASEWALK: EFFECT.CHASEWALK })) {
    const { cues, state } = opt({ effect: bit });
    assert.deepEqual(of(cues, 'tint')[0].color, [1, 1, 1, 0], name);
    assert.deepEqual(of(cues, 'visibility').map(cue => cue.visible), [false], name);
    assert.equal(state.visible, false, name);
    const back = opt({ effect: 0 }, state);
    assert.deepEqual(of(back.cues, 'visibility').map(cue => cue.visible), [true], name);
    assert.deepEqual(of(back.cues, 'tint')[0].color, [1, 1, 1, 1], name);
  }
  assert.deepEqual(opt({ effect: 0 }).cues, [], 'nothing changes, nothing is said');
});

test('intravision (Maya Purple): hidden entities become a black shape instead of vanishing (EntityState.js:432-441, Entity.js:2014-2022)', () => {
  const { cues } = opt({ effect: EFFECT.HIDE }, known(), { intravision: true });
  assert.deepEqual(of(cues, 'tint')[0].color, [0, 0, 0, 1]);
  assert.deepEqual(of(cues, 'visibility').map(cue => cue.visible), [false], 'isVisible() is still false');
  const plain = opt({ effect: EFFECT.HIDE }).state;
  const refreshed = run({ e: 'refresh', id: 7 }, plain, { intravision: true });
  assert.deepEqual(of(refreshed.cues, 'tint')[0].color, [0, 0, 0, 1], 'the caller re-sends refresh when the viewer gets Clairvoyance');
  const own = sc({ type: SC.CLAIRVOYANCE, id: 3 }, known(), { selfId: 3 });
  assert.deepEqual(of(own.cues, 'intravision').map(cue => cue.value), [true]);
  assert.deepEqual(of(sc({ type: SC.CLAIRVOYANCE, id: 3 }, known(), { selfId: 9 }).cues, 'intravision'), [], 'only the viewer own status counts');
  assert.deepEqual(of(sc({ type: SC.CLAIRVOYANCE, id: 3, on: 0 }, own.state, { selfId: 3 }).cues, 'intravision').map(cue => cue.value), [false]);
});

test('camouflage / stealth field / shadow form: on is the truth, no val needed (Entity.js:2236-2243,2291-2307; EntityState.js:448-474)', () => {
  const camouflage = sc({ type: SC.CAMOUFLAGE });
  assert.deepEqual(of(camouflage.cues, 'tint')[0].color, [1, 1, 1, 0.1]);
  assert.deepEqual(of(camouflage.cues, 'sound').map(cue => [cue.file, cue.positional]), [['effect/assasin_cloaking.wav', false]]);
  assert.equal(camouflage.state.visible, false);
  const stealth = sc({ type: SC.STEALTHFIELD });
  assert.deepEqual(of(stealth.cues, 'tint')[0].color, [1, 1, 1, 0.1]);
  const shadow = sc({ type: SC.SHADOWFORM });
  assert.deepEqual(of(shadow.cues, 'tint')[0].color, [0.2, 0.2, 0.2, 0.2]);
  assert.deepEqual(of(shadow.cues, 'sound').map(cue => [cue.file, cue.positional]), [['effect/assasin_cloaking.wav', true]]);
  const off = sc({ type: SC.CAMOUFLAGE, on: 0 }, camouflage.state);
  assert.deepEqual(of(off.cues, 'visibility').map(cue => cue.visible), [true]);
  assert.deepEqual(of(off.cues, 'tint')[0].color, [1, 1, 1, 1]);
  assert.deepEqual(of(sc({ type: SC.CAMOUFLAGE }).cues, 'status'), [], 'no needs-val noise for the truth-only ones');
});

test('sc on:1 starts the status loops once, on:0 stops them (StatusEffects.js:18-37; StatusEffectTable.js unlimit)', () => {
  const start = sc({ type: SC.UNLIMIT });
  assert.deepEqual(start.cues.map(cue => [cue.op, cue.effectId, cue.key, cue.draw, cue.reason]), [
    ['start', 'unlimit_loop_bottom', 'loop:722:unlimit_loop_bottom', false, 'non-numeric-effect'],
    ['start', 'unlimit_loop', 'loop:722:unlimit_loop', false, 'non-numeric-effect']]);
  assert.deepEqual(sc({ type: SC.UNLIMIT }, start.state).cues, [], 'a refresh keeps its one loop');
  const stop = sc({ type: SC.UNLIMIT, on: 0 }, start.state);
  assert.deepEqual(stop.cues.map(cue => [cue.op, cue.key]), [['stop', 'loop:722:unlimit_loop_bottom'], ['stop', 'loop:722:unlimit_loop']]);
  assert.deepEqual(stop.state.loops, []);
  assert.deepEqual(sc({ type: SC.UNLIMIT, on: 0 }).cues.map(cue => cue.op), ['stop', 'stop'], 'stop is harmless when nothing runs');
  assert.equal(start.state.statuses[SC.UNLIMIT], 1);
  assert.equal(Object.hasOwn(stop.state.statuses, SC.UNLIMIT), false);
});

test('sc without a state counts as on (Entity.js:2486-2488 MSG_STATE_CHANGE3/5 carry no state)', () => {
  const snapshot = sc({ type: SC.UNLIMIT, on: undefined });
  assert.deepEqual(snapshot.cues.map(cue => cue.op), ['start', 'start']);
});

test('sc start rows play every time; a status with no row says nothing (StatusEffectTable.js dancing knife start + loop)', () => {
  const start = sc({ type: 1193 });
  assert.deepEqual(start.cues.filter(cue => cue.oneShot).map(cue => cue.effectId), ['dancing_knife_skill_bottom_begin', 'dancing_knife_skill_begin']);
  assert.equal(sc({ type: 1193 }, start.state).cues.filter(cue => cue.oneShot).length, 2, 'start rows replay on a refresh');
  assert.deepEqual(sc({ type: 1 }).cues, []);
  assert.deepEqual(sc({ type: 1, on: 0 }).cues, []);
});

test('sc spawn statuses: hiding, run, ting, c_marker (Entity.js:2063,2138,2154,2393)', () => {
  const one = (type, on) => sc({ type, on }).cues.map(cue => [cue.effectId, cue.draw, cue.oneShot]);
  assert.deepEqual(one(SC.HIDING, 1), [[16, true, true]], 'EF_BASH 16 is in scope');
  assert.deepEqual(one(SC.HIDING, 0), [[215, true, true]], 'EF_SUMMONSLAVE 215 is in scope (S16-B)');
  assert.deepEqual(one(SC.RUN, 1), [[442, true, true]]);
  assert.deepEqual(one(SC.RUN, 0), [[444, true, true]]); // in scope since S16-B
  assert.deepEqual(one(SC.TING, 1), [[426, true, true]]); // in scope since S16-B
  assert.deepEqual(one(SC.TING, 0), [[426, true, true]], 'quake body plays for either state');
  const outside = (type, on) => sc({ type, on }, undefined, without(215, 444, 426)).cues.map(cue => [cue.effectId, cue.draw, cue.oneShot]);
  assert.deepEqual(outside(SC.HIDING, 0), [[215, false, true]], 'EF_SUMMONSLAVE 215 is not in scope');
  assert.deepEqual(outside(SC.RUN, 0), [[444, false, true]]);
  assert.deepEqual(outside(SC.TING, 1), [[426, false, true]]);
  assert.deepEqual(outside(SC.TING, 0), [[426, false, true]], 'quake body plays for either state');
  assert.deepEqual(one(SC.C_MARKER, 1), [['ef_c_marker2', false, true]]);
  assert.deepEqual(one(SC.C_MARKER, 0), [], 'c_marker only on state 1');
  assert.equal(sc({ type: SC.HIDING }).cues[0].reason, undefined);
  assert.equal(sc({ type: SC.C_MARKER }).cues[0].reason, 'non-numeric-effect');
});

test('sc stop attachment toggles with the status (Entity.js:2381 STOP)', () => {
  const on = sc({ type: SC.STOP }, known(), { assets: new Set(['\u00bd\u00ba\u00c5\u00e9']) });
  assert.deepEqual(on.cues.map(cue => [cue.op, cue.kind, cue.key, cue.draw]), [['start', 'attachment', 'status-stop', true]]);
  assert.deepEqual(sc({ type: SC.STOP }).cues.map(cue => [cue.draw, cue.reason]), [[false, 'asset-missing']]);
  assert.deepEqual(sc({ type: SC.STOP, on: 0 }).cues.map(cue => [cue.op, cue.key]), [['stop', 'status-stop']]);
});

test('opt3 buff tint: explosion spirits, energy coat, berserk-style rows; unmapped Kaite-style entries stay plain (EntityState.js:62-88,124-185)', () => {
  const spirits = sc({ type: SC.EXPLOSIONSPIRITS });
  assert.deepEqual(of(spirits.cues, 'tint'), [{ op: 'set', kind: 'tint', actor: 7, key: 'tint:virtue', layer: 'virtue', color: [1, 0.75, 0.75, 1], draw: true }]);
  assert.deepEqual(of(sc({ type: SC.TWOHANDQUICKEN }).cues, 'tint')[0].color, [1, 1, 0, 1], 'quicken: blue channel 0');
  assert.deepEqual(of(sc({ type: SC.ENERGYCOAT }).cues, 'tint')[0].color, [0.5, 0.5, 0.85, 1]);
  assert.deepEqual(of(sc({ type: SC.EXPLOSIONSPIRITS, on: 0 }, spirits.state).cues, 'tint')[0].color, [1, 1, 1, 1]);
  assert.deepEqual(of(sc({ type: SC.SKE }).cues, 'tint'), [], 'SKE is commented out in _stateToVirtue (:74)');
  const stacked = sc({ type: SC.TWOHANDQUICKEN }, spirits.state);
  assert.deepEqual(of(stacked.cues, 'tint')[0].color, [1, 0.75, 0.75, 1], 'explosion spirits (:135-139) overwrites the blue channel quicken set to 0 (:128-130)');
  assert.deepEqual(of(sc({ type: SC.TWOHANDQUICKEN }, stacked.state).cues, 'tint'), [], 'same mask, same color');
});

test('N2: statuses that need val1..3 are never guessed and never disturb other state (Entity.js:2228-2234,2246-2284,2333-2340)', () => {
  const base = chain(withSc({ type: SC.KYRIE }), withSc({ type: SC.EXPLOSIONSPIRITS }), withOpt({ body: BODY.FREEZE, health: HEALTH.POISON }));
  for (const type of [SC.ROLLINGCUTTER, SC.SUMMON1, SC.MONSTER_TRANSFORM]) {
    const { cues, state } = sc({ type }, base);
    assert.deepEqual(cues.map(cue => [cue.kind, cue.draw, cue.reason]), [['status', false, 'needs-val']], `type ${type}`);
    assert.deepEqual(state.guards, [19]);
    assert.equal(state.body, BODY.FREEZE);
    assert.equal(state.health, HEALTH.POISON);
    assert.equal(state.virtue, base.virtue);
    assert.deepEqual(state.layers, base.layers);
  }
  const rolling = sc({ type: SC.ROLLINGCUTTER, v1: 3 }, base);
  assert.deepEqual(rolling.cues.map(cue => [cue.draw, cue.reason, cue.value, cue.field]), [[false, 'val-visual-pending', 3, 'RollCounter']]);
  assert.equal(rolling.state.vals[SC.ROLLINGCUTTER], 3);
  const off = sc({ type: SC.ROLLINGCUTTER, on: 0 }, rolling.state);
  assert.deepEqual(off.cues.map(cue => [cue.op, cue.reason]), [['stop', 'val-visual-pending']]);
  assert.equal(Object.hasOwn(off.state.vals, SC.ROLLINGCUTTER), false);
  assert.equal(sc({ type: SC.SUMMON1, v1: 0 }).cues[0].reason, 'val-visual-pending', 'val 0 is a value, not missing');
  assert.equal(sc({ type: SC.ROLLINGCUTTER, v1: undefined }).cues[0].reason, 'needs-val');
});

test('N1: an entry or opt without body / health leaves those states alone instead of clearing them (clif.cpp:1288-1290 vs clif_sight.inc:150)', () => {
  const entered = run({ e: 'in', id: 7, opt: EFFECT.SIGHT, lv: 50 }, null);
  assert.equal(entered.state.body, 0);
  assert.deepEqual(entered.cues.filter(cue => cue.layer === 'body' || cue.layer === 'health'), []);
  const sick = chain(withOpt({ body: BODY.STONE, health: HEALTH.POISON }));
  const effectOnly = run({ e: 'opt', id: 7, effect: EFFECT.SIGHT }, sick);
  assert.equal(effectOnly.state.body, BODY.STONE);
  assert.equal(effectOnly.state.health, HEALTH.POISON);
  assert.deepEqual(effectOnly.state.layers.body, [0.1, 0.1, 0.1, 1]);
  assert.deepEqual(effectOnly.cues.filter(cue => ['tint', 'sound', 'action', 'animation'].includes(cue.kind)), []);
  const bodyOnly = run({ e: 'opt', id: 7, body: 0 }, sick);
  assert.equal(bodyOnly.state.health, HEALTH.POISON, 'a missing health is not a clear');
  assert.equal(effectOnly.state.effect, EFFECT.SIGHT);
  const nullBody = run({ e: 'opt', id: 7, body: null, health: 'x', effect: undefined }, sick);
  assert.deepEqual([nullBody.state.body, nullBody.state.health, nullBody.state.effect], [BODY.STONE, HEALTH.POISON, 0]);
  const withBody = run({ e: 'in', id: 7, opt: 0, lv: 1, body: BODY.FREEZE, health: HEALTH.CURSE }, null);
  assert.deepEqual([withBody.state.body, withBody.state.health], [BODY.FREEZE, HEALTH.CURSE], 'once Native sends them they apply');
  assert.equal(of(withBody.cues, 'tint').length, 2);
});

test('emotion: head frame from the Legacy index table, once; no sprite -> not drawn; unknown id -> not drawn (Entity.js:535-545; Emotions.js:7-17)', () => {
  const emo = (value, context) => run({ e: 'emo', at: 0, id: 7, emo: value }, known(), context).cues[0];
  assert.deepEqual(emo(0, { assets: new Set(['emotion']) }), { op: 'start', kind: 'emotion', actor: 7, key: 'emotion', once: true, frame: 0, file: 'emotion', head: true, depth: 5, draw: true });
  assert.equal(emo(4, { assets: new Set(['emotion']) }).frame, 5, 'ET_SWEAT (4) uses sprite frame 5');
  assert.equal(emo(1, { assets: new Set(['emotion']) }).frame, 1);
  assert.deepEqual([emo(1).draw, emo(1).reason], [false, 'asset-missing']);
  assert.deepEqual(emo(999, { assets: new Set(['emotion']) }), { op: 'start', kind: 'emotion', actor: 7, key: 'emotion', once: true, draw: false, reason: 'unknown-emotion' });
  assert.deepEqual(run({ e: 'emo', id: 7, emo: 0 }, null).cues, []);
});

test('99 aura: in.lv 99 starts, 98 does not (EntityAura.js:28,66; PLAN 1.12)', () => {
  const at99 = run({ e: 'in', id: 7, opt: 0, lv: 99 }, null, { tables: widened });
  assert.deepEqual(at99.cues, [{ op: 'start', kind: 'effect', actor: 7, source: 'aura99', key: 'aura:202', effectId: 202, draw: true }]);
  assert.equal(at99.state.aura, true);
  assert.deepEqual(run({ e: 'in', id: 7, opt: 0, lv: 98 }, null, { tables: widened }).cues, []);
  assert.deepEqual(run({ e: 'in', id: 7, opt: 0, lv: 175 }, null, { tables: widened }).cues.map(cue => cue.effectId), [202]);
  assert.deepEqual(run({ e: 'in', id: 7, opt: 0, lv: 0 }, null, { tables: widened }).cues, []);
  assert.deepEqual(run({ e: 'in', id: 7, opt: 0 }, null, { tables: widened }).cues, [], 'no level is not a level');
  assert.deepEqual(run({ e: 'in', id: 7, opt: 0, lv: null }, null, { tables: widened }).cues, []);
});

test('99 aura: default strength 1 plays only EF_LEVEL99_3 (202); 200 / 201 / 202 are in odin-fx-scope since S16-B (EntityAura.js:38; Map.js:66)', () => {
  assert.equal(tables.aura.preference, 1);
  assert.deepEqual([...tables.aura.simpleEffects], [202]);
  assert.deepEqual([...tables.aura.normalEffects], [200, 201, 202]);
  const cues = run({ e: 'in', id: 7, opt: 0, lv: 99 }, null).cues;
  assert.deepEqual(cues.map(cue => [cue.effectId, cue.draw, cue.reason]), [[202, true, undefined]]);
  const outside = run({ e: 'in', id: 7, opt: 0, lv: 99 }, null, without(200, 201, 202)).cues;
  assert.deepEqual(outside.map(cue => [cue.effectId, cue.draw, cue.reason]), [[202, false, 'not-in-scope']], '200 / 201 / 202 outside odin-fx-scope: the plain table says why');
  const full = run({ e: 'in', id: 7, opt: 0, lv: 99 }, null, { tables: { ...widened, aura: { ...tables.aura, preference: 2 } } }).cues;
  assert.deepEqual(full.map(cue => cue.effectId), [200, 201, 202], 'strength 2 plays all three (:39 aura < 2 ? simple : normal)');
  const off = run({ e: 'in', id: 7, opt: 0, lv: 99 }, null, { tables: { ...widened, aura: { ...tables.aura, preference: 0 } } }).cues;
  assert.deepEqual(off, [], 'aura 0 disables it');
});

test('99 aura: hidden entities have none; showing starts it, hiding stops it (EntityAura.js:67-69,96-98; Entity.js:2541)', () => {
  const ctx = { tables: widened };
  const hidden = run({ e: 'in', id: 7, opt: EFFECT.HIDE, lv: 99 }, null, ctx);
  assert.deepEqual(of(hidden.cues, 'effect'), []);
  const shown = opt({ effect: 0 }, hidden.state, ctx);
  assert.deepEqual(of(shown.cues, 'effect').map(cue => [cue.op, cue.effectId]), [['start', 202]]);
  const hiding = opt({ effect: EFFECT.CLOAK }, shown.state, ctx);
  assert.deepEqual(of(hiding.cues, 'effect').map(cue => [cue.op, cue.effectId, cue.draw]), [['stop', 202, true]]);
  assert.equal(hiding.state.aura, false);
  const again = opt({ effect: EFFECT.CLOAK }, hiding.state, ctx);
  assert.deepEqual(of(again.cues, 'effect'), []);
  const camo = sc({ type: SC.CAMOUFLAGE }, shown.state, ctx);
  assert.deepEqual(of(camo.cues, 'effect'), [], 'the sc switch only rewrites effectState; aura.load runs from the next opt / in (Entity.js:2238-2242, :285, :2542)');
  assert.equal(camo.state.aura, true);
  assert.deepEqual(of(opt({ effect: 0 }, camo.state, ctx).cues, 'effect').map(cue => [cue.op, cue.effectId]), [['stop', 202]], 'the next opt finds the entity invisible and removes the aura (EntityAura.js:67-69)');
  assert.deepEqual(of(run({ e: 'refresh', id: 7 }, camo.state, ctx).cues, 'effect'), [], 'refresh (the Clairvoyance rewrite, :2016-2021) does not load the aura either');
  const lowLevel = opt({ effect: EFFECT.CLOAK }, run({ e: 'in', id: 7, opt: 0, lv: 50 }, null, ctx).state, ctx);
  assert.deepEqual(of(lowLevel.cues, 'effect'), []);
});

test('99 aura: own level comes from state, other players from in.lv (PLAN 1.12; Main.js:334-335)', () => {
  const ctx = { tables: widened, selfId: 3, selfLv: 99 };
  assert.deepEqual(run({ e: 'in', id: 3, opt: 0, lv: 10 }, null, ctx).cues.map(cue => cue.effectId), [202], 'self uses selfLv');
  assert.deepEqual(run({ e: 'in', id: 3, opt: 0, lv: 99 }, null, { ...ctx, selfLv: 50 }).cues, [], 'in.lv is ignored for self');
  assert.deepEqual(run({ e: 'in', id: 3, opt: 0, lv: 99 }, null, { ...ctx, selfLv: undefined }).cues.map(cue => cue.effectId), [202], 'no state level: fall back to in.lv');
  assert.deepEqual(run({ e: 'in', id: 4, opt: 0, lv: 99 }, null, { ...ctx, selfLv: 1 }).cues.map(cue => cue.effectId), [202], 'others keep in.lv');
  assert.deepEqual(run({ e: 'in', id: 4, opt: 0, lv: 10 }, null, ctx).cues, [], 'others ignore selfLv');
  const self = known();
  const levelled = run({ e: 'lv', id: 3, lv: 99 }, self, ctx);
  assert.deepEqual(levelled.cues.map(cue => [cue.op, cue.effectId]), [['start', 202]]);
  assert.deepEqual(run({ e: 'lv', id: 3, lv: 98 }, levelled.state, ctx).cues.map(cue => cue.op), ['stop']);
  assert.deepEqual(run({ e: 'lv', id: 3, lv: undefined }, levelled.state, ctx).cues.map(cue => cue.op), ['stop']);
});

test('entities not in the table and other events are ignored; prev is never mutated (Entity.js:1979 EntityManager.get)', () => {
  for (const event of [{ e: 'opt', id: 7, body: 2, health: 0, effect: 0 }, { e: 'sc', id: 7, type: 19, on: 1 }, { e: 'lv', id: 7, lv: 99 }, { e: 'refresh', id: 7 }]) {
    assert.deepEqual(stateCues(event, null).cues, [], event.e);
    assert.equal(stateCues(event, null).state, null, event.e);
    assert.equal(stateCues(event, undefined).state, undefined, event.e);
  }
  assert.deepEqual(run({ e: 'hp', id: 7, hp: 1, mhp: 2 }).cues, []);
  const prev = known();
  const frozen = JSON.stringify(prev);
  chain(withSc({ type: SC.KYRIE }));
  sc({ type: SC.UNLIMIT }, prev);
  sc({ type: SC.ROLLINGCUTTER, v1: 4 }, prev);
  sc({ type: SC.CAMOUFLAGE }, prev);
  opt({ body: 2, health: 3, effect: 0x42 }, prev);
  run({ e: 'lv', id: 7, lv: 99 }, prev);
  assert.equal(JSON.stringify(prev), frozen);
  assert.equal(run({ e: 'emo', id: 7, emo: 0 }, prev).state, prev, 'emo and act do not change state');
});

test('tables: generated shapes the cue layer relies on (EntityState.js, Entity.js, EntityAura.js)', () => {
  assert.equal(tables.schema, 'odin-state-tables/1');
  assert.deepEqual({ ...tables.body.enum }, { STONE: 1, FREEZE: 2, STUN: 3, SLEEP: 4, STONEWAIT: 6, BURNING: 7, IMPRISON: 8, CRYSTALIZE: 9 });
  assert.equal(tables.health.bits.POISON, 1);
  assert.equal(tables.effect.bits.RUWACH, 0x2000);
  assert.deepEqual([...tables.effect.hideBits].sort(), ['CHASEWALK', 'CLOAK', 'HIDE']);
  assert.equal(tables.aura.defaultLv, 99);
  assert.equal(tables.guard.effectId, 336);
  assert.equal(tables.sc.unresolved.join(), 'WEREWOLF,WERERAPTOR');
  assert.equal(Object.isFrozen(tables), true);
});

test('initialState is the empty known entity: nothing set, white layers, visible (EntityState.js:549-555 white color arrays)', () => {
  const white = [1, 1, 1, 1];
  assert.deepEqual(initialState(), { body: 0, health: 0, effect: 0, virtue: 0, lv: null, aura: false, visible: true,
    statuses: {}, loops: [], guards: [], flags: { Camouflage: 0, Stealthfield: 0, Shadowform: 0 }, vals: {},
    layers: { body: white, health: white, effect: white, virtue: white } });
});

test('missing generated tables is a loud error, not a silent no-op', () => {
  const saved = globalThis.roOdinStateTables;
  try {
    delete globalThis.roOdinStateTables;
    assert.throws(() => stateCues({ e: 'emo', id: 7, emo: 0 }, known(), {}), /odin-state-tables\.generated\.js is not loaded/);
    assert.equal(stateCues({ e: 'emo', id: 7, emo: 0 }, known(), { tables: saved }).cues.length, 1, 'context.tables works without the global');
  } finally {
    globalThis.roOdinStateTables = saved;
  }
});

test('invisible beats intravision: only the alpha goes to 0, no black shape (EntityState.js:429-431 comes before :432)', () => {
  const { cues, state } = opt({ effect: EFFECT.INVISIBLE }, known(), { intravision: true });
  assert.deepEqual(of(cues, 'tint')[0].color, [1, 1, 1, 0]);
  assert.deepEqual(of(cues, 'sound'), [], 'no cloaking sound for invisible (EntityState.js:429-431 sits before the sound branches)');
  assert.equal(state.visible, false);
});

test('state keeps what the next event needs: layers, flags, key, level (EntityState.js:197-199,301-304; Entity.js:2236-2243,2291-2307)', () => {
  assert.deepEqual(opt({ health: HEALTH.POISON }).state.layers.health, [0.9, 0.4, 0.8, 1]);
  assert.deepEqual(opt({ body: BODY.FREEZE }).state.layers.body, [0, 0.4, 0.8, 1]);
  const camouflage = sc({ type: SC.CAMOUFLAGE }).state;
  assert.deepEqual(camouflage.flags, { Camouflage: 1, Stealthfield: 0, Shadowform: 0 });
  assert.deepEqual(sc({ type: SC.SHADOWFORM }).state.flags, { Camouflage: 0, Stealthfield: 0, Shadowform: 1 });
  assert.deepEqual(sc({ type: SC.STEALTHFIELD }).state.flags, { Camouflage: 0, Stealthfield: 1, Shadowform: 0 });
  assert.deepEqual(sc({ type: SC.KYRIE }).state.flags, { Camouflage: 0, Stealthfield: 0, Shadowform: 0 }, 'other statuses do not touch the flags');
  assert.equal(run({ e: 'lv', id: 7, lv: undefined }, known({ lv: 50 })).state.lv, null);
  assert.equal(run({ e: 'lv', id: 7, lv: 99 }, known()).state.lv, 99);
  assert.deepEqual(opt({}, known({ lv: '120' }), { tables: widened }).cues, [], 'only a finite number is a level (EntityAura.js:66 compares a number)');
  assert.deepEqual(of(opt({}, known({ lv: 120 }), { tables: widened }).cues, 'effect').map(cue => cue.effectId), [202], 'while 120 is');
});

test('every effectState write plays the cloaking sound again; an opt without a field named opt leaves the effect state (EntityState.js:448-476, Entity.js:2238-2242)', () => {
  const once = sc({ type: SC.CAMOUFLAGE });
  assert.equal(of(once.cues, 'sound').length, 1);
  const files = cues => of(cues, 'sound').map(cue => [cue.file, cue.positional]);
  assert.deepEqual(files(sc({ type: SC.CAMOUFLAGE }, once.state).cues), [['effect/assasin_cloaking.wav', false]], 'a repeated sc rewrites effectState: sound again (:460)');
  assert.deepEqual(files(opt({ effect: 0 }, once.state).cues), [['effect/assasin_cloaking.wav', false]], 'the next opt writes it again (Entity.js:2542 comes after entity.effectState = ...)');
  assert.deepEqual(files(opt({ effect: 0 }, opt({ effect: 0 }, once.state).state).cues), [['effect/assasin_cloaking.wav', false]], 'and again');
  assert.deepEqual(files(run({ e: 'refresh', id: 7 }, once.state).cues), [['effect/assasin_cloaking.wav', false]], 'Clairvoyance rewrites every entity (:2016-2021)');
  assert.deepEqual(files(run({ e: 'refresh', id: 7 }, once.state, { intravision: true }).cues), [], 'intravision draws the black shape, no sound (:433-441)');
  const shadow = sc({ type: SC.SHADOWFORM });
  assert.deepEqual(files(sc({ type: SC.SHADOWFORM }, shadow.state).cues), [['effect/assasin_cloaking.wav', true]], 'shadow form sounds at the entity (:476)');
  assert.deepEqual(files(opt({ body: BODY.FREEZE, effect: undefined }, once.state).cues.filter(cue => cue.key.startsWith('visibility'))), [], 'no effect field in the packet: no write, no sound');
  assert.deepEqual(files(run({ e: 'in', id: 8, opt: 0, lv: 1 }, null).cues), [], 'visible in plain sight: no sound');
  const entered = run({ e: 'in', id: 7, lv: 1 }, null);
  assert.equal(entered.state.effect, 0);
  assert.deepEqual(entered.cues, []);
  assert.equal(stateCues({ e: 'in', id: 7, opt: undefined, lv: 1 }, null).state.effect, 0);
});

test('only on:1 starts and on:0 stops; any other state value does nothing to loops (StatusEffects.js:23,32 state == 1 / == 0)', () => {
  const started = sc({ type: SC.UNLIMIT });
  assert.deepEqual(of(sc({ type: SC.UNLIMIT, on: 2 }, started.state).cues, 'effect'), []);
  assert.deepEqual(sc({ type: SC.UNLIMIT, on: 2 }, started.state).state.loops, started.state.loops);
});

test('loops of different statuses are independent (StatusEffects.js:29-31,35 EffectManager.remove by effect id)', () => {
  const both = chain(withSc({ type: SC.UNLIMIT }), withSc({ type: 1178 }));
  assert.deepEqual(both.loops, ['loop:722:unlimit_loop_bottom', 'loop:722:unlimit_loop', 'loop:1178:vigor_buff']);
  const stopped = sc({ type: SC.UNLIMIT, on: 0 }, both);
  assert.deepEqual(stopped.state.loops, ['loop:1178:vigor_buff']);
  assert.deepEqual(sc({ type: 1178, on: 0 }, stopped.state).state.loops, []);
});

test('N2: a value on a stop packet is not kept and not echoed (Entity.js:2230-2232 else RollCounter = 0)', () => {
  const rolling = sc({ type: SC.ROLLINGCUTTER, v1: 3 }).state;
  const off = sc({ type: SC.ROLLINGCUTTER, on: 0, v1: 3 }, rolling);
  assert.deepEqual(off.cues.map(cue => [cue.op, cue.reason, Object.hasOwn(cue, 'value')]), [['stop', 'val-visual-pending', false]]);
  assert.deepEqual(off.state.vals, {});
});

test('guard motion boundaries: 1 ms is a real attack motion, 0 and negative are none, a non-number is none (Entity.js:620-622 typeof number && > 0)', () => {
  const state = sc({ type: SC.KYRIE }).state;
  assert.equal(act({ amo: 1 }, state).cues[0].delayMs, 1);
  assert.equal(act({ amo: -5 }, state).cues[0].delayMs, 300);
  assert.equal(act({ amo: '700' }, state).cues[0].delayMs, 300, 'typeof pkt.attackMT === number');
  assert.equal(act({ amo: undefined }, state).cues[0].delayMs, 300);
  assert.equal(act({ amo: null }, state).cues[0].delayMs, 300);
});

test('only rows with an animation toggle send an animation cue (EntityState.js:200 stone only)', () => {
  assert.deepEqual(of(opt({ body: BODY.FREEZE }).cues, 'animation'), []);
  assert.deepEqual(of(opt({ body: BODY.SLEEP }).cues, 'animation'), []);
  assert.deepEqual(of(opt({ health: HEALTH.POISON }).cues, 'animation'), []);
  assert.equal(of(opt({ body: BODY.STONE }).cues, 'animation').length, 1);
});

// ---- S16-M1: health attachments leave only with their own bit (REVIEW S16-M1) ------------------------------------------------
// Oracle: EntityState.js:300-363 written out rule by rule, independent of the generated tables. Bits from StatusState.js:26-34.
const H = { POISON: 1, CURSE: 2, SILENCE: 4, SIGNUMCRUCIS: 8, BLIND: 16, ANGELUS: 32, BLEEDING: 64, DPOISON: 128, FEAR: 256 };
const HEALTH_ASSETS = new Set(['status-curse', 'emotion']);
function legacyHealth(oldValue, value, attached) {
  const set = new Set(attached);
  const sounds = [];
  let color = [1, 1, 1, 1];
  if (value & H.CURSE) { // :309-321
    if (!(oldValue & H.CURSE)) { sounds.push('_curse.wav'); set.add('status-curse'); }
    color = [color[0] * 0.5, color[1] * 0.15, color[2] * 0.1, color[3]];
  } else if (!(value & H.CURSE)) set.delete('status-curse'); // :324-326
  if (value & H.POISON) { // :328-338
    if (!(oldValue & H.POISON)) sounds.push('_poison.wav');
    color = [color[0] * 0.9, color[1] * 0.4, color[2] * 0.8, color[3]];
  }
  if (value & H.BLIND && !(oldValue & H.BLIND)) sounds.push('_blind.wav'); // :341-345
  if (value & H.SILENCE) { // :348-360
    if (!(oldValue & H.SILENCE)) { sounds.push('_silence.wav'); set.add('status-silence'); }
  } else if (!(value & H.SILENCE)) set.delete('status-silence'); // :362-363
  return { attached: set, sounds: sounds.sort(), color };
}
const healthMasks = Array.from({ length: 1 << Object.keys(H).length }, (_, mask) => Object.values(H).reduce((sum, bit, index) => (mask & (1 << index) ? sum | bit : sum), 0));
const attachmentsAfter = (cues, before) => {
  const set = new Set(before);
  for (const cue of of(cues, 'attachment')) {
    if (cue.op === 'stop') set.delete(cue.key);
    else if (cue.draw) set.add(cue.key);
  }
  return set;
};

test('opt.health: curse + poison, then the poison is cured: the curse attachment stays (EntityState.js:309-326)', () => {
  const ctx = { assets: HEALTH_ASSETS };
  const both = opt({ health: HEALTH.CURSE | HEALTH.POISON }, known(), ctx);
  assert.deepEqual(of(both.cues, 'attachment').map(cue => [cue.op, cue.key]), [['start', 'status-curse']]);
  const cured = opt({ health: HEALTH.CURSE }, both.state, ctx); // 3 -> 2
  assert.deepEqual(of(cured.cues, 'attachment'), [], '3 -> 2: no stop at all');
  assert.deepEqual(of(opt({ health: HEALTH.POISON }, both.state, ctx).cues, 'attachment').map(cue => [cue.op, cue.key]), [['stop', 'status-curse']], '3 -> 1 removes the curse only');
});

test('opt.health: curse + silence, then one of them clears: the other attachment stays (EntityState.js:324-326,357-363)', () => {
  const ctx = { assets: HEALTH_ASSETS };
  const both = opt({ health: HEALTH.CURSE | HEALTH.SILENCE }, known(), ctx); // 6
  assert.deepEqual(of(both.cues, 'attachment').map(cue => [cue.op, cue.key]), [['start', 'status-curse'], ['start', 'status-silence']]);
  assert.deepEqual(of(opt({ health: HEALTH.CURSE }, both.state, ctx).cues, 'attachment').map(cue => [cue.op, cue.key]), [['stop', 'status-silence']], '6 -> 2');
  assert.deepEqual(of(opt({ health: HEALTH.SILENCE }, both.state, ctx).cues, 'attachment').map(cue => [cue.op, cue.key]), [['stop', 'status-curse']], '6 -> 4');
  assert.deepEqual(of(opt({ health: HEALTH.CURSE | HEALTH.SILENCE | HEALTH.POISON }, both.state, ctx).cues, 'attachment'), [], '6 -> 7 adds poison only');
});

test('generated health leave rows hold only their own bit removes (EntityState.js:324-326,357-363)', () => {
  const leave = name => tables.health.leave[name].attachments.map(item => [item.op, item.uid]);
  assert.deepEqual(leave('CURSE'), [['remove', 'status-curse']]);
  assert.deepEqual(leave('SILENCE'), [['remove', 'status-silence']]);
  for (const name of Object.keys(tables.health.bits).filter(item => item !== 'CURSE' && item !== 'SILENCE')) assert.deepEqual(leave(name), [], name);
});

test('opt.health: every one of the 512 x 512 transitions gives the Legacy attachment set, sounds and color (EntityState.js:300-363)', () => {
  const ctx = { assets: HEALTH_ASSETS };
  let pairs = 0;
  const bad = [];
  for (const from of healthMasks) {
    const start = opt({ health: from }, known(), ctx).state;
    const before = legacyHealth(0, from, new Set()).attached;
    for (const to of healthMasks) {
      if (from === to) continue;
      pairs += 1;
      const result = opt({ health: to }, start, ctx);
      const legacy = legacyHealth(from, to, before);
      const mine = [...attachmentsAfter(result.cues, before)].sort().join();
      const sounds = of(result.cues, 'sound').map(cue => cue.file).sort().join();
      const near = result.state.layers.health.every((value, index) => Math.abs(value - legacy.color[index]) < 1e-6);
      if (mine !== [...legacy.attached].sort().join() || sounds !== legacy.sounds.join() || !near) bad.push([from, to, mine, sounds]);
    }
  }
  assert.equal(pairs, 512 * 511);
  assert.deepEqual(bad.slice(0, 5), []);
});

// Same comparison against the real Legacy setters: test-g211-odin-state-cues-legacy.mjs.

// ---- S16-M2: a known entity that receives in again keeps what in does not touch (REVIEW S16-M2; Entity.js:119-120, :285) ----------
const loaded = { tables: widened, assets: new Set(['status-curse', 'emotion', '\xbe\xf3\xc0\xbd\xb6\xaf']) };
const frozenKyrieEntity = () => chain(
  () => run({ e: 'in', id: 7, opt: 0, lv: 99, body: BODY.FREEZE, health: 0 }, null, loaded).state,
  withSc({ type: SC.KYRIE }, loaded), withSc({ type: SC.UNLIMIT }, loaded));

test('in again for a known entity: body, health, effect take the normal transition, nothing is wiped (Entity.js:119-120, EntityState.js:193-231)', () => {
  const before = frozenKyrieEntity();
  assert.deepEqual(before.guards, [19]);
  assert.equal(before.loops.length, 2);
  const again = run({ e: 'in', id: 7, st: 0, opt: 0, lv: 99, body: 0, health: 0 }, before, loaded);
  assert.deepEqual(of(again.cues, 'sound').map(cue => [cue.file, cue.positional]), [['_frozen_explosion.wav', true]], 'the thaw sound');
  assert.deepEqual(of(again.cues, 'action').map(cue => cue.action), ['IDLE'], 'READYFIGHT from the setter is overwritten by entity.set (Renderer/Entity/Entity.js:315-323)');
  assert.deepEqual(of(again.cues, 'tint').map(cue => [cue.layer, cue.color]), [['body', [1, 1, 1, 1]]], 'the tint is handed back to white');
  assert.deepEqual(of(again.cues, 'effect'), [], 'no loop stop, no aura start');
  assert.equal(again.state.body, 0);
  assert.deepEqual(again.state.guards, [19], 'Kyrie still guards');
  assert.deepEqual(again.state.loops, before.loops, 'the engine loops stay recorded');
  assert.deepEqual(again.state.statuses, before.statuses);
  assert.equal(again.state.aura, true);
  assert.equal(act({ amo: 500 }, again.state, loaded).cues.length, 1, 'the guard effect still plays after the re-entry');
  assert.deepEqual(sc({ type: SC.UNLIMIT }, again.state, loaded).cues.filter(cue => cue.persistent), [], 'a repeated on:1 does not start a second loop');
  assert.deepEqual(before.guards, [19], 'prev is not mutated');
  assert.equal(before.body, BODY.FREEZE);
});

test('in again: the 99 aura follows the level gate against the kept flag, never twice (EntityAura.js:66-70,76; Entity.js:285)', () => {
  const at99 = run({ e: 'in', id: 7, opt: 0, lv: 99 }, null, loaded);
  assert.deepEqual(run({ e: 'in', id: 7, opt: 0, lv: 99 }, at99.state, loaded).cues, [], 'same level: no second start');
  assert.deepEqual(run({ e: 'in', id: 7, opt: 0 }, at99.state, loaded).cues, [], 'no level in the packet keeps the old one');
  assert.equal(run({ e: 'in', id: 7, opt: 0 }, at99.state, loaded).state.lv, 99);
  const down = run({ e: 'in', id: 7, opt: 0, lv: 98 }, at99.state, loaded);
  assert.deepEqual(of(down.cues, 'effect').map(cue => [cue.op, cue.effectId]), [['stop', 202]]);
  assert.deepEqual(of(run({ e: 'in', id: 7, opt: 0, lv: 99 }, down.state, loaded).cues, 'effect').map(cue => [cue.op, cue.effectId]), [['start', 202]]);
  const low = run({ e: 'in', id: 7, opt: 0, lv: 10 }, null, loaded);
  assert.deepEqual(of(run({ e: 'in', id: 7, opt: 0, lv: 99 }, low.state, loaded).cues, 'effect').map(cue => [cue.op, cue.effectId]), [['start', 202]], 'levelled up between two in packets');
  const own = { ...loaded, selfId: 7, selfLv: 99 };
  assert.deepEqual(run({ e: 'in', id: 7, opt: 0, lv: 1 }, low.state, own).state.lv, 99, 'the own character takes the level from state');
});

test('in again with N1 fields missing leaves body and health alone; with them it is the same transition as opt (Entity.js:119-120; PLAN 1.15 N1)', () => {
  const sick = chain(withOpt({ body: BODY.STUN, health: HEALTH.CURSE | HEALTH.SILENCE }, loaded));
  const bare = run({ e: 'in', id: 7, opt: 0, lv: 1 }, sick, loaded);
  assert.equal(bare.state.body, BODY.STUN);
  assert.equal(bare.state.health, 6);
  assert.deepEqual([...of(bare.cues, 'attachment'), ...of(bare.cues, 'tint'), ...of(bare.cues, 'sound')], []);
  const viaIn = run({ e: 'in', id: 7, opt: 0, body: BODY.SLEEP, health: HEALTH.CURSE }, sick, loaded);
  const viaOpt = opt({ body: BODY.SLEEP, health: HEALTH.CURSE, effect: 0 }, sick, loaded);
  assert.deepEqual(viaIn.cues, viaOpt.cues);
  assert.deepEqual(viaIn.state, viaOpt.state);
  const frozen = opt({ body: BODY.FREEZE }, sick, loaded).state;
  const thawIn = run({ e: 'in', id: 7, opt: 0, body: 0, health: 6 }, frozen, loaded);
  const thawOpt = opt({ body: 0, health: 6, effect: 0 }, frozen, loaded);
  const noPose = list => list.filter(cue => cue.kind !== 'action' && cue.kind !== 'animation');
  assert.deepEqual(thawIn.cues, noPose(thawOpt.cues), 'in drops the setter pose (Renderer/Entity/Entity.js:315-323); opt keeps it (Entity.js:2536)');
  assert.deepEqual(of(thawOpt.cues, 'action').map(cue => cue.action), ['READYFIGHT']);
  assert.deepEqual(thawIn.state, thawOpt.state);
});

test('in again: effect state replays through the setter (sound every write) but does not start Sight / Ruwach; flags and tint kept (EntityState.js:448-476; Entity.js:119-120,2538)', () => {
  const camouflaged = sc({ type: SC.CAMOUFLAGE }, known({ lv: 1 }), loaded).state;
  const again = run({ e: 'in', id: 7, opt: 0, lv: 1 }, camouflaged, loaded);
  assert.deepEqual(of(again.cues, 'sound').map(cue => cue.file), ['effect/assasin_cloaking.wav'], 'a write sounds again');
  assert.deepEqual(again.state.flags, { Camouflage: 1, Stealthfield: 0, Shadowform: 0 }, 'the Camouflage flag survives a re-entry');
  assert.equal(again.state.visible, false);
  const sight = run({ e: 'in', id: 7, opt: EFFECT.SIGHT, lv: 1 }, known(), loaded);
  assert.deepEqual(of(sight.cues, 'effect'), [], 'only onEntityOptionChange starts Sight (Entity.js:2527-2534)');
  assert.equal(sight.state.effect, EFFECT.SIGHT);
  const tinted = sc({ type: SC.SKE }, known(), loaded).state;
  assert.deepEqual(run({ e: 'in', id: 7, opt: 0, lv: 1 }, tinted, loaded).state.virtue, tinted.virtue, 'Native in has no virtue (N4, clif_sight.inc:151); Legacy writes it from the entry packet (PacketStructure.js:4680, Renderer/Entity/Entity.js:756)');
  assert.deepEqual(run({ e: 'in', id: 7, opt: 0, lv: 1 }, tinted, loaded).state.layers.virtue, tinted.layers.virtue);
  assert.equal(run({ e: 'in', id: 7, opt: 0, lv: 1 }, null, loaded).state.virtue, 0, 'a new entity starts clean');
  assert.equal(run({ e: 'in', id: 7, opt: 0, lv: 1 }, undefined, loaded).state.virtue, 0);
});

// ---- R2-M1: in ends on the pose of st, whatever the body setter did (Renderer/Entity/Entity.js:234,315-323; PacketStructure.js:4664-4686)
const pose = list => of(list, 'action').map(cue => [cue.action, cue.frame, cue.repeat, cue.play]);
const POSE = { IDLE: ['IDLE', 0, true, true], DIE: ['DIE', 0, false, true], SIT: ['SIT', 0, true, true] };
const entering = (body, st) => ({ e: 'in', id: 7, opt: 0, lv: 1, health: 0, body, st });
for (const [name, first, second, expected] of [
  // literal results of the real handlers: g211-pr605-review-r2/logs/r2-scenarios-534b121.log S1～S7
  ['S1 new entity frozen, st 0', entering(BODY.FREEZE, 0), null, POSE.IDLE],
  ['S2 new entity stone, st 0', entering(BODY.STONE, 0), null, POSE.IDLE],
  ['S3 frozen, in again thawed, st 0', entering(BODY.FREEZE, 0), entering(0, 0), POSE.IDLE],
  ['S4 frozen, in again thawed, st 1', entering(BODY.FREEZE, 0), entering(0, 1), POSE.DIE],
  ['S5 frozen, in again thawed, st 2', entering(BODY.FREEZE, 0), entering(0, 2), POSE.SIT],
  ['S6 frozen, in again still frozen', entering(BODY.FREEZE, 0), entering(BODY.FREEZE, 0), POSE.IDLE],
  ['S7 stone, in again still stone', entering(BODY.STONE, 0), entering(BODY.STONE, 0), POSE.IDLE],
]) {
  test(`in pose ${name}: ${expected[0]}, play true, no animation cue (Renderer/Entity/Entity.js:315-323)`, () => {
    const entered = run(first, null, loaded);
    const result = second ? run(second, entered.state, loaded) : entered;
    assert.deepEqual(pose(result.cues), [expected]);
    assert.deepEqual(of(result.cues, 'animation'), []);
    assert.deepEqual(result.cues.find(cue => cue.kind === 'action'), { op: 'set', kind: 'action', actor: 7, key: 'pose:action', action: expected[0], frame: 0, repeat: expected[2], play: true, draw: true });
  });
}

test('in pose: the setter side effects stay while the pose goes (frozen entity: tint and ice; thaw: sound; EntityState.js:193-258)', () => {
  const frozen = run(entering(BODY.FREEZE, 0), null, loaded);
  assert.deepEqual(of(frozen.cues, 'tint').map(cue => [cue.layer, cue.color]), [['body', [0, 0.4, 0.8, 1]]]);
  assert.deepEqual(of(frozen.cues, 'attachment').map(cue => cue.key), ['status-freeze']);
  assert.equal(frozen.state.body, BODY.FREEZE);
  assert.deepEqual(of(run(entering(0, 1), frozen.state, loaded).cues, 'sound').map(cue => cue.file), ['_frozen_explosion.wav']);
  assert.deepEqual(of(run(entering(BODY.STONE, 0), null, loaded).cues, 'tint').map(cue => cue.color), [[0.1, 0.1, 0.1, 1]]);
});

test('in pose: no st, or one outside 0..2 (rejected by odin-entities.js:25), says nothing about the pose', () => {
  for (const st of [undefined, null, 3, -1, 1.5, '1', 'length']) {
    const result = run(entering(BODY.FREEZE, st), null, loaded);
    assert.deepEqual([...of(result.cues, 'action'), ...of(result.cues, 'animation')], [], String(st));
    assert.equal(result.state.body, BODY.FREEZE, 'the body itself still goes through');
  }
});

test('opt keeps the setter pose, only in overwrites it (Entity.js:2536)', () => {
  const frozen = opt({ body: BODY.FREEZE }, known(), loaded);
  assert.deepEqual(pose(frozen.cues), [['FREEZE2', 0, false, false]]);
  assert.deepEqual(pose(opt({ body: 0 }, frozen.state, loaded).cues), [['READYFIGHT', 0, true, true]]);
  assert.deepEqual(of(opt({ body: BODY.STONE }, known(), loaded).cues, 'animation').map(cue => cue.play), [false]);
});

// ---- R2 m3: Legacy reads these as true / false or normalises them
test('guard: an act without dmg2 counts the left hand as 0, a number still has to be 0 (Entity.js:627,706)', () => {
  const guarded = sc({ type: SC.KYRIE }).state;
  const event = { e: 'act', at: 0, s: 1, t: 7, amo: 500, dmo: 300, dmg: 0, div: 1, ty: 0 };
  assert.equal(run(event, guarded).cues.length, 1, 'missing');
  assert.equal(run({ ...event, dmg2: 0 }, guarded).cues.length, 1);
  assert.equal(run({ ...event, dmg2: 5 }, guarded).cues.length, 0);
  for (const dmg2 of [null, '0', '5']) assert.equal(run({ ...event, dmg2 }, guarded).cues.length, 1, `not a number: ${dmg2}`);
});

test('sc state 2 is truthy where Legacy reads truthiness: guard, opt3 tint, own Clairvoyance; state absent is falsy there (Entity.js:2016,2971-2973; EntityState.js:91)', () => {
  assert.deepEqual(sc({ type: SC.KYRIE, on: 2 }).state.guards, [SC.KYRIE]);
  assert.deepEqual(sc({ type: SC.KYRIE, on: 2 }, sc({ type: SC.KYRIE }).state).state.guards, [SC.KYRIE], 'not added twice');
  assert.deepEqual(sc({ type: SC.KYRIE, on: 0 }, sc({ type: SC.KYRIE, on: 2 }).state).state.guards, []);
  assert.deepEqual(run({ e: 'sc', id: 7, type: SC.KYRIE }, sc({ type: SC.KYRIE }).state).state.guards, [], 'absent removes');
  const tinted = sc({ type: SC.EXPLOSIONSPIRITS, on: 2 }, known());
  assert.deepEqual(tinted.state.layers.virtue, [1, 0.75, 0.75, 1]);
  assert.deepEqual(run({ e: 'sc', id: 7, type: SC.EXPLOSIONSPIRITS }, tinted.state).state.layers.virtue, [1, 1, 1, 1], 'absent clears');
  const self = { selfId: 7 };
  assert.deepEqual(of(sc({ type: SC.CLAIRVOYANCE, on: 2 }, known(), self).cues, 'intravision').map(cue => cue.value), [true]);
  assert.deepEqual(of(run({ e: 'sc', id: 7, type: SC.CLAIRVOYANCE }, known(), self).cues, 'intravision').map(cue => cue.value), [false]);
});

test('sc state 2 is not 1 where Legacy compares with 1: spawn, attachment, camouflage, loops (Entity.js:2069,2237,2382; StatusEffects.js:26,37)', () => {
  const ctx = { tables: widened, assets: new Set(['\xbd\xba\xc5\xe9']) };
  assert.deepEqual(of(sc({ type: SC.HIDING, on: 2 }, known(), ctx).cues, 'effect').map(cue => cue.effectId), [215]);
  assert.deepEqual(of(sc({ type: SC.STOP, on: 2 }, known(), ctx).cues, 'attachment').map(cue => cue.op), ['stop']);
  assert.equal(sc({ type: SC.CAMOUFLAGE, on: 2 }, known(), ctx).state.flags.Camouflage, 0);
  assert.deepEqual(sc({ type: SC.UNLIMIT, on: 2 }, known(), ctx).state.loops, []);
  const looping = sc({ type: SC.UNLIMIT, on: 1 }, known(), ctx).state;
  assert.deepEqual(sc({ type: SC.UNLIMIT, on: 2 }, looping, ctx).state.loops, looping.loops, 'state 2 leaves the loop alone');
});
