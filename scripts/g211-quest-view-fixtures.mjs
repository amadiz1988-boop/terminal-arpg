// Shared fixtures — real quest-runtime service/store and lazily loaded dashboard quest
// reads, over a fake MariaDB that records every statement.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {QuestRuntimeService} from '../ops/ro-stack/quest-runtime/service.mjs';
import {JobQuestService} from '../ops/ro-stack/quest-runtime/job-quest-service.mjs';
import {MariaDbQuestRuntimeStore} from '../ops/ro-stack/quest-runtime/store.mjs';
import {createConnectionObservationCache} from '../ops/ro-stack/dashboard-push-read-model.mjs';

export const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
export function slice(start, end) {
  const at = source.indexOf(start), to = source.indexOf(end, at);
  assert.ok(at >= 0 && to > at, start);
  return source.slice(at, to);
}

const OBSERVED_AT = '2026-10-17T00:00:00.000Z';
const unquote = text => text.replaceAll("''", "'").replaceAll('\\\\', '\\');

// web_quest_runtime + web_account_flags; any other SELECT is an authority read.
export function fakeDb({testAccounts = []} = {}) {
  const rows = new Map(), statements = [], isTest = new Set(testAccounts);
  let clock = 0;
  const db = {fail: null};
  async function sql(statement) {
    statements.push(statement);
    const failure = db.fail?.(statement);
    if (failure) throw failure;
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
  return Object.assign(db, {sql, rows, statements, writes: () => statements.filter(s => !/^\s*SELECT\b/i.test(s))});
}

// STEP 1: reconcile starts a route that auto-dispatches; STEP 2: changes without dispatch.
export const adapter = {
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

export function rig({steps = {}, testAccounts = [], seed = []} = {}) {
  const db = fakeDb({testAccounts}), dispatched = [];
  const authorityReader = async ({charId}) => {
    await db.sql(`SELECT class FROM \`char\` WHERE char_id=${Number(charId)} LIMIT 1;`);
    return {currentJob: 6, baseLevel: 50, jobLevel: 50, variables: {STEP: steps[charId] ?? 0}, observedAt: OBSERVED_AT};
  };
  const runtime = new QuestRuntimeService({store: new MariaDbQuestRuntimeStore({sql: db.sql}), authorityReader});
  const hold = {gate: null};
  const bridge = {async dispatch(state) {await hold.gate; dispatched.push(state.charId); return {queued: true};}};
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
    createConnectionObservationCache, pushReadModel: {state: () => ({})},
    publicWorldHealth: async () => ({ok: true}), queryOnboardingProgress: async () => null,
    queryEdenProgress: async () => null, readEdenCourseARollout: async () => null,
    readCharacterResetCooldowns: async () => null,
  });
  let cache;
  function observationCache() {
    if (!cache) {
      vm.runInContext(slice('async function readQuestRuntimeForAccount(', 'const ownershipActions ='), context);
      vm.runInContext(slice('const connectionObservationCache =', 'const connectionChatCache ='), context);
      cache = vm.runInContext('connectionObservationCache', context);
    }
    return cache;
  }
  return {
    db, dispatched, runtime, service, context, hold,
    get cache() {return observationCache();},
    // A settled row has already been reconciled once (reconcile stamps adapterId).
    async seed(charId, accountId, {settled = false} = {}) {
      await runtime.loadContext({charId, accountId});
      if (settled) await service.reconcile({charId, accountId});
      db.statements.length = 0;
    },
    // A row that already holds a route but no PA lease: reconcile saves nothing, yet would dispatch.
    async seedUnleased(charId, accountId) {
      const {state} = await runtime.loadContext({charId, accountId});
      await runtime.store.save({...state, adapterId: adapter.id, questId: 9001, currentStep: {id: 's1'},
        questSessionId: 'qs-1', objectiveId: 's1', objectiveGeneration: 1, questStatus: 'TRIAL_ACTIVE',
        currentObjective: {type: 'GO_MAP', map: 'prontera'}}, state.revision);
      db.statements.length = 0;
    },
    // Every viewing path (session entry, state entry/lean/full, stream connects) reads this cache.
    async view(account) {
      await this.cache.connect(account);
      return await this.cache.read(account);
    },
    // Unit-level quest view; the handler suite separately exercises the real /api/state route.
    async openQuestPage(account) {
      const observation = await this.view(account);
      return structuredClone(observation.questRuntime);
    },
  };
}
