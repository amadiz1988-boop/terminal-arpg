// G8L-211 P-ASYNC-Q (design v3.2 §2.8, §7.2 row Q; DECISIONS「W2 fix10 首次受理 2 句」「W2 冪等重送的 SQL 邊界」):
// a player command is accepted with one SQL call. queueOwnershipCommand registers the push (W2-A), writes once
// (INSERT IGNORE …; SELECT ROW_COUNT(), LAST_INSERT_ID();) and builds the first view in memory. Only ROW_COUNT 0 (a resend or an id
// collision) pays the one admission read of W2. The rollout gate is a shared cache. Equip/unequip, item, card, stat,
// skill and dialog take the audit revision from the push mirror. Offline: the real dashboard.mjs source runs under
// node:vm with the real W2 command-result-push against an in-memory command table; no Dashboard, DB or runtime.
import { commandWriteGrant, enqueueCommand, registeredQueue, withRegisteredCommand } from './fixtures/command-gate-runtime.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { createServerAgentStatQueue } from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { ITEM_ACTIONS } from '../ops/ro-stack/command-table.mjs';
import { createSessionCapabilityCache } from '../ops/ro-stack/session-capability-cache.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { createCommandResultPush, buildCommandView, commandViewSql, parseCommandViewRows, STATIC_RECEIPT_ACTIONS } from '../ops/ro-stack/command-result-push.mjs';
import { activeRequestIntent, requestIntent, withRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { EMOTION_ACTIONS } from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { databaseQueueFull } from '../ops/ro-stack/dashboard-query-monitor.mjs';
import { assertHandlerNativeWaitAllowed, runWithHandlerNativeWaitContext, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const source = read('../ops/ro-stack/dashboard.mjs') + '\n' + read('../ops/ro-stack/social-chat.mjs') + '\n' + read('../ops/ro-stack/character-query.mjs');
const rolloutModule = await import('../ops/ro-stack/persistent-agent/rollout-gate.mjs');
function between(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
function fn(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
// Same constructor as dashboard.mjs (the 5th argument is the W2 admission mark).
class HttpError extends Error {
  constructor(statusCode, message, retryAfter = 0, publicCode = '', admission = '') {
    super(message); this.statusCode = statusCode; this.retryAfter = retryAfter; this.publicCode = publicCode;
    if (admission) this.admission = admission;
  }
}
const hash = (action, cid, revision, payload) => createHash('sha256').update(`${action}\0${cid}\0${revision}\0${payload}`).digest('hex');
const unquote = (text) => text.replaceAll("''", "'");
const hex = (text) => Buffer.from(String(text ?? ''), 'utf8').toString('hex').toUpperCase();
const INSERT = /^INSERT IGNORE INTO persistent_agent_command \(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at\) VALUES ([\s\S]+?);\s*SELECT ROW_COUNT\(\), LAST_INSERT_ID\(\);\s*$/;
const ADMISSION_READ = /^SELECT c\.command_id,[\s\S]*,c\.payload_hash,s\.account_id FROM persistent_agent_command c LEFT JOIN persistent_agent_state s ON s\.char_id=c\.char_id WHERE c\.command_id IN \('([0-9a-f-]{36})'\) LIMIT 1;$/;

// In-memory command table that answers exactly the statements Dashboard sends: the accept write (ROW_COUNT + seq)
// and the W2 admission read (commandViewSql admission:true). Anything else is UNEXPECTED_SQL, like an unknown command.
function memoryDb({ charId = 7, accountId = 1, revision = 5, state = true, receiptActions = [] } = {}) {
  const db = { calls: [], rows: new Map(), state: new Map(state ? [[charId, { accountId, revision, epoch: 'e1' }]] : []), events: [],
    accounts: new Map([[charId, accountId], [8, 2]]), insertResult: null, lastInsertSeq: 0 };
  // Shared view: receipt at 8, seq at 9, safe intent hex at 10; admission appends hash / owner at 11 / 12.
  db.viewText = (id) => {
    const r = db.rows.get(id), payload = JSON.parse(r.payload);
    const intent = ['world_map_teleport', 'stop_farm'].includes(r.action)
      ? Object.fromEntries(['intentVersion', 'kind', 'nextFarmMap'].map(key => [key, payload[key] ?? null])) : null;
    return [r.commandId, r.charId, r.action, r.expectedRevision, r.status, r.reasonCode ?? '', r.resultingRevision ?? '',
      r.confirmedAt ?? '', receiptActions.includes(r.action) || STATIC_RECEIPT_ACTIONS.includes(r.action) ? hex(r.resultJson) : '',
      r.seq ?? '', intent ? hex(JSON.stringify(intent)) : ''].join('\t');
  };
  db.view = (id, allowed = [...STATIC_RECEIPT_ACTIONS, ...receiptActions]) => {
    const [hit] = parseCommandViewRows(db.viewText(id));
    return buildCommandView(hit.row, hit.raw, allowed);
  };
  db.sql = async (statement) => {
    db.calls.push(statement);
    if (/^INSERT INTO persistent_agent_rollout_event/.test(statement)) { db.events.push(statement); return ''; }
    const m = INSERT.exec(statement);
    if (m) {
      const v = /^\('([0-9a-f-]{36})',(\d+),'([a-z_]+)','((?:[^']|'')*)','([0-9a-f]{64})',(\d+),'QUEUED',CURRENT_TIMESTAMP\(3\)\)$/.exec(m[1]);
      assert.ok(v, 'VALUES ' + m[1].slice(0, 120));
      if (db.insertResult) return db.insertResult(v[1]);
      if (db.rows.has(v[1])) return `0\t${db.lastInsertSeq}`;
      db.rows.set(v[1], { commandId: v[1], charId: Number(v[2]), action: v[3], payload: unquote(v[4]), hash: v[5],
        expectedRevision: Number(v[6]), status: 'QUEUED', seq: ++db.lastInsertSeq });
      return `1\t${db.lastInsertSeq}`;
    }
    const pre = /^SELECT c\.payload_hash FROM persistent_agent_command c JOIN persistent_agent_state s ON s\.char_id=c\.char_id WHERE c\.command_id='([0-9a-f-]{36})' AND c\.char_id=(\d+) AND s\.account_id=(\d+) LIMIT 1;$/.exec(statement);
    if (pre) {
      const r = db.rows.get(pre[1]);
      return r && r.charId === Number(pre[2]) && db.accounts.get(r.charId) === Number(pre[3]) ? r.hash : '';
    }
    const a = ADMISSION_READ.exec(statement);
    if (a) {
      assert.equal(statement, commandViewSql({ ids: [a[1]], admission: true, receiptActions: [...STATIC_RECEIPT_ACTIONS, ...receiptActions] }));
      const r = db.rows.get(a[1]);
      return r ? [db.viewText(a[1]), r.hash, db.accounts.get(r.charId) ?? ''].join('\t') : '';
    }
    throw new Error('UNEXPECTED_SQL ' + statement.slice(0, 160));
  };
  return db;
}

function rolloutStub(result = { allowed: true, reason: null }, onRead = () => {}) {
  const gate = { reads: 0, async read() { gate.reads += 1; onRead(); return result; }, allow() {} };
  return gate;
}

// queueOwnershipCommand and its helpers, from the dashboard.mjs source, wired to the memory DB and the real W2 push.
function qoc({ db = memoryDb(), gated = [], rollout = rolloutStub(), receiptActions = [], healthy = true, sessionCapabilities } = {}) {
  const spies = { wakes: 0, expect: 0, cleared: 0, views: 0, published: [] };
  const mirror = (cid) => db.state.has(cid) ? ({ epoch: db.state.get(cid).epoch, f: { owner: 'SERVER_AGENT', rev: db.state.get(cid).revision } }) : null;
  const relay = { healthy, position: mirror }, live = { mirror };
  const broker = { settings: {}, byCharacter: new Map(), relay, live, publish: (frame) => spies.published.push(frame),
    expectWake() { spies.expect += 1; }, clearWake() { spies.cleared += 1; } };
  const allowed = [...STATIC_RECEIPT_ACTIONS, ...receiptActions];
  const push = createCommandResultPush({ sql: db.sql, broker, resultWake: { listen: () => () => {} },
    conflictError: () => new HttpError(409, 'idempotency_conflict', 0, 'idempotency_conflict'), receiptActions: allowed, log: () => {} });
  const context = {
    HttpError, createHash, randomUUID, Number, String, JSON, Set, Map, Object, Symbol, structuredClone, allocationPayload, SERVER_AGENT_OWNER,
    stateSseBroker: broker, commandResultPush: push, activeRequestIntent, buildCommandView, commandWriteGrant, enqueueCommand, sessionCapabilities,
    farmOperations: { assertCurrent() {}, recordActivation() {} }, AUCTION_ACTIONS: {}, CHAT_ACTIONS, VOICE_ACTION, EMOTION_ACTIONS,
    ownershipActions: new Set(['service_storage_deposit', 'equip_item', 'unequip_item', 'use_item', 'allocate_stat_point', 'world_map_teleport', 'service_job_change', ...gated, ...receiptActions]),
    rolloutGatedActions: new Set(['world_map_teleport', ...gated]), runtimeMode: 'production', nativeSupplyPolicyCommandEnabled: false,
    commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    isKafraAction: (a) => a === 'service_storage_deposit', isGachaAction: () => false, sql: db.sql, databaseQueueFull,
    normalizeKafraPayload: (body) => ({ npcName: 'Kafra', targetMap: 'g8l_hub', itemId: Number(body.itemId), quantity: Number(body.quantity) }),
    readKafraSnapshot: async () => { spies.kafraReads = (spies.kafraReads ?? 0) + 1; return {}; },
    validateKafraSelection: () => { if (spies.kafraStale) throw new Error('stale'); }, escapeSql: (text) => String(text).replaceAll("'", "''"),
    worldTree: { ownsAction: (action) => receiptActions.includes(action), actions: receiptActions },
    getOwnershipCommandView: async (_a, _c, id) => { spies.views += 1; return db.view(id); },
    readAgentStateRow: async () => { throw new Error('acceptance must not read the state row'); },
    recordRolloutEvent: async (_sql, event) => { db.events.push(event); },
    notifyPersistentAgentCommand: () => { spies.wakes += 1; },
    rolloutGate: rollout, readPersistentAgentRollout: async (...args) => rollout.read(...args.slice(1)),
  };
  assert.equal(context.commandWriteGrant, commandWriteGrant, 'QOC fixture uses the real request-bound grant');
  assert.equal(context.enqueueCommand, enqueueCommand, 'QOC fixture uses the real authority writer');
  const api = runInNewContext([
    fn('ownershipCommandReadback'),
    between('function buildAgentCommandInsertSql(', '\nawait sql(`CREATE TABLE IF NOT EXISTS web_sessions ('),
    '({queueOwnershipCommand, STATE_REVISION: typeof STATE_REVISION === "undefined" ? undefined : STATE_REVISION})',
  ].join('\n'), context);
  const rawQueue = api.queueOwnershipCommand;
  api.queueOwnershipCommand = registeredQueue(rawQueue);
  assert.notEqual(api.queueOwnershipCommand, rawQueue, 'QOC fixture enters the registered command scope');
  // Run as an HTTP command route does: inside the request intent (W2 payload hash = the HTTP body).
  const accept = (account, body, resolved, httpBody = { ...resolved, commandId: body.commandId, action: body.action }, { resend = false } = {}) =>
    withRequestIntent(requestIntent(account, httpBody, '/api/item-action', { resend }), () => api.queueOwnershipCommand(account, 7, body, resolved));
  return { db, spies, rollout, push, relay, live, accept, ...api };
}
const account = { accountId: 1, characterId: 7 };
const equipBody = (extra = {}) => ({ action: 'equip_item', commandId: randomUUID(), ...extra });
const equipPayload = { itemId: 2301, inventoryIndex: 3, inventoryGeneration: 9 };
const SELECTS = (calls) => calls.filter((s) => /^\s*SELECT\b/i.test(s) || /;\s*SELECT\s+(?!ROW_COUNT\(\))/i.test(s));

test('Q1 fresh accept: 1 SQL call and no read; the memory view equals the stored row view field by field', async () => {
  const h = qoc();
  const body = equipBody({ expectedRevision: 5 });
  const command = await h.accept(account, body, equipPayload);
  assert.equal(h.db.calls.length, 1, h.db.calls.join('\n'));
  assert.match(h.db.calls[0], INSERT);
  assert.deepEqual(SELECTS(h.db.calls), [], 'no command/state table read after the INSERT');
  assert.deepEqual(command, h.db.view(body.commandId));
  assert.equal(command.status, 'QUEUED');
  assert.equal(h.push.has(7, body.commandId), true, 'registered for the result push before the INSERT');
  assert.deepEqual([h.spies.wakes, h.spies.expect], [1, 1]);
});

test('Q2 memory revision: the audit revision comes from the push mirror, 1 write call, no state-table read', async () => {
  const h = qoc({ db: memoryDb({ revision: 41 }) });
  assert.equal(typeof h.STATE_REVISION, 'symbol');
  const body = equipBody({ expectedRevision: h.STATE_REVISION });
  const command = await h.accept(account, body, equipPayload);
  assert.equal(h.db.calls.length, 1, h.db.calls.join('\n'));
  assert.equal(command.expectedRevision, 41);
  assert.equal(h.db.rows.get(body.commandId).expectedRevision, 41);
  assert.deepEqual(command, h.db.view(body.commandId));
});

test('Q3 a resend (ROW_COUNT 0) pays the one W2 admission read and gets the stored row, even after the mirror moved', async () => {
  const h = qoc({ db: memoryDb({ revision: 3 }) });
  const body = equipBody({ expectedRevision: h.STATE_REVISION });
  await h.accept(account, body, equipPayload);
  h.db.state.get(7).revision = 9;
  Object.assign(h.db.rows.get(body.commandId), { status: 'CONFIRMED', resultingRevision: 4 });
  const calls = h.db.calls.length;
  const again = await h.accept(account, { ...body }, equipPayload);
  assert.equal(h.db.calls.length - calls, 2, 'INSERT IGNORE + one admission read');
  assert.match(h.db.calls.at(-1), ADMISSION_READ);
  assert.equal(h.db.rows.size, 1);
  assert.equal(again.status, 'CONFIRMED');
  assert.equal(again.expectedRevision, 3);
  assert.equal(h.spies.wakes, 2, 'PK-N1: a resend hints Native once more (its row may still be QUEUED); it stores nothing');
});

test('Q4 the same id with another body is 409 idempotency_conflict and changes nothing', async () => {
  const h = qoc();
  const body = equipBody({ expectedRevision: h.STATE_REVISION });
  await h.accept(account, body, equipPayload);
  await assert.rejects(h.accept(account, { ...body }, { ...equipPayload, inventoryIndex: 4 }),
    (error) => error.statusCode === 409 && error.message === 'idempotency_conflict');
  assert.equal(h.db.rows.size, 1);
  assert.equal(JSON.parse(h.db.rows.get(body.commandId).payload).inventoryIndex, 3);
  // Outside a request intent (trusted server callers) the hash still binds action, character, revision and payload.
  const client = equipBody({ expectedRevision: 5 });
  await h.queueOwnershipCommand(account, 7, client, equipPayload);
  assert.equal(h.db.rows.get(client.commandId).hash, hash('equip_item', 7, 5, JSON.stringify(equipPayload)));
  await assert.rejects(h.queueOwnershipCommand(account, 7, { ...client, expectedRevision: 6 }, equipPayload), /idempotency_conflict/);
});

test('Q5 an id stored by another character is 409; a missing or unhealthy mirror is a refused 503 with zero SQL', async () => {
  const h = qoc();
  const id = randomUUID();
  h.db.rows.set(id, { commandId: id, charId: 8, action: 'equip_item', payload: '{}', hash: 'x'.repeat(64), expectedRevision: 1, status: 'QUEUED' });
  await assert.rejects(h.accept(account, equipBody({ commandId: id, expectedRevision: h.STATE_REVISION }), equipPayload),
    (error) => error.statusCode === 409 && error.message === 'idempotency_conflict');
  assert.equal(h.db.rows.get(id).charId, 8);
  assert.equal(h.push.has(7, id), false, 'the losing observation is not kept');
  for (const harness of [qoc({ db: memoryDb({ state: false }) }), qoc({ healthy: false })]) {
    await assert.rejects(harness.accept(account, equipBody({ expectedRevision: harness.STATE_REVISION }), equipPayload),
      (error) => error.statusCode === 503 && error.message === '系統狀態暫時無法讀取，已停止操作以保護角色' && error.admission === 'refused');
    assert.equal(harness.db.calls.length, 0);
    assert.equal(harness.spies.wakes, 0);
  }
});

test('Q6 a freshly accepted receipt action carries receipt:null like the stored row view, still 1 call', async () => {
  const h = qoc();
  const body = { action: 'service_job_change', commandId: randomUUID(), expectedRevision: 5 };
  const command = await h.accept(account, body, { targetJobId: 1 });
  assert.equal(h.db.calls.length, 1, h.db.calls.join('\n'));
  assert.equal(command.receipt, null);
  assert.deepEqual(command, h.db.view(body.commandId));
});

test('Q7 a gated action reads the shared rollout gate and no rollout SQL', async () => {
  const h = qoc();
  await h.accept(account, { action: 'world_map_teleport', commandId: randomUUID(), expectedRevision: 5 }, { kind: 'town', mapId: 'prontera' });
  assert.equal(h.rollout.reads, 1);
  assert.equal(h.db.calls.length, 1, h.db.calls.join('\n'));
  const denied = qoc({ rollout: rolloutStub({ allowed: false, reason: 'emergency_disabled' }) });
  await assert.rejects(denied.accept(account, { action: 'world_map_teleport', commandId: randomUUID(), expectedRevision: 5 }, { kind: 'town' }),
    (error) => error.statusCode === 403 && error.message === 'emergency_disabled');
  assert.equal(denied.db.rows.size, 0);
});

test('Q8 a ROW_COUNT that is neither 0 nor 1 never yields a memory view: the W2 admission read decides', async () => {
  const h = qoc();
  const body = equipBody({ expectedRevision: 5 });
  h.db.insertResult = (id) => {
    h.db.rows.set(id, { commandId: id, charId: 7, action: 'equip_item', payload: '{}', hash: 'y'.repeat(64), expectedRevision: 5, status: 'QUEUED' });
    return '';
  };
  await assert.rejects(h.accept(account, body, equipPayload), (error) => error.statusCode === 409);
  assert.match(h.db.calls.at(-1), ADMISSION_READ);
  const failing = qoc();
  failing.db.insertResult = () => { throw new Error('write failed'); };
  const id = randomUUID();
  await assert.rejects(failing.accept(account, equipBody({ commandId: id, expectedRevision: 5 }), equipPayload), /write failed/);
  assert.equal(failing.push.has(7, id), false, 'a failed INSERT unregisters its observation');
  assert.equal(failing.spies.wakes, 1, 'PK-N1: a failed INSERT may have committed, so Native is told to read');
});

test('Q9 the relay generation is checked again right before the INSERT: a new epoch is a refused 503 and no write', async () => {
  const db = memoryDb();
  const h = qoc({ db });
  // The relay re-synced (new epoch) between the mirror read at the top and the INSERT, e.g. during an await.
  const first = h.live.mirror;
  let reads = 0;
  h.live.mirror = (cid) => { const m = first(cid); reads += 1; return reads === 1 ? m : { ...m, epoch: 'e2' }; };
  await assert.rejects(h.accept(account, equipBody({ expectedRevision: h.STATE_REVISION }), equipPayload),
    (error) => error.statusCode === 503 && error.message === '系統狀態暫時無法讀取，已停止操作以保護角色' && error.admission === 'refused');
  assert.equal(db.rows.size, 0);
  assert.equal(db.calls.length, 0);
  assert.equal(h.spies.wakes, 0);
});

test('Q10 Kafra first attempt: no replay pre-read, 1 SQL call; a marked resend reads the owned admission row and gets the stored row', async () => {
  const h = qoc();
  const body = { action: 'service_storage_deposit', commandId: randomUUID(), expectedRevision: 5, itemId: 501, quantity: 2 };
  const first = await h.accept(account, body, undefined, { ...body });
  assert.equal(h.db.calls.length, 1, h.db.calls.join('\n'));
  assert.equal(first.status, 'QUEUED');
  // The world moved (the deposit ran): a resend must not be judged against the new snapshot.
  h.spies.kafraStale = true;
  Object.assign(h.db.rows.get(body.commandId), { status: 'CONFIRMED', resultingRevision: 6 });
  const calls = h.db.calls.length;
  const again = await withRequestIntent(requestIntent(account, { ...body }, '/api/item-action', { resend: true }),
    () => h.queueOwnershipCommand(account, 7, { ...body }));
  assert.equal(h.db.calls.length - calls, 1, 'one owner/hash admission read, no replay write');
  assert.match(h.db.calls[calls], ADMISSION_READ);
  assert.equal(again.status, 'CONFIRMED');
  assert.equal(h.db.rows.size, 1);
});

test('Q11 an unmarked copy of a stored Kafra command (page retry of its pending body) gets the stored row, not a refusal', async () => {
  // Independent review M1: the gacha page re-sends its pending body with the same id and no x-command-resend header.
  const h = qoc();
  const body = { action: 'service_storage_deposit', commandId: randomUUID(), expectedRevision: 5, itemId: 501, quantity: 2 };
  await h.accept(account, body, undefined, { ...body });
  Object.assign(h.db.rows.get(body.commandId), { status: 'CONFIRMED', resultingRevision: 6 });
  h.spies.kafraStale = true; // the deposit ran, so the old selection is stale now
  const calls = h.db.calls.length;
  const again = await h.accept(account, { ...body }, undefined, { ...body });
  assert.equal(again.status, 'CONFIRMED');
  assert.equal(h.db.calls.length - calls, 1, 'one owner/hash admission read, no replay write');
  assert.match(h.db.calls[calls], ADMISSION_READ);
  // A new id refused by the world pays that one lookup and stays a refusal; nothing is written.
  const fresh = { ...body, commandId: randomUUID() };
  await assert.rejects(h.accept(account, fresh, undefined, { ...fresh }), (error) => error.statusCode === 409);
  assert.equal(h.db.rows.has(fresh.commandId), false);
});

// ---- shared rollout gate (persistent-agent/rollout-gate.mjs)
function rolloutDb({ policy = [1, 1, 0, 3], allow = new Set(['1:7']) } = {}) {
  const db = { calls: [], policy, allow, missing: false };
  db.sql = async (statement) => {
    db.calls.push(statement);
    if (db.missing) throw new Error("Table 'x.persistent_agent_rollout_policy' doesn't exist");
    if (/FROM persistent_agent_rollout_policy/.test(statement)) return [...db.policy, '2026-10-18 00:00:00'].join('\t');
    const m = /account_id=(\d+) OR char_id=(\d+)/.exec(statement);
    return String([...db.allow].some((k) => k === `${m[1]}:${m[2]}` || k === `${m[1]}:*` || k === `*:${m[2]}`) ? 1 : 0);
  };
  return db;
}
function gate(db, options = {}) {
  assert.equal(typeof rolloutModule.createRolloutGate, 'function', 'createRolloutGate exported');
  let t = 1_000_000;
  const g = rolloutModule.createRolloutGate({ sql: db.sql, now: () => t, ...options });
  return { g, advance: (ms) => { t += ms; } };
}

// G8L-211 PK-W5: the 5 s policy TTL is gone; the policy is read once and again only on reload() (POST /api/internal/config-reload).
test('R1 policy is read once (time passing never re-reads it), again only on reload(); allowed (aid,cid) answers come from memory', async () => {
  const db = rolloutDb(), { g, advance } = gate(db);
  assert.equal((await g.read(1, 7)).allowed, true);
  assert.equal(db.calls.length, 2);
  for (let i = 0; i < 10; i += 1) assert.equal((await g.read(1, 7)).allowed, true);
  advance(3_600_000);
  assert.equal((await g.read(1, 7)).allowed, true);
  assert.equal(db.calls.length, 2);
  await g.reload();
  await g.read(1, 7);
  assert.equal(db.calls.length, 3);
  assert.match(db.calls[2], /FROM persistent_agent_rollout_policy/);
});

test('R2 emergency_disabled set in the DB takes effect on the explicit reload, not before', async () => {
  const db = rolloutDb(), { g, advance } = gate(db);
  await g.read(1, 7);
  db.policy = [1, 1, 1, 3];
  advance(3_600_000);
  assert.equal((await g.read(1, 7)).allowed, true);
  await g.reload();
  assert.deepEqual(await g.read(1, 7).then((r) => [r.allowed, r.reason]), [false, 'emergency_disabled']);
});

test('R3 "not allowlisted" is never cached; a policy revision change drops the cached allowlist', async () => {
  const db = rolloutDb({ allow: new Set() }), { g, advance } = gate(db);
  assert.equal((await g.read(1, 7)).reason, 'rollout_not_allowlisted');
  assert.equal((await g.read(1, 7)).reason, 'rollout_not_allowlisted');
  assert.equal(db.calls.length, 3, 'policy once, allowlist twice');
  db.allow.add('1:7');
  assert.equal((await g.read(1, 7)).allowed, true);
  db.allow.clear();
  db.policy = [1, 1, 0, 4];
  await g.reload();
  assert.equal((await g.read(1, 7)).reason, 'rollout_not_allowlisted');
});

test('R4 the allowlist cache keeps at most 4096 entries and drops the oldest', async () => {
  const db = rolloutDb({ allow: new Set(['*:0']) });
  db.sql = ((inner) => async (statement) => (/allowlist/.test(statement) ? (db.calls.push(statement), '1') : inner(statement)))(db.sql);
  const { g } = gate(db);
  for (let cid = 1; cid <= 4097; cid += 1) await g.read(1, cid);
  assert.equal(g.stats().allowed, 4096);
  const before = db.calls.length;
  await g.read(1, 4097);
  await g.read(1, 2);
  assert.equal(db.calls.length, before, 'newest entries still cached');
  await g.read(1, 1);
  assert.equal(db.calls.length, before + 1, 'the oldest entry was dropped');
});

test('R5 concurrent first reads share one policy read; bad identity and missing schema read nothing / are not cached', async () => {
  const db = rolloutDb(), { g } = gate(db);
  await Promise.all([g.read(1, 7), g.read(1, 7), g.read(1, 7)]);
  assert.equal(db.calls.filter((s) => /rollout_policy/.test(s)).length, 1);
  const calls = db.calls.length;
  assert.equal((await g.read(0, 7)).reason, 'rollout_identity_invalid');
  assert.equal(db.calls.length, calls);
  const gone = rolloutDb(); gone.missing = true;
  const { g: g2 } = gate(gone);
  assert.equal((await g2.read(1, 7)).reason, 'rollout_schema_unavailable');
  assert.equal((await g2.read(1, 7)).reason, 'rollout_schema_unavailable');
  assert.equal(gone.calls.length, 2);
});

test('R6 allow() seeds the Web-written allowlist row; requireEdenCourseA still uses the cached policy', async () => {
  const db = rolloutDb({ policy: [1, 0, 0, 3], allow: new Set() }), { g } = gate(db);
  await g.read(1, 7);
  g.allow(1, 9);
  const calls = db.calls.length;
  assert.equal((await g.read(1, 9)).allowed, true);
  assert.equal(db.calls.length, calls);
  assert.equal((await g.read(1, 9, { requireEdenCourseA: true })).reason, 'eden_course_a_disabled');
});

// ---- accept paths: no state-row read before the command
function itemPath(action, item = { itemId: 2301, inventoryIndex: 3, inventoryGeneration: 9, equippable: true, equipped: action === 'unequip' }) {
  const STATE = Symbol('state revision');
  const spies = { readAgentStateRow: 0, sql: 0, bodies: [] };
  const context = {
    HttpError, Number, String, Set, Map, Error, STATE_REVISION: STATE, runtimeMode: 'production', SERVER_AGENT_OWNER: 'SERVER_AGENT',
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, // #276's real guard API: outside an HTTP scope it is transparent
    ITEM_ACTIONS,
    instanceId: () => 'x', currentCharacterLiveSnapshot: async () => ({ serverAgentReadModel: true, inventory: [item], jobId: 0 }),
    findInventoryEntry: (rows) => rows[0], equipmentRestriction: () => null, isSupplyTravelItemBlocked: () => false,
    farmOperations: { owns: () => false }, sql: async () => { spies.sql += 1; return ''; },
    readAgentStateRow: async () => { spies.readAgentStateRow += 1; return { revision: 5 }; },
    queueOwnershipCommand: async (_a, _c, body, resolved) => { spies.bodies.push({ body, resolved }); return { commandId: 'c' }; },
  };
  return { spies, STATE, run: runInNewContext(`${fn('queueItemAction')}; queueItemAction`, context) };
}

test('A1 equip / unequip / use / card accept reads no state row and asks for the state revision', async () => {
  for (const action of ['equip', 'unequip', 'use']) {
    const p = itemPath(action);
    await p.run(account, { action, inventoryIndex: 3 });
    assert.equal(p.spies.readAgentStateRow, 0, action);
    assert.equal(p.spies.sql, 0, action);
    assert.equal(p.spies.bodies.length, 1, action);
    assert.equal(p.spies.bodies[0].body.expectedRevision, p.STATE, action);
  }
  const card = { STATE: Symbol('state revision'), spies: { readAgentStateRow: 0, bodies: [] } };
  const target = { itemId: 2301, inventoryIndex: 3, inventoryGeneration: 9 };
  const ctx = {
    inventoryRequestMatches: runInNewContext(`${fn('inventoryRequestMatches')}; inventoryRequestMatches`),
    HttpError, Number, String, Set, Map, Error, STATE_REVISION: card.STATE, runtimeMode: 'production', instanceId: () => 'x',
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, // #276's real guard API: outside an HTTP scope it is transparent
    ITEM_ACTIONS,
    currentCharacterLiveSnapshot: async () => ({ serverAgentReadModel: true, inventory: [{ itemId: 4001, inventoryIndex: 1 }, target] }),
    findInventoryEntry: (rows, _k, _b, index) => (Number.isNaN(index) ? rows[0] : rows.find((r) => r.inventoryIndex === index) ?? rows[0]),
    readAgentStateRow: async () => { card.spies.readAgentStateRow += 1; return { revision: 5 }; },
    queueOwnershipCommand: async (_a, _c, body) => { card.spies.bodies.push({ body }); return {}; },
  };
  await runInNewContext(`${fn('queueItemAction')}; queueItemAction`, ctx)(account, { action: 'card', inventoryIndex: 1, targetInventoryIndex: 3 });
  assert.equal(card.spies.readAgentStateRow, 0);
  assert.equal(card.spies.bodies[0].body.expectedRevision, card.STATE);
});

test('A2 skill point and NPC dialog accept read no state row', async () => {
  const STATE = Symbol('state revision');
  for (const [name, args] of [['queueServerAgentSkillPoint', [account, 28, {}]], ['queueServerAgentNpcDialog', [account, { action: 'next' }]]]) {
    let reads = 0, body = null;
    const run = runInNewContext(`${fn(name)}; ${name}`, {
      HttpError, Number, String, allocationPayload, STATE_REVISION: STATE, rAthenaNpcNamePattern: /^[A-Za-z0-9_ #]{1,31}$/,
      readAgentStateRow: async () => { reads += 1; return { revision: 5 }; },
      queueOwnershipCommand: async (_a, _c, b) => { body = b; return { commandId: 'c' }; },
    });
    await run(...args);
    assert.equal(reads, 0, name);
    assert.equal(body.expectedRevision, STATE, name);
  }
});

test('A3 stat accepts without reads, locks or waits; a resend returns the stored row and its allocation audit revision', async () => {
  const sessionCapabilities = createSessionCapabilityCache({ load: viewer => {
    assert.deepEqual(viewer, account, 'only the explicit fixture account/character is bound');
    return { controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', resident: true, rolloutAllowed: true };
  } });
  await sessionCapabilities.connect(account);
  assert.equal(sessionCapabilities.read({ ...account, accountId: 2 }), null);
  assert.equal(sessionCapabilities.read({ ...account, characterId: 8 }), null);
  const h = qoc({ db: memoryDb({ revision: 2 }), sessionCapabilities });
  const forbidden = () => { throw new Error('acceptance must not read, lock or wait'); };
  const queue = createServerAgentStatQueue({
    HttpError, baseStats: new Set(['str', 'agi', 'vit', 'int', 'dex', 'luk']), commandIdPattern: /^[0-9a-f-]{36}$/,
    withStatCommandLock: forbidden, sql: forbidden, getOwnershipCommand: forbidden,
    readAgentStateRow: forbidden, waitForResetCommand: forbidden, readConfirmedStatState: forbidden,
    queueOwnershipCommand: h.queueOwnershipCommand, STATE_REVISION: h.STATE_REVISION,
  });
  const violations = [];
  const stat = (body) => runWithHandlerNativeWaitContext({ mode: 'test', onViolation: (event) => violations.push(event) },
    () => withRequestIntent(requestIntent(account, body, '/api/status-point'), () => queue(account, body.stat, body)));
  const commandId = randomUUID();
  const first = await stat({ stat: 'str', commandId });
  assert.equal(first.command.status, 'QUEUED');
  assert.deepEqual([first.accepted, first.outcome], [true, 'PENDING']);
  assert.equal(h.db.calls.length, 1);
  Object.assign(h.db.rows.get(commandId), { status: 'CONFIRMED', resultingRevision: 3 });
  h.db.state.get(7).revision = 3;
  const again = await stat({ stat: 'str', commandId });
  assert.equal(again.command.status, 'CONFIRMED');
  assert.equal(again.command.expectedRevision, 0);
  assert.equal(h.db.rows.size, 1);
  await assert.rejects(stat({ stat: 'agi', commandId }), /idempotency_conflict/);
  const results = await Promise.all(Array.from({ length: 50 }, () => stat({ stat: 'str', commandId: randomUUID() })));
  assert.equal(results.filter((r) => r.command.status === 'QUEUED').length, 50);
  assert.equal(h.db.rows.size, 51);
  assert.deepEqual(violations, [], 'valid HTTP-scoped stat admission and resends must never enter a Native wait');
});

test('A4 the status-point and skill-point routes read session capability, not a world controller projection', () => {
  for (const route of ["'/api/status-point'", "'/api/skill-point'"]) {
    const start = source.indexOf(`url.pathname === ${route} && request.method === 'POST'`);
    assert.ok(start > 0, route);
    const block = source.slice(start, source.indexOf("\n    if (url.pathname === '", start + 10));
    assert.doesNotMatch(block, /readCharacterControllerStatus\(/, route);
    assert.doesNotMatch(block, /commandControllerStatus\(/, route);
    assert.match(block, /sessionCapabilities\.read\(account\)/, route);
  }
});

test('A6 job-change dialog and resume route from the Native mirror and take the mirror revision: no controller or state-row SQL', async () => {
  const STATE = Symbol('state revision');
  const bodies = [];
  const forbidden = (name) => async () => { throw new Error(`${name} must not run on acceptance`); };
  const run = runInNewContext(`${fn('queueJobChangeAction')}\n${fn('queueServerAgentJobChange')}\nqueueJobChangeAction`, {
    HttpError, Number, String, Error, STATE_REVISION: STATE, SERVER_AGENT_OWNER: 'SERVER_AGENT', runtimeMode: 'production',
    instanceId: () => 'x', currentCharacterLiveSnapshot: async () => ({ map: 'iz_ac01' }),
    commandControllerStatus: () => ({ available: true, controller: 'SERVER_AGENT', source: 'mirror' }),
    readCharacterControllerStatus: forbidden('readCharacterControllerStatus'), readAgentStateRow: forbidden('readAgentStateRow'),
    firstJobContent: { academy: { npcName: 'Academy', map: 'iz_ac01' } },
    queueOwnershipCommand: async (_a, _c, body) => { bodies.push(body); return { commandId: body.commandId, status: 'QUEUED' }; },
  });
  for (const input of [{ action: 'next' }, { action: 'select', choice: 2 }, { action: 'close' }]) {
    await run(account, { ...input, commandId: randomUUID() });
  }
  assert.ok(bodies.length >= 3, 'every dialog step queued a command');
  for (const body of bodies) assert.equal(body.expectedRevision, STATE);
});

test('A7 the npc-dialog POST route reads the controller from the Native mirror, not readCharacterControllerStatus', () => {
  const start = source.indexOf("url.pathname === '/api/npc-dialog' && request.method === 'POST'");
  assert.ok(start > 0);
  const block = source.slice(start, source.indexOf("\n    if (url.pathname === '", start + 10));
  assert.doesNotMatch(block, /readCharacterControllerStatus\(/);
  assert.match(block, /commandControllerStatus\(/);
});

test('A5 controller is memory-only and unavailable for a missing or disconnected mirror', async () => {
  const make = (mirror, healthy = true) => runInNewContext(`${fn('commandControllerStatus')}; commandControllerStatus`, {
    stateSseBroker: { relay: { healthy, position: () => mirror }, live: { mirror: () => mirror } },
    readAgentStateRow: () => { throw new Error('no DB fallback'); },
  });
  const live = {epoch: 'current', f: {owner: 'SERVER_AGENT', rev: 12}};
  assert.deepEqual([make(live)(account).available, make(live)(account).controller], [true, 'SERVER_AGENT']);
  assert.equal(make(null)(account).available, false);
  assert.equal(make(live, false)(account).available, false);
});

test('M1 migration 018 adds command_seq (AUTO_INCREMENT, unique, queued index) and the two state columns; rollback removes them', () => {
  const up = '../ops/ro-stack/sql/018-persistent-agent-command-seq.sql', down = '../ops/ro-stack/sql/rollback/018-persistent-agent-command-seq-rollback.sql';
  assert.ok(existsSync(new URL(up, import.meta.url)), '018 migration');
  assert.ok(existsSync(new URL(down, import.meta.url)), '018 rollback');
  const [upText, downText] = [read(up), read(down)];
  assert.match(upText, /SET SESSION lock_wait_timeout=\d+;/);
  assert.match(upText, /ALTER TABLE `persistent_agent_command`\s+ADD COLUMN IF NOT EXISTS `command_seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,\s+ADD UNIQUE KEY IF NOT EXISTS `uk_agent_command_seq` \(`command_seq`\),\s+ADD KEY IF NOT EXISTS `ix_agent_command_queued_seq` \(`command_status`, `command_seq`\),\s+ALGORITHM=INPLACE, LOCK=SHARED;/);
  assert.match(upText, /ALTER TABLE `persistent_agent_state`\s+ADD COLUMN IF NOT EXISTS `supply_config_revision` BIGINT UNSIGNED NOT NULL DEFAULT 0,\s+ADD COLUMN IF NOT EXISTS `control_authority` VARCHAR\(16\) NOT NULL DEFAULT 'PLAYER_DIRECTED',\s+ALGORITHM=INSTANT;/);
  assert.match(downText, /DROP COLUMN IF EXISTS `command_seq`/);
  assert.match(downText, /DROP COLUMN IF EXISTS `supply_config_revision`/);
  assert.match(downText, /DROP COLUMN IF EXISTS `control_authority`/);
  const manifest = JSON.parse(read('../ops/ro-stack/sql/project-schema-sources.json'));
  const drift = (kind, table, column) => manifest.knownDrift.some((d) => d.kind === kind && d.table === table && d.columns.includes(column) && d.pendingProduction);
  assert.ok(drift('COLUMN', 'persistent_agent_command', 'command_seq'));
  assert.ok(drift('INDEX', 'persistent_agent_command', 'uk_agent_command_seq'));
  assert.ok(drift('INDEX', 'persistent_agent_command', 'ix_agent_command_queued_seq'));
  assert.ok(drift('COLUMN', 'persistent_agent_state', 'supply_config_revision'));
  assert.ok(drift('COLUMN', 'persistent_agent_state', 'control_authority'));
});

test('M2 migration helpers decode same-batch count/seq and admission seq/intent/hash/owner offsets offline', async () => {
  // Evaluate only these two helper declarations, never the migration's setup, imports or main program.
  const migration = read('./test-command-seq-migration.mjs');
  const start = migration.indexOf('async function accept('), end = migration.indexOf('\nasync function setup(', start);
  assert.ok(start >= 0 && end > start);
  const build = runInNewContext(`${fn('buildAgentCommandInsertSql')}; buildAgentCommandInsertSql`, {
    commandWriteGrant, enqueueCommand, escapeSql: String, isKafraAction: () => false, isGachaAction: () => false,
    CHAT_ACTIONS, EMOTION_ACTIONS, AUCTION_ACTIONS: {},
  });
  const helpers = runInNewContext(`${migration.slice(start, end)}; ({ accept, replay })`, {
    fixtureHash: hash, parseCommandViewRows,
    replaySql: (commandId) => commandViewSql({ ids: [commandId], admission: true }),
    web: { buildAgentCommandInsertSql: (...args) => withRegisteredCommand(args[2], () => build(...args)) },
  });
  const commandId = randomUUID(), payloadHash = hash('equip_item', 7, 5, '{}');
  const accepted = await helpers.accept({ query: async statement => {
    assert.match(statement, /; SELECT ROW_COUNT\(\), LAST_INSERT_ID\(\);$/);
    return [[{ affectedRows: 1 }, [['1', '73']]]];
  } }, commandId, 7, 'equip_item', '{}', 5);
  assert.equal(accepted.scalar, '1');
  assert.equal(accepted.seq, 73);
  assert.deepEqual([accepted.parts, accepted.sets], [2, 1]);
  const duplicate = await helpers.accept({ query: async () => [[{ affectedRows: 0 }, [['0', '999']]]] }, commandId, 7, 'equip_item', '{}', 5);
  assert.equal(duplicate.scalar, '0');
  assert.equal(duplicate.seq, null, 'a duplicate cannot reuse the session-stale LAST_INSERT_ID');
  const scalarOnly = await helpers.accept({ query: async () => [[{ affectedRows: 1 }, [['1']]]] }, commandId, 7, 'equip_item', '{}', 5);
  assert.equal(scalarOnly.scalar, null, 'the opt-in same-batch result must have exactly two columns');
  assert.equal(scalarOnly.seq, null);
  const columns = [commandId, '7', 'equip_item', '5', 'QUEUED', '', '', '', '', '73', hex('{"intentVersion":2,"kind":"farm"}'), payloadHash, '1'];
  const c = { query: async statement => {
    assert.equal(statement, commandViewSql({ ids: [commandId], admission: true }));
    return [[columns]];
  } };
  const row = await helpers.replay(c, commandId, 7, 1);
  assert.ok(row, 'matching character and owner must resolve the admission row');
  assert.equal(row.payload_hash, payloadHash);
  assert.equal(row.command_id, commandId);
  assert.equal(row.command_seq, 73);
  assert.equal(await helpers.replay(c, commandId, 8, 1), null);
  assert.equal(await helpers.replay(c, commandId, 7, 2), null);
  columns[12] = '';
  assert.equal(await helpers.replay(c, commandId, 7, 1), null);
});
