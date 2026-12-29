// W2 fix13 (DECISIONS 2026-10-18 "fix12 風險 2 裁定"): a marked resend whose durable lookup finds nothing is NOT proof of a
// refusal (the first copy may still be in flight between its world read and its INSERT), and a 0-SQL "refused" on a resend
// may rest only on checks of the request body itself. No runtime, DB connection or Native executor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createItemActionAdmission } from '../ops/ro-stack/item-action-admission.mjs';
import { allocationPayload, createCommandAdmission } from '../ops/ro-stack/command-admission.mjs';
import * as intentModule from '../ops/ro-stack/command-request-intent.mjs';
import * as mark from '../ops/ro-stack/command-admission-mark.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}
const HttpError = runInNewContext(section('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const account = { accountId: 3, characterId: 7 };
const id = () => randomUUID();
const noteWorldRead = () => intentModule.noteWorldRead();
// What the browser would see for a failed POST: the verdict the edge stamps, applied to the error body.
const wire = (status, data, thrown) => mark.withAdmission(status, data, mark.admissionVerdict(thrown));
const failure = promise => promise.then(() => null, error => error);

// ---- 1. the slow-request race ---------------------------------------------------------------------------------------
// Two admission instances stand for two processes (or a restart) in front of one durable table. The first copy has read
// the world and is slow; the resend arrives meanwhile, finds the world changed and refuses; its lookup finds nothing.
// The first copy then INSERTs. Claiming "refused" for the resend would be a lie the browser cannot take back.
function race({ resendThrows }) {
  const table = new Map();
  const recoverReplay = async (_account, body) => table.get(body.commandId) ?? mark.NO_STORED_COMMAND;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const commandId = id();
  const slowFirst = createItemActionAdmission({ HttpError, recoverReplay })(account, { commandId }, async () => {
    noteWorldRead();
    await gate;                                   // slow: the INSERT happens after the resend's lookup
    const reply = { status: 202, data: { command: { commandId, status: 'PENDING' } }, headers: {} };
    table.set(commandId, reply);
    return reply;
  });
  const resend = createItemActionAdmission({ HttpError, recoverReplay })(account, { commandId }, async () => {
    noteWorldRead();
    if (resendThrows) throw new HttpError(409, 'SELECTION_CHANGED', 0, '', 'refused');
    return { status: 409, data: { error: 'SELECTION_CHANGED', admission: 'refused' }, headers: {} };
  }, '/api/item-action', { resend: true });
  return { table, commandId, slowFirst, resend, release };
}

for (const resendThrows of [true, false]) {
  test(`race: a resend refused while the slow first copy is still in flight is not claimed refused (${resendThrows ? 'thrown' : 'replied'})`, async () => {
    const r = race({ resendThrows });
    const outcome = resendThrows ? await failure(r.resend) : await r.resend;
    assert.equal(r.table.size, 0, 'the lookup ran before the first copy INSERTed: it saw nothing');
    r.release();
    await r.slowFirst;
    assert.equal(r.table.has(r.commandId), true, 'the first copy was stored after all');
    assert.notEqual(mark.admissionVerdict(outcome), 'refused', 'the resend must not claim a refusal of a command that was accepted');
    const status = resendThrows ? outcome.statusCode : outcome.status;
    const data = resendThrows ? { error: 'SELECTION_CHANGED' } : outcome.data;
    assert.equal(Object.hasOwn(wire(status, data, outcome), 'admission'), false, '結果未定: the browser keeps listening');
  });
}

test('race: an empty lookup is unknown even when the 4xx came from a memory-only refusal with no world read', async () => {
  let lookups = 0;
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { lookups++; return mark.NO_STORED_COMMAND; } });
  const error = await failure(submit(account, { commandId: id() }, async () => { throw new HttpError(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED', 0, '', 'refused'); }, '/api/item-action', { resend: true }));
  assert.equal(lookups, 1, 'a state-dependent mark is settled by the durable lookup, never assumed');
  assert.equal(mark.admissionVerdict(error), 'unknown');
});

// ---- 2. only a check of the request body may refuse a resend without a lookup -------------------------------------
test('a body-only mark (admission "invalid") refuses a resend with 0 SQL and arrives on the wire as "refused"', async () => {
  let lookups = 0;
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { lookups++; return null; } });
  const error = await failure(submit(account, { commandId: id() }, async () => { throw new HttpError(400, '無效的道具操作', 0, '', 'invalid'); }, '/api/item-action', { resend: true }));
  assert.equal(lookups, 0);
  assert.equal(mark.admissionVerdict(error), 'refused');
  assert.deepEqual(wire(400, { error: 'x' }, error), { error: 'x', admission: 'refused' });
});

test('a body-only mark on a first attempt is still the claim "refused"; "invalid" never reaches the wire', async () => {
  const error = await failure(createItemActionAdmission({ HttpError })(account, { commandId: id() }, async () => { throw new HttpError(400, 'x', 0, '', 'invalid'); }));
  assert.equal(mark.admissionVerdict(error), 'refused');
  assert.equal(wire(400, { error: 'x' }, error).admission, 'refused');
  const wrote = await failure(createItemActionAdmission({ HttpError })(account, { commandId: id() }, async () => { intentModule.noteWrite(); throw new HttpError(400, 'x', 0, '', 'invalid'); }));
  assert.equal(mark.admissionVerdict(wrote), 'unknown', 'a request that already wrote claims nothing');
});

test('a state-dependent mark with no world read is not trusted on a resend (lookup, then unknown)', async () => {
  for (const [status, code] of [[503, 'GACHA_DISABLED'], [503, 'SERVICE_ENTRY_ADMISSION_UNAVAILABLE'], [409, 'SUPPLY_IN_PROGRESS']]) {
    let lookups = 0;
    const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { lookups++; return mark.NO_STORED_COMMAND; } });
    const error = await failure(submit(account, { commandId: id() }, async () => { throw new HttpError(status, code, 0, '', 'refused'); }, '/api/item-action', { resend: true }));
    assert.equal(lookups, 1, code);
    assert.equal(mark.admissionVerdict(error), 'unknown', code);
    const first = await failure(createItemActionAdmission({ HttpError })(account, { commandId: id() }, async () => { throw new HttpError(status, code, 0, '', 'refused'); }));
    assert.equal(mark.admissionVerdict(first), 'refused', `${code} on a first attempt keeps the claim`);
  }
});

