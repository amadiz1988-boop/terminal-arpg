// G8L-211 P-ASYNC-Q (design v3.2 §2.8, §7.2 row Q): a player command is accepted with one SQL call.
// queueOwnershipCommand writes the row and reads back ROW_COUNT() and that row in the same call; the rollout gate is
// a shared cache; the accept paths for equip/unequip, item use, card insert, stat, skill and NPC dialog read no state
// row first (the revision is taken from persistent_agent_state inside the INSERT). Offline: the real dashboard.mjs
// source runs under node:vm against an in-memory command table; no Dashboard, DB or runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { createServerAgentStatQueue } from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { EMOTION_ACTIONS } from '../ops/ro-stack/dashboard/emotion-contract.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const source = read('../ops/ro-stack/dashboard.mjs');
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
class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
const hash = (action, cid, revision, payload) => createHash('sha256').update(`${action}\0${cid}\0${revision}\0${payload}`).digest('hex');
const unquote = (text) => text.replaceAll("''", "'");
const VIEW_KEYS = ['commandId', 'charId', 'action', 'expectedRevision', 'status', 'reasonCode', 'resultingRevision', 'acceptedAt', 'confirmedAt'];

// In-memory persistent_agent_command / persistent_agent_state. It understands the accept call
// (INSERT IGNORE ... VALUES|SELECT ...; SELECT ROW_COUNT(), <row of that id>) and the plain state read.
function memoryDb({ charId = 7, accountId = 1, revision = 5, state = true } = {}) {
  const db = { calls: [], rows: new Map(), state: new Map(state ? [[charId, { accountId, revision }]] : []), events: [] };
  const rowText = (id, cid) => {
    const r = db.rows.get(id);
    if (!r || r.charId !== cid) return ['', '', '', '', '', '', '', '', '', ''];
    return [r.commandId, r.charId, r.action, r.expectedRevision, r.status, r.reasonCode ?? '', r.resultingRevision ?? '', r.acceptedAt ?? '', r.confirmedAt ?? '', r.hash];
  };
  db.view = (id) => { const r = db.rows.get(id); return r && Object.fromEntries(VIEW_KEYS.map((k) => [k, r[k] ?? null])); };
  db.sql = async (statement) => {
    db.calls.push(statement);
    if (/^INSERT INTO persistent_agent_rollout_event/.test(statement)) { db.events.push(statement); return ''; }
    if (/^SELECT char_id,account_id,agent_enabled/.test(statement)) {
      const cid = Number(/WHERE char_id=(\d+)/.exec(statement)[1]), s = db.state.get(cid);
      return s ? [cid, s.accountId, 1, 'SERVER_AGENT', 'SERVER_AGENT', 'PERSISTENT_IDLE', s.revision, 'ACTIVE', '', '', '', '', '', ''].join('\t') : '';
    }
    if (/^SELECT command_id FROM persistent_agent_command WHERE char_id=\d+ AND action='allocate_stat_point'/.test(statement)) {
      const row = [...db.rows.values()].find((r) => r.action === 'allocate_stat_point' && ['QUEUED', 'ACCEPTED'].includes(r.status));
      return row?.commandId ?? '';
    }
    const m = /^INSERT IGNORE INTO persistent_agent_command \(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at\) (VALUES|SELECT) ([\s\S]+?);\s*SELECT ROW_COUNT\(\)[\s\S]*?c\.command_id='([0-9a-f-]{36})' AND c\.char_id=(\d+)[^;]*;\s*$/.exec(statement);
    if (!m) throw new Error('UNEXPECTED_SQL ' + statement.slice(0, 160));
    const [, form, body, viewId, viewChar] = m;
    let row = null;
    if (form === 'VALUES') {
      const v = /^\('([0-9a-f-]{36})',(\d+),'([a-z_]+)','((?:[^']|'')*)','([0-9a-f]{64})',(\d+),'QUEUED',CURRENT_TIMESTAMP\(3\)\)$/.exec(body);
      assert.ok(v, 'VALUES ' + body.slice(0, 120));
      row = { commandId: v[1], charId: Number(v[2]), action: v[3], payload: unquote(v[4]), hash: v[5], expectedRevision: Number(v[6]) };
    } else {
      const v = /^'([0-9a-f-]{36})',s\.char_id,'([a-z_]+)','((?:[^']|'')*)',SHA2\(CONCAT\('([a-z_]+)',CHAR\(0\),s\.char_id,CHAR\(0\),s\.revision,CHAR\(0\),'((?:[^']|'')*)'\),256\),s\.revision,'QUEUED',CURRENT_TIMESTAMP\(3\) FROM persistent_agent_state s WHERE s\.char_id=(\d+)$/.exec(body);
      assert.ok(v, 'SELECT ' + body.slice(0, 160));
      assert.equal(v[2], v[4]); assert.equal(v[3], v[5]);
      const cid = Number(v[6]), s = db.state.get(cid);
      if (s) row = { commandId: v[1], charId: cid, action: v[2], payload: unquote(v[3]), hash: hash(v[2], cid, s.revision, unquote(v[3])), expectedRevision: s.revision };
    }
    let inserted = 0;
    if (row && !db.rows.has(row.commandId)) { db.rows.set(row.commandId, { ...row, status: 'QUEUED' }); inserted = 1; }
    return [inserted, ...rowText(viewId, Number(viewChar))].join('\t');
  };
  return db;
}

