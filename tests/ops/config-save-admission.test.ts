// W-ADMIT-a: saving the settings (PUT /api/config, F109) goes through the one player-command admission
// (isPlayerCommandRoute + submitPlayerCommand): per-character cap, commandId idempotency, fixed codes.
// Expected codes come from the shared admission, not from this test: ops/ro-stack/item-action-admission.mjs
// (422 invalid_command_id, 409 idempotency_conflict, same id = cached reply) and createPlayerCommandCap
// (429 PLAYER_COMMAND_RATE_LIMITED over 1000/100 per second, rAthena conf/battle/items.conf item_use_interval: 100).
// The real handler, gate, body reader and admission run; only the save itself and the DB are counted fakes.
import { describe, expect, it } from 'vitest';
import vm from 'node:vm';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { readRepo, between, functionSource } from '../../scripts/lib/g211-tt/dashboard-slice.mjs';
import { createItemActionAdmission, createPlayerCommandCap, isPlayerCommandRoute, PLAYER_COMMAND_MAX } from '../../ops/ro-stack/item-action-admission.mjs';
import { createCommandGate } from '../../ops/ro-stack/command-gate.mjs';
import { admissionVerdict, withAdmission } from '../../ops/ro-stack/command-admission-mark.mjs';
import { queueFullResponse, databaseQueueFull } from '../../ops/ro-stack/dashboard-query-monitor.mjs';
import { codedErrorBody } from '../../ops/ro-stack/password-account-gate.mjs';
import { httpErrorStatus } from '../../ops/ro-stack/http-error-status.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { defaultCanonicalConfig } from '../../ops/ro-stack/dashboard/config-schema.mjs';
import { createFetchAdapter } from '../../ops/ro-stack/dashboard/supply-weight-api.mjs';

const source = readRepo('ops/ro-stack/dashboard.mjs') + '\n' + readRepo('ops/ro-stack/web-auth-session.mjs');
type Json = Record<string, unknown>;
type Reply = { status: number, body: Json };
type Server = { put: (body: unknown) => Promise<Reply>, db: { sql: number, saves: number } };
type Node = { textContent: string, children: unknown[], listeners: Record<string, Array<() => void>> } & Json;
// The JS factories infer their option types from defaults only; the test passes the production options.
const admissionFor = createItemActionAdmission as unknown as (options: Json) => unknown;
const capFor = createPlayerCommandCap as unknown as (options: Json) => unknown;

