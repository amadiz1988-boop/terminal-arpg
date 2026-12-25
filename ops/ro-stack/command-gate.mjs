// rAthena packet_db equivalent: check registration BEFORE dispatch, not the handler's source shape.
import { AsyncLocalStorage } from 'node:async_hooks';
import { withDatabaseWriteContext } from './database-write-admission.mjs';
import { COMMAND_TABLE, writeActionsOf, ownershipActionsFrom } from './command-table.mjs';
import { NON_COMMAND_ROUTES } from './route-table.mjs';
import { AUCTION_ACTIONS } from './dashboard/auction-contract.mjs';
import { CHAT_ACTIONS } from './dashboard/public-chat-contract.mjs';
import { VOICE_ACTION } from './dashboard/voice-message-contract.mjs';
import { EMOTION_ACTIONS } from './dashboard/emotion-contract.mjs';
import { CHATROOM_ACTIONS } from './dashboard/chat-room-contract.mjs';
import { GACHA_ACTIONS } from './gacha-transaction.mjs';

// 11/28 control lean (technical ruling): a source moved to 2027-01-31 carries the extension card; the real removal is separate work.
const source = (id, actions, why, owner, until, file) => Object.freeze({ id, actions: Object.freeze(actions), why, owner, until, ...(until === '2027-01-31' ? { extendedBy: '11/28 中控 lean' } : {}), source: file });
export const SERVER_SOURCES = Object.freeze([
  source('admin.rescue', ['recover_quarantined_to_idle', 'stop_farm', 'prepare_farm_switch', 'configure_supply_policy', 'service_storage_deposit', 'world_map_teleport', 'start_farm'], 'authenticated rescue transports; retain conditional admission', 'J4', '2027-01-31', 'dashboard/admin-quarantine-recovery.mjs:135; dashboard/admin-rescue.mjs:190-284'),
  source('admin.fixture', ['test_fixture_atcommand', 'prepare_m1_acceptance_fixture'], 'only after existing is_test and admin checks', 'J4', '2027-01-31', 'test-fixture-command.mjs:159-202,311-331'),
  source('auction.prune', ['auction_mail_prune'], 'mail cleanup commits atomically with mail', 'J4', '2027-01-31', 'auction-web-store.mjs:97-114'),
  source('char.bootstrap', ['claim_agent', 'start_farm', 'stop_farm', 'configure_supply_policy'], 'character creation bootstraps ownership and first hunt', 'J3', '2027-01-31', 'dashboard.mjs:5780,POST /api/characters'),
  source('admin.agent', ['claim_agent', 'start_farm', 'stop_farm', 'configure_supply_policy', 'prepare_farm_switch', 'world_map_teleport'], 'admin autonomy/farm existing transport', 'J4', '2027-01-31', 'dashboard.mjs:runAdminAgentAction'),
  source('social.voice', [VOICE_ACTION], 'temporary upload debt; J3 registers player command row', 'J3', '2027-01-31', 'voice-message-service.mjs:89'),
  source('admin.character', ['admin_character_unload', 'admin_character_reload'], 'operator unloads / reloads one resident real character; independent of the is_test fixture gate', 'J4', '2027-01-31', 'dashboard/admin-character-lifecycle.mjs'),
  source('admin.navigation', ['start_navigation'], 'existing test fixture navigation', 'J4', '2027-01-31', 'dashboard.mjs:9971,10051'),
  source('admin.supply', ['configure_supply_policy'], 'existing CR fixture invokes native policy writer', 'J4', '2027-01-31', 'dashboard.mjs:10117; cr-supply-config-test.mjs:206'),
]);
// Existing server-constructed secondary actions, NOT additional browser ownership actions. G1 removes these with each pipeline.
// Source: dashboard.mjs@39efee1e9 queueCanaryAutomation, queueItemAction, queueJobChange, queueNpcDialog, queueCharacterReset,
// prepareCanaryFarmTransition, queueCharacterRelease.
const FANOUT = Object.freeze({
  'farm.stop': ['configure_supply_policy'], 'item.use': ['stop_farm'],
  'job.first': ['start_navigation', 'dialog_select', 'dialog_next', 'dialog_close'],
  'npc.dialog': ['dialog_next', 'dialog_select', 'dialog_input', 'dialog_close'],
  'char.reset': ['reset_character_skill', 'stop_farm'], 'char.release': ['stop_farm'],
});
const context = new AsyncLocalStorage(), grants = new WeakMap(), audits = new WeakMap();
const detached = { refused: 0, wouldRefuse: 0, lost: 0, logged: 0, records: [] };
const auditOf = () => { const scope = context.getStore(); return scope ? audits.get(scope) ?? detached : detached; };
const noteRefusal = (action, id, code) => {
  const audit = auditOf();
  if (audit.records.length === 64) { audit.records.shift(); audit.lost++; }
  const entry = Object.freeze({ code, action: String(action ?? '').slice(0, 64), id: String(id ?? '').slice(0, 96), at: new Date().toISOString() });
  audit.records.push(entry);
  // m2: one console line per kept record, so a flood cannot grow the log without bound.
  if (audit.logged < 64) { audit.logged++; console.warn(`command-gate ${code} ${entry.action} ${entry.id}`); }
};
// A forged, expired, cross-request or out-of-request ticket is never a census gap: always throw.
const refuse = (action, id) => {
  auditOf().refused++;
  noteRefusal(action, id, 'refused');
  throw Object.assign(new Error('COMMAND_WRITE_UNGRANTED'), { statusCode: 500 });
};
function issue(action, detail, scope = null) {
  const grant = Object.freeze({ ...detail, action });
  grants.set(grant, { action, scope });
  return grant;
}
export function serverCommandGrant(id, action) {
  const registered = SERVER_SOURCES.find(row => row.id === id);
  if (!registered?.actions.includes(action)) return refuse(action, id);
  const scope = context.getStore();
  if (scope && (!scope.active || scope.sourceId !== id)) return refuse(action, id);
  return issue(action, { sourceId: id }, scope ?? null);
}
export function commandWriteGrant(action) {
  const scope = context.getStore();
  // M1 (a): only a registered request that is still alive, whose action is simply missing from the inventory.
  if (action !== 'abandon' && scope?.active && scope.registered && !scope.actions.has(action) && scope.mode !== 'enforce') {
    audits.get(scope).wouldRefuse++;
    noteRefusal(action, scope.rowId ?? scope.sourceId, 'wouldRefuse');
    return issue(action, { rowId: scope.rowId, sourceId: scope.sourceId, observed: true }, scope);
  }
  if (!scope?.active || !scope.actions.has(action)) return refuse(action, scope?.rowId ?? scope?.sourceId);
  return issue(action, { rowId: scope.rowId, sourceId: scope.sourceId }, scope);
}
export function assertCommandGrant(grant, action, sourceId) {
  const data = grant && grants.get(grant);
  if (!data || data.action !== action || sourceId && grant.sourceId !== sourceId || !data.scope && context.getStore() ||
      data.scope && (!data.scope.active || context.getStore() !== data.scope)) return refuse(action, grant?.rowId ?? grant?.sourceId);
}

