// W2 fix11 (review10 M3/m7/m2/m1/M6 + DECISIONS 2026-10-18 "W2 review10 的 M1／M3 裁定"):
// the server says, in one field, that a failed command POST was refused before anything was stored
// (admission: 'refused'); the browser reads only that field. No runtime, DB connection or Native executor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createItemActionAdmission } from '../ops/ro-stack/item-action-admission.mjs';
import * as intentModule from '../ops/ro-stack/command-request-intent.mjs';
import { createCommandReplay } from '../ops/ro-stack/command-replay.mjs';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

// Loaded dynamically so a missing module is a behavioural FAIL per case, not a crash of the whole file.
const mark = await import('../ops/ro-stack/command-admission-mark.mjs').catch(() => ({}));
const replayModule = await import('../ops/ro-stack/command-replay.mjs');
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}
// The production class, not a copy: five arguments, the fifth is the admission verdict.
const HttpError = runInNewContext(section('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const account = { accountId: 3, characterId: 7 };
const noteWorldRead = () => intentModule.noteWorldRead?.();
const noteWrite = () => intentModule.noteWrite?.();
const verdict = target => mark.admissionVerdict?.(target);
const worldRefusal = (status = 409, message = 'SELECTION_CHANGED') => async () => { noteWorldRead(); throw new HttpError(status, message); };
const memoryRefusal = (status, message = 'refused') => async () => { throw new HttpError(status, message); };
const body = () => ({ commandId: randomUUID() });

// ---- the HTTP-edge rule ------------------------------------------------------------------------
test('withAdmission (fix12, opt-in): no verdict adds nothing for any status; success carries nothing', () => {
  const add = mark.withAdmission;
  assert.equal(typeof add, 'function');
  for (const status of [400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504])
    assert.deepEqual(add(status, { error: 'x' }, undefined), { error: 'x' }, String(status));
  assert.deepEqual(add(202, { command: {} }, undefined), { command: {} });
  assert.deepEqual(add(409, { command: { commandId: 'a' } }, undefined), { command: { commandId: 'a' } }, 'a body that carries a command is not a refusal');
  assert.deepEqual(add(409, { code: 'command_result_unknown' }, undefined), { code: 'command_result_unknown' });
});

test('withAdmission: the server verdict outranks the status class', () => {
  const add = mark.withAdmission;
  assert.deepEqual(add(503, { code: 'INVENTORY_INDEX_UNAVAILABLE' }, 'refused'), { code: 'INVENTORY_INDEX_UNAVAILABLE', admission: 'refused' });
  assert.deepEqual(add(409, { error: 'x' }, 'unknown'), { error: 'x' }, 'ambiguous resend: no claim');
  assert.deepEqual(add(502, 'proxy', 'refused'), 'proxy', 'only objects can carry the field');
});

// ---- the wrapper's verdicts ----------------------------------------------------------------------
test('first attempt: no extra read, an unmarked refusal stays unmarked (opt-in)', async () => {
  let reads = 0;
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { reads++; return null; } });
  const error = await submit(account, body(), worldRefusal(409)).then(() => null, e => e);
  assert.equal(error.statusCode, 409); assert.equal(reads, 0);
  assert.equal(verdict(error), undefined);
  assert.deepEqual(mark.withAdmission(409, { error: error.message }, verdict(error)), { error: 'SELECTION_CHANGED' });
});

test('pre-INSERT 503 from the admission store itself is refused', async () => {
  const submit = createItemActionAdmission({ HttpError, maxEntries: 1 });
  submit(account, body(), () => new Promise(() => {})).catch(() => {});
  await Promise.resolve();
  const error = await submit(account, body(), async () => ({ status: 202, data: {} })).then(() => null, e => e);
  assert.equal(error.statusCode, 503); assert.equal(error.publicCode, 'ITEM_ACTION_ADMISSION_CAPACITY');
  assert.equal(error.admission, 'refused');
  assert.deepEqual(mark.withAdmission(503, { code: error.publicCode }, verdict(error) ?? error.admission),
    { code: 'ITEM_ACTION_ADMISSION_CAPACITY', admission: 'refused' });
});

