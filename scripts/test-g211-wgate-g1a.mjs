import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { entryFactoryFor } from './g211-tt/entries.mjs';
import { createMemoryDb } from './lib/g211-tt/memory-db.mjs';
import { createCommandGate, commandWriteGrant } from '../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { allocationPayload, createCommandAdmission, ADMITTED_ROWS } from '../ops/ro-stack/command-admission.mjs';
import { COMMAND_EXAMPLES } from './g211-tt/command-examples.mjs';
import { createItemActionAdmission } from '../ops/ro-stack/item-action-admission.mjs';
import { ADMISSION_INVALID, NO_STORED_COMMAND, admissionVerdict } from '../ops/ro-stack/command-admission-mark.mjs';
import { readRepo, between, loadFunctions } from './lib/g211-tt/dashboard-slice.mjs';
import { createServiceEntryAdmission, ENTRY_COOLDOWN_MS } from '../ops/ro-stack/service-entry-admission.mjs';
import { serviceEntryPayload } from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const account = { accountId: 3, characterId: 7 };
const cases = [
  ['stat.allocate', 'allocate_stat_point', { stat: 'STR' }, { stat: 'str' }],
  ['skill.allocate', 'allocate_skill_point', { skillId: '28' }, { skillId: 28 }],
];
const plain = value => JSON.parse(JSON.stringify(value));
const dashboardSource = readRepo('ops/ro-stack/dashboard.mjs');
const HttpError = vm.runInNewContext(between(dashboardSource, 'class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError', { Error });
test('T2: all six stat spellings and skill boundary coercions use the real handler', { timeout: 30_000 }, async () => {
  for (const stat of ['str', 'agi', 'vit', 'int', 'dex', 'luk']) {
    const f = fixture('stat.allocate'), commandId = randomUUID();
    assert.deepEqual(allocationPayload('allocate_stat_point', { stat: stat.toUpperCase() }), { stat });
    assert.equal((await f.send({ stat: stat.toUpperCase(), commandId })).status, 202);
    assert.deepEqual(plain(f.db.rows.get(commandId).payload), { stat });
  }
  for (const skillId of ['1', 65535, ' 28 ', '1e2']) {
    const f = fixture('skill.allocate'), commandId = randomUUID();
    assert.equal((await f.send({ skillId, commandId })).status, 202);
    assert.deepEqual(plain(f.db.rows.get(commandId).payload), { skillId: Number(skillId) });
  }
  assert.equal(allocationPayload('not_an_allocation', {}), null);
});

test('fix13 classification guard: admitted-row data uses invalid only for pure format, never state refusals', { timeout: 30_000 }, async () => {
  for (const id of Object.keys(ADMITTED_ROWS)) {
    const row = COMMAND_TABLE.find(row => row.id === id), examples = COMMAND_EXAMPLES[id];
    assert.ok(row && examples, `${id}: admission data and public examples required`);
    for (const { body } of examples.invalid) {
      let lookups = 0;
      const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { lookups++; return NO_STORED_COMMAND; } });
      await assert.rejects(submit(account, body, () => assert.fail('malformed UUID may not reach operation'), row.path, { resend: true }), error => {
        assert.equal(error.admission, ADMISSION_INVALID, `${id}: pure body format`);
        assert.equal(admissionVerdict(error), 'refused'); return true;
      });
      assert.equal(lookups, 0);
    }
    if (id === 'stat.allocate' || id === 'skill.allocate') continue;
    const states = [
      [null, 'PLAYER_STATE_UNAVAILABLE'],
      [{ controller: 'OPENKORE', rolloutAllowed: true }, 'SERVER_AGENT_REQUIRED'],
      [{ controller: 'SERVER_AGENT', rolloutAllowed: false, rolloutReason: 'rollout_disabled' }, 'rollout_disabled'],
    ];
    if (id !== 'farm.start') states.push([{ controller: 'SERVER_AGENT', rolloutAllowed: true }, 'WORLD_MAP_DESTINATION_UNAVAILABLE']);
    for (const [capability, code] of states) {
      const adm = createCommandAdmission({ capabilities: { read: () => capability }, mapRow: () => null,
        farmProfile: () => ({}), currentRevision: () => 5, enqueue: () => assert.fail('state refusal must not enqueue'),
        refuse: (status, message, mark) => new HttpError(status, message, 0, '', mark) });
      const body = examples.valid[0];
      await assert.rejects(adm.admitCommandRow(row, account, body), error => {
        assert.equal(error.message, code); assert.notEqual(error.admission, ADMISSION_INVALID, `${id}/${code}: state is not body-only`); return true;
      });
      let lookups = 0;
      const submit = createItemActionAdmission({ HttpError, recoverReplay: async () => { lookups++; return NO_STORED_COMMAND; } });
      await assert.rejects(submit(account, body, () => adm.admitCommandRow(row, account, body), row.path, { resend: true }), error => {
        assert.equal(admissionVerdict(error), 'unknown', `${id}/${code}: state resend cannot prove first copy refused`); return true;
      });
      assert.equal(lookups, 1);
    }
  }
});

