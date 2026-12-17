// G8L-211 W-RESULT-a: server command_seq -> pending.seq (DECISIONS 2026-10-21).
// Real writer/gate, actual Dashboard queue + POST slices, real SELECT parser/view/frame (PK-W4: no Web wake push),
// real Native-frame validator and HTTP Native-wait guard. No DB/Native process or test character.
// SQL boundary double is closed: only the exact INSERT/SELECT shapes below are understood; unknown SQL throws.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { commandWriteGrant, enqueueCommand, withRegisteredCommand } from './fixtures/command-gate-runtime.mjs';
import { serverCommandGrant } from '../ops/ro-stack/command-gate.mjs';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { createSessionCapabilityCache } from '../ops/ro-stack/session-capability-cache.mjs';
import { activeRequestIntent, requestIntent, withRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { buildCommandFrame, buildCommandView, commandViewSql, parseCommandViewRows, createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';
import { validCommandFrame } from '../ops/ro-stack/pa-notify-relay.mjs';
import { runWithHandlerNativeWaitContext, assertHandlerNativeWaitAllowed } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const account = { accountId: 1, characterId: 7 };
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (commandId = id(1)) => ({ commandId, charId: 7, action: 'allocate_stat_point', payload: '{"stat":"str"}',
  payloadHash: 'a'.repeat(64), expectedRevision: 5, status: 'QUEUED', seq: 301, accountId: 1 });
class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}

// Split SQL SELECT columns without splitting JSON_REMOVE/COALESCE argument lists.
// Each projected expression is independently evaluated, so adding seq cannot silently shift owner/hash/receipt.
function columns(text) {
  const result = []; let depth = 0, quoted = false, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") quoted = !quoted;
    if (quoted) continue;
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) { result.push(text.slice(start, i)); start = i + 1; }
  }
  result.push(text.slice(start)); return result;
}
// Exact proposed projection: SQL releases only these three keys, never the original private payload.
// buildCommandView then limits public payload to the applicable semantic class and validates types.
const RECEIPT_PROJECTION = columns(commandViewSql({ ids: [id(1)] }).match(/^SELECT ([\s\S]+) FROM /)[1])
  .find(expression => expression.includes('c.result_json'));
const INTENT_PROJECTION = "HEX(COALESCE(CASE WHEN c.action IN ('world_map_teleport','stop_farm') THEN " +
  "JSON_OBJECT('intentVersion',JSON_EXTRACT(c.payload,'$.intentVersion'),'kind',JSON_EXTRACT(c.payload,'$.kind')," +
  "'nextFarmMap',JSON_EXTRACT(c.payload,'$.nextFarmMap')) ELSE NULL END,''))";
function selectedLine(statement, stored) {
  const prefix = statement.match(/^SELECT ([\s\S]+) FROM persistent_agent_command c(?: LEFT JOIN| JOIN| WHERE)/);
  assert.ok(prefix, 'only the production command-view SELECT is understood');
  const values = {
    'c.command_id': stored.commandId, 'c.char_id': stored.charId, 'c.action': stored.action,
    'c.expected_revision': stored.expectedRevision, 'c.command_status': stored.status,
    "COALESCE(c.reason_code,'')": stored.reasonCode ?? '',
    "COALESCE(c.resulting_revision,'')": stored.resultingRevision ?? '',
    "COALESCE(ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),'')": stored.confirmedAt ?? '',
    'c.command_seq': stored.seq, 'c.payload_hash': stored.payloadHash, 's.account_id': stored.accountId,
  };
  return columns(prefix[1]).map(expression => {
    if (Object.hasOwn(values, expression)) return values[expression];
    if (expression === INTENT_PROJECTION) {
      if (!['world_map_teleport', 'stop_farm'].includes(stored.action)) return '';
      const payload = JSON.parse(stored.payload);
      const subset = Object.fromEntries(['intentVersion', 'kind', 'nextFarmMap'].map(key => [key, payload?.[key] ?? null]));
      return Buffer.from(JSON.stringify(subset), 'utf8').toString('hex');
    }
    // The exact receipt expression is taken from the production SELECT, not replaced with a fake view.
    if (expression === RECEIPT_PROJECTION)
      return Buffer.from(stored.resultJson ?? '', 'utf8').toString('hex');
    throw new Error('UNSUPPORTED_VIEW_COLUMN ' + expression);
  }).join('\t');
}

