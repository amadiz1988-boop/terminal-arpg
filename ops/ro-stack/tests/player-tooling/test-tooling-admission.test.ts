import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';

// Use Node's real ESM loader for both the public tool path and in-memory mutations.
const contract = `
import assert from 'node:assert/strict';
import { collectLatencySamples, latencyReport } from './ops/ro-stack/tests/player-tooling/lib/latency.mjs';
import { scanClientSource, coverageReport } from './ops/ro-stack/tests/player-tooling/lib/action-discovery.mjs';
import { runProtocolDefinition, mockProtocolAdapter } from './ops/ro-stack/tests/player-tooling/lib/protocol-check.mjs';
import { runBrowserLast } from './ops/ro-stack/tests/player-tooling/lib/browser-last.mjs';
const source = 'button.onclick=()=>{visible=true;};';
const action = scanClientSource(source, 'admission-fixture.js').actions[0];
const definition = { actionId: action.id, sourceHash: action.sourceHash, name: 'admission fixture', status: 'READY',
  bindings: { visible: false }, stateChecks: [{ expression: 'visible', equals: true }] };
const sourceDigest = action.sourceHash;
const lease = { username: 'jobtest_t184_fixture', characterName: 'jobtest_t184_fixture', isTest: true,
  owner: 'G8L-184', role: 'TEST_PLAYER', groupId: 0, charId: 1, token: 'not-for-diagnostics', expiresAt: 10000 };
const scenario = { actions: [{ actionId: action.id, name: definition.name, selector: '#button', visibleCondition: 'window.visible' }] };
const protocol = records => ({ result: 'PROTOCOL_PASS', sourceDigest, results: records,
  coverage: coverageReport({ actions: [action], missing: [] }, [definition], records) });
const logs = [];
console.error = value => logs.push(value);
let launched = 0;
const admit = records => runBrowserLast({ protocol: protocol(records), latency: latencyReport(records, { sourceDigest }),
  lease, scenario, origin: 'http://127.0.0.1:1', now: () => 0, launch: async () => { launched++; } });
const record = total => ({ actionId: action.id, sourceHash: action.sourceHash, name: definition.name,
  result: 'SOURCE_PROTOCOL_PASS', assertions: { state: 1 }, marks: { client_send: 0, client_parse: 0, state_update: total } });
if (process.argv[1] === 'sampling') {
  let calls = 0;
  const records = await collectLatencySamples(() => {
    const total = calls++ === 0 ? 500 : 100;
    const marks = [0, 0, total];
    return runProtocolDefinition({ action, definition, sourceText: source, adapter: mockProtocolAdapter(definition), now: () => marks.shift() });
  });
  assert.equal((await admit([records[0]])).result, 'BLOCKED', 'single slow sample reproduces original rejection');
  logs.length = 0;
  assert.equal((await admit(records)).result, 'DRY_RUN', '20-sample p95 must admit despite one slow first sample');
  assert.equal(calls, 20, 'collect exactly 20 independent executions without retry');
  assert.equal(records.every(r => r.result === 'SOURCE_PROTOCOL_PASS'), true);
  const report = latencyReport(records);
  assert.equal(report.actions[0].segments.total.p95Ms, 100);
  assert.equal(report.actions[0].segments.total.maxMs, 500);
  assert.equal(logs.length, 0, 'passing admission must not emit a refusal log');
  let attempts = 0;
  const failed = await collectLatencySamples(async () => ++attempts === 1 ? { ...record(10), result: 'FAIL', reason: 'retained failure' } : record(10));
  assert.equal(attempts, 20);
  assert.equal(latencyReport(failed).result, 'FAIL', 'a failed execution must not be discarded or retried');
} else if (process.argv[1] === 'diagnostics') {
  const raw = [500, 500, ...Array(18).fill(100)];
  const result = await admit(raw.map(record));
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.reasonCode, 'HEADLESS_LATENCY_NOT_PASSED');
  assert.equal(result.browser, 'NOT_RUN');
  assert.equal(launched, 0);
  const diagnostic = result.latencyDiagnostics;
  assert.equal(diagnostic.thresholds.total.p95Ms, 150);
  assert.equal(diagnostic.actions[0].sampleCount, 20);
  assert.equal(diagnostic.actions[0].segments.total.count, 20);
  assert.equal(diagnostic.actions[0].segments.total.p95Ms, 500);
  assert.deepEqual(diagnostic.actions[0].segments.total.samplesMs, raw, 'raw samples preserve collection order');
  assert.deepEqual(diagnostic.actions[0].segments.serverProcessing.samplesMs, [], 'missing timing stays unmeasured');
  assert.ok(result.reason.includes(JSON.stringify(diagnostic)), 'refusal error includes raw samples, count, threshold and p95');
  assert.deepEqual(logs, [result.reason], 'refusal log carries the same complete timing evidence');
  assert.equal(result.reason.includes(lease.token), false);
  for (const [total, expected] of [[150, 'DRY_RUN'], [151, 'BLOCKED']]) {
    assert.equal((await admit(Array.from({ length: 20 }, () => record(total)))).result, expected, '150ms boundary remains unchanged');
  }
} else if (process.argv[1] === 'requests') {
  const records = Array.from({ length: 20 }, () => ({ ...record(500), requestTimings: [
    { index: 0, method: 'GET', url: '/api/first?token=do-not-log', clientSendMs: 0, serverReceiveMs: 5, serverResponseMs: 95, responseReceivedMs: 95, parsedMs: 100 },
    { index: 1, method: 'GET', url: '/api/second', clientSendMs: 100, serverReceiveMs: 105, serverResponseMs: 395, responseReceivedMs: 395, parsedMs: 400 },
  ] }));
  const result = await admit(records);
  assert.equal(result.reasonCode, 'HEADLESS_LATENCY_NOT_PASSED');
  const diagnostic = result.latencyDiagnostics, measured = diagnostic.actions[0];
  assert.equal(measured.segments.serverProcessing.p95Ms, null);
  for (const [index, elapsed] of [[0, 90], [1, 290]]) {
    assert.equal(measured.requests[index].index, index);
    assert.equal(measured.requests[index].segments.serverProcessing.p95Ms, elapsed);
    assert.deepEqual(measured.requests[index].segments.serverProcessing.samplesMs, Array(20).fill(elapsed));
  }
  assert.ok(result.reason.includes(JSON.stringify(diagnostic)));
  assert.deepEqual(logs, [result.reason]);
  assert.equal(result.reason.includes('do-not-log'), false, 'diagnostics never log request URLs or credentials');
} else {
  const result = await admit(Array.from({ length: 20 }, () => ({ ...record(0), marks: {} })));
  assert.equal(result.reasonCode, 'HEADLESS_LATENCY_NOT_MEASURED');
  assert.equal(result.latencyDiagnostics.actions[0].segments.total.p95Ms, null);
  assert.deepEqual(result.latencyDiagnostics.actions[0].segments.total.samplesMs, []);
  logs.length = 0;
  const first = await runBrowserLast({ protocol: {}, latency: latencyReport([record(500)]), lease, now: () => 0 });
  assert.equal(first.reason, 'HEADLESS_PROTOCOL_INCOMPLETE');
  assert.equal(logs.length, 0, 'protocol refusal wins and does not emit an unrelated latency error');
}
`;
const dataModule = (source: string) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
function run(behavior: string, mutation?: { file: string; from: string; to: string }, synchronous = true) {
  const spec = JSON.stringify(mutation && { ...mutation, url: new URL(mutation.file, import.meta.url).href });
  const transform = `const spec = ${spec};
    function transform(url, loaded) {
      if (url !== spec.url) return loaded;
      const source = String(loaded.source);
      if (source.split(spec.from).length !== 2) throw Error('MUTATION_ANCHOR');
      return { ...loaded, source: source.replace(spec.from, spec.to) };
    }`;
  // registerHooks starts at Node 22.15; the supported 22.13/22.14 use Node's async loader API instead.
  const asyncLoader = dataModule(`${transform}
    export async function load(url, context, next) { return transform(url, await next(url, context)); }`);
  const hook = mutation ? dataModule(`import * as hooks from 'node:module';
    ${transform}
    if (${synchronous} && typeof hooks.registerHooks === 'function')
      hooks.registerHooks({ load(url, context, next) { return transform(url, next(url, context)); } });
    else hooks.register(${JSON.stringify(asyncLoader)}, import.meta.url);`) : null;
  return spawnSync(process.execPath, ['--max-old-space-size=512', ...(hook ? ['--import', hook] : []),
    '--input-type=module', '--eval', contract, behavior], { cwd: process.cwd(), encoding: 'utf8', windowsHide: true, timeout: 30000 });
}
function green(result: ReturnType<typeof run>) {
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
}

