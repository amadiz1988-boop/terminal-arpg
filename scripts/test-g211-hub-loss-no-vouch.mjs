// Hub transport loss must stop health heartbeats. Real broker + relay, fake hub, product timers.
// The page lock is the real combat watchdog (30 s silence + one 5 s beat), not a harness interval.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const app = playerPageSource();

function extract(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `app defines ${name}`);
  const body = app.slice(start, app.indexOf('\n}', start) + 2);
  assert.ok(body.startsWith(`function ${name}(`) && body.endsWith('}'), name);
  return body;
}

// Product constants, copied as the independent expected bound (not computed from the broker).
const HEARTBEAT_MS = 10_000;
const WATCHDOG_MS = 5_000;
const SILENCE_MS = 30_000;
const LOCK_BOUND_MS = 35_000;

function page(now) {
  let next = 0;
  const timers = new Map(), intervals = new Map(), sources = [];
  class Source {
    constructor(url) {
      this.url = url; this.readyState = 1; this.openedAt = now(); this.heard = false;
      this.listeners = new Map(); sources.push(this);
    }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    emit(type, data) { if (this.readyState !== 2) this.listeners.get(type)?.({ data: JSON.stringify(data) }); }
    close() { this.readyState = 2; this.onclose?.(); }
  }
  const c = vm.createContext({
    console, performance, URL, URLSearchParams, AbortController, EventSource: Source, fetch: 0,
    crypto: { randomUUID: () => 'page-token' },
    Date: class extends Date { static now() { return now(); } },
    document: { hidden: false, visibilityState: 'visible', addEventListener() {}, body: { children: [] } },
    window: { addEventListener() {} },
    location: { assign() {} },
    setTimeout(fn, ms) { const id = ++next; timers.set(id, { fn, at: now() + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn, ms) { const id = ++next; intervals.set(id, { fn, ms, at: now() + ms }); return id; },
    clearInterval(id) { intervals.delete(id); },
    $: () => ({ textContent: '', classList: { contains: () => false, toggle() {}, add() {}, remove() {} }, focus() {}, setAttribute() {}, removeAttribute() {} }),
  });
  loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking'], autoRequires: false, context: c});
  c.StateDelta.StateEventSource = Source;
  const src = `
    let stateStream = null, stateStreamInterest = null, stateStreamSeenAt = 0, stateStreamSeenStream = null, streamWatchdog = null;
    const stateStreamHeartbeatMs = 15000, inventoryLoading = false, authenticated = true;
    let pushApplyFailed = false;
    const policyForInterest = () => ({ statePollMs: 5000 });
    const webViewerId = 'viewer', ObservationInterest = { NO_WEB: 'none', COMBAT_PAGE: 'combat', QUEST_PAGE: 'quest' };
    let lastState = { character: { charId: 7 }, derived: { hp: 9 } };
    const currentWebInterest = () => 'combat', setInventoryLoading = () => {}, currentWebViewMode = () => 'game', refresh = async () => {};
    const applyPushed = (body) => { lastState = body; return true; };
    const stateStreamSession = StateDelta.createStreamSession(() => 'page-token');
    ${extract('stateStreamHealthy')}
    ${extract('minimapPushLive')}
    const connectionLock = StateDelta.createConnectionLock({ isVisible: () => true, onChange() {}, onTimeout() {} });
    const stateStreamResubscribe = StateDelta.createResubscriber({ reopen: () => openStateStream(), isVisible: () => true });
    ${extract('connectionDropped')}
    const stateDeltaClient = StateDelta.createDeltaClient({ getState: () => lastState,
      apply: p => { lastState = { ...lastState, derived: { ...lastState.derived, ...p.derived } }; },
      fullState: p => { lastState = p; }, reconnect() {} });
    ${app.slice(app.indexOf('const stateStreamWaiting ='), app.indexOf('// A dropped push stream locks'))}
    ${extract('closeStateStream')}
    ${extract('closeStateStreamTemporarily')}
    ${extract('openStateStream')}
    ${extract('restartStatePolling')}
    restartStatePolling({ loadQuest: false });
    stateStream.heard = true;
    stateStreamSeenAt = Date.now();
    this.locked = () => connectionLock.isLocked();
    this.live = minimapPushLive;
  `;
  vm.runInContext(src, c);
  return {
    c, source: () => sources.at(-1),
    due(t) {
      for (const [id, timer] of [...timers]) if (timer.at <= t && timers.delete(id)) timer.fn();
      for (const interval of intervals.values()) while (interval.at <= t) { interval.at += interval.ms; interval.fn(); }
    },
  };
}

function harness() {
  const origin = 1_700_000_000_000;
  let clock = origin;
  const at = () => clock;
  const beats = [];
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  globalThis.setInterval = (fn, ms) => { beats.push({ fn, ms, next: clock + ms }); return realSetInterval(fn, 60_000); };
  globalThis.clearInterval = (id) => { realClearInterval(id); };
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: at });
  const heartbeats = [];
  const broker = new StateSseBroker({ relay, clock: at, log() {} });
  broker.applySettings({ enabled: true, delta: true });
  const view = page(at);
  const response = Object.assign(new EventEmitter(), {
    destroyed: false, writableEnded: false, writableLength: 0,
    socket: { destroyed: false, setKeepAlive() {}, setNoDelay() {} },
    writeHead() {},
    end() { this.writableEnded = true; },
    write(frame) {
      const text = String(frame);
      const type = text.match(/^event: (.+)$/m)?.[1];
      const data = text.match(/^data: (.+)$/m)?.[1];
      if (type === 'heartbeat') heartbeats.push({ at: at(), data: data ? JSON.parse(data) : null });
      if (type && data) view.source()?.emit(type, JSON.parse(data));
      return true;
    },
  });
  const step = (ms) => {
    clock += ms;
    view.due(clock);
    for (const beat of beats) while (beat.next <= clock) { beat.next += beat.ms; beat.fn(); }
  };
  const restore = () => { globalThis.setInterval = realSetInterval; globalThis.clearInterval = realClearInterval; };
  return { at, relay, broker, view, response, transport, heartbeats, step, restore };
}

