import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyCombatFrame, createCombatFrameState, parseCombatFrame } from '../ops/ro-stack/dashboard/combat-frame.mjs';
import { checkCombatFrames, readCombatFixture } from './check-combat-frame.mjs';
import { epoch, atMs, base, item, events, gap, passingFixture } from './fixtures/g285-combat-frame.mjs';

// Fake hub delivers only the contract frames; no server, DB, sockets or clocks.
class FakeHub {
  state = createCombatFrameState();
  entries = [];
  send(frame) {
    const result = applyCombatFrame(this.state, frame);
    this.state = result.state;
    this.entries.push(...result.entries);
    return result;
  }
  get character() { return this.state.characters[150001]; }
}
const log = (cs, patch = {}) => ({ cid: 150001, eventId: `${epoch}:${cs}`, logAtMs: atMs + 300, ...patch });
const fixture = (frames, logs = [log(1)]) => ({ sameClock: true, frames, logs });

test('base resets owner cs and retains displayed rows without mutating previous state', () => {
  const hub = new FakeHub();
  hub.send(base());
  const previous = hub.send(events([item(1), item(2)])).state;
  const snapshot = JSON.stringify(previous);
  hub.send(base({ replay: 2, older: 7 }));
  assert.equal(hub.character.last, 0);
  assert.equal(hub.character.replay, 2);
  assert.equal(hub.character.older, 7);
  hub.send(events([item(1, { replay: true }), item(2, { replay: true })]));
  assert.deepEqual(hub.state.counters, { applied: 2, dropped: 0, missed: 0, dedup: 2 });
  assert.equal(JSON.stringify(previous), snapshot);
});

test('consecutive cs apply, duplicate and old cs drop, unexplained jump marks missing', () => {
  const hub = new FakeHub();
  hub.send(base());
  hub.send(events([item(1), item(2)]));
  hub.send(events([item(2), item(1)]));
  const result = hub.send(events([item(4)]));
  assert.deepEqual(result.entries.map(entry => entry.kind), ['missing', 'event']);
  assert.equal(result.entries[0].line, '漏推 1 筆');
  assert.equal(hub.character.last, 4);
  assert.deepEqual(hub.state.counters, { applied: 3, dropped: 2, missed: 1, dedup: 0 });
});

for (const why of ['RING_EVICTED', 'OVERSIZE', 'FORGOTTEN', 'SOME_FUTURE_REASON']) {
  test(`explicit ${why} gap advances cs without unexplained missed counter`, () => {
    const hub = new FakeHub();
    hub.send(base());
    hub.send(events([item(1)]));
    assert.equal(hub.send(gap(2, 3, { why })).entries[0].line, '略過 2 筆');
    hub.send(gap(2, 3, { why }));
    hub.send(events([item(4)]));
    assert.equal(hub.character.last, 4);
    assert.deepEqual(hub.state.counters, { applied: 2, dropped: 1, missed: 0, dedup: 0 });
  });
}

test('FORGOTTEN and unknown gaps are explained: later ev is not counted as unexplained', () => {
  for (const why of ['FORGOTTEN', 'NEW_NATIVE_REASON', 'X'.repeat(200)]) {
    const hub = new FakeHub();
    hub.send(base());
    hub.send(events([item(1)]));
    const result = hub.send(gap(2, 4, { why }));
    assert.equal(result.error, null);
    assert.deepEqual(result.entries.map(entry => [entry.kind, entry.count, entry.unexplained]), [['missing', 3, false]]);
    assert.equal(hub.character.last, 4);
    const next = hub.send(events([item(5)]));
    assert.deepEqual(next.entries.map(entry => entry.kind), ['event']);
    assert.equal(hub.character.last, 5);
    assert.deepEqual(hub.state.counters, { applied: 2, dropped: 0, missed: 0, dedup: 0 });
  }
});

test('partially overlapping gap marks only the unconsumed tail and advances cs', () => {
  for (const why of ['FORGOTTEN', 'NEW_NATIVE_REASON', 'RING_EVICTED']) {
    const hub = new FakeHub();
    hub.send(base());
    hub.send(events([item(1), item(2), item(3)]));
    const result = hub.send(gap(2, 5, { why }));
    assert.equal(result.error, null);
    assert.deepEqual(result.entries.map(entry => [entry.kind, entry.count, entry.unexplained]), [['missing', 2, false]]);
    assert.equal(hub.character.last, 5);
    assert.deepEqual(hub.send(events([item(6)])).entries.map(entry => entry.kind), ['event']);
    assert.deepEqual(hub.state.counters, { applied: 4, dropped: 0, missed: 0, dedup: 0 });
  }
});

