import {afterEach, expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {parse} from 'acorn';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';
import { playerPageSource } from '../../scripts/lib/player-page-source.mjs';

const owner = {accountId: 3, charId: 7};
const gate = () => {let resolve!: () => void; const promise = new Promise<void>(done => {resolve = done;}); return {promise, resolve};};
const drain = async () => {for (let i = 0; i < 12; i++) await new Promise<void>(resolve => setImmediate(resolve));};
const cleanup: (() => unknown)[] = [];
afterEach(async () => {for (const stop of cleanup.splice(0).reverse()) await stop();});
const terminal = (commandId: string) => ({commandId, ...owner, action: 'service_enter', status: 'CONFIRMED'});
const idsFor = (count: number) => Array.from({length: count}, (_, i) => `a23e4567-e89b-42d3-a456-${i.toString(16).padStart(12, '0')}`);
type Read = (cid: number, id: string, options: {signal: AbortSignal}) => Promise<object>;

function browser() {
  const shared = browserRecoveryFixture();
  function page(read: Read = async (_cid, id) => terminal(id)) {
    const c = vm.createContext({setTimeout, clearTimeout, AbortController, console, localStorage: shared.storage, navigator: {locks: shared.locks}});
    for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
      vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
    let identity = {...owner}, token = 't';
    c.stateWriter = {token: () => token, isCurrent: () => true, recoveryScope: () => identity};
    const reads: string[] = [], closed = new Map<string, number>();
    const replay = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => identity.charId,
      read: async (cid: number, id: string, options: {signal: AbortSignal}) => {reads.push(id); return read(cid, id, options);}});
    const abort = c.CommandTracking.scope();
    cleanup.push(() => {replay.closed(); abort.abort(); c.CommandTracking.cancelAll();});
    return {c, replay, reads, closed, abort,
      async start() {replay.opened(); replay.full({epoch: 'native-a'}); await drain();},
      journal: () => c.CommandTracking.captureRecovery(identity.charId).journal,
      change(kind: string, cancel = true) {
        // app.resetAppCommandScope / service.taken cancels the old owner before adopting a writer/token/identity.
        if (cancel) c.CommandTracking.cancelAll();
        if (kind === 'account') identity = {...identity, accountId: 4};
        if (kind === 'character') identity = {...identity, charId: 8};
        if (kind === 'token') token = 'next';
        if (kind === 'writer') c.stateWriter = {...c.stateWriter};
        if (kind === 'cancelAll') c.CommandTracking.cancelAll();
      },
      watch(id: string) {void c.StateDelta.commands.wait(id, {charId: 7, timeoutMs: null, signal: abort.signal,
        onUpdate: (row: {status: string}) => {if (row.status === 'CONFIRMED') closed.set(id, (closed.get(id) ?? 0) + 1);}});},
    };
  }
  return {page, shared};
}
type Page = ReturnType<ReturnType<typeof browser>['page']>;

async function promised(count: number, status = 'QUEUED', read?: Read) {
  const h = browser(), a = h.page(read), b = h.page(); await a.start(); await b.start();
  const ids = idsFor(count), entered = gate(), response = gate(); let started = 0;
  const posts = ids.map(id => {
    a.watch(id);
    const post = a.c.CommandTracking.post(async () => {
      if (++started === ids.length) entered.resolve();
      await response.promise;
      const command = status === 'CONFIRMED' ? terminal(id) : {commandId: id, charId: 7, status};
      // The real caller delivers the HTTP row to the same bus used by pushes (as in the C8 paths fixture).
      if (status === 'CONFIRMED') a.c.StateDelta.commands.deliver({command});
      return {data: {command}};
    }, {commandId: id, charId: 7, signal: a.abort.signal}).catch((error: unknown) => error);
    cleanup.push(() => post); return post;
  });
  cleanup.push(response.resolve); // LIFO: release before awaiting POST cleanup.
  await entered.promise; a.replay.lost(); await drain(); expect(a.reads).toEqual([]);
  for (const id of ids) b.c.StateDelta.commands.deliver({command: terminal(id)});
  await drain(); expect(await a.journal().pending(owner)).toEqual([]);
  return {a, ids, release: async () => {response.resolve(); await Promise.all(posts); await drain();}};
}

