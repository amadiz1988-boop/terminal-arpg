import { commandWriteGrant, enqueueCommand, registeredQueue } from './fixtures/command-gate-runtime.mjs';
// W2 fix9: source/API regressions only. No runtime, DB connection or Native executor.
// Execute the production admission and enqueue code; SQL only models PK uniqueness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { createItemActionAdmission, isPlayerCommandRoute } from '../ops/ro-stack/item-action-admission.mjs';
import { AUCTION_ACTIONS, auctionCommandRequest } from '../ops/ro-stack/dashboard/auction-contract.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { EMOTION_ACTIONS } from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { isGachaAction, normalizeGachaIntent, admitGachaIntent } from '../ops/ro-stack/gacha-transaction.mjs';
import { buildCommandView, createCommandResultPush, commandViewSql } from '../ops/ro-stack/command-result-push.mjs';
import { WEB_OWN_ACTIONS } from '../ops/ro-stack/web-own-command-executor.mjs';
import { activeRequestIntent, requestIntent, withRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { createCommandReplay } from '../ops/ro-stack/command-replay.mjs';
import * as intentModule from '../ops/ro-stack/command-request-intent.mjs';
import { admissionVerdict } from '../ops/ro-stack/command-admission-mark.mjs';
import { recordRolloutEvent } from '../ops/ro-stack/persistent-agent/rollout-gate.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { createCommandAdmission, allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { createSessionCapabilityCache } from '../ops/ro-stack/session-capability-cache.mjs';
// What the production sql()/live-snapshot read record in the request context (W2 fix11 m2): a refusal made
// after one of these may be the world answering because of an earlier copy; a refusal before them cannot.
const noteWorldRead = () => intentModule.noteWorldRead?.();
const noteWrite = () => intentModule.noteWrite?.();

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}
class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
const account = { accountId: 3, characterId: 7 };
const viewerOf = cid => Number(cid) === 8 ? 4 : account.accountId;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const plain = value => JSON.parse(JSON.stringify(value));
const cases = [
  ['item', 'use_item', { itemId: 501, inventoryIndex: 2, inventoryGeneration: 9 }],
  ['equipment', 'equip_item', { itemId: 1201, inventoryIndex: 3, inventoryGeneration: 9 }],
  ['stat', 'allocate_stat_point', { stat: 'str' }],
  ['skill', 'allocate_skill_point', { skillId: 1 }],
  ['gacha draw', 'service_gacha_draw', { machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v6', inventoryGeneration: 9 }],
  ['gacha redeem', 'service_gacha_redeem', { inventoryGeneration: 9 }],
  ['merchant', 'service_shop_buy', { npcName: 'Tool Dealer', targetMap: 'g8l_hub', itemId: 501, quantity: 1 }],
  ['kafra', 'service_storage_deposit', { itemId: 501, quantity: 1, inventoryIndex: 2, inventoryGeneration: 9 }],
  ['refine', 'service_refine_item', { inventoryIndex: 3, inventoryGeneration: 9, itemId: 1201 }],
  ['card synthesis', 'service_card_synthesis', { inventoryIndex: 4, inventoryGeneration: 9, itemId: 4001 }],
  ['auction', 'service_auction_buy', { listingId: 4, listingVersion: 2, expectedTotal: 20 }],
  ['mail', 'service_mail_claim', { attachments: [{ attachmentId: 4, version: 2, claimId: '123e4567-e89b-42d3-a456-000000000004' }] }],
];

function queueFixture() {
  const db = { rolloutEvents: 0, rows: new Map(), insertStatements: 0, inserts: 0, lastInsertId: 0, wakes: 0, registered: [], reads: 0, mutableReads: 0, queries: [], capCalls: 0, responseBytes: 0 };
  const read = async (viewer, cid, id) => {
    db.reads++;
    const row = db.rows.get(id);
    if (!row || row.charId !== cid || row.accountId !== viewer.accountId) throw new HttpError(404, 'command_not_found');
    return plain({ commandId: id, charId: row.charId, action: row.action, expectedRevision: row.expectedRevision,
      status: row.status, reasonCode: null, resultingRevision: row.status === 'CONFIRMED' ? 21 : null, receipt: null });
  };
  const executeSql = async query => {
    db.queries.push(query);
    if (query.startsWith('INSERT INTO persistent_agent_rollout_event')) { db.rolloutEvents++; return ''; }
    const id = query.match(/command_id='([^']+)'/)?.[1] ?? query.match(/c\.command_id IN \('([^']+)'\)/)?.[1];
    if (query.startsWith('SELECT c.command_id')) {
      db.reads++;
      const row = db.rows.get(id);
      if (!row) return '';
      if (query.includes('c.char_id=') && !query.includes(`c.char_id=${row.charId}`)) return '';
      if (query.includes('s.account_id=') && !query.includes(`s.account_id=${row.accountId}`)) return '';
      const columns = [id, row.charId, row.action, row.expectedRevision, row.status, '',
        row.status === 'CONFIRMED' ? 21 : '', '', '', row.seq,
        ['world_map_teleport', 'stop_farm'].includes(row.action) ? Buffer.from(JSON.stringify({
          intentVersion: row.payload?.intentVersion ?? null, kind: row.payload?.kind ?? null,
          nextFarmMap: row.payload?.nextFarmMap ?? null })).toString('hex') : ''];
      if (query.includes('c.payload_hash,s.account_id')) columns.push(row.hash, row.accountId);
      return columns.join('\t');
    }
    if (query.startsWith('SELECT payload_hash')) return db.rows.get(id)?.hash ?? '';
    if (query.startsWith('SELECT c.payload_hash')) {
      const row = db.rows.get(id);
      return row && query.includes(`c.char_id=${row.charId} `) && query.includes(`s.account_id=${row.accountId} `) ? row.hash : '';
    }
    assert.ok(query.startsWith('INSERT IGNORE INTO persistent_agent_command'), query);
    assert.ok(query.trimEnd().endsWith('SELECT ROW_COUNT(), LAST_INSERT_ID();'), 'the one write also reports affected rows and command_seq: ' + query);
    db.insertStatements++;
    const match = query.match(/VALUES \('([^']+)',(\d+),'([^']+)','([^']*)','([^']+)',(\d+),'QUEUED'/);
    assert.ok(match, query);
    if (!db.rows.has(match[1])) {
      db.inserts++;
      db.lastInsertId = db.inserts;
      db.rows.set(match[1], { commandId: match[1], charId: Number(match[2]), accountId: viewerOf(match[2]),
        action: match[3], payload: JSON.parse(match[4]), hash: match[5], expectedRevision: Number(match[6]), status: 'QUEUED', seq: db.lastInsertId });
      return `1\t${db.lastInsertId}`;
    }
    // MariaDB keeps the last successful insert ID after an ignored duplicate.
    return `0\t${db.lastInsertId}`;
  };
  const sql = async query => {
    noteWorldRead(); // the production sql() does this for every statement
    const value = await executeSql(query);
    if (!/^\s*SELECT\b/i.test(query)) noteWrite();
    db.responseBytes += Buffer.byteLength(String(value)); return value;
  };
  const mutable = () => { noteWorldRead(); db.mutableReads++; if (db.selectionGone) throw new HttpError(409, 'SELECTION_CHANGED'); return {}; };
  const commandResultPush = createCommandResultPush({ sql, broker: { clearWake() {}, byCharacter: new Map() } });
  const register = commandResultPush.register;
  commandResultPush.register = (cid, id, action) => { db.registered.push([cid, id]); return register(cid, id, action); };
  const bindings = [account, { accountId: 4, characterId: 8 }];
  const sessionCapabilities = createSessionCapabilityCache({ load: viewer => {
    assert.ok(bindings.some(bound => bound.accountId === viewer.accountId && bound.characterId === viewer.characterId), 'explicit session binding required');
    return { controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', resident: true, rolloutAllowed: true };
  } });
  const ready = Promise.all(bindings.map(viewer => sessionCapabilities.connect(viewer)));
  const ctx = {
    HttpError, createHash, randomUUID, AUCTION_ACTIONS, auctionCommandRequest, CHAT_ACTIONS, EMOTION_ACTIONS, VOICE_ACTION, sessionCapabilities,
    commandWriteGrant, enqueueCommand, allocationPayload, SERVER_AGENT_OWNER,
    activeRequestIntent, buildCommandView, ownershipCommandReadback: async (_account, _cid, command) => command,
    ownershipActions: new Set(cases.map(([, action]) => action)), rolloutGatedActions: new Set(),
    commandIdPattern: /^[0-9a-f-]{36}$/i, farmOperations: { assertCurrent() {} },
    isGachaAction, normalizeGachaIntent, admitGachaIntent,
    prepareGachaIntent: (action, body) => {
      if (db.gachaDisabled) throw new HttpError(503, 'GACHA_DISABLED');
      return normalizeGachaIntent(action, body);
    },
    readGachaEntry: async () => { mutable(); return { onHub: true, available: true, native: { revision: 20,
      inventoryGeneration: 9, admission: { service_gacha_draw: true, service_gacha_redeem: true },
      machines: { refine: { admission: { '1': true, '10': true } } } } }; },
    gachaLive: {}, jobChangeReaders: {},
    isKafraAction: action => action === 'service_storage_deposit',
    normalizeKafraPayload: body => ({ itemId: body.itemId, quantity: body.quantity, inventoryIndex: body.inventoryIndex, inventoryGeneration: body.inventoryGeneration }),
    readKafraSnapshot: async () => mutable(), validateKafraSelection: () => {},
    readRefineSnapshot: async () => mutable(), validateRefineIntent: (_snapshot, body) => body,
    readCardSynthesisSnapshot: async () => mutable(), validateCardSynthesisIntent: (_snapshot, body) => body,
    readMerchantSnapshot: async () => { mutable(); return { consistent: true, available: true, revision: 20, map: 'g8l_hub',
      shops: [{ npcName: 'Tool Dealer', targetMap: 'g8l_hub', shopType: 'NORMAL_ZENY', buy: [{ itemId: 501, maxQuantityPerCommand: 10 }], sell: [] }] }; },
    worldTree: { ownsAction: () => false }, sql, escapeSql: String,
    getOwnershipCommandView: (viewer, cid, id) => commandResultPush.readView(viewer, cid, id),
    getOwnershipCommand: read, recordRolloutEvent, // the real one: its INSERT is part of the conflict path
    stateSseBroker: { expectWake() {} }, notifyPersistentAgentCommand: () => { db.wakes++; },
    commandResultPush,
  };
  const rawQueue = runInNewContext(section('function buildAgentCommandInsertSql(', '\nawait sql(`CREATE TABLE IF NOT EXISTS web_sessions (') + '\nqueueOwnershipCommand', ctx);
  const queue = registeredQueue(async (...args) => { await ready; return rawQueue(...args); });
  const enqueue = async (action, payload, id = randomUUID(), viewer = account, { resend = false } = {}) => {
    const body = { action, commandId: id, expectedRevision: 20, ...payload };
    // Each call starts a fresh in-process admission instance: the test must prove
    // DB replay, not accidentally pass by returning the existing Promise cache.
    // Execute dashboard's actual wiring AND final HTTP boundary, not a test-only
    // replay shim. The action resolver/INSERT and result view are production too.
    const submitPlayerCommand = runInNewContext(section('const submitPlayerCommand = createItemActionAdmission(',
      '\nconst playerCommandCap =') + '\nsubmitPlayerCommand', {
      HttpError, createItemActionAdmission, createCommandReplay, commandResultPush,
      ownershipCommandReadback: ctx.ownershipCommandReadback,
    });
    const execute = runInNewContext('(async () => {' + section(
      '    const reply = account && isPlayerCommandRoute(url.pathname, request.method)', '\n  } catch (error)') + '\n})', {
      account: viewer, url: { pathname: `/api/ro/agents/${viewer.characterId}/ownership/commands` },
      request: { method: 'POST', headers: resend ? { 'x-command-resend': '1' } : {} }, response: {}, isPlayerCommandRoute, submitPlayerCommand, admissionVerdict,
      requestBody: async () => body, playerCommandCap: () => { db.capCalls++; if (db.capFull) throw new HttpError(429, 'PLAYER_COMMAND_RATE_LIMITED'); },
      dispatch: async () => ({ status: 202, data: { command: await queue(viewer, viewer.characterId, body, action === 'equip_item' ? payload : null) } }),
      json: (_response, status, data) => ({ status, data }),
    });
    return (await execute()).data.command;
  };
  return { db, enqueue, queue, commandResultPush };
}

// W2 fix10 SQL boundary (DECISIONS 2026-10-18 "W2 冪等重送的 SQL 邊界"): a first acceptance is one write
// (INSERT IGNORE keyed by commandId, affected rows reported in the same call); only a duplicate reads once
// more to fetch the original result; a refusal by an in-memory check never touches SQL.
const mutableCases = new Set(['merchant', 'refine', 'card synthesis']); // resolvers that re-read a changeable world
for (const [name, action, payload] of cases) {
  test(`actual enqueue ${name}: concurrent resend retains one durable UUID; each settled INSERT hints Native`, async () => {
    const f = queueFixture(), id = randomUUID();
    const replies = await Promise.all([f.enqueue(action, payload, id), f.enqueue(action, payload, id, account, { resend: true })]);
    assert.equal(f.db.inserts, 1);
    assert.equal(f.db.wakes, 2, 'PK-N1: the losing INSERT IGNORE (affected rows 0) hints too; it stores nothing');
    assert.ok(replies.every(reply => reply.commandId === id));
  });
  test(`actual enqueue ${name}: terminal replay (resend) does not re-admit or keep an observer`, async () => {
    const f = queueFixture(), id = randomUUID();
    await f.enqueue(action, payload, id);
    f.db.rows.get(id).status = 'CONFIRMED';
    const before = { rows: f.db.inserts, wakes: f.db.wakes, statements: f.db.insertStatements };
    const reply = await f.enqueue(action, payload, id, account, { resend: true });
    assert.equal(reply.status, 'CONFIRMED');
    assert.equal(f.db.inserts, before.rows, 'INSERT IGNORE affected no row');
    // PK-N1: a resend that reaches the INSERT hints once (its row may still be QUEUED); one that never writes does not.
    assert.equal(f.db.wakes - before.wakes, f.db.insertStatements - before.statements, 'one hint per settled own INSERT');
    assert.equal(f.commandResultPush.has(7, id), false, 'a settled original leaves no observer');
  });
  test(`actual enqueue ${name}: first attempt costs one write plus one verified read; a refusal in memory costs none`, async () => {
    const f = queueFixture(), id = randomUUID();
    f.db.capFull = true;
    await assert.rejects(f.enqueue(action, payload, id), { statusCode: 429 });
    await assert.rejects(f.enqueue(action, payload, id, account, { resend: true }), { statusCode: 429 });
    assert.equal(f.db.queries.length, 0, 'rate cap is a memory check: no SQL, not even for a resend');
    f.db.capFull = false;
    await f.enqueue(action, payload, id);
    assert.ok(f.db.queries.length <= 3, 'never above the previous four/three statements: ' + f.db.queries.length);
    assert.equal(f.db.queries.filter(q => q.startsWith('INSERT')).length, 1);
    // G8L-211 P-ASYNC-Q (DECISIONS「W2 fix10 首次受理 2 句」收斂): a first attempt reads no command row back.
    assert.equal(f.db.queries.filter(q => /^SELECT c\.(command_id|payload_hash)/.test(q)).length, 0, 'first attempt: no command-table read');
  });
}
for (const [name, action, payload] of cases.filter(([name]) => mutableCases.has(name))) {
  test(`actual enqueue ${name}: a marked resend after the world changed returns the stored command with one extra read`, async () => {
    const f = queueFixture(), id = randomUUID();
    await f.enqueue(action, payload, id);
    f.db.rows.get(id).status = 'CONFIRMED'; f.db.selectionGone = true;
    const before = f.db.queries.length;
    await assert.rejects(f.enqueue(action, payload, randomUUID()), { statusCode: 409, message: 'SELECTION_CHANGED' });
    assert.equal(f.db.queries.length, before, 'a first attempt refused by the world costs no extra durable read');
    const reply = await f.enqueue(action, payload, id, account, { resend: true });
    assert.equal(reply.status, 'CONFIRMED'); assert.equal(f.db.inserts, 1); assert.equal(f.db.wakes, 1);
    assert.equal(f.db.queries.length - before, 1, 'repeat recovery = exactly one indexed read');
  });
  test(`actual enqueue ${name}: an unknown resend refused by the world stays refused after one lookup`, async () => {
    const f = queueFixture(); f.db.selectionGone = true;
    await assert.rejects(f.enqueue(action, payload, randomUUID(), account, { resend: true }), { statusCode: 409, message: 'SELECTION_CHANGED' });
    assert.equal(f.db.queries.length, 1); assert.equal(f.db.inserts, 0); assert.equal(f.db.wakes, 0);
  });
}

test('actual enqueue gacha: disabling new admission does not hide an accepted UUID', async () => {
  const f = queueFixture(), id = randomUUID(), payload = cases.find(([name]) => name === 'gacha draw')[2];
  await f.enqueue('service_gacha_draw', payload, id);
  f.db.rows.get(id).status = 'CONFIRMED'; f.db.gachaDisabled = true;
  assert.equal((await f.enqueue('service_gacha_draw', payload, id, account, { resend: true })).status, 'CONFIRMED');
  assert.equal(f.db.inserts, 1);
});

test('actual enqueue: conflicting original payload never wakes or removes the original observation', async () => {
  const f = queueFixture(), id = randomUUID();
  await f.enqueue('allocate_stat_point', { stat: 'str' }, id);
  const wakes = f.db.wakes;
  await assert.rejects(f.enqueue('allocate_stat_point', { stat: 'agi' }, id), { statusCode: 409, message: 'idempotency_conflict' });
  assert.equal(f.db.inserts, 1); assert.equal(f.db.wakes, wakes);
  assert.equal(f.commandResultPush.has(7, id), true, 'the original, still pending, remains watched');
});

test('concurrent cross-owner UUID collision wakes only the verified owner and clears the rejected observation', async () => {
  const f = queueFixture(), id = randomUUID();
  const replies = await Promise.allSettled([
    f.enqueue('allocate_stat_point', { stat: 'str' }, id),
    f.enqueue('allocate_stat_point', { stat: 'str' }, id, { accountId: 4, characterId: 8 }),
  ]);
  assert.equal(replies.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(replies.find(r => r.status === 'rejected').reason.statusCode, 409);
  assert.equal(f.db.inserts, 1); assert.equal(f.db.wakes, 1, 'the losing INSERT IGNORE must not wake Native');
  const owner = [...f.db.rows.values()][0].charId;
  assert.equal(f.commandResultPush.has(owner === 7 ? 8 : 7, id), false, 'a rejected owner must not leave a ghost observation');
});

test('actual enqueue: cross-owner UUID collision cannot wake or expose original command', async () => {
  const f = queueFixture(), id = randomUUID();
  await f.enqueue('allocate_stat_point', { stat: 'str' }, id);
  const wakes = f.db.wakes;
  await assert.rejects(f.enqueue('allocate_stat_point', { stat: 'str' }, id, { accountId: 4, characterId: 8 }),
    error => [403, 404, 409].includes(error.statusCode));
  assert.equal(f.db.inserts, 1); assert.equal(f.db.wakes, wakes);
  assert.equal(f.commandResultPush.has(8, id), false);
});

// recoverReplay(account, normalizedBody, namespace) returns a verified existing HTTP envelope, or null.
// It runs only AFTER the operation refused a request the client marked as a resend: never before the
// operation, so a first attempt and every in-memory refusal pay no SQL.
for (const path of ['/api/item-action', '/api/status-point', '/api/skill-point', '/api/gacha/draw',
  '/api/gacha/redeem', '/api/ro/agents/7/ownership/commands', '/api/grind-target', '/api/world-map-teleport']) {
  test(`admission recovers a stored command only after a world refusal of a marked resend: ${path}`, async () => {
    assert.equal(isPlayerCommandRoute(path, 'POST'), true);
    let reads = 0;
    const body = { commandId: randomUUID(), action: 'use' };
    const command = { commandId: body.commandId, charId: 7, status: 'CONFIRMED' };
    const recoverReplay = async (viewer, original, namespace) => {
      reads++; assert.equal(viewer, account); assert.equal(original.commandId, body.commandId); assert.equal(namespace, path);
      return { status: 202, data: { command } };
    };
    const refuse = async () => { noteWorldRead(); throw new HttpError(409, 'SELECTION_CHANGED'); };
    const fresh = createItemActionAdmission({ HttpError, recoverReplay });
    await assert.rejects(fresh(account, body, refuse, path), { statusCode: 409, message: 'SELECTION_CHANGED' });
    assert.equal(reads, 0, 'a first attempt never reads durable state');
    const resend = createItemActionAdmission({ HttpError, recoverReplay });
    const reply = await resend(account, body, refuse, path, { resend: true });
    assert.equal(reads, 1); assert.equal(reply.data.command.status, 'CONFIRMED');
    assert.equal(await resend(account, body, refuse, path, { resend: true }), reply, 'the same-process retry reuses the answer');
    assert.equal(reads, 1);
  });
}

for (const [label, refusal] of [
  ['rate cap 429', () => new HttpError(429, 'PLAYER_COMMAND_RATE_LIMITED')],
  ['different payload 409', () => new HttpError(409, 'idempotency_conflict')],
  ['programming error', () => new Error('boom')],
]) {
  test(`a marked resend refused by ${label} never triggers the durable read`, async () => {
    let reads = 0;
    const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { reads++; return { status: 202, data: {} }; } });
    await assert.rejects(submit(account, { commandId: randomUUID() }, async () => { throw refusal(); }, '/api/item-action', { resend: true }));
    assert.equal(reads, 0);
  });
}

test('a marked resend refused with 503 (it may have been stored) recovers; a failing lookup keeps the real refusal', async () => {
  const stored = { status: 202, data: { command: { status: 'QUEUED' } } };
  const refuse = async () => { noteWorldRead(); throw new HttpError(503, 'confirmation_unknown'); };
  assert.equal(await createItemActionAdmission({ HttpError, recoverReplay: async () => stored })(
    account, { commandId: randomUUID() }, refuse, '/api/item-action', { resend: true }), stored);
  await assert.rejects(createItemActionAdmission({ HttpError, recoverReplay: async () => { throw new HttpError(500, 'db down'); } })(
    account, { commandId: randomUUID() }, refuse, '/api/item-action', { resend: true }), { statusCode: 503, message: 'confirmation_unknown' });
  await assert.rejects(createItemActionAdmission({ HttpError, recoverReplay: async () => { throw new HttpError(409, 'idempotency_conflict'); } })(
    account, { commandId: randomUUID() }, refuse, '/api/item-action', { resend: true }), { statusCode: 409, message: 'idempotency_conflict' });
});

test('a recovered answer must exist: no stored command re-throws the original refusal', async () => {
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => null });
  await assert.rejects(submit(account, { commandId: randomUUID() }, async () => { noteWorldRead(); throw new HttpError(409, 'SELECTION_CHANGED'); },
    '/api/item-action', { resend: true }), { statusCode: 409, message: 'SELECTION_CHANGED' });
});

