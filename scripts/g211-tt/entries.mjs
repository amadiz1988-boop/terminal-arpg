// TT-W entries execute production validation, admission, gate and route code. Only DB/Native are fixtures.
import { portablePayload, PORTABLE_MOVED } from '../../ops/ro-stack/persistent-agent/portable-window.mjs';
import { WARDROBE_ACTIONS, wardrobePayload } from '../../ops/ro-stack/dashboard/wardrobe-contract.mjs';
import vm from 'node:vm';
import {createCommandGate} from '../../ops/ro-stack/command-gate.mjs';
import {createCommandAbandon} from '../../ops/ro-stack/command-abandon.mjs';
import {createAuctionService} from '../../ops/ro-stack/auction-service.mjs';
import {createCommandResultPush, buildCommandView, commandViewSql} from '../../ops/ro-stack/command-result-push.mjs';
import {createCommandAdmission, allocationPayload} from '../../ops/ro-stack/command-admission.mjs';
import {createSessionCapabilityCache} from '../../ops/ro-stack/session-capability-cache.mjs';
import {createServerAgentStatQueue} from '../../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import {COMMAND_TABLE} from '../../ops/ro-stack/command-table.mjs';
import {commandWriteGrant} from '../../ops/ro-stack/command-gate.mjs';
import {enqueueCommand} from '../../ops/ro-stack/command-queue-writer.mjs';
import {activeRequestIntent} from '../../ops/ro-stack/command-request-intent.mjs';
import {createHash, randomUUID} from 'node:crypto';
import {createPlayerCommandCap} from '../../ops/ro-stack/item-action-admission.mjs';
import {databaseQueueFull} from '../../ops/ro-stack/dashboard-query-monitor.mjs';
import {createItemActionAdmission, hasClientPath} from '../../ops/ro-stack/item-action-admission.mjs';
import {readRepo, between, loadFunctions, functionSource} from '../lib/g211-tt/dashboard-slice.mjs';
import {createMoveDirect} from '../../ops/ro-stack/persistent-agent/move-direct.mjs';

