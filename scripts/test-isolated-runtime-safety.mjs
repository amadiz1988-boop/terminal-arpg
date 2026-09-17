import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  ISOLATED_TEST_MODE,
  ISOLATED_WORKER_START_REJECTED,
  automationRecoveryCandidates,
  isApprovedIsolatedDatabaseName,
  isolatedWorkerStartRejection,
  parseIdentityAllowlist,
} from '../ops/ro-stack/isolated-runtime.mjs';

const root = process.cwd();
const dashboardSource = await readFile(
  join(root, 'ops', 'ro-stack', 'dashboard.mjs'),
  'utf8',
);
const instanceScript = await readFile(
  join(root, 'ops', 'ro-stack', 'openkore-instance.ps1'),
  'utf8',
);

const tests = [];
async function test(name, callback) {
  try {
    await callback();
    tests.push({ name, status: 'PASS' });
  } catch (error) {
    tests.push({ name, status: 'FAIL', error: error.stack ?? String(error) });
  }
}

const PRODUCTION_INSTANCE_ROOT =
  'C:\\project\\terminal-arpg\\.local\\ro-stack\\instances';
const ISOLATED_INSTANCE_ROOT = 'C:\\tmp\\web-e2e-isolated\\instances';
const clonedIntent = Array.from({ length: 11 }, (_, index) => ({
  accountId: 2000001 + index,
  characterId: 1500001 + index,
}));
const launchContext = (overrides = {}) => ({
  runtimeMode: ISOLATED_TEST_MODE,
  databaseName: 'test_web_e2e_clone',
  instanceRoot: ISOLATED_INSTANCE_ROOT,
  defaultInstanceRoot: PRODUCTION_INSTANCE_ROOT,
  accountId: 2000001,
  characterId: 1500001,
  accountAllowlist: new Set(),
  characterAllowlist: new Set(),
  ...overrides,
});

await test('A: cloned desired_running=1 + copied state.json + isolated mode -> 0 launches', () => {
  assert.equal(automationRecoveryCandidates(clonedIntent, { runtimeMode: ISOLATED_TEST_MODE }).length, 0);
  for (const account of clonedIntent) {
    const rejection = isolatedWorkerStartRejection(
      launchContext({ accountId: account.accountId, characterId: account.characterId }),
    );
    assert.equal(rejection?.code, ISOLATED_WORKER_START_REJECTED);
  }
});

await test('B: one-fixture allowlist authorizes only that fixture', () => {
  const accountAllowlist = new Set([2000001]);
  const authorized = clonedIntent.filter(
    (account) =>
      isolatedWorkerStartRejection(
        launchContext({
          accountId: account.accountId,
          characterId: account.characterId,
          accountAllowlist,
        }),
      ) === null,
  );
  assert.equal(authorized.length, 1);
  assert.equal(authorized[0].accountId, 2000001);
});

await test('C: non-allowlisted start attempt is rejected', () => {
  const rejection = isolatedWorkerStartRejection(
    launchContext({ accountId: 2000099, characterId: 1500099, accountAllowlist: new Set([2000001]) }),
  );
  assert.equal(rejection?.code, ISOLATED_WORKER_START_REJECTED);
  assert.match(rejection.reason, /allowlist/);
});

await test('D: production/default behavior unchanged', () => {
  assert.equal(automationRecoveryCandidates(clonedIntent, { runtimeMode: '' }).length, 11);
  assert.equal(automationRecoveryCandidates(clonedIntent, {}).length, 11);
  assert.equal(
    isolatedWorkerStartRejection(
      launchContext({
        runtimeMode: '',
        databaseName: 'ragnarok',
        instanceRoot: PRODUCTION_INSTANCE_ROOT,
        accountAllowlist: new Set(),
        characterAllowlist: new Set(),
      }),
    ),
    null,
  );
});

await test('E: copied state.json / production instance root stays unsafe', () => {
  const rejection = isolatedWorkerStartRejection(
    launchContext({ instanceRoot: PRODUCTION_INSTANCE_ROOT, accountAllowlist: new Set([2000001]) }),
  );
  assert.equal(rejection?.code, ISOLATED_WORKER_START_REJECTED);
  assert.match(rejection.reason, /production runtime instances/);
});

await test('safety net: approved test DB without isolated mode still rejects launch', () => {
  const rejection = isolatedWorkerStartRejection(
    launchContext({
      runtimeMode: '',
      databaseName: 'test_web_e2e_clone',
      instanceRoot: PRODUCTION_INSTANCE_ROOT,
      accountAllowlist: new Set([2000001]),
    }),
  );
  assert.equal(rejection?.code, ISOLATED_WORKER_START_REJECTED);
  assert.match(rejection.reason, /RO_RUNTIME_MODE/);
  assert.equal(
    isolatedWorkerStartRejection(
      launchContext({
        runtimeMode: '',
        databaseName: 'ragnarok',
        instanceRoot: PRODUCTION_INSTANCE_ROOT,
        accountAllowlist: new Set(),
        characterAllowlist: new Set(),
      }),
    ),
    null,
  );
});

await test('F: DB target ragnarok is rejected', () => {
  assert.equal(isApprovedIsolatedDatabaseName('ragnarok'), false);
  const rejection = isolatedWorkerStartRejection(
    launchContext({ databaseName: 'ragnarok', accountAllowlist: new Set([2000001]) }),
  );
  assert.equal(rejection?.code, ISOLATED_WORKER_START_REJECTED);
  assert.match(rejection.reason, /database/);
});

await test('allowlist parsing never widens to a wildcard', () => {
  const parsed = parseIdentityAllowlist('2000001, *, 0, -3, abc');
  assert.deepEqual([...parsed], [2000001]);
});

await test('dashboard wiring: RUNTIME_MODE gate, recovery barrier, launch barrier', () => {
  assert.match(dashboardSource, /normalizeRuntimeMode\(process\.env\.RO_RUNTIME_MODE\)/);
  assert.match(dashboardSource, /RO_RUNTIME_MODE=isolated-test: automation recovery disabled/);
  assert.match(dashboardSource, /automationRecoveryCandidates\(\s*await desiredAutomationAccounts\(\)/);
  assert.match(dashboardSource, /async function startWorkerOnce\(account, id\) \{\s*authorizeWorkerLaunch\(account\);/);
  assert.match(dashboardSource, /isolatedWorkerLaunchRejection\(account\)/);
  assert.match(dashboardSource, /resolve\(process\.env\.RO_INSTANCE_ROOT\)/);
});

await test('openkore instance script honors RO_INSTANCE_ROOT', () => {
  assert.match(instanceScript, /\$env:RO_INSTANCE_ROOT/);
});

const failed = tests.filter((entry) => entry.status === 'FAIL');
console.log(
  JSON.stringify(
    {
      result: failed.length
        ? 'ISOLATED_RUNTIME_SAFETY_TEST_FAIL'
        : 'ISOLATED_RUNTIME_SAFETY_TEST_PASS',
      total: tests.length,
      failed: failed.length,
      tests,
    },
    null,
    2,
  ),
);
if (failed.length) process.exitCode = 1;