const triggers: Record<string, (page: Page) => void> = {
  reconnect: p => {p.replay.opened(); p.replay.full({epoch: 'native-a'});},
  disconnect: p => {p.replay.closed(true); p.replay.opened(); p.replay.full({epoch: 'native-a'});},
  epoch: p => {p.replay.full({epoch: 'native-b'});},
};
// BATCH A: two independent VM pages, shared real Web Locks/journal, and gates on the actual POST chains.
// An obligation belongs to the owner, not to the next snapshot or its eight observer choices.
for (const count of [1, 8, 9]) for (const status of ['QUEUED', 'CONFIRMED'])
  for (const [event, trigger] of Object.entries(triggers)) for (const overlap of ['none', 'before', 'after'])
    it(`C8 handoff/${event}/${overlap}/${status}/${count}: every promised ID closes once`, async () => {
      const {a, ids, release} = await promised(count, status);
      const overlapEvents = () => {a.replay.lost(); a.replay.full({epoch: 'native-a', cr: 1});};
      if (overlap === 'before') overlapEvents();
      trigger(a);
      if (overlap === 'after') {a.replay.lost(); a.replay.full({epoch: event === 'epoch' ? 'native-b' : 'native-a', cr: 1});}
      await drain(); expect(a.reads).toEqual([]); // Neither pre-202 nor a live POST may be GET-read.
      await release();
      console.log(`C8_HANDOFF ${event}/${overlap} ${status} count=${count} reads=${a.reads.length} closed=${a.closed.size}`);
      expect([...a.reads].sort()).toEqual(status === 'QUEUED' ? ids : []);
      for (const id of ids) expect(a.closed.get(id)).toBe(1);
    }, 15000);

for (const exit of ['closed', 'account', 'character', 'writer', 'token', 'cancelAll'])
  it(`C8 handoff/${exit}: a permanent exit or different owner cannot adopt or deliver the old jobs`, async () => {
    const {a, ids, release} = await promised(9);
    a.replay.closed(true);
    if (exit === 'closed') a.replay.closed(); else a.change(exit);
    // A stale frame without a new open cannot revive a permanently closed page.
    if (exit === 'closed') {a.replay.full({epoch: 'native-a'}); a.replay.full({epoch: 'native-b'}); a.replay.lost();}
    else {a.replay.opened(); a.replay.full({epoch: 'native-a'});}
    await drain(); await release();
    expect(a.reads).toEqual([]);
    for (const id of ids) expect(a.c.StateDelta.commands.latest(id)).toBe(null);
    expect(a.closed.size).toBe(0);
  }, 15000);

it('a permanent close ends the old promise set even if the same page later opens again', async () => {
  const {a, release} = await promised(9);
  a.replay.closed(); a.replay.opened(); a.replay.full({epoch: 'native-a'});
  await drain(); await release();
  // A new event may select eight current observers, but cannot resurrect the prior generation's ninth obligation.
  expect(a.reads).toHaveLength(8); expect(a.closed.size).toBe(8);
}, 15000);

for (const change of ['account', 'character', 'writer', 'token'])
  it(`C8 handoff/${change}: writer identity guards also reject a late continuation without an explicit reset`, async () => {
    const {a, release} = await promised(9);
    a.change(change, false); await release();
    expect(a.reads).toEqual([]); expect(a.closed.size).toBe(0);
  }, 15000);

it('C8 temporary close waits for an accepted full even when the 202 arrives while disconnected', async () => {
  const {a, ids, release} = await promised(9);
  a.replay.closed(true); await release(); a.replay.lost();
  expect(a.reads).toEqual([]);
  a.replay.opened(); a.replay.lost(); await drain(); expect(a.reads).toEqual([]);
  a.replay.full({epoch: 'native-a'}); await drain();
  expect([...a.reads].sort()).toEqual(ids);
  for (const id of ids) expect(a.closed.get(id)).toBe(1);
}, 15000);

