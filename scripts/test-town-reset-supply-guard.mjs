// G8L-211 P-ASYNC-1 (design v3.2 §2.4 "Web 先關 I-27", §2.5 F101/F043, §7.2 batch 1): while supplying, town travel
// (not the World Tree hub) and character reset are refused at the Web layer with 409 SUPPLY_IN_PROGRESS, before any
// SQL or Stop, so the supply continuation is never cancelled. The button layer calls the same shared check.
// Offline: the real route / queueManualRainbowIntent / queueCharacterReset source and the real app.js button code run
// under node:vm; the server snapshot comes from the real relay mirror + push read model. No Dashboard, SQL or runtime.
import assert from 'node:assert/strict';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import vm from 'node:vm';
import test from 'node:test';
import { codedErrorBody } from '../ops/ro-stack/password-account-gate.mjs';
import '../ops/ro-stack/dashboard/state-delta.js';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { createLiveProjection } from '../ops/ro-stack/pa-live-projection.mjs';
import { createPushReadModel } from '../ops/ro-stack/dashboard-push-read-model.mjs';
import { FakeTransport } from './g211-notify-fixtures.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

await import('../ops/ro-stack/dashboard/supply-travel-guard.js').catch(() => {});
const guard = globalThis.SupplyTravelGuard;

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const source = read('../ops/ro-stack/dashboard.mjs');
const app = playerPageSource().replaceAll('\r\n', '\n');
// Missing functions return '' so a build without the guard runs its old path and fails on behaviour, not on a crash.
function fn(name, text = source) {
  const start = text.search(new RegExp(`\\n(?:async )?function ${name}\\(`));
  return start < 0 ? '' : text.slice(start + 1, text.indexOf('\n}', start + 1) + 2);
}
class HttpError extends Error {
  constructor(statusCode, message, retryAfter = 0, publicCode = '', admission = '') {
    super(message); this.statusCode = statusCode; this.retryAfter = retryAfter; this.publicCode = publicCode;
    if (admission) this.admission = admission;
  }
}
const publicErrorMessage = vm.runInNewContext(`${fn('publicErrorMessage')}; publicErrorMessage`, { Error });
const body = error => codedErrorBody(error, error.statusCode, HttpError, publicErrorMessage);
const TEXT = '補給中，完成後再操作';
const HUB = 'g8l_hub';
const TOWN = 'prontera';
const account = { accountId: 1, characterId: 2 };
// Bind the real imports used by the extracted source; HTTP provenance is tested in the runtime guard suite.
const guardGlobals = () => ({ assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
  ...(guard ? { isSupplyTravelBlocked: guard.isSupplyTravelBlocked,
    isSupplyTownTravelBlocked: guard.isSupplyTownTravelBlocked, SUPPLY_TRAVEL_BLOCKED_TEXT: guard.SUPPLY_TRAVEL_BLOCKED_TEXT } : {}) });

// The first frame is a full, the rest deltas; `{ full: f }` is a later full (a reconnect or a map change).
const frameType = (f, n) => (!n || f.full ? 'full' : 'delta');
const frameBody = f => f.full ?? f;
// Native frames through the real relay mirror and the real push read model, in push order (as dashboard.mjs wires them).
function serverReadModel(frames, cid = account.characterId) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => 1000, setTimer: () => ({}), clearTimer: () => {} });
  const live = createLiveProjection({ relay, clock: () => 1000 });
  const model = createPushReadModel({ mirror: id => live.mirror(id) });
  relay.onEvent(event => model.accept(event));
  relay.subscribe(cid);
  frames.forEach((f, n) => transport.emit({ v: 1, t: frameType(f, n), cid, epoch: 'e1', seq: n + 1, ts: 1, f: frameBody(f) }));
  return model;
}
// The browser side of the same frames (real StateDelta client), as app.js keeps them in lastState.
function browserState(frames, cid = account.characterId) {
  let state = { derived: {}, running: true };
  const client = globalThis.StateDelta.createDeltaClient({ getState: () => state, fullState() {}, reconnect() {}, flashSupply() {},
    apply(patch) { state = { ...state, ...patch, derived: { ...state.derived, ...patch.derived } }; } });
  frames.forEach((f, n) => client.handle(frameType(f, n), { cid, epoch: 'e1', seq: n + 1, f: frameBody(f) }));
  return state;
}
const supplyFrames = (phase, supplyPhase) =>
  [{ phase }, ...(supplyPhase === undefined ? [] : [{ supply: supplyPhase === null ? null : { phase: supplyPhase } }])];

