import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { createHeadlessClient, sourceResponse } from './headless-client.mjs';

export const PROTOCOL_STAGES = Object.freeze([
  'client_send', 'server_receive', 'server_response', 'transport', 'client_parse', 'command_confirm', 'authoritative_readback', 'state_update',
]);
const equal = (a, b) => isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
const safeError = e => String(e?.message ?? 'UNKNOWN').replace(/(?:password|token|cookie|authorization)\s*[:=]\s*\S+/gi, '[REDACTED]');

export function assertTerminalCommand(command, expected) {
  if (!Number.isSafeInteger(expected.beforeRevision) || expected.beforeRevision < 0)
    throw new Error('EXPECTED_REVISION_REQUIRED');
  if (!command || command.commandId !== expected.commandId || command.status !== 'CONFIRMED')
    throw new Error('COMMAND_NOT_CONFIRMED');
  if (!Number.isSafeInteger(command.resultingRevision) || command.resultingRevision <= expected.beforeRevision)
    throw new Error('COMMAND_REVISION_UNCONFIRMED');
  if (expected.receiptRequired && (!command.receipt || !equal(command.receipt, expected.receipt)))
    throw new Error('AUTHORITATIVE_RECEIPT_MISMATCH');
}

export function assertTerminalMutation(command, expected, readback) {
  assertTerminalCommand(command, expected);
  if (!readback || !equal(readback, expected.readback)) throw new Error('AUTHORITATIVE_READBACK_MISMATCH');
}

function evaluateChecks(checks, client) {
  for (const check of checks ?? []) {
    let actual;
    try { actual = client.evaluate(check.expression); }
    catch (error) {
      // A client error swallowed by the real code path (console.error) is the cause of a failed read.
      if (client.diagnostics.length) throw new Error(`${error.message}; CLIENT_DIAGNOSTIC_ERROR:${client.diagnostics[0]}`);
      throw error;
    }
    if (!equal(actual, check.equals)) throw new Error(`STATE_CHECK_FAILED:${check.expression}`);
  }
}

