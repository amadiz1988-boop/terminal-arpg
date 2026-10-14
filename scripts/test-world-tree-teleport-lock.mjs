#!/usr/bin/env node
// G8L-197 6b: while any teleport animation plays (「回世界樹」, service-entry transition/film,
// World Map travel) every World Tree function entry is disabled and its clicks are dropped.
// Web only; fake DOM, no Dashboard, DB or Production.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createTeleportLock, TELEPORT_LOCK_ENTRIES} from '../ops/ro-stack/dashboard/world-tree-teleport-lock.mjs';
import {createHubReturn} from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import {SERVICE_KINDS} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {createTeleportRequestDedupe, teleportRequestId} from '../ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
import {worldMapTeleportDecision} from '../ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const dash = (file) => read(`../ops/ro-stack/dashboard/${file}`);

// Minimal DOM: buttons matched by id / attribute selectors, capture-phase click dispatch.
function fakeDom(specs) {
  const listeners = [];
  const buttons = specs.map(({id = '', attrs = {}}) => {
    const node = {id, attrs: {...attrs}, disabled: false, clicks: 0,
      getAttribute: (name) => node.attrs[name] ?? null,
      setAttribute: (name, value) => { node.attrs[name] = String(value); },
      removeAttribute: (name) => { delete node.attrs[name]; }};
    node.matches = (selector) => selector.split(',').some((part) => {
      const s = part.trim();
      if (s.startsWith('#')) return node.id === s.slice(1);
      const m = s.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
      return Boolean(m) && (m[2] === undefined ? m[1] in node.attrs : node.attrs[m[1]] === m[2]);
    });
    node.closest = (selector) => (node.matches(selector) ? node : null);
    return node;
  });
  return {buttons,
    querySelectorAll: (selector) => buttons.filter((b) => b.matches(selector)),
    addEventListener: (type, fn, capture) => listeners.push({type, fn, capture}),
    click(node) {
      if (node.disabled) return false;
      let stopped = false;
      const event = {type: 'click', target: node, preventDefault() {}, stopImmediatePropagation() { stopped = true; }};
      for (const l of listeners.filter((x) => x.type === 'click' && x.capture)) l.fn(event);
      if (!stopped) node.clicks++;
      return !stopped;
    }};
}
const kindTabs = SERVICE_KINDS.map((kind) => `[data-tab="${kind.toLowerCase()}"]`);
const worldTreeDom = () => fakeDom([
  {id: 'returnWorldTree'},
  ...SERVICE_KINDS.map((kind) => ({attrs: {'data-tab': kind.toLowerCase(), 'data-world-tree-service': kind.toLowerCase()}})),
  ...SERVICE_KINDS.map((kind) => ({attrs: {'data-tab': kind.toLowerCase()}})), // G95 nav tabs
  {attrs: {'data-world-tree-service': 'gacha'}},
  {id: 'unrelated'},
]);

test('a held lock disables every World Tree entry and drops their clicks', () => {
  const dom = worldTreeDom(), lock = createTeleportLock({root: dom});
  lock.addEntries(...kindTabs);
  const entries = dom.buttons.filter((b) => b.id !== 'unrelated');
  lock.acquire('hub-return');
  for (const entry of entries) {
    assert.equal(entry.disabled, true, `${entry.id || JSON.stringify(entry.attrs)} disabled`);
    assert.equal(entry.getAttribute('aria-disabled'), 'true');
    entry.disabled = false; // an owner re-enabling mid-animation still cannot get a click through
    assert.equal(dom.click(entry), false);
  }
  assert.equal(dom.click(dom.buttons.at(-1)), true, 'non World Tree controls stay usable');
  lock.release('hub-return');
  for (const entry of entries) assert.equal(dom.click(entry), true, 'entries usable after the animation');
});

test('release keeps the lock while another teleport still holds it, and keeps owner disables', () => {
  const dom = worldTreeDom(), lock = createTeleportLock({root: dom});
  const back = dom.buttons[0];
  back.disabled = true; // e.g. 「補給中，請稍候」
  lock.acquire('service-entry'); lock.acquire('world-map');
  lock.release('service-entry');
  assert.equal(lock.held, true);
  assert.equal(dom.buttons[1].disabled, true);
  lock.release('world-map');
  assert.equal(lock.held, false);
  assert.equal(dom.buttons[1].disabled, false);
  assert.equal(back.disabled, true, 'the lock never clears a disable it did not set');
});

