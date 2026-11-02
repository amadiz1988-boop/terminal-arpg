// G8L-211: real wire rig retained for its existing consumers. The merge-gate latency checks below
// use the same transport/relay/broker/browser codecs in memory and Node's virtual clock, not host timing.
import { readFileSync } from 'node:fs';
import { createSocket } from 'node:dgram';
import { createServer, get } from 'node:http';
import { EventEmitter } from 'node:events';
import { mock } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import vm from 'node:vm';
import { FakeHub, serveFakeHubWire, fakeHubConnector } from './g211-notify-fixtures.mjs';
import { createCommandResultWakeReceiver } from '../ops/ro-stack/persistent-agent/command-wakeup.mjs';
import { PaNotifyRelay, TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';

const context = { setTimeout, clearTimeout, AbortController };
context.globalThis = context;
for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) // index.html order
  vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8'), context);
export { context as browserContext };
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const freeUdpPort = async () => {
  const probe = createSocket('udp4');
  try {
    await new Promise((resolve, reject) => { probe.once('error', reject); probe.bind(0, '127.0.0.1', resolve); });
    return probe.address().port;
  } finally { await probe[Symbol.asyncDispose](); }
};

export async function createLatencyRig({ loadMs = 150, wakeLoadIntervalMs = 200, minimumLoadIntervalMs = 1000, clientCallbacks = {} } = {}) {
  const cleanups = [];
  const close = async () => {
    let failure;
    for (const cleanup of cleanups.splice(0).reverse()) {
      try { await cleanup(); } catch (error) { failure ??= error; }
    }
    if (failure) throw failure;
  };
  try {
    const fakeHub = new FakeHub({ epoch: 'h1', f: { phase: 'AUTO_FARM', hp: [100, 100], map: 'field', x: 1, y: 1 } });
    const hub = await serveFakeHubWire(fakeHub);
    cleanups.push(async () => {
      for (const socket of hub.sockets) socket.destroy();
      await new Promise((resolve) => hub.close(resolve));
    });
    const hubPort = hub.address().port;
    const transport = new TcpHubTransport({ port: hubPort });
    cleanups.push(() => transport.stop());
    transport.start();
    const relay = new PaNotifyRelay({ transport });
    let loads = 0;
    const starts = [0];
    const samples = [];
    const broker = new StateSseBroker({
      relay, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs, wakeLoadIntervalMs,
      trace: (hop, ms) => samples.push({ hop, ms }),
      loadState: async () => { loads += 1; const n = loads; starts[n] = Date.now(); await sleep(loadMs); return { status: 200, body: { character: { charId: 7 }, derived: {}, n } }; },
      log: () => {},
    });
    cleanups.push(() => { for (const viewer of [...broker.viewers]) broker.close(viewer); });
    broker.applySettings({ delta: true, safetyNetMs: 5000 });
    const http = createServer((request, response) => {
      broker.subscribe({ response, request, accountId: 1, characterId: 7, optIn: true, token: 'rig-1-aaaaaa' });
    });
    cleanups.push(async () => {
      http.closeAllConnections?.();
      await new Promise((resolve) => http.close(resolve));
    });
    const httpPort = await listen(http);
    const udpPort = await freeUdpPort();
    const receiver = createCommandResultWakeReceiver(String(udpPort));
    cleanups.push(() => receiver.close());
    receiver.listen(() => broker.wake());

    const arrivals = []; // { type, at, data, applyMs }
    const client = context.StateDelta.createDeltaClient({ apply: () => {}, fullState: () => {}, reconnect: () => {}, ...clientCallbacks });
    const request = get({ host: '127.0.0.1', port: httpPort, path: '/' }, (response) => {
      response.setEncoding('utf8');
      let buffer = '';
      response.on('data', (chunk) => {
        const at = Date.now();
        buffer += chunk;
        for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
          const block = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const type = /^event: (.+)$/m.exec(block)?.[1], data = /^data: (.+)$/m.exec(block)?.[1];
          if (!type || !data) continue;
          const entry = { type, at, data: JSON.parse(data) };
          arrivals.push(entry);
          if (['full', 'delta'].includes(type)) {
            const before = performance.now();
            client.handle(type, entry.data);
            entry.applyMs = performance.now() - before;
          }
        }
      });
    });
    cleanups.push(() => request.destroy());
    request.on('error', () => {});
    const waitFor = async (predicate, ms = 5000) => {
      const deadline = Date.now() + ms;
      for (;;) {
        const hit = arrivals.find(predicate);
        if (hit) return hit;
        if (Date.now() > deadline) throw new Error('timeout');
        await sleep(2);
      }
    };
    await waitFor((a) => a.type === 'full');
    await sleep(loadMs + 100); // the connect load settles
    const udp = createSocket('udp4');
    cleanups.push(() => udp[Symbol.asyncDispose]());
    return {
      arrivals, samples, broker,
      // Native emits any delta (no wait for the browser).
      emitDelta(f) { fakeHub.push(7, f); },
      // Native emits a delta carrying `ts`; resolves with its arrival at the browser.
      async hubDelta(f) {
        const sent = fakeHub.push(7, f), mine = sent.at(-1).seq;
        const hit = await waitFor((a) => a.type === 'delta' && a.data.seq === mine);
        return { ts: sent[0].ts, rx: hit.at, applyMs: hit.applyMs };
      },
      // The map-server reports a command result over UDP; resolves with the time until a state frame read after it reaches the browser.
      async wake({ characterId = null } = {}) {
        const t0 = Date.now();
        broker.expectWake(7, `action-${t0}-${loads}`); // the web enqueued this character's command (the UDP wake itself has no identity)
        if (characterId !== null) broker.wake({ characterId }); // the identified wake a Native cid would give
        else udp.send('PA_RESULT_V1', udpPort, '127.0.0.1');
        const hit = await waitFor((a) => ['full', 'patch'].includes(a.type) && a.data.reason === 'wake' && starts[(a.data.s ?? a.data.state)?.n] >= t0);
        return hit.at - t0;
      },
      get loads() { return loads; },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

// Drain the real microtask queue before advancing logical time. The in-memory connector delivers
// asynchronously but never depends on OS socket scheduling. The bound is virtual, not a CPU deadline.
export async function withVirtualLatencyTime(run) {
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 });
  const clock = {
    async advance(ms) { mock.timers.tick(ms); await nextTurn(); },
    async until(pending, limitMs = 5000) {
      let settled = false, value, failure;
      Promise.resolve(pending).then((result) => { value = result; settled = true; }, (error) => { failure = error; settled = true; });
      await nextTurn();
      for (let elapsed = 0; !settled && elapsed < limitMs; elapsed += 1) await clock.advance(1);
      if (!settled) throw new Error(`virtual latency operation did not settle within ${limitMs}ms`);
      if (failure) throw failure;
      return value;
    },
  };
  try { return await run(clock); }
  finally { mock.timers.reset(); }
}

