// In-memory faults exercise the same public projection / DOM behavior; no product file is rewritten.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const app = 'ops/ro-stack/dashboard/app.js';
const delta = 'ops/ro-stack/dashboard/state-delta.js';
const apply = 'ops/ro-stack/dashboard/state-apply.js';
const specs = [
  [delta, 'derived.farmUpMs = f.farm.upMs;', 'derived.farmUpMs = f.farm.upMs / 1000;'],
  [delta, 'derived.pickups = f.farm.pickups;', 'derived.pickups = f.farm.pickups + 1;'],
  [delta, 'Number.isFinite(f.farm.upMs)', 'Boolean(f.farm.upMs)'],
  [delta, 'Number.isFinite(f.farm.pickups)', 'Boolean(f.farm.pickups)'],
  ['ops/ro-stack/dashboard-push-read-model.mjs', 'project({farm: f.farm, stats: f.stats}, id)', 'project({stats: f.stats}, id)'],
  ['ops/ro-stack/dashboard/player-audio.js', 'Number.isFinite(upMs) ? upMs : (end || Date.now()) - s', '(end || Date.now()) - s'],
  [app, 'duration(state.startedAt, state.endedAt, state.derived?.farmUpMs)', 'duration(state.startedAt, state.endedAt)'],
  [app, 'duration(sessionStartedAt, sessionEndedAt, lastState?.derived?.farmUpMs)', 'duration(sessionStartedAt, sessionEndedAt)'],
  [app, 'if (Number.isFinite(state.derived?.pickups)) setLoot(state.derived.pickups);', ''],
  [app, "if (Number.isFinite(deaths)) write('#deaths', deaths);", ''],
  [apply, "'derived.farmUpMs': {cells: ['counters']}", "'derived.farmUpMs': {cells: ['loot']}"],
  [apply, "'derived.pickups': {cells: ['loot']}", "'derived.pickups': {cells: ['counters']}"],
];
const data = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const hook = data(`import {registerHooks, syncBuiltinESMExports} from 'node:module';
import fs from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const [file, from, to] = JSON.parse(process.env.G1W_MUTATION);
const target = resolve(${JSON.stringify(root)}, file);
function patch(source) {
  const text = String(source).replaceAll('\\r\\n', '\\n');
  if (text.split(from).length !== 2) throw new Error('MUTATION_ANCHOR:' + file);
  return text.replace(from, to);
}
const original = fs.readFileSync;
fs.readFileSync = function(path, ...args) {
  const source = original.call(this, path, ...args);
  const name = path instanceof URL ? fileURLToPath(path) : String(path);
  if (resolve(name) !== target) return source;
  const edited = patch(source);
  return Buffer.isBuffer(source) ? Buffer.from(edited) : edited;
};
syncBuiltinESMExports();
registerHooks({load(url, context, nextLoad) {
  const loaded = nextLoad(url, context);
  return url.startsWith('file:') && resolve(fileURLToPath(url)) === target
    ? {...loaded, source: patch(loaded.source)} : loaded;
}});
`);
function run(spec) {
  const free = freemem() / 2 ** 30;
  assert.ok(free >= 4, `RESOURCE_SHORTAGE: ${free.toFixed(2)} GiB free`);
  const env = {...process.env, NODE_OPTIONS: '--max-old-space-size=512'};
  delete env.NODE_TEST_CONTEXT;
  if (spec) env.G1W_MUTATION = JSON.stringify(spec);
  const started = Date.now();
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', ...(spec ? ['--import', hook] : []),
    '--test', '--test-timeout=30000', 'scripts/test-g211-qa-g1w.mjs'],
  {cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 2 ** 20});
  const output = result.stdout + result.stderr;
  assert.ok(!result.error && !result.signal, output + result.error);
  assert.ok(freemem() >= 3 * 2 ** 30, 'RESOURCE_SHORTAGE after child');
  if (!spec) assert.equal(result.status, 0, output);
  else {
    assert.equal(result.status, 1, output);
    assert.match(output, /ERR_ASSERTION|AssertionError/, output);
    assert.doesNotMatch(output, /ReferenceError|SyntaxError|TypeError|MUTATION_ANCHOR|MODULE_NOT_FOUND/, output);
  }
  console.log(`${spec ? 'KILLED ' + spec[1] : 'CONTROL_GREEN'} | ${Date.now() - started} ms | free ${free.toFixed(2)} GiB`);
}
run();
for (const spec of specs) {
  const source = readFileSync(new URL('../' + spec[0], import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(source.split(spec[1]).length, 2, 'unique mutation anchor: ' + spec[1]);
  run(spec);
}
console.log(`${specs.length} mutants, 0 survivors`);
