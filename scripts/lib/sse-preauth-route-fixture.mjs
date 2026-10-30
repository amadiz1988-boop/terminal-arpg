import vm from 'node:vm';
import {registerHooks} from 'node:module';
import {EventEmitter} from 'node:events';
import {functionSource, between} from './g211-tt/dashboard-slice.mjs';
import * as queryMonitor from '../../ops/ro-stack/dashboard-query-monitor.mjs';
import {createWebAuthSession} from '../../ops/ro-stack/web-auth-session.mjs';
import {StateSseBroker} from '../../ops/ro-stack/state-sse.mjs';
import {ObservationInterest} from '../../ops/ro-stack/web-observation.mjs';
import {nativeTestRelay} from '../g211-notify-fixtures.mjs';
import {httpErrorStatus} from '../../ops/ro-stack/http-error-status.mjs';
import {codedErrorBody} from '../../ops/ro-stack/password-account-gate.mjs';
import {admissionVerdict} from '../../ops/ro-stack/command-admission-mark.mjs';
import {withLegacyHandlerNativeWaitPermit, assertHandlerNativeWaitAllowed} from '../../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

// Read the real module through Node's loader so mutation hooks exercise the same
// handler/configuration without executing Dashboard startup or reading secrets.
const target = new URL('../../ops/ro-stack/dashboard.mjs', import.meta.url).href;
const hook = registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  return url === target + '?preauth-source'
    ? {...loaded, format: 'module', source: `export default ${JSON.stringify(String(loaded.source))};`}
    : loaded;
}});
const {default: source} = await import(target + '?preauth-source');
hook.deregister();

export function barrier() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

