import {afterEach, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {browserRecoveryFixture} from '../../scripts/lib/browser-recovery-fixture.mjs';

// J-D3 prerequisite, prompt.txt:7-18 / T1-WEB-EVIDENCE §3: a nonterminal durable read keeps an obligation,
// not a timer. Only the next accepted full or an existing C8 event can read it again, for every action.
const owner = {accountId: 3, charId: 7};
const id = '723e4567-e89b-42d3-a456-426614174000';
const drain = async () => {for (let i = 0; i < 12; i++) await new Promise<void>(resolve => setImmediate(resolve));};
const cleanup: (() => void)[] = [];
afterEach(() => {for (const stop of cleanup.splice(0).reverse()) stop();});
type Command = {commandId: string; charId: number; accountId?: number; action?: string; status: string; payload?: object};
const row = (status = 'CONFIRMED', commandId = id, action = 'world_map_teleport'): Command =>
  ({commandId, ...owner, action, status, payload: {kind: 'town'}});

function browser(read: (cid: number, commandId: string) => Promise<Command | null>) {
  const shared = browserRecoveryFixture();
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console,
    localStorage: shared.storage, navigator: {locks: shared.locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  let token = 'owner', current = true, cid = owner.charId;
  c.stateWriter = {token: () => token, isCurrent: () => current, recoveryScope: () => ({...owner, charId: cid})};
  const bus = c.StateDelta.commands, reads: string[] = [], timers: number[] = [];
  const replay = c.StateDelta.createCommandReplay({bus, charId: () => cid,
    read: async (charId: number, commandId: string) => {reads.push(commandId); return read(charId, commandId);},
    setTimer: (_work: () => void, ms: number) => {timers.push(ms); throw Error('no retry timer for a nonterminal result');}});
  const journal = c.CommandTracking.captureRecovery(cid).journal;
  cleanup.push(() => {replay.closed(); c.CommandTracking.cancelAll();});
  return {c, bus, replay, journal, reads, timers,
    change: (kind: string) => {if (kind === 'character') cid = 8; else if (kind === 'owner') current = false; else token = 'next';}};
}

it('J-D3: ACCEPTED GET → same-epoch ordinary full reads once → terminal clears the journal', async () => {
  const h = browser(async () => row(h.reads.length === 1 ? 'ACCEPTED' : 'CONFIRMED'));
  await h.journal.begin(owner, id);
  h.replay.opened(); h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toEqual([id]);
  expect((await h.journal.pending(owner)).map((entry: {commandId: string}) => entry.commandId)).toEqual([id]);
  await drain(); expect(h.reads).toEqual([id]); // finishing the GET is not a new event
  h.replay.full({epoch: 'native-a', reason: 'teleport'}); await drain();
  expect(h.reads, 'ordinary full must read the re-armed pending ID exactly once').toEqual([id, id]);
  expect(h.bus.latest(id)?.status).toBe('CONFIRMED');
  expect(await h.journal.pending(owner)).toEqual([]);
  h.replay.full({epoch: 'native-a'}); await drain();
  expect(h.reads).toEqual([id, id]);
  expect(h.timers).toEqual([]);
});