const INSERT = /^INSERT IGNORE INTO persistent_agent_command \(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at\) VALUES \('([0-9a-f-]{36})',(\d+),'([a-z_]+)','((?:[^']|'')*)','([0-9a-f]{64})',(\d+),'QUEUED',CURRENT_TIMESTAMP\(3\)\);\s*SELECT ROW_COUNT\(\)(,\s*LAST_INSERT_ID\(\))?;\s*$/;
function database() {
  const db = { calls: [], rows: new Map(), nextSeq: 301, lastInsertId: 9001, nativeWakes: 0, frames: [] };
  db.sql = async statement => {
    db.calls.push(statement);
    const m = INSERT.exec(statement);
    if (m) {
      const fresh = !db.rows.has(m[1]);
      if (fresh) {
        db.lastInsertId = db.nextSeq++;
        db.rows.set(m[1], { commandId: m[1], charId: Number(m[2]), action: m[3], payload: m[4].replaceAll("''", "'"),
          payloadHash: m[5], expectedRevision: Number(m[6]), status: 'QUEUED', seq: db.lastInsertId, accountId: account.accountId });
      }
      // Real MariaDB leaves LAST_INSERT_ID unchanged after an ignored duplicate.
      return `${fresh ? 1 : 0}${m[7] ? '\t' + db.lastInsertId : ''}`;
    }
    if (statement.startsWith('SELECT c.command_id,')) {
      const uuid = /c\.command_id IN \('([0-9a-f-]{36})'\)/.exec(statement)?.[1];
      assert.ok(uuid, 'single command-id lookup only');
      assert.equal(statement, commandViewSql({ ids: [uuid],
        ...(statement.includes('c.payload_hash,s.account_id') ? { admission: true } :
          statement.includes('s.account_id=') ? { charId: 7, accountId: 1 } : { charId: 7 }) }),
      'use the real bounded commandViewSql; no other SELECT accepted');
      const stored = db.rows.get(uuid);
      return stored ? selectedLine(statement, stored) : '';
    }
    throw new Error('UNEXPECTED_SQL ' + statement);
  };
  return db;
}

