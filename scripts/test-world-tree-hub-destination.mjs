// Source/API regression only: SQL, persistence and Native transport are in memory.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHubReturn } from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import { createTeleportLock } from '../ops/ro-stack/dashboard/world-tree-teleport-lock.mjs';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { dashboardAssetUrl, dashboardModuleScriptUrl } from './lib/dashboard-asset-version-test.mjs';
import { createTeleportRequestDedupe, manualTravelIntent, teleportRequestId, teleportStepCommandId }
  from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';

const stack = resolve(process.env.G197_STACK_ROOT ?? join(import.meta.dirname, '../ops/ro-stack'));
const { buildPlayerWorldMapProjection } = await import(pathToFileURL(join(stack, 'persistent-agent/player-world-map-projection.mjs')));
const { worldMapTeleportDecision, worldMapTeleportCost } = await import(pathToFileURL(join(stack, 'persistent-agent/world-map-teleport-policy.mjs')));
const source = await readFile(join(stack, 'dashboard.mjs'), 'utf8');
function between(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source boundary: ${start}`);
  return source.slice(a, b);
}
const projection = buildPlayerWorldMapProjection({ mapInfo: { maps: {},
  worldMap: { regions: [], width: 1, height: 1 } }, catalog: new Map(),
  mapCache: new Map(), townFlagMaps: new Set(), sourceIndex: { maps: [] }, savedPointSources: [] });
const hub = projection.townRows.get('g8l_hub');
const availability = between('async function playerWorldMapAvailability(', 'const webExperienceRegistry =');
const queue = between('const teleportRequests = createTeleportRequestDedupe();', '\nasync function adoptWorldMapFarmTarget(');
const route = between("    if (url.pathname === '/api/world-map-teleport' && request.method === 'POST') {",
  "    if (url.pathname === '/api/saved-town'");
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }

async function post({ mode = 'PERSISTENT_IDLE', phase = 'IDLE', currentMap = 'prontera', mapId = 'g8l_hub', expose = false } = {}) {
  const commands = [], commandRows = new Map(), account = { accountId: 1, characterId: 2 };
  let marker = null, revision = 7, waits = 0;
  const controller = () => ({ available: true, controller: 'SERVER_AGENT', agentMode: mode, revision,
    liveStatus: { fresh: true, map: currentMap, revision } });
  const context = { HttpError, assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    createTeleportRequestDedupe, manualTravelIntent, teleportRequestId,
    teleportStepCommandId, randomUUID, worldMapTeleportDecision, worldMapTeleportCost,
    farmOperations: createFarmOperationLifecycle(), playerWorldMapProjection: projection,
    pendingRelocations: new Map(), deferredFarmResume: new Map(), relocationRequests: new Set(),
    SERVER_AGENT_OWNER: 'SERVER_AGENT', LIVE_STATUS_MAX_AGE_MS: 15000, nativeSupplyPolicyCommandEnabled: false,
    worldMapTownFlagMaps: new Set(['prontera']),
    sql: async () => `1\t0\t${Math.floor(Date.now() / 1000) + 3600}\tg8l_hub\t19\t16`,
    readPersistentAgentLiveStatusView: async () => ({ fresh: true, map: currentMap, zeny: 0 }),
    readCharacterControllerStatus: async () => controller(),
    readPersistentAgentLiveStatusRow: async () => ({ resident: true, ageMs: 0, revision, hp: 100, runtimePhase: phase }),
    readPersistedRelocation: async () => marker,
    persistedRelocationPath: () => 'in-memory-only', writeJsonAtomic: async (_, value) => { marker = value; },
    writePersistedRelocation: async (_, targetMap, kind, extra) => { marker = { targetMap, kind, ...extra }; },
    clearPersistedRelocation: async () => { marker = null; },
    getOwnershipCommand: async (_, charId, id) => {
      if (!commandRows.has(id)) throw new HttpError(404, 'command_not_found');
      return commandRows.get(id);
    },
    queueOwnershipCommand: async (_, charId, command, payload) => {
      const row = { ...command, commandId: command.commandId ?? randomUUID(), payload, status: 'QUEUED' };
      commands.push(row); commandRows.set(row.commandId, row); return row;
    },
    waitForResetCommand: async (_, charId, id) => {
      mode = 'PERSISTENT_IDLE'; phase = 'IDLE'; revision++;
      return Object.assign(commandRows.get(id), { status: 'CONFIRMED', resultingRevision: revision });
    },
    awaitLiveRevision: async () => { assert.ok(++waits <= 1, 'W-SETTLE: one event-driven stop-settlement wait'); return true; },
    readGrindTarget: async () => null,
    requestBody: async request => request.body ?? { mapId },
    json: (_, statusCode, body) => ({ statusCode, body }),
  };
  const handler = runInNewContext(`${availability}\n${queue}\n(async (request, response, url, account) => {${route}})`, context,
    { timeout: 1000 });
  if (expose) return { context, commands, commandRows, account, marker: () => marker,
    setController: (map, nextRevision) => { currentMap = map; revision = nextRevision; },
    post: body => handler({ method: 'POST', body }, {}, { pathname: '/api/world-map-teleport' }, account) };
  try {
    return { ...await handler({ method: 'POST' }, {}, { pathname: '/api/world-map-teleport' }, account), commands };
  } catch (error) { return { statusCode: error.statusCode, body: { error: error.message }, commands }; }
}

// Run the actual POST before assertions so the old missing-row regression records its 409.
const idle = await post();
console.log(JSON.stringify({ endpoint: '/api/world-map-teleport', mapId: 'g8l_hub',
  statusCode: idle.statusCode, body: idle.body }));
assert.equal(idle.statusCode, 202); assert.equal(hub.kind, 'town'); assert.equal(hub.townTeleportAvailable, true); assert.equal(hub.kafraSaveService, false); assert.deepEqual({ x: hub.landing.x, y: hub.landing.y }, { x: 19, y: 16 });
for (const options of [{}, { mode: 'AUTO_FARM', phase: 'COMBAT', currentMap: 'moc_fild01' },
  { mode: 'AUTO_FARM', phase: 'SUPPLY_BUY' }]) {
  const result = Object.keys(options).length ? await post(options) : idle;
  assert.equal(result.statusCode, 202, JSON.stringify(result)); assert.equal(result.body.reason, 'WORLD_MAP_TELEPORT_QUEUED'); assert.equal(result.body.cost, 0); assert.equal(result.body.cooldownSeconds, 0); assert.equal(result.commands.at(-1).action, 'world_map_teleport'); assert.deepEqual(JSON.parse(JSON.stringify(result.commands.at(-1).payload)),
    { targetMap: 'g8l_hub', kind: 'town', anchorX: 19, anchorY: 16 }); assert.equal(result.commands.length, options.mode === 'AUTO_FARM' ? 2 : 1);
}
const sameMap = await post({ currentMap: 'g8l_hub' });
assert.equal(sameMap.statusCode, 202); assert.equal(sameMap.body.reason, 'ALREADY_ON_TARGET_MAP'); assert.equal(sameMap.commands.length, 0);
const invalid = await post({ mapId: 'unknown' });
assert.equal(invalid.statusCode, 409); assert.equal(invalid.commands.length, 0); assert.equal(worldMapTeleportDecision({ kind: 'town', currentMap: 'prontera', targetMap: 'payon',
  baseLevel: 1, zeny: 0, currentIsTown: true, availableAt: 3600, nowSeconds: 0 }).reason,
  'WORLD_MAP_TELEPORT_COOLDOWN');
console.log(JSON.stringify({ result: 'PASS', layers: ['DATA_INDEX', 'API', 'COMMAND_DISPATCH'],
  cases: 6, authority: 'SOURCE_WITH_MOCK_TRANSPORT_ONLY', nativeArrival: 'NOT_MEASURED' }));

// Run the shipped app navigation handler and return-module DOM wiring together.
// Fake DOM and transport only; a pending controller/arrival keeps each assertion bounded.
const returnSource = await readFile(join(stack, 'dashboard/world-tree-return.mjs'), 'utf8');
const appSource = await readFile(process.env.G197_APP_SOURCE ?? join(stack, 'dashboard/app.js'), 'utf8');
const html = await readFile(join(stack, 'dashboard/index.html'), 'utf8');
assert.match(html, /data-tab\s*=\s*["']quests["'][\s\S]{0,40}>世界樹<\/button\b/); assert.match(html, /id="returnWorldTree"/); assert.equal(dashboardModuleScriptUrl(html, 'world-tree-return.mjs'), dashboardAssetUrl('world-tree-return.mjs'));
const navStart = appSource.indexOf("document.querySelectorAll('[data-tab]').forEach((button) =>");
const navEnd = appSource.indexOf("document.addEventListener('visibilitychange'", navStart);
assert.ok(navStart >= 0 && navEnd > navStart, 'actual navigation handler found');
const wiringStart = returnSource.indexOf('export const worldTreeReturn =');
assert.ok(wiringStart >= 0, 'actual return-module wiring found');
async function buttonCase({mode = 'PERSISTENT_IDLE', phase = 'IDLE', entry = 'quests', onHub = false} = {}) {
  const handlers = [], posts = [], storageMap = new Map();
  let releaseController, releaseArrival, arrived = onHub;
  const controllerGate = new Promise(r => { releaseController = r; });
  const arrivalGate = new Promise(r => { releaseArrival = r; });
  const makeNode = (id, tab) => {
    const attrs = {}, listeners = [], classes = new Set();
    const node = {id, dataset: tab ? {tab} : {}, disabled: false,
      getAttribute: name => attrs[name] ?? null,
      setAttribute: (name, value) => { attrs[name] = String(value); },
      removeAttribute: name => { delete attrs[name]; },
      classList: {add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value)},
      addEventListener: (type, fn) => { if (type === 'click') listeners.push(fn); },
      click: () => { if (!node.disabled) for (const fn of listeners) handlers.push(Promise.resolve(fn())); }};
    return node;
  };
  const nav = makeNode('nav', 'quests'), back = makeNode('returnWorldTree'), panel = makeNode('quests'), farm = makeNode('hunt');
  const document = {
    querySelector: selector => selector === '#returnWorldTree' ? back : selector === '#quests' ? panel : null,
    querySelectorAll: selector => selector === '[data-tab],.panel' ? [nav, panel, farm]
      : selector === '[data-tab]' || selector === '[data-tab="quests"]' ? [nav] : [back],
    addEventListener() {},
  };
  const lock = createTeleportLock({root: document});
  const request = async (url, options) => {
    if (url === '/api/world-map-teleport') {
      posts.push(JSON.parse(options.body));
      return {command: {commandId: posts.at(-1).requestId}};
    }
    if (url.includes('/ownership/commands/')) return {command: {status: 'QUEUED'}};
    assert.ok(url.endsWith('/controller'), url);
    await controllerGate;
    return {liveStatus: {fresh: true, map: arrived ? 'g8l_hub' : 'moc_fild01', inCombat: phase === 'COMBAT', supplyPhase: phase},
      agentMode: arrived ? 'PERSISTENT_IDLE' : mode};
  };
  const context = {document, window: {getServiceEntryIdentity: () => 7, ServiceEntryContext: {navigate: () => true}},
    createHubReturn: options => createHubReturn({...options, request, wait: () => arrivalGate,
      storage: {getItem: k => storageMap.get(k) ?? null, setItem: (k, v) => storageMap.set(k, v), removeItem: k => storageMap.delete(k)},
      newId: () => '123e4567-e89b-42d3-a456-426614174000'}),
    domOverlay: () => ({show() {}, hide() {}}), toast() {}, teleportLock: lock, setInterval() {},
    beginLatencyInteraction: () => null, currentWebInterest: () => 'QUEST_PAGE',
    ObservationInterest: {QUEST_PAGE: 'QUEST_PAGE', INVENTORY_PAGE: 'INVENTORY_PAGE', COMBAT_PAGE: 'COMBAT_PAGE'},
    playCombatSound() {}, reportWebPresence() {}, restartCombatDelivery() {}, restartStatePolling() {}, refresh: async () => {},
    $: selector => document.querySelector(selector),
  };
  runInNewContext(appSource.slice(navStart, navEnd) + '\n' + returnSource.slice(wiringStart).replaceAll('export ', ''), context, {timeout: 1000});
  (entry === 'quests' ? nav : back).click();
  if (entry === 'quests') assert.equal(panel.classList.contains('active'), true, 'panel opens before controller or teleport settles');
  nav.click(); nav.click();
  assert.equal(posts.length, 0, 'controller deliberately pending');
  releaseController();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  assert.equal(posts.length, onHub ? 0 : 1, 'rapid clicks across both entries schedule once');
  if (!onHub) assert.equal(posts[0].mapId, 'g8l_hub');
  back.click();
  assert.equal(posts.length, onHub ? 0 : 1, 'independent return shares the pending request');
  arrived = true; releaseArrival();
  await Promise.all(handlers);
  assert.equal(lock.held, false); assert.equal(back.disabled, false, 'independent return is usable after arrival');
}
for (const options of [{}, {mode: 'AUTO_FARM', phase: 'COMBAT'}, {mode: 'AUTO_FARM', phase: 'SUPPLY_BUY'},
  {entry: 'return'}, {onHub: true}]) await buttonCase(options);
console.log(JSON.stringify({result: 'PASS', buttonCases: 5, panel: 'IMMEDIATE', rapidClickPosts: 1,
  authority: 'SOURCE_WITH_FAKE_DOM_AND_MOCK_TRANSPORT_ONLY', browserAcceptance: 'NOT_RUN'}));

// Two independent Browser tabs (separate session storage and locks), one real server admission path.
async function competingTabs({duringAdmission = false} = {}) {
  const server = await post({expose: true});
  const {context, account} = server;
  let cancels = 0;
  const cancel = context.farmOperations.cancel;
  context.farmOperations.cancel = (...args) => { cancels++; return cancel(...args); };
  context.playerWorldMapProjection = {farmRows: new Map(), townRows: new Map([
    ['payon', {...hub, map: 'payon'}], ['g8l_hub', hub],
  ])};
  // Availability is fixture data; real queue, persistence order, commands and lifecycle execute unchanged.
  runInNewContext("playerWorldMapAvailability = async () => ({towns: ['payon', 'g8l_hub'].map(map => ({map, buttonState:'AVAILABLE', cost:0, cooldownSeconds:0}))})", context);
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const reading = new Promise(resolve => { entered = resolve; });
  const readMarker = context.readPersistedRelocation;
  if (duringAdmission) context.readPersistedRelocation = async (...args) => {
    entered(); await gate; return readMarker(...args);
  };
  const firstId = randomUUID(), secondId = randomUUID();
  const first = server.post({mapId: 'payon', requestId: firstId});
  if (duringAdmission) await reading;
  else await first;
  const beforePending = context.pendingRelocations.get(account.characterId);
  const beforeMarker = JSON.stringify(server.marker());
  const beforeCancels = cancels;
  const storage = new Map();
  let response;
  const tabB = createHubReturn({lock: createTeleportLock({root:{addEventListener() {}, querySelectorAll:() => []}}), newId: () => secondId,
    storage: {getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k)},
    request: async (url, options) => {
      if (url.endsWith('/controller')) return {liveStatus: {fresh:true, map:'prontera'}, agentMode:'PERSISTENT_IDLE'};
      try { response = await server.post(JSON.parse(options.body)); return response.body; }
      catch (error) { response = {statusCode:error.statusCode, body:{error:error.message}};
        throw Object.assign(Error(error.message), {status:error.statusCode}); }
    }});
  const result = await tabB.run(account.characterId, {preservePendingTeleport:true});
  assert.equal(response.statusCode, 409); assert.equal(result.reason, 'WORLD_MAP_BUSY'); assert.equal(cancels, beforeCancels, 'auto return never cancels the original generation'); assert.equal(context.pendingRelocations.get(account.characterId), beforePending); assert.equal(JSON.stringify(server.marker()), beforeMarker, 'no durable intent overwrite'); assert.equal(server.commandRows.has(secondId), false); assert.equal(storage.size, 0, 'definitive refusal clears the second tab intent');
  release();
  await first;
  assert.equal(server.commands.length, 1); assert.equal(server.commandRows.get(firstId).status, 'QUEUED'); assert.equal(context.pendingRelocations.get(account.characterId).targetMap, 'payon'); assert.equal(server.marker().targetMap, 'payon');
  // An explicit destination change retains the existing replacement behavior.
  const manual = await server.post({mapId:'g8l_hub', requestId:randomUUID()});
  assert.equal(manual.statusCode, 202); assert.equal(context.pendingRelocations.get(account.characterId).targetMap, 'g8l_hub'); assert.equal(server.marker().targetMap, 'g8l_hub'); assert.equal(server.commands.length, 2);
}
await competingTabs();
await competingTabs({duringAdmission:true});
console.log(JSON.stringify({result:'PASS', twoTabCases:2, automatic:'409 WORLD_MAP_BUSY', manual:'REPLACEMENT_PRESERVED'}));

// A manual HTTP request can finish durable lookup while auto-return is reading its marker.
// Exercise both arrival orders, then resume auto-return while the manual stop is unsettled.
async function admissionInterleaving(manualHttpFirst) {
  const server = await post({expose:true, mode:'AUTO_FARM', phase:'COMBAT', currentMap:'moc_fild01'});
  const {context, account} = server;
  const deferred = () => {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return {promise, resolve};
  };
  const lookupEntered = deferred(), lookupRelease = deferred();
  const readEntered = deferred(), readRelease = deferred();
  const stopEntered = deferred(), stopRelease = deferred();
  const manualId = randomUUID(), autoId = randomUUID();
  let cancels = 0, blockLookup = manualHttpFirst, blockRead = true;
  const cancel = context.farmOperations.cancel;
  context.farmOperations.cancel = (...args) => { cancels++; return cancel(...args); };
  context.playerWorldMapProjection = {farmRows:new Map(), townRows:new Map([
    ['payon', {...hub, map:'payon'}], ['g8l_hub', hub],
  ])};
  runInNewContext("playerWorldMapAvailability = async () => ({towns: ['payon', 'g8l_hub'].map(map => ({map, buttonState:'AVAILABLE', cost:0, cooldownSeconds:0}))})", context);
  const getCommand = context.getOwnershipCommand;
  context.getOwnershipCommand = async (...args) => {
    if (blockLookup && args[2] === manualId) {
      blockLookup = false; lookupEntered.resolve(); await lookupRelease.promise;
    }
    return getCommand(...args);
  };
  const readMarker = context.readPersistedRelocation;
  context.readPersistedRelocation = async (...args) => {
    if (blockRead) {
      blockRead = false; readEntered.resolve(); await readRelease.promise;
    }
    return readMarker(...args);
  };
  const settleStop = context.waitForResetCommand;
  context.waitForResetCommand = async (...args) => {
    stopEntered.resolve(); await stopRelease.promise; return settleStop(...args);
  };
  const manual = () => server.post({mapId:'payon', requestId:manualId})
    .then(value => value, error => ({error}));
  let pendingManual;
  if (manualHttpFirst) { pendingManual = manual(); await lookupEntered.promise; }
  const pendingAuto = server.post({mapId:'g8l_hub', requestId:autoId, preservePendingTeleport:true})
    .then(value => value, error => ({error}));
  await readEntered.promise;
  if (manualHttpFirst) lookupRelease.resolve();
  else pendingManual = manual();
  await stopEntered.promise;
  assert.equal(cancels, 1); assert.equal(context.pendingRelocations.size, 0); assert.equal(context.relocationRequests.size, 0);
  const marker = JSON.stringify(server.marker());
  assert.equal(server.marker().manualIntent.targetMap, 'payon');
  readRelease.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancels, 1, 'auto-return must not invalidate the manual generation');
  const automatic = await pendingAuto;
  assert.equal(automatic.error?.statusCode, 409); assert.equal(automatic.error?.message, 'WORLD_MAP_BUSY'); assert.equal(cancels, 1, 'auto-return must not invalidate the manual generation'); assert.equal(JSON.stringify(server.marker()), marker, 'manual cancellation marker is preserved'); assert.equal(server.commands.length, 1, 'only the original stop is queued'); assert.equal(server.commands[0].action, 'stop_farm');
  stopRelease.resolve();
  assert.equal((await pendingManual).statusCode, 202, 'manual stop settles without cancellation'); assert.equal(server.commands.length, 2); assert.equal(server.commands[1].commandId, manualId); assert.equal(server.commands[1].payload.targetMap, 'payon'); assert.equal(server.commandRows.has(autoId), false); assert.equal(context.pendingRelocations.get(account.characterId).targetMap, 'payon'); assert.equal(server.marker().targetMap, 'payon');
}
await admissionInterleaving(false);
await admissionInterleaving(true);
console.log(JSON.stringify({result:'PASS', admissionInterleavings:2,
  automatic:'409 WORLD_MAP_BUSY', manual:'PAYON_QUEUED_AFTER_STOP'}));

// Restart window: the durable request survives before recovery rebuilds the in-memory relocation.
{
  const server = await post({expose:true});
  const {context, account} = server;
  context.playerWorldMapProjection.townRows.set('payon', {...hub, map:'payon'});
  runInNewContext("playerWorldMapAvailability = async () => ({towns: ['payon', 'g8l_hub'].map(map => ({map, buttonState:'AVAILABLE', cost:0, cooldownSeconds:0}))})", context);
  const manualId = randomUUID(), autoId = randomUUID();
  assert.equal((await server.post({mapId:'payon', requestId:manualId})).statusCode, 202);
  const marker = JSON.stringify(server.marker());
  context.pendingRelocations.clear();
  context.farmOperations = createFarmOperationLifecycle();
  runInNewContext('teleportRequests.run = createTeleportRequestDedupe().run', context);
  let cancels = 0;
  const cancel = context.farmOperations.cancel;
  context.farmOperations.cancel = (...args) => { cancels++; return cancel(...args); };
  await assert.rejects(server.post({mapId:'g8l_hub', requestId:autoId, preservePendingTeleport:true}),
    error => error.statusCode === 409 && error.message === 'WORLD_MAP_BUSY');
  assert.equal(cancels, 0); assert.equal(JSON.stringify(server.marker()), marker); assert.equal(server.commands.length, 1); assert.equal(server.commandRows.get(manualId).status, 'QUEUED'); assert.equal(server.commandRows.has(autoId), false); assert.equal((await server.post({mapId:'payon', requestId:manualId})).statusCode, 202); assert.equal(server.commands.length, 1, 'same request replay preserves its original command');
}
console.log(JSON.stringify({result:'PASS', restartWindow:'DURABLE_MARKER_PRESERVED'}));

// A terminal failed stop must not strand later auto-return; unknown/in-flight stops stay protected.
for (const status of ['REJECTED', 'FAILED', 'CANCELLED', 'QUEUED', null]) {
  const server = await post({expose:true, mode:'AUTO_FARM', phase:'SUPPLY_BUY'});
  const {context} = server;
  const failedId = randomUUID(), autoId = randomUUID();
  context.waitForResetCommand = async (_, charId, id) =>
    Object.assign(server.commandRows.get(id), {status, reasonCode:'SUPPLY_IN_PROGRESS'});
  await assert.rejects(server.post({mapId:'g8l_hub', requestId:failedId}),
    error => error.statusCode === 409 && error.message === 'SUPPLY_IN_PROGRESS');
  const stop = server.commands[0];
  assert.equal(stop.action, 'stop_farm');
  if (['REJECTED', 'FAILED', 'CANCELLED'].includes(status)) assert.equal(server.marker(), null);
  else {
    assert.equal(server.marker().cancelled, true); assert.equal(server.marker().manualIntent.requestId, failedId);
  }
  const marker = JSON.stringify(server.marker());
  if (status === null) server.commandRows.delete(stop.commandId);
  // Recovery has reached idle, with no in-memory work; also exercise durable dedupe after restart.
  server.setController('prontera', 8);
  context.readCharacterControllerStatus = async () => ({available:true, controller:'SERVER_AGENT',
    agentMode:'PERSISTENT_IDLE', revision:8, liveStatus:{fresh:true, map:'prontera', revision:8}});
  context.readPersistentAgentLiveStatusRow = async () =>
    ({resident:true, ageMs:0, revision:8, hp:100, runtimePhase:'IDLE'});
  context.farmOperations = createFarmOperationLifecycle();
  runInNewContext('teleportRequests.run = createTeleportRequestDedupe().run', context);
  const automatic = () => server.post({mapId:'g8l_hub', requestId:autoId, preservePendingTeleport:true});
  if (['REJECTED', 'FAILED', 'CANCELLED'].includes(status)) {
    const replayFailure = () => assert.rejects(server.post({mapId:'g8l_hub', requestId:failedId}),
      error => error.statusCode === 409 && error.message === 'SUPPLY_IN_PROGRESS');
    await replayFailure();
    assert.equal(JSON.stringify(server.marker()), marker); assert.equal((await automatic()).statusCode, 202, `${status}: idle auto-return is accepted`); assert.equal((await automatic()).statusCode, 202, 'same auto-return requestId replays acceptance');
    runInNewContext('teleportRequests.run = createTeleportRequestDedupe().run', context);
    await replayFailure();
    assert.equal((await automatic()).statusCode, 202, 'same requestId also replays after restart'); assert.equal(server.commands.length, 2, 'one failed stop and one new teleport'); assert.equal(server.commands[1].commandId, autoId); assert.equal(server.commands[1].action, 'world_map_teleport'); assert.equal(stop.status, status, 'original failed command is unchanged');
  } else {
    await assert.rejects(automatic(), error => error.statusCode === 409 && error.message === 'WORLD_MAP_BUSY');
    assert.equal(JSON.stringify(server.marker()), marker); assert.equal(server.commands.length, 1, 'unknown/in-flight stop cannot be replaced');
  }
}
console.log(JSON.stringify({result:'PASS', failedStopRecovery:3, protectedStopMarkers:2}));

// Proven pre-dispatch refusals release only their own cancelled intent.
for (const reason of ['WORLD_MAP_TELEPORT_COOLDOWN', 'PLAYER_STATE_UNAVAILABLE'])
for (const mode of ['PERSISTENT_IDLE', 'AUTO_FARM']) {
  const server = await post({expose:true, mode, phase:mode === 'AUTO_FARM' ? 'SUPPLY_BUY' : 'IDLE'});
  const {context} = server;
  context.playerWorldMapProjection.townRows.set('payon', {...hub, map:'payon'});
  const snapshot = context.readPersistentAgentLiveStatusView;
  if (reason === 'PLAYER_STATE_UNAVAILABLE')
    context.readPersistentAgentLiveStatusView = async () => ({fresh:false});
  const rejectedId = randomUUID(), autoId = randomUUID();
  await assert.rejects(server.post({mapId:'payon', requestId:rejectedId}),
    error => error.statusCode === 409 && error.message === reason);
  context.readPersistentAgentLiveStatusView = snapshot;
  assert.equal(server.commands.filter(row => row.action === 'world_map_teleport').length, 0); assert.equal(server.commands.length, mode === 'AUTO_FARM' ? 1 : 0);
  if (mode === 'AUTO_FARM') assert.equal(server.commands[0].status, 'CONFIRMED');
  assert.equal(server.marker(), null, 'terminal pre-dispatch rejection clears its durable marker');
  const automatic = () => server.post({mapId:'g8l_hub', requestId:autoId, preservePendingTeleport:true});
  assert.equal((await automatic()).statusCode, 202); assert.equal((await automatic()).statusCode, 202, 'same auto-return requestId replays 202');
  // A fresh dedupe/lifecycle must also replay the accepted command from durable transport.
  context.farmOperations = createFarmOperationLifecycle();
  runInNewContext('teleportRequests.run = createTeleportRequestDedupe().run', context);
  assert.equal((await automatic()).statusCode, 202, 'same requestId replays after fixture restart'); assert.equal(server.commands.filter(row => row.action === 'world_map_teleport').length, 1);
}

// A controller failure inside the preparation fence must release a proven unqueued intent.
for (const phase of ['IDLE', 'COMBAT', 'SUPPLY_BUY'])
for (const restart of [false, true]) {
  const server = await post({expose:true, mode:phase === 'IDLE' ? 'PERSISTENT_IDLE' : 'AUTO_FARM', phase});
  const {context} = server;
  const readController = context.readCharacterControllerStatus;
  let reads = 0;
  context.readCharacterControllerStatus = async (...args) => {
    const controller = await readController(...args);
    // Route admission passes; fail either before Stop or after its confirmed receipt.
    return ++reads === (phase === 'IDLE' ? 2 : 3) ? {...controller, available:false} : controller;
  };
  const requestId = randomUUID();
  await assert.rejects(server.post({mapId:'g8l_hub', requestId}),
    error => error.statusCode === 409 && error.message === 'SERVER_AGENT_REQUIRED');
  assert.equal(server.commands.filter(row => row.action === 'world_map_teleport').length, 0); assert.equal(server.commands.length, phase === 'IDLE' ? 0 : 1);
  if (phase !== 'IDLE') assert.equal(server.commands[0].status, 'CONFIRMED');
  assert.equal(server.marker(), null, 'controller refusal clears only proven unqueued work');
  context.readCharacterControllerStatus = readController;
  if (restart) {
    context.farmOperations = createFarmOperationLifecycle();
    runInNewContext('teleportRequests.run = createTeleportRequestDedupe().run', context);
  }
  const automatic = await server.post({mapId:'g8l_hub', requestId, preservePendingTeleport:true});
  assert.equal(automatic.statusCode, 202, `${phase}, restart=${restart}: same request is accepted`); assert.equal(automatic.body.reason, 'WORLD_MAP_TELEPORT_QUEUED'); assert.equal((await server.post({mapId:'g8l_hub', requestId, preservePendingTeleport:true})).statusCode, 202); assert.equal(server.commands.filter(row => row.action === 'world_map_teleport').length, 1);
}
console.log(JSON.stringify({result:'PASS', controllerRejectionRecovery:6}));

// Other explicit preparation refusals also release only proven unqueued work.
for (const failure of ['BUSY_MODE', 'BUSY_STANDBY', 'REVISION_CONFLICT', 'TIMEOUT',
  'STOP_REJECTED', 'STOP_REVISION_UNAVAILABLE']) {
  const stopped = ['REVISION_CONFLICT', 'STOP_REJECTED', 'STOP_REVISION_UNAVAILABLE'].includes(failure);
  const server = await post({expose:true, mode:stopped ? 'AUTO_FARM' : 'PERSISTENT_IDLE'});
  const {context} = server, requestId = randomUUID();
  const readController = context.readCharacterControllerStatus;
  const readLive = context.readPersistentAgentLiveStatusRow, wait = context.waitForResetCommand;
  let reads = 0;
  context.readCharacterControllerStatus = async (...args) => {
    const current = await readController(...args);
    reads++;
    if (failure === 'BUSY_MODE' && reads > 1) return {...current, agentMode:'OTHER'};
    if (failure === 'REVISION_CONFLICT' && reads > 2) return {...current, revision:current.revision + 1};
    return current;
  };
  context.readPersistentAgentLiveStatusRow = async (...args) => {
    const live = await readLive(...args);
    if (failure === 'TIMEOUT') return {...live, resident:false};
    if (failure === 'BUSY_STANDBY') return {...live, runtimePhase:'RECOVERY_BLOCKED'};
    return live;
  };
  context.readAgentStateRow = async () => null;
  context.awaitLiveRevision = async () => true; // At most 2 settlement rounds; no wall-clock wait.
  context.waitForResetCommand = async (...args) => {
    const receipt = await wait(...args);
    if (failure === 'STOP_REJECTED') Object.assign(receipt, {status:'REJECTED', reasonCode:'STOP_REFUSED'});
    if (failure === 'STOP_REVISION_UNAVAILABLE') delete receipt.resultingRevision;
    return receipt;
  };
  const reason = {BUSY_MODE:'WORLD_MAP_BUSY', BUSY_STANDBY:'WORLD_MAP_BUSY',
    REVISION_CONFLICT:'revision_conflict', TIMEOUT:'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT',
    STOP_REJECTED:'STOP_REFUSED', STOP_REVISION_UNAVAILABLE:'MANUAL_TRAVEL_REVISION_UNAVAILABLE'}[failure];
  await assert.rejects(server.post({mapId:'g8l_hub', requestId}),
    error => error.message === reason && error.statusCode === (failure === 'STOP_REVISION_UNAVAILABLE' ? 503 : 409));
  assert.equal(server.commands.filter(row => row.action === 'world_map_teleport').length, 0); assert.equal(server.marker(), null, `${failure}: release own unqueued marker`);
  context.readCharacterControllerStatus = readController;
  context.readPersistentAgentLiveStatusRow = readLive;
  context.waitForResetCommand = wait;
  context.farmOperations = createFarmOperationLifecycle();
  runInNewContext('teleportRequests.run = createTeleportRequestDedupe().run', context);
  assert.equal((await server.post({mapId:'g8l_hub',
    requestId:failure === 'STOP_REJECTED' ? randomUUID() : requestId, preservePendingTeleport:true})).statusCode, 202);
}
console.log(JSON.stringify({result:'PASS', otherFenceRejectionRecovery:6}));

// Review A/B: a NEW automatic request recovers with both retained and rebuilt coordinators.
for (const failure of ['STALE_IDLE', 'CONFIRMED_STOP_REVISION'])
for (const rebuild of [false, true]) {
  const combat = failure === 'CONFIRMED_STOP_REVISION';
  const server = await post({expose:true, mode:combat ? 'AUTO_FARM' : 'PERSISTENT_IDLE',
    phase:combat ? 'COMBAT' : 'IDLE'});
  const {context} = server, rejectedId = randomUUID();
  const readController = context.readCharacterControllerStatus, readLive = context.readPersistentAgentLiveStatusRow;
  const clear = context.clearPersistedRelocation;
  let reads = 0, polls = 0, clears = 0;
  context.clearPersistedRelocation = async (...args) => {
    assert.equal(context.farmOperations.owns(2), true, 'cleanup remains inside character fence');
    clears++;
    return clear(...args);
  };
  context.readCharacterControllerStatus = async (...args) => {
    const current = await readController(...args);
    if (combat && ++reads === 3) server.setController('prontera', current.revision + 1);
    return combat && reads === 3 ? {...current, revision:current.revision + 1} : current;
  };
  context.readPersistentAgentLiveStatusRow = async (...args) => {
    const live = await readLive(...args);
    return combat ? live : {...live, ageMs:16000};
  };
  context.awaitLiveRevision = async () => { polls++; return true; }; // Event-driven settlement wait, isolated transport.
  await assert.rejects(server.post({mapId:'g8l_hub', requestId:rejectedId, preservePendingTeleport:true}),
    error => error.statusCode === 409 && error.message ===
      (combat ? 'revision_conflict' : 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT'));
  assert.equal(clears, 1); assert.equal(server.marker(), null); assert.equal(server.commands.length, combat ? 1 : 0);
  if (combat) {
    assert.equal(server.commands[0].action, 'stop_farm'); assert.equal(server.commands[0].status, 'CONFIRMED'); assert.equal(server.commands[0].resultingRevision, 8);
  } else assert.equal(polls, 0, 'stale idle: no Stop, so no wait and no second round');
  context.readCharacterControllerStatus = readController;
  context.readPersistentAgentLiveStatusRow = readLive;
  if (rebuild) {
    context.farmOperations = createFarmOperationLifecycle();
    runInNewContext('teleportRequests.run = createTeleportRequestDedupe().run', context);
  }
  const recoveryId = randomUUID();
  assert.notEqual(recoveryId, rejectedId);
  const result = await server.post({mapId:'g8l_hub', requestId:recoveryId, preservePendingTeleport:true});
  assert.equal(result.statusCode, 202); assert.equal(result.body.reason, 'WORLD_MAP_TELEPORT_QUEUED'); assert.equal(server.commands.at(-1).commandId, recoveryId); assert.equal(server.commands.filter(row => row.action === 'world_map_teleport').length, 1); assert.equal((await server.post({mapId:'g8l_hub', requestId:recoveryId,
    preservePendingTeleport:true})).statusCode, 202); assert.equal(server.commands.filter(row => row.action === 'world_map_teleport').length, 1, 'recovery dedupes');
}
console.log(JSON.stringify({result:'PASS', settlementNewRequestRecovery:4}));

// Unlisted failures must use the same evidence gate, preserving the original error.
for (const failure of [new HttpError(409, 'new_preparation_rejection'),
  new HttpError(503, 'new_reader_failure'), new Error('reader_failed')]) {
  const server = await post({expose:true});
  const {context} = server, readLive = context.readPersistentAgentLiveStatusRow;
  const clear = context.clearPersistedRelocation;
  let clears = 0;
  context.clearPersistedRelocation = async (...args) => {
    assert.equal(context.farmOperations.owns(2), true);
    clears++;
    return clear(...args);
  };
  context.readPersistentAgentLiveStatusRow = async () => { throw failure; };
  await assert.rejects(server.post({mapId:'g8l_hub', requestId:randomUUID()}), error => error === failure);
  assert.equal(clears, 1); assert.equal(server.marker(), null); assert.equal(server.commands.length, 0);
  context.readPersistentAgentLiveStatusRow = readLive;
  assert.equal((await server.post({mapId:'g8l_hub', requestId:randomUUID(),
    preservePendingTeleport:true})).statusCode, 202);
}
console.log(JSON.stringify({result:'PASS', unlistedPreparationRejectionRecovery:3}));

// Dispatch availability failures release only proven unqueued intents, including after rebuild.
for (const generic of [false, true])
for (const rebuild of [false, true]) {
  const server = await post({expose:true});
  const {context} = server, requestId = randomUUID(), sql = context.sql;
  const failure = generic ? new Error('availability_reader_failed')
    : new HttpError(503, 'db_temporarily_unavailable');
  let clears = 0;
  const clear = context.clearPersistedRelocation;
  context.clearPersistedRelocation = async (...args) => {
    assert.equal(context.farmOperations.owns(2), true, 'dispatch cleanup owns character fence');
    assert.equal(server.marker().manualIntent.requestId, requestId);
    clears++;
    return clear(...args);
  };
  context.sql = async () => { throw failure; };
  await assert.rejects(server.post({mapId:'g8l_hub', requestId, preservePendingTeleport:true}),
    error => error === failure && error.manualTravelUnqueued === true);
  assert.equal(clears, 1); assert.equal(server.marker(), null); assert.equal(server.commands.length, 0);
  context.sql = sql;
  context.clearPersistedRelocation = clear;
  if (rebuild) {
    context.farmOperations = createFarmOperationLifecycle();
    runInNewContext('teleportRequests.run = createTeleportRequestDedupe().run', context);
  }
  const recoveryId = randomUUID();
  const result = await server.post({mapId:'g8l_hub', requestId:recoveryId, preservePendingTeleport:true});
  assert.equal(result.statusCode, 202); assert.equal(result.body.reason, 'WORLD_MAP_TELEPORT_QUEUED'); assert.equal(server.commands[0].commandId, recoveryId); assert.equal((await server.post({mapId:'g8l_hub', requestId:recoveryId,
    preservePendingTeleport:true})).statusCode, 202); assert.equal(server.commands.length, 1, 'new request recovery dedupes');
}
console.log(JSON.stringify({result:'PASS', dispatchAvailabilityNewRequestRecovery:4}));

// The same dispatch catch protects unknown/queued work and every other marker identity.
for (const outcome of ['UNKNOWN', 'QUEUED', 'QUEUED_SWITCH_STOP',
  'OTHER_CHARACTER', 'OTHER_REQUEST', 'OTHER_INTENT', 'CLEANUP_READ_FAILURE']) {
  const server = await post({expose:true});
  const {context} = server, requestId = randomUUID(), readCommand = context.getOwnershipCommand;
  const failure = new HttpError(503, 'db_temporarily_unavailable');
  let protectedMarker, clears = 0;
  context.clearPersistedRelocation = async () => { clears++; };
  context.sql = async () => {
    const marker = server.marker();
    if (outcome.startsWith('OTHER_')) await context.writeJsonAtomic('', {...marker,
      characterId:outcome === 'OTHER_CHARACTER' ? 999 : marker.characterId,
      manualIntent:{...marker.manualIntent,
        ...(outcome === 'OTHER_REQUEST' ? {requestId:randomUUID()} : {}),
        ...(outcome === 'OTHER_INTENT' ? {intentId:randomUUID()} : {})}});
    protectedMarker = JSON.stringify(server.marker());
    context.getOwnershipCommand = async (account, charId, id) => {
      if (outcome === 'UNKNOWN' && id === requestId) throw new HttpError(503, 'queue_state_unknown');
      const queuedId = {QUEUED:requestId, QUEUED_SWITCH_STOP:teleportStepCommandId(requestId, 'switch-stop')}[outcome];
      if (id === queuedId) return {commandId:id, status:'QUEUED'};
      return readCommand(account, charId, id);
    };
    if (outcome === 'CLEANUP_READ_FAILURE') context.readPersistedRelocation = async () => {
      throw new Error('cleanup_read_failed');
    };
    throw failure;
  };
  const body = {mapId:'g8l_hub', requestId, preservePendingTeleport:true};
  await assert.rejects(server.post(body), error => error === failure && error.manualTravelUnqueued === false);
  assert.equal(clears, 0);
  assert.equal(JSON.stringify(server.marker()), protectedMarker, outcome);
  await assert.rejects(server.post(body), error => error === failure, 'protected failure stays deduped');
  assert.equal(server.commands.length, 0);
}
console.log(JSON.stringify({result:'PASS', protectedDispatchAvailabilityMarkers:7}));

// A stop send/receipt failure is unknown even if a subsequent lookup finds no row.
for (const failure of ['SEND', 'RECEIPT']) {
  const server = await post({expose:true, mode:'AUTO_FARM'});
  const {context} = server, requestId = randomUUID();
  if (failure === 'SEND') context.queueOwnershipCommand = async () => { throw new HttpError(409, 'WORLD_MAP_BUSY'); };
  else context.waitForResetCommand = async (_, charId, id) => {
    server.commandRows.delete(id);
    throw new HttpError(409, 'WORLD_MAP_BUSY');
  };
  const reject = () => assert.rejects(server.post({mapId:'g8l_hub', requestId}),
    error => error.statusCode === 409 && error.message === 'WORLD_MAP_BUSY');
  await reject();
  assert.equal(server.marker().manualIntent.requestId, requestId);
  const marker = JSON.stringify(server.marker());
  await reject();
  assert.equal(JSON.stringify(server.marker()), marker, 'unknown send retains marker and failure dedupe');
  assert.equal(server.commands.length, failure === 'SEND' ? 0 : 1);
}
console.log(JSON.stringify({result:'PASS', protectedUnknownStopDispatch:2}));

// The same controller rejection cannot erase unknown/queued commands or another marker.
for (const outcome of ['UNKNOWN', 'QUEUED', 'QUEUED_SWITCH_STOP', 'QUEUED_STOP',
  'UNKNOWN_ACTIVATION', 'QUEUED_ACTIVATION', 'OTHER_CHARACTER', 'OTHER_REQUEST', 'OTHER_INTENT']) {
  const server = await post({expose:true});
  const {context} = server, requestId = randomUUID();
  const readController = context.readCharacterControllerStatus, readCommand = context.getOwnershipCommand;
  let reads = 0, protectedMarker;
  context.readCharacterControllerStatus = async (...args) => {
    const controller = await readController(...args);
    if (++reads !== 2) return controller;
    if (outcome.startsWith('OTHER_')) {
      const marker = server.marker();
      await context.writeJsonAtomic('', {...marker,
        characterId:outcome === 'OTHER_CHARACTER' ? 999 : marker.characterId,
        manualIntent:{...marker.manualIntent,
          ...(outcome === 'OTHER_REQUEST' ? {requestId:randomUUID()} : {}),
          ...(outcome === 'OTHER_INTENT' ? {intentId:randomUUID()} : {})}});
    }
    if (outcome.endsWith('ACTIVATION')) context.farmOperations.recordActivation(2, 'activation');
    protectedMarker = JSON.stringify(server.marker());
    context.getOwnershipCommand = async (account, charId, id) => {
      if ((outcome === 'UNKNOWN' && id === requestId) ||
          (outcome === 'UNKNOWN_ACTIVATION' && id === 'activation')) throw new HttpError(503, 'unknown');
      const queuedId = {QUEUED:requestId, QUEUED_SWITCH_STOP:teleportStepCommandId(requestId, 'switch-stop'),
        QUEUED_STOP:teleportStepCommandId(requestId, 'stop'), QUEUED_ACTIVATION:'activation'}[outcome];
      if (id === queuedId) return {commandId:id, status:'QUEUED'};
      return readCommand(account, charId, id);
    };
    return {...controller, available:false};
  };
  await assert.rejects(server.post({mapId:'g8l_hub', requestId}),
    error => error.statusCode === 409 && error.message === 'SERVER_AGENT_REQUIRED');
  assert.equal(JSON.stringify(server.marker()), protectedMarker, outcome);
  assert.equal(server.commands.length, 0);
}
console.log(JSON.stringify({result:'PASS', protectedControllerRejectionMarkers:9}));

// Neither refusal can clear unknown commands, queued steps or another intent's marker.
for (const reason of ['WORLD_MAP_TELEPORT_COOLDOWN', 'PLAYER_STATE_UNAVAILABLE'])
for (const outcome of ['UNKNOWN', 'QUEUED', 'QUEUED_SWITCH_STOP', 'OTHER_CHARACTER', 'OTHER_REQUEST', 'OTHER_INTENT']) {
  const server = await post({expose:true});
  const {context} = server;
  context.playerWorldMapProjection.townRows.set('payon', {...hub, map:'payon'});
  const requestId = randomUUID();
  const read = context.getOwnershipCommand;
  let original, protectedMarker;
  const availability = context.readPersistentAgentLiveStatusView;
  context.readPersistentAgentLiveStatusView = async (...args) => {
    original = JSON.parse(JSON.stringify(server.marker()));
    if (outcome.startsWith('OTHER_')) {
      const manualIntent = {...original.manualIntent,
        ...(outcome === 'OTHER_CHARACTER' ? {} :
          {[outcome === 'OTHER_REQUEST' ? 'requestId' : 'intentId']:randomUUID()})};
      await context.writeJsonAtomic('', {...original, manualIntent,
        ...(outcome === 'OTHER_CHARACTER' ? {characterId:999} : {})});
    }
    protectedMarker = JSON.stringify(server.marker());
    context.getOwnershipCommand = async (account, charId, id) => {
      if (id === requestId && outcome === 'UNKNOWN') throw new HttpError(503, 'transport_unavailable');
      if (id === teleportStepCommandId(requestId, 'switch-stop') && outcome === 'QUEUED_SWITCH_STOP')
        return {commandId:id, status:'QUEUED'};
      if (id === requestId && outcome === 'QUEUED') return {commandId:id, status:'QUEUED'};
      return read(account, charId, id);
    };
    return reason === 'PLAYER_STATE_UNAVAILABLE' ? {fresh:false} : availability(...args);
  };
  await assert.rejects(server.post({mapId:'payon', requestId}),
    error => error.statusCode === 409 && error.message === reason);
  assert.equal(JSON.stringify(server.marker()), protectedMarker, outcome);
  assert.equal(server.commands.length, 0);
  if (outcome === 'OTHER_CHARACTER') continue; // Another character does not block this one's admission.
  await assert.rejects(server.post({mapId:'g8l_hub', requestId:randomUUID(), preservePendingTeleport:true}),
    error => error.statusCode === 409 && error.message === 'WORLD_MAP_BUSY');
  assert.equal(JSON.stringify(server.marker()), protectedMarker, 'auto-return preserves protected marker');
}
console.log(JSON.stringify({result:'PASS', preDispatchRejectionRecovery:4, protectedRejectionMarkers:12}));

// A confirms at hub, then B completes a newer explicit destination before A reads its position.
{
  const server = await post({expose:true});
  const {context} = server;
  context.playerWorldMapProjection.townRows.set('payon', {...hub, map:'payon'});
  runInNewContext("playerWorldMapAvailability = async () => ({towns: ['payon', 'g8l_hub'].map(map => ({map, buttonState:'AVAILABLE', cost:0, cooldownSeconds:0}))})", context);
  const root = {addEventListener() {}, querySelectorAll:() => []};
  const lock = createTeleportLock({root}), storage = new Map();
  let visible = false, reads = 0, posts = 0;
  const tab = createHubReturn({lock, newId:randomUUID,
    overlay:{show() { visible = true; }, hide() { visible = false; }},
    storage:{getItem:k => storage.get(k) ?? null, setItem:(k,v) => storage.set(k,v), removeItem:k => storage.delete(k)},
    wait:async () => { throw Error('superseded return must settle without another wait'); },
    request:async (url, options) => {
      if (url.endsWith('/controller')) {
        if (++reads === 1) return context.readCharacterControllerStatus();
        assert.equal(visible, true);
        assert.equal(lock.held, true);
        server.setController('g8l_hub', 8);
        assert.equal((await server.post({mapId:'payon', requestId:randomUUID()})).statusCode, 202);
        Object.assign(server.commands.at(-1), {status:'CONFIRMED', resultingRevision:9});
        server.setController('payon', 9);
        return context.readCharacterControllerStatus();
      }
      if (url === '/api/world-map-teleport') {
        posts++;
        const result = await server.post(JSON.parse(options.body));
        Object.assign(result.body.command, {status:'CONFIRMED', resultingRevision:8});
        return result.body;
      }
      return {command:server.commandRows.get(url.split('/').at(-1))};
    }});
  assert.equal((await tab.run(2, {preservePendingTeleport:true})).status, 'SUPERSEDED');
  assert.equal(visible, false);
  assert.equal(lock.held, false);
  assert.equal(tab.busy, false);
  assert.equal(storage.size, 0);
  assert.equal(posts, 1, 'old tab never resends A');
  assert.equal(server.commands.length, 2);
  assert.ok(server.commands.every(command => command.status === 'CONFIRMED'));
  assert.equal(server.marker().targetMap, 'payon');
}
console.log(JSON.stringify({result:'PASS', newestTab:'TAKEOVER_RELEASES_OLD_TAB'}));

// Prefetch sees off-hub, POST sees hub: no-op releases its marker before another return.
for (const restart of [false, true]) {
  const server = await post({expose:true, currentMap:'g8l_hub'});
  const {context} = server;
  const lock = createTeleportLock({root:{addEventListener() {}, querySelectorAll:() => []}});
  const storage = new Map(), statuses = [], ids = [];
  let reads = 0;
  const clear = context.clearPersistedRelocation;
  context.clearPersistedRelocation = async (...args) => {
    assert.equal(context.farmOperations.owns(2), true, 'compare-and-delete holds the character fence');
    return clear(...args);
  };
  const tab = createHubReturn({lock, newId:randomUUID,
    storage:{getItem:k => storage.get(k) ?? null, setItem:(k,v) => storage.set(k,v), removeItem:k => storage.delete(k)},
    wait:async () => { throw Error('fixture return must settle without polling'); },
    request:async (url, options) => {
      if (url.endsWith('/controller')) {
        const controller = await context.readCharacterControllerStatus();
        return ++reads === 1 ? {...controller, liveStatus:{...controller.liveStatus, map:'prontera'}} : controller;
      }
      if (url === '/api/world-map-teleport') {
        const body = JSON.parse(options.body);
        ids.push(body.requestId);
        const result = await server.post(body);
        statuses.push(result.statusCode);
        if (result.body.reason === 'WORLD_MAP_TELEPORT_QUEUED') {
          Object.assign(server.commands.at(-1), {status:'CONFIRMED', resultingRevision:9});
          server.setController('g8l_hub', 9);
        }
        return result.body;
      }
      return {command:server.commandRows.get(url.split('/').at(-1))};
    }});
  assert.equal((await tab.run(2, {preservePendingTeleport:true})).status, 'ALREADY_ON_HUB');
  assert.equal(server.marker(), null);
  assert.equal(server.commands.length, 0);
  assert.equal(lock.held, false);
  assert.equal(storage.size, 0);
  if (restart) {
    context.farmOperations = createFarmOperationLifecycle();
    runInNewContext('teleportRequests.run = createTeleportRequestDedupe().run', context);
  }
  server.setController('prontera', 8);
  assert.equal((await tab.run(2, {preservePendingTeleport:true})).status, 'ARRIVED');
  assert.deepEqual(statuses, [202, 202]);
  assert.notEqual(ids[0], ids[1]);
  assert.equal(server.commands.length, 1);
}

// A no-op must keep unknown/queued commands and mismatched durable identities intact.
for (const outcome of ['UNKNOWN', 'QUEUED', 'QUEUED_SWITCH_STOP', 'OTHER_CHARACTER', 'OTHER_REQUEST', 'OTHER_INTENT']) {
  const server = await post({expose:true, currentMap:'g8l_hub'});
  const {context} = server, requestId = randomUUID();
  const grind = context.readGrindTarget, read = context.getOwnershipCommand;
  let protectedMarker;
  context.readGrindTarget = async (...args) => {
    const marker = server.marker();
    if (outcome.startsWith('OTHER_')) await context.writeJsonAtomic('', {...marker,
      ...(outcome === 'OTHER_CHARACTER' ? {characterId:999} :
        {manualIntent:{...marker.manualIntent,
          [outcome === 'OTHER_REQUEST' ? 'requestId' : 'intentId']:randomUUID()}})});
    protectedMarker = JSON.stringify(server.marker());
    context.getOwnershipCommand = async (account, charId, id) => {
      if (id === requestId && outcome === 'UNKNOWN') throw new HttpError(503, 'transport_unavailable');
      if ((id === requestId && outcome === 'QUEUED') ||
          (id === teleportStepCommandId(requestId, 'switch-stop') && outcome === 'QUEUED_SWITCH_STOP'))
        return {commandId:id, status:'QUEUED'};
      return read(account, charId, id);
    };
    return grind(...args);
  };
  assert.equal((await server.post({mapId:'g8l_hub', requestId})).body.reason, 'ALREADY_ON_TARGET_MAP');
  assert.equal(JSON.stringify(server.marker()), protectedMarker, outcome);
  assert.equal(server.commands.length, 0);
}
console.log(JSON.stringify({result:'PASS', noOpReturnRecovery:2, protectedNoOpMarkers:6}));