test('「回世界樹」 holds the lock exactly while its overlay is shown, on success and failure', async () => {
  for (const arrive of [true, false]) {
    const events = [], lock = {acquire: (r) => events.push(`acquire:${r}`), release: (r) => events.push(`release:${r}`)};
    let polls = 0, clock = 0;
    const request = async (path) => {
      if (path === '/api/world-map-teleport') return {command: {commandId: 'c1'}};
      if (path.includes('/ownership/commands/')) return {command: {status: arrive ? 'QUEUED' : 'REJECTED', reasonCode: 'X'}};
      polls++;
      return polls > 1 && arrive
        ? {liveStatus: {fresh: true, map: 'g8l_hub'}, agentMode: 'PERSISTENT_IDLE'}
        : {liveStatus: {fresh: true, map: 'prt_fild08'}};
    };
    const overlay = {show: () => events.push('show'), hide: () => events.push('hide')};
    const run = createHubReturn({request, overlay, lock, wait: async () => { clock += 750; }, now: () => clock});
    const result = await run.run(150069);
    assert.equal(result.status, arrive ? 'ARRIVED' : 'FAILED');
    assert.deepEqual(events, ['acquire:hub-return', 'show', 'hide', 'release:hub-return']);
  }
});

test('World Map travel is followed through #worldMapOverlay aria-busy', () => {
  const dom = worldTreeDom(), lock = createTeleportLock({root: dom});
  const overlay = {attrs: {'aria-busy': 'false'}, getAttribute(name) { return this.attrs[name]; }};
  let notify;
  class Observer { constructor(fn) { notify = fn; } observe(node, options) { assert.deepEqual(options.attributeFilter, ['aria-busy']); } }
  lock.follow(overlay, 'world-map', Observer);
  assert.equal(lock.held, false);
  overlay.attrs['aria-busy'] = 'true'; notify();
  assert.equal(lock.held, true);
  assert.equal(dom.buttons[0].disabled, true);
  overlay.attrs['aria-busy'] = 'false'; notify();
  assert.equal(lock.held, false);
});

