import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createControllerStatus, W1_ACTION} from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import {assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit} from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('async function queueCanaryAutomation(');
const end = source.indexOf('\nasync function ', start + 1);
const queueSource = source.slice(start, end);
class HttpError extends Error {constructor(statusCode, message) {super(message); this.statusCode = statusCode;}}
function controller(agentMode, active) {
  return createControllerStatus({charId: 7,
    stateRow: {controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
      agentEnabled: true, agentMode, revision: 14}, rollout: {allowed: true},
    farmTarget: {targetMap: 'prt_fild08'}, farmRunning: active,
    farmSession: {sessionId: 'farm-1', status: active ? 'ACTIVE' : 'CLOSED', startId: 20, stopId: active ? null : 30},
    liveStatus: {available: true, resident: true, fresh: true, revision: 14,
      freshness: {authoritativeAt: 1000}}});
}

test('I-08 both non-idle work and idle historical ACTIVE session retain their original gate', () => {
  for (const [mode, active] of [['NAVIGATING', false], ['PERSISTENT_IDLE', true]]) {
    const status = controller(mode, active);
    assert.equal(status.actions.startFarm, false);
    assert.equal(status.actionBlockers.startFarm, 'task_already_active');
    assert.equal(status.startFarmEvidence.agentMode, mode);
    assert.equal(status.startFarmEvidence.revision, 14);
    assert.equal(status.startFarmEvidence.farmActive, active);
    assert.equal(status.startFarmEvidence.farmSession.status, active ? 'ACTIVE' : 'CLOSED');
    assert.equal(status.startFarmEvidence.liveStatus.freshness.authoritativeAt, 1000);
  }
  assert.equal(controller('PERSISTENT_IDLE', false).actions.startFarm, true);
});

test('I-08 rejected automation carries the very same controller without another read or enqueue', async () => {
  const queue = runInNewContext(`${queueSource}; queueCanaryAutomation`, {
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, // the real guard API (transparent outside an HTTP scope)
    HttpError, W1_ACTION, farmOperations: {owns: () => true},
    queueOwnershipCommand() {assert.fail('blocked work must not enqueue');},
  });
  for (const status of [controller('NAVIGATING', false), controller('PERSISTENT_IDLE', true)]) {
    await assert.rejects(queue({characterId: 7}, status, {action: 'start'}), error => {
      assert.equal(error.statusCode, 409);
      assert.equal(error.message, 'task_already_active');
      assert.equal(error.automationController, status);
      return true;
    });
  }
});

test('I-08 HTTP error projection exposes blocker and same-request controller only for this rejection', () => {
  const start = source.lastIndexOf('    return json(\n      response,\n      status,');
  const end = source.indexOf('\n  }\n}', start);
  assert.ok(start > 0 && end > start);
  const refusalStart = source.indexOf('const PLAYER_REFUSAL_CODES'), refusalEnd = source.indexOf('// END PLAYER_REFUSAL_CODES', refusalStart);
  assert.ok(refusalStart >= 0 && refusalEnd > refusalStart);
  const playerRefusalCode = runInNewContext(`${source.slice(refusalStart, refusalEnd)}; playerRefusalCode`, {Set});
  const project = error => runInNewContext(`(() => {${source.slice(start, end)}})()`, {
    error, response: {}, status: 409, headers: {}, HttpError, playerRefusalCode,
    publicErrorMessage: () => 'public', codedErrorBody: () => ({error: 'public'}),
    json: (_response, status, body) => ({status, body}),
  });
  const status = controller('PERSISTENT_IDLE', true);
  const projected = project({automationController: status});
  assert.equal(projected.body.blocker, 'task_already_active');
  assert.equal(projected.body.controller, status);
  assert.equal(project({}).body.controller, undefined);
});

const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const extract = name => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};
function uiFixture(post) {
  const nodes = new Map();
  const $ = key => {if (!nodes.has(key)) nodes.set(key, {}); return nodes.get(key);};
  const c = { $, taskInProgress: () => false, stateStreamSession: {},
    farmTargetBlockedMessage: reason => reason, setAfkStatus() {}, afkStatusLabel() {},
    beginLatencyInteraction: () => ({}), completeLatencyInteraction() {}, api: post,
    refresh: () => assert.fail('automation must use its response or push, not reread state'),
  };
  c.StateDelta = runInNewContext(['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js'] // index.html order
    .map(file => readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8')).join('\n') + '; StateDelta', {setTimeout, clearTimeout, AbortController});
  const ui = runInNewContext(`let lastState = {running:false, ownership:null};
    ${extract('syncAutomationControls')}; ${extract('applyAutomationController')};
    async ${extract('act')};
    ({sync:syncAutomationControls, apply:applyAutomationController, act, state:()=>lastState})`, c);
  return {ui, $};
}
test('I-08 entry and pushed state use one controller action/blocker pair, even when running disagrees', () => {
  const {ui, $} = uiFixture();
  const blocked = controller('PERSISTENT_IDLE', true);
  ui.apply(blocked);
  assert.equal($('#start').disabled, true);
  assert.equal($('#start').title, 'task_already_active');
  assert.equal(ui.state().ownership, blocked);
  ui.sync({running:true, ownership:controller('PERSISTENT_IDLE', false)});
  assert.equal($('#start').disabled, false);
  assert.equal($('#start').title, '');
  for (const name of ['applyGameEntryLeanState', 'applyStateBody'])
    assert.match(extract(name), /syncAutomationControls\(state\)/);
});
test('I-08 automation 409 applies the exact response controller without another read', async () => {
  const blocked = controller('PERSISTENT_IDLE', true);
  const {ui, $} = uiFixture(async () => {throw Object.assign(Error('task_already_active'),
    {status:409, payload:{controller:blocked}});});
  await ui.act('start');
  assert.equal(ui.state().ownership, blocked);
  assert.equal($('#start').disabled, true);
  assert.equal($('#stop').disabled, !blocked.actions.stopFarm);
  assert.equal($('#start').title, blocked.actionBlockers.startFarm);
});
test('I-08 successful result uses its controller; queued response waits for push', async () => {
  const allowed = controller('PERSISTENT_IDLE', false);
  const {ui, $} = uiFixture(async () => ({controller:allowed}));
  await ui.act('start');
  assert.equal(ui.state().ownership, allowed);
  assert.equal($('#start').disabled, false);
  const queued = uiFixture(async () => ({command:{status:'QUEUED'}}));
  await queued.ui.act('start');
  assert.equal(queued.$('#start').disabled, true);
  assert.equal(queued.$('#stop').disabled, true);
});
