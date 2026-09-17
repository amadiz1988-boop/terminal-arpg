import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createFileAuditWriter } from '../ops/ro-stack/ops-agent/actions.mjs';
import {
  createAuthService,
  createCredentialRecord,
} from '../ops/ro-stack/ops-agent/auth.mjs';
import { OPS_API_VERSION } from '../ops/ro-stack/ops-agent/contracts.mjs';
import { createOpsAgentServer } from '../ops/ro-stack/ops-agent/server.mjs';
import {
  STACK_ACTION_NAMES,
  createStackControl,
} from '../ops/ro-stack/ops-agent/stack.mjs';

const root = await mkdtemp(join(tmpdir(), 'ops-agent-stack-'));
const runtimeRoot = join(root, '.local', 'ro-stack');
const auditPath = join(runtimeRoot, 'ops-agent', 'audit.jsonl');
const checkedAt = '2026-09-16T18:00:00.000Z';
const sleep = (milliseconds) =>
  new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));

async function waitFor(read, predicate = Boolean, timeout = 5000) {
  const deadline = Date.now() + timeout;
  let value;
  while (Date.now() < deadline) {
    value = await read();
    if (predicate(value)) return value;
    await sleep(10);
  }
  throw new Error(`wait timed out: ${JSON.stringify(value)}`);
}

let stackMode = 'stopped';
let behavior = () => Promise.resolve({ stdout: '', stderr: '' });
const execCalls = [];

const execFile = async (file, args) => {
  const action = args[args.length - 1];
  execCalls.push({ file, action });
  return behavior(action);
};

const collectServices = async () =>
  ['login-server', 'char-server', 'map-server'].map((serviceId) => ({
    schemaVersion: OPS_API_VERSION,
    serviceId,
    provider: 'windows-native',
    state: stackMode === 'healthy' ? 'healthy' : 'stopped',
    pid: null,
    port: null,
    startedAt: null,
    lastHeartbeatAt: null,
    restartCount: 0,
    lastExitCode: null,
    lastErrorCode: null,
    evidence: [
      {
        type: 'process',
        status: stackMode === 'healthy' ? 'pass' : 'fail',
        checkedAt,
        reasonCode: stackMode === 'healthy' ? null : 'PROCESS_NOT_FOUND',
        summary: 'fixture process',
      },
      {
        type: 'listener',
        status: stackMode === 'healthy' ? 'pass' : 'fail',
        checkedAt,
        reasonCode: stackMode === 'healthy' ? null : 'PORT_NOT_LISTENING',
        summary: 'fixture listener',
      },
    ],
  }));

