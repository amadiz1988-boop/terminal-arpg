import { describe, expect, it } from 'vitest';
import {
  ISOLATED_TEST_MODE,
  ISOLATED_WORKER_START_REJECTED,
  automationRecoveryCandidates,
  isApprovedIsolatedDatabaseName,
  isIdentityAuthorized,
  isIsolatedTestMode,
  isolatedWorkerStartRejection,
  normalizeRuntimeMode,
  parseIdentityAllowlist,
} from '../../ops/ro-stack/isolated-runtime.mjs';

const PRODUCTION_INSTANCE_ROOT =
  'C:\\project\\terminal-arpg\\.local\\ro-stack\\instances';
const ISOLATED_INSTANCE_ROOT =
  'C:\\project\\terminal-arpg\\.local\\isolated\\web-e2e\\instances';
const clonedIntent = Array.from({ length: 11 }, (_, index) => ({
  accountId: 2000001 + index,
  characterId: 1500001 + index,
}));
const isolated = { runtimeMode: ISOLATED_TEST_MODE };
const production = { runtimeMode: '' };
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

describe('isolated runtime mode', () => {
  it('defaults to production and only accepts the explicit isolated-test token', () => {
    expect(normalizeRuntimeMode(undefined)).toBe('production');
    expect(normalizeRuntimeMode('')).toBe('production');
    expect(normalizeRuntimeMode('production')).toBe('production');
    expect(normalizeRuntimeMode('isolated-test')).toBe(ISOLATED_TEST_MODE);
    expect(isIsolatedTestMode('  ISOLATED-TEST  ')).toBe(true);
    expect(isIsolatedTestMode('isolated')).toBe(false);
  });

  it('treats malformed allowlist entries as absent, never as a wildcard', () => {
    const parsed = parseIdentityAllowlist('2000001, *, 0, -3, abc, 2000002');
    expect([...parsed].sort((a, b) => a - b)).toEqual([2000001, 2000002]);
    expect(parseIdentityAllowlist('').size).toBe(0);
    expect(parseIdentityAllowlist(undefined).size).toBe(0);
  });

  it('approves test_* databases and rejects the production database', () => {
    expect(isApprovedIsolatedDatabaseName('test_persistent_life')).toBe(true);
    expect(isApprovedIsolatedDatabaseName('TEST_web_e2e')).toBe(true);
    expect(isApprovedIsolatedDatabaseName('ragnarok')).toBe(false);
    expect(isApprovedIsolatedDatabaseName('rathena')).toBe(false);
    expect(isApprovedIsolatedDatabaseName('')).toBe(false);
  });

  it('authorizes identities by account OR character allowlist only', () => {
    expect(
      isIdentityAuthorized({
        accountId: 2000001,
        characterId: 1500001,
        accountAllowlist: new Set([2000001]),
        characterAllowlist: new Set(),
      }),
    ).toBe(true);
    expect(
      isIdentityAuthorized({
        accountId: 2000001,
        characterId: 1500001,
        accountAllowlist: new Set(),
        characterAllowlist: new Set([1500001]),
      }),
    ).toBe(true);
    expect(
      isIdentityAuthorized({
        accountId: 2000001,
        characterId: 1500001,
        accountAllowlist: new Set(),
        characterAllowlist: new Set(),
      }),
    ).toBe(false);
  });
});

describe('Phase 8 — isolated runtime safety acceptance', () => {
  it('A: cloned desired_running=1 plus copied state.json in isolated mode launches 0 workers', () => {
    expect(automationRecoveryCandidates(clonedIntent, isolated)).toHaveLength(0);
    for (const account of clonedIntent) {
      const rejection = isolatedWorkerStartRejection(
        launchContext({
          accountId: account.accountId,
          characterId: account.characterId,
        }),
      );
      expect(rejection?.code).toBe(ISOLATED_WORKER_START_REJECTED);
    }
  });

  it('B: an isolated allowlist with one fixture authorizes exactly that fixture', () => {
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
    expect(authorized).toHaveLength(1);
    expect(authorized[0].accountId).toBe(2000001);
  });

  it('C: a non-allowlisted start attempt is rejected with ISOLATED_WORKER_START_REJECTED', () => {
    const rejection = isolatedWorkerStartRejection(
      launchContext({
        accountId: 2000099,
        characterId: 1500099,
        accountAllowlist: new Set([2000001]),
      }),
    );
    expect(rejection?.code).toBe(ISOLATED_WORKER_START_REJECTED);
    expect(rejection?.reason).toMatch(/allowlist/);
  });

  it('D: production/default behavior is unchanged', () => {
    expect(automationRecoveryCandidates(clonedIntent, production)).toHaveLength(
      11,
    );
    expect(automationRecoveryCandidates(clonedIntent, {})).toHaveLength(11);
    expect(
      isolatedWorkerStartRejection(
        launchContext({
          runtimeMode: '',
          databaseName: 'ragnarok',
          instanceRoot: PRODUCTION_INSTANCE_ROOT,
          accountAllowlist: new Set(),
          characterAllowlist: new Set(),
        }),
      ),
    ).toBeNull();
  });

  it('E: accidentally copied state.json / production instance root cannot authorize a launch', () => {
    const rejection = isolatedWorkerStartRejection(
      launchContext({
        instanceRoot: PRODUCTION_INSTANCE_ROOT,
        accountAllowlist: new Set([2000001]),
      }),
    );
    expect(rejection?.code).toBe(ISOLATED_WORKER_START_REJECTED);
    expect(rejection?.reason).toMatch(/production runtime instances/);
    // Windows path casing and separators must not defeat the barrier.
    const casedRejection = isolatedWorkerStartRejection(
      launchContext({
        instanceRoot:
          'c:/project/terminal-arpg/.local/ro-stack/instances/',
        accountAllowlist: new Set([2000001]),
      }),
    );
    expect(casedRejection?.code).toBe(ISOLATED_WORKER_START_REJECTED);
    // A missing isolated instance root is also rejected, never defaulted.
    const missingRoot = isolatedWorkerStartRejection(
      launchContext({ instanceRoot: '', accountAllowlist: new Set([2000001]) }),
    );
    expect(missingRoot?.code).toBe(ISOLATED_WORKER_START_REJECTED);
    expect(missingRoot?.reason).toMatch(/RO_INSTANCE_ROOT/);
  });

  it('safety net: an approved test database without isolated mode still cannot launch a worker', () => {
    const rejection = isolatedWorkerStartRejection(
      launchContext({
        runtimeMode: '',
        databaseName: 'test_web_e2e_clone',
        instanceRoot: PRODUCTION_INSTANCE_ROOT,
        accountAllowlist: new Set([2000001]),
      }),
    );
    expect(rejection?.code).toBe(ISOLATED_WORKER_START_REJECTED);
    expect(rejection?.reason).toMatch(/RO_RUNTIME_MODE/);
    // The production database is never an approved isolated test database.
    expect(
      isolatedWorkerStartRejection(
        launchContext({
          runtimeMode: '',
          databaseName: 'ragnarok',
          instanceRoot: PRODUCTION_INSTANCE_ROOT,
          accountAllowlist: new Set(),
          characterAllowlist: new Set(),
        }),
      ),
    ).toBeNull();
  });

  it('F: database target ragnarok is rejected before any test write or worker launch', () => {
    const rejection = isolatedWorkerStartRejection(
      launchContext({
        databaseName: 'ragnarok',
        accountAllowlist: new Set([2000001]),
      }),
    );
    expect(rejection?.code).toBe(ISOLATED_WORKER_START_REJECTED);
    expect(rejection?.reason).toMatch(/database/);
  });
});
