import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createM1AcceptanceFixtureTransport, fixtureTransportEnabled, parseM1HealthSnapshotRow } from '../ops/ro-stack/test-fixture-command.mjs';

assert.equal(fixtureTransportEnabled('M1_ACCEPTANCE', {}), false);
assert.equal(fixtureTransportEnabled('GENERIC', {}), false);
assert.equal(fixtureTransportEnabled('M1_ACCEPTANCE', { RO_M1_ACCEPTANCE_FIXTURE_ENABLED: '1' }), true);
assert.equal(fixtureTransportEnabled('GENERIC', { RO_M1_ACCEPTANCE_FIXTURE_ENABLED: '1' }), false);
assert.equal(fixtureTransportEnabled('M1_ACCEPTANCE', { RO_TEST_FIXTURE_COMMANDS_ENABLED: '1' }), false);
assert.equal(fixtureTransportEnabled('GENERIC', { RO_TEST_FIXTURE_COMMANDS_ENABLED: '1' }), true);
assert.equal(fixtureTransportEnabled('UNKNOWN', { RO_M1_ACCEPTANCE_FIXTURE_ENABLED: '1', RO_TEST_FIXTURE_COMMANDS_ENABLED: '1' }), false);
const dashboardSource = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const launcherSource = await readFile(new URL('../ops/ro-stack/dashboard-service.ps1', import.meta.url), 'utf8');
const configSource = await readFile(new URL('../ops/ro-stack/stack.config.psd1', import.meta.url), 'utf8');
assert.match(dashboardSource, /fixtureTransportEnabled\(\(isM1Submit \|\| m1ResultMatch\) \? 'M1_ACCEPTANCE' : 'GENERIC'\)/);
assert.match(configSource, /WebM1AcceptanceFixtureEnabled\s*=\s*\$false/);
assert.match(launcherSource, /RO_M1_ACCEPTANCE_FIXTURE_ENABLED=if\(\$stackConfig\.WebM1AcceptanceFixtureEnabled\)/);
assert.match(launcherSource, /RO_M1_ACCEPTANCE_FIXTURE_ENABLED=\$previousM1AcceptanceFixture/);
assert.match(launcherSource, /ValidateSet\('start','stop','health','probe'\)/);
assert.match(launcherSource, /lifecycle-audit\.log/);
assert.match(launcherSource, /web-experience-canary\.json/);
assert.match(launcherSource, /RedirectStandardInput \$stdin -RedirectStandardOutput \$stdout -RedirectStandardError \$stderr/);

const registry = JSON.parse(await readFile(new URL('../docs/project-control/canonical-test-fixtures.json', import.meta.url)));
const local = { context: 'ADMIN_TRANSPORT', actorAdminId: 'developer-admin',
  authMethod: 'LOCAL_ADMIN_TOKEN', sessionId: randomUUID() };
const cloud = { ...local, authMethod: 'CLOUDFLARE_ACCESS_EDGE' };
const request = { profile: 'M1_FLY_SUPPLY_V1' };

