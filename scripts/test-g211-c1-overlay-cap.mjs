// G8L-211 C-1: actual travel adapter + DOM doubles, no browser or runtime.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createWorldMapTeleportPresentation } from '../ops/ro-stack/dashboard/world-map-teleport-presentation.mjs';
import { runClassicAppInContext } from './lib/classic-app-fixture.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const app = playerPageSource();
const css = readFileSync(new URL('../ops/ro-stack/dashboard/styles.css', import.meta.url), 'utf8');
const delta = readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8');
const deltaCommands = readFileSync(new URL('../ops/ro-stack/dashboard/state-delta-commands.js', import.meta.url), 'utf8');
const section = (start, end) => {
  const from = app.indexOf(start), to = app.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `${start} .. ${end}`);
  return app.slice(from, to);
};
// B2 (D31): the travel wait follows the pushed command row through the real followResult / CommandTracking and the real app
// command scope (rAthena clif.cpp packet_db dispatch owns the result; roBrowser NetworkManager hookPacket reacts to the push).
const CHAR_ID = 7;
const scopeSource = 'const pendingItemCommands = new Map(), optimisticItemActions = new Map();\n'
  + section('const statCommandQueue = [];', '\nfunction trackStatIntent(') + '\n'
  + section('const farmTargetRouteBlockerMessages =', '\nfunction farmTargetBlockedMessage(') + '\n'
  + section('function teleportBlockedMessage(', '\nfunction renderWorldMapNodes(') + '\n';
