#!/usr/bin/env node
// G8L-197: every Native World Tree service kind has a button -> service entry -> panel, and the
// travel presentation is correct at the hub (no film/overlay) and away (overlay first, UI after
// confirmation, bounded failure). Also covers 轉蛋 and 「回世界樹」 (Web only; no Production, no DB).
//   node scripts/test-world-tree-entry-points.mjs --native-root <ghost-island-rathena checkout>
import { expandNativeSource } from './lib/pa-source.mjs';
import { nativeFunctionSource } from './lib/pa-source.mjs';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVICE_KINDS, SERVICE_HUB_MAP } from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import { WORLD_TREE_ENTRY_KINDS } from '../ops/ro-stack/dashboard/world-tree/registry.generated.mjs';
import { ServiceEntrySession } from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import { serviceEntryMessage } from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import { createHubReturn, HUB_RETURN_MESSAGES, HUB_MAP } from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import { createLiveStatusView } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { dashboardModuleUrl, dashboardModuleScriptUrl } from './lib/dashboard-asset-version-test.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const argIndex = process.argv.indexOf('--native-root');
if (argIndex > 0 && !process.argv[argIndex + 1]?.trim()) {
  console.error('NATIVE_ROOT_REQUIRED: --native-root requires a non-empty path');
  process.exit(1);
}
const nativeRoot = (argIndex > 0 ? process.argv[argIndex + 1] : null) ?? process.env.GHOST_ISLAND_NATIVE_ROOT;
// Native sources live in a separate repo. The scheduled gate has no checkout, so the kind comparison is
// reported and skipped; every Web entry, presentation and return check still runs.
const nativeSkipReason = nativeRoot ? null : 'NATIVE_ROOT_NOT_PROVIDED (pass --native-root or GHOST_ISLAND_NATIVE_ROOT)';
const dash = join(root, 'ops/ro-stack/dashboard');
const read = (...parts) => readFileSync(join(...parts), 'utf8');
let checks = 0; const ok = (name) => { checks++; console.log(`PASS ${name}`); };

// 1. Native accepted kinds == Web SERVICE_KINDS. Skipped, and said so, when no Native checkout is given.
let nativeKinds = null;
if (nativeSkipReason) console.log(`SKIP native checks: ${nativeSkipReason}`);
else {
  const pa = nativeFunctionSource(expandNativeSource(read(nativeRoot, 'src/map/persistent_agent.cpp'), nativeRoot, undefined, null, true),
    'bool service_entry_kind_valid(const std::string& kind) {');
  const validStart = pa.indexOf('bool service_entry_kind_valid(const std::string& kind) {');
  assert.ok(validStart >= 0, 'NATIVE_KIND_VALIDATOR_NOT_FOUND');
  const validator = pa.slice(validStart, pa.indexOf('\n}', validStart));
  nativeKinds = [...validator.matchAll(/kind == "([A-Z_]+)"/g)].map((m) => m[1]);
  assert.ok(nativeKinds.length >= 5, 'NATIVE_KIND_EXTRACTION_INCOMPLETE');
  const generated = read(nativeRoot, 'src/map/persistent_agent_service_hub_registry.generated.hpp');
  const generatedCount = Number(generated.match(/std::array<Endpoint, (\d+)> endpoints/)?.[1]);
  assert.ok(Number.isInteger(generatedCount), 'NATIVE_GENERATED_REGISTRY_UNREADABLE');
  assert.equal(WORLD_TREE_ENTRY_KINDS.length <= generatedCount, true, 'WEB_GENERATED_KIND_WITHOUT_NATIVE_ENDPOINT');
  const byName = (a, b) => a.localeCompare(b);
  assert.deepEqual([...SERVICE_KINDS].sort(byName), [...nativeKinds, ...WORLD_TREE_ENTRY_KINDS].sort(byName));
  ok(`native kinds match web (${nativeKinds.join(',')}; generated=${generatedCount})`);
}

