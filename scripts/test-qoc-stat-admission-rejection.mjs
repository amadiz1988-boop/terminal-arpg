// G8L-211: a definite pre-INSERT refusal must not become an immortal stat intent.
// Component regression only: actual stat client functions, no Browser/DB/Native.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';

const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const start = app.indexOf('let statHoldDelay =');
const end = app.indexOf('\nfunction stopStatHold()', start);
assert.ok(start >= 0 && end > start);

function client() {
  const requests = [], notice = { textContent: '' };
  const api = runInNewContext(`
    let lastState = { character: {charId: 7}, derived: {
      str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1,
      statusPoint: 100, domainRevisions: {stat: 1}
    }};
    ${app.slice(start, end)}
    ({addStatusPoint, pending: () => statCommandQueue.length})
  `, {
    crypto: { randomUUID }, performance, Date, setTimeout, clearTimeout,
    $: () => notice,
    api: (path, options) => new Promise((resolve, reject) => {
      requests.push({ path, options, resolve, reject });
    }),
    statCost: value => 2 + Math.floor((value - 1) / 10),
    beginExperienceTrace: () => null, markExperienceRequest() {},
    markExperienceResponse() {}, markExperienceAuthoritative() {}, settleExperienceTrace() {},
    setCharacter() {}, stopStatHold() {},
  });
  return { ...api, requests };
}

for (const [status, code] of [[503, 'agent_status_unavailable'], [422, 'stale_revision']]) {
  test(`definite ${status} ${code} before INSERT leaves no pending stat intent`, async () => {
    const f = client();
    void f.addStatusPoint('str');
    assert.equal(f.requests.length, 1);
    f.requests[0].reject(Object.assign(new Error(code), {
      status, payload: { error: code, code },
    }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.requests.length, 1, 'a definite refusal must not retry');
    assert.equal(f.pending(), 0, 'no command was inserted, so no terminal push will close this intent');
  });
}
