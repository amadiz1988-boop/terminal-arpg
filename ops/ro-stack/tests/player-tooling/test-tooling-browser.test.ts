import { describe, it, expect } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { scanClientSource, coverageReport } from './lib/action-discovery.mjs';
import { runProtocolDefinition, mockProtocolAdapter } from './lib/protocol-check.mjs';
import { latencyReport } from './lib/latency.mjs';
import { browserLastGate, runBrowserLast, EXPERIENCE_VIEWPORTS } from './lib/browser-last.mjs';
import { activeTestLease } from './lib/account-pool.mjs';

const lease = { username: 'jobtest_t184_fixture', characterName: 'jobtest_t184_fixture', isTest: true,
  owner: 'G8L-184', role: 'TEST_PLAYER', groupId: 0, charId: 1, token: 'only-memory-lease', expiresAt: 10000 };
const protocol = { result: 'PROTOCOL_PASS', coverage: { result: 'COVERED' },
  results: [{ actionId: 'inventory', result: 'SOURCE_PROTOCOL_PASS' }] };
const latency = { result: 'MEASURED', warnings: [], actions: [{ actionId: 'inventory', sampleCount: 20, failures: [], segments: { total: { p95Ms: 10 } } }] };
const scenario = { actions: [{ actionId: 'inventory', name: '背包', selector: '#inventory', visibleCondition: 'true' }] };