test('every World Tree entry in index.html is covered and every holder is wired', () => {
  const html = dash('index.html');
  const portal = html.slice(html.indexOf('<div class="world-tree-portal"'), html.indexOf('<!-- world-tree:tabs:end -->'));
  const portalButtons = portal.match(/<button[^>]*class="world-tree-service"[^>]*>/g) ?? [];
  assert.ok(portalButtons.length >= SERVICE_KINDS.length + 1, 'portal buttons found');
  for (const button of portalButtons) assert.match(button, /data-world-tree-service="/, `covered by ${TELEPORT_LOCK_ENTRIES.join(',')}`);
  assert.match(html, /<button id="returnWorldTree"/);
  const view = dash('service-entry.mjs'), back = dash('world-tree-return.mjs'), app = dash('app.js');
  assert.match(view, /teleportLock\?\.addEntries\(\.\.\.Object\.keys\(titles\)/, 'service tabs registered');
  assert.match(view, /if\(locked\)teleportLock\.acquire\('service-entry'\);else teleportLock\.release\('service-entry'\);/);
  assert.match(back, /lock\.acquire\('hub-return'\); overlay\.show/);
  assert.match(back, /overlay\.hide\(\); lock\.release\('hub-return'\);/);
  assert.match(back, /createHubReturn\(\{overlay:domOverlay\(\), notify:toast, lock:teleportLock\}\)/);
  assert.match(back, /button\.disabled = disabled \|\| teleportLock\.held;/);
  // app.js marks World Map travel busy for exactly the locked stages the lock follows.
  assert.match(app, /\$\('#worldMapOverlay'\)\.setAttribute\('aria-busy', String\(locked\)\);/);
  // One module instance: both importers use the same unversioned relative URL.
  for (const source of [view, back]) assert.match(source, /from '\.\/world-tree-teleport-lock\.mjs';/);
});

// ---- G8L-197 decision 13:21 / 13:36: one press = one request id; free return, paid departure once.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function hubReturnHarness({arriveAfter = 2, reject = null} = {}) {
  const posts = [], notes = [], held = [];
  let polls = 0, clock = 0, holding = false;
  const lock = {acquire: () => { holding = true; }, release: () => { holding = false; }};
  const request = async (path, init) => {
    if (path === '/api/world-map-teleport') { posts.push(JSON.parse(init.body)); return {command: {commandId: 'c1'}}; }
    if (path.includes('/ownership/commands/')) return {command: {status: reject ? 'REJECTED' : 'ACCEPTED', reasonCode: reject}};
    held.push(holding);
    return ++polls > arriveAfter
      ? {liveStatus: {fresh: true, map: 'g8l_hub'}, agentMode: 'PERSISTENT_IDLE'}
      : {liveStatus: {fresh: true, map: 'prt_fild08'}, agentMode: 'PERSISTENT_IDLE'};
  };
  const run = createHubReturn({request, lock, notify: (text, kind) => notes.push([text, kind]),
    wait: async () => { clock += 750; }, now: () => clock});
  return {run, posts, notes, held, get holding() { return holding; }};
}

test('「回世界樹」 double click sends one request, with a fresh request id per press', async () => {
  const h = hubReturnHarness();
  const [first, second] = await Promise.all([h.run.run(150069), h.run.run(150069)]);
  assert.equal(first.status, 'ARRIVED');
  assert.equal(second.status, 'BUSY');
  assert.equal(h.posts.length, 1, 'double click -> one command request');
  assert.match(h.posts[0].requestId, UUID);
  const again = hubReturnHarness();
  await again.run.run(150069);
  assert.notEqual(again.posts[0].requestId, h.posts[0].requestId, 'each press gets its own id');
});

test('entries stay locked until the server confirms arrival; failure releases with a Chinese reason', async () => {
  const ok = hubReturnHarness({arriveAfter: 3});
  assert.equal((await ok.run.run(150069)).status, 'ARRIVED');
  assert.ok(ok.held.slice(1).every(Boolean), 'lock held on every poll before arrival');
  assert.equal(ok.holding, false, 'released after confirmed arrival');
  assert.deepEqual(ok.notes.at(-1), ['已回到世界樹', undefined]);
  const bad = hubReturnHarness({arriveAfter: 99, reject: 'WORLD_MAP_TELEPORT_COOLDOWN'});
  assert.equal((await bad.run.run(150069)).status, 'FAILED');
  assert.equal(bad.holding, false, 'definitive failure re-enables the entries');
  assert.deepEqual(bad.notes.at(-1), ['傳送冷卻中，請稍候幾秒再重試。', 'error']);
  const slow = hubReturnHarness({arriveAfter: 1e9});
  assert.equal((await slow.run.run(150069)).reason, 'HUB_RETURN_TIMEOUT', 'bounded wait');
  assert.equal(slow.holding, false);
  assert.match(slow.notes.at(-1)[0], /逾時/);
});

// Fake command table with the real INSERT IGNORE / command_id primary-key semantics, and a fake
// Native that executes a command_id once (QUEUED->ACCEPTED CAS) and charges only after arrival
// (efd82db persistent_agent.cpp:10889 pc_setpos -> 10907 pc_payzeny). Contract model only; the
// Native tests themselves are merge-after (G8L-197 design 4.9, section 5 items 8-9).
function fakeStack({setposOk = true, zeny = 10000} = {}) {
  const rows = new Map(); let inserts = 0;
  const native = {zeny, charges: 0, executed: new Set(), map: 'g8l_hub'};
  const execute = (row) => {
    if (native.executed.has(row.commandId)) return;
    native.executed.add(row.commandId);
    if (!setposOk) { row.status = 'REJECTED'; return; }
    native.map = row.targetMap;
    if (row.cost > 0) { native.zeny -= row.cost; native.charges++; }
    row.status = 'CONFIRMED';
  };
  const queue = async (requestId, targetMap, cost) => {
    const commandId = requestId ?? crypto.randomUUID();
    if (!rows.has(commandId)) { inserts++; rows.set(commandId, {commandId, targetMap, cost, status: 'QUEUED'}); }
    await new Promise((resolve) => setTimeout(resolve, 5)); // stop/settle window where a duplicate can race
    return {reason: 'WORLD_MAP_TELEPORT_QUEUED', targetMap, cost, command: rows.get(commandId)};
  };
  return {rows, native, execute, queue, get inserts() { return inserts; }};
}
const farmCost = (baseLevel) => worldMapTeleportDecision({kind: 'farm', currentMap: 'g8l_hub', targetMap: 'prt_fild08',
  baseLevel, minLevel: 30, zeny: 10000, currentIsTown: true, nowSeconds: 0}).cost;

test('same request id twice -> one command row and the same result, also after a Dashboard restart', async () => {
  const stack = fakeStack(), dedupe = createTeleportRequestDedupe();
  const id = crypto.randomUUID(), key = `1:150069:${id}`;
  const findDurable = async () => (stack.rows.has(id)
    ? {reason: 'WORLD_MAP_TELEPORT_DUPLICATE', command: stack.rows.get(id)} : null);
  const press = (d = dedupe) => d.run(key, () => stack.queue(id, 'prt_fild08', farmCost(80)), {findDurable});
  const [a, b] = await Promise.all([press(), press()]);
  assert.equal(a, b, 'concurrent duplicate returns the original result object');
  assert.equal(await press(), a, 'later duplicate returns the original result');
  assert.equal(stack.inserts, 1, 'one command row');
  const restarted = await press(createTeleportRequestDedupe());
  assert.equal(restarted.command, a.command, 'after restart the durable row is returned, nothing new queued');
  assert.equal(stack.inserts, 1);
  // A failed press is replayed as the same failure, never re-executed.
  let attempts = 0;
  const failing = () => dedupe.run('1:150069:fail', async () => { attempts++; throw Error('WORLD_MAP_BUSY'); });
  await assert.rejects(failing(), /WORLD_MAP_BUSY/);
  await assert.rejects(failing(), /WORLD_MAP_BUSY/);
  assert.equal(attempts, 1);
  assert.equal(teleportRequestId(undefined), null, 'older callers keep the previous behaviour');
  assert.equal(teleportRequestId(id.toUpperCase()), id);
  assert.throws(() => teleportRequestId('not-a-uuid'), /invalid_request_id/);
});

test('free return: any World Tree return to g8l_hub costs 0 and the Web shows no fee', () => {
  for (const baseLevel of [1, 66, 67, 99]) {
    for (const currentIsTown of [false, true]) {
      const decision = worldMapTeleportDecision({kind: 'town', currentMap: 'prt_fild08', targetMap: 'g8l_hub',
        baseLevel, minLevel: undefined, zeny: 0, currentIsTown, availableAt: 0, nowSeconds: 0});
      assert.equal(decision.cost, 0, `Lv${baseLevel} return is free`);
      assert.equal(decision.allowed, true, `Lv${baseLevel} with 0 zeny can still return`);
    }
  }
  assert.doesNotMatch(dash('world-tree-return.mjs'), /費用|Zeny|cost/i, '「回世界樹」 shows no fee');
  assert.match(dash('app.js'), /\$\('#worldMapConfirmCost'\)\.textContent = '傳送費用：免費';/, 'town confirm says free');
  assert.match(read('../ops/ro-stack/dashboard.mjs'), /cost: decision\.cost \?\? \(row\.kind === 'town' \? 0 :/);
});

test('paid departure: hub -> monster map charges exactly once on success, 0 on failure, 0 for a duplicate id', async () => {
  assert.equal(farmCost(66), 0, '<=Lv66 free');
  assert.equal(farmCost(67), 300, '>=Lv67 lowest mob level x10');
  for (const setposOk of [true, false]) {
    const stack = fakeStack({setposOk}), dedupe = createTeleportRequestDedupe(), id = crypto.randomUUID();
    const press = () => dedupe.run(`1:150069:${id}`, () => stack.queue(id, 'prt_fild08', farmCost(80)));
    const results = await Promise.all([press(), press(), press()]);
    for (const result of results) stack.execute(result.command);
    stack.execute(stack.rows.get(id)); // a redelivered command_id is a no-op as well
    assert.equal(stack.inserts, 1);
    assert.equal(stack.native.charges, setposOk ? 1 : 0);
    assert.equal(stack.native.zeny, setposOk ? 10000 - 300 : 10000);
    assert.equal(stack.native.map, setposOk ? 'prt_fild08' : 'g8l_hub');
  }
});

test('every teleport launcher sends a request id and the server threads it into the first command', () => {
  const app = dash('app.js'), dashboard = read('../ops/ro-stack/dashboard.mjs');
  assert.equal((app.match(/JSON\.stringify\(\{ mapId, requestId: crypto\.randomUUID\(\) \}\)/g) ?? []).length, 2,
    'World Map town and farm submits');
  assert.match(dash('world-tree-return.mjs'), /JSON\.stringify\(\{mapId:HUB_MAP, requestId:newId\(\)\}\)/);
  for (const kind of ['farm', 'town'])
    assert.match(dashboard, new RegExp(`queueManualRainbowIntent\\(account, body\\.mapId, '${kind}', body\\.requestId\\)`));
  for (const action of ['prepare_farm_switch', 'stop_farm', 'world_map_teleport'])
    assert.match(dashboard, new RegExp(`\\{ action: '${action}', expectedRevision: Number\\(controller\\.revision\\), commandId \\}`));
  // A duplicate must be answered before the cancel step that would stop the first press.
  const wrapper = dashboard.slice(dashboard.indexOf('function queueManualRainbowIntent('),
    dashboard.indexOf('async function queueManualRainbowIntentOnce('));
  assert.match(wrapper, /teleportRequests\.run\(/);
  assert.doesNotMatch(wrapper, /farmOperations\.cancel/);
  assert.match(dashboard, /queuePlayerWorldMapTeleport\(account, fresh, mapId, kind, \{ requestId \}\)/);
});
