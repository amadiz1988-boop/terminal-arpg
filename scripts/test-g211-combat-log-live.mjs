// G8L-211 P-LOGVIEW: the combat LOG is live only, like OpenKore's console. No history on connect, reconnect or
// foreground; a gap or a missing base never reopens the state stream (F029); the newest row scrolls into view
// unless the player has scrolled up, and following resumes at the bottom. Offline: fake hub, no DB, no runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { createCombatLog, combatEventLine } from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';
import { base, events, item, gap, epoch } from './fixtures/g285-combat-frame.mjs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const app = read('ops/ro-stack/dashboard/app.js');
const extract = name => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};
const ring = (count = 64) => Array.from({ length: count / 8 }, (_, f) =>
  events(Array.from({ length: 8 }, (_, i) => item(f * 8 + i + 1, { replay: true }))));

// Native answers every SUB with full + base + its 64-event ring replay (persistent_agent_notify.hpp).
class NativeLikeHub extends FakeTransport {
  subscribe(id, token = null) {
    super.subscribe(id, token);
    if (this.answerOnSub) this.answer = [full(11, { hp: [10, 10] }, epoch, id), base({ cid: id, replay: 64, older: 36 }), ...ring()];
  }
}
function rig() {
  const transport = new NativeLikeHub(), relay = new PaNotifyRelay({ transport });
  let reads = 0;
  const broker = new StateSseBroker({ relay, changeCheckMs: 600000, heartbeatMs: 600000,
    loadState: async () => { reads++; throw Error('DB/API forbidden'); } });
  broker.applySettings({ delta: true });
  function open(extra = {}) {
    const response = Object.assign(new EventEmitter(), { frames: [], writeHead() {},
      write(frame) { this.frames.push(frame); return true; }, end() {} });
    broker.subscribe({ response, accountId: 2000001, characterId: 150001, optIn: true, token: 'page.a',
      request: { url: '/api/state-stream?view=lean&combat=base&delta=1' }, ...extra });
    return response;
  }
  return { transport, relay, broker, open, reads: () => reads,
    close() { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop(); } };
}
const combatFrames = response => response.frames.filter(f => f.includes('event: combat\n'))
  .map(f => JSON.parse(f.match(/^data: (.+)$/m)[1]));

