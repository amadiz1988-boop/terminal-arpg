// Isolated Web contracts only. No Production, DB or Native runtime access.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createWebAuthSession as currentAuth} from '../ops/ro-stack/web-auth-session.mjs';
import {createSsePreauthAdmission} from '../ops/ro-stack/dashboard-query-monitor.mjs';
import {StateSseBroker as currentBroker} from '../ops/ro-stack/state-sse.mjs';
import {FakeTransport, full, nativeTestRelay} from './g211-notify-fixtures.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {createHubReturn, hubReturnPendingKey} from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import {ServiceEntrySession as currentServiceSession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit} from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const baseline = process.env.G211_R14E6_BASELINE === '1';
const read = file => baseline ? execFileSync('git', ['show', `5700f8b13:${file}`], {encoding: 'utf8', windowsHide: true})
  : readFileSync(new URL('../' + file, import.meta.url), 'utf8');
async function oldModule(file) {
  const source = read(file).replace(/from '(\.\/[^']+)'/g, (_m, path) => `from '${path === './web-auth-throttle.mjs'
    ? 'data:text/javascript;base64,' + Buffer.from(read('ops/ro-stack/web-auth-throttle.mjs')).toString('base64')
    : new URL(path, new URL('../' + file, import.meta.url)).href}'`);
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}
const createWebAuthSession = baseline ? (await oldModule('ops/ro-stack/web-auth-session.mjs')).createWebAuthSession : currentAuth;
const StateSseBroker = baseline ? (await oldModule('ops/ro-stack/state-sse.mjs')).StateSseBroker : currentBroker;
const ServiceEntrySession = baseline ? (await oldModule('ops/ro-stack/dashboard/service-entry-session.mjs')).ServiceEntrySession : currentServiceSession;
const storage = () => {const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k,v) => m.set(k,v), removeItem: k => m.delete(k)};};
const id = '123e4567-e89b-42d3-a456-426614174000';
const idle = {charId: 7, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, agentMode: 'PERSISTENT_IDLE', revision: 21};
const controller = {...idle, available: true, controller: 'SERVER_AGENT', liveStatus: {fresh: true, resident: true, revision: 21, map: 'g8l_hub'}};
const response = () => ({writes: [], writeHead() {}, write(s) {this.writes.push(s); return true;}, once() {}, end() {this.writableEnded = true;}});
const settle = () => new Promise(resolve => setImmediate(resolve));

test('r14e6 B04: ordinary requests never validate missing/expired sessions; connect validates, logout/revocation closes', async () => {
  let now = 1000, reads = 0, revoked = false, closes = 0;
  const cache = new Map(), req = {token: 'player'};
  const auth = createWebAuthSession({clock: () => now, cookie: r => r.token, tokenHash: t => t, sessionCache: cache,
    sql: async () => {reads++; return revoked ? '' : [1,'user','M',7,'hero',0,0,0,1_000_000,'NULL',0,1,1,'NULL'].join('\t');},
    noteWebActivity() {}, closeSession() {closes++;}});
  assert.equal(await auth.sessionAccount(req), null); assert.equal(reads, 0);
  const account = await auth.connectAccount(req);
  assert.equal(account.characterId, 7); assert.equal(reads, 1);
  now += 61_000;
  for (let i = 0; i < 10; i++) assert.equal(await auth.sessionAccount(req), account);
  assert.equal(reads, 1, 'no 60s cache revalidation');
  assert.equal((await auth.connectAccount(req)).characterId, 7); assert.equal(reads, 2, 'reconnect validates again');
  revoked = true;
  assert.equal(await auth.connectAccount(req), null);
  assert.equal(await auth.sessionAccount(req), null); assert.equal(reads, 3);
  assert.ok(closes > 0);
  revoked = false; await auth.connectAccount(req); auth.invalidate('player');
  assert.equal(await auth.sessionAccount(req), null); assert.equal(reads, 4);
  await auth.connectAccount(req); now = 1_000_001;
  assert.equal(await auth.sessionAccount(req), null); assert.equal(reads, 5, 'expiry denies locally without SQL');
});