test('m2: a body-only refusal of a marked resend costs 0 SQL and is a definite refusal (fix13: only "invalid" marks)', async () => {
  for (const status of [400, 409, 422]) {
    let reads = 0;
    const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { reads++; return null; } });
    const proven = async () => { throw new HttpError(status, 'refused', 0, '', 'invalid'); };
    const error = await submit(account, body(), proven, '/api/status-point', { resend: true }).then(() => null, e => e);
    assert.equal(error.statusCode, status); assert.equal(reads, 0, `${status}: nothing was consulted, so nothing needs recovering`);
    assert.equal(verdict(error), 'refused', String(status));
  }
});

test('m2: the rate cap (429) of a marked resend is unknown and reads nothing', async () => {
  let reads = 0;
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { reads++; return null; } });
  const error = await submit(account, body(), memoryRefusal(429), '/api/status-point', { resend: true }).then(() => null, e => e);
  assert.equal(reads, 0);
  assert.equal(verdict(error), 'unknown', 'another process may have stored the first copy');
  assert.deepEqual(mark.withAdmission(429, { error: 'x' }, verdict(error)), { error: 'x' });
});

test('a memory 5xx (state such as a disabled feature) of a marked resend still looks up the stored command', async () => {
  for (const status of [500, 503]) {
    let reads = 0;
    const stored = { status: 202, data: { command: { status: 'CONFIRMED' } } };
    const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { reads++; return stored; } });
    assert.equal(await submit(account, body(), memoryRefusal(status), '/api/gacha/draw', { resend: true }), stored);
    assert.equal(reads, 1, String(status));
  }
});

test('a world refusal of a marked resend recovers the stored command (one read)', async () => {
  let reads = 0;
  const stored = { status: 202, data: { command: { status: 'CONFIRMED' } } };
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { reads++; return stored; } });
  assert.equal(await submit(account, body(), worldRefusal(), '/api/item-action', { resend: true }), stored);
  assert.equal(reads, 1);
});

test('m7 (fix13): a verified empty lookup proves nothing, whatever the status: unknown (the first copy may still be in flight)', async () => {
  for (const status of [409, 503]) {
    const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => replayModule.NO_STORED_COMMAND });
    const error = await submit(account, body(), worldRefusal(status), '/api/item-action', { resend: true }).then(() => null, e => e);
    assert.equal(error.statusCode, status);
    assert.equal(verdict(error), 'unknown', String(status));
  }
});

test('m7: an unverifiable or failing lookup keeps the refusal unknown (never claims "not stored")', async () => {
  for (const recoverReplay of [async () => null, async () => { throw new HttpError(500, 'db down'); }]) {
    const submit = createItemActionAdmission({ HttpError, recoverReplay });
    const error = await submit(account, body(), worldRefusal(409), '/api/item-action', { resend: true }).then(() => null, e => e);
    assert.equal(error.statusCode, 409); assert.equal(verdict(error), 'unknown');
  }
});

test('m7: a refusal returned as a reply (not thrown) gets the same verdicts without mutating the original', async () => {
  const original = { status: 409, data: { code: 'GACHA_INVENTORY_STALE' } };
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => replayModule.NO_STORED_COMMAND });
  const reply = await submit(account, body(), async () => { noteWorldRead(); return original; }, '/api/gacha/draw', { resend: true });
  assert.equal(reply.status, 409); assert.equal(verdict(reply), 'unknown');
  assert.equal(verdict(original), undefined, 'the operation result is shared; stamp a copy');
  const unknown = await createItemActionAdmission({ HttpError, recoverReplay: async () => null })(
    account, body(), async () => { noteWorldRead(); return original; }, '/api/gacha/draw', { resend: true });
  assert.equal(verdict(unknown), 'unknown');
});

