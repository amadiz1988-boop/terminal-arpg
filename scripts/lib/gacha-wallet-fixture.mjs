// Browser boundaries only: load the complete gacha module graph, then deliver Native state frames.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {full, delta} from '../g211-notify-fixtures.mjs';
import {browserRecoveryFixture} from './browser-recovery-fixture.mjs';
import {gachaScript, pageShell} from './service-page-source.mjs';
const base = new URL('../../ops/ro-stack/dashboard/', import.meta.url);

export async function gachaPageFixture({entry, commandId, observe = false} = {}) {
  let serial = 0;
  const timers = new Map(), streams = [], requests = [];
  const setTimer = (fn, ms) => {const id = ++serial; timers.set(id, {fn, ms}); return id;};
  const drain = async () => {for (let n = 0; n < 12; n++) await Promise.resolve();};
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
  shared.storage.removeItem = key => {shared.data.delete(key);};
  class Source {
    constructor(url) {this.url = url; this.readyState = 1; this.listeners = new Map(); streams.push(this);}
    addEventListener(type, callback) {this.listeners.set(type, callback);}
    emit(type, data) {if (this.readyState !== 2) this.listeners.get(type)?.({data: JSON.stringify(data)});}
    close() {this.closed = true; this.readyState = 2;}
  }
  const snapshot = entry ?? {accountId: 8, charId: 7, consistent: true, revision: 10, map: 'g8l_hub', onHub: true, available: false,
    native: {revision: 10, wallet: {balance: 100}, admission: {service_gacha_draw: false}}};
  const fetcher = async url => {
    url = String(url); requests.push(url);
    let data;
    if (url === '/api/gacha') data = snapshot;
    else if (url === '/api/preferences') data = {preferences: {}};
    else if (url.endsWith('/gods/pools.json')) data = {machines: {refine: {label: '精鍊', prizes: []}}, shared: []};
    else if (url.endsWith('/gods/manifest-r2.json')) data = {machines: [{name: '轉蛋', idleFocus: [0.5, 0.5]}], timeline: {}};
    else if (url.endsWith('/exchange/manifest.json')) data = {scene: {name: '兌換', idleFocus: [0.5, 0.5]}};
    else if (!url.startsWith('/api/')) data = {};
    else throw Error('unexpected wallet request ' + url);
    return new Response(JSON.stringify(data), {headers: {'content-type': 'application/json'}});
  };
  const c = vm.createContext({console, structuredClone, URL, URLSearchParams, AbortController, Headers, TextDecoder, TextEncoder, Response, Event, EventTarget,
    crypto: {randomUUID: () => commandId ?? 'wallet-' + (++serial)}, setTimeout: setTimer, clearTimeout: id => timers.delete(id),
    setInterval: setTimer, clearInterval: id => timers.delete(id), requestAnimationFrame() {}, innerWidth: 1280, innerHeight: 720, Audio: Element, document, window,
    addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window),
    localStorage: shared.storage, sessionStorage: shared.storage, navigator: {locks: shared.locks}, fetch: fetcher, EventSource: Source,
    location: {pathname: '/poc/gacha-v1/live.html', search: '', assign() {}}});
  window.location = c.location;
  const modules = new Map();
  // The page program at module level on this fixture's document; the push is the real connection of service-push.mjs.
  c.page_ = {shell: pageShell(), query: '', LIVE: true, onClose() {}};
  const pageSource = (key, source) => key !== new URL('poc/gacha-v1/app.js', base).href ? source :
    "import {connectServicePush} from '../../service-push.mjs';\n" + source.match(/^import .*;\r?$/gm).join('\n') + '\n' + gachaScript(source);
  function moduleFor(url) {
    const clean = new URL(url); clean.search = ''; clean.hash = ''; const key = clean.href;
    // Expose live bindings for RV67 observation only; execute the complete, unmodified controller and all imports.
    const expose = observe && key === new URL('poc/gacha-v1/app.js', base).href
      ? '\nexport {client, liveScope, liveEntry, busy, liveTransaction, refreshEntry, loadGachaPage};' : '';
    if (!modules.has(key)) modules.set(key, new vm.SourceTextModule(pageSource(key, readFileSync(clean, 'utf8')) + expose, {context: c, identifier: key,
      initializeImportMeta(meta) {meta.url = key;}, importModuleDynamically: async (spec, ref) => {
        const m = moduleFor(new URL(spec, ref.identifier)); if (m.status === 'unlinked') await m.link(link); if (m.status === 'linked') await m.evaluate(); return m;
      }}));
    return modules.get(key);
  }
  const link = (spec, ref) => moduleFor(new URL(spec, ref.identifier));
  const load = async relative => {const m = moduleFor(new URL(relative, base)); if (m.status === 'unlinked') await m.link(link); await m.evaluate(); return m.namespace;};
  await load('state-delta.js'); await load('command-tracking.js'); await load('state-delta-commands.js'); await load('state-delta-view.js'); await load('ro-asset-resolver.js'); // the game page has it before the panel opens
  c.StateDelta.StateEventSource = Source;
  const ctx = await load('poc/gacha-v1/app.js'); await drain(); await drain();
  if (observe) await ctx.loadGachaPage(); // RV67 begins after the real bootstrap, never during automatic pending recovery.
  const balance = () => node('#wallet').children.find(child => child.tagName === 'SPAN')?.textContent;
  return {ctx, context: c, snapshot, balance, streams, requests, node, drain, bus: c.StateDelta.commands,
    client: ctx.client, reveals: node('#stageHost').children,
    // The old RV67 rig tracked command-observer deadlines separately from transport watchdogs.
    get timers() {return new Map([...timers].filter(([, task]) => task.ms === 15000));},
    fire() {const pending = [...timers]; for (const [id, task] of pending) if (task.ms === 15000) {timers.delete(id); task.fn();}},
    abort() {window.dispatchEvent(new Event('pagehide'));},
    stop() {this.abort(); c.CommandTracking?.cancelAll();}};
}

