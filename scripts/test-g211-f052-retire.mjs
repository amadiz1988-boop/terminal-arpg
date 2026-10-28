// F052 retire (G-d): POST /api/skill-automation is closed (it only ever answered a fixed 409; the F052 refusal contract is gone with it).
// Public contract, same as F106 (Web PR412 P4 W-a):
//   the URL answers the existing unknown-route 404 and writes nothing (log mode: handler 404 not_found, enforce mode: route_not_registered);
//   the skill.automation command-table row is gone; the neighbouring skill-point / status-point routes stay registered;
//   the dashboard (app.js and every classic script) no longer has a call site for the URL.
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
import {COMMAND_TABLE} from '../ops/ro-stack/command-table.mjs';
import {readdirSync} from 'node:fs';

const source = readRepo('ops/ro-stack/dashboard.mjs');
const CLOSED_ROUTES = ['/api/skill-automation'];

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
    test(`F052 closed route ${mode} ${path}: 404 without world reads, commands or waits`, {timeout: 10000}, async () => {
      const h = fixture(mode);
      const body = {commandId: randomUUID(), mode: 'attack', skillHandle: 'AL_HEAL', enabled: true};
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await h.post(path, body);
        assert.equal(result.status, 404, 'closed skill-automation URL is unknown');
        assert.equal(result.body.error, mode === 'enforce' ? 'route_not_registered' : 'not_found', 'closed skill-automation registration is absent');
        assert.deepEqual(h.calls, {sql: 0, command: 0, wait: 0, replay: 0}, 'closed skill-automation URL has zero side effects');
      }
    });
  }
}

test('F052 registrations: the skill.automation row is gone; the neighbours stay', () => {
  assert.equal(COMMAND_TABLE.find(row => row.id === 'skill.automation'), undefined, 'skill.automation');
  assert.equal(COMMAND_TABLE.some(row => row.path === '/api/skill-automation'), false, 'no row names the route');
  for (const id of ['skill.allocate', 'stat.allocate', 'supply.cycle'])
    assert.ok(COMMAND_TABLE.find(row => row.id === id), id + ' stays');
});

test('F052 call sites: no classic dashboard script calls the closed route', () => {
  const dir = new URL('../ops/ro-stack/dashboard/', import.meta.url);
  const scripts = readdirSync(dir).filter(name => /.(js|mjs)$/.test(name));
  assert.ok(scripts.includes('app.js'), 'app.js is scanned');
  for (const name of scripts)
    assert.equal(readFileSync(new URL(name, dir), 'utf8').includes('/api/skill-automation'), false, name + ' has no skill-automation call site');
  assert.equal(scripts.includes('skill-automation-ui.js'), false, 'the skill-automation UI helper is deleted');
});

test('F052 mutations: a restored route, row or allowlist entry is killed in memory', {timeout: 240000}, () => {
  const routeAnchor = "    if (url.pathname === '/api/status-reset-info' && request.method === 'GET') {";
  const tableAnchor = "  row('gacha.draw',";
  const appAnchor = "$('#skillList').onclick = async (event) => {";
  const cases = [
    ['route-skill-automation', '../ops/ro-stack/dashboard.mjs', routeAnchor,
      `    if (url.pathname === '/api/skill-automation' && request.method === 'POST') {try {await sql('SELECT 1');} catch {} return json(response, 202, {});}
${routeAnchor}`, '^F052 closed route', 'closed skill-automation URL is unknown'],
    ['row-skill-automation', '../ops/ro-stack/command-table.mjs', tableAnchor,
      `  row('skill.automation', 'POST', '/api/skill-automation', null, 'web', null, 'F052', 'N-SKILLCFG', '11-06', [G]),
${tableAnchor}`, '^F052 registrations', 'skill.automation'],
    ['app-call-site', '../ops/ro-stack/dashboard/app.js', appAnchor,
      `void api('/api/skill-automation', {method: 'POST'});
${appAnchor}`, '^F052 call sites', 'app.js has no skill-automation call site'],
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
  console.log(`F052 mutations=${cases.length} killed=${cases.length} survived=0`);
});
