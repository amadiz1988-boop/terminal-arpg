#!/usr/bin/env node
// G8L-197 6b: while any teleport animation plays (「回世界樹」, service-entry transition/film,
// World Map travel) every World Tree function entry is disabled and its clicks are dropped.
// Web only; fake DOM, no Dashboard, DB or Production.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createFarmOperationLifecycle} from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import {createTeleportLock, TELEPORT_LOCK_ENTRIES} from '../ops/ro-stack/dashboard/world-tree-teleport-lock.mjs';
import {createHubReturn, hubReturnPendingKey, definitiveRefusal, HUB_RETURN_TIMEOUT_MS} from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import {ServiceEntrySession, serviceRequest} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {serviceEntryMessage} from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import {SERVICE_KINDS} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId}
  from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import {worldMapTeleportCost, worldMapTeleportDecision} from '../ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs';
import {assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit} from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import {createLiveStatusView, stoppableAgentModes} from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import {join} from 'node:path';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const dash = (file) => read(`../ops/ro-stack/dashboard/${file}`);

// Minimal DOM: buttons matched by id / attribute selectors, capture-phase click dispatch.
function fakeDom(specs) {
  const listeners = [];
  const buttons = specs.map(({id = '', attrs = {}}) => {
    const node = {id, attrs: {...attrs}, disabled: false, clicks: 0,
      getAttribute: (name) => node.attrs[name] ?? null,
      setAttribute: (name, value) => { node.attrs[name] = String(value); },
      removeAttribute: (name) => { delete node.attrs[name]; }};
    node.matches = (selector) => selector.split(',').some((part) => {
      const s = part.trim();
      if (s.startsWith('#')) return node.id === s.slice(1);
      const m = s.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
      return Boolean(m) && (m[2] === undefined ? m[1] in node.attrs : node.attrs[m[1]] === m[2]);
    });
    node.closest = (selector) => (node.matches(selector) ? node : null);
    return node;
  });
  return {buttons,
    querySelectorAll: (selector) => buttons.filter((b) => b.matches(selector)),
    addEventListener: (type, fn, capture) => listeners.push({type, fn, capture}),
    click(node) {
      if (node.disabled) return false;
      let stopped = false;
      const event = {type: 'click', target: node, preventDefault() {}, stopImmediatePropagation() { stopped = true; }};
      for (const l of listeners.filter((x) => x.type === 'click' && x.capture)) l.fn(event);
      if (!stopped) node.clicks++;
      return !stopped;
    }};
}
const kindTabs = SERVICE_KINDS.map((kind) => `[data-tab="${kind.toLowerCase()}"]`);
const worldTreeDom = () => fakeDom([
  {id: 'returnWorldTree'},
  ...SERVICE_KINDS.map((kind) => ({attrs: {'data-tab': kind.toLowerCase(), 'data-world-tree-service': kind.toLowerCase()}})),
  ...SERVICE_KINDS.map((kind) => ({attrs: {'data-tab': kind.toLowerCase()}})), // G95 nav tabs
  {attrs: {'data-world-tree-service': 'gacha'}},
  {id: 'unrelated'},
]);
const memory = () => { const map = new Map();
  return {map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k)}; };

const CHAR = 150069;
const AWAY = {liveStatus: {fresh: true, map: 'prt_fild08'}, agentMode: 'AUTO_FARM'};
const HUB_IDLE = {liveStatus: {fresh: true, map: 'g8l_hub'}, agentMode: 'PERSISTENT_IDLE'};

test('a held lock disables every World Tree entry and drops their clicks', () => {
  const dom = worldTreeDom(), lock = createTeleportLock({root: dom});
  lock.addEntries(...kindTabs);
  const entries = dom.buttons.filter((b) => b.id !== 'unrelated');
  const token = lock.claim('hub-return');
  for (const entry of entries) {
    assert.equal(entry.disabled, true, `${entry.id || JSON.stringify(entry.attrs)} disabled`);
    assert.equal(entry.getAttribute('aria-disabled'), 'true');
    entry.disabled = false; // an owner re-enabling mid-animation still cannot get a click through
    assert.equal(dom.click(entry), false);
  }
  assert.equal(dom.click(dom.buttons.at(-1)), true, 'non World Tree controls stay usable');
  lock.release(token);
  for (const entry of entries) assert.equal(dom.click(entry), true, 'entries usable after the animation');
});

test('release keeps the lock while another teleport still holds it, and keeps owner disables', () => {
  const dom = worldTreeDom(), lock = createTeleportLock({root: dom});
  const back = dom.buttons[0];
  back.disabled = true; // an owner's own disable
  const service = lock.claim('service-entry'); lock.acquire('world-map');
  lock.release(service);
  assert.equal(lock.held, true);
  assert.equal(dom.buttons[1].disabled, true);
  lock.release('world-map');
  assert.equal(lock.held, false);
  assert.equal(dom.buttons[1].disabled, false);
  assert.equal(back.disabled, true, 'the lock never clears a disable it did not set');
});

test('claim is exclusive and token-checked', () => {
  const lock = createTeleportLock({root: worldTreeDom()});
  const a = lock.claim('hub-return');
  assert.ok(a);
  assert.equal(lock.claim('service-entry'), null, 'a second entry cannot claim while one holds');
  assert.equal(lock.owns(a), true);
  lock.release('hub-return'); // a reason string never releases another entry's token
  assert.equal(lock.owns(a), true);
  lock.release(a);
  assert.equal(lock.owns(a), false);
  assert.equal(lock.owns(null), false);
  lock.acquire('world-map');
  assert.equal(lock.claim('hub-return'), null, 'World Map travel blocks a new World Tree entry');
});


test('World Map travel is followed through #worldMapOverlay aria-busy', () => {
  const dom = worldTreeDom(), lock = createTeleportLock({root: dom});
  const overlay = {attrs: {'aria-busy': 'false'}, getAttribute(name) { return this.attrs[name]; }};
  let notify;
  class Observer { constructor(fn) { notify = fn; } observe(node, options) { assert.deepEqual(options.attributeFilter, ['aria-busy']); } }
  lock.follow(overlay, 'world-map', Observer);
  assert.equal(lock.held, false);
  overlay.attrs['aria-busy'] = 'true'; notify();
  assert.equal(lock.held, true);
  assert.equal(dom.buttons[0].disabled, true);
  overlay.attrs['aria-busy'] = 'false'; notify();
  assert.equal(lock.held, false);
});