test('r14e6 B04: Dashboard validates only entry/connect routes, once per request', async () => {
  const source = read('ops/ro-stack/dashboard.mjs');
  const start = source.indexOf('let accountResolved = false;'), end = source.indexOf('let supportRequestContext', start);
  for (const [path, method, connect] of [['/api/session?view=entry','GET',true], ['/api/state-stream','GET',true],
    ['/api/combat-stream','GET',true], ['/api/state?view=lean','GET',false], ['/api/automation','POST',false]]) {
    const calls = [], expected = {};
    const resolve = vm.runInNewContext(`(async () => {${source.slice(start,end)} return resolveRequestAccount;})()`, {
      url: new URL(path, 'http://fixture'), request: {method}, sessionAccount: async (_request, validate) => {calls.push(validate); return expected;},
      ssePreauthAdmission: createSsePreauthAdmission(),
    });
    const account = await resolve;
    assert.equal(await account(), expected); assert.equal(await account(), expected);
    assert.deepEqual(calls, [connect], path);
  }
});

for (const delayed of [false, true]) test(`r14e6 B88: ${delayed ? 'delayed' : 'synchronous'} Native full and reconnect cause zero state reads`, async () => {
  const transport = delayed ? new FakeTransport() : null;
  const relay = delayed ? new PaNotifyRelay({transport}) : nativeTestRelay();
  transport?.up(true);
  let reads = 0;
  const broker = new StateSseBroker({relay, loadState: async () => {reads++; return {status: 200, body: {character: {charId: 7}, inventory: [{itemId: 999}]}};}});
  broker.applySettings({delta: true});
  try {
    for (let n = 0; n < 2; n++) {
      const r = response();
      broker.subscribe({response: r, request: {headers: {}}, characterId: 7, accountId: 1, optIn: true, token: 'reconnect', forceFull: true});
      if (delayed) transport.emit(full(n + 1, {inv: {g: 9, d: []}}));
      await settle();
      const frames = r.writes.filter(s => s.includes('event: full\n'));
      assert.ok(frames.length);
      for (const s of frames) assert.equal(JSON.parse(s.split('data: ')[1]).state, undefined);
      assert.equal(reads, 0);
      for (const v of [...broker.viewers]) broker.close(v);
    }
  } finally {for (const v of [...broker.viewers]) broker.close(v); relay.stop();}
});

test('r14e6 B88: reconnect requests one SNAP and applies the Native bag it answers with', async () => {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport}); transport.up(true);
  let reads = 0;
  const broker = new StateSseBroker({relay, loadState: async () => {reads++; throw Error('forbidden connect read');}});
  broker.applySettings({delta: true});
  try {
    const first = response();
    broker.subscribe({response: first, accountId: 1, characterId: 7, optIn: true, token: 'bag'});
    transport.emit(full(1, {inv: {g: 1, d: [[0,501,1]]}}));
    const next = response(), snapshots = transport.snapshots.length;
    broker.subscribe({response: next, accountId: 1, characterId: 7, optIn: true, token: 'bag', forceFull: true});
    await settle();
    const cached = next.writes.filter(s => s.includes('event: full\n'));
    assert.equal(cached.length, 0); assert.equal(transport.snapshots.length, snapshots + 1);
    transport.emit(full(2, {inv: {g: 2, d: []}})); await settle();
    const frames = next.writes.filter(s => s.includes('event: full\n'));
    assert.equal(frames.length, 1); assert.equal(JSON.parse(frames[0].split('data: ')[1]).f.inv.g, 2);
    assert.equal(reads, 0);
  } finally {for (const v of [...broker.viewers]) broker.close(v); relay.stop();}
});

