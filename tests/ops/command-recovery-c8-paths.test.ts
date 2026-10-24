import {afterEach, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';

// Every path that reaches the C8 decision, in one table (CMD_RESULT_CONTRACT C8: each re-entry reads every pending ID once;
// 連線鐵律 8 and 11: every wait has a closer and the in-flight list is not tied to one viewer). The only path without a read is
// positive proof that no POST of the ID has started; a live local POST defers the read until its 202. Pages are independent
// VM realms sharing one browser storage/Web Locks fixture; post, journal, bus and replay are the real dashboard sources.
const owner = {accountId: 3, charId: 7};
const id = '923e4567-e89b-42d3-a456-426614174000';
const terminal = {commandId: id, ...owner, action: 'service_enter', status: 'CONFIRMED'};
const queued = {data: {command: {commandId: id, charId: 7, status: 'QUEUED'}}};
type Gate = {promise: Promise<void>; resolve: () => void};
const gate = (): Gate => {let resolve!: () => void; const promise = new Promise<void>(done => {resolve = done;}); return {promise, resolve};};
const drain = async () => {for (let i = 0; i < 12; i++) await new Promise<void>(resolve => setImmediate(resolve));};
const cleanup: (() => unknown)[] = [];
afterEach(async () => {for (const stop of cleanup.splice(0).reverse()) await stop();});
type Locks = ReturnType<typeof browserRecoveryFixture>['locks'];

function harness() {
  const shared = browserRecoveryFixture(), events: string[] = [];
  function page(hold?: (key: string, value: unknown) => Promise<void> | void, read: (commandId: string) => object = () => terminal) {
    const locks: Locks = hold ? {request: (...args: Parameters<Locks['request']>) =>
      shared.locks.request(...args).then(async value => {await hold(args[0], value); return value;})} : shared.locks;
    const c = vm.createContext({setTimeout, clearTimeout, AbortController, console, localStorage: shared.storage, navigator: {locks}});
    for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
      vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
    c.stateWriter = {token: () => 't', isCurrent: () => true, recoveryScope: () => owner};
    const abort = new AbortController();
    const replay = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => 7,
      read: async (_cid: number, commandId: string) => {events.push('GET'); return read(commandId);}, abandon: async () => {events.push('ABANDON'); return null;}});
    let settled: unknown = 'waiting';
    cleanup.push(() => {replay.closed(); abort.abort(); c.CommandTracking.cancelAll();});
    return {c, replay, abort,
      start: async () => {replay.opened(); replay.full({epoch: 'native-a'}); await drain();},
      watch: () => {void c.StateDelta.commands.wait(id, {charId: 7, timeoutMs: null, signal: abort.signal}).then((value: unknown) => {settled = value;});},
      settled: () => settled,
      post: (attempt: () => Promise<unknown>, options = {}) => {
        const posted = c.CommandTracking.post(attempt, {commandId: id, charId: 7, signal: abort.signal, ...options});
        const settledPost = posted.catch((error: unknown) => error); cleanup.push(() => settledPost);
        return settledPost;
      },
      journal: () => c.CommandTracking.captureRecovery(7).journal,
    };
  }
  return {events, page};
}
type Page = ReturnType<ReturnType<typeof harness>['page']>;
const triggers = {
  reconnect: (p: Page) => {p.replay.opened(); p.replay.full({epoch: 'native-a'});},
  lost: (p: Page) => {p.replay.lost();},
  epoch: (p: Page) => {p.replay.full({epoch: 'native-b'});},
  cr: (p: Page) => {p.replay.full({epoch: 'native-a', cr: 1});},
};
type Trigger = (p: Page) => void;
// beforeRelease: events right after the C8 event, while the held step (module, journal ack, POST reply) is still pending.
type Row = {path: string; beforeRelease?: string[]; events: string[]; closed: boolean;
  run: (h: ReturnType<typeof harness>, trigger: Trigger, mark: () => void) => Promise<Page>};