// 2. Each kind: one World Tree button, a panel, a title and a registration loaded by index.html.
const html = read(dash, 'index.html');
const portal = html.slice(html.indexOf('<div class="world-tree-portal"'), html.indexOf('<!-- world-tree:tabs:end -->'));
const loaded = new Set();
const queue = [...html.matchAll(/<script type="module" src="\/([\w./-]+\.mjs)(?:\?[^"]*)?"><\/script>/g)].map((m) => m[1]);
while (queue.length) {
  const file = queue.shift();
  if (loaded.has(file)) continue;
  loaded.add(file);
  const source = read(dash, file);
  for (const m of source.matchAll(/(?:import|from)\s*\(?\s*['"]\.\/([\w./-]+\.mjs)(?:\?[^'"]*)?['"]/g)) queue.push(m[1]);
}
const registrations = new Map();
for (const file of readdirSync(dash).filter((f) => f.endsWith('.mjs')))
  for (const m of read(dash, file).matchAll(/registerServiceEntry\('([A-Z_]+)'/g)) registrations.set(m[1], file);
const view = read(dash, 'service-entry.mjs');
const homeCards = JSON.parse(read(root, 'ops/ro-stack/world-tree-services/home.json'));
for (const kind of SERVICE_KINDS) {
  const tab = kind.toLowerCase();
  const buttons = portal.match(new RegExp(`<button[^>]*class="world-tree-service"[^>]*data-tab="${tab}"[^>]*>`, 'g')) ?? [];
  // home.json 裡還沒開放的卡片不能有按鈕，其他的照樣要有。
  const closed = homeCards.some(card => card.id === tab && card.open === false);
  assert.equal(buttons.length, closed ? 0 : 1, `${closed ? 'WORLD_TREE_BUTTON_NOT_OPEN_YET' : 'WORLD_TREE_BUTTON_MISSING'} ${kind}`);
  assert.ok(new RegExp(`<section id="${tab}"`).test(html), `SERVICE_PANEL_MISSING ${kind}`);
  assert.ok(registrations.has(kind), `SERVICE_REGISTRATION_MISSING ${kind}`);
  assert.ok(loaded.has(registrations.get(kind)), `SERVICE_REGISTRATION_NOT_LOADED ${kind} ${registrations.get(kind)}`);
  assert.ok(WORLD_TREE_ENTRY_KINDS.includes(kind) || new RegExp(`\\b${kind}:'`).test(view), `SERVICE_TITLE_MISSING ${kind}`);
}
ok(`every kind has button, panel, title and loaded registration (${SERVICE_KINDS.length})`);

// 3. 轉蛋 (no Native NPC) and 「回世界樹」 share one travel module instance; the stop button text is unchanged.
const gachaButtons = portal.match(/<button[^>]*data-world-tree-service="gacha"[^>]*>/g) ?? [];
assert.equal(gachaButtons.length, 1); assert.ok(!/data-tab=/.test(gachaButtons[0]));
assert.ok(!SERVICE_KINDS.includes('GACHA') && !nativeKinds?.includes('GACHA'));
const returnScript = html.match(/<script type="module" src="\/world-tree-return\.mjs(\?v=[^"]+)"><\/script>/);
assert.ok(returnScript, 'RETURN_SCRIPT_MISSING');
const gacha = read(dash, 'gacha-shell.mjs');
assert.equal(dashboardModuleUrl(gacha.match(/from '([^']*world-tree-return\.mjs[^']*)'/)[1], html, '/gacha-shell.mjs'),
  dashboardModuleScriptUrl(html, 'world-tree-return.mjs'), 'GACHA_RETURN_MODULE_VERSION_MISMATCH');
assert.match(gacha, /showPanel\(panel => mountGacha\(panel, \{ query: takeLink\('gacha'\) \?\? 'machine=' \+ gachaDuty\.take\(\)\.machine, onClose: toWorldTree, arrival \}\)\)/);
assert.ok(!/location\.assign|location\.href/.test(gacha), 'GACHA_OPENS_INSIDE_THE_GAME_PAGE');
assert.ok(/if \(entry\?\.onHub\) \{ await openGacha\(\); return; \}/.test(gacha));
// G8L-211 PK-W1: the pushed arrival is the answer; the entry is read once, before the travel, never again after it.
assert.ok(/worldTreeReturn\.run\(currentCharId\(\), \{ page: fetchAhead\(\)\.catch\(\(\) => \{\}\) \}\);\s*if \(\['ARRIVED', 'ALREADY_ON_HUB'\]\.includes\(travel\.status\)\) \{ await openGacha\(travel\.commandId\); return; \}/.test(gacha),
  'GACHA_OPENS_ON_THE_PUSHED_ARRIVAL');
assert.equal((gacha.match(/await readEntry\(\)/g) ?? []).length, 1, 'GACHA_NO_READ_AFTER_ARRIVAL');
const hunt = html.slice(html.indexOf('<section id="hunt"'), html.indexOf('<section class="window combat-window"'));
assert.match(hunt, /<button id="openMapInfo" type="button" class="hunt-action" data-tab="mapInfo">地圖情報<\/button>/);
assert.ok(!/回世界樹/.test(hunt), 'the hunt toolbar no longer carries 回世界樹');
assert.match(portal, /<button type="button" id="hubReturnService" class="world-tree-service" data-world-tree-service="hub">[\s\S]*?<b>回世界樹<\/b>/);
assert.match(hunt, /<button id="stop" type="button" class="hunt-action">角色自主<\/button/);
assert.match(read(dash, 'world-tree-return.mjs'), /querySelector\('#hubReturnService'\)/);
ok('gacha and return button wiring');

// 4. ServiceEntrySession presentation: at hub no film; away film first, UI after confirmation; failures bounded.
const CHAR = 150001;
// G8L-211: the entry result arrives on the pushed command bus. A POST that returns {} is not a result;
// the session joins the bus (command-wait.mjs) and only the delivered row decides.
const busCtx = {setTimeout, clearTimeout, AbortController};
busCtx.globalThis = busCtx;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: busCtx});
function harness({ origin, travelMode, entryMode, reject = null, neverConfirm = false }) {
  const events = []; let posted = false; let rev = 5; let posts = 0;
  const controller = () => ({ charId: CHAR, available: true, controller: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
    agentEnabled: true, revision: rev, liveStatus: { fresh: true, resident: true, revision: rev, map: posted && !reject && !neverConfirm ? SERVICE_HUB_MAP : origin } });
  let commandId = null;
  const timers = new Map(); let nextTimer = 1;
  const bus = busCtx.StateDelta.createCommandBus({setTimer: (fn, ms) => { timers.set(nextTimer, {fn, ms}); return nextTimer++; }, clearTimer: t => timers.delete(t)});
  globalThis.StateDelta = {commands: bus};
  bus.observe(CHAR, 'full', {map: origin, mode: 'PERSISTENT_IDLE', rev, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true});
  const request = async (path, options = {}) => {
    if (path.endsWith('/ownership')) return { ownership: { charId: CHAR, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: rev, agentMode: 'AUTO_FARM' } };
    if (path.endsWith('/controller')) return controller();
    if (path.endsWith('/ownership/commands') && options.method === 'POST') {
      events.push('POST'); posts += 1; commandId = JSON.parse(options.body).commandId; posted = true;
      if (reject) bus.deliver({command: {commandId, charId: CHAR, action: 'service_enter', status: 'REJECTED', reasonCode: reject}});
      else if (!neverConfirm) {
        rev = 6;
        bus.observe(CHAR, 'delta', {map: SERVICE_HUB_MAP, mode: 'SERVICE_INTERACTION', rev});
        bus.deliver({command: {commandId, charId: CHAR, action: 'service_enter', status: 'CONFIRMED', resultingRevision: rev,
          receipt: {operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId, serviceKind: 'MERCHANT', npcName: 'G8L_HubMerchant',
            targetMap: SERVICE_HUB_MAP, x: 19, y: 16, travelMode, ready: true, resultingRevision: rev, entryMode, originMap: origin}}});
      }
      return {command: {commandId, charId: CHAR, action: 'service_enter', status: 'QUEUED'}};
    }
    if (path.includes('/ownership/commands/')) {
      if (reject) return { command: { commandId, charId: CHAR, action: 'service_enter', status: 'REJECTED', reasonCode: reject } };
      if (neverConfirm) return { command: { commandId, charId: CHAR, action: 'service_enter', status: 'ACCEPTED' } };
      return { command: { commandId, charId: CHAR, action: 'service_enter', status: 'CONFIRMED', resultingRevision: 6,
        receipt: { operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId, serviceKind: 'MERCHANT', npcName: 'G8L_HubMerchant',
          targetMap: SERVICE_HUB_MAP, x: 19, y: 16, travelMode, ready: true, resultingRevision: 6, entryMode, originMap: origin } } };
    }
    if (path === '/api/merchant') return { consistent: true, available: true, charId: CHAR, revision: rev, map: SERVICE_HUB_MAP,
      shops: [{ npcName: 'G8L_HubMerchant', targetMap: SERVICE_HUB_MAP }] };
    throw Error(`UNEXPECTED ${path}`);
  };
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const session = new ServiceEntrySession({ request, storage,
    update: (state, detail) => events.push(state === 'ERROR' ? `ERROR:${detail}` : state) });
  const play = async () => { events.push('FILM_START'); await Promise.resolve(); events.push('FILM_END'); return 'ended'; };
  // The controller hint is passed directly to the session; the Web view no longer supplies one.
  const enter = () => session.enter('MERCHANT', CHAR, play, { controllerHint: controller() });
  // The bus deadline uses this harness's timers. Firing every one past 90 s is the push deadline arriving.
  const pastDeadline = () => { for (const {fn, ms} of [...timers.values()]) if (ms !== null && ms <= 90000) fn(); };
  return { session, events, play, enter, posts: () => posts, pastDeadline, storage };
}
{ // At hub: HUB_DIRECT / SAME_MAP opens directly without film or TRANSITION overlay.
  const h = harness({ origin: SERVICE_HUB_MAP, travelMode: 'HUB_DIRECT', entryMode: 'SAME_MAP' });
  assert.equal(await h.enter(), true);
  assert.ok(!h.events.includes('FILM_START') && !h.events.includes('TRANSITION'), h.events.join(','));
  assert.equal(h.events[0], 'LOCAL_PENDING'); assert.equal(h.events.at(-1), 'READY');
  ok('at hub: no teleport film, UI opens directly');
}
{ // Away: film (overlay) starts before the command, UI READY only after film end and confirmation.
  const h = harness({ origin: 'prt_fild08', travelMode: 'TELEPORT', entryMode: 'CROSS_MAP' });
  assert.equal(await h.enter(), true);
  const e = h.events;
  assert.equal(e[0], 'TRANSITION');
  // TRANSITION (overlay surface) precedes the command; the film is queued in the same turn (one microtask later).
  assert.ok(e.indexOf('TRANSITION') < e.indexOf('POST') && e.indexOf('FILM_START') <= e.indexOf('POST') + 1, e.join(','));
  assert.ok(e.indexOf('FILM_END') < e.indexOf('READY') && e.at(-1) === 'READY', e.join(','));
  assert.equal(e.filter((x) => x === 'FILM_START').length, 1);
  ok('away: overlay first, function UI opens after overlay and Native confirmation');
}
{ // Away + duel/PK/combat rejection: overlay finishes, Chinese reason surfaces, no UI.
  const h = harness({ origin: 'prt_fild08', reject: 'SERVICE_ENTRY_COMBAT_RESTRICTED' });
  assert.equal(await h.enter(), false);
  assert.ok(!h.events.includes('READY'));
  assert.equal(h.events.at(-1), 'ERROR:SERVICE_ENTRY_COMBAT_RESTRICTED');
  assert.ok(h.events.indexOf('FILM_END') < h.events.length - 1);
  assert.match(serviceEntryMessage('SERVICE_ENTRY_COMBAT_RESTRICTED'), /決鬥/);
  ok('away rejection: overlay closes with Chinese reason');
}
{ // No pushed row: the 90 s deadline is not a failure while a channel exists (W2 fix5). It shows CHECKING and keeps the same command.
  const h = harness({ origin: 'prt_fild08', neverConfirm: true });
  let settled = false; const entering = h.enter().then((value) => { settled = true; return value; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'a queued entry keeps waiting for the pushed row');
  assert.ok(h.events.includes('FILM_END'), h.events.join(','));
  assert.ok(!h.events.includes('READY') && !h.events.some((event) => event.startsWith('ERROR')));
  h.pastDeadline();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'the deadline keeps listening; it does not end the entry');
  assert.equal(h.events.at(-1), 'CHECKING');
  assert.ok(!h.events.includes('READY') && !h.events.some((event) => event.startsWith('ERROR')));
  assert.equal(h.posts(), 1, 'the deadline never resends the entry');
  assert.equal(JSON.parse(h.storage.getItem(`service-entry-pending-${CHAR}`)).commandId.length > 0, true, 'the same command stays pending');
  h.session.detach();
  assert.equal(await entering, false);
  ok('away without confirmation: deadline shows CHECKING and keeps the one command');
}

