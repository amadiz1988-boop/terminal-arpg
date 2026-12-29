// G8L-211: browser-side apply logic (dashboard/state-delta.js) and its app.js wiring.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const context = { setTimeout, clearTimeout };
context.globalThis = context;
loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: context});
const { project, createLabelHold, createDeltaClient } = context.StateDelta;

function clientHarness(getState = () => null) {
  const log = { applied: [], fulls: [], reconnects: [], flashes: 0 };
  const client = createDeltaClient({
    getState,
    apply: (partial, meta) => log.applied.push({ partial, meta }),
    fullState: (body) => log.fulls.push(body),
    reconnect: (id) => log.reconnects.push(id),
    flashSupply: () => { log.flashes += 1; },
  });
  return { client, log };
}
const fullEvent = (seq, f = {}, epoch = 'e1') => ({ v: 1, t: 'full', cid: 7, epoch, seq, f: { phase: 'AUTO_FARM', hp: [10, 10], ...f }, state: { character: { charId: 7 }, n: seq } });
const deltaEvent = (seq, f = {}, epoch = 'e1') => ({ v: 1, t: 'delta', cid: 7, epoch, seq, f });

test('project maps Native fields onto the partial /api/state shape', () => {
  const out = project({ phase: 'SUPPLY', hp: [3, 9], sp: [1, 2], zeny: 50, map: 'prt', x: 1, y: 2 }, 7, null);
  assert.deepEqual(JSON.parse(JSON.stringify(out.character)), { charId: 7, hp: 3, maxHp: 9, sp: 1, maxSp: 2, zeny: 50, map: 'prt', x: 1, y: 2 });
  assert.equal(out.derived.runtimePhase, 'SUPPLY');
  assert.equal(out.running, true);
  assert.equal(out.partial, true);
  assert.equal(project({ phase: 'IDLE' }, 7, null).running, false);
  assert.equal(project({ phase: 'AUTO_FARM' }, 7, { derived: { supplyPhase: 'SUPPLY' } }).derived.supplyPhase, null);
  assert.equal(project({ phase: 'IDLE' }, 7, { derived: { supplyPhase: 'SUPPLY' } }).running, false, 'authoritative stop clears the supply overlay');
  assert.equal('running' in project({ hp: [1, 2] }, 7, null), false, 'hp-only delta does not touch running');
});