test('a conflicting payload stays final (no lookup) but claims nothing', async () => {
  let reads = 0;
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { reads++; return null; } });
  const first = body();
  await submit(account, first, async () => ({ status: 202, data: {} }));
  const error = await submit(account, { ...first, extra: 1 }, async () => ({ status: 202, data: {} }), '/api/item-action', { resend: true })
    .then(() => null, e => e);
  assert.equal(error.statusCode, 409); assert.equal(reads, 0);
  assert.deepEqual(mark.withAdmission(409, { code: 'idempotency_conflict' }, verdict(error)), { code: 'idempotency_conflict' });
});

test('DB queue full is a refusal only while no write was issued', async () => {
  const queueFull = () => Object.assign(new Error('Queue limit reached.'), {});
  const submit = createItemActionAdmission({ HttpError });
  const before = await submit(account, body(), async () => { noteWorldRead(); throw queueFull(); }).then(() => null, e => e);
  assert.equal(verdict(before), 'refused', 'a read (or an INSERT that never reached the pool) did not store anything');
  const after = await createItemActionAdmission({ HttpError })(account, body(), async () => { noteWrite(); throw queueFull(); }).then(() => null, e => e);
  assert.equal(verdict(after), 'unknown', 'after a write the first copy may exist');
});

// ---- who records world reads and writes ---------------------------------------------------------
test('the production sql() records a world read (every statement) and a completed write', async () => {
  const text = section('async function sql(statement', '\n// C3 SERVER OPS');
  const seen = [];
  const run = runInNewContext(text + '\nsql', {
    webHotPathDiagnosticEnabled: false, noteWorldRead: () => seen.push('read'), noteWrite: () => seen.push('write'),
    databaseQueueFull: error => error?.message === 'Queue limit reached.',
    executeSql: async statement => { if (statement.includes('FULL')) throw new Error('Queue limit reached.'); if (statement.includes('BAD')) throw new Error('lost'); return 'ok'; },
    databaseQueue: Promise.resolve(),
  });
  await run('SELECT 1'); assert.deepEqual(seen.splice(0), ['read']);
  await run('INSERT IGNORE x'); assert.deepEqual(seen.splice(0), ['read', 'write']);
  await assert.rejects(run('INSERT FULL'), /Queue limit/); assert.deepEqual(seen.splice(0), ['read'], 'the pool refused it: nothing was written');
  await assert.rejects(run('INSERT BAD'), /lost/); assert.deepEqual(seen.splice(0), ['read', 'write'], 'unknown outcome counts as a write');
});

test('the live snapshot read is a world read, and the context is request-scoped', async () => {
  const { createPushReadModel } = await import('../ops/ro-stack/dashboard-push-read-model.mjs');
  const live = { accountId: 3, charId: 7, commandId: 'c', hash: 'h' };
  await intentModule.withRequestIntent(live, async () => { createPushReadModel({ mirror: () => null }).snapshot(account); });
  assert.equal(live.worldRead, true, 'the live read model is what item/equip refusals are judged against');
  const intent = { accountId: 3, charId: 7, commandId: 'c', hash: 'h' };
  intentModule.noteWorldRead?.();
  await intentModule.withRequestIntent(intent, async () => { await Promise.resolve(); intentModule.noteWorldRead(); });
  assert.equal(intent.worldRead, true); assert.equal(intent.wrote ?? false, false);
  await intentModule.withRequestIntent(intent, async () => { intentModule.noteWrite(); });
  assert.equal(intent.wrote, true);
});