function rolloutStub(result = { allowed: true, reason: null }) {
  const gate = { reads: 0, async read() { gate.reads += 1; return result; }, allow() {} };
  return gate;
}

// queueOwnershipCommand and its helpers, from the dashboard.mjs source, wired to the memory DB.
function qoc({ db = memoryDb(), gated = [], rollout = rolloutStub(), receiptActions = [] } = {}) {
  const spies = { getOwnershipCommand: 0, readAgentStateRow: 0, wakes: 0, expect: 0, cleared: 0 };
  const context = {
    HttpError, createHash, randomUUID, Number, String, JSON, Set, Map, Object, Symbol,
    stateSseBroker: { expectWake() { spies.expect += 1; }, clearWake() { spies.cleared += 1; } },
    farmOperations: { assertCurrent() {}, recordActivation() {} }, AUCTION_ACTIONS: {}, CHAT_ACTIONS, VOICE_ACTION, EMOTION_ACTIONS,
    ownershipActions: new Set(['equip_item', 'unequip_item', 'use_item', 'allocate_stat_point', 'world_map_teleport', 'service_job_change', ...gated]),
    rolloutGatedActions: new Set(['world_map_teleport', ...gated]), runtimeMode: 'production', nativeSupplyPolicyCommandEnabled: false,
    commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    isKafraAction: () => false, isGachaAction: () => false, sql: db.sql, escapeSql: (text) => String(text).replaceAll("'", "''"),
    worldTree: { ownsAction: (action) => receiptActions.includes(action) },
    getOwnershipCommand: async (_a, _c, id) => { spies.getOwnershipCommand += 1; return { ...db.view(id), receipt: null }; },
    readAgentStateRow: async (cid) => { spies.readAgentStateRow += 1; const s = db.state.get(cid); return s ? { revision: s.revision } : null; },
    recordRolloutEvent: async (_sql, event) => { db.events.push(event); },
    notifyPersistentAgentCommand: () => { spies.wakes += 1; },
    rolloutGate: rollout, readPersistentAgentRollout: async (...args) => rollout.read(...args.slice(1)),
  };
  const api = runInNewContext([
    fn('parseOwnershipCommandRow'),
    between('function buildAgentCommandInsertSql(', '\n// P2I canonical job-commit'),
    '({queueOwnershipCommand, STATE_REVISION: typeof STATE_REVISION === "undefined" ? undefined : STATE_REVISION})',
  ].join('\n'), context);
  return { db, spies, rollout, ...api };
}
const account = { accountId: 1, characterId: 7 };
const equipBody = (extra = {}) => ({ action: 'equip_item', commandId: randomUUID(), ...extra });
const equipPayload = { itemId: 2301, inventoryIndex: 3, inventoryGeneration: 9 };

