// G8L-211 P-RETIRE: residual routes and dead branches stay removed (their callers were checked first, see the PR).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as relayModule from '../ops/ro-stack/pa-notify-relay.mjs';
import * as auctionModule from '../ops/ro-stack/auction-service.mjs';
import { findRemovedReads } from './check-no-state-polling.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const dashboard = read('ops/ro-stack/dashboard.mjs');
const app = read('ops/ro-stack/dashboard/app.js');

test('dashboard.mjs has no route, import or helper left for the five retired GET reads', () => {
  for (const route of ['/api/combat-snapshot', '/api/live-position', '/api/quest-sequence', '/api/character-reset-command'])
    assert.ok(!dashboard.includes(route), route);
  assert.doesNotMatch(dashboard, /pathname === '\/api\/auction'/);
  for (const name of ['readAuctionEntry', 'readQuestSequenceProjection', 'projectLivePosition'])
    assert.doesNotMatch(dashboard, new RegExp(`\b${name}\b`), name);
  assert.equal(auctionModule.readAuctionEntry, undefined);
});

test('/api/auction/* (snapshot, mail, assets, writes) is still routed', () => {
  assert.match(dashboard, /url\.pathname\.startsWith\('\/api\/auction\/'\)/);
  assert.match(dashboard, /'\/api\/auction\/snapshot'/);
  assert.match(dashboard, /'\/api\/auction\/mail\/summary'/);
});

test('the TCP relay no longer accepts the PA_EVT_V1 line prefix Native never sends', () => {
  assert.equal(relayModule.WIRE_EVENT_PREFIX, undefined);
  assert.doesNotMatch(read('ops/ro-stack/pa-notify-relay.mjs'), /PA_EVT_V1/);
});

test('the browser has no listener for the producer-less position and reset push events', () => {
  assert.doesNotMatch(app, /addEventListener\('position'/);
  const auxLoop = app.match(/for \(const type of \[([^\]]*)\]\) stream\.addEventListener/)?.[1] ?? '';
  assert.ok(auxLoop.includes("'social'"), 'the other auxiliary listeners stay');
  assert.ok(!auxLoop.includes("'reset'"), auxLoop);
  assert.doesNotMatch(app, /type === 'reset'/);
});

test('check-no-state-polling flags every retired route if it comes back', () => {
  for (const line of [
    "if (url.pathname === '/api/combat-snapshot' && request.method === 'GET') {",
    "if (url.pathname === '/api/live-position' && request.method === 'GET') {",
    "if (url.pathname === '/api/quest-sequence' && request.method === 'GET') {",
    "if (url.pathname === '/api/character-reset-command' && request.method === 'GET') {",
    "if (url.pathname === '/api/auction' && request.method === 'GET') {",
  ]) assert.equal(findRemovedReads(line, 'ops/ro-stack/dashboard.mjs').length, 1, line);
  assert.deepEqual(findRemovedReads("if (url.pathname === '/api/auction/snapshot') {", 'ops/ro-stack/dashboard.mjs'), []);
  assert.deepEqual(findRemovedReads(dashboard, 'ops/ro-stack/dashboard.mjs'), []);
  assert.deepEqual(findRemovedReads(app, 'ops/ro-stack/dashboard/app.js'), []);
});
