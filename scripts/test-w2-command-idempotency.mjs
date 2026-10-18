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
import { createCommandResultPush, commandViewSql } from '../ops/ro-stack/command-result-push.mjs';
import { activeRequestIntent, requestIntent, withRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { createCommandReplay } from '../ops/ro-stack/command-replay.mjs';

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
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const plain = value => JSON.parse(JSON.stringify(value));
const cases = [
  ['item', 'use_item', { itemId: 501, inventoryIndex: 2, inventoryGeneration: 9 }],
  ['equipment', 'equip_item', { itemId: 1201, inventoryIndex: 3, inventoryGeneration: 9 }],
  ['stat', 'allocate_stat_point', { stat: 'str' }],
  ['skill', 'allocate_skill_point', { skillId: 1 }],
  ['gacha draw', 'service_gacha_draw', { machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v1', inventoryGeneration: 9 }],
  ['gacha redeem', 'service_gacha_redeem', { inventoryGeneration: 9 }],
  ['merchant', 'service_shop_buy', { npcName: 'Tool Dealer', targetMap: 'g8l_hub', itemId: 501, quantity: 1 }],
  ['kafra', 'service_storage_deposit', { itemId: 501, quantity: 1, inventoryIndex: 2, inventoryGeneration: 9 }],
  ['refine', 'service_refine_item', { inventoryIndex: 3, inventoryGeneration: 9, itemId: 1201 }],
  ['card synthesis', 'service_card_synthesis', { inventoryIndex: 4, inventoryGeneration: 9, itemId: 4001 }],
  ['auction', 'service_auction_buy', { listingId: 4, listingVersion: 2, expectedTotal: 20 }],
  ['mail', 'service_mail_claim', { attachments: [{ attachmentId: 4, version: 2, claimId: '123e4567-e89b-42d3-a456-000000000004' }] }],
];

function queueFixture() {
  const db = { rows: new Map(), insertStatements: 0, inserts: 0, wakes: 0, registered: [], reads: 0, mutableReads: 0, queries: [], capCalls: 0, responseBytes: 0 };
  const read = async (viewer, cid, id) => {
    db.reads++;
    const row = db.rows.get(id);
    if (!row || row.charId !== cid || row.accountId !== viewer.accountId) throw new HttpError(404, 'command_not_found');
    return plain({ commandId: id, charId: row.charId, action: row.action, expectedRevision: row.expectedRevision,
      status: row.status, reasonCode: null, resultingRevision: row.status === 'CONFIRMED' ? 21 : null, receipt: null });
  };
  const executeSql = async query => {
    db.queries.push(query);
    const id = query.match(/command_id='([^']+)'/)?.[1] ?? query.match(/c\.command_id IN \('([^']+)'\)/)?.[1];
    if (query.startsWith('SELECT c.command_id')) {
      db.reads++;
      const row = db.rows.get(id);
      if (!row) return '';
      if (query.includes('c.char_id=') && !query.includes(`c.char_id=${row.charId}`)) return '';
      if (query.includes('s.account_id=') && !query.includes(`s.account_id=${row.accountId}`)) return '';
      const columns = [id, row.charId, row.action, row.expectedRevision, row.status, '',
        row.status === 'CONFIRMED' ? 21 : '', '', ''];
      if (query.includes('c.payload_hash,s.account_id')) columns.push(row.hash, row.accountId);
      return columns.join('\t');
    }
    if (query.startsWith('SELECT payload_hash')) return db.rows.get(id)?.hash ?? '';
    if (query.startsWith('SELECT c.payload_hash')) {
      const row = db.rows.get(id);
      return row && query.includes(`c.char_id=${row.charId} `) && query.includes(`s.account_id=${row.accountId} `) ? row.hash : '';
    }
    assert.ok(query.startsWith('INSERT IGNORE INTO persistent_agent_command'), query);
    db.insertStatements++;
    const match = query.match(/VALUES \('([^']+)',(\d+),'([^']+)','([^']*)','([^']+)',(\d+),'QUEUED'/);
    assert.ok(match, query);
    if (!db.rows.has(match[1])) {
      db.inserts++;
      db.rows.set(match[1], { commandId: match[1], charId: Number(match[2]), accountId: account.accountId,
        action: match[3], payload: JSON.parse(match[4]), hash: match[5], expectedRevision: Number(match[6]), status: 'QUEUED' });
    }
    return '';
  };
  const sql = async query => { const value = await executeSql(query); db.responseBytes += Buffer.byteLength(String(value)); return value; };
  const mutable = () => { db.mutableReads++; if (db.selectionGone) throw new HttpError(409, 'SELECTION_CHANGED'); return {}; };
  const commandResultPush = createCommandResultPush({ sql, broker: { clearWake() {}, byCharacter: new Map() } });
  const register = commandResultPush.register;
  commandResultPush.register = (cid, id, action) => { db.registered.push([cid, id]); return register(cid, id, action); };
  const ctx = {
    HttpError, createHash, randomUUID, AUCTION_ACTIONS, auctionCommandRequest, CHAT_ACTIONS, EMOTION_ACTIONS, VOICE_ACTION,
    activeRequestIntent, ownershipCommandReadback: async (_account, _cid, command) => command,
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
    getOwnershipCommand: read, recordRolloutEvent: async () => {},
    stateSseBroker: { expectWake() {} }, notifyPersistentAgentCommand: () => { db.wakes++; },
    commandResultPush,
  };
  const queue = runInNewContext(section('function buildAgentCommandInsertSql(', '\n// P2I canonical job-commit') + '\nqueueOwnershipCommand', ctx);
  const enqueue = async (action, payload, id = randomUUID(), viewer = account) => {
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
      request: { method: 'POST' }, response: {}, isPlayerCommandRoute, submitPlayerCommand,
      requestBody: async () => body, playerCommandCap: () => { db.capCalls++; if (db.capFull) throw new HttpError(429, 'PLAYER_COMMAND_RATE_LIMITED'); },
      dispatch: async () => ({ status: 202, data: { command: await queue(viewer, viewer.characterId, body, action === 'equip_item' ? payload : null) } }),
      json: (_response, status, data) => ({ status, data }),
    });
    return (await execute()).data.command;
  };
  return { db, enqueue, queue, commandResultPush };
}

for (const [name, action, payload] of cases) {
  test(`actual enqueue ${name}: concurrent resend retains one durable UUID`, async () => {
    const f = queueFixture(), id = randomUUID();
    const replies = await Promise.all([f.enqueue(action, payload, id), f.enqueue(action, payload, id)]);
    assert.equal(f.db.inserts, 1);
    assert.ok(replies.every(reply => reply.commandId === id));
  });
  test(`actual enqueue ${name}: terminal replay does not re-admit or wake`, async () => {
    const f = queueFixture(), id = randomUUID();
    await f.enqueue(action, payload, id);
    f.db.rows.get(id).status = 'CONFIRMED';
    const before = { inserts: f.db.insertStatements, wakes: f.db.wakes, mutable: f.db.mutableReads, registered: f.db.registered.length };
    const reply = await f.enqueue(action, payload, id);
    assert.equal(reply.status, 'CONFIRMED');
    assert.equal(f.db.insertStatements, before.inserts, 'replay is a read, not another INSERT attempt');
    assert.equal(f.db.wakes, before.wakes, 'do not wake Native for an existing command');
    assert.equal(f.db.mutableReads, before.mutable, 'the original intent precedes mutable selection validation');
    assert.equal(f.db.registered.length, before.registered, 'do not replace an existing observation before identity checks');
  });
}

test('actual enqueue gacha: disabling new admission does not hide an accepted UUID', async () => {
  const f = queueFixture(), id = randomUUID(), payload = cases.find(([name]) => name === 'gacha draw')[2];
  await f.enqueue('service_gacha_draw', payload, id);
  f.db.rows.get(id).status = 'CONFIRMED'; f.db.gachaDisabled = true;
  assert.equal((await f.enqueue('service_gacha_draw', payload, id)).status, 'CONFIRMED');
  assert.equal(f.db.inserts, 1);
});

test('actual enqueue: conflicting original payload never wakes or registers another operation', async () => {
  const f = queueFixture(), id = randomUUID();
  await f.enqueue('allocate_stat_point', { stat: 'str' }, id);
  const wakes = f.db.wakes, registrations = f.db.registered.length;
  await assert.rejects(f.enqueue('allocate_stat_point', { stat: 'agi' }, id), { statusCode: 409, message: 'idempotency_conflict' });
  assert.equal(f.db.inserts, 1); assert.equal(f.db.wakes, wakes); assert.equal(f.db.registered.length, registrations);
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
  assert.equal(f.commandResultPush.has(8, id), false, 'a rejected owner must not leave a ghost observation');
});

test('actual enqueue: cross-owner UUID collision cannot wake or expose original command', async () => {
  const f = queueFixture(), id = randomUUID();
  await f.enqueue('allocate_stat_point', { stat: 'str' }, id);
  const wakes = f.db.wakes, registrations = f.db.registered.length;
  await assert.rejects(f.enqueue('allocate_stat_point', { stat: 'str' }, id, { accountId: 4, characterId: 8 }),
    error => [403, 404, 409].includes(error.statusCode));
  assert.equal(f.db.inserts, 1); assert.equal(f.db.wakes, wakes); assert.equal(f.db.registered.length, registrations);
});

// Proposed helper seam: readReplay(account, normalizedBody, namespace) returns a
// verified existing HTTP envelope, or null. SQL/owner/hash validation belongs in
// its production implementation; these tests verify admission ordering/coalescing.
for (const path of ['/api/item-action', '/api/status-point', '/api/skill-point', '/api/gacha/draw',
  '/api/gacha/redeem', '/api/ro/agents/7/ownership/commands', '/api/grind-target', '/api/world-map-teleport']) {
  test(`admission durable replay before operation, including process restart: ${path}`, async () => {
    assert.equal(isPlayerCommandRoute(path, 'POST'), true);
    let writes = 0, reads = 0;
    const body = { commandId: randomUUID(), action: 'use' };
    const command = { commandId: body.commandId, charId: 7, status: 'CONFIRMED' };
    const submit = createItemActionAdmission({ HttpError, readReplay: async (viewer, original, namespace) => {
      reads++; assert.equal(viewer, account); assert.equal(original.commandId, body.commandId); assert.equal(namespace, path);
      return { status: 202, data: { command } };
    } });
    const operation = async () => { writes++; throw Error('a stored command must precede changed-world admission'); };
    const replies = await Promise.all([submit(account, body, operation, path), submit(account, body, operation, path)]);
    assert.equal(writes, 0); assert.equal(reads, 1);
    assert.equal(replies[0].data.command.status, 'CONFIRMED'); assert.equal(replies[1], replies[0]);
  });
}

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
    return [id, 7, 'allocate_skill_point', 20, 'CONFIRMED', '', 21, 100000, ''].join('\t');
  } });
  const view = section('async function getOwnershipCommandView(', '\nfunction buildAgentCommandInsertSql(');
  const block = section('    if (ownershipCommandMatch && request.method === \'GET\') {', '\n    if (url.pathname ===');
  const execute = runInNewContext(`${view}\n(async (account, commandId) => {
    const ownershipCommandMatch = ['', '7', commandId], request = { method: 'GET' }, response = {};
    ${block}
  })`, { commandResultPush, HttpError, AUCTION_ACTIONS, commandIdPattern: /^[0-9a-f-]{36}$/i,
    json: (_response, status, data) => ({ status, data }),
  });
  const found = await execute(account, id);
  assert.equal(found.status, 200); assert.equal(found.data.command.commandId, id);
  assert.equal(found.data.command.status, 'CONFIRMED'); assert.equal(reads, 1);
  await assert.rejects(execute({ accountId: 4, characterId: 7 }, id), { statusCode: 404, message: 'command_not_found' });
  await assert.rejects(execute(account, randomUUID()), { statusCode: 404, message: 'command_not_found' });
  assert.equal(reads, 3, 'one bounded indexed read per explicit recovery; no polling');
});

