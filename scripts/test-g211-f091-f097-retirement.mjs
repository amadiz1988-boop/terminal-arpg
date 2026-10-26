// F091 / F097 retirement (P-RETIRE pack 3). Public contract, from PLAN.md:33-34:
//   the three retired URLs answer the existing unknown-route 404 and write nothing;
//   a real render, a redraw and a character switch send 0 advance/graduate POSTs;
//   the legacy first-job click no longer POSTs /api/job-target or refreshes;
//   World Tree service_job_change still opens, refuses and reports a result;
//   the player-initiated onboarding resume (F159) stays.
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
import {COMMAND_TABLE} from '../ops/ro-stack/command-table.mjs';
import {classifySupportMutation, SUPPORT_SESSION_MODE} from '../ops/ro-stack/support-session.mjs';

const source = readRepo('ops/ro-stack/dashboard.mjs');
const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');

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

const RETIRED = ['/api/job-target', '/api/onboarding/advance', '/api/onboarding/graduate'];

test('F091 F097 mutations: a restored route, registration, write or automatic POST is killed in memory', {timeout: 180000}, () => {
  const routeAnchor = "    if (url.pathname === '/api/status-reset-info' && request.method === 'GET') {";
  const tableAnchor = "  row('gacha.draw',";
  const cases = RETIRED.flatMap((path, index) => [
    [`route-${index}`, '../ops/ro-stack/dashboard.mjs', routeAnchor,
      `    if (url.pathname === '${path}' && request.method === 'POST') return json(response, 202, {});\n${routeAnchor}`, 'retired URL is unknown'],
    [`registration-${index}`, '../ops/ro-stack/command-table.mjs', tableAnchor,
      `  row('retired.${index}', 'POST', '${path}', null, 'web', null, 'F097', 'RETIRE', '11-03', [G], RETIRE),\n${tableAnchor}`, 'retired registration is absent'],
  ]);
  for (const [effect, expression] of [['sql', "sql('SELECT 1')"], ['command', 'queueOwnershipCommand(account, 30, {})'], ['wait', "waitForCommandResult('old-command')"]])
    cases.push([effect, '../ops/ro-stack/dashboard.mjs', routeAnchor,
      `    if (url.pathname === '/api/onboarding/advance') {try {await ${expression};} catch {} return json(response, 404, {error: 'not_found'});}\n${routeAnchor}`, 'retired URL has zero side effects']);
  cases.push(['auto-post', '../ops/ro-stack/dashboard/app.js', 'function renderOnboarding(onboarding, character, running, live) {',
    "function renderOnboarding(onboarding, character, running, live) { api('/api/onboarding/advance', {method:'POST'});", 'real render sends 0 onboarding POSTs']);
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
      '--test', '--test-timeout=20000', '--test-name-pattern=^F091 F097 (retired|real)', fileURLToPath(import.meta.url)],
    {encoding: 'utf8', timeout: 40000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, env});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, name + ': timeout is not a kill');
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure/, name);
    assert.equal(child.status, 1, name + ': mutation survived\n' + output);
    assert.ok(output.includes(expected), name + ': public behavior assertion\n' + output);
    console.log('KILLED ' + name);
  }
  console.log(`F091 F097 mutations=${cases.length} killed=${cases.length} survived=0`);
});

for (const mode of ['log', 'enforce']) {
  for (const path of RETIRED) {
    test(`F091 F097 retired ${mode} ${path}: 404 without world reads, commands or waits`, {timeout: 10000}, async () => {
      const h = fixture(mode);
      const body = {commandId: randomUUID(), job: 'swordman'};
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await h.post(path, body);
        assert.equal(result.status, 404, 'retired URL is unknown');
        assert.equal(result.body.error, mode === 'enforce' ? 'route_not_registered' : 'not_found', 'retired registration is absent');
        assert.deepEqual(h.calls, {sql: 0, command: 0, wait: 0, replay: 0}, 'retired URL has zero side effects');
      }
    });
  }
}

test('F091 F097 retired: command rows, examples and support fanout are gone; F159 resume stays', () => {
  for (const id of ['job.target', 'onboarding.advance', 'onboarding.graduate'])
    assert.equal(COMMAND_TABLE.find(row => row.id === id), undefined, 'retired registration is absent');
  assert.ok(COMMAND_TABLE.find(row => row.id === 'onboarding.resume'), 'player resume stays');
  assert.ok(COMMAND_TABLE.find(row => row.id === 'job.second' && row.native === 'service_job_change'), 'world tree job change stays');
  const player = {supportSessionId: 's', mode: SUPPORT_SESSION_MODE.PLAYER_ACTIONS};
  for (const path of ['/api/onboarding/advance', '/api/onboarding/graduate'])
    assert.equal(classifySupportMutation(player, {method: 'POST', path, body: {}}).allowed, false, 'retired fanout is absent');
  assert.equal(classifySupportMutation(player, {method: 'POST', path: '/api/onboarding/resume', body: {}}).actionKey, 'onboarding_resume');
});