test('every World Tree entry in index.html is covered and every holder is wired', () => {
  const html = dash('index.html');
  const portal = html.slice(html.indexOf('<div class="world-tree-portal"'), html.indexOf('<!-- world-tree:tabs:end -->'));
  const portalButtons = portal.match(/<button[^>]*class="world-tree-service"[^>]*>/g) ?? [];
  assert.ok(portalButtons.length >= SERVICE_KINDS.length + 1, 'portal buttons found');
  for (const button of portalButtons) assert.match(button, /data-world-tree-service="/, `covered by ${TELEPORT_LOCK_ENTRIES.join(',')}`);
  assert.match(html, /<button id="returnWorldTree"/);
  const view = dash('service-entry.mjs'), back = dash('world-tree-return.mjs'), app = dash('app.js');
  assert.match(view, /teleportLock\?\.addEntries\(\.\.\.Object\.keys\(titles\)/, 'service tabs registered');
  assert.match(view, /if\(locked\)serviceLock\?\?=teleportLock\.claim\('service-entry'\);else\{teleportLock\.release\(serviceLock\);serviceLock=null;\}/);
  assert.match(view, /if\(!serviceLock&&!\(serviceLock=teleportLock\.claim\('service-entry'\)\)\)\{paint\('ERROR','WORLD_TREE_TELEPORT_BUSY'\);return;\}/);
  assert.match(view, /owns:\(\)=>teleportLock\.owns\(serviceLock\)/);
  assert.match(back, /const token = lock\.claim\('hub-return'\);/);
  assert.match(back, /lock\.release\(token\);/);
  assert.match(back, /createHubReturn\(\{overlay:domOverlay\(\), notify:toast, lock:teleportLock\}\)/);
  assert.match(back, /if \(button\) button\.disabled = teleportLock\.held;/);
  // app.js marks World Map travel busy for exactly the locked stages the lock follows.
  assert.match(app, /\$\('#worldMapOverlay'\)\.setAttribute\('aria-busy', String\(locked\)\);/);
  // One module instance: both importers use the same unversioned relative URL.
  for (const source of [view, back]) assert.match(source, /from '\.\/world-tree-teleport-lock\.mjs';/);
});

// ---- G8L-197 decision 13:21 / 13:36: one press = one request id; free return, paid departure once.
// B2 (D31): 「回世界樹」 is one admission (POST /api/world-map-teleport, 202 + QUEUED row) and its outcome is pushed: arrival is the
// pushed live fields (map g8l_hub, PERSISTENT_IDLE), a failure is the pushed terminal row (rAthena clif.cpp packet_db dispatch
// owns the result; roBrowser NetworkManager hookPacket reacts to the push). The shipped state-delta command bus (fake timers)
// carries rows and live fields; command-wait.mjs installs the real CommandTracking. Retired here: the controller/command GET
// polling after the POST, the `wait`/`now`/`commandPollMs` options and the automatic replay of an unknown POST.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const busCtx = {setTimeout, clearTimeout, AbortController};
busCtx.globalThis = busCtx;
runInNewContext(dash('state-delta.js'), busCtx);
function pushBus() {
  const timers = new Map(); let next = 1;
  const bus = busCtx.StateDelta.createCommandBus({setTimer: (fn, ms) => { timers.set(next, {fn, ms}); return next++; },
    clearTimer: (t) => timers.delete(t)});
  bus.observe(CHAR, 'full', {map: 'prt_fild08', mode: 'AUTO_FARM', rev: 7, resident: true});
  const fire = (ms) => { const due = [...timers].filter(([, t]) => t.ms === ms); for (const [id] of due) timers.delete(id);
    for (const [, t] of due) t.fn(); return due.length; };
  return {bus, timers, fire,
    live: (fields) => bus.observe(CHAR, 'delta', fields),
    arrive: (rev = 8) => bus.observe(CHAR, 'delta', {map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev}),
    row: (commandId, status, extra = {}) => bus.deliver({command: {commandId, charId: CHAR, action: 'world_map_teleport', status,
      reasonCode: null, resultingRevision: null, ...extra}})};
}
const turns = async (n = 8) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };
const settledState = async (promise) => { let done = false; promise.then(() => { done = true; }, () => { done = true; }); await turns(); return done; };
function hubReturnHarness({storage = memory(), postReplies = [], controller = AWAY, lock: given = null, autoArrive = true,
  request: wrap = null, overlay = []} = {}) {
  const posts = [], notes = [], reads = [], strays = [];
  let holding = false;
  const lock = given ?? {claim: () => (holding ? null : (holding = true, {})), owns: () => holding, release: () => { holding = false; }};
  const push = pushBus();
  const queued = (body) => ({command: {commandId: body.commandId, charId: CHAR, action: 'world_map_teleport', status: 'QUEUED'}});
  const request = async (path, init = {}) => {
    if (path === '/api/world-map-teleport') {
      const body = JSON.parse(init.body);
      posts.push({...body, held: given ? given.held : holding, pending: storage.getItem(hubReturnPendingKey(CHAR))});
      const reply = postReplies.shift();
      if (reply) return reply(body);
      if (autoArrive) setImmediate(() => push.arrive());
      return queued(body);
    }
    if (path === `/api/ro/agents/${CHAR}/controller`) { reads.push(path); return controller; }
    strays.push(path); // a command readback or a controller poll is retired
    throw Error(`UNEXPECTED_READ ${path}`);
  };
  const run = createHubReturn({request: wrap ? wrap(request) : request, lock, storage, results: push.bus,
    notify: (text, kind) => notes.push([text, kind]),
    overlay: {show: (text) => overlay.push(['show', text]), hide: () => overlay.push(['hide'])}});
  return {run, posts, notes, reads, strays, overlay, storage, push, queued, get holding() { return holding; }};
}

test('「回世界樹」 holds the lock exactly while its overlay is shown, on success and failure', async () => {
  for (const arrive of [true, false]) {
    const events = [], token = {reason: 'hub-return'};
    const lock = {claim: (r) => { events.push(`claim:${r}`); return token; }, owns: (t) => t === token,
      release: (t) => events.push(`release:${t.reason}`)};
    const h = hubReturnHarness({lock, autoArrive: false, overlay: events});
    const running = h.run.run(CHAR);
    await turns();
    assert.deepEqual(events, ['claim:hub-return', ['show', '正在傳送到世界樹…']]);
    if (arrive) h.push.arrive(); else h.push.row(h.posts[0].commandId, 'REJECTED', {reasonCode: 'X'});
    const result = await running;
    assert.equal(result.status, arrive ? 'ARRIVED' : 'FAILED');
    assert.deepEqual(events, ['claim:hub-return', ['show', '正在傳送到世界樹…'], ['hide'], 'release:hub-return']);
    assert.deepEqual(h.strays, []);
  }
});

test('「回世界樹」 double click sends one request, with a fresh request id per press', async () => {
  const h = hubReturnHarness();
  const [first, second] = await Promise.all([h.run.run(CHAR), h.run.run(CHAR)]);
  assert.equal(first.status, 'ARRIVED');
  assert.equal(second.status, 'BUSY');
  assert.equal(h.posts.length, 1, 'double click -> one command request');
  assert.match(h.posts[0].requestId, UUID);
  assert.equal(h.posts[0].commandId, h.posts[0].requestId, 'the request id is the command id');
  assert.deepEqual(h.reads, [`/api/ro/agents/${CHAR}/controller`], 'one controller read before the POST, none after');
  const again = hubReturnHarness();
  await again.run.run(CHAR);
  assert.notEqual(again.posts[0].requestId, h.posts[0].requestId, 'each press gets its own id');
});

test('entries stay locked until the pushed arrival; a pushed rejection releases with a Chinese reason', async () => {
  const ok = hubReturnHarness({autoArrive: false});
  const running = ok.run.run(CHAR);
  await turns();
  assert.equal(await settledState(running), false, 'the QUEUED row is not an arrival');
  assert.equal(ok.holding, true);
  ok.push.live({map: 'prt_fild08', mode: 'PERSISTENT_IDLE', rev: 8});
  assert.equal(await settledState(running), false, 'idle elsewhere is not the World Tree');
  ok.push.arrive();
  assert.equal((await running).status, 'ARRIVED');
  assert.equal(ok.holding, false, 'released after the pushed arrival');
  assert.deepEqual(ok.notes.at(-1), ['已回到世界樹', undefined]);
  assert.equal(ok.storage.getItem(hubReturnPendingKey(CHAR)), null);
  const bad = hubReturnHarness({autoArrive: false});
  const failing = bad.run.run(CHAR);
  await turns();
  bad.push.row(bad.posts[0].commandId, 'REJECTED', {reasonCode: 'WORLD_MAP_TELEPORT_COOLDOWN'});
  assert.deepEqual(await failing, {status: 'FAILED', reason: 'WORLD_MAP_TELEPORT_COOLDOWN'});
  assert.equal(bad.holding, false, 'definitive failure re-enables the entries');
  assert.deepEqual(bad.notes.at(-1), ['傳送冷卻中，請稍候幾秒再重試。', 'error']);
  assert.equal(bad.storage.getItem(hubReturnPendingKey(CHAR)), null, 'a terminal row ends the request id');
  // Slower than the 75 s deadline: 結果確認中, still locked, no rollback and no timer left; the push still decides.
  const slow = hubReturnHarness({autoArrive: false});
  const late = slow.run.run(CHAR);
  await turns();
  assert.equal(slow.push.fire(HUB_RETURN_TIMEOUT_MS), 1, 'one deadline');
  await turns();
  assert.deepEqual(slow.overlay.at(-1), ['show', '結果確認中']);
  assert.equal(slow.holding, true, 'no timer unlock');
  assert.equal(slow.push.timers.size, 0, 'nothing left to time out');
  slow.push.arrive();
  assert.equal((await late).status, 'ARRIVED');
  assert.equal(slow.posts.length, 1);
  assert.deepEqual(slow.strays, []);
});

test('automatic return only settles takeover from a confirmed teleport and a newer pushed live revision elsewhere', async () => {
  const preserve = {preservePendingTeleport: true};
  // QUEUED row + newer live elsewhere: waits; the CONFIRMED row with resultingRevision then settles SUPERSEDED.
  const a = hubReturnHarness({autoArrive: false});
  const ra = a.run.run(CHAR, preserve); await turns();
  assert.equal(a.posts[0].preservePendingTeleport, true);
  a.push.live({map: 'payon', mode: 'AUTO_FARM', rev: 9});
  assert.equal(await settledState(ra), false, 'a QUEUED row never settles a takeover');
  assert.equal(a.holding, true); assert.equal(a.storage.map.size, 1);
  a.push.row(a.posts[0].commandId, 'CONFIRMED', {resultingRevision: 8});
  assert.equal((await ra).status, 'SUPERSEDED');
  // CONFIRMED rr 8 with live still at revision 8: waits; the next pushed revision (9, elsewhere) settles it.
  const b = hubReturnHarness({autoArrive: false});
  const rb = b.run.run(CHAR, preserve); await turns();
  b.push.live({map: 'payon', mode: 'AUTO_FARM', rev: 8});
  b.push.row(b.posts[0].commandId, 'CONFIRMED', {resultingRevision: 8});
  assert.equal(await settledState(rb), false, 'live revision not newer than the result');
  b.push.live({rev: 9});
  assert.equal((await rb).status, 'SUPERSEDED');
  // CONFIRMED without resultingRevision, or a press that did not ask to preserve: never a takeover; only the arrival ends it.
  for (const [options, extra] of [[preserve, {}], [{}, {resultingRevision: 8}]]) {
    const c = hubReturnHarness({autoArrive: false});
    const rc = c.run.run(CHAR, options); await turns();
    c.push.live({map: 'payon', mode: 'AUTO_FARM', rev: 9});
    c.push.row(c.posts[0].commandId, 'CONFIRMED', extra);
    assert.equal(await settledState(rc), false, JSON.stringify(options) + JSON.stringify(extra));
    assert.equal(c.holding, true);
    c.push.arrive(10);
    assert.equal((await rc).status, 'ARRIVED');
  }
  for (const h of [a, b]) {
    assert.equal(h.holding, false); assert.deepEqual(h.overlay.at(-1), ['hide']);
    assert.equal(h.storage.map.size, 0); assert.equal(h.posts.length, 1); assert.deepEqual(h.strays, []);
  }
});

test('H1: a lost POST response keeps the lock and the join; the push decides with no resend', async () => {
  const aborted = Object.assign(new Error('This operation was aborted'), {name: 'AbortError'});
  const proxy = Object.assign(new Error('HTTP 502'), {status: 502});
  for (const failure of [aborted, proxy, new SyntaxError('Unexpected token <'), new TypeError('Failed to fetch')]) {
    const h = hubReturnHarness({autoArrive: false, postReplies: [() => { throw failure; }]});
    const running = h.run.run(CHAR);
    await turns();
    assert.deepEqual(h.overlay.at(-1), ['show', '結果確認中'], `${failure.message}: unknown acceptance shows 結果確認中`);
    assert.equal(h.holding, true, `${failure.message}: locked`);
    assert.equal(JSON.parse(h.storage.getItem(hubReturnPendingKey(CHAR))).requestId, h.posts[0].requestId, 'id kept');
    h.push.arrive();
    assert.equal((await running).status, 'ARRIVED', failure.message);
    assert.equal(h.posts.length, 1, `${failure.message}: no resend`);
    assert.ok(h.posts.every((p) => p.held), 'locked on the POST');
    assert.deepEqual(h.strays, [], 'no command GET');
    assert.equal(h.storage.getItem(hubReturnPendingKey(CHAR)), null, 'pending id cleared only after arrival');
  }
  assert.equal(definitiveRefusal(Object.assign(new Error('WORLD_MAP_BUSY'), {status: 409})), true);
  for (const unknown of [aborted, proxy, new TypeError('Failed to fetch'), Object.assign(new Error('internal'), {status: 500}),
    Object.assign(new Error('agent_position_unavailable'), {status: 503}), Object.assign(new Error('Bad Gateway'), {status: 502}),
    Object.assign(new Error('RATE_LIMITED'), {status: 429}), Object.assign(new Error('Forbidden'), {status: 403}),
    Object.assign(new Error('WORLD_MAP_BUSY'), {status: 409, acceptanceUnknown: true})])
    assert.equal(definitiveRefusal(unknown), false, `${unknown.status} ${unknown.message}`);
});

// Real serviceRequest (state-write stateFetch + command-post requestCommandResponseJson + CommandTracking.post) over an
// isolated fetch adapter (no network, no Dashboard).
async function withFetch(adapter, body) {
  const original = globalThis.fetch;
  globalThis.fetch = adapter;
  try { return await body(); } finally { globalThis.fetch = original; }
}
const reply = (status, body, type = 'application/json') =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {status, headers: {'Content-Type': type}});
function realRequestHarness(postReply) {
  const h = hubReturnHarness({autoArrive: false, request: (inner) => (path, init) => (path === '/api/world-map-teleport'
    ? withFetch(async (url, options) => {
      h.posts.push({...JSON.parse(options.body), held: h.holding, resend: new Headers(options.headers).get('x-command-resend')});
      return postReply ? postReply() : reply(202, {command: h.queued(JSON.parse(options.body)).command});
    }, () => serviceRequest(path, init))
    : inner(path, init))});
  return h;
}