test('SQL counter: real HTTP admission + enqueue retains three statements; durable replay is one indexed read', async t => {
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
    f.db.rows.get(id).status = 'CONFIRMED'; f.db.selectionGone = true;
    await f.enqueue(action, payload, id);
    const replay = f.db.queries.length - admitted;
    assert.equal(admitted, 3, `${name}: preflight + INSERT + combined private view`);
    assert.equal(replay, 1, `${name}: durable replay does not resolve mutable state`);
    assert.match(f.db.queries.at(-1), /c\.command_id IN \('[0-9a-f-]{36}'\).*LIMIT 1;/);
    t.diagnostic(`SQL_COUNTER ${JSON.stringify({ name, accepted: admitted, durableReplay: replay,
      baselineStatements: baseline.length, baselineSqlBytes: baseline.reduce((n, q) => n + Buffer.byteLength(q), 0),
      acceptedSqlBytes, acceptedResponseBytes, replaySqlBytes: Buffer.byteLength(f.db.queries.at(-1)),
      replayResponseBytes: f.db.responseBytes - acceptedResponseBytes,
      inserts: f.db.inserts, replayExtraWake: f.db.wakes - 1 })}`);
  }
});

test('real HTTP boundary: a full fresh-command rate cap cannot reject a verified replay', async () => {
  const f = queueFixture(), id = randomUUID();
  await f.enqueue('allocate_stat_point', { stat: 'str' }, id);
  f.db.rows.get(id).status = 'CONFIRMED'; f.db.capFull = true;
  assert.equal((await f.enqueue('allocate_stat_point', { stat: 'str' }, id)).status, 'CONFIRMED');
  assert.equal(f.db.capCalls, 1, 'replay precedes the mutable fresh-command cap');
  await assert.rejects(f.enqueue('allocate_stat_point', { stat: 'str' }), { statusCode: 429 });
});

