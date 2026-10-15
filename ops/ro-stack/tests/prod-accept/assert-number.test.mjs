import test from 'node:test';
import assert from 'node:assert/strict';
import { executeStep } from './prod-accept.mjs';

const check = async (raw, { attr, compare = 'eq', expected = 1000 } = {}) => {
  const target = { innerText: async () => raw, getAttribute: async () => raw, first() { return this; } };
  const page = { setDefaultTimeout() {}, locator: () => target, waitForTimeout: async () => {} };
  const row = {};
  await executeStep(page, { action: 'assert_number', target: { selector: '#wallet' }, attr, compare, expected, timeout: 0 }, { row });
  return row.actual;
};

test('assert_number accepts comma and whitespace thousands separators in text and attributes', async () => {
  for (const raw of ['1,000', '1 000', '1\u00a0000', '1\u202f000', '1\u3000000', ' 1,000 ']) {
    assert.equal(await check(raw), 1000);
    assert.equal(await check(raw, { attr: 'data-balance', compare: 'gte' }), 1000);
  }
  assert.equal(await check('1,000.5', { expected: 1000.5 }), 1000.5);
  assert.equal(await check('999', { compare: 'lte' }), 999);
});

test('assert_number accepts negative numbers and consistent repeated digit grouping', async () => {
  assert.equal(await check('-1000', { expected: -1000 }), -1000);
  for (const separator of [',', ' ', '\u00a0', '\u202f', '\u3000']) {
    const raw = `-1${separator}234${separator}567.5`;
    assert.equal(await check(raw, { expected: -1234567.5 }), -1234567.5);
    assert.equal(await check(raw, { attr: 'data-balance', expected: -1234567.5 }), -1234567.5);
  }
});

test('assert_number rejects malformed and inconsistent digit grouping', async () => {
  for (const [raw, expected] of [
    ['1,2,3', 123], [',5', 5], ['1,00', 100], ['1,,000', 1000],
    ['1 00', 100], ['1,000 000', 1000000], ['1\u00a0000\u202f000', 1000000],
  ]) {
    await assert.rejects(check(raw, { expected }), /NUMBER_MISMATCH/);
    await assert.rejects(check(raw, { attr: 'data-balance', expected }), /NUMBER_MISMATCH/);
  }
});

test('assert_number fails closed for non-numeric, empty, missing and mismatched values', async () => {
  for (const raw of ['not-a-number', '1,000 coins', 'NaN', 'Infinity', '', ' , \u00a0', null])
    await assert.rejects(check(raw, { expected: 0 }), /NUMBER_MISMATCH/);
  await assert.rejects(check('1,000', { expected: 1001, compare: 'gte' }), /NUMBER_MISMATCH/);
});
