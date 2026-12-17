import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { resolve, join } from 'node:path';
import { HANG_CEILING_MS } from './lib/hang-ceiling.mjs';
import { createHubReturn } from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import { createTeleportLock } from '../ops/ro-stack/dashboard/world-tree-teleport-lock.mjs';
import '../ops/ro-stack/dashboard/state-delta.js';
import { dashboardAssetUrl, dashboardModuleScriptUrl, readDashboardTestFile as readFile } from './lib/dashboard-asset-version-test.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const stack = resolve(process.env.G197_STACK_ROOT ?? join(import.meta.dirname, '../ops/ro-stack'));

// Run the shipped app navigation handler and return-module DOM wiring together.
// Fake DOM and transport only; a pending controller/arrival keeps each assertion bounded.
const returnSource = await readFile(join(stack, 'dashboard/world-tree-return.mjs'), 'utf8');
const appSource = playerPageSource({ 'app.js': process.env.G197_APP_SOURCE });
const html = await readFile(join(stack, 'dashboard/index.html'), 'utf8');
assert.match(html, /data-tab\s*=\s*["']quests["'][\s\S]{0,40}>世界樹<\/button\b/); assert.match(html, /id="hubReturnService"/); assert.equal(dashboardModuleScriptUrl(html, 'world-tree-return.mjs'), dashboardAssetUrl('world-tree-return.mjs'));
const navStart = appSource.indexOf("document.querySelectorAll('[data-tab]').forEach((button) =>");
const navEnd = appSource.indexOf("document.addEventListener('visibilitychange'", navStart);
assert.ok(navStart >= 0 && navEnd > navStart, 'actual navigation handler found');
const wiringStart = returnSource.indexOf('export const worldTreeReturn =');
assert.ok(wiringStart >= 0, 'actual return-module wiring found');
async function buttonCase({mode = 'PERSISTENT_IDLE', phase = 'IDLE', entry = 'quests', onHub = false} = {}) {
  const handlers = [], posts = [], storageMap = new Map();
  let releaseController, arrived = onHub, controllerReads = 0;
  const controllerGate = new Promise(r => { releaseController = r; });
  const results = globalThis.StateDelta.createCommandBus();
  const releaseArrival = () => results.observe(7, 'delta', {map:'g8l_hub', mode:'PERSISTENT_IDLE'});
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
  const nav = makeNode('nav', 'quests'), back = makeNode('hubReturnService'), panel = makeNode('quests'), farm = makeNode('hunt');
  const document = {
    querySelector: selector => selector === '#hubReturnService' ? back : selector === '#quests' ? panel : null,
    querySelectorAll: selector => selector === '[data-tab],.panel' ? [nav, panel, farm]
      : selector === '[data-tab]' || selector === '[data-tab="quests"]' ? [nav] : [back],
    addEventListener() {},
  };
  const lock = createTeleportLock({root: document});
  const request = async (url, options) => {
    if (url === '/api/world-map-teleport') {
      posts.push(JSON.parse(options.body));
      return {command: {commandId: posts.at(-1).requestId, charId:7, status:'QUEUED'}};
    }
    if (url.includes('/ownership/commands/')) return {command: {status: 'QUEUED'}};
    assert.ok(url.endsWith('/controller'), url);
    controllerReads++;
    await controllerGate;
    return {liveStatus: {fresh: true, map: arrived ? 'g8l_hub' : 'moc_fild01', inCombat: phase === 'COMBAT', supplyPhase: phase},
      agentMode: arrived ? 'PERSISTENT_IDLE' : mode};
  };
  const context = {document, window: {addEventListener() {}, getServiceEntryIdentity: () => 7, ServiceEntryContext: {navigate: () => true}},
    createHubReturn: options => createHubReturn({...options, request, results,
      storage: {getItem: k => storageMap.get(k) ?? null, setItem: (k, v) => storageMap.set(k, v), removeItem: k => storageMap.delete(k)},
      newId: () => '123e4567-e89b-42d3-a456-426614174000'}),
    domOverlay: () => ({show() {}, hide() {}}), toast() {}, teleportLock: lock, setInterval() {},
    beginLatencyInteraction: () => null, currentWebInterest: () => 'QUEST_PAGE',
    ObservationInterest: {QUEST_PAGE: 'QUEST_PAGE', INVENTORY_PAGE: 'INVENTORY_PAGE', COMBAT_PAGE: 'COMBAT_PAGE'},
    playCombatSound() {}, reportWebPresence() {}, restartCombatDelivery() {}, restartStatePolling() {}, refresh: async () => {},
    $: selector => document.querySelector(selector),
  };
  runInNewContext(appSource.slice(navStart, navEnd) + '\n' + returnSource.slice(wiringStart).replaceAll('export ', ''), context, {timeout: HANG_CEILING_MS});
  // P1-H (READY UI-1): the 世界樹 tab only shows its page; the trip starts from the 回世界樹 service card.
  if (entry === 'quests') {
    nav.click(); nav.click();
    assert.equal(panel.classList.contains('active'), true, 'panel opens without waiting for anything');
    for (let i = 0; i < 4; i++) await Promise.resolve();
    assert.equal(controllerReads + posts.length, 0, 'tab clicks alone start no return (no controller read, no teleport)');
  }
  back.click();
  nav.click(); nav.click();
  assert.equal(posts.length, 0, 'controller deliberately pending');
  releaseController();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  assert.equal(posts.length, onHub ? 0 : 1, 'rapid clicks on the card and the tab schedule once');
  if (!onHub) assert.equal(posts[0].mapId, 'g8l_hub');
  back.click();
  assert.equal(posts.length, onHub ? 0 : 1, 'a second card press shares the pending request');
  arrived = true; releaseArrival();
  await Promise.all(handlers);
  assert.equal(lock.held, false); assert.equal(back.disabled, false, 'the card is usable after arrival');
}
for (const options of [{}, {mode: 'AUTO_FARM', phase: 'COMBAT'}, {mode: 'AUTO_FARM', phase: 'SUPPLY_BUY'},
  {entry: 'return'}, {onHub: true}]) await buttonCase(options);
console.log(JSON.stringify({result: 'PASS', buttonCases: 5, panel: 'IMMEDIATE', rapidClickPosts: 1,
  authority: 'SOURCE_WITH_FAKE_DOM_AND_MOCK_TRANSPORT_ONLY', browserAcceptance: 'NOT_RUN'}));
