// Browser boundaries only; service entries and recovery state machines run unchanged in a VM module graph.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {full} from '../g211-notify-fixtures.mjs';
import {browserRecoveryFixture} from './browser-recovery-fixture.mjs';
import { playerPageSource } from './player-page-source.mjs';
const base = new URL('../../ops/ro-stack/dashboard/', import.meta.url);

export async function recoveryScenario(caller, scenario = 'silence') {
  let now = 1_700_000_000_000, serial = 0, scheduled = 0;
  const timers = new Map(), streams = [], navigations = [], requests = [], states = [];
  const setTimer = (fn, ms = 0, interval = false) => {
    scheduled++;
    const id = ++serial; timers.set(id, {fn, at: now + ms, ms, interval}); return id;
  };
  const drain = async () => {for (let n = 0; n < 12; n++) await Promise.resolve();};
  const advance = async ms => {
    const until = now + ms;
    for (let n = 0; ; n++) {
      assert.ok(n < 500, 'bounded recovery timers');
      const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at; timers.delete(next[0]);
      if (next[1].interval) timers.set(next[0], {...next[1], at: now + next[1].ms});
      next[1].fn(); await drain();
    }
    now = until; await drain();
  };
  class Element extends EventTarget {
    constructor(tag = 'div') {
      super(); this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.style = {setProperty(){}};
      this.inert = false; this.hidden = false; this.paused = true; this.textContent = '';
      const classes = new Set(); this.classList = {contains: k => classes.has(k), add: k => classes.add(k), remove: k => classes.delete(k),
        toggle(k, v) {const on = v ?? !classes.has(k); if (on) classes.add(k); else classes.delete(k); return on;}};
    }
    append(...nodes) {this.children.push(...nodes);} appendChild(node) {this.append(node); return node;}
    replaceChildren(...nodes) {this.children = nodes;} setAttribute() {} removeAttribute() {} getAttribute() {return null;}
    querySelectorAll() {return [];} contains() {return false;} focus() {} play() {return Promise.resolve();} pause() {this.paused = true;}
    getBoundingClientRect() {return {top: 0, left: 0, width: 100, height: 100};}
  }
  const nodes = new Map(), node = key => {if (!nodes.has(key)) nodes.set(key, new Element()); return nodes.get(key);};
  const document = Object.assign(new EventTarget(), {hidden: false, visibilityState: 'visible', body: new Element('body'), documentElement: new Element('html'),
    querySelector: node, querySelectorAll: () => [], createElement: tag => new Element(tag)});
  const window = new EventTarget(), shared = browserRecoveryFixture();
  class Source {
    constructor(url) {this.url = url; this.readyState = 1; this.listeners = new Map(); streams.push(this);}
    addEventListener(type, callback) {this.listeners.set(type, callback);}
    emit(type, data, raw = false) {if (this.readyState !== 2) this.listeners.get(type)?.({data: raw ? data : JSON.stringify(data)});}
    close() {this.readyState = 2;}
  }
  const snapshot = {accountId: 8, charId: 7, consistent: true, revision: 10, map: 'g8l_hub', onHub: true, available: false,
    native: {revision: 10, wallet: {balance: 100}, admission: {service_gacha_draw: false}},
    mail: [], attachments: [], items: {}, market: [], myListings: [], orders: [], myOrders: [], inventory: [], watches: [], watchListings: [], watchOrders: []};
  const fetcher = async url => {
    url = String(url); requests.push(url);
    let data;
    if (url === '/api/gacha' || url.startsWith('/api/auction/snapshot?')) data = snapshot;
    else if (url === '/api/preferences') data = {preferences: {}};
    else if (url.endsWith('/gods/pools.json')) data = {machines: {refine: {label: '精鍊', prizes: []}}, shared: []};
    else if (url.endsWith('/gods/manifest-r2.json')) data = {machines: [{name: '轉蛋', idleFocus: [0.5, 0.5]}], timeline: {}};
    else if (url.endsWith('/exchange/manifest.json')) data = {scene: {name: '兌換', idleFocus: [0.5, 0.5]}};
    else if (!url.startsWith('/api/')) data = {};
    else throw Error('unexpected recovery request ' + url);
    return new Response(JSON.stringify(data), {headers: {'content-type': 'application/json'}});
  };
  const math = Object.create(Math); math.random = () => 0;
  const c = vm.createContext({console, structuredClone, URL, URLSearchParams, AbortController, Headers, TextDecoder, TextEncoder, Response, Event, EventTarget,
    crypto: {randomUUID: () => 'recovery-' + (++serial)}, Math: math, Date: class extends Date {static now() {return now;}},
    setTimeout: setTimer, clearTimeout: id => timers.delete(id), setInterval: (fn, ms) => setTimer(fn, ms, true), clearInterval: id => timers.delete(id),
    requestAnimationFrame() {}, innerWidth: 1280, innerHeight: 720, Audio: Element, document, window, $: node,
    addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window),
    localStorage: shared.storage, sessionStorage: shared.storage, navigator: {locks: shared.locks}, fetch: fetcher, EventSource: Source,
    location: {pathname: '/poc/' + caller + '-v1/live.html', search: '', assign: url => navigations.push(url)}});
  window.location = c.location;
  const modules = new Map();
  function moduleFor(url) {
    const clean = new URL(url); clean.search = ''; clean.hash = ''; const key = clean.href;
    if (!modules.has(key)) modules.set(key, new vm.SourceTextModule(readFileSync(clean, 'utf8'), {context: c, identifier: key,
      initializeImportMeta(meta) {meta.url = key;}, importModuleDynamically: async (spec, ref) => {
        const m = moduleFor(new URL(spec, ref.identifier)); if (m.status === 'unlinked') await m.link(link); if (m.status === 'linked') await m.evaluate(); return m;
      }}));
    return modules.get(key);
  }
  const link = (spec, ref) => moduleFor(new URL(spec, ref.identifier));
  const load = async relative => {const m = moduleFor(new URL(relative, base)); if (m.status === 'unlinked') await m.link(link); await m.evaluate(); return m.namespace;};
  await load('state-delta.js'); await load('command-tracking.js'); await load('state-delta-commands.js'); await load('state-delta-view.js');
  c.StateDelta.StateEventSource = Source;
  let stop, locked;
  if (caller === 'main') {
    const app = playerPageSource();
    const ast = ts.createSourceFile('app.js', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const names = new Set(['stateStreamHealthy', 'closeStateStream', 'closeStateStreamTemporarily', 'connectionDropped', 'reopenStateStream', 'openStateStream', 'restartStatePolling']);
    const variables = new Set(['CONNECTION_LOCK_DEADLINE_MS', 'stateStreamWaiting', 'stateStreamResubscribe']);
    const selected = ast.statements.filter(s => ts.isFunctionDeclaration(s) ? names.has(s.name?.text) :
      ts.isVariableStatement(s) ? s.declarationList.declarations.some(d => variables.has(d.name.getText(ast))) :
      ts.isExpressionStatement(s) && ts.isBinaryExpression(s.expression) && s.expression.left.getText(ast) === 'connectionLock');
    c.paintConnectionLock = ({locked: value}) => {node('#game').inert = value;};
    vm.runInContext(`
      let stateStream = null, stateStreamInterest = null, stateStreamSeenAt = 0, stateStreamSeenStream = null, connectionLock = null;
      const stateStreamHeartbeatMs = 15000, webViewerId = 'fixture', ObservationInterest = {NO_WEB:'none', QUEST_PAGE:'quest'};
      let lastState = {character:{charId:7}}, pushApplyFailed = false, inventoryLoading = false, streamWatchdog = null;
      const authenticated = true, currentWebInterest = () => 'combat', policyForInterest = () => ({statePollMs:5000});
      const setInventoryLoading = () => {}, stateStreamSession = StateDelta.createStreamSession(() => crypto.randomUUID());
      const stateDeltaClient = StateDelta.createDeltaClient({getState:()=>lastState, apply:p=>{lastState={...lastState,...p};},fullState:p=>{lastState=p;},reconnect:()=>{}});
      ${selected.map(s => s.getText(ast)).join('\n')}
      this.control = {stop:()=>{closeStateStream();clearInterval(streamWatchdog);stateStreamResubscribe.reset();connectionLock.restored();},isLocked:()=>connectionLock.isLocked()};
      restartStatePolling({loadQuest:false});
    `, c);
    stop = c.control.stop; locked = c.control.isLocked;
  } else if (caller === 'combat') {
    await load('poc/minimap-live-combat/readonly-live-adapter.js');
    const adapter = c.minimapLiveReadonlyAdapter.createLiveReadOnlyAdapter({onState: state => states.push(state.status)});
    await adapter.start(7); stop = adapter.stop; locked = () => ['WAITING', 'LOADING'].includes(adapter.getState().status);
  } else if (caller === 'service') {
    const {connectServicePush} = await load('service-push.mjs');
    const control = connectServicePush({characterId: 7}); stop = control.stop; locked = control.isLocked;
    if (scenario === 'cost') {
      const controls = [control];
      for (let n = 1; n < 1000; n++) controls.push(connectServicePush({characterId: 7}));
      const openTimers = timers.size, openScheduled = scheduled;
      for (const stream of streams) stream.emit('full', full(1, {map: 'g8l_hub', x: 19, y: 16}));
      const fullTimers = timers.size, fullScheduled = scheduled;
      for (const item of controls) item.stop();
      assert.equal(streams.length, 1000, 'one existing SSE per viewer');
      assert.equal(openTimers, 1000, 'one existing silence timer per viewer at open');
      assert.equal(fullTimers, 1000, 'full replaces silence timer rather than adding another');
      assert.equal(openScheduled, 1000); assert.equal(fullScheduled, 2000);
      assert.equal(requests.length, 0, '1000 viewers add zero HTTP or SQL reads');
      assert.equal(timers.size, 0, '1000 stopped viewers leave zero timers');
      return {caller, scenario, viewers: 1000, openTimers, fullTimers, openScheduled, fullScheduled, requests: requests.length, activeAfterStop: timers.size};
    }
  } else {
    await load('poc/' + caller + '-v1/' + (caller === 'gacha' ? 'app.js' : 'live-bootstrap.mjs'));
    await drain();
    stop = () => {if (caller === 'gacha') node('#closeBtn').onclick(); else window.AUCTION_LIVE.close();};
    locked = () => node(caller === 'gacha' ? '#win' : '#auction').inert;
  }
  try {
    await drain(); assert.equal(streams.length, 1, 'real caller opens one stream');
    let initial = streams[0]; initial.emit('full', full(1, {map: 'g8l_hub', x: 19, y: 16})); await drain();
    assert.equal(locked(), false, 'accepted full unlocks caller');
    if (scenario === 'restored-disconnect') {
      for (const type of ['pagehide', 'pageshow']) window.dispatchEvent(Object.assign(new Event(type), {persisted: true}));
      await drain(); initial = streams.at(-1);
      initial.emit('full', full(1, {map: 'g8l_hub', x: 19, y: 16})); await drain();
      assert.equal(locked(), false, 'BFCache restore accepts a fresh baseline');
    }
    const reads = requests.length;
    if (scenario === 'valid-receive' || scenario === 'itemfacts-receive') {
      await advance(20000);
      if (scenario === 'itemfacts-receive') initial.emit('itemfacts', {v: 1, t: 'itemfacts', items: [{id: 501, name: '紅色藥水'}]});
      else initial.emit('heartbeat', {timestamp: now});
      await advance(20000); assert.equal(locked(), false, 'valid transport frame refreshes silence');
      await advance(10000);
    } else if (scenario === 'foreign-receive') {
      await advance(20000); initial.emit('command', {characterId: 99, command: {}}); await advance(10000);
    } else if (scenario === 'malformed-receive' && caller === 'main') {
      await advance(20000); initial.emit('heartbeat', '{', true); await advance(10000);
    } else if (scenario === 'disconnect' || scenario === 'restored-disconnect') {initial.onerror({}); await drain();}
    else await advance(30000);
    assert.equal(locked(), true, 'shared 30s silence locks caller');
    const lostAt = now;
    await advance(29999);
    assert.deepEqual(navigations, [], 'recovery is a separate full 30s window');
    assert.notEqual(states.at(-1), 'COMBAT_STREAM_DISCONNECTED', 'combat deadline not early');
    await advance(1);
    if (caller === 'combat') {
      assert.equal(states.at(-1), 'COMBAT_STREAM_DISCONNECTED', 'combat timeout belongs to host');
      assert.deepEqual(navigations, [], 'embedded combat never navigates');
    } else assert.deepEqual(navigations, ['/?disconnected=1'], 'full page timeout has disconnected marker');
    assert.equal(requests.length, reads, 'recovery adds no HTTP reads or writes');
    const expiredStreams = streams.length; await advance(120000);
    assert.equal(streams.length, expiredStreams, 'deadline cancels all reconnects even for embedded caller');
    assert.ok(streams.every(stream => stream.readyState === 2), 'deadline closes expired transport');
    stop(); const count = streams.length, afterStop = [...navigations]; await advance(120000);
    assert.equal(streams.length, count, 'stop cancels reconnect'); assert.deepEqual(navigations, afterStop, 'stop has no late navigation');
    return {caller, scenario, lostAt, streams: count, requests: requests.length, scheduled, activeAfterStop: timers.size};
  } finally {stop(); c.CommandTracking?.cancelAll();}
}