function harness() {
  const db = database(), violations = [];
  const broker = { settings: { commandSource: 'web' }, byCharacter: new Map([[7, [{ delta: true, closed: false, accountId: 1 }]]]),
    expectWake() {}, publish: frame => db.frames.push(frame) };
  const push = createCommandResultPush({ sql: db.sql, broker,
    conflictError: () => new HttpError(409, 'idempotency_conflict'), log() {} });
  const forbiddenWait = () => assertHandlerNativeWaitAllowed('waitForResetCommand');
  const sessionCapabilities = createSessionCapabilityCache({ load: viewer => {
    assert.deepEqual(viewer, account, 'only the explicit fixture account/character is bound');
    return { controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', resident: true, rolloutAllowed: true };
  } });
  const ready = sessionCapabilities.connect(account);
  const context = { HttpError, createHash, randomUUID, activeRequestIntent, buildCommandView, commandWriteGrant, enqueueCommand, allocationPayload, SERVER_AGENT_OWNER, sessionCapabilities,
    sql: db.sql, escapeSql: text => String(text).replaceAll("'", "''"), commandResultPush: push, stateSseBroker: broker,
    farmOperations: { assertCurrent() {} },
    ownershipActions: new Set(['allocate_stat_point', 'world_map_teleport', 'stop_farm']), rolloutGatedActions: new Set(),
    isKafraAction: () => false, isGachaAction: () => false, AUCTION_ACTIONS: {}, CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(),
    VOICE_ACTION: 'send_voice', worldTree: { ownsAction: () => false }, commandIdPattern: /^[0-9a-f-]{36}$/, runtimeMode: 'isolated-test',
    ownershipCommandReadback: runInNewContext(section('async function ownershipCommandReadback(', '\nfunction buildAgentCommandInsertSql(') +
      '\nownershipCommandReadback', { AUCTION_ACTIONS: {} }),
    recordRolloutEvent: () => { throw new Error('unexpected audit write'); },
    waitForResetCommand: forbiddenWait, readAgentStateRow: () => { throw new Error('no state SQL on acceptance'); },
    notifyPersistentAgentCommand: () => {
      db.nativeWakes++;
      return { then() { throw new Error('HTTP acceptance must not await the Native wake/result'); } };
    } };
  const rawQueue = runInNewContext(section('function buildAgentCommandInsertSql(', '\nawait sql(`CREATE TABLE IF NOT EXISTS web_sessions (') + '\nqueueOwnershipCommand', context);
  const queue = async (...args) => { await ready; return rawQueue(...args); };
  const inRequest = (body, viewer, execute) => runWithHandlerNativeWaitContext({ mode: 'test', onViolation: e => violations.push(e) },
    () => withRegisteredCommand(body.action, () => withRequestIntent(requestIntent(viewer, body, '/api/ro/agents/7/ownership/commands'), execute)));
  const post = (body, viewer = account) => inRequest(body, viewer, async () => {
    const execute = runInNewContext('(async () => {' + section('    const ownershipCommandsMatch =', '    const ownershipCommandMatch =') + '\n})', {
      HttpError, url: { pathname: '/api/ro/agents/7/ownership/commands' }, request: { method: 'POST' }, response: {}, account: viewer,
      requestBody: async () => body, hasClientPath: () => false, queueOwnershipCommand: queue,
      json: (_response, status, data) => ({ status, data }),
    });
    return execute();
  });
  // Real queue seam for existing trusted callers. These payloads are NOT browser fields or a fake POST resolver.
  const submit = (body, trustedPayload, viewer = account) => inRequest(body, viewer,
    () => queue(viewer, 7, body, trustedPayload));
  const reply = (path, browserBody, resolve) => runWithHandlerNativeWaitContext({ mode: 'test', onViolation: e => violations.push(e) }, async () => {
    await ready;
    const routeSource = path === '/api/automation'
      ? section("    if (url.pathname === '/api/automation' &&", "    return json(response, 404, { error: 'not_found' });")
      : section("    if (url.pathname === '/api/grind-target' &&", "    if (url.pathname === '/api/world-map-teleport' &&");
    return runInNewContext('(async () => {' + routeSource + '\n})()', {
      url: { pathname: path }, request: { method: 'POST' }, response: {}, account,
      requestBody: async () => browserBody, SERVER_AGENT_OWNER: 'SERVER_AGENT',
      readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT' }),
      // Resolver boundary only: test resolved v2 intents without pretending this checkout's old resolver produces them.
      queueCanaryAutomation: resolve, queueManualRainbowIntent: resolve,
      // W-HUNT-a: the SERVER_AGENT branch is the one admission now; the same resolver boundary stands behind it.
      OPENKORE_OWNER: 'OPENKORE', sessionCapabilities, commandRow: id => ({ id }),
      commandAdmission: { admitCommandRow: (row, viewer, body) => row.id === 'farm.start'
        ? resolve(viewer, null, body) : resolve(viewer, body.mapId, 'farm', body.commandId) },
      // Do not grant a legacy Native-wait permit: any wait beneath this seam still fails the real test-mode guard.
      withLegacyHandlerNativeWaitPermit: (_site, _args, _target, execute) => execute(),
      json: (_response, status, data) => ({ status, data }),
    });
  });
  return { db, push, post, submit, reply, readback: context.ownershipCommandReadback, violations };
}
const body = commandId => ({ commandId, action: 'allocate_stat_point', stat: 'str', expectedRevision: 5 });
const semanticCases = [
  { name: 'hunt', action: 'hunt', payload: { privateRoute: ['secret_map'], token: 'private' }, expected: null },
  { name: 'farm teleport', action: 'world_map_teleport',
    payload: { intentVersion: 2, kind: 'farm', route: [{ map: 'secret_map', x: 12, y: 34 }], supplyPolicy: { token: 'private' } },
    expected: { intentVersion: 2, kind: 'farm' } },
  { name: 'farm switch stop', action: 'stop_farm',
    payload: { intentVersion: 2, nextFarmMap: 'pay_fild01', farmRules: { token: 'private' }, requestAccountId: 123 },
    expected: { intentVersion: 2, nextFarmMap: 'pay_fild01' } },
];
function publicIntent(command, expected) {
  // Cross-vm objects are compared as wire JSON, not by their realm-specific prototypes.
  assert.deepEqual(JSON.parse(JSON.stringify(command.payload ?? null)), expected,
    'command.payload must carry only the minimal applicable intent metadata');
  assert.ok(!('payloadHash' in command) && !('accountId' in command));
  assert.doesNotMatch(JSON.stringify(command), /private|secret_map|supplyPolicy|farmRules|requestAccountId/);
}

test('SEQ W1: opt-in true writer returns ROW_COUNT + LAST_INSERT_ID from the same SQL invocation', async () => {
  const db = database();
  const output = await withRegisteredCommand('allocate_stat_point', () => enqueueCommand(commandWriteGrant('allocate_stat_point'), row(),
    { sql: db.sql, resultSeq: true }));
  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0], /;\s*SELECT ROW_COUNT\(\),\s*LAST_INSERT_ID\(\);$/,
    'seq is the inserted AUTO_INCREMENT value, not a separate command-table SELECT');
  assert.equal(output, '1\t301');
});

