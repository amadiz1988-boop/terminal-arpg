import {expect, it} from 'vitest';
import {createCommandResultPush} from '../../ops/ro-stack/command-result-push.mjs';

// G8L-211 W-RESULT-b1 (g211-m1-plan/PLAN.md §3.3, 283-299): one commandId, the Web terminal and the Native command frame each
// count once; a different (status, reasonCode) is a bounded COMMAND_SOURCE_MISMATCH; a Web terminal with no Native frame by
// the TTL is COMMAND_SOURCE_WEB_ONLY; the Native frame also ends onSettled (once). No mode reads, waits or resends for it.
// G8L-211 PK-W4: the Web side is its one GET read (readView); a result wake no longer reads, and the Web builds no result frame.
const CID = 7, TTL = 1000;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hex = (value: string) => Buffer.from(value).toString('hex');
const row = (commandId: string, status: string, reason = '') =>
  [commandId, CID, 'start_farm', 3, status, reason, '', '', hex(''), 5, hex('')].join('\t');
// The module is plain JS (JSDoc infers onSettled/action as null); the test drives its public surface only.
type Push = {register: (cid: number, id: string, action: string) => boolean, readView: (account: object, cid: number, id: string) => Promise<unknown>,
  publishAbandoned: (row: object) => void, readAdmission: (account: object, cid: number, id: string, hash: string | null) => Promise<unknown>,
  has: (cid: number, id: string) => boolean, metrics: Record<string, number | null>};
const create = createCommandResultPush as unknown as (options: Record<string, unknown>) => Push;
type Outcome = {status: string, reasonCode: string | null};
const CONFIRMED: Outcome = {status: 'CONFIRMED', reasonCode: null}, REJECTED: Outcome = {status: 'REJECTED', reasonCode: 'FARM_MAP_LOCKED'};
const REJECTED_OTHER: Outcome = {status: 'REJECTED', reasonCode: 'FARM_ALREADY_RUNNING'};

function harness(mode: string, globalLimit = 4096) {
  let now = 1_000_000;
  const listeners: Array<(event: unknown) => void> = [], logs: string[] = [], settled: string[] = [], frames: unknown[] = [];
  const pending = new Map<string, string>(), sqlIds: string[] = [];
  const broker = {settings: {commandSource: mode}, byCharacter: new Map([[CID, new Set([{delta: true, closed: false, accountId: 9}])]]),
    publish: (frame: unknown) => frames.push(frame), relay: {onEvent: (listener: (event: unknown) => void) => listeners.push(listener)}};
  const push = create({broker, clock: () => now, ttlMs: TTL, globalLimit, log: (line: string) => logs.push(line),
    onSettled: (r: {commandId: string}) => settled.push(r.commandId),
    sql: async (text: string) => {
      const ids = [...text.matchAll(/'([0-9a-f-]{36})'/g)].map((m) => m[1]);
      sqlIds.push(...ids);
      return ids.map((key) => pending.get(key)).filter(Boolean).join('\n');
    }});
  return {push, logs, settled, frames, sqlIds, pending, now: () => now, tick: (ms: number) => { now += ms; },
    async web(n: number, outcome: Outcome) {
      push.register(CID, id(n), 'start_farm');
      pending.set(id(n), row(id(n), outcome.status, outcome.reasonCode ?? ''));
      await push.readView({accountId: 9}, CID, id(n));
    },
    native(n: number, outcome: Outcome, extra = {}) {
      const command = {commandId: id(n), charId: CID, action: 'start_farm', ...outcome, ...extra};
      for (const listener of listeners) listener({type: 'command', cid: CID, v: 1, t: 'command', command});
    },
    expire() { now += TTL; push.has(CID, id(999)); }, // any touch of the list runs the read-free expiry
  };
}

