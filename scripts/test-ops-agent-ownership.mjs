import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createFileAuditWriter } from '../ops/ro-stack/ops-agent/actions.mjs';
import {
  createAuthService,
  createCredentialRecord,
} from '../ops/ro-stack/ops-agent/auth.mjs';
import { createOwnershipControl } from '../ops/ro-stack/ops-agent/ownership.mjs';
import { createOpsAgentServer } from '../ops/ro-stack/ops-agent/server.mjs';

const root = await mkdtemp(join(tmpdir(), 'ops-agent-ownership-'));
const runtimeRoot = join(root, '.local', 'ro-stack');
const auditPath = join(runtimeRoot, 'ops-agent', 'audit.jsonl');
let nowValue = Date.parse('2026-09-17T23:30:00+08:00');
let stored = null;
let commandStatus = 'QUEUED';

function expectedHash(action, characterId, revision, payload) {
  return createHash('sha256')
    .update(`${action}\0${characterId}\0${revision}\0${payload}`)
    .digest('hex');
}

function row() {
  return stored
    ? [
        stored.id,
        String(stored.cid),
        stored.action,
        String(stored.rev),
        commandStatus,
        '',
        '',
        '',
        '',
        stored.hash,
      ].join('\t')
    : '';
}

const queryMariaDb = async (_config, sql) => {
  if (/FROM `char`/.test(sql)) return '2000099';
  if (/FROM persistent_agent_state/.test(sql)) return '2000099';
  if (/FROM persistent_agent_command/.test(sql)) return row();
  throw new Error(`unexpected query: ${sql}`);
};

const executeMariaDb = async (_config, sql) => {
  if (!/INSERT IGNORE INTO persistent_agent_command/.test(sql)) {
    throw new Error(`unexpected execute: ${sql}`);
  }
  assert.match(sql, /'QUEUED'/);
  assert.match(sql, /CURRENT_TIMESTAMP\(3\)/);
  const values = sql.match(/VALUES \('([^']+)',(\d+),'([a-z_]+)','(.+)','([0-9a-f]{64})',(\d+),/);
  assert.ok(values, 'insert must carry the durable command shape');
  stored = {
    id: values[1],
    cid: Number(values[2]),
    action: values[3],
    hash: values[5],
    rev: Number(values[6]),
    payload: values[4].replace(/\\'/g, "'").replace(/\\\\/g, '\\'),
  };
  return '';
};

function makeControl() {
  return createOwnershipControl(
    { runtimeRoot, mariaDbPort: 3307, databaseUser: 'test', mainDatabase: 'ragnarok', timeoutMs: 50 },
    {
      queryMariaDb,
      executeMariaDb,
      now: () => nowValue,
      randomId: (() => {
        let counter = 0;
        return () => `${String(++counter).padStart(8, '0')}-1111-4111-8111-111111111111`;
      })(),
      sleep: async (milliseconds) => {
        nowValue += milliseconds;
      },
      writeAudit: createFileAuditWriter(auditPath),
    },
  );
}

try {
  const control = makeControl();

  // Closed allowlist: anything outside the ownership recovery actions is refused.
  await assert.rejects(
    control.issueCommand(
      { action: 'start_quest', accountId: 2000099, characterId: 150067, expectedRevision: 6 },
      'admin',
    ),
    { code: 'ACTION_NOT_ALLOWED' },
  );

  // No arbitrary impersonation: AID must own the CID.
  await assert.rejects(
    control.issueCommand(
      { action: 'release_agent', accountId: 2000035, characterId: 150067, expectedRevision: 6 },
      'admin',
    ),
    { code: 'ACCOUNT_CHARACTER_MISMATCH' },
  );

  // release_agent: empty payload, exact durable hash, accepted audit.
  stored = null;
  commandStatus = 'QUEUED';
  const release = await control.issueCommand(
    { action: 'release_agent', accountId: 2000099, characterId: 150067, expectedRevision: 6 },
    'admin',
  );
  assert.equal(stored.action, 'release_agent');
  assert.equal(stored.payload, '{}');
  assert.equal(stored.rev, 6);
  assert.equal(stored.hash, expectedHash('release_agent', 150067, 6, '{}'));
  assert.equal(release.command.commandStatus, 'QUEUED');
  commandStatus = 'CONFIRMED';
  const released = await control.confirmCommand(release, 2000);
  assert.equal(released.commandStatus, 'CONFIRMED');

  // start_farm byte-identical to the accepted production command (rev 4).
  stored = null;
  commandStatus = 'QUEUED';
  const farm = await control.issueCommand(
    {
      action: 'start_farm',
      accountId: 2000099,
      characterId: 150067,
      expectedRevision: 4,
      targetMap: 'pay_dun00',
      mobId: 1076,
      lootEnabled: true,
      survivalEnabled: true,
      deathRecoveryEnabled: true,
    },
    'admin',
  );
  assert.equal(
    stored.payload,
    '{"targetMap":"pay_dun00","mobId":1076,"lootEnabled":true,"skillEnabled":false,"skillId":0,"survivalEnabled":true,"deathRecoveryEnabled":true}',
  );
  assert.equal(
    stored.hash,
    'a5ad0a17142e0eda5def8e26263332ee064c476444e51c5c8eaa8d364db78d17',
  );
  commandStatus = 'REJECTED';
  const rejectedFarm = await control.confirmCommand(farm, 2000);
  assert.equal(rejectedFarm.commandStatus, 'REJECTED');

  // claim_agent accepted production hash (rev 0).
  stored = null;
  commandStatus = 'QUEUED';
  await control.issueCommand(
    { action: 'claim_agent', accountId: 2000099, characterId: 150067, expectedRevision: 0 },
    'admin',
  );
  assert.equal(
    stored.hash,
    '1ba5a6fa72076d629110cea769a812f73def5033857620562685e87886b56078',
  );

  const audits = (await readFile(auditPath, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(audits.length, 5);
  assert.deepEqual(audits.map((entry) => entry.action), [
    'release-agent',
    'release-agent',
    'start-farm',
    'start-farm',
    'claim-agent',
  ]);
  assert.deepEqual(audits.map((entry) => entry.result), [
    'accepted',
    'confirmed',
    'accepted',
    'rejected',
    'accepted',
  ]);

  // Authenticated loopback API surface.
  const { record } = createCredentialRecord({
    username: 'admin',
    password: 'Ownership-Test-2026!',
    now: () => nowValue,
  });
  const auth = createAuthService(record, { now: () => nowValue });
  commandStatus = 'QUEUED';
  stored = null;
  const server = createOpsAgentServer(
    { runtimeRoot, mariaDbPort: 3307, databaseUser: 'test', mainDatabase: 'ragnarok', timeoutMs: 50 },
    { auth, ownershipControl: control },
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const unauthenticated = await fetch(`${base}/api/v1/ownership/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(unauthenticated.status, 401);

    const login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Ownership-Test-2026!' }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const authorized = await fetch(`${base}/api/v1/ownership/commands`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'release_agent',
        accountId: 2000099,
        characterId: 150067,
        expectedRevision: 6,
      }),
    });
    assert.equal(authorized.status, 200);
    const body = await authorized.json();
    assert.equal(body.ok, true);
    assert.equal(body.command.action, 'release_agent');

    const crossSite = await fetch(`${base}/api/v1/ownership/commands`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: '{}',
    });
    assert.equal(crossSite.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('OPS_AGENT_OWNERSHIP_PASS');
} finally {
  await rm(root, { recursive: true, force: true });
}