const rows: Row[] = [
  {path: 'new ID: observer installed before the lazy module reaches journal.begin', beforeRelease: [], events: ['POST'], closed: false,
    async run(h, trigger, mark) {
      const a = h.page(); await a.start();
      a.watch(); trigger(a); await drain(); mark();
      await a.post(async () => {h.events.push('POST'); return queued;}); await drain();
      return a;
    }},
  {path: 'new ID: this page persisted journal.begin, POST not started yet', beforeRelease: [], events: ['POST'], closed: false,
    async run(h, trigger, mark) {
      const held = gate(), release = gate(); let hold = true;
      const a = h.page(async (key, value) => {if (hold && key.startsWith('g211-command-recovery:') && value === true) {hold = false; held.resolve(); await release.promise;}});
      cleanup.push(release.resolve); await a.start();
      a.watch(); const posted = a.post(async () => {h.events.push('POST'); return queued;});
      await held.promise; trigger(a); await drain(); mark();
      release.resolve(); await posted; await drain();
      return a;
    }},
  {path: 'POST in flight on this page: C8 waits for the 202, then reads once', beforeRelease: ['POST'], events: ['POST', 'GET'], closed: true,
    async run(h, trigger, mark) {
      const a = h.page(), entered = gate(), reply = gate(); cleanup.push(reply.resolve); await a.start();
      a.watch(); const posted = a.post(async () => {h.events.push('POST'); entered.resolve(); await reply.promise; return queued;});
      await entered.promise; trigger(a); await drain(); mark();
      reply.resolve(); await posted; await drain();
      return a;
    }},
  {path: 'foreign lease: another page holds a duplicate attempt of the accepted ID', beforeRelease: ['POST', 'GET'], events: ['POST', 'GET'], closed: true,
    async run(h, trigger, mark) {
      const held = gate(), release = gate(); cleanup.push(release.resolve);
      const a = h.page(), b = h.page(async (key, value) => {if (key.startsWith('g211-command-recovery:') && value === false) {held.resolve(); await release.promise;}});
      await a.start(); await b.start();
      a.watch(); await a.post(async () => {h.events.push('POST'); return queued;});
      const duplicate = b.post(async () => {throw Error('duplicate must not POST');});
      await held.promise; trigger(a); await drain(); mark();
      release.resolve(); expect(await duplicate).toMatchObject({code: 'COMMAND_ALREADY_TRACKED'}); await drain();
      return a;
    }},
  {path: 'same page: a duplicate attempt of the accepted ID holds the local lease', events: ['POST', 'GET'], closed: true,
    async run(h, trigger, mark) {
      const held = gate(), release = gate(); cleanup.push(release.resolve);
      const a = h.page(async (key, value) => {if (key.startsWith('g211-command-recovery:') && value === false) {held.resolve(); await release.promise;}});
      await a.start();
      a.watch(); await a.post(async () => {h.events.push('POST'); return queued;});
      const duplicate = a.post(async () => {throw Error('duplicate must not POST');});
      await held.promise; trigger(a); await drain(); mark();
      release.resolve(); expect(await duplicate).toMatchObject({code: 'COMMAND_ALREADY_TRACKED'}); await drain();
      return a;
    }},
  {path: 'this page: a duplicate attempt of an ID only another page has sent holds the local lease', events: ['POST', 'GET'], closed: true,
    async run(h, trigger, mark) {
      const held = gate(), release = gate(); cleanup.push(release.resolve);
      const a = h.page(), b = h.page(async (key, value) => {if (key.startsWith('g211-command-recovery:') && value === false) {held.resolve(); await release.promise;}});
      await a.start(); await b.start();
      await a.post(async () => {h.events.push('POST'); return queued;});
      b.watch(); const duplicate = b.post(async () => {throw Error('duplicate must not POST');});
      await held.promise; trigger(b); await drain(); mark();
      release.resolve(); expect(await duplicate).toMatchObject({code: 'COMMAND_ALREADY_TRACKED'}); await drain();
      return b;
    }},
  {path: 'restored snapshot: the original page completes and clears the row before this page probes it', events: ['POST', 'GET'], closed: true,
    async run(h, trigger, mark) {
      const snapshot = gate(), release = gate(), entered = gate(), reply = gate(); let hold = false;
      cleanup.push(release.resolve); cleanup.push(reply.resolve);
      const a = h.page(), b = h.page(async (key, value) => {
        if (hold && key.startsWith('g211-command-recovery:') && Array.isArray(value) && value.some(row => row.commandId === id)) {hold = false; snapshot.resolve(); await release.promise;}
      });
      await a.start(); await b.start();
      const posted = a.post(async () => {h.events.push('POST'); entered.resolve(); await reply.promise; return {data: {command: terminal}};});
      await entered.promise; b.watch(); hold = true; trigger(b); await snapshot.promise;
      reply.resolve(); await posted; await drain();
      expect(await a.journal().pending(owner)).toEqual([]);
      release.resolve(); await drain(); mark();
      return b;
    }},
  {path: 'this page got the 202; another page received the terminal push and cleared the shared row', events: ['POST', 'GET'], closed: true,
    async run(h, trigger, mark) {
      const a = h.page(), b = h.page(); await a.start(); await b.start();
      a.watch(); await a.post(async () => {h.events.push('POST'); return queued;});
      b.c.StateDelta.commands.deliver({command: terminal}); await drain();
      expect(await a.journal().pending(owner)).toEqual([]);
      trigger(a); await drain(); mark();
      return a;
    }},
  {path: 'this page lost every reply (acceptance unknown); another page cleared the shared row', events: ['POST', 'POST', 'POST', 'GET'], closed: true,
    async run(h, trigger, mark) {
      const a = h.page(), b = h.page(); await a.start(); await b.start();
      a.watch();
      const unknown = await a.post(async () => {h.events.push('POST'); throw Object.assign(Error('reply lost'), {code: 'NETWORK'});},
        {setTimer: (resolve: () => void) => setImmediate(resolve), clearTimer: () => {}});
      expect(unknown).toMatchObject({acceptanceExhausted: true});
      b.c.StateDelta.commands.deliver({command: terminal}); await drain();
      expect(await a.journal().pending(owner)).toEqual([]);
      trigger(a); await drain(); mark();
      return a;
    }},
  {path: 'this page got the 202, then saw 300 other terminals; another page cleared the shared row', events: ['POST', 'GET'], closed: true,
    async run(h, trigger, mark) {
      const a = h.page(), b = h.page(); await a.start(); await b.start();
      a.watch(); await a.post(async () => {h.events.push('POST'); return queued;});
      // Ordinary traffic: other commands' terminals reach this page's bus (each one cleans its own journal identity).
      for (let index = 0; index < 300; index++)
        a.c.StateDelta.commands.deliver({command: {...terminal, commandId: id.slice(0, -4) + index.toString(16).padStart(4, '0')}});
      b.c.StateDelta.commands.deliver({command: terminal}); await drain();
      expect(await a.journal().pending(owner)).toEqual([]);
      trigger(a); await drain(); mark();
      return a;
    }},
  {path: 'another page\'s hunt journey known here only by push; its terminal was lost and the row is gone', events: ['GET'], closed: true,
    async run(h, trigger, mark) {
      const hunt = {commandId: id, ...owner, action: 'hunt', status: 'ACCEPTED'};
      const b = h.page(undefined, () => ({...hunt, status: 'REJECTED', reasonCode: 'FARM_ARRIVAL_SUPERSEDED'})); await b.start();
      b.c.StateDelta.commands.deliver({command: hunt});
      expect(await b.journal().pending(owner)).toEqual([]);
      trigger(b); await drain(); mark();
      return b;
    }},
  {path: 'page left (C8 generation closed) while this page\'s POST is in flight', beforeRelease: ['POST'], events: ['POST'], closed: false,
    async run(h, trigger, mark) {
      const a = h.page(), entered = gate(), reply = gate(); cleanup.push(reply.resolve); await a.start();
      a.watch(); const posted = a.post(async () => {h.events.push('POST'); entered.resolve(); await reply.promise; return queued;});
      await entered.promise; trigger(a); await drain(); a.replay.closed(); mark();
      reply.resolve(); await posted; await drain();
      return a;
    }},
];