test('H1: every 5xx / gateway reply is an unknown outcome: lock held, id kept, the push decides with no resend', async () => {
  const cases = {
    'JSON 502': () => reply(502, {error: 'Bad Gateway'}),
    'JSON 504': () => reply(504, {error: 'Gateway Timeout'}),
    '503 with a server code': () => reply(503, {error: 'agent_position_unavailable'}),
    'JSON 500': () => reply(500, {error: 'internal_error'}),
  };
  for (const [name, failure] of Object.entries(cases)) {
    const h = realRequestHarness(failure);
    const running = h.run.run(CHAR);
    await turns(16);
    assert.equal(h.holding, true, `${name}: locked`);
    assert.equal(JSON.parse(h.storage.getItem(hubReturnPendingKey(CHAR))).requestId, h.posts[0].requestId, `${name}: pending id kept`);
    assert.deepEqual(h.overlay.at(-1), ['show', '結果確認中'], name);
    h.push.arrive();
    assert.equal((await running).status, 'ARRIVED', name);
    assert.equal(h.posts.length, 1, `${name}: a received response is never resent`);
    assert.equal(h.posts[0].resend, null);
    assert.equal(h.storage.getItem(hubReturnPendingKey(CHAR)), null, `${name}: id cleared only after arrival`);
    assert.equal(h.holding, false);
    assert.deepEqual(h.strays, []);
  }
  // An unreadable (non-JSON) gateway body is lost acceptance for CommandTracking.post: exactly two resends of the same intent,
  // each marked x-command-resend, then 結果確認中 and the push decides (command-tracking.js post; no Web re-POST after that).
  const garbled = realRequestHarness(() => reply(502, '<html><body>502 Bad Gateway</body></html>', 'text/html'));
  const unread = garbled.run.run(CHAR);
  for (let waited = 0; garbled.overlay.at(-1)?.[1] !== '結果確認中' && waited < 5000; waited += 25)
    await new Promise((r) => setTimeout(r, 25)); // real backoff of the shipped transport (≤ ~1.2 s)
  assert.deepEqual(garbled.overlay.at(-1), ['show', '結果確認中']);
  assert.deepEqual(garbled.posts.map((p) => p.resend), [null, '1', '1']);
  assert.equal(new Set(garbled.posts.map((p) => p.requestId)).size, 1, 'the same request id on every resend');
  assert.equal(garbled.holding, true);
  garbled.push.arrive();
  assert.equal((await unread).status, 'ARRIVED');
  assert.equal(garbled.posts.length, 3);
  // The 202 path over the same transport: the QUEUED row is admission only; the pushed arrival ends it.
  const ok = realRequestHarness(null);
  const running = ok.run.run(CHAR);
  await turns(16);
  assert.equal(await settledState(running), false);
  ok.push.arrive();
  assert.equal((await running).status, 'ARRIVED');
});