test('character_required depends on the session, not the body: refused on a first attempt, no claim on a resend', async () => {
  const noCharacter = { accountId: 3 };
  const first = await failure(createItemActionAdmission({ HttpError })(noCharacter, { commandId: id() }, async () => ({ status: 202, data: {} })));
  assert.equal(first.statusCode, 409); assert.equal(mark.admissionVerdict(first), 'refused');
  const resend = await failure(createItemActionAdmission({ HttpError })(noCharacter, { commandId: id() }, async () => ({ status: 202, data: {} }), '/api/item-action', { resend: true }));
  assert.equal(resend.statusCode, 409); assert.notEqual(mark.admissionVerdict(resend), 'refused');
  const badId = await failure(createItemActionAdmission({ HttpError })(account, { commandId: 'nope' }, async () => ({ status: 202, data: {} }), '/api/item-action', { resend: true }));
  assert.equal(badId.statusCode, 422); assert.equal(mark.admissionVerdict(badId), 'refused', 'a malformed id is a body check');
});

test('the capacity refusal is claimed on a first attempt only; the per-character 429 never on a resend', async () => {
  const submit = createItemActionAdmission({ HttpError, maxEntries: 1, retentionMs: 10 ** 9 });
  void submit(account, { commandId: id() }, async () => new Promise(() => {}));
  const first = await failure(submit(account, { commandId: id() }, async () => ({ status: 202, data: {} })));
  assert.equal(first.statusCode, 503); assert.equal(mark.admissionVerdict(first), 'refused');
  const resend = await failure(submit(account, { commandId: id() }, async () => ({ status: 202, data: {} }), '/api/item-action', { resend: true }));
  assert.equal(resend.statusCode, 503); assert.notEqual(mark.admissionVerdict(resend), 'refused');
}, { timeout: 2000 });