test('SEQ W2: other shared-writer callers keep their exact old scalar/no-row-count/parameterized/recovery contracts', async () => {
  const db = database();
  const output = await withRegisteredCommand('allocate_stat_point', () => enqueueCommand(commandWriteGrant('allocate_stat_point'), row(), { sql: db.sql }));
  assert.equal(output, '1');
  assert.match(db.calls[0], /; SELECT ROW_COUNT\(\);$/);
  assert.doesNotMatch(db.calls[0], /LAST_INSERT_ID/);
  const noCount = await withRegisteredCommand('allocate_stat_point', () => enqueueCommand(commandWriteGrant('allocate_stat_point'), row(id(2)),
    { sql: statement => statement, rowCount: false, resultSeq: true }));
  assert.doesNotMatch(noCount, /SELECT|LAST_INSERT_ID/);
  const pruneArgs = [];
  const prune = enqueueCommand(serverCommandGrant('auction.prune', 'auction_mail_prune'), { ...row(), action: 'auction_mail_prune' },
    { sql: (...args) => { pruneArgs.push(args); return 'prune-result'; }, parameterized: true });
  assert.equal(prune, 'prune-result'); assert.equal(pruneArgs.length, 1);
  assert.deepEqual(pruneArgs[0][1], [id(1), 7, '{"stat":"str"}', 'a'.repeat(64)]);
  assert.doesNotMatch(pruneArgs[0][0], /LAST_INSERT_ID|ROW_COUNT/);
  const recovery = enqueueCommand(serverCommandGrant('admin.rescue', 'recover_quarantined_to_idle'),
    { ...row(), action: 'recover_quarantined_to_idle', recovery: { sessionId: 'test-session', accountId: 1 } }, { sql: statement => statement });
  assert.match(recovery, /SELECT ROW_COUNT\(\);$/); assert.doesNotMatch(recovery, /LAST_INSERT_ID/);
});

test('SEQ H1: actual POST 202 includes pending.seq on first accept, exactly one SQL call, no Native wait', async () => {
  const h = harness();
  h.db.nextSeq = 8723;
  const response = await h.post({ ...body(id(11)), seq: 999999 }); // client-provided seq is never authoritative

  assert.equal(response.status, 202);
  assert.equal(h.db.calls.length, 1, 'no SELECT/readback added for seq');
  assert.equal(h.db.nativeWakes, 1); assert.deepEqual(h.violations, []);
  assert.equal(response.data.command.status, 'QUEUED');
  assert.equal(response.data.command.seq, h.db.rows.get(id(11)).seq, 'pending.seq must be the actual inserted command_seq');
  assert.ok(Number.isSafeInteger(response.data.command.seq) && response.data.command.seq > 0);
});

test('SEQ H2: ignored INSERT never returns stale session LAST_INSERT_ID; replay SELECT returns original seq', async () => {
  const h = harness();
  await h.post(body(id(21))); // stored seq 301
  await h.post(body(id(22))); // session LAST_INSERT_ID is now 302
  h.db.rows.get(id(21)).status = 'CONFIRMED';
  const before = h.db.calls.length;
  const replay = await h.post(body(id(21)));
  assert.equal(replay.status, 202);
  assert.equal(replay.data.command.status, 'CONFIRMED', 'ROW_COUNT=0 must go through the original admission view');
  assert.equal(h.db.calls.length - before, 2, 'same existing INSERT + one admission SELECT, no extra seq query');
  // G8L-211 PK-N1: the resend hints Native once more (its row may still be QUEUED); Native's QUEUED claim keeps it single.
  assert.equal(h.db.nativeWakes, 3, 'duplicate hints once, stores nothing');
  assert.equal(replay.data.command.seq, 301);
  assert.notEqual(replay.data.command.seq, h.db.lastInsertId);
});

