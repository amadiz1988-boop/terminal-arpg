import assert from 'node:assert/strict';
import test from 'node:test';
import { httpErrorStatus } from '../ops/ro-stack/http-error-status.mjs';

const UNAVAILABLE = [
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
];

test('explicit 409 and 503 win over database and internal errors', () => {
  const disconnected = new TypeError('socket');
  disconnected.statusCode = 409;
  disconnected.code = 'ECONNREFUSED';
  assert.equal(httpErrorStatus(disconnected), 409);
  assert.equal(httpErrorStatus({ statusCode: 503, code: 'ECONNREFUSED' }), 503);
  assert.equal(httpErrorStatus({ statusCode: 400 }), 400);
});

test('the six known database disconnect codes are 503', () => {
  for (const code of UNAVAILABLE) {
    const error = new Error('connect failed');
    error.code = code;
    assert.equal(httpErrorStatus(error), 503);
  }
});

test('internal type errors are 500 and ordinary validation stays 400', () => {
  assert.equal(httpErrorStatus(new TypeError('fail')), 500);
  assert.equal(httpErrorStatus(new ReferenceError('fail')), 500);
  assert.equal(httpErrorStatus(new Error('帳號需為 4 至 23 個英文字母、數字或底線')), 400);
  assert.equal(httpErrorStatus(new Error('這個動作無法完成')), 400);
  assert.equal(httpErrorStatus(new RangeError('out of range')), 400);
  const unknown = new Error('access denied');
  unknown.code = 'ER_ACCESS_DENIED_ERROR';
  assert.equal(httpErrorStatus(unknown), 400);
});