// Every dependency that reads SQL, queues a command or waits for Native is a recorder.
function recorders(names, log, results = {}) {
  return Object.fromEntries(names.map(name => [name, async (...args) => {
    log.push(name);
    return typeof results[name] === 'function' ? results[name](...args) : results[name];
  }]));
}

// ---- server: POST /api/world-map-teleport (route block as shipped; the only town entry) ----
const routeStart = source.indexOf("    if (url.pathname === '/api/world-map-teleport' && request.method === 'POST') {");
const routeBlock = source.slice(routeStart, source.indexOf("\n    if (url.pathname ===", routeStart + 10));
function townHarness({ mapId = TOWN, phase = 'SUPPLY', supplyPhase, frames = supplyFrames(phase, supplyPhase) } = {}) {
  const log = [];
  const pushReadModel = serverReadModel(frames);
  const context = vm.createContext({ HttpError, Number, String, ...guardGlobals(), pushReadModel, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    json: (_response, status, value) => ({ status, value }),
    requestBody: async () => ({ mapId, requestId: '00000000-0000-4000-8000-000000000001' }),
    ...recorders(['readCharacterControllerStatus', 'queueManualRainbowIntent'], log, {
      readCharacterControllerStatus: { available: true, controller: 'SERVER_AGENT', agentMode: 'AUTO_FARM', revision: 8 },
      queueManualRainbowIntent: { command: { commandId: 'teleport', status: 'QUEUED' } } }),
    // W-HUNT-a: the route's SERVER_AGENT branch is the one admission (P-ASYNC-5 §4.3); recorded like the old coordinator.
    commandRow: id => ({ id }),
    commandAdmission: { admitCommandRow: async row => { log.push(`admitCommandRow:${row.id}`); return { command: { commandId: 'teleport', status: 'QUEUED' } }; } },
  });
  vm.runInContext(`${fn('refuseWhileSupplying')}
    async function route(url, request, response, account) { ${routeBlock}\n return null; }`, context);
  const run = () => context.route({ pathname: '/api/world-map-teleport' }, { method: 'POST' }, {}, account);
  return { run, log };
}
// ---- server: queueCharacterReset (POST /api/character-reset calls it with no read before) ----
const RESET_DEPS = ['getOwnershipCommand', 'readOwnershipCommand', 'readCharacterControllerStatus', 'readCharacterResetCooldowns', 'readAgentStateRow',
  'queueOwnershipCommand', 'waitForResetCommand'];
function resetHarness({ phase = 'SUPPLY', supplyPhase, frames = supplyFrames(phase, supplyPhase), mode = 'AUTO_FARM' } = {}) {
  const log = [], commands = [];
  let locked = 0;
  const context = vm.createContext({ HttpError, Number, String, Object, ...guardGlobals(), SERVER_AGENT_OWNER: 'SERVER_AGENT',
    pushReadModel: Object.assign(serverReadModel(frames), { reset: () => ({ stat: { available: true }, skill: { available: true } }) }),
    commandIdPattern: vm.runInNewContext(source.match(/const commandIdPattern =\s*(\/.*\/i);/)[1]),
    withStatCommandLock: async (_id, work) => { locked++; return work(); },
    ...recorders(RESET_DEPS, log, {
      getOwnershipCommand: () => { throw new HttpError(404, 'command_not_found'); },
      readOwnershipCommand: () => { throw new HttpError(404, 'command_not_found'); }, // main (W2) reads commands through readOwnershipCommand
      readCharacterControllerStatus: { available: true, controller: 'SERVER_AGENT', agentMode: mode, revision: 8 },
      readCharacterResetCooldowns: { stat: { available: true }, skill: { available: true } },
      readAgentStateRow: () => ({ agentMode: commands.length ? 'PERSISTENT_IDLE' : mode, revision: 8 + commands.length }),
      queueOwnershipCommand: (_a, _id, request) => { commands.push(request.action); return { commandId: request.commandId ?? 'stop', status: 'QUEUED' }; },
      waitForResetCommand: (_a, _id, commandId) => ({ commandId, status: 'CONFIRMED' }),
    }),
  });
  vm.runInContext(`${fn('refuseWhileSupplying')}\n${fn('queueCharacterReset')}`, context);
  const run = (type = 'stat') => context.queueCharacterReset(account, type, '00000000-0000-4000-8000-0000000000aa');
  return { run, log, commands, locked: () => locked };
}