function fixture({ targetCharId = 150105, testFlag = 1,
  accountId = { 150107: 2000165, 150108: 2000166 }[targetCharId] ?? 2000163, event = 'PREREQUISITES_READY',
  stateAccountId = accountId, targetGroupId = 0,
  issuerGroup = 99, issuerTestFlag = 1, issuerAccountId = 2000164, targetGroup = 0,
  healthBefore = 'M1_HEALTH_BEFORE\t2000163\t150105\td=1;hp=0;max=71;m=prt_fild01;x=59;y=336\t2026-09-27 12:00:00.000',
  healthAfter = 'M1_HEALTH_AFTER\t2000163\t150105\td=0;hp=71;max=71;m=prt_fild01;x=59;y=336\t2026-09-27 12:00:01.000',
  auditFails = false, registryValue = registry } = {}) {
  const sqlLog = [], grants = [], audits = [];
  let queued = null, commandStatus = 'QUEUED';
  const sql = async statement => {
    sqlLog.push(statement);
    if (statement.includes('JOIN persistent_agent_state s'))
      return `${accountId}\t${testFlag}\t7\t${stateAccountId}\t${targetGroupId}`;
    if (statement.includes('JOIN login l'))
      return statement.includes('c.char_id=150106')
        ? `${issuerAccountId}\t${issuerGroup}\t${issuerTestFlag}`
        : `${accountId}\t${targetGroup}\t${testFlag}`;
    if (statement.includes('INSERT IGNORE INTO persistent_agent_command')) {
      const id = statement.match(/VALUES \('([0-9a-f-]{36})'/)?.[1];
      const hash = statement.match(/'([0-9a-f]{64})',7,'QUEUED'/)?.[1];
      const payload = statement.match(/'prepare_m1_acceptance_fixture',\s*'([^']+)'/)?.[1];
      assert.ok(id && hash && payload);
      queued = { id, hash, payload: JSON.parse(payload) };
      return '';
    }
    if (statement.includes('FROM persistent_agent_command c'))
      return queued && statement.includes(`c.char_id=${queued.payload.targetCharId}`)
        ? `${queued.id}\t${queued.payload.targetCharId}\tprepare_m1_acceptance_fixture\t7\t${commandStatus}\t\t\t\t\t${queued.hash}\t${JSON.stringify(queued.payload)}` : '';
    if (statement.includes("event_type IN ('M1_HEALTH_BEFORE','M1_HEALTH_AFTER')"))
      return [healthBefore, healthAfter].filter(Boolean).join('\n');
    if (statement.includes('FROM persistent_agent_rollout_event'))
      return `${event}\t2026-09-25 12:00:00.000`;
    throw Error('unexpected fixture SQL');
  };
  const transport = createM1AcceptanceFixtureTransport({ sql, escapeSql: String,
    audit: async value => { if (auditFails) throw Error('audit unavailable'); audits.push(value); },
    nativeGrant: async value => { grants.push(value); }, registry: registryValue });
  return { transport, grants, audits, sqlLog, get queued() { return queued; },
    set commandStatus(value) { commandStatus = value; } };
}