test('admission concurrent original/resend retains original response while original is in progress', async () => {
  const entered = deferred(), finish = deferred(); let writes = 0;
  const submit = createItemActionAdmission({ HttpError }), body = { commandId: randomUUID() };
  const operation = async () => { writes++; entered.resolve(); return finish.promise; };
  const original = submit(account, body, operation); await entered.promise;
  const retry = submit(account, body, operation);
  const response = { status: 202, data: { command: { commandId: body.commandId, status: 'QUEUED' } } };
  finish.resolve(response);
  assert.equal(await original, response); assert.equal(await retry, response); assert.equal(writes, 1);
});

test('actual known-ID GET recovery is owner-scoped, returns authority and never enqueues', async () => {
  const id = randomUUID(); let reads = 0;
  const broker = { expectWake() {}, clearWake() {}, viewers: new Set() };
  const commandResultPush = createCommandResultPush({ broker, sql: async query => {
    reads++; assert.match(query, /JOIN persistent_agent_state/);
    assert.match(query, /c\.command_id IN/);
    if (!query.includes(`'${id}'`) || !query.includes('c.char_id=7') || !query.includes('s.account_id=3')) return '';
    return [id, 7, 'allocate_skill_point', 20, 'CONFIRMED', '', 21, 100000, '', 301, ''].join('\t');
  } });
  const view = section('async function getOwnershipCommandView(', '\nfunction buildAgentCommandInsertSql(');
  const block = section('    if (ownershipCommandMatch && request.method === \'GET\') {', '\n    if (url.pathname ===');
  const execute = runInNewContext(`${view}\n(async (account, commandId) => {
    const ownershipCommandMatch = ['', '7', commandId], request = { method: 'GET' }, response = {};
    ${block}
  })`, { commandResultPush, HttpError, AUCTION_ACTIONS, WEB_OWN_ACTIONS, commandIdPattern: /^[0-9a-f-]{36}$/i,
    json: (_response, status, data) => ({ status, data }),
  });
  const found = await execute(account, id);
  assert.equal(found.status, 200); assert.equal(found.data.command.commandId, id);
  assert.equal(found.data.command.status, 'CONFIRMED'); assert.equal(reads, 1);
  await assert.rejects(execute({ accountId: 4, characterId: 7 }, id), { statusCode: 404, message: 'command_not_found' });
  await assert.rejects(execute(account, randomUUID()), { statusCode: 404, message: 'command_not_found' });
  assert.equal(reads, 3, 'one bounded indexed read per explicit recovery; no polling');
});

