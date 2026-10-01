import assert from 'node:assert/strict';

// Offline review only. No identity admission, transport, fixture setup or mutation.
export function qualifyIdentity(identity, approval) {
  assert.equal(identity.isTest, true, 'ORDINARY_PLAYER_REJECT');
  assert.equal(identity.groupId, 0, 'GM_REJECT');
  const caseKind=approval.caseKind??'UI_SWEEP';
  assert.ok(['UI_SWEEP','EQUIPMENT','BUY','SELL','SERVICE_ENTRY'].includes(caseKind),'ACCEPTANCE_CASE_UNREVIEWED');
  if(caseKind==='UI_SWEEP')assert.equal(identity.graduated, true, 'ONBOARDING_UNFINISHED:UI_SWEEP_AUTO_ONBOARDING_RISK');
  assert.equal(identity.accountId, approval.accountId, 'WRONG_ACCOUNT');
  assert.equal(identity.charId, approval.charId, 'WRONG_CHAR');
  assert.equal(identity.authVerified, true, 'AUTH_NOT_VERIFIED');
  assert.equal(identity.activeOtherWorkline, false, 'OTHER_WORKLINE_OR_UNKNOWN');
  assert.equal(identity.owner, 'G8L-95', 'OWNER_NOT_GRANTED');
  assert.equal(identity.concurrentSession, false, 'SESSION_CONFLICT_OR_UNKNOWN');
  assert.ok(approval.pcAck && approval.fixtureAdmission && approval.exactRestore, 'APPROVAL_INCOMPLETE');
  return { eligible: true, accountId: identity.accountId, charId: identity.charId };
}

const contentKeys = ['equipment', 'inventory', 'zeny', 'map', 'storage', 'paState'];
const counterKeys = ['revision', 'inventoryGeneration', 'epoch'];
const itemKeys = ['instanceId', 'itemId', 'amount', 'refine', 'cards', 'bound', 'expiry', 'options', 'metadata'];
export function captureBaseline(raw, identity) {
  assert.equal(raw.authority, 'RATHENA', 'AUTHORITY_REQUIRED');
  assert.equal(raw.complete, true, 'COMPLETE_READBACK_REQUIRED');
  assert.equal(raw.charId, identity.charId, 'WRONG_CHAR');
  assert.equal(raw.accountId, identity.accountId, 'WRONG_ACCOUNT');
  for (const key of contentKeys) assert.ok(raw.content?.[key] !== undefined && raw.content[key] !== null, 'MISSING_CONTENT:' + key);
  for (const key of counterKeys) assert.ok(Number.isSafeInteger(raw.counters?.[key]) && raw.counters[key] >= 0, 'INVALID_COUNTER:' + key);
  for (const bucket of ['equipment', 'inventory', 'storage']) {
    assert.ok(Array.isArray(raw.content[bucket]), 'ITEM_ARRAY_REQUIRED');
    for (const item of raw.content[bucket]) {
      for (const key of itemKeys) assert.ok(Object.hasOwn(item, key) && item[key] !== undefined, 'MISSING_ITEM_METADATA:' + key);
      assert.ok(item.instanceId !== null && item.instanceId !== '', 'ITEM_IDENTITY_REQUIRED');
      assert.ok(item.metadata && typeof item.metadata === 'object', 'RAW_METADATA_REQUIRED');
    }
  }
  // Preserve all metadata, all content fields and ordering. No item regeneration equivalence.
  return structuredClone(raw);
}

export function compareRestoration(before, after) {
  captureBaseline(before, before); captureBaseline(after, before);
  assert.deepEqual(after.content, before.content, 'CONTENT_RESIDUAL_NONZERO');
  assert.deepEqual(Object.keys(after.counters).sort(), Object.keys(before.counters).sort(), 'COUNTER_SCHEMA_DRIFT');
  for (const [key, value] of Object.entries(before.counters)) {
    assert.ok(Number.isSafeInteger(value) && Number.isSafeInteger(after.counters[key]) && after.counters[key] >= value, 'COUNTER_ROLLBACK:' + key);
  }
  return { contentResidual: 0, counterMonotonic: 'PASS' };
}
