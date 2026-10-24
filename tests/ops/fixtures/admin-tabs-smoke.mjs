import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { parse } from 'acorn';

// The tab list is read from the page source. A hand-written list would miss a tab added later.
export function readAdminTabs(source) {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const decl = ast.body.find((node) => node.type === 'VariableDeclaration'
    && node.declarations[0]?.id?.name === 'TABS');
  assert.ok(decl, 'server-ops.js must declare TABS');
  const rows = decl.declarations[0].init?.elements;
  assert.ok(rows?.length, 'TABS must list the tabs');
  return rows.map((node) => {
    assert.equal(node.type, 'ArrayExpression');
    assert.equal(node.elements[0].type, 'Literal');
    return node.elements[0].value;
  });
}

const pageUrl = new URL('../../../ops/ro-stack/dashboard/admin/server-ops.js', import.meta.url);
const tabs = readAdminTabs(readFileSync(pageUrl, 'utf8'));

// One worker per tab: the page module caches its first import, and a fresh process per tab
// starves the rest of the suite. Workers share this process but not its module state.
if (isMainThread) {
  const results = [];
  for (const name of tabs) {
    const started = performance.now();
    const run = await new Promise((resolve) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: name });
      let stdout = '', stderr = '';
      worker.on('message', (message) => { if (message.stream === 'out') stdout += message.text; else stderr += message.text; });
      const timer = setTimeout(() => { worker.terminate(); resolve({ status: 1, stdout, stderr: `${stderr}\ntimeout` }); }, 15_000);
      worker.on('error', (error) => { stderr += error.message; });
      worker.on('exit', (code) => { clearTimeout(timer); resolve({ status: code ?? 1, stdout, stderr }); });
    });
    results.push({ tab: name, status: run.status, ms: Math.round(performance.now() - started),
      stdout: run.stdout.trim(), stderr: run.stderr.trim() });
  }
  const failed = results.filter((row) => row.status !== 0);
  console.log(JSON.stringify({ tabs: results.map((row) => row.tab), failed: failed.length, results }));
  process.exit(failed.length ? 1 : 0);
}

const tab = workerData;
assert.ok(tabs.includes(tab), `unknown tab: ${tab}`);

const activity = { at: 1_700_000_000_000, fromMap: 'prontera', toMap: 'prt_fild08', eventType: 'MONSTER_ATTACK', targetName: '波利' };
const characters = ['QUARANTINED', 'STALE', 'SUPPLY', 'FARM', 'IDLE', 'OFFLINE'].map((name, i) => ({
  charId: i + 1, name, accountId: 100, accountName: 'fixture', classId: 0, jobName: '初學者',
  baseLevel: 1, jobLevel: 1, map: 'prontera', controlOwner: 'SERVER_AGENT', resident: name !== 'OFFLINE',
  freshness: name === 'STALE' ? 'STALE' : 'LIVE', agentMode: name === 'FARM' ? 'AUTO_FARM' : 'PERSISTENT_IDLE',
  ownershipState: name === 'QUARANTINED' ? 'QUARANTINED' : 'OWNED', runtimePhase: name === 'SUPPLY' ? 'SUPPLY' : '',
  activitySourceStatus: 'AVAILABLE', lastMovement: activity, lastCombat: activity,
}));
const status = {
  overallHealth: 'HEALTHY', sampledAt: 1_700_000_000_000, ageMs: 1000, snapshotStatus: 'FRESH', lifecycleState: 'RUNNING',
  connectivity: ['DATABASE', 'LOGIN', 'CHAR', 'MAP', 'PERSISTENT_AGENT', 'DASHBOARD']
    .map((component) => ({ component, processHealth: 'HEALTHY', applicationHealth: 'HEALTHY' })),
  processes: { login: { pid: 1 }, char: { pid: 2 }, map: { pid: 3, workingSetBytes: 1024, privateBytes: 1024 }, dashboard: { pid: 4 } },
  webExperience: { checks: [], readModel: { liveState: 'LIVE', readModelAgeMs: 1000 } },
  hostMetrics: { cpuPercent: 1, memory: { usedBytes: 1024, totalBytes: 2048, usedPercent: 50 } },
};

// Same boundary as tests/ops/fixtures/admin-characters-page.mjs: the page module and its ESM
// imports load for real. Only the DOM and fetch are replaced.
class Element {
  style = {};
  className = '';
  classList = { add() {}, remove() {}, contains() { return false; } };
  dataset = {};
  value = '';
  html = '';
  set textContent(value) { this.html = String(value); }
  set innerHTML(value) { this.html = value; }
  get innerHTML() { return this.html; }
  addEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  matches() { return false; }
}
const dom = new Map();
Object.defineProperty(globalThis, 'document', { value: {
  visibilityState: 'visible',
  getElementById(id) { if (!dom.has(id)) dom.set(id, new Element()); return dom.get(id); },
  querySelector() { return null; },
  querySelectorAll() { return []; },
} });
globalThis.window = new EventTarget();
globalThis.location = { pathname: '/admin/server-ops.html', hash: `#${tab}` };
globalThis.sessionStorage = { getItem: () => 'admin-smoke-session', setItem() {} };

const unhandled = [];
const noteCrash = (kind) => (reason) => unhandled.push(`${kind}:${reason?.message ?? reason}`);
const onException = noteCrash('uncaught');
const onRejection = noteCrash('rejection');
process.on('uncaughtException', onException);
process.on('unhandledRejection', onRejection);

const calls = [];
globalThis.fetch = async (input) => {
  const path = typeof input === 'string' ? input : '';
  calls.push(path);
  const bodies = {
    '/api/admin/server/status': status,
    '/api/internal/health': { onlinePlayers: 0 },
    '/api/admin/characters': { characters },
  };
  assert.ok(path, 'admin page requests must use string paths');
  assert.ok(Object.hasOwn(bodies, path), `unexpected admin request: ${path}`);
  return new Response(JSON.stringify(bodies[path]), { headers: { 'content-type': 'application/json' } });
};

const started = performance.now();
await import(pageUrl.href);
await new Promise((resolve) => setImmediate(resolve));
await new Promise((resolve) => setImmediate(resolve));
const view = dom.get('view');
assert.ok(view && view.html.length > 0, `${tab} rendered nothing`);
process.off('uncaughtException', onException);
process.off('unhandledRejection', onRejection);
if (unhandled.length) parentPort.postMessage({ stream: 'err', text: unhandled.join(' | ') });
else parentPort.postMessage({ stream: 'out', text: JSON.stringify({ tab, requests: calls.length, elapsedMs: performance.now() - started, unhandled: 0, result: 'PASS' }) });
process.exit(unhandled.length ? 1 : 0);
