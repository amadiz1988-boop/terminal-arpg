#!/usr/bin/env node

import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = resolve(scriptDirectory, '..');
export const defaultManifestPath = resolve(
  repositoryRoot,
  'ops/ro-stack/persistent-agent/persistent-agent-source-manifest.json',
);
export const defaultProvenancePath = resolve(
  repositoryRoot,
  'ops/ro-stack/persistent-agent/persistent-agent-artifact-provenance.json',
);
export const defaultReservationPath = resolve(
  repositoryRoot,
  '.local/persistent-agent-test-reservations.json',
);

export const resultClassifications = Object.freeze([
  'PRECONDITION_FAIL',
  'RUNTIME_FAIL',
  'ASSERTION_FAIL',
  'INFRA_FAIL',
  'PASS',
]);

const entityAuthority = 'mapit_getallusers_pc_db';

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex').toUpperCase();
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function fail(message, code = 'INFRA_FAIL') {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function parseArgs(argv) {
  const values = { command: argv[2] ?? 'validate' };
  for (let index = 3; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) fail(`Unexpected argument: ${token}`);
    const key = token.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) values[key] = true;
    else {
      values[key] = next;
      index += 1;
    }
  }
  return values;
}

function parseBinding(value) {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function resolveBindings(value, bindings = {}, environment = process.env) {
  if (typeof value === 'string') {
    const exact = value.match(/^\$\{([A-Z][A-Z0-9_]*)\}$/);
    if (exact) {
      const key = exact[1];
      const resolved = Object.hasOwn(bindings, key) ? bindings[key] : environment[key];
      if (resolved === undefined) fail(`Missing scenario binding: ${key}`, 'PRECONDITION_FAIL');
      return typeof resolved === 'string' ? parseBinding(resolved) : resolved;
    }
    return value.replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, (_, key) => {
      const resolved = Object.hasOwn(bindings, key) ? bindings[key] : environment[key];
      if (resolved === undefined) fail(`Missing scenario binding: ${key}`, 'PRECONDITION_FAIL');
      return String(resolved);
    });
  }
  if (Array.isArray(value)) return value.map((entry) => resolveBindings(entry, bindings, environment));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, resolveBindings(entry, bindings, environment)]),
    );
  }
  return value;
}

function isInteger(value) {
  return Number.isSafeInteger(value);
}

function requireObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    fail(`${label} must be an object`, 'PRECONDITION_FAIL');
}

function requireArray(value, label) {
  if (!Array.isArray(value)) fail(`${label} must be an array`, 'PRECONDITION_FAIL');
}