const refused = async run => {
  try { await run(); } catch (error) { return error; }
  return null;
};
const assertSupplyRefusal = (error, log, label) => {
  assert.ok(error, `${label}: refused`);
  assert.equal(error.statusCode, 409, label);
  assert.equal(error.admission, 'refused', `${label}: refused before any write, so the page closes the wait with the reason (W2)`);
  assert.deepEqual(body(error), { error: TEXT, code: 'SUPPLY_IN_PROGRESS' }, label);
  assert.deepEqual(log, [], `${label}: 0 SQL, 0 stop_farm, 0 commands, 0 waits`);
};
const SUPPLY_CASES = [['SUPPLY'], ['INVENTORY_MAINTENANCE'], ['RETURN_TO_FARM'], ['AUTO_FARM', 'SUPPLY'], ['AUTO_FARM', 'RETURN_TO_FARM'],
  ['IDLE', 'MAP_ROUTE']];

test('town (not hub) while supplying: 409 SUPPLY_IN_PROGRESS, 0 SQL, 0 stop_farm, 0 commands', async () => {
  for (const [phase, supplyPhase] of SUPPLY_CASES) {
    const h = townHarness({ phase, supplyPhase });
    assertSupplyRefusal(await refused(h.run), h.log, `route ${phase}/${supplyPhase}`);
  }
});

test('World Tree hub return while supplying is not refused (user 12:05: it may interrupt supply)', async () => {
  for (const [phase, supplyPhase] of SUPPLY_CASES) {
    const h = townHarness({ mapId: HUB, phase, supplyPhase });
    const result = await h.run();
    assert.equal(result?.status, 202, `${phase}/${supplyPhase}`);
    assert.deepEqual(h.log, ['admitCommandRow:travel.town'], 'hub goes to the one admission (Native decides the interruption)');
  }
});

test('regression: town outside supply, death supply and farm selection keep their existing paths', async () => {
  for (const [phase, supplyPhase] of [['AUTO_FARM'], ['IDLE'], ['AUTO_FARM', null], ['AUTO_FARM', 'DEATH_RETURN'], ['DEATH_TOWN_MAINTENANCE']]) {
    const h = townHarness({ phase, supplyPhase });
    assert.equal((await h.run())?.status, 202, `${phase}/${supplyPhase}`);
    assert.deepEqual(h.log, ['admitCommandRow:travel.town']);
  }
  // Farm selection (F102, P-ASYNC-5) and the shared queueManualRainbowIntent are untouched by this batch.
  assert.doesNotMatch(fn('queueManualRainbowIntent'), /refuseWhileSupplying/);
  const grind = source.slice(source.indexOf("    if (url.pathname === '/api/grind-target'"), routeStart);
  assert.ok(grind.length > 0);
  assert.doesNotMatch(grind, /refuseWhileSupplying/);
});

test('reset while supplying: 409 SUPPLY_IN_PROGRESS, 0 SQL, 0 stop_farm, lock not taken (stat and skill)', async () => {
  for (const type of ['stat', 'skill']) for (const [phase, supplyPhase] of SUPPLY_CASES) {
    const h = resetHarness({ phase, supplyPhase });
    assertSupplyRefusal(await refused(() => h.run(type)), h.log, `reset ${type} ${phase}/${supplyPhase}`);
    assert.deepEqual(h.commands, []);
    assert.equal(h.locked(), 0, 'withStatCommandLock is not entered');
  }
});

