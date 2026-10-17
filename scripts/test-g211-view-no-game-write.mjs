// G8L-211 Q1: opening the Web only views. Real quest-runtime service/store and the
// real dashboard quest read, over a fake MariaDB that records every statement.
import assert from 'node:assert/strict';
import test from 'node:test';
import {rig} from './g211-quest-view-fixtures.mjs';

// Timestamps and the saved revision differ by construction; everything shown must match.
const withoutVolatile = value => JSON.parse(JSON.stringify(value,
  (key, entry) => ['updatedAt', 'at', 'revision'].includes(key) ? undefined : entry));

test('q1: viewing paths issue 0 non-SELECT and 0 PA commands', async () => {
  const h = rig({steps: {11: 1, 12: 2}});
  await h.seed(12, 2);
  // 10: no row yet; 11: reconcile would start a route and dispatch; 12: reconcile would save.
  for (const [characterId, accountId] of [[10, 1], [11, 1], [12, 2]]) {
    const view = await h.view({accountId, characterId});
    assert.ok(view.questRuntime, `char ${characterId} has a quest projection`);
  }
  assert.deepEqual(h.db.writes(), [], 'viewing never writes');
  assert.deepEqual(h.dispatched, [], 'viewing never queues PA commands');
  assert.equal(h.db.rows.size, 1, 'no quest row is created by viewing');
});

test("q1: peekPublicState of a new character inserts nothing and equals loadOrCreate's state", async () => {
  const peek = rig(), create = rig();
  const shown = await peek.runtime.peekPublicState({charId: 20, accountId: 3});
  assert.deepEqual(peek.db.writes(), []);
  assert.equal(peek.db.rows.size, 0);
  const stored = await create.runtime.readPublicState({charId: 20, accountId: 3});
  assert.equal(create.db.writes().length, 1, 'loadOrCreate INSERTs once');
  assert.deepEqual(withoutVolatile(shown), withoutVolatile(stored));
  assert.equal(shown.revision, stored.revision);
});

test('q1: unauthorized account opening quest page writes nothing', async () => {
  const h = rig({steps: {11: 1}});
  const account = {accountId: 1, characterId: 11};
  await h.openQuestPage(account);
  await h.openQuestPage(account);
  assert.deepEqual(h.db.writes(), []);
  assert.deepEqual(h.dispatched, []);
  assert.equal(h.db.statements.filter(s => s.includes('web_account_flags')).length, 1,
    'authorization is read once per pending advance, not per open');
});

test('q1: authorized quest page advances once, only when state changed', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1, 2]});
  const account = {accountId: 1, characterId: 11};
  await h.view(account);
  assert.deepEqual(h.db.writes(), [], 'connect alone writes nothing');
  await Promise.all([h.openQuestPage(account), h.openQuestPage(account)]);
  await h.openQuestPage(account);
  const saves = h.db.writes().filter(s => s.startsWith('UPDATE web_quest_runtime'));
  assert.equal(h.db.writes().filter(s => s.startsWith('INSERT')).length, 1, 'row created once');
  assert.equal(saves.length, 2, 'one reconcile save + one dispatch lease save');
  assert.deepEqual(h.dispatched, [11], 'dispatched exactly once');
  // Nothing to reconcile: an authorized page open with an existing row writes nothing.
  const quiet = rig({testAccounts: [2]});
  await quiet.seed(12, 2, {settled: true});
  await quiet.openQuestPage({accountId: 2, characterId: 12});
  await quiet.openQuestPage({accountId: 2, characterId: 12});
  assert.deepEqual(quiet.db.writes(), []);
  assert.deepEqual(quiet.dispatched, []);
});

test('q1: project equals reconcile when nothing is dispatched', async () => {
  for (const [label, steps] of [['unchanged', {}], ['changed without dispatch', {30: 2}]]) {
    const a = rig({steps}), b = rig({steps});
    const settled = label === 'unchanged';
    await a.seed(30, 4, {settled}); await b.seed(30, 4, {settled});
    const projected = await a.service.project({charId: 30, accountId: 4});
    assert.deepEqual(a.db.writes(), [], `${label}: project writes nothing`);
    assert.deepEqual(a.dispatched, []);
    const reconciled = await b.service.reconcile({charId: 30, accountId: 4});
    assert.deepEqual(b.dispatched, [], `${label}: reconcile did not dispatch`);
    assert.deepEqual(withoutVolatile(projected.questRuntime), withoutVolatile(reconciled), label);
    assert.equal(projected.advance, label !== 'unchanged', `${label}: advance flag`);
  }
});

const storedRevision = async (h, charId, accountId) => Number((await h.db.sql(
  `SELECT char_id,account_id,HEX(state_json),revision,updated_at FROM web_quest_runtime WHERE char_id=${charId} AND account_id=${accountId} LIMIT 1;`)).split('\t')[3]);

