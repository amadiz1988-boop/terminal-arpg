// Local HTTP fixture executing production source functions and startup timers.
// No import of dashboard.mjs: that file performs startup DDL and reads secrets.
import { commandGate } from './command-gate-runtime.mjs';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

const root = process.env.G271_SOURCE_ROOT;
const port = Number(process.env.RO_DASHBOARD_PORT);
if (!root || !port || port === 8788) throw new Error('ISOLATED_FIXTURE_REQUIRED');
const { createDashboardDatabase } = await import(pathToFileURL(join(root, 'ops/ro-stack/dashboard-db.mjs')));
const background = await import(pathToFileURL(join(root, 'ops/ro-stack/dashboard-background.mjs')));
const logged = [];
const writeError = console.error.bind(console);
console.error = (message) => { logged.push(String(message)); writeError(message); };
background.installUnhandledRejectionLogging();
const source = readFileSync(join(root, 'ops/ro-stack/dashboard.mjs'), 'utf8').replace(/\r\n/g, '\n');
function definition(name) {
  const start = source.indexOf(`async function ${name}(`);
  if (start < 0) throw new Error('SOURCE_FUNCTION_MISSING');
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
const db = createDashboardDatabase({ host: '127.0.0.1', port: 1, user: 'fixture', password: 'fixture',
  database: 'test_g271', poolSize: 1, queueLimit: 2, acquireTimeoutMs: 120 });
// Occupy mysql2's real pool accounting without opening a socket.
db.pool.pool._allConnections.push({});
let queries = 0;
let rejected = 0;
const context = {
  ...background, console, URL, performance, process, commandGate,
  port, host: '127.0.0.1', isolatedTestMode: false, isolatedLatencyTrace: false,
  publicHealthCache: { at: 0, value: null, pending: null },
  testPort: async () => false, // Do not probe any canonical game/DB ports.
  async sql(statement) {
    queries++;
    try { return await db.queryText(statement); } catch (error) { rejected++; throw error; }
  },
  agentStateSchemaUnavailable: () => false,
  reconcilePersistedRelocations: async () => {}, reconcileRelocations: async () => {},
  reconcileNoviceOnboarding: async () => {}, reconcileDirectAutoFarm: async () => {},
  reconcileAutomationWorkers: async () => {}, restoreAutomationWorkers: async () => {},
  recordRequestMetric() {}, metricDomain: () => 'fixture',
  petRouteDisabled: () => false, discordRouteHandler: async () => false, googleRouteHandler: async () => false,
  mutationOriginAllowed: () => true, mutationMethods: new Set(['POST', 'PUT', 'DELETE']),
  handleAdminFixtureNavigationRequest: async () => false, handleAdminTestFixtureCommand: async () => false,
  handleCrSupplyConfigTest: async () => false,
  json(response, status, body) { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); },
  httpErrorStatus: () => 500, codedErrorBody: () => ({ error: 'fixture_request_failed' }),
  HttpError: Error, publicErrorMessage: () => 'fixture_request_failed',
};
runInNewContext(['serviceHealth', 'publicWorldHealth', 'reconcileDeferredFarmRestores', 'handleDashboardRequest']
  .map(definition).join('\n'), context);
const server = createServer(async (request, response) => {
  if (request.url === '/fixture/stats') return context.json(response, 200, {
    pid: process.pid, queries, rejected, logged, queued: db.pool.pool._connectionQueue.length,
    pool: db.config, uptimeSeconds: process.uptime(),
  });
  if (request.url === '/fixture/exhaust') {
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => context.sql('SELECT 1')));
    // Also exercise the process-level last-resort handler using a real rejection.
    void Promise.reject(new Error('Queue limit reached.'));
    return context.json(response, 200, { rejected: results.filter((r) => r.status === 'rejected').length });
  }
  await context.handleDashboardRequest(request, response);
});
context.dashboardServer = server;
runInNewContext(source.slice(source.indexOf('dashboardServer.listen(port, host,')), context);
