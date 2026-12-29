import {afterEach, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';
import {pendingRearmScenario} from '../../scripts/lib/pending-rearm-scenario.mjs';
import {loadDashboardCore} from '../../scripts/lib/load-dashboard-core.mjs';
import { playerPageSource } from '../../scripts/lib/player-page-source.mjs';

// J-D3 prerequisite, prompt.txt:7-18 / T1-WEB-EVIDENCE §3: a nonterminal durable read keeps an obligation,
// not a timer. Only the next accepted full/gone or an existing C8 event can read it again, for every action.
const owner = {accountId: 3, charId: 7};
const id = '723e4567-e89b-42d3-a456-426614174000';
const drain = async () => {for (let i = 0; i < 12; i++) await new Promise<void>(resolve => setImmediate(resolve));};
const cleanup: (() => void)[] = [];
afterEach(() => {for (const stop of cleanup.splice(0).reverse()) stop();});
const gate = <T = void>() => {let resolve!: (value: T) => void; const promise = new Promise<T>(done => {resolve = done;}); return {promise, resolve};};
type Command = {commandId: string; charId: number; accountId?: number; action?: string; status: string; payload?: object};
const row = (status = 'CONFIRMED', commandId = id, action = 'world_map_teleport'): Command =>
  ({commandId, ...owner, action, status, payload: {kind: 'town'}});

function browser(read: (cid: number, commandId: string) => Promise<Command | null>, abandon: (() => Promise<Command>) | null = null, retryTimer = false) {
  const shared = browserRecoveryFixture();
  const c = vm.createContext({performance, setTimeout, clearTimeout, AbortController, console,
    localStorage: shared.storage, navigator: {locks: shared.locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  let token = 'owner', current = true, cid = owner.charId;
  c.stateWriter = {token: () => token, isCurrent: () => current, recoveryScope: () => ({...owner, charId: cid})};
  const bus = c.StateDelta.commands, reads: string[] = [], timers: number[] = [];
  const replay = c.StateDelta.createCommandReplay({bus, charId: () => cid, abandon,
    read: async (charId: number, commandId: string) => {reads.push(commandId); return read(charId, commandId);},
    setTimer: (work: () => void, ms: number) => {
      timers.push(ms); if (retryTimer) {queueMicrotask(work); return 0;}
      throw Error('no retry timer for a nonterminal result');
    }});
  const journal = c.CommandTracking.captureRecovery(cid).journal;
  cleanup.push(() => {replay.closed(); c.CommandTracking.cancelAll();});
  return {c, bus, replay, journal, reads, timers,
    change: (kind: string) => {if (kind === 'character') cid = 8; else if (kind === 'owner') current = false; else token = 'next';}};
}

it('J-D3: ACCEPTED GET → same-epoch ordinary full reads once → terminal clears the journal', pendingRearmScenario);

const triggers = {
  ordinary: (h: ReturnType<typeof browser>) => h.replay.full({epoch: 'native-a'}),
  map: (h: ReturnType<typeof browser>) => h.replay.full({epoch: 'native-a', reason: 'map'}),
  respawn: (h: ReturnType<typeof browser>) => h.replay.full({epoch: 'native-a', reason: 'respawn'}),
  opened: (h: ReturnType<typeof browser>) => {h.replay.opened(); h.replay.full({epoch: 'native-a'});},
  lost: (h: ReturnType<typeof browser>) => h.replay.lost(),
  epoch: (h: ReturnType<typeof browser>) => h.replay.full({epoch: 'native-b'}),
  cr: (h: ReturnType<typeof browser>) => h.replay.full({epoch: 'native-a', cr: 1}),
  gone: (h: ReturnType<typeof browser>) => h.replay.gone(),
};
for (const status of ['ACCEPTED', 'QUEUED']) for (const action of ['world_map_teleport', 'service_enter', 'stat_add'])
  for (const [event, trigger] of Object.entries(triggers)) it(`re-arm ${status}/${action}/${event}: one read per event, no timer or post`, async () => {
    const h = browser(async () => row(h.reads.length < 3 ? status : 'REJECTED', id, action));
    await h.journal.begin(owner, id);
    h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
    trigger(h); await drain(); expect(h.reads).toEqual([id, id]);
    expect((await h.journal.pending(owner)).length).toBe(1);
    await drain(); expect(h.reads).toEqual([id, id]);
    trigger(h); await drain(); expect(h.reads).toEqual([id, id, id]);
    expect(await h.journal.pending(owner)).toEqual([]);
    trigger(h); await drain(); expect(h.reads).toEqual([id, id, id]);
    expect(h.timers).toEqual([]);
  });

for (const during of ['initial', 'rearmed']) it(`full during ${during} GET coalesces, without a queued second GET`, async () => {
  const reply = gate<Command>(), h = browser(async () => h.reads.length === 1 && during === 'rearmed' ? row('ACCEPTED') : reply.promise);
  cleanup.push(() => reply.resolve(row()));
  await h.journal.begin(owner, id);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  if (during === 'rearmed') {h.replay.full({epoch: 'native-a'}); await drain();}
  const count = during === 'rearmed' ? 2 : 1;
  for (let i = 0; i < 3; i++) {h.replay.full({epoch: 'native-a'}); h.replay.lost(); h.replay.gone();}
  await drain(); expect(h.reads).toHaveLength(count);
  reply.resolve(row('ACCEPTED')); await drain(); expect(h.reads).toHaveLength(count);
  h.replay.full({epoch: 'native-a'}); await drain(); expect(h.reads).toHaveLength(count + 1);
});

it('each ordinary full resumes at most eight IDs; running reads never exceed eight', async () => {
  const release = gate(), ids = Array.from({length: 9}, (_, i) => id.slice(0, -1) + i);
  let running = 0, peak = 0, hold = false;
  const h = browser(async (_cid, commandId) => {
    peak = Math.max(peak, ++running); if (hold) await release.promise; running--;
    return row(hold ? 'CONFIRMED' : 'ACCEPTED', commandId, 'service_enter');
  });
  cleanup.push(release.resolve);
  for (const commandId of ids) await h.journal.begin(owner, commandId);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  expect([...h.reads].sort()).toEqual(ids); // existing durable drain still covers the bounded journal
  hold = true; h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toHaveLength(17); expect(new Set(h.reads.slice(9)).size).toBe(8); expect(peak).toBe(8);
  release.resolve(); await drain(); expect(h.reads).toHaveLength(17); // pump completion supplies no extra budget
  h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toHaveLength(18); expect(h.reads.filter(value => value === ids[8])).toHaveLength(2);
  expect(await h.journal.pending(owner)).toEqual([]);
  h.replay.full({epoch: 'native-a'}); await drain(); expect(h.reads).toHaveLength(18);
});

for (const change of ['owner', 'character', 'token']) it(`a parked ID is not read after ${change} changes`, async () => {
  const h = browser(async () => row('ACCEPTED'));
  await h.journal.begin(owner, id);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  h.change(change); h.replay.full({epoch: 'native-a'}); h.replay.gone(); await drain();
  expect(h.reads).toEqual([id]); expect((await h.journal.pending(owner)).length).toBe(1);
});

it('a terminal push settles a parked ID before the next full, even without the job watcher', async () => {
  const h = browser(async () => row('QUEUED'));
  h.bus.wait = undefined; // exercise settledHere, not the optional subscription shortcut
  await h.journal.begin(owner, id);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  h.bus.deliver({command: row()}); h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toEqual([id]); expect(await h.journal.pending(owner)).toEqual([]);
});

for (const event of ['cr', 'lost'] as const) it(`${event}: delayed journal snapshot cannot enqueue a second GET for the same event`, async () => {
  const h = browser(async () => row(h.reads.length === 1 ? 'ACCEPTED' : 'CONFIRMED'));
  await h.journal.begin(owner, id);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  const pending = h.journal.pending.bind(h.journal), snapshot = gate(), release = gate();
  cleanup.push(release.resolve);
  h.journal.pending = async (...args: unknown[]) => {const rows = await pending(...args); snapshot.resolve(); await release.promise; return rows;};
  triggers[event](h); await snapshot.promise; await drain();
  expect(h.reads).toEqual([id, id]); expect(h.bus.latest(id)?.status).toBe('CONFIRMED');
  release.resolve(); await drain(); expect(h.reads).toEqual([id, id]);
});

it('ordinary full selection rotates when more than eight durable results remain pending', async () => {
  const ids = Array.from({length: 9}, (_, i) => id.slice(0, -1) + i);
  const h = browser(async (_cid, commandId) => row('ACCEPTED', commandId, 'service_enter'));
  for (const commandId of ids) await h.journal.begin(owner, commandId);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  h.replay.full({epoch: 'native-a'}); await drain();
  h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toHaveLength(25);
  expect(ids.every(commandId => h.reads.filter(value => value === commandId).length >= 2)).toBe(true);
});

for (const failure of [500, 404, 'timeout']) it(`an unknown ${failure} read preserves a previously re-armed obligation until another event`, async () => {
  const h = browser(async () => {
    if (h.reads.length === 2) throw Object.assign(new Error(String(failure)), {status: failure});
    return row(h.reads.length === 1 ? 'ACCEPTED' : 'CONFIRMED');
  });
  await h.journal.begin(owner, id);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toEqual([id, id]); expect((await h.journal.pending(owner)).length).toBe(1);
  await drain(); expect(h.reads).toEqual([id, id]);
  h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toEqual([id, id, id]); expect(await h.journal.pending(owner)).toEqual([]);
  expect(h.timers).toEqual([]);
});

it('a real reconnect retains the existing bounded durable drain beyond eight parked IDs', async () => {
  const ids = Array.from({length: 9}, (_, i) => id.slice(0, -1) + i);
  let terminal = false;
  const h = browser(async (_cid, commandId) => row(terminal ? 'CONFIRMED' : 'ACCEPTED', commandId, 'service_enter'));
  for (const commandId of ids) await h.journal.begin(owner, commandId);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  terminal = true; h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toHaveLength(18); expect(await h.journal.pending(owner)).toEqual([]);
});

it('a parked initial read gains abandon eligibility only on a real reconnect', async () => {
  let abandons = 0;
  const h = browser(async () => {
    if (h.reads.length > 1) throw Object.assign(new Error('missing'), {status: 404});
    return row('ACCEPTED');
  }, async () => {abandons++; return row('REJECTED');});
  await h.journal.begin(owner, id);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  expect(abandons).toBe(0);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  expect(abandons).toBe(1); expect(await h.journal.pending(owner)).toEqual([]);
});

it('the existing single 503 retry does not discharge a previously pending result', async () => {
  const h = browser(async () => {
    if (h.reads.length === 2 || h.reads.length === 3) throw Object.assign(new Error('busy'), {status: 503, retryAfterMs: 1});
    return row(h.reads.length === 1 ? 'ACCEPTED' : 'CONFIRMED');
  }, null, true);
  await h.journal.begin(owner, id);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  h.replay.full({epoch: 'native-a'}); await drain(); expect(h.reads).toHaveLength(3);
  await drain(); expect(h.reads).toHaveLength(3); expect(h.timers).toEqual([1]);
  h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toHaveLength(4); expect(await h.journal.pending(owner)).toEqual([]);
});

it('a lost abandon reply leaves a previously pending result for the next real full', async () => {
  let abandons = 0;
  const h = browser(async () => {
    if (h.reads.length === 2) throw Object.assign(new Error('missing'), {status: 404});
    return row(h.reads.length === 1 ? 'ACCEPTED' : 'CONFIRMED');
  }, async () => {abandons++; throw Error('reply lost');});
  await h.journal.begin(owner, id);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  expect(abandons).toBe(1); expect(h.reads).toHaveLength(2);
  await drain(); expect(h.reads).toHaveLength(2);
  h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toHaveLength(3); expect(await h.journal.pending(owner)).toEqual([]);
});

// prompt.txt:27-31: gone is a real completion event, not a disconnect or a full-state refresh.
function wireStream(h: ReturnType<typeof browser>) {
  const app = playerPageSource();
  const ast = ts.createSourceFile('app.js', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const functions = ast.statements.filter(s => ts.isFunctionDeclaration(s) &&
    ['openStateStream', 'closeStateStream', 'closeStateStreamTemporarily'].includes(s.name!.text));
  const streams: Source[] = [];
  class Source {
    listeners = new Map<string, (event: {data: string}) => void>();
    readyState = 1;
    constructor() {streams.push(this);}
    addEventListener(type: string, listener: (event: {data: string}) => void) {this.listeners.set(type, listener);}
    close() {this.readyState = 2;}
    emit(type: string, data: object) {this.listeners.get(type)!({data: JSON.stringify(data)});}
  }
  const c = h.c;
  loadDashboardCore({files: ['state-delta-view'], autoRequires: false, context: c});
  Object.assign(c, {EventSource: Source, document: {hidden: false}, lastState: {character: {charId: 7}},
    stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamSeenStream: null,
    webViewerId: 'gone-rearm', inventoryLoading: false, pushApplyFailed: false,
    ObservationInterest: {NO_WEB: 'none'}, currentWebInterest: () => 'combat',
    setInventoryLoading() {}, setAfkStatus() {}, traceStatePush() {},
    restartStatePolling: () => {throw Error('gone must not reload state');},
    stateStreamWaiting: c.StateDelta.createFullWait({onWaiting() {}}), stateStreamSession: c.StateDelta.createStreamSession(() => 'gone-rearm'),
    stateStreamResubscribe: {waiting: () => false, reset() {}}, connectionLock: null,
    commandReplayClient: Object.assign(() => h.replay, {value: h.replay})});
  c.stateDeltaClient = c.StateDelta.createDeltaClient({getState: () => c.lastState, apply() {}, fullState() {},
    reconnect: () => {throw Error('gone must not SNAP or reconnect');}});
  vm.runInContext(functions.map(s => s.getText(ast)).join('\n') + '\nopenStateStream();', c);
  return {streams, emit: (type: string, seq: number, r = 'NOT_RESIDENT', cid = 7) => streams.at(-1)!.emit(type,
    {v: 1, t: type, cid, epoch: 'native-a', seq, r, f: type === 'full' ? {phase: 'AUTO_FARM', hp: [10, 10]} : {}})};
}

for (const reason of ['NOT_RESIDENT', 'FORGET']) it(`accepted ${reason} gone reads a parked UUID once on the same live stream`, async () => {
  const h = browser(async () => row(h.reads.length === 1 ? 'ACCEPTED' : 'CONFIRMED'));
  await h.journal.begin(owner, id);
  const s = wireStream(h);
  s.emit('full', 1); await drain(); expect(h.reads).toEqual([id]);
  s.emit('gone', 2, reason); await drain();
  expect(h.reads, 'accepted gone must read the re-armed pending ID exactly once').toEqual([id, id]);
  expect(await h.journal.pending(owner)).toEqual([]);
  s.emit('gone', 2, reason); s.emit('gone', 3, reason); await drain();
  expect(h.reads).toEqual([id, id]); expect(s.streams).toHaveLength(1);
  expect(s.streams[0].readyState).toBe(1); expect(h.timers).toEqual([]);
});

it('gone before the next reconnect full adopts only the already parked durable job without abandon', async () => {
  let abandons = 0;
  const h = browser(async () => row(h.reads.length === 1 ? 'ACCEPTED' : 'CONFIRMED'), async () => {abandons++; return row('REJECTED');});
  await h.journal.begin(owner, id);
  const s = wireStream(h); s.emit('full', 1); await drain();
  vm.runInContext('closeStateStreamTemporarily(); openStateStream();', h.c);
  s.emit('gone', 2, 'FORGET'); await drain();
  expect(h.reads).toEqual([id, id]); expect(await h.journal.pending(owner)).toEqual([]); expect(abandons).toBe(0);
});

it('a duplicate or foreign gone is not another read event while the UUID remains pending', async () => {
  const h = browser(async () => row('ACCEPTED'));
  await h.journal.begin(owner, id);
  const s = wireStream(h); s.emit('full', 1); await drain();
  s.emit('gone', 2); await drain(); expect(h.reads).toEqual([id, id]);
  s.emit('gone', 2); s.emit('gone', 3, 'FORGET', 8); await drain();
  expect(h.reads).toEqual([id, id]); expect(s.streams).toHaveLength(1);
});

it('gone selects only eight already parked IDs, never cold journal rows or an automatic ninth read', async () => {
  const ids = Array.from({length: 9}, (_, i) => id.slice(0, -1) + i);
  let terminal = false;
  const h = browser(async (_cid, commandId) => row(terminal ? 'CONFIRMED' : 'ACCEPTED', commandId));
  for (const commandId of ids) await h.journal.begin(owner, commandId);
  const s = wireStream(h); s.emit('gone', 1); await drain(); expect(h.reads).toEqual([]);
  s.emit('full', 2); await drain(); expect(h.reads).toHaveLength(9);
  terminal = true; s.emit('gone', 3); await drain(); expect(h.reads).toHaveLength(17);
  await drain(); expect(h.reads).toHaveLength(17); expect((await h.journal.pending(owner)).length).toBe(1);
  s.emit('gone', 4, 'FORGET'); await drain(); expect(h.reads).toHaveLength(18); expect(await h.journal.pending(owner)).toEqual([]);
});

it('a routed hunt receipt is still pending after bus normalization, and re-arms like any other action', async () => {
  const h = browser(async () => h.reads.length === 1
    ? {...row('CONFIRMED', id, 'hunt'), reasonCode: 'NEXT_DESTINATION_SET'} : row('REJECTED', id, 'hunt'));
  await h.journal.begin(owner, id);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.bus.latest(id)?.status).toBe('ACCEPTED');
  expect((await h.journal.pending(owner)).length).toBe(1);
  h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toEqual([id, id]); expect(await h.journal.pending(owner)).toEqual([]);
});