test('r14e6 B88: explicit action result body cannot feed API inventory into the stream', async () => {
  const source = read('ops/ro-stack/dashboard.mjs');
  const start = source.indexOf('async function loadStateSsePayload('), end = source.indexOf('// Safety net only', start);
  const {EventEmitter} = await import('node:events');
  let calls = 0;
  const load = vm.runInNewContext(source.slice(start, end) + '\nloadStateSsePayload', {EventEmitter, Buffer,
    handleDashboardRequest: async (req, res) => {calls++; assert.match(req.url, /^\/api\/state\?/);
      res.end(JSON.stringify({character: {charId: 7}, inventory: [{itemId: 999}], inventoryGeneration: 1,
        derived: {inventory: [{itemId: 999}], inventoryGeneration: 1, hp: 5}, domainRevisions: {inventory: 1, stats: 2}}));},
  });
  const {body} = await load({query: 'view=lean', request: {headers: {}, socket: {}}});
  assert.equal(calls, 1); assert.equal(body.inventory, undefined); assert.equal(body.inventoryGeneration, undefined);
  assert.equal(body.derived.inventory, undefined); assert.equal(body.domainRevisions.inventory, undefined);
  assert.equal(body.derived.hp, 5);
});

test('r14e6 B88: API inventory cannot unlock the bag; only accepted Native full inventory can', () => {
  const app = read('ops/ro-stack/dashboard/app.js');
  const start = app.indexOf("if (!pushApplyFailed && type === 'full'");
  const end = app.indexOf('setInventoryLoading(false);', start);
  const guard = app.slice(start, end);
  const canUnlock = vm.runInNewContext(`(pushApplyFailed,type,result,data) => {${guard} return true; return false;}`);
  assert.equal(canUnlock(false, 'full', 'full', {state: {inventory: []}}), false);
  assert.equal(canUnlock(false, 'full', 'full', {f: {inv: {d: []}}}), true);
  assert.equal(canUnlock(false, 'delta', 'full', {f: {inv: {d: []}}}), false);
  assert.equal(canUnlock(true, 'full', 'full', {f: {inv: {d: []}}}), false);
  assert.equal(canUnlock(false, 'full', 'dup', {f: {inv: {d: []}}}), false);
});

function automation(deps) {
  const source = read('ops/ro-stack/dashboard.mjs');
  return vm.runInNewContext(source.slice(source.indexOf('async function queueCanaryAutomation('), source.indexOf('\nfunction parseNoviceCommandRow(')) + '\nqueueCanaryAutomation',
    // Real guard API (no HTTP scope here, so legal): the extracted Dashboard source calls it at wait entries.
    {assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, ...deps});
}
for (const pending of [false, true]) test(`r14e6 B89: actual stop producer carries ownership (${pending ? 'pending cancellation' : 'queued stop'})`, async () => {
  const command = {commandId: id, charId: 7, status: 'CONFIRMED', action: 'stop_farm', resultingRevision: 21};
  // W3-HF2: a stop over a pending trip now reaches Native too; like the real lifecycle, the cancel runs its work as the owner.
  let cancelling = false;
  const queue = automation({SERVER_AGENT_OWNER: 'SERVER_AGENT', W1_ACTION: {START_FARM: 'start_farm', STOP_FARM: 'stop_farm'},
    farmOperations: {owns: () => !pending || cancelling,
      cancel: async (_id, run) => { cancelling = true; try { return await run(); } finally { cancelling = false; } }, activation: () => null,
      startSnapshot: () => ({commandId: null, unsettled: false}), settledBefore: () => false},
    // W1 hotfix v2: the Web keeps no in-memory relocation; a pending trip is the durable intent record the stop still reads
    deferredFarmResume: new Map(),
    readPersistedRelocation: async () => pending ? {targetMap: 'pay_fild04'} : null, writeJsonAtomic: async () => {}, persistedRelocationPath: () => 'fixture',
    readCharacterControllerStatus: async () => ({...controller, actions: {stopFarm: true}, actionBlockers: {}}), getOwnershipStatus: async () => idle,
    queueOwnershipCommand: async () => command, buildW1CommandPayload: () => ({}), HttpError: Error});
  const stopped = await queue({accountId: 1, characterId: 7}, {...controller, actions: {stopFarm: true}}, {action: 'stop'});
  assert.equal(stopped.ownership.charId, 7); assert.equal(stopped.ownership.agentMode, 'PERSISTENT_IDLE');
  assert.equal(stopped.ownership.revision, 21);
});