test('a live hub keeps the 10 s health heartbeat', { timeout: 20_000 }, (t) => {
  const h = harness();
  t.after(h.restore);
  h.transport.up(true);
  assert.equal(h.broker.subscribe({ response: h.response, accountId: 1, characterId: 7, token: 'page-token', optIn: true }), true);
  h.transport.emit(full(1, { hp: [4, 10], phase: 'AUTO_FARM' }));
  h.step(HEARTBEAT_MS);
  h.step(HEARTBEAT_MS);
  assert.equal(h.relay.healthy, true);
  assert.equal(h.heartbeats.length, 2, 'two product heartbeats while the hub stays up');
  assert.equal(h.view.c.locked(), false, 'a live hub does not lock the combat page');
  assert.ok(h.heartbeats.every((beat) => beat.data.epoch !== undefined), 'a live heartbeat still carries the mirror');
});

test('hub loss sends no further health heartbeat and the combat page locks by 35 s', { timeout: 20_000 }, (t) => {
  const h = harness();
  t.after(h.restore);
  h.transport.up(true);
  assert.equal(h.broker.subscribe({ response: h.response, accountId: 1, characterId: 7, token: 'page-token', optIn: true }), true);
  h.transport.emit(full(1, { hp: [4, 10], phase: 'AUTO_FARM' }));
  h.step(HEARTBEAT_MS);
  h.transport.emit(full(2, { hp: [5, 10], phase: 'AUTO_FARM' }));
  h.step(1_000);
  assert.ok(h.heartbeats.length >= 1, 'one heartbeat landed before the cut');
  assert.equal(h.view.c.locked(), false);
  const before = h.heartbeats.length;
  h.transport.up(false);
  assert.equal(h.relay.healthy, false);

  let lockedAt = null;
  for (let elapsed = 1_000; elapsed <= 80_000; elapsed += 1_000) {
    h.step(1_000);
    if (lockedAt === null && h.view.c.locked()) lockedAt = elapsed;
  }
  const after = h.heartbeats.length - before;
  assert.equal(after, 0, `hub loss must not vouch another health heartbeat, saw ${after}`);
  assert.equal(h.view.source().readyState, 1, 'hub loss does not close the stream');
  assert.ok(lockedAt !== null && lockedAt <= LOCK_BOUND_MS, `combat lock ${lockedAt} ms, bound ${LOCK_BOUND_MS}`);
  assert.ok(lockedAt > SILENCE_MS - WATCHDOG_MS && lockedAt <= SILENCE_MS + WATCHDOG_MS,
    `lock stays inside the existing silence plus one watchdog beat, saw ${lockedAt}`);
});