test('H1: a refused admission over the real serviceRequest unlocks and clears the id; an unmarked 4xx stays unknown', async () => {
  for (const [status, code] of [[409, 'WORLD_MAP_BUSY'], [409, 'farm_relocation_in_progress'], [422, 'invalid_request_id']]) {
    const h = realRequestHarness(() => reply(status, {error: code, code, admission: 'refused'}));
    const result = await h.run.run(CHAR);
    assert.deepEqual(result, {status: 'FAILED', reason: code});
    assert.equal(h.posts.length, 1, `${code}: no replay after a definitive refusal`);
    assert.equal(h.holding, false, `${code}: lock released`);
    assert.equal(h.storage.getItem(hubReturnPendingKey(CHAR)), null, `${code}: pending id cleared`);
  }
  // A 4xx without the admission mark (proxy text, rate limit, even a named code) proves nothing: the join decides.
  for (const failure of [() => reply(403, {error: 'Forbidden'}), () => reply(429, {error: 'RATE_LIMITED'}),
    () => reply(409, {error: 'WORLD_MAP_BUSY'})]) {
    const h = realRequestHarness(failure);
    const running = h.run.run(CHAR);
    await turns(16);
    assert.equal(h.holding, true);
    h.push.arrive();
    assert.equal((await running).status, 'ARRIVED');
    assert.equal(h.posts.length, 1);
  }
});

test('H1: a reload or a new press resumes the stored request id; a definitive refusal clears it', async () => {
  const storage = memory();
  // Page A: the POST never answers (tab closed / reloaded mid-request).
  let hang;
  const pageA = hubReturnHarness({storage, autoArrive: false, postReplies: [() => new Promise((r) => { hang = r; })]});
  const pageARun = pageA.run.run(CHAR);
  await turns();
  const stored = JSON.parse(storage.getItem(hubReturnPendingKey(CHAR)));
  assert.match(stored.requestId, UUID, 'id stored before the POST');
  pageA.run.detach(); // pagehide: the view ends; the Native command is untouched
  assert.equal((await pageARun).status, 'CANCELLED');
  assert.equal(storage.getItem(hubReturnPendingKey(CHAR)), JSON.stringify(stored), 'leaving the page keeps the id');
  // Page B (after reload): only the player's press resumes it, with the same id and no new controller read.
  const pageB = hubReturnHarness({storage});
  assert.equal(pageB.run.pending(CHAR).requestId, stored.requestId, 'reload sees the pending id');
  assert.equal(pageB.posts.length, 0, 'a reload never resubmits by itself');
  assert.equal((await pageB.run.run(CHAR)).status, 'ARRIVED');
  assert.equal(pageB.posts[0].requestId, stored.requestId, 'the resumed press sends the same id');
  assert.deepEqual(pageB.reads, [], 'a resumed intent needs no controller read');
  assert.ok(pageB.posts.every((p) => p.held));
  assert.equal(storage.getItem(hubReturnPendingKey(CHAR)), null);
  hang?.({});
  // A definitive refusal ends the request: the id is dropped and the next press gets a new one.
  const refusedStorage = memory();
  const refusal = Object.assign(new Error('farm_relocation_in_progress'), {status: 409, payload: {admission: 'refused'}});
  const r = hubReturnHarness({storage: refusedStorage, postReplies: [() => { throw refusal; }]});
  assert.equal((await r.run.run(CHAR)).reason, 'farm_relocation_in_progress');
  assert.equal(r.holding, false);
  assert.equal(refusedStorage.getItem(hubReturnPendingKey(CHAR)), null);
  await r.run.run(CHAR);
  assert.notEqual(r.posts[1].requestId, r.posts[0].requestId);
});

