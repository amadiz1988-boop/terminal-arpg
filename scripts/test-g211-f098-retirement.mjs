import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';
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

test('F098 mutations: route, registration and side-effect regressions are killed in memory', {timeout: 120000}, () => {
  const routeAnchor = "    if (url.pathname === '/api/status-reset-info' && request.method === 'GET') {";
  const tableAnchor = "  row('gacha.draw',";
  const cases = ['/api/eden/enroll', '/api/eden/task'].flatMap((path, index) => [
    [`route-${index}`, '../ops/ro-stack/dashboard.mjs', routeAnchor,
      `    if (url.pathname === '${path}' && request.method === 'POST') return json(response, 202, {});\n${routeAnchor}`, 'retired Eden URL is unknown'],
    [`registration-${index}`, '../ops/ro-stack/command-table.mjs', tableAnchor,
      `  row('eden.${index}', 'POST', '${path}', null, 'native', 'start_quest', 'F098', 'W2-F', '11-06', [G, N]),\n${tableAnchor}`, 'retired Eden registration is absent'],
  ]);
  for (const [effect, expression] of [['sql', "sql('SELECT 1')"], ['command', 'queueOwnershipCommand(account, 30, {})'], ['wait', "waitForCommandResult('old-command')"]])
    cases.push([effect, '../ops/ro-stack/dashboard.mjs', routeAnchor,
      `    if (url.pathname === '/api/eden/task') {try {await ${expression};} catch {} return json(response, 404, {error: 'not_found'});}\n${routeAnchor}`, 'retired Eden has zero side effects']);
  const env = {...process.env}; delete env.NODE_TEST_CONTEXT;
  for (const [name, relative, from, to, expected] of cases) {
    assert.ok(freemem() >= 4 * 1024 ** 3, 'STOP: available memory below 4 GiB');
    const target = fileURLToPath(new URL(relative, import.meta.url));
    assert.equal(readFileSync(target, 'utf8').split(from).length, 2, name + ' unique anchor');
    const hook = `import fs from 'node:fs'; import {syncBuiltinESMExports, registerHooks} from 'node:module'; import {fileURLToPath} from 'node:url';
      const target=${JSON.stringify(target.replaceAll('\\', '/').toLowerCase())}, from=${JSON.stringify(from)}, to=${JSON.stringify(to)};
      const matches=p=>String(p instanceof URL?fileURLToPath(p):p).replaceAll('\\\\','/').toLowerCase()===target;
      const change=s=>{if(s.split(from).length!==2)throw Error('mutation anchor drift');return s.replace(from,to);};
      const read=fs.readFileSync;fs.readFileSync=function(p,...args){const s=read.call(this,p,...args);return matches(p)&&typeof s==='string'?change(s):s;};syncBuiltinESMExports();
      registerHooks({load(url,context,next){const r=next(url,context);return url.startsWith('file:')&&matches(new URL(url))?{...r,source:change(typeof r.source==='string'?r.source:Buffer.from(r.source).toString('utf8'))}:r;}});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
      '--test', '--test-timeout=15000', '--test-name-pattern=^F098 retired', fileURLToPath(import.meta.url)],
    {encoding: 'utf8', timeout: 25000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, env});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, name + ': timeout is not a kill');
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure/, name);
    assert.equal(child.status, 1, name + ': mutation survived\n' + output);
    assert.ok(output.includes(expected), name + ': public behavior assertion\n' + output);
    console.log('KILLED ' + name);
  }
  console.log(`F098 mutations=${cases.length} killed=${cases.length} survived=0`);
});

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
