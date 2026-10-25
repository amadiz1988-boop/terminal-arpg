// G8L-211 Q1: opening the Web only views. Real quest-runtime service/store and the
// real dashboard quest read, over a fake MariaDB that records every statement.
import assert from 'node:assert/strict';
import test from 'node:test';
import {rig} from './g211-quest-view-fixtures.mjs';
import {JobQuestService} from '../ops/ro-stack/quest-runtime/job-quest-service.mjs';
import {KNIGHT_JOB_ADAPTER} from '../ops/ro-stack/quest-runtime/knight-adapter.mjs';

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
});

test('q1: connecting an authorized account stays read-only', {timeout: 10000}, async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1, 2]});
  const account = {accountId: 1, characterId: 11};
  await h.view(account);
  assert.deepEqual(h.db.writes(), [], 'connect alone writes nothing');
});

test('q1: authorized quest page with settled state writes nothing', {timeout: 10000}, async () => {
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

test('q1: the quest page shows the saved state and subsequent reads keep its revision', {timeout: 10000}, async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  await h.seedUnleased(11, 1);
  const shown = await h.openQuestPage(account);
  assert.equal(shown.questId, 9001);
  assert.equal(shown.revision, (await h.runtime.store.load(11, 1)).revision, 'the response shows the saved revision');
  assert.equal((await h.view(account)).questRuntime.revision, shown.revision, 'the next read is the same state');
});

test('q1: job service consumes the quest page revision and still rejects a stale revision', async () => {
  const h = rig({steps: {11: 2}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11}, identity = {charId: 11, accountId: 1};
  await h.seed(11, 1);
  const shown = await h.openQuestPage(account);
  assert.equal(shown.revision, (await h.runtime.store.load(11, 1)).revision, 'the response shows the saved revision');
  const result = await h.service.act(identity, {action: 'anything', expectedRevision: shown.revision});
  assert.ok(result.questRuntime.revision > shown.revision);
  await assert.rejects(h.service.act(identity, {action: 'anything', expectedRevision: shown.revision}), {message: 'STALE_REVISION'});
});

test('r3 quest: Knight arrival never exposes an unsaved phase or revision', async () => {
  const h = rig({testAccounts: [1]});
  const account = {accountId: 1, characterId: 11}, identity = {charId: 11, accountId: 1};
  const authority = {currentJob: 1, baseLevel: 99, jobLevel: 50, map: 'prontera', x: 150, y: 150,
    variables: {}, quests: [], observedAt: '2026-10-17T00:00:00.000Z'};
  h.runtime.authorityReader = async () => structuredClone(authority);
  const service = new JobQuestService({runtimeService: h.runtime, bridge: h.service.bridge, adapter: KNIGHT_JOB_ADAPTER});
  h.context.registeredJobQuestService = () => service;
  h.context.readQuestAuthority = async () => structuredClone(authority);
  h.context.jobQuestAdapters = {careerProjection: () => ({careerDetail: {adapterId: 'KNIGHT'}})};
  const selected = await service.setCareerTarget(identity, {careerTarget: 'KNIGHT', expectedRevision: 0});
  await service.act(identity, {action: 'NAVIGATE_GUILD', expectedRevision: selected.revision});
  const saved = await h.runtime.store.load(11, 1);
  assert.equal(saved.revision, 3);
  assert.equal(saved.knight.phase, 'NAVIGATING');
  authority.map = 'prt_in';
  h.db.statements.length = 0;
  const dispatched = [...h.dispatched];
  for (let attempt = 0; attempt < 2; attempt++) {
    const shown = await h.openQuestPage(account);
    assert.equal(shown.revision, saved.revision, 'the response shows the saved revision');
    assert.equal(shown.adapterState.phase, 'NAVIGATING', 'arrival is not reconciled by viewing');
    assert.deepEqual(h.db.writes(), [], 'viewing never writes');
    assert.deepEqual(h.dispatched, dispatched, 'viewing never queues PA commands');
    assert.equal((await h.runtime.store.load(11, 1)).revision, saved.revision);
  }
});

test('q1: connecting never dispatches a pending quest route', {timeout: 10000}, async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  await h.view(account);
  assert.deepEqual(h.dispatched, [], 'the advance belongs to the quest page, not to connect');
});

test('q1: viewing an unleased route writes nothing', {timeout: 10000}, async () => {
  const h = rig({steps: {41: 1}, testAccounts: [5]});
  await h.seedUnleased(41, 5);
  const account = {accountId: 5, characterId: 41};
  assert.deepEqual(h.db.writes(), []);
  await h.view(account);
  assert.deepEqual(h.db.writes(), [], 'viewing still writes nothing');
});