const mutations = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const foldUuid = pattern => pattern.replace(/\[0-9a-f-\]\{36\}/g, '[0-9a-fA-F-]{36}');
function matcher(row) {
  // m1: only the UUID segment follows the handler. The rest of the path stays case-sensitive, so an upper-case path is still unknown.
  if (row.pattern) return new RegExp(foldUuid(row.pattern));
  return new RegExp('^' + row.path.split('/').map(part => part === ':id' ? '\\d+' :
    part === ':uuid' ? '[0-9a-fA-F-]{36}' : part === ':key' ? '[A-Za-z0-9._:-]{1,96}' : escape(part)).join('/') + '$');
}
const ownershipLogActions = new Set([
  ...ownershipActionsFrom({ AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION }), ...EMOTION_ACTIONS, ...CHATROOM_ACTIONS, ...GACHA_ACTIONS,
]);

// A route bound to a server source the registry does not have would grant nothing at run time and hide a queueing route from the
// route register (route-scan.mjs serverSource): the gate refuses to start instead.
function assertServerSourceBindings(routes, sources = SERVER_SOURCES) {
  for (const row of routes) if (row.serverSource !== undefined && !sources.some(source => source.id === row.serverSource))
    throw new Error(`SERVER_SOURCE_UNKNOWN:${row.method} ${row.path} ${row.serverSource}`);
}