test('T8: service admission keeps account-wide in-flight exclusion across characters and independent accounts', { timeout: 30_000 }, async () => {
  const admission = createServiceEntryAdmission({ HttpError });
  let release, entered;
  const blocked = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const first = admission.run({ accountId: 3, charId: 7, commandId: randomUUID(), payloadHash: 'a' }, async () => { entered(); await blocked; return 'first'; });
  await started;
  try {
    await assert.rejects(admission.run({ accountId: 3, charId: 8, commandId: randomUUID(), payloadHash: 'b' }, () => 'forbidden'), error => error.statusCode === 429 && error.message === 'SERVICE_ENTRY_BUSY');
    assert.equal(await admission.run({ accountId: 4, charId: 9, commandId: randomUUID(), payloadHash: 'c' }, () => 'independent'), 'independent');
  } finally { release(); }
  assert.equal(await first, 'first');
});

test('T8: real service queue retains durable account-wide pending and cooldown before QOC', { timeout: 30_000 }, async () => {
  for (const mode of ['pending', 'cooldown']) {
    let writes = 0;
    const { queueServiceEntryCommand } = loadFunctions(dashboardSource, ['queueServiceEntryCommand'], {
      HttpError, createHash, activeRequestIntent: () => null, serviceEntryPayload, ENTRY_COOLDOWN_MS,
      serviceEntryAdmission: createServiceEntryAdmission({ HttpError }),
      farmOperations: { assertCurrent() {} }, escapeSql: String, SERVER_AGENT_OWNER: 'SERVER_AGENT',
      getOwnershipStatus: async () => ({ owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 5 }),
      queueOwnershipCommand: async () => { writes++; return 'enqueued'; },
      sql: async text => {
        if (text.startsWith('SELECT c.payload_hash')) return '';
        // A previous service row belongs to character 7 / account 3, not the requesting character 8.
        const accountScope = /WHERE s\.account_id=(\d+)/.exec(text);
        const characterScope = /(?:WHERE|AND) (?:s|c)\.char_id=(\d+)/.exec(text);
        const ownsPrevious = accountScope?.[1] === '3' && (!characterScope || characterScope[1] === '7');
        if (text.startsWith('SELECT c.command_id')) return mode === 'pending' && ownsPrevious ? 'previous-service' : '';
        if (text.startsWith('SELECT GREATEST')) return mode === 'cooldown' && ownsPrevious ? '1' : '';
        throw Error('unexpected service DB boundary');
      },
    });
    const body = { action: 'service_enter', commandId: randomUUID(), serviceKind: 'MERCHANT', expectedRevision: 5 };
    await assert.rejects(queueServiceEntryCommand({ accountId: 3, characterId: 8 }, 8, body), error => error.statusCode === 429 && error.message === (mode === 'pending' ? 'SERVICE_ENTRY_BUSY' : 'SERVICE_ENTRY_COOLDOWN'));
    assert.equal(writes, 0);
    assert.equal(await queueServiceEntryCommand({ accountId: 4, characterId: 9 }, 9, { ...body, commandId: randomUUID() }), 'enqueued');
    assert.equal(writes, 1);
  }
});

function fixture(id, boundary = {}, db = createMemoryDb()) {
  const row = COMMAND_TABLE.find(row => row.id === id), factory = entryFactoryFor(row);
  assert.equal(typeof factory, 'function', `${id}: true entry required even while legacy`);
  const entry = factory({ db, boundary });
  return { row, db, entry, send: (body, options = {}) => entry.submit({ account, method: row.method, path: row.path, resend: false, body, ...options }) };
}

