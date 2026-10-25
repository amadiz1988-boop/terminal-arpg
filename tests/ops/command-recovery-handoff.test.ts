import {afterEach, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';

const owner = {accountId: 3, charId: 7};
const gate = () => {let resolve!: () => void; const promise = new Promise<void>(done => {resolve = done;}); return {promise, resolve};};
const drain = async () => {for (let i = 0; i < 12; i++) await new Promise<void>(resolve => setImmediate(resolve));};
const cleanup: (() => unknown)[] = [];
afterEach(async () => {for (const stop of cleanup.splice(0).reverse()) await stop();});
const terminal = (commandId: string) => ({commandId, ...owner, action: 'service_enter', status: 'CONFIRMED'});

function browser() {
  const shared = browserRecoveryFixture();
  function page() {
    const c = vm.createContext({setTimeout, clearTimeout, AbortController, console, localStorage: shared.storage, navigator: {locks: shared.locks}});
    for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
      vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
    c.stateWriter = {token: () => 't', isCurrent: () => true, recoveryScope: () => owner};
    const reads: string[] = [], closed = new Map<string, number>();
    const replay = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => owner.charId,
      read: async (_cid: number, id: string) => {reads.push(id); return terminal(id);}});
    const abort = new AbortController();
    cleanup.push(() => {replay.closed(); abort.abort(); c.CommandTracking.cancelAll();});
    return {c, replay, reads, closed, abort,
      async start() {replay.opened(); replay.full({epoch: 'native-a'}); await drain();},
      journal: () => c.CommandTracking.captureRecovery(7).journal,
      watch(id: string) {void c.StateDelta.commands.wait(id, {charId: 7, timeoutMs: null, signal: abort.signal,
        onUpdate: (row: {status: string}) => {if (row.status === 'CONFIRMED') closed.set(id, (closed.get(id) ?? 0) + 1);}});},
    };
  }
  return {page};
}

// BATCH A: the journal snapshot promised all nine reads before another page cleared the rows.
// A transport generation is not the owner lifetime; neither its reset nor the next eight-observer budget may lose ID nine.
it('C8 reconnect hands off nine promised reads after another page clears the journal', async () => {
  const h = browser(), a = h.page(), b = h.page(); await a.start(); await b.start();
  const ids = Array.from({length: 9}, (_, i) => `a23e4567-e89b-42d3-a456-${i.toString(16).padStart(12, '0')}`);
  const entered = gate(), response = gate(); cleanup.push(response.resolve); let started = 0;
  const posts = ids.map(id => {
    a.watch(id);
    const post = a.c.CommandTracking.post(async () => {
      if (++started === ids.length) entered.resolve();
      await response.promise;
      return {data: {command: {commandId: id, charId: 7, status: 'QUEUED'}}};
    }, {commandId: id, charId: 7, signal: a.abort.signal});
    cleanup.push(() => post); return post;
  });
  // Cleanup is LIFO: release the POSTs before awaiting their completion.
  cleanup.push(response.resolve);
  await entered.promise; a.replay.lost(); await drain(); expect(a.reads).toEqual([]);
  for (const id of ids) b.c.StateDelta.commands.deliver({command: terminal(id)});
  await drain(); expect(await a.journal().pending(owner)).toEqual([]);
  a.replay.opened(); a.replay.full({epoch: 'native-a'}); a.replay.lost(); a.replay.full({epoch: 'native-a', cr: 1});
  await drain(); expect(a.reads).toEqual([]);
  response.resolve(); await Promise.all(posts); await drain();
  console.log(`C8_HANDOFF reconnect QUEUED count=9 reads=${a.reads.length} closed=${a.closed.size}`);
  expect([...a.reads].sort()).toEqual(ids);
  for (const id of ids) expect(a.closed.get(id)).toBe(1);
}, 15000);