export function routeFixture({concurrency = '2', poolSize = 8, auth, cache = async () => {}} = {}) {
  const calls = [], warnings = [], completions = [], requests = [];
  // combat-stream sinks: the only side effects a late (already disconnected) request could still cause.
  const combat = {presence: [], subscribed: []};
  let nextId = 1;
  const broker = new StateSseBroker({relay: nativeTestRelay(), heartbeatMs: 60_000,
    loadState: async () => { throw Error('unexpected state SQL'); }});
  const authSession = createWebAuthSession({
    cookie: request => request.headers.cookie?.replace('ro_session=', ''), tokenHash: token => token,
    sessionCache: new Map(), clock: () => 1, noteWebActivity() {},
    sql: async statement => {
      calls.push(statement);
      if (auth) return auth(statement);
      const id = nextId++;
      return [id, 'user', 'M', id, 'hero', 0, 0, 0, 1000000, 'NULL', 0, 1, 1, 'NULL'].join('\t');
    },
  });
  const cacheDep = domain => ({connect: account => cache(domain, account), claim() {}});
  const c = vm.createContext({...queryMonitor, URL, URLSearchParams, performance, Error,
    process: {env: concurrency === null ? {} : {G211_SSE_PREAUTH_CONCURRENCY: concurrency}},
    createSsePreauthAdmission: options => queryMonitor.createSsePreauthAdmission({...options,
      warn: line => warnings.push(line)}),
    databaseHost: '', databasePort: 0, databaseUser: '', databasePassword: '', databaseName: '',
    createDashboardDatabase: () => ({config: {connectionLimit: poolSize}}),
    console: {warn: (...args) => warnings.push(args.join(' ')), error: (...args) => {
      if (args.at(-1)?.name === 'ReferenceError') throw args.at(-1);
    }},
    webAuthSession: authSession, connectionChatCache: cacheDep('chat'),
    connectionObservationCache: cacheDep('observation'), sessionCapabilities: cacheDep('capability'),
    mutationMethods: new Set(['POST', 'PUT', 'DELETE', 'PATCH']),
    recordRequestMetric() {}, metricDomain: () => 'test', petRouteDisabled: () => false,
    discordRouteHandler: async () => false, googleRouteHandler: async () => false,
    mutationOriginAllowed: () => true, isPlayerCommandRoute: () => false,
    supportContextFromAccount: () => null, handleAdminRescueRequest: async () => false,
    handleAdminTestFixtureCommand: async () => false, handleCrSupplyConfigTest: async () => false,
    handleAdminFixtureNavigationRequest: async () => false, handleGachaRequest: async () => false,
    worldTree: {serviceForRoute: () => null}, requestBody: async () => ({}),
    queueOwnershipCommand: async () => {throw Error('unexpected command');}, getOwnershipCommand: async () => null,
    getOwnershipCommandView: async () => null, readGachaNativeModel: async () => null,
    gachaLive: async () => null, jobChangeReaders: {readLive: async () => null},
    discordAccountAuth: {requiresAccessCheck: false, view: async () => ({})},
    // main 的 sessionAccount 另載角色設定（失敗只警告）；夾具不碰檔案系統。
    prepareCanonicalConfig: async () => null, instancesRoot: "",
    googleAccountAuth: {view: async () => ({})},
    stateSseBroker: broker, stateSseRollout: {settings: async () => ({enabled: true, delta: true})},
    securityHeaders: {}, cookie: () => null, tokenHash: token => token, validWebViewerId: value => String(value ?? '').startsWith('viewer-'),
    isAdminSurfaceHost: () => false, publicObservationPolicy: () => ({}),
    queryCharacter: async () => ({}), queryEquipment: async () => [],
    accountCharacterReleaseUsed: async () => false, accountHasPassword: async () => true,
    characterAutonomyEligibility: () => ({}), combatSseStateForAccount: async () => ({eligible: true}),
    instanceId: accountId => 'instance-' + accountId,
    ObservationInterest, updateWebPresence: async (account, viewerId) => {combat.presence.push(viewerId);},
    combatSseBroker: {subscribe: async options => {combat.subscribed.push(options.viewerId); return true;}},
    webExperienceTelemetry: {publicConfig: () => ({})},
    admissionVerdict, httpErrorStatus, codedErrorBody, withLegacyHandlerNativeWaitPermit, assertHandlerNativeWaitAllowed,
    json(response, status, body, headers = {}) {
      if (response.destroyed) return;
      response.writeHead(status, {'content-type': 'application/json', ...headers});
      response.end(JSON.stringify(body));
    },
  });
  vm.runInContext(between(source, 'class HttpError extends Error {', '\nconst serviceEntryAdmission'), c);
  vm.runInContext(between(source, 'const databasePool =', '\n// Development side'), c);
  vm.runInContext(between(source, 'const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES'), c);
  vm.runInContext(functionSource(source, 'publicErrorMessage'), c);
  vm.runInContext(functionSource(source, 'sessionAccount'), c);
  const handle = vm.runInContext(functionSource(source, 'handleDashboardRequest') + '\nhandleDashboardRequest', c);
  const run = (request, response) => {
    requests.push({request, response});
    const done = handle(request, response);
    completions.push(done);
    return done;
  };
  return {calls, warnings, broker, combat, requests, run,
    async drain() { await Promise.allSettled(completions); },
    close() { for (const viewer of broker.viewers) broker.close(viewer); },
    attempt(path = '/api/state-stream?delta=1', {token = 'ok'} = {}) {
      const request = Object.assign(new EventEmitter(), {method: 'GET', url: path,
        headers: token ? {cookie: 'ro_session=' + token} : {}, socket: {destroyed: false, setKeepAlive() {}}});
      const response = Object.assign(new EventEmitter(), {statusCode: 0, destroyed: false, writableLength: 0,
        writeHead(status, headers) { this.statusCode = status; this.headers = headers; return this; },
        write() { return true; }, end(text) { this.body = text ? JSON.parse(text) : null; this.emit('finish'); },
        setHeader() {}, flushHeaders() {}, destroy() {this.destroyed = true; this.emit('close');},
      });
      const done = run(request, response);
      return {request, response, done};
    },
  };
}
