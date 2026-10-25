import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {readRepo, between, functionSource} from './lib/g211-tt/dashboard-slice.mjs';
import {createCommandGate} from '../ops/ro-stack/command-gate.mjs';
import {createItemActionAdmission, isPlayerCommandRoute} from '../ops/ro-stack/item-action-admission.mjs';
import {admissionVerdict, withAdmission} from '../ops/ro-stack/command-admission-mark.mjs';
import {queueFullResponse, databaseQueueFull} from '../ops/ro-stack/dashboard-query-monitor.mjs';
import {codedErrorBody} from '../ops/ro-stack/password-account-gate.mjs';
import {httpErrorStatus} from '../ops/ro-stack/http-error-status.mjs';
import {assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit} from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = readRepo('ops/ro-stack/dashboard.mjs');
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
  // Load the real pre-retirement readers when replaying the regression against the base.
  const legacy = ['queryCharacter', 'queueEdenEnrollment', 'queueEdenTask', 'claimTaskCommandLock']
    .filter(name => source.includes(`function ${name}(`)).map(name => functionSource(source, name)).join('\n');
  if (source.includes('const edenMilestones ='))
    vm.runInContext(between(source, 'const edenMilestones =', 'async function queryEdenProgress'), context);
  vm.runInContext(`const requestBodyCache = new WeakMap();\n${legacy}\n${functionSource(source, 'publicErrorMessage')}\n${functionSource(source, 'requestBody')}\n${functionSource(source, 'handleDashboardRequest')}\nthis.handle = handleDashboardRequest; this.parse = requestBody;`, context);
  const gate = createCommandGate({mode});
  return {calls, async post(path, body) {
    const request = Readable.from([Buffer.from(JSON.stringify(body))]);
    Object.assign(request, {method: 'POST', url: path, headers: {}});
    return gate.request(request, {once() {}}, context.parse, context.json, () => context.handle(request, {once() {}}));
  }};
}

// Independent expectation: prompt r2 retires both public URLs to the existing unknown-route 404.
for (const mode of ['log', 'enforce']) {
  for (const path of ['/api/eden/enroll', '/api/eden/task']) {
    test(`F098 retired ${mode} ${path}: 404 without world reads, commands or waits`, {timeout: 10000}, async () => {
      const h = fixture(mode);
      for (const taskId of ['member', 'equipment12', 'equipment26', 'equipment40', 'unknown']) {
        const body = {commandId: randomUUID(), taskId};
        for (let attempt = 0; attempt < 2; attempt++) {
          const result = await h.post(path, body);
          assert.equal(result.status, 404, 'retired Eden URL is unknown');
          assert.equal(result.body.error, mode === 'enforce' ? 'route_not_registered' : 'not_found', 'retired Eden registration is absent');
          assert.deepEqual(h.calls, {sql: 0, command: 0, wait: 0, replay: 0}, 'retired Eden has zero side effects');
        }
      }
    });
  }
}
