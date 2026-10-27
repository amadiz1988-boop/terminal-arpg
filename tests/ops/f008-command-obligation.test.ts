import {expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {waitForFreeMemorySync} from '../../scripts/lib/resource-wait.mjs';
import vm from 'node:vm';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';

const drain = async () => {for (let i = 0; i < 12; i++) await new Promise<void>(resolve => setImmediate(resolve));};
function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {resolve = done;});
  return {promise, resolve};
}

// Connection rules 2/8/11 and C8: a received 202 is not a terminal, a temporary
// stream close is not failure, and an admitted recovery read belongs to its owner.
// Only HTTP, EventSource and browser primitives are fixtures. Neither the consumer,
// its production serviceRequest path, the command bus, journal nor replay is replaced.
it('F008: an accepted-before-disconnect consumer retains its exact C8 obligation and confirms once with values, without world reads', async () => {
  waitForFreeMemorySync(4 * 2 ** 30);
  const shared = browserRecoveryFixture(), owner = {accountId: 3, charId: 7};
  const storage = {...shared.storage, removeItem: (key: string) => {shared.data.delete(key);}};
  const id = 'f0084567-e89b-42d3-a456-426614174000';
  const queued = {...owner, commandId: id, action: 'service_job_change', status: 'QUEUED'};
  const receipt = {operation: 'JOB_CHANGE', status: 'CONFIRMED', commandId: id, ...owner,
    npcName: 'G8L_HubJobChange', targetMap: 'g8l_hub', policyVersion: 'f008-fixture-v1',
    currentJob: 0, requestedNextJob: 1, resultingJobId: 1, readback: true, reason: 'OK',
    resultingRevision: 11, baseLevelBefore: 10, jobLevelBefore: 10, baseLevelAfter: 10, jobLevelAfter: 1};
  const terminal = {...queued, status: 'CONFIRMED', reasonCode: null, resultingRevision: 11, receipt};
  const reads: {id: string; signal: AbortSignal; answer: ReturnType<typeof gate<Response>>}[] = [];
  const posts: {url: string; body: Record<string, unknown>; resend: string | null}[] = [];
  const updates: {state: string; detail: unknown}[] = [];
  let worldReads = 0, settled = false, returned: unknown, rejected: unknown;
  const response = (data: object, status = 200) => new Response(JSON.stringify(data), {
    status, headers: {'content-type': 'application/json'},
  });
  const fetcher = vi.fn(async (input: string | URL | Request, options: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = options.method ?? 'GET';
    if (url === '/api/ro/agents/7/ownership/commands' && method === 'POST') {
      if (typeof options.body !== 'string') throw Error('F008 expects the production JSON command body');
      posts.push({url, body: JSON.parse(options.body), resend: new Headers(options.headers).get('x-command-resend')});
      return response({command: queued}, 202);
    }
    if (url === `/api/ro/agents/7/ownership/commands/${id}` && method === 'GET') {
      const answer = gate<Response>();
      reads.push({id, signal: options.signal!, answer});
      // Deliberately ignore abort: the discarded transport's late answer must be fenced.
      return answer.promise;
    }
    worldReads++;
    throw Error(`F008 forbids world/readback/other requests: ${method} ${url}`);
  });
  const streams: FixtureEventSource[] = [];
  class FixtureEventSource {
    listeners = new Map<string, (event: {data: string}) => void>();
    onerror: (() => void) | null = null;
    closed = false;
    constructor(_url: string) {streams.push(this);}
    addEventListener(type: string, listener: (event: {data: string}) => void) {this.listeners.set(type, listener);}
    emit(type: string, data: object) {this.listeners.get(type)?.({data: JSON.stringify(data)});}
    close() {this.closed = true;}
  }
  const timers = new Map<object, {fn: () => void; ms: number}>();
  const documentImpl = Object.assign(new EventTarget(), {hidden: false}), windowImpl = new EventTarget();
  for (const [name, value] of Object.entries({localStorage: storage, navigator: {locks: shared.locks},
    StateDelta: undefined, CommandTracking: undefined, stateWriter: undefined, fetch: fetcher})) vi.stubGlobal(name, value);
  let push: {stop: () => void; isLocked: () => boolean} | undefined;
  let session: {detach: () => void; busy: boolean; confirm: (snapshot: object, nextJob: number) => Promise<unknown>} | undefined;
  let tracking: {cancelAll: () => void} | undefined;
  const observers = new AbortController();
  try {
    // Native ESM graph, like the existing C8 handoff integration: no extracted source or collaborator stubs.
    const require = createRequire(import.meta.url);
    const {connectServicePush} = require('../../ops/ro-stack/dashboard/service-push.mjs');
    const {JobChangeSession} = require('../../ops/ro-stack/dashboard/job-change-session.mjs');
    const {serviceRequest} = require('../../ops/ro-stack/dashboard/service-entry-session.mjs');
    const root = globalThis as typeof globalThis & vm.Context;
    tracking = root.CommandTracking;
    let watchOrder = 0;
    const bus = root.StateDelta.commands = root.StateDelta.createCommandBus({now: () => ++watchOrder});
    push = connectServicePush({characterId: 7, accountId: 3, EventSourceImpl: FixtureEventSource,
      documentImpl, windowImpl, newToken: () => 'f008-owner',
      setTimer(fn: () => void, ms: number) {const key = {}; timers.set(key, {fn, ms}); return key;},
      clearTimer(key: object) {timers.delete(key);},
      onTimeout() {throw Error('temporary disconnect must not expire');}});
    const full = (seq: number, job = 0) => streams.at(-1)!.emit('full', {cid: 7, epoch: 'native-a', seq,
      f: {map: 'g8l_hub', job, lv: [10, job === 0 ? 10 : 1], skp: 0}});
    full(1); await drain();
    session = new JobChangeSession({request: serviceRequest, storage, newId: () => id,
      update: (state: string, detail: unknown) => updates.push({state, detail})});
    const following = session!.confirm({...owner, available: true, consistent: true, revision: 10,
      currentJob: 0, baseLevel: 10, jobLevel: 10, skillPoint: 0, options: [{nextJob: 1}]}, 1)
      .then(value => {settled = true; returned = value;}, error => {settled = true; rejected = error;});
    await drain();
    const recovery = root.CommandTracking.captureRecovery(7);
    expect(posts, JSON.stringify({updates, returned, rejected, live: bus.live(7)})).toEqual([{url: '/api/ro/agents/7/ownership/commands', resend: null,
      body: {action: 'service_job_change', commandId: id, expectedRevision: 10, currentJob: 0, nextJob: 1}}]);
    expect(bus.latest(id)).toEqual(queued); // Actual 202 decoded, accepted and delivered before the drop.
    expect(await recovery.journal.pending(owner)).toEqual([{commandId: id, restored: false, claimed: false}]);
    expect(settled).toBe(false);
    expect(updates.at(-1)?.state).toBe('PENDING_VERIFICATION');

    // Admit this exact C8 obligation on the old transport, not merely a result observer.
    streams[0].emit('command', {cid: 7, lost: 1}); await drain();
    expect(reads.map(read => read.id)).toEqual([id]);
    expect(reads[0].signal.aborted).toBe(false);

    // Another real page gets the terminal and clears the shared durable identity.
    // It does NOT deliver to this page's consumer or bus.
    const foreign = vm.createContext({setTimeout, clearTimeout, AbortController, console,
      localStorage: storage, navigator: {locks: shared.locks}});
    for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
      vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), foreign);
    foreign.stateWriter = {token: () => 'foreign', isCurrent: () => true, recoveryScope: () => owner};
    foreign.StateDelta.commands.deliver({command: terminal}); await drain();
    expect(await recovery.journal.pending(owner)).toEqual([]);
    expect(bus.latest(id)).toEqual(queued);
    foreign.CommandTracking.cancelAll();

    // Eight newer public observers exclude the target from the next C8 observer budget.
    // A lost old obligation therefore cannot be rescued by either journal rediscovery or observer selection.
    const newer = Array.from({length: 8}, (_, i) => `f0084567-e89b-42d3-a456-${String(i).padStart(12, '0')}`);
    for (const commandId of newer) void bus.wait(commandId, {charId: 7, timeoutMs: null, signal: observers.signal});
    expect(bus.pending(8, 7)).toEqual(newer.toReversed());
    expect(bus.pending(8, 7)).not.toContain(id);

    streams[0].onerror!(); await drain();
    expect(streams[0].closed).toBe(true);
    expect(reads[0].signal.aborted).toBe(true);
    // Even a valid value-bearing answer on the old transport cannot settle the consumer.
    reads[0].answer.resolve(response({command: terminal})); await drain();
    expect(settled).toBe(false);
    expect(session!.busy).toBe(true);
    expect(bus.latest(id)).toEqual(queued);
    expect(updates.at(-1)?.state).toBe('PENDING_VERIFICATION');
    expect(updates.some(update => ['FAILED', 'REJECTED', 'CLOSED', 'CONFIRMED'].includes(update.state))).toBe(false);
    expect(posts).toHaveLength(1);
    expect(reads).toHaveLength(1);
    expect(worldReads).toBe(0);

    const retry = [...timers].find(([, timer]) => timer.ms >= 1000 && timer.ms <= 1500);
    expect(retry).toBeDefined();
    timers.delete(retry![0]); retry![1].fn(); await drain();
    expect(streams).toHaveLength(2);
    expect(reads).toHaveLength(1); // Opening alone cannot discharge C8; it needs an accepted full.
    full(2, 1); await drain();
    expect(reads.map(read => read.id)).toEqual([id, id]); // The retained exact obligation, outside both new discovery sets.
    expect(reads[1].signal.aborted).toBe(false);
    expect(settled).toBe(false);
    reads[1].answer.resolve(response({command: terminal}));
    await following; await drain();
    expect(rejected).toBeUndefined();
    expect(returned).toBe(true);
    expect(session!.busy).toBe(false);
    const confirmed = updates.filter(update => update.state === 'CONFIRMED');
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0].detail).toEqual({receipt, freshTransition: true,
      live: expect.objectContaining({job: 1, lv: [10, 1], skp: 0})});
    expect(shared.storage.getItem('job-change-pending-7')).toBeNull();
    // Repeated terminal delivery and an overlapping C8 mark must not replay consumer side effects.
    streams[1].emit('command', {cid: 7, command: terminal});
    full(3, 1); streams[1].emit('command', {cid: 7, lost: 1}); await drain();
    expect(updates.filter(update => update.state === 'CONFIRMED')).toHaveLength(1);
    expect(updates.some(update => ['FAILED', 'REJECTED', 'CLOSED'].includes(update.state))).toBe(false);
    expect(posts).toHaveLength(1);
    expect(reads.map(read => read.id)).toEqual([id, id]);
    expect(worldReads).toBe(0);
  } finally {
    session?.detach(); observers.abort(); push?.stop(); tracking?.cancelAll();
    for (const read of reads) read.answer.resolve(response({command: terminal}));
    await drain(); vi.unstubAllGlobals();
  }
}, 15_000);