test('Q1 accept with a client revision: 1 SQL call, the view is the stored row, no follow-up reads', async () => {
  const h = qoc();
  const body = equipBody({ expectedRevision: 5 });
  const command = await h.queueOwnershipCommand(account, 7, body, equipPayload);
  assert.equal(h.db.calls.length, 1, h.db.calls.join('\n'));
  assert.equal(h.spies.getOwnershipCommand, 0);
  assert.deepEqual({ ...command }, h.db.view(body.commandId));
  assert.equal(command.status, 'QUEUED');
  assert.equal(h.db.rows.get(body.commandId).hash, hash('equip_item', 7, 5, JSON.stringify(equipPayload)));
  assert.equal(h.spies.wakes, 1);
});

test('Q2 accept with the state revision: 1 SQL call, revision and payload hash come from persistent_agent_state', async () => {
  const h = qoc({ db: memoryDb({ revision: 41 }) });
  assert.equal(typeof h.STATE_REVISION, 'symbol');
  const body = equipBody({ expectedRevision: h.STATE_REVISION });
  const command = await h.queueOwnershipCommand(account, 7, body, equipPayload);
  assert.equal(h.db.calls.length, 1, h.db.calls.join('\n'));
  assert.equal(h.spies.readAgentStateRow, 0);
  assert.equal(command.expectedRevision, 41);
  assert.equal(h.db.rows.get(body.commandId).hash, hash('equip_item', 7, 41, JSON.stringify(equipPayload)));
  assert.deepEqual({ ...command }, h.db.view(body.commandId));
});

test('Q3 resend of the same id and payload returns the stored row in the same 1 call, even after the revision moved', async () => {
  const h = qoc({ db: memoryDb({ revision: 3 }) });
  const body = equipBody({ expectedRevision: h.STATE_REVISION });
  await h.queueOwnershipCommand(account, 7, body, equipPayload);
  h.db.state.get(7).revision = 9;
  h.db.rows.get(body.commandId).status = 'CONFIRMED';
  h.db.rows.get(body.commandId).resultingRevision = 4;
  const calls = h.db.calls.length;
  const again = await h.queueOwnershipCommand(account, 7, { ...body }, equipPayload);
  assert.equal(h.db.calls.length - calls, 1);
  assert.equal(h.db.rows.size, 1);
  assert.equal(again.status, 'CONFIRMED');
  assert.equal(again.expectedRevision, 3);
  assert.equal(h.spies.cleared, 1, 'a terminal resend still ends its wake hint');
});

test('Q4 the same id with another payload is 409 idempotency_conflict and changes nothing', async () => {
  const h = qoc();
  const body = equipBody({ expectedRevision: h.STATE_REVISION ?? 5 });
  await h.queueOwnershipCommand(account, 7, body, equipPayload);
  await assert.rejects(h.queueOwnershipCommand(account, 7, { ...body }, { ...equipPayload, inventoryIndex: 4 }),
    (error) => error.statusCode === 409 && error.message === 'idempotency_conflict');
  assert.equal(h.db.rows.size, 1);
  assert.equal(JSON.parse(h.db.rows.get(body.commandId).payload).inventoryIndex, 3);
  const client = equipBody({ expectedRevision: 5 });
  await h.queueOwnershipCommand(account, 7, client, equipPayload);
  await assert.rejects(h.queueOwnershipCommand(account, 7, { ...client, expectedRevision: 6 }, equipPayload), /idempotency_conflict/);
});

test('Q5 an id already used by another character is 409; a missing state row is 409 agent_state_unavailable', async () => {
  const h = qoc();
  const id = randomUUID();
  h.db.rows.set(id, { commandId: id, charId: 8, action: 'equip_item', payload: '{}', hash: 'x'.repeat(64), expectedRevision: 1, status: 'QUEUED' });
  await assert.rejects(h.queueOwnershipCommand(account, 7, equipBody({ commandId: id, expectedRevision: h.STATE_REVISION ?? 5 }), equipPayload),
    (error) => error.statusCode === 409 && error.message === 'idempotency_conflict');
  assert.equal(h.db.rows.get(id).charId, 8);
  const empty = qoc({ db: memoryDb({ state: false }) });
  await assert.rejects(empty.queueOwnershipCommand(account, 7, equipBody({ expectedRevision: empty.STATE_REVISION }), equipPayload),
    (error) => error.statusCode === 409 && error.message === 'agent_state_unavailable');
  assert.equal(empty.db.rows.size, 0);
  assert.equal(empty.spies.wakes, 0);
});