test('gap with missing or malformed why is still rejected without advancing cs', () => {
  for (const why of [undefined, '', 7, null]) {
    const hub = new FakeHub();
    hub.send(base());
    hub.send(events([item(1)]));
    const frame = gap(2, 3);
    if (why === undefined) delete frame.why; else frame.why = why;
    assert.equal(hub.send(frame).error, 'gap');
    assert.equal(hub.character.last, 1);
  }
});

test('a jump before a gap displays unexplained prefix separately from explained loss', () => {
  const hub = new FakeHub();
  hub.send(base());
  const result = hub.send(gap(3, 5));
  assert.deepEqual(result.entries.map(entry => entry.line), ['漏推 2 筆', '略過 3 筆']);
  assert.equal(hub.state.counters.missed, 2);
  assert.equal(hub.character.last, 5);
});

test('reconnect replays deduplicate by eventId while consuming new owner cs', () => {
  const hub = new FakeHub();
  for (const frame of passingFixture().frames) assert.equal(hub.send(frame).error, null);
  assert.equal(hub.character.last, 3);
  assert.equal(hub.character.events.length, 3);
  assert.deepEqual(hub.state.counters, { applied: 3, dropped: 0, missed: 0, dedup: 1 });
});

test('64 replay items in 8-item batches then live cs 65; replay flags follow base range', () => {
  const hub = new FakeHub();
  hub.send(base({ replay: 64 }));
  for (let start = 1; start <= 64; start += 8)
    assert.equal(hub.send(events(Array.from({ length: 8 }, (_, i) => item(start + i, { replay: true })))).error, null);
  assert.equal(hub.send(events([item(65)])).error, null);
  assert.equal(hub.character.last, 65);
  assert.equal(hub.state.counters.applied, 65);
  assert.equal(parseCombatFrame(base({ replay: 65 })).error, 'base');
  const replayHub = new FakeHub();
  replayHub.send(base({ replay: 1 }));
  assert.equal(replayHub.send(events([item(1)])).error, 'replay-range');
  assert.equal(replayHub.character.last, 0);
  assert.equal(replayHub.send(events([item(1, { replay: true }), item(2, { replay: true })])).error, 'replay-range');
  assert.equal(replayHub.send(events([item(1, { replay: true }), item(2)])).error, null);
});

test('older marker precedes first unseen replay and is suppressed for a seen first replay', () => {
  const hub = new FakeHub();
  hub.send(base({ replay: 2, older: 36 }));
  assert.deepEqual(hub.send(events([item(1, { replay: true })])).entries.map(entry => entry.kind), ['older', 'event']);
  assert.deepEqual(hub.send(events([item(2, { replay: true })])).entries.map(entry => entry.kind), ['event']);
  hub.send(base({ replay: 3, older: 36 }));
  assert.deepEqual(hub.send(events([item(1, { replay: true }), item(3, { replay: true })])).entries.map(entry => entry.kind), ['missing', 'event']);
});

test('takeover and epoch changes require base; character cs trackers are independent', () => {
  const hub = new FakeHub();
  assert.equal(hub.send(events([item(1)])).error, 'awaiting-base');
  hub.send(base());
  hub.send(events([item(1)]));
  hub.send(base({ cid: 150002 }));
  hub.send(events([item(1)], { cid: 150002 }));
  assert.equal(hub.state.characters[150002].last, 1);
  const nextEpoch = 'aaaaaaaa-1234-1234-1234-123456789abc';
  const next = events([item(1, { eventId: `${nextEpoch}:1` })], { epoch: nextEpoch });
  assert.equal(hub.send(next).error, 'awaiting-base');
  assert.equal(hub.character.last, 1);
  hub.send(base({ epoch: nextEpoch }));
  assert.equal(hub.send(next).error, null);
  assert.equal(hub.character.last, 1);
  // W-COMBAT-0DB: a new epoch's cursor restarts at 1, so the old epoch's rows are dropped.
  assert.deepEqual(hub.character.events.map(event => event.eventId), [`${nextEpoch}:1`]);
  hub.send(base({ replay: 1, epoch: nextEpoch }));
  hub.send(events([item(1, { eventId: `${nextEpoch}:1`, replay: true })], { epoch: nextEpoch }));
  assert.equal(hub.state.counters.dedup, 1);
  assert.equal(hub.send(gap(2, 2, { aid: 2000002, epoch: nextEpoch })).error, 'awaiting-base');
});