test('SQL counter: first acceptance never exceeds the old boundary; replay and rejection costs are bounded', async t => {
  for (const [name, action, payload] of cases) {
    const f = queueFixture(), id = randomUUID();
    await f.enqueue(action, payload, id);
    const admitted = f.db.queries.length;
    const acceptedSqlBytes = f.db.queries.reduce((n, q) => n + Buffer.byteLength(q), 0);
    const acceptedResponseBytes = f.db.responseBytes;
    // Reconstruct the previous central boundary's emitted statements. This is a
    // source-derived baseline, not a claim to have re-run an old DB/runtime.
    const baseline = [f.db.queries.find(q => q.startsWith('INSERT IGNORE')),
      commandViewSql({ ids: [id], charId: 7, accountId: 3 }),
      `SELECT payload_hash FROM persistent_agent_command WHERE command_id='${id}' LIMIT 1;`];
    if (isGachaAction(action) || action === 'service_storage_deposit') baseline.unshift(
      `SELECT c.payload_hash FROM persistent_agent_command c JOIN persistent_agent_state s ON s.char_id=c.char_id WHERE c.command_id='${id}' AND c.char_id=7 AND s.account_id=3 LIMIT 1;`);
    // G8L-211 P-ASYNC-Q (DECISIONS「W2 fix10 首次受理 2 句」收斂): a first acceptance is the one INSERT call; the view is built
    // in memory and the Kafra/Gacha replay pre-read runs only for a marked resend.
    const expectedAccepted = 1;
    assert.equal(admitted, expectedAccepted, `${name}: one INSERT (ROW_COUNT 1), no read back`);
    assert.ok(admitted < baseline.length, `${name}: strictly fewer statements than the old boundary`);
    assert.equal(f.db.queries.filter(q => q.startsWith('INSERT')).length, 1);
    f.db.rows.get(id).status = 'CONFIRMED';
    const beforeDuplicate = f.db.queries.length;
    await f.enqueue(action, payload, id, account, { resend: true });
    const duplicate = f.db.queries.length - beforeDuplicate;
    // DECISIONS「W2 冪等重送的 SQL 邊界」: only a duplicate / resend may read once more (1 write + 1 read, or pre-read + view).
    assert.ok(duplicate <= 2, `${name}: a duplicate costs at most one write and one read (${duplicate})`);
    f.db.capFull = true;
    const beforeCap = f.db.queries.length;
    await assert.rejects(f.enqueue(action, payload, randomUUID()), { statusCode: 429 });
    assert.equal(f.db.queries.length, beforeCap, `${name}: an in-memory refusal costs 0 SQL`);
    t.diagnostic(`SQL_COUNTER ${JSON.stringify({ name, accepted: admitted, duplicate, memoryRefusal: 0,
      baselineStatements: baseline.length, baselineSqlBytes: baseline.reduce((n, q) => n + Buffer.byteLength(q), 0),
      acceptedSqlBytes, acceptedResponseBytes, inserts: f.db.inserts, duplicateExtraWake: f.db.wakes - 1 })}`);
  }
});