// ---- the production HTTP edge ---------------------------------------------------------------------
function edge() {
  const bodies = [];
  const publicErrorMessage = runInNewContext(section('function publicErrorMessage(', '\nfunction ') + '\npublicErrorMessage', { Error });
  const context = {
    HttpError, httpErrorStatus, codedErrorBody, publicErrorMessage, playerRefusalCode: () => ({}),
    console: { error() {} }, Buffer, performance, addWebLatencyDuration() {}, securityHeaders: {}, JSON,
    queueFullResponse: () => null, requestMetricUrl: new URL('http://x/api/item-action'), request: { method: 'POST' },
    databaseQueueFull: error => error?.message === 'Queue limit reached.',
  };
  context.withAdmission = mark.withAdmission; context.admissionVerdict = mark.admissionVerdict;
  const json = runInNewContext(section('function json(response, status, body', '\nfunction requestOrigin(') + '\njson', context);
  context.json = json;
  const failure = runInNewContext('(async (response, error) => {' + section('  } catch (error) {\n    response.admissionVerdict = admissionVerdict(error);','\n}\n\nconst dashboardServer')
    .replace('  } catch (error) {\n', '').replace(/\n  \}$/, '') + '\n})', context);
  return { bodies, failure: async (error, route = true) => {
    const response = { playerCommandRoute: route, writeHead(status) { this.status = status; }, end(payload) { this.payload = JSON.parse(payload); } };
    await failure(response, error);
    return response;
  } };
}

test('production catch block: a command route error carries the field; other routes and unflagged 5xx do not', async () => {
  const e = edge();
  let response = await e.failure(new HttpError(409, 'agent_not_owner'));
  assert.equal(response.status, 409); assert.equal(Object.hasOwn(response.payload, 'admission'), false, 'opt-in: an unmarked 4xx claims nothing');
  response = await e.failure(new HttpError(409, 'agent_not_owner', 0, '', 'refused'));
  assert.equal(response.payload.admission, 'refused');
  response = await e.failure(new HttpError(503, '背包資料尚未就緒，請稍後再試', 0, 'INVENTORY_INDEX_UNAVAILABLE', 'refused'));
  assert.equal(response.status, 503); assert.equal(response.payload.admission, 'refused'); assert.equal(response.payload.code, 'INVENTORY_INDEX_UNAVAILABLE');
  response = await e.failure(new HttpError(503, 'COMMAND_ADMISSION_UNKNOWN'));
  assert.equal(response.status, 503); assert.equal(Object.hasOwn(response.payload, 'admission'), false, 'stored but unread: unknown');
  response = await e.failure(new HttpError(409, 'agent_not_owner'), false);
  assert.equal(Object.hasOwn(response.payload, 'admission'), false, 'not a command route');
  const ambiguous = new HttpError(409, 'SELECTION_CHANGED'); mark.stampAdmission?.(ambiguous, 'unknown');
  response = await e.failure(ambiguous);
  assert.equal(Object.hasOwn(response.payload, 'admission'), false);
});

test('production catch block: DB queue full on a command route is a coded 503 and follows the write rule', async () => {
  const e = edge(), queueFull = new Error('Queue limit reached.');
  mark.stampAdmission?.(queueFull, 'refused');
  const response = await e.failure(queueFull);
  assert.equal(response.status, 503); assert.equal(response.payload.code, 'DB_QUEUE_FULL'); assert.equal(response.payload.admission, 'refused');
  const written = new Error('Queue limit reached.'); mark.stampAdmission?.(written, 'unknown');
  assert.equal(Object.hasOwn((await e.failure(written)).payload, 'admission'), false);
});

test('the request handler marks command routes and passes the verdict to json()', () => {
  assert.match(source, /response\.playerCommandRoute = isPlayerCommandRoute\(url\.pathname, request\.method\)/);
  assert.match(source, /response\.admissionVerdict = admissionVerdict\(reply\)/);
  assert.match(source, /response\.admissionVerdict = admissionVerdict\(error\)/);
  assert.match(section('function json(response, status, body', '\nfunction requestOrigin('), /response\.playerCommandRoute[\s\S]*withAdmission\(status, body, response\.admissionVerdict\)/);
});

