// W2 fix14 (review13 m1): the service-entry replay after a GET 404 is a resend. A 404 is an empty lookup, and an empty
// lookup proves nothing (fix13), so the replay must carry x-command-resend: the server then judges by the durable
// lookup (unknown) instead of stamping the state-dependent refusal ("another tab holds the character") as refused.
// Real session + real serviceRequest/command-post; only fetch is replaced by a stand-in with the server's rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
await import(new URL('command-tracking.js', root));
const { ServiceEntrySession, serviceRequest } = await import(new URL('service-entry-session.mjs', root));
const id = '11111111-2222-4333-8444-555555555555';
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const storage = () => { const rows = new Map(); return { rows, getItem: k => rows.get(k) ?? null, setItem: (k, v) => rows.set(k, v), removeItem: k => rows.delete(k) }; };
function bus() {
  const c = { AbortController, setTimeout, clearTimeout }; c.globalThis = c;
  runInNewContext(readFileSync(new URL('state-delta.js', root), 'utf8'), c);
  return c.StateDelta.createCommandBus();
}
const owner = rev => ({ ownership: { charId: 7, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: rev, agentMode: 'PERSISTENT_IDLE' } });
const pendingKey = 'service-entry-pending-7';
const intent = JSON.stringify({ charId: 7, presentation: 'LOCAL', action: 'service_enter', commandId: id, expectedRevision: 4, serviceKind: 'KAFRA' });

// The server rule of dashboard.mjs:10634: another tab holds the character -> 409 state_session_taken, stamped 'refused' on
// a first attempt, left unmarked on a resend (x-command-resend: 1).
function serverFetch(seen) {
  return async (path, options = {}) => {
    const method = options.method ?? 'GET', headers = new Headers(options.headers ?? {});
    seen.push({ method, path, resend: headers.get('x-command-resend') });
    if (method === 'GET' && path.endsWith(`/commands/${id}`)) return json(404, { error: 'not_found' });
    if (method === 'GET') return json(200, owner(4));
    const body = { error: 'state_session_taken', code: 'state_session_taken' };
    return json(409, headers.get('x-command-resend') === '1' ? body : { ...body, admission: 'refused' });
  };
}

async function replayAfter404() {
  const seen = [], realFetch = globalThis.fetch;
  globalThis.fetch = serverFetch(seen);
  globalThis.StateDelta = { commands: bus() };
  try {
    const store = storage(), events = [];
    store.setItem(pendingKey, intent);
    const session = new ServiceEntrySession({ storage: store, newId: () => id, request: serviceRequest, update: (state, detail) => events.push([state, detail]) });
    const entering = session.enter('KAFRA', 7, async () => 'ended');
    await flush();
    session.detach(); await entering.catch(() => {});
    return { seen, store, events };
  } finally { globalThis.fetch = realFetch; }
}

test('m1: the same-ID replay after a GET 404 carries x-command-resend', async () => {
  const { seen } = await replayAfter404();
  const posts = seen.filter(call => call.method === 'POST');
  assert.ok(posts.length >= 1, 'the replay was attempted');
  assert.equal(posts[0].resend, '1', 'a replay of a stored ID is a resend, not a first attempt');
  assert.ok(seen.some(call => call.method === 'GET' && call.path.endsWith(`/commands/${id}`)), 'the 404 lookup came first');
});

test('m1: 404 then replay while another tab holds the character is not judged refused: the key stays and the wait goes on', async () => {
  const { store, events } = await replayAfter404();
  assert.notEqual(store.getItem(pendingKey), null, 'the first copy may still be in flight: keep the ID');
  assert.equal(events.some(e => e[0] === 'ERROR'), false, 'no refusal is shown for a claim the server did not make');
});

test('m1 control: a genuine first POST (no stored ID) is still unmarked', async () => {
  const seen = [], realFetch = globalThis.fetch;
  globalThis.fetch = async (path, options = {}) => {
    const headers = new Headers(options.headers ?? {});
    seen.push({ method: options.method ?? 'GET', resend: headers.get('x-command-resend') });
    return (options.method ?? 'GET') === 'GET' ? json(200, owner(4)) : json(409, { error: 'stale_revision', admission: 'refused' });
  };
  globalThis.StateDelta = { commands: bus() };
  try {
    const store = storage();
    const session = new ServiceEntrySession({ storage: store, newId: () => id, request: serviceRequest, update: () => {} });
    await session.enter('KAFRA', 7, async () => 'ended').catch(() => {});
    const posts = seen.filter(call => call.method === 'POST');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].resend, null, 'a first attempt is never marked');
    assert.equal(store.getItem(pendingKey), null, 'a refused first attempt clears the key');
  } finally { globalThis.fetch = realFetch; }
});