const turn = () => new Promise(resolve => setImmediate(resolve));
async function fixture() {
  const nodes = new Map(), timers = new Map(), listeners = new Map();
  // every registered listener runs, in registration order (command-tracking.js before app.js, as index.html loads them)
  const events = { get: type => () => { for (const fn of listeners.get(type) ?? []) fn(); } };
  let now = 0, next = 0, endFilm, completed = 0, requests = 0, commandUpdates = 0;
  const node = () => ({ dataset: {}, attrs: {}, inert: false, disabled: false, textContent: '',
    classList: { values: new Set(), add(v) { this.values.add(v); }, remove(v) { this.values.delete(v); },
      contains(v) { return this.values.has(v); } },
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {}, focus() {}, pause() {},
    querySelector: key => $(key) });
  const $ = key => { if (!nodes.has(key)) nodes.set(key, node()); return nodes.get(key); };
  const media = { play() { $('#worldMapTravelCinematic').classList.remove('hidden');
    return new Promise(resolve => { endFilm = resolve; }); },
    stop() { $('#worldMapTravelCinematic').classList.add('hidden'); endFilm?.(); }, arrived() {}, end() { endFilm?.(); },
    showFallback() { $('#worldMapTravelCinematic').classList.remove('hidden'); }, dispose() {} };
  const noop = () => {};
  const context = { $, document: { body: node() }, createWorldMapTeleportPresentation, AbortController,
    worldMapTravelPresentation: null, worldMapTravelModulePromise: null, worldMapTravelFilmTarget: '',
    ensureHeimdallMedia: async () => media, heimdallMedia: media, setMusicContext: noop,
    primeWorldMapTravelFilm: noop, farmMapAvailabilityData: null,
    lastState: { character: { charId: CHAR_ID }, derived: { map: 'field' } },
    stateStreamSession: { isTaken: () => false, generation: () => 1 }, console,
    odinSightWanted: false, odinRblStage: null, musicMapContext: () => 'field', // the eye is closed here: nothing to load ahead of the film
    showWorldMapArrival() { completed++; }, refresh: noop, worldMapOpenGeneration: 0,
    RainbowWorldMap: { cancelPendingTap: noop }, closeWorldMapDetail: noop, worldMapZoom: null,
    reportWebPresence: noop, combatStreamAvailable: () => false, restartCombatDelivery: noop,
    restartStatePolling: noop, farmTargetBlockedMessage: v => v,
    fetch: async () => { requests++; return { ok: true, json: async () => ({}) }; },
    setTimeout(fn, ms) { const id = ++next; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); } };
  vm.createContext(context);
  context.globalThis = context;
  vm.runInContext(delta, context);
  vm.runInContext(deltaCommands, context);
  const bus = context.StateDelta.commands, wait = bus.wait.bind(bus);
  bus.wait = (id, options) => wait(id, { ...options, onUpdate(row) { commandUpdates++; options?.onUpdate?.(row); } });
  runClassicAppInContext(scopeSource + section('async function ensureWorldMapTravelPresentation()', '// The retained media controller')
    .replace("import('/world-map-teleport-presentation.mjs')", 'Promise.resolve({ createWorldMapTeleportPresentation: globalThis.createWorldMapTeleportPresentation })')
    + section('function showWorldMapTravelFilm(visible)', 'async function openWorldMap()')
    + section('function closeWorldMap()', 'function syncMapInfoToLive(')
    + section('const pushedStateWaiters = new Set();', 'function showWorldMapArrival(')
    + app.match(/addEventListener\('pagehide', \(\) => \{ clearWorldMapTravelBlockTimer\(\);[^\n]+/)[0], context, app);
  const presentation = await vm.runInContext('ensureWorldMapTravelPresentation()', context);
  presentation.open(); presentation.beginSubmission();
  context.document.body.classList.add('world-map-open');
  return { $, context, presentation, timers, events, media,
    requests: () => requests, completed: () => completed, commandUpdates: () => commandUpdates,
    accept: () => presentation.preflightAccepted({ mapId: 'g8l_hub', name: '世界樹' }),
    async advance(ms) { now += ms; for (const [id, timer] of timers) {
      if (timer.at <= now) { timers.delete(id); timer.fn(); }
    } await turn(); } };
}
function travel(f, id = 'supply') {
  f.context.commandId = id;
  return vm.runInContext(`waitForWorldMapAuthority(s => s.player.currentMap === 'g8l_hub' && s.player.phase === 'AUTO_FARM',
    300000, { commandId }).then(state => {
      worldMapTravelPresentation.authoritativeArrival(state.player.currentMap); return 'arrived';
    }, error => {
      if (error.name !== 'AbortError') worldMapTravelPresentation.failed(error);
      return error.name === 'AbortError' ? 'cancelled' : error.message;
    })`, f.context);
}
const command = (f, status, reasonCode = 'DENIED', commandId = 'supply') =>
  f.context.StateDelta.commands.deliver({ command: { commandId, charId: CHAR_ID, status, reasonCode } });
const waiters = f => vm.runInContext('pushedStateWaiters.size', f.context);
async function arrive(f) {
  f.context.lastState = { character: { charId: CHAR_ID }, derived: { map: 'g8l_hub', runtimePhase: 'AUTO_FARM' } };
  vm.runInContext('settlePushedStateWaiters()', f.context);
  await turn();
}
function assertWaiting(f) {
  assert.equal(f.$('.world-map-layout').inert, false);
  assert.equal(f.$('#closeWorldMap').disabled, false);
  assert.equal(f.$('#worldMapConfirmCancel').disabled, false);
  assert.equal(f.$('#worldMapOverlay').attrs['aria-modal'], 'false');
  assert.equal(f.$('#worldMapOverlay').attrs['aria-busy'], 'false');
  assert.equal(f.$('#worldMapOverlay').dataset.travelWaiting, 'true');
  assert.equal(f.$('#worldMapNotice').textContent, '等待伺服器確認抵達');
  assert.equal(f.context.document.body.classList.contains('world-map-open'), false);
  assert.equal(f.$('#worldMapTravelCinematic').classList.contains('hidden'), true);
  assert.equal(f.timers.size, 0);
}
test('C-1: 3 s cap releases stalled cinematic/inert; one UI timer and zero requests or resends', async () => {
  const f = await fixture(); f.accept();
  assert.equal(f.$('.world-map-layout').inert, true);
  assert.equal(f.timers.size, 1);
  await f.advance(2999); assert.equal(f.$('.world-map-layout').inert, true);
  await f.advance(1); assertWaiting(f);
  await f.advance(420000); assert.equal(f.requests(), 0); assert.equal(f.completed(), 0);
  assert.equal(f.presentation.isTransitionActive(), true);
  assert.equal(f.presentation.beginSubmission(), false);
});
const filmEnds = async f => { f.media.end(); await turn(); };
test('C-1: slow POST cannot restart film after cap; close preserves pending push completion', async () => {
  const f = await fixture(); await f.advance(3000); assertWaiting(f);
  f.accept(); await turn(); assertWaiting(f);
  vm.runInContext('closeWorldMap()', f.context);
  assert.equal(f.$('#worldMapOverlay').classList.contains('hidden'), true);
  assert.equal(f.presentation.isTransitionActive(), true);
  f.presentation.authoritativeArrival('wrong'); assert.equal(f.completed(), 0);
  f.presentation.authoritativeArrival('g8l_hub'); assert.equal(f.completed(), 1);
  assert.equal(f.timers.size, 0); assert.equal(f.requests(), 0);
});
test('C-1: matching confirmation clears cap before deadline and completes once', async () => {
  const f = await fixture(); f.accept();
  assert.equal(f.presentation.authoritativeArrival('wrong'), false); assert.equal(f.timers.size, 1);
  assert.equal(f.presentation.authoritativeArrival('g8l_hub'), true); await turn();
  assert.equal(f.completed(), 0, 'an arrival never cuts a film on screen (user rule 12/15)'); await filmEnds(f);
  assert.equal(f.timers.size, 0); await f.advance(3000); assert.equal(f.completed(), 1);
  assert.equal(f.$('#worldMapOverlay').dataset.travelWaiting, undefined);
});
test('C-1: early media completion, failure, rejection and pagehide clear the cap', async () => {
  const ended = await fixture(); ended.accept(); ended.media.stop(); await turn(); assertWaiting(ended);
  const failed = await fixture(); failed.accept(); failed.presentation.failed(Error('rejected'));
  assert.equal(failed.timers.size, 0);
  const rejected = await fixture(); rejected.presentation.preflightRejected(); assert.equal(rejected.timers.size, 0);
  const disposed = await fixture(); disposed.accept(); disposed.events.get('pagehide')();
  assert.equal(disposed.timers.size, 0);
});
test('C-1: arrival still resolves from push after seven minutes; cap makes no network calls', async () => {
  const f = await fixture(); f.accept();
  const arrival = vm.runInContext("waitForWorldMapAuthority(s => s.player.currentMap === 'g8l_hub')", f.context);
  await f.advance(420000); assertWaiting(f); assert.equal(f.requests(), 0);
  f.context.lastState = { character: { charId: CHAR_ID }, derived: { map: 'g8l_hub' } };
  vm.runInContext('settlePushedStateWaiters()', f.context);
  assert.equal((await arrival).player.currentMap, 'g8l_hub');
  assert.equal(f.requests(), 1, 'only the existing availability read after pushed arrival');
});
test('C-1: compact waiting panel removes full-page backdrop and hides map layout', () => {
  assert.match(css, /#worldMapOverlay\[data-travel-waiting='true'\]\s*\{[^}]*inset: auto 8px 8px auto;[^}]*width: min\(320px, calc\(100% - 16px\)\);[^}]*background: transparent;/);
  assert.match(css, /#worldMapOverlay\[data-travel-waiting='true'\] \.world-map-layout\s*\{\s*display: none;/);
});
for (const status of ['REJECTED', 'FAILED']) {
  for (const elapsed of [3000, 300001]) test(`C-1: actual command bus ${status} at ${elapsed} ms releases travel`, async () => {
    const f = await fixture(); f.accept(); let result = 'pending';
    const pending = travel(f).then(value => { result = value; });
    await f.advance(elapsed); vm.runInContext('closeWorldMap()', f.context);
    command(f, status); await turn();
    assert.equal(result, 'DENIED'); await pending;
    assert.equal(f.presentation.isTransitionActive(), false); assert.equal(waiters(f), 0);
    const updates = f.commandUpdates(); command(f, status); await arrive(f);
    assert.equal(f.commandUpdates(), updates, 'terminal failure removed command listener');
    assert.equal(f.completed(), 0); assert.equal(f.requests(), 0); assert.equal(f.timers.size, 0);
    assert.equal(f.presentation.open(), true);
  });
}
test('C-1: actual command bus stays pending through retry-required and close; late matching arrival cleans both observers', async () => {
  const f = await fixture(); f.accept(); const pending = travel(f);
  command(f, 'FAILED', 'SUPPLY_RESTART_RETRY_REQUIRED'); await turn();
  await f.advance(420000); vm.runInContext('closeWorldMap()', f.context);
  assert.equal(waiters(f), 1); assert.equal(f.presentation.isTransitionActive(), true);
  f.context.lastState = { character: { charId: CHAR_ID }, derived: { map: 'wrong', runtimePhase: 'AUTO_FARM' } };
  vm.runInContext('settlePushedStateWaiters()', f.context); assert.equal(waiters(f), 1);
  await arrive(f); assert.equal(await pending, 'arrived');
  assert.equal(waiters(f), 0); assert.equal(f.completed(), 1); assert.equal(f.timers.size, 0);
  const updates = f.commandUpdates(); command(f, 'REJECTED'); await turn();
  assert.equal(f.commandUpdates(), updates); assert.equal(f.requests(), 1);
});
// B2 (D31): state-delta.js K1 "the first terminal wins; terminal against a different terminal is a conflict". A retry-required
// terminal keeps the travel waiting for the pushed arrival; a later different terminal for the same id is a recorded conflict, not a result.
test('C-1: retry-required keeps waiting; a later different terminal for the same id is a K1 conflict, arrival still ends it', async () => {
  const f = await fixture(); f.accept(); let result = 'pending';
  const pending = travel(f).then(value => { result = value; });
  command(f, 'REJECTED', 'SUPPLY_RESTART_RETRY_REQUIRED'); await turn();
  const conflicts = f.context.StateDelta.commands.stats().conflicts;
  command(f, 'FAILED'); await turn();
  assert.equal(f.context.StateDelta.commands.stats().conflicts, conflicts + 1);
  assert.equal(result, 'pending'); assert.equal(waiters(f), 1);
  assert.equal(f.presentation.isTransitionActive(), true);
  await arrive(f); await pending; assert.equal(f.completed(), 0, 'the film plays out first'); await filmEnds(f);
  assert.equal(result, 'arrived'); assert.equal(waiters(f), 0); assert.equal(f.completed(), 1);
});
test('C-1: pagehide cancels pending observers without stale commands affecting a new presentation', async () => {
  const f = await fixture(); f.accept(); let result = 'pending';
  const old = travel(f).then(value => { result = value; });
  f.events.get('pagehide')(); await turn();
  assert.equal(result, 'cancelled'); await old;
  assert.equal(waiters(f), 0); assert.equal(f.timers.size, 0);
  f.presentation.open(); f.presentation.beginSubmission(); f.accept();
  const next = travel(f, 'next'); const updates = f.commandUpdates();
  command(f, 'FAILED'); await turn();
  assert.equal(f.commandUpdates(), updates); assert.equal(f.presentation.isTransitionActive(), true);
  await arrive(f); assert.equal(await next, 'arrived'); assert.equal(f.completed(), 0, 'the film plays out first');
  await filmEnds(f); assert.equal(f.completed(), 1);
});
test('C-1: command wait preserves finite defaults and supports cancellation of indefinite observers', async () => {
  const f = await fixture(); await f.advance(3000);
  const bus = f.context.StateDelta.commands;
  let result = 'pending'; const finite = bus.wait('finite').then(value => { result = value; });
  await f.advance(59999); assert.equal(result, 'pending');
  await f.advance(1); await finite; assert.equal(result, null);
  const controller = new AbortController(); let updates = 0;
  const pending = bus.wait('indefinite', { timeoutMs: null, signal: controller.signal, onUpdate: () => updates++ });
  assert.equal(f.timers.size, 0); await f.advance(420000);
  controller.abort(); assert.equal(await pending, null);
  command(f, 'FAILED', 'DENIED', 'indefinite'); assert.equal(updates, 0);
  const already = new AbortController(); already.abort();
  assert.equal(await bus.wait('already', { signal: already.signal }), null); assert.equal(f.timers.size, 0);
});
test('C-1: arrival before command deadline removes its listener; cached rejection still counts', async () => {
  const f = await fixture(); f.accept(); const pending = travel(f);
  await f.advance(3000); await arrive(f); assert.equal(await pending, 'arrived');
  const updates = f.commandUpdates(); command(f, 'FAILED'); await turn();
  assert.equal(f.commandUpdates(), updates); assert.equal(waiters(f), 0); assert.equal(f.timers.size, 0);
  const cached = await fixture(); cached.accept(); command(cached, 'REJECTED');
  assert.equal(await travel(cached), 'DENIED'); assert.equal(waiters(cached), 0);
});
// r2 M1: observe the real race promise without changing its settlement. A browser pagehide queued at that
// boundary runs before the async handler resumes; earlier abort-only cases cannot reach the post-race guard.
for (const kind of ['farm', 'town']) test(`C-1: ${kind} post-race pagehide cannot overwrite the next travel status`, async () => {
  const f = await fixture(); f.presentation.dispose(); f.presentation.open();
  let races = 0, posts = 0;
  Object.assign(f.context, { submit: f.$('#worldMapConfirmSubmit'), apply: f.$('#apply'),
    confirm: f.$('#worldMapConfirm'), mapId: 'g8l_hub', map: { name: '世界樹' }, town: { name: '世界樹' }, view: false, scene: null,
    crypto: { randomUUID: () => 'once' },
    api: async () => { posts++; return {command: {commandId: 'supply', charId: CHAR_ID, status: 'QUEUED'}}; },
    raceResolved: () => {
      races++;
      f.events.get('pagehide')();
      f.presentation.open(); f.presentation.beginSubmission(); f.accept();
      f.context.submit.disabled = true; f.context.apply.disabled = true;
      f.context.confirm.classList.remove('hidden');
      f.$('#worldMapStatus').textContent = 'next travel status';
    } });
  vm.runInContext(`const platformRace = Promise.race;
    Promise.race = function(values) {
      const raced = platformRace.call(this, values);
      raced.then(raceResolved, () => {});
      return raced;
    };`, f.context);
  const source = kind === 'farm' ? section('async function selectWorldMap(', 'async function ensureWorldMapTravelPresentation()')
    : section('function selectTownWorldMap(', 'function syncDiscordUi(');
  const start = source.indexOf('submit.onclick = async () => {');
  const end = source.indexOf(kind === 'farm' ? '\n    submit.focus();' : '\n  submit.focus();', start);
  assert.ok(start >= 0 && end > start);
  if (kind === 'town') vm.runInContext(section('function supplyTravelRefused(', 'function syncDiscordUi('), f.context);
  vm.runInContext(source.slice(start, end), f.context);
  await f.context.submit.onclick(); await turn();
  assert.equal(races, 1, 'the real POST/arrival race resolved before pagehide');
  assert.equal(posts, 1);
  assert.equal(f.$('#worldMapStatus').textContent, 'next travel status', `${kind}: stale post-race continuation`);
  assert.equal(f.context.confirm.classList.contains('hidden'), false, `${kind}: stale continuation cannot hide the next confirmation`);
  assert.equal(f.context.submit.disabled, true); assert.equal(f.context.apply.disabled, true);
  assert.equal(f.presentation.isTransitionActive(), true); assert.equal(f.completed(), 0);
  assert.equal(waiters(f), 0);
  f.events.get('pagehide')();
});
// B2 (D31): the post-arrival refresh() stage is retired (push, no reread): the handlers never call refresh, asserted below.
for (const kind of ['farm', 'town']) for (const stage of ['post', 'authority', 'availability']) {
  test(`C-1: actual ${kind} handler survives pagehide during ${stage} without changing new travel`, async () => {
    const f = await fixture(); f.presentation.dispose(); f.presentation.open();
    let release, posts = 0, refreshes = 0;
    f.context.refresh = () => { refreshes++; };
    const gate = new Promise(resolve => { release = resolve; });
    const result = { reason: 'WORLD_MAP_SUPPLY_QUEUED', command: { commandId: 'supply' } };
    Object.assign(f.context, { submit: f.$('#worldMapConfirmSubmit'), apply: f.$('#apply'),
      confirm: f.$('#worldMapConfirm'), mapId: 'g8l_hub', map: { name: '世界樹' }, town: { name: '世界樹' }, view: false, scene: null,
      crypto: { randomUUID: () => 'once' },
      api: () => { posts++; return stage === 'post' ? gate : Promise.resolve(result); } });
    if (stage === 'availability') f.context.fetch = () => gate;
    const source = kind === 'farm' ? section('async function selectWorldMap(', 'async function ensureWorldMapTravelPresentation()')
      : section('function selectTownWorldMap(', 'function syncDiscordUi(');
    const start = source.indexOf('submit.onclick = async () => {');
    const end = source.indexOf(kind === 'farm' ? '\n    submit.focus();' : '\n  submit.focus();', start);
    assert.ok(start >= 0 && end > start);
    // P-ASYNC-1: the town submit first asks the shared 補給中 check (real helper; this fixture has no supply).
    if (kind === 'town') vm.runInContext(section('function supplyTravelRefused(', 'function syncDiscordUi('), f.context);
    vm.runInContext(source.slice(start, end), f.context);
    const old = f.context.submit.onclick(); await turn();
    if (stage === 'availability') await arrive(f);
    f.events.get('pagehide')();
    f.presentation.open(); f.presentation.beginSubmission(); f.accept();
    f.context.submit.disabled = true; f.context.apply.disabled = true;
    f.$('#worldMapNotice').textContent = 'new travel';
    f.$('#worldMapStatus').textContent = 'new travel status';
    release(stage === 'post' ? result : { ok: true, json: async () => ({}) });
    await old; await turn();
    assert.equal(f.presentation.isTransitionActive(), true); assert.equal(f.completed(), 0);
    assert.equal(f.$('#worldMapNotice').textContent, 'new travel');
    assert.equal(f.$('#worldMapStatus').textContent, 'new travel status');
    assert.equal(f.context.submit.disabled, true); assert.equal(f.context.apply.disabled, true);
    assert.equal(waiters(f), 0); assert.equal(posts, 1); assert.equal(refreshes, 0, 'no state reread');
    f.events.get('pagehide')();
  });
}