export function validateScenarioContract(scenario) {
  requireObject(scenario, 'scenario');
  if (scenario.schemaVersion !== 1) fail('Unsupported scenario schemaVersion', 'PRECONDITION_FAIL');
  if (!/^[a-z0-9][a-z0-9-]+$/.test(scenario.scenarioId ?? ''))
    fail('scenarioId must be a stable kebab-case identifier', 'PRECONDITION_FAIL');
  for (const [field, value] of [
    ['characterId', scenario.characterId],
    ['accountId', scenario.accountId],
  ]) {
    if (!isInteger(value) || value <= 0) fail(`${field} must resolve to a positive integer`, 'PRECONDITION_FAIL');
  }
  if (typeof scenario.freshCharacter !== 'boolean')
    fail('freshCharacter must be boolean', 'PRECONDITION_FAIL');
  requireObject(scenario.expectedLevel, 'expectedLevel');
  requireObject(scenario.expectedJob, 'expectedJob');
  requireObject(scenario.expectedZeny, 'expectedZeny');
  for (const [label, range] of [
    ['expectedLevel', scenario.expectedLevel],
    ['expectedZeny', scenario.expectedZeny],
  ]) {
    if (!['exact', 'minimum', 'maximum'].some((field) => Object.hasOwn(range, field)))
      fail(`${label} must define exact, minimum, or maximum`, 'PRECONDITION_FAIL');
    for (const [field, value] of Object.entries(range)) {
      if (!['exact', 'minimum', 'maximum'].includes(field) || !isInteger(value))
        fail(`${label}.${field} must be an integer`, 'PRECONDITION_FAIL');
    }
  }
  if (!Array.isArray(scenario.expectedJob.allowed) || scenario.expectedJob.allowed.length === 0)
    fail('expectedJob.allowed must contain at least one job id', 'PRECONDITION_FAIL');
  if (!scenario.expectedJob.allowed.every(isInteger))
    fail('expectedJob.allowed must contain integers', 'PRECONDITION_FAIL');
  if (typeof scenario.expectedMap !== 'string' || !scenario.expectedMap)
    fail('expectedMap must resolve to a non-empty string', 'PRECONDITION_FAIL');
  if (!['OPENKORE', 'SERVER_AGENT', 'CLIENT'].includes(scenario.expectedOwnership))
    fail('expectedOwnership is invalid', 'PRECONDITION_FAIL');
  if (typeof scenario.expectedMode !== 'string' || !scenario.expectedMode)
    fail('expectedMode must be a non-empty string', 'PRECONDITION_FAIL');
  for (const field of ['questState', 'charVars', 'inventory', 'cooldowns', 'rewardBaseline'])
    requireArray(scenario[field], field);
  for (const entry of [...scenario.inventory, ...scenario.rewardBaseline]) {
    if (!isInteger(entry.itemId) || entry.itemId <= 0)
      fail('Inventory itemId must be a positive integer', 'PRECONDITION_FAIL');
    if (!['exact', 'minimum', 'maximum'].some((field) => Object.hasOwn(entry, field)))
      fail(`Item ${entry.itemId} must define an expected count`, 'PRECONDITION_FAIL');
  }
  for (const entry of scenario.questState) {
    if (!isInteger(entry.questId) || entry.questId <= 0 || typeof entry.expectedState !== 'string')
      fail('questState contains an invalid entry', 'PRECONDITION_FAIL');
  }
  for (const entry of scenario.cooldowns) {
    if (!['item', 'skill'].includes(entry.kind) || !isInteger(entry.id) || entry.id <= 0)
      fail('cooldowns contains an invalid entry', 'PRECONDITION_FAIL');
    if (Boolean(entry.expectedClear) === Boolean(entry.expectedActive))
      fail('Cooldown must declare exactly one of expectedClear or expectedActive', 'PRECONDITION_FAIL');
  }
  requireObject(scenario.agentState, 'agentState');
  requireObject(scenario.entityState, 'entityState');
  if (!isInteger(scenario.entityState.expectedEntityCount) || scenario.entityState.expectedEntityCount < 0)
    fail('entityState.expectedEntityCount must be a non-negative integer', 'PRECONDITION_FAIL');
  if (scenario.entityState.authority !== entityAuthority)
    fail(`entityState.authority must be ${entityAuthority}`, 'PRECONDITION_FAIL');
  return scenario;
}

function issue(code, expected, actual, source) {
  return { code, expected, actual, source };
}

function rangeMatches(actual, expectation) {
  if (Object.hasOwn(expectation, 'exact') && actual !== expectation.exact) return false;
  if (Object.hasOwn(expectation, 'minimum') && actual < expectation.minimum) return false;
  if (Object.hasOwn(expectation, 'maximum') && actual > expectation.maximum) return false;
  return true;
}

function findById(entries, key, id) {
  return entries.find((entry) => Number(entry[key]) === Number(id));
}

