import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
// G8L-211 M4 W4: the relay keeps sequence facts only (epoch, seq, gone, ring); field values live in the consumer projection
// (pa-live-projection.mjs), and a viewer's baseline is always Native's answer to its own SUB or SNAP (rAthena
// clif_inventorylist / LoadEndAck: the map-server keeps no copy for late comers). Real relay, projection and broker.
const fixture = String.raw`
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const [root, scenario] = process.argv.slice(1);
const base = pathToFileURL(root + '/');
const {PaNotifyRelay} = await import(new URL('ops/ro-stack/pa-notify-relay.mjs', base));
const {FakeTransport, FakeHub, full, delta} = await import(new URL('scripts/g211-notify-fixtures.mjs', base));
const projection = () => import(new URL('ops/ro-stack/pa-live-projection.mjs', base));
const slotsOf = f => Array.isArray(f?.inv?.d) ? f.inv.d.map(s => s.i + ':' + s.id + 'x' + s.n).sort() : null;
const CHANNEL_KEYS = new Set(['cid', 'token', 'refs', 'epoch', 'seq', 'awaitingFull', 'gone', 'goneReason', 'ring', 'lastSnapshotAt']);

// One Native wire story: SUB, bag, MAP full, gap, MAP full after the gap, hub loss, epoch change, gone, RELEASED, leave.
// Expected values follow the relay mirror rules this projection replaces (pa-notify-relay.mjs before W4, R:537-604).
function story(transport, relay, tick) {
  const MAP = (seq, f, epoch = 'e1') => ({...full(seq, f, epoch), r: 'MAP'});
  return [
    ['before the first full', () => relay.subscribe(7, 'tok-w4'), null],
    ['SUB full d:[]', () => transport.emit(full(10, {map: 'prontera', x: 1, inv: {gen: 1, n: 0, d: []}})), {epoch: 'e1', seq: 10, slots: [], x: 1}],
    ['bag delta', () => transport.emit(delta(11, {inv: {gen: 1, n: 2, d: [{i: 1, id: 501, n: 3}, {i: 2, id: 601, n: 1}]}})), {epoch: 'e1', seq: 11, slots: ['1:501x3', '2:601x1'], x: 1}],
    ['MAP full in step keeps the slots', () => { tick(); transport.emit(MAP(12, {map: 'pay_dun00', x: 5, inv: {gen: 1, n: 2}})); }, {epoch: 'e1', seq: 12, slots: ['1:501x3', '2:601x1'], x: 5}],
    ['slot delta merges', () => { tick(); transport.emit(delta(13, {hp: [9, 10], inv: {gen: 2, n: 2, d: [{i: 1, id: 501, n: 2}]}})); }, {epoch: 'e1', seq: 13, slots: ['1:501x2', '2:601x1'], x: 5, hp: [9, 10]}],
    ['gap', () => transport.emit(delta(15, {zeny: 1})), null],
    ['MAP full after a gap keeps no slot', () => transport.emit(MAP(16, {inv: {gen: 2, n: 2}})), {epoch: 'e1', seq: 16, slots: null}],
    ['slot delta after it', () => transport.emit(delta(17, {inv: {gen: 2, n: 1, d: [{i: 3, id: 909, n: 1}]}})), {epoch: 'e1', seq: 17, slots: ['3:909x1']}],
    ['hub down', () => transport.up(false), null],
    ['MAP full after hub loss keeps no slot', () => { transport.up(true); transport.emit(MAP(18, {inv: {gen: 2, n: 1}})); }, {epoch: 'e1', seq: 18, slots: null}],
    ['delta of another epoch', () => transport.emit(delta(1, {zeny: 2}, 'e2')), null],
    ['full of the new epoch', () => transport.emit(full(1, {map: 'g8l_hub', rev: 4, inv: {gen: 3, n: 0, d: []}}, 'e2')), {epoch: 'e2', seq: 1, slots: []}],
    ['gone', () => transport.emit({v: 1, t: 'gone', cid: 7, epoch: 'e2', seq: 2, r: 'NOT_RESIDENT'}), null],
    ['RELEASED closing delta', () => transport.emit({...delta(3, {phase: 'IDLE', resident: false}, 'e2'), r: 'RELEASED'}), null],
    ['full after gone', () => transport.emit({...full(4, {map: 'g8l_hub', rev: 5}, 'e2'), r: 'LOAD'}), {epoch: 'e2', seq: 4, slots: null}],
    ['last viewer leaves', () => relay.unsubscribe(7), null],
  ];
}

if (scenario === 'parity') {
  const {createLiveProjection} = await projection();
  let now = 1_700_000_000_000;
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => now});
  const live = createLiveProjection({relay, clock: () => now});
  transport.up(true);
  const times = [];
  for (const [step, act, want] of story(transport, relay, () => { now += 100; times.push(now); })) {
    act();
    const got = live.mirror(7);
    if (want === null) { assert.equal(got, null, 'parity ' + step); continue; }
    assert.ok(got, 'parity ' + step);
    assert.deepEqual([got.epoch, got.seq, slotsOf(got.f)], [want.epoch, want.seq, want.slots], 'parity ' + step);
    if ('x' in want) assert.equal(got.f.x, want.x, 'parity ' + step);
    if ('hp' in want) {
      assert.deepEqual(got.f.hp, want.hp, 'parity ' + step);
      assert.equal(got.changedAt.hp, times[1], 'parity changedAt follows the delta');
      assert.equal(got.changedAt.x, times[0], 'parity changedAt keeps the MAP full time');
      assert.equal(got.updatedAt, times[1], 'parity updatedAt');
    }
  }
  assert.deepEqual(live.released(7), {map: 'g8l_hub', rev: 5}, 'parity released keeps the last trusted position');
  now += 10_000;
  assert.equal(live.released(7), null, 'parity released expires');
} else if (scenario === 'no-values') {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => 1});
  transport.up(true);
  for (const [step, act] of story(transport, relay, () => {})) {
    act();
    const channel = relay.channels.get(7);
    if (channel) assert.deepEqual(Object.keys(channel).filter(key => !CHANNEL_KEYS.has(key)), [], 'relay holds no value after ' + step);
  }
  assert.equal(relay.mirror, undefined, 'relay holds no value: no mirror()');
} else if (scenario === 'late-viewer' || scenario === 'hub-down') {
  const {mergeFields} = await projection();
  const {StateSseBroker} = await import(new URL('ops/ro-stack/state-sse.mjs', base));
  const BAG = {gen: 44, n: 3, d: [{i: 2, id: 601, n: 20}, {i: 5, id: 501, n: 97}, {i: 9, id: 1101, n: 1, eq: 2}]};
  const hub = new FakeHub({f: {phase: 'AUTO_FARM', hp: [10, 10], map: 'pay_dun00', x: 1, y: 2, inv: {gen: 43, n: 0, d: []}}});
  const conn = hub.connect(), relay = new PaNotifyRelay({transport: conn});
  const nativeFulls = [];
  relay.onEvent(event => { if (event.type === 'full') nativeFulls.push(event.epoch + ':' + event.seq); });
  const broker = new StateSseBroker({relay, heartbeatMs: 600_000, changeCheckMs: 600_000, loadState: async () => { throw Error('no API read'); }, log() {}});
  broker.applySettings({delta: true});
  const viewer = (extra = {}) => {
    const r = {frames: [], writeHead() {}, once() {}, end() {}, write(chunk) { this.frames.push(String(chunk)); return true; }};
    broker.subscribe({response: r, accountId: 1, characterId: 7, optIn: true, token: 'tok-w4', ...extra});
    return r;
  };
  const events = r => r.frames.join('').split('\n\n').filter(Boolean).map(block => ({
    type: (/^event: (.*)$/m.exec(block) ?? [])[1], id: (/^id: (.*)$/m.exec(block) ?? [])[1],
    data: /^data: (.*)$/m.test(block) ? JSON.parse(/^data: (.*)$/m.exec(block)[1]) : null}));
  // What the page holds: a full replaces the fields (its d:[] the bag), a delta merges like state-delta.js.
  const bagOf = r => { let f = null; for (const e of events(r)) { if (e.type === 'full') f = {...e.data.f}; else if (e.type === 'delta') f = mergeFields(f, e.data.f); } return slotsOf(f); };
  const a = viewer();
  hub.push(7, {inv: BAG}); // the bag reaches the first viewer as a Native slot delta
  hub.push(7, {hp: [9, 10]});
  const before = hub.received.filter(line => line.startsWith('SNAP')).length;
  if (scenario === 'hub-down') {
    conn.disconnect();
    assert.equal(relay.requestSnapshot(7, {connect: true}), false, 'hub down: SNAP is refused');
  }
  const b = viewer({resume: true, forceFull: true});
  const snaps = hub.received.filter(line => line.startsWith('SNAP')).length - before;
  if (scenario === 'hub-down') {
    assert.equal(events(b).filter(e => e.type === 'full').length, 0, 'hub down: no full until the re-SUB answers');
    conn.reconnect();
  } else assert.equal(snaps, 1, 'late viewer: one SNAP');
  const fulls = events(b).filter(e => e.type === 'full');
  assert.equal(fulls.length, 1, 'late viewer: one full');
  assert.ok(nativeFulls.includes(fulls[0].id), 'late viewer: the full is Native, none put together by the web');
  assert.deepEqual(fulls[0].data.f.inv.d, [], 'late viewer: a fresh Native baseline');
  hub.push(7, {hp: [8, 10]});
  const seqs = events(b).filter(e => e.type === 'full' || e.type === 'delta').map(e => e.data.seq);
  assert.deepEqual(seqs, seqs.map((_, k) => seqs[0] + k), 'late viewer: seq continuous');
  assert.equal([...events(a), ...events(b)].filter(e => e.type === 'resync').length, 0, 'late viewer: no resync');
  assert.deepEqual(bagOf(b), bagOf(a), 'late viewer: both viewers hold the same bag');
  assert.deepEqual(bagOf(b), slotsOf({inv: BAG}), 'late viewer: the bag is complete');
  assert.deepEqual(slotsOf(broker.live.mirror(7).f), slotsOf({inv: BAG}), 'late viewer: the server projection holds it too');
} else if (scenario === 'listener-order') {
  const {StateSseBroker} = await import(new URL('ops/ro-stack/state-sse.mjs', base));
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  const broker = new StateSseBroker({relay, heartbeatMs: 600_000, changeCheckMs: 600_000, loadState: async () => ({}), log() {}});
  const seen = [];
  relay.onEvent(event => { if (event.type === 'delta') seen.push(broker.live.mirror(7)?.f.hp); });
  relay.subscribe(7, 'tok-w4');
  transport.emit(full(10, {hp: [1, 10]}));
  transport.emit(delta(11, {hp: [2, 10]}));
  assert.deepEqual(seen, [[2, 10]], 'listener order: the first outside listener reads the updated projection');
} else throw Error('unknown scenario');
process.exit(0);
`;