for (const row of rows) for (const [event, trigger] of Object.entries(triggers)) it(`C8 path/${event}: ${row.path}`, async () => {
  const h = harness(); let atRelease: string[] | undefined;
  const p = await row.run(h, trigger, () => {atRelease = [...h.events];});
  console.log(`C8_PATH ${event} | ${row.path} | beforeRelease=${JSON.stringify(atRelease)} events=${JSON.stringify(h.events)}`);
  if (row.beforeRelease) expect(atRelease).toEqual(row.beforeRelease);
  expect(h.events).toEqual(row.events);
  // closed: the wait got its closer (the observer's terminal, or the bus row of a journey known here only by push).
  if (!row.closed) expect(p.settled()).toBe('waiting');
  else if (row.events[0] === 'GET') expect(p.c.StateDelta.commands.latest(id)?.status).toBe('REJECTED');
  else expect(p.settled()).toEqual(terminal);
}, 15000);

// A table row with nine IDs, one more than an event's observer budget: the first C8 defers every durable read to this page's
// live POSTs; another page then gets the terminals and clears the shared rows, so the overlapping event's snapshot is empty and
// its budget picks eight observers. The ninth read was already promised: only its continuation (or lifecycle closure) ends it.
// A 202 then reads each ID once; a reply that is itself the terminal (delivered to this page's bus) closes the read with no GET.
for (const event of ['lost', 'cr'] as const) for (const status of ['QUEUED', 'CONFIRMED'] as const)
  it(`C8 path/${event}: overlapping C8 after nine deferred durable reads; the observer budget leaves one out (${status})`, async () => {
  const h = harness(), ids = Array.from({length: 9}, (_, index) => id.slice(0, -4) + index.toString(16).padStart(4, '0'));
  const answer = (commandId: string) => ({...terminal, commandId}), reads: string[] = [], settled = new Map<string, unknown>();
  const a = h.page(undefined, commandId => {reads.push(commandId); return answer(commandId);}), b = h.page();
  await a.start(); await b.start();
  const started = gate(), reply = gate(); let posts = 0;
  const posted = ids.map(commandId => {
    void a.c.StateDelta.commands.wait(commandId, {charId: 7, timeoutMs: null, signal: a.abort.signal}).then((value: unknown) => {settled.set(commandId, value);});
    const post = a.c.CommandTracking.post(async () => {
      h.events.push('POST'); if (++posts === ids.length) started.resolve();
      await reply.promise;
      if (status === 'QUEUED') return {data: {command: {commandId, charId: 7, status}}};
      a.c.StateDelta.commands.deliver({command: answer(commandId)}); return {data: {command: answer(commandId)}};
    }, {commandId, charId: 7, signal: a.abort.signal}).catch((error: unknown) => error);
    cleanup.push(() => post); return post;
  });
  cleanup.push(reply.resolve);
  await started.promise; triggers.lost(a); await drain();
  expect(reads).toEqual([]); // every read waits for this page's 202
  for (const commandId of ids) b.c.StateDelta.commands.deliver({command: answer(commandId)});
  await drain(); expect(await a.journal().pending(owner)).toEqual([]);
  triggers[event](a); await drain();
  expect(reads).toEqual([]);
  reply.resolve(); await Promise.all(posted); await drain();
  console.log(`C8_PATH ${event} | overlap nine deferred ${status} | reads=${reads.length} unresolved=${JSON.stringify(ids.filter(commandId => !settled.has(commandId)))}`);
  expect([...reads].sort()).toEqual(status === 'QUEUED' ? ids : []); // each ID read exactly once, or not at all
  for (const commandId of ids) expect(settled.get(commandId)).toEqual(answer(commandId));
}, 15000);

