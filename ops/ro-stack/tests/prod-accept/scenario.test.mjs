import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadScenario, validateScenario, ACTIONS } from './scenario.mjs';
import { redactor, verifyRow, TEST_CHARACTER_SQL, parseSecretJson } from './secrets.mjs';

const scenario = () => loadScenario(fileURLToPath(new URL('./scenarios/eris-theme.json', import.meta.url)));
test('Eris expands reusable login/select and retains native viewports', () => {
  const s = scenario();
  assert.equal(s.steps[0].id, 'login-page');
  assert.ok(s.steps.some(x => x.target?.selector === '#selectEnter'));
  assert.deepEqual(s.viewports.map(v => [v.width, v.height, v.is_mobile, v.has_touch, v.device_scale_factor]), [[1280, 800, false, false, 1], [390, 844, true, true, 1]]);
  assert.ok(s.steps.some(x => x.expression?.includes('identity.characterId')));
  assert.ok(s.steps.some(x => x.attr === 'aria-checked' && x.expected === 'true'));
  assert.equal(ACTIONS.length, 12);
});
test('validation rejects malformed actions, secrets, origin, timeout, names and numbers', () => {
  for (const mutate of [
    s => s.steps[0].action = 'sql-write', s => s.baseUrl = 'https://admin.g8land.com',
    s => s.steps[0].url = 'https://example.com', s => s.steps[0].timeout = 0,
    s => s.steps[1].id = s.steps[0].id, s => s.viewports[0].device_scale_factor = 2,
    s => s.viewports[0].name = '../escape', s => s.steps.find(x => x.action === 'fill-secret').value = 'literal-secret',
    s => s.steps.push({ id: 'bad-number', action: 'assert_number', target: { selector: 'b' }, expected: '123' }),
    s => s.steps.push({ id: 'bad-shot', action: 'screenshot', name: '../escape' }),
  ]) { const s = scenario(); mutate(s); assert.throws(() => validateScenario(s)); }
});
test('all supported actions validate with explicit expectations', () => {
  const s = scenario();
  s.steps.push({ id: 'text', action: 'assert_text', target: { text: '玩家' }, expected: '玩家' },
    { id: 'number', action: 'assert_number', target: { selector: '#n' }, expected: 5, compare: 'gte' },
    { id: 'press', action: 'press', target: { selector: '#x' }, key: 'Tab' });
  assert.equal(validateScenario(s), s);
});
test('SELECT admission fails closed for missing/non-test/GM/wrong character', () => {
  const good = { account_id: 123, char_id: 456, is_test: 1, group_id: 0 };
  assert.equal(verifyRow([good], 456).is_test, 1);
  for (const rows of [[], [good, good], [{ ...good, is_test: 0 }], [{ ...good, is_test: null }], [{ ...good, group_id: 99 }], [{ ...good, char_id: 789 }]])
    assert.throws(() => verifyRow(rows, 456));
  assert.match(TEST_CHARACTER_SQL, /^SELECT /); assert.doesNotMatch(TEST_CHARACTER_SQL, /\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|CREATE)\b/i);
});
test('logs redact raw, encoded and JSON-escaped credentials', () => {
  const secret = 's&"ecret';
  const clean = redactor(['qa_user_example', secret]);
  for (const value of [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1), 'qa_user_example']) assert.ok(!clean(value).includes(value));
});
test('malformed secret JSON never exposes its input through parser diagnostics', () => {
  const invalid = '{"databasePassword":"SYNTHETIC_PRIVATE_VALUE" unquoted}';
  assert.throws(() => parseSecretJson(invalid), error => error.message === 'SECRET_DB_CONFIG_INVALID' && !error.message.includes('SYNTHETIC_PRIVATE_VALUE'));
  assert.deepEqual(parseSecretJson('{"valid":true}'), { valid: true });
});