export function validatePreconditions(scenario, snapshot) {
  validateScenarioContract(scenario);
  requireObject(snapshot, 'snapshot');
  const failures = [];
  const character = snapshot.character ?? {};
  const agent = snapshot.agentState ?? {};
  const entity = snapshot.entityState ?? {};

  if (Number(snapshot.characterId) !== scenario.characterId)
    failures.push(issue('CHARACTER_ID_MISMATCH', scenario.characterId, snapshot.characterId, 'native_character'));
  if (Number(snapshot.accountId) !== scenario.accountId)
    failures.push(issue('ACCOUNT_ID_MISMATCH', scenario.accountId, snapshot.accountId, 'native_character'));
  if (!rangeMatches(Number(character.level), scenario.expectedLevel))
    failures.push(issue('LEVEL_MISMATCH', scenario.expectedLevel, character.level, 'char'));
  if (!scenario.expectedJob.allowed.includes(Number(character.job)))
    failures.push(issue('JOB_MISMATCH', scenario.expectedJob.allowed, character.job, 'char'));
  if (character.map !== scenario.expectedMap)
    failures.push(issue('MAP_MISMATCH', scenario.expectedMap, character.map, 'map_session_data'));
  if (!rangeMatches(Number(character.zeny), scenario.expectedZeny))
    failures.push(issue('ZENY_TOO_LOW', scenario.expectedZeny, character.zeny, 'char'));
  if (agent.ownership !== scenario.expectedOwnership)
    failures.push(issue('OWNERSHIP_MISMATCH', scenario.expectedOwnership, agent.ownership, 'persistent_agent_state'));
  if (agent.mode !== scenario.expectedMode)
    failures.push(issue('MODE_MISMATCH', scenario.expectedMode, agent.mode, 'persistent_agent_state'));

  for (const expected of scenario.questState) {
    const row = findById(snapshot.questState ?? [], 'questId', expected.questId);
    const actual = row?.state ?? 'ABSENT';
    if (actual !== expected.expectedState)
      failures.push(issue('QUEST_STATE_MISMATCH', expected, row ?? { state: 'ABSENT' }, 'rathena_quest'));
  }
  for (const expected of scenario.charVars) {
    const row = (snapshot.charVars ?? []).find((entry) => entry.name === expected.name);
    const actual = row?.value ?? null;
    if (actual !== expected.expectedValue)
      failures.push(issue('CHAR_VAR_MISMATCH', expected, row ?? null, 'char_reg_num'));
  }
  for (const expected of scenario.inventory) {
    const row = findById(snapshot.inventory ?? [], 'itemId', expected.itemId);
    const actual = Number(row?.count ?? 0);
    if (!rangeMatches(actual, expected))
      failures.push(issue('ITEM_MISSING', expected, { count: actual }, 'rathena_inventory'));
  }
  for (const expected of scenario.cooldowns) {
    const row = (snapshot.cooldowns ?? []).find(
      (entry) => entry.kind === expected.kind && Number(entry.id) === Number(expected.id),
    );
    const remainingMs = Number(row?.remainingMs ?? Number.NaN);
    if (!row || typeof row.authority !== 'string' || !row.authority)
      failures.push(issue('COOLDOWN_AUTHORITY_MISSING', expected, row ?? null, 'native_cooldown'));
    else if (expected.expectedClear && remainingMs > Number(expected.allowedRemainingMs ?? 0))
      failures.push(issue('ITEM_COOLDOWN_ACTIVE', expected, row, row.authority));
    else if (expected.expectedActive && remainingMs < Number(expected.expectedRemainingMs?.minimum ?? 1))
      failures.push(issue('ITEM_COOLDOWN_NOT_ACTIVE', expected, row, row.authority));
  }
  for (const expected of scenario.rewardBaseline) {
    const row = findById(snapshot.inventory ?? [], 'itemId', expected.itemId);
    const actual = Number(row?.count ?? 0);
    if (!rangeMatches(actual, expected))
      failures.push(issue('REWARD_BASELINE_MISMATCH', expected, { count: actual }, 'rathena_inventory'));
  }

  if (Boolean(agent.activeTask) !== scenario.agentState.activeTaskExpected)
    failures.push(issue('ACTIVE_TASK_PRESENT', scenario.agentState.activeTaskExpected, agent.activeTask, 'persistent_agent_state'));
  const expectedSequence = scenario.agentState.sequenceExpected ?? null;
  if ((agent.sequenceId ?? null) !== expectedSequence)
    failures.push(issue('STALE_SEQUENCE_PRESENT', expectedSequence, agent.sequenceId ?? null, 'persistent_agent_state'));
  if (agent.runtimeState !== scenario.agentState.runtimeState)
    failures.push(issue('RUNTIME_STATE_MISMATCH', scenario.agentState.runtimeState, agent.runtimeState, 'persistent_agent_state'));
  if (!rangeMatches(Number(agent.revision), scenario.agentState.revisionBaseline))
    failures.push(issue('REVISION_MISMATCH', scenario.agentState.revisionBaseline, agent.revision, 'persistent_agent_state'));
  if (entity.authority !== entityAuthority)
    failures.push(issue('ENTITY_AUTHORITY_INVALID', entityAuthority, entity.authority, 'entity_audit'));
  if (Number(entity.matchingEntityCount) !== scenario.entityState.expectedEntityCount)
    failures.push(
      issue(
        'ENTITY_COUNT_MISMATCH',
        scenario.entityState.expectedEntityCount,
        entity.matchingEntityCount,
        entity.authority ?? 'entity_audit',
      ),
    );

  return {
    status: failures.length === 0 ? 'PASS' : 'FAIL',
    classification: failures.length === 0 ? 'PASS' : 'PRECONDITION_FAIL',
    runtimeStatus: failures.length === 0 ? 'READY' : 'TEST_NOT_STARTED',
    runtimeExecutionStarted: false,
    failures,
  };
}