const valid = fixture();
const submitted = await valid.transport.submit(request, local);
assert.equal(submitted.status, 202);
assert.equal(submitted.body.targetCharId, 150105);
assert.deepEqual(Object.keys(valid.queued.payload).sort(), ['adminSessionId', 'targetCharId', 'profile'].sort());
assert.equal(valid.queued.payload.targetCharId, 150105);
assert.equal(valid.queued.payload.profile, 'M1_FLY_SUPPLY_V1');
assert.equal(valid.grants[0].createdFrom, 'M1_FLY_SUPPLY_V1');
assert.equal(valid.grants[0].adminAuthMethod, 'LOCAL_ADMIN_TOKEN');
assert.equal(valid.audits[0].eventType, 'M1_FIXTURE_REQUEST');
assert.equal(valid.audits[0].charId, 150105);
assert.equal(valid.audits[0].commandId, submitted.body.requestId);
assert.equal(valid.queued.payload.profile, 'M1_FLY_SUPPLY_V1');
assert.ok(valid.sqlLog.some(row => row.includes("'prepare_m1_acceptance_fixture'")));
assert.equal((await valid.transport.submit(request, cloud)).status, 403);
assert.equal((await valid.transport.submit(request, { ...local, context: 'PLAYER_SESSION', authMethod: 'PLAYER_COOKIE' })).status, 403);
assert.equal((await valid.transport.submit({ ...request, targetCharId: 1 }, local)).status, 422);
assert.equal((await valid.transport.submit({ ...request, targetCharId: 150106 }, local)).status, 422);
assert.equal((await valid.transport.submit({ ...request, targetCharId: 150094 }, local)).status, 422);
assert.equal((await valid.transport.submit({ ...request, command: 'warp' }, local)).status, 422);
assert.equal((await valid.transport.submit({ ...request, arguments: 'prontera' }, local)).status, 422);
assert.equal((await valid.transport.submit({ ...request, itemId: 501 }, local)).status, 422);
assert.equal((await valid.transport.submit({ ...request, zeny: 999999 }, local)).status, 422);
assert.equal((await valid.transport.submit({ profile: 'OTHER' }, local)).status, 422);
assert.equal((await fixture({ testFlag: 0 }).transport.submit(request, local)).status, 403);
assert.equal((await fixture({ accountId: 2000164 }).transport.submit(request, local)).status, 403);
assert.equal((await fixture({ registryValue: { identities: [] } }).transport.submit(request, local)).status, 403);
const noAudit = fixture({ auditFails: true });
await assert.rejects(noAudit.transport.submit(request, local), /audit unavailable/);
assert.equal(noAudit.grants.length, 0);
assert.equal(noAudit.queued, null);
valid.commandStatus = 'CONFIRMED';
assert.equal((await valid.transport.result(valid.queued.id, local)).body.state, 'CONFIRMED');
assert.equal((await valid.transport.result(valid.queued.id, local)).body.profile, 'M1_FLY_SUPPLY_V1');
assert.equal((await valid.transport.result(valid.queued.id, cloud)).status, 403);
const noNativeEvent = fixture({ event: 'PENDING' });
await noNativeEvent.transport.submit(request, local);
noNativeEvent.commandStatus = 'CONFIRMED';
const inconsistent = await noNativeEvent.transport.result(noNativeEvent.queued.id, local);
assert.equal(inconsistent.body.state, 'FAILED');
assert.equal(inconsistent.body.reason, 'NATIVE_RESULT_MISSING');
for (const profile of ['M1_ECONOMY_SETUP_V1', 'M1_ECONOMY_CLEANUP_V1']) {
  const sample = fixture({ event: profile.endsWith('CLEANUP_V1') ? 'CLEANED' : 'PREREQUISITES_READY' });
  const response = await sample.transport.submit({ profile }, local);
  assert.equal(response.status, 202);
  assert.equal(sample.grants[0].createdFrom, profile);
  assert.equal(sample.queued.payload.profile, profile);
  sample.commandStatus = 'CONFIRMED';
  const result = await sample.transport.result(sample.queued.id, local);
  assert.equal(result.body.state, 'CONFIRMED');
  assert.equal(result.body.profile, profile);
  assert.equal((await sample.transport.submit({ profile, itemId: 999 }, local)).status, 422);
  assert.equal((await sample.transport.submit({ profile, zeny: 999 }, local)).status, 422);
}
const healthProfile = 'M1_TEST_PLAYER_HEALTH_V1';
for (const [profile, event] of [['M1_REFINE_SETUP_V1', 'REFINE_FIXTURE_READY'],
  ['M1_REFINE_CLEANUP_V1', 'REFINE_FIXTURE_CLEANED']]) {
  const sample = fixture({ event });
  const response = await sample.transport.submit({ profile }, local);
  assert.equal(response.status, 202);
  assert.equal(response.body.targetCharId, 150105);
  assert.deepEqual(sample.queued.payload, { adminSessionId: local.sessionId, targetCharId: 150105, profile });
  assert.equal(sample.grants[0].createdFrom, profile);
  sample.commandStatus = 'CONFIRMED';
  const result = (await sample.transport.result(sample.queued.id, local)).body;
  assert.equal(result.state, 'CONFIRMED');
  assert.equal(result.profile, profile);
  for (const extra of [{ itemId: 1010 }, { itemId: 999 }, { quantity: 1 }, { targetQuantity: 1 },
    { count: 2 }, { accountId: 2000163 }, { charId: 150105 }, { targetCharId: 150105 },
    { recipe: 'costType0' }, { costType: 0 }, { refine: 2 }, { targetItemId: 1201 }, { action: 'service_refine_item' }]) {
    const denied = fixture({ event });
    assert.equal((await denied.transport.submit({ profile, ...extra }, local)).status, 422);
    assert.equal(denied.queued, null);
    assert.equal(denied.grants.length, 0);
  }
  for (const context of [cloud, { ...local, context: 'PLAYER_SESSION', authMethod: 'PLAYER_COOKIE' },
    { context: 'SUPPORT_SESSION', authMethod: 'LOCAL_ADMIN_TOKEN', actorAdminId: 'x', sessionId: randomUUID() }]) {
    const denied = fixture({ event });
    assert.equal((await denied.transport.submit({ profile }, context)).status, 403);
    assert.equal(denied.queued, null);
  }
  for (const options of [{ testFlag: 0 }, { accountId: 2000164 }, { registryValue: { identities: [] } }]) {
    const denied = fixture({ event, ...options });
    assert.equal((await denied.transport.submit({ profile }, local)).status, 403);
    assert.equal(denied.queued, null);
  }
  const wrongEvent = fixture({ event: 'PREREQUISITES_READY' });
  await wrongEvent.transport.submit({ profile }, local);
  wrongEvent.commandStatus = 'CONFIRMED';
  const mismatch = (await wrongEvent.transport.result(wrongEvent.queued.id, local)).body;
  assert.equal(mismatch.state, 'FAILED');
  assert.equal(mismatch.reason, 'NATIVE_RESULT_MISSING');
}
for (const [event, expected] of [['MERCHANT_FIXTURE_CLEANED', 'CONFIRMED'],
  ['MERCHANT_FIXTURE_ALREADY_CLEAN', 'CONFIRMED'], ['REFINE_FIXTURE_CLEANED', 'FAILED']]) {
  const profile = 'M1_MERCHANT_CLEANUP_V1';
  const sample = fixture({ event });
  const response = await sample.transport.submit({ profile }, local);
  assert.equal(response.status, 202);
  assert.deepEqual(sample.queued.payload, { adminSessionId: local.sessionId, targetCharId: 150105, profile });
  assert.equal(sample.grants[0].createdFrom, profile);
  sample.commandStatus = 'CONFIRMED';
  assert.equal((await sample.transport.result(sample.queued.id, local)).body.state, expected, event);
}
for (const extra of [{ itemId: 712 }, { quantity: 1 }, { targetQuantity: 0 }, { zeny: 0 },
  { charId: 150108 }, { targetCharId: 150108 }, { inventoryIndex: 3 }]) {
  const denied = fixture({ event: 'MERCHANT_FIXTURE_CLEANED' });
  assert.equal((await denied.transport.submit({ profile: 'M1_MERCHANT_CLEANUP_V1', ...extra }, local)).status,
    Object.hasOwn(extra, 'targetCharId') ? 403 : 422);
  assert.equal(denied.queued, null);
  assert.equal(denied.grants.length, 0);
}
for (const context of [cloud, { ...local, context: 'PLAYER_SESSION', authMethod: 'PLAYER_COOKIE' }]) {
  const denied = fixture({ event: 'MERCHANT_FIXTURE_CLEANED' });
  assert.equal((await denied.transport.submit({ profile: 'M1_MERCHANT_CLEANUP_V1' }, context)).status, 403);
  assert.equal(denied.queued, null);
}
for (const profile of ['M1_REFINE_SETUP_V2', 'M1_REFINE_V1', 'm1_refine_setup_v1', 'M1_ITEM_501_V1',
  'M1_MERCHANT_CLEANUP_V2', 'm1_merchant_cleanup_v1'])
  assert.equal((await fixture().transport.submit({ profile }, local)).status, 422);