test('regression: reset outside supply keeps the existing path; input validation still answers first', async () => {
  const farming = resetHarness({ phase: 'AUTO_FARM' });
  await farming.run();
  assert.deepEqual(farming.commands, ['stop_farm', 'reset_character_stat']);
  const death = resetHarness({ phase: 'AUTO_FARM', supplyPhase: 'DEATH_RETURN', mode: 'PERSISTENT_IDLE' });
  await death.run('skill');
  assert.deepEqual(death.commands, ['reset_character_skill'], 'death supply is left to Native (design §2.4)');
  const invalid = resetHarness({ phase: 'SUPPLY' });
  assert.equal((await refused(() => invalid.run('both')))?.message, 'invalid_reset_type');
});

test('the server guard runs before any await, SQL or Stop in both entries', () => {
  const at = routeBlock.indexOf('refuseWhileSupplying(account, body.mapId)');
  assert.ok(at > 0 && at < routeBlock.indexOf('commandAdmission.admitCommandRow'), 'route: before the one admission');
  assert.equal(routeBlock.includes('readCharacterControllerStatus'), false, 'W-HUNT-a: the route reads no controller');
  const reset = fn('queueCharacterReset');
  const guardAt = reset.indexOf('refuseWhileSupplying(account)');
  assert.ok(guardAt > 0 && guardAt < reset.indexOf('withStatCommandLock') && guardAt < reset.indexOf('await'), 'reset: before the lock');
  const shared = fn('refuseWhileSupplying');
  assert.match(shared, /pushReadModel\.snapshot\(account\)/, 'push read model, 0 SQL');
  assert.doesNotMatch(shared, /await|sql|readCharacter|afkStatusLabel/);
  assert.match(shared, /new HttpError\(409, SUPPLY_TRAVEL_BLOCKED_TEXT, 0, 'SUPPLY_IN_PROGRESS', 'refused'\)/);
  assert.match(shared, /W-HUNT-a/, 'the transitional 409 names who removes it');
});

// ---- button layer: the real app.js town and reset code, same shared check ----
function element() {
  const classes = new Set(['hidden']);
  return { textContent: '', disabled: false, onclick: null, focus() {},
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) } };
}
function appHarness(state) {
  const elements = new Map(), calls = [], notices = [];
  const $ = selector => { if (!elements.has(selector)) elements.set(selector, element()); return elements.get(selector); };
  const context = vm.createContext({ $, Number, Boolean, String, AbortController, crypto: { randomUUID: () => 'u1' },
    SupplyTravelGuard: guard, lastState: state, document: { activeElement: null },
    farmMapAvailabilityData: { towns: [{ map: TOWN, name: '普隆德拉', buttonState: 'AVAILABLE' }, { map: HUB, name: '世界樹', buttonState: 'AVAILABLE' }] },
    worldMapTravelPresentation: { state: 'MAP_PORTAL_OPEN', beginSubmission: () => true, preflightAccepted() {}, preflightRejected() {},
      failed: () => false, authoritativeArrival() {} },
    worldMapTravelLifetime: new AbortController(), worldMapCooldownTimer: null, clearInterval() {},
    prepareWorldMapTravelFilm() {}, showWorldMapNotice: message => notices.push(message), farmTargetBlockedMessage: message => message,
    waitForWorldMapAuthority: async () => ({ player: { currentMap: TOWN }, towns: [] }), refresh: async () => {},
    api: async (url, init) => { calls.push([url, JSON.parse(init.body)]); return { command: { commandId: 'c', status: 'QUEUED' } }; },
    characterResetBusy: false, characterResetPending: null, characterResetDialogResolve: null, characterResetCharId: 2,
    characterResetPendingCommandId: null, characterResetReadSerial: 0, resetRemainingSeconds: () => 0, confirmCharacterReset: async () => true,
    renderCharacterResetState() {}, applyCharacterResetInfo() {}, StateDelta: { commands: { wait: () => new Promise(() => {}) } },
    // W2 command lifecycle around the reset press (main): the press is observed by the page-wide command scope; here it ends at once.
    itemCommandObservers: new Map(), appCommandScope: () => ({ isCurrent: () => true, signal: undefined }),
    waitAppCommandAcrossPages: async () => null, deliverAppCommand() {}, rejectAppCommand: () => false,
  });
  loadDashboardCore({files: ['command-tracking'], context: context}); // the real page-wide command scope helper (main W2)
  vm.runInContext(`${fn('supplyTravelRefused', app)}\n${fn('selectTownWorldMap', app)}\n${fn('submitCharacterReset', app)}`, context);
  return { context, calls, notices, $ };
}
async function pressTown(state, mapId, { changeTo } = {}) {
  const h = appHarness(state);
  h.context.selectTownWorldMap(mapId);
  const opened = !h.$('#worldMapConfirm').classList.contains('hidden');
  if (changeTo) h.context.lastState = changeTo;
  if (opened) await h.$('#worldMapConfirmSubmit').onclick();
  return { ...h, opened, sent: h.calls.some(([url]) => url === '/api/world-map-teleport') };
}
async function pressReset(state, type = 'stat', { changeTo } = {}) {
  const h = appHarness(state);
  let confirms = 0;
  h.context.confirmCharacterReset = async () => { confirms++; if (changeTo) h.context.lastState = changeTo; return true; };
  await h.context.submitCharacterReset(type);
  return { ...h, confirms, sent: h.calls.some(([url]) => url === '/api/character-reset'),
    notice: h.$(type === 'stat' ? '#statNotice' : '#skillNotice').textContent };
}