test('SEQ V1: shared SELECT/parser/buildCommandView carries seq without shifting receipt/hash/owner', () => {
  const stored = { ...row(), status: 'CONFIRMED', action: 'allocate_stat_point', resultingRevision: 6, confirmedAt: 123456,
    resultJson: '{"stat":"str","value":20,"points":3}' };
  const statement = commandViewSql({ ids: [stored.commandId], admission: true });
  assert.match(statement, /\bc\.command_seq\b/, 'the existing shared SELECT must project command_seq');
  const [hit] = parseCommandViewRows(selectedLine(statement, stored));
  assert.equal(hit.row.seq, stored.seq);
  assert.equal(hit.raw, stored.resultJson);
  const view = buildCommandView(hit.row, hit.raw);
  assert.equal(view.seq, stored.seq); assert.equal(view.receipt.value, 20);
  assert.equal(view.resultingRevision, 6); assert.equal(view.confirmedAt, 123456);
  assert.ok(!('payloadHash' in view) && !('accountId' in view));
});

// G8L-211 PK-W4: the Web no longer reads the command table on a result wake (the result is Native's frame), so the
// stored seq is checked on the GET view and on the production frame wrapper of that same view.
test('SEQ V2: real readView carries the stored seq; its frame passes the production validator', async () => {
  const h = harness(), stored = { ...row(id(31)), status: 'CONFIRMED', resultingRevision: 6,
    resultJson: '{"stat":"str","value":20,"points":3}' };
  h.db.rows.set(stored.commandId, stored);
  const view = await h.push.readView(account, 7, stored.commandId);
  const { frame } = buildCommandFrame(view, { epoch: null, aid: 1, ts: 1, mt: 1 });
  assert.equal(validCommandFrame(frame, 7), true, 'use the real wire validator, not a permissive transport double');
  assert.deepEqual(frame.command, view);
  assert.equal(h.db.calls.length, 1, 'one existing GET SELECT');
  assert.equal(h.db.frames.length, 0, 'no Web-built push');
  assert.equal(view.seq, 301);
  assert.equal(frame.command.seq, 301);
});

test('SEQ V3: seq projection must not weaken real admission owner/hash checks or expose private columns', async () => {
  const h = harness(), stored = { ...row(id(41)), status: 'CONFIRMED' };
  h.db.rows.set(stored.commandId, stored);
  const view = await h.push.readAdmission(account, 7, stored.commandId, stored.payloadHash);
  assert.ok(!('payloadHash' in view) && !('accountId' in view));
  await assert.rejects(h.push.readAdmission({ ...account, accountId: 2 }, 7, stored.commandId, stored.payloadHash), { statusCode: 409 });
  await assert.rejects(h.push.readAdmission(account, 7, stored.commandId, 'b'.repeat(64)), { statusCode: 409 });
  await assert.rejects(h.push.readAdmission({ accountId: 1, characterId: 8 }, 8, stored.commandId, stored.payloadHash), { statusCode: 409 });
  assert.equal(h.db.calls.length, 4, 'each admission attempt uses only the existing single SELECT');
  assert.equal(view.seq, stored.seq);
});

test('INTENT SQL: the closed double evaluates only the precise three-key projection, never raw/private payload', () => {
  const stored = { ...row(), action: 'world_map_teleport', payload: JSON.stringify(semanticCases[1].payload) };
  const sqlFor = expression => `SELECT ${expression} FROM persistent_agent_command c WHERE c.command_id='${stored.commandId}';`;
  const projected = JSON.parse(Buffer.from(selectedLine(sqlFor(INTENT_PROJECTION), stored), 'hex').toString('utf8'));
  assert.deepEqual(projected, { intentVersion: 2, kind: 'farm', nextFarmMap: null });
  for (const expression of ['c.payload', "HEX(c.payload)", INTENT_PROJECTION.replace("'nextFarmMap'", "'privateRoute'")])
    assert.throws(() => selectedLine(sqlFor(expression), stored), /UNSUPPORTED_VIEW_COLUMN/);
  assert.equal(selectedLine(sqlFor(INTENT_PROJECTION), { ...stored, action: 'send_whisper' }), '');
});

