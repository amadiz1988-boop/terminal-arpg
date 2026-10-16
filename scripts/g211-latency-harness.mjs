// G8L-211: end-to-end latency harness for the state push path with simulated input: a loopback TCP hub
// (stand-in for the map-server on 39112), the real TcpHubTransport/PaNotifyRelay/StateSseBroker, a real HTTP
// SSE response, the real UDP result-wake receiver and the browser-side StateDelta client. Per-hop times come
// from the broker trace and from timestamps taken at each boundary.
import { readFileSync } from 'node:fs';
import { createSocket } from 'node:dgram';
import { createServer, get } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import vm from 'node:vm';
import { createCommandResultWakeReceiver } from '../ops/ro-stack/persistent-agent/command-wakeup.mjs';
import { PaNotifyRelay, TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';

const context = { setTimeout, clearTimeout };
context.globalThis = context;
vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
export { context as browserContext };
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const freeUdpPort = async () => {
  const probe = createSocket('udp4');
  await new Promise((resolve) => probe.bind(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  probe.close();
  return port;
};

export async function createLatencyRig({ loadMs = 150, wakeLoadIntervalMs = 200, minimumLoadIntervalMs = 1000, clientCallbacks = {} } = {}) {
  let seq = 0, hubSocket = null;
  const hub = createTcpServer((socket) => {
    hubSocket = socket;
    socket.setNoDelay(true);
    socket.setEncoding('utf8');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        if (/^(SUB|RESUME) 7 /.test(line)) {
          seq += 1;
          socket.write(JSON.stringify({ v: 1, t: 'full', cid: 7, epoch: 'h1', seq, ts: Date.now(), r: 'sub', f: { phase: 'AUTO_FARM', hp: [100, 100], map: 'field', x: 1, y: 1 } }) + '\n');
        }
      }
    });
    socket.on('error', () => {});
  });
  const hubPort = await listen(hub);
  const transport = new TcpHubTransport({ port: hubPort });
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
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const http = createServer((request, response) => {
    broker.subscribe({ response, request, accountId: 1, characterId: 7, optIn: true, token: 'rig-1-aaaaaa' });
  });
  const httpPort = await listen(http);
  const udpPort = await freeUdpPort();
  const receiver = createCommandResultWakeReceiver(String(udpPort));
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
  return {
    arrivals, samples, broker,
    // Native emits any delta (no wait for the browser).
    emitDelta(f) { seq += 1; hubSocket.write(JSON.stringify({ v: 1, t: 'delta', cid: 7, epoch: 'h1', seq, ts: Date.now(), u: 'imm', r: 'X', f }) + '\n'); },
    // Native emits a delta carrying `ts`; resolves with its arrival at the browser.
    async hubDelta(f) {
      seq += 1;
      const ts = Date.now(), mine = seq;
      hubSocket.write(JSON.stringify({ v: 1, t: 'delta', cid: 7, epoch: 'h1', seq: mine, ts, u: 'imm', r: 'X', f }) + '\n');
      const hit = await waitFor((a) => a.type === 'delta' && a.data.seq === mine);
      return { ts, rx: hit.at, applyMs: hit.applyMs };
    },
    // The map-server reports a command result over UDP; resolves with the time until a state frame read after it reaches the browser.
    async wake({ hint = true, characterId = null } = {}) {
      const t0 = Date.now();
      broker.expectWake(7, `action-${t0}-${loads}`); // the web enqueued this character's command (the UDP wake itself has no identity)
      if (characterId !== null) broker.wake({ characterId }); // the identified wake a Native cid would give
      else udp.send('PA_RESULT_V1', udpPort, '127.0.0.1');
      const hit = await waitFor((a) => ['full', 'patch'].includes(a.type) && a.data.reason === 'wake' && starts[(a.data.s ?? a.data.state)?.n] >= t0);
      return hit.at - t0;
    },
    get loads() { return loads; },
    async close() {
      request.destroy(); udp.close(); receiver.close();
      for (const viewer of [...broker.viewers]) broker.close(viewer);
      transport.stop(); hubSocket?.destroy();
      http.closeAllConnections?.();
      await Promise.all([new Promise((r) => http.close(r)), new Promise((r) => hub.close(r))]);
    },
  };
}

const stat = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { n: sorted.length, p50: Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10, max: Math.round(sorted.at(-1) * 10) / 10 };
};

// Runs the scenarios and returns per-hop numbers (ms).
export async function measure(options = {}) {
  const rig = await createLatencyRig(options);
  const gap = (options.minimumLoadIntervalMs ?? 1000) + 50;
  try {
    const push = [], apply = [], idleWake = [], burstWake = [];
    for (let i = 0; i < 8; i += 1) {
      const r = await rig.hubDelta({ hp: [90 - i, 100] });
      push.push(r.rx - r.ts);
      apply.push(r.applyMs);
      await sleep(20);
    }
    const hubToDashboard = rig.samples.filter((s) => s.hop === 'hub-to-dashboard').map((s) => s.ms);
    for (let i = 0; i < 3; i += 1) { await sleep(gap); idleWake.push(await rig.wake()); }
    // A second result 100 ms after the first: the slow throttle used to hold it back.
    for (let i = 0; i < 3; i += 1) {
      await sleep(gap);
      const first = rig.wake();
      await sleep(100);
      burstWake.push(await rig.wake());
      await first;
    }
    return {
      loadMs: options.loadMs ?? 150, wakeLoadIntervalMs: options.wakeLoadIntervalMs ?? 200,
      hubToDashboardMs: stat(hubToDashboard), hubToBrowserMs: stat(push), browserApplyMs: stat(apply),
      wakeIdleToBrowserMs: stat(idleWake), wakeBurstToBrowserMs: stat(burstWake),
    };
  } finally { await rig.close(); }
}
