// G8L-211 W-GATE (queues debt): mutations of the server-source route binding, in memory only (module.registerHooks rewrites the
// loaded source; no file is written). Each mutant must turn scripts/test-g211-wgate-server-source-routes.mjs red on the named test.
// Usage: node --max-old-space-size=2048 scripts/g211-wgate-server-source-mutations.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mutationResult } from './lib/g211-tt/mutation-results.mjs';

const root = new URL('../', import.meta.url);
const GATE = 'ops/ro-stack/command-gate.mjs', TABLE = 'ops/ro-stack/route-table.mjs', SCAN = 'scripts/lib/g211-tt/route-scan.mjs';
const INSIDE = 'W-GATE Q6 gate: inside', START = 'stops the gate from starting', REGISTER = 'W-GATE Q6 register:', SYNTH = 'serverSource register (synthetic)';
const UNKNOWN = 'serverSource register (unregistered id)';
const cases = [
  ['gate-any-server-action', GATE, 'server?.actions ?? []', '[...new Set(SERVER_SOURCES.flatMap(source => source.actions))]', INSIDE],
  ['gate-removed-action-set', GATE, 'if (!scope?.active || !scope.actions.has(action)) return refuse(', 'if (!scope?.active) return refuse(', INSIDE],
  ['gate-unknown-source-accepted', GATE, '!sources.some(source => source.id === row.serverSource)', 'false', START],
  // review M1: the call site, not only the check's body
  ['gate-binding-call-removed', GATE, '  assertServerSourceBindings(routes);\n', '', START],
  ['gate-binding-checks-default-routes', GATE, 'assertServerSourceBindings(routes);', 'assertServerSourceBindings(NON_COMMAND_ROUTES);', START],
  ['gate-injected-routes-ignored', GATE, 'for (const row of [...COMMAND_TABLE, ...routes])', 'for (const row of [...COMMAND_TABLE, ...NON_COMMAND_ROUTES])', START],
  // review m1: an unregistered id is neither coverage nor a valid register entry
  ['scan-unknown-id-covers', SCAN, 'serverSources.includes(entry.serverSource);', "entry.serverSource !== '';", UNKNOWN],
  ['scan-unknown-id-registered', SCAN, 'else if (!serverSources.includes(entry.serverSource)) failures.push(', 'else if (false) failures.push(', UNKNOWN],  ['table-binding-dropped', TABLE, '...(row.serverSource ? { serverSource: row.serverSource } : {}),', '', REGISTER],
  ['scan-stale-accepted', SCAN, 'if (server && !route.sinks.length)', 'if (false)', SYNTH],
  ['scan-shared-source', SCAN, 'else if (sources.has(entry.serverSource))', 'else if (false)', SYNTH],
  ['scan-debt-and-source', SCAN, 'if (entry.queues === true) failures.push(`NOT_COMMAND_SERVER_SOURCE:', 'if (false) failures.push(`NOT_COMMAND_SERVER_SOURCE:', SYNTH],
  ['scan-read-and-source', SCAN, 'if ((entry.reviewedSinks ?? []).length) failures.push(`NOT_COMMAND_SERVER_SOURCE:', 'if (false) failures.push(`NOT_COMMAND_SERVER_SOURCE:', SYNTH],
  ['scan-empty-source', SCAN, "if (typeof entry.serverSource !== 'string' || !entry.serverSource)", 'if (false)', SYNTH],
  ['scan-covers-any-entry', SCAN, "const server = typeof entry.serverSource === 'string' && serverSources.includes(entry.serverSource);", 'const server = true;', SYNTH],
];
// The hook runs inside the test process: it rewrites exactly one seam of one module as it is loaded.
const hook = `import { registerHooks } from 'node:module';
const m = JSON.parse(process.env.G211_WGATE_MUTANT);
registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith('/' + m.file)) return result;
  const text = String(result.source);
  if (text.split(m.before).length !== 2) throw new Error('MUTATION_SEAM_MISSING:' + m.id);
  return { ...result, source: text.replace(m.before, () => m.after) };
} });`;
const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=2048' };
delete env.NODE_TEST_CONTEXT;
const run = mutant => spawnSync(process.execPath, ['--max-old-space-size=2048', '--import', 'data:text/javascript,' + encodeURIComponent(hook),
  '--test', '--test-concurrency=1', '--test-timeout=120000', '--test-reporter=' + new URL('./lib/g211-tt/mutation-results.mjs', import.meta.url).href,
  fileURLToPath(new URL('scripts/test-g211-wgate-server-source-routes.mjs', root))],
{ cwd: fileURLToPath(root), encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024, env: { ...env, G211_WGATE_MUTANT: JSON.stringify(mutant) } });

const control = mutationResult(run({ id: 'control', file: 'no-such-module.mjs', before: '', after: '' }), null);
assert.ok(control.green, JSON.stringify(control));
const results = [];
for (const [id, file, before, after, target] of cases) {
  assert.equal(readFileSync(new URL(file, root), 'utf8').split(before).length, 2, `mutation seam must occur exactly once: ${id}`);
  const result = mutationResult(run({ id, file, before, after }), target);
  results.push({ id, killed: result.killed, matched: result.matched.map(entry => entry.name) });
  console.log(JSON.stringify(results.at(-1)));
}
const survived = results.filter(result => !result.killed);
console.log(JSON.stringify({ total: results.length, killed: results.length - survived.length, survived: survived.map(result => result.id) }));
if (survived.length) process.exitCode = 1;
