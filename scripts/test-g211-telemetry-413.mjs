// G8L-211 413: player-web-observability.js splits uploads into bodies <= 8192
// bytes (the server requestBody limit), uploads only on user/page events (no
// timer-driven upload), and never resends after a 409/413 response.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const src = readFileSync(process.env.G211_TELEMETRY_BASELINE ?? new URL('../ops/ro-stack/dashboard/player-web-observability.js', import.meta.url), 'utf8');

function load({ status = 202 } = {}) {
  const listeners = {}; const posts = []; const timers = { interval: [], timeout: [] };
  const ctx = {
    console, URL, TextEncoder, Date, Math, Number, String, JSON, Object, Array, Map, http, AbortController,
    location: { pathname: '/', hash: '' },
    document: { visibilityState: 'visible' },
    sessionStorage: { getItem: () => 's1', setItem() {} },
    crypto: { randomUUID: () => 'u'.repeat(36) },
    performance: { getEntriesByType: () => [] },
    requestAnimationFrame() {},
    setInterval(fn, ms) { timers.interval.push({ fn, ms }); return 1; },
    setTimeout(fn, ms) { const timer = {fn, ms}; timers.timeout.push(timer); return timer; },
    clearTimeout(timer) { const index = timers.timeout.indexOf(timer); if (index >= 0) timers.timeout.splice(index, 1); },
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    fetch(url, init) { posts.push({ url, init, bytes: Buffer.byteLength(init.body) }); return Promise.resolve({ ok: status < 300, status }); },
    __webExperienceTelemetryConfig: { enabled: true, eligible: true },
  };
  ctx.globalThis = ctx;
  loadDashboardCore({files: ['command-tracking'], context: ctx});
  vm.runInNewContext(src.replace(/import\('\/http-read\.mjs[^']*'\)/g, 'Promise.resolve(http)'), ctx);
  const fire = (type) => (listeners[type] ?? []).forEach((fn) => fn({}));
  return { ctx, posts, timers, fire, listeners };
}
const fill = (w, n, ctxBytes = 400) => { for (let i = 0; i < n; i++) w.ctx.playerWebObservability.record('HTTP_API', 'request_duration_ms', i, 'ms', { resource: '/api/' + 'x'.repeat(ctxBytes) }); };

test('a full queue (64 events, ~40KB) is split into bodies that each fit 8192 bytes; nothing lost', async () => {
  const w = load(); fill(w, 64); w.fire('click'); await new Promise((r) => setImmediate(r));
  assert.ok(w.posts.length > 1, 'split into several bodies');
  for (const p of w.posts) assert.ok(p.bytes <= 8192, `body ${p.bytes} > 8192`);
  assert.equal(w.posts.reduce((n, p) => n + JSON.parse(p.init.body).events.length, 0), 64);
});

test('an event too large alone is sent without its context, never as a 413 body', async () => {
  const w = load(); fill(w, 1, 9000); w.fire('click'); await new Promise((r) => setImmediate(r));
  assert.equal(w.posts.length, 1); assert.ok(w.posts[0].bytes <= 8192);
  assert.deepEqual(JSON.parse(w.posts[0].init.body).events[0].context, { truncated: true });
});

test('UTF-8 multibyte contexts fit the limit measured in bytes, preserving every event', async () => {
  const w = load();
  for (let i = 0; i < 64; i++) w.ctx.playerWebObservability.record('SSE', 'received', i, 'count', { message: '等待伺服器🌲'.repeat(70) });
  w.fire('click'); await new Promise((r) => setImmediate(r));
  assert.ok(w.posts.length > 1);
  assert.ok(w.posts.every(p => p.bytes <= 8192));
  assert.equal(w.posts.reduce((n, p) => n + JSON.parse(p.init.body).events.length, 0), 64);
});

test('upload happens only on page/user events: timers never upload, no setTimeout, the only interval is the frame sampler', async () => {
  const w = load(); fill(w, 10);
  assert.equal(w.timers.timeout.length, 0, 'no setTimeout');
  assert.equal(w.timers.interval.length, 1, 'only the existing frame sampler interval');
  for (let i = 0; i < 5; i++) w.timers.interval.forEach((t) => t.fn());
  assert.equal(w.posts.length, 0, 'running every interval uploads nothing');
  w.fire('pagehide'); await new Promise((r) => setImmediate(r)); assert.ok(w.posts.length >= 1, 'pagehide uploads');
});

for (const status of [409, 413]) {
  test(`a ${status} response is not resent and does not reconnect anything`, async () => {
    const w = load({ status }); fill(w, 64); w.fire('click'); await new Promise((r) => setImmediate(r));
    const first = w.posts.length; await new Promise((r) => setImmediate(r));
    assert.ok(first > 0, 'the initial upload must actually be dispatched');
    w.timers.interval.forEach((t) => t.fn());
    assert.equal(w.posts.length, first, 'no resend after the response');
    w.fire('click'); assert.equal(w.posts.length, first, 'the queue was handed off once; a later click has nothing to resend');
  });
}