test('real HTTP boundary: a full rate cap refuses a resend too, before any SQL', async () => {
  const f = queueFixture(), id = randomUUID();
  await f.enqueue('allocate_stat_point', { stat: 'str' }, id);
  f.db.rows.get(id).status = 'CONFIRMED'; f.db.capFull = true;
  const before = f.db.queries.length;
  await assert.rejects(f.enqueue('allocate_stat_point', { stat: 'str' }, id, account, { resend: true }), { statusCode: 429 });
  await assert.rejects(f.enqueue('allocate_stat_point', { stat: 'str' }), { statusCode: 429 });
  assert.equal(f.db.queries.length, before, 'the client keeps its unknown state and backs off; the server pays 0 SQL');
});

test('legacy canonical hashes conservatively conflict: one no-op write plus one read, no wake', async () => {
  const f = queueFixture(), id = randomUUID();
  await f.enqueue('allocate_stat_point', { stat: 'str' }, id);
  f.db.rows.get(id).hash = createHash('sha256').update('allocate_stat_point\0' + '7\0' + '20\0' + '{"stat":"str"}').digest('hex');
  const before = { inserts: f.db.inserts, wakes: f.db.wakes, reads: f.db.queries.length };
  await assert.rejects(f.enqueue('allocate_stat_point', { stat: 'str' }, id), { statusCode: 409, message: 'idempotency_conflict' });
  assert.equal(f.db.inserts, before.inserts); assert.equal(f.db.wakes, before.wakes);
  assert.equal(f.db.queries.length - before.reads, 3, 'production conflict path: INSERT IGNORE + verified read + rollout-event INSERT');
  assert.equal(f.db.rolloutEvents, 1); assert.ok(f.db.queries.at(-1).startsWith('INSERT INTO persistent_agent_rollout_event'));
});

