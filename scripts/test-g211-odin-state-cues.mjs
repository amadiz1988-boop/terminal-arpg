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

test('guard start tick is the attack motion, capped at 864 (432 x 2), 432 when the packet has none (Entity.js:103-105,616-626,709)', () => {
  const state = sc({ type: SC.KYRIE }).state;
  assert.equal(act({ amo: 100 }, state).cues[0].delayMs, 100);
  assert.equal(act({ amo: 5000 }, state).cues[0].delayMs, 864);
  assert.equal(act({ amo: 864 }, state).cues[0].delayMs, 864);
  assert.equal(act({ amo: 0 }, state).cues[0].delayMs, 432);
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
  assert.deepEqual(of(opt({ health: 0 }, cursed.state).cues, 'attachment').map(cue => [cue.op, cue.key]), [['stop', 'status-curse'], ['stop', 'status-silence']], 'Legacy removes both uids whenever their bit is absent (:324-326,:357-358)');
  const silent = opt({ health: HEALTH.SILENCE }, known(), { assets: new Set(['emotion']) });
  assert.deepEqual(of(silent.cues, 'attachment').map(cue => [cue.key, cue.frame, cue.depth, cue.draw]), [['status-silence', 10, 5, true]]);
  assert.deepEqual(of(opt({ health: 0 }, silent.state).cues, 'attachment').map(cue => [cue.op, cue.key]), [['stop', 'status-curse'], ['stop', 'status-silence']]);
  assert.equal(of(opt({ health: HEALTH.SILENCE }).cues, 'attachment')[0].draw, false, 'emotion sprite missing -> not drawn');
});

