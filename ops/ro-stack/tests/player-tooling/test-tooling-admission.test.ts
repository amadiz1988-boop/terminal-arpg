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
const record = total => ({ actionId: action.id, name: definition.name, result: 'SOURCE_PROTOCOL_PASS',
  marks: { client_send: 0, client_parse: 0, state_update: total } });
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
} else {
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
}
`;
const dataModule = (source: string) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
function run(behavior: string, mutation?: { file: string; from: string; to: string }) {
  const hook = mutation ? dataModule(`import { registerHooks } from 'node:module';
    const spec = ${JSON.stringify({ ...mutation, url: new URL(mutation.file, import.meta.url).href })};
    registerHooks({ load(url, context, next) {
      const loaded = next(url, context);
      if (url !== spec.url) return loaded;
      const source = String(loaded.source);
      if (source.split(spec.from).length !== 2) throw Error('MUTATION_ANCHOR');
      return { ...loaded, source: source.replace(spec.from, spec.to) };
    }});`) : null;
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
  it('kills single-sample and missing-evidence mutations by assertions, with passing controls', () => {
    green(run('sampling')); green(run('diagnostics'));
    const mutations = [
      { behavior: 'sampling', file: './lib/latency.mjs', from: 'sample < 20', to: 'sample < 1' },
      { behavior: 'diagnostics', file: './lib/latency.mjs', from: 'samplesMs: [...samples]', to: 'samplesMs: []' },
      { behavior: 'diagnostics', file: './lib/browser-last.mjs', from: 'reason: message,', to: 'reason: blocked,' },
      { behavior: 'diagnostics', file: './lib/browser-last.mjs', from: 'console.error(message);', to: '' },
    ];
    for (const mutation of mutations) {
      const result = run(mutation.behavior, mutation);
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(1);
      expect(result.stderr).toContain('AssertionError');
      expect(result.stderr).not.toMatch(/MUTATION_ANCHOR|SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND/);
    }
  }, 180000);
});
