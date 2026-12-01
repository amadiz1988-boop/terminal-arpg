// F106 retire: POST /api/saved-town is closed (DECISIONS:374 Q-e; PK-RETIRE; the capability is unused, see REPORT evidence).
// Public contract, same as P4 W-a (Web PR412):
//   the URL answers the existing unknown-route 404 and writes nothing (log mode: handler 404 not_found, enforce mode: route_not_registered);
//   the ownership action set_saved_town leaves the table allowlist (the only source of ownership action names);
//   the neighbouring world-map / service routes and actions stay registered.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import {fileURLToPath} from 'node:url';
import {readRepo, between, functionSource} from './lib/g211-tt/dashboard-slice.mjs';
import {createCommandGate} from '../ops/ro-stack/command-gate.mjs';
import {createItemActionAdmission, isPlayerCommandRoute} from '../ops/ro-stack/item-action-admission.mjs';
import {admissionVerdict, withAdmission} from '../ops/ro-stack/command-admission-mark.mjs';
import {queueFullResponse, databaseQueueFull} from '../ops/ro-stack/dashboard-query-monitor.mjs';
import {codedErrorBody} from '../ops/ro-stack/password-account-gate.mjs';
import {httpErrorStatus} from '../ops/ro-stack/http-error-status.mjs';
import {assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit} from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import {COMMAND_TABLE, ownershipActionsFrom} from '../ops/ro-stack/command-table.mjs';
import {AUCTION_ACTIONS} from '../ops/ro-stack/dashboard/auction-contract.mjs';
import {CHAT_ACTIONS} from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import {VOICE_ACTION} from '../ops/ro-stack/dashboard/voice-message-contract.mjs';

const source = readRepo('ops/ro-stack/dashboard.mjs');
const CLOSED_ROUTES = ['/api/saved-town'];
const CLOSED_ACTIONS = ['set_saved_town'];

function fixture(mode) {
  const calls = {sql: 0, command: 0, wait: 0, replay: 0};
  const forbidden = key => async () => {calls[key]++; throw Error(`unexpected ${key}`);};
  const HttpError = vm.runInNewContext(between(source, 'class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError', {Error});
  const errors = vm.runInNewContext(between(source, 'const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES') + '\n({playerRefusalCode})');
  const context = vm.createContext({URL, performance, Buffer, Error, HttpError, ...errors,
    queueFullResponse, databaseQueueFull, codedErrorBody, httpErrorStatus, admissionVerdict, isPlayerCommandRoute,
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    console: {error: (...args) => {if (args.at(-1)?.name === 'ReferenceError') throw args.at(-1);}},
    mutationMethods: new Set(['POST', 'PUT', 'DELETE', 'PATCH']), petRouteDisabled: () => false,
    discordRouteHandler: async () => false, googleRouteHandler: async () => false,
    mutationOriginAllowed: () => true, sessionAccount: async () => ({accountId: 20, characterId: 30}),
    supportContextFromAccount: () => null, handleAdminRescueRequest: async () => false,
    handleAdminTestFixtureCommand: async () => false, handleCrSupplyConfigTest: async () => false,
    handleAdminFixtureNavigationRequest: async () => false, handleGachaRequest: async () => false,
    getOwnershipCommand: forbidden('replay'), getOwnershipCommandView: forbidden('replay'),
    readGachaNativeModel: forbidden('sql'), gachaLive: forbidden('sql'), jobChangeReaders: {},
    worldTree: {serviceForRoute: () => null}, discordAccountAuth: {requiresAccessCheck: false},
    stateSseBroker: {canWrite: () => true}, playerCommandCap: () => {}, runtimeMode: 'production',
    SERVER_AGENT_OWNER: 'SERVER_AGENT', taskCommandLocks: new Map(), sql: forbidden('sql'),
    queueOwnershipCommand: forbidden('command'), waitForCommandResult: forbidden('wait'),
    submitPlayerCommand: createItemActionAdmission({HttpError, recoverReplay: forbidden('replay')}),
    json: (response, status, data) => ({status, body: response.playerCommandRoute ? withAdmission(status, data, response.admissionVerdict) : data}),
  });
  vm.runInContext(`const requestBodyCache = new WeakMap();\n${functionSource(source, 'publicErrorMessage')}\n${functionSource(source, 'requestBody')}\n${functionSource(source, 'handleDashboardRequest')}\nthis.handle = handleDashboardRequest; this.parse = requestBody;`, context);
  const gate = createCommandGate({mode});
  return {calls, async post(path, body) {
    const request = Readable.from([Buffer.from(JSON.stringify(body))]);
    Object.assign(request, {method: 'POST', url: path, headers: {}});
    return gate.request(request, {once() {}}, context.parse, context.json, () => context.handle(request, {once() {}}));
  }};
}

for (const mode of ['log', 'enforce']) {
  for (const path of CLOSED_ROUTES) {
    test(`F106 closed route ${mode} ${path}: 404 without world reads, commands or waits`, {timeout: 10000}, async () => {
      const h = fixture(mode);
      const body = {commandId: randomUUID(), mapId: 'g8l_hub'};
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await h.post(path, body);
        assert.equal(result.status, 404, 'closed saved-town URL is unknown');
        assert.equal(result.body.error, mode === 'enforce' ? 'route_not_registered' : 'not_found', 'closed saved-town registration is absent');
        assert.deepEqual(h.calls, {sql: 0, command: 0, wait: 0, replay: 0}, 'closed saved-town URL has zero side effects');
      }
    });
  }
}