/** @param {{action: any, definition: any, sourceText: string, adapter?: any, mode?: string, now?: () => number, timeoutMs?: number}} options */
export async function runProtocolDefinition({ action, definition, sourceText, adapter, mode = 'mock',
  now = () => performance.now(), timeoutMs = 5000 }) {
  if (!definition || definition.actionId !== action.id || definition.sourceHash !== action.sourceHash)
    return { actionId: action.id, result: 'UNCOVERED', firstBrokenTransition: 'definition', reason: 'SOURCE_CHANGED_OR_SCENARIO_MISSING' };
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) throw new Error('INVALID_TIMEOUT');
  if (mode === 'live' && (action.kind !== 'request' || !action.readOnly))
    return { actionId: action.id, result: 'BLOCKED', firstBrokenTransition: 'admission', reason: 'LIVE_MUTATION_REQUIRES_ADMITTED_FIXTURE' };
  const stages = [], marks = {};
  let stage = 'client_send';
  const mark = (name, result = 'PASS') => { marks[name] = now(); stages.push({ stage: name, result }); };
  let timer;
  const controller = new AbortController();
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => {
    controller.abort(); reject(new Error('PROTOCOL_TIMEOUT'));
  }, timeoutMs); });
  try {
    if (!adapter || definition.status === 'NEEDS_SCENARIO') throw new Error('SCENARIO_NOT_DEFINED');
    let received = false, requestIndex = 0, queuedReply = false;
    const exchanges = definition.exchanges ?? [{ request: definition.expectedRequest,
      response: definition.expectedResponse, status: definition.httpStatus ?? 200 }];
    const responses = [], requestTimings = [];
    const fetch = async (url, options = {}) => {
      stage = 'server_receive';
      const request = { url: String(url), method: options.method ?? 'GET',
        body: options.body ? JSON.parse(options.body) : null };
      const timing = { index: requestIndex, url: request.url, method: request.method, clientSendMs: now(),
        serverReceiveMs: mode === 'live' ? null : now(), serverResponseMs: null, responseReceivedMs: null, parsedMs: null };
      const exchange = exchanges[requestIndex];
      const expected = exchange?.request;
      if (!expected || !equal(request, expected)) throw new Error('REQUEST_SIGNAL_MISMATCH');
      if (mode === 'live' && (request.method !== 'GET' || request.body !== null))
        throw new Error('LIVE_READONLY_REQUIRED');
      received = true;
      // Live server receipt needs authoritative trace marks; client entry is not server receipt.
      if (mode !== 'live') mark('server_receive');
      stage = 'server_response';
      const reply = await adapter.request(request, { signal: controller.signal, index: requestIndex++ });
      timing.responseReceivedMs = now();
      if (mode !== 'live') timing.serverResponseMs = timing.responseReceivedMs;
      if (mode !== 'live') mark('server_response');
      else {
        marks.server_receive = null; marks.server_response = null;
        stages.push({ stage: 'server_receive', result: 'NOT_MEASURED' }, { stage: 'server_response', result: 'NOT_MEASURED' });
      }
      stage = 'transport'; mark('transport');
      if (reply == null) throw new Error('RESPONSE_MISSING');
      stage = 'client_parse';
      const response = reply instanceof Response ? reply : sourceResponse(reply.body, reply);
      if (response.status !== (exchange.status ?? 200)) throw new Error('RESPONSE_STATUS_MISMATCH');
      queuedReply ||= response.status === 202;
      // Keep the actual client's parser; assert each raw response independently,
      // including handlers which swallow errors or return no value.
      responses.push({ response: response.clone(), expected: exchange.response });
      requestTimings.push(timing);
      return new Proxy(response, { get(target, key) {
        if (key === 'text' || key === 'json') return async () => {
          const body = await target[key](); timing.parsedMs = now(); return body;
        };
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      } });
    };
    const client = createHeadlessClient(sourceText, { fetch, bindings: definition.bindings,
      declarations: definition.declarations, settleFunctions: definition.settleFunctions });
    const execute = async () => {
      mark('client_send');
      let result;
      if (definition.initialize) client.evaluate(definition.initialize);
      if (action.kind === 'request') {
        if (definition.callbackSource) {
          if (!sourceText.includes(definition.callbackSource)) throw new Error('CLIENT_CALLBACK_SOURCE_CHANGED');
          result = await client.event(definition.callbackSource, definition.inputEvent ?? {});
        } else if (definition.executeFunction && definition.declarations?.includes(definition.executeFunction)) {
          result = await client.evaluate(`${definition.executeFunction}(${definition.executeArguments ?? ''})`);
        } else if (definition.executeExpression) {
          result = await client.evaluate(definition.executeExpression);
        } else {
          if (action.callee !== 'api') throw new Error('CLIENT_WRAPPER_SCENARIO_REQUIRED');
          result = await client.request(action.argumentSource);
        }
        if (!received) throw new Error('SERVER_DID_NOT_RECEIVE');
      } else if (action.kind === 'incoming') {
        stage = 'server_generate';
        const generated = await adapter.event(definition.event, { signal: controller.signal });
        if (!generated || !equal(generated, definition.expectedEvent)) throw new Error('SERVER_EVENT_MISMATCH');
        mark('server_generate'); stage = 'transport';
        const delivered = await adapter.deliver(generated, { signal: controller.signal });
        if (!delivered || !equal(delivered, generated)) throw new Error('EVENT_TRANSPORT_MISMATCH');
        mark('transport'); stage = 'client_parse';
        result = await client.event(action.callbackSource, { data: JSON.stringify(delivered), type: definition.event });
      } else if (action.kind === 'interaction') {
        if (!action.callbackSource) throw new Error('INTERACTION_REQUIRES_CLIENT_LOGIC_SCENARIO');
        result = await client.event(action.callbackSource, definition.inputEvent ?? {});
        if (definition.expectedRequest && !received) throw new Error('SERVER_DID_NOT_RECEIVE');
      } else throw new Error('INTERACTION_REQUIRES_CLIENT_LOGIC_SCENARIO');
      await client.settle();
      stage = 'client_parse';
      for (const response of responses) {
        if (response.expected == null) throw new Error('RESPONSE_ASSERTION_REQUIRED');
        const actual = await response.response.json();
        if (!equal(actual, response.expected)) throw new Error('RESPONSE_CONTENT_MISMATCH');
      }
      if (received && requestIndex !== exchanges.length) throw new Error('REQUEST_SEQUENCE_INCOMPLETE');
      if (definition.expectedResponse != null && !definition.callbackSource && !definition.executeExpression &&
          action.kind !== 'interaction' && !equal(result, definition.expectedResponse)) throw new Error('RESPONSE_CONTENT_MISMATCH');
      if (!definition.exchanges && definition.expectedResponse == null && action.kind === 'request') throw new Error('RESPONSE_ASSERTION_REQUIRED');
      mark('client_parse');
      stage = 'state_update';
      let readback;
      if (queuedReply || definition.terminal) {
        if (!definition.terminal || !adapter.command || !adapter.readback) throw new Error('TERMINAL_AND_READBACK_REQUIRED');
        stage = 'command_confirm';
        const terminal = await adapter.command(definition.terminal.commandId, { signal: controller.signal });
        assertTerminalCommand(terminal, definition.terminal);
        mark('command_confirm'); stage = 'authoritative_readback';
        readback = await adapter.readback({ signal: controller.signal });
        assertTerminalMutation(terminal, definition.terminal, readback);
        mark('authoritative_readback');
      } else if (definition.authority === 'READBACK') {
        stage = 'authoritative_readback';
        if (!adapter.readback || !definition.authoritativeReadback) throw new Error('AUTHORITATIVE_READBACK_REQUIRED');
        readback = await adapter.readback({ signal: controller.signal });
        if (!equal(readback, definition.authoritativeReadback)) throw new Error('AUTHORITATIVE_READBACK_MISMATCH');
        mark('authoritative_readback');
      }
      stage = 'state_update';
      if (action.kind === 'request' && !definition.callbackSource && !definition.executeFunction && !definition.executeExpression) {
        if (!definition.updateFunction || !definition.declarations?.includes(definition.updateFunction))
          throw new Error('CLIENT_UPDATE_SCENARIO_REQUIRED');
        client.context.__response = definition.updateFrom === 'readback' ? readback : result;
        await client.evaluate(`${definition.updateFunction}(${definition.updateArguments ?? '__response'})`);
      }
      if (definition.projectionFunction) {
        if (!definition.declarations?.includes(definition.projectionFunction)) throw new Error('CLIENT_PROJECTION_SCENARIO_REQUIRED');
        client.context.__response = readback ?? result;
        await client.evaluate(`${definition.projectionFunction}(${definition.projectionArguments ?? '__response'})`);
      }
      if (!definition.stateChecks?.length) throw new Error('STATE_ASSERTION_REQUIRED');
      evaluateChecks(definition.stateChecks, client);
      if (client.diagnostics.length) throw new Error(`CLIENT_DIAGNOSTIC_ERROR:${client.diagnostics[0]}`);
      mark('state_update');
      return result;
    };
    await Promise.race([execute(), timeout]);
    return { actionId: action.id, sourceHash: action.sourceHash, name: definition.name, result: mode === 'live' ? 'READONLY_PROTOCOL_PASS' : 'SOURCE_PROTOCOL_PASS',
      evidence: mode === 'live' ? 'LIVE_READ_ONLY' : 'SOURCE_CLIENT_MOCK_SERVER', stages, marks,
      requestTimings,
      assertions: { request: requestIndex, response: responses.length, state: definition.stateChecks.length,
        event: action.kind === 'incoming', localOnly: !received && action.kind === 'interaction' },
      firstBrokenTransition: null, elapsedMs: marks.state_update - marks.client_send };
  } catch (e) {
    const gap = /SCENARIO|ASSERTION_REQUIRED|WRAPPER|INTERACTION_REQUIRES|is not defined/.test(e.message);
    return { actionId: action.id, name: definition.name, result: gap ? 'UNCOVERED' : 'FAIL',
      evidence: mode === 'live' ? 'LIVE_READ_ONLY' : 'SOURCE_CLIENT_MOCK_SERVER', stages, marks,
      firstBrokenTransition: stage, reason: safeError(e), elapsedMs: now() - (marks.client_send ?? now()) };
  } finally { clearTimeout(timer); controller.abort(); }
}

