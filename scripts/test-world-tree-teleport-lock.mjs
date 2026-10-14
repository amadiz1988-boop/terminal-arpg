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