type Step = ['web' | 'native', Outcome];
const scenarios: Array<{name: string, steps: Step[], both: Record<string, number>, mismatch?: boolean}> = [
  {name: 'web only', steps: [['web', CONFIRMED]], both: {webOnly: 1}},
  {name: 'native only', steps: [['native', CONFIRMED]], both: {nativeOnly: 1}},
  {name: 'same, web first', steps: [['web', CONFIRMED], ['native', CONFIRMED]], both: {sourceMatched: 1}},
  {name: 'same, native first', steps: [['native', CONFIRMED], ['web', CONFIRMED]], both: {sourceMatched: 1}},
  {name: 'different, web first', steps: [['web', CONFIRMED], ['native', REJECTED]], both: {sourceMismatch: 1}, mismatch: true},
  {name: 'different, native first', steps: [['native', REJECTED], ['web', CONFIRMED]], both: {sourceMismatch: 1}, mismatch: true},
];
scenarios.push(
  {name: 'same status, different reason, web first', steps: [['web', REJECTED], ['native', REJECTED_OTHER]], both: {sourceMismatch: 1}, mismatch: true},
  {name: 'same status, different reason, native first', steps: [['native', REJECTED_OTHER], ['web', REJECTED]], both: {sourceMismatch: 1}, mismatch: true},
);
const SOURCE_KEYS = ['sourceMatched', 'sourceMismatch', 'webOnly', 'nativeOnly', 'sourceRejected'];

for (const mode of ['web', 'both', 'native']) for (const scenario of scenarios) it(`${mode} × ${scenario.name}`, async () => {
  const h = harness(mode);
  for (const [side, outcome] of scenario.steps) {
    const before = {sql: h.sqlIds.length, frames: h.frames.length, settled: h.settled.length};
    if (side === 'web') await h.web(1, outcome);
    else {
      h.native(1, outcome);
      // A Native frame never reads, waits or resends; outside web mode it ends onSettled at once unless the Web side did.
      expect([h.sqlIds.length, h.frames.length]).toEqual([before.sql, before.frames]);
      expect(h.settled.length - before.settled).toBe(mode !== 'web' && before.settled === 0 ? 1 : 0);
    }
    h.tick(10);
  }
  h.expire();
  const webSteps = scenario.steps.filter(([side]) => side === 'web').length;
  // Each Web step is one GET read in every mode (W2 off in native mode stops registration, not the user's GET); the result frame
  // is Native's, so the Web publishes none. native mode compares like both (comparing() is source !== 'web').
  expect(h.sqlIds.length).toBe(webSteps);
  expect(h.frames.length).toBe(0);
  const expected: Record<string, number> = mode === 'web' ? {} : scenario.both;
  expect(Object.fromEntries(SOURCE_KEYS.map((key) => [key, h.push.metrics[key]])))
    .toEqual(Object.fromEntries(SOURCE_KEYS.map((key) => [key, expected[key] ?? 0])));
  // onSettled: web mode as before (Web terminals only); otherwise exactly once per commandId.
  expect(h.settled).toEqual(mode === 'web' ? Array(webSteps).fill(id(1)) : [id(1)]);
  const sourceLogs = h.logs.filter((line) => line.startsWith('COMMAND_SOURCE_'));
  if (mode !== 'web' && scenario.mismatch) {
    expect(sourceLogs).toHaveLength(1);
    const outcomeOf = (side: string) => scenario.steps.find(([name]) => name === side)![1];
    expect(JSON.parse(sourceLogs[0].slice('COMMAND_SOURCE_MISMATCH '.length))).toEqual({commandId: id(1), action: 'start_farm',
      web: outcomeOf('web'), native: outcomeOf('native')});
  } else if (mode !== 'web' && scenario.both.webOnly) expect(sourceLogs).toEqual([`COMMAND_SOURCE_WEB_ONLY {"commandId":"${id(1)}","action":"start_farm"}`]);
  else expect(sourceLogs).toEqual([]);
  if (mode !== 'web' && scenario.both.sourceMatched) expect(h.push.metrics.nativeToWebMs).toBe(scenario.steps[0][0] === 'native' ? 10 : -10);
});

it('both × over the cap: new ids are counted, not stored; the cap frees on expiry', () => {
  const h = harness('both', 2);
  for (const n of [1, 2, 3]) h.native(n, CONFIRMED);
  expect(h.push.metrics.sourceRejected).toBe(1);
  expect(h.settled).toEqual([id(1), id(2), id(3)]); // a full table never withholds onSettled
  h.expire();
  expect(h.push.metrics.nativeOnly).toBe(2);
  h.native(4, CONFIRMED);
  expect(h.push.metrics.sourceRejected).toBe(1);
});

