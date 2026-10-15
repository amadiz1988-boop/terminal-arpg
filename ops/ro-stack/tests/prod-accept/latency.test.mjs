import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { loadScenario, validateScenario } from './scenario.mjs';
import { executeStep } from './prod-accept.mjs';
import { latencyInitScript, summarizeLatency } from './latency-probe.mjs';

const base = () => loadScenario(fileURLToPath(new URL('./scenarios/eris-theme.json', import.meta.url)));
test('latency_probe validation is fail-closed', () => {
  const ok = { id: 'lat', action: 'latency_probe', stream: 'combat_delta', target: { selector: '#log' }, samples: 20, minSamples: 5 };
  const s = base(); s.steps.push(ok); assert.equal(validateScenario(s), s);
  for (const bad of [{ domWaitMs: 0 }, { stream: 'other' }, { samples: 0 }, { samples: 201 }, { minSamples: 21 }, { target: { text: 'x' } }, { samples: 1.5 }]) {
    const t = base(); t.steps.push({ ...ok, ...bad }); assert.throws(() => validateScenario(t));
  }
});
test('summary separates state->screen segments and flags clock skew', () => {
  const r = (server, recv, dom, paint, changed = true) => ({ server, recv, dom, paint, changed, timedOut: !changed });
  const s = summarizeLatency([r(1000, 1100, 1102, 1116), r(2000, 2050, 2051, 2060), r(3000, 2900, 2901, 2910, false), { recv: 1, server: null }]);
  assert.equal(s.samples, 4); assert.equal(s.completed, 3); assert.equal(s.screenChanged, 2); assert.equal(s.noScreenChange, 1);
  assert.equal(s.negativeClockSamples, 1);
  assert.deepEqual(s.stateChangeToScreen, { count: 2, p50Ms: 60, p95Ms: 116, maxMs: 116 });
  assert.equal(s.receiveToDom.maxMs, 2);
});
test('offline browser: probe measures SSE state change to DOM/paint under production CSP', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await context.addInitScript(latencyInitScript);
    const page = await context.newPage();
    const csp = { 'Content-Security-Policy': "script-src 'self'" };
    await page.route('https://prod-accept.invalid/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/app.js') return route.fulfill({ status: 200, contentType: 'text/javascript', headers: csp,
        body: "const es=new EventSource('/sse');es.addEventListener('combat_delta',e=>{const d=JSON.parse(e.data);const li=document.createElement('li');li.textContent='hit '+d.n;document.querySelector('#log').append(li);});" });
      if (url.pathname === '/api/events') return route.fulfill({ status: 200, contentType: 'application/json', headers: csp, body: JSON.stringify({ lines: [], live: { hp: (globalThis.__hp = (globalThis.__hp ?? 100) + 1), updatedAt: new Date().toISOString() } }) });
      if (url.pathname === '/sse') { const now = Date.now();
        return route.fulfill({ status: 200, contentType: 'text/event-stream', headers: csp,
          body: 'retry: 200\n\n' + [1, 2, 3, 4].map(n => `event: combat_delta\ndata: ${JSON.stringify({ n, timestamp: now + n })}\n\n`).join('') }); }
      return route.fulfill({ status: 200, contentType: 'text/html', headers: csp, body: '<html><body><b id="hpText">0 / 1000</b><ul id="log"></ul><script src="/app.js"></script></body></html>' });
    });
    await page.goto('https://prod-accept.invalid/');
    const row = {};
    await executeStep(page, { action: 'latency_probe', stream: 'combat_delta', target: { selector: '#log' }, samples: 3, timeout: 10000 }, { row, identity: {} });
    assert.ok(row.latency.completed >= 3); assert.ok(row.latency.screenChanged >= 3);
    assert.ok(row.latency.stateChangeToScreen.p50Ms >= 0 && row.latency.stateChangeToScreen.maxMs < 10000);
    // Polling path: /api/events response with nested live.updatedAt, rendered after await json().
    await page.evaluate(() => { let k = 0; globalThis.pollTimer = setInterval(async () => { const r = await fetch('/api/events?x=' + (++k)); const d = k % 2 ? await r.json() : JSON.parse(await r.text()); document.querySelector('#hpText').textContent = d.live.hp + ' / 1000'; }, 150); });
    const poll = {};
    await executeStep(page, { action: 'latency_probe', stream: 'events_poll', target: { selector: '#hpText' }, samples: 3, timeout: 10000 }, { row: poll, identity: {} });
    assert.ok(poll.latency.completed >= 3 && poll.latency.stateChangeToScreen.count >= 3);
    await page.evaluate(() => clearInterval(globalThis.pollTimer));
    const short = {};
    await assert.rejects(executeStep(page, { action: 'latency_probe', stream: 'state', target: { selector: '#log' }, samples: 1, timeout: 300 }, { row: short, identity: {} }), /LATENCY_SAMPLES_SHORT/);
    assert.equal(short.latency.completed, 0);
  } finally { await browser.close(); }
});