function gitHead() {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  });
  if (result.status !== 0) fail('Unable to read repository HEAD');
  return result.stdout.trim();
}

export function readStackIdentity(binaryPath) {
  const manifestBytes = readFileSync(defaultManifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const provenance = readJson(defaultProvenancePath);
  return {
    repositorySha: gitHead(),
    terminalArpgRuntimeBaseSha: manifest.terminalArpgCommit,
    rAthenaSha: manifest.rAthenaBaseCommit,
    patchSha256: manifest.canonicalPatchSha256,
    sourceManifestSha256: sha256(manifestBytes),
    binaryName: provenance.binaryName,
    binarySha256: binaryPath ? sha256(readFileSync(resolve(binaryPath))) : provenance.binarySha256,
    binaryIdentitySource: binaryPath ? 'MEASURED_RAW_BYTES' : 'ARTIFACT_PROVENANCE',
  };
}

function defaultRegistry() {
  return { schemaVersion: 1, reservations: [] };
}

function withRegistryLock(registryPath, operation) {
  const absolutePath = resolve(registryPath);
  mkdirSync(dirname(absolutePath), { recursive: true });
  const lockPath = `${absolutePath}.lock`;
  let handle;
  try {
    handle = openSync(lockPath, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST') fail('Reservation registry is locked', 'RESERVATION_REGISTRY_BUSY');
    throw error;
  }
  try {
    const registry = existsSync(absolutePath) ? readJson(absolutePath) : defaultRegistry();
    const result = operation(registry);
    if (result.write) {
      const temporaryPath = `${absolutePath}.${process.pid}.${randomUUID()}.tmp`;
      writeJson(temporaryPath, registry);
      renameSync(temporaryPath, absolutePath);
    }
    return result.value;
  } finally {
    closeSync(handle);
    rmSync(lockPath, { force: true });
  }
}

function removeExpiredReservations(registry, nowMs) {
  const before = registry.reservations.length;
  registry.reservations = registry.reservations.filter(
    (reservation) => Date.parse(reservation.expiresAt) > nowMs,
  );
  return before - registry.reservations.length;
}

export function reserveCharacter({
  registryPath = defaultReservationPath,
  scenarioId,
  characterId,
  accountId,
  ttlMs = 4 * 60 * 60 * 1000,
  now = new Date(),
}) {
  if (!isInteger(characterId) || characterId <= 0) fail('Invalid characterId', 'PRECONDITION_FAIL');
  if (!isInteger(accountId) || accountId <= 0) fail('Invalid accountId', 'PRECONDITION_FAIL');
  return withRegistryLock(registryPath, (registry) => {
    removeExpiredReservations(registry, now.getTime());
    const existing = registry.reservations.find(
      (entry) => entry.characterId === characterId || entry.accountId === accountId,
    );
    if (existing) {
      const error = new Error(`CID/AID already reserved by ${existing.scenarioId}`);
      error.code = 'CID_ALREADY_RESERVED';
      error.reservation = existing;
      throw error;
    }
    const reservation = {
      reservationId: randomUUID(),
      scenarioId,
      characterId,
      accountId,
      reservedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
    };
    registry.reservations.push(reservation);
    return { write: true, value: reservation };
  });
}

export function releaseCharacter({
  registryPath = defaultReservationPath,
  reservationId,
  characterId,
}) {
  return withRegistryLock(registryPath, (registry) => {
    const index = registry.reservations.findIndex(
      (entry) => entry.reservationId === reservationId && entry.characterId === characterId,
    );
    if (index < 0) fail('Reservation token does not match CID', 'RESERVATION_NOT_FOUND');
    const [released] = registry.reservations.splice(index, 1);
    return { write: true, value: released };
  });
}

export function cleanupStaleReservations({
  registryPath = defaultReservationPath,
  now = new Date(),
}) {
  return withRegistryLock(registryPath, (registry) => {
    const removed = removeExpiredReservations(registry, now.getTime());
    return { write: removed > 0, value: { removed } };
  });
}

export function buildPreconditionEvidence({ scenario, snapshot, result, reservation, binaryPath }) {
  return {
    schemaVersion: 1,
    evidenceType: 'PERSISTENT_AGENT_PRECONDITION',
    capturedAt: new Date().toISOString(),
    scenarioId: scenario.scenarioId,
    characterId: scenario.characterId,
    accountId: scenario.accountId,
    stackIdentity: readStackIdentity(binaryPath),
    preconditionResult: result.status,
    classification: result.classification,
    runtimeStatus: result.runtimeStatus,
    runtimeExecutionStarted: false,
    reservation: reservation
      ? {
          reservationId: reservation.reservationId,
          reservedAt: reservation.reservedAt,
          expiresAt: reservation.expiresAt,
        }
      : null,
    baseline: snapshot,
    failures: result.failures,
  };
}

export function buildCompletionEvidence({ scenario, initialEvidence, finalSnapshot, result }) {
  if (!resultClassifications.includes(result)) fail(`Invalid result classification: ${result}`);
  const initialInventory = new Map(
    (initialEvidence.baseline.inventory ?? []).map((entry) => [Number(entry.itemId), Number(entry.count)]),
  );
  const rewardDelta = scenario.rewardBaseline.map((expected) => {
    const final = findById(finalSnapshot.inventory ?? [], 'itemId', expected.itemId);
    const initial = initialInventory.get(Number(expected.itemId)) ?? 0;
    return { itemId: expected.itemId, initial, final: Number(final?.count ?? 0), delta: Number(final?.count ?? 0) - initial };
  });
  return {
    schemaVersion: 1,
    evidenceType: 'PERSISTENT_AGENT_SCENARIO_RESULT',
    capturedAt: new Date().toISOString(),
    scenarioId: scenario.scenarioId,
    characterId: scenario.characterId,
    accountId: scenario.accountId,
    stackIdentity: initialEvidence.stackIdentity,
    preconditionResult: initialEvidence.preconditionResult,
    result,
    finalRevision: finalSnapshot.agentState?.revision ?? null,
    finalOwnership: finalSnapshot.agentState?.ownership ?? null,
    finalEntityCount: finalSnapshot.entityState?.matchingEntityCount ?? null,
    rewardDelta,
  };
}

export function loadResolvedScenario(scenarioPath, bindingsPath) {
  const bindings = bindingsPath ? readJson(resolve(bindingsPath)) : {};
  return validateScenarioContract(resolveBindings(readJson(resolve(scenarioPath)), bindings));
}

export function runGate({ scenario, snapshot, registryPath, binaryPath }) {
  let reservation;
  try {
    reservation = reserveCharacter({
      registryPath,
      scenarioId: scenario.scenarioId,
      characterId: scenario.characterId,
      accountId: scenario.accountId,
    });
  } catch (error) {
    if (error.code !== 'CID_ALREADY_RESERVED') throw error;
    const result = {
      status: 'FAIL',
      classification: 'PRECONDITION_FAIL',
      runtimeStatus: 'TEST_NOT_STARTED',
      runtimeExecutionStarted: false,
      failures: [issue('CID_ALREADY_RESERVED', null, error.reservation, 'local_test_registry')],
    };
    return { result, reservation: null, evidence: buildPreconditionEvidence({ scenario, snapshot, result, binaryPath }) };
  }
  let result;
  try {
    result = validatePreconditions(scenario, snapshot);
  } catch (error) {
    releaseCharacter({ registryPath, reservationId: reservation.reservationId, characterId: scenario.characterId });
    throw error;
  }
  if (result.status !== 'PASS') {
    releaseCharacter({ registryPath, reservationId: reservation.reservationId, characterId: scenario.characterId });
    reservation = null;
  }
  return {
    result,
    reservation,
    evidence: buildPreconditionEvidence({ scenario, snapshot, result, reservation, binaryPath }),
  };
}

function requirePath(args, name) {
  if (!args[name] || typeof args[name] !== 'string') fail(`--${name} is required`);
  if (isAbsolute(args[name])) return args[name];
  return resolve(process.cwd(), args[name]);
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function main() {
  const args = parseArgs(process.argv);
  if (args.command === 'cleanup-stale') {
    print(cleanupStaleReservations({ registryPath: args.registry ?? defaultReservationPath }));
    return;
  }
  if (args.command === 'release') {
    print(
      releaseCharacter({
        registryPath: args.registry ?? defaultReservationPath,
        reservationId: args['reservation-id'],
        characterId: Number(args.cid),
      }),
    );
    return;
  }

  const scenario = loadResolvedScenario(
    requirePath(args, 'scenario'),
    args.bindings ? requirePath(args, 'bindings') : undefined,
  );
  if (args.command === 'reserve') {
    print(
      reserveCharacter({
        registryPath: args.registry ?? defaultReservationPath,
        scenarioId: scenario.scenarioId,
        characterId: scenario.characterId,
        accountId: scenario.accountId,
        ttlMs: args['ttl-ms'] ? Number(args['ttl-ms']) : undefined,
      }),
    );
    return;
  }
  const snapshot = readJson(requirePath(args, 'state'));
  if (args.command === 'validate') {
    const result = validatePreconditions(scenario, snapshot);
    const evidence = buildPreconditionEvidence({ scenario, snapshot, result, binaryPath: args.binary });
    if (args.evidence) writeJson(requirePath(args, 'evidence'), evidence);
    print(evidence);
    if (result.status !== 'PASS') process.exitCode = 2;
    return;
  }
  if (args.command === 'gate') {
    const gate = runGate({
      scenario,
      snapshot,
      registryPath: args.registry ?? defaultReservationPath,
      binaryPath: args.binary,
    });
    if (args.evidence) writeJson(requirePath(args, 'evidence'), gate.evidence);
    print({ ...gate.evidence, reservation: gate.reservation });
    if (gate.result.status !== 'PASS') process.exitCode = 2;
    return;
  }
  if (args.command === 'finalize') {
    const initialEvidence = readJson(requirePath(args, 'initial-evidence'));
    const evidence = buildCompletionEvidence({ scenario, initialEvidence, finalSnapshot: snapshot, result: args.result });
    if (args.evidence) writeJson(requirePath(args, 'evidence'), evidence);
    print(evidence);
    return;
  }
  fail(`Unknown command: ${args.command}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    print({
      status: 'FAIL',
      classification: error.code === 'PRECONDITION_FAIL' ? 'PRECONDITION_FAIL' : 'INFRA_FAIL',
      runtimeStatus: 'TEST_NOT_STARTED',
      runtimeExecutionStarted: false,
      error: error.code ?? 'ERROR',
      message: error.message,
    });
    process.exitCode = 2;
  }
}