export function mockProtocolAdapter(definition, faults = {}) {
  return {
    async request(_request, { index = 0 } = {}) {
      if (faults.receive) throw new Error('SERVER_RECEIVE_REJECTED');
      if (faults.response) return { body: faults.response, status: 200 };
      const exchange = definition.exchanges?.[index];
      return { body: exchange ? exchange.response : definition.expectedResponse,
        status: exchange?.status ?? definition.httpStatus ?? 200 };
    },
    async event() { return faults.generate ? null : definition.expectedEvent; },
    async deliver(event) { return faults.transport ? { dropped: true } : event; },
    async command() { return definition.commandResult; },
    async readback() { return faults.readback ?? definition.authoritativeReadback ?? definition.terminal?.readback; },
  };
}

export function liveReadOnlyAdapter(origin, { cookie, fetchImpl = fetch } = {}) {
  const base = new URL(origin);
  return {
    async request(request, { signal }) {
      if (request.method !== 'GET' || request.body !== null) throw new Error('LIVE_READONLY_REQUIRED');
      const url = new URL(request.url, base);
      if (url.origin !== base.origin || !url.pathname.startsWith('/api/')) throw new Error('CANONICAL_ENDPOINT_REQUIRED');
      return fetchImpl(url, { method: 'GET', headers: cookie ? { cookie } : {}, signal, redirect: 'error' });
    },
  };
}