// m3: the replay lookup is one SELECT, plus one targeted read only when a result wake for this character arrived
// while it was in flight. It is event-driven (never a timer) and bounded by the two marked resends per command.
test('replay lookup: one SELECT; a real wake hint during it owes exactly one more targeted read', async () => {
  for (const hinted of [false, true]) {
    const id = randomUUID(), hash = 'a'.repeat(64); let queries = 0, listener = null;
    const row = status => [id, 7, 'allocate_stat_point', 20, status, '', status === 'CONFIRMED' ? 21 : '', '', '', 301, ''];
    const push = createCommandResultPush({
      resultWake: { listen(fn) { listener = fn; return () => { listener = null; }; } },
      broker: { byCharacter: new Map([[7, new Set([{ delta: true, closed: false, accountId: 3 }])]]), publish() {}, clearWake() {} },
      sql: async () => { queries++; if (queries === 1 && hinted) listener({ characterId: 7 }); return queries === 1 ? [...row('QUEUED'), hash, 3].join('\t') : row('CONFIRMED').join('\t'); },
    });
    const replay = createCommandReplay({ HttpError, readAdmission: (viewer, cid, commandId, expected) => push.readAdmission(viewer, cid, commandId, expected) });
    const body = { commandId: id, stat: 'str' };
    const reply = await withRequestIntent({ accountId: 3, charId: 7, commandId: id, hash }, () => replay(account, body, '/api/status-point'));
    assert.equal(reply.status, 202);
    assert.equal(queries, hinted ? 2 : 1, hinted ? 'SELECT + the owed targeted read' : 'SELECT only');
  }
});

