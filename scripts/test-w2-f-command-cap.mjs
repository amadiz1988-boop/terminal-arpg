import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createItemActionAdmission, createPlayerCommandCap } from '../ops/ro-stack/item-action-admission.mjs';
import { admissionVerdict } from '../ops/ro-stack/command-admission-mark.mjs';

const source = (readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/web-auth-session.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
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

test('cached identical command replies do not spend the per-character 10/s cap or execute again', async () => {
  const f = fixture();
  const first = await f.send();
  for (let i = 0; i < 11; i++) assert.equal(await f.send(), first);
  for (let i = 2; i <= 10; i++) await f.send({}, {...body, commandId: `123e4567-e89b-42d3-a456-${String(i).padStart(12, '0')}`});
  await assert.rejects(f.send({}, {...body, commandId: '123e4567-e89b-42d3-a456-000000000011'}),
    { statusCode: 429, publicCode: 'PLAYER_COMMAND_RATE_LIMITED' });
  assert.equal(f.writes(), 10);
  await assert.rejects(f.send({}, {...body, action: 'other'}), {statusCode: 409});
  assert.equal(await f.send(), first, 'even an exhausted cap cannot hide the original receipt');
  f.advance();
  assert.equal(await f.send(), first);
  assert.equal(f.writes(), 10, 'the cap cannot evict or replace the accepted identity');
});

test('cached marked resend returns the original reply even after ten distinct UUIDs spent the cap', async () => {
  const f = fixture();
  const first = await f.send();
  for (let i = 2; i <= 10; i++) await f.send({}, {...body, commandId: `123e4567-e89b-42d3-a456-${String(i).padStart(12, '0')}`});
  assert.equal(await f.send({resend: true}), first);
  await assert.rejects(f.send({ resend: true }, {...body, commandId: '123e4567-e89b-42d3-a456-000000000011'}), error => {
    assert.equal(error.statusCode, 429);
    assert.equal(admissionVerdict(error), 'unknown');
    return true;
  });
  assert.equal(f.writes(), 10);
  f.advance();
  assert.equal((await f.send({ resend: true })).status, 202);
  assert.equal(f.writes(), 10);
});

test('invalid UUID and conflicting payload retain their original checks before the request cap', async () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) await f.send();
  await assert.rejects(f.send({}, { ...body, commandId: 'not-a-uuid' }), { statusCode: 422 });
  await assert.rejects(f.send({}, { ...body, action: 'other' }), { statusCode: 409 });
  assert.equal(f.writes(), 1);
});
