import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createItemActionAdmission, createPlayerCommandCap } from '../ops/ro-stack/item-action-admission.mjs';
import { admissionVerdict } from '../ops/ro-stack/command-admission-mark.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const HttpError = runInNewContext(source.slice(source.indexOf('class HttpError extends Error {'), source.indexOf('\nconst serviceEntryAdmission')) + '\nHttpError', { Error });
const at = source.indexOf('function consumeRateLimit(');
const consume = runInNewContext('(' + source.slice(at, source.indexOf('\n}\n', at) + 2) + ')');
const account = { accountId: 3, characterId: 7 };
const body = { commandId: '123e4567-e89b-42d3-a456-000000000001', action: 'service_enter' };
const path = '/api/ro/agents/7/ownership/commands';

function fixture() {
  let writes = 0, now = 0;
  const cap = createPlayerCommandCap({ HttpError, log() {}, consume: (...args) => consume(...args, now) });
  const admit = () => cap(account, path);
  const submit = createItemActionAdmission({ HttpError, now: () => now });
  const operation = async () => { writes++; return { status: 202, data: { commandId: body.commandId } }; };
  return { writes: () => writes, advance: () => { now += 1000; },
    send: (options = {}, value = body) => submit(account, value, operation, path, { ...options, admit }) };
}

test('cached identical command replies still pass the per-character 10/s cap without executing again', async () => {
  const f = fixture();
  const first = await f.send();
  for (let i = 1; i < 10; i++) assert.equal(await f.send(), first);
  await assert.rejects(f.send(), { statusCode: 429, publicCode: 'PLAYER_COMMAND_RATE_LIMITED' });
  assert.equal(f.writes(), 1);
  f.advance();
  assert.equal(await f.send(), first);
  assert.equal(f.writes(), 1, 'the cap cannot evict or replace the accepted identity');
});

test('rate refusal on a marked resend is unknown, never proof that the first copy was not accepted', async () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) await f.send();
  await assert.rejects(f.send({ resend: true }), error => {
    assert.equal(error.statusCode, 429);
    assert.equal(admissionVerdict(error), 'unknown');
    return true;
  });
  assert.equal(f.writes(), 1);
  f.advance();
  assert.equal((await f.send({ resend: true })).status, 202);
  assert.equal(f.writes(), 1);
});

test('invalid UUID and conflicting payload retain their original checks before the request cap', async () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) await f.send();
  await assert.rejects(f.send({}, { ...body, commandId: 'not-a-uuid' }), { statusCode: 422 });
  await assert.rejects(f.send({}, { ...body, action: 'other' }), { statusCode: 409 });
  assert.equal(f.writes(), 1);
});