test('INTENT SQL production: projection is the exact minimal object, never the private payload', () => {
  const projected = columns(commandViewSql({ ids: [id(1)], admission: true }).match(/^SELECT ([\s\S]+) FROM /)[1]);
  assert.ok(projected.includes(INTENT_PROJECTION), 'production must project the closed three-key object');
  assert.ok(!projected.includes('c.payload') && !projected.includes('HEX(c.payload)'), 'no raw private payload projection');
  assert.equal(projected[8], RECEIPT_PROJECTION, 'receipt stays at its incumbent offset');
  assert.deepEqual(projected.slice(9), ['c.command_seq', INTENT_PROJECTION, 'c.payload_hash', 's.account_id']);
});

test('INTENT H0: actual ownership POST 202 ignores browser payload/seq and keeps one SQL', async () => {
  const h = harness();
  const response = await h.post({ ...body(id(60)), seq: 999999, payload: semanticCases[1].payload });
  assert.equal(response.status, 202);
  assert.equal(response.data.command.action, 'allocate_stat_point');
  assert.equal(h.db.rows.get(id(60)).payload, '{"stat":"str"}', 'browser cannot supply server-resolved intent metadata');
  publicIntent(response.data.command, null);
  assert.equal(h.db.calls.length, 1); assert.equal(h.db.nativeWakes, 1); assert.deepEqual(h.violations, []);
  assert.equal(response.data.command.seq, h.db.rows.get(id(60)).seq);
});

for (const [index, semantic] of semanticCases.entries()) {
  // hunt is a client semantic/view class, not a registered writable action in this checkout.
  if (semantic.action !== 'hunt') {
  test(`INTENT H1 ${semantic.name}: actual queue first acceptance carries minimal metadata and seq without SELECT/Native wait`, async () => {
    const h = harness(), commandId = id(70 + index);
    const request = { commandId, action: semantic.action, expectedRevision: 5,
      payload: { intentVersion: 999, kind: 'browser_spoof' }, seq: 999999 };
    const command = await h.submit(request, semantic.payload);
    assert.equal(command.status, 'QUEUED'); assert.equal(command.action, semantic.action);
    assert.equal(h.db.calls.length, 1, 'first acceptance uses exactly the existing INSERT invocation');
    assert.equal(h.db.nativeWakes, 1); assert.deepEqual(h.violations, []);
    assert.deepEqual(JSON.parse(h.db.rows.get(commandId).payload), semantic.payload, 'trusted payload, not browser payload, is stored');
    publicIntent(command, semantic.expected);
    assert.equal(command.seq, h.db.rows.get(commandId).seq);
  });

  test(`INTENT H2 ${semantic.name}: real replay admission returns stored intent/seq, not re-resolved payload or stale insert id`, async () => {
    const h = harness(), commandId = id(80 + index);
    const request = { commandId, action: semantic.action, expectedRevision: 5 };
    await h.submit(request, semantic.payload);
    const stored = h.db.rows.get(commandId);
    stored.status = 'CONFIRMED'; h.db.lastInsertId = 9999;
    const before = h.db.calls.length;
    const replay = await h.submit(request, { intentVersion: 2, kind: 'town', nextFarmMap: 'another_map' });
    assert.equal(replay.status, 'CONFIRMED');
    assert.equal(h.db.calls.length - before, 2, 'one duplicate INSERT plus the existing single admission SELECT');
    assert.equal(h.db.nativeWakes, 2, 'PK-N1: the duplicate hints once, stores nothing'); assert.deepEqual(h.violations, []);
    publicIntent(replay, semantic.expected);
    assert.equal(replay.seq, stored.seq); assert.notEqual(replay.seq, h.db.lastInsertId);
  });

  }
  test(`INTENT V ${semantic.name}: shared SQL/parser/view, real readView and its frame preserve only minimal metadata`, async () => {
    const h = harness(), stored = { ...row(id(90 + index)), action: semantic.action, status: 'CONFIRMED',
      payload: JSON.stringify(semantic.payload), resultJson: '{"privateReceipt":"private"}' };
    h.db.rows.set(stored.commandId, stored);
    const statement = commandViewSql({ ids: [stored.commandId], charId: 7, accountId: 1 });
    const [hit] = parseCommandViewRows(selectedLine(statement, stored));
    const built = buildCommandView(hit.row, hit.raw);
    const view = await h.push.readView(account, 7, stored.commandId);
    const { frame } = buildCommandFrame(view, { epoch: null, aid: 1, ts: 1, mt: 1 });
    assert.equal(h.db.calls.length, 1, 'one GET SELECT; no metadata read added');
    assert.equal(h.db.frames.length, 0, 'no Web-built push (PK-W4)');
    assert.equal(validCommandFrame(frame, 7), true, 'production wire validation is mandatory');
    assert.deepEqual(view, built); assert.deepEqual(frame.command, view);
    assert.equal(view.receipt, null, 'non-receipt action must not expose a private result_json/teleport marker');
    publicIntent(view, semantic.expected);
    if (semantic.expected) assert.ok(columns(statement.match(/^SELECT ([\s\S]+) FROM /)[1]).includes(INTENT_PROJECTION),
      'project exactly the bounded three-key JSON object, not raw c.payload');
    assert.equal(view.seq, stored.seq); assert.equal(frame.command.seq, stored.seq);
  });
}

