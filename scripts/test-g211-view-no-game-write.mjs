// G8L-211 Q1: opening the Web only views. Real quest-runtime service/store and the
// real dashboard quest read, over a fake MariaDB that records every statement.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {QuestRuntimeService} from '../ops/ro-stack/quest-runtime/service.mjs';
import {JobQuestService} from '../ops/ro-stack/quest-runtime/job-quest-service.mjs';
import {MariaDbQuestRuntimeStore} from '../ops/ro-stack/quest-runtime/store.mjs';
import {createConnectionObservationCache} from '../ops/ro-stack/dashboard-push-read-model.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
function slice(start, end) {
  const at = source.indexOf(start), to = source.indexOf(end, at);
  assert.ok(at >= 0 && to > at, start);
  return source.slice(at, to);
}

const OBSERVED_AT = '2026-10-17T00:00:00.000Z';
const unquote = text => text.replaceAll("''", "'").replaceAll('\\\\', '\\');

// web_quest_runtime + web_account_flags; any other SELECT is an authority read.
function fakeDb({testAccounts = []} = {}) {
  const rows = new Map(), statements = [], isTest = new Set(testAccounts);
  let clock = 0;
  async function sql(statement) {
    statements.push(statement);
    let m;
    if ((m = statement.match(/^SELECT char_id,account_id,HEX\(state_json\),revision,updated_at FROM web_quest_runtime WHERE char_id=(\d+) AND account_id=(\d+)/))) {
      const row = rows.get(`${m[1]}:${m[2]}`);
      return row ? [m[1], m[2], Buffer.from(row.json).toString('hex').toUpperCase(), row.revision, row.updatedAt].join('\t') : '';
    }
    if ((m = statement.match(/^INSERT IGNORE INTO web_quest_runtime \([^)]*\) VALUES \((\d+),(\d+),'((?:[^']|'')*)',0,/))) {
      const key = `${m[1]}:${m[2]}`;
      if (!rows.has(key)) rows.set(key, {json: unquote(m[3]), revision: 0, updatedAt: `t${++clock}`});
      return '';
    }
    if ((m = statement.match(/^UPDATE web_quest_runtime SET state_json='((?:[^']|'')*)',revision=revision\+1,[^;]*? WHERE char_id=(\d+) AND account_id=(\d+) AND revision=(\d+); SELECT ROW_COUNT\(\);$/))) {
      const row = rows.get(`${m[2]}:${m[3]}`);
      if (!row || row.revision !== Number(m[4])) return '0';
      Object.assign(row, {json: unquote(m[1]), revision: row.revision + 1, updatedAt: `t${++clock}`});
      return '1';
    }
    if ((m = statement.match(/^SELECT is_test FROM web_account_flags WHERE account_id=(\d+)/)))
      return isTest.has(Number(m[1])) ? '1' : '0';
    if (/^SELECT /.test(statement)) return '';
    throw new Error(`unexpected SQL: ${statement}`);
  }
  return {sql, rows, statements, writes: () => statements.filter(s => !/^\s*SELECT\b/i.test(s))};
}

// STEP 1: reconcile starts a route that auto-dispatches; STEP 2: changes without dispatch.
const adapter = {
  id: 'ASSASSIN', displayName: 'Fake', steps: [],
  initializeState: state => state,
  reconcileState(state, authority) {
    const step = Number(authority.variables?.STEP ?? 0);
    if (!step || state.questId) return state;
    return {...state, questId: 9000 + step, currentStep: {id: `s${step}`}, questSessionId: `qs-${step}`,
      objectiveId: `s${step}`, objectiveGeneration: 1, questStatus: 'TRIAL_ACTIVE',
      currentObjective: {type: step === 1 ? 'GO_MAP' : 'DIALOG', map: 'prontera'}};
  },
  publicState: state => ({questId: state.questId ?? null}),
  publicStatus: state => ({phase: state.questId ? 'ROUTE' : 'IDLE'}),
  shouldAutoDispatch: state => state.currentObjective?.type === 'GO_MAP' && !state.agentLease,
  applyAction: state => ({...state, acted: (state.acted ?? 0) + 1}),
};

