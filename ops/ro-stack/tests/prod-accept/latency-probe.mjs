// G8L-211: "state change -> screen update" latency probe for the production Player path.
// Read-only and passive: adds one listener to EventSource and reads a clone of polling
// responses. Sends no requests, stores no cookies/bodies; records only timings.
export const LATENCY_STREAMS = { combat_delta: 'sse', state: 'sse', events_poll: '/api/events', state_poll: '/api/state' };

// Runs in the page before app.js (context.addInitScript). Per delivery it records:
// server = newest server-side state timestamp carried by the payload (same host clock as the
// browser when run on the production PC), recv = browser receipt, dom = first mutation of the
// target that shows THIS state's changed values, paint = task after the next animation frame (frame committed).
export function latencyInitScript() {
  if (globalThis.__g8lLatency) return;
  const probe = globalThis.__g8lLatency = { records: [], armed: null, lastServer: null };
  const now = () => performance.timeOrigin + performance.now();
  const epoch = v => { const t = typeof v === 'string' ? Date.parse(v) : Number(v); return Number.isFinite(t) && t > 1e12 && t < 1e13 ? t : null; };
  // Authoritative state time per stream (no free search across the payload).
  const stateTime = (kind, data) => kind === 'combat_delta' ? epoch(data?.timestamp) : epoch(data?.live?.updatedAt ?? data?.updatedAt);
  const FIELDS = ['hp', 'sp', 'baseExp', 'zeny'];
  const stateValues = (kind, data) => { const live = data?.live ?? data; return kind === 'combat_delta' ? null : Object.fromEntries(FIELDS.filter(k => Number.isFinite(Number(live?.[k]))).map(k => [k, Number(live[k])])); };
  let lastValues = null;
  // Each field is checked only in its own HUD element, as whole numbers (thousand separators removed).
  const FIELD_SELECTOR = { hp: '#hpText', sp: '#spText', baseExp: '#baseExp', zeny: '#zeny' };
  const numbers = sel => { const n = document.querySelector(sel); return n ? (n.textContent.replace(/(\d),(?=\d{3})/g, '$1').match(/\d+/g) ?? []).map(Number) : []; };
  // Only the element's CURRENT value (first number, e.g. 80 in "80 / 100") counts, never the max.
  const shows = (field, v) => FIELD_SELECTOR[field] && numbers(FIELD_SELECTOR[field])[0] === v;
  const afterFrame = r => requestAnimationFrame(() => setTimeout(() => { r.paint = now(); }, 0));
  let observer = null, pending = [];
  const arm = armed => {
    observer?.disconnect(); pending = [];
    const nodes = armed ? [...document.querySelectorAll(armed.target)] : [];
    if (!nodes.length) return;
    observer = new MutationObserver(mutations => {
      const t = now(), added = mutations.some(m => m.addedNodes.length > 0);
      for (let i = pending.length - 1; i >= 0; i--) {
        const r = pending[i];
        // Polling/state: a changed field must be visible in its element. combat_delta: new log nodes must be added.
        const ok = Boolean(r.expect) && Object.entries(r.expect).some(([k, v]) => shows(k, v));
        if (!ok) continue;
        r.dom = t; r.changed = true; afterFrame(r);
        for (const older of pending.splice(0, i + 1)) if (older !== r) { older.superseded = true; older.dom = null; older.paint = null; }
        break;
      }
    });
    for (const node of nodes) observer.observe(node, { subtree: true, childList: true, characterData: true, attributes: true });
  };
  probe.arm = armed => { probe.armed = armed; probe.records = []; probe.lastServer = null; lastValues = null; arm(armed); };
  const capture = (kind, data, recv = now()) => {
    const armed = probe.armed;
    if (!armed || armed.stream !== kind || probe.records.length >= armed.max * 40) return;
    const server = stateTime(kind, data);
    // Only a NEW server-side state (newer timestamp) counts as a state change.
    if (server === null || (probe.lastServer !== null && server <= probe.lastServer)) return;
    probe.lastServer = server;
    const values = stateValues(kind, data);
    // Only fields that changed versus the previous payload identify THIS state on screen.
    const expect = values && lastValues ? Object.fromEntries(Object.entries(values).filter(([k, v]) => lastValues[k] !== v)) : null;
    lastValues = values;
    if (values && (!expect || !Object.keys(expect).length)) return;
    const r = { stream: kind, server, recv, changed: false, expect };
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
          const recv = now(), json = response.json;
          // Hook app.js's own json(): no extra parse/delay, and the sample is pending before app.js can render it.
          response.json = function () { return json.call(this).then(data => { try { capture(kind, data, recv); } catch {} return data; }); };
          const text = response.text; // app.js api() reads text() then JSON.parse
          // Second JSON.parse of the same body is the probe's only cost; it is timed and reported (probeParseMs).
          response.text = function () { return text.call(this).then(body => { try { const t = now(); const r = capture(kind, JSON.parse(body), recv); if (r) r.probeParseMs = now() - t; } catch {} return body; }); };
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
    noScreenChange: records.filter(r => r.timedOut).length, superseded: records.filter(r => r.superseded).length,
    stateChangeToScreen: stats(seg(withServer, 'server', 'paint')),
    serverToReceive: stats(seg(withServer, 'server', 'recv')),
    receiveToDom: stats(seg(done, 'recv', 'dom')),
    domToPaint: stats(seg(done, 'dom', 'paint')),
    negativeClockSamples: withServer.filter(r => r.recv - r.server < -5).length,
    probeParseMs: stats(records.map(r => r.probeParseMs).filter(Number.isFinite)),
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