for (const mode of ['throw', 'HTTP envelope']) {
  test(`definite rate-cap 429 does not consume the bounded command cache: ${mode}`, async () => {
    const submit = createItemActionAdmission({ HttpError, maxEntries: 1 });
    const first = { commandId: randomUUID() }, next = { commandId: randomUUID() };
    const refuse = async () => {
      if (mode === 'throw') throw new HttpError(429, 'PLAYER_COMMAND_RATE_LIMITED');
      return { status: 429, data: { code: 'PLAYER_COMMAND_RATE_LIMITED' } };
    };
    if (mode === 'throw') await assert.rejects(submit(account, first, refuse), { statusCode: 429 });
    else assert.equal((await submit(account, first, refuse)).status, 429);
    let executed = 0;
    assert.deepEqual(await submit(account, next, async () => { executed++; return { accepted: true }; }), { accepted: true });
    assert.equal(executed, 1, 'a known pre-INSERT refusal cannot fill the unknown-command store for 120 seconds');
  });
}

test('ambiguous 503 remains coalesced and keeps its bounded unknown identity', async () => {
  const submit = createItemActionAdmission({ HttpError, maxEntries: 1 });
  const body = { commandId: randomUUID() }; let calls = 0;
  const unknown = async () => { calls++; throw new HttpError(503, 'confirmation_unknown'); };
  await assert.rejects(submit(account, body, unknown), { statusCode: 503, message: 'confirmation_unknown' });
  await assert.rejects(submit(account, body, unknown), { statusCode: 503, message: 'confirmation_unknown' });
  await assert.rejects(submit(account, { commandId: randomUUID() }, unknown),
    { statusCode: 503, message: 'ITEM_ACTION_ADMISSION_CAPACITY' });
  assert.equal(calls, 1, 'only a known pre-INSERT refusal can be forgotten, not unknown acceptance');
});