test('INTENT handler hunt: actual /api/automation 202 response seam preserves real hunt admission/readback seq', async () => {
  const h = harness(), stored = { ...row(id(110)), action: 'hunt', status: 'CONFIRMED',
    payload: JSON.stringify(semanticCases[0].payload) };
  h.db.rows.set(stored.commandId, stored);
  // hunt is not writable under this checkout's real table. Exercise its real stored admission/readback instead of forging a grant.
  const response = await h.reply('/api/automation', { action: 'start', commandId: stored.commandId }, async () => ({
    executor: 'SERVER_AGENT', command: await h.readback(account, 7,
      await h.push.readAdmission(account, 7, stored.commandId, stored.payloadHash)),
  }));
  assert.equal(response.status, 202); assert.equal(response.data.command.action, 'hunt');
  assert.equal(h.db.calls.length, 1, 'only the existing admission read; response/readback must add no SQL');
  assert.equal(h.db.nativeWakes, 0); assert.deepEqual(h.violations, []);
  publicIntent(response.data.command, null);
  assert.equal(response.data.command.seq, stored.seq);
});

for (const [index, semantic] of semanticCases.slice(1).entries()) {
  test(`INTENT handler ${semantic.name}: actual farm-selection 202 response seam keeps queue/readback metadata and seq on acceptance/replay`, async () => {
    const h = harness(), commandId = id(120 + index), request = { commandId, action: semantic.action, expectedRevision: 5 };
    const browserBody = { commandId, mapId: 'pay_fild01' };
    const resolve = async (_account, mapId, kind, requestId) => {
      assert.equal(mapId, browserBody.mapId); assert.equal(kind, 'farm'); assert.equal(requestId, commandId);
      return { command: await h.readback(account, 7, await h.submit(request, semantic.payload)) };
    };
    const first = await h.reply('/api/grind-target', browserBody, resolve);
    assert.equal(first.status, 202);
    assert.equal(h.db.calls.length, 1, 'first accepted intent still uses one INSERT invocation');
    assert.equal(h.db.nativeWakes, 1);
    h.db.rows.get(commandId).status = 'CONFIRMED';
    const replay = await h.reply('/api/grind-target', browserBody, resolve);
    assert.equal(replay.status, 202); assert.equal(replay.data.command.status, 'CONFIRMED');
    assert.equal(h.db.calls.length, 3, 'replay adds only duplicate INSERT + existing admission SELECT');
    assert.equal(h.db.nativeWakes, 2, 'PK-N1: the replay hints once'); assert.deepEqual(h.violations, []);
    for (const response of [first, replay]) {
      publicIntent(response.data.command, semantic.expected);
      assert.equal(response.data.command.seq, h.db.rows.get(commandId).seq);
    }
  });
}