test('H2: the return claims the shared lock before its first await', async () => {
  const lock = createTeleportLock({root: worldTreeDom()});
  let answer;
  const h = hubReturnHarness({lock, request: (inner) => (path, init) => (path.endsWith('/controller')
    ? new Promise((r) => { answer = () => r(inner(path, init)); }) : inner(path, init))});
  const running = h.run.run(CHAR);
  assert.equal(lock.held, true, 'claimed synchronously, before the controller GET resolves');
  assert.equal(lock.claim('service-entry'), null, 'a merchant press during the GET cannot claim');
  answer();
  assert.equal((await running).status, 'ARRIVED');
  assert.equal(lock.held, false);
  // Another entry already holds the lock: no GET, no POST.
  const merchant = lock.claim('service-entry');
  const blocked = hubReturnHarness({lock});
  assert.equal((await blocked.run.run(CHAR)).status, 'BUSY');
  assert.deepEqual([blocked.reads.length, blocked.posts.length], [0, 0]);
  lock.release(merchant);
  // Ownership lost during the GET: the view ends (CANCELLED) before any POST.
  let owned = true;
  const lossy = {claim: () => ({}), owns: () => owned, release() {}};
  const lost = hubReturnHarness({lock: lossy, request: (inner) => (path, init) => { if (path.endsWith('/controller')) owned = false; return inner(path, init); }});
  assert.equal((await lost.run.run(CHAR)).status, 'CANCELLED');
  assert.equal(lost.posts.length, 0, 'no return sent without the lock');
  // Already on the World Tree: no command and no overlay.
  const home = hubReturnHarness({controller: HUB_IDLE});
  assert.equal((await home.run.run(CHAR)).status, 'ALREADY_ON_HUB');
  assert.deepEqual([home.posts.length, home.overlay.length], [0, 0]);
});

// ServiceEntrySession harness for the shared lock and supply interruption.
function serviceHarness({supplyPolls = 0, owns = () => true} = {}) {
  const log = []; let rev = 5, supplyLeft = supplyPolls, stopped = false;
  const controller = () => ({charId: CHAR, available: true, controller: 'SERVER_AGENT', revision: rev,
    liveStatus: {fresh: true, resident: true, revision: rev, map: 'prt_fild08',
      supplyPhase: supplyPolls && (!stopped || supplyLeft-- > 0) ? 'SUPPLY' : null}});
  const request = async (path, options = {}) => {
    if (path === '/api/automation') { log.push(`STOP:${JSON.parse(options.body).action}`); stopped = true; rev = 6; return {}; }
    if (path.endsWith('/ownership')) return {ownership: {charId: CHAR, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
      agentEnabled: true, revision: rev, agentMode: stopped ? 'PERSISTENT_IDLE' : 'AUTO_FARM'}};
    if (path.endsWith('/ownership/commands') && options.method === 'POST') {
      const {commandId, expectedRevision} = JSON.parse(options.body);
      log.push(`ENTER:rev=${expectedRevision}`);
      // B2: admission only (QUEUED row); Native's pushed row ends the entry (here a test refusal), no readback GET.
      setImmediate(() => push.bus.deliver({command: {commandId, charId: CHAR, action: 'service_enter', status: 'REJECTED',
        reasonCode: 'TEST_END'}}));
      return {command: {commandId, charId: CHAR, action: 'service_enter', status: 'QUEUED'}};
    }
    log.push(`UNEXPECTED:${path}`); // neither /controller nor a command readback is read
    throw Error(`UNEXPECTED ${path}`);
  };
  const push = pushBus();
  globalThis.StateDelta = {commands: push.bus}; // ServiceEntrySession joins on the page's command bus (command-wait.mjs commandResults)
  const session = new ServiceEntrySession({request, storage: memory(),
    update: (state, detail) => { if (state === 'ERROR') log.push(`ERROR:${detail}`); }});
  // The page passes its rendered controller (mid-supply) as the hint, and the pushed live phase is the supply phase.
  if (supplyPolls) push.live({map: 'prt_fild08', mode: 'AUTO_FARM', phase: 'SUPPLY_BUY', rev});
  return {log, enter: () => session.enter('MERCHANT', CHAR, async () => 'ended', {owns, controllerHint: controller()})};
}

test('H2: a service entry never submits after losing the shared lock', async () => {
  const h = serviceHarness({owns: () => false});
  await h.enter();
  assert.deepEqual(h.log, ['ERROR:WORLD_TREE_TELEPORT_BUSY']);
  assert.match(serviceEntryMessage('WORLD_TREE_TELEPORT_BUSY'), /世界樹傳送正在進行/);
});

test('G8L-227 F1: supply interruption sends service_enter on the current revision without stop or waiting', async () => {
  const h = serviceHarness({supplyPolls: 2});
  await h.enter();
  assert.deepEqual(h.log, ['ENTER:rev=5', 'ERROR:TEST_END']);
  // Supply readback can remain active: Native receives the interrupting intent immediately.
  const stuck = serviceHarness({supplyPolls: 1e9});
  await stuck.enter();
  assert.deepEqual(stuck.log, ['ENTER:rev=5', 'ERROR:TEST_END']);
  const lost = serviceHarness({supplyPolls: 1e9, owns: () => false});
  await lost.enter();
  assert.deepEqual(lost.log, ['ERROR:WORLD_TREE_TELEPORT_BUSY']);
  // No entry stays disabled during supply.
  for (const file of ['world-tree-return.mjs', 'service-entry.mjs', 'gacha-shell.mjs'])
    assert.doesNotMatch(dash(file), /SUPPLYING|補給中，請稍候/, file);
});

// Fake command table with the real INSERT IGNORE / command_id primary-key semantics, and a fake
// Native that executes a command_id once (QUEUED->ACCEPTED CAS) and charges only after arrival
// (efd82db persistent_agent.cpp:10889 pc_setpos -> 10907 pc_payzeny). Contract model only; the
// Native tests themselves are merge-after (G8L-197 design 4.9, section 5 items 8-9).
function fakeStack({setposOk = true, zeny = 10000} = {}) {
  const rows = new Map(); let inserts = 0;
  const native = {zeny, charges: 0, executed: new Set(), map: 'g8l_hub'};
  const execute = (row) => {
    if (native.executed.has(row.commandId)) return;
    native.executed.add(row.commandId);
    if (!setposOk) { row.status = 'REJECTED'; return; }
    native.map = row.targetMap;
    if (row.cost > 0) { native.zeny -= row.cost; native.charges++; }
    row.status = 'CONFIRMED';
  };
  const queue = async (requestId, targetMap, cost) => {
    const commandId = requestId ?? crypto.randomUUID();
    if (!rows.has(commandId)) { inserts++; rows.set(commandId, {commandId, targetMap, cost, status: 'QUEUED'}); }
    await new Promise((resolve) => setTimeout(resolve, 5)); // stop/settle window where a duplicate can race
    return {reason: 'WORLD_MAP_TELEPORT_QUEUED', targetMap, cost, command: rows.get(commandId)};
  };
  return {rows, native, execute, queue, get inserts() { return inserts; }};
}
const farmCost = (baseLevel) => worldMapTeleportDecision({kind: 'farm', currentMap: 'g8l_hub', targetMap: 'prt_fild08',
  baseLevel, minLevel: 30, zeny: 10000, currentIsTown: true, nowSeconds: 0}).cost;

