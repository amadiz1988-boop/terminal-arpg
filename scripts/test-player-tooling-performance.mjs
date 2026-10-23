import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { scanClientSource, coverageReport } from '../ops/ro-stack/tests/player-tooling/lib/action-discovery.mjs';
import { runProtocolDefinition, mockProtocolAdapter } from '../ops/ro-stack/tests/player-tooling/lib/protocol-check.mjs';
import { latencyReport } from '../ops/ro-stack/tests/player-tooling/lib/latency.mjs';
import { runBrowserLast } from '../ops/ro-stack/tests/player-tooling/lib/browser-last.mjs';
import { withPerformanceLease } from '../ops/ro-stack/tests/player-tooling/lib/performance-lease.mjs';

const cpuSnapshot = () => os.cpus().map(cpu => ({ ...cpu.times }));
const cpuBusy = (before, after) => {
  const deltas = after.map((times, i) => ({ idle: times.idle - before[i].idle,
    total: Object.keys(times).reduce((sum, key) => sum + times[key] - before[i][key], 0) }));
  return 100 * (1 - deltas.reduce((sum, t) => sum + t.idle, 0) / deltas.reduce((sum, t) => sum + t.total, 0));
};

test('player-tooling real 150ms protocol and 500ms Chrome performance under heavy-test lease', { timeout: 30000 }, async t => {
  await withPerformanceLease(async lease => {
    assert.ok(os.freemem() >= 4.5 * 2 ** 30, 'RESOURCE_BLOCKED: 4.5 GiB required');
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
    const cpuBefore = cpuSnapshot(), start = Date.now(), freeBeforeGiB = os.freemem() / 2 ** 30;
    const source = 'button.onclick=()=>{visible=true;};';
    const action = scanClientSource(source, 'driver-fixture.js').actions[0];
    const definition = { actionId: action.id, sourceHash: action.sourceHash, name: 'driver fixture', status: 'READY',
      bindings: { visible: false }, stateChecks: [{ expression: 'visible', equals: true }] };
    // No injected clock here: this lane, unlike the driver functional test, measures real time.
    const records = [await runProtocolDefinition({ action, definition, sourceText: source, adapter: mockProtocolAdapter(definition) })];
    const sourceDigest = action.sourceHash;
    const measured = latencyReport(records, { sourceDigest });
    const verified = { result: 'PROTOCOL_PASS', sourceDigest, results: records,
      coverage: coverageReport({ actions: [action], missing: [] }, [definition], records) };
    const dir = await mkdtemp(path.join(os.tmpdir(), 'g211-browser-performance-'));
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><button id="button">Open</button><script>
        window.getServiceEntryIdentity=()=>1;window.visible=false;const button=document.querySelector('#button');${source}</script>`);
    });
    let browser;
    try {
      assert.equal(records[0].result, 'SOURCE_PROTOCOL_PASS');
      assert.equal(measured.result, 'MEASURED', JSON.stringify(measured.warnings));
      assert.equal(measured.thresholds.total.p95Ms, 150);
      assert.ok(measured.actions[0].segments.total.p95Ms <= 150);
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      const port = server.address().port;
      browser = await runBrowserLast({ protocol: verified, latency: measured,
        lease: { username: 'jobtest_t184_fixture', characterName: 'jobtest_t184_fixture', isTest: true,
          owner: 'G8L-184', role: 'TEST_PLAYER', groupId: 0, charId: 1, token: 'only-memory-lease', expiresAt: Date.now() + 60000 },
        origin: `http://127.0.0.1:${port}/`,
        scenario: { actions: [{ actionId: action.id, name: 'driver fixture', selector: '#button',
          visibleCondition: 'window.visible', responseThresholdMs: 500 }], minimumFps: 10, maximumLongTaskMs: 2000 },
        chrome: process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome',
        execute: true, output: dir, sampleMs: 1500, verifyLease: async () => true });
      assert.equal(browser.result, 'BROWSER_UI_PASS', browser.reason);
      assert.deepEqual(browser.views.map(v => v.viewport.width), [1440, 390]);
      assert.ok(browser.views.every(v => v.metrics.loadMs >= 0 && v.interactions[0].visibleResponseMs >= 0 &&
        v.interactions[0].visibleResponseMs <= 500));
      assert.deepEqual(browser.cleanup, { browser: true, listener: true, profile_removed: true });
    } finally {
      t.diagnostic(JSON.stringify({ head, node: process.version, lease, durationMs: Date.now() - start,
        cpuBusyPercent: cpuBusy(cpuBefore, cpuSnapshot()), freeBeforeGiB, freeAfterGiB: os.freemem() / 2 ** 30,
        protocol: measured, browser }));
      try {
        if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      } finally { await rm(dir, { recursive: true, force: true }); }
    }
  });
});
