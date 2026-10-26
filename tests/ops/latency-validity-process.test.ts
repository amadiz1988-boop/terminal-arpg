import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const harness = new URL('../../scripts/g211-latency-harness.mjs', import.meta.url).href;

// CPU validity is no longer a merge-gate contract. Keep the process boundary to prove that
// host counters are never consulted, virtual results repeat, and mocks are always restored.
function measureInProcess(mode: string) {
  expect(freemem(), 'At least 4 GiB must be available before starting a child').toBeGreaterThanOrEqual(4 * 2 ** 30);
  const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { registerHooks } from 'node:module';
    import { Server } from 'node:net';
    const mode = ${JSON.stringify(mode)}, harness = ${JSON.stringify(harness)};
    let cpuReads = 0, listens = 0, busy = 0, idle = 0;
    globalThis.__latencyCpu = () => {
      const call = ++cpuReads;
      const units = mode === 'busy' ? 990 : mode === 'boundary' ? 850 : mode === 'late-busy' && call === 5 ? 990 : 100;
      busy += units; idle += 1000 - units;
      return [{ times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } }];
    };
    const osUrl = 'data:text/javascript,' + encodeURIComponent(
      'export * from "node:os"; export const cpus = () => globalThis.__latencyCpu();');
    const hooks = registerHooks({ resolve(specifier, context, next) {
      if (specifier === 'node:os' && context.parentURL === harness) return { url: osUrl, shortCircuit: true };
      return next(specifier, context);
    }});
    const listen = Server.prototype.listen;
    Server.prototype.listen = function (...args) { listens++; return Reflect.apply(listen, this, args); };
    const now = Date.now;
    try {
      const { measure, withVirtualLatencyTime } = await import(harness);
      if (mode === 'failure') {
        const expected = new Error('virtual path failure');
        await assert.rejects(withVirtualLatencyTime(async () => { throw expected; }), error => error === expected);
        assert.equal(Date.now, now, 'clock restored after failure');
      }
      const results = [];
      for (let i = 0; i < (mode === 'repeat' ? 3 : 1); i++) {
        results.push(await measure({ loadMs: 300, wakeLoadIntervalMs: mode === 'old-throttle' ? 1000 : 200 }));
        assert.equal(Date.now, now, 'clock restored after success');
      }
      console.log('LATENCY_VIRTUAL_RESULT ' + JSON.stringify({ results, cpuReads, listens }));
    } finally {
      Server.prototype.listen = listen;
      hooks.deregister();
      delete globalThis.__latencyCpu;
    }
  `], { cwd: root, windowsHide: true, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 });
  const output = `${child.stdout ?? ''}\n${child.stderr ?? ''}`;
  expect(child.error, output).toBeUndefined();
  expect(child.signal, output).toBeNull();
  expect(child.status, output).toBe(0);
  const line = output.split(/\r?\n/).find(row => row.startsWith('LATENCY_VIRTUAL_RESULT '));
  expect(line, output).toBeDefined();
  const measured = JSON.parse(line!.slice('LATENCY_VIRTUAL_RESULT '.length));
  console.log(JSON.stringify({ mode, ...measured }));
  return measured;
}

it('host CPU states do not affect virtual timing or start real socket listeners', () => {
  const ordinary = measureInProcess('ordinary');
  for (const mode of ['busy', 'boundary', 'late-busy']) {
    const measured = measureInProcess(mode);
    expect(measured).toEqual(ordinary);
  }
  expect(ordinary.cpuReads).toBe(0);
  expect(ordinary.listens).toBe(0);
  const result = ordinary.results[0];
  expect(result.timing).toBe('virtual');
  expect(result.hubToBrowserMs.n).toBe(8);
  expect(result.wakeIdleToBrowserMs.n).toBe(3);
  expect(result.wakeBurstToBrowserMs.n).toBe(3);
  expect(result.wakeIdleToBrowserMs.max).toBe(300);
  expect(result.wakeBurstToBrowserMs.max).toBe(500);
}, 120_000);

it('the actual old throttle still exceeds one second under virtual time', () => {
  const measured = measureInProcess('old-throttle');
  expect(measured.cpuReads).toBe(0);
  expect(measured.listens).toBe(0);
  expect(measured.results[0].wakeBurstToBrowserMs.max).toBeGreaterThanOrEqual(1000);
}, 60_000);

it('repeated virtual measurements return identical results and restore the real clock', () => {
  const measured = measureInProcess('repeat');
  expect(measured.results).toHaveLength(3);
  expect(measured.results[1]).toEqual(measured.results[0]);
  expect(measured.results[2]).toEqual(measured.results[0]);
}, 60_000);

it('a failing virtual operation restores timers before the next measurement', () => {
  const measured = measureInProcess('failure');
  expect(measured.results[0].timing).toBe('virtual');
  expect(measured.results[0].wakeBurstToBrowserMs.max).toBe(500);
}, 60_000);