describe('G8L-184 browser last', () => {
  it('returns a failing CLI exit code for blocked acceptance so CI cannot count it as green', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'g8l184-browser-gate-'));
    try {
      const current = path.join(dir, 'current.json');
      await writeFile(current, JSON.stringify({ protocol: { result: 'INCOMPLETE_COVERAGE' }, latency }));
      const result = spawnSync(process.execPath, ['ops/ro-stack/tests/player-tooling/test-tooling.mjs', 'browser-last', '--current', current],
        { cwd: process.cwd(), encoding: 'utf8', windowsHide: true, timeout: 5000 });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(2);
      expect(JSON.parse(result.stdout)).toMatchObject({ result: 'BLOCKED', browser: 'NOT_RUN' });
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('stops before launching a browser when A/B or C is incomplete', async () => {
    let launched = 0;
    const result = await runBrowserLast({ protocol: { ...protocol, result: 'INCOMPLETE_COVERAGE' }, latency,
      lease, now: () => 0, launch: async () => { launched++; } });
    expect(result.reason).toBe('HEADLESS_PROTOCOL_INCOMPLETE'); expect(launched).toBe(0);
    expect(browserLastGate({ protocol, latency: { ...latency, warnings: [1] }, lease, now: 0 })).toBe('HEADLESS_LATENCY_NOT_PASSED');
    expect(browserLastGate({ protocol, latency: { ...latency, actions: [] }, lease, now: 0 })).toBe('HEADLESS_LATENCY_NOT_MEASURED');
    expect(browserLastGate({ protocol, latency, lease: { ...lease, groupId: 99 }, now: 0 })).toBe('C_TEST_PLAYER_LEASE_REQUIRED');
  });
  it('defaults to dry-run and derives scenarios from verified actions, with desktop and mobile viewports', async () => {
    const result = await runBrowserLast({ protocol, latency, lease, scenario, origin: 'http://127.0.0.1:8788', now: () => 0 });
    expect(result.result).toBe('DRY_RUN'); expect(result.browser).toBe('NOT_RUN');
    expect(EXPERIENCE_VIEWPORTS.map(v => v.width)).toEqual([1440, 390]);
    const missing = await runBrowserLast({ protocol, latency, lease,
      scenario: { actions: [{ ...scenario.actions[0], actionId: 'unverified' }] }, origin: 'http://127.0.0.1:8788', now: () => 0 });
    expect(missing.reason).toBe('BROWSER_ACTION_NOT_HEADLESS_VERIFIED');
  });
  it('cleans the owned browser when an actual connection operation fails', async () => {
    let cleaned = 0;
    const result = await runBrowserLast({ protocol, latency, lease, scenario, origin: 'http://127.0.0.1:8788',
      execute: true, chrome: 'mock-only', output: process.cwd(), now: () => 0,
      verifyLease: async () => true,
      launch: async () => ({ cdp: { call: async () => { throw new Error('CDP_FAILURE'); } },
        cleanup: async () => { cleaned++; return { browser: true, listener: true, profile_removed: true }; } }) });
    expect(result.result).toBe('FAIL'); expect(result.reason).toBe('CDP_FAILURE');
    expect(cleaned).toBe(1); expect(result.cleanup.profile_removed).toBe(true);
  });
  it('admits only measured priority scope and preserves full uncovered coverage', () => {
    const records = Array.from({ length: 20 }, () => ({ actionId: 'inventory', sourceHash: 'current-action', name: '背包', result: 'SOURCE_PROTOCOL_PASS', assertions: { request: 1, response: 1, state: 1 } }));
    const partial = { sourceDigest: 'current', result: 'INCOMPLETE_COVERAGE', coverage: { result: 'UNCOVERED', uncovered: ['other'] },
      results: records, priorityGate: { result: 'PRIORITY_COVERED', minimumSamples: 20, sourceDigest: 'current', gaps: [],
        scenarios: [{ actionId: 'inventory', sourceHash: 'current-action', name: '背包', result: 'PASS', sampleCount: 20 }] } };
    const measured = { ...latency, sourceDigest: 'current', actions: [{ ...latency.actions[0], name: '背包' }] };
    expect(browserLastGate({ protocol: partial, latency: measured, lease, now: 0 })).toBeNull();
    expect(partial.coverage.uncovered).toEqual(['other']);
    expect(browserLastGate({ protocol: { ...partial, results: records.slice(1) }, latency: measured, lease, now: 0 })).toBe('HEADLESS_PROTOCOL_INCOMPLETE');
    expect(browserLastGate({ protocol: { ...partial, results: records.map(r => ({ ...r, sourceHash: 'old' })) }, latency: measured, lease, now: 0 })).toBe('HEADLESS_PROTOCOL_INCOMPLETE');
    expect(browserLastGate({ protocol: partial, latency: { ...measured, sourceDigest: 'old' }, lease, now: 0 })).toBe('HEADLESS_LATENCY_NOT_MEASURED');
    expect(browserLastGate({ protocol: partial, latency: measured, lease: { ...lease, owner: 'HP60' }, now: 0 })).toBe('C_TEST_PLAYER_LEASE_REQUIRED');
  });
  it('refuses a returned lease before launching even if its saved file has not expired', async () => {
    const saved = { ...lease, accountId: 1 };
    const row = { ...saved, lease: { token: lease.token, owner: lease.owner, expiresAt: lease.expiresAt } };
    expect(activeTestLease(saved, [row], 0)).toBe(true);
    expect(activeTestLease(saved, [{ ...row, lease: null }], 0)).toBe(false);
    let launched = 0;
    const result = await runBrowserLast({ protocol, latency, lease: saved, scenario,
      origin: 'http://127.0.0.1:8788', now: () => 0, execute: true,
      verifyLease: async () => false, launch: async () => { launched++; } });
    expect(result.reason).toBe('C_ACTIVE_TEST_PLAYER_LEASE_REQUIRED'); expect(launched).toBe(0);
  });
  it('measures and cleans a real isolated Chrome in both viewports', {
    skip: process.platform !== 'win32' || !existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe'),
    timeout: 30000,
  }, async () => {
    const source = 'button.onclick=()=>{visible=true;};';
    const action = scanClientSource(source, 'driver-fixture.js').actions[0];
    const definition = { actionId: action.id, sourceHash: action.sourceHash, name: 'driver fixture', status: 'READY',
      bindings: { visible: false }, stateChecks: [{ expression: 'visible', equals: true }] };
    // This case verifies the Chrome driver, not the source-VM's wall-clock performance.
    let tick = 0;
    const records = [await runProtocolDefinition({ action, definition, sourceText: source,
      adapter: mockProtocolAdapter(definition), now: () => tick++ })];
    expect(records[0].result).toBe('SOURCE_PROTOCOL_PASS');
    expect(records[0].marks).toEqual({ client_send: 0, client_parse: 1, state_update: 2 });
    const sourceDigest = action.sourceHash;
    const verified = { result: 'PROTOCOL_PASS', sourceDigest, results: records,
      coverage: coverageReport({ actions: [action], missing: [] }, [definition], records) };
    const measured = latencyReport(records, { sourceDigest });
    const dir = await mkdtemp(path.join(tmpdir(), 'g184-browser-driver-'));
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><button id="button">Open</button><script>
        window.getServiceEntryIdentity=()=>1;window.visible=false;const button=document.querySelector('#button');${source}</script>`);
    });
    try {
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as { port: number }).port;
      const result = await runBrowserLast({ protocol: verified, latency: measured,
        lease: { ...lease, expiresAt: Date.now() + 60000 }, origin: `http://127.0.0.1:${port}/`,
        scenario: { actions: [{ actionId: action.id, name: 'driver fixture', selector: '#button',
          visibleCondition: 'window.visible', responseThresholdMs: 500 }], minimumFps: 10, maximumLongTaskMs: 2000 },
        execute: true, output: dir, sampleMs: 1500, verifyLease: async () => true });
      expect(result.result, result.reason).toBe('BROWSER_UI_PASS');
      if (!result.views) throw new Error('BROWSER_VIEWS_MISSING');
      expect(result.views.map(v => v.viewport.width)).toEqual([1440, 390]);
      expect(result.views.every(v => v.metrics.loadMs >= 0 && v.interactions[0].visibleResponseMs >= 0)).toBe(true);
      expect(result.cleanup).toMatchObject({ browser: true, listener: true, profile_removed: true });
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  });
});
