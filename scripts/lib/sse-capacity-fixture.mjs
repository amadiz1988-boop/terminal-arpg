import {EventEmitter} from 'node:events';
import {registerHooks} from 'node:module';
import vm from 'node:vm';
import {StateSseBroker} from '../../ops/ro-stack/state-sse.mjs';
import {PaNotifyRelay} from '../../ops/ro-stack/pa-notify-relay.mjs';
import {FakeTransport} from '../g211-notify-fixtures.mjs';
import {between} from './g211-tt/dashboard-slice.mjs';

// Evaluate the real assembly without Dashboard startup, SQL or configuration reads.
const target = new URL('../../ops/ro-stack/dashboard.mjs', import.meta.url).href;
const hook = registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  return url === target + '?capacity-source'
    ? {...loaded, format: 'module', source: `export default ${JSON.stringify(String(loaded.source))};`}
    : loaded;
}});
let source;
try { ({default: source} = await import(target + '?capacity-source')); }
finally { hook.deregister(); }

export class Response extends EventEmitter {
  writes = []; writableEnded = false; destroyed = false;
  writeHead(status, headers) { this.status = status; this.headers = headers; }
  write(chunk) { this.writes.push(String(chunk)); return true; }
  end(chunk) { if (chunk) this.writes.push(String(chunk)); this.writableEnded = true; }
  destroy() { this.destroyed = true; }
}
export const frames = (response, type) => response.writes.join('').split('\n\n')
  .filter(frame => frame.includes(`event: ${type}\n`));
export function harness(t, {capacity, assembled = false, loadState = async () => { throw Error('unexpected offline read'); }} = {}) {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  transport.up();
  const options = {relay, loadState, heartbeatMs: 600_000, changeCheckMs: 600_000,
    minimumLoadIntervalMs: 0, wakeLoadIntervalMs: 0};
  const env = capacity === undefined ? {} : {STATE_SSE_MAXIMUM_VIEWERS: capacity};
  const broker = assembled ? vm.runInNewContext(
    between(source, 'const stateSseBroker = new StateSseBroker({', '\n});') + '\n});\nstateSseBroker;', {
      StateSseBroker, process: {env}, loadStateSsePayload: loadState, readStateSseFingerprints: null,
      createPaNotifyRelayFromEnv: () => relay, inventoryItemFacts: null, getRoAssetIndexVersion: null,
      stateSseRollout: {settings: async () => ({delta: true})}, wakeLoadLimit: () => 2,
    }) : new StateSseBroker({...options, maximumViewers: capacity});
  broker.applySettings({delta: true});
  t.after(() => { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop(); });
  let serial = 0;
  const connections = [];
  const open = (characterId, accountId = characterId) => {
    const response = new Response(), request = new EventEmitter();
    const accepted = broker.subscribe({response, request, accountId, characterId, optIn: true, token: `capacity-${++serial}`});
    const connection = {response, request, accepted};
    connections.push(connection);
    return connection;
  };
  return {broker, relay, transport, env, open, connections};
}

export function census(h) {
  return {
    maps: Object.fromEntries(Object.entries(h.broker).filter(([, value]) => value instanceof Map || value instanceof Set)
      .map(([key, value]) => [key, value.size])),
    responseListeners: h.connections.reduce((sum, {response}) => sum + response.eventNames()
      .reduce((n, event) => n + response.listenerCount(event), 0), 0),
    requestListeners: h.connections.reduce((sum, {request}) => sum + request.eventNames()
      .reduce((n, event) => n + request.listenerCount(event), 0), 0),
    relayChannels: h.relay.channels.size, subscriptions: h.transport.subs.size,
    relayListeners: h.relay.listeners.size,
    timers: [h.broker.timer !== null, h.broker.heartbeatTimer !== null],
    loads: h.broker.activeLoads + h.broker.activeWakeLoads,
  };
}