// routes: the non-command rows the gate is built from (NON_COMMAND_ROUTES; a test injects its own to prove the start-up check).
export function createCommandGate({ mode = () => process.env.G211_GATE_FRONT_DOOR ?? 'log', routes = NON_COMMAND_ROUTES } = {}) {
  assertServerSourceBindings(routes);
  const literals = new Map(), patterns = [];
  for (const row of [...COMMAND_TABLE, ...routes]) {
    const command = COMMAND_TABLE.includes(row), key = `${row.method} ${row.path}`;
    if (row.pattern || row.path.includes(':')) {
      const existing = patterns.find(entry => entry.key === key);
      if (existing) existing.rows.push(row);
      else patterns.push({ key, method: row.method, pattern: matcher(row), command, rows: [row] });
    } else {
      const existing = literals.get(key);
      if (existing) existing.rows.push(row);
      else literals.set(key, { command, rows: [row] });
    }
  }
  const counters = { route_not_registered: 0, command_not_registered: 0, lost: 0, logged: 0 }, records = [];
  const writeAudit = { refused: 0, wouldRefuse: 0, lost: 0, logged: 0, records: [] };
  const currentMode = () => (typeof mode === 'function' ? mode() : mode) === 'enforce' ? 'enforce' : 'log';
  function lookup(method, path) {
    if (!mutations.has(method) || !path.startsWith('/api/')) return { kind: 'read', rows: [] };
    const entry = literals.get(`${method} ${path}`) ?? patterns.find(entry => entry.method === method && entry.pattern.test(path));
    return entry ? { kind: entry.command ? 'command' : 'other', rows: entry.rows } : { kind: 'unknown', rows: [] };
  }
  function record(code, method, path, action) {
    counters[code]++;
    if (records.length === 64) { records.shift(); counters.lost++; }
    const entry = Object.freeze({ code, method, path: path.slice(0, 96), at: new Date().toISOString(), ...(action ? { action: String(action).slice(0, 64) } : {}) });
    records.push(entry);
    // m2: one line per kept record (at most 64), newest kept in memory, older lines already printed.
    if (counters.logged < 64) { counters.logged++; console.warn(`command-gate ${code} ${method} ${entry.path}${entry.action ? ' ' + entry.action : ''} ${entry.at}`); }
  }
  async function dispatch({ method, path, body = {} }, handler) {
    const found = lookup(method, path), enforce = currentMode() === 'enforce';
    const row = found.rows.find(row => !row.match || Object.entries(row.match).every(([key, value]) => body?.[key] === value));
    let error = found.kind === 'unknown' ? 'route_not_registered' : found.kind === 'command' && !row ? 'command_not_registered' : null;
    if (error) {
      record(error, method, path, body?.action);
      if (enforce) return { status: 404, body: { error } };
    }
    const server = row?.serverSource && SERVER_SOURCES.find(source => source.id === row.serverSource);
    const actions = found.kind === 'command' && row ? [...writeActionsOf(row), ...(FANOUT[row.id] ?? [])] : server?.actions ?? [];
    // Q5 observation window: only an already table-registered ownership ROUTE can mint this compatibility ticket.
    // It is action-bound, request-scoped and never minted for unknown routes, GET or non-command delegations.
    const compat = !enforce && found.kind === 'command' && !row && path.match(/^\/api\/ro\/agents\/\d+\/ownership\/commands$/) && ownershipLogActions.has(body?.action);
    if (compat) actions.push(body.action);
    const scope = { active: true, registered: Boolean(row) || compat, mode: currentMode(), rowId: row?.id ?? (actions.length ? 'ownership.log-compat' : undefined), sourceId: server?.id, actions: new Set(actions) };
    audits.set(scope, writeAudit);
    return context.run(scope, () => withDatabaseWriteContext(async () => { try { return await handler(); } finally { scope.active = false; } }));
  }
  async function request(request, response, readBody, json, handler) {
    let path, body;
    const method = request.method ?? 'GET';
    try {
      path = new URL(request.url ?? '/', `http://${request.headers?.host ?? 'localhost'}`).pathname;
      const found = lookup(method, path);
      body = found.kind === 'command' && found.rows.some(row => row.match) ? await readBody(request, 8192) : {};
    } catch (error) {
      const status = [400, 413].includes(error.statusCode) ? error.statusCode : 400;
      return json(response, status, status === 413 ? { error: '請求內容過大', code: 'REQUEST_TOO_LARGE', admission: 'refused' } : { error: 'JSON 格式錯誤' });
    }
    const result = await dispatch({ method, path, body }, handler);
    return result?.status === 404 && result.body?.error?.endsWith('_not_registered') ? json(response, result.status, result.body) : result;
  }
  return { lookup, dispatch, request, stats: () => ({ mode: currentMode(), ...counters, records: records.slice(),
    writeAuthority: { refused: writeAudit.refused, wouldRefuse: writeAudit.wouldRefuse, lost: writeAudit.lost, records: writeAudit.records.slice() } }) };
}
export const commandGate = createCommandGate();