function renderPage() {
  const posts = [];
  const nodes = new Map();
  const node = key => { if (!nodes.has(key)) nodes.set(key, {textContent: '', hidden: false, dataset: {}, className: '', classList: {add() {}, toggle() {}}, setAttribute() {}, replaceChildren() {}, append() {}, onclick: null, ondblclick: null}); return nodes.get(key); };
  const context = vm.createContext({
    performance: {now: () => 1000},
    api: (url, options) => { posts.push([url, options?.method ?? 'GET']); return Promise.resolve({}); },
    refresh: async () => { posts.push(['refresh', 'GET']); },
    resumeOnboarding() {}, renderTaskActionLog() {}, questStatusNames: {}, firstJobs: {swordman: {transport: '傳點', destination: '劍士'}},
    document: {querySelector: () => ({hidden: false}), querySelectorAll: () => [], createElement: () => node('el'), activeElement: null},
    $: node, show() {}, setCompletedQuestSource() {}, sortQuestEntriesByStatus: rows => rows,
    mapNames: {}, jobChangeAction: async () => { posts.push(['job-change', 'POST']); },
    lastState: {character: {}},
  });
  const slice = between(app, 'function renderOnboarding(onboarding, character, running, live) {', '\nconst equipmentSlotBits');
  const click = between(app, "$('#firstJobChoices').onclick = (event) => {", '\n};') + '\n};';
  vm.runInContext(`${slice}\nthis.render = renderOnboarding;\nthis.click = ${click}`, context);
  return {posts, render: context.render, click: context.click};
}

const novice = {classId: 0, id: 7, charId: 7, map: 'g8l_hub'};
const onboarding = {stage: 0, complete: false, graduated: false, quests: [{id: 'a', title: '報到', status: 'locked'}]};

test('F091 F097 real render, redraw and character switch send 0 advance or graduate POSTs', () => {
  const page = renderPage();
  page.render(onboarding, novice, false, {});
  page.render({...onboarding, stage: 3}, novice, false, {});
  page.render(onboarding, {...novice, charId: 8, id: 8}, false, {});
  const sent = page.posts.filter(([url]) => String(url).includes('/api/onboarding/'));
  assert.deepEqual(sent, [], 'real render sends 0 onboarding POSTs');
});

test('F091 legacy first-job click no longer posts job-target or refreshes', async () => {
  const page = renderPage();
  const button = {dataset: {jobRoute: 'swordman'}, disabled: false};
  await page.click({target: {closest: () => button}});
  assert.deepEqual(page.posts.filter(([url]) => url === '/api/job-target' || url === 'refresh'), [], 'legacy click sends 0 job-target POSTs');
  assert.deepEqual(page.posts.filter(([url]) => url === 'job-change'), [['job-change', 'POST']], 'the remaining click still names the existing route action');
});

test('F091 world tree service_job_change still opens, refuses and reports a result', async () => {
  const {jobChangePayload, jobChangeSnapshot, parseJobChangeReceipt, jobChangeReadback} = await import('../ops/ro-stack/dashboard/job-change-contract.mjs');
  const id = '11111111-2222-4333-8444-555555555555';
  assert.deepEqual(jobChangePayload({action: 'service_job_change', commandId: id, expectedRevision: 4, currentJob: 6, nextJob: 12}), {currentJob: 6, nextJob: 12});
  const entry = {operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId: id, serviceKind: 'JOB_CHANGE', npcName: 'G8L_HubJobChange', targetMap: 'g8l_hub', resultingRevision: 4, ready: true, entryMode: 'SAME_MAP', originMap: 'g8l_hub', travelMode: 'HUB_DIRECT', x: 2, y: 2,
    jobChange: {policyVersion: 'TEST', available: true, currentJob: 6, baseLevel: 40, jobLevel: 40, skillPoint: 0, reason: 'OK', options: [{nextJob: 12, displayNameZh: '刺客'}], missing: []}};
  const opened = jobChangeSnapshot({command: {action: 'service_enter', commandId: id, charId: 9, accountId: 3, status: 'CONFIRMED', resultingRevision: 4, receipt: entry},
    intent: {charId: 9, accountId: 3, action: 'service_enter', commandId: id, expectedRevision: 3, serviceKind: 'JOB_CHANGE'},
    live: {map: 'g8l_hub', rev: 4, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true, job: 6, lv: [40, 40], skp: 0}});
  assert.equal(opened.available, true, 'world tree still opens');
  assert.equal(opened.consistent, true);
  const refused = jobChangeSnapshot({command: {action: 'service_enter', commandId: id, charId: 9, accountId: 3, status: 'CONFIRMED', resultingRevision: 4, receipt: entry},
    intent: {charId: 9, accountId: 3, action: 'service_enter', commandId: id, expectedRevision: 3, serviceKind: 'JOB_CHANGE'},
    live: {map: 'g8l_hub', rev: 5, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true, job: 1, lv: [40, 40], skp: 0}});
  assert.equal(refused.available, false, 'world tree still refuses a stale menu');
  assert.notEqual(refused.reason, 'OK');
  const receipt = {operation: 'JOB_CHANGE', status: 'CONFIRMED', commandId: id, charId: 9, accountId: 3, npcName: 'G8L_HubJobChange', targetMap: 'g8l_hub', policyVersion: 'TEST', currentJob: 6, requestedNextJob: 12, resultingJobId: 12, readback: true, reason: 'OK', resultingRevision: 7, baseLevelBefore: 40, jobLevelBefore: 40, baseLevelAfter: 40, jobLevelAfter: 1};
  assert.equal(parseJobChangeReceipt(receipt)?.resultingJobId, 12, 'world tree still reports the resulting job');
  assert.equal(jobChangeReadback({action: 'service_job_change', commandId: id, charId: 9, status: 'CONFIRMED', resultingRevision: 7, receipt},
    {job: 12, lv: [40, 1], skp: 0, resident: true, owner: 'SERVER_AGENT', own: 'SERVER_AGENT'},
    {action: 'service_job_change', commandId: id, charId: 9, accountId: 3, currentJob: 6, nextJob: 12}), true);
});
