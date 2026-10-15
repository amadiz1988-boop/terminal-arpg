// G8L-211: "state change -> screen update" latency probe for the production Player path.
// Read-only and passive: adds one listener to EventSource and reads a clone of polling
// responses. Sends no requests, stores no cookies/bodies; records only timings.
export const LATENCY_STREAMS = { combat_delta: 'sse', state: 'sse', events_poll: '/api/events', state_poll: '/api/state' };

// Runs in the page before app.js (context.addInitScript). Per delivery it records:
// server = newest server-side state timestamp carried by the payload (same host clock as the
// browser when run on the production PC), recv = browser receipt, dom = first mutation of the
// target after receipt (app.js render), paint = next animation frame after that mutation.
export function latencyInitScript() {
  if (globalThis.__g8lLatency) return;
  const probe = globalThis.__g8lLatency = { records: [], armed: null, lastServer: null };
  const now = () => performance.timeOrigin + performance.now();
  const KEYS = ['timestamp', 'occurredAt', 'authoritativeAt', 'updatedAt', 'generatedAt', 'serverTime'];
  const newest = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 4) return null;
    let best = null;
    for (const [key, v] of Object.entries(value)) {
      let t = null;
      if (KEYS.includes(key)) t = typeof v === 'string' ? Date.parse(v) : Number(v);
      if (!(Number.isFinite(t) && t > 1e12 && t < 1e13)) t = newest(v, depth + 1);
      if (Number.isFinite(t) && (best === null || t > best)) best = t;
    }
    return best;
  };
  let observer = null, pending = [];
  const arm = armed => {
    observer?.disconnect(); pending = [];
    const nodes = armed ? [...document.querySelectorAll(armed.target)] : [];
    if (!nodes.length) return;
    observer = new MutationObserver(() => {
      const t = now();
      for (const r of pending.splice(0)) { r.dom = t; r.changed = true; requestAnimationFrame(() => { r.paint = now(); }); }
    });
    for (const node of nodes) observer.observe(node, { subtree: true, childList: true, characterData: true, attributes: true });
  };
  probe.arm = armed => { probe.armed = armed; probe.records = []; probe.lastServer = null; arm(armed); };
  const capture = (kind, data) => {
    const armed = probe.armed;
    if (!armed || armed.stream !== kind || probe.records.length >= armed.max * 40) return;
    const server = newest(data);
    // Only a NEW server-side state (newer timestamp) counts as a state change.
    if (server === null || (probe.lastServer !== null && server <= probe.lastServer)) return;
    probe.lastServer = server;
    const r = { stream: kind, server, recv: now(), changed: false };
    probe.records.push(r); pending.push(r);
    setTimeout(() => { const i = pending.indexOf(r); if (i >= 0) { pending.splice(i, 1); r.dom = null; r.paint = null; r.timedOut = true; } }, armed.domWaitMs ?? 3000);
  };
  const NativeEventSource = globalThis.EventSource;
  if (typeof NativeEventSource === 'function') {
    globalThis.EventSource = class ProbedEventSource extends NativeEventSource {
      constructor(...args) {
        super(...args);
        for (const type of ['combat_delta', 'state']) this.addEventListener(type, event => {
          let data = null; try { data = JSON.parse(event.data); } catch {}
          capture(type, data);
        });
      }
    };
  }
  const nativeFetch = globalThis.fetch;
  if (typeof nativeFetch === 'function') {
    const polls = { '/api/events': 'events_poll', '/api/state': 'state_poll' };
    globalThis.fetch = async function (...args) {
      const response = await nativeFetch.apply(this, args);
      try {
        const url = new URL(typeof args[0] === 'string' ? args[0] : args[0]?.url ?? '', location.href);
        const kind = polls[url.pathname];
        if (kind && probe.armed?.stream === kind && response.ok) {
          const recv = now();
          response.clone().json().then(data => { capture(kind, data); const r = probe.records.at(-1); if (r && r.recv >= recv) r.recv = recv; }).catch(() => {});
        }
      } catch {}
      return response;
    };
  }
}

const pct = (values, p) => { const s = [...values].sort((a, b) => a - b); return s.length ? s[Math.max(0, Math.ceil(s.length * p) - 1)] : null; };
const round = v => v == null ? null : Math.round(v * 10) / 10;
const stats = values => ({ count: values.length, p50Ms: round(pct(values, 0.5)), p95Ms: round(pct(values, 0.95)), maxMs: values.length ? round(Math.max(...values)) : null });

export function summarizeLatency(records) {
  const done = records.filter(r => Number.isFinite(r.recv) && Number.isFinite(r.dom) && Number.isFinite(r.paint));
  const withServer = done.filter(r => Number.isFinite(r.server));
  const seg = (list, a, b) => list.map(r => r[b] - r[a]).filter(v => v >= -5).map(v => Math.max(0, v));
  return {
    samples: records.length, completed: done.length, screenChanged: done.filter(r => r.changed).length,
    noScreenChange: records.filter(r => r.timedOut).length,
    stateChangeToScreen: stats(seg(withServer, 'server', 'paint')),
    serverToReceive: stats(seg(withServer, 'server', 'recv')),
    receiveToDom: stats(seg(done, 'recv', 'dom')),
    domToPaint: stats(seg(done, 'dom', 'paint')),
    negativeClockSamples: withServer.filter(r => r.recv - r.server < -5).length,
  };
}

export async function runLatencyProbe(page, step, timeout) {
  const max = step.samples;
  const armed = await page.evaluate(a => {
    if (!globalThis.__g8lLatency) throw Error('LATENCY_PROBE_NOT_INSTALLED');
    globalThis.__g8lLatency.arm(a); return document.querySelectorAll(a.target).length > 0;
  }, { stream: step.stream, target: step.target.selector, max, domWaitMs: step.domWaitMs ?? 3000 });
  if (!armed) throw Error('LATENCY_TARGET_MISSING');
  const start = Date.now();
  let records = [];
  for (;;) {
    records = await page.evaluate(() => globalThis.__g8lLatency.records);
    if (records.filter(r => Number.isFinite(r.paint)).length >= max) break;
    if (Date.now() - start >= timeout) break;
    await page.waitForTimeout(250);
  }
  await page.evaluate(() => globalThis.__g8lLatency.arm(null));
  const summary = summarizeLatency(records);
  Object.assign(summary, { stream: step.stream, target: step.target.selector, windowSeconds: Math.round((Date.now() - start) / 100) / 10 });
  if (summary.completed < (step.minSamples ?? max)) { const e = Error(`LATENCY_SAMPLES_SHORT:${summary.completed}/${step.minSamples ?? max}`); e.latency = summary; throw e; }
  return summary;
}