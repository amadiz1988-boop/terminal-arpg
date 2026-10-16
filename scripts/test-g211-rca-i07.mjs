import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf("      if (viewMode === 'entry') {");
const end = source.indexOf('\n      if (!pushReadModel.snapshot(account))', start);
assert.ok(start > 0 && end > start);
const entry = source.slice(start, end);

test('I-07 entry returns the exact cached world projection, including unhealthy or unknown state', async () => {
  for (const world of [{map: {ok: true}}, {map: {ok: false}}, null]) {
    let reads = 0;
    const result = await runInNewContext(`(async () => {${entry}})()`, {
      viewMode: 'entry', account: {characterId: 7, username: 'fixture'}, response: {},
      observation: {world}, ObservationInterest: {COMBAT_PAGE: 'COMBAT_PAGE'},
      SERVER_AGENT_OWNER: 'SERVER_AGENT', optionalNumber: value => value,
      pushedControllerStatus: () => {reads++; return {controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', liveStatus: null};},
      combatSseRollout: {state: async () => ({enabled: false})},
      combatSseStateForAccount: async () => ({enabled: false}),
      projectGameEntryLeanSnapshot: value => value,
      json: (_response, status, body) => ({status, body}),
      publicWorldHealth: () => assert.fail('entry must use the existing cache'),
      sql: () => assert.fail('entry must not query DB'),
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.contract, 'GAME_ENTRY_LEAN_STATE');
    assert.equal(result.body.world, world);
    assert.equal(reads, 1);
  }
});
