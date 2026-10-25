// G8L-211: CONFIRMED receipt + pushed live decide entry; an opening-time list cannot undo it.
// Sources: snapshot-race PLAN B1-B8; rAthena storage.cpp:148-151 sends the list after opening;
// agents-connection.md rules 8/11 forbid stale readbacks from replacing a confirmed result.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const mutant = process.env.SVC_RACE_MUTANT;
const mutations = {
  'fresh-readback': ['service-entry-session.mjs', "if (!settled && serviceKind !== 'JOB_CHANGE') {", "if (false && !settled && serviceKind !== 'JOB_CHANGE') {"],
  'list-consistency': ['service-entry-contract.mjs', '!snapshot?.available', '!snapshot?.consistent || !snapshot.available'],
  'entry-map': ['service-entry-contract.mjs', ' || snapshot.map !== r.targetMap) return false;', ') return false;'],
};
if (mutant) {
  const [file, from, to] = mutations[mutant];
  const target = new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url).href;
  registerHooks({load(url, context, next) {
    const loaded = next(url, context);
    if (url !== target) return loaded;
    const source = String(loaded.source);
    if (source.split(from).length !== 2) throw Error(`mutation anchor drift: ${mutant}`);
    return {...loaded, source: source.replace(from, to)};
  }});
}
const {ServiceEntrySession} = await import('../ops/ro-stack/dashboard/service-entry-session.mjs');
const stateDelta = {setTimeout, clearTimeout};
runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), stateDelta);
const commandId = '123e4567-e89b-42d3-a456-426614174000';
const kinds = ['MERCHANT', 'REFINE', 'KAFRA', 'CARD_SYNTHESIS', 'JOB_CHANGE', 'AUCTION'];
const store = () => {
  const entries = new Map();
  return {getItem: k => entries.get(k) ?? null, setItem: (k, v) => entries.set(k, v), removeItem: k => entries.delete(k)};
};
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
const servicePath = path => /^\/api\/(?:merchant\?view=state|refine|kafra|card_synthesis|job_change|auction)$/.test(path);
const npcOf = kind => kind === 'AUCTION' ? 'G8L_HubAuction' : kind === 'JOB_CHANGE' ? 'G8L_HubJobChange' : 'FixtureService';
const controller = {charId: 7, available: true, controller: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true,
  revision: 21, liveStatus: {fresh: true, resident: true, revision: 21, map: 'g8l_hub'}};
const liveHere = {map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 21, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true};
function commandOf(kind, crossMap = false) {
  return {charId: 7, commandId, action: 'service_enter', status: 'CONFIRMED', resultingRevision: 21,
    receipt: {operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId, serviceKind: kind, npcName: npcOf(kind),
      targetMap: 'g8l_hub', originMap: crossMap ? 'prontera' : 'g8l_hub', entryMode: crossMap ? 'CROSS_MAP' : 'SAME_MAP',
      x: 126, y: 76, travelMode: crossMap ? 'TELEPORT' : 'ALREADY_NEAR', ready: true, resultingRevision: 21,
      ...(kind === 'JOB_CHANGE' ? {jobChange: {policyVersion: 'TEST', available: true, currentJob: 6, baseLevel: 40,
        jobLevel: 40, skillPoint: 0, options: [{nextJob: 12, displayNameZh: '刺客'}], missing: [], reason: 'OK'}} : {})}};
}
function snapshotOf(kind) {
  return {charId: 7, revision: 21, consistent: false, available: true, map: 'g8l_hub',
    shops: [{npcName: npcOf(kind), targetMap: 'g8l_hub'}], services: [{npcName: npcOf(kind), targetMap: 'g8l_hub'}],
    service: {npc: npcOf(kind), map: 'g8l_hub'}};
}
function fixture({kind = 'KAFRA', snapshot = snapshotOf(kind), live = liveHere, restoring = false,
  readError = false, crossMap = false, status = 'CONFIRMED', holdResult = false} = {}) {
  const storage = store(), events = [], requests = [];
  const bus = stateDelta.StateDelta.createCommandBus();
  globalThis.StateDelta = {commands: bus};
  const command = {...commandOf(kind, crossMap), status: status === 'UNKNOWN_CLOSED' ? 'CANCELLED' : status,
    ...(status === 'UNKNOWN_CLOSED' ? {reasonCode: 'AGENT_QUARANTINED_RESULT_UNKNOWN'} : {})};
  const intent = {charId: 7, action: 'service_enter', commandId, expectedRevision: 20, serviceKind: kind, presentation: 'LOCAL'};
  if (restoring) storage.setItem('service-entry-ready-7', JSON.stringify(intent));
  const admitted = deferred(), checking = deferred();
  const deliver = row => { bus.observe(7, 'full', live); bus.deliver({command: row ?? command}); };
  const request = async (path, options) => {
    requests.push({path, options});
    if (path.endsWith('/ownership')) return {ownership: {charId: 7, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
      agentEnabled: true, revision: 20, ...(kind === 'JOB_CHANGE' ? {accountId: 3} : {})}};
    if (options?.method === 'POST') {
      if (!holdResult) deliver();
      admitted.resolve();
      return {command: {...command, status: 'QUEUED', receipt: null}};
    }
    if (restoring && path.includes('/commands/')) { deliver(); return {command}; }
    if (servicePath(path)) { if (readError) throw Error('offline'); return snapshot; }
    throw Error(`unexpected read ${path}`);
  };
  const session = new ServiceEntrySession({request, storage, jobStorage: store(), newId: () => commandId,
    update: (state, detail) => { events.push({state, detail}); if (state === 'CHECKING') checking.resolve(); }});
  const enter = (play = async () => 'ended') => session.enter(kind, 7, play, {restore: restoring, controllerHint: controller});
  return {session, enter, events, requests, storage, bus, deliver, admitted, checking,
    reads: () => requests.filter(r => servicePath(r.path)), posts: () => requests.filter(r => r.options?.method === 'POST')};
}

