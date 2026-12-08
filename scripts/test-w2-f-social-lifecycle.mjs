import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const read = file => readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8');
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));};
// The emote observe-before-admission case moved to scripts/test-w2-f-emote-lifecycle.mjs (G8L-211 chat p2 pad).
test('observability upload is headers-only and aborts a stalled transport', async t => {
  t.mock.timers.enable({apis: ['setTimeout']}); const listeners = {}, calls = [];
  const source = read('player-web-observability.js').replace(/import\('[^']*http-read\.mjs[^']*'\)/g, 'Promise.resolve(http)');
  const c = vm.createContext({http, AbortController, setTimeout, clearTimeout, setInterval: () => 0,
    location: {pathname: '/', hash: ''}, document: {visibilityState: 'visible'}, performance: {getEntriesByType: () => []},
    requestAnimationFrame() {}, addEventListener: (name, fn) => {listeners[name] = fn;},
    __webExperienceTelemetryConfig: {enabled: true, eligible: true},
    fetch: (_url, options) => {calls.push(options); return new Promise(() => {});}});
  loadDashboardCore({files: ['command-tracking'], context: c});
  vm.runInContext(source, c); c.playerWebObservability.record('HTTP_API', 'duration', 1); listeners.click(); await flush();
  assert.equal(calls.length, 1); t.mock.timers.tick(12_000); await flush();
  assert.equal(calls[0].signal?.aborted, true);
});
