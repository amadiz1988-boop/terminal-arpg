#!/usr/bin/env node
// G8L-211 r14d: publish -> on-screen latency in headless Chrome against the REAL dashboard front end (ops/ro-stack/dashboard/index.html,
// app.js, state-delta.js and every module, unmodified) and the REAL server push path (PaNotifyRelay + StateSseBroker + the SSE
// framing). dashboard.mjs itself is not started: at import it needs .local/ro-stack/secrets.json and the production MariaDB (3307)
// and creates/alters production tables, which this harness must never touch (no prod dirs, DB, conf, credentials or port 8788).
// The Native hub is a fake transport; /api/session, /api/state and the other player APIs answer from a local fixture on a free port.
// Measured: Native publish (transport.emit) -> the DOM text of the state label (#status), HP (#hpText), zeny (#zeny) and the item
// kind count (#inventoryTotal) changes, observed by a MutationObserver injected into the real page.
// Usage: node scripts/measure-g211-real-dashboard-latency.mjs [--rounds 8] [--json]
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRoAssetPublicSnapshot } from '../ops/ro-stack/ro-asset-resolver.mjs';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, delta, full } from './g211-notify-fixtures.mjs';

const WEB = fileURLToPath(new URL('../ops/ro-stack/dashboard/', import.meta.url));
export const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(existsSync);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CID = 150001;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
const account = { username: 'fixture_g211', sex: 'M', characterId: CID, characterName: 'FixtureHero', classId: 1, baseLevel: 50, jobLevel: 30 };
const character = { charId: CID, name: 'FixtureHero', classId: 1, sex: 'M', hair: 1, hairColor: 1, baseLevel: 50, jobLevel: 30, baseExp: 100, jobExp: 100, zeny: 1000, hp: 90, maxHp: 100, sp: 50, maxSp: 60, str: 10, agi: 10, vit: 10, int: 10, dex: 10, luk: 10, statusPoint: 5, skillPoint: 0, map: 'prt_fild08', x: 100, y: 100 };
const item = (index, id, amount) => ({ inventoryIndex: index, itemId: id, amount, name: 'Item ' + id, inventoryGeneration: 1 });
const baseInventory = [item(1, 501, 10), item(2, 502, 5)];
const stateBody = () => ({
  ok: true, running: true, startedAt: Date.now() - 60_000, endedAt: null, kills: 3, deaths: 0, baseExpGained: 0, jobExpGained: 0, items: [],
  account, character: { ...character }, inventory: baseInventory.map((entry) => ({ ...entry })), equipment: [], world: { ok: true },
  onboarding: { complete: true, graduated: true, stage: 3 }, supplyCycle: { enabled: false }, grindTarget: null,
  derived: { str: 10, agi: 10, vit: 10, int: 10, dex: 10, luk: 10, statusPoint: 5, runtimePhase: 'AUTO_FARM', map: 'prt_fild08', playerX: 100, playerY: 100, hp: 90, maxHp: 100, sp: 50, maxSp: 60, zeny: 1000, updatedAt: Date.now(), inventory: baseInventory.map((entry) => ({ ...entry })), domainRevisions: { quest: 1, inventory: 1, vitals: 1, live: 1 }, players: [], freshness: { authoritativeAt: Date.now() } },
});

const PROBE = `(() => {
  const ids = ['status', 'hpText', 'zeny', 'inventoryTotal', 'authError', 'characterSelectError'], shown = {};
  const post = (body) => navigator.sendBeacon('/__report', JSON.stringify(body));
  const scan = () => {
    const seen = [];
    for (const id of ids) {
      const node = document.getElementById(id);
      if (!node) continue;
      const text = node.textContent.trim();
      if (shown[id] !== text) { shown[id] = text; seen.push({ id, text, t: performance.timeOrigin + performance.now() }); }
    }
    if (seen.length) post(seen);
  };
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  addEventListener('error', (e) => post([{ id: 'error', text: String(e.message), t: Date.now() }]));
  addEventListener('unhandledrejection', (e) => post([{ id: 'error', text: String(e.reason), t: Date.now() }]));
  const nativeError = console.error.bind(console);
  console.error = (...args) => { post([{ id: 'error', text: args.map((a) => (a && a.stack) || String(a)).join(' '), t: Date.now() }]); nativeError(...args); };
  setInterval(scan, 50);
  // The page waits on the character select screen; pressing its enter button is what a player does.
  setInterval(() => { const form = document.getElementById('characterSelectForm'); if (form && !form.classList.contains('hidden') && !window.__entered) { window.__entered = true; form.requestSubmit(); } }, 200);
  post([{ id: 'probe', text: 'up', t: Date.now() }]);
})();`;