// A terminal this page saw is its own 'closed' evidence: other IDs' terminals must not push it out of the per-page record,
// even after they evict the ID's bus row. A stale snapshot that still lists the ID then reads nothing.
for (const [event, trigger] of Object.entries(triggers)) it(`C8 path/${event}: a terminal this page saw keeps its skip after 300 other terminals`, async () => {
  const h = harness(), snapshot = gate(), release = gate(); let hold = false; cleanup.push(release.resolve);
  const a = h.page(async (key, value) => {
    if (hold && key.startsWith('g211-command-recovery:') && Array.isArray(value) && value.some(row => row.commandId === id)) {hold = false; snapshot.resolve(); await release.promise;}
  });
  await a.start(); a.watch();
  await a.post(async () => {h.events.push('POST'); return queued;});
  hold = true; trigger(a); await snapshot.promise;
  a.c.StateDelta.commands.deliver({command: terminal}); await drain(); expect(a.settled()).toEqual(terminal);
  for (let index = 0; index < 300; index++)
    a.c.StateDelta.commands.deliver({command: {...terminal, commandId: id.slice(0, -4) + index.toString(16).padStart(4, '0')}});
  await drain(); expect(a.c.StateDelta.commands.latest(id)).toBe(null);
  expect(await a.journal().pending(owner)).toEqual([]);
  release.resolve(); await drain();
  console.log(`C8_PATH ${event} | own terminal then 300 others | events=${JSON.stringify(h.events)}`);
  expect(h.events).toEqual(['POST']);
}, 15000);