// ---- throw sites that know "nothing was stored" ------------------------------------------------
test('the known pre-INSERT 5xx throw sites carry the verdict', () => {
  assert.equal(source.match(/HttpError\(503, '背包資料尚未就緒，請稍後再試', 0, 'INVENTORY_INDEX_UNAVAILABLE', 'refused'\)/g)?.length, 3);
  assert.match(source, /HttpError\(503, 'SERVICE_ENTRY_ADMISSION_UNAVAILABLE', 0, '', 'refused'\)/);
  const gacha = read('../ops/ro-stack/gacha-transaction.mjs');
  assert.match(gacha, /fail\(503, 'GACHA_DISABLED', 'refused'\)/);
  assert.match(gacha, /fail\(503, entry\.reason \|\| 'GACHA_NATIVE_CONTRACT_PENDING', 'refused'\)/);
  assert.match(gacha, /const fail = \(status, message, admission\) => \{ throw Object\.assign\(new Error\(message\), \{ status, statusCode: status, \.\.\.\(admission \? \{ admission \} : \{\}\) \}\); \}/);
});

// ---- m1: world refusals of item actions are HTTP errors the wrapper can classify --------------------
test('m1: item refusals thrown by the world are HttpError, not bare Error', () => {
  const queue = section('async function queueItemAction(', '\nasync function ');
  for (const text of ['遊戲伺服器尚未同步此道具', '此裝備目前無法穿上', '此裝備目前未穿戴', '此道具無法使用', '卡片或裝備狀態不符', '無效的道具操作'])
    assert.doesNotMatch(queue, new RegExp(`new Error\\('${text}'\\)`), text);
  assert.doesNotMatch(queue, /new Error\(equipRestriction\)/);
  assert.match(queue, /new HttpError\(400, '遊戲伺服器尚未同步此道具', 0, '', 'refused'\)/);
  assert.match(queue, /new HttpError\(400, '此裝備目前無法穿上', 0, '', 'refused'\)/);
});

// ---- the replay: unsupported vs empty ---------------------------------------------------------------
test('replay: an empty verified lookup is NO_STORED_COMMAND; an unsupported namespace stays null', async () => {
  const run = (readAdmission, namespace) => intentModule.withRequestIntent(
    intentModule.requestIntent(account, { commandId: 'a'.repeat(8) + '-aaaa-4aaa-8aaa-' + 'a'.repeat(12) }, namespace),
    () => createCommandReplay({ readAdmission, HttpError })(account, { commandId: 'a'.repeat(8) + '-aaaa-4aaa-8aaa-' + 'a'.repeat(12) }, namespace));
  assert.equal(await run(async () => null, '/api/status-point'), replayModule.NO_STORED_COMMAND);
  assert.equal(await run(async () => { throw new Error('must not read'); }, '/api/supply-cycle'), null);
});

// ---- M6: automation relocation ids ----------------------------------------------------------------
test('M6: an automation start that relocates names its teleport and farm activation from the request id', () => {
  const canary = section('async function queueCanaryAutomation(', 'function parseNoviceCommandRow(');
  assert.match(canary, /queuePlayerWorldMapTeleport\(account, controller, targetMap, 'farm', \{ requestId \}\)/);
  assert.match(canary, /const requestId = teleportRequestId\(body\.commandId, \(\) => new HttpError\(422, 'invalid_request_id'\)\)/);
  const activation = section('async function farmSelectionActivation(', 'async function queueArrivedFarmActivation(');
  assert.match(activation, /requestId \? teleportStepCommandId\(requestId, 'farm-activation'\) : randomUUID\(\)/);
});