export async function walletScenario() {
  const h = await gachaPageFixture();
  const {snapshot, balance, streams, requests, drain} = h;
  try {
    for (let n = 0; n < 1000 && (streams.length !== 1 || balance() !== '100'); n++) await Promise.resolve();
    assert.equal(streams.length, 1);
    assert.equal(balance(), '100', 'initial snapshot fills wallet before Native arrives');
    const reads = requests.length, stream = streams[0];
    const send = async (type, frame) => {stream.emit(type, frame); await drain(); assert.equal(requests.length, reads, 'wallet frames add zero requests');};
    await send('full', full(1, {wallet: 1234}));
    assert.equal(balance(), (1234).toLocaleString(), 'wallet full updates the displayed balance');
    await send('delta', delta(2, {wallet: 42}));
    assert.equal(balance(), '42', 'wallet delta updates the displayed balance');
    await send('delta', delta(3, {hp: [70, 100]}));
    assert.equal(balance(), '42', 'a frame without wallet preserves the balance');
    await send('delta', delta(4, {wallet: 0}));
    assert.equal(balance(), '0', 'zero wallet is a value, not a missing balance');
    await send('delta', delta(3, {wallet: 999}));
    assert.equal(balance(), '0', 'old seq cannot overwrite the wallet');
    await send('delta', {...delta(5, {wallet: 999}), cid: 99});
    assert.equal(balance(), '0', 'another character cannot overwrite the wallet');
    await send('service', {serviceKind: 'GACHA', snapshot: {...snapshot, native: {...snapshot.native, revision: 11, wallet: {balance: 999}}}});
    assert.equal(balance(), '0', 'a later SQL service snapshot cannot overwrite a pushed wallet');
    return {full: 1234, delta: 42, zero: 0, unrelatedPreserved: true, staleIgnored: true, foreignIgnored: true, snapshotIgnored: true, extraRequests: requests.length - reads};
  } finally {h.stop();}
}