// Re-entering through a new page (reload) is a separate table row: its first full is the C8 event and the earlier viewer's
// durable row has no live lease, so it reads once and only a 404 may use the existing abandon path.
for (const answer of ['terminal', '404']) it(`C8 path/first-full: a reloaded page reads the earlier viewer's durable row once (${answer})`, async () => {
  const h = harness();
  const earlier = h.page(); await earlier.journal().begin(owner, id);
  const reloaded = h.page(undefined, () => {if (answer === '404') throw Object.assign(Error('missing'), {status: 404}); return terminal;});
  await reloaded.start();
  console.log(`C8_PATH first-full | reload ${answer} | events=${JSON.stringify(h.events)}`);
  expect(h.events).toEqual(answer === '404' ? ['GET', 'ABANDON'] : ['GET']);
});

// 連線鐵律 7: the per-page record of sent/closed IDs is bounded; dropping the oldest leaves a lost mark, and only that ID loses
// its "sent here" proof (it falls back to the observer-ahead-of-module rule), while a recent one keeps its read.
it('the per-page sent record keeps 256 IDs, drops the oldest with a lost mark', async () => {
  const h = harness(), p = h.page(), journal = p.journal(), warned: unknown[] = [];
  const warn = p.c.console.warn; p.c.console.warn = (...args: unknown[]) => {warned.push(args);};
  cleanup.push(() => {p.c.console.warn = warn;});
  const ids = Array.from({length: 257}, (_, index) => id.slice(0, -4) + index.toString(16).padStart(4, '0'));
  for (const commandId of ids) await journal.delivery(owner, commandId, (mark: {started: () => void}) => {mark.started();});
  expect(warned).toEqual([['COMMAND_RECOVERY_SENT_DROPPED', {lost: 1}]]);
  expect(await journal.recover(owner, ids[0], {})).toBe(false);
  expect(await journal.recover(owner, ids[1], {})).toBe(null);
  expect(await journal.recover(owner, ids[256], {})).toBe(null);
});

it('the per-page record forgets an outcome this page saw before any ID it sent and still waits on', async () => {
  const h = harness(), p = h.page(), journal = p.journal(), warned: unknown[] = [];
  const warn = p.c.console.warn; p.c.console.warn = (...args: unknown[]) => {warned.push(args);};
  cleanup.push(() => {p.c.console.warn = warn;});
  const ids = Array.from({length: 257}, (_, index) => id.slice(0, -4) + index.toString(16).padStart(4, '0'));
  await journal.delivery(owner, ids[0], (mark: {started: () => void}) => {mark.started();}); // still waiting on its outcome
  for (const commandId of ids.slice(1)) {
    await journal.delivery(owner, commandId, (mark: {started: () => void}) => {mark.started();});
    await journal.complete(owner, {commandId, ...owner, status: 'CONFIRMED'});
  }
  expect(warned).toEqual([]);
  expect(await journal.recover(owner, ids[0], {})).toBe(null);
  expect(await journal.recover(owner, ids[256], {durable: true})).toBe(false);
});