export async function measure({ rounds = 8, log = () => {} } = {}) {
  if (!CHROME) throw new Error('no Chrome');
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: Date.now });
  transport.up(true);
  const broker = new StateSseBroker({ relay, heartbeatMs: 600_000, changeCheckMs: 600_000, log: () => {}, loadState: async () => ({ status: 200, body: stateBody() }) });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const reports = [];
  let roAssets = null;
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    const path = decodeURIComponent(url.pathname);
    if (process.env.G211_DEBUG) console.error('REQ', request.method, request.url);
    const json = (body, status = 200) => { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(body)); };
    if (path === '/__report') {
      let text = '';
      request.on('data', (chunk) => { text += chunk; });
      request.on('end', () => { try { reports.push(...JSON.parse(text)); } catch {} response.writeHead(204); response.end(); });
      return;
    }
    if (path === '/__probe.js') { response.writeHead(200, { 'content-type': 'text/javascript' }); response.end(PROBE); return; }
    if (path === '/api/state-stream') {
      broker.subscribe({ request, response, accountId: 1, characterId: CID, optIn: url.searchParams.get('delta') === '1', token: url.searchParams.get('token'), query: url.search, headers: request.headers });
      return;
    }
    if (path.startsWith('/api/')) {
      if (path === '/api/session') return json({ account, character, equipment: [], discord: { configured: false }, webExperienceTelemetry: { enabled: false, eligible: false } });
      if (path === '/api/state') return json(stateBody());
      if (path === '/api/health') return json({ ok: true });
      if (path === '/api/ro-assets') return json(roAssets ??= getRoAssetPublicSnapshot());
      if (path === '/api/preferences') return json({ preferences: {} });
      if (request.method !== 'GET') return json({ ok: true });
      return json({});
    }
    const rel = normalize(path === '/' ? 'index.html' : path.replace(/^\/+/, ''));
    const file = join(WEB, rel);
    if (!file.startsWith(WEB) || rel.split(sep).includes('..') || !existsSync(file)) { response.writeHead(404); response.end(); return; }
    let body = readFileSync(file);
    if (rel === 'index.html') body = Buffer.from(body.toString('utf8').replace('</body>', '<script src="/__probe.js"></script></body>'));
    response.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    response.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  if (port === 8788) throw new Error('refusing port 8788');
  const dir = mkdtempSync(join(tmpdir(), 'g211-real-dash-'));
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', `--user-data-dir=${join(dir, 'profile')}`, `http://127.0.0.1:${port}/`], { stdio: 'ignore', windowsHide: true });
  log('fixture started: ' + JSON.stringify({ serverPid: process.pid, chromePid: chrome.pid, port, dir, tmp: tmpdir() }));
  const result = { rounds, port, samples: { label: [], hp: [], zeny: [], items: [] }, errors: [] };
  try {
    for (let i = 0; i < 600 && !broker.viewers.size; i += 1) await sleep(25);
    if (!broker.viewers.size) throw new Error('the real page never subscribed to /api/state-stream; reports: ' + JSON.stringify(reports.slice(-12)));
    const mirror = { phase: 'AUTO_FARM', mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 10 }, hp: [90, 100], sp: [50, 60], zeny: 1000, weight: [700, 2000], x: 100, y: 100, inv: { gen: 1, d: baseInventory.map((entry) => ({ i: entry.inventoryIndex, id: entry.itemId, n: entry.amount })) } };
    log('page subscribed');
    transport.emit(full(1, mirror, 'e1', CID));
    const text = (id) => [...reports].reverse().find((r) => r.id === id)?.text;
    for (let i = 0; i < 400 && !(text('status') === '掛機中' && /90/.test(text('hpText') ?? '')); i += 1) await sleep(25);
    if (text('status') !== '掛機中') throw new Error('the real page did not render the pushed full; reports: ' + JSON.stringify(reports.slice(-10)));
    log('full rendered: ' + JSON.stringify(reports.filter((r) => r.id !== 'probe').slice(-6)));
    log('page errors so far: ' + JSON.stringify(reports.filter((r) => r.id === 'error').slice(0, 4)));
    await sleep(500);
    let seq = 1;
    const digits = (value) => String(value ?? '').replace(/[^0-9]/g, '');
    const push = async (field, id, f, matches) => {
      seq += 1;
      const emittedAt = Date.now();
      transport.emit(delta(seq, f, 'e1', CID));
      for (let i = 0; i < 600; i += 1) {
        const hit = reports.find((r) => r.id === id && r.t >= emittedAt - 20 && matches(r.text));
        if (hit) { result.samples[field].push(Math.max(0, hit.t - emittedAt)); return; }
        await sleep(2);
      }
      result.samples[field].push(Infinity);
    };
    const phases = ['IDLE', 'AUTO_FARM'];
    let kinds = baseInventory.length;
    const inv = baseInventory.map((entry) => ({ i: entry.inventoryIndex, id: entry.itemId, n: entry.amount }));
    for (let round = 0; round < rounds; round += 1) {
      const phase = phases[round % 2];
      await push('label', 'status', { phase }, (t) => t === (phase === 'IDLE' ? '待機中' : '掛機中'));
      await sleep(60);
      const hp = 80 - round;
      await push('hp', 'hpText', { hp: [hp, 100] }, (t) => digits(t).startsWith(String(hp)));
      await sleep(60);
      const zeny = 2000 + round * 7;
      await push('zeny', 'zeny', { zeny }, (t) => digits(t) === String(zeny));
      await sleep(60);
      kinds += 1;
      inv.push({ i: kinds, id: 600 + kinds, n: 1 });
      await push('items', 'inventoryTotal', { inv: { gen: round + 2, d: [{ i: kinds, id: 600 + kinds, n: 1 }] } }, (t) => digits(t) === String(kinds));
      await sleep(120);
    }
    result.errors = reports.filter((r) => r.id === 'error').map((r) => r.text).slice(0, 5);
  } finally {
    chrome.kill();
    for (const viewer of [...broker.viewers]) broker.close(viewer);
    relay.stop();
    server.close();
    server.closeAllConnections?.();
    await sleep(300);
    try { rmSync(dir, { recursive: true, force: true }); log('temp dir cleaned: ' + dir); } catch { log('temp dir cleanup failed: ' + dir); }
    log('fixture closed: ' + JSON.stringify({ chromePid: chrome.pid, port, serverListening: server.listening, chromeExitCode: chrome.exitCode, chromeSignalCode: chrome.signalCode }));
  }
  const stats = (values) => { const s = [...values].sort((a, b) => a - b); return { n: s.length, p50: s[Math.floor((s.length - 1) * 0.5)], max: s.at(-1) }; };
  result.stats = Object.fromEntries(Object.entries(result.samples).map(([field, values]) => [field, stats(values)]));
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const rounds = Number(process.argv[process.argv.indexOf('--rounds') + 1]) || 8;
  const result = await measure({ rounds, log: console.error });
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`real dashboard (index.html/app.js unmodified) in headless Chrome, port ${result.port}, ${rounds} rounds, publish -> DOM text change (ms)`);
    for (const [field, s] of Object.entries(result.stats)) console.log(`  ${field.padEnd(6)} n=${s.n} p50=${s.p50} max=${s.max}`);
    if (result.errors.length) console.log('  page errors:', result.errors.join(' | '));
  }
  process.exit(0);
}
