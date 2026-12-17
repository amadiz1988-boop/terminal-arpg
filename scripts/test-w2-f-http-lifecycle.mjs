import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const flush = async () => {for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));};
const deferred = () => {let resolve, reject; const promise = new Promise((a, b) => {resolve = a; reject = b;}); return {promise, resolve, reject};};
function clock() {
  const timers = new Map(); let serial = 0;
  return {timers, setTimer: fn => {timers.set(++serial, fn); return serial;}, clearTimer: id => timers.delete(id),
    expire() {for (const fn of [...timers.values()]) fn();}};
}

for (const decode of ['blob', 'arrayBuffer', 'text', 'json']) test(`one deadline includes ${decode}, even when transport ignores abort`, async () => {
  const time = clock(), body = deferred(); let signal, decoded = 0;
  const work = http.requestResponseJson(async (_url, options) => {signal = options.signal;
    return {[decode]: () => {decoded++; return body.promise;}, json: () => {decoded++; return body.promise;}};
  }, '/asset', {...time, decode});
  const rejected = assert.rejects(work, {code: 'REQUEST_TIMEOUT'});
  await flush(); assert.equal(decoded, 1); time.expire(); await rejected;
  assert.equal(signal.aborted, true); assert.equal(time.timers.size, 0);
  body.reject(Error('late body rejection')); await flush();
});

for (const decode of ['blob', 'arrayBuffer']) test(`the actual ${decode} method is selected, not JSON`, async () => {
  const value = decode === 'blob' ? new Blob(['a']) : new Uint8Array([1, 2]).buffer;
  const result = await http.requestResponseJson(async () => ({[decode]: async () => value,
    json: () => {throw Error('JSON decoder must not consume binary assets');}}), '/asset', {decode});
  assert.equal(result.data, value);
});

test('custom decoding/decompression shares the headers deadline and cancellation signal', async () => {
  const time = clock(), decoding = deferred(); let signal;
  const work = http.requestResponseJson(async () => ({ok: true}), '/asset.gz', {...time,
    decode: (_response, active) => {signal = active; return decoding.promise;}});
  const rejected = assert.rejects(work, {code: 'REQUEST_TIMEOUT'});
  await flush(); assert.ok(signal instanceof AbortSignal); time.expire(); await rejected;
  assert.equal(signal.aborted, true); decoding.resolve({late: true}); await flush();
  assert.equal(time.timers.size, 0);
});

test('headers-only presence/telemetry never consumes a body', async () => {
  const response = {status: 204, json: () => {throw Error('body forbidden');}, text: () => {throw Error('body forbidden');}};
  const result = await http.requestResponseJson(async () => response, '/presence', {decode: null});
  assert.equal(result.response, response); assert.equal(result.data, null);
});

test('a writer installed after dispatch invalidates even a previously writerless read', async () => {
  const old = globalThis.stateWriter, body = deferred(); delete globalThis.stateWriter;
  try {
    const work = http.readResponseJson(async () => ({json: () => body.promise}), '/account');
    const rejected = assert.rejects(work, {name: 'AbortError'}); await flush();
    globalThis.stateWriter = {token: () => 'new', isCurrent: () => true}; body.resolve({old: true}); await rejected;
  } finally {globalThis.stateWriter = old;}
});

const app = playerPageSource();
function classic(fetchImpl) {
  const start = app.indexOf('const api = async'), end = app.indexOf('\nconst characterBaseStatKeys', start);
  assert.ok(start >= 0 && end > start);
  const source = app.slice(start, end).replace(/import\('\/(?:http-read|command-post)\.mjs\?[^']+'\)/g, 'Promise.resolve(http)');
  const state = {generation: () => 1, isTaken: () => false};
  const context = vm.createContext({http, fetch: fetchImpl, stateStreamSession: state,
    connectionLock: null, inventoryLoading: false, lastState: {character: {charId: 7}},
    performance, Headers, URL, location: {href: 'https://fixture.invalid/'}, AbortController, setTimeout, clearTimeout,
    LOGIN_DOWN_MESSAGE: '無法連上伺服器，請稍後再試', webLatencyTrace: {}, parseServerTiming: () => ({}),
    stateStreamHeld: () => false, stateStreamTakenOver: () => {throw Error('stale takeover');}});
  loadDashboardCore({files: ['command-tracking'], context: context});
  return vm.runInContext(`${source}; api`, context);
}
const resultWithin = async work => {
  let timer;
  try {return await Promise.race([work.then(value => ({value}), error => ({error})),
    new Promise(resolve => {timer = setTimeout(() => resolve({hung: true}), 80);})]);}
  finally {clearTimeout(timer);}
};

test('classic explicit timeout settles itself when fetch ignores abort', async () => {
  const api = classic(() => new Promise(() => {}));
  const result = await resultWithin(api('/api/account', {timeoutMs: 5}));
  assert.equal(result.hung, undefined); assert.equal(result.error?.code, 'SERVER_UNREACHABLE');
});

test('classic caller cancellation is composed, never replaced by its deadline', async () => {
  const caller = new AbortController(); let signal;
  const api = classic((_url, options) => {signal = options.signal; return new Promise(() => {});});
  const work = api('/api/account', {timeoutMs: 50, signal: caller.signal}); await flush(); caller.abort();
  const result = await resultWithin(work);
  assert.equal(result.hung, undefined); assert.equal(signal.aborted, true);
  assert.equal(result.error?.name, 'AbortError');
});

test('classic defaults every ordinary request to a finite deadline', () => {
  const apiSource = app.slice(app.indexOf('const api = async'), app.indexOf('\nconst characterBaseStatKeys'));
  assert.doesNotMatch(apiSource, /timeoutMs\s*=\s*requestOptions\.timeoutMs\s*\?\?\s*0/);
  assert.match(apiSource, /requestResponseJson/);
});
