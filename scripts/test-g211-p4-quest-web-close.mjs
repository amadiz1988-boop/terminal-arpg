// P4 W-a: the Web quest entries are closed (DECISIONS:418, :525, :786; PLAN §2.6, §3.1).
// Public contract, from PLAN §3.1:
//   the quest URLs (the five closed here plus the two retired by PR368) answer the existing unknown-route 404 and write nothing (log mode: handler 404 not_found, enforce mode: route_not_registered);
//   the generic ownership route refuses action start_quest / start_quest_sequence with command_not_registered (DECISIONS:506 Q5);
//   (the ownership payload builders for both actions are deleted with them; the table allowlist is the only source, test-g211-tt-table)
//   the rest of the ownership route, the World Tree service actions, talk_to_npc and dialog_* stay registered (PLAN :178, U4).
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
import {classifySupportMutation, SUPPORT_SESSION_MODE} from '../ops/ro-stack/support-session.mjs';

const source = readRepo('ops/ro-stack/dashboard.mjs');
const OWNERSHIP = '/api/ro/agents/30/ownership/commands';
const CLOSED_ROUTES = ['/api/quest-runtime/career-target', '/api/quest-runtime/job-commit', '/api/assassin-quest/commit',
  '/api/quest-runtime/dispatch', '/api/onboarding/resume',
  // retired earlier (PR368); kept here so the whole quest URL family is guarded in one place
  '/api/quest-runtime/job-action', '/api/assassin-quest/action'];
const CLOSED_ACTIONS = ['start_quest', 'start_quest_sequence'];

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
    test(`P4 W-a closed route ${mode} ${path}: 404 without world reads, commands or waits`, {timeout: 10000}, async () => {
      const h = fixture(mode);
      const body = {commandId: randomUUID(), adapterId: 'ASSASSIN', expectedRevision: 1, questId: 1};
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await h.post(path, body);
        assert.equal(result.status, 404, 'closed quest URL is unknown');
        assert.equal(result.body.error, mode === 'enforce' ? 'route_not_registered' : 'not_found', 'closed quest registration is absent');
        assert.deepEqual(h.calls, {sql: 0, command: 0, wait: 0, replay: 0}, 'closed quest URL has zero side effects');
      }
    });
  }
}

test('P4 W-a ownership route enforce: start_quest and start_quest_sequence answer command_not_registered, nothing is written', {timeout: 10000}, async () => {
  const h = fixture('enforce');
  for (const action of CLOSED_ACTIONS) for (let attempt = 0; attempt < 2; attempt++) {
    const result = await h.post(OWNERSHIP, {commandId: randomUUID(), action, taskId: 1, questId: 1, sequenceId: 'x', steps: []});
    assert.equal(result.status, 404, action);
    assert.equal(result.body.error, 'command_not_registered', action);
    assert.deepEqual(h.calls, {sql: 0, command: 0, wait: 0, replay: 0}, action + ' has zero side effects');
  }
});

test('P4 W-a registrations: table rows, allowlist, support fanout are gone; non-quest NPC and service actions stay', () => {
  for (const id of ['onboarding.resume', 'quest.jobCommit', 'quest.careerTarget', 'assassin.commit', 'quest.dispatch', 'quest.jobAction', 'assassin.action'])
    assert.equal(COMMAND_TABLE.find(row => row.id === id), undefined, id);
  const actions = ownershipActionsFrom({AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION});
  for (const action of CLOSED_ACTIONS) assert.equal(actions.includes(action), false, action);
  for (const action of ['run_server_command', 'talk_to_npc', 'dialog_next', 'dialog_select', 'dialog_input', 'dialog_close', 'service_enter', 'service_job_change'])
    assert.equal(actions.includes(action), true, action + ' stays (U4, PLAN :178)');
  const player = {supportSessionId: 's', mode: SUPPORT_SESSION_MODE.PLAYER_ACTIONS};
  assert.equal(classifySupportMutation(player, {method: 'POST', path: '/api/onboarding/resume', body: {}}).allowed, false);
});

test('P4 W-a mutations: a restored route, row or allowlist entry is killed in memory', {timeout: 240000}, () => {
  const routeAnchor = "    if (url.pathname === '/api/status-reset-info' && request.method === 'GET') {";
  const tableAnchor = "  row('gacha.draw',";
  const allowAnchor = "'service_storage_withdraw', 'run_server_command'";
  const cases = [
    ['route-resume', '../ops/ro-stack/dashboard.mjs', routeAnchor,
      `    if (url.pathname === '/api/onboarding/resume' && request.method === 'POST') return json(response, 202, {});\n${routeAnchor}`, '^P4 W-a closed route', 'closed quest URL is unknown'],
    ['route-dispatch', '../ops/ro-stack/dashboard.mjs', routeAnchor,
      `    if (url.pathname === '/api/quest-runtime/dispatch' && request.method === 'POST') {try {await sql('SELECT 1');} catch {} return json(response, 202, {});}\n${routeAnchor}`, '^P4 W-a closed route', 'closed quest URL is unknown'],
    ['row-resume', '../ops/ro-stack/command-table.mjs', tableAnchor,
      `  row('onboarding.resume', 'POST', '/api/onboarding/resume', null, 'web', null, 'F159', 'RETIRE', '11-03', [G], RETIRE),\n${tableAnchor}`, '^P4 W-a registrations', 'onboarding.resume'],
    ['row-dispatch', '../ops/ro-stack/command-table.mjs', tableAnchor,
      `  row('quest.dispatch', 'POST', '/api/quest-runtime/dispatch', null, 'web', null, 'F096', 'RETIRE', '11-03', [G], RETIRE),\n${tableAnchor}`, '^P4 W-a registrations', 'quest.dispatch'],
    ['row-job-action', '../ops/ro-stack/command-table.mjs', tableAnchor,
      `  row('quest.jobAction', 'POST', '/api/quest-runtime/job-action', null, 'native', null, 'F096', 'RETIRE', '11-03', [G, N, C], { ...RETIRE, routeSet: false }),
${tableAnchor}`, '^P4 W-a registrations', 'quest.jobAction'],
    ['allow-start-quest', '../ops/ro-stack/command-table.mjs', allowAnchor, "'service_storage_withdraw', 'start_quest', 'run_server_command'", '^P4 W-a registrations', 'start_quest'],
    ['allow-start-quest-sequence', '../ops/ro-stack/command-table.mjs', allowAnchor, "'service_storage_withdraw', 'start_quest_sequence', 'run_server_command'", '^P4 W-a registrations', 'start_quest_sequence'],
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
  console.log(`P4 W-a mutations=${cases.length} killed=${cases.length} survived=0`);
});
