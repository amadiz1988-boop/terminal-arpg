import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {gateCombatSseForServerAgent} from '../ops/ro-stack/combat-sse.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const source = (readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/state-route.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const helperStart = source.indexOf('async function combatSseStateForAccount(');
const helperEnd = source.indexOf('\nasync function ', helperStart + 1);
const entryStart = source.indexOf("      if (viewMode === 'entry') {");
const entryEnd = source.indexOf('\n      if (!pushReadModel.snapshot(account))', entryStart);
assert.ok(helperStart > 0 && entryEnd > entryStart);

test('I-05 entry and combat endpoint use the same eligibility for agent and legacy owners', async () => {
  for (const controlled of [true, false]) {
    let gates = 0;
    const context = {
      viewMode: 'entry', account: {characterId: 7, username: 'fixture'}, response: {},
      observation: {world: {}}, SERVER_AGENT_OWNER: 'SERVER_AGENT',
      ObservationInterest: {COMBAT_PAGE: 'COMBAT_PAGE'}, optionalNumber: value => value,
      pushedControllerStatus: () => ({controller: controlled ? 'SERVER_AGENT' : 'OPENKORE',
        agentMode: 'PERSISTENT_IDLE', liveStatus: null}),
      combatSseRollout: {state: async () => ({eligible: true, transport: 'sse', rollout: 'canary'})},
      characterIsServerAgentControlled: () => {gates++; return controlled;},
      gateCombatSseForServerAgent, projectGameEntryLeanSnapshot: value => value,
      json: (_response, status, body) => ({status, body}),
      sql: () => assert.fail('eligibility uses existing mirror only'),
    };
    const result = await runInNewContext(`(async () => {
      ${source.slice(helperStart, helperEnd)}
      const endpoint = await combatSseStateForAccount(account, null);
      const entry = await (async () => {${source.slice(entryStart, entryEnd)}})();
      return {endpoint, entry};
    })()`, context);
    assert.equal(result.entry.status, 200);
    assert.equal(result.entry.body.combatStream.eligible, result.endpoint.eligible);
    assert.equal(result.entry.body.combatStream.transport, result.endpoint.transport);
    assert.equal(result.entry.body.combatStream.eligible, !controlled);
    assert.equal(gates, 2, 'each path applies the existing eligibility gate once');
  }
});

test('I-05 shared combat callback fences stream, takeover and character generation before and after loading', async () => {
  const app = playerPageSource();
  const start = app.indexOf("  stream.addEventListener('combat',");
  const end = app.indexOf('  // Item facts', start);
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(app, /function startCombatStream\(|function pollEvents\(/);
  for (const fence of ['none', 'stream-before', 'taken-before', 'stream-after', 'taken-after', 'generation-after']) {
    let callback, ready, taken = false, seen = 0, renders = 0;
    const received = [], errors = [];
    const stream = {addEventListener(type, fn) { assert.equal(type, 'combat'); callback = fn; }};
    const context = {stream, stateStream: stream, nativeLogGeneration: 4, nativeLogCharacterId: 7,
      stateStreamSession: {isTaken: () => taken}, combatLogReady: new Promise(resolve => {ready = resolve;}),
      seen: () => seen++, renderNativeLogFreshness: () => renders++, Date,
      console: {error: (...args) => errors.push(args)},
      fetch: () => assert.fail('combat push must not GET'), setTimeout: () => assert.fail('combat push must not poll')};
    runInNewContext(app.slice(start, end), context);
    if (fence === 'stream-before') context.stateStream = {};
    if (fence === 'taken-before') taken = true;
    callback({data: JSON.stringify({cid: 7, kind: 'ev'})});
    if (fence === 'stream-after') context.stateStream = {};
    if (fence === 'taken-after') taken = true;
    if (fence === 'generation-after') context.nativeLogGeneration++;
    ready({handle(frame, scope) { received.push({frame, scope}); return 'ev'; }});
    await Promise.resolve(); await Promise.resolve();
    assert.equal(seen, fence.endsWith('before') ? 0 : 1, fence);
    assert.equal(received.length, fence === 'none' ? 1 : 0, fence);
    assert.equal(renders, fence === 'none' ? 1 : 0, fence);
    assert.deepEqual(errors, []);
    if (received.length) assert.equal(JSON.stringify(received[0].scope), JSON.stringify({characterId: 7, generation: 4, taken: false}));
  }
});