test('Q6 a freshly accepted receipt action carries receipt:null like the stored row view, still 1 call', async () => {
  const h = qoc({ receiptActions: ['equip_item'] });
  const body = equipBody({ expectedRevision: 5 });
  const command = await h.queueOwnershipCommand(account, 7, body, equipPayload);
  assert.equal(h.db.calls.length, 1);
  assert.deepEqual({ ...command }, { ...h.db.view(body.commandId), receipt: null });
});

test('Q7 a gated action reads the shared rollout gate and no rollout SQL', async () => {
  const h = qoc();
  await h.queueOwnershipCommand(account, 7, { action: 'world_map_teleport', commandId: randomUUID(), expectedRevision: 5 }, { kind: 'town', mapId: 'prontera' });
  assert.equal(h.rollout.reads, 1);
  assert.equal(h.db.calls.length, 1, h.db.calls.join('\n'));
  const denied = qoc({ rollout: rolloutStub({ allowed: false, reason: 'emergency_disabled' }) });
  await assert.rejects(denied.queueOwnershipCommand(account, 7, { action: 'world_map_teleport', commandId: randomUUID(), expectedRevision: 5 }, { kind: 'town' }),
    (error) => error.statusCode === 403 && error.message === 'emergency_disabled');
  assert.equal(denied.db.rows.size, 0);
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

test('R1 policy is read at most once per 5 s; allowed (aid,cid) answers come from memory', async () => {
  const db = rolloutDb(), { g, advance } = gate(db);
  assert.equal((await g.read(1, 7)).allowed, true);
  assert.equal(db.calls.length, 2);
  for (let i = 0; i < 10; i += 1) assert.equal((await g.read(1, 7)).allowed, true);
  advance(4_999);
  assert.equal((await g.read(1, 7)).allowed, true);
  assert.equal(db.calls.length, 2);
  advance(2);
  await g.read(1, 7);
  assert.equal(db.calls.length, 3);
  assert.match(db.calls[2], /FROM persistent_agent_rollout_policy/);
});

test('R2 emergency_disabled set in the DB takes effect within 5 s, not before the policy is re-read', async () => {
  const db = rolloutDb(), { g, advance } = gate(db);
  await g.read(1, 7);
  db.policy = [1, 1, 1, 3];
  advance(4_000);
  assert.equal((await g.read(1, 7)).allowed, true);
  advance(1_001);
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
  advance(5_001);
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
    HttpError, Number, String, Set, Map, Error, STATE_REVISION: card.STATE, runtimeMode: 'production', instanceId: () => 'x',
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
      HttpError, Number, String, STATE_REVISION: STATE, rAthenaNpcNamePattern: /^[A-Za-z0-9_ #]{1,31}$/,
      readAgentStateRow: async () => { reads += 1; return { revision: 5 }; },
      queueOwnershipCommand: async (_a, _c, b) => { body = b; return { commandId: 'c' }; },
    });
    await run(...args);
    assert.equal(reads, 0, name);
    assert.equal(body.expectedRevision, STATE, name);
  }
});

