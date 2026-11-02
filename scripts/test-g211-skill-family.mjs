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