test('exact decimal cursor sorting survives values above Number safe integer range', () => {
  const hub = new FakeHub();
  hub.send(base());
  hub.send(events([item(1, { cursor: '9007199254740993' }), item(2, { cursor: '9007199254740992' })]));
  assert.deepEqual(hub.character.events.map(event => event.cursor), ['9007199254740992', '9007199254740993']);
  assert.equal(hub.character.events[0].occurredAt, new Date(atMs).toISOString());
});

test('rejects frames over 8 events or 4096 UTF-8 bytes atomically; Native supplies OVERSIZE gap', () => {
  const hub = new FakeHub();
  hub.send(base());
  assert.equal(parseCombatFrame(events(Array.from({ length: 8 }, (_, i) => item(i + 1)))).error, undefined);
  assert.equal(hub.send(events(Array.from({ length: 9 }, (_, i) => item(i + 1)))).error, 'frame-events');
  const boundary = events([item(1)]);
  const original = boundary.ev[0].facts.attribution;
  boundary.ev[0].facts.attribution = original + 'x'.repeat(4096 - new TextEncoder().encode(JSON.stringify(boundary)).length);
  assert.equal(new TextEncoder().encode(JSON.stringify(boundary)).length, 4096);
  assert.equal(parseCombatFrame(boundary).error, undefined);
  boundary.ev[0].facts.attribution += '中';
  assert.equal(hub.send(boundary).error, 'frame-bytes');
  assert.equal(hub.character.last, 0);
  assert.equal(hub.character.events.length, 0);
  hub.send(gap(1, 1, { why: 'OVERSIZE' }));
  assert.equal(hub.send(events([item(2)])).error, null);
  assert.equal(hub.state.counters.missed, 0);
});

test('wire, timestamp, state seq and item contract violations are rejected before cs advances', () => {
  const hub = new FakeHub();
  hub.send(base());
  for (const frame of [null, '{', JSON.stringify(base()) + '\n', base({ ts: '2026-10-16' }),
    base({ ts: -1 }), base({ seq: 1 }), base({ cs: 1 }), gap(1, 2, { dropped: 1 }),
    events([item(1), item(2, { atMs: '1760590000000' })]),
    events([item(1, { eventId: 'wrong' })]), events([item(1, { replay: false })])]) {
    assert.ok(hub.send(frame).error);
    assert.equal(hub.character.last, 0);
  }
  assert.equal(hub.send(JSON.stringify(events([item(1)]))).error, null);
});

test('offline assertion reports real-time delays and separates replay residence and dedup', () => {
  const report = checkCombatFrames(passingFixture());
  assert.equal(report.status, 'PASS');
  assert.equal(report.evidence, 'OFFLINE_CONSUMER_ONLY');
  assert.equal(report.missed, 0);
  assert.deepEqual(report.replay, { received: 2, applied: 1, dedup: 1 });
  assert.deepEqual(report.latency, { samples: 2, p50Ms: 100, p95Ms: 300, maxMs: 300 });
  assert.deepEqual(report.delays.map(delay => delay.latencyMs), [100, 300]);
  const liveDuplicate = passingFixture();
  liveDuplicate.frames.push(events([item(4, { eventId: `${epoch}:3`, producerSequence: '3' })]));
  assert.equal(checkCombatFrames(liveDuplicate).replay.dedup, 1);
});

test('assertion fails on missing cs, explicit gap, missing LOG and duplicate LOG', () => {
  for (const input of [fixture([base(), events([item(2)])], [log(2)]),
    fixture([base(), gap(1, 1), events([item(2)])], [log(2)]),
    fixture([base(), events([item(1)])], []),
    fixture([base(), events([item(1)])], [log(1), log(1)])]) {
    const report = checkCombatFrames(input);
    assert.equal(report.status, 'FAIL');
    assert.ok(report.missed > 0 || report.duplicateLogs > 0);
  }
});

test('assertion requires a known common clock and valid, matched UTC ms LOG timestamps', () => {
  for (const input of [{ ...passingFixture(), sameClock: false },
    fixture([base(), events([item(1)])], [log(1, { logAtMs: atMs - 1 })]),
    fixture([base(), events([item(1)])], [log(1, { logAtMs: 'invalid' })]),
    fixture([base(), events([item(1)])], [log(2)])]) assert.equal(checkCombatFrames(input).status, 'FAIL');
  const delayed = fixture([base(), events([item(1)])], [log(1, { logAtMs: atMs + 2000 })]);
  assert.equal(checkCombatFrames(delayed).latency.maxMs, 2000);
  assert.equal(checkCombatFrames(delayed).status, 'PASS'); // no invented LOG threshold
});