test('A3 stat accept: no prior-row or state-row read before the INSERT; a resend keeps its revision and payload check', async () => {
  const h = qoc({ db: memoryDb({ revision: 2 }) });
  let priorReads = 0, stateReads = 0;
  const queue = createServerAgentStatQueue({
    HttpError, baseStats: new Set(['str', 'agi', 'vit', 'int', 'dex', 'luk']), commandIdPattern: /^[0-9a-f-]{36}$/,
    withStatCommandLock: (() => { let tail = Promise.resolve(); return (_id, op) => { const run = tail.then(op, op); tail = run.catch(() => {}); return run; }; })(),
    sql: h.db.sql,
    getOwnershipCommand: async (_a, _c, id) => { priorReads += 1; const v = h.db.view(id); if (!v) throw new HttpError(404, 'command_not_found'); return v; },
    readAgentStateRow: async () => { stateReads += 1; return { revision: h.db.state.get(7).revision }; },
    queueOwnershipCommand: h.queueOwnershipCommand, STATE_REVISION: h.STATE_REVISION,
    waitForResetCommand: async (_a, _c, id) => {
      const row = h.db.rows.get(id);
      if (row.status === 'QUEUED') {
        const s = h.db.state.get(7);
        if (row.expectedRevision === s.revision) Object.assign(row, { status: 'CONFIRMED', resultingRevision: ++s.revision });
        else Object.assign(row, { status: 'REJECTED', reasonCode: 'stale_revision' });
      }
      return h.db.view(id);
    },
  });
  const commandId = randomUUID();
  const first = await queue(account, 'str', { commandId });
  assert.equal(first.command.status, 'CONFIRMED');
  assert.equal(priorReads, 0, 'no prior getOwnershipCommand before the INSERT');
  assert.equal(stateReads, 0, 'no readAgentStateRow before the INSERT');
  const inserts = h.db.calls.filter((s) => s.startsWith('INSERT IGNORE')).length;
  assert.equal(inserts, 1);
  const again = await queue(account, 'str', { commandId });
  assert.equal(again.command.status, 'CONFIRMED');
  assert.equal(h.db.rows.size, 1);
  assert.equal(h.db.state.get(7).revision, 3, 'allocated once');
  await assert.rejects(queue(account, 'agi', { commandId }), /idempotency_conflict/);
  const results = await Promise.all(Array.from({ length: 50 }, () => queue(account, 'str', {})));
  assert.equal(results.filter((r) => r.command.status === 'CONFIRMED').length, 50);
});

test('A4 the status-point and skill-point routes read the controller from the Native mirror, not readCharacterControllerStatus', () => {
  for (const route of ["'/api/status-point'", "'/api/skill-point'"]) {
    const start = source.indexOf(`url.pathname === ${route} && request.method === 'POST'`);
    assert.ok(start > 0, route);
    const block = source.slice(start, source.indexOf("\n    if (url.pathname === '", start + 10));
    assert.doesNotMatch(block, /readCharacterControllerStatus\(/, route);
    assert.match(block, /commandControllerStatus\(/, route);
  }
});

test('A5 commandControllerStatus: mirror present = 0 SQL; no mirror = one state-row read; read error = unavailable', async () => {
  const make = (mirror, row, fail = false) => {
    let reads = 0;
    const run = runInNewContext(`${fn('commandControllerStatus')}; commandControllerStatus`, {
      Number, String, SERVER_AGENT_OWNER: 'SERVER_AGENT', OPENKORE_OWNER: 'OPENKORE',
      stateSseBroker: { relay: { mirror: () => mirror } },
      agentStateSchemaUnavailable: () => false,
      readAgentStateRow: async () => { reads += 1; if (fail) throw new Error('DB down'); return row; },
    });
    return { run, reads: () => reads };
  };
  const m = make({ f: { owner: 'SERVER_AGENT', rev: 12 } }, null);
  assert.deepEqual(await m.run(account).then((s) => [s.available, s.controller]), [true, 'SERVER_AGENT']);
  assert.equal(m.reads(), 0);
  const d = make(null, { controlOwner: 'SERVER_AGENT', revision: 3 });
  assert.deepEqual(await d.run(account).then((s) => [s.available, s.controller]), [true, 'SERVER_AGENT']);
  assert.equal(d.reads(), 1);
  const o = make(null, null);
  assert.equal((await o.run(account)).controller, 'OPENKORE');
  const e = make(null, null, true);
  assert.deepEqual(await e.run(account).then((s) => [s.available, s.unavailableReason]), [false, 'agent_status_unavailable']);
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
