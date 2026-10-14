import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FilePool, MemoryPool, createAccountLeases, memoryFixtureAdapter } from './lib/account-pool.mjs';
import { coverageReport, scanClientSource } from './lib/action-discovery.mjs';
import { runProtocolDefinition, mockProtocolAdapter } from './lib/protocol-check.mjs';
import { actionSegments, latencyReport, latencyTrend } from './lib/latency.mjs';
import { runTool } from './test-tooling.mjs';

describe('G8L-184 redo regressions', () => {
  it('publishes the lease and baseline before changing fixture state', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'g184-redo-'));
    try {
      const file = path.join(dir, 'pool.json'), store = new FilePool(file), adapter = memoryFixtureAdapter();
      const configure = adapter.configure.bind(adapter);
      adapter.configure = async (row, scenario) => {
        const saved = JSON.parse(await readFile(file, 'utf8'))[0];
        expect(saved.lease.token).toBe(row.lease.token);
        expect(saved.baseline.hpPercent).toBe(100);
        await configure(row, scenario);
      };
      const pool = createAccountLeases({ store, adapter });
      await pool.withFixture({ scenario: { hpPercent: 60 } }, async (lease: { charId: number }) => {
        expect(adapter.states.get(lease.charId).hpPercent).toBe(60);
      });
      expect(JSON.parse(await readFile(file, 'utf8'))[0].lease).toBeNull();
      expect(adapter.states.get(1).hpPercent).toBe(100);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('retains ownership when persisting configured state fails, then resets before reclaim', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'g184-redo-io-'));
    try {
      const file = path.join(dir, 'pool.json'), durable = new FilePool(file), adapter = memoryFixtureAdapter();
      let now = 0, calls = 0;
      const store = { transact: async (fn: Parameters<FilePool['transact']>[0]) => {
        if (++calls !== 2) return durable.transact(fn);
        await fn(JSON.parse(await readFile(file, 'utf8')));
        throw new Error('IO_FAULT');
      } };
      const pool = createAccountLeases({ store, adapter, now: () => now, ttlMs: 1000 });
      await expect(pool.acquire({ scenario: { hpPercent: 60 } })).rejects.toThrow('IO_FAULT');
      expect(JSON.parse(await readFile(file, 'utf8'))[0].lease.owner).toBe('G8L-184');
      expect(adapter.states.get(1).hpPercent).toBe(60);
      now = 1001;
      await pool.reclaim();
      expect(adapter.states.get(1).hpPercent).toBe(100);
      expect(JSON.parse(await readFile(file, 'utf8'))[0].lease).toBeNull();
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('keeps an account with a failed baseline out of the reusable pool', async () => {
    const store = new MemoryPool(), adapter = memoryFixtureAdapter();
    adapter.snapshot = async () => { throw new Error('SNAPSHOT_UNAVAILABLE'); };
    const pool = createAccountLeases({ store, adapter });
    await expect(pool.acquire()).rejects.toThrow('BASELINE_CAPTURE_FAILED');
    expect(store.rows[0].cleanupError).toBe('SNAPSHOT_UNAVAILABLE');
    expect(adapter.states.get(1).hpPercent).toBe(100);
  });
  it('checks character and owner even when the release token is correct', async () => {
    const store = new MemoryPool(), pool = createAccountLeases({ store, adapter: memoryFixtureAdapter() });
    const lease = await pool.acquire();
    await expect(pool.release({ ...lease, charId: lease.charId + 1 })).rejects.toThrow('OWNER_MISMATCH');
    await expect(pool.release({ ...lease, owner: 'other-run' })).rejects.toThrow('OWNER_MISMATCH');
    expect(store.rows[0].lease.token).toBe(lease.token);
    await pool.release(lease);
  });
  it('requires successful current-source execution for every declared variant', () => {
    const action = { id: 'item', sourceHash: 'current', file: 'app.js', kind: 'request' };
    const inventory = { actions: [action], missing: [] };
    const definitions = ['use', 'equip'].map(name => ({ actionId: action.id, sourceHash: action.sourceHash, name, status: 'READY' }));
    const records = definitions.map(d => ({ ...d, result: 'SOURCE_PROTOCOL_PASS', assertions: { state: 1 } }));
    expect(coverageReport(inventory, definitions).covered).toBe(0);
    expect(coverageReport(inventory, definitions, records).covered).toBe(1);
    expect(coverageReport(inventory, definitions, [records[0]]).covered).toBe(0);
    expect(coverageReport(inventory, definitions, [...records, { ...records[1], result: 'FAIL' }]).covered).toBe(0);
    expect(coverageReport(inventory, definitions, records.map(r => ({ ...r, sourceHash: 'old' }))).covered).toBe(0);
  });
  it('discovers global transports and their aliases without a fixed action list', () => {
    const scan = scanClientSource("const send = globalThis.fetch; send('/api/new'); window.fetch('/api/other'); new window.EventSource('/api/stream');", 'changed.js');
    expect(scan.actions.map(a => a.endpoint)).toEqual(['/api/new', '/api/other', '/api/stream']);
  });
  it('rejects a 202 reply from an interaction before it can pass on local UI state', async () => {
    const source = "const api = async (url,options) => (await fetch(url,options)).json(); button.onclick=async()=>{ await api('/api/change',{method:'POST',body:'{}'}); done=true; };";
    const action = scanClientSource(source, 'fixture.js').actions.find(a => a.kind === 'interaction');
    const definition = { actionId: action.id, sourceHash: action.sourceHash, name: 'queued interaction', status: 'READY',
      bindings: { done: false }, expectedRequest: { url: '/api/change', method: 'POST', body: {} },
      expectedResponse: { status: 'QUEUED' }, httpStatus: 202, stateChecks: [{ expression: 'done', equals: true }] };
    const result = await runProtocolDefinition({ action, definition, sourceText: source, adapter: mockProtocolAdapter(definition) });
    expect(result.result).not.toBe('SOURCE_PROTOCOL_PASS');
    expect(result.reason).toBe('TERMINAL_AND_READBACK_REQUIRED');
  });
  it('checks transport status independently of an equal JSON response', async () => {
    const source = "const api = async (url,options) => (await fetch(url,options)).json(); api('/api/state');";
    const action = scanClientSource(source, 'fixture.js').actions.find(a => a.callee === 'api');
    const definition = { actionId: action.id, sourceHash: action.sourceHash, status: 'READY', expectedRequest: { url: '/api/state', method: 'GET', body: null }, expectedResponse: { ok: true } };
    const result = await runProtocolDefinition({ action, definition, sourceText: source,
      adapter: { request: async () => ({ body: { ok: true }, status: 403 }) } });
    expect(result.reason).toBe('RESPONSE_STATUS_MISMATCH');
  });
  it('does not claim empty latency or compare unrelated actions with the same display name', () => {
    expect(latencyReport([]).result).toBe('NOT_MEASURED');
    const sample = { actionId: 'a', name: 'same', result: 'SOURCE_PROTOCOL_PASS', marks: { client_send: 0, client_parse: 5, state_update: 10 } };
    const before = latencyReport([sample]), after = latencyReport([{ ...sample, actionId: 'b' }]);
    expect(latencyTrend(after, before).result).toBe('PARTIAL_COMPARISON');
    expect(latencyTrend(after, before).newlyMeasured).toEqual(['same']);
    expect(actionSegments({ ...sample, requestTimings: [{}, {}] }).sendToReceive).toBeNull();
  });
  it('rejects Production preparation before opening a connection', async () => {
    await expect(runTool('accounts', { mode: 'sql', production: true, execute: true }, {
      db: { execute: async () => { throw new Error('MUST_NOT_CONNECT'); } },
    })).rejects.toThrow('PRODUCTION_WRITES_FORBIDDEN');
  });
  it('rejects non-isolated database names without accessing an injected connection', async () => {
    let accesses = 0;
    const db = { execute: async () => { accesses++; throw new Error('MUST_NOT_ACCESS_DB'); },
      end: async () => { accesses++; } };
    for (const database of ['ragnarok', 'other_schema']) {
      await expect(runTool('accounts', { mode: 'sql', database, execute: true }, { db }))
        .rejects.toThrow('NON_PRODUCTION_TARGET_REQUIRED');
    }
    expect(accesses).toBe(0);
  });
});
