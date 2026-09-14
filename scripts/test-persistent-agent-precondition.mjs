#!/usr/bin/env node

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  buildCompletionEvidence,
  cleanupStaleReservations,
  defaultManifestPath,
  defaultProvenancePath,
  readStackIdentity,
  releaseCharacter,
  repositoryRoot,
  reserveCharacter,
  resolveBindings,
  runGate,
  validatePreconditions,
  validateScenarioContract,
} from './persistent-agent-precondition.mjs';

const temporaryRoot = mkdtempSync(join(tmpdir(), 'persistent-agent-precondition-'));
const registryPath = join(temporaryRoot, 'reservations.json');

function clone(value) {
  return structuredClone(value);
}

const scenario = {
  schemaVersion: 1,
  scenarioId: 'course-a-normal-test',
  characterId: 1502001,
  accountId: 2002001,
  freshCharacter: true,
  expectedLevel: { minimum: 12 },
  expectedJob: { allowed: [1] },
  expectedMap: 'moc_para01',
  expectedZeny: { minimum: 1000 },
  expectedOwnership: 'OPENKORE',
  expectedMode: 'PERSISTENT_IDLE',
  questState: [
    { questId: 7128, expectedState: 'ABSENT' },
    { questId: 7132, expectedState: 'ABSENT' },
  ],
  charVars: [{ name: 'para_suv01', expectedValue: 0 }],
  inventory: [{ itemId: 22508, minimum: 1 }],
  cooldowns: [
    { kind: 'item', id: 22508, expectedClear: true, allowedRemainingMs: 0 },
  ],
  rewardBaseline: [
    { itemId: 5583, exact: 0 },
    { itemId: 2560, exact: 0 },
    { itemId: 2456, exact: 0 },
    { itemId: 15009, exact: 0 },
  ],
  agentState: {
    activeTaskExpected: false,
    sequenceExpected: null,
    revisionBaseline: { minimum: 0 },
    runtimeState: 'INACTIVE',
  },
  entityState: {
    expectedEntityCount: 0,
    authority: 'mapit_getallusers_pc_db',
  },
};

const snapshot = {
  schemaVersion: 1,
  capturedAt: '2026-09-14T06:00:00.000Z',
  characterId: 1502001,
  accountId: 2002001,
  character: { level: 12, job: 1, map: 'moc_para01', zeny: 1000, online: false },
  questState: [],
  charVars: [{ name: 'para_suv01', value: 0 }],
  inventory: [
    { itemId: 22508, count: 1 },
    { itemId: 5583, count: 0 },
    { itemId: 2560, count: 0 },
    { itemId: 2456, count: 0 },
    { itemId: 15009, count: 0 },
  ],
  cooldowns: [
    {
      kind: 'item',
      id: 22508,
      remainingMs: 0,
      authority: 'rathena_pc_itemcd',
      capturedAt: '2026-09-14T06:00:00.000Z',
    },
  ],
  agentState: {
    ownership: 'OPENKORE',
    mode: 'PERSISTENT_IDLE',
    activeTask: false,
    sequenceId: null,
    revision: 0,
    runtimeState: 'INACTIVE',
  },
  entityState: { matchingEntityCount: 0, authority: 'mapit_getallusers_pc_db' },
};

function assertPreconditionFailure(mutator, expectedCode) {
  const candidate = clone(snapshot);
  mutator(candidate);
  const gate = runGate({ scenario, snapshot: candidate, registryPath });
  assert.equal(gate.result.status, 'FAIL');
  assert.equal(gate.result.classification, 'PRECONDITION_FAIL');
  assert.equal(gate.result.runtimeStatus, 'TEST_NOT_STARTED');
  assert.equal(gate.result.runtimeExecutionStarted, false);
  assert(gate.result.failures.some((entry) => entry.code === expectedCode), expectedCode);
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  assert.equal(registry.reservations.length, 0, `${expectedCode} must release the reservation`);
}

function bindingsFor(template, seed = 0) {
  const placeholders = JSON.stringify(template).match(/\$\{([A-Z][A-Z0-9_]*)\}/g) ?? [];
  const result = {};
  let nextId = 1600000 + seed * 10;
  for (const placeholder of placeholders) {
    const key = placeholder.slice(2, -1);
    if (Object.hasOwn(result, key)) continue;
    if (key.endsWith('_CID')) result[key] = nextId++;
    else if (key.endsWith('_AID')) result[key] = nextId++;
    else if (key.endsWith('_MAP')) result[key] = 'moc_para01';
    else if (key.endsWith('_QUEST_ID')) result[key] = 99000;
    else if (key.endsWith('_ITEM_ID')) result[key] = 501;
    else if (key.endsWith('_COUNT')) result[key] = 0;
    else if (key.endsWith('_STATE')) result[key] = 'ACTIVE';
    else if (key.endsWith('_JOB_ID')) result[key] = 1;
    else if (key.includes('LEVEL')) result[key] = 12;
    else if (key.includes('ZENY')) result[key] = 1000;
    else throw new Error(`Unhandled golden binding ${key}`);
  }
  return result;
}