// G8L-211 W2-B (指令結果推送合約 v0.4 §6): readiness joins the receipt with the pushed live fields, then READY reads the service once.
test('r14e6 B89: SERVICE_FAILED recovery consumes stop projection, no follow-up GET of the stop', async () => {
  const previous = globalThis.StateDelta, ctx = {setTimeout, clearTimeout}; loadDashboardCore({files: ['state-delta'], autoRequires: false, context: ctx});
  const bus = ctx.StateDelta.createCommandBus(); globalThis.StateDelta = {commands: bus};
  bus.observe(7, 'full', {map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 21, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true});
  const calls = [], session = new ServiceEntrySession({storage: storage(), newId: () => id, request: async (path, options) => {
    calls.push([path, options?.method ?? 'GET']);
    if (path === '/api/merchant?view=state') return {charId: 7, revision: 21, available: true, consistent: true, map: 'g8l_hub', shops: [{npcName: 'Tool Dealer', targetMap: 'g8l_hub'}]};
    if (!options) return {ownership: {...idle, agentMode: 'SERVICE_FAILED', revision: 20}};
    if (path === '/api/automation') return {ownership: idle, controller};
    assert.equal(JSON.parse(options.body).expectedRevision, 21);
    return {controller, snapshot: {charId: 7, revision: 21, available: true, consistent: true, map: 'g8l_hub', shops: [{npcName: 'Tool Dealer', targetMap: 'g8l_hub'}]},
      command: {commandId: id, charId: 7, action: 'service_enter', status: 'CONFIRMED', resultingRevision: 21,
        receipt: {operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId: id, serviceKind: 'MERCHANT', npcName: 'Tool Dealer', targetMap: 'g8l_hub', originMap: 'g8l_hub', entryMode: 'SAME_MAP', travelMode: 'HUB_DIRECT', ready: true, resultingRevision: 21, x: 19, y: 16}}};
  }});
  try {
    assert.equal(await session.enter('MERCHANT', 7, async () => 'ended'), true);
    assert.deepEqual(calls.map(c => c[1]), ['GET','POST','POST']); assert.equal(calls.some(c => c[0] === '/api/merchant?view=state'), false);
  } finally {globalThis.StateDelta = previous;}
});

for (const outcome of ['confirmed','rejected','timeout','wrong-character','stale-revision'])
  test(`r14e6 B89: queued stop ${outcome} consumes one command push, no GET or resend`, async () => {
    // fix9: the stop is joined under the id it was POSTed with (the server echoes it), before the POST answers.
    const previous = globalThis.StateDelta, calls = [], stopId = id;
    let waits = 0, released = 0;
    const late = outcome === 'timeout' || outcome === 'wrong-character' || outcome === 'stale-revision';
    // W2-B C2: the stop result is joined with the pushed live fields (rev, mode); no controller rides on the row.
    // W2 fix5 (連線鐵律 8): a deadline with no matching result shows 結果確認中 and the same join continues with no timer.
    globalThis.StateDelta = {commands: {deliver() {}, waitJoin: async (commandId, predicate, {timeoutMs, signal} = {}) => {
      waits++; assert.equal(commandId, stopId);
      // fix11 (m8): the wait with no timer ends with the caller's signal, as the real bus does (it never outlives its flow).
      if (timeoutMs === null) return new Promise(resolve => signal?.addEventListener('abort', () => { released++; resolve(null); }, {once: true}));
      const command = {commandId: stopId, charId: outcome === 'wrong-character' ? 8 : 7, action: 'stop_farm',
        status: outcome === 'rejected' ? 'REJECTED' : 'CONFIRMED', resultingRevision: 21};
      const live = {mode: 'PERSISTENT_IDLE', rev: outcome === 'stale-revision' ? 20 : 21};
      return outcome !== 'timeout' && predicate(command, live) ? {command, live} : null;
    }}};
    try {
      const session = new ServiceEntrySession({storage: storage(), newId: () => id, request: async (path, options) => {
        calls.push(options?.method ?? 'GET');
        if (!options) return {ownership: {...idle, agentMode: 'SERVICE_FAILED', revision: 20}};
        if (path === '/api/automation') return {ownership: {...idle, agentMode: 'SERVICE_FAILED', revision: 20},
          command: {commandId: stopId, charId: 7, action: 'stop_farm', status: 'QUEUED'}};
        assert.equal(outcome, 'confirmed'); assert.equal(JSON.parse(options.body).expectedRevision, 21);
        // Stop restoration succeeded; fail service admission deliberately to keep this test at the stop boundary.
        throw Object.assign(Error('SERVICE_TEST_BOUNDARY'), {status: 409});
      }});
      if (late) {
        const entering = session.enter('MERCHANT', 7, async () => 'ended');
        for (let i = 0; i < 8; i += 1) await new Promise(resolve => setImmediate(resolve));
        // fix9: the stop is joined twice in sequence on the same bus id — first before its POST answers (a lost answer
        // must not hide a pushed result), then, once the queued row is in, as the decision join. Each is "one deadline
        // wait, then one wait with no timer" (the fake resolves a deadline at once), and neither reads or resends.
        assert.equal(session.state, 'CHECKING'); assert.equal(waits, 4, 'two joins x (one deadline wait + one wait with no timer)');
        const before = released; // the pre-POST join ended with its POST; the decision join is still waiting for the push
        session.detach(); await entering;
        assert.ok(released > before, 'leaving the view releases the wait with no timer');
      } else {
        assert.equal(await session.enter('MERCHANT', 7, async () => 'ended'), false);
        // One join decides the stop (installed before its POST). Only a confirmed stop goes on to the service POST, which
        // installs its own join before it is sent (the fake's 409 then ends the test at the stop boundary).
        assert.equal(waits, outcome === 'confirmed' ? 2 : 1);
      }
      assert.deepEqual(calls, outcome === 'confirmed' ? ['GET','POST','POST'] : ['GET','POST']);
    } finally {globalThis.StateDelta = previous;}
  });