test('same request id twice -> one command row and the same result, also after a Dashboard restart', async () => {
  const stack = fakeStack(), dedupe = createTeleportRequestDedupe();
  const id = crypto.randomUUID(), key = `1:${CHAR}:${id}`;
  const findDurable = async () => (stack.rows.has(id)
    ? {reason: 'WORLD_MAP_TELEPORT_DUPLICATE', command: stack.rows.get(id)} : null);
  const press = (d = dedupe) => d.run(key, () => stack.queue(id, 'prt_fild08', farmCost(80)), {findDurable});
  const [a, b] = await Promise.all([press(), press()]);
  assert.equal(a, b, 'concurrent duplicate returns the original result object');
  assert.equal(await press(), a, 'later duplicate returns the original result');
  assert.equal(stack.inserts, 1, 'one command row');
  const restarted = await press(createTeleportRequestDedupe());
  assert.equal(restarted.command, a.command, 'after restart the durable row is returned, nothing new queued');
  assert.equal(stack.inserts, 1);
  // A failed press is replayed as the same failure, never re-executed.
  let attempts = 0;
  const failing = () => dedupe.run(`1:${CHAR}:fail`, async () => { attempts++; throw Error('WORLD_MAP_BUSY'); });
  await assert.rejects(failing(), /WORLD_MAP_BUSY/);
  await assert.rejects(failing(), /WORLD_MAP_BUSY/);
  assert.equal(attempts, 1);
  assert.equal(teleportRequestId(undefined), null, 'older callers keep the previous behaviour');
  assert.equal(teleportRequestId(id.toUpperCase()), id);
  assert.throws(() => teleportRequestId('not-a-uuid'), /invalid_request_id/);
});

test('M1: a restart while stop_farm is QUEUED replays onto the same rows (cancellations=1, stopRows=1)', async () => {
  // Model of queueManualRainbowIntentOnce up to the first side effects: persisted cancel marker
  // (with request id and stage), then stop_farm through INSERT IGNORE on command_id.
  const rows = new Map(); let marker = null, cancellations = 0;
  const insert = (commandId, action) => {
    if (!rows.has(commandId)) rows.set(commandId, {commandId, action, status: 'QUEUED'});
    return rows.get(commandId);
  };
  const requestId = crypto.randomUUID(), key = `1:${CHAR}:${requestId}`;
  const press = async () => {
    const {intent, replay} = manualTravelIntent(marker, {charId: CHAR, targetMap: 'g8l_hub', kind: 'town', requestId},
      () => crypto.randomUUID());
    if (!replay) { marker = {cancelled: true, characterId: CHAR, manualIntent: intent}; cancellations++; }
    insert(teleportStepCommandId(requestId, 'stop'), 'stop_farm'); // still AUTO_FARM: the stop is (re)issued
    return intent;
  };
  const findDurable = async () => rows.get(teleportStepCommandId(requestId, 'teleport')) ?? null;
  const first = await createTeleportRequestDedupe().run(key, press, {findDurable});
  assert.equal(marker.manualIntent.requestId, requestId);
  assert.equal(marker.manualIntent.stage, 'STOPPING', 'request id and stage persisted before the first side effect');
  // Crash: stop_farm QUEUED, no teleport row. The restarted Dashboard gets the same request id.
  const second = await createTeleportRequestDedupe().run(key, press, {findDurable});
  assert.equal(second.intentId, first.intentId, 'the replay reuses the persisted intent');
  assert.equal(cancellations, 1);
  assert.equal([...rows.values()].filter((row) => row.action === 'stop_farm').length, 1);
  // Stable, valid command ids per step; another press gets a fresh intent.
  const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.equal(teleportStepCommandId(requestId, 'teleport'), requestId);
  assert.match(teleportStepCommandId(requestId, 'stop'), pattern);
  assert.equal(teleportStepCommandId(requestId, 'stop'), teleportStepCommandId(requestId, 'stop'));
  assert.notEqual(teleportStepCommandId(requestId, 'stop'), teleportStepCommandId(requestId, 'switch-stop'));
  assert.equal(teleportStepCommandId(null, 'stop'), undefined, 'no request id: random id as before');
  assert.equal(manualTravelIntent(marker, {charId: CHAR, targetMap: 'g8l_hub', kind: 'town', requestId: crypto.randomUUID()},
    () => 'new').replay, false);
  assert.equal(manualTravelIntent(marker, {charId: CHAR + 1, targetMap: 'g8l_hub', kind: 'town', requestId},
    () => 'new').replay, false, 'another character never reuses the marker');
});

test('M2 (13:36 / 15:26): only a World Tree departure to a monster map is charged', () => {
  const decide = (currentMap, targetMap, kind, baseLevel = 80, zeny = 10000) => worldMapTeleportDecision({kind,
    currentMap, targetMap, baseLevel, minLevel: kind === 'farm' ? 55 : undefined, zeny,
    currentIsTown: currentMap !== 'prt_fild08', availableAt: 0, nowSeconds: 0});
  assert.equal(decide('g8l_hub', 'mjolnir_07', 'farm').cost, 550, 'hub -> monster map is charged');
  assert.equal(decide('g8l_hub', 'mjolnir_07', 'farm', 66).cost, 0, '<=Lv66 stays free');
  assert.equal(decide('prt_fild08', 'mjolnir_07', 'farm').cost, 0, 'field -> field is free');
  assert.equal(decide('prontera', 'mjolnir_07', 'farm').cost, 0, 'town -> field is free');
  assert.equal(decide('prt_fild08', 'mjolnir_07', 'farm', 80, 0).allowed, true, 'no Zeny needed off the hub');
  assert.equal(decide('g8l_hub', 'mjolnir_07', 'farm', 80, 549).reason, 'INSUFFICIENT_ZENY');
  for (const from of ['prt_fild08', 'mjolnir_07', 'prontera'])
    assert.equal(decide(from, 'g8l_hub', 'town', 99, 0).cost, 0, `${from} -> g8l_hub is free`);
  // Display fallback (no decision cost, e.g. LEVEL_TOO_LOW) follows the same rule.
  assert.equal(worldMapTeleportCost({kind: 'farm', currentMap: 'g8l_hub', baseLevel: 80, minLevel: 90}), 900);
  assert.equal(worldMapTeleportCost({kind: 'farm', currentMap: 'prt_fild08', baseLevel: 80, minLevel: 90}), 0);
  assert.equal(worldMapTeleportCost({kind: 'town', currentMap: 'g8l_hub', baseLevel: 99, minLevel: 90}), 0);
});