async function execute(scenario: string, mutation?: {file: string; from: string; to: string}) {
  const preload = mutation ? `import {registerHooks} from 'node:module';
    const mutation=${JSON.stringify(mutation)};
    registerHooks({load(url,context,next){const result=next(url,context);
      if(!url.endsWith(mutation.file))return result;
      const source=String(result.source);
      if(source.split(mutation.from).length!==2)throw Error('MUTATION_TARGET_NOT_UNIQUE');
      return {...result,source:source.replace(mutation.from,mutation.to)};
    }});` : null;
  return run(process.execPath, ['--max-old-space-size=1024', ...(preload ? ['--import=data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : []),
    '--input-type=module', '-e', fixture, root, scenario], {cwd: root, timeout: 20_000, maxBuffer: 1024 * 1024, windowsHide: true});
}

const SCENARIOS = ['parity', 'no-values', 'late-viewer', 'hub-down', 'listener-order'];
for (const scenario of SCENARIOS)
  it(`relay keeps sequence facts only: ${scenario}`, async () => {
    const result = await execute(scenario);
    expect(result.stderr).toBe('');
  }, 30_000);

const mutations = [
  {name: 'projection drops the in-step slots', file: '/pa-live-projection.mjs', scenario: 'parity',
    from: "if (slots && isObject(event.f.inv) && !('d' in event.f.inv)) f.inv = { ...event.f.inv, d: slots };", to: '',
    assertion: 'parity MAP full in step keeps the slots'},
  {name: 'attach keeps || mirror', file: '/state-sse.mjs', scenario: 'late-viewer',
    from: 'if (viewer.attachingFull) this.hotFull(viewer, viewer.attachingFull, viewer.wantFull);',
    to: 'const mirror = this.live.mirror(viewer.characterId); if (viewer.attachingFull || mirror) this.hotFull(viewer, viewer.attachingFull || mirror, viewer.wantFull);',
    assertion: 'late viewer: one SNAP'},
  {name: 'position ignores awaitingFull', file: '/pa-notify-relay.mjs', scenario: 'parity',
    from: 'if (!channel || channel.awaitingFull || channel.epoch === null) return null;\n    return { epoch: channel.epoch, seq: channel.seq };',
    to: 'if (!channel || channel.epoch === null) return null;\n    return { epoch: channel.epoch, seq: channel.seq };',
    assertion: 'parity hub down'},
  {name: 'relay stores the full fields again', file: '/pa-notify-relay.mjs', scenario: 'no-values',
    from: '      channel.ring = [];\n      // Viewers get the full', to: '      channel.ring = []; channel.f = event.f;\n      // Viewers get the full',
    assertion: 'relay holds no value after SUB full'},
  {name: 'projection registers after the outside listeners', file: '/pa-live-projection.mjs', scenario: 'listener-order',
    from: '  relay?.onEvent(accept);', to: '  queueMicrotask(() => relay?.onEvent(accept));',
    assertion: 'listener order: the first outside listener reads the updated projection'},
];
for (const mutation of mutations) it(`relay-thin mutant killed: ${mutation.name}`, async () => {
  const result = await execute(mutation.scenario, mutation)
    .then(value => ({code: 0, stderr: value.stderr}), (error: {code: number; stderr: unknown}) => ({code: error.code, stderr: String(error.stderr)}));
  expect(result.code, 'mutant fails through public behavior').toBe(1);
  expect(result.stderr).toContain('AssertionError [ERR_ASSERTION]');
  expect(result.stderr).toContain(mutation.assertion);
  expect(result.stderr).not.toMatch(/TypeError|ReferenceError|SyntaxError|MUTATION_TARGET_NOT_UNIQUE/);
}, 30_000);