function server(): Server {
  const db = { sql: 0, saves: 0 };
  const account = { accountId: 20, characterId: 30 };
  const HttpError = vm.runInNewContext(between(source, 'class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError', { Error });
  const errors = vm.runInNewContext(between(source, 'const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES') + '\n({playerRefusalCode})');
  const counted = async () => { db.sql++; return ''; };
  const context = vm.createContext({ URL, performance, Buffer, Error, HttpError, ...errors,
    queueFullResponse, databaseQueueFull, codedErrorBody, httpErrorStatus, admissionVerdict, isPlayerCommandRoute,
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    console: { error: (...args: unknown[]) => { const last = args.at(-1) as Error | undefined; if (last?.name === 'ReferenceError') throw last; }, warn: () => {} },
    mutationMethods: new Set(['POST', 'PUT', 'DELETE', 'PATCH']), petRouteDisabled: () => false,
    discordRouteHandler: async () => false, googleRouteHandler: async () => false,
    mutationOriginAllowed: () => true, sessionAccount: async () => account,
    supportContextFromAccount: () => null, handleAdminRescueRequest: async () => false,
    handleAdminTestFixtureCommand: async () => false, handleCrSupplyConfigTest: async () => false,
    handleAdminFixtureNavigationRequest: async () => false, handleGachaRequest: async () => false,
    worldTree: { serviceForRoute: () => null }, discordAccountAuth: { requiresAccessCheck: false },
    stateSseBroker: { canWrite: () => true }, runtimeMode: 'production', SERVER_AGENT_OWNER: 'SERVER_AGENT',
    sql: counted, readCharacterControllerStatus: counted, readAgentStateRow: counted, readCharacterLiveStatus: counted,
    queueOwnershipCommand: counted, getOwnershipCommand: counted, getOwnershipCommandView: counted,
    readGachaNativeModel: counted, gachaLive: counted, jobChangeReaders: { readLive: counted },
    // The save keeps its own cost (one counted statement); the admission must add none and must not run it twice.
    savePlayerConfig: async (_account: unknown, body: { config: Json, expectedRevision: number }) => {
      db.saves++; await counted();
      return { config: { ...body.config, revision: body.expectedRevision + 1 }, source: 'canonical', execution: { applied: false } };
    },
    submitPlayerCommand: admissionFor({ HttpError, recoverReplay: async () => { db.sql++; return null; } }),
    json: (response: { playerCommandRoute?: boolean, admissionVerdict?: string }, status: number, data: unknown) => ({ status, data: response.playerCommandRoute ? withAdmission(status, data, response.admissionVerdict) : data }),
  });
  vm.runInContext(`${functionSource(source, 'consumeRateLimit')}\n${functionSource(source, 'publicErrorMessage')}
const requestBodyCache = new WeakMap();\n${functionSource(source, 'requestBody')}\n${functionSource(source, 'handleDashboardRequest')}
this.handle = handleDashboardRequest; this.parse = requestBody; this.consume = consumeRateLimit;`, context);
  // The production cap over the production window; the clock stands still so the 11th press is inside the same second.
  context.playerCommandCap = capFor({ HttpError, log: () => {},
    consume: (store: Map<string, number[]>, key: string, windowMs: number, maximum: number) => context.consume(store, key, windowMs, maximum, 0) });
  const gate = createCommandGate({ mode: () => 'enforce' });
  const put = async (body: unknown) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    const request = Readable.from([Buffer.from(text)]);
    Object.assign(request, { method: 'PUT', url: '/api/config', headers: { 'content-length': String(Buffer.byteLength(text)) } });
    const reply = await gate.request(request, { once() {} }, context.parse, context.json, () => context.handle(request, { once() {} }));
    return { status: reply.status, body: JSON.parse(JSON.stringify(reply.data)) };
  };
  return { put, db };
}

const save = (commandId?: string, config: object = defaultCanonicalConfig(30)) =>
  ({ config, expectedRevision: 4, ...(commandId === undefined ? {} : { commandId }) });
const code = (body: Json) => body.code ?? body.error;

describe('PUT /api/config admits through the shared player-command admission', () => {
  it('the route is a player command route (the command table row, no settings-only gate)', () => {
    expect(isPlayerCommandRoute('/api/config', 'PUT')).toBe(true);
    expect(isPlayerCommandRoute('/api/config', 'GET')).toBe(false);
    expect(isPlayerCommandRoute('/api/config', 'POST')).toBe(false);
  });

  // [case, run(server) -> last reply, expected status, expected code (null = success), saves run, SQL statements]
  const id = randomUUID();
  const cases: Array<[string, (s: Server) => Promise<Reply>, number, string | null, number, number]> = [
    ['first send', s => s.put(save(id)), 200, null, 1, 1],
    ['resend of the same commandId: the first reply, the save does not run again', async s => {
      const first = await s.put(save(id)); const again = await s.put(save(id));
      expect(again.body).toEqual(first.body); return again;
    }, 200, null, 1, 1],
    ['the same commandId with another content', async s => {
      await s.put(save(id)); return s.put(save(id, { ...defaultCanonicalConfig(30), revision: 9 }));
    }, 409, 'idempotency_conflict', 1, 1],
    ['no commandId', s => s.put(save()), 422, 'invalid_command_id', 0, 0],
    ['a commandId that is not a UUID', s => s.put(save('config-1')), 422, 'invalid_command_id', 0, 0],
    ['over the per-character cap', async s => {
      for (let n = 0; n < PLAYER_COMMAND_MAX; n++) expect((await s.put(save(randomUUID()))).status).toBe(200);
      return s.put(save(randomUUID()));
    }, 429, 'PLAYER_COMMAND_RATE_LIMITED', PLAYER_COMMAND_MAX, PLAYER_COMMAND_MAX],
    ['a settings body over 8 KiB (the route keeps its 256 KiB limit)', s => s.put(save(randomUUID(),
      { ...defaultCanonicalConfig(30), note: 'x'.repeat(20_000) })), 200, null, 1, 1],
  ];
  it.each(cases)('%s', async (_name, run, status, expected, saves, sql) => {
    const s = server();
    const reply = await run(s);
    expect(reply.status).toBe(status);
    if (expected === null) expect(reply.body).toMatchObject({ source: 'canonical', execution: { applied: false } });
    else expect(code(reply.body)).toBe(expected);
    expect(s.db.saves).toBe(saves);
    expect(s.db.sql, 'the admission reads no world and adds no SQL').toBe(sql);
  });
});