// Logical timing rig: production transport parser -> relay -> broker -> encoded SSE -> browser client.
// OS TCP/HTTP/UDP scheduling and wall-clock CPU costs belong to deployment g211-measure, not this gate.
export async function createVirtualLatencyRig(clock, { loadMs = 150, wakeLoadIntervalMs = 200, minimumLoadIntervalMs = 1000 } = {}) {
  const fakeHub = new FakeHub({ epoch: 'h1', f: { phase: 'AUTO_FARM', hp: [100, 100], map: 'field', x: 1, y: 1 } });
  const transport = new TcpHubTransport({ connect: fakeHubConnector(fakeHub) });
  transport.start();
  const relay = new PaNotifyRelay({ transport });
  const arrivals = [], samples = [], starts = [0], waiters = new Set();
  let loads = 0;
  const client = context.StateDelta.createDeltaClient({ apply: () => {}, fullState: () => {}, reconnect: () => {} });
  const broker = new StateSseBroker({
    relay, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs, wakeLoadIntervalMs,
    trace: (hop, ms) => samples.push({ hop, ms }),
    loadState: async () => {
      const n = ++loads;
      starts[n] = Date.now();
      await sleep(loadMs);
      return { status: 200, body: { character: { charId: 7 }, derived: {}, n } };
    },
    log: () => {},
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const response = Object.assign(new EventEmitter(), {
    writeHead() {}, end() {},
    write(chunk) {
      for (const block of String(chunk).split('\n\n')) {
        const type = /^event: (.+)$/m.exec(block)?.[1], data = /^data: (.+)$/m.exec(block)?.[1];
        if (!type || !data) continue;
        const entry = { type, at: Date.now(), data: JSON.parse(data), applyMs: 0 };
        if (['full', 'delta'].includes(type)) {
          const before = Date.now();
          client.handle(type, entry.data);
          entry.applyMs = Date.now() - before;
        }
        arrivals.push(entry);
        for (const waiter of [...waiters]) if (waiter.predicate(entry)) { waiters.delete(waiter); waiter.resolve(entry); }
      }
      return true;
    },
  });
  const waitFor = (predicate) => {
    const hit = arrivals.find(predicate);
    return hit ? Promise.resolve(hit) : new Promise((resolve) => waiters.add({ predicate, resolve }));
  };
  const close = () => {
    for (const viewer of [...broker.viewers]) broker.close(viewer);
    transport.stop();
    waiters.clear();
  };
  try {
    broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'rig-1-aaaaaa' });
    await clock.until(waitFor((a) => a.type === 'full'));
    await clock.advance(loadMs + 100);
    return {
      arrivals, samples, broker, close,
      async hubDelta(f) {
        const sent = fakeHub.push(7, f), mine = sent.at(-1).seq;
        const hit = await waitFor((a) => a.type === 'delta' && a.data.seq === mine);
        return { ts: sent[0].ts, rx: hit.at, applyMs: hit.applyMs };
      },
      async wake({ characterId = null } = {}) {
        const t0 = Date.now();
        broker.expectWake(7, `action-${t0}-${loads}`); // same command expectation as the retained real-wire rig
        broker.wake(characterId === null ? {} : { characterId });
        const hit = await waitFor((a) => ['full', 'patch'].includes(a.type) && a.data.reason === 'wake' && starts[(a.data.s ?? a.data.state)?.n] >= t0);
        return hit.at - t0;
      },
    };
  } catch (error) { close(); throw error; }
}

