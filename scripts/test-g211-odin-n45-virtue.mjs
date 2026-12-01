// G8L-211 odin-n45-web N4: Native in.virtue reaches stateCues (public entry). Split from test-g211-odin-state-cues.mjs (structure budget);
// same conventions: expected values are literals read from roBrowserLegacy 00018f7 (Legacy path:line beside each case).
import assert from 'node:assert/strict';
import test from 'node:test';
import '../ops/ro-stack/dashboard/odin-state-tables.generated.js';
import { initialState, stateCues } from '../ops/ro-stack/dashboard/odin-state-cues.mjs';

const SC = { EXPLOSIONSPIRITS: 86, ENERGYCOAT: 31, ROLLINGCUTTER: 339 }; // DB/Status/StatusConst.js
const BODY = { FREEZE: 2 }; // DB/Status/StatusState.js BodyState
const EFFECT = { HIDE: 2 }; // DB/Status/StatusState.js EffectState
const known = (extra = {}) => ({ ...initialState(), ...extra });
const run = (event, prev = known(), context = {}) => stateCues(event, prev, context);
const sc = (patch, prev, context) => run({ e: 'sc', at: 0, id: 7, type: SC.EXPLOSIONSPIRITS, on: 1, ...patch }, prev, context);
const of = (list, kind) => list.filter(cue => cue.kind === kind);

// N4 (G8L-211 odin-n45-web): Native in carries virtue (clif_sight.inc:151), the entry packet's opt3 (PACKETVER 20211103:
// 0x9fd / 0x9fe / 0x9ff, PacketStructure.js:12776,12819,12862 readLong).
// Legacy writes it through the virtue setter (Entity.set default branch -> EntityState.js:597-601 updateVirtue :118-185), so the tint is
// there on entry; sc then toggles one bit with | and & ~ (EntityState.js:91-105). Colors are literals of EntityState.js:124-180.
const OPT3 = { QUICKEN: 1, OVERTHRUST: 2, ENERGYCOAT: 4, EXPLOSIONSPIRITS: 8, STEELBODY: 16, BLADESTOP: 32, AURABLADE: 64, BERSERK: 128,
  LIGHTBLADE: 256, MOONLIT: 512, MARIONETTE: 1024, ASSUMPTIO: 2048, WARM: 4096, KAITE: 8192, BUNSIN: 16384, SOULLINK: 32768, UNDEAD: 65536,
  CONTRACT: 131072, HALLUCINATIONWALK: 262144 }; // DB/Status/StatusState.js OPT3
const enterWith = (virtue, prev = null, extra = {}) => run({ e: 'in', at: 0, id: 7, st: 0, opt: 0, lv: 1, ...(virtue === undefined ? {} : { virtue }), ...extra }, prev);
const DRAWN = [ // virtue bit -> tint (the only picture S16 has for opt3)
  ['QUICKEN', [1, 1, 0, 1], ':125-127'], ['EXPLOSIONSPIRITS', [1, 0.75, 0.75, 1], ':129-133'], ['BLADESTOP', [0.25, 0.25, 0.25, 1], ':135-139'],
  ['ENERGYCOAT', [0.5, 0.5, 0.85, 1], ':141-145'], ['BUNSIN', [0.5, 0.5, 0.85, 1], ':141-145'], ['OVERTHRUST', [1, 0.75, 0.75, 1], ':147-150'],
  ['WARM', [1, 0.4, 0.4, 1], ':152-155'], ['SOULLINK', [0.35, 0.35, 0.9, 0.9], ':157-162'], ['UNDEAD', [0.7, 1, 0.65, 1], ':164-167'],
  ['MARIONETTE', [1, 0.34, 0.71, 0.5], ':169-174'], ['BERSERK', [1, 0.4, 0.4, 1], ':176-181']];

for (const [name, color, lines] of DRAWN) {
  test(`N4 in.virtue ${name}: the entity enters tinted, no sc needed (EntityState.js${lines})`, () => {
    const { state, cues } = enterWith(OPT3[name]);
    assert.equal(state.virtue, OPT3[name]);
    assert.deepEqual(state.layers.virtue, color);
    assert.deepEqual(of(cues, 'tint'), [{ op: 'set', kind: 'tint', actor: 7, key: 'tint:virtue', layer: 'virtue', color, draw: true }]);
  });
}

test('N4 in.virtue bits with no picture here are kept, not drawn (STEELBODY, AURABLADE, LIGHTBLADE, MOONLIT, ASSUMPTIO, KAITE, CONTRACT, HALLUCINATIONWALK)', () => {
  for (const name of ['STEELBODY', 'AURABLADE', 'LIGHTBLADE', 'MOONLIT', 'ASSUMPTIO', 'KAITE', 'CONTRACT', 'HALLUCINATIONWALK']) {
    const { state, cues } = enterWith(OPT3[name]);
    assert.equal(state.virtue, OPT3[name], name);
    assert.deepEqual(state.layers.virtue, [1, 1, 1, 1], name);
    assert.deepEqual(of(cues, 'tint').map(cue => cue.color), [[1, 1, 1, 1]], name);
  }
});