test('button layer: town (not hub) and reset while supplying send nothing and show the sentence', async () => {
  for (const [phase, supplyPhase] of SUPPLY_CASES) {
    const state = browserState(supplyFrames(phase, supplyPhase));
    const town = await pressTown(state, TOWN);
    assert.equal(town.sent, false, `town ${phase}/${supplyPhase}`);
    assert.equal(town.opened, false, 'the confirm dialog does not open');
    assert.deepEqual(town.notices, [TEXT]);
    {
      const type = 'stat';
      const reset = await pressReset(state, type);
      assert.equal(reset.sent, false, `reset ${type} ${phase}/${supplyPhase}`);
      assert.equal(reset.confirms, 0, 'the reset confirm dialog does not open');
      assert.equal(reset.notice, TEXT);
    }
    assert.equal((await pressTown(state, HUB)).sent, true, `hub ${phase}/${supplyPhase}`);
  }
  // Supply starts while the town confirm is open: the submit press is refused too.
  const late = await pressTown(browserState(supplyFrames('AUTO_FARM')), TOWN, { changeTo: browserState(supplyFrames('AUTO_FARM', 'SUPPLY')) });
  assert.equal(late.opened, true);
  assert.equal(late.sent, false);
  assert.deepEqual(late.notices, [TEXT]);
  // Supply starts while the reset confirm is open: the send is refused too.
  const lateReset = await pressReset(browserState(supplyFrames('AUTO_FARM')), 'stat', { changeTo: browserState(supplyFrames('RETURN_TO_FARM')) });
  assert.equal(lateReset.confirms, 1);
  assert.equal(lateReset.sent, false);
  assert.equal(lateReset.notice, TEXT);
  // Outside supply both buttons send exactly one request.
  const idle = browserState(supplyFrames('AUTO_FARM'));
  assert.deepEqual((await pressTown(idle, TOWN)).calls.map(([url, payload]) => [url, payload.mapId]), [['/api/world-map-teleport', TOWN]]);
  assert.equal((await pressReset(idle)).sent, true);
  const retired = await pressReset(idle, 'skill');
  assert.equal(retired.confirms, 0);
  assert.equal(retired.sent, false);
});

const PHASES = ['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM', 'AUTO_FARM', 'IDLE', 'SUPPLY_HOME_REQUIRED', 'DEATH_TOWN_MAINTENANCE', null];
const SUPPLY_PHASES = [undefined, null, 'IDLE', 'SUPPLY', 'RETURN_TO_FARM', 'MAP_ROUTE', 'DEATH_RETURN', 'STUCK_RECOVERY'];

