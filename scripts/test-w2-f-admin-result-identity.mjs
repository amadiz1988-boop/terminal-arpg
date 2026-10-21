import test from 'node:test';
import assert from 'node:assert/strict';
import {createRescueApi} from '../ops/ro-stack/dashboard/admin/server-ops-rescue-api.mjs';
const rid = '11111111-2222-4333-8444-555555555555';
const foreign = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const response = (body, status = 200) => ({ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body)});
const flush = async () => {for (let i = 0; i < 10; i++) await new Promise(setImmediate);};
const pathFor = kind => `/api/admin/characters/7/${kind === 'quarantine' ? 'quarantine-recovery' : 'rescue-commands'}/${rid}`;
const pendingFor = kind => ({requestId: rid, commandId: rid, resultUrl: pathFor(kind)});
const terminalFor = kind => kind === 'quarantine'
  ? {ok: true, state: 'RECOVERED', charId: 7, commandId: rid, requestId: foreign, commandStatus: 'CONFIRMED'}
  : {ok: true, state: 'CONFIRMED', charId: 7, requestId: rid, command: {commandId: rid, charId: 7, status: 'CONFIRMED'}};

// Quarantine result requestId is a new audit ID, not the submitted command identity.
for (const kind of ['command', 'quarantine']) test(`Admin ${kind} exact terminal closes only the original result read`, async () => {
  const calls = [], api = createRescueApi({fetchImpl: async (path, options) => {calls.push({path, options}); return response(terminalFor(kind));}});
  const result = await api.readResult(kind === 'quarantine' ? 'liftQuarantine' : 'stopAfk', 7, pendingFor(kind));
  assert.equal(result.phase, 'confirmed'); assert.equal(result.requestId, rid); assert.equal(result.commandId, rid);
  assert.equal(calls.length, 1); assert.equal(calls[0].path, pathFor(kind)); assert.equal(calls[0].options.method, 'GET');
});

for (const kind of ['command', 'quarantine']) {
  const cases = kind === 'command' ? {
    request: body => ({...body, requestId: foreign}),
    character: body => ({...body, charId: 8}),
    command: body => ({...body, command: {...body.command, commandId: foreign}}),
    'command-character': body => ({...body, command: {...body.command, charId: 8}}),
    'missing-identity': body => ({...body, requestId: undefined}),
  } : {
    character: body => ({...body, charId: 8}),
    command: body => ({...body, commandId: foreign}),
    'missing-identity': body => ({...body, commandId: undefined}),
  };
  for (const [field, change] of Object.entries(cases)) for (const state of ['confirmed', 'failed'])
    test(`Admin ${kind} ${state} result with ${field} mismatch cannot settle the original action`, async () => {
      let calls = 0;
      const body = terminalFor(kind);
      if (state === 'failed') Object.assign(body, {ok: false, state: 'FAILED', reasonCode: 'foreign_refusal'});
      const api = createRescueApi({fetchImpl: async () => {calls++; return response(change(body));}});
      const result = await api.readResult(kind === 'quarantine' ? 'liftQuarantine' : 'stopAfk', 7, pendingFor(kind));
      assert.equal(result.phase, 'unknown', 'a foreign terminal is not this request\'s terminal');
      assert.equal(result.requestId, rid); assert.equal(result.commandId, rid); assert.equal(calls, 1);
    });
}

for (const status of [401, 403, 404, 429, 503]) test(`Admin result HTTP ${status} is not an authoritative action failure`, async () => {
  const api = createRescueApi({fetchImpl: async () => response({error: 'result_unavailable'}, status)});
  const result = await api.readResult('stopAfk', 7, pendingFor('command'));
  assert.ok(['pending', 'unknown'].includes(result.phase));
  assert.equal(result.requestId, rid); assert.equal(result.resultUrl, pathFor('command'));
});

for (const kind of ['command', 'quarantine']) for (const field of ['requestId', 'charId', kind === 'command' ? 'command-character' : 'commandId'])
  test(`Admin ${kind} acceptance with foreign ${field} cannot redirect the original action`, async () => {
    const calls = [], body = {ok: true, state: 'QUEUED', requestId: rid, charId: 7, commandId: rid, command: {commandId: rid, charId: 7}};
    if (field === 'command-character') body.command.charId = 8;
    else body[field] = field === 'charId' ? 8 : foreign;
    const api = createRescueApi({requestId: () => rid, fetchImpl: async (path, options) => {calls.push({path, options}); return response(body, 202);}});
    const result = await api.run(kind === 'quarantine' ? 'liftQuarantine' : 'stopAfk', 7, {state: {revision: 4}});
    assert.equal(result.phase, 'unknown'); assert.equal(result.requestId, rid);
    assert.equal(result.resultUrl, pathFor(kind)); assert.equal(calls.length, 1, 'no read under a foreign identity');
  });