test('N4 in.virtue then sc: the status that set the bit clears it and the tint goes, another bit stays (EntityState.js:100-104)', () => {
  const entered = enterWith(OPT3.EXPLOSIONSPIRITS | OPT3.STEELBODY);
  assert.deepEqual(entered.state.layers.virtue, [1, 0.75, 0.75, 1]);
  const off = sc({ type: SC.EXPLOSIONSPIRITS, on: 0 }, entered.state);
  assert.equal(off.state.virtue, OPT3.STEELBODY);
  assert.deepEqual(of(off.cues, 'tint'), [{ op: 'set', kind: 'tint', actor: 7, key: 'tint:virtue', layer: 'virtue', color: [1, 1, 1, 1], draw: true }]);
  const quicken = enterWith(OPT3.QUICKEN | OPT3.ENERGYCOAT);
  assert.deepEqual(quicken.state.layers.virtue, [0.5, 0.5, 0.85, 1], 'energy coat (:141-145) after quicken (:125-127)');
  const coatOff = sc({ type: SC.ENERGYCOAT, on: 0 }, quicken.state);
  assert.deepEqual([coatOff.state.virtue, coatOff.state.layers.virtue], [OPT3.QUICKEN, [1, 1, 0, 1]]);
  const on = sc({ type: SC.EXPLOSIONSPIRITS, on: 1 }, entered.state);
  assert.deepEqual([on.state.virtue, of(on.cues, 'tint')], [OPT3.EXPLOSIONSPIRITS | OPT3.STEELBODY, []], 'already set: same mask, no cue');
});

test('N4 in.virtue on a known entity replaces the whole mask (Entity.set writes the setter); absent or not an integer keeps it', () => {
  const tinted = sc({ type: SC.EXPLOSIONSPIRITS }).state;
  const cleared = enterWith(0, tinted);
  assert.deepEqual([cleared.state.virtue, cleared.state.layers.virtue, of(cleared.cues, 'tint').length], [0, [1, 1, 1, 1], 1]);
  const swapped = enterWith(OPT3.BERSERK, tinted);
  assert.deepEqual([swapped.state.virtue, swapped.state.layers.virtue], [OPT3.BERSERK, [1, 0.4, 0.4, 1]]);
  for (const virtue of [undefined, null, 1.5, NaN, Infinity, '8', true, {}]) {
    const kept = enterWith(virtue, tinted);
    assert.deepEqual([kept.state.virtue, kept.state.layers.virtue, of(kept.cues, 'tint')], [OPT3.EXPLOSIONSPIRITS, [1, 0.75, 0.75, 1], []], String(virtue));
    assert.deepEqual(enterWith(virtue).state.layers.virtue, [1, 1, 1, 1], `new entity, ${String(virtue)}`);
  }
  const same = enterWith(OPT3.EXPLOSIONSPIRITS, tinted);
  assert.deepEqual(of(same.cues, 'tint'), [], 'same mask: nothing to set');
  assert.equal(tinted.virtue, OPT3.EXPLOSIONSPIRITS, 'prev is not mutated');
});

test('N4 in.virtue keeps the cue order of the entry packet: effectState, then virtue, then the st pose (PacketStructure.js:12836-12877 NOTIFY_STANDENTRY11: :12843, :12862, :12868)', () => {
  const { cues } = enterWith(OPT3.BERSERK, null, { opt: EFFECT.HIDE });
  const kinds = cues.map(cue => cue.key);
  assert.ok(kinds.indexOf('tint:effect') < kinds.indexOf('tint:virtue'), kinds.join());
  assert.ok(kinds.indexOf('tint:virtue') < kinds.indexOf('pose:action'), kinds.join());
});

test('in for an entity not in the table: prev null and prev undefined both start from initialState (header: null/undefined)', () => {
  const event = { e: 'in', at: 0, id: 7, st: 0, opt: 0, lv: 1, body: BODY.FREEZE, virtue: 8 };
  let fromNull, fromUndefined;
  assert.doesNotThrow(() => { fromNull = stateCues(event, null, {}); });
  assert.doesNotThrow(() => { fromUndefined = stateCues(event, undefined, {}); });
  assert.deepEqual(fromUndefined, fromNull);
  assert.equal(fromNull.state.body, BODY.FREEZE);
  assert.equal(fromNull.state.virtue, 8);
});

test('N2: a value-dependent status switched on without v1 keeps no value at all (Entity.js:2228-2234)', () => {
  const { state } = sc({ type: SC.ROLLINGCUTTER });
  assert.equal(Object.hasOwn(state.vals, SC.ROLLINGCUTTER), false);
  assert.deepEqual(state.vals, {});
});
