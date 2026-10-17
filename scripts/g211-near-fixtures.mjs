// G8L-211 W-NEAR: shared fixtures for the near tests (WN-4/5/7/8). FakeHub (g211-notify-fixtures.mjs) speaks the Native
// NEARBY shape and drops lines it does not know; the real PaNotifyRelay and the real StateSseBroker carry its frames to a
// fake SSE response, whose text is parsed back into the {event, data} pairs the browser would receive.
import {existsSync, readFileSync} from 'node:fs';
import vm from 'node:vm';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {FakeHub} from './g211-notify-fixtures.mjs';

const root = new URL('../', import.meta.url);
export const read = path => readFileSync(new URL(path, root), 'utf8');
export const nearStateFile = process.env.G211_NEAR_STATE_FILE ?? new URL('ops/ro-stack/dashboard/near-state.js', root);
export const nearStateSource = () => existsSync(nearStateFile) ? readFileSync(nearStateFile, 'utf8') : '';

// Wire doc constants (notify-wire-protocol.md "Nearby" table): Native NN-2 and Web WN-8 read the same numbers.
export function wireNearConstant(name) {
  const value = Number(new RegExp(`\`${name}\` \\| (\\d+)`).exec(read('docs/g211/notify-wire-protocol.md'))?.[1]);
  if (!Number.isFinite(value)) throw new Error(`ANCHOR:notify-wire-protocol.md ${name}`);
  return value;
}

export function sliceApp(app, from, to) {
  const start = app.indexOf(from), end = app.indexOf(to, start + from.length);
  if (start < 0 || end < 0) throw new Error(`ANCHOR:${start < 0 ? from : to}`);
  return app.slice(start, end);
}

// The browser's state code: near-state.js, state-delta.js and the real app.js mergeDashboardState in one vm context.
export function loadBrowserState({warnings = []} = {}) {
  const app = read('ops/ro-stack/dashboard/app.js');
  const quiet = {log() {}, info() {}, warn: (...args) => warnings.push(args.join(' ')), error() {}};
  const ctx = vm.createContext({console: quiet, structuredClone, setTimeout: () => 0, clearTimeout() {}});
  const near = nearStateSource();
  if (near) vm.runInContext(near, ctx, {filename: 'near-state.js'});
  vm.runInContext(read('ops/ro-stack/dashboard/state-delta.js'), ctx, {filename: 'state-delta.js'});
  vm.runInContext(`const mapNames = {};\n${sliceApp(app, 'const characterBaseStatKeys', 'function characterCommandMeta(')}\n` +
    'globalThis.mergeDashboardState = mergeDashboardState;', ctx, {filename: 'app.js#merge'});
  return ctx;
}

// A page: the real delta client applying into the real merge (applyStateBody's model step), synchronously.
export function pageClient(ctx, {onApply = () => {}} = {}) {
  let state = null;
  const applied = [];
  const client = ctx.StateDelta.createDeltaClient({
    getState: () => state, fullState() {}, reconnect() {}, flashSupply() {},
    apply: partial => {
      state = ctx.mergeDashboardState(state, partial, 'delta');
      if (Array.isArray(partial.removed)) ctx.StateDelta.removePaths(state, partial.removed);
      applied.push(partial);
      onApply(partial, state);
    },
  });
  return {client, applied, state: () => state, handle: (type, data) => client.handle(type, data)};
}

function fakeResponse() {
  const response = {
    writes: [], backpressure: false, handlers: {},
    writeHead() {}, end() { response.writableEnded = true; },
    write(chunk) { response.writes.push(String(chunk)); return !response.backpressure; },
    once(name, fn) { response.handlers[name] = fn; },
  };
  return response;
}
// SSE text -> [{event, id, data}] in write order (comments and retry lines skipped).
export function sseEvents(response, from = 0) {
  const out = [];
  for (const chunk of response.writes.slice(from)) {
    const lines = chunk.split('\n');
    const event = lines.find(line => line.startsWith('event: '))?.slice(7);
    const data = lines.find(line => line.startsWith('data: '))?.slice(6);
    if (event && data) out.push({event, id: lines.find(line => line.startsWith('id: '))?.slice(4), data: JSON.parse(data), raw: chunk});
  }
  return out;
}

// FakeHub -> FakeHubTransport -> real PaNotifyRelay -> real StateSseBroker. native[] records every frame the hub sent.
// The hub answers a SUB inside the call; the real TCP hop never does, so frames wait in `network` until pump().
export function nearPipeline({f = {map: 'prt_fild08', x: 100, y: 100}, cid = 7} = {}) {
  const hub = new FakeHub({f: {phase: 'AUTO_FARM', hp: [10, 10], ...f}});
  const conn = hub.connect();
  const native = [], network = [];
  conn.onEvent(frame => { if (['full', 'delta', 'gone'].includes(frame.t)) native.push(frame); });
  const transport = {metrics: conn.metrics, stop() {},
    onEvent: fn => conn.onEvent(frame => network.push(() => fn(frame))), onState: fn => conn.onState(fn), onTaken: fn => conn.onTaken(fn),
    subscribe: (...args) => conn.subscribe(...args), unsubscribe: (...args) => conn.unsubscribe(...args),
    requestSnapshot: (...args) => conn.requestSnapshot(...args)};
  const pump = (count = Infinity) => { for (let i = 0; i < count && network.length; i += 1) network.shift()(); return network.length; };
  const relay = new PaNotifyRelay({transport});
  conn.up(true);
  const broker = new StateSseBroker({relay, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 0,
    loadState: async () => ({status: 200, body: {character: {charId: cid}}}), log() {}});
  broker.applySettings({delta: true, safetyNetMs: 5000});
  let tokens = 0;
  const open = ({token = `tok-${(tokens += 1)}-near`, lastEventId = null, resume = false} = {}) => {
    const response = fakeResponse();
    broker.subscribe({response, accountId: 1, characterId: cid, lastEventId, resume, optIn: true, token});
    return Object.assign(response, {token});
  };
  const close = () => { for (const viewer of [...broker.viewers]) broker.close(viewer); broker.stop?.(); };
  return {hub, conn, relay, broker, native, open, close, cid, pump};
}

export const mob = (id, x = 1, y = 1, eng = 0) => [id, 1002, x, y, eng];
export const pc = (cid, x = 1, y = 1, name = `p${cid}`, fl = 0) => [cid, x, y, name, fl];