for (const kind of ['command', 'quarantine', 'sync']) test(`Admin ${kind} malformed success is unknown rather than permission to resubmit`, async () => {
  let calls = 0;
  const api = createRescueApi({requestId: () => rid, fetchImpl: async () => {calls++; return response(null);}});
  const result = await api.run(kind === 'command' ? 'stopAfk' : kind === 'quarantine' ? 'liftQuarantine' : 'activateAgent', 7, {state: {revision: 4}});
  assert.equal(result.phase, 'unknown'); assert.equal(result.requestId, rid); assert.equal(calls, 1);
});

for (const status of [401, 403, 429]) test(`Admin POST HTTP ${status} preserves unknown admission rather than inviting resubmit`, async () => {
  const calls = [];
  const api = createRescueApi({requestId: () => rid, fetchImpl: async (path, options) => {
    calls.push({path, options}); return response({ok: false, error: 'admission_unavailable', requestId: rid}, status);
  }});
  const result = await api.run('stopAfk', 7, {state: {revision: 4}});
  assert.equal(result.phase, 'unknown'); assert.equal(result.requestId, rid);
  assert.equal(result.resultUrl, pathFor('command')); assert.equal(calls.length, 1);
});

for (const kind of ['command', 'quarantine']) test(`Admin ${kind} incomplete acceptance state stays unknown`, async () => {
  let calls = 0;
  const api = createRescueApi({requestId: () => rid, fetchImpl: async () => {
    calls++; return response({ok: true, charId: 7, requestId: rid, commandId: rid}, 202);
  }});
  const result = await api.run(kind === 'quarantine' ? 'liftQuarantine' : 'stopAfk', 7, {state: {revision: 4}});
  assert.equal(result.phase, 'unknown'); assert.equal(result.resultUrl, pathFor(kind)); assert.equal(calls, 1);
});

for (const kind of ['command', 'quarantine']) test(`Admin ${kind} exact refusal is still authoritative`, async () => {
  const body = {...terminalFor(kind), ok: false, state: 'FAILED', reasonCode: 'invalid_transition'};
  if (kind === 'command') body.command.reasonCode = 'invalid_transition';
  const api = createRescueApi({fetchImpl: async () => response(body)});
  const result = await api.readResult(kind === 'quarantine' ? 'liftQuarantine' : 'stopAfk', 7, pendingFor(kind));
  assert.equal(result.phase, 'failed'); assert.equal(result.code, 'invalid_transition');
  assert.equal(result.requestId, rid); assert.equal(result.commandId, rid);
});

test('Admin grind receipt may legitimately use a different command ID', async () => {
  const calls = [], command = {charId: 7, commandId: foreign, status: 'QUEUED'};
  const api = createRescueApi({requestId: () => rid, fetchImpl: async (path, options) => {
    calls.push({path, options});
    return response(options.method === 'POST' ? {ok: true, charId: 7, requestId: rid, state: 'QUEUED', command}
      : {ok: true, charId: 7, requestId: rid, state: 'CONFIRMED', command: {...command, status: 'CONFIRMED'}});
  }});
  const result = await api.run('setGrindTarget', 7, {state: {revision: 4}, values: {mapId: 'prt_fild08'}});
  assert.equal(result.phase, 'confirmed'); assert.equal(result.requestId, rid); assert.equal(result.commandId, foreign);
  assert.equal(calls.length, 2); assert.equal(calls[1].path, pathFor('command'));
});

test('Admin quarantine lost acceptance already owns a result identity before transport starts', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const calls = [], progress = []; let grant;
  const pending = new Promise(resolve => {grant = resolve;});
  const api = createRescueApi({requestId: () => rid, fetchImpl: async (path, options) => {
    calls.push({path, options}); return options.method === 'POST' ? pending : response(terminalFor('quarantine'));
  }});
  let result;
  const work = api.run('liftQuarantine', 7, {state: {revision: 4}, onProgress: p => progress.push(p)}).then(value => {result = value;});
  await flush(); t.mock.timers.tick(12_000); await flush();
  try {
    assert.ok(result, 'lost POST must settle independently of abort');
    assert.equal(result.phase, 'unknown'); assert.equal(progress[0].commandId, rid);
    assert.equal(progress[0].resultUrl, pathFor('quarantine'));
    assert.equal(result.commandId, rid); assert.equal(result.resultUrl, pathFor('quarantine'));
    const final = await api.readResult('liftQuarantine', 7, result);
    assert.equal(final.phase, 'confirmed'); assert.equal(calls.length, 2);
    assert.equal(calls[1].path, pathFor('quarantine')); assert.equal(calls[1].options.method, 'GET');
  } finally {
    grant(response({ok: true, charId: 7, requestId: rid, commandId: rid, state: 'QUEUED'}, 202));
    await work; await flush();
  }
  assert.equal(calls.filter(call => call.options.method === 'POST').length, 1);
});
