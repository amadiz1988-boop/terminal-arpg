// Backend contract for password self-registration (G8L-103): gate logic, switch, wiring.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { codedErrorBody, passwordAccountRejection, passwordLoginEnabledFrom } from '../ops/ro-stack/password-account-gate.mjs';

const source = (readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/account-admission.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const slice = (start, end) => {
  const a = source.indexOf(start);
  assert.ok(a >= 0, `missing ${start}`);
  const b = source.indexOf(end, a);
  assert.ok(b > a, `missing ${end}`);
  return source.slice(a, b);
};
const gate = passwordAccountRejection;
const enabledFor = (value) => passwordLoginEnabledFrom(value === undefined ? {} : { RO_PASSWORD_LOGIN_ENABLED: value });

let checks = 0;
const ok = (fn) => { fn(); checks++; };
const base = { enabled: true, accountExists: false, password: 'pass1234', passwordConfirm: 'pass1234' };

ok(() => assert.equal(gate(base), null));
ok(() => assert.deepEqual(
  (({ status, code }) => ({ status, code }))(gate({ ...base, passwordConfirm: undefined })),
  { status: 409, code: 'REGISTER_CONFIRM_REQUIRED' }));
ok(() => assert.equal(gate({ ...base, passwordConfirm: '' }).status, 409));
ok(() => assert.deepEqual(
  (({ status, code }) => ({ status, code }))(gate({ ...base, passwordConfirm: 'pass12345' })),
  { status: 400, code: 'PASSWORD_CONFIRM_MISMATCH' }));
ok(() => assert.equal(gate({ ...base, accountExists: true, passwordConfirm: undefined }), null));
ok(() => assert.equal(gate({ ...base, accountExists: true, passwordConfirm: 'other' }), null));
ok(() => assert.deepEqual(
  (({ status, code }) => ({ status, code }))(gate({ ...base, enabled: false })),
  { status: 403, code: 'PASSWORD_LOGIN_DISABLED' }));
ok(() => assert.equal(gate({ ...base, enabled: false, accountExists: true }).status, 403));

// Switch: default open, one env value closes it.
ok(() => assert.equal(enabledFor(undefined), true));
ok(() => assert.equal(enabledFor('true'), true));
for (const v of ['false', '0', 'off', 'NO']) ok(() => assert.equal(enabledFor(v), false));

// Wiring.
ok(() => assert.match(source, /pathname === '\/api\/login-options' && request\.method === 'GET'\)\n\s+return json\(response, 200, \{ passwordLoginEnabled \}\)/));
ok(() => assert.match(source, /typeof body\.passwordConfirm === 'string' \? body\.passwordConfirm : undefined/));
const reg = slice('async function loginOrRegister', 'const row = output.split');
ok(() => assert.ok(reg.indexOf('passwordAccountRejection({') < reg.indexOf('INSERT INTO login ')));
ok(() => assert.ok(reg.indexOf('assertRegistrationAllowed(registrationClient)') < reg.indexOf('INSERT INTO login ')));
ok(() => assert.doesNotMatch(reg, /console\.|password\}|\$\{password/));
ok(() => assert.match(source, /codedErrorBody\(error, status, HttpError, publicErrorMessage\)/));
ok(() => { class H extends Error { constructor(m, c) { super(m); this.publicCode = c; } } const pub = () => 'PUBLIC'; assert.deepEqual(codedErrorBody(new H('m', 'C'), 409, H, pub), { error: 'm', code: 'C' }); assert.deepEqual(codedErrorBody(new H('m', 'C'), 500, H, pub), { error: 'PUBLIC', code: 'C' }); assert.deepEqual(codedErrorBody(new Error('x'), 400, H, pub), { error: 'PUBLIC' }); });
ok(() => assert.equal(source.includes('帳號密碼註冊已關閉，請使用'), false));

console.log(`login-register backend: ${checks} checks passed`);
