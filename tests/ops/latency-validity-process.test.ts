import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const harness = new URL('../../scripts/g211-latency-harness.mjs', import.meta.url).href;

// Exercise the public measure() with its real TCP/HTTP/SSE/UDP rig and real timers.
// Only the harness's OS counter input is controlled, via Node's in-memory loader hook.
// No latency budget is changed or evaluated here: these are validity-gate regressions.
function measureWithCpu(mode: 'busy' | 'recovers' | 'boundary' | 'late-busy' | 'low') {
  expect(freemem(), 'At least 4 GiB must be available before starting a child').toBeGreaterThanOrEqual(4 * 2 ** 30);
  const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--input-type=module', '--eval', `
    import { registerHooks } from 'node:module';
    import { Server } from 'node:net';
    import { freemem } from 'node:os';
    const deadline = setTimeout(() => { console.error('CHILD_DEADLINE'); process.exit(124); }, ${mode === 'busy' ? 180_000 : 90_000});
    deadline.unref();
    const memoryGuard = setInterval(() => {
      if (freemem() < 3 * 2 ** 30) { console.error('MEMORY_FLOOR'); process.exit(125); }
    }, 500);
    memoryGuard.unref();
    const mode = ${JSON.stringify(mode)}, harness = ${JSON.stringify(harness)};
    const reads = [], listens = [];
    let busy = 0, idle = 0;
    globalThis.__latencyCpu = () => {
      const call = reads.length + 1;
      // First two reads are preflight; read 3 starts the measurement window.
      // Late contention starts only after the first low-CPU measurement sample.
      const units = mode === 'busy' || (mode === 'recovers' && call <= 20) ? 990 : mode === 'boundary' ? 850 :
        mode === 'late-busy' && call === 5 ? 990 : 100;
      busy += units; idle += 1000 - units;
      reads.push({ at: Date.now(), busyUnits: units });
      return [{ model: 'controlled-counters', speed: 1,
        times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } }];
    };
    const osUrl = 'data:text/javascript,' + encodeURIComponent(
      'export * from "node:os"; export const cpus = () => globalThis.__latencyCpu();');
    const hooks = registerHooks({ resolve(specifier, context, next) {
      if (specifier === 'node:os' && context.parentURL === harness)
        return { url: osUrl, shortCircuit: true };
      return next(specifier, context);
    }});
    // Observe, but do not replace, real network admission. Busy preflight must
    // wait before creating either of the rig's TCP/HTTP listeners.
    const listen = Server.prototype.listen;
    Server.prototype.listen = function (...args) {
      listens.push(Date.now());
      return Reflect.apply(listen, this, args);
    };
    try {
      const { measure } = await import(harness);
      let result, error;
      try { result = await measure(); }
      catch (caught) { error = { code: caught.code, message: caught.message, cpuCurve: caught.cpuCurve }; }
      console.log('LATENCY_VALIDITY_RESULT ' + JSON.stringify({ result, error, reads, listens }));
    } finally {
      Server.prototype.listen = listen;
      hooks.deregister();
      delete globalThis.__latencyCpu;
      clearTimeout(deadline); clearInterval(memoryGuard);
    }
  `], { cwd: root, windowsHide: true, encoding: 'utf8', timeout: mode === 'busy' ? 185_000 : 95_000, maxBuffer: 1024 * 1024 });
  const output = child.stdout ?? '';
  const evidence = `${output}\n${child.stderr ?? ''}`;
  expect(child.error, evidence).toBeUndefined();
  expect(child.signal, evidence).toBeNull();
  expect(child.status, evidence).toBe(0);
  const line = output.split(/\r?\n/).find(row => row.startsWith('LATENCY_VALIDITY_RESULT '));
  expect(line, evidence).toBeDefined();
  const value = JSON.parse(line!.slice('LATENCY_VALIDITY_RESULT '.length));
  const cpuLine = output.split(/\r?\n/).find(row => row.startsWith('LATENCY measurement CPU '));
  // Retain the true measure() output/error and CPU report in the test evidence log.
  console.log(JSON.stringify({ mode, ...value, measurementCpu: cpuLine && JSON.parse(cpuLine.slice('LATENCY measurement CPU '.length)) }));
  return { ...value, output, measurementCpu: cpuLine && JSON.parse(cpuLine.slice('LATENCY measurement CPU '.length)) };
}

it('always-busy CPU is INCONCLUSIVE only after admission stops making progress', () => {
  const measured = measureWithCpu('busy');
  expect(measured.result).toBeUndefined();
  expect(measured.error.code).toBe('LATENCY_INCONCLUSIVE');
  expect(measured.error.message).toContain('INCONCLUSIVE（主機持續忙碌）');
  expect(measured.reads.at(-1).at - measured.reads[0].at).toBeGreaterThanOrEqual(120_000);
  expect(measured.listens).toEqual([]);
  expect(measured.measurementCpu).toBeUndefined();
  expect(measured.error.cpuCurve.samples.length).toBeGreaterThan(0);
  expect(measured.error.cpuCurve.samples.length).toBeLessThanOrEqual(600);
  expect(measured.error.cpuCurve.samples.every((row: { cpu: number }) => row.cpu === 0.99)).toBe(true);
  expect(measured.output).toContain('LATENCY_INCONCLUSIVE CPU curve');
}, 240_000);

it('busy admission waits until quiet, then opens the real rig and returns a valid window', () => {
  const measured = measureWithCpu('recovers');
  expect(measured.error).toBeUndefined();
  expect(measured.reads.slice(0, 20).every((row: { busyUnits: number }) => row.busyUnits === 990)).toBe(true);
  expect(measured.listens[0]).toBeGreaterThanOrEqual(measured.reads[20].at);
  expect(measured.listens).toHaveLength(2);
  expect(measured.result.preflightCpu.cpu).toBe(0.1);
  expect(measured.result.hostCpu.max).toBe(0.1);
  expect(measured.result.hubToBrowserMs.n).toBe(8);
  expect(measured.result.wakeIdleToBrowserMs.n).toBe(3);
  expect(measured.result.wakeBurstToBrowserMs.n).toBe(3);
}, 120_000);

it('CPU exactly at the 0.85 ceiling is admitted and returns the real measurement', () => {
  const measured = measureWithCpu('boundary');
  expect(measured.error).toBeUndefined();
  expect(measured.result.preflightCpu.cpu).toBe(0.85);
  expect(measured.result.hostCpu.cpu).toBe(0.85);
  expect(measured.result.hostCpu.max).toBe(0.85);
  expect(measured.result.hostCpu.samples.every((row: { cpu: number }) => row.cpu === 0.85)).toBe(true);
  expect(measured.result.hubToBrowserMs.n).toBe(8);
  expect(measured.result.wakeIdleToBrowserMs.n).toBe(3);
  expect(measured.result.wakeBurstToBrowserMs.n).toBe(3);
  expect(measured.listens).toHaveLength(2);
  expect(measured.output).not.toContain('LATENCY_SAMPLE_INVALID');
}, 120_000);

it('late contention discards the entire window and returns only a fresh quiet measurement', () => {
  const measured = measureWithCpu('late-busy');
  expect(measured.error).toBeUndefined();
  expect(measured.result.hostCpu.max).toBe(0.1);
  expect(measured.result.hostCpu.samples.every((row: { cpu: number }) => row.cpu === 0.1)).toBe(true);
  expect(measured.reads.slice(0, 4).map((row: { busyUnits: number }) => row.busyUnits)).toEqual([100, 100, 100, 100]);
  expect(measured.measurementCpu.samples[0].cpu).toBe(0.1);
  expect(measured.measurementCpu.max).toBe(0.99);
  // A short busy interval must invalidate even when the whole-run average is below the ceiling.
  expect(measured.measurementCpu.cpu).toBeLessThan(0.85);
  expect(measured.measurementCpu.samples.some((row: { cpu: number }) => row.cpu === 0.99)).toBe(true);
  expect(measured.listens).toHaveLength(4); // Exactly two complete rigs, never reuse busy data.
  expect(measured.output).toContain('LATENCY_SAMPLE_INVALID measurement cpu 0.99 > 0.85; discarded');
}, 120_000);

it('low CPU returns samples and duration covering the full, unaccelerated measurement', () => {
  const measured = measureWithCpu('low');
  expect(measured.error).toBeUndefined();
  const { preflightCpu, hostCpu, hubToBrowserMs, wakeIdleToBrowserMs, wakeBurstToBrowserMs } = measured.result;
  expect(preflightCpu.cpu).toBe(0.1);
  expect(hostCpu).toEqual(measured.measurementCpu);
  expect(hostCpu.cpu).toBe(0.1);
  expect(hostCpu.max).toBe(0.1);
  expect(hostCpu.samples.length).toBeGreaterThan(1);
  expect(hostCpu.samples.every((row: { cpu: number }) => row.cpu === 0.1)).toBe(true);
  expect(measured.reads).toHaveLength(3 + hostCpu.samples.length);
  expect(measured.reads[2].at).toBeLessThanOrEqual(measured.listens[0]);
  // Default measure() includes six 1050ms inter-wake gaps, in addition to real
  // startup/push/wake work. A preflight-only or early-ended CPU window cannot cover it.
  expect(hostCpu.samples.at(-1).elapsedMs).toBeGreaterThanOrEqual(6 * 1050);
  expect(hostCpu.durationMs).toBeGreaterThanOrEqual(hostCpu.samples.at(-1).elapsedMs);
  expect(hostCpu.durationMs).toBeGreaterThanOrEqual(measured.reads.at(-1).at - measured.reads[2].at);
  expect(hubToBrowserMs.n).toBe(8);
  expect(wakeIdleToBrowserMs.n).toBe(3);
  expect(wakeBurstToBrowserMs.n).toBe(3);
  expect(measured.listens).toHaveLength(2);
}, 120_000);