test('same frames: button layer and server give the same answer for every phase x supplyPhase (town, hub, reset)', async () => {
  assert.equal(typeof guard?.isSupplyTownTravelBlocked, 'function', 'shared isSupplyTownTravelBlocked exists');
  for (const phase of PHASES) for (const supplyPhase of SUPPLY_PHASES) {
    const label = `${phase}/${supplyPhase}`;
    const frames = supplyFrames(phase, supplyPhase);
    const supplying = guard.isSupplyTravelBlocked(phase, supplyPhase);
    const state = browserState(frames);
    const serverTown = (await refused(townHarness({ frames }).run))?.publicCode === 'SUPPLY_IN_PROGRESS';
    const serverHub = (await refused(townHarness({ frames, mapId: HUB }).run))?.publicCode === 'SUPPLY_IN_PROGRESS';
    const serverReset = (await refused(resetHarness({ frames }).run))?.publicCode === 'SUPPLY_IN_PROGRESS';
    assert.equal(serverTown, supplying, `server town ${label}`);
    assert.equal(serverHub, false, `server hub ${label}`);
    assert.equal(serverReset, supplying, `server reset ${label}`);
    assert.equal(!(await pressTown(state, TOWN)).sent, serverTown, `button town ${label}`);
    assert.equal(!(await pressTown(state, HUB)).sent, serverHub, `button hub ${label}`);
    assert.equal(!(await pressReset(state)).sent, serverReset, `button reset ${label}`);
  }
});

test('the button check and the hub exception live only in the shared module', () => {
  assert.equal(guard?.SUPPLY_TRAVEL_HUB_MAP, HUB);
  assert.equal(guard.isSupplyTownTravelBlocked(HUB, 'SUPPLY'), false);
  assert.equal(guard.isSupplyTownTravelBlocked(TOWN, 'SUPPLY'), true);
  const button = fn('supplyTravelRefused', app);
  assert.match(button, /SupplyTravelGuard/);
  assert.match(button, /lastState\?\.derived/, 'pushed phase, never the title text');
  assert.doesNotMatch(button, /afkStatusLabel|補給中/);
  assert.equal(app.match(/補給中，完成後再操作/g), null, 'the sentence lives only in the shared module');
  const html = read('../ops/ro-stack/dashboard/index.html');
  const at = html.indexOf('src="/supply-travel-guard.js');
  assert.ok(at > 0 && at < html.indexOf('src="/app.js?v='), 'the shared check loads before app.js');
});

// ---- review rv-276 MINOR-2: 補給中 is Native's supply owner flag, not a phase string ----
// Native pushes `supplyOwns` (pa_journey::supply_flow_owns, journey-supply addendum v4 §3.7: flags only, 0 SQL) on
// the state frame. While a frame carries it, the server (town, reset), the wing check and the button layer follow it
// and ignore the phase; a full without it (Native before the field ships) falls back to the phase check, which is
// registered for removal.
const owner = (phase, owns, supplyPhase) => [{ phase, supplyOwns: owns }, ...(supplyPhase === undefined ? [] : [{ supply: { phase: supplyPhase } }])];
const OWNER_CASES = [
  ['flag true, phase AUTO_FARM (supply leg before the first hit)', owner('AUTO_FARM', true), true],
  ['flag true, phase SUPPLY_HOME_REQUIRED (internal journey blocked, title 待機中; Native refuses too)', owner('SUPPLY_HOME_REQUIRED', true), true],
  ['flag false, phase RETURN_TO_FARM (N-REPOS map-exit wait: an arrival, not supply)', owner('RETURN_TO_FARM', false), false],
  ['flag false, phase SUPPLY', owner('SUPPLY', false), false],
  ['flag false, a supply stage pushed', owner('AUTO_FARM', false, 'MAP_ROUTE'), false],
  ['flag false, DEATH_TOWN_MAINTENANCE', owner('DEATH_TOWN_MAINTENANCE', false), false],
  ['flag set by a later delta', [{ phase: 'AUTO_FARM', supplyOwns: false }, { supplyOwns: true }], true],
  ['flag kept by a delta without it', [{ phase: 'AUTO_FARM', supplyOwns: true }, { hp: [1, 2] }], true],
  ['flag cleared by a delta', [{ phase: 'SUPPLY', supplyOwns: true }, { supplyOwns: false }], false],
  ['a full without the flag drops the old one (phase fallback: AUTO_FARM)', [{ phase: 'AUTO_FARM', supplyOwns: true }, { full: { phase: 'AUTO_FARM' } }], false],
  ['a full without the flag drops the old one (phase fallback: SUPPLY)', [{ phase: 'AUTO_FARM', supplyOwns: false }, { full: { phase: 'SUPPLY' } }], true],
];

