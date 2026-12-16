import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {passwordAccountRejection} from '../ops/ro-stack/password-account-gate.mjs';

const source = (readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/web-auth-session.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/account-admission.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const section = (start, end) => {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  return source.slice(from, to);
};
test('real registration gate logs a fixed code for dependency failure without leaking private fields', async () => {
  const logs = [], secret = 'fixture-sensitive-dependency';
  const context = vm.createContext({Date, registrationClientHash: () => 'fixture',
    sql: async () => {throw Object.assign(Error(secret), {code: secret});},
    console: {error: (...args) => logs.push(args)}});
  vm.runInContext(section('class HttpError extends Error', 'const serviceEntryAdmission') +
    section('async function assertRegistrationAllowed', 'function instanceId') +
    '\nthis.gate = assertRegistrationAllowed;', context);
  await assert.rejects(context.gate({}), {message: secret});
  assert.deepEqual(logs, [['REGISTRATION_GATE_UNAVAILABLE']]);
  assert.equal(JSON.stringify(logs).includes(secret), false);
});

for (const field of ['message', 'code']) test(`registration gate ${field} cannot leak into logging or create an account`, async () => {
  const logs = [], queries = [], client = {address: 'fixture'}, secret = 'fixture-sensitive-error';
  const error = Object.assign(new Error('gate unavailable'), {[field]: secret});
  const context = vm.createContext({passwordAccountRejection, passwordLoginEnabled: true,
    escapeSql: value => value, sql: async query => {queries.push(query); return '';},
    assertRegistrationAllowed: async value => {assert.equal(value, client); throw error;},
    internalGamePassword: () => assert.fail('rejected registration cannot create a game password'),
    createWebPassword: () => assert.fail('rejected registration cannot store a password'),
    console: {error: (...args) => logs.push(args), log: (...args) => logs.push(args), warn: (...args) => logs.push(args)},
  });
  vm.runInContext(source.match(/^const accountPattern = .*;$/m)[0] + source.match(/^const passwordPattern = .*;$/m)[0] +
    section('class HttpError extends Error', 'const serviceEntryAdmission') +
    section('async function loginOrRegister', 'async function serializedLoginOrRegister') +
    '\nthis.register = loginOrRegister;', context);
  await assert.rejects(context.register('fixture_user', 'pass1234', 'F', client, false, 'pass1234'), err => {
    assert.equal(err.statusCode, 429); assert.equal(err.publicCode, 'REGISTRATION_RATE_LIMITED');
    assert.equal(err.retryAfter, 3600); assert.equal(err.message, '註冊過於頻繁，請稍後再試');
    return true;
  });
  assert.equal(queries.length, 1, 'only the existing-account lookup is allowed before the gate refusal');
  assert.match(queries[0], /^SELECT .* FROM login /);
  assert.deepEqual(logs, [], 'unknown dependency errors must not disclose their message or code');
});
