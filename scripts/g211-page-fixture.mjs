#!/usr/bin/env node
// G8L-211 P-GUARD runtime layer, page fixture: the real dashboard page (every <script> of ops/ro-stack/dashboard/index.html,
// in document order) runs in a node:vm realm whose fetch / EventSource / XMLHttpRequest / WebSocket / sendBeacon / timers /
// navigation belong to scripts/g211-flow-probe.mjs. A fake server answers the entry (session, health, lean state) and holds
// the state stream open with a Native full and heartbeats; the player enters the game (one user action) and then leaves the
// page alone for the idle window while the fixture fires every lifecycle event, observer and channel message the connection
// rules name. The probe's verdict is the result. Run directly (`node --experimental-vm-modules scripts/g211-page-fixture.mjs`)
// or through runPage(); the module scripts need --experimental-vm-modules (without it they are reported as skipped).
// Scenario `command` (PK-TT A4): after entry, one user press (a POST), the server pushes the command result on the state stream, then
// the page is left alone for A4_SECONDS virtual seconds; every API read after the result is `a4.afterResult` (the TT A4 verdict:
// a page that asks the server for anything after a pushed result is refreshing). Nothing here waives a read.
// A go-farm command (`hunt`, W-HUNT-a) answers twice: its CONFIRMED row is only the route receipt; the arrival fields {arv, closedThrough}
// that Native pushes on the state stream end it. Such a view carries `arrival` (those fields) and `finalStatus` (what the page must hold).
// Scenario `farm`: the player presses the page's real #start / #stop, and the server answers step by step (`command.steps`).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { setImmediate } from 'node:timers';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { publicObservationPolicy } from '../ops/ro-stack/web-observation.mjs';
import { createFlowProbe, READ_METHODS, API_PATH } from './g211-flow-probe.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT_ROOT = 'ops/ro-stack/dashboard';
// The idle window's events come from the registry rules (the same lists the static layer reads): every lifecycle and
// global-only event except runtime.leaveEvents (pagehide/pageshow/offline mean leaving or a real drop: the drop scenario).
// visibilitychange is a hidden -> visible pair.
export function idleEvents(registry) {
  const leave = new Set(registry.runtime?.leaveEvents ?? []);
  return [...registry.rules.lifecycleEvents, ...registry.rules.globalOnlyEvents].filter((e) => !leave.has(e))
    .flatMap((e) => (e === 'visibilitychange' ? ['visibilitychange:hidden', 'visibilitychange:visible'] : [e]));
}
const MAX_REQUESTS = 2_000;
const FRAMES = JSON.parse(readFileSync(join(REPO, 'scripts/fixtures/g211-native-full-frames.json'), 'utf8'));