// ---- 3. the marks in dashboard.mjs: which ones are body-only ---------------------------------------------------------
test('only body checks refuse malformed allocations before capabilities or SQL, with the original Chinese 400 and invalid mark', async () => {
  const invalid = [...source.matchAll(/HttpError\(\d+, '([^']*)', 0, '', 'invalid'\)/g)].map(match => match[1]).sort();
  assert.deepEqual(invalid, ['無效的技能', '無效的能力值', '無效的道具操作'].sort());
  // No state-dependent invalid mark: only the three body checks and the size limit of the body itself.
  const invalidSites = [...source.matchAll(/[^\n]*'invalid'\)[^\n]*/g)].map(match => match[0].trim()).sort();
  assert.deepEqual(invalidSites, [
    "return new HttpError(413, '請求內容過大', 0, 'REQUEST_TOO_LARGE', 'invalid');", // requestBody: too large, before any handler reads it (ff811b423)
    "throw new HttpError(400, '無效的技能', 0, '', 'invalid');",
    "throw new HttpError(400, '無效的能力值', 0, '', 'invalid');",
    "throw new HttpError(400, '無效的道具操作', 0, '', 'invalid');",
  ].sort());
  const item = section('async function queueItemAction(', 'const id = instanceId(account.accountId)');
  assert.match(item, /HttpError\(400, '無效的道具操作', 0, '', 'invalid'\)/);
  assert.doesNotMatch(item, /\bawait\b/);
  let capabilityReads = 0, sql = 0;
  const unavailable = () => { capabilityReads++; throw Error('capability unavailable'); };
  const adm = createCommandAdmission({ capabilities: { read: unavailable },
    allocateStat: unavailable, allocateSkill: unavailable,
    refuse: (status, code, admission) => new HttpError(status, code, 0, '', admission) });
  for (const [row, action, body, message] of [
    ['stat.allocate', 'allocate_stat_point', { stat: 'pow' }, '無效的能力值'],
    ['skill.allocate', 'allocate_skill_point', { skillId: 65536 }, '無效的技能'],
  ]) {
    assert.equal(allocationPayload(action, body), null, 'the real pure validator rejects the body alone');
    const input = { ...body, commandId: id() };
    const direct = await failure(adm.admitCommandRow({ id: row }, account, input));
    assert.equal(direct.statusCode, 400); assert.equal(direct.message, message);
    assert.equal(direct.admission, 'invalid');
    const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { sql++; return null; } });
    const error = await failure(submit(account, input, () => adm.admitCommandRow({ id: row }, account, input), row, { resend: true }));
    assert.equal(error.statusCode, 400); assert.equal(error.message, message);
    assert.equal(mark.admissionVerdict(error), 'refused');
    assert.equal(wire(400, { error: message }, error).admission, 'refused');
  }
  assert.equal(capabilityReads, 0, 'format rejection works even without readable capabilities');
  assert.equal(sql, 0, 'no durable lookup or enqueue for malformed intent');
});

test('state_session_taken (a memory fact about which tab holds the character) is not claimed on a marked resend', () => {
  const guard = section("!stateSseBroker.canWrite(Number(account.characterId), request.headers['x-state-token'])", "const dispatch = async () => {");
  assert.match(guard, /response\.admissionVerdict = request\.headers\['x-command-resend'\] === '1' \? undefined : 'refused'/);
  assert.match(source, /if \(!mutationOriginAllowed\(request\)\)\s*return \(response\.admissionVerdict = 'refused', json\(response, 403/, 'the cross-site check reads only request headers');
});

// ---- 4. the 0-SQL shortcut has three preconditions: body-only mark, no world read, no write -----------------------------
test('a body-only mark after a world read or a write is no longer a function of the body: lookup, then unknown', async () => {
  for (const [what, before] of [['world read', noteWorldRead], ['write', () => intentModule.noteWrite()]]) {
    let lookups = 0;
    const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { lookups++; return mark.NO_STORED_COMMAND; } });
    const error = await failure(submit(account, { commandId: id() }, async () => { before(); throw new HttpError(400, 'x', 0, '', 'invalid'); }, '/api/item-action', { resend: true }));
    assert.equal(lookups, 1, what);
    assert.equal(mark.admissionVerdict(error), 'unknown', what);
  }
});

test('a refusal REPLY that carries admission "refused" (a state check) is not trusted on a resend without a lookup', async () => {
  let lookups = 0;
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { lookups++; return mark.NO_STORED_COMMAND; } });
  const reply = await submit(account, { commandId: id() }, async () => ({ status: 503, data: { error: 'x', admission: 'refused' }, headers: {} }), '/api/status-point', { resend: true });
  assert.equal(lookups, 1);
  assert.equal(mark.admissionVerdict(reply), 'unknown');
  assert.equal(Object.hasOwn(wire(reply.status, reply.data, reply), 'admission'), false);
});