test('assertion fails on malformed wire and incomplete replay at end or replacement base', () => {
  for (const input of [fixture([base(), events([item(1)]), '{']),
    fixture([base(), events([item(1)]), base({ replay: 2 }), events([item(1, { replay: true })])]),
    fixture([base(), events([item(1)]), base({ replay: 2 }), base(), events([item(1)])])])
    assert.equal(checkCombatFrames(input).status, 'FAIL');
});

test('CLI accepts JSON and JSONL on stdin and returns failing exit codes for bad evidence', () => {
  const input = passingFixture();
  const jsonl = [{ sameClock: true }, ...input.frames.map(frame => ({ frame })), ...input.logs.map(log => ({ log }))]
    .map(row => JSON.stringify(row)).join('\n');
  assert.deepEqual(readCombatFixture(jsonl), input);
  assert.deepEqual(readCombatFixture(JSON.stringify(input)), input);
  const cli = fileURLToPath(new URL('./check-combat-frame.mjs', import.meta.url));
  for (const text of [JSON.stringify(input), jsonl]) {
    const result = spawnSync(process.execPath, [cli, '-'], { input: text, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).status, 'PASS');
  }
  for (const text of ['{', JSON.stringify({ ...input, logs: [] }), JSON.stringify({ ...input, frames: [...input.frames, '{'] })]) {
    const result = spawnSync(process.execPath, [cli, '-'], { input: text, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 1);
    assert.match(result.stdout + result.stderr, /FAIL/);
  }
});

test('aid=0 means unknown account: base, ev and gap apply; missing or invalid aid is rejected', () => {
  const hub = new FakeHub();
  assert.equal(hub.send(base({ aid: 0 })).error, null);
  assert.equal(hub.send(events([item(1)], { aid: 0 })).error, null);
  assert.equal(hub.send(gap(2, 3, { aid: 0, why: 'FORGOTTEN' })).error, null);
  assert.equal(hub.send(events([item(4)], { aid: 0 })).error, null);
  assert.equal(hub.character.last, 4);
  assert.equal(hub.state.counters.applied, 2);
  assert.equal(hub.send(events([item(5)])).error, null);
  assert.equal(hub.character.aid, 2000001);
  const { aid: _omit, ...noAid } = base();
  for (const bad of [noAid, base({ aid: -1 }), base({ aid: 1.5 }), base({ aid: '0' }), base({ aid: null }),
    base({ aid: 0x100000000 }), events([item(5)], { aid: '0' })]) {
    assert.equal(parseCombatFrame(bad).error, 'envelope');
    assert.equal(hub.send(bad).error, 'envelope');
  }
  assert.equal(hub.character.last, 5);
});

// W-COMBAT-0DB WC-2: Native cursors are per-process counters, comparable only inside one epoch.
test('WC-2 epoch change drops the old epoch rows; same-epoch resubscribe replay still dedups', () => {
  const hub = new FakeHub(), epochB = 'bbbbbbbb-1234-1234-1234-123456789abc';
  hub.send(base());
  for (let start = 1; start <= 5000; start += 8) {
    const batch = Array.from({ length: Math.min(8, 5001 - start) }, (_, i) => {
      const cs = start + i, cursor = String(900000000 + cs);
      return item(cs, { cursor });
    });
    assert.equal(hub.send(events(batch)).error, null);
  }
  assert.equal(hub.character.events.length, 5000);
  const b = (cs, patch = {}) => item(cs, { eventId: `${epochB}:${cs}`, ...patch });
  assert.equal(hub.send(base({ epoch: epochB })).error, null);
  assert.equal(hub.character.events.length, 0, 'base of a new epoch starts from an empty row set');
  assert.equal(hub.send(events([b(1), b(2), b(3)], { epoch: epochB })).error, null);
  assert.equal(hub.send(base({ epoch: epochB, replay: 3 })).error, null);
  const replay = hub.send(events([b(1, { replay: true }), b(2, { replay: true }), b(3, { replay: true })], { epoch: epochB }));
  assert.equal(replay.entries.length, 0, 'same-epoch replay is not shown twice');
  assert.equal(hub.character.events.length, 3);
  assert.deepEqual(hub.character.events.map(event => `${event.eventId}@${event.cursor}`),
    [1, 2, 3].map(cs => `${epochB}:${cs}@${cs}`));
});