for (const profile of ['M1_REFINE_SETUP_V1', 'M1_REFINE_CLEANUP_V1']) {
  const dedicated = fixture({ targetCharId: 150107,
    event: profile.endsWith('SETUP_V1') ? 'REFINE_FIXTURE_READY' : 'REFINE_FIXTURE_CLEANED' });
  const request = { profile, targetCharId: 150107 };
  const accepted = await dedicated.transport.submit(request, local);
  assert.equal(accepted.status, 202);
  assert.equal(accepted.body.fixtureRole, 'CI824_REFINE_TEST');
  assert.equal(dedicated.queued.payload.targetCharId, 150107);
  dedicated.commandStatus = 'CONFIRMED';
  assert.equal((await dedicated.transport.result(dedicated.queued.id, local)).body.state, 'CONFIRMED');
  for (const options of [
    { accountId: 2000163 },
    { stateAccountId: 2000163 },
    { targetGroupId: 99 },
    { testFlag: 0 },
    { registryValue: { identities: registry.identities.map(row => row.logicalRole === 'CI824_REFINE_TEST'
      ? { ...row, accountId: 2000163 } : row) } },
    { registryValue: { identities: registry.identities.map(row => row.logicalRole === 'CI824_REFINE_TEST'
      ? { ...row, characterId: 150108 } : row) } },
  ]) {
    const denied = fixture({ targetCharId: 150107, ...options });
    assert.equal((await denied.transport.submit(request, local)).status, 403);
    assert.equal(denied.queued, null);
  }
}
for (const profile of ['M1_FLY_SUPPLY_V1', 'M1_ECONOMY_SETUP_V1', 'M1_ECONOMY_CLEANUP_V1',
  'M1_TEST_PLAYER_HEALTH_V1']) {
  const denied = fixture({ targetCharId: 150107 });
  assert.equal((await denied.transport.submit({ profile, targetCharId: 150107 }, local)).status, 403);
  assert.equal(denied.queued, null);
}
for (const charId of [150105, 150106, 150109, 0]) {
  const denied = fixture({ targetCharId: 150107 });
  assert.equal((await denied.transport.submit({ profile: 'M1_REFINE_SETUP_V1', targetCharId: charId }, local)).status, 422);
  assert.equal(denied.queued, null);
}
// G8L-92: the storage identity admits exactly its two profiles; every other pairing is denied.
for (const profile of ['M1_STORAGE_SETUP_V1', 'M1_STORAGE_CLEANUP_V1']) {
  const storage = fixture({ targetCharId: 150108,
    event: profile.endsWith('SETUP_V1') ? 'STORAGE_FIXTURE_READY' : 'STORAGE_FIXTURE_CLEANED' });
  const request = { profile, targetCharId: 150108 };
  const accepted = await storage.transport.submit(request, local);
  assert.equal(accepted.status, 202);
  assert.equal(accepted.body.fixtureRole, 'CI824_STORAGE_TEST');
  assert.deepEqual(Object.keys(storage.queued.payload).sort(), ['adminSessionId', 'profile', 'targetCharId']);
  assert.equal(storage.queued.payload.targetCharId, 150108);
  storage.commandStatus = 'CONFIRMED';
  assert.equal((await storage.transport.result(storage.queued.id, local)).body.state, 'CONFIRMED');
  const wrongEvent = fixture({ targetCharId: 150108, event: 'REFINE_FIXTURE_READY' });
  await wrongEvent.transport.submit(request, local);
  wrongEvent.commandStatus = 'CONFIRMED';
  assert.equal((await wrongEvent.transport.result(wrongEvent.queued.id, local)).body.reason, 'NATIVE_RESULT_MISSING');
  for (const options of [
    { accountId: 2000165 }, { stateAccountId: 2000163 }, { targetGroupId: 99 }, { testFlag: 0 },
    { registryValue: { identities: registry.identities.map(row => row.logicalRole === 'CI824_STORAGE_TEST'
      ? { ...row, accountId: 2000165 } : row) } },
    { registryValue: { identities: registry.identities.map(row => row.logicalRole === 'CI824_STORAGE_TEST'
      ? { ...row, characterId: 150107 } : row) } },
    { registryValue: { identities: registry.identities.filter(row => row.logicalRole !== 'CI824_STORAGE_TEST') } },
  ]) {
    const denied = fixture({ targetCharId: 150108, ...options });
    assert.equal((await denied.transport.submit(request, local)).status, 403);
    assert.equal(denied.queued, null);
  }
  assert.equal((await fixture({ targetCharId: 150108 }).transport.submit(request, cloud)).status, 403);
  // Legacy TEST_PLAYER, refine identity and unknown characters never reach the storage profiles.
  const legacy = fixture();
  assert.equal((await legacy.transport.submit({ profile }, local)).status, 403);
  assert.equal(legacy.queued, null);
  const refine = fixture({ targetCharId: 150107 });
  assert.equal((await refine.transport.submit({ profile, targetCharId: 150107 }, local)).status, 403);
  assert.equal(refine.queued, null);
  for (const charId of [150105, 150109, 0]) {
    const denied = fixture({ targetCharId: 150108 });
    assert.equal((await denied.transport.submit({ profile, targetCharId: charId }, local)).status, 422);
    assert.equal(denied.queued, null);
  }
}
for (const profile of ['M1_FLY_SUPPLY_V1', 'M1_ECONOMY_SETUP_V1', 'M1_ECONOMY_CLEANUP_V1', 'M1_TEST_PLAYER_HEALTH_V1',
  'M1_REFINE_SETUP_V1', 'M1_REFINE_CLEANUP_V1']) {
  const denied = fixture({ targetCharId: 150108 });
  assert.equal((await denied.transport.submit({ profile, targetCharId: 150108 }, local)).status, 403);
  assert.equal(denied.queued, null);
}
for (const profile of ['M1_STORAGE_SETUP_V2', 'm1_storage_setup_v1', 'M1_STORAGE_V1'])
  assert.equal((await fixture({ targetCharId: 150108 }).transport.submit({ profile, targetCharId: 150108 }, local)).status, 422);
