import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {gateCombatSseForServerAgent} from '../ops/ro-stack/combat-sse.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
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

test('I-05 actual combat stream 409 closes once and cannot schedule a retry or fetch', () => {
  const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('function startCombatStream(');
  const body = app.slice(start, app.indexOf('\n}', start) + 2);
  let stream, closed = 0, retries = 0;
  class Source {
    constructor() {stream = this;}
    addEventListener() {}
    close() {closed++;}
  }
  const context = {URLSearchParams, EventSource:Source, StateDelta:{StateEventSource:Source},
    stateStreamSession:{isTaken:()=>false}, currentWebInterest:()=> 'combat',
    ObservationInterest:{COMBAT_PAGE:'combat'}, document:{visibilityState:'visible'}, webViewerId:'fixture',
    fetch: () => assert.fail('409 must not fetch a snapshot'),
    combatStreamAvailable:()=>true, closeCombatStream() {},
    $:()=>({textContent:''}), scheduleCombatStreamReconnect:()=>retries++,
  };
  const harness = runInNewContext(`let combatStream=null, combatStreamReconnectTimer=null,
    combatStreamConfig={}, combatStreamActive=false, combatStreamFailures=0,
    combatStreamBlocked=false, combatStreamLastEventId=null, combatStreamRevision=0,
    combatStreamSnapshotCursor=null, eventCursor=null;
    ${body}; ({start:startCombatStream, blocked:()=>combatStreamBlocked, stream:()=>combatStream})`, context);
  harness.start();
  stream.onerror({status:409});
  stream.onerror({status:409});
  assert.equal(closed, 1);
  assert.equal(retries, 0);
  assert.equal(harness.blocked(), true);
  assert.equal(harness.stream(), null);
});