// M6, executed: two Dashboard processes (separate memory, one durable command table keyed like INSERT IGNORE) receive
// the same automation start whose farm target is on another map. The second must not teleport again, and neither may
// name a relocation step with a random id.
const { createFarmOperationLifecycle } = await import('../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs');
const { W1_ACTION, buildW1CommandPayload } = await import('../ops/ro-stack/persistent-agent/web-canary.mjs');
const { teleportRequestId, teleportStepCommandId } = await import('../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs');
test('M6: the same automation start reaching two processes queues one teleport and one farm activation id', async () => {
  const rows = new Map(), wakes = [];
  const processFor = tag => {
    let serial = 0; const written = []; // W1 hotfix v2: the farm activation lives in the durable intent record only
    const farmOperations = createFarmOperationLifecycle();
    const context = {
      assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
      HttpError, W1_ACTION, buildW1CommandPayload, teleportRequestId, teleportStepCommandId, farmOperations,
      deferredFarmResume: new Map(), randomUUID: () => `${tag}${++serial}-random`,
      SERVER_AGENT_OWNER: 'SERVER_AGENT', nativeSupplyPolicyCommandEnabled: false,
      farmMapEligibility: map => ({ map: { map }, farmable: true, farmSelectionAvailable: true }),
      playerWorldMapProjection: { farmRows: new Map([['pay_fild04', { kind: 'farm', farmSelectionAvailable: true, name: 'Field', landing: { x: 1, y: 2 } }]]), townRows: new Map() },
      playerWorldMapAvailability: async () => ({ maps: [{ map: 'pay_fild04', buttonState: 'AVAILABLE', cost: 0, cooldownSeconds: 0 }] }),
      mapRoutingIndex: { maps: {} }, FARM_MAP_SOURCE: { PLAYER_OVERRIDE: 'PLAYER_OVERRIDE' },
      buildCanonicalFarmRules: async (_account, rules) => rules, readPersistedRelocation: async () => null,
      writePersistedRelocation: async (_account, _map, _kind, extra) => { written.push(extra); }, writeJsonAtomic: async () => {}, join: (...parts) => parts.join('/'),
      instancesRoot: '', instanceId: String, observationConfigCache: new Map(), clearPersistedRelocation: async () => {},
      coordinatorDeadlineMsForRouteSteps: () => 1000, readGrindTarget: async () => null,
      queueOwnershipCommand: async (_account, charId, request) => {
        const commandId = request.commandId ?? context.randomUUID();
        if (!rows.has(commandId)) { rows.set(commandId, { action: request.action, commandId, by: tag }); wakes.push(commandId); }
        return { commandId, status: 'QUEUED' };
      },
      farmSelectionActivation: null,
    };
    const api = runInNewContext(
      section('async function farmSelectionActivation(', 'async function queueArrivedFarmActivation(') + '\n' +
      section('function worldMapSelectionRefusal(', '// W2 fix17 (review15 B1, layer 1)') + '\n' +
      section('async function queuePlayerWorldMapTeleport(', '\n// ---------------------------------------------------------------------------') + '\n' +
      section('async function queueCanaryAutomation(', 'function parseNoviceCommandRow(') + '\n({ queueCanaryAutomation })', context);
    const controller = { available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', revision: 7,
      liveStatus: { fresh: true, map: 'prontera' }, farmTarget: { targetMap: 'pay_fild04' },
      actions: { startFarm: true }, actionBlockers: {} };
    return { written, start: body => api.queueCanaryAutomation(account, controller, body) };
  };
  const commandId = randomUUID(), body = { action: 'start', commandId };
  const first = processFor('a'), second = processFor('b');
  const one = await first.start(body), again = await second.start(body);
  assert.equal(one.command.commandId, commandId, 'the teleport is named by the request id');
  assert.equal(again.command.commandId, commandId);
  assert.deepEqual([...rows.keys()], [commandId], 'one durable teleport row, no second id from the other process');
  assert.deepEqual(wakes, [commandId], 'Native is woken once');
  const derived = teleportStepCommandId(commandId, 'farm-activation');
  assert.equal(first.written.at(-1).activation.commandId, derived);
  assert.equal(second.written.at(-1).activation.commandId, derived, 'the later farm start has the same key in both processes');
  assert.doesNotMatch(JSON.stringify([...rows.values()]), /random/);
});

test('a resend that hits the admission store capacity claims nothing (another process may hold the first copy)', async () => {
  const full = createItemActionAdmission({ HttpError, maxEntries: 1 });
  full(account, body(), () => new Promise(() => {}), '/api/item-action').catch(() => {});
  await Promise.resolve();
  const error = await full(account, body(), async () => ({ status: 202, data: {} }), '/api/item-action', { resend: true }).then(() => null, e => e);
  assert.equal(error.statusCode, 503); assert.equal(error.admission, undefined);
  assert.deepEqual(mark.withAdmission(503, { code: error.publicCode }, verdict(error)), { code: 'ITEM_ACTION_ADMISSION_CAPACITY' });
});

