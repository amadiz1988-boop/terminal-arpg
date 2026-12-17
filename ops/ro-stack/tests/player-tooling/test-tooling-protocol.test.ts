import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { scanClientSource, discoverPlayerActions, coverageReport, generateDefinitions } from './lib/action-discovery.mjs';
import { runProtocolDefinition, mockProtocolAdapter, assertTerminalMutation, liveReadOnlyAdapter } from './lib/protocol-check.mjs';
import { createHeadlessClient, sourceResponse } from './lib/headless-client.mjs';
import { defaultProtocolDefinitions, protocolSource } from './test-tooling.mjs';
import { priorityGate } from './lib/priority-gate.mjs';
import config from './vitest.config.mjs';
import { playerPageSource } from '../../../../scripts/lib/player-page-source.mjs';

const clientText = await playerPageSource();
const inventory = await discoverPlayerActions(process.cwd());
// G8L-211: the polled /api/live-position read is gone (position is a pushed `position` event). The same request -> parser ->
// state-update chain is exercised on the current one-shot authoritative read, refreshOnce(full) -> applyStateBody.
const stateRead = defaultProtocolDefinitions(inventory).find(d => d.name === '角色完整狀態讀回');
const position = inventory.actions.find(a => a.id === stateRead.actionId);
const positionDefinition = () => stateRead;