const stat = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { n: sorted.length, p50: Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10, max: Math.round(sorted.at(-1) * 10) / 10 };
};

export async function measure(options = {}) {
  return withVirtualLatencyTime(async (clock) => {
    const rig = await createVirtualLatencyRig(clock, options);
    const gap = (options.minimumLoadIntervalMs ?? 1000) + 50;
    try {
      const push = [], apply = [], idleWake = [], burstWake = [];
      for (let i = 0; i < 8; i += 1) {
        const r = await clock.until(rig.hubDelta({ hp: [90 - i, 100] }));
        push.push(r.rx - r.ts);
        apply.push(r.applyMs);
        await clock.advance(20);
      }
      const hubToDashboard = rig.samples.filter((s) => s.hop === 'hub-to-dashboard').map((s) => s.ms);
      for (let i = 0; i < 3; i += 1) { await clock.advance(gap); idleWake.push(await clock.until(rig.wake())); }
      // A second result 100 ms after the first exercises the actual broker throttle in virtual time.
      for (let i = 0; i < 3; i += 1) {
        await clock.advance(gap);
        const first = rig.wake();
        await clock.advance(100);
        burstWake.push(await clock.until(rig.wake()));
        await clock.until(first);
      }
      return {
        timing: 'virtual', loadMs: options.loadMs ?? 150, wakeLoadIntervalMs: options.wakeLoadIntervalMs ?? 200,
        hubToDashboardMs: stat(hubToDashboard), hubToBrowserMs: stat(push), browserApplyMs: stat(apply),
        wakeIdleToBrowserMs: stat(idleWake), wakeBurstToBrowserMs: stat(burstWake),
      };
    } finally { rig.close(); }
  });
}