test('q1: the quest page response already carries the advanced state', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  const shown = await h.openQuestPage(account);
  assert.equal(shown.questId, 9001);
  assert.ok(shown.agentLease, 'the response carries the dispatch lease');
  assert.equal(shown.revision, await storedRevision(h, 11, 1), 'the response shows the saved revision');
  assert.ok(shown.revision > 0);
  assert.equal((await h.view(account)).questRuntime.revision, shown.revision, 'the next read is the same state');
});

test('q1: job action with the quest page response revision is not 409', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  await h.view(account);
  assert.deepEqual(h.dispatched, [], 'the advance belongs to the quest page, not to connect');
  const shown = await h.openQuestPage(account);
  assert.deepEqual(h.dispatched, [11]);
  // No extra read in between: the button carries the revision of the response itself.
  // dashboard maps STALE_REVISION from act() to HTTP 409.
  const result = await h.service.act({charId: 11, accountId: 1}, {action: 'NEXT', expectedRevision: shown.revision});
  assert.ok(result.questRuntime.revision > shown.revision);
});

test('q1: a retryable failure keeps the advance pending for the next quest page', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  h.db.fail = statement => statement.startsWith('UPDATE web_quest_runtime')
    ? Object.assign(new Error('DB_QUEUE_FULL'), {code: 'DB_QUEUE_FULL'}) : null;
  const originalError = console.error; console.error = () => {};
  const failed = await h.openQuestPage(account).finally(() => {console.error = originalError;});
  assert.equal(failed.revision, 0, 'nothing was saved; the response shows the projection');
  assert.deepEqual(h.dispatched, []);
  h.db.fail = null;
  const retried = await h.openQuestPage(account);
  assert.ok(retried.revision > 0, 'the next quest page advances');
  assert.deepEqual(h.dispatched, [11]);
});

test('q1: dispatch fails (501) after the save: the shown revision is the DB revision, not 409', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  h.hold.gate = Promise.reject(Object.assign(new Error('NATIVE_CAPABILITY_GAP'), {status: 501}));
  h.hold.gate.catch(() => {});
  const originalError = console.error; console.error = () => {};
  const shown = await h.openQuestPage(account).finally(() => {console.error = originalError;});
  const stored = Number((await h.db.sql('SELECT char_id,account_id,HEX(state_json),revision,updated_at FROM web_quest_runtime WHERE char_id=11 AND account_id=1 LIMIT 1;')).split('	')[3]);
  assert.ok(stored > 0, 'reconcile and the lease were saved before dispatch threw');
  assert.equal(shown.revision, stored, 'the response carries the DB revision');
  h.hold.gate = null;
  const again = await h.openQuestPage(account);
  assert.equal(again.revision, stored, 'the next quest page shows it too');
  assert.deepEqual(h.dispatched, [], 'the saved lease stops any re-dispatch');
  const result = await h.service.act({charId: 11, accountId: 1}, {action: 'NEXT', expectedRevision: again.revision});
  assert.ok(result.questRuntime.revision > stored);
});

test('q1: a non-retryable failure is not retried', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  h.db.fail = statement => statement.startsWith('UPDATE web_quest_runtime') ? new Error('SOMETHING_ELSE') : null;
  const originalError = console.error; console.error = () => {};
  try {
    await h.openQuestPage(account);
    h.db.fail = null;
    const again = await h.openQuestPage(account);
    assert.equal(again.revision, 0);
  } finally {console.error = originalError;}
  assert.deepEqual(h.dispatched, []);
});

test('q1: a second quest page while the first advance runs waits and shows the advanced state', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  let release; h.hold.gate = new Promise(resolve => {release = resolve;});
  const first = h.openQuestPage(account), second = h.openQuestPage(account);
  await new Promise(resolve => setImmediate(resolve));
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.ok(a.revision > 0 && b.revision === a.revision, 'both responses carry the saved revision');
  assert.deepEqual(h.dispatched, [11], 'dispatched once');
});

test('q1: the advance replaces the whole cached projection (no leftover fields)', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  const {questRuntime} = await h.view(account);
  questRuntime.onlyInTheProjection = 'x';
  await h.advance(account, questRuntime);
  assert.equal('onlyInTheProjection' in questRuntime, false);
  assert.ok(questRuntime.agentLease);
});

test('q1: an unchanged state that would still dispatch is advanced', async () => {
  const h = rig({steps: {41: 1}, testAccounts: [5]});
  await h.seedUnleased(41, 5);
  const account = {accountId: 5, characterId: 41};
  assert.deepEqual(h.db.writes(), []);
  await h.view(account);
  assert.deepEqual(h.db.writes(), [], 'viewing still writes nothing');
  const shown = await h.openQuestPage(account);
  assert.deepEqual(h.dispatched, [41], 'shouldAutoDispatch alone makes the quest page advance');
  assert.ok(shown.agentLease);
});
