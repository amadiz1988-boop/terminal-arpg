import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {passwordAccountRejection} from '../ops/ro-stack/password-account-gate.mjs';

const source = (readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/account-admission.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const section = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
};
const HttpError = vm.runInNewContext(section('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');
function fixture(error) {
  const logs = [], queries = [];
  const login = vm.runInNewContext(section('async function loginOrRegister(', '\nasync function serializedLoginOrRegister(') + '\nloginOrRegister', {
    passwordLoginEnabled: true, passwordAccountRejection, HttpError,
    accountPattern: /^[a-zA-Z0-9_]{4,23}$/, passwordPattern: /^[a-zA-Z0-9!@#$%^&*_.-]{8,32}$/,
    escapeSql: value => value.replaceAll("'", "''"),
    sql: async query => {queries.push(query); return '';},
    assertRegistrationAllowed: async () => {throw error;},
    internalGamePassword: () => {throw Error('UNEXPECTED_ACCOUNT_WRITE');},
    console: {error: (...args) => logs.push(args), warn: (...args) => logs.push(args), log: (...args) => logs.push(args)},
  });
  return {login: confirm => login('privacy_test', 'pass1234', 'M', {ip: 'fixture'}, false, confirm), logs, queries};
}
for (const field of ['message', 'code']) test(`registration gate never logs untrusted ${field} or account credentials`, async () => {
  const secret = 'fixture-only-private-value', error = new Error(secret);
  if (field === 'code') error.code = secret;
  const f = fixture(error);
  await assert.rejects(f.login('pass1234'), e => e.statusCode === 429 && e.retryAfter === 3600 &&
    e.publicCode === 'REGISTRATION_RATE_LIMITED' && !e.message.includes(secret));
  assert.equal(f.queries.length, 1, 'only the existing account lookup; no account/session write');
  assert.deepEqual(f.logs, [], 'untrusted exception fields must never reach console');
});
test('registration rate refusal retains the public contract without logging', async () => {
  const f = fixture(new HttpError(429, 'fixture-private-detail', 3600, 'REGISTRATION_RATE_LIMITED'));
  await assert.rejects(f.login('pass1234'), e => e.statusCode === 429 && e.publicCode === 'REGISTRATION_RATE_LIMITED');
  assert.deepEqual(f.logs, []);
  assert.equal(f.queries.length, 1);
});
test('registration confirmation still rejects before rate admission or account writes', async () => {
  const f = fixture(Error('must not inspect gate'));
  await assert.rejects(f.login(undefined), e => e.statusCode === 409 && e.publicCode === 'REGISTER_CONFIRM_REQUIRED');
  assert.equal(f.queries.length, 1);
  assert.deepEqual(f.logs, []);
});