/// ---- a DOM that says yes to everything: every unknown property is another stub, every call returns one. A
// MutationObserver fires only when what it observes changes (attribute, class, dataset, children); observers on the
// document, <html> or <body> with subtree see every change. ----
const ROOTS = new Set(['document', 'html', 'body']);
const CHILD_CHANGES = new Set(['append', 'prepend', 'appendChild', 'insertBefore', 'replaceChildren', 'replaceChild', 'removeChild', 'remove', 'before', 'after', 'insertAdjacentHTML', 'insertAdjacentElement', 'replaceWith']);
const NULLS = new Set(['parentElement', 'parentNode', 'firstElementChild', 'lastElementChild', 'nextElementSibling', 'previousElementSibling', 'firstChild', 'lastChild', 'offsetParent', 'content']);
function domFactory(probe, { tabs = [] } = {}) {
  const elements = new Map();
  const labels = new WeakMap();
  const listenersOf = new WeakMap();
  const mutationObservers = [];
  const pending = new Map();
  const hooks = {};
  const fail = (kind) => (e) => probe.errors.push({ kind, message: String(e?.message ?? e).slice(0, 200) });
  function mutated(target, record) {
    for (const mo of mutationObservers) {
      const direct = mo.targets.get(target);
      const viaRoot = [...mo.targets].some(([t, o]) => o.subtree && ROOTS.has(labels.get(t)));
      const opts = direct ?? (viaRoot ? { attributes: true, childList: true } : null);
      if (!opts) continue;
      if (record.type === 'attributes' && !(opts.attributes || opts.attributeFilter)) continue;
      if (record.type === 'attributes' && opts.attributeFilter && !opts.attributeFilter.includes(record.attributeName)) continue;
      if (record.type === 'childList' && !opts.childList) continue;
      if (!pending.has(mo)) {
        pending.set(mo, []);
        queueMicrotask(() => { const records = pending.get(mo) ?? []; pending.delete(mo); try { const r = mo.cb(records, mo); if (r && typeof r.catch === 'function') r.catch(fail('observer:mutation')); } catch (e) { fail('observer:mutation')(e); } });
      }
      pending.get(mo).push({ addedNodes: [], removedNodes: [], oldValue: null, ...record, target });
    }
  }
  const kebab = (k) => String(k).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const special = (self, store, key) => {
    switch (key) {
      case 'then': case Symbol.asyncIterator: case 'toJSON': return undefined;
      case Symbol.iterator: return function* empty() {};
      case Symbol.toPrimitive: return (hint) => (hint === 'number' ? 0 : '');
      case Symbol.toStringTag: return 'Stub';
      case 'toString': return () => '';
      case 'valueOf': return () => 0;
      case 'length': case 'childElementCount': case 'scrollTop': case 'scrollLeft': case 'scrollHeight': case 'clientHeight': case 'clientWidth': case 'offsetWidth': case 'offsetHeight': case 'width': case 'height': case 'selectedIndex': case 'currentTime': case 'duration': return 0;
      case 'textContent': case 'innerHTML': case 'innerText': case 'outerHTML': case 'value': case 'id': case 'className': case 'src': case 'href': case 'type': case 'name': case 'tagName': case 'nodeName': case 'placeholder': case 'title': case 'alt': return '';
      case 'checked': case 'disabled': case 'hidden': case 'open': case 'isConnected': case 'paused': case 'muted': case 'complete': return false;
      case 'style': { const o = { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }; store.set(key, o); return o; }
      case 'dataset': {
        const touch = (k) => mutated(self, { type: 'attributes', attributeName: `data-${kebab(k)}` });
        const o = new Proxy({}, { set(t, k, v) { t[k] = String(v); touch(k); return true; }, deleteProperty(t, k) { delete t[k]; touch(k); return true; } });
        store.set(key, o); return o;
      }
      case 'classList': {
        const set = new Set(); const touch = () => mutated(self, { type: 'attributes', attributeName: 'class' });
        const o = { add: (...c) => { c.forEach((x) => set.add(x)); touch(); }, remove: (...c) => { c.forEach((x) => set.delete(x)); touch(); },
          toggle: (c, f) => { const on = f ?? !set.has(c); if (on) set.add(c); else set.delete(c); touch(); return on; }, contains: (c) => set.has(c),
          replace: (a, b) => { const had = set.delete(a); if (had) set.add(b); touch(); return had; }, [Symbol.iterator]: () => set.values(), get length() { return set.size; } };
        store.set(key, o); return o;
      }
      case 'children': case 'childNodes': case 'files': case 'options': case 'elements': case 'attributes': case 'labels': return [];
      case 'addEventListener': return (type, fn) => { if (!fn) return; if (!listenersOf.has(self)) listenersOf.set(self, new Map()); const m = listenersOf.get(self); if (!m.has(type)) m.set(type, new Set()); m.get(type).add(fn); };
      case 'removeEventListener': return (type, fn) => listenersOf.get(self)?.get(type)?.delete(fn);
      case 'dispatchEvent': return (event) => { fire(self, event?.type, event); return true; };
      case 'querySelector': case 'getElementById': return (sel) => element(`${key === 'getElementById' ? '#' : ''}${sel}`);
      case 'closest': return () => null;
      // Scenario lifecycle: the page's [data-tab] buttons exist, so their click listeners are real.
      case 'querySelectorAll': if (tabs.length) return (sel) => (sel === '[data-tab]' ? tabs.map((tab) => { const b = element(`[data-tab="${tab}"]`); b.dataset.tab = tab; return b; }) : []);
      // falls through
      case 'getElementsByClassName': case 'getElementsByTagName': case 'getElementsByName': case 'getAnimations': case 'getClientRects': return () => [];
      case 'getAttribute': return (name) => (store.has(`@${name}`) ? store.get(`@${name}`) : null);
      case 'setAttribute': return (name, value) => { store.set(`@${name}`, String(value)); mutated(self, { type: 'attributes', attributeName: String(name) }); };
      case 'removeAttribute': return (name) => { store.delete(`@${name}`); mutated(self, { type: 'attributes', attributeName: String(name) }); };
      case 'toggleAttribute': return (name, force) => { const on = force ?? !store.has(`@${name}`); if (on) store.set(`@${name}`, ''); else store.delete(`@${name}`); mutated(self, { type: 'attributes', attributeName: String(name) }); return on; };
      case 'hasAttribute': return (name) => store.has(`@${name}`);
      case 'matches': case 'contains': case 'hasChildNodes': case 'hasFocus': case 'checkValidity': case 'reportValidity': return () => false;
      case 'getBoundingClientRect': return () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
      case 'getContext': return () => stub('context2d');
      case 'play': case 'requestFullscreen': case 'animate': case 'decode': return () => Promise.resolve();
      default: return CHILD_CHANGES.has(key) ? (...args) => { mutated(self, { type: 'childList' }); hooks.onChild?.(args); return args[0] ?? null; } : null;
    }
  };
  function stub(label) {
    const store = new Map();
    const self = new Proxy(function stubTarget() {}, {
      get(t, key) {
        if (store.has(key)) return store.get(key);
        const s = special(self, store, key);
        if (s !== null || NULLS.has(key)) return s;
        if (typeof key === 'symbol' || key === 'prototype') return Reflect.get(t, key);
        const child = stub(`${label}.${String(key)}`);
        store.set(key, child);
        return child;
      },
      set(t, key, value) {
        store.set(key, value);
        if (['hidden', 'className', 'id', 'title', 'disabled', 'checked', 'value', 'src', 'href'].includes(key)) mutated(self, { type: 'attributes', attributeName: key === 'className' ? 'class' : String(key) });
        else if (['textContent', 'innerHTML', 'innerText', 'outerHTML'].includes(key)) mutated(self, { type: 'childList' });
        return true;
      },
      has(t, key) { return store.has(key); },
      deleteProperty(t, key) { store.delete(key); return true; },
      apply() { return stub(`${label}()`); },
      construct() { return stub(`new ${label}`); },
    });
    labels.set(self, label);
    return self;
  }
  function element(key) { if (!elements.has(key)) elements.set(key, stub(key)); return elements.get(key); }
  function fire(target, type, event = {}) {
    const fns = [...(listenersOf.get(target)?.get(type) ?? [])];
    const ev = event && typeof event === 'object' ? event : {};
    for (const [k, v] of Object.entries({ type, target, currentTarget: target, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, isTrusted: true })) if (!(k in ev)) { try { ev[k] = v; } catch {} }
    const report = fail(`event:${type}`);
    for (const fn of fns) { try { const r = typeof fn === 'function' ? fn.call(target, ev) : fn?.handleEvent?.(ev); if (r && typeof r.catch === 'function') r.catch(report); } catch (e) { report(e); } }
    const on = target?.[`on${type}`];
    if (typeof on === 'function' && !fns.includes(on)) { try { const r = on.call(target, ev); if (r && typeof r.catch === 'function') r.catch(report); } catch (e) { report(e); } }
  }
  // IntersectionObserver / ResizeObserver report once when observe() is called, as browsers do; nothing in the idle window
  // scrolls or resizes an element, so they stay quiet afterwards.
  const Observer = (kind) => class {
    constructor(cb) { this.cb = cb; this.kind = kind; this.targets = new Map(); if (kind === 'mutation') mutationObservers.push(this); }
    observe(target, options = {}) {
      this.targets.set(target, options);
      if (kind === 'intersection' || kind === 'resize') queueMicrotask(() => { try { this.cb([{ target, isIntersecting: false, intersectionRatio: 0, contentRect: { width: 0, height: 0 }, boundingClientRect: {}, borderBoxSize: [], contentBoxSize: [] }], this); } catch (e) { fail(`observer:${kind}`)(e); } });
    }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
    takeRecords() { return []; }
  };
  return { stub, element, fire, Observer, hooks };
}