describe('the browser callers send one commandId per save', () => {
  const through = async (s: Server, run: () => Promise<unknown>) => {
    const sent: Json[] = [], saved = globalThis.fetch;
    globalThis.fetch = (async (url: string, options: RequestInit = {}) => {
      if ((options.method ?? 'GET') === 'GET')
        return new Response(JSON.stringify({ config: defaultCanonicalConfig(30), source: 'canonical',
          execution: { editable: true, capabilities: { 'supply.weightTriggerPercent': 'SUPPORTED' } } }), { status: 200 });
      expect(url).toBe('/api/config');
      const text = options.body as string;
      sent.push(JSON.parse(text));
      const reply = await s.put(text);
      return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try { await run(); } finally { globalThis.fetch = saved; }
    return sent;
  };
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  it('hunt settings (supply-weight-api putConfig): two saves, two ids, both admitted', async () => {
    const s = server();
    const sent = await through(s, async () => {
      const api = createFetchAdapter();
      for (let n = 0; n < 2; n++) await api.putConfig({ expectedRevision: 4, config: defaultCanonicalConfig(30) });
    });
    expect(sent.map(body => typeof body.commandId === 'string' && uuid.test(body.commandId))).toEqual([true, true]);
    expect(sent[0].commandId).not.toBe(sent[1].commandId);
    expect(s.db.saves).toBe(2);
  });

  it('config editor (config-editor.js save button): the PUT carries a commandId and is admitted', async () => {
    const s = server();
    const elements: Node[] = [];
    const element = (): Node => {
      const listeners: Record<string, Array<() => void>> = {};
      const node: Node = { dataset: {}, style: {}, children: [], textContent: '', value: '', listeners,
        classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
        setAttribute() {}, removeAttribute() {}, append(...items: unknown[]) { node.children.push(...items); },
        appendChild(item: unknown) { node.children.push(item); return item; }, replaceChildren() { node.children = []; },
        addEventListener(type: string, callback: () => void) { (listeners[type] ??= []).push(callback); },
        querySelector: () => null, querySelectorAll: () => [] };
      elements.push(node);
      return node;
    };
    const globals = globalThis as unknown as Json, saved = { window: globals.window, document: globals.document };
    globals.window = {}; globals.document = { createElement: element, createTextNode: (text: string) => ({ textContent: text }) };
    try {
      const sent = await through(s, async () => {
        await import('../../ops/ro-stack/dashboard/config-editor.js');
        await (globals.window as { GhostIslandConfigEditor: { mount: (root: Node) => Promise<void> } }).GhostIslandConfigEditor.mount(element());
        const button = elements.findLast(node => node.textContent === '保存角色設定');
        expect(button, 'the save button is rendered').toBeDefined();
        for (const click of button?.listeners.click ?? []) click();
        for (let turn = 0; turn < 50 && s.db.saves === 0; turn++) await new Promise(resolve => setImmediate(resolve));
      });
      expect(sent).toHaveLength(1);
      expect(sent[0].commandId).toMatch(uuid);
      expect(s.db.saves).toBe(1);
    } finally { globals.window = saved.window; globals.document = saved.document; }
  });
});