test('free return: any World Tree return to g8l_hub costs 0 and the Web shows no fee', () => {
  for (const baseLevel of [1, 66, 67, 99]) {
    for (const currentIsTown of [false, true]) {
      const decision = worldMapTeleportDecision({kind: 'town', currentMap: 'prt_fild08', targetMap: 'g8l_hub',
        baseLevel, minLevel: undefined, zeny: 0, currentIsTown, availableAt: 0, nowSeconds: 0});
      assert.equal(decision.cost, 0, `Lv${baseLevel} return is free`);
      assert.equal(decision.allowed, true, `Lv${baseLevel} with 0 zeny can still return`);
    }
  }
  assert.doesNotMatch(dash('world-tree-return.mjs'), /費用|Zeny|cost/i, '「回世界樹」 shows no fee');
  assert.match(dash('app.js'), /\$\('#worldMapConfirmCost'\)\.textContent = '傳送費用：免費';/, 'town confirm says free');
  assert.match(read('../ops/ro-stack/dashboard.mjs'),
    /cost: decision\.cost \?\? worldMapTeleportCost\(\{ kind: row\.kind, currentMap, baseLevel, minLevel: row\.minLevel \}\)/);
});

test('paid departure: hub -> monster map charges exactly once on success, 0 on failure, 0 for a duplicate id', async () => {
  assert.equal(farmCost(66), 0, '<=Lv66 free');
  assert.equal(farmCost(67), 300, '>=Lv67 lowest mob level x10');
  for (const setposOk of [true, false]) {
    const stack = fakeStack({setposOk}), dedupe = createTeleportRequestDedupe(), id = crypto.randomUUID();
    const press = () => dedupe.run(`1:${CHAR}:${id}`, () => stack.queue(id, 'prt_fild08', farmCost(80)));
    const results = await Promise.all([press(), press(), press()]);
    for (const result of results) stack.execute(result.command);
    stack.execute(stack.rows.get(id)); // a redelivered command_id is a no-op as well
    assert.equal(stack.inserts, 1);
    assert.equal(stack.native.charges, setposOk ? 1 : 0);
    assert.equal(stack.native.zeny, setposOk ? 10000 - 300 : 10000);
    assert.equal(stack.native.map, setposOk ? 'prt_fild08' : 'g8l_hub');
  }
});