// ---- the fake server: one handler for every transport, wrapped by the probe (that is the server-side count) ----
function fakeServer(probe, { frame: source = FRAMES.idle, loggedIn = true, commands = null } = {}) {
  const frame = { ...source, f: { ...source.f } };
  const streams = new Set();
  let seq = frame.seq, opened = 0, hidden = false, degraded = false, muted = false;
  const urls = [], held = [];
  const encoder = new TextEncoder();
  const account = { accountId: 2000001, characterId: frame.cid, characterName: 'Fixture', sex: 'M' };
  const character = { charId: frame.cid, name: 'Fixture', classId: 0, baseLevel: 1, jobLevel: 1, baseExp: 0, jobExp: 0, zeny: 0, str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, map: 'prontera', x: 150, y: 150, hp: 40, maxHp: 40, sp: 10, maxSp: 10,
    ...(commands ? { accountId: account.accountId } : {}) }; // a command press needs the owner of its recovery row (command-tracking.js)
  const body = (path, url) => {
    if (path === '/api/health') return { ok: true, status: 'ok' };
    if (path === '/api/session') return { account: loggedIn ? { ...account, username: 'fixture' } : null, character: loggedIn ? character : null, equipment: [], observationPolicy: publicObservationPolicy(), credentials: { password: true }, characterAutonomy: { eligible: false }, characterRelease: { used: false } };
    if (path === '/api/state' || path === '/api/game-entry' || path === '/api/characters') return { account: { username: 'fixture' }, character, derived: { ...character, jobId: 0, runtimePhase: 'IDLE', skills: [] }, inventory: [], equipment: [], world: null, items: [], characters: [character], running: false };
    if (path === '/api/preferences') return { preferences: {} };
    return { ok: true, items: [], events: [], lines: [], entries: [] };
  };
  const handler = probe.wrapHandler(async (request) => {
    const url = new URL(request.url, 'http://fixture.invalid');
    if (url.pathname === '/api/state-stream') {
      let controller;
      const stream = new ReadableStream({ start(c) { controller = c; }, cancel() { streams.delete(entry); } });
      const entry = { send: (event, data) => { if (entry.cut) return; try { controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); } catch {} }, close: () => { try { controller.close(); } catch {} streams.delete(entry); } };
      streams.add(entry); opened += 1; urls.push(String(request.url));
      request.signal?.addEventListener?.('abort', () => entry.close(), { once: true });
      if (muted) held.push(entry); else queueMicrotask(() => entry.send('full', { ...frame, seq, reason: 'connect' }));
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    // Shown again (HIDDEN -> another interest), the server writes the open stream one frame at once (showViewer, state-sse-helpers.mjs).
    if (url.pathname === '/api/web-presence' && request.method === 'POST') {
      let interest = null;
      try { interest = JSON.parse(request.body ?? '{}').interest; } catch {}
      if (hidden && !degraded && !muted && interest !== 'HIDDEN') for (const s of streams) s.send('heartbeat', { v: 1, t: 'heartbeat', cid: frame.cid, at: probe.now() });
      hidden = interest === 'HIDDEN';
    }
    // Scenario farm: the 202 carries the queued row (command-gate.mjs), and a row can be read by its id (C8, after a reconnect only).
    if (commands && url.pathname === '/api/automation' && request.method === 'POST') {
      const { action, commandId } = JSON.parse(request.body);
      const row = { commandId, charId: frame.cid, action: action === 'start' ? 'hunt' : 'stop_farm', status: 'QUEUED', reasonCode: null, seq: 100 + commands.length + 1 };
      commands.push(row);
      return Response.json({ ok: true, executor: 'SERVER_AGENT', command: row }, { status: 202 });
    }
    const read = commands?.find((row) => url.pathname.endsWith(`/ownership/commands/${row.commandId}`));
    if (read && request.method === 'GET') return Response.json({ command: read });
    if (request.method !== 'GET' && request.method !== 'HEAD') return Response.json({ ok: true, accepted: true }, { status: 202 });
    return Response.json(body(url.pathname, url));
  }, { clientOf: (request) => request.client ?? 'page' });
  return {
    handle: (request) => handler(request),
    heartbeat: () => { for (const s of streams) s.send('heartbeat', { v: 1, t: 'heartbeat', cid: frame.cid, at: probe.now() }); },
    delta: () => { seq += 1; for (const s of streams) s.send('delta', { v: 1, t: 'delta', cid: frame.cid, epoch: frame.epoch, seq, ts: probe.now(), u: 'imm', r: 'X', f: { hp: [Array.isArray(frame.f.hp) ? frame.f.hp[1] - (seq % 2) : 1, Array.isArray(frame.f.hp) ? frame.f.hp[1] : 1] } }); },
    // A Native `t=command` result frame as the relay forwards it: event `command`, data = the frame plus characterId (state-sse.mjs).
    pushCommand: (view) => {
      const event = { type: 'command', v: 1, t: 'command', cid: frame.cid, epoch: frame.epoch, ts: probe.now(), command: { charId: frame.cid, ...view } };
      for (const s of streams) s.send('command', { ...event, characterId: frame.cid });
      return streams.size;
    },
    // Native fields on the state stream: sent now as a delta, or (send false) only in the next connection's full.
    fields: (f, send = true) => { seq += 1; Object.assign(frame.f, f); if (send) for (const s of streams) s.send('delta', { v: 1, t: 'delta', cid: frame.cid, epoch: frame.epoch, seq, ts: probe.now(), u: 'imm', r: 'X', f }); },
    // The server side ends every open stream (a real disconnect: relay restart, network drop).
    drop: () => { for (const s of [...streams]) s.close(); },
    get streams() { return streams.size; },
    // A phone that cut the stream while hidden: the server has closed its viewer (sends nothing, not counted) and the page got no
    // error (its stream still reads open). Shown again, the presence POST finds no viewer, so no frame comes (PK-W3 R3).
    // The hub is down: the server beats with its own clock only (no epoch/seq: the page waits for Native's full) and, the relay not
    // healthy, writes nothing for being shown (showViewer).
    degrade: () => { degraded = true; for (const s of streams) s.send('heartbeat', { v: 1, timestamp: probe.now() }); },
    // Until release() the server writes nothing for being shown and a new connection gets no full (Native is slow): only the page's
    // own timers decide meanwhile.
    mute: () => { muted = true; },
    release: () => { muted = false; for (const s of held.splice(0)) s.send('full', { ...frame, seq, reason: 'connect' }); },
    cut: () => { for (const s of [...streams]) { s.cut = true; streams.delete(s); } },
    get opened() { return opened; },
    get urls() { return urls; },
  };
}