test('hp, sp, zeny and weight deltas reach the fields the UI renders (derived wins over character in setCharacter)', () => {
  const { client, log } = clientHarness();
  client.handle('full', fullEvent(1));
  assert.equal(client.handle('delta', deltaEvent(2, { hp: [4, 9], sp: [5, 6], zeny: 1234, weight: [700, 2000] })), 'applied');
  const { derived, character } = JSON.parse(JSON.stringify(log.applied.at(-1).partial));
  assert.deepEqual(derived, { hp: 4, maxHp: 9, sp: 5, maxSp: 6, weight: 700, maxWeight: 2000, zeny: 1234 });
  assert.deepEqual(character, { charId: 7, hp: 4, maxHp: 9, sp: 5, maxSp: 6, zeny: 1234 });
  // The renderer prefers derived.* (stale values from the last full would otherwise win) and shows derived weight.
  const app = playerPageSource();
  assert.match(app, /finiteNumber\(derived\?\.hp \?\? c\.hp\)/);
  // G8L-211: the weight readout is retired; the renderer writes no weight node.
  assert.doesNotMatch(app, /#weight|selectCharacterWeight/);
  // A weight-only delta must not clobber hp.
  client.handle('delta', deltaEvent(3, { weight: [10, 2000] }));
  const only = JSON.parse(JSON.stringify(log.applied.at(-1).partial.derived));
  assert.deepEqual(only, { weight: 10, maxWeight: 2000 });
});

test('ordering: full sets the baseline, next seq applies, duplicates are ignored', () => {
  const { client, log } = clientHarness();
  assert.equal(client.handle('delta', deltaEvent(1)), 'wait', 'no baseline yet');
  assert.equal(client.handle('full', fullEvent(5)), 'full');
  assert.equal(client.lastId(), 'e1:5');
  assert.deepEqual(log.fulls, [{ character: { charId: 7 }, n: 5 }]);
  assert.equal(client.handle('delta', deltaEvent(6, { zeny: 1 })), 'applied');
  assert.equal(client.handle('delta', deltaEvent(6, { zeny: 99 })), 'dup');
  assert.equal(client.handle('delta', deltaEvent(4, { zeny: 99 })), 'dup');
  assert.equal(client.lastId(), 'e1:6');
  assert.equal(log.applied.at(-1).partial.character.zeny, 1);
  assert.equal(log.reconnects.length, 0);
});

test('a skipped seq reconnects with the last applied id', () => {
  const { client, log } = clientHarness();
  client.handle('full', fullEvent(5));
  client.handle('delta', deltaEvent(6));
  assert.equal(client.handle('delta', deltaEvent(8)), 'gap');
  assert.deepEqual(log.reconnects, ['e1:6']);
  assert.equal(log.applied.length, 2, 'the out-of-order delta is not applied');
});

test('an epoch change drops local state and reconnects without an id', () => {
  const { client, log } = clientHarness();
  client.handle('full', fullEvent(500));
  assert.equal(client.handle('delta', deltaEvent(1, {}, 'e2')), 'epoch');
  assert.deepEqual(log.reconnects, [null]);
  assert.equal(client.lastId(), null);
  assert.equal(client.handle('delta', deltaEvent(2, {}, 'e2')), 'wait');
  client.handle('full', fullEvent(2, {}, 'e2'));
  assert.equal(client.lastId(), 'e2:2');
});

test('resync event and a heartbeat ahead of the client both reopen the stream', () => {
  const { client, log } = clientHarness();
  client.handle('full', fullEvent(5));
  assert.equal(client.handle('heartbeat', { timestamp: 1, epoch: 'e1', seq: 5 }), 'ok');
  assert.equal(client.handle('heartbeat', { timestamp: 1 }), 'ok');
  assert.equal(client.handle('heartbeat', { timestamp: 1, epoch: 'e1', seq: 7 }), 'tail-gap');
  assert.equal(client.handle('resync', { reason: 'gap' }), 'resync');
  assert.deepEqual(log.reconnects, ['e1:5', 'e1:5']);
});

test('deltas are applied without any /api/state read: only apply() is called', () => {
  const { client, log } = clientHarness(() => ({ derived: {} }));
  client.handle('full', fullEvent(1));
  for (let seq = 2; seq < 12; seq += 1) client.handle('delta', deltaEvent(seq, { hp: [seq, 10] }));
  assert.equal(log.applied.length, 11);
  assert.equal(log.fulls.length, 1);
});

test('cycles.supply growing without a SUPPLY phase flashes 補給中 once', () => {
  const { client, log } = clientHarness();
  client.handle('full', fullEvent(1, { cycles: { supply: 3 } }));
  client.handle('delta', deltaEvent(2, { cycles: { supply: 4 }, phase: 'SUPPLY' }));
  assert.equal(log.flashes, 0, 'the phase was seen: no replay needed');
  client.handle('delta', deltaEvent(3, { phase: 'AUTO_FARM' }));
  client.handle('full', fullEvent(9, { cycles: { supply: 6 } }));
  assert.equal(log.flashes, 1, 'two supplies happened while disconnected');
  client.handle('delta', deltaEvent(10, { cycles: { supply: 6 } }));
  assert.equal(log.flashes, 1);
});

function holdHarness() {
  let now = 0;
  const timers = [];
  const written = [];
  const hold = createLabelHold({
    minMs: 1500, now: () => now, write: (label) => written.push(label),
    setTimer: (fn, ms) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; },
    clearTimer: (timer) => { if (timer) timer.cleared = true; },
  });
  const advance = (ms) => {
    now += ms;
    for (const timer of timers.filter((t) => !t.cleared && !t.fired && t.at <= now)) { timer.fired = true; timer.fn(); }
  };
  return { hold, written, advance };
}

test('補給中 is shown at least 1.5 s even when the phase flips back at once', () => {
  const { hold, written, advance } = holdHarness();
  hold.show('掛機中');
  hold.show('補給中');
  advance(300);
  hold.show('掛機中');
  assert.deepEqual(written, ['掛機中', '補給中'], 'held');
  advance(1000);
  assert.deepEqual(written, ['掛機中', '補給中'], 'still held at 1.3 s');
  advance(300);
  assert.deepEqual(written, ['掛機中', '補給中', '掛機中']);
});

test('the hold applies only to 補給中: other labels switch immediately and the latest wins', () => {
  const { hold, written, advance } = holdHarness();
  hold.show('待機中');
  hold.show('掛機中');
  assert.deepEqual(written, ['待機中', '掛機中']);
  hold.show('補給中');
  hold.show('待機中');
  hold.show('掛機中');
  advance(1500);
  assert.deepEqual(written, ['待機中', '掛機中', '補給中', '掛機中']);
  hold.show('補給中');
  advance(2000);
  hold.show('掛機中');
  assert.equal(written.at(-1), '掛機中', 'after the minimum, no delay');
});

test('flash() replays a missed supply for the minimum time, then shows the current label', () => {
  const { hold, written, advance } = holdHarness();
  hold.show('掛機中');
  hold.flash();
  hold.show('掛機中');
  assert.deepEqual(written, ['掛機中', '補給中']);
  advance(1500);
  assert.deepEqual(written, ['掛機中', '補給中', '掛機中']);
});

