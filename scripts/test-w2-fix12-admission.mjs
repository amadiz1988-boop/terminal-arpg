// W2 fix12 (review11 B1/m1/m2 + DECISIONS 2026-10-18 "admission:'refused' 是明確選擇加入"):
// `admission: 'refused'` is opt-in. Only a throw/reply site that can prove "the main command and every preceding side
// effect are not written yet" says it; every other failure (bare Error, catch-all, an unmarked 4xx, a request that has
// already written, anything on a marked resend that no durable proof settles) carries no field = "結果未定".
// No runtime, DB connection or Native executor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createItemActionAdmission, createPlayerCommandCap } from '../ops/ro-stack/item-action-admission.mjs';
import * as intentModule from '../ops/ro-stack/command-request-intent.mjs';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import * as mark from '../ops/ro-stack/command-admission-mark.mjs';
import { createCommandAdmission, allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { entryFactoryFor } from './g211-tt/entries.mjs';
import { createMemoryDb } from './lib/g211-tt/memory-db.mjs';

const source = (readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/social-chat.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production source seam: ${start}`);
  return source.slice(a, b);
}
const HttpError = runInNewContext(section('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
const account = { accountId: 3, characterId: 7 };
const body = () => ({ commandId: randomUUID() });
const noteWorldRead = () => intentModule.noteWorldRead();
const noteWrite = () => intentModule.noteWrite();

// The production HTTP edge: the catch block of the request handler and json(), exactly as dashboard.mjs runs them.
function edge() {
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
  const failure = runInNewContext('(async (response, error) => {' + section('  } catch (error) {\n    response.admissionVerdict = admissionVerdict(error);', '\n}\n\nconst dashboardServer')
    .replace('  } catch (error) {\n', '').replace(/\n  \}$/, '') + '\n})', context);
  const response = () => ({ playerCommandRoute: true, writeHead(status) { this.status = status; }, end(payload) { this.payload = JSON.parse(payload); } });
  return {
    fail: failure,
    // submit(...) then what the browser would receive, through the reply path or the catch path.
    async send(submit, operation, namespace = '/api/status-point', options = {}) {
      const out = response();
      try {
        const reply = await submit(account, body(), operation, namespace, options);
        out.admissionVerdict = mark.admissionVerdict(reply);
        json(out, reply.status, reply.data, reply.headers);
      } catch (error) { await failure(out, error); }
      return out;
    },
  };
}
const plain = new Error('plain');
const hasField = out => Object.hasOwn(out.payload, 'admission');

// ---- B1: an error after the command row was written never claims "refused" ------------------------------------
const lateErrors = {
  'readAdmission SELECT cannot get a pool connection (400 by default)': () => Object.assign(new Error('DB_POOL_ACQUIRE_TIMEOUT'), { code: 'DB_POOL_ACQUIRE_TIMEOUT' }),
  'waitForResetCommand read fails (ER_QUERY_INTERRUPTED)': () => Object.assign(new Error('Query execution was interrupted'), { code: 'ER_QUERY_INTERRUPTED' }),
  'job-commit 409 JOB_CHANGE_NOT_CONFIRMED': () => new HttpError(409, 'JOB_CHANGE_NOT_CONFIRMED'),
  'butterfly stop 409 BUTTERFLY_STOP_UNCONFIRMED after the stop row': () => new HttpError(409, 'BUTTERFLY_STOP_UNCONFIRMED'),
  'a site that (wrongly) marked itself refused after a write': () => new HttpError(503, 'x', 0, '', 'refused'),
};
for (const [name, error] of Object.entries(lateErrors)) {
  test(`B1 first attempt, after a write: ${name} has no admission field`, async () => {
    const out = await edge().send(createItemActionAdmission({ HttpError }), async () => { noteWorldRead(); noteWrite(); throw error(); });
    assert.ok(out.status >= 400);
    assert.equal(hasField(out), false, JSON.stringify(out.payload));
  });
}

test('B1 first attempt: a refusal REPLY that carries the field is stripped once the request has written', async () => {
  const out = await edge().send(createItemActionAdmission({ HttpError }),
    async () => { noteWrite(); return { status: 503, data: { error: 'x', admission: 'refused' }, headers: {} }; });
  assert.equal(out.status, 503); assert.equal(hasField(out), false);
});

test('B1 resend: a bare Error after the world was read has no admission field (and costs no lookup)', async () => {
  let lookups = 0;
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { lookups++; return null; } });
  const out = await edge().send(submit, async () => { noteWorldRead(); throw new Error('SERVER_AGENT 狀態不可用'); }, '/api/item-action', { resend: true });
  assert.equal(out.status, 400); assert.equal(hasField(out), false); assert.equal(lookups, 0, 'not an HTTP answer, nothing to recover');
});

test('B1 resend: a bare Error that follows a write has no admission field', async () => {
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { throw new Error('must not read'); } });
  const out = await edge().send(submit, async () => { noteWorldRead(); noteWrite(); throw Object.assign(new Error('x'), { code: 'ER_LOCK_WAIT_TIMEOUT' }); }, '/api/status-point', { resend: true });
  assert.equal(hasField(out), false);
});

test('B1 resend: an error the lookup cannot settle, or one that follows a write, is unknown', async () => {
  for (const recoverReplay of [async () => null, async () => { throw new HttpError(500, 'db down'); }]) {
    const out = await edge().send(createItemActionAdmission({ HttpError, recoverReplay }),
      async () => { noteWorldRead(); throw new HttpError(409, 'SELECTION_CHANGED', 0, '', 'refused'); }, '/api/item-action', { resend: true });
    assert.equal(hasField(out), false, 'an explicit mark on a resend is a first-attempt claim; the lookup decides');
  }
  const verified = createItemActionAdmission({ HttpError, recoverReplay: async () => mark.NO_STORED_COMMAND ?? Symbol.for('none') });
  const written = await edge().send(verified, async () => { noteWorldRead(); noteWrite(); throw new HttpError(409, 'JOB_CHANGE_NOT_CONFIRMED'); }, '/api/job-change', { resend: true });
  assert.equal(hasField(written), false, 'this request wrote: an empty lookup does not prove the earlier state');
});

// ---- opt-in: the default claims nothing -----------------------------------------------------------------------
test('withAdmission: no verdict = no claim for every status; only an explicit refused verdict adds the field', () => {
  for (const status of [400, 401, 403, 404, 409, 422, 429, 500, 502, 503])
    assert.deepEqual(mark.withAdmission(status, { error: 'x' }, undefined), { error: 'x' }, String(status));
  assert.deepEqual(mark.withAdmission(409, { error: 'x' }, 'refused'), { error: 'x', admission: 'refused' });
  assert.deepEqual(mark.withAdmission(409, { error: 'x', admission: 'refused' }, undefined), { error: 'x', admission: 'refused' }, 'a reply that carries the field itself');
  assert.deepEqual(mark.withAdmission(409, { error: 'x', admission: 'refused' }, 'unknown'), { error: 'x' }, 'unknown strips an earlier claim');
  assert.deepEqual(mark.withAdmission(409, { command: { commandId: 'a' } }, 'refused'), { command: { commandId: 'a' } }, 'a body that carries a command is never a refusal');
  assert.deepEqual(mark.withAdmission(202, { ok: true }, 'refused'), { ok: true });
});

test('opt-in: an unmarked 4xx thrown or replied on a first attempt carries no field', async () => {
  const submit = createItemActionAdmission({ HttpError });
  assert.equal(hasField(await edge().send(submit, async () => { noteWorldRead(); throw new HttpError(409, 'agent_not_owner'); })), false);
  assert.equal(hasField(await edge().send(submit, async () => { throw new HttpError(422, 'invalid_request_id'); })), false);
  assert.equal(hasField(await edge().send(submit, async () => ({ status: 409, data: { error: 'x' }, headers: {} }))), false);
  assert.equal(hasField(await edge().send(submit, async () => { throw plain; })), false);
});

test('opt-in: a site that proves nothing was stored keeps its mark on a first attempt', async () => {
  const submit = createItemActionAdmission({ HttpError });
  const thrown = await edge().send(submit, async () => { noteWorldRead(); throw new HttpError(400, 'x', 0, '', 'refused'); });
  assert.equal(thrown.payload.admission, 'refused');
  const replied = await edge().send(submit, async () => { noteWorldRead(); return { status: 503, data: { error: 'x', admission: 'refused' }, headers: {} }; });
  assert.equal(replied.payload.admission, 'refused');
});

test('opt-in: the checks that precede every operation say refused (nothing exists yet)', async () => {
  const submit = createItemActionAdmission({ HttpError });
  const noCharacter = await submit({ accountId: 3 }, body(), async () => ({ status: 202, data: {} })).then(() => null, e => e);
  assert.equal(noCharacter.statusCode, 409); assert.equal(mark.admissionVerdict(noCharacter), 'refused');
  const noId = await submit(account, { commandId: 'nope' }, async () => ({ status: 202, data: {} })).then(() => null, e => e);
  assert.equal(noId.statusCode, 422); assert.equal(mark.admissionVerdict(noId), 'refused');
  const consume = () => false;
  const cap = createPlayerCommandCap({ consume, HttpError, log() {} });
  const limited = (() => { try { cap(account, '/api/item-action'); } catch (error) { return error; } })();
  assert.equal(limited.statusCode, 429); assert.equal(mark.admissionVerdict(limited), 'refused', 'the cap runs before the operation');
});

test('opt-in: a payload conflict is not a claim (the earlier command under that id may be executing)', async () => {
  const submit = createItemActionAdmission({ HttpError });
  const first = body();
  await submit(account, first, async () => ({ status: 202, data: {} }));
  const e = edge();
  for (const options of [{}, { resend: true }]) {
    const out = response => response;
    const result = await (async () => {
      const sent = { playerCommandRoute: true, writeHead(status) { this.status = status; }, end(payload) { this.payload = JSON.parse(payload); } };
      const error = await submit(account, { ...first, extra: 1 }, async () => ({ status: 202, data: {} }), '/api/item-action', options).then(() => null, e2 => e2);
      await e.fail(sent, error);
      return out(sent);
    })();
    assert.equal(result.status, 409);
    assert.equal(hasField(result), false, JSON.stringify(options));
  }
});

test('opt-in: a full DB queue is refused only on a first attempt that has not written', async () => {
  const full = () => new Error('Queue limit reached.');
  const verdictOf = async (options, wrote) => mark.admissionVerdict(await createItemActionAdmission({ HttpError })(
    account, body(), async () => { noteWorldRead(); if (wrote) noteWrite(); throw full(); }, '/api/item-action', options).then(() => null, e => e));
  assert.equal(await verdictOf({}, false), 'refused');
  assert.equal(await verdictOf({}, true), 'unknown');
  assert.equal(await verdictOf({ resend: true }, false), 'unknown', 'a resend may repeat a first copy another process stored');
});

test('opt-in (fix13): a marked resend with a verified empty lookup is unknown, never refused; a body-only "invalid" refusal reads nothing', async () => {
  const empty = createItemActionAdmission({ HttpError, recoverReplay: async () => mark.NO_STORED_COMMAND });
  const lookup = await empty(account, body(), async () => { noteWorldRead(); throw new HttpError(409, 'SELECTION_CHANGED'); }, '/api/item-action', { resend: true }).then(() => null, e => e);
  assert.equal(mark.admissionVerdict(lookup), 'unknown');
  let reads = 0;
  const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { reads++; return null; } });
  const bodyOnly = await submit(account, body(), async () => { throw new HttpError(400, '無效的道具操作', 0, '', 'invalid'); }, '/api/item-action', { resend: true }).then(() => null, e => e);
  assert.equal(reads, 0); assert.equal(mark.admissionVerdict(bodyOnly), 'refused');
  const unmarked = await submit(account, body(), async () => { throw new HttpError(400, 'x'); }, '/api/item-action', { resend: true }).then(() => null, e => e);
  assert.equal(reads, 1, 'an unmarked memory refusal of a resend is settled by the durable lookup, not assumed');
  assert.notEqual(mark.admissionVerdict(unmarked), 'refused');
});

// ---- m1: sites that come after a preceding side effect do not mark themselves -------------------------------------
test('m1: only the read-only 503 sites carry the mark; no unmarked unreadable-status 503 remains', () => {
  const unreadable = '系統狀態暫時無法讀取，已停止操作以保護角色';
  const marked = source.split(`HttpError(503, '${unreadable}', 0, '', 'refused')`).length - 1;
  const bare = source.split(`HttpError(503, '${unreadable}')`).length - 1;
  // G8L-211 P-ASYNC-Q adds two pre-write sites in queueOwnershipCommand (mirror missing, relay generation changed).
  // G8L-211 F098 removes queueEdenEnrollment and its pre-write site (main dashboard.mjs:7767): six become five.
  // G8L-211 P4 W-b removes queueOnboardingResume and its pre-write site (main 33d3e1304 dashboard.mjs:7475): five become four.
  // G8L-211 D1 (1f9b622bd) removes an unreferenced queue guard and its site: four become three (two mirror checks, one job change).
  assert.equal(marked, 3, 'only the sites that precede any write keep it (SERVER_AGENT status reads, P-ASYNC-Q mirror checks)');
  // P4 W-b removes the only two unmarked sites, the quest dispatch bridge and the quest commit (main dashboard.mjs:1419,4128).
  assert.equal(bare, 0);
});

// ---- every explicit mark stands directly behind read-only evidence --------------------------------------------------
// Each entry: the mark and the statement that must immediately precede it. Moving a mark behind a write breaks the shape.
test('every explicit refused mark follows only a read (shape of each site)', () => {
  const unreadable = '系統狀態暫時無法讀取，已停止操作以保護角色';
  const guard = /!controllerStatus\.available &&\s*controllerStatus\.unavailableReason === 'agent_status_unavailable'\s*\)\s*return json\(response, 503, \{\s*error: '系統狀態暫時無法讀取，已停止操作以保護角色', admission: 'refused',\s*\}\);/g;
  // fix1: keep five read-only refusal sites across dashboard and the extracted admission, rather than lowering the count.
  const admission = read('../ops/ro-stack/command-admission.mjs');
  const moved = [...admission.matchAll(/if \(!capability\) throw refuse\(503, 'PLAYER_STATE_UNAVAILABLE', 'refused'\);/g)].length;
  assert.equal(moved, 1);
  assert.equal((source.match(guard)?.length ?? 0) + moved, 5, 'all five marks directly follow read-only evidence');
  const thrown = /!controller\.available &&\s*controller\.unavailableReason === 'agent_status_unavailable'\s*\)\s*throw new HttpError\(503, '系統狀態暫時無法讀取，已停止操作以保護角色', 0, '', 'refused'\);/g;
  assert.equal(source.match(thrown)?.length, 1, 'job change: the site D1 removed (1f9b622bd) had no caller');
  const mirrored = [/if \(stateRevision && \(!mirror \|\| mirror\.f\?\.rev == null\)\)\s*throw new HttpError\(503, '系統狀態暫時無法讀取，已停止操作以保護角色', 0, '', 'refused'\);/g,
    /if \(!currentMirror \|\| currentMirror\.epoch !== mirror\.epoch \|\|[^;]*?\)\s*throw new HttpError\(503, '系統狀態暫時無法讀取，已停止操作以保護角色', 0, '', 'refused'\);/g];
  for (const site of mirrored) assert.equal(source.match(site)?.length, 1, 'P-ASYNC-Q: directly behind a read of the mirror');
  assert.ok(unreadable.length > 0);
  const item = section('async function queueItemAction(', '\nasync function ');
  assert.match(item, /HttpError\(400, '無效的道具操作', 0, '', 'invalid'\)/);
  for (const text of ['遊戲伺服器尚未同步此道具', '此裝備目前無法穿上', '此裝備目前未穿戴', '此道具無法使用', '卡片或裝備狀態不符'])
    assert.match(item, new RegExp(`HttpError\\(400, '${text}', 0, '', 'refused'\\)`), text);
  assert.match(item, /HttpError\(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED', 0, '', 'refused'\)/);
  assert.match(item, /HttpError\(400, equipRestriction, 0, '', 'refused'\)/);
  assert.match(item, /HttpError\(409, SUPPLY_TRAVEL_BLOCKED_TEXT, 0, 'SUPPLY_IN_PROGRESS', 'refused'\)/);
  assert.doesNotMatch(item, /BUTTERFLY_STOP_UNCONFIRMED'[^)]*'refused'/);
});

test('every explicit refused mark follows only a read (gacha: before the ownership INSERT)', () => {
  const gacha = read('../ops/ro-stack/gacha-transaction.mjs');
  for (const needle of [/fail\(503, 'GACHA_DISABLED', 'refused'\)/, /fail\(503, entry\.reason \|\| 'GACHA_NATIVE_CONTRACT_PENDING', 'refused'\)/]) {
    const at = gacha.search(needle);
    assert.ok(at >= 0, String(needle));
    assert.doesNotMatch(gacha.slice(0, at), /queueOwnershipCommand\(/, 'the INSERT comes after the gate');
  }
});

// ---- m2: body-only validation is decided before the world read ------------------------------------------------------
test('m2: an invalid stat / skill id is refused ("invalid" = body-only, 0 SQL on a resend) before the controller status read', async () => {
  let reads = 0;
  const unavailable = () => { reads++; throw Error('controller unavailable'); };
  const admission = createCommandAdmission({ capabilities: { read: unavailable },
    allocateStat: unavailable, allocateSkill: unavailable,
    refuse: (status, code, verdict) => new HttpError(status, code, 0, '', verdict) });
  for (const [id, action, invalid, message] of [
    ['stat.allocate', 'allocate_stat_point', { stat: 'pow' }, '無效的能力值'],
    ['skill.allocate', 'allocate_skill_point', { skillId: 65536 }, '無效的技能'],
  ]) {
    const input = { ...invalid, ...body() }, row = COMMAND_TABLE.find(row => row.id === id);
    assert.equal(allocationPayload(action, input), null);
    await assert.rejects(admission.admitCommandRow(row, account, input), error => {
      assert.equal(error.statusCode, 400); assert.equal(error.message, message);
      assert.equal(error.admission, 'invalid'); return true;
    });
    const db = createMemoryDb(), entry = entryFactoryFor(row)({ db, boundary: { mirror: unavailable } });
    const reply = await entry.submit({ account, method: row.method, path: row.path, body: input, resend: true });
    assert.equal(reply.status, 400); assert.equal(reply.data.code, message);
    assert.equal(reply.mark, 'invalid', 'the true route retains the body-only invalid proof on resend');
    assert.deepEqual(db.log, [], 'neither durable lookup nor enqueue');
  }
  assert.equal(reads, 0, 'both real routes and ADM reject without readable capabilities');
});

test('B1: a catch-all error that carries the field is not a claim either (no HTTP status, so no site vouched for it)', async () => {
  for (const options of [{}, { resend: true }]) {
    const out = await edge().send(createItemActionAdmission({ HttpError }),
      async () => { throw Object.assign(new Error('catch-all'), { admission: 'refused' }); }, '/api/status-point', options);
    assert.equal(out.status, 400); assert.equal(hasField(out), false, JSON.stringify(options));
  }
});

// ---- refusals decided at the edge before any route runs --------------------------------------------------------------
test('edge guards that run before any route (cross-site, another tab holds the character) say refused', () => {
  assert.match(source, /if \(!mutationOriginAllowed\(request\)\)\s*return \(response\.admissionVerdict = 'refused', json\(response, 403, \{ error: '拒絕跨站操作' \}\)\);/);
  assert.match(source, /!stateSseBroker\.canWrite\(Number\(account\.characterId\), request\.headers\['x-state-token'\]\)\)\s*return \(response\.admissionVerdict = request\.headers\['x-command-resend'\] === '1' \? undefined : 'refused', json\(response, 409, \{ error: 'state_session_taken', code: 'state_session_taken' \}\)\);/);
});

test('edge guards: json() turns the verdict into the field on a command route only', async () => {
  const e = edge();
  const send = async (route) => {
    const response = { playerCommandRoute: route, admissionVerdict: 'refused', writeHead(status) { this.status = status; }, end(payload) { this.payload = JSON.parse(payload); } };
    const json = runInNewContext(section('function json(response, status, body', '\nfunction requestOrigin(') + '\njson', {
      withAdmission: mark.withAdmission, Buffer, performance, addWebLatencyDuration() {}, securityHeaders: {}, JSON });
    json(response, 409, { error: 'state_session_taken', code: 'state_session_taken' });
    return response;
  };
  assert.equal((await send(true)).payload.admission, 'refused');
  assert.equal(Object.hasOwn((await send(false)).payload, 'admission'), false);
  assert.ok(e);
});