// Web Locks of one page: exclusive, in request order; ifAvailable answers null when the name is held.
function webLocks() {
  const tails = new Map(), held = new Set();
  return { request(name, options, work) {
    if (options?.ifAvailable && held.has(name)) return Promise.resolve(work(null));
    const run = (tails.get(name) ?? Promise.resolve()).then(async () => {
      if (options?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      held.add(name);
      try { return await work({ name, mode: 'exclusive' }); } finally { held.delete(name); }
    });
    tails.set(name, run.catch(() => {}));
    return run;
  } };
}

// ---- the network the page sees: every primitive goes to the one wrapped handler ----
function network(probe, server, dom) {
  // The request is recorded now (in the caller's context); the answer comes after one real macrotask, so a promise chain
  // that re-reads without any timer advances one step per flush instead of starving the loop. Past MAX_REQUESTS the
  // page is stopped (a read storm is already a FAIL).
  const send = (transport, method, url, init = {}) => {
    if (probe.requests.length >= MAX_REQUESTS) { probe.errors.push({ kind: 'REQUEST_STORM', message: `more than ${MAX_REQUESTS} requests`, violation: probe.errors.every((e) => e.kind !== 'REQUEST_STORM') }); return Promise.reject(new TypeError('fixture: request storm')); }
    const answer = server.handle({ transport, method: String(method ?? 'GET').toUpperCase(), url: String(url), headers: init.headers ?? {}, body: init.body ?? null, signal: init.signal ?? null, client: 'page' });
    return new Promise((resolve) => setImmediate(() => resolve(answer)));
  };
  const fetch = async (input, init = {}) => {
    const url = typeof input === 'string' || input instanceof URL ? String(input) : input?.url;
    const response = await send('fetch', init.method ?? input?.method ?? 'GET', url, init);
    if (init.signal) init.signal.addEventListener?.('abort', () => response.body?.cancel?.().catch(() => {}), { once: true });
    return response;
  };
  class EventSource {
    constructor(url) {
      this.url = String(url); this.readyState = 0; this.listeners = new Map();
      void send('eventsource', 'GET', url).then(async (response) => {
        this.readyState = 1; this.emit('open', {});
        const reader = response.body.getReader(); const decoder = new TextDecoder(); let pending = '';
        while (this.readyState === 1) {
          const chunk = await reader.read(); if (chunk.done) break;
          pending += decoder.decode(chunk.value, { stream: true });
          let at;
          while ((at = pending.indexOf('\n\n')) >= 0) {
            const block = pending.slice(0, at); pending = pending.slice(at + 2);
            const type = /^event: (.*)$/m.exec(block)?.[1] ?? 'message'; const data = /^data: (.*)$/m.exec(block)?.[1] ?? '';
            probe.event(`sse:${type}`, () => this.emit(type, { type, data, lastEventId: '' }));
          }
        }
      });
    }
    addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
    removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
    emit(type, event) { for (const fn of this.listeners.get(type) ?? []) { try { fn(event); } catch (e) { probe.errors.push({ kind: `sse:${type}`, message: String(e?.message ?? e).slice(0, 200) }); } } const on = this[`on${type}`]; if (typeof on === 'function') on(event); }
    close() { this.readyState = 2; }
  }
  EventSource.CONNECTING = 0; EventSource.OPEN = 1; EventSource.CLOSED = 2;
  class XMLHttpRequest {
    open(method, url) { this.method = method; this.url = url; this.readyState = 1; }
    setRequestHeader() {}
    send(body) { void send('xhr', this.method, this.url, { body }).then(async (r) => { this.status = r.status; this.responseText = await r.text(); this.readyState = 4; this.onload?.(); this.onreadystatechange?.(); }); }
    abort() {}
    addEventListener(type, fn) { this[`on${type}`] = fn; }
  }
  class WebSocket { constructor(url) { this.url = url; void send('websocket', 'GET', url); } send() {} close() {} addEventListener() {} }
  const sendBeacon = (url, data) => { void send('beacon', 'POST', url, { body: data }); return true; };
  const navigate = (url) => { void send('navigation', 'GET', url ?? '/'); };
  return { fetch, EventSource, XMLHttpRequest, WebSocket, sendBeacon, navigate };
}

// ---- the page ----
function scriptsOf(html) {
  const list = [];
  for (const m of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(m[1])?.[1];
    const module = /\btype\s*=\s*["']module["']/i.test(m[1]);
    if (/\btype\s*=\s*["'](?:application\/(?:ld\+)?json|importmap|text\/template)["']/i.test(m[1])) continue;
    list.push(src ? { rel: posix.join(CLIENT_ROOT, src.replace(/[?#].*$/, '')), module } : { rel: `${CLIENT_ROOT}/index.html#inline${list.length}`, inline: m[2], module });
  }
  return list;
}
// Scenarios: `game` (logged in, enters the game, then idle), `login` (no session: the login page left open), `drop` (as
// game, and the server ends the stream once in the idle window: one re-entry is allowed, a reconnect storm is not).
export const A4_SECONDS = 5;
// Scenario `lifecycle` (PK-W3): after entry, the player clicks a page tab 5 times, sends the page to the background 3 times and opens
// and closes the 角色 sheet 3 times, with Native deltas and heartbeats arriving while it is shown. `lifecycle` counts what that cost: every
// GET of an API path after entry and every state-stream connection opened after entry (the rule: none of either).
const LIFECYCLE_TABS = ['inventory', 'hunt', 'quests', 'equipment', 'mail'];
export async function runPage({ root = REPO, files = {}, runtime = null, scenario = 'game', idleSeconds = null, stepSeconds = 5, extraEvents = true, trace = false, command = null } = {}) {
  const read = (rel) => (rel in files ? files[rel] : readFileSync(join(root, rel), 'utf8'));
  const registry = JSON.parse(read('docs/g211/flow-registry.json'));
  const events = idleEvents(registry);
  // Long enough for every idle event to fire twice (a read per event shows up as a repeat).
  const idleMs = Math.max((idleSeconds ?? registry.runtime?.idleSeconds ?? 120) * 1000, 2 * events.length * stepSeconds * 1000);
  const probe = createFlowProbe({ runtime: runtime ?? registry.runtime ?? {}, trace });
  // A page promise nobody catches is the page's error, not the fixture's crash.
  const unhandled = (e) => probe.errors.push({ kind: 'unhandledRejection', message: String(e?.message ?? e).slice(0, 200) });
  process.on('unhandledRejection', unhandled);
  const dom = domFactory(probe, { tabs: scenario === 'lifecycle' ? LIFECYCLE_TABS : [] });
  const farmCommands = scenario === 'farm' ? [] : null;
  const server = fakeServer(probe, { loggedIn: scenario !== 'login', commands: farmCommands, frame: FRAMES[command?.frame ?? 'idle'] });
  const enterGame = scenario !== 'login';
  const net = network(probe, server, dom);
  const storage = () => { const m = new Map(); return { getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null), setItem: (k, v) => m.set(String(k), String(v)), removeItem: (k) => m.delete(String(k)), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
  const channels = [];
  const scriptElements = new WeakSet();
  const { Observer } = dom;
  class BroadcastChannel { constructor(name) { this.name = name; this.listeners = new Set(); channels.push(this); } postMessage() {} addEventListener(type, fn) { if (type === 'message') this.listeners.add(fn); } removeEventListener(type, fn) { this.listeners.delete(fn); } close() {} }
  const location = { href: 'http://fixture.invalid/', origin: 'http://fixture.invalid', protocol: 'http:', host: 'fixture.invalid', hostname: 'fixture.invalid', port: '', pathname: '/', search: '', hash: '',
    reload: () => net.navigate('/'), assign: (u) => net.navigate(u), replace: (u) => net.navigate(u), toString() { return this.href; } };
  const document = dom.element('document');
  Object.assign(document, { hidden: false, visibilityState: 'visible', readyState: 'complete', cookie: '', referrer: '', title: '', location,
    documentElement: dom.element('html'), body: dom.element('body'), head: dom.element('head'),
    createElement: (tag) => { const el = dom.stub(`<${tag}>`); if (String(tag).toLowerCase() === 'script') scriptElements.add(el); return el; }, createElementNS: (_ns, tag) => dom.stub(`<${tag}>`), createTextNode: () => dom.stub('#text'), createDocumentFragment: () => dom.stub('#fragment'),
    hasFocus: () => true, activeElement: null, fonts: { ready: Promise.resolve(), load: () => Promise.resolve([]) } });
  const g = vm.createContext({});
  const window = vm.runInContext('globalThis', g);
  const navigator = { userAgent: 'g211-page-fixture', language: 'zh-TW', languages: ['zh-TW'], onLine: true, sendBeacon: net.sendBeacon, platform: 'fixture', hardwareConcurrency: 4, maxTouchPoints: 0, clipboard: { writeText: async () => {} }, mediaSession: dom.stub('mediaSession'), serviceWorker: undefined, connection: undefined, userActivation: { isActive: false } };
  if (farmCommands) navigator.locks = webLocks(); // a command press takes its delivery lease (command-tracking.js) before the POST
  Object.assign(window, {
    window, self: window, top: window, parent: window, document, location, navigator, history: { state: null, length: 1, pushState() {}, replaceState() {}, back() {}, go() {} },
    localStorage: storage(), sessionStorage: storage(), console: { log() {}, info() {}, debug() {}, warn() {}, error: (...a) => probe.errors.push({ kind: 'console.error', message: a.map(String).join(' ').slice(0, 200) }), trace() {}, table() {}, group() {}, groupEnd() {} },
    setTimeout: probe.setTimeout, clearTimeout: probe.clearTimeout, setInterval: probe.setInterval, clearInterval: probe.clearInterval,
    requestAnimationFrame: probe.requestAnimationFrame, cancelAnimationFrame: probe.cancelAnimationFrame, requestIdleCallback: probe.requestIdleCallback, cancelIdleCallback: probe.cancelIdleCallback,
    queueMicrotask, structuredClone, Date: probe.Date, performance: probe.performance, AbortSignal: probe.AbortSignal, AbortController, DOMException,
    fetch: net.fetch, EventSource: net.EventSource, XMLHttpRequest: net.XMLHttpRequest, WebSocket: net.WebSocket, Response, Request, Headers, ReadableStream, TextEncoder, TextDecoder, URL, URLSearchParams, FormData, Blob, File: Blob,
    crypto: globalThis.crypto, Intl, Event: class Event { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } preventDefault() {} stopPropagation() {} },
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail ?? null; } preventDefault() {} stopPropagation() {} },
    EventTarget: class EventTarget { constructor() { this.l = new Map(); } addEventListener(t, f) { if (!this.l.has(t)) this.l.set(t, new Set()); this.l.get(t).add(f); } removeEventListener(t, f) { this.l.get(t)?.delete(f); } dispatchEvent(e) { for (const f of this.l.get(e.type) ?? []) f(e); return true; } },
    MutationObserver: Observer('mutation'), IntersectionObserver: Observer('intersection'), ResizeObserver: Observer('resize'), PerformanceObserver: Observer('performance'), ReportingObserver: Observer('reporting'),
    BroadcastChannel, MessageChannel: class { constructor() { this.port1 = dom.stub('port1'); this.port2 = dom.stub('port2'); } },
    Worker: class { constructor(url) { void net.fetch(String(url)); } postMessage() {} addEventListener() {} terminate() {} }, SharedWorker: class { constructor(url) { void net.fetch(String(url)); this.port = dom.stub('port'); } },
    matchMedia: () => ({ matches: false, media: '', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    getComputedStyle: () => dom.stub('computedStyle'), scrollTo() {}, scrollBy() {}, alert() {}, confirm: () => false, prompt: () => null, open: () => null, close() {}, focus() {}, blur() {}, print() {}, postMessage() {},
    Audio: class { constructor() { return dom.stub('Audio'); } }, Image: class { constructor() { return dom.stub('Image'); } }, AudioContext: undefined, webkitAudioContext: undefined, speechSynthesis: undefined,
    HTMLElement: class HTMLElement {}, Element: class Element {}, Node: class Node {}, HTMLInputElement: class {}, HTMLButtonElement: class {}, HTMLImageElement: class {}, HTMLCanvasElement: class {}, SVGElement: class {}, DocumentFragment: class {},
    devicePixelRatio: 1, innerWidth: 1280, innerHeight: 800, outerWidth: 1280, outerHeight: 800, screen: { width: 1280, height: 800, orientation: { type: 'landscape-primary', addEventListener() {} } }, visualViewport: null, isSecureContext: true, origin: 'http://fixture.invalid',
    scheduler: { postTask: (fn, opts = {}) => new Promise((resolve) => probe.setTimeout(() => resolve(fn()), opts.delay ?? 0)), yield: () => Promise.resolve(), wait: (ms) => new Promise((r) => probe.setTimeout(r, ms)) },
    STATE_LATENCY_TRACE: false, CSS: { escape: (v) => String(v), supports: () => false },
  });
  // window/document listeners and on* properties live on the realm's global and the document stub.
  const winListeners = new Map();
  window.addEventListener = (type, fn) => { if (!fn) return; if (!winListeners.has(type)) winListeners.set(type, new Set()); winListeners.get(type).add(fn); };
  window.removeEventListener = (type, fn) => winListeners.get(type)?.delete(fn);
  window.dispatchEvent = (event) => { fireWindow(event?.type, event); return true; };
  function fireWindow(type, event = {}) {
    const ev = event && typeof event === 'object' ? event : {};
    for (const [k, v] of Object.entries({ type, target: window, preventDefault() {}, stopPropagation() {}, persisted: false })) if (!(k in ev)) { try { ev[k] = v; } catch {} }
    for (const fn of [...(winListeners.get(type) ?? [])]) { try { const r = fn.call(window, ev); if (r?.catch) r.catch((e) => probe.errors.push({ kind: `window:${type}`, message: String(e?.message ?? e).slice(0, 200) })); } catch (e) { probe.errors.push({ kind: `window:${type}`, message: String(e?.message ?? e).slice(0, 200) }); } }
    const on = window[`on${type}`];
    if (typeof on === 'function') { try { on.call(window, ev); } catch (e) { probe.errors.push({ kind: `on${type}`, message: String(e?.message ?? e).slice(0, 200) }); } }
  }

  // Page work that never settles (a script waiting for an onload that never comes) must not hang the fixture.
  const settle = (promise) => Promise.race([promise, probe.flush(40)]);
  // A <script> element the page creates and appends runs like the browser runs it: its file, then onload (or onerror).
  dom.hooks.onChild = (nodes) => {
    for (const el of nodes) {
      if (!scriptElements.has(el) || !el.src || typeof el.src !== 'string') continue;
      scriptElements.delete(el);
      const rel = el.src.startsWith('/') ? posix.join(CLIENT_ROOT, el.src.replace(/[?#].*$/, '')) : posix.join(CLIENT_ROOT, el.src.replace(/[?#].*$/, ''));
      let text = null;
      try { text = read(rel); } catch {}
      queueMicrotask(async () => {
        if (text === null) { el.onerror?.({ type: 'error' }); dom.fire(el, 'error'); return; }
        try {
          if (el.type === 'module') await importDynamic(`/${rel.slice(CLIENT_ROOT.length + 1)}`, `${CLIENT_ROOT}/index.html`);
          else vm.runInContext(text, g, { filename: rel, importModuleDynamically: (spec) => importDynamic(spec, rel) });
          loaded.push(rel);
          el.onload?.({ type: 'load' }); dom.fire(el, 'load');
        } catch (error) { failed.push({ rel, message: String(error?.message ?? error).slice(0, 300) }); el.onerror?.({ type: 'error' }); dom.fire(el, 'error'); }
      });
    }
  };
  const html = read(`${CLIENT_ROOT}/index.html`);
  const loaded = []; const skipped = []; const failed = [];
  const linker = (rel) => async (specifier, referencing) => {
    const path = specifier.startsWith('/') ? posix.join(CLIENT_ROOT, specifier.replace(/[?#].*$/, '')) : posix.normalize(posix.join(posix.dirname(referencing.identifier.replace(/^\/+/, '')), specifier.replace(/[?#].*$/, '')));
    return moduleFor(path);
  };
  const modules = new Map();
  function moduleFor(rel) {
    if (modules.has(rel)) return modules.get(rel);
    let text = '';
    try { text = read(rel); } catch { text = 'export {};'; }
    if (rel.endsWith('.json')) text = `export default ${text};`;
    const m = new vm.SourceTextModule(text, { context: g, identifier: rel, importModuleDynamically: (spec, script) => importDynamic(spec, rel) });
    modules.set(rel, m);
    return m;
  }
  const dynamicImports = new Map();
  async function importDynamic(spec, from) {
    if (!vm.SourceTextModule) throw new Error('dynamic import needs --experimental-vm-modules');
    const rel = spec.startsWith('/') ? posix.join(CLIENT_ROOT, spec.replace(/[?#].*$/, '')) : posix.normalize(posix.join(posix.dirname(from), spec.replace(/[?#].*$/, '')));
    if (!dynamicImports.has(rel)) dynamicImports.set(rel, (async () => {
      const m = moduleFor(rel);
      if (m.status === 'unlinked') await m.link(linker(rel));
      if (m.status === 'linked') await m.evaluate();
      return m;
    })());
    return dynamicImports.get(rel);
  }
  for (const s of scriptsOf(html)) {
    const text = s.inline ?? (existsSync(join(root, s.rel)) || s.rel in files ? read(s.rel) : null);
    if (text === null) { skipped.push({ rel: s.rel, why: 'missing' }); continue; }
    try {
      if (s.module) {
        if (!vm.SourceTextModule) { skipped.push({ rel: s.rel, why: 'module (run with --experimental-vm-modules)' }); continue; }
        const m = moduleFor(s.rel);
        await settle(probe.event('boot', async () => { await m.link(linker(s.rel)); await m.evaluate(); }));
      } else {
        probe.event('boot', () => { vm.runInContext(text, g, { filename: s.rel, importModuleDynamically: (spec) => importDynamic(spec, s.rel) }); }); // the script's last value is not awaited
      }
      loaded.push(s.rel);
    } catch (error) { failed.push({ rel: s.rel, message: String(error?.message ?? error).slice(0, 300) }); }
    await probe.flush();
  }
  fireWindow('DOMContentLoaded'); dom.fire(document, 'DOMContentLoaded'); fireWindow('load');
  await probe.advance(5_000);
  const inGameBefore = server.streams;
  if (enterGame && typeof window.enterGame === 'function') {
    await settle(probe.user(async () => { try { await window.enterGame(null); } catch (e) { probe.errors.push({ kind: 'enterGame', message: String(e?.message ?? e).slice(0, 200) }); } }));
    await probe.advance(5_000);
  }
  const streamOpen = server.streams;
  // The idle window: no user input. Heartbeats every 15 s and a Native delta every 10 s keep arriving; the page is blurred
  // and focused, hidden and shown, goes online, sees another tab's storage/message/channel post, history and resize events.
  let a4 = null;
  if (scenario === 'command') {
    const views = command?.views ?? (command?.view ? [command.view] : []);
    if (!command?.path || !views.length || views.some((view) => !view?.commandId)) throw new Error('scenario command needs { path, body, views: [{ commandId, status, ... }] }');
    probe.startIdle();
    const before = probe.requests.length;
    await settle(probe.user(async () => { try { await window.fetch(command.path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command.body ?? {}) }); } catch (e) { probe.errors.push({ kind: 'press', message: String(e?.message ?? e).slice(0, 200) }); } }));
    await probe.advance(1000);
    const pressed = probe.requests.slice(before).filter((r) => r.method !== 'GET').map((r) => ({ method: r.method, path: r.path }));
    // the result: one pushed frame on the open state stream, as a stream event (never a user action)
    const resultAt = probe.elapsed();
    let streams = 0;
    const latestOf = (view) => window.StateDelta?.commands?.latest?.(view.commandId) ?? null, receipts = [];
    for (const [i, { arrival = null, finalStatus: _final, ...view }] of views.entries()) {
      streams = probe.event('sse:command', () => server.pushCommand(view));
      if (arrival) {
        await probe.advance(1000);
        receipts.push(latestOf(view)?.status ?? null); // before the arrival: the route receipt is progress, never the result
        probe.event('sse:delta', () => server.fields(arrival));
      }
      if (i < views.length - 1) await probe.advance(1000);
    }
    await probe.advance(A4_SECONDS * 1000);
    const seen = views.map(latestOf);
    a4 = { pressed, streams, resultSeen: seen.every((latest, i) => Boolean(latest) && latest.status === (views[i].finalStatus ?? views[i].status)), receipts, resultAt,
      afterResult: probe.requests.filter((r) => r.t > resultAt && READ_METHODS.includes(r.method) && (API_PATH.test(r.path) || r.transport === 'navigation'))
        .map((r) => ({ t: r.t, method: r.method, path: r.path, origin: r.origin, event: r.event })) };
  }
  // Scenario farm. press: a click on the button (a disabled button takes no click); receipt: Native's result row of the n-th
  // command; fields: Native fields as a delta; drop: the stream ends and what Native pushed meanwhile is only in the next full. After each
  // step the page is left alone for `ms` (default 1 s) and what the player sees and what the page asked for is written down.
  let farm = null;
  if (scenario === 'farm') {
    probe.startIdle();
    farm = [];
    const button = (id) => dom.element(id);
    for (const step of command?.steps ?? []) {
      const before = probe.requests.length, opened = server.opened, row = farmCommands[step.n ?? farmCommands.length - 1];
      if (step.press) await settle(probe.user(async () => { for (const id of step.press) if (!button(id).disabled) button(id).onclick(); }));
      else if (step.receipt) probe.event('sse:command', () => { Object.assign(row, step.receipt); server.pushCommand(row); });
      else if (step.fields) probe.event('sse:delta', () => server.fields(step.fields(farmCommands)));
      else if (step.drop) probe.event('server-drop', () => { server.fields(step.drop(farmCommands), false); server.drop(); });
      else throw new Error('scenario farm: a step is press, receipt, fields or drop');
      await probe.advance(step.ms ?? 1000);
      const asked = probe.requests.slice(before);
      farm.push({ start: Boolean(button('#start').disabled), stop: Boolean(button('#stop').disabled), notice: String(button('#automationNotice').textContent),
        status: farmCommands.map(({ commandId }) => window.StateDelta.commands.latest(commandId)?.status ?? null), opened: server.opened - opened,
        posts: asked.filter((r) => r.path === '/api/automation').length,
        reads: asked.filter((r) => READ_METHODS.includes(r.method) && API_PATH.test(r.path) && !r.path.startsWith('/api/state-stream')).map((r) => `${r.method} ${r.path}`) });
    }
  }
  let lifecycle = null;
  if (scenario === 'lifecycle') {
    probe.startIdle();
    const since = probe.elapsed(), opened = server.opened;
    const active = dom.element('[data-tab].active');
    const step = async () => { probe.event('sse:delta', () => server.delta()); await probe.advance(2_500); probe.event('sse:heartbeat', () => server.heartbeat()); await probe.advance(2_500); };
    const visibility = (state) => probe.event('visibilitychange', () => { document.hidden = state === 'hidden'; document.visibilityState = state; fireWindow('visibilitychange'); dom.fire(document, 'visibilitychange', {}); });
    for (const tab of ['inventory', 'hunt', 'inventory', 'mail', 'inventory']) {
      probe.user(() => { active.dataset.tab = tab; dom.fire(dom.element(`[data-tab="${tab}"]`), 'click', {}); });
      await step();
    }
    // A background trip is a silent minute (the server holds a hidden viewer's frames and beats it once a minute); shown again, the
    // server's one frame answers the presence POST, then 6 s pass before the next Native frame: neither is a dead stream.
    for (let i = 0; i < 3; i += 1) { visibility('hidden'); await probe.advance(60_000); visibility('visible'); await probe.advance(6_000); await step(); }
    for (const open of [true, false, true, false, true, false]) {
      probe.user(() => fireWindow('top-bar:character', { detail: { open } }));
      await step();
    }
    lifecycle = { gets: probe.requests.filter((r) => r.t > since && r.method === 'GET' && API_PATH.test(r.path) && !r.path.startsWith('/api/state-stream')).map((r) => ({ t: r.t, path: r.path, event: r.event })),
      reopened: server.opened - opened, open: server.streams };
  }
  // Scenarios shown-* (PK-W3 R3): a background minute, then shown once. flap: hidden and shown 10 times, 300 ms apart; rehide: shown
  // 1 s, hidden another minute, shown again; drop: shown (the server slow: no frame for it), 300 ms later a real drop, and the new
  // connection hears nothing until 3.3 s;
  // waiting: the hub is down (degrade); cut: the server lost the stream while hidden (server.cut). Counted: stream connections at
  // 2.7 s and 3.3 s after the last show and after a further minute of frames, and the full= flag of each new connection.
  let shown = null;
  if (scenario.startsWith('shown-')) {
    probe.startIdle();
    const opened = server.opened, urlsBefore = server.urls.length;
    const waiting = scenario === 'shown-waiting'; // the page waits for Native's full (hub down): beats every 15 s, nothing for being shown
    let beats = 0;
    const step = waiting ? async () => { await probe.advance(5_000); if (++beats % 3 === 0) probe.event('sse:degraded', () => server.degrade()); }
      : async () => { probe.event('sse:delta', () => server.delta()); await probe.advance(2_500); probe.event('sse:heartbeat', () => server.heartbeat()); await probe.advance(2_500); };
    const visibility = (state) => probe.event('visibilitychange', () => { document.hidden = state === 'hidden'; document.visibilityState = state; fireWindow('visibilitychange'); dom.fire(document, 'visibilitychange', {}); });
    if (waiting) { probe.event('sse:degraded', () => server.degrade()); await probe.advance(1_000); }
    const rehide = scenario.includes('rehide'), trips = scenario.includes('flap') ? 10 : rehide ? 2 : 1;
    visibility('hidden'); await probe.advance(60_000);
    if (scenario.endsWith('-cut')) probe.event('server-cut', () => server.cut());
    if (scenario === 'shown-drop') server.mute();
    for (let i = 0; i < trips; i += 1) { if (i) { visibility('hidden'); await probe.advance(rehide ? 60_000 : 300); } visibility('visible'); await probe.advance(rehide && i < trips - 1 ? 1_000 : 300); }
    if (scenario === 'shown-drop') probe.event('server-drop', () => server.drop());
    await probe.advance(2_400); const early = server.opened - opened;
    await probe.advance(600); const late = server.opened - opened;
    if (scenario === 'shown-drop') probe.event('sse:full', () => server.release());
    for (let i = 0; i < 12; i += 1) await step();
    shown = { early, late, reopened: server.opened - opened, open: server.streams,
      full: server.urls.slice(urlsBefore).map((u) => new URL(u, 'http://fixture.invalid').searchParams.get('full')) };
  }
  const scripted = ['command', 'farm', 'lifecycle'].includes(scenario) || scenario.startsWith('shown-');
  if (!scripted) probe.startIdle();
  const steps = scripted ? 0 : Math.ceil(idleMs / (stepSeconds * 1000));
  for (let i = 0; i < steps; i += 1) {
    if (i % 3 === 0) probe.event('sse:heartbeat', () => server.heartbeat());
    if (scenario === 'drop' && i === 4) probe.event('server-drop', () => server.drop());
    // actions: five quick volume changes (one debounced save), and two separate presses that each read once
    if (scenario === 'actions' && i === 2) for (let k = 0; k < 5; k += 1) { probe.user(() => window.roAudio?.set({ soundVolume: 40 + k })); await probe.advance(50); }
    if (scenario === 'actions' && (i === 6 || i === 12)) probe.user(() => void window.refreshCharacterResetInfo?.()?.catch?.(() => {}));
    if (i % 2 === 1) probe.event('sse:delta', () => server.delta());
    if (extraEvents) {
      const [type, state] = events[i % events.length].split(':');
      probe.event(type, () => {
        if (type === 'visibilitychange') { document.hidden = state === 'hidden'; document.visibilityState = state; }
        fireWindow(type, type === 'storage' ? { key: 'x', newValue: '1' } : type === 'message' ? { data: {} } : {});
        dom.fire(document, type, {});
        if (type === 'message') for (const c of channels) for (const fn of [c.onmessage, ...c.listeners]) if (typeof fn === 'function') { try { fn({ data: {} }); } catch (e) { probe.errors.push({ kind: 'channel', message: String(e?.message ?? e).slice(0, 200) }); } }
      });
    }
    await probe.advance(stepSeconds * 1000);
  }
  if (document.hidden) { probe.event('visibilitychange', () => { document.hidden = false; document.visibilityState = 'visible'; fireWindow('visibilitychange'); dom.fire(document, 'visibilitychange', {}); }); await probe.advance(1000); }
  process.off('unhandledRejection', unhandled);
  const report = probe.report();
  return { ...report, a4, farm, lifecycle, shown, loaded, skipped, failed, booted: { streamsBeforeEnter: inGameBefore, streamsAfterEnter: streamOpen, streamsAtEnd: server.streams },
    requests: probe.requests, errors: probe.errors };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  // --sample=<id> runs the page with one bypass sample of scripts/fixtures/g211-flow-bypass-samples.mjs applied.
  let files = {};
  if (arg('sample')) {
    const { SAMPLES, applySample } = await import('./fixtures/g211-flow-bypass-samples.mjs');
    const s = SAMPLES.find((x) => x.id === arg('sample'));
    if (!s) throw new Error(`no sample ${arg('sample')}`);
    files = applySample(s, (rel) => (existsSync(join(REPO, rel)) ? readFileSync(join(REPO, rel), 'utf8') : null)).files;
  }
  // --files=<file.json> ({ rel: text }) replaces those page files (a test runs a scenario on a changed app.js).
  if (arg('files')) Object.assign(files, JSON.parse(readFileSync(arg('files'), 'utf8')));
  // --runtime=<file.json> replaces the registry runtime (a test checks that removing a named exception fails).
  const runtime = arg('runtime') ? JSON.parse(readFileSync(arg('runtime'), 'utf8')) : null;
  const result = await runPage({ files, runtime, scenario: arg('scenario') ?? 'game', idleSeconds: arg('idle') ? Number(arg('idle')) : null });
  const out = process.argv.includes('--json') ? JSON.stringify({ ok: result.ok, lifecycle: result.lifecycle, shown: result.shown, violations: result.violations, residuals: result.residuals, residualsUsed: result.residualsUsed, waived: result.waived, booted: result.booted, failed: result.failed, skipped: result.skipped, loaded: result.loaded.length, reads: result.reads, idleMs: result.idleMs,
    requests: result.requests.filter((r) => r.phase !== 'boot').map((r) => ({ t: r.t, endpoint: r.endpoint, origin: r.origin, originId: r.originId, event: r.event })) })
    : [`page-fixture: ${result.ok ? 'PASS' : 'FAIL'} loaded ${result.loaded.length} scripts, ${result.reads} requests after boot, stream ${JSON.stringify(result.booted)}`,
      ...result.violations.map((v) => `  ${v.code} ${v.endpoint ?? v.label} x${v.count} origin=${v.origin}`), ...result.failed.map((f) => `  SCRIPT_FAILED ${f.rel}: ${f.message}`), ...result.skipped.map((s) => `  SKIPPED ${s.rel}: ${s.why}`)].join('\n');
  console.log(out);
  process.exitCode = result.ok ? 0 : 1;
}
