import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import { playerPageSource } from './lib/player-page-source.mjs';

const source = (readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/state-route.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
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

test('I-07 actual entry renderer applies incoming world once and keeps the lamp when world is omitted', () => {
  const app = playerPageSource();
  const start = app.indexOf('function applyGameEntryLeanState(');
  const body = app.slice(start, app.indexOf('\n}', start) + 2);
  const nodes = new Map(), worlds = [];
  const resetStart = app.indexOf('function resetAppCommandScope(');
  const resetEnd = app.indexOf('\nfunction appCommandScope(', resetStart);
  assert.ok(resetStart > 0 && resetEnd > resetStart);
  const retired = new AbortController();
  const apply = runInNewContext(`let lastState = null, sessionStartedAt, sessionEndedAt, currentRunning;
    let appCommandController = retired, appCommandCharId = 8, statAuthoritativeState = null, statCharacterId = null;
    const statCommandQueue = [], skillCommandProjections = new Map(), itemCommandObservers = new Map();
    const pendingItemCommands = new Set(), optimisticItemActions = new Map();
    ${app.slice(resetStart, resetEnd)}
    ${body}; applyGameEntryLeanState`, {
    retired,
    $: key => {if (!nodes.has(key)) nodes.set(key, {dataset:{}}); return nodes.get(key);},
    window:{dispatchEvent() {}}, Event:class {}, mergeDashboardState:(previous, incoming)=>({...previous,...incoming}),
    applyCombatStreamState() {}, renderAfkStatus() {}, taskInProgress() {},
    syncAutomationControls() {}, setServices: world => worlds.push(world),
    setCharacterHeader() {}, renderMinimap() {}, setMusicContext() {},
  });
  const entry = {contract:'GAME_ENTRY_LEAN_STATE', uiReady:true, character:{charId:7}, hydratedDomains:[]};
  for (const world of [{online:true}, {online:false}]) {
    apply({...entry, world});
    assert.equal(worlds.at(-1), world);
  }
  apply(entry);
  assert.equal(retired.signal.aborted, true, 'entry replacement retires the previous command scope');
  assert.equal(worlds.length, 2, 'no stale merged world replay or invented health');
});