it('both × TTL: a side that arrives after expiry starts a new entry; logs are capped per TTL window', async () => {
  const h = harness('both');
  h.native(1, CONFIRMED);
  h.expire();
  await h.web(1, CONFIRMED);
  expect([h.push.metrics.nativeOnly, h.push.metrics.sourceMatched]).toEqual([1, 0]);
  for (let n = 10; n < 50; n += 1) { await h.web(n, CONFIRMED); h.native(n, REJECTED); }
  expect(h.push.metrics.sourceMismatch).toBe(40);
  expect(h.logs.filter((line) => line.startsWith('COMMAND_SOURCE_MISMATCH'))).toHaveLength(32);
  h.tick(TTL);
  await h.web(60, CONFIRMED); h.native(60, REJECTED);
  expect(h.logs.filter((line) => line.startsWith('COMMAND_SOURCE_MISMATCH'))).toHaveLength(33);
});

it('both × history: a re-read of a result older than the TTL is not compared', () => {
  const h = harness('both');
  h.native(1, CONFIRMED, {confirmedAt: 1_000_000 - TTL});
  h.expire();
  expect([h.push.metrics.nativeOnly, h.push.metrics.sourceRejected, h.settled.length]).toEqual([0, 0, 1]);
});

it('both × a non-terminal Native frame neither compares nor settles', () => {
  const h = harness('both');
  h.native(1, {status: 'ACCEPTED', reasonCode: null});
  h.native(2, {status: 'BOGUS', reasonCode: null}, {commandId: 'not-a-uuid'});
  h.expire();
  expect([h.push.metrics.nativeOnly, h.settled.length]).toEqual([0, 0]);
});

// One side reaching its terminal twice (readView / readAdmission re-read, repeated frame) counts once and compares the first value.
for (const [first, second, replay] of [['web', 'native', 'web'], ['native', 'web', 'native']] as const) it(`both × ${replay} repeats before ${second}: counted once, first value compared`, async () => {
  const h = harness('both');
  const emit = async (side: string, outcome: Outcome) => (side === 'web' ? h.web(1, outcome) : h.native(1, outcome));
  await emit(first, CONFIRMED);
  await emit(replay, REJECTED); // the later value of the same side must not replace the first
  await emit(second, CONFIRMED);
  expect(Object.fromEntries(SOURCE_KEYS.map((key) => [key, h.push.metrics[key]])))
    .toEqual({sourceMatched: 1, sourceMismatch: 0, webOnly: 0, nativeOnly: 0, sourceRejected: 0});
  expect(h.logs.filter((line) => line.startsWith('COMMAND_SOURCE_'))).toEqual([]);
  expect(h.settled).toEqual([id(1)]);
});

// abandon tombstone (Web's own terminal; Native never received the command and cannot push it): path table, both entries x modes.
const tombstone = (n: number, now: number) => ({commandId: id(n), charId: CID, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED', confirmedAt: now});
const tombstoneRow = (n: number, now: number) =>
  [id(n), CID, 'abandon', 3, 'ABANDONED', 'COMMAND_NOT_DELIVERED', '', String(now), hex(''), 5, hex(''), 'h', 9].join('	');
for (const mode of ['web', 'both', 'native']) for (const entry of ['publishAbandoned', 'readAdmission tombstone']) it(`${mode} × abandon tombstone via ${entry}: settles, never compared, no WEB_ONLY`, async () => {
  const h = harness(mode);
  if (entry === 'publishAbandoned') h.push.publishAbandoned(tombstone(1, h.now()));
  else {
    h.pending.set(id(1), tombstoneRow(1, h.now()));
    await h.push.readAdmission({accountId: 9}, CID, id(1), null);
  }
  expect(h.settled).toEqual([id(1)]);
  h.expire();
  expect(Object.fromEntries(SOURCE_KEYS.map((key) => [key, h.push.metrics[key]])))
    .toEqual({sourceMatched: 0, sourceMismatch: 0, webOnly: 0, nativeOnly: 0, sourceRejected: 0});
  expect(h.logs.filter((line) => line.startsWith('COMMAND_SOURCE_'))).toEqual([]);
});