test('INTENT auth: metadata projection preserves admission char/owner/hash boundaries and handler character checks', async () => {
  const h = harness(), semantic = semanticCases[1];
  const stored = { ...row(id(100)), action: semantic.action, status: 'CONFIRMED', payload: JSON.stringify(semantic.payload) };
  h.db.rows.set(stored.commandId, stored);
  const view = await h.push.readAdmission(account, 7, stored.commandId, stored.payloadHash);
  await assert.rejects(h.push.readAdmission({ ...account, accountId: 2 }, 7, stored.commandId, stored.payloadHash), { statusCode: 409 });
  await assert.rejects(h.push.readAdmission(account, 7, stored.commandId, 'b'.repeat(64)), { statusCode: 409 });
  await assert.rejects(h.push.readAdmission({ accountId: 1, characterId: 8 }, 8, stored.commandId, stored.payloadHash), { statusCode: 409 });
  assert.equal(h.db.calls.length, 4, 'one existing SELECT per admission attempt, including refusals');
  await assert.rejects(h.post(body(id(101)),
    { ...account, characterId: 8 }), { statusCode: 403 });
  assert.equal(h.db.calls.length, 4, 'foreign character rejected before SQL');
  assert.equal(h.db.frames.length, 0); assert.equal(h.db.nativeWakes, 0);
  publicIntent(view, semantic.expected);
  assert.equal(view.seq, stored.seq);
});

test('INTENT privacy controls: shared view cannot expose arbitrary payloads or classify malformed/other-action intents', () => {
  const invalid = [
    ['send_whisper', semanticCases[1].payload], ['allocate_stat_point', semanticCases[2].payload],
    ['hunt', semanticCases[1].payload],
    ['world_map_teleport', { intentVersion: 1, kind: 'farm' }],
    ['world_map_teleport', { intentVersion: '2', kind: 'farm' }],
    ['world_map_teleport', { intentVersion: 2, kind: 'town' }],
    ['stop_farm', { intentVersion: 1, nextFarmMap: 'pay_fild01' }],
    ['stop_farm', { intentVersion: 2, nextFarmMap: '' }],
    ['stop_farm', { intentVersion: 2, nextFarmMap: 123 }],
    ['stop_farm', { intentVersion: 2, nextFarmMap: 'x'.repeat(32) }],
    ['stop_farm', { intentVersion: 2, nextFarmMap: 'private/map' }],
    ['stop_farm', { intentVersion: '2', nextFarmMap: 'pay_fild01' }],
    ['stop_farm', null], ['stop_farm', []], ['stop_farm', 'private'],
  ];
  for (const [action, payload] of invalid) publicIntent(buildCommandView({ ...row(), action, payload }, ''), null);
});

test('SEQ numeric boundary: only positive safe integer command_seq is exposed, never revision fallback', () => {
  for (const seq of [undefined, null, '', '301', 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const view = buildCommandView({ ...row(), seq }, '');
    assert.ok(!('seq' in view), `invalid seq ${String(seq)} must not become a revision fallback`);
  }
  assert.equal(buildCommandView({ ...row(), seq: Number.MAX_SAFE_INTEGER }, '').seq, Number.MAX_SAFE_INTEGER);
});

test('SEQ controls: production grant/frame/Native-wait validators reject bad input, not permissive doubles', async () => {
  const calls = [];
  assert.throws(() => enqueueCommand({}, row(), { sql: text => calls.push(text), resultSeq: true }), /COMMAND_WRITE_UNGRANTED/);
  assert.equal(calls.length, 0, 'forged writer grant must fail before SQL');
  const frame = { v: 1, t: 'command', cid: 7, command: { commandId: id(51), charId: 7, status: 'CONFIRMED', seq: 701 } };
  assert.equal(validCommandFrame(frame, 7), true);
  assert.equal(validCommandFrame(frame, 8), false);
  assert.equal(validCommandFrame({ ...frame, command: { ...frame.command, status: 'invented' } }, 7), false);
  assert.equal(validCommandFrame({ ...frame, command: { ...frame.command, commandId: 'not-a-uuid' } }, 7), false);
  const violations = [];
  assert.throws(() => runWithHandlerNativeWaitContext({ mode: 'test', onViolation: e => violations.push(e) },
    () => assertHandlerNativeWaitAllowed('waitForResetCommand')), /HANDLER_NATIVE_WAIT_FORBIDDEN/);
  assert.equal(violations.length, 1);
});