for (const kind of kinds) {
  test(`新進場 ${kind}: CONFIRMED 不被晚到舊快照否決且閘門零 GET`, {timeout: 10000}, async () => {
    const f = fixture({kind, snapshot: {...snapshotOf(kind), map: 'prontera', revision: 20}});
    assert.equal(await f.enter(), true);
    assert.equal(f.session.state, 'READY');
    assert.equal(f.events.some(e => e.state === 'ERROR'), false);
    assert.equal(f.reads().length, 0);
    assert.equal(f.posts().length, 1);
    assert.equal(f.storage.getItem('service-entry-pending-7'), null);
    if (kind === 'JOB_CHANGE') {
      assert.equal(f.storage.getItem('service-entry-ready-7'), null);
      assert.equal(f.events.at(-1).detail.snapshot.options[0].nextJob, 12, 'F090 menu remains in this receipt');
    } else {
      assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId, commandId);
      assert.equal(f.events.at(-1).detail.snapshot, undefined);
    }
  });
}
for (const kind of kinds.filter(k => k !== 'JOB_CHANGE')) {
  test(`重開 ${kind}: 清單晚到不否決已結算入口`, {timeout: 10000}, async () => {
    let films = 0;
    const f = fixture({kind, restoring: true});
    assert.equal(await f.enter(async () => { films++; return 'ended'; }), true);
    assert.equal(f.session.state, 'READY');
    assert.equal(f.reads().length, 1);
    assert.equal(f.posts().length, 0);
    assert.equal(films, 0);
    assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId, commandId);
  });
}
const reopenCases = [
  ['map', {map: 'prontera'}],
  ['revision', {revision: 20}],
  ['character', {charId: 8}],
  ['available', {available: false}],
  ['NPC', {service: {npc: 'OtherNpc', map: 'g8l_hub'}}],
  ['NPC map', {service: {npc: npcOf('KAFRA'), map: 'prontera'}}],
  ['missing list', {service: null}],
  ['missing snapshot', null],
];
for (const [name, fields] of reopenCases) {
  test(`重開 ${name}: 舊資料只留在結果確認中，不清 ready key 或重送`, {timeout: 10000}, async () => {
    const f = fixture({restoring: true, snapshot: fields === null ? null : {...snapshotOf('KAFRA'), ...fields}});
    assert.equal(await f.enter(), false);
    assert.equal(f.session.state, 'CHECKING');
    assert.equal(f.events.some(e => e.state === 'ERROR' || e.state === 'READY'), false);
    assert.equal(f.posts().length, 0);
    assert.equal(f.reads().length, 1);
    assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId, commandId);
  });
}
test('重開 HTTP 失敗: 留在結果確認中並保留 ready key', {timeout: 10000}, async () => {
  const f = fixture({restoring: true, readError: true});
  assert.equal(await f.enter(), false);
  assert.equal(f.session.state, 'CHECKING');
  assert.equal(f.events.some(e => e.state === 'ERROR'), false);
  assert.equal(f.reads().length, 1);
  assert.equal(f.posts().length, 0);
  assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId, commandId);
});
test('推送 live 已離開: 舊快照不得放行', {timeout: 10000}, async () => {
  const f = fixture({live: {...liveHere, map: 'prontera', mode: 'AUTO_FARM', rev: 22}});
  assert.equal(await f.enter(), false);
  assert.equal(f.session.state, 'ERROR');
  assert.equal(f.events.at(-1).detail, 'SERVICE_CHARACTER_UNAVAILABLE');
  assert.equal(f.reads().length, 0);
});
test('影片期間 live 已離開: 開窗前仍以最新推送守門', {timeout: 10000}, async () => {
  const playing = deferred(), film = deferred();
  const f = fixture({crossMap: true});
  const entered = f.enter(() => { playing.resolve(); return film.promise; });
  await playing.promise;
  f.bus.observe(7, 'full', {...liveHere, map: 'prontera', mode: 'AUTO_FARM', rev: 22});
  film.resolve('ended');
  assert.equal(await entered, false);
  assert.equal(f.events.at(-1).detail, 'SERVICE_CHARACTER_UNAVAILABLE');
  assert.equal(f.reads().length, 0);
  assert.equal(f.storage.getItem('service-entry-ready-7'), null);
});
test('同批推送: rejoin READY 後立即離開，不得用 join 保存的舊 live 開窗', {timeout: 10000}, async () => {
  const playing = deferred(), film = deferred(), rejoining = deferred();
  const f = fixture({crossMap: true});
  const waitJoin = f.bus.waitJoin.bind(f.bus);
  f.bus.waitJoin = (...args) => {
    const result = waitJoin(...args); // observe registration, but keep the real command bus and predicate
    if (f.bus.live(7)?.gone) rejoining.resolve();
    return result;
  };
  const entered = f.enter(() => { playing.resolve(); return film.promise; });
  await playing.promise;
  f.bus.observe(7, 'gone');
  film.resolve('ended');
  await rejoining.promise;
  f.bus.observe(7, 'full', liveHere);
  f.bus.observe(7, 'delta', {map: 'prontera', mode: 'AUTO_FARM', rev: 22});
  assert.equal(await entered, false);
  assert.equal(f.events.at(-1).detail, 'SERVICE_CHARACTER_UNAVAILABLE');
  assert.equal(f.reads().length, 0);
  assert.equal(f.storage.getItem('service-entry-ready-7'), null);
});
for (const status of ['REJECTED', 'UNKNOWN_CLOSED']) {
  test(`${status}: 不開窗且不讀服務`, {timeout: 10000}, async () => {
    const f = fixture({status});
    assert.equal(await f.enter(), false);
    assert.equal(f.session.state, 'ERROR');
    assert.equal(f.reads().length, 0);
    assert.equal(f.storage.getItem('service-entry-pending-7'), null);
  });
}
test('UNCERTAIN: 保留原指令，晚到 CONFIRMED 只完成一次不讀服務', {timeout: 10000}, async () => {
  const f = fixture({holdResult: true});
  const entered = f.enter();
  await f.admitted.promise;
  f.deliver({...commandOf('KAFRA'), status: 'ACCEPTED', reasonCode: 'SERVICE_ENTRY_RESULT_UNKNOWN', receipt: null});
  await f.checking.promise;
  assert.equal(f.session.state, 'CHECKING');
  assert.equal(JSON.parse(f.storage.getItem('service-entry-pending-7')).commandId, commandId);
  assert.equal(f.reads().length, 0);
  f.deliver();
  assert.equal(await entered, true);
  assert.equal(f.posts().length, 1);
  assert.equal(f.reads().length, 0);
});

// Rerun unchanged public-behavior assertions under each in-memory mutation.
// Loader errors, crashes and timeouts do not count as a kill (same rule as test-g211-w2b-mutations).
for (const name of Object.keys(mutations)) {
  test(`變異 ${name}: 相同的行為斷言必須紅`, {timeout: 60000}, () => {
    assert.ok(freemem() >= 4 * 2 ** 30, 'available memory must be >=4 GiB');
    const env = {...process.env, SVC_RACE_MUTANT: name};
    delete env.NODE_TEST_CONTEXT; // a new test runner, not a recursive node:test worker
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', '--test-concurrency=1',
      '--test-timeout=15000', '--test-name-pattern=^(新進場|重開)', fileURLToPath(import.meta.url)],
    {cwd: root, env, encoding: 'utf8', timeout: 45000,
      maxBuffer: 2 * 1024 * 1024, windowsHide: true});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.equal(child.signal, null, output);
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|timed out|testTimeoutFailure|ERR_TEST_TIMEOUT/);
    assert.notEqual(child.status, 0, `SURVIVED ${name}\n${output}`);
    assert.match(output, /AssertionError/, output);
    console.log(`KILLED ${name}: unchanged behavior assertions failed (exit ${child.status})`);
  });
}