const source = readRepo('ops/ro-stack/dashboard.mjs');
const HttpError = vm.runInNewContext(between(source, 'class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError', {Error});
function abandonEntry({db}) {
  const gate = createCommandGate({mode: 'enforce'}), admission = createItemActionAdmission({HttpError});
  const push = createCommandResultPush({sql: db.sql, broker: {publish() {}, clearWake() {}}});
  const abandonOwnershipCommand = createCommandAbandon({sql: db.sql, push, HttpError, clock: () => 42});
  const {queueOwnershipCommand} = loadFunctions(source, ['queueOwnershipCommand'], {
    farmOperations: {assertCurrent() {}}, abandonOwnershipCommand, HttpError,
  });
  // Authenticated request is the fixture boundary; run the actual ownership route, including its character-id check.
  const routeSource = between(source, '    const ownershipCommandsMatch = url.pathname.match(', '\n    const ownershipCommandMatch =');
  return {
    async submit({account, method, path, body, resend}) {
      try {
        const reply = await gate.dispatch({method, path, body}, () => admission(account, body, async (_account, input) => {
          const route = vm.runInNewContext(`(async () => {${routeSource}})`, {
            url: {pathname: path}, request: {method}, response: {}, account: _account,
            requestBody: async () => input, queueOwnershipCommand, hasClientPath, HttpError,
            json: (_response, status, data) => ({status, data}),
          });
          return route();
        }, path, {resend}));
        return {status: reply.status, data: reply.data?.command ?? reply.body};
      } catch (error) {
        return {status: error.statusCode, data: {code: error.publicCode || error.message}, mark: error.admission};
      }
    },
  };
}
function allocationEntry({db, native, boundary = {}}) {
  const gate = createCommandGate({mode: 'enforce'}), events = [];
  const read = cid => { boundary.mirror?.(relay); return {cid, epoch: relay.epoch, f: {owner: relay.owner, rev: relay.revision}}; };
  const relay = {healthy: true, epoch: 'e1', owner: 'SERVER_AGENT', revision: 5, position: read}, live = {mirror: read};
  const broker = {relay, live, settings: {}, canWrite: () => boundary.holder !== false,
    expectWake() { events.push('expectWake'); }, clearWake() {}, publish() {}};
  // The existing TT DB models ROW_COUNT. Extend only its DB boundary with the
  // same-batch insert sequence and exact command-view columns used by QOC.
  const sql = async text => {
    const insert = /^INSERT IGNORE INTO persistent_agent_command \(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at\) VALUES \('([0-9a-f-]{36})',(\d+),'([a-z_]+)','((?:[^']|'')*)','([0-9a-f]{64})',(\d+),'QUEUED',CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\), LAST_INSERT_ID\(\);$/.exec(text);
    if (insert) {
      events.push('insert');
      const result = await db.sql(text);
      if (result !== '1' && result !== '0') throw Error('unexpected TT DB ROW_COUNT');
      if (result === '1') Object.assign(db.rows.get(insert[1]), {payload: JSON.parse(insert[4].replaceAll("''", "'")), hash: insert[5], revision: Number(insert[6]), seq: db.rows.size});
      return `${result}\t${db.rows.size}`;
    }
    const id = /WHERE c\.command_id IN \('([0-9a-f-]{36})'\) LIMIT 1;$/.exec(text)?.[1];
    if (!id || text !== commandViewSql({ids: [id], admission: true})) throw Error('unexpected allocation SQL');
    await db.sql(text);
    const row = db.rows.get(id);
    return row ? [id, row.charId, row.action, row.revision, 'QUEUED', '', '', '', '', row.seq, '', row.hash, boundary.accountId ?? 3].join('\t') : '';
  };
  const push = createCommandResultPush({sql, broker, conflictError: () => new HttpError(409, 'idempotency_conflict')});
  const register = push.register.bind(push);
  push.register = (...args) => { events.push('watch'); return register(...args); };
  const forbidden = () => { throw Error('allocation must not read world/policy or await Native'); };
  // Explicit authenticated fixture bindings only; never derive ownership from a submitted account.
  const bindings = [{accountId: 3, characterId: 7}, {accountId: 3, characterId: 8}];
  const sessionCapabilities = createSessionCapabilityCache({load: account => {
    if (!bindings.some(bound => bound.accountId === account.accountId && bound.characterId === account.characterId))
      throw Error('unbound fixture session');
    return {controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', resident: true, rolloutAllowed: true};
  }});
  const ready = Promise.all(bindings.map(account => sessionCapabilities.connect(account)));
  const context = {
    HttpError, createHash, randomUUID, structuredClone, allocationPayload, createCommandAdmission, createServerAgentStatQueue,
    stateSseBroker: broker, commandResultPush: push, activeRequestIntent, buildCommandView, commandWriteGrant, enqueueCommand,
    farmOperations: {assertCurrent() { boundary.assertCurrent?.(relay, sessionCapabilities); }}, AUCTION_ACTIONS: {}, CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), VOICE_ACTION: 'social_voice',
    ownershipActions: new Set(['allocate_stat_point', 'allocate_skill_point']), rolloutGatedActions: new Set(), runtimeMode: 'production',
    commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    baseStats: new Set(['str', 'agi', 'vit', 'int', 'dex', 'luk']),
    isKafraAction: () => false, isGachaAction: () => false, sql, databaseQueueFull,
    worldTree: {ownsAction: () => false}, escapeSql: text => String(text).replaceAll("'", "''"),
    recordRolloutEvent: forbidden, rolloutGate: {read: forbidden},
    notifyPersistentAgentCommand: () => events.push('wake'),
    sessionCapabilities, playerWorldMapProjection: {},
    waitForCommandResult: native?.waitFor ?? forbidden,
    SERVER_AGENT_OWNER: 'SERVER_AGENT', COMMAND_TABLE,
    // dashboard.mjs boot wiring inside the sliced block (M9b, player-settings.mjs); the allocation path never uses it
    configurePlayerConfig() {}, getOwnershipStatus: forbidden,
  };
  const vmContext = vm.createContext(context);
  const code = ['queueOwnershipCommand', 'buildAgentCommandInsertSql', 'ownershipCommandReadback', 'commandControllerStatus', 'queueServerAgentSkillPoint']
    .map(name => functionSource(source, name)).join('\n') + '\n' +
    between(source, "const STATE_REVISION = Symbol(", '\nasync function queueOwnershipCommand(') + '\n' +
    between(source, 'const queueServerAgentStatPoint = createServerAgentStatQueue({', '\n\n// SERVER_AGENT skill allocation:') + '\n' +
    between(source, 'const commandAdmission = createCommandAdmission({', '\nconst commandResultPush =');
  vm.runInContext(code, vmContext);
  const admission = createItemActionAdmission({HttpError, maxEntries: boundary.maxEntries, recoverReplay: boundary.recoverReplay});
  const playerCommandCap = createPlayerCommandCap({HttpError, log() {}, consume(_store, _key, _window, max) {
    events.push('cap'); return events.filter(event => event === 'cap').length <= max;
  }});
  const statRoute = between(source, "    if (url.pathname === '/api/status-point' && request.method === 'POST') {", "    if (url.pathname === '/api/skill-point'");
  const skillRoute = between(source, "    if (url.pathname === '/api/skill-point' && request.method === 'POST') {", "    if (url.pathname === '/api/supply-cycle'");
  const holder = between(source, '    if (account?.characterId && mutationMethods.has(', '    const dispatch = async () => {');
  const route = vm.runInContext(`(async (account, request, response, url, requestBody, json) => {${statRoute}\n${skillRoute}\nreturn json(response,404,{error:'not_found'});})`, vmContext);
  return {gate, relay, events, push, sessionCapabilities, ready,
    async submit({account, method, path, body, resend}) {
      await ready;
      const request = {method, headers: {'x-command-resend': resend ? '1' : '0'}}, response = {};
      const json = (_response, status, data) => ({status, data});
      const run = async () => {
        const taken = vm.runInNewContext(`(async () => {${holder}})()`, {account, request, response, url: {pathname: path}, mutationMethods: new Set(['POST', 'PUT', 'PATCH', 'DELETE']), stateSseBroker: broker, json});
        const refusal = await taken;
        if (refusal) return refusal;
        return admission(account, body, (_account, input) =>
          route(_account, request, response, {pathname: path}, async () => input, json),
        path, {resend, admit: () => playerCommandCap(account, path)});
      };
      try {
        const reply = await gate.dispatch({method, path, body}, run);
        return {status: reply.status, data: reply.data?.command ?? reply.data ?? reply.body};
      } catch (error) {
        return {status: error.statusCode, data: {code: error.publicCode || error.message}, mark: error.admission};
      }
    },
  };
}
// The generic ownership route with the real queueOwnershipCommand; only the DB and the session are fixtures.
function viewSwitchEntry({db, native}) {
  const gate = createCommandGate({mode: 'enforce'}), admission = createItemActionAdmission({HttpError});
  const sql = async text => {
    const insert = /^INSERT IGNORE INTO persistent_agent_command \(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at\) VALUES \('([0-9a-f-]{36})',(\d+),'([a-z_]+)','((?:[^']|'')*)','([0-9a-f]{64})',(\d+),/.exec(text);
    if (insert) {
      const result = await db.sql(text);
      if (result === '1') Object.assign(db.rows.get(insert[1]), {hash: insert[5], revision: Number(insert[6]), seq: db.rows.size});
      return `${result}\t${db.rows.size}`;
    }
    const id = /WHERE c\.command_id IN \('([0-9a-f-]{36})'\) LIMIT 1;$/.exec(text)?.[1];
    if (!id || text !== commandViewSql({ids: [id], admission: true})) throw Error('unexpected view switch SQL');
    await db.sql(text);
    const row = db.rows.get(id);
    return row ? [id, row.charId, row.action, row.revision, 'QUEUED', '', '', '', '', row.seq, '', row.hash, 3].join('\t') : '';
  };
  const push = createCommandResultPush({sql, broker: {publish() {}, clearWake() {}, expectWake() {}}, conflictError: () => new HttpError(409, 'idempotency_conflict')});
  const forbidden = () => { throw Error('the view switch must not read world/policy or await Native'); };
  const context = vm.createContext({
    HttpError, createHash, randomUUID, structuredClone, stateSseBroker: {relay: {healthy: true}, live: {mirror: forbidden}, expectWake() {}},
    commandResultPush: push, activeRequestIntent, buildCommandView, commandWriteGrant, enqueueCommand,
    farmOperations: {assertCurrent() {}, recordActivation: forbidden}, AUCTION_ACTIONS: {}, CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), VOICE_ACTION: 'social_voice',
    ownershipActions: new Set(['odin_eye', 'odin_strike', 'odin_strike_land', 'explore_move', 'explore_enter', 'refine_ten', 'portable_open', 'portable_transact', ...WARDROBE_ACTIONS]), rolloutGatedActions: new Set(), runtimeMode: 'production',
    commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    isKafraAction: () => false, isGachaAction: () => false, sql, databaseQueueFull, worldTree: {ownsAction: () => false},
    escapeSql: text => String(text).replaceAll("'", "''"), notifyPersistentAgentCommand() {}, sessionCapabilities: {read: forbidden},
    moveDirect: createMoveDirect({enabled: false}), // G8L-211 move direct: the production default (switch off) keeps this row's DB path
    waitForCommandResult: native?.waitFor ?? forbidden, SERVER_AGENT_OWNER: 'SERVER_AGENT', COMMAND_TABLE, portablePayload, PORTABLE_MOVED, WARDROBE_ACTIONS, wardrobePayload,
    serviceSnapshots: { latest: () => null, view: () => null }, // no window content came: a trade that names no piece needs none
   
  });
  vm.runInContext(['queueOwnershipCommand', 'buildAgentCommandInsertSql', 'ownershipCommandReadback', 'commandControllerStatus'].map(name => functionSource(source, name)).join('\n') + '\n' +
    between(source, "const STATE_REVISION = Symbol(", '\nasync function queueOwnershipCommand('), context);
  const routeSource = between(source, '    const ownershipCommandsMatch = url.pathname.match(', '\n    const ownershipCommandMatch =');
  return {
    async submit({account, method, path, body, resend}) {
      try {
        const reply = await gate.dispatch({method, path, body}, () => admission(account, body, async (_account, input) => {
          const route = vm.runInContext(`(async (url, request, response, account, requestBody, hasClientPath, json) => {${routeSource}})`, context);
          return route({pathname: path}, {method}, {}, _account, async () => input, hasClientPath, (_response, status, data) => ({status, data}));
        }, path, {resend}));
        return {status: reply.status, data: reply.data?.command ?? reply.body};
      } catch (error) {
        return {status: error.statusCode, data: {code: error.publicCode || error.message}, mark: error.admission};
      }
    },
  };
}
function webOwnEntry({db}) {
  const gate = createCommandGate({mode: 'enforce'}), admission = createItemActionAdmission({HttpError});
  const push = createCommandResultPush({sql: db.sql, broker: {publish() {}, clearWake() {}}});
  // No business work is allowed on admission. The real service's injected executor remains idle until after HTTP 202.
  const forbidden = () => {throw Error('Web-owned admission must not acquire a business connection');};
  const service = createAuctionService({sql: db.sql, pool: {getConnection: forbidden}, push,
    executor: {kick() {}, async recover() {}, async idle() {}}});
  return {
    async submit({account, method, path, body, resend}) {
      try {
        const reply = await gate.dispatch({method, path, body}, () => admission(account, body, async (_account, input) => {
          const command = await (path === '/api/auction/mail/meta' ? service.mailMeta(_account, input) : service.watch(_account, input));
          return {status: 202, data: {command}};
        }, path, {resend}));
        return {status: reply.status, data: reply.data?.command ?? reply.body};
      } catch (error) {
        return {status: error.statusCode ?? error.status, data: {code: error.publicCode || error.message}, mark: error.admission};
      }
    },
  };
}
export function entryFactoryFor(row) {
  if (row.kind === 'web' && row.protocol === 'web-own' && COMMAND_TABLE.some(registered => registered.id === row.id && registered.protocol === 'web-own')) return webOwnEntry;
  if (row.id === 'stat.allocate' || row.id === 'skill.allocate') return allocationEntry;
  if (row.id === 'sight.eye' || row.id === 'sight.strike' || row.id === 'sight.strikeLand' || row.id === 'explore.move' || row.id === 'explore.enter' || row.id === 'refine.ten' || row.id.startsWith('portable.') || row.id.startsWith('wardrobe.')) return viewSwitchEntry;
  return row.id === 'command.abandon' && row.protocol === 'abandon' && row.entry?.gate === true ? abandonEntry : null;
}