try {
  assert.deepEqual([...STACK_ACTION_NAMES].sort(), ['restart', 'start', 'stop']);

  const config = { projectRoot: root, runtimeRoot, port: 0, timeoutMs: 50 };
  const stackControl = createStackControl(config, {
    execFile,
    collectServices,
    access: async () => true,
    writeAudit: createFileAuditWriter(auditPath),
  });

  // Direct control-level checks.
  stackMode = 'healthy';
  await assert.rejects(
    () => stackControl.runOperation('start', 'admin'),
    (error) => error.code === 'ALREADY_RUNNING' && error.statusCode === 409,
  );

  // Concurrency: hold the first operation open, then attempt a second.
  let release;
  behavior = () =>
    new Promise((resolvePromise) => {
      release = () => resolvePromise({ stdout: '', stderr: '' });
    });
  stackMode = 'stopped';
  const inFlight = stackControl.runOperation('stop', 'admin');
  await waitFor(() => execCalls.length, (count) => count >= 1);
  await assert.rejects(
    () => stackControl.runOperation('restart', 'admin'),
    (error) =>
      error.code === 'OPERATION_IN_PROGRESS' && error.statusCode === 409,
  );
  release();
  assert.equal((await inFlight).ok, true);

  // Verification failure and timeout paths.
  behavior = () => Promise.resolve({ stdout: '', stderr: '' });
  stackMode = 'stopped';
  const verifyFailure = await stackControl.runOperation('start', 'admin');
  assert.equal(verifyFailure.ok, false);
  assert.equal(verifyFailure.action.result, 'failed');
  assert.equal(verifyFailure.action.failedStage, 'verify');

  behavior = () => Promise.reject(Object.assign(new Error('killed'), { killed: true }));
  const timedOut = await stackControl.runOperation('stop', 'admin');
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.action.result, 'timeout');
  assert.equal(timedOut.action.failedStage, 'stop');

  // HTTP surface.
  execCalls.length = 0;
  behavior = (action) => {
    if (action === 'start') stackMode = 'healthy';
    return Promise.resolve({ stdout: '', stderr: '' });
  };
  const { record } = createCredentialRecord({
    username: 'admin',
    password: 'Stack-Control-2026!',
  });
  const auth = createAuthService(record);
  const server = createOpsAgentServer(config, { auth, stackControl });
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const unauthenticated = await fetch(`${base}/api/v1/stack/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(unauthenticated.status, 401);

    const login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'Stack-Control-2026!',
      }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const post = (path, body, extraHeaders = {}) =>
      fetch(`${base}${path}`, {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'Content-Type': 'application/json',
          ...extraHeaders,
        },
        body: JSON.stringify(body),
      });

    const forbidden = await post('/api/v1/stack/restart', {
      command: 'rm -rf /',
    });
    assert.equal(forbidden.status, 400);
    assert.equal((await forbidden.json()).error, 'UNSUPPORTED_FIELD');
    assert.equal(execCalls.length, 0);

    const unknown = await post('/api/v1/stack/rm', {});
    assert.equal(unknown.status, 405);

    const crossSite = await post(
      '/api/v1/stack/start',
      {},
      { 'Sec-Fetch-Site': 'cross-site' },
    );
    assert.equal(crossSite.status, 403);

    const restart = await post('/api/v1/stack/restart', {});
    assert.equal(restart.status, 200);
    const restartBody = await restart.json();
    assert.equal(restartBody.ok, true);
    assert.equal(restartBody.action.result, 'confirmed');
    assert.equal(restartBody.action.durationMs >= 0, true);
    assert.equal(restartBody.action.failedStage, null);
    assert.deepEqual(
      restartBody.action.stages.map((stage) => stage.action),
      ['stop', 'start'],
    );
    assert.deepEqual(restartBody.action.verification.services.login, {
      state: 'healthy',
      portListening: true,
      processRunning: true,
    });

    const state = await fetch(`${base}/api/v1/stack`, {
      headers: { Cookie: cookie },
    }).then((response) => response.json());
    assert.equal(state.operation, 'idle');
    assert.equal(state.lastAction.action, 'restart');

    const health = await fetch(`${base}/health`).then((response) => response.json());
    assert.equal(health.mode, 'limited-control');
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }

  const audits = (await readFile(auditPath, 'utf8'))
    .trim()
    .split('\n')
    .map(JSON.parse);
  const stackAudits = audits.filter((entry) => entry.target === 'service:game-stack');
  assert.ok(stackAudits.length >= 4);
  assert.equal(
    stackAudits.every((entry) => entry.schemaVersion === OPS_API_VERSION),
    true,
  );
  assert.equal(
    stackAudits.some(
      (entry) => entry.action === 'restart-service' && entry.result === 'confirmed',
    ),
    true,
  );
  assert.equal(
    stackAudits.some((entry) => entry.durationMs > 0),
    true,
  );
  const serialized = JSON.stringify(audits);
  assert.equal(serialized.includes('ro-stack.ps1'), false);
  assert.equal(serialized.includes('Stack-Control-2026!'), false);
  assert.equal(serialized.includes('databasePassword'), false);

  console.log('OPS_AGENT_STACK_CONTROL_PASS');
} finally {
  await rm(root, { recursive: true, force: true });
}
