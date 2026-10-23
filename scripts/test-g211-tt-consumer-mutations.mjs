// G8L-211: reproducible Native-contract consumer mutations; never edits repository files.
// Run: node --max-old-space-size=512 scripts/test-g211-tt-consumer-mutations.mjs [--json <evidence.json>]
// NATIVE_REPO / NATIVE_REF are inherited, not replaced with a developer's local checkout.
// G211_TT_MIN_FREE_GIB defaults conservatively to 6.4; use 3 only when COMMON-RULES permits it.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { freemem } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { mutationResult } from './lib/g211-tt/mutation-results.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values } = parseArgs({ options: { json: { type: 'string' } } });
const evidence = values.json && resolve(values.json);
const minFreeGiB = Number(process.env.G211_TT_MIN_FREE_GIB ?? 6.4);
if (!Number.isFinite(minFreeGiB) || minFreeGiB < 3) throw new Error('MEMORY_FLOOR: must be at least 3 GiB');
const specs = [
  { id: 'T1', file: 'scripts/lib/g211-tt/c1-measure.mjs', from: "['codes', 'pushOnly', 'admission']", to: "['codes', 'pushOnly']", suite: 'reasons', expect: 'C1_TEXT: allCodes must include admission' },
  { id: 'T2', file: 'scripts/lib/g211-tt/c1-measure.mjs', from: "['codes', 'pushOnly', 'admission']", to: "['admission', 'pushOnly', 'codes']", suite: 'reasons', expect: 'C1_TEXT: allCodes must include admission' },
  { id: 'T3', file: 'scripts/lib/g211-tt/c1-measure.mjs', from: 'audience: entry.audience', to: "audience: code === code.toUpperCase() ? 'player' : 'test'", suite: 'reasons', expect: 'C1_TEXT: allCodes must include admission' },
  { id: 'T4', file: 'scripts/lib/g211-tt/c1-measure.mjs', from: 'if (!codes.has(code)) codes.set', to: 'codes.set', suite: 'reasons', expect: 'C1_TEXT: allCodes must include admission' },
  { id: 'T5', file: 'scripts/lib/g211-tt/c1-measure.mjs', from: "pushOnly: section === 'pushOnly'", to: 'pushOnly: false', suite: 'reasons', expect: 'C1_TEXT: allCodes must include admission' },
  { id: 'T6', file: 'scripts/lib/g211-tt/c1-measure.mjs', from: 'return [...codes.values()];', to: 'return [...codes.values(), ...codes.values()];', suite: 'reasons', expect: 'C1_TEXT: allCodes must include admission' },
  { id: 'T7', file: 'scripts/lib/g211-tt/reason-text.mjs', from: 'return ReasonText.known(code, context);', to: 'return ReasonText.text(code, context);', suite: 'reasons', expect: 'C1 helper uses only the actual generated ReasonText' },
  { id: 'T8', file: 'ops/ro-stack/dashboard/state-apply.js', from: "    closedThrough: 'command_seq closure watermark for the command bus; no drawn cell',", to: '', suite: 'fields', expect: 'B1_UNMAPPED:closedThrough' },
  { id: 'T9', file: 'ops/ro-stack/dashboard/state-apply.js', from: "    dest: 'N-NEXTDEST supply journey destination metadata; no independent screen cell (current location comes from map/x/y)',", to: '', suite: 'fields', expect: 'B1_UNMAPPED:dest' },
  { id: 'T10', file: 'ops/ro-stack/dashboard/command-outcome.mjs', from: 'export const UNCERTAIN_REASONS = ReasonText.UNCERTAIN;', to: "export const UNCERTAIN_REASONS = new Set([...ReasonText.UNCERTAIN].filter(code => code !== 'WORLD_MAP_TELEPORT_RESULT_UNKNOWN'));", suite: 'reasons', expect: 'C4_KIND:outcome lacks uncertain WORLD_MAP_TELEPORT_RESULT_UNKNOWN' },
  { id: 'T11', file: 'ops/ro-stack/dashboard/state-delta.js', from: 'root.ReasonText = ReasonText;', to: "root.ReasonText = { ...ReasonText, UNCERTAIN: new Set([...ReasonText.UNCERTAIN].filter(code => code !== 'WORLD_MAP_TELEPORT_RESULT_UNKNOWN')) };", suite: 'reasons', expect: 'C4_KIND:delta lacks uncertain WORLD_MAP_TELEPORT_RESULT_UNKNOWN' },
  { id: 'T12', file: 'scripts/g211-tt/registers.mjs', from: 'export const PENDING = Object.freeze([', to: "export const PENDING = Object.freeze([\n  Object.freeze({ file: 'notify-fields.json', owner: 'TT-N', until: '2026-10-30' }),", suite: 'ratchet', expect: 'STALE_LEGACY:remove pending entries that are now pinned' },
  { id: 'T13', file: 'scripts/g211-tt/registers.mjs', from: 'export const CODE_GROUPS = Object.freeze([', to: "export const CODE_GROUPS = Object.freeze([\n  Object.freeze({ scope: 'admission-codes', owner: 'TT-N', status: 'legacy', until: '2026-10-29', legacy: Object.freeze(['admission-section-pending']) }),", suite: 'reasons', expect: 'legacy groups: synced admission and fixed C1/C4 are retired' },
  { id: 'T14', file: 'scripts/g211-tt/registers.mjs', from: 'export const CODE_GROUPS = Object.freeze([', to: "export const CODE_GROUPS = Object.freeze([\n  Object.freeze({ scope: 'c4-classification', owner: 'W-RESULT', status: 'legacy', until: '2026-11-10', legacy: Object.freeze(['WORLD_MAP_TELEPORT_RESULT_UNKNOWN']) }),", suite: 'reasons', expect: 'STALE_LEGACY:C4' },
  { id: 'T15', file: 'scripts/g211-tt/registers.mjs', from: 'export const CODE_GROUPS = Object.freeze([', to: "export const CODE_GROUPS = Object.freeze([\n  Object.freeze({ scope: 'c1-player-text', owner: 'W-RESULT', status: 'legacy', until: '2026-11-10', legacy: Object.freeze(['no-single-reason-text']) }),", suite: 'reasons', expect: 'STALE_LEGACY: c1-player-text exists exactly while codes are missing' },
];
const dataModule = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
// Reuse the structured reporter, but only assertion failures may be credited as kills.
// Syntax/load/anchor errors, timeouts, TODOs and skips cannot become mutation evidence.
const report = dataModule(`import reporter from ${JSON.stringify(new URL('./lib/g211-tt/mutation-results.mjs', import.meta.url).href)};
async function* assertions(source) {
  for await (const event of source) {
    if (event.type === 'test:fail') {
      let assertion = false;
      for (let error = event.data.details?.error; error; error = error.cause) {
        if (error.code === 'ERR_ASSERTION' || error.name === 'AssertionError') assertion = true;
      }
      if (!assertion) continue;
    }
    yield event;
  }
}
export default source => reporter(assertions(source));
`);
// A synchronous ESM load hook, plus a read hook for classic scripts read by the real page VM.
const hook = dataModule(`import { registerHooks, syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const spec = JSON.parse(process.env.TT_CONSUMER_MUTATION);
const target = resolve(${JSON.stringify(root)}, spec.file);
function patch(source) {
  const text = String(source).replaceAll('\\r\\n', '\\n');
  if (text.split(spec.from).length !== 2) throw new Error('MUTATION_ANCHOR:' + spec.id);
  return text.replace(spec.from, spec.to);
}
if (spec.file.endsWith('.js')) {
  const original = fs.readFileSync;
  fs.readFileSync = function(path, ...args) {
    const value = original.call(this, path, ...args);
    const name = path instanceof URL ? fileURLToPath(path) : String(path);
    if (resolve(name) !== target) return value;
    const edited = patch(value);
    return Buffer.isBuffer(value) ? Buffer.from(edited) : edited;
  };
  syncBuiltinESMExports();
} else {
  registerHooks({ load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.startsWith('file:') || resolve(fileURLToPath(url)) !== target) return loaded;
    return { ...loaded, source: patch(loaded.source) };
  }});
}
`);
const results = [];
let minFree = Infinity;
function run(spec) {
  const free = freemem() / 2 ** 30;
  minFree = Math.min(minFree, free);
  if (free < minFreeGiB) throw new Error('MEMORY_FLOOR:' + minFreeGiB + ' GiB, actual=' + free);
  const tests = spec ? [spec.suite] : ['fields', 'reasons', 'commands', 'ratchet'];
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=512' };
  delete env.NODE_TEST_CONTEXT;
  delete env.G211_TT_MUTANT;
  delete env.TT_CONSUMER_MUTATION;
  if (spec) env.TT_CONSUMER_MUTATION = JSON.stringify(spec);
  const start = Date.now();
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', ...(spec ? ['--import', hook] : []), '--test', '--test-concurrency=1', '--test-timeout=120000', '--test-reporter=' + report, ...tests.map(s => 'scripts/test-g211-tt-' + s + '.mjs')], { cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
  return { ...mutationResult(result, spec?.expect), exit: result.status, signal: result.signal, error: result.error?.message ?? null, stderr: result.stderr, elapsedMs: Date.now() - start, freeGiBBefore: free, freeGiBAfter: freemem() / 2 ** 30 };
}
function save(completed = false, error) {
  if (evidence) writeFileSync(evidence, JSON.stringify({ completed, error, control: results[0], mutants: results.slice(1), survivorCount: results.slice(1).filter(x => !x.killed).length, minFreeGiBBetweenChildren: minFree, heapMiB: 512, childTimeoutMs: 180000 }, null, 2) + '\n');
}
try {
  const control = run();
  results.push({ id: 'T0', ...control });
  save();
  if (!control.green) throw new Error('CONTROL_RED:' + JSON.stringify(control));
  console.log('T0 CONTROL_GREEN');
  for (const spec of specs) {
    // Drift must stop the run, never count as a kill.
    const source = readFileSync(resolve(root, spec.file), 'utf8').replaceAll('\r\n', '\n');
    if (source.split(spec.from).length !== 2) throw new Error('MUTATION_ANCHOR:' + spec.id);
    const result = { ...spec, ...run(spec) };
    results.push(result);
    save();
    console.log(spec.id + ' ' + (result.killed ? 'KILLED' : 'SURVIVED') + ' ' + result.matched.map(x => x.name).join(' ; '));
  }
  save(true);
  const survivors = results.slice(1).filter(x => !x.killed);
  console.log(specs.length + ' mutants, ' + survivors.length + ' survivors');
  process.exitCode = survivors.length ? 1 : 0;
} catch (error) {
  save(false, error.message);
  console.error(error.message);
  process.exitCode = 1;
}