for (const outcome of ['success','failure','transport-timeout','push-timeout']) test(`r14e6 A67/B43: ${outcome} has one POST and zero follow-up GET/resend`, async () => {
  const previous = globalThis.StateDelta, calls = [], saved = storage();
  const ctx = {setTimeout, clearTimeout}; loadDashboardCore({files: ['state-delta'], autoRequires: false, context: ctx});
  const bus = ctx.StateDelta.createCommandBus(); globalThis.StateDelta = {commands: bus};
  try {
    const control = createHubReturn({storage: saved, newId: () => id, timeoutMs: 5, request: async (path, options) => {
      calls.push([path, options?.method ?? 'GET']);
      if (!options) return {...controller, liveStatus: {...controller.liveStatus, map: 'field'}};
      // fix11: a refusal ends the wait only when the server says so (admission: 'refused'), as its real 409 does.
      if (outcome === 'failure') throw Object.assign(Error('WORLD_MAP_BUSY'), {status: 409, data: {error: 'WORLD_MAP_BUSY', admission: 'refused'}});
      if (outcome === 'transport-timeout') throw Object.assign(Error('request_timeout'), {name: 'AbortError'});
      if (outcome === 'success') {bus.observe(7, 'full', {map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 22}); bus.deliver({command: {commandId: id, charId: 7, status: 'CONFIRMED'}});}
      return {command: {commandId: id, charId: 7, status: 'QUEUED'}};
    }});
    const run = control.run(7);
    if (outcome === 'push-timeout' || outcome === 'transport-timeout') {
      // W2 fix5 (連線鐵律 8): past the deadline nothing fails; the same request keeps waiting for its push (no GET, no resend).
      // fix9: a POST whose answer never came is the same unknown acceptance: the id is kept and the join keeps listening.
      let done = false; void run.then(() => { done = true; });
      await new Promise(resolve => setTimeout(resolve, 15));
      assert.equal(done, false);
      assert.deepEqual(calls.map(c => c[1]), ['GET','POST']);
      assert.ok(saved.getItem(hubReturnPendingKey(7)));
      bus.observe(7, 'full', {map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 22});
      assert.equal((await run).status, 'ARRIVED');
    } else assert.equal((await run).status, outcome === 'success' ? 'ARRIVED' : 'FAILED');
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.deepEqual(calls.map(c => c[1]), ['GET','POST']);
    assert.equal(Boolean(saved.getItem(hubReturnPendingKey(7))), false, 'a pushed arrival closes the pending id');
  } finally {globalThis.StateDelta = previous;}
});