test('Sight and Ruwach: bit clear -> set starts, set -> clear stops, unchanged is silent (Entity.js:2526-2534; EffectConst.js:34,45)', () => {
  const sight = opt({ effect: EFFECT.SIGHT });
  assert.deepEqual(of(sight.cues, 'effect'), [{ op: 'start', kind: 'effect', actor: 7, key: 'option:SIGHT', source: 'effectState:SIGHT', effectId: 22, draw: true }]);
  assert.deepEqual(of(opt({ effect: EFFECT.SIGHT }, sight.state).cues, 'effect'), []);
  const off = of(opt({ effect: 0 }, sight.state).cues, 'effect');
  assert.deepEqual(off.map(cue => [cue.op, cue.effectId, cue.draw]), [['stop', 22, true]]);
  const ruwach = of(opt({ effect: EFFECT.RUWACH }).cues, 'effect');
  assert.deepEqual(ruwach.map(cue => [cue.op, cue.effectId, cue.draw, cue.reason]), [['start', 33, false, 'not-in-scope']], 'effect 33 is not in odin-fx-scope.json');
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

test('intravision (Maya Purple): hidden entities become a black shape instead of vanishing (EntityState.js:432-441, Entity.js:1996-2005)', () => {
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

test('camouflage / stealth field / shadow form: on is the truth, no val needed (Entity.js:2236-2278; EntityState.js:448-474)', () => {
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

test('sc spawn statuses: hiding, run, ting, c_marker (Entity.js:2064-2073,2148-2173,2299-2305)', () => {
  const one = (type, on) => sc({ type, on }).cues.map(cue => [cue.effectId, cue.draw, cue.oneShot]);
  assert.deepEqual(one(SC.HIDING, 1), [[16, true, true]], 'EF_BASH 16 is in scope');
  assert.deepEqual(one(SC.HIDING, 0), [[215, false, true]], 'EF_SUMMONSLAVE 215 is not in scope');
  assert.deepEqual(one(SC.RUN, 1), [[442, true, true]]);
  assert.deepEqual(one(SC.RUN, 0), [[444, false, true]]);
  assert.deepEqual(one(SC.TING, 1), [[426, false, true]]);
  assert.deepEqual(one(SC.TING, 0), [[426, false, true]], 'quake body plays for either state');
  assert.deepEqual(one(SC.C_MARKER, 1), [['ef_c_marker2', false, true]]);
  assert.deepEqual(one(SC.C_MARKER, 0), [], 'c_marker only on state 1');
  assert.equal(sc({ type: SC.HIDING }).cues[0].reason, undefined);
  assert.equal(sc({ type: SC.C_MARKER }).cues[0].reason, 'non-numeric-effect');
});

test('sc stop attachment toggles with the status (Entity.js:2316-2328 STOP)', () => {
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

test('99 aura: default strength 1 plays only EF_LEVEL99_3 (202); 200 / 201 / 202 are outside odin-fx-scope so the plain table says why (EntityAura.js:38; Map.js:66)', () => {
  assert.equal(tables.aura.preference, 1);
  assert.deepEqual([...tables.aura.simpleEffects], [202]);
  assert.deepEqual([...tables.aura.normalEffects], [200, 201, 202]);
  const cues = run({ e: 'in', id: 7, opt: 0, lv: 99 }, null).cues;
  assert.deepEqual(cues.map(cue => [cue.effectId, cue.draw, cue.reason]), [[202, false, 'not-in-scope']]);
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
  assert.deepEqual(of(camo.cues, 'effect').map(cue => cue.op), ['stop']);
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
  assert.deepEqual(initialState(), { body: 0, health: 0, effect: 0, virtue: 0, lv: null, aura: false, visible: true, visibilityKey: 0,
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
  assert.equal(state.visibilityKey, 17);
});

test('state keeps what the next event needs: layers, flags, key, level (EntityState.js:197-199,301-304; Entity.js:2236-2278)', () => {
  assert.deepEqual(opt({ health: HEALTH.POISON }).state.layers.health, [0.9, 0.4, 0.8, 1]);
  assert.deepEqual(opt({ body: BODY.FREEZE }).state.layers.body, [0, 0.4, 0.8, 1]);
  const camouflage = sc({ type: SC.CAMOUFLAGE }).state;
  assert.deepEqual(camouflage.flags, { Camouflage: 1, Stealthfield: 0, Shadowform: 0 });
  assert.equal(camouflage.visibilityKey, 4);
  assert.deepEqual(sc({ type: SC.SHADOWFORM }).state.flags, { Camouflage: 0, Stealthfield: 0, Shadowform: 1 });
  assert.deepEqual(sc({ type: SC.STEALTHFIELD }).state.flags, { Camouflage: 0, Stealthfield: 1, Shadowform: 0 });
  assert.deepEqual(sc({ type: SC.KYRIE }).state.flags, { Camouflage: 0, Stealthfield: 0, Shadowform: 0 }, 'other statuses do not touch the flags');
  assert.equal(run({ e: 'lv', id: 7, lv: undefined }, known({ lv: 50 })).state.lv, null);
  assert.equal(run({ e: 'lv', id: 7, lv: 99 }, known()).state.lv, 99);
  assert.deepEqual(run({ e: 'refresh', id: 7 }, known({ lv: '120' }), { tables: widened }).cues, [], 'only a finite number is a level');
});

test('a status refresh keeps its sound quiet; an opt without a field named opt leaves the effect state (EntityState.js:429-474)', () => {
  const once = sc({ type: SC.CAMOUFLAGE });
  assert.equal(of(once.cues, 'sound').length, 1);
  assert.deepEqual(of(sc({ type: SC.CAMOUFLAGE }, once.state).cues, 'sound'), [], 'same visibility class, same sound');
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

test('guard motion boundaries: 1 ms is a real attack motion, 0 is none (Entity.js:620-622 pkt.attackMT > 0)', () => {
  const state = sc({ type: SC.KYRIE }).state;
  assert.equal(act({ amo: 1 }, state).cues[0].delayMs, 1);
  assert.equal(act({ amo: -5 }, state).cues[0].delayMs, 432);
});

test('only rows with an animation toggle send an animation cue (EntityState.js:200 stone only)', () => {
  assert.deepEqual(of(opt({ body: BODY.FREEZE }).cues, 'animation'), []);
  assert.deepEqual(of(opt({ body: BODY.SLEEP }).cues, 'animation'), []);
  assert.deepEqual(of(opt({ health: HEALTH.POISON }).cues, 'animation'), []);
  assert.equal(of(opt({ body: BODY.STONE }).cues, 'animation').length, 1);
});