test('F106 registrations: the savepoint.set row and the set_saved_town allowlist entry are gone; the neighbours stay', () => {
  assert.equal(COMMAND_TABLE.find(row => row.id === 'savepoint.set'), undefined, 'savepoint.set');
  assert.equal(COMMAND_TABLE.some(row => row.path === '/api/saved-town'), false, 'no row names the route');
  const actions = ownershipActionsFrom({AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION});
  for (const action of CLOSED_ACTIONS) assert.equal(actions.includes(action), false, action);
  for (const action of ['world_map_teleport', 'service_storage_withdraw', 'talk_to_npc', 'run_server_command'])
    assert.equal(actions.includes(action), true, action + ' stays');
  for (const id of ['travel.town', 'hunt.target', 'job.first', 'npc.dialog'])
    assert.ok(COMMAND_TABLE.find(row => row.id === id), id + ' stays');
});

// G8L-211 R2 (D25 U6): Native dropped the three buttonless legacy service commands; no row and no allowlist entry may name them.
test('R2 registrations: svc.savePoint / svc.transport rows and the three retired service actions are gone', () => {
  const retired = ['service_save_point', 'service_transport', 'service_status_reset'];
  for (const id of ['svc.savePoint', 'svc.transport'])
    assert.equal(COMMAND_TABLE.find(row => row.id === id), undefined, id);
  assert.equal(COMMAND_TABLE.some(row => retired.includes(row.native) || retired.includes(row.match?.action)), false, 'no row names a retired action');
  const actions = ownershipActionsFrom({AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION});
  for (const action of retired) assert.equal(actions.includes(action), false, action);
  assert.equal(actions.includes('service_storage_withdraw'), true, 'the neighbour stays');
});

test('F106 mutations: a restored route, row or allowlist entry is killed in memory', {timeout: 240000}, () => {
  const routeAnchor = "    if (url.pathname === '/api/status-reset-info' && request.method === 'GET') {";
  const tableAnchor = "  row('gacha.draw',";
  const allowAnchor = "'world_map_teleport', 'equip_item'";
  const cases = [
    ['route-saved-town', '../ops/ro-stack/dashboard.mjs', routeAnchor,
      `    if (url.pathname === '/api/saved-town' && request.method === 'POST') {try {await sql('SELECT 1');} catch {} return json(response, 202, {});}
${routeAnchor}`, '^F106 closed route', 'closed saved-town URL is unknown'],
    ['row-savepoint', '../ops/ro-stack/command-table.mjs', tableAnchor,
      `  row('savepoint.set', 'POST', '/api/saved-town', null, 'web', null, 'F106', 'RETIRE', '11-03', [G], RETIRE),
${tableAnchor}`, '^F106 registrations', 'savepoint.set'],
    ['allow-set-saved-town', '../ops/ro-stack/command-table.mjs', allowAnchor, "'world_map_teleport', 'set_saved_town', 'equip_item'", '^F106 registrations', 'set_saved_town'],
  ];
  const env = {...process.env}; delete env.NODE_TEST_CONTEXT;
  for (const [name, relative, from, to, pattern, expected] of cases) {
    ensureFreeMemory(4 * 1024 ** 3);
    const target = fileURLToPath(new URL(relative, import.meta.url));
    assert.equal(readFileSync(target, 'utf8').split(from).length, 2, name + ' unique anchor');
    const hook = `import fs from 'node:fs'; import {syncBuiltinESMExports, registerHooks} from 'node:module'; import {fileURLToPath} from 'node:url';
      const target=${JSON.stringify(target.replaceAll('\\', '/').toLowerCase())}, from=${JSON.stringify(from)}, to=${JSON.stringify(to)};
      const matches=p=>String(p instanceof URL?fileURLToPath(p):p).replaceAll('\\\\','/').toLowerCase()===target;
      const change=s=>{if(s.split(from).length!==2)throw Error('mutation anchor drift');return s.replace(from,to);};
      const read=fs.readFileSync;fs.readFileSync=function(p,...args){const s=read.call(this,p,...args);return matches(p)&&typeof s==='string'?change(s):s;};syncBuiltinESMExports();
      registerHooks({load(url,context,next){const r=next(url,context);return url.startsWith('file:')&&matches(new URL(url))?{...r,source:change(typeof r.source==='string'?r.source:Buffer.from(r.source).toString('utf8'))}:r;}});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
      '--test', '--test-timeout=20000', '--test-name-pattern=' + pattern, fileURLToPath(import.meta.url)],
    {encoding: 'utf8', timeout: 40000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, env});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, name + ': timeout is not a kill');
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure/, name);
    assert.equal(child.status, 1, name + ': mutation survived\n' + output);
    assert.ok(output.includes(expected), name + ': public behavior assertion\n' + output);
    console.log('KILLED ' + name);
  }
  console.log(`F106 mutations=${cases.length} killed=${cases.length} survived=0`);
});
