// The gacha page through the whole push chain, for the fixtures: FakeHub (N1 model) → PaNotifyRelay → StateSseBroker (+ gacha-push.mjs)
// → SSE text → service-push.mjs → the real gacha-v1/app.js in a vm → the real gacha-media readGachaEntry on the page's GET /api/gacha.
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {PaNotifyRelay} from '../../ops/ro-stack/pa-notify-relay.mjs';
import {FakeHub} from '../g211-notify-fixtures.mjs';
import * as media from '../../ops/ro-stack/gacha-media.mjs';
import * as gacha from '../../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import {connectServicePush} from '../../ops/ro-stack/dashboard/service-push.mjs';
import {readJson} from '../../ops/ro-stack/dashboard/http-read.mjs';
import {commandAdmissionRefused} from '../../ops/ro-stack/dashboard/command-post.mjs';
import {commandOutcome, isTerminalOutcome, COMMAND_OUTCOME_TEXT} from '../../ops/ro-stack/dashboard/command-outcome.mjs';
import {itemNameOf} from '../../ops/ro-stack/dashboard/item-name.mjs';
import {waitPastDeadline, waitJoinPastDeadline} from '../../ops/ro-stack/dashboard/command-wait.mjs';
import {createServiceSnapshots} from '../../ops/ro-stack/persistent-agent/service-snapshots.mjs';
import '../../ops/ro-stack/dashboard/state-delta.js';
import {gachaScript, pageShell} from './service-page-source.mjs';
const {StateSseBroker} = await import(process.env.G211_STATE_SSE ?? '../../ops/ro-stack/state-sse.mjs');
const {attachGachaPush} = await import(process.env.G211_GACHA_PUSH ?? '../../ops/ro-stack/persistent-agent/gacha-push.mjs');
const source = readFileSync(process.env.G211_GACHA_APP ?? new URL('../../ops/ro-stack/dashboard/poc/gacha-v1/app.js', import.meta.url), 'utf8');
export const flush = async (n = 24) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
// The resubscriber's backoff timer is the only short one (the connection lock is 30 s, the silence watchdog 45 s).
export const fireRetry = (timers) => { for (const t of [...timers].filter((x) => x.ms <= 2000)) { timers.delete(t); t.fn(); } };

const reply = (data, status = 200) => ({ok: status < 400, status, json: async () => data});
function node(tag = 'div', text = '') {
  return {tag, textContent: text, children: [], dataset: {}, style: {setProperty() {}}, classList: {contains: () => false, toggle() {}, add() {}, remove() {}},
    append(...v) { this.children.push(...v); }, replaceChildren(...v) { this.children = v; }, setAttribute() {}, addEventListener() {},
    querySelectorAll: () => [], querySelector: () => null, getBoundingClientRect: () => ({top: 0, right: 0}), play: async () => {}, paused: true};
}
const machines = Object.fromEntries(['refine', 'head_top_a', 'head_top_b', 'head_mid', 'head_low', 'multi', 'garment'].map((id) =>
  [id, {available: true, prices: {1: 5, 10: 50}, admission: {1: true, 10: true}, reason: null, tenReason: null}]));
export const nativeModel = (rev, gen = 3) => ({available: true, charId: 7, accountId: 8, revision: rev, inventoryGeneration: gen, machines, inventory: [],
  admission: {service_gacha_draw: true, service_gacha_redeem: true}, wallet: {itemId: 60000, balance: 5}});