test('connect: the relay forwards base but never the Native ring replay (first packet carries no history)', t => {
  const h = rig();
  try {
    h.transport.answerOnSub = true;
    const response = h.open();
    for (const frame of h.transport.answer) h.transport.emit(frame);
    const combat = combatFrames(response);
    const replayed = combat.flatMap(f => f.ev ?? []).filter(e => e.replay === true).length;
    const bytes = response.frames.reduce((sum, f) => sum + Buffer.byteLength(f), 0);
    const combatBytes = response.frames.filter(f => f.includes('event: combat\n')).reduce((sum, f) => sum + Buffer.byteLength(f), 0);
    t.diagnostic(JSON.stringify({ evidence: 'OFFLINE_CONNECT_FIRST_PACKET', frames: response.frames.length, bytes, combatBytes, replayed }));
    assert.equal(replayed, 0, 'no replayed (historical) combat event reaches the browser');
    assert.deepEqual(combat.map(f => f.k), ['base'], 'only the live start marker');
    h.transport.emit(events([item(65)]));
    assert.deepEqual(combatFrames(response).at(-1).ev.map(e => e.cs), [65], 'live events still pass');
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});

test('a frame mixing the replay tail and the first live event keeps only the live event', () => {
  const h = rig();
  try {
    const response = h.open();
    h.transport.emit(base({ replay: 2 }));
    h.transport.emit(events([item(1, { replay: true }), item(2, { replay: true }), item(3)]));
    assert.deepEqual(combatFrames(response).map(f => [f.k, f.ev?.map(e => e.cs)]), [['base', undefined], ['ev', [3]]]);
  } finally { h.close(); }
});

test('a same-token reconnect never asks Native to replay combat again (no extra SUB)', () => {
  const h = rig();
  try {
    h.open();
    h.open({ resume: true });
    assert.equal(h.transport.calls.filter(c => c[0] === 'SUB').length, 1);
    assert.equal(typeof h.relay.resubscribeCombat, 'undefined', 'the combat re-SUB path is retired');
  } finally { h.close(); }
});

class Node extends EventEmitter {
  children = []; dataset = {}; textContent = ''; className = ''; clientHeight = 100; scrollTop = 0; scrollSets = 0;
  classList = { add() {}, contains: () => false, toggle() {} };
  get scrollHeight() { return this.children.length * 10; }
  addEventListener(type, fn) { this.on(type, fn); }
  scrollTo(top) { this.scrollTop = top; this.emit('scroll'); }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  insertBefore(node, reference) { node.parent = this; this.children.splice(this.children.indexOf(reference), 0, node); }
  replaceChildren() { this.children = []; }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0]; }
  get lastElementChild() { return this.children.at(-1); }
  querySelector(selector) { return selector === 'span' ? this.children[1] : null; }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
}
function browser() {
  const sources = [], log = new Node(), nodes = { '#log': log, '#logLatency': new Node(), '#damageFloatLayer': new Node() };
  // Count every programmatic scroll of the LOG; a real assignment also fires a scroll event.
  let top = 0;
  Object.defineProperty(log, 'scrollTop', { get: () => top, set(value) { top = Math.max(0, Math.min(value, log.scrollHeight - log.clientHeight)); log.scrollSets++; } });
  class Source {
    listeners = new Map(); readyState = 1;
    constructor(url) { this.url = url; sources.push(this); }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    emit(type, data) { this.listeners.get(type)?.({ data: JSON.stringify(data) }); }
    close() { this.readyState = 2; }
  }
  const c = vm.createContext({ console, createCombatLog, combatEventLine, URLSearchParams, Date, Promise,
    EventSource: Source, setTimeout, clearTimeout, document: { hidden: false, createElement: () => new Node() },
    performance: { now: () => 1 }, $: key => nodes[key] });
  vm.runInContext(read('ops/ro-stack/dashboard/native-log-presentation.js'), c);
  const start = app.indexOf('const nativeLogPresentationState =');
  const presentation = app.slice(start, app.indexOf('function shouldRenderPlayerLog(', start))
    .replace(/import\('\/combat-log-push\.mjs\?v=[^']*'\)/, 'Promise.resolve({ createCombatLog, combatEventLine })');
  const optional = name => app.includes(`function ${name}(`) ? extract(name) : '';
  vm.runInContext(`
    const window = globalThis, authenticated = true, nativeCombatEventIds = new Set(), damageAccumulation = new Map();
    let eventLines = [], nativeLogCharacterId = 150001, nativeLogGeneration = 1, nativeLogMap = 'prt_fild08', nativeLogGroup = '';
    let nativeLogSyncedAt = 0, nativeLogOccurredAt = 0, eventCursor = null, gameplayLogCursor = null;
    let gameplayStatusKey = null, nativeCombatEventId = '0', lastEventAt = 0, eventPollFailures = 0;
    const eventClass = () => '', localize = x => x, mapDisplayName = x => x, shouldRenderPlayerLog = () => true;
    const playInterfaceEventSound = () => {}, requestAnimationFrame = () => {}, presentCombatEvent = () => {};
    const monsterDisplayName = () => '波利', localizedItemDisplayName = () => '道具';
    ${presentation}
    ${extract('renderEventDelta')}
    let stateStream = null, stateStreamInterest = null, stateStreamSeenAt = 0, inventoryLoading = false, pushApplyFailed = false;
    const stateStreamSession = { isTaken: () => false, connect: () => ({ token: 'page.a', resume: false }) };
    const stateStreamWaiting = { expireIfDue: () => false, waiting: () => true };
    const stateStreamResubscribe = { waiting: () => false };
    const connectionLock = { isLocked: () => false, isExpired: () => false };
    const stateDeltaClient = { lastId: () => null, lastCid: () => null, handle() { throw Error('combat bypasses state'); } };
    const currentWebInterest = () => 'combat', webViewerId = 'fixture', ObservationInterest = { NO_WEB: 'none' };
    const setInventoryLoading = () => {};
    ${extract('closeStateStream')}
    ${optional('requestCombatBase')}
    ${extract('openStateStream')}
    openStateStream();
    this.gameplay = lines => renderEventDelta(lines);
  `, c);
  const settle = async () => { await vm.runInContext('combatLogReady', c); await Promise.resolve(); };
  const rows = () => log.children.filter(n => n.dataset.combatEventId);
  return { c, sources, log, rows, async send(frame) { sources.at(-1).emit('combat', frame); await settle(); }, settle };
}

test('connect URL no longer asks for a combat base and the app has no stream-restart path for combat', () => {
  assert.doesNotMatch(app, /combat=base/);
  assert.doesNotMatch(app, /function requestCombatBase\(|requestBase:/);
  assert.doesNotMatch(read('ops/ro-stack/dashboard/combat-log-push.mjs'), /requestBase/);
});

test('history on connect is not drawn: base(replay) + replayed ring are skipped, the first live event is shown', async () => {
  const b = browser(); await b.settle();
  await b.send(base({ replay: 64, older: 36 }));
  for (const frame of ring()) await b.send(frame);
  assert.equal(b.rows().length, 0, 'no replayed row');
  assert.ok(!b.log.children.some(n => n.children[1]?.textContent === '更早紀錄未保留'), 'no history marker');
  assert.ok(!b.log.children.some(n => n.dataset.combatGap !== undefined), 'skipping history is not a gap');
  await b.send(events([item(65)]));
  assert.deepEqual(b.rows().map(n => n.dataset.combatCursor), ['65']);
  assert.equal(b.sources.length, 1);
});

test('events of an epoch without base (missed base, map restart) are shown live with no reconnect (F029)', async () => {
  const b = browser(); await b.settle();
  await b.send(events([item(40)]));
  await b.send(events([item(41)]));
  assert.deepEqual(b.rows().map(n => n.dataset.combatCursor), ['40', '41']);
  assert.ok(!b.log.children.some(n => n.dataset.combatGap !== undefined), 'live starts at its first event: no false hole');
  const other = '87654321-4321-4321-4321-cba987654321';
  await b.send(events([item(3, { eventId: `${other}:3`, cursor: '900', producerSequence: '3' })], { epoch: other }));
  assert.equal(b.rows().length, 3, 'a new epoch continues without base');
  assert.equal(b.sources.length, 1, 'no state stream restart');
});

test('an unexplained jump or an explained gap continues on the same stream with at most one marker row', async () => {
  const b = browser(); await b.settle();
  await b.send(base());
  await b.send(events([item(1)]));
  await b.send(events([item(5)]));
  await b.send(gap(6, 7));
  await b.send(events([item(8)]));
  assert.deepEqual(b.rows().map(n => n.dataset.combatCursor), ['1', '5', '8']);
  assert.equal(b.log.children.filter(n => n.dataset.combatGap !== undefined).length, 2);
  assert.equal(b.sources.length, 1, 'no state stream restart');
});

test('the push consumer has no rebuild request at all, even on repeated holes', () => {
  const rows = []; let asked = 0;
  const log = createCombatLog({ renderBatch: batch => rows.push(...batch.filter(e => e.kind === 'event')), requestBase: () => asked++ });
  const ctx = { characterId: 150001, generation: 1, taken: false };
  log.handle(events([item(2)]), ctx);
  log.handle(events([item(9)]), ctx);
  log.handle(events([item(20)]), ctx);
  assert.equal(asked, 0);
  assert.equal(rows.length, 3);
});

test('DOM keeps at most 220 rows, newest last, and follows the newest row while at the bottom', async () => {
  const b = browser(); await b.settle();
  await b.send(base());
  for (let cs = 1; cs <= 300; cs += 4) await b.send(events([0, 1, 2, 3].map(i => item(cs + i))));
  assert.ok(b.log.children.length <= 220, String(b.log.children.length));
  assert.equal(b.rows().at(-1).dataset.combatCursor, '300');
  assert.equal(b.log.scrollTop, b.log.scrollHeight - b.log.clientHeight, 'pinned to the newest row');
});

test('scrolling up pauses following (rows still arrive), scrolling back to the bottom resumes it', async () => {
  const b = browser(); await b.settle();
  await b.send(base());
  for (let cs = 1; cs <= 40; cs++) await b.send(events([item(cs)]));
  b.log.scrollTo(50); // the player reads older rows
  const sets = b.log.scrollSets;
  await b.send(events([item(41)]));
  b.c.gameplay(['位置切換：prt_fild08']);
  assert.equal(b.log.scrollSets, sets, 'neither combat nor gameplay rows move the view while paused');
  assert.equal(b.log.scrollTop, 50);
  assert.equal(b.rows().at(-1).dataset.combatCursor, '41');
  b.log.scrollTo(b.log.scrollHeight - b.log.clientHeight); // back to the bottom
  await b.send(events([item(42)]));
  assert.equal(b.log.scrollTop, b.log.scrollHeight - b.log.clientHeight, 'following resumed');
});
