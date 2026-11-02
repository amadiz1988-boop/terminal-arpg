// Native skill facts through the public consumer interfaces. PLAN §2/§5, RA clif_skillinfo.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../ops/ro-stack/dashboard/state-delta.js';
import {createLiveProjection} from '../ops/ro-stack/pa-live-projection.mjs';
const SD = globalThis.StateDelta;
const sk = (rows, reset = false, more = false, removed = []) => ({reset, rows, removed, more});
function consumers() {
  let state = {character: {charId: 7}, derived: {}}, position;
  const repairs = [], applied = [];
  const relay = {onEvent() {}, position: () => position};
  const server = createLiveProjection({relay});
  const client = SD.createDeltaClient({getState: () => state, reconnect: id => repairs.push(id), fullState() {},
    apply(p) { state = {...state, ...p, character: {...state.character, ...p.character}, derived: {...state.derived, ...p.derived}};
      SD.removePaths(state, p.removed); applied.push(p); }});
  return {client, repairs, applied, state: () => state, mirror: () => server.mirror(7),
    send(type, f = {}, seq = 1, epoch = 'a', cid = 7) {
      const event = {type, f, seq, epoch, cid}; position = {seq, epoch}; server.accept(event); return client.handle(type, event);
    }};
}
test('unknown numeric id and level zero are Native rows, not catalog lookup or deletion', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {sk: sk([[65000, 0, true]], true)});
  assert.deepEqual(h.state().derived.skills, [{id: 65000, level: 0, up: true}]);
  assert.equal(h.state().derived.skillsReady, true);
  assert.deepEqual(h.mirror().skills, [{id: 65000, level: 0, up: true}]);
});
test('fragments stay private until closing and atomically replace all 1641 rows', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {sk: sk([[2, 7, false]], true)});
  h.send('delta', {sk: sk([], true, true)}, 2);
  assert.equal(h.state().derived.skillsReady, false);
  let seq = 2;
  for (let first = 1; first <= 1641; first += 30) {
    const rows = Array.from({length: Math.min(30, 1642 - first)}, (_, i) => [first + i, 0, true]);
    const more = first + rows.length <= 1641;
    h.send('delta', {sk: sk(rows, false, more)}, ++seq);
    assert.equal(h.state().derived.skillsReady, !more);
    assert.equal(h.mirror().skillsReady, !more);
    if (more) {
      assert.deepEqual(h.state().derived.skills, [{id: 2, level: 7, up: false}]);
      assert.deepEqual(h.mirror().skills, [{id: 2, level: 7, up: false}]);
    }
  }
  assert.equal(h.state().derived.skills.length, 1641);
  assert.equal(h.mirror().skills.length, 1641);
  assert.deepEqual(h.state().derived.skills[1640], {id: 1641, level: 0, up: true});
});
test('malformed skill envelopes fail closed atomically and request repair, never coerce or truncate', {timeout: 10000}, () => {
  const invalid = [null, [], sk([[1, 1, 1]]), sk([[1, 256, true]]), sk([[0, 0, true]]), sk([[65536, 0, true]]),
    sk([[1, 1.5, true]]), sk([[1, 1, true, 9]]), sk([[1, 1, true], [1, 2, true]]), sk([[1, 1, true]], false, false, [1]),
    sk([], false, false, [1, 1]), {reset: false, rows: [], more: false}, {...sk([]), more: 0},
    sk(Array.from({length: 100}, (_, i) => [100 + i, 255, false]))];
  for (const value of invalid) {
    const h = consumers(); h.send('full', {sk: sk([[1, 5, true]], true)});
    h.send('delta', {sk: value}, 2);
    assert.equal(h.state().derived.skillsReady, false, JSON.stringify(value));
    assert.equal(h.mirror().skillsReady, false);
    assert.deepEqual(h.state().derived.skills, [{id: 1, level: 5, up: true}]);
    assert.equal(h.repairs.length, 1);
  }
  const h = consumers(); h.send('full', {sk: sk([[1, 0, true]], true, true)});
  h.send('delta', {sk: sk([[1, 1, true]])}, 2);
  assert.equal(h.state().derived.skillsReady, false, 'duplicate across baseline fragments');
  const overflow = consumers(); overflow.send('full', {sk: sk([], true, true)});
  for (let i = 0; i < 55; i++) overflow.send('delta', {sk: sk(Array.from({length: 30}, (_, j) => [i * 30 + j + 1, 0, true]), false, i < 54)}, i + 2);
  assert.equal(overflow.state().derived.skillsReady, false, 'capacity is rejected, not sliced to 1641');
});
test('consecutive ordinary full preserves committed authority and in-progress baseline across BACKPRESSURE', {timeout: 10000}, () => {
  for (const staging of [false, true]) {
    const h = consumers(); h.send('full', {skp: 3, sk: sk([[1, 3, true]], true)});
    if (staging) h.send('delta', {sk: sk([[2, 0, true]], true, true)}, 2);
    const seq = staging ? 3 : 2;
    h.send('full', {hp: [10, 20]}, seq);
    const cold = h.client.authoritative({character: {charId: 7}, derived: {skills: [{id: 1, level: 99, up: false}]}});
    assert.deepEqual(cold.derived.skills, [{id: 1, level: 3, up: true}]);
    assert.equal(cold.derived.skillsReady, !staging);
    assert.equal(h.mirror().skillsReady, !staging);
    if (staging) {
      h.send('delta', {sk: sk([[3, 0, false]])}, seq + 1);
      assert.deepEqual(h.state().derived.skills.map(row => row.id), [2, 3]);
      assert.deepEqual(h.mirror().skills.map(row => row.id), [2, 3]);
    }
    assert.equal(h.repairs.length, 0, 'ordinary full is not a reconnect/reset signal');
  }
});
test('scope and sequence fences revoke readiness while equal-seq full is a no-op', {timeout: 10000}, () => {
  const equal = consumers(); equal.send('full', {sk: sk([[1, 1, true]], true)});
  assert.equal(equal.send('full', {sk: sk([], true, true)}), 'dup');
  assert.equal(equal.state().derived.skillsReady, true);
  assert.equal(equal.mirror().skillsReady, true);
  for (const path of ['gap-full', 'gap-delta', 'new-epoch', 'gone', 'resync']) {
    const h = consumers(); h.send('full', {sk: sk([[1, 1, true]], true)});
    h.send('delta', {sk: sk([[2, 0, true]], true, true)}, 2);
    if (path === 'gap-full') h.send('full', {}, 4);
    if (path === 'gap-delta') h.send('delta', {}, 4);
    if (path === 'new-epoch') h.send('full', {}, 1, 'b');
    if (path === 'gone') h.send('gone', {}, 3);
    if (path === 'resync') h.send('resync', {}, 3);
    assert.equal(h.state().derived.skillsReady, false, path);
    assert.equal(h.client.authoritative({character: {charId: 7}, derived: {skillsReady: true}}).derived.skillsReady, false, path);
    if (h.mirror()) assert.equal(h.mirror().skillsReady, false, path);
    h.send('delta', {sk: sk([[3, 1, true]])}, path === 'new-epoch' ? 2 : path === 'gap-full' ? 5 : 3, path === 'new-epoch' ? 'b' : 'a');
    assert.equal(h.state().derived.skillsReady, false, `${path} discarded stage cannot finish`);
  }
  const fresh = consumers(); fresh.send('full', {});
  assert.equal(fresh.state().derived.skillsReady, false, 'old Native is unavailable, not a cold baseline');
});
test('explicit removed deletes exactly that id and delta replaces the entire row', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {sk: sk([[1, 0, true], [65000, 5, false]], true)});
  h.send('delta', {sk: sk([[65000, 0, true]], false, false, [1])}, 2);
  assert.deepEqual(h.state().derived.skills, [{id: 65000, level: 0, up: true}]);
  assert.deepEqual(h.mirror().skills, [{id: 65000, level: 0, up: true}]);
});