it('C8 handoff keeps eight GET slots and ignores responses from the discarded transport', async () => {
  const readsDone = gate(); cleanup.push(readsDone.resolve);
  let active = 0, peak = 0;
  const answers: (() => void)[] = [];
  const {a, ids, release} = await promised(9, 'QUEUED', async (_cid, id, {signal}) => {
    active++; peak = Math.max(peak, active);
    let finish!: () => void;
    const done = new Promise<void>(resolve => {finish = resolve;});
    const stop = () => {active--;}; signal.addEventListener('abort', stop, {once: true});
    answers.push(() => {if (!signal.aborted) {active--; signal.removeEventListener('abort', stop);} finish();});
    await Promise.race([done, readsDone.promise]); return terminal(id);
  });
  await release(); expect(a.reads).toHaveLength(8); expect(peak).toBe(8);
  const old = answers.splice(0);
  a.replay.closed(true); a.replay.opened(); a.replay.full({epoch: 'native-b'}); await drain();
  expect(active).toBe(8); expect(peak).toBe(8);
  old.forEach(answer => answer()); await drain(); expect(a.closed.size).toBe(0);
  answers.splice(0).forEach(answer => answer()); await drain();
  expect(answers).toHaveLength(1); answers.splice(0).forEach(answer => answer()); await drain();
  expect(peak).toBe(8); expect(active).toBe(0);
  for (const id of ids) expect(a.closed.get(id)).toBe(1);
}, 15000);

it('C8 handoff retains eight active reads plus 256 queued jobs without evicting promises when another page frees journal space', async () => {
  const done = gate(); cleanup.push(done.resolve);
  const h = browser(), a = h.page(async (_cid, id) => {await done.promise; return terminal(id);}), b = h.page();
  await a.start(); await b.start();
  const ids = idsFor(265), warnings: unknown[][] = [];
  a.c.console = {...console, warn: (...args: unknown[]) => warnings.push(args)};
  for (const id of ids.slice(0, 256)) await a.journal().begin(owner, id);
  a.replay.lost(); await drain(); expect(a.reads).toHaveLength(8);
  for (let i = 0; i < 9; i++) {await b.journal().complete(owner, terminal(ids[i])); await b.journal().begin(owner, ids[256 + i]);}
  a.replay.lost(); await drain();
  expect(warnings).toEqual([['COMMAND_RECOVERY_QUEUE_FULL', {lost: 1}]]);
  done.resolve(); await drain();
  expect([...a.reads].sort()).toEqual(ids.slice(0, 264));
  expect((await a.journal().pending(owner)).map((row: {commandId: string}) => row.commandId)).toEqual([ids[264]]);
  a.replay.lost(); await drain(); expect([...a.reads].sort()).toEqual(ids);
}, 15000);

it('a terminal evicted from the bus cache still stops an active C8 Retry-After read', async () => {
  const h = browser(), a = h.page(), ids = idsFor(66), timers = new Map<number, () => void>(); let reads = 0, timer = 0;
  const replay = a.c.StateDelta.createCommandReplay({bus: a.c.StateDelta.commands, charId: () => 7,
    read: async () => {reads++; throw Object.assign(Error('busy'), {status: 503, retryAfterMs: 1});},
    setTimer: (callback: () => void) => {timers.set(++timer, callback); return timer;}, clearTimer: (id: number) => timers.delete(id)});
  cleanup.push(() => replay.closed());
  await a.journal().begin(owner, ids[0]); replay.opened(); replay.full({epoch: 'native-a'}); await drain();
  expect(reads).toBe(1); expect(timers.size).toBe(1);
  for (const id of ids) a.c.StateDelta.commands.deliver({command: terminal(id)});
  await drain(); expect(a.c.StateDelta.commands.latest(ids[0])).toBe(null);
  for (const callback of timers.values()) callback(); await drain();
  expect(reads).toBe(1); expect(timers.size).toBe(0);
}, 15000);

