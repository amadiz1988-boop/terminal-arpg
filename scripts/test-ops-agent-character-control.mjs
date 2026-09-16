import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createCharacterControl,
  createFileAuditWriter,
} from '../ops/ro-stack/ops-agent/actions.mjs';
import {
  createAuthService,
  createCredentialRecord,
} from '../ops/ro-stack/ops-agent/auth.mjs';
import { createOpsAgentServer } from '../ops/ro-stack/ops-agent/server.mjs';

const root = await mkdtemp(join(tmpdir(), 'ops-agent-control-'));
const runtimeRoot = join(root, '.local', 'ro-stack');
const statePath = join(
  runtimeRoot,
  'instances',
  'player_2000001',
  'state.json',
);
const auditPath = join(runtimeRoot, 'ops-agent', 'audit.jsonl');
let nowValue = Date.parse('2026-09-13T18:00:00+08:00');
let terminated = false;
let identityValid = true;
const queries = [];

const dashboardSource = await readFile(
  new URL('../ops/ro-stack/dashboard.mjs', import.meta.url),
  'utf8',
);
assert.match(dashboardSource, /CREATE TABLE IF NOT EXISTS web_account_activity/);
assert.match(dashboardSource, /last_web_login_at=VALUES\(last_web_login_at\)/);

const character = {
  accountId: 2000001,
  characterId: 1500001,
  characterName: '安全測試角色',
  owner: 'OPENKORE',
  ownershipState: 'OPENKORE',
  provider: 'openkore',
  lifecycle: 'active',
  revision: 7,
  actionAllowed: true,
  capabilities: {
    readStatus: true,
    start: false,
    stop: true,
    restart: false,
    claim: false,
    release: false,
  },
};

try {
  await mkdir(join(statePath, '..'), { recursive: true });
  await writeFile(
    statePath,
    JSON.stringify({ pid: 4242, startedAt: nowValue - 60_000 }),
    'utf8',
  );
  const config = {
    runtimeRoot,
    timeoutMs: 50,
    port: 0,
  };
  const control = createCharacterControl(config, {
    collectCharacters: async () => ({ characters: [character], warnings: [] }),
    queryMariaDb: async (_config, sql) => {
      queries.push(sql);
      return '';
    },
    probeProcess: async () =>
      terminated
        ? { state: 'missing', pid: 4242 }
        : {
            state: 'running',
            pid: 4242,
            name: 'start.exe',
            pathMatched: identityValid,
            startedAt: new Date(nowValue - 60_000).toISOString(),
          },
    terminateProcess: (pid) => {
      assert.equal(pid, 4242);
      terminated = true;
    },
    now: () => nowValue,
    sleep: async (milliseconds) => {
      nowValue += milliseconds;
    },
    writeAudit: createFileAuditWriter(auditPath),
  });
  const { record } = createCredentialRecord({
    username: 'admin',
    password: 'Control-Test-2026!',
    now: () => nowValue,
  });
  const auth = createAuthService(record, { now: () => nowValue });
  const server = createOpsAgentServer(config, { auth, control });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const unauthenticated = await fetch(
      `${base}/api/v1/characters/2000001/stop`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      },
    );
    assert.equal(unauthenticated.status, 401);

    const login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'Control-Test-2026!',
      }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const request = (body, extraHeaders = {}) =>
      fetch(`${base}/api/v1/characters/2000001/stop`, {
        method: 'POST',
        headers: {
          Cookie: cookie,
          'Content-Type': 'application/json',
          ...extraHeaders,
        },
        body: JSON.stringify(body),
      });
    const validBody = {
      characterId: 1500001,
      expectedRevision: 7,
      confirmation: '安全測試角色',
    };

    const crossSite = await request(validBody, {
      'Sec-Fetch-Site': 'cross-site',
    });
    assert.equal(crossSite.status, 403);
    assert.equal(terminated, false);

    const wrongName = await request({
      ...validBody,
      confirmation: '其他角色',
    });
    assert.equal(wrongName.status, 409);
    assert.equal((await wrongName.json()).error, 'CONFIRMATION_MISMATCH');
    assert.equal(terminated, false);

    const stale = await request({ ...validBody, expectedRevision: 6 });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error, 'STALE_REVISION');
    assert.equal(terminated, false);

    identityValid = false;
    const wrongProcess = await request(validBody);
    assert.equal(wrongProcess.status, 409);
    assert.equal((await wrongProcess.json()).error, 'PROCESS_IDENTITY_MISMATCH');
    assert.equal(terminated, false);
    identityValid = true;

    const stopped = await request(validBody);
    assert.equal(stopped.status, 200);
    assert.equal((await stopped.json()).action.result, 'confirmed');
    assert.equal(terminated, true);
    assert.equal(queries.length, 1);
    assert.match(queries[0], /desired_running,updated_at/);
    assert.match(queries[0], /VALUES \(2000001,0,/);
    await assert.rejects(readFile(statePath, 'utf8'), { code: 'ENOENT' });

    const replay = await request(validBody);
    assert.equal(replay.status, 409);
    assert.equal((await replay.json()).error, 'PROCESS_NOT_RUNNING');

    const unsupported = await fetch(`${base}/api/v1/services`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(unsupported.status, 405);
    assert.equal((await unsupported.json()).error, 'READ_ONLY');

    const health = await fetch(`${base}/health`).then((response) => response.json());
    assert.equal(health.mode, 'limited-control');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const audits = (await readFile(auditPath, 'utf8'))
    .trim()
    .split('\n')
    .map(JSON.parse);
  assert.deepEqual(
    audits.map((entry) => entry.result),
    ['rejected', 'rejected', 'rejected', 'accepted', 'confirmed', 'rejected'],
  );
  assert.equal(audits.every((entry) => entry.action === 'stop-character'), true);
  console.log('OPS_AGENT_CHARACTER_CONTROL_PASS');
} finally {
  await rm(root, { recursive: true, force: true });
}
