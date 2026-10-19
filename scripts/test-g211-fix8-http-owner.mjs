// Owner checks apply to rejected headers/body too, not just successful JSON.
import assert from 'node:assert/strict';
import test from 'node:test';
import {requestResponseJson} from '../ops/ro-stack/dashboard/http-read.mjs';
import {connectServicePush} from '../ops/ro-stack/dashboard/service-push.mjs';
test('BFCache pageshow plus visibility restoration opens only one stream; healthy visibility never reopens', () => {
  const events = () => ({hidden: false, handlers: new Map(), addEventListener(type, fn) {this.handlers.set(type, fn);}, removeEventListener(type) {this.handlers.delete(type);}});
  const doc = events(), win = events(), streams = [], timers = new Map();
  class ES {constructor() {this.handlers = new Map(); streams.push(this);} addEventListener(type, fn) {this.handlers.set(type, fn);} close() {this.closed = true;}}
  const connection = connectServicePush({characterId: 7, documentImpl: doc, windowImpl: win, EventSourceImpl: ES, newToken: () => 'bfcache-owner',
    setTimer: (fn, ms) => {const id = {}; timers.set(id, {fn, ms}); return id;}, clearTimer: id => timers.delete(id)});
  try {
    assert.equal(streams.length, 1);
    streams[0].handlers.get('full')({data: JSON.stringify({cid: 7, epoch: 'owner', seq: 1, f: {map: 'g8l_hub'}})});
    doc.handlers.get('visibilitychange')();
    assert.equal(streams.length, 1, 'a live connection is not a reconnect opportunity');
    win.handlers.get('pagehide')(); assert.equal(streams[0].closed, true);
    win.handlers.get('pageshow')({persisted: true}); doc.handlers.get('visibilitychange')();
    assert.equal(streams.length, 2, 'two lifecycle signals must share the single re-entry');
  } finally {connection.stop(); assert.equal(timers.size, 0);}
});
const flush = async () => {for (let n = 0; n < 8; n++) await new Promise(r => setImmediate(r));};
for (const phase of ['headers', 'body']) for (const changed of ['writer', 'token']) {
  test(`HTTP ${phase} rejection after ${changed} change is cancellation, not the old authoritative error`, async () => {
    const saved = globalThis.stateWriter, timers = new Map(); let reject, token = 'first';
    const writer = {token: () => token}; globalThis.stateWriter = writer;
    const stalled = new Promise((_, fail) => {reject = fail;});
    const fetcher = () => phase === 'headers' ? stalled : Promise.resolve({ok: false, status: 404, json: () => stalled});
    const result = requestResponseJson(fetcher, '/api/test', {
      setTimer: fn => {timers.set(1, fn); return 1;}, clearTimer: id => timers.delete(id),
    }).catch(error => error);
    try {
      await flush();
      if (changed === 'writer') globalThis.stateWriter = {token: () => 'new-writer'}; else token = 'new-token';
      reject(Object.assign(Error('old_authoritative_refusal'), {status: 404, code: 'command_not_found'}));
      const error = await result;
      assert.equal(error.code, 'CANCELLED', 'a departed owner cannot adopt the old refusal in a catch branch');
      assert.equal(error.status, undefined); assert.equal(timers.size, 0);
    } finally {globalThis.stateWriter = saved;}
  });
}