it('overlapping C8 snapshots cannot revive a queued terminal after bus cache eviction', async () => {
  const done = gate(), held = gate(), captured = gate(); cleanup.push(done.resolve, held.resolve);
  const h = browser(), a = h.page(async (_cid, id) => {await done.promise; return terminal(id);}), ids = idsFor(75);
  await a.start(); for (const id of ids.slice(0, 9)) await a.journal().begin(owner, id);
  a.replay.lost(); await drain(); expect(a.reads).toHaveLength(8);
  const request = h.shared.locks.request.bind(h.shared.locks); let hold = true;
  h.shared.locks.request = (key, options, callback) => request(key, options, (lock: {name: string; mode: string} | null) => {
    const value = callback(lock);
    if (key !== 'g211-command-recovery:3:7' || !hold) return value;
    hold = false; captured.resolve(); return held.promise.then(() => value);
  });
  a.replay.lost(); await captured.promise; a.replay.lost();
  for (const id of ids.slice(8)) a.c.StateDelta.commands.deliver({command: terminal(id)});
  await drain(); expect(a.c.StateDelta.commands.latest(ids[8])).toBe(null);
  held.resolve(); await drain(); done.resolve(); await drain();
  expect(a.reads).toEqual(ids.slice(0, 8));
  expect(await a.journal().pending(owner)).toEqual([]);
}, 15000);

// Execute the real classic caller's function in the same page realm (AST extraction, not source-text assertions).
it('the app stream close hands off C8 on reconnect but its permanent close cancels', async () => {
  const source = playerPageSource();
  const ast = parse(source, {ecmaVersion: 'latest', sourceType: 'script'});
  const functions = ['closeStateStream', 'closeStateStreamTemporarily'].map(name => {
    const fn = ast.body.find(node => node.type === 'FunctionDeclaration' && node.id?.name === name);
    if (!fn) throw Error(`missing app close function ${name}`);
    return source.slice(fn.start, fn.end);
  }).join('\n');
  for (const temporary of [true, false]) {
    const {a, ids, release} = await promised(9);
    let streamClosed = 0;
    a.c.stateStream = {close() {streamClosed++;}};
    a.c.commandReplayClient = Object.assign(() => a.replay, {value: a.replay});
    vm.runInContext(functions, a.c);
    if (temporary) a.c.closeStateStreamTemporarily(); else a.c.closeStateStream();
    expect(streamClosed).toBe(1);
    if (temporary) triggers.reconnect(a);
    await release();
    expect([...a.reads].sort()).toEqual(temporary ? ids : []);
    expect(a.closed.size).toBe(temporary ? 9 : 0);
    if (!temporary) {
      triggers.reconnect(a); await drain();
      // A later entry may select eight observers, but must not inherit the old ninth obligation.
      expect(a.reads).toHaveLength(8);
      expect(a.closed.size).toBe(8);
    }
  }
}, 15000);

