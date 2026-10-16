import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createControllerStatus, W1_ACTION} from '../ops/ro-stack/persistent-agent/web-canary.mjs';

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
  const project = error => runInNewContext(`(() => {${source.slice(start, end)}})()`, {
    error, response: {}, status: 409, headers: {}, HttpError,
    publicErrorMessage: () => 'public', codedErrorBody: () => ({error: 'public'}),
    json: (_response, status, body) => ({status, body}),
  });
  const status = controller('PERSISTENT_IDLE', true);
  const projected = project({automationController: status});
  assert.equal(projected.body.blocker, 'task_already_active');
  assert.equal(projected.body.controller, status);
  assert.equal(project({}).body.controller, undefined);
});