assert.match(dashboardSource, /'M1_REFINE_SETUP_V1',\s*'M1_REFINE_CLEANUP_V1',\s*'M1_MERCHANT_CLEANUP_V1',\s*'M1_STORAGE_SETUP_V1',\s*'M1_STORAGE_CLEANUP_V1'\]\.includes\(normalized\.createdFrom\)/);
for (const file of ['app.js', 'refine-ui.mjs', 'refine-session.mjs', 'refine-contract.mjs', 'index.html']) {
  const playerSource = await readFile(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8');
  assert.equal(/M1_REFINE_|test-fixture/.test(playerSource), false, file);
}
const health = fixture({ event: 'HEALTH_READY' });
const healthQueued = await health.transport.submit({ profile: healthProfile }, local);
assert.equal(healthQueued.status, 202);
assert.deepEqual(health.queued.payload, {
  adminSessionId: local.sessionId, profile: healthProfile,
  issuerAccountId: 2000164, issuerCharId: 150106,
  targetAccountId: 2000163, targetCharId: 150105,
  worklineId: 'M1_TEST_PLAYER_HEALTH_FIXTURE_V1', projectControlBaton: 'CI-824-TW',
});
assert.equal(health.grants[0].createdFrom, healthProfile);
assert.equal(health.queued.payload.issuerCharId, 150106);
assert.ok(health.sqlLog.some(row => row.includes('JOIN login l') && row.includes('c.char_id=150106')));
assert.ok(health.sqlLog.some(row => row.includes('JOIN login l') && row.includes('c.char_id=150105')));
health.commandStatus = 'CONFIRMED';
const healthResult = (await health.transport.result(health.queued.id, local)).body;
assert.equal(healthResult.state, 'CONFIRMED');
assert.equal(healthResult.health.before.dead, true);
assert.equal(healthResult.health.before.hp, 0);
assert.equal(healthResult.health.after.dead, false);
assert.equal(healthResult.health.after.hp, 71);
assert.equal(healthResult.health.after.map, 'prt_fild01');
assert.equal(healthResult.health.noOp, false);
assert.equal(parseM1HealthSnapshotRow('M1_HEALTH_BEFORE\t2000163\t150105\td=1;hp=0;max=71;m=prt_fild01;x=59;y=336\t2026-09-27').hp, 0);
assert.equal(parseM1HealthSnapshotRow('M1_HEALTH_BEFORE\t2000163\t150105\td=1;hp=72;max=71;m=prt_fild01;x=59;y=336\t2026-09-27'), null);
assert.equal((await health.transport.submit({ profile: healthProfile }, cloud)).status, 403);
for (const body of [
  { profile: healthProfile, issuerCharId: 150106 },
  { profile: healthProfile, targetCharId: 150105 },
  { profile: healthProfile, worklineId: 'OTHER' },
  { profile: healthProfile, projectControlBaton: 'OTHER' },
]) assert.equal((await health.transport.submit(body, local)).status, 422);
for (const options of [
  { issuerGroup: 0 }, { issuerTestFlag: 0 }, { issuerAccountId: 2000163 },
  { targetGroup: 99 }, { testFlag: 0 }, { accountId: 2000164 },
  { registryValue: { identities: registry.identities.map(row => row.logicalRole === 'TEST_SUPERUSER'
    ? { ...row, characterId: 150094 } : row) } },
]) {
  const denied = fixture(options);
  assert.equal((await denied.transport.submit({ profile: healthProfile }, local)).status, 403);
  assert.equal(denied.queued, null);
}
for (const options of [
  { healthBefore: '' },
  { healthAfter: '' },
  { healthAfter: 'M1_HEALTH_AFTER\t2000164\t150106\td=0;hp=71;max=71;m=prt_fild01;x=59;y=336\t2026-09-27' },
  { healthAfter: 'M1_HEALTH_AFTER\t2000163\t150105\td=1;hp=0;max=71;m=prt_fild01;x=59;y=336\t2026-09-27' },
]) {
  const bad = fixture({ event: 'HEALTH_READY', ...options });
  await bad.transport.submit({ profile: healthProfile }, local);
  bad.commandStatus = 'CONFIRMED';
  const result = (await bad.transport.result(bad.queued.id, local)).body;
  assert.equal(result.state, 'FAILED');
  assert.equal(result.reason, 'NATIVE_SNAPSHOT_MISSING');
}
console.log('M1_ACCEPTANCE_FIXTURE_TRANSPORT_TEST_PASS');
