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
import { createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';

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
  const db = { rows: new Map(), insertStatements: 0, inserts: 0, wakes: 0, registered: [], reads: 0, mutableReads: 0 };
  const read = async (viewer, cid, id) => {
    db.reads++;
    const row = db.rows.get(id);
    if (!row || row.charId !== cid || row.accountId !== viewer.accountId) throw new HttpError(404, 'command_not_found');
    return plain({ commandId: id, charId: row.charId, action: row.action, expectedRevision: row.expectedRevision,
      status: row.status, reasonCode: null, resultingRevision: row.status === 'CONFIRMED' ? 21 : null, receipt: null });
  };
  const sql = async query => {
    const id = query.match(/command_id='([^']+)'/)?.[1];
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
  const mutable = () => { db.mutableReads++; if (db.selectionGone) throw new HttpError(409, 'SELECTION_CHANGED'); return {}; };
  const ctx = {
    HttpError, createHash, randomUUID, AUCTION_ACTIONS, auctionCommandRequest, CHAT_ACTIONS, EMOTION_ACTIONS, VOICE_ACTION,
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
    getOwnershipCommandView: read, getOwnershipCommand: read, recordRolloutEvent: async () => {},
    stateSseBroker: { expectWake() {} }, notifyPersistentAgentCommand: () => { db.wakes++; },
    commandResultPush: { register: (cid, id) => db.registered.push([cid, id]), unregister() {} },
  };
  const queue = runInNewContext(section('function buildAgentCommandInsertSql(', '\n// P2I canonical job-commit') + '\nqueueOwnershipCommand', ctx);
  const enqueue = (action, payload, id = randomUUID(), viewer = account) => {
    const body = { action, commandId: id, expectedRevision: 20, ...payload };
    return queue(viewer, viewer.characterId, body, action === 'equip_item' ? payload : null);
  };
  return { db, enqueue };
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