// 5. 「回世界樹」 travel: at hub nothing is sent; away overlay -> one teleport -> pushed hub+IDLE -> message.
// Arrival is the pushed live fields (world-tree-return.mjs settle), not a polled controller. The harness clock stands in
// for the 75 s deadline so "no arrival" stays a wait instead of hanging the test.
function hub({ origin = [HUB_MAP, 'PERSISTENT_IDLE'], reject = null, postError = null, arrive = null }) {
  const log = []; const timers = new Map(); let nextTimer = 1;
  const bus = busCtx.StateDelta.createCommandBus({setTimer: (fn, ms) => { timers.set(nextTimer, {fn, ms}); return nextTimer++; }, clearTimer: t => timers.delete(t)});
  globalThis.StateDelta = {commands: bus};
  const [originMap, originMode] = origin;
  bus.observe(CHAR, 'full', {map: originMap, mode: originMode, rev: 4, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true});
  const request = async (path, options = {}) => {
    if (path.endsWith('/controller'))
      return { charId: CHAR, agentMode: originMode, liveStatus: { fresh: true, map: originMap } };
    if (path === '/api/world-map-teleport') {
      log.push(`POST:${JSON.parse(options.body).mapId}`);
      if (postError) throw Object.assign(Error(postError), {status: 409, payload: {admission: 'refused'}});
      const commandId = JSON.parse(options.body).commandId;
      if (reject) bus.deliver({command: {commandId, charId: CHAR, action: 'world_map_teleport', status: 'REJECTED', reasonCode: reject}});
      else if (arrive) { bus.observe(CHAR, 'full', {map: arrive[0], mode: arrive[1], rev: 5}); }
      return { reason: 'WORLD_MAP_TELEPORT_QUEUED', command: { commandId, charId: CHAR, status: 'QUEUED' } };
    }
    throw Error(`UNEXPECTED ${path}`);
  };
  const flow = createHubReturn({ request, newId: () => 'c1',
    overlay: { show: (t) => log.push(`SHOW:${t}`), hide: () => log.push('HIDE') }, notify: (t) => log.push(`NOTE:${t}`) });
  const pastDeadline = () => { for (const {fn, ms} of [...timers.values()]) if (ms !== null && ms <= 75000) fn(); };
  return { flow, log, bus, pastDeadline };
}
{
  const h = hub({});
  assert.deepEqual(await h.flow.run(CHAR), { status: 'ALREADY_ON_HUB' });
  assert.deepEqual(h.log, [`NOTE:${HUB_RETURN_MESSAGES.ALREADY_ON_HUB}`]);
  ok('return at hub: no command, no overlay');
}
{
  const h = hub({ origin: ['prt_fild08', 'AUTO_FARM'], arrive: [HUB_MAP, 'PERSISTENT_IDLE'] });
  assert.deepEqual(await h.flow.run(CHAR), { status: 'ARRIVED' });
  assert.deepEqual(h.log, [`SHOW:${HUB_RETURN_MESSAGES.TRAVELING}`, `POST:${HUB_MAP}`, `NOTE:已回到世界樹`, 'HIDE']);
  ok('return away: overlay, one teleport, pushed hub+IDLE, 已回到世界樹');
}
{
  const h = hub({ origin: ['prt_fild08', 'AUTO_FARM'], reject: 'SUPPLY_IN_PROGRESS' });
  const result = await h.flow.run(CHAR);
  assert.equal(result.status, 'FAILED'); assert.equal(h.log.at(-1), 'HIDE');
  assert.ok(h.log.includes(`NOTE:${HUB_RETURN_MESSAGES.SUPPLY_IN_PROGRESS}`));
  const p = hub({ origin: ['prt_fild08', 'AUTO_FARM'], postError: 'farm_relocation_in_progress' });
  assert.equal((await p.flow.run(CHAR)).reason, 'farm_relocation_in_progress');
  assert.ok(p.log.includes(`NOTE:${HUB_RETURN_MESSAGES.farm_relocation_in_progress}`) && p.log.at(-1) === 'HIDE');
  ok('return rejection: overlay closes with Chinese reason');
}
{ // No arrival: the 75 s deadline keeps the overlay and the one command (W2 fix5); the later pushed arrival still counts.
  const h = hub({ origin: ['prt_fild08', 'PERSISTENT_IDLE'] });
  let settled = false; const running = h.flow.run(CHAR).then((value) => { settled = true; return value; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'no pushed arrival yet');
  h.pastDeadline();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'the deadline keeps the overlay; it does not fail the return');
  assert.ok(h.log.includes(`SHOW:${HUB_RETURN_MESSAGES.TRAVELING}`));
  assert.ok(!h.log.includes('HIDE'), 'the overlay stays up past the deadline');
  assert.equal(h.log.filter((x) => x.startsWith('POST')).length, 1, 'the deadline never resends');
  h.bus.observe(CHAR, 'delta', {map: HUB_MAP, mode: 'PERSISTENT_IDLE', rev: 6});
  assert.deepEqual(await running, { status: 'ARRIVED' });
  assert.ok(h.log.at(-1) === 'HIDE');
  ok('return slower than the deadline: keeps waiting, the pushed arrival still counts');
}
{
  const h = hub({ origin: ['prt_fild08', 'AUTO_FARM'], arrive: [HUB_MAP, 'PERSISTENT_IDLE'] });
  const [first, second] = await Promise.all([h.flow.run(CHAR), h.flow.run(CHAR)]);
  assert.equal(first.status, 'ARRIVED'); assert.equal(second.status, 'BUSY');
  assert.equal(h.log.filter((x) => x.startsWith('POST')).length, 1);
  ok('return double press sends one command');
}
{
  // Supply cycle (user decision 12:05): raw Native phases still project to supplyPhase, but a press
  // during supply is sent (the server stops the cycle first) instead of being disabled.
  const row = (runtimePhase) => ({ resident: 1, ageMs: 100, map: 'prt_fild08', runtimePhase });
  for (const phase of ['SUPPLY', 'SUPPLY_HOME_REQUIRED', 'INVENTORY_MAINTENANCE', 'DEATH_TOWN_MAINTENANCE', 'RETURN_TO_FARM'])
    assert.equal(createLiveStatusView(row(phase)).supplyPhase, phase);
  assert.equal(createLiveStatusView(row('INVENTORY_MAINTENANCE')).phase, 'IDLE');
  for (const phase of ['AUTO_FARM', 'IDLE', 'NAVIGATING', 'DEAD', 'INV_MAINT_BLOCKED', 'RECOVERY_BLOCKED'])
    assert.equal(createLiveStatusView(row(phase)).supplyPhase, null, phase);
  const h = hub({ origin: ['prt_fild08', 'AUTO_FARM'], arrive: [HUB_MAP, 'PERSISTENT_IDLE'] });
  assert.deepEqual(await h.flow.run(CHAR), { status: 'ARRIVED' });
  assert.ok(h.log.includes(`POST:${HUB_MAP}`), 'supply press sends the interrupting return');
  const returnSource = read(dash, 'world-tree-return.mjs');
  assert.doesNotMatch(returnSource, /SUPPLYING|補給中，請稍候|hubReturnButtonState/);
  assert.match(returnSource, /if \(button\) button\.disabled = teleportLock\.held;/);
  ok('return during supply interrupts it; no supply-disabled state remains');
}
console.log(`WORLD_TREE_ENTRY_POINTS PASS checks=${checks}${nativeSkipReason ? ` SKIP native kind comparison: ${nativeSkipReason}` : ''}`);