for (const [id, action, payload, normalized] of cases) {
  test(`T1/T4 ${id}: true POST dispatch watches before its one enqueue call and wakes once without Native`, { timeout: 30_000 }, async () => {
    const f = fixture(id), commandId = randomUUID();
    const reply = await f.send({ ...payload, commandId, expectedRevision: 999, action: 'hunt', points: -1, class: 'unknown' });
    assert.equal(reply.status, 202);
    assert.deepEqual(f.row.legacy, ['not-gated', 'no-native-result']);
    const stored = f.db.rows.get(commandId);
    assert.equal(stored.action, action); assert.equal(stored.revision, 0);
    assert.deepEqual(plain(stored.payload), normalized);
    assert.equal(f.db.log.length, 1, 'normal first acceptance is one DB call, not a SQL-token count');
    assert.deepEqual(f.entry.events, ['cap', 'watch', 'insert', 'expectWake', 'wake']);
    assert.equal(f.entry.push.has(7, commandId), true);
  });

  test(`T1 ${id}: wrong method/path never reaches the writer; action tickets cannot escape their request`, { timeout: 30_000 }, async () => {
    for (const options of [{ method: 'GET' }, { method: 'PUT' }, { path: '/api/not-registered' }]) {
      const f = fixture(id);
      assert.equal((await f.send({ ...payload, commandId: randomUUID() }, options)).status, 404);
      assert.equal(f.db.log.length, 0);
    }
    const gate = createCommandGate({ mode: 'enforce' });
    let calls = 0, saved;
    const row = { action, commandId: randomUUID(), charId: 7, payload: '{}', payloadHash: 'x', expectedRevision: 5 };
    const write = (grant, changed = row) => enqueueCommand(grant, changed, { sql() { calls++; return '1'; } });
    await gate.dispatch({ method: 'POST', path: fixture(id).row.path }, async () => {
      saved = commandWriteGrant(action);
      assert.throws(() => write(saved, { ...row, action: action === 'allocate_stat_point' ? 'allocate_skill_point' : 'allocate_stat_point' }), /COMMAND_WRITE_UNGRANTED/);
      assert.equal(await write(saved), '1');
      await gate.dispatch({ method: 'POST', path: fixture(id).row.path }, () => assert.throws(() => write(saved), /COMMAND_WRITE_UNGRANTED/));
    });
    assert.throws(() => write(saved), /COMMAND_WRITE_UNGRANTED/);
    assert.throws(() => write({ action }), /COMMAND_WRITE_UNGRANTED/);
    await gate.dispatch({ method: 'GET', path: fixture(id).row.path }, () => assert.throws(() => commandWriteGrant(action), /COMMAND_WRITE_UNGRANTED/));
    let release, late;
    const ended = new Promise(resolve => { release = resolve; });
    await gate.dispatch({ method: 'POST', path: fixture(id).row.path }, () => {
      const grant = commandWriteGrant(action);
      late = (async () => { await ended; assert.throws(() => write(grant), /COMMAND_WRITE_UNGRANTED/); })();
    });
    release(); await late;
    assert.equal(calls, 1, 'only the live matching ticket writes, including a detached continuation in the expired scope');
  });

  test(`T2 ${id}: trusted identity and incumbent UUID/body contract`, { timeout: 30_000 }, async () => {
    for (const commandId of [undefined, 'broken', '123e4567-e89b-62d3-a456-123456789abc']) {
      const f = fixture(id), reply = await f.send({ ...payload, commandId, requestId: randomUUID() });
      assert.equal(reply.status, 422); assert.equal(reply.data.code, 'invalid_command_id');
      assert.equal(f.db.log.length, 0);
    }
    for (const version of [1, 2, 3, 4, 5]) {
      const f = fixture(id), commandId = `123e4567-e89b-${version}2d3-a456-123456789abc`.toUpperCase();
      assert.equal((await f.send({ ...payload, commandId, accountId: 999, requestId: randomUUID(), characterId: 7 })).status, 202);
      assert.equal(f.db.rows.get(commandId.toLowerCase()).charId, 7);
    }
    const f = fixture(id), reply = await f.send({ ...payload, commandId: randomUUID(), characterId: 8 });
    assert.equal(reply.status, id === 'stat.allocate' ? 409 : 202, 'do not add stat-only optional character check to skill');
    assert.equal(f.db.rows.size, id === 'stat.allocate' ? 0 : 1);
  });

  test(`T2/T3 ${id}: body-only refusal precedes unreadable state and does not invent gameplay gates`, { timeout: 30_000 }, async () => {
    const invalids = id === 'stat.allocate' ? [{ stat: 'pow' }, { stat: ' str' }, { stat: '' }] :
      [{ skillId: 0 }, { skillId: -1 }, { skillId: 65536 }, { skillId: 1.5 }, { skillId: 'NaN' }];
    for (const invalid of invalids) {
      const f = fixture(id, { mirror() { throw Error('must not read mirror'); } });
      const reply = await f.send({ ...invalid, commandId: randomUUID() }, { resend: true });
      assert.equal(reply.status, 400);
      assert.equal(reply.data.code, id === 'stat.allocate' ? '無效的能力值' : '無效的技能');
      assert.equal(reply.mark, 'invalid'); assert.deepEqual(f.db.log, []);
    }
    const admission = createCommandAdmission({
      capabilities: fixture(id).entry.sessionCapabilities,
      allocateStat: (_account, stat) => ({ stat }), allocateSkill: (_account, skillId) => ({ skillId }),
      refuse: (statusCode, message) => Object.assign(new Error(message), { statusCode }),
    });
    assert.deepEqual(await admission.admitCommandRow(fixture(id).row, account,
      { ...payload, resident: false, rolloutAllowed: false, points: 0, level: 0 }), normalized);
    await assert.rejects(admission.admitCommandRow({ id: 'unknown' }, account, payload), /command_not_registered/);
    for (const [viewer, controller, status, code] of [
      [{ accountId: 4, characterId: 7 }, null, 503, '系統狀態暫時無法讀取，已停止操作以保護角色'],
      [{ accountId: 3, characterId: 9 }, null, 503, '系統狀態暫時無法讀取，已停止操作以保護角色'],
      [account, 'TRANSITION', 409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED'],
      [account, 'OPENKORE', 409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED'],
    ]) {
      const f = fixture(id);
      await f.entry.ready;
      if (controller) f.entry.sessionCapabilities.accept({ type: 'delta', cid: 7, f: { owner: controller, own: controller } });
      assert.equal(f.entry.relay.healthy, true, 'healthy mirror cannot grant session permission');
      assert.equal(f.entry.relay.owner, 'SERVER_AGENT');
      const reply = await f.send({ ...payload, commandId: randomUUID() }, { account: viewer });
      assert.equal(reply.status, status); assert.equal(reply.data.code ?? reply.data.error, code);
      assert.notEqual(reply.mark ?? reply.data.admission, ADMISSION_INVALID, 'session controller state is not pure format');
      assert.equal(f.db.log.length, 0, 'no SQL/OpenKore fallback');
    }
  });

  test(`T4 ${id}: final session controller refusal precedes watcher/INSERT regardless of mirror epoch/healthy/owner`, { timeout: 30_000 }, async () => {
    for (const fault of ['epoch', 'owner', 'healthy']) {
      for (const revoked of [false, true]) {
        const f = fixture(id, { assertCurrent(relay, capabilities) {
          if (fault === 'epoch') relay.epoch = 'e2';
          if (fault === 'owner') relay.owner = 'TRANSITION';
          if (fault === 'healthy') relay.healthy = false;
          // Runs on queue entry, after the route's capability check.
          if (revoked) capabilities.accept({ type: 'delta', cid: 7, f: { owner: 'SERVER_AGENT', own: 'TRANSITION' } });
        } });
        const reply = await f.send({ ...payload, commandId: randomUUID() });
        assert.equal(reply.status, revoked ? 409 : 202, fault);
        if (revoked) {
          assert.equal(reply.data.code, 'SERVER_AGENT_REQUIRED');
          assert.notEqual(reply.mark, ADMISSION_INVALID, `${fault}: session-state refusal is not pure format`);
          assert.equal(f.db.log.length, 0, fault);
          assert.deepEqual(f.entry.events, ['cap'], fault);
        } else {
          assert.equal(f.db.log.length, 1, fault);
          assert.equal(f.db.rows.values().next().value.revision, 0, fault);
        }
      }
    }
  });

  test(`T5 ${id}: concurrent/cache replay coalesces, conflicts refuse, old holder cannot replay`, { timeout: 30_000 }, async () => {
    const boundary = {}, f = fixture(id, boundary), body = { ...payload, commandId: randomUUID() };
    const replies = await Promise.all([f.send(body), f.send(body)]);
    assert.deepEqual(replies.map(reply => reply.status), [202, 202]);
    assert.deepEqual(plain(replies[0]), plain(replies[1]));
    assert.equal((await f.send(body, { resend: true })).status, 202);
    assert.deepEqual(f.entry.events, ['cap', 'watch', 'insert', 'expectWake', 'wake']);
    const changed = id === 'stat.allocate' ? { stat: 'agi' } : { skillId: 29 };
    assert.equal((await f.send({ ...body, ...changed })).status, 409);
    boundary.holder = false;
    const refused = await f.send(body);
    assert.equal(refused.status, 409, 'holder fence precedes cached result');
    assert.notEqual(refused.mark ?? refused.data.admission, ADMISSION_INVALID, 'holder is state');
    assert.equal(f.db.log.length, 1);
  });

  test(`T5 ${id}: bounded cache retains original and original 10/s cap does not double-charge replay`, { timeout: 30_000 }, async () => {
    const f = fixture(id, { maxEntries: 1 }), body = { ...payload, commandId: randomUUID() };
    assert.equal((await f.send(body)).status, 202);
    const full = await f.send({ ...payload, commandId: randomUUID() });
    assert.equal(full.status, 503); assert.notEqual(full.mark, ADMISSION_INVALID, 'capacity is state');
    assert.equal((await f.send(body)).status, 202);
    assert.equal(f.db.log.length, 1);
    const rate = fixture(id), first = { ...payload, commandId: randomUUID() };
    assert.equal((await rate.send(first)).status, 202);
    for (let i = 0; i < 12; i++) assert.equal((await rate.send(first)).status, 202);
    for (let i = 1; i < 10; i++) assert.equal((await rate.send({ ...payload, commandId: randomUUID() })).status, 202);
    const capped = await rate.send({ ...payload, commandId: randomUUID() });
    assert.equal(capped.status, 429); assert.notEqual(capped.mark, ADMISSION_INVALID, 'rate is state');
    assert.equal(rate.db.rows.size, 10);
    assert.equal(rate.entry.events.filter(event => event === 'wake').length, 10);
  });

  test(`T4/T5 ${id}: durable duplicate after restart reads admission and hints Native once more (PK-N1)`, { timeout: 30_000 }, async () => {
    const db = createMemoryDb(), first = fixture(id, {}, db), body = { ...payload, commandId: randomUUID() };
    assert.equal((await first.send(body)).status, 202);
    const restarted = fixture(id, {}, db), reply = await restarted.send(body, { resend: true });
    assert.equal(reply.status, 202);
    assert.equal(db.rows.size, 1);
    assert.equal(db.log.length, 3, 'first INSERT, duplicate INSERT and one admission lookup');
    assert.deepEqual(restarted.entry.events, ['cap', 'watch', 'insert', 'wake']); // PK-N1: the row may still be QUEUED
    assert.equal(restarted.entry.push.has(7, body.commandId), true);
  });

  test(`T5 ${id}: capacity never evicts an in-flight identity`, { timeout: 30_000 }, async () => {
    const db = createMemoryDb(), original = db.sql;
    let release, arrived;
    const blocked = new Promise(resolve => { release = resolve; });
    const inserting = new Promise(resolve => { arrived = resolve; });
    let first = true;
    db.sql = async text => {
      if (first) { first = false; arrived(); await blocked; }
      return original(text);
    };
    const f = fixture(id, { maxEntries: 1 }, db), body = { ...payload, commandId: randomUUID() };
    const pending = f.send(body);
    try {
      await Promise.race([inserting, pending.then(reply => assert.equal(reply.status, 202, 'the first request must reach INSERT, not refuse early'))]);
      assert.equal((await f.send({ ...payload, commandId: randomUUID() })).status, 503);
      const replay = f.send(body);
      release();
      assert.deepEqual((await Promise.all([pending, replay])).map(reply => reply.status), [202, 202]);
      assert.equal(db.rows.size, 1);
      assert.equal(f.entry.events.filter(event => event === 'wake').length, 1);
    } finally { release(); await pending; }
  });

  test(`T5 ${id}: simultaneous different requests keep their own body and trusted character`, { timeout: 30_000 }, async () => {
    const f = fixture(id), first = randomUUID(), second = randomUUID();
    const replies = await Promise.all([
      f.send({ ...payload, commandId: first }),
      f.send({ ...payload, commandId: second, accountId: 999 }, { account: { accountId: 3, characterId: 8 } }),
    ]);
    assert.deepEqual(replies.map(reply => reply.status), [202, 202]);
    assert.equal(f.db.rows.size, 2);
    for (const [commandId, charId] of [[first, 7], [second, 8]]) {
      const row = f.db.rows.get(commandId);
      assert.equal(row.charId, charId); assert.equal(row.action, action);
      assert.deepEqual(plain(row.payload), normalized);
    }
  });
}