test('app.js wiring: full/delta/resync listeners, reopen with the last id, #status only through the hold', () => {
  const source = playerPageSource();
  assert.match(source, /for \(const type of \['full', 'delta', 'resync', 'gone'\]\)/);
  assert.match(source, /const data = globalThis\.StateDelta\.connectionHealth\.receive\(type, event\.data, lastState\?\.character\?\.charId \?\? entryCharacterId\(\)\);[\s\S]*?data = seen\(type, event\);\s*if \(!data\) return;\s*result = stateDeltaClient\?\.handle\(type, data\)/);
  assert.match(source, /&lastEventId=\$\{encodeURIComponent\(lastId\)\}/);
  // Foreground (CLAUDE.md rule 1): a live stream is kept, only a page that lost its connection (locked, or no stream) opens one.
  const shown = source.match(/document\.addEventListener\('visibilitychange', \(\) => \{\s*if \(document\.hidden\) \{\s*stateStreamShown\.clear\(\);[\s\S]*?\n\}\);/)?.[0] ?? '';
  assert.match(shown, /\} else if \(!stateStreamSession\.isTaken\(\)\) \{\s*if \(connectionLock\?\.isLocked\(\)\) \{\s*closeStateStreamTemporarily\(\);[\s\S]*?else openStateStream\(stateDeltaClient\?\.lastId\(\) \?\? null\);\s*\} else if \(!stateStream\) stateStreamResubscribe\?\.visible\(\);\s*else if \(!stateStreamWaiting\.waiting\(\)\) stateStreamShown\.shown\(\);/);
  assert.equal(shown.split('openStateStream(').length - 1, 1, 'nothing else reopens the stream on foreground');
  assert.match(source, /createLabelHold\(\{ write: writeAfkStatus \}\)/);
  const apply = source.slice(source.indexOf('const stateDeltaClient'), source.indexOf('function reopenStateStream'));
  assert.doesNotMatch(apply, /api\(|fetch\(/, 'pushed events never reread /api/state');
  assert.match(read('../ops/ro-stack/dashboard/index.html'), /state-delta\.js[^\n]*defer/);
});

// G8L-211 P-INVHYDRATE (#256): item facts arrive as `itemfacts` events (no seq) and are the catalog of a bare Native slot.
const invFull = (seq, d) => fullEvent(seq, { inv: { gen: 1, d } });
const shownInventory = (log) => JSON.parse(JSON.stringify(log.applied.at(-1).partial.derived.inventory));
const facts = (id, category = 'consumable') => ({ id, category, name: `item ${id}` });

test('itemfacts arriving after the slot is on screen fill exactly the shown slots of those ids, and take no seq', () => {
  const { client, log } = clientHarness();
  client.handle('full', invFull(1, [{ i: 0, id: 501, n: 2 }, { i: 1, id: 909, n: 5 }]));
  const applies = log.applied.length;
  assert.equal(client.handle('itemfacts', { v: 1, t: 'itemfacts', items: [facts(501)] }), 'facts');
  assert.equal(log.applied.length, applies + 1, 'the shown slot of a pushed id is redrawn');
  const [first, second] = shownInventory(log);
  assert.equal(first.category, 'consumable');
  assert.equal(first.name, 'item 501');
  assert.equal(second.category, undefined, 'a slot whose id has no facts yet stays bare');
  assert.equal(client.handle('itemfacts', { v: 1, t: 'itemfacts', items: [facts(777)] }), 'facts');
  assert.equal(log.applied.length, applies + 1, 'facts for an id nothing on screen uses redraw nothing');
  assert.equal(client.handle('delta', deltaEvent(2, { hp: [4, 9] })), 'applied', 'an itemfacts event is not a seq: no gap, the next delta applies');
});

test('the browser keeps item facts for at most 4096 ids, oldest out; a re-sent id counts as newest', () => {
  const { client, log } = clientHarness();
  client.handle('full', invFull(1, []));
  const push = (ids) => client.handle('itemfacts', { v: 1, t: 'itemfacts', items: ids.map(id => facts(id)) });
  const range = (from, count) => Array.from({ length: count }, (_, n) => from + n);
  for (let from = 10_000, left = 4_100; left > 0; from += 100, left -= 100) push(range(from, 100)); // 10000..14099: 4100 ids
  let seq = 2;
  const categoryOf = (id) => {
    client.handle('delta', deltaEvent(seq++, { inv: { gen: seq, d: [{ i: 0, id, n: 1 }] } }));
    return shownInventory(log).find(item => item.itemId === id)?.category;
  };
  assert.equal(categoryOf(10_000), undefined, 'the four oldest ids (4100 - 4096) are gone');
  assert.equal(categoryOf(10_003), undefined);
  assert.equal(categoryOf(10_004), 'consumable', 'the 4096 newest are kept');
  assert.equal(categoryOf(14_099), 'consumable');
  push([10_004]); // re-sent: newest again
  push(range(20_000, 3)); // pushes out the three oldest: 10005..10007
  assert.equal(categoryOf(10_004), 'consumable', 'a re-sent id survives the eviction');
  assert.equal(categoryOf(10_005), undefined, 'the next oldest went instead');
  assert.equal(categoryOf(20_002), 'consumable');
});