describe('headless latency admission sampling and refusal evidence', () => {
  it('uses 20 real protocol executions so one slow first sample does not determine p95', () => green(run('sampling')), 60000);
  it('preserves raw timing in blocked errors and logs without relaxing 150ms', () => green(run('diagnostics')), 60000);
  it('keeps per-request raw timings for multi-HTTP refusals without logging URLs', () => green(run('requests')), 60000);
  it('keeps missing timings null and protocol refusal ahead of latency', () => green(run('missing')), 60000);
  it('kills single-sample and missing-evidence mutations by assertions, with passing controls', () => {
    green(run('sampling')); green(run('diagnostics')); green(run('requests'));
    const mutations = [
      { behavior: 'sampling', file: './lib/latency.mjs', from: 'sample < 20', to: 'sample < 1' },
      { behavior: 'diagnostics', file: './lib/latency.mjs', from: 'samplesMs: [...samples]', to: 'samplesMs: []' },
      { behavior: 'diagnostics', file: './lib/browser-last.mjs', from: 'reason: message,', to: 'reason: blocked,' },
      { behavior: 'diagnostics', file: './lib/browser-last.mjs', from: 'console.error(message);', to: '' },
      { behavior: 'requests', file: './lib/latency.mjs', from: 'samplesMs: [...r[s]]', to: 'samplesMs: []' },
    ];
    for (const synchronous of [true, false]) for (const mutation of mutations) {
      const result = run(mutation.behavior, mutation, synchronous);
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(1);
      expect(result.stderr).toContain('AssertionError');
      expect(result.stderr).not.toMatch(/MUTATION_ANCHOR|SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND/);
      console.info('MUTATION_KILLED_BY_ASSERTION', synchronous ? 'sync' : 'async', mutation.file, mutation.from);
    }
  }, 180000);
});