describe('G8L-184 dynamic bidirectional protocol', () => {
  it('serializes fixture files without extending test deadlines or enabling retries', () => {
    expect(config.test.fileParallelism).toBe(false);
    expect(config.test.testTimeout).toBeUndefined();
    expect(config.test.retry).toBeUndefined();
  });
  it('discovers the current reachable Web, every callsite and uncovered new actions', () => {
    expect(inventory.missing).toEqual([]);
    for (const endpoint of ['/api/item-action', '/api/status-point', '/api/skill-point', '/api/social'])
      expect(inventory.actions.some(a => a.endpoint === endpoint)).toBe(true);
    expect(inventory.actions.some(a => a.kind === 'subscription' && a.endpoint?.startsWith('/api/state-stream'))).toBe(true);
    for (const event of ['combat', 'command', 'patch'])
      expect(inventory.actions.some(a => a.kind === 'incoming' && a.event === event)).toBe(true);
    const newer = scanClientSource("button.onclick=()=>api('/api/new-player-action',{method:'POST'});", 'new.js');
    expect(coverageReport({ ...inventory, actions: newer.actions }, []).result).toBe('UNCOVERED');
    expect(coverageReport(inventory, generateDefinitions(inventory)).covered).toBe(0);
    expect(coverageReport(inventory, [positionDefinition()])).toMatchObject({ covered: 0, defined: 1 });
  });
  it('executes actual client request construction, parser and minimap state update without a browser', async () => {
    const definition = positionDefinition();
    const result = await runProtocolDefinition({ action: position, definition, sourceText: clientText,
      adapter: mockProtocolAdapter(definition) });
    expect(result.result).toBe('SOURCE_PROTOCOL_PASS');
    expect(result.requestTimings).toHaveLength(1);
    expect(result.requestTimings?.[0].parsedMs).toBeGreaterThanOrEqual(result.requestTimings?.[0].responseReceivedMs ?? Infinity);
    expect(result.stages?.map(s => s.stage)).toEqual(['client_send', 'server_receive', 'server_response', 'transport', 'client_parse', 'state_update']);
  });
  it('reports the first broken signal, response, parser or state transition', async () => {
    const definition = positionDefinition();
    const changed = { ...position, argumentSource: ["'/api/WRONG'"] };
    const send = await runProtocolDefinition({ action: changed, definition, sourceText: clientText, adapter: mockProtocolAdapter(definition) });
    expect(send.firstBrokenTransition).toBe('server_receive');
    const response = await runProtocolDefinition({ action: position, definition, sourceText: clientText,
      adapter: mockProtocolAdapter(definition, { response: { ok: true } }) });
    expect(response.firstBrokenTransition).toBe('client_parse');
    const malformed = await runProtocolDefinition({ action: position, definition, sourceText: clientText,
      adapter: { request: async () => sourceResponse('{broken') } });
    expect(malformed.firstBrokenTransition).toBe('client_parse');
    const wrong = { ...definition, stateChecks: [{ expression: 'lastState.derived.playerX', equals: 999 }] };
    const state = await runProtocolDefinition({ action: position, definition: wrong, sourceText: clientText, adapter: mockProtocolAdapter(definition) });
    expect(state.firstBrokenTransition).toBe('state_update');
  });
  it('replays the actual SSE callback, separating server generation and event transport failures', async () => {
    // The pushed gameplay event goes through the auxiliary stream listener exactly as the client registers it.
    const definition = defaultProtocolDefinitions(inventory).find(d => d.name === 'log 推送事件更新');
    const action = inventory.actions.find(a => a.id === definition.actionId);
    expect(action.kind).toBe('incoming');
    expect((await runProtocolDefinition({ action, definition, sourceText: clientText, adapter: mockProtocolAdapter(definition) })).result).toBe('SOURCE_PROTOCOL_PASS');
    for (const [fault, transition] of [['generate', 'server_generate'], ['transport', 'transport']]) {
      const result = await runProtocolDefinition({ action, definition, sourceText: clientText, adapter: mockProtocolAdapter(definition, { [fault]: true }) });
      expect(result.firstBrokenTransition).toBe(transition);
    }
  });
  it('never treats an accepted or queued mutation as success; revision, receipt and readback are required', () => {
    const expected = { commandId: 'command-1', beforeRevision: 10, receiptRequired: true,
      receipt: { resultingRevision: 11, outcome: 'CONFIRMED' }, readback: { itemId: 501, inventoryIndex: 2, inventoryGeneration: 8, amount: 1 } };
    const queued = { commandId: 'command-1', status: 'ACCEPTED', resultingRevision: 11, receipt: expected.receipt };
    expect(() => assertTerminalMutation(queued, expected, expected.readback)).toThrow('NOT_CONFIRMED');
    const confirmed = { ...queued, status: 'CONFIRMED' };
    expect(() => assertTerminalMutation(confirmed, expected, expected.readback)).not.toThrow();
    expect(() => assertTerminalMutation(confirmed, { ...expected, beforeRevision: undefined }, expected.readback)).toThrow('EXPECTED_REVISION_REQUIRED');
    expect(() => assertTerminalMutation(confirmed, expected, { ...expected.readback, inventoryGeneration: 7 })).toThrow('READBACK');
    expect(() => assertTerminalMutation({ ...confirmed, receipt: null }, expected, expected.readback)).toThrow('RECEIPT');
  });
  it('keeps live mutation fail-closed and never sends it to production', async () => {
    const mutation = inventory.actions.find(a => a.endpoint === '/api/item-action');
    let requests = 0;
    const result = await runProtocolDefinition({ action: mutation,
      definition: { actionId: mutation.id, sourceHash: mutation.sourceHash }, sourceText: clientText, mode: 'live', adapter: {
        request: async () => { requests++; } } });
    expect(result.result).toBe('BLOCKED'); expect(requests).toBe(0);
    await expect(liveReadOnlyAdapter('http://127.0.0.1:8788').request({ url: 'https://other.invalid/api/state', method: 'GET', body: null }, { signal: AbortSignal.timeout(1000) })).rejects.toThrow('CANONICAL');
  });
  it('refuses to substitute the api parser for a raw fetch or another client wrapper', async () => {
    const definition = positionDefinition();
    let requests = 0;
    const result = await runProtocolDefinition({ action: { ...position, callee: 'fetch' },
      definition, sourceText: clientText, adapter: { request: async () => { requests++; } } });
    expect(result.result).toBe('UNCOVERED');
    expect(result.reason).toBe('CLIENT_WRAPPER_SCENARIO_REQUIRED');
    expect(requests).toBe(0);
  });
  it('bounds unresponsive transport and refuses stale or placeholder scenarios', async () => {
    const definition = positionDefinition();
    const result = await runProtocolDefinition({ action: position, definition, sourceText: clientText,
      timeoutMs: 5, adapter: { request: () => new Promise(() => {}) } });
    expect(result.reason).toBe('PROTOCOL_TIMEOUT');
    expect((await runProtocolDefinition({ action: position, definition: { ...definition, sourceHash: 'old' }, sourceText: clientText })).result).toBe('UNCOVERED');
    expect((await runProtocolDefinition({ action: position, definition: generateDefinitions({ actions: [position] })[0], sourceText: clientText })).result).toBe('UNCOVERED');
  });
  it('loads the real account lifecycle and invalidates scopes on auth changes', () => {
    const client = createHeadlessClient(clientText);
    client.evaluate('globalThis.oldAccount = captureClassicAccountScope()');
    expect(client.evaluate('oldAccount.isCurrent()')).toBe(true);
    client.evaluate('beginClassicAuthIntent()');
    expect(client.evaluate('oldAccount.isCurrent()')).toBe(false);
    expect(client.evaluate('oldAccount.signal.aborted')).toBe(true);
    expect(client.evaluate('captureClassicAccountScope().isCurrent()')).toBe(true);
  });
  it('uses current client parsing for HTTP error and non-JSON payloads', async () => {
    const client = createHeadlessClient(clientText, { fetch: async () => sourceResponse({ error: 'denied' }, { status: 403 }) });
    await expect(client.request(["'/api/state'"])).rejects.toMatchObject({ status: 403 });
    const malformed = createHeadlessClient(clientText, { fetch: async () => sourceResponse('<html>unavailable</html>') });
    await expect(malformed.request(["'/api/state'"])).rejects.toMatchObject({ code: 'NON_JSON_RESPONSE' });
  });
  // Every definition is run twice against a fresh headless client. Under host load that loop crosses the
  // 5s default (measured 5186ms at cpu 0.90) without failing any assertion. The ceiling is the same 120s
  // the process project uses; the assertions below are unchanged.
  it('runs representative chat, log, minimap, item, equipment, stat and skill definitions against the actual Web', { timeout: 120_000 }, async () => {
    const definitions = defaultProtocolDefinitions(inventory);
    for (const definition of definitions) {
      const action = inventory.actions.find(a => a.id === definition.actionId);
      const sourceText = await protocolSource(inventory, action, definition);
      for (let repeat = 0; repeat < 2; repeat++) {
        const result = await runProtocolDefinition({ action, definition, sourceText, adapter: mockProtocolAdapter(definition) });
        expect(result.result, `${definition.name}: ${result.reason}`).toBe('SOURCE_PROTOCOL_PASS');
      }
    }
    expect(definitions.some(d => d.name.includes('聊天'))).toBe(true);
    expect(definitions.some(d => d.name.includes('log'))).toBe(true);
    expect(definitions.some(d => d.name.includes('技能'))).toBe(true);
    expect(coverageReport(inventory, definitions).result).toBe('UNCOVERED');
  });
  it('runs the real raw-fetch wrapper and catches its parser before state update', async () => {
    const action = inventory.actions.find(a => a.owner === 'loadFarmMapAvailability' && a.kind === 'request');
    const definition = defaultProtocolDefinitions(inventory).find(d => d.actionId === action.id);
    const result = await runProtocolDefinition({ action, definition, sourceText: clientText,
      adapter: { request: async () => sourceResponse({ maps: [], towns: [] }) } });
    expect(result.result).toBe('FAIL');
    expect(result.firstBrokenTransition).toBe('client_parse');
    expect(result.reason).toContain('格式錯誤');
  });
  it('G8L-211: the legacy supply form workflows are gone; the four authoritative supply phase projections remain', () => {
    const names = defaultProtocolDefinitions(inventory).map(d => d.name);
    expect(names.filter(name => /補給設定|補給表單/.test(name))).toEqual([]);
    expect(names.filter(name => name.startsWith('HP60補給往返投影'))).toHaveLength(4);
  });
  it('detects a wrong response even when a real client callback ignores the returned value', async () => {
    const definition = defaultProtocolDefinitions(inventory).find(d => d.name === '登入表單真實submit回呼');
    const action = inventory.actions.find(a => a.id === definition.actionId);
    const adapter = mockProtocolAdapter(definition), request = adapter.request.bind(adapter);
    adapter.request = async (signal, context) => context?.index === 0 ? sourceResponse({ account: { accountId: 999 } }) : request(signal, context);
    const result = await runProtocolDefinition({ action, definition, sourceText: clientText, adapter });
    expect(result.result).toBe('FAIL');
    expect(result.reason).toBe('RESPONSE_CONTENT_MISMATCH');
  });
  it('rejects queued shop receipts and wrong dual storage projections using the actual controllers', async () => {
    for (const name of ['商店購買 submit', '倉庫存入 submit']) {
      const original = defaultProtocolDefinitions(inventory).find(d => d.name === name);
      const definition = { ...original, exchanges: structuredClone(original.exchanges) };
      if (name.startsWith('商店')) definition.exchanges[1].response.command.status = 'ACCEPTED';
      else definition.exchanges[2].response.storage[0].amount = 99;
      const action = inventory.actions.find(a => a.id === definition.actionId);
      const result = await runProtocolDefinition({ action, definition, sourceText: await protocolSource(inventory, action, definition),
        adapter: mockProtocolAdapter(definition) });
      expect(result.result).not.toBe('SOURCE_PROTOCOL_PASS');
    }
  });
  it('keeps whole-Web gaps while rejecting a missing, stale or assertion-free common workflow', () => {
    const required = defaultProtocolDefinitions(inventory);
    const records = required.flatMap(d => Array.from({ length: 20 }, () => ({ actionId: d.actionId, sourceHash: d.sourceHash, name: d.name,
      result: 'SOURCE_PROTOCOL_PASS', assertions: { request: 1, response: 1, state: 1 } })));
    expect(priorityGate(inventory, required, required, records).result).toBe('PRIORITY_COVERED');
    expect(coverageReport(inventory, required).uncovered.length).toBeGreaterThan(0);
    const missing = required.filter(d => d.name !== '商店購買 submit');
    expect(priorityGate(inventory, required, missing, records).result).toBe('BLOCKED');
    const stale = required.map(d => d.name === '倉庫存入 submit' ? { ...d, sourceHash: 'old' } : d);
    expect(priorityGate(inventory, required, stale, records).result).toBe('BLOCKED');
    expect(priorityGate(inventory, required, required, records.map(r => ({ ...r, sourceHash: 'old' }))).result).toBe('BLOCKED');
    expect(priorityGate(inventory, required, required, records.map(r => ({ ...r, assertions: { ...r.assertions, response: 0 } }))).result).toBe('BLOCKED');
    const removed = required.filter(d => !d.name.startsWith('商店'));
    expect(priorityGate(inventory, removed, removed, records).gaps.some(g => g.reason === 'COMMON_WORKFLOW_MISSING')).toBe(true);
  });
});
