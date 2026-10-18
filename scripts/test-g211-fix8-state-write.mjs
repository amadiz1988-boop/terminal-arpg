// G8L-211 fix8: a late HTTP refusal belongs to the writer that sent it.
import assert from 'node:assert/strict';
import test from 'node:test';
import {stateFetch} from '../ops/ro-stack/dashboard/state-write.mjs';
const flush = async () => {for (let i = 0; i < 4; i++) await new Promise(r => setImmediate(r));};
for (const change of ['writer', 'token', 'abort']) test(`late takeover body cannot affect a newer ${change}`, async () => {
  const fetch = globalThis.fetch, writer = globalThis.stateWriter;
  let finish, oldTaken = 0, newTaken = 0, token = 'old';
  const controller = new AbortController();
  globalThis.stateWriter = {token: () => token, takenOver: () => oldTaken++};
  globalThis.fetch = async () => ({status: 409, clone: () => ({json: () => new Promise(r => {finish = r;})})});
  try {
    const pending = stateFetch('/api/command', {method: 'POST', signal: controller.signal});
    await flush();
    if (change === 'writer') globalThis.stateWriter = {token: () => 'new', takenOver: () => newTaken++};
    if (change === 'token') token = 'new';
    if (change === 'abort') controller.abort();
    finish({code: 'state_session_taken'});
    await pending.catch(() => {});
    assert.equal(newTaken, 0, 'the new writer must not receive the old refusal');
    assert.equal(oldTaken, 0, 'a departed request must not invoke takeover');
  } finally {globalThis.fetch = fetch; globalThis.stateWriter = writer;}
});
test('current writer receives its own authoritative takeover once', async () => {
  const fetch = globalThis.fetch, writer = globalThis.stateWriter; let taken = 0;
  globalThis.stateWriter = {token: () => 'current', takenOver: () => taken++};
  globalThis.fetch = async () => ({status: 409, clone: () => ({json: async () => ({code: 'state_session_taken'})})});
  try {await stateFetch('/api/command', {method: 'POST'}); assert.equal(taken, 1);}
  finally {globalThis.fetch = fetch; globalThis.stateWriter = writer;}
});