// svc false: a Native without the content channel (no svcsnap): the server answers each hint with `lost` and the page reads once.
// svc true: h.content(body) / h.contentLost() send what Native's svcsnap frame carries. post(url, body) answers the page's commands.
// The page as in fix7 (real app.js in a vm, DOM stubbed) but wired to the real push chain and the real server-side entry reader.
export function chain({enabled = true, page = 'gacha', failRead = null, svc = false, f = {}, post = null, kafra = null, catalog = {}, readCommand = null, arrival = null, abandon = async () => { throw Error('network'); }, stored = null, busTimers = {}, clock = Date.now, live = {map: 'pay_dun00', revision: 5}, native = null} = {}) {
  const hub = new FakeHub({f: {map: 'pay_dun00', phase: 'AUTO_FARM', mode: 'PERSISTENT_AUTO_FARM', rev: 5, hp: [10, 10], ...f}});
  const transport = hub.connect(), relayTimers = new Map(), relay = new PaNotifyRelay({transport, setTimer: (fn, ms) => { const t = {fn, ms}; relayTimers.set(t, t); return t; }, clearTimer: (t) => relayTimers.delete(t)});
  if (svc) transport.svc = true;
  transport.up();
  const logs = [], bus = globalThis.StateDelta.createCommandBus(busTimers), all = [];
  const broker = new StateSseBroker({relay, heartbeatMs: 600000, changeCheckMs: 600000,
    loadState: async () => { throw Error('the broker must not read state'); }, log() {}});
  broker.applySettings({delta: true, safetyNetMs: 5000});
  const gachaPush = attachGachaPush({relay, broker, live: broker.live, snapshots: createServiceSnapshots({relay, live: broker.live, clock}), maxAgeMs: 5000, clock, enabled, log: (line) => logs.push(line)});
  // DB rows as the server's /api/gacha sees them. `native` is what readNative would project once the snapshot is consistent.
  const db = {native, liveReads: 0, nativeReads: 0};
  const liveRow = async () => { db.liveReads += 1; return {fresh: true, ...live, accountId: 8, charId: 7}; };
  const gachaLive = media.gachaHubLive((id) => broker.live.mirror(id), liveRow, (id) => broker.live.released(id) ?? null);
  const account = {accountId: 8, characterId: 7};
  const gets = [], nodes = new Map(), timers = new Map(), sse = [];
  let timerId = 0, serveError = null, gate = null;
  // EventSource → broker.subscribe, SSE text parsed back into events for service-push.
  class SseToBroker {
    constructor(url) {
      this.listeners = {}; sse.push(this);
      const q = new URL(url, 'http://x').searchParams;
      this.response = Object.assign(new EventEmitter(), {writeHead() {}, end() {}, write: (text) => {
        for (const block of String(text).split('\n\n')) {
          const lines = block.split('\n'), name = lines.find((l) => l.startsWith('event: '))?.slice(7), data = lines.find((l) => l.startsWith('data: '))?.slice(6);
          if (name && data && !this.closed) this.listeners[name]?.({data});
        }
        return true;
      }});
      queueMicrotask(() => { if (!this.closed) broker.subscribe({response: this.response, accountId: 8, characterId: 7, optIn: true, token: q.get('token'), resume: q.has('resume'), sessionHash: 's'}); });
    }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    close() { if (this.closed) return; this.closed = true; this.response.emit('close'); }
  }
  const data = (url) => {
    if (url === '/gods/pools.json' || url.endsWith('/gods/pools.json')) return {machines: {multi: {label: '綜合', prizes: []}}, shared: []};
    if (url.endsWith('/gods/manifest-r2.json')) return {machines: [{name: '轉蛋', idleFocus: [0.5, 0.5]}], timeline: {}};
    if (url.endsWith('/exchange/manifest.json')) return {scene: {name: '兌換', idleFocus: [0.5, 0.5]}};
    if (url === '/api/kafra') return kafra ? kafra() : {consistent: true, charId: 7, accountId: 8, inventory: [], storage: []};
    if (url === '/card-synthesis-pools.json') return catalog;
    if (readCommand && url.startsWith('/api/gacha/commands/')) return readCommand();
    return {};
  };
  const getNode = (s) => { if (!nodes.has(s)) nodes.set(s, node()); return nodes.get(s); };
  const tabs = ['gacha', 'exchange'].map((p) => Object.assign(node('button'), {dataset: {page: p}}));
  const values = stored ?? new Map(), listeners = new Map(); // stored: the tab's storage of the page before the reload
  const storage = {getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k)};
  const pushTimers = new Set(), reentered = [], rereads = [];
  let pushOptions = null;
  const win = {handlers: {}, addEventListener(n, f) { this.handlers[n] = f; }, removeEventListener() {}};
  const doc = {hidden: false, listeners: {}, addEventListener(n, f) { this.listeners[n] = f; }, removeEventListener() {}};
  const ctx = {...gacha, AbortController, URLSearchParams, location: {pathname: '/live.html', search: '?page=' + page}, localStorage: storage,
    commandAdmissionRefused, commandOutcome, isTerminalOutcome, COMMAND_OUTCOME_TEXT, itemNameOf, commandResults: () => bus, waitPastDeadline, waitJoinPastDeadline, innerWidth: 1280, innerHeight: 720,
    createGachaHub: (options) => gacha.createGachaHub({...options, note: (line) => rereads.push(line)}),
    createGachaClient: (options) => gacha.createGachaClient({...options, abandon, storage, request: (...a) => ctx.fetch(...a)}),
    readJson: (f, url, options) => readJson(f, url, {...options, setTimer: (fn, ms) => { timers.set(++timerId, {fn, ms}); return timerId; }, clearTimer: (id) => timers.delete(id)}),
    document: {querySelector: getNode, querySelectorAll: () => tabs, createElement: (tag) => node(tag), body: node(), documentElement: node(), addEventListener() {}},
    fetch: async (url, options) => {
      all.push(url);
      if (options?.method === 'POST') return reply(await post(url, JSON.parse(options.body)));
      if (url === '/api/gacha') {
        gets.push(url);
        if (failRead && failRead(gets.length)) throw Error('network');
        gachaPush.opened(account);
        if (serveError) return reply({}, serveError);
        const entry = await media.readGachaEntry(account, gachaLive, {enabled, readNative: async () => { db.nativeReads += 1; return db.native; }});
        if (gate) { const held = gate; gate = null; await held; }       // the answer is computed now, delivered later (a slow read)
        return reply(entry);
      }
      const answer = data(url); return answer?.httpStatus ? reply({error: answer.message}, answer.httpStatus) : reply(answer);
    },
    addEventListener: (name, fn) => listeners.set(name, fn), requestAnimationFrame() {},
    window: {addEventListener() {}, roAssetResolver: {load: async () => {}, resolveItemAsset: () => ({name: '卡片'}), createItemIconImage: () => node('img')}},
    connectServicePush: (options) => connectServicePush({...(pushOptions = options), EventSourceImpl: SseToBroker, documentImpl: doc, windowImpl: win,
      newToken: (() => { let n = 0; return () => 'gacha-tab-' + (++n); })(),
      setTimer: (fn, ms) => { const t = {fn, ms}; pushTimers.add(t); return t; }, clearTimer: (t) => pushTimers.delete(t), readCommand: async () => null,
      onReenter: (d) => { reentered.push(d.reason); options.onReenter?.(d); }}),
    globalThis: {StateDelta: {automationReasonText: (r) => '原因:' + r}}};
  ctx.page_ = {shell: pageShell(), query: ctx.location.search, LIVE: true, arrival, onClose() {}};
  runInNewContext(gachaScript(source), ctx);
  for (const tab of tabs) tab.onclick = () => runInNewContext('showPage(' + JSON.stringify(tab.dataset.page) + ')', ctx);
  const h = {bus, all, logs, rereads, gachaPush, relayTimers, hub, relay, broker, db, gets, timers, pushTimers, sse, reentered, doc, listeners,
    text: () => JSON.stringify(getNode('#page'), (k, v) => typeof v === 'function' ? undefined : v),
    get: (name) => runInNewContext(name, ctx),
    reveals(list) { ctx.reveals_ = list; runInNewContext('GachaReveal = class { constructor(o) { reveals_.push(o); } show() {} }', ctx); },
    button(label) { const walk = (n) => n && typeof n === 'object' ? [n, ...(n.children || []).flatMap(walk)] : []; return walk(getNode('#page')).find((n) => n.tag === 'button' && n.textContent === label); },
    serveError(v) { serveError = v; }, account,
    content(body, sid = 1) { transport.emit({v: 1, t: 'svcsnap', cid: 7, epoch: hub.epoch, serviceKind: 'GACHA', sid, rev: body.revision, gen: body.inventoryGeneration, ts: 1, part: 1, parts: 1, d: Buffer.from(JSON.stringify(body)).toString('base64')}); },
    contentLost(rev, gen, sid = 1) { transport.emit({v: 1, t: 'svcsnap', cid: 7, epoch: hub.epoch, serviceKind: 'GACHA', sid, rev, gen, ts: 1, part: 0, parts: 0, lost: 200000}); },
    service(frame) { return pushOptions.onService(frame); },                       // a service frame as the page's push handler gets it
    hold() { let release; gate = new Promise((r) => { release = r; }); return release; },
    tab(i) { return tabs[i].onclick(); },
    leave() { win.handlers.pagehide?.(); listeners.get('pagehide')?.(); },
    stop() { this.leave(); for (const v of [...broker.viewers]) broker.close(v); relay.stop(); }};
  return h;
}
export const canDraw = (h) => h.get("canTransact('draw')");