test('a payload conflict found by the world read of a marked resend is final: no durable lookup', async () => {
  let reads = 0;
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { reads++; return null; } });
  const error = await submit(account, body(), worldRefusal(409, 'idempotency_conflict'), '/api/item-action', { resend: true }).then(() => null, e => e);
  assert.equal(error.statusCode, 409); assert.equal(reads, 0);
  assert.equal(verdict(error), 'unknown', 'a conflicting payload claims nothing');
});

// "系統狀態暫時無法讀取，已停止操作以保護角色": the controller status could not be read, so the route stopped before writing.
test('the fail-closed "system state unreadable" 503 is a refusal at every site that precedes any write (thrown and replied)', () => {
  const text = '系統狀態暫時無法讀取，已停止操作以保護角色';
  const count = needle => source.split(needle).length - 1;
  // G8L-211 P-ASYNC-Q adds two pre-write sites in queueOwnershipCommand (mirror missing, relay generation changed).
  // G8L-211 F098 removes queueEdenEnrollment and its pre-write site (main dashboard.mjs:7767): six become five.
  // G8L-211 P4 W-b removes queueOnboardingResume and its pre-write site (main 4acd01416 dashboard.mjs:7475): five become four.
  // G8L-211 D1 (1f9b622bd) removes the unreferenced queue guard and its site: four become three. M7 (2f1430884) moves the job-change
  // site to social-chat.mjs unchanged: two here, one there.
  const social = readFileSync(new URL('../ops/ro-stack/social-chat.mjs', import.meta.url), 'utf8');
  assert.equal(social.split(`HttpError(503, '${text}', 0, '', 'refused')`).length - 1, 1, 'job change, before its command is queued');
  assert.equal(count(`HttpError(503, '${text}', 0, '', 'refused')`), 2,'quest dispatch / quest commit follow store.save / claimCommit: no mark (m1)');
  // P4 W-b also removes the two quest-only sites of this form (commitRegisteredJobChange, sendQuestCommitCommand): two become zero.
  assert.equal(count(`HttpError(503, '${text}')`), 0);
  // fix1: the same five pre-write refusals, including the one moved into shared admission; no lower coverage floor.
  const admission = readFileSync(new URL('../ops/ro-stack/command-admission.mjs', import.meta.url), 'utf8');
  const moved = [...admission.matchAll(/if \(!capability\) throw refuse\(503, 'PLAYER_STATE_UNAVAILABLE', 'refused'\);/g)].length;
  assert.equal(moved, 1);
  assert.equal(count(`error: '${text}', admission: 'refused',`) + moved, 5);
});

test('a reply that carries the field itself keeps it on a first attempt; a marked resend verdict outranks it', async () => {
  const refusedReply = () => ({ status: 503, data: { error: 'x', admission: 'refused' }, headers: {} });
  const first = await createItemActionAdmission({ HttpError })(account, body(), async () => refusedReply());
  assert.equal(first.data.admission, 'refused');
  const resend = await createItemActionAdmission({ HttpError, recoverReplay: async () => null })(
    account, body(), async () => { noteWorldRead(); return refusedReply(); }, '/api/status-point', { resend: true });
  assert.equal(verdict(resend), 'unknown');
  assert.equal(Object.hasOwn(resend.data, 'admission'), false, 'the first-attempt claim must not leak into an unknown resend');
  assert.deepEqual(mark.withAdmission(503, resend.data, verdict(resend)), { error: 'x' });
  const empty = await createItemActionAdmission({ HttpError, recoverReplay: async () => replayModule.NO_STORED_COMMAND })(
    account, body(), async () => { noteWorldRead(); return refusedReply(); }, '/api/status-point', { resend: true });
  assert.deepEqual(mark.withAdmission(503, empty.data, verdict(empty)), { error: 'x' }, 'an empty lookup does not turn the claim back on (fix13)');
});
