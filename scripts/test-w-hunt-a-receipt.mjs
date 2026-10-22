// G8L-211 W-HUNT-a: the go-farm route receipt (P-ASYNC-5 §2.3, §6; control ruling 2).
// Key = action + kind + version: `hunt` and world_map_teleport v2 kind=farm carry only route/map/prevMap/cooldownUntil/nextMap;
// `stage:'travel'` is the command frame's own field (the one film signal), never a receipt key; v1 and town stay NULL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCommandView, commandViewSql, STATIC_RECEIPT_ACTIONS } from '../ops/ro-stack/command-result-push.mjs';

const ID = '123e4567-e89b-42d3-a456-000000000001';
const base = (action, payload, extra = {}) => ({ commandId: ID, charId: 7, action, status: 'CONFIRMED', reasonCode: null,
  expectedRevision: 0, resultingRevision: 12, confirmedAt: 1, seq: 41, payload, ...extra });
const NATIVE = JSON.stringify({ route: 'TRAVEL', map: 'pay_fild01', prevMap: 'prontera', stage: 'travel', cooldownUntil: 1700,
  farmRules: { secret: 1 }, supplyPolicy: { hp: 1 }, fence: 'TP' });

test('hunt: the receipt keeps only the route keys; stage moves to the command frame', () => {
  const view = buildCommandView(base('hunt', { intentVersion: 2, farmProfile: { lootEnabled: true } }), NATIVE);
  assert.deepEqual(view.receipt, { route: 'TRAVEL', map: 'pay_fild01', prevMap: 'prontera', cooldownUntil: 1700 });
  assert.equal(view.stage, 'travel');
  assert.equal(view.seq, 41);
  assert.equal(JSON.stringify(view).includes('farmProfile'), false, 'the stored profile never leaves');
});

test('world_map_teleport v2 farm: same whitelist; START has no stage; NEXT_DESTINATION_SET keeps nextMap', () => {
  const farm = { intentVersion: 2, kind: 'farm', targetMap: 'pay_fild01' };
  const start = buildCommandView(base('world_map_teleport', farm), JSON.stringify({ route: 'START', map: 'pay_fild01', prevMap: 'pay_fild01' }));
  assert.deepEqual(start.receipt, { route: 'START', map: 'pay_fild01', prevMap: 'pay_fild01' });
  assert.equal('stage' in start, false);
  const next = buildCommandView(base('world_map_teleport', farm, { reasonCode: 'NEXT_DESTINATION_SET' }), JSON.stringify({ nextMap: 'pay_fild01' }));
  assert.deepEqual(next.receipt, { nextMap: 'pay_fild01' });
  const odd = buildCommandView(base('hunt', { intentVersion: 2 }), JSON.stringify({ stage: 'walk', other: 1 }));
  assert.equal(odd.receipt, null);
  assert.equal('stage' in odd, false, "only 'travel' is a film signal");
});

test('v1 farm and every town trip stay NULL (their result_json is the TP fence marker)', () => {
  for (const payload of [{ kind: 'farm', targetMap: 'x' }, { intentVersion: 1, kind: 'farm' }, { intentVersion: 2, kind: 'town' }]) {
    const view = buildCommandView(base('world_map_teleport', payload), NATIVE);
    assert.equal(view.receipt, null, JSON.stringify(payload));
    assert.equal('stage' in view, false);
  }
  assert.equal(STATIC_RECEIPT_ACTIONS.includes('world_map_teleport'), false);
  assert.equal(STATIC_RECEIPT_ACTIONS.includes('hunt'), false, 'hunt is a keyed journey receipt, not a whole result_json');
});

test('SQL: the journey CASE builds the object from the whitelisted keys only, before the NULL fallback', () => {
  const text = commandViewSql({ ids: [ID], charId: 7 });
  const at = text.indexOf("WHEN (c.action='hunt' OR c.action='world_map_teleport' AND JSON_EXTRACT(c.payload,'$.intentVersion')=2 AND JSON_UNQUOTE(JSON_EXTRACT(c.payload,'$.kind'))='farm') THEN JSON_OBJECT(");
  assert.ok(at > 0, 'the journey branch exists');
  const object = text.slice(at, text.indexOf(' ELSE NULL END', at));
  for (const key of ['route', 'map', 'prevMap', 'cooldownUntil', 'nextMap', 'stage']) assert.ok(object.includes(`'${key}',JSON_EXTRACT(c.result_json,'$.${key}')`), key);
  for (const key of ['farmRules', 'supplyPolicy', 'fence']) assert.equal(object.includes(key), false, key);
});