test('request fingerprint keeps stable key order but binds the original body, owner and route', () => {
  const id = randomUUID(), body = { commandId: id, stat: 'str', binId: 2 };
  const original = requestIntent(account, body, '/api/status-point').hash;
  assert.equal(requestIntent(account, { binId: 2, stat: 'str', commandId: id }, '/api/status-point').hash, original);
  for (const [viewer, input, path] of [[{ accountId: 4, characterId: 7 }, body, '/api/status-point'],
    [account, { ...body, binId: 3 }, '/api/status-point'], [account, body, '/api/skill-point']])
    assert.notEqual(requestIntent(viewer, input, path).hash, original);
});

test('internal prerequisite UUIDs retain canonical hashes instead of stealing the HTTP request identity', async () => {
  const f = queueFixture(), id = randomUUID(), childId = randomUUID();
  const intent = requestIntent(account, { commandId: id, action: 'travel' }, '/api/world-map-teleport');
  await withRequestIntent(intent, () => f.queue(account, 7, { action: 'allocate_stat_point', stat: 'str',
    commandId: childId, expectedRevision: 20 }));
  assert.equal(f.db.rows.get(childId).hash,
    createHash('sha256').update('allocate_stat_point\0' + '7\0' + '0\0' + '{"stat":"str"}').digest('hex'));
  assert.notEqual(f.db.rows.get(childId).hash, intent.hash);
  assert.equal(f.db.queries.length, 1, 'internal prerequisite: one INSERT, view built in memory (P-ASYNC-Q)');
});

