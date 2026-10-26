// G8L-211: end-to-end latency harness for the state push path with simulated input: the shared FakeHub Native
// model on loopback TCP (stand-in for the map-server on 39112), the real TcpHubTransport/PaNotifyRelay/StateSseBroker, a real HTTP
// SSE response, the real UDP result-wake receiver and the browser-side StateDelta client. Per-hop times come
// from the broker trace and from timestamps taken at each boundary.
import { readFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { createSocket } from 'node:dgram';
import { createServer, get } from 'node:http';
import vm from 'node:vm';
import { FakeHub, serveFakeHubWire } from './g211-notify-fixtures.mjs';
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
  await new Promise((resolve) => probe.bind(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  probe.close();
  return port;
};

export async function createLatencyRig({ loadMs = 150, wakeLoadIntervalMs = 200, minimumLoadIntervalMs = 1000, clientCallbacks = {} } = {}) {
  const fakeHub = new FakeHub({ epoch: 'h1', f: { phase: 'AUTO_FARM', hp: [100, 100], map: 'field', x: 1, y: 1 } });
  const hub = await serveFakeHubWire(fakeHub);
  const hubPort = hub.address().port;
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
    emitDelta(f) { fakeHub.push(7, f); },
    // Native emits a delta carrying `ts`; resolves with its arrival at the browser.
    async hubDelta(f) {
      const sent = fakeHub.push(7, f), mine = sent.at(-1).seq;
      const hit = await waitFor((a) => a.type === 'delta' && a.data.seq === mine);
      return { ts: sent[0].ts, rx: hit.at, applyMs: hit.applyMs };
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
      transport.stop(); for (const socket of hub.sockets) socket.destroy();
      http.closeAllConnections?.();
      await Promise.all([new Promise((r) => http.close(r)), new Promise((r) => hub.close(r))]);
    },
  };
}

// A latency sample taken while the whole machine is busy measures the scheduler, not the push path.
// 10/25 PR359 recorded 616 against a 600 budget while another job was compiling; the budget number stays.
export const LATENCY_CPU_CEILING = 0.85;
const sampleCpu = () => {
  const rows = cpus();
  if (!rows.length || rows.some((row) => Object.values(row.times).some((value) => !Number.isFinite(value)))) {
    const error = new Error('LATENCY_CPU_UNAVAILABLE: cannot validate host CPU');
    error.code = 'LATENCY_CPU_UNAVAILABLE';
    throw error;
  }
  const totals = rows.map((row) => Object.values(row.times).reduce((sum, value) => sum + value, 0));
  const idle = rows.map((row) => row.times.idle);
  return { totals, idle, load: loadavg()[0], cores: rows.length };
};
const cpuBetween = (before, after) => {
  if (before.cores !== after.cores || after.totals.some((total, i) => total < before.totals[i] || after.idle[i] < before.idle[i])) {
    const error = new Error('LATENCY_CPU_UNAVAILABLE: CPU counters changed during sampling');
    error.code = 'LATENCY_CPU_UNAVAILABLE';
    throw error;
  }
  const busy = after.totals.reduce((sum, total, index) => {
    const elapsed = total - before.totals[index];
    return sum + (elapsed > 0 ? 1 - (after.idle[index] - before.idle[index]) / elapsed : 0);
  }, 0);
  return { cpu: Math.round((busy / after.cores) * 1000) / 1000, load: after.load, cores: after.cores };
};
export async function hostCpuLoad() {
  const before = sampleCpu();
  await sleep(200);
  return cpuBetween(before, sampleCpu());
}

// Include the complete measurement window, not just admission. A late competing job invalidates
// the whole result; only a fresh, valid window can reach the unchanged latency assertions.
const startCpuWindow = () => {
  const start = sampleCpu(), startedAt = Date.now(), samples = [];
  let previous = start, failure, max = 0, count = 0;
  const sample = () => {
    if (failure) return;
    try {
      const next = sampleCpu();
      const row = {...cpuBetween(previous, next), elapsedMs: Date.now() - startedAt};
      max = Math.max(max, row.cpu);
      samples.push(row);
      if (samples.length > 600) samples.shift();
      count += 1;
      previous = next;
    } catch (error) { failure = error; } // Report after the caller has closed its rig, never from the timer.
  };
  const timer = setInterval(sample, 1000);
  return () => {
    clearInterval(timer); sample();
    if (failure) throw failure;
    const hostCpu = {...cpuBetween(start, previous), durationMs: Date.now() - startedAt,
      max, samples, dropped: count - samples.length};
    console.log('LATENCY measurement CPU', JSON.stringify(hostCpu));
    return hostCpu;
  };
};

const stat = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { n: sorted.length, p50: Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10, max: Math.round(sorted.at(-1) * 10) / 10 };
};

// No total deadline: improving busy CPU keeps the wait alive. Two minutes without even a
// one-percentage-point improvement bounds a permanently busy host or repeatedly invalid windows.
const CPU_STALL_MS = 120_000;
export async function withValidLatencySample(run) {
  const startedAt = Date.now(), samples = [];
  let lastProgress = startedAt, bestBusyCpu = 1000, count = 0;
  const observe = (phase, cpu, elapsedMs = Date.now() - startedAt) => {
    const row = { ...cpu, phase, elapsedMs };
    samples.push(row);
    if (samples.length > 600) samples.shift();
    count += 1;
    const busy = Math.round(cpu.cpu * 1000); // Compare integer counter precision, not 0.94 - 0.93.
    if (cpu.cpu > LATENCY_CPU_CEILING && bestBusyCpu - busy >= 10) {
      bestBusyCpu = busy;
      lastProgress = Date.now();
    }
    console.log('LATENCY CPU', JSON.stringify(row));
  };
  const checkProgress = () => {
    if (Date.now() - lastProgress < CPU_STALL_MS) return;
    const error = new Error('LATENCY_INCONCLUSIVE: INCONCLUSIVE（主機持續忙碌）; no CPU improvement for 120s');
    error.name = 'LatencyInconclusiveError';
    error.code = 'LATENCY_INCONCLUSIVE';
    error.reason = 'HOST_CPU_BUSY';
    error.cpuCurve = { samples: [...samples], dropped: count - samples.length };
    console.log('LATENCY_INCONCLUSIVE CPU curve', JSON.stringify(error.cpuCurve));
    throw error;
  };
  for (;;) {
    const preflightCpu = await hostCpuLoad();
    observe('admission', preflightCpu);
    if (preflightCpu.cpu > LATENCY_CPU_CEILING) {
      checkProgress();
      continue;
    }
    const finishCpu = startCpuWindow();
    let result;
    try { result = await run(); }
    catch (error) {
      try { finishCpu(); }
      catch (cpuError) { console.error('LATENCY CPU cleanup error', cpuError); }
      throw error; // A sampling error must not replace the actual path failure.
    }
    const hostCpu = finishCpu();
    const windowOffset = Date.now() - startedAt - hostCpu.durationMs;
    for (const row of hostCpu.samples) observe('measurement', row, windowOffset + row.elapsedMs);
    if (hostCpu.max <= LATENCY_CPU_CEILING) return { ...result, preflightCpu, hostCpu };
    console.log(`LATENCY_SAMPLE_INVALID measurement cpu ${hostCpu.max} > ${LATENCY_CPU_CEILING}; discarded, waiting for quiet CPU`);
    checkProgress();
  }
}

export async function measure(options = {}) {
  return withValidLatencySample(async () => {
    let rig;
    const gap = (options.minimumLoadIntervalMs ?? 1000) + 50;
    try {
      rig = await createLatencyRig(options);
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
    } finally { await rig?.close(); }
  });
}