function rig({steps = {}, testAccounts = [], seed = []} = {}) {
  const db = fakeDb({testAccounts}), dispatched = [];
  const authorityReader = async ({charId}) => {
    await db.sql(`SELECT class FROM \`char\` WHERE char_id=${Number(charId)} LIMIT 1;`);
    return {currentJob: 6, baseLevel: 50, jobLevel: 50, variables: {STEP: steps[charId] ?? 0}, observedAt: OBSERVED_AT};
  };
  const runtime = new QuestRuntimeService({store: new MariaDbQuestRuntimeStore({sql: db.sql}), authorityReader});
  const bridge = {async dispatch(state) {dispatched.push(state.charId); return {queued: true};}};
  const service = new JobQuestService({runtimeService: runtime, bridge, adapter});
  const context = vm.createContext({
    sql: db.sql, console, questRuntimeService: runtime,
    registeredJobQuestService: () => service,
    readQuestAuthority: async ({charId}) => {
      await db.sql(`SELECT quest_id FROM quest WHERE char_id=${Number(charId)};`);
      return {};
    },
    jobQuestAdapters: {careerProjection: () => ({careerDetail: {adapterId: 'ASSASSIN'}})},
    isolatedAutomationAccountAllowlist: new Set(), isolatedAutomationCharacterAllowlist: new Set(),
    createConnectionObservationCache, pushReadModel: {state: () => ({}), reset: () => null},
    publicWorldHealth: async () => ({ok: true}), queryOnboardingProgress: async () => null,
    queryEdenProgress: async () => null, readEdenCourseARollout: async () => null,
    readCharacterResetCooldowns: async () => null,
  });
  vm.runInContext(slice('async function isSecondJobClosedTestAuthorized(', '// Second-job routes fail closed'), context);
  vm.runInContext(slice('async function readQuestRuntimeForAccount(', 'const ownershipActions ='), context);
  vm.runInContext(slice('const connectionObservationCache =', 'const connectionChatCache ='), context);
  const cache = vm.runInContext('connectionObservationCache', context);
  // The quest-page step exists only after Q1; before Q1 opening the page adds nothing.
  const advance = vm.runInContext("typeof advanceQuestPageRuntime === 'function' ? advanceQuestPageRuntime : null", context);
  return {
    db, dispatched, runtime, service, cache,
    // A settled row has already been reconciled once (reconcile stamps adapterId).
    async seed(charId, accountId, {settled = false} = {}) {
      await runtime.loadContext({charId, accountId});
      if (settled) await service.reconcile({charId, accountId});
      db.statements.length = 0;
    },
    // Every viewing path (session entry, state entry/lean/full, stream connects) reads this cache.
    async view(account) {
      await cache.connect(account);
      return await cache.read(account);
    },
    // Quest page full: the same cached read, then the authorized advance step.
    async openQuestPage(account) {
      const observation = await this.view(account);
      const shown = structuredClone(observation.questRuntime);
      if (advance) await advance(account, observation.questRuntime);
      return shown;
    },
  };
}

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

test('q1: after dispatch the next quest read shows the new revision', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  const first = await h.openQuestPage(account);
  assert.equal(first.revision, 0, 'this response is the projection before the advance');
  assert.equal(first.questId, 9001);
  const next = (await h.view(account)).questRuntime;
  const stored = await h.db.sql('SELECT char_id,account_id,HEX(state_json),revision,updated_at FROM web_quest_runtime WHERE char_id=11 AND account_id=1 LIMIT 1;');
  assert.equal(next.revision, Number(stored.split('\t')[3]));
  assert.ok(next.revision > first.revision);
  assert.ok(next.agentLease, 'cached projection carries the dispatch lease');
});

test('q1: job action after auto-advance is not 409', async () => {
  const h = rig({steps: {11: 1}, testAccounts: [1]});
  const account = {accountId: 1, characterId: 11};
  await h.view(account);
  assert.deepEqual(h.dispatched, [], 'the advance belongs to the quest page, not to connect');
  await h.openQuestPage(account);
  assert.deepEqual(h.dispatched, [11]);
  const {questRuntime} = await h.view(account);
  // dashboard maps STALE_REVISION from act() to HTTP 409.
  const result = await h.service.act({charId: 11, accountId: 1}, {action: 'NEXT', expectedRevision: questRuntime.revision});
  assert.ok(result.questRuntime.revision > questRuntime.revision);
});