test('legacy canonical hashes conservatively conflict before mutable resolution, insertion or wake', async () => {
  const f = queueFixture(), id = randomUUID();
  await f.enqueue('allocate_stat_point', { stat: 'str' }, id);
  f.db.rows.get(id).hash = createHash('sha256').update('allocate_stat_point\0' + '7\0' + '20\0' + '{"stat":"str"}').digest('hex');
  const before = { inserts: f.db.insertStatements, wakes: f.db.wakes, reads: f.db.queries.length };
  await assert.rejects(f.enqueue('allocate_stat_point', { stat: 'str' }, id), { statusCode: 409, message: 'idempotency_conflict' });
  assert.equal(f.db.insertStatements, before.inserts); assert.equal(f.db.wakes, before.wakes);
  assert.equal(f.db.queries.length - before.reads, 1);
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
  intent.prechecked = true;
  await withRequestIntent(intent, () => f.queue(account, 7, { action: 'allocate_stat_point', stat: 'str',
    commandId: childId, expectedRevision: 20 }));
  assert.equal(f.db.rows.get(childId).hash,
    createHash('sha256').update('allocate_stat_point\0' + '7\0' + '20\0' + '{"stat":"str"}').digest('hex'));
  assert.notEqual(f.db.rows.get(childId).hash, intent.hash);
  assert.equal(f.db.queries.length, 3, 'internal prerequisite keeps INSERT, owner-scoped view and hash SELECT');
});

test('durable replay renews a pending observation after the old in-flight TTL expired', async () => {
  const id = randomUUID(), hash = 'b'.repeat(64); let now = 0, reads = 0;
  const push = createCommandResultPush({ clock: () => now, ttlMs: 10, broker: { clearWake() {} },
    sql: async () => { reads++; return [id, 7, 'allocate_stat_point', 20, 'QUEUED', '', '', '', '', hash, 3].join('\t'); } });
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
    const row = status => [id, 7, 'allocate_stat_point', 20, status, '', status === 'CONFIRMED' ? 21 : '', '', ''];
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
      SERVER_AGENT_OWNER: 'SERVER_AGENT', requestBody: async () => body,
      readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT' }),
      queueManualRainbowIntent: async (_account, _map, _kind, options) => {
        captured = typeof options === 'string' ? options : options?.requestId;
        return { command: { commandId: captured } };
      }, json: (_response, status, data) => ({ status, data }),
    });
    const reply = await run();
    assert.equal(reply.status, 202); assert.equal(captured, body.commandId);
  });
}
