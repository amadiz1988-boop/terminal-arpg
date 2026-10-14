// Login self-registration contract: new vs existing username, confirm mismatch, switch off.
import assert from 'node:assert/strict';
import {
  LOGIN_REGISTER_CONFIG, LOGIN_REGISTER_TEXT, decideLoginSubmit, nextModeAfterError,
  resolveLoginRegisterConfig, createMockLoginRegisterBackend, mountLoginRegister,
} from '../ops/ro-stack/dashboard/login-register.mjs';

let checks = 0;
const ok = async (fn) => { await fn(); checks++; };
const code = LOGIN_REGISTER_CONFIG.confirmCode;

// 1. Pure decision.
await ok(() => assert.deepEqual(decideLoginSubmit({ username: 'hero', password: 'pass1234' }),
  { action: 'login', body: { username: 'hero', password: 'pass1234' } }));
await ok(() => assert.equal(decideLoginSubmit({ mode: 'register', password: 'pass1234' }).action, 'need-confirm'));
await ok(() => assert.deepEqual(decideLoginSubmit({ mode: 'register', password: 'pass1234', confirm: 'pass12345' }),
  { action: 'mismatch', error: LOGIN_REGISTER_TEXT.mismatch }));
await ok(() => assert.deepEqual(decideLoginSubmit({ mode: 'register', username: 'newbie', password: 'pass1234', confirm: 'pass1234' }).body,
  { username: 'newbie', password: 'pass1234', passwordConfirm: 'pass1234', intent: 'register' }));
await ok(() => assert.equal(decideLoginSubmit({ enabled: false, username: 'hero', password: 'pass1234' }).action, 'blocked'));
await ok(() => assert.equal(nextModeAfterError({ code }), 'register'));
await ok(() => assert.equal(nextModeAfterError({ payload: { code } }), 'register'));
await ok(() => assert.equal(nextModeAfterError({ code: 'BAD_CREDENTIALS' }), null));

// 2. One switch: server value wins, missing value keeps the default.
await ok(() => assert.equal(resolveLoginRegisterConfig({ passwordLoginEnabled: false }).passwordLoginEnabled, false));
await ok(() => assert.equal(resolveLoginRegisterConfig(null).passwordLoginEnabled, true));
await ok(() => assert.equal(resolveLoginRegisterConfig({ passwordLoginEnabled: 'no' }).passwordLoginEnabled, true));

// 3. Mock backend: no account is created without a matching confirmation.
const backend = createMockLoginRegisterBackend({ existing: { hero: 'pass1234' } });
await ok(async () => assert.equal((await backend.submit({ username: 'hero', password: 'pass1234' })).registered, false));
await ok(() => assert.rejects(backend.submit({ username: 'hero', password: 'wrongpass' }), { code: 'BAD_CREDENTIALS' }));
await ok(() => assert.rejects(backend.submit({ username: 'newbie', password: 'pass1234' }), { code }));
await ok(() => assert.rejects(backend.submit({ username: 'newbie', password: 'pass1234', passwordConfirm: 'x', intent: 'register' }),
  { code: 'PASSWORD_CONFIRM_MISMATCH' }));
await ok(() => assert.equal(backend.accounts.has('newbie'), false));
await ok(async () => assert.equal((await backend.submit({ username: 'newbie', password: 'pass1234', passwordConfirm: 'pass1234', intent: 'register' })).registered, true));
await ok(() => assert.equal(backend.accounts.get('newbie'), 'pass1234'));
const off = createMockLoginRegisterBackend({ enabled: false, existing: { hero: 'pass1234' } });
await ok(() => assert.rejects(off.submit({ username: 'hero', password: 'pass1234' }), { code: 'PASSWORD_LOGIN_DISABLED' }));

// 4. DOM controller on a minimal fake document.
function fakeDocument() {
  const el = (extra = {}) => ({
    value: '', dataset: {}, required: false, disabled: false, textContent: '', listeners: {},
    classList: { set: new Set(), toggle(name, on) { on ? this.set.add(name) : this.set.delete(name); }, contains(n) { return this.set.has(n); } },
    addEventListener(type, fn) { this.listeners[type] = fn; }, focus() {}, ...extra,
  });
  const nodes = { '#loginForm': el(), '#username': el(), '#password': el(), '#passwordConfirm': el(),
    '#passwordConfirmField': el(), '#authError': el() };
  return { nodes, querySelector: (s) => nodes[s] };
}
const mountWith = async (options) => {
  const doc = fakeDocument();
  const controller = mountLoginRegister(doc, { adapter: { options: async () => options } });
  await new Promise((r) => setTimeout(r, 0));
  return { doc, controller, n: doc.nodes };
};
await ok(async () => {
  const { controller, n } = await mountWith(null);
  assert.equal(n['#loginForm'].dataset.passwordLogin, 'on');
  assert.equal(n['#passwordConfirmField'].classList.contains('hidden'), true);
  n['#username'].value = 'hero'; n['#password'].value = 'pass1234';
  assert.deepEqual(controller.plan(), { username: 'hero', password: 'pass1234' });
  assert.equal(controller.handleError({ code: 'BAD_CREDENTIALS' }), false);
  assert.equal(controller.mode, 'login');
});
await ok(async () => {
  const { controller, n } = await mountWith({ passwordLoginEnabled: true });
  n['#username'].value = 'newbie'; n['#password'].value = 'pass1234';
  assert.equal(controller.handleError({ code }), true);
  assert.equal(n['#loginForm'].dataset.loginMode, 'register');
  assert.equal(n['#passwordConfirmField'].classList.contains('hidden'), false);
  assert.equal(n['#authError'].textContent, LOGIN_REGISTER_TEXT.confirmNeeded);
  n['#passwordConfirm'].value = 'pass9999';
  assert.equal(controller.plan(), null);
  assert.equal(n['#authError'].textContent, LOGIN_REGISTER_TEXT.mismatch);
  n['#passwordConfirm'].value = 'pass1234';
  assert.equal(controller.plan().intent, 'register');
  n['#username'].listeners.input();
  assert.equal(controller.mode, 'login');
  assert.equal(n['#passwordConfirm'].value, '');
});
await ok(async () => {
  const { controller, n } = await mountWith({ passwordLoginEnabled: false });
  assert.equal(n['#loginForm'].dataset.passwordLogin, 'off');
  assert.equal(n['#username'].required, false);
  assert.equal(controller.plan(), null);
  assert.equal(n['#authError'].textContent, LOGIN_REGISTER_TEXT.disabled);
});

console.log(`login-register: ${checks} checks passed`);