try {
  validateScenarioContract(scenario);
  const positive = validatePreconditions(scenario, snapshot);
  assert.equal(positive.status, 'PASS');
  assert.equal(positive.runtimeExecutionStarted, false);

  const reservation = reserveCharacter({
    registryPath,
    scenarioId: scenario.scenarioId,
    characterId: scenario.characterId,
    accountId: scenario.accountId,
  });
  assert.throws(
    () =>
      reserveCharacter({
        registryPath,
        scenarioId: 'duplicate-scenario',
        characterId: scenario.characterId,
        accountId: 2002999,
      }),
    (error) => error.code === 'CID_ALREADY_RESERVED',
  );
  releaseCharacter({
    registryPath,
    reservationId: reservation.reservationId,
    characterId: scenario.characterId,
  });

  const cliScenarioPath = join(temporaryRoot, 'cli-scenario.json');
  const cliSnapshotPath = join(temporaryRoot, 'cli-snapshot.json');
  const cliRegistryPath = join(temporaryRoot, 'cli-reservations.json');
  writeFileSync(cliScenarioPath, JSON.stringify(scenario));
  writeFileSync(cliSnapshotPath, JSON.stringify(snapshot));
  const validateCli = spawnSync(
    process.execPath,
    [
      'scripts/persistent-agent-precondition.mjs',
      'validate',
      '--scenario',
      cliScenarioPath,
      '--state',
      cliSnapshotPath,
    ],
    { cwd: repositoryRoot, encoding: 'utf8' },
  );
  assert.equal(validateCli.status, 0, validateCli.stderr || validateCli.stdout);
  assert.equal(JSON.parse(validateCli.stdout).preconditionResult, 'PASS');
  const reserveCli = spawnSync(
    process.execPath,
    ['scripts/persistent-agent-precondition.mjs', 'reserve', '--scenario', cliScenarioPath, '--registry', cliRegistryPath],
    { cwd: repositoryRoot, encoding: 'utf8' },
  );
  assert.equal(reserveCli.status, 0, reserveCli.stderr || reserveCli.stdout);
  const cliReservation = JSON.parse(reserveCli.stdout);
  const releaseCli = spawnSync(
    process.execPath,
    [
      'scripts/persistent-agent-precondition.mjs',
      'release',
      '--reservation-id',
      cliReservation.reservationId,
      '--cid',
      String(scenario.characterId),
      '--registry',
      cliRegistryPath,
    ],
    { cwd: repositoryRoot, encoding: 'utf8' },
  );
  assert.equal(releaseCli.status, 0, releaseCli.stderr || releaseCli.stdout);

  reserveCharacter({
    registryPath,
    scenarioId: 'expired-scenario',
    characterId: 1502998,
    accountId: 2002998,
    ttlMs: 1,
    now: new Date('2026-09-14T00:00:00.000Z'),
  });
  assert.equal(
    cleanupStaleReservations({ registryPath, now: new Date('2026-09-14T00:00:01.000Z') }).removed,
    1,
  );

  const duplicateReservation = reserveCharacter({
    registryPath,
    scenarioId: 'reservation-owner',
    characterId: scenario.characterId,
    accountId: scenario.accountId,
  });
  const duplicateGate = runGate({ scenario, snapshot, registryPath });
  assert.equal(duplicateGate.result.failures[0].code, 'CID_ALREADY_RESERVED');
  assert.equal(duplicateGate.result.runtimeStatus, 'TEST_NOT_STARTED');
  releaseCharacter({
    registryPath,
    reservationId: duplicateReservation.reservationId,
    characterId: scenario.characterId,
  });

  assertPreconditionFailure(
    (candidate) => {
      candidate.charVars[0].value = 1;
    },
    'CHAR_VAR_MISMATCH',
  );
  assertPreconditionFailure(
    (candidate) => {
      candidate.character.zeny = 0;
    },
    'ZENY_TOO_LOW',
  );
  assertPreconditionFailure(
    (candidate) => {
      candidate.cooldowns[0].remainingMs = 1_200_000;
    },
    'ITEM_COOLDOWN_ACTIVE',
  );
  assertPreconditionFailure(
    (candidate) => {
      candidate.questState.push({ questId: 7128, state: 'ACTIVE' });
    },
    'QUEST_STATE_MISMATCH',
  );
  assertPreconditionFailure(
    (candidate) => {
      candidate.agentState.ownership = 'SERVER_AGENT';
    },
    'OWNERSHIP_MISMATCH',
  );
  assertPreconditionFailure(
    (candidate) => {
      candidate.entityState.matchingEntityCount = 1;
    },
    'ENTITY_COUNT_MISMATCH',
  );
  assertPreconditionFailure(
    (candidate) => {
      candidate.inventory.find((item) => item.itemId === 5583).count = 1;
    },
    'REWARD_BASELINE_MISMATCH',
  );

  const activeCooldownScenario = clone(scenario);
  activeCooldownScenario.scenarioId = 'native-cooldown-active-test';
  activeCooldownScenario.cooldowns = [
    {
      kind: 'item',
      id: 22508,
      expectedActive: true,
      expectedRemainingMs: { minimum: 1000 },
    },
  ];
  const activeCooldownSnapshot = clone(snapshot);
  activeCooldownSnapshot.cooldowns[0].remainingMs = 1_200_000;
  assert.equal(validatePreconditions(activeCooldownScenario, activeCooldownSnapshot).status, 'PASS');

  const goldenDirectory = resolve(
    repositoryRoot,
    'ops/ro-stack/persistent-agent/test-scenarios/golden',
  );
  const goldenFiles = readdirSync(goldenDirectory).filter((name) => name.endsWith('.json')).sort();
  assert.equal(goldenFiles.length, 9);
  const resolvedCids = new Set();
  for (const [index, name] of goldenFiles.entries()) {
    const template = JSON.parse(readFileSync(join(goldenDirectory, name), 'utf8'));
    const resolvedScenario = resolveBindings(template, bindingsFor(template, index), {});
    validateScenarioContract(resolvedScenario);
    assert(!resolvedCids.has(resolvedScenario.characterId), `${name} reused a CID`);
    resolvedCids.add(resolvedScenario.characterId);
  }

  const stackIdentity = readStackIdentity();
  assert.match(stackIdentity.repositorySha, /^[0-9a-f]{40}$/);
  assert.match(stackIdentity.rAthenaSha, /^[0-9a-f]{40}$/);
  assert.match(stackIdentity.patchSha256, /^[0-9A-F]{64}$/);
  assert.match(stackIdentity.binarySha256, /^[0-9A-F]{64}$/);

  const cleanGate = runGate({ scenario, snapshot, registryPath });
  assert.equal(cleanGate.result.status, 'PASS');
  assert.equal(cleanGate.evidence.preconditionResult, 'PASS');
  assert.equal(cleanGate.evidence.stackIdentity.repositorySha, stackIdentity.repositorySha);
  const finalSnapshot = clone(snapshot);
  finalSnapshot.agentState.revision = 5;
  finalSnapshot.agentState.ownership = 'OPENKORE';
  const completion = buildCompletionEvidence({
    scenario,
    initialEvidence: cleanGate.evidence,
    finalSnapshot,
    result: 'PASS',
  });
  assert.equal(completion.finalRevision, 5);
  assert.equal(completion.finalEntityCount, 0);
  assert(completion.rewardDelta.every((entry) => entry.delta === 0));
  releaseCharacter({
    registryPath,
    reservationId: cleanGate.reservation.reservationId,
    characterId: scenario.characterId,
  });

  const manifest = JSON.parse(readFileSync(defaultManifestPath, 'utf8'));
  const provenance = JSON.parse(readFileSync(defaultProvenancePath, 'utf8'));
  assert.equal(stackIdentity.rAthenaSha, manifest.rAthenaBaseCommit);
  assert.equal(stackIdentity.patchSha256, manifest.canonicalPatchSha256);
  assert.equal(stackIdentity.sourceManifestSha256, provenance.sourceManifestSha256);

  writeFileSync(join(temporaryRoot, 'result.json'), JSON.stringify({ status: 'PASS' }));
  process.stdout.write(
    `${JSON.stringify(
      {
        SCENARIO_SCHEMA: 'PASS',
        FRESH_CID_RESERVATION: 'PASS',
        PRECONDITION_VALIDATOR: 'PASS',
        COOLDOWN_GATE: 'PASS',
        OWNERSHIP_GATE: 'PASS',
        ENTITY_GATE: 'PASS',
        EVIDENCE_METADATA: 'PASS',
        PROVENANCE_INTEGRATION: 'PASS',
        NEGATIVE_TESTS: 'PASS',
        NEGATIVE_CASES: 8,
        GOLDEN_SCENARIOS: goldenFiles.length,
        RUNTIME_EXECUTION_STARTED: false,
      },
      null,
      2,
    )}\n`,
  );
} finally {
  rmSync(temporaryRoot, { recursive: true, force: true });
}