test('durable replay renews a pending observation after the old in-flight TTL expired', async () => {
  const id = randomUUID(), hash = 'b'.repeat(64); let now = 0, reads = 0;
  const push = createCommandResultPush({ clock: () => now, ttlMs: 10, broker: { clearWake() {} },
    sql: async () => { reads++; return [id, 7, 'allocate_stat_point', 20, 'QUEUED', '', '', '', '', 301, '', hash, 3].join('\t'); } });
  push.register(7, id, 'allocate_stat_point'); now = 11;
  await push.readAdmission(account, 7, id, hash);
  assert.equal(push.has(7, id), true); assert.equal(push.metrics.expired, 1);
  assert.equal(push.metrics.registered, 2); assert.equal(reads, 1);
  now = 15; await push.readAdmission(account, 7, id, hash);
  now = 22; assert.equal(push.has(7, id), true, 'a verified pending replay renews its observation, not just its HTTP ACK');
});

for (const existing of [false, true]) {
  test(`private admission lookup retains a result wake during its SELECT; existing observer=${existing}`, async () => {
    const id = randomUUID(), hash = 'a'.repeat(64), frames = [];
    let queries = 0, listener = null;
    const row = status => [id, 7, 'allocate_stat_point', 20, status, '', status === 'CONFIRMED' ? 21 : '', '', '', 301, ''];
    const push = createCommandResultPush({
      resultWake: { listen(fn) { listener = fn; return () => { listener = null; }; } },
      broker: { byCharacter: new Map([[7, new Set([{ delta: true, closed: false, accountId: 3 }])]]),
        publish(frame) { frames.push(frame); }, clearWake() {} },
      sql: async query => {
        queries++;
        if (queries === 1) {
          assert.match(query, /LEFT JOIN.*c\.payload_hash|c\.payload_hash.*LEFT JOIN/);
          listener({ characterId: 7 });
          await push.wake({ characterId: 7 });
          return [...row('QUEUED'), hash, 3].join('\t');
        }
        return row('CONFIRMED').join('\t');
      },
    });
    if (existing) push.register(7, id, 'allocate_stat_point');
    const view = await push.readAdmission(account, 7, id, hash);
    assert.equal(queries, 2, 'one explicit read plus the actual targeted result hint, never a timer');
    assert.equal(frames.length, 1); assert.equal(frames[0].command.status, 'CONFIRMED');
    assert.equal(push.size(), 0, 'do not resurrect a terminal observation from the stale pending read');
    assert.equal(listener, null, 'request-scoped receiver listener is always removed');
    assert.equal(Object.hasOwn(view, 'hash'), false); assert.equal(Object.hasOwn(view, 'accountId'), false);
  });
}

for (const [path, kind] of [['/api/grind-target', 'farm'], ['/api/world-map-teleport', 'town']]) {
  test(`actual travel route ${kind}: commandId-only request retains the known recovery id`, async () => {
    const block = section(`    if (url.pathname === '${path}' && request.method === 'POST') {`, '\n    if (url.pathname ===');
    const body = { commandId: randomUUID(), mapId: 'g8l_hub' }; let captured;
    const run = runInNewContext(`(async () => { ${block} })`, {
      account, HttpError, body, url: { pathname: path }, request: { method: 'POST' }, response: {},
      // the real guard API and the town refusal check (P-ASYNC-1): outside an HTTP scope they are transparent, and the character is not supplying
      assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, refuseWhileSupplying: () => {},
      SERVER_AGENT_OWNER: 'SERVER_AGENT', requestBody: async () => body,
      readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT' }),
      // W-HUNT-a: the SERVER_AGENT branch is the real one admission; the id is captured where it reaches the one INSERT.
      OPENKORE_OWNER: 'OPENKORE', sessionCapabilities: { read: () => ({ controller: 'SERVER_AGENT', rolloutAllowed: true }) },
      commandRow: id => ({ id }),
      commandAdmission: createCommandAdmission({ capabilities: { read: () => ({ controller: 'SERVER_AGENT', rolloutAllowed: true }) },
        currentRevision: () => 41,
        mapRow: () => ({ landing: { x: 19, y: 16 } }), farmProfile: async () => ({}),
        enqueue: async (_account, _charId, command) => { captured = command.commandId; return { commandId: captured }; },
        refuse: (status, code) => Object.assign(new Error(code), { statusCode: status }) }),
      json: (_response, status, data) => ({ status, data }),
    });
    const reply = await run();
    assert.equal(reply.status, 202); assert.equal(captured, body.commandId);
  });
}