test('every teleport launcher sends a request id and the server threads it into every step', () => {
  const app = dash('app.js'), dashboard = read('../ops/ro-stack/dashboard.mjs'), back = dash('world-tree-return.mjs');
  // B2: each World Map press mints one command id, sent as both requestId and commandId (app.js 6963/8704: farm via
  // /api/grind-target, town via /api/world-map-teleport).
  assert.equal((app.match(/body: JSON\.stringify\(\{mapId, requestId: commandId, commandId\}\)/g) ?? []).length, 2,
    'World Map town and farm submits');
  assert.equal((app.match(/const commandId = crypto\.randomUUID\(\), charId = Number\(lastState\?\.character\?\.charId\), scope = appCommandScope\(charId\);/g) ?? []).length, 2,
    'a fresh id per press');
  assert.match(back, /intent = \{charId, requestId:newId\(\)\};\s*(?:if \(preservePendingTeleport\) intent\.preservePendingTeleport = true;\s*)?storage\.setItem\(hubReturnPendingKey\(charId\), JSON\.stringify\(intent\)\);/);
  assert.match(back, /body:JSON\.stringify\(\{mapId:HUB_MAP, requestId, commandId:requestId,/);
  // The player routes are one Native admission each (G8L-211 W-HUNT-a): the body's command id is the row id; Native stops and
  // teleports in one command. The Web stop -> teleport sequence below now serves only the admin rescue path (selectMap).
  assert.match(dashboard, /url\.pathname === '\/api\/grind-target'[^]*?commandAdmission\.admitCommandRow\(commandRow\('hunt\.target'\), account, body\)/);
  assert.match(dashboard, /url\.pathname === '\/api\/world-map-teleport'[^]*?commandAdmission\.admitCommandRow\(commandRow\('travel\.town'\), account, body\)/);
  assert.match(dashboard, /selectMap: queueManualRainbowIntent,/);
  for (const action of ['prepare_farm_switch', 'world_map_teleport'])
    assert.match(dashboard, new RegExp(`\\{ action: '${action}', expectedRevision: Number\\(controller\\.revision\\), commandId \\}`));
  assert.match(dashboard, /const commandId = teleportStepCommandId\(requestId, 'teleport'\);/);
  // M1: every stop before the teleport uses request-derived ids. (The Web arrival coordinator's later teleport and its
  // `recovering` replay are retired: Native starts on arrival, dashboard.mjs:2854.)
  assert.match(dashboard, /\{ action: 'stop_farm', expectedRevision: current\.revision,\s*commandId: teleportStepCommandId\(requestId, 'stop'\) \}/);
  assert.match(dashboard, /\{ action: 'stop_farm', expectedRevision: Number\(controller\.revision\),\s*commandId: teleportStepCommandId\(requestId, 'switch-stop'\) \}/);
  assert.doesNotMatch(dashboard, /teleportStepCommandId\(pending\.requestId, 'teleport'\)/, 'no coordinator teleport');
  assert.match(dashboard, /if \(!replay\) await writeJsonAtomic\(persistedRelocationPath\(account\.accountId\), \{\s*cancelled: true, characterId: charId, createdAt: Date\.now\(\), manualIntent \}\);/);
  assert.match(dashboard, /writePersistedRelocation\(account, mapId, intentKind, \{ activation, requestId \}\)/);
  // A duplicate must be answered before the cancel step that would stop the first press.
  const wrapper = dashboard.slice(dashboard.indexOf('function queueManualRainbowIntent('),
    dashboard.indexOf('async function queueManualRainbowIntentOnce('));
  assert.match(wrapper, /teleportRequests\.run\(/);
  assert.doesNotMatch(wrapper, /farmOperations\.cancel/);
  assert.match(dashboard, /queuePlayerWorldMapTeleport\(account, fresh, mapId, kind, \{ requestId \}\)/);
});

// ---- M1 over the real Dashboard functions: queueManualRainbowIntent / Once and the real
// farm-operation lifecycle run in a vm; only DB rows, controller reads and persistence are replaced.
// A "restart" is a fresh vm (new dedupe map, new lifecycle) over the same command table and marker.
const dashboardSource = read('../ops/ro-stack/dashboard.mjs');
const rainbowSource = dashboardSource.slice(dashboardSource.indexOf('const teleportRequests = createTeleportRequestDedupe();'),
  dashboardSource.indexOf('async function queuePlayerWorldMapTeleport('));
class FakeHttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
function dashboardWorld() {
  const rows = new Map(); // persistent_agent_command: command_id primary key, INSERT IGNORE
  const world = {rows, marker: null, cancelCalls: 0, teleports: 0, mode: 'AUTO_FARM', phase: 'SUPPLY_BUY', revision: 7,
    nativeStop: null}; // nativeStop(row): Native's decision for a stop row
  const ACCOUNT = {accountId: 1, characterId: CHAR};
  world.boot = ({crashInStopWait = false} = {}) => {
    const lifecycle = createFarmOperationLifecycle();
    const farmOperations = {...lifecycle, cancel: (...args) => { world.cancelCalls++; return lifecycle.cancel(...args); }};
    // B2: manualTravelReadRefusal (dashboard.mjs:3245-3257) needs the controller's fresh live map before any stop.
    const status = () => ({available: true, controller: 'SERVER_AGENT', agentMode: world.mode, revision: world.revision,
      liveStatus: {fresh: true, resident: true, map: 'prt_fild08', revision: world.revision}});
    const api = runInNewContext(`${rainbowSource}\n({queueManualRainbowIntent})`, {
      createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId,
      // Real handler-wait guard (no HTTP scope here, so legal): the extracted Dashboard source calls it at wait entries.
      assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
      // B2: module-level inputs of the current admin-rescue chain (dashboard.mjs:2151, 3245-3265); the live view is the real one.
      stoppableAgentModes, join, nativeSupplyPolicyCommandEnabled: false,
      liveStatusViewOf: (_charId, row) => createLiveStatusView(row, {maxAgeMs: 15000}),
      playerWorldMapAvailability: async () => ({towns: [{map: 'g8l_hub', buttonState: 'AVAILABLE'}], maps: []}),
      awaitLiveRevision: async () => {}, // the stop's live push already carries its revision in this world
      HttpError: FakeHttpError, farmOperations, pendingRelocations: new Map(), deferredFarmResume: new Map(), relocationRequests: new Set(),
      randomUUID: () => crypto.randomUUID(), LIVE_STATUS_MAX_AGE_MS: 15000, SERVER_AGENT_OWNER: 'SERVER_AGENT',
      playerWorldMapProjection: {farmRows: new Map(), townRows: new Map([['g8l_hub', {kind: 'town', townTeleportAvailable: true}]])},
      persistedRelocationPath: () => 'relocation.json', writeJsonAtomic: async (_, value) => { world.marker = value; },
      readPersistedRelocation: async () => world.marker,
      clearPersistedRelocation: async () => { world.marker = null; },
      readCharacterControllerStatus: async () => status(),
      readPersistentAgentLiveStatusRow: async () => ({resident: true, ageMs: 0, revision: world.revision, hp: 100,
        runtimePhase: world.phase}),
      readAgentStateRow: async () => null, sleep: async () => {},
      getOwnershipCommand: async (_, charId, commandId) => {
        if (!rows.has(commandId)) throw new FakeHttpError(404, 'command_not_found');
        return {...rows.get(commandId)};
      },
      queueOwnershipCommand: async (_, charId, {action, commandId}) => {
        if (!rows.has(commandId)) rows.set(commandId, {commandId, action, status: 'QUEUED', reasonCode: null, resultingRevision: null});
        return {...rows.get(commandId)};
      },
      waitForResetCommand: async (_, charId, commandId) => {
        if (crashInStopWait) throw Error('DASHBOARD_PROCESS_EXIT'); // the process dies while the stop is QUEUED
        const row = rows.get(commandId);
        if (row.status === 'QUEUED') world.nativeStop(row);
        return {...row};
      },
      queuePlayerWorldMapTeleport: async (_, current, mapId, kind, {requestId}) => {
        world.teleports++;
        rows.set(requestId, {commandId: requestId, action: 'world_map_teleport', status: 'QUEUED'});
        return {reason: 'WORLD_MAP_TELEPORT_QUEUED', targetMap: mapId, command: {...rows.get(requestId)}};
      },
    });
    return (requestId) => api.queueManualRainbowIntent(ACCOUNT, 'g8l_hub', 'town', requestId);
  };
  world.stopRows = () => [...rows.values()].filter((row) => row.action === 'stop_farm').length;
  return world;
}

test('M1 (real Dashboard functions): a refused first stop is replayed as the same 409 after a restart', async () => {
  const world = dashboardWorld(), requestId = crypto.randomUUID();
  // B2: Native's stop refusal reaches the caller only for a listed code (manualStopRefusalCode, dashboard.mjs:3182-3185).
  world.nativeStop = (row) => Object.assign(row, {status: 'REJECTED', reasonCode: 'invalid_transition'});
  const first = world.boot();
  await assert.rejects(first(requestId), (error) => error.statusCode === 409 && error.message === 'invalid_transition');
  await assert.rejects(first(requestId), /invalid_transition/, 'same process: the original failure');
  assert.equal(world.cancelCalls, 1);
  // Restart; the character has since become idle. The same id must not teleport now.
  Object.assign(world, {mode: 'PERSISTENT_IDLE', phase: 'IDLE'});
  const restarted = world.boot();
  await assert.rejects(restarted(requestId), (error) => error.statusCode === 409 && error.message === 'invalid_transition');
  assert.equal(world.teleports, 0, 'no teleport queued');
  assert.equal(world.cancelCalls, 1, 'no second cancel');
  assert.equal(world.stopRows(), 1);
  // An unlisted Native stop code (here SUPPLY_IN_PROGRESS) becomes the one plain stop-unconfirmed code, never a teleport.
  const other = dashboardWorld(), otherId = crypto.randomUUID();
  other.nativeStop = (row) => Object.assign(row, {status: 'REJECTED', reasonCode: 'SUPPLY_IN_PROGRESS'});
  await assert.rejects(other.boot()(otherId), (error) => error.statusCode === 409 && error.message === 'MANUAL_TRAVEL_STOP_UNCONFIRMED');
  assert.equal(other.teleports, 0);
});

test('M1 (real Dashboard functions): a restart while the first stop is QUEUED settles on it, cancelCalls=1', async () => {
  const world = dashboardWorld(), requestId = crypto.randomUUID();
  await assert.rejects(world.boot({crashInStopWait: true})(requestId), /DASHBOARD_PROCESS_EXIT/);
  assert.equal(world.cancelCalls, 1);
  assert.equal(world.stopRows(), 1);
  assert.equal(world.rows.get(teleportStepCommandId(requestId, 'stop')).status, 'QUEUED');
  assert.equal(world.marker.manualIntent.requestId, requestId);
  // Native confirms the queued stop after the restart; the character becomes idle on revision 8.
  world.nativeStop = (row) => { Object.assign(row, {status: 'CONFIRMED', resultingRevision: 8});
    Object.assign(world, {mode: 'PERSISTENT_IDLE', phase: 'IDLE', revision: 8}); };
  const restarted = world.boot();
  const result = await restarted(requestId);
  assert.equal(result.reason, 'WORLD_MAP_TELEPORT_QUEUED');
  assert.equal(result.command.commandId, requestId);
  assert.equal(world.cancelCalls, 1, 'the restarted replay never cancels again');
  assert.equal(world.stopRows(), 1, 'no second stop row');
  assert.equal(world.teleports, 1);
  // A later duplicate (and another restart) returns the durable teleport row.
  assert.equal((await world.boot()(requestId)).reason, 'WORLD_MAP_TELEPORT_DUPLICATE');
  assert.equal(world.teleports, 1);
  assert.equal(world.cancelCalls, 1);
});
