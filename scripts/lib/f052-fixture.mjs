import vm from 'node:vm';
import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {readRepo, between, functionSource} from './g211-tt/dashboard-slice.mjs';
import {runClassicAppInContext} from './classic-app-fixture.mjs';
import {createItemActionAdmission, isPlayerCommandRoute} from '../../ops/ro-stack/item-action-admission.mjs';
import {createCommandGate} from '../../ops/ro-stack/command-gate.mjs';
import {admissionVerdict, withAdmission} from '../../ops/ro-stack/command-admission-mark.mjs';
import {queueFullResponse, databaseQueueFull} from '../../ops/ro-stack/dashboard-query-monitor.mjs';
import {codedErrorBody} from '../../ops/ro-stack/password-account-gate.mjs';
import {httpErrorStatus} from '../../ops/ro-stack/http-error-status.mjs';
import {assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit} from '../../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = readRepo('ops/ro-stack/dashboard.mjs');
export const refusal = {error: '自動技能設定目前停用', code: 'SKILL_AUTOMATION_DISABLED', admission: 'refused'};
export const payload = () => ({commandId: randomUUID(), mode: 'attack', enabled: true, skillId: 1, level: 1});

// Same complete handler/gate/admission path as test-server-command-admission; no server/DB/runtime is started.
export function serverFixture({controller = null, mode = 'production', authenticated = true, canWrite = true, originAllowed = true} = {}) {
  const calls = Object.fromEntries(['controller', 'live', 'revision', 'sql', 'replay', 'queue', 'stop', 'wait', 'write'].map(key => [key, 0]));
  const forbidden = key => async () => { calls[key]++; throw new Error(`unexpected ${key}`); };
  const account = {accountId: 20, characterId: 30};
  const HttpError = vm.runInNewContext(between(source, 'class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError', {Error});
  const errors = vm.runInNewContext(between(source, 'const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES') + '\n({playerRefusalCode})');
  const context = vm.createContext({URL, performance, Buffer, Error, HttpError, ...errors,
    queueFullResponse, databaseQueueFull, codedErrorBody, httpErrorStatus, admissionVerdict, isPlayerCommandRoute,
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    console: {error: (...args) => { if (args.at(-1)?.name === 'ReferenceError') throw args.at(-1); }},
    mutationMethods: new Set(['POST', 'PUT', 'DELETE', 'PATCH']), petRouteDisabled: () => false,
    discordRouteHandler: async () => false, googleRouteHandler: async () => false,
    mutationOriginAllowed: () => originAllowed, sessionAccount: async () => authenticated ? account : null,
    supportContextFromAccount: () => null, handleAdminRescueRequest: async () => false,
    handleAdminTestFixtureCommand: async () => false, handleCrSupplyConfigTest: async () => false,
    handleAdminFixtureNavigationRequest: async () => false, handleGachaRequest: async () => false,
    getOwnershipCommand: forbidden('replay'), getOwnershipCommandView: forbidden('replay'),
    readGachaNativeModel: forbidden('live'), gachaLive: forbidden('live'), jobChangeReaders: {readLive: forbidden('live')},
    worldTree: {serviceForRoute: () => null}, discordAccountAuth: {requiresAccessCheck: false},
    stateSseBroker: {canWrite: () => canWrite}, playerCommandCap: () => {}, runtimeMode: mode,
    SERVER_AGENT_OWNER: 'SERVER_AGENT',
    readCharacterControllerStatus: async () => { calls.controller++; if (controller instanceof Error) throw controller; return controller; },
    readCharacterLiveStatus: forbidden('live'), readAgentStateRow: forbidden('live'),
    readCharacterRevision: forbidden('revision'), sql: forbidden('sql'),
    queueOwnershipCommand: forbidden('queue'), stopWorker: forbidden('stop'), waitForCommandResult: forbidden('wait'),
    setAutomationIntent: forbidden('write'),
    queueSkillAutomation: async (_account, body) => { calls.queue++; return {isolated: true, mode: body.mode}; },
    submitPlayerCommand: createItemActionAdmission({HttpError, recoverReplay: forbidden('replay')}),
    json: (response, status, data) => ({status, data: response.playerCommandRoute ? withAdmission(status, data, response.admissionVerdict) : data}),
  });
  vm.runInContext(`${functionSource(source, 'publicErrorMessage')}\nconst requestBodyCache = new WeakMap();\n${functionSource(source, 'requestBody')}\n${functionSource(source, 'handleDashboardRequest')}\nthis.handle = handleDashboardRequest; this.parse = requestBody;`, context);
  const gate = createCommandGate({mode: 'enforce'});
  const post = async (body = payload(), headers = {}) => {
    const request = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
    Object.assign(request, {method: 'POST', url: '/api/skill-automation', headers});
    const result = await gate.request(request, {once() {}}, context.parse, context.json, () => context.handle(request, {once() {}}));
    return {status: result.status, body: JSON.parse(JSON.stringify(result.data))};
  };
  return {post, calls};
}

const app = readRepo('ops/ro-stack/dashboard/app.js');
const ui = readRepo('ops/ro-stack/dashboard/skill-automation-ui.js');
export function browserFixture({server = serverFixture(), failure = null} = {}) {
  const nodes = new Map(), requests = [], timers = new Map(), waiters = new Set();
  const effects = {refresh: 0, render: 0}, waitStarted = Promise.withResolvers();
  waiters.add = waiter => { Set.prototype.add.call(waiters, waiter); waitStarted.resolve(); return waiters; };
  const node = key => { if (!nodes.has(key)) nodes.set(key, {}); return nodes.get(key); };
  const context = vm.createContext({URL, Headers, AbortController, performance, crypto: {randomUUID},
    location: {href: 'https://example.test/'}, inventoryLoading: false, console,
    $: node, pushedStateWaiters: waiters,
    refresh: async () => { effects.refresh++; }, setCharacter: () => { effects.render++; },
    setTimeout: (cb, ms) => { const id = Symbol(); timers.set(id, {cb, ms}); return id; },
    clearTimeout: id => timers.delete(id),
    fetch: async (url, options) => {
      requests.push({url, method: options.method, body: JSON.parse(options.body)});
      if (failure) throw failure;
      const result = await server.post(options.body, Object.fromEntries(options.headers));
      return new Response(JSON.stringify(result.body), {status: result.status, headers: {'content-type': 'application/json'}});
    },
  });
  vm.runInContext(ui, context);
  runClassicAppInContext(`let lastState = {character: {charId: 30}, derived: {skills: [{id: 1, level: 1}], skillAutomation: {}}};
    ${between(app, 'let stateStreamSession = null;', 'const characterBaseStatKeys')}
    ${functionSource(app, 'awaitPushed')}
    ${between(app, "$('#skillList').onchange =", "$('#firstJobChoices').onclick")}
    this.state = () => lastState;
    this.push = derived => {lastState = {...lastState, derived}; for (const waiter of pushedStateWaiters) waiter();};
  `, context, app);
  return {context, node, requests, effects, timers, waiters, server, waitStarted: waitStarted.promise};
}

export function changeAutomation(h, {mode = 'attack', enabled = true, setting = false, minimumSp = 20, hpBelow = 70} = {}) {
  const toggle = {checked: enabled, disabled: false};
  const select = {value: String(minimumSp), disabled: false, dataset: {skillAutoSetting: 'minimumSp'}};
  const hp = {value: String(hpBelow), disabled: false, dataset: {skillAutoSetting: 'hpBelow'}};
  const controls = mode === 'selfRecovery' ? [toggle, select, hp] : [toggle, select];
  const row = {querySelector: selector => selector.includes('checkbox') ? toggle : selector.includes('hpBelow') ? hp : select,
    querySelectorAll: selector => selector === '[data-skill-auto-setting]' ? controls.slice(1) : controls};
  const control = {checked: enabled, dataset: {skillAuto: mode, autoSkillId: '1', skillHandle: 'AL_HEAL', ...(setting ? {skillAutoSetting: 'minimumSp'} : {})}, closest: () => row};
  const done = h.node('#skillList').onchange({target: {closest: () => control}});
  return {controls, done};
}