it('standalone stream callers preserve nine obligations through a drop/hidden/bfcache, not stop/taken/permanent leave', async () => {
  const shared = browserRecoveryFixture();
  vi.stubGlobal('localStorage', shared.storage); vi.stubGlobal('navigator', {locks: shared.locks});
  vi.stubGlobal('StateDelta', undefined); vi.stubGlobal('CommandTracking', undefined); vi.stubGlobal('stateWriter', undefined);
  cleanup.push(() => vi.unstubAllGlobals());
  // Native module loading keeps this integration on Node's real ESM graph and registerHooks mutation seam.
  const {connectServicePush} = createRequire(import.meta.url)('../../ops/ro-stack/dashboard/service-push.mjs');
  const root = globalThis as typeof globalThis & vm.Context;
  for (const path of ['drop', 'hidden', 'bfcache', 'stop', 'taken', 'leave']) {
    const reads: string[] = [], settled: string[] = [], timers = new Map<object, {fn: () => void; ms: number}>();
    const streams: FakeEventSource[] = [];
    class FakeEventSource {
      listeners = new Map<string, (event: {data: string}) => void>();
      onerror: (() => void) | null = null;
      constructor(_url: string) {streams.push(this);}
      addEventListener(type: string, listener: (event: {data: string}) => void) {this.listeners.set(type, listener);}
      emit(type: string, data: object) {this.listeners.get(type)?.({data: JSON.stringify(data)});}
      close() {}
    }
    const doc = Object.assign(new EventTarget(), {hidden: false}), win = new EventTarget();
    const bus = root.StateDelta.commands = root.StateDelta.createCommandBus();
    const push = connectServicePush({characterId: 7, accountId: 3, EventSourceImpl: FakeEventSource,
      documentImpl: doc, windowImpl: win, newToken: () => 'service-owner',
      setTimer(fn: () => void, ms: number) {const key = {}; timers.set(key, {fn, ms}); return key;},
      clearTimer(key: object) {timers.delete(key);}, readCommand: async (_cid: number, id: string) => {reads.push(id); return terminal(id);}} as unknown as Parameters<typeof connectServicePush>[0]);
    const stop = root.CommandTracking.scope(); cleanup.push(() => {push.stop(); stop.abort(); root.CommandTracking.cancelAll();});
    const full = () => streams.at(-1)!.emit('full', {cid: 7, epoch: 'native-a', seq: 1, f: {map: 'g8l_hub'}});
    full(); await drain();
    const entered = gate(), response = gate(), ids = idsFor(9); let started = 0;
    const posts = ids.map(id => {
      void bus.wait(id, {charId: 7, timeoutMs: null, signal: stop.signal}).then((row: unknown) => {if (row) settled.push(id);});
      const post = root.CommandTracking.post(async () => {
        if (++started === 9) entered.resolve(); await response.promise;
        return {data: {command: {commandId: id, charId: 7, status: 'QUEUED'}}};
      }, {commandId: id, charId: 7, signal: stop.signal}).catch(() => null);
      cleanup.push(() => post); return post;
    });
    cleanup.push(response.resolve); await entered.promise;
    streams.at(-1)!.emit('command', {cid: 7, lost: 1}); await drain(); expect(reads).toEqual([]);
    const foreign = root.CommandTracking.createRecoveryJournal({storage: shared.storage, locks: shared.locks, viewer: 'other-page'});
    for (const id of ids) await foreign.complete(owner, terminal(id));
    expect(await foreign.pending(owner)).toEqual([]);
    if (path === 'drop') {
      streams.at(-1)!.onerror!();
      const retry = [...timers].find(([, timer]) => timer.ms >= 1000 && timer.ms <= 1500); expect(retry).toBeDefined();
      timers.delete(retry![0]); retry![1].fn();
    }
    if (path === 'hidden') {doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange')); doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange'));}
    if (path === 'bfcache' || path === 'leave') {
      win.dispatchEvent(Object.assign(new Event('pagehide'), {persisted: path === 'bfcache'}));
      if (path === 'bfcache') win.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: true}));
    }
    if (path === 'stop') push.stop();
    if (path === 'taken') streams.at(-1)!.emit('taken', {cid: 7});
    const temporary = ['drop', 'hidden', 'bfcache'].includes(path);
    // PK-W3 (W-C-04): hidden then shown keeps the one stream (the obligations stay on it); a drop and bfcache reopen and re-enter.
    if (path === 'hidden') expect(streams).toHaveLength(1);
    else if (temporary) {expect(streams).toHaveLength(2); full();}
    await drain(); expect(reads).toEqual([]);
    response.resolve(); await Promise.all(posts); await drain();
    expect([...reads].sort()).toEqual(temporary ? ids : []);
    expect([...settled].sort()).toEqual(temporary ? ids : []);
    push.stop(); stop.abort(); root.CommandTracking.cancelAll(); expect(timers.size).toBe(0);
  }
}, 15000);