test('MINOR-2: with the owner flag, server town / reset and the button layer follow the flag, never the phase (same frames)', async () => {
  const wrong = [];
  for (const [label, frames, supplying] of OWNER_CASES) {
    const state = browserState(frames);
    const answers = {
      serverTown: (await refused(townHarness({ frames }).run))?.publicCode === 'SUPPLY_IN_PROGRESS',
      serverReset: (await refused(resetHarness({ frames }).run))?.publicCode === 'SUPPLY_IN_PROGRESS',
      buttonTown: !(await pressTown(state, TOWN)).sent,
      buttonReset: !(await pressReset(state)).sent,
    };
    for (const [layer, answer] of Object.entries(answers)) if (answer !== supplying) wrong.push(`${layer} ${label}: ${answer}`);
    if ((await refused(townHarness({ frames, mapId: HUB }).run))?.publicCode === 'SUPPLY_IN_PROGRESS') wrong.push(`server hub ${label}`);
    if (!(await pressTown(state, HUB)).sent) wrong.push(`button hub ${label}`);
  }
  assert.deepEqual(wrong, []);
});

test('MINOR-2: the shared function takes the flag first; without it the phase fallback is unchanged and registered for removal', () => {
  assert.equal(guard.isSupplyTravelBlocked('RETURN_TO_FARM', null, false), false);
  assert.equal(guard.isSupplyTravelBlocked('AUTO_FARM', null, true), true);
  assert.equal(guard.isSupplyTravelItemBlocked(601, 'SUPPLY', 'SUPPLY', false), false, 'the wing check follows the same flag');
  assert.equal(guard.isSupplyTravelItemBlocked(602, 'IDLE', null, true), true);
  assert.equal(guard.isSupplyTownTravelBlocked(HUB, 'AUTO_FARM', null, true), false, 'the hub is never refused');
  for (const phase of PHASES) for (const supplyPhase of SUPPLY_PHASES)
    for (const absent of [undefined, null]) assert.equal(guard.isSupplyTravelBlocked(phase, supplyPhase, absent), guard.isSupplyTravelBlocked(phase, supplyPhase));
  assert.deepEqual({ ...guard.SUPPLY_PHASE_FALLBACK }, { removeIn: 'P-ASYNC-4', field: 'supplyOwns', native: 'pa_journey::supply_flow_owns' });
});

test('MINOR-2: every caller hands the pushed flag to the shared check (server town / reset / wing, button town / reset / wing)', () => {
  assert.match(fn('refuseWhileSupplying'), /snapshot\?\.supplyFlowOwns/);
  assert.match(source, /isSupplyTravelItemBlocked\(item\.itemId, snapshot\?\.runtimePhase, snapshot\?\.supplyPhase, snapshot\?\.supplyFlowOwns\)/);
  // The button layer hands the whole pushed `derived` block to the shared module (app.js stays within its registered size); the shared
  // refusedByPush passes derived.supplyFlowOwns to the check for town travel and for reset alike.
  assert.match(fn('supplyTravelRefused', app), /refusedByPush\(lastState\?\.derived, townMapId\)/);
  const refused = read('../ops/ro-stack/dashboard/supply-travel-guard.js').match(/const refusedByPush = [^]*?\n  root\.SupplyTravelGuard/)?.[0] ?? '';
  assert.equal(refused.match(/derived\?\.supplyFlowOwns/g)?.length, 2, 'both branches (town, reset) hand the flag over');
  assert.doesNotMatch(app, /isSupplyTravelItemBlocked\([^)]*supplyPhase\)/, 'no wing call without the flag');
});
