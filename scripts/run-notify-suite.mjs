import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

// Keep the existing commands/arguments in order, but never hand the long file list to cmd.exe.
export const stages = JSON.parse(readFileSync(new URL('./notify-suite.json', import.meta.url), 'utf8'));
// One-line stage label for the NOTIFY-STAGE log line: the program plus its first script/test file (long file lists are cut).
export function describeStage(program, args) {
  const files = args.filter(arg => /\.m?[jt]s$/.test(arg));
  const rest = files.length ? `${files[0]}${files.length > 1 ? ` (+${files.length - 1} files)` : ''}` : args.join(' ').slice(0, 80);
  return `${program} ${rest}`.replace(/\s+/g, ' ').trim();
}
export function runNotifySuite(commands = stages) {
  // Node isolates test files; give this invocation alone a shared compiled-content cache.
  const cache = mkdtempSync(join(tmpdir(), 'notify-analysis-'));
  const env = {...process.env, HANDLER_NATIVE_WAIT_CACHE_DIR: cache};
  try {
    // Never short-circuit: a red stage must not hide later stages (a PR's new red behind a baseline red, 11/03 #529).
    const failures = [];
    for (const [program, ...args] of commands) {
      const npm = program === 'npm';
      const windows = npm && process.platform === 'win32';
      const file = windows ? process.env.ComSpec ?? 'cmd.exe' : npm ? 'npm' : process.execPath;
      const nodeTest = !npm && (args.includes('--test') || args.some(arg => /(?:^|[\\/])test-[^\\/]+\.mjs$/.test(arg)));
      const bounded = nodeTest ? [
        '--import', new URL('./lib/resource-deadline.mjs', import.meta.url).href,
        ...(!args.some(arg => arg.startsWith('--test-timeout=')) ? ['--test-timeout=120000'] : []),
        ...args,
      ] : args;
      const argv = windows ? ['/d', '/s', '/c', `npm ${args.join(' ')}`] : bounded;
      const result = spawnSync(file, argv, {stdio: 'inherit', windowsHide: true, env});
      if (result.error) console.error(result.error);
      const rc = result.error ? 1 : result.status ?? 1;
      const line = `NOTIFY-STAGE ${rc === 0 ? 'PASS' : 'FAIL'} ${rc} ${describeStage(program, args)}`;
      console.log(line);
      if (rc !== 0) failures.push({rc, line});
    }
    console.log(`NOTIFY-SUMMARY failed=${failures.length} stages=${commands.length}`);
    for (const failure of failures) console.log(failure.line);
    return failures[0]?.rc ?? 0;
  } finally {rmSync(cache, {recursive: true, force: true});}
}

// CI lanes: `--shard i/n` runs the i-th of n contiguous slices of the same stage list. Every stage lands in exactly one
// slice, in order; the slice only decides which job runs it, never which stages run. n=3 isolates the serial Native-wait
// lane (the heaviest single stage, --test-concurrency=1) so it runs beside the rest instead of behind it.
// n=2 (the two test lanes) cuts by historical duration when scripts/notify-stage-durations.json is usable, so lane a
// (notify 1/2 + vitest 2/2) and lane b (notify 2/2 + vitest 1/2) land close together. The long --test-concurrency=2
// list is already two stages in notify-suite.json (per-file durations from the generator); this cut only picks the
// stage boundary. A missing or unusable durations file keeps the count cut below; CI must not fail closed on it.
const SERIAL_LANE = 'scripts/test-check-no-handler-native-wait.mjs';
const DURATION_FILE = new URL('./notify-stage-durations.json', import.meta.url);
// Fallback only. ci.yml pairs notify 1/2 with vitest shard 2/2 and notify 2/2 with shard 1/2.
// The durations file stores those two step walls; this pair is the local measurement used when the file has no pair.
export const VITEST_PAIRED_SECONDS = Object.freeze([353, 186]);
export function vitestExtrasFromTable(table) {
  const shards = table?.vitestShardSeconds;
  const paired = shards && typeof shards === 'object' && !Array.isArray(shards) ? [shards['2/2'], shards['1/2']] : null;
  if (paired && paired.every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)) return paired;
  return VITEST_PAIRED_SECONDS;
}
export function reportDurationFallback(path, env = process.env, sink = console) {
  const message = `notify durations unavailable, count split fallback: ${path}`;
  sink.warn(message);
  if (env?.GITHUB_ACTIONS) sink.log(`::warning::${message}`);
}
export function parseShard(argv) {
  const at = argv.findIndex(arg => arg === '--shard' || arg.startsWith('--shard='));
  if (at < 0) { if (argv.length) throw new Error(`unknown notify argument: ${argv[0]}`); return null; }
  const value = argv[at].includes('=') ? argv[at].slice(argv[at].indexOf('=') + 1) : argv[at + 1];
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value ?? '');
  if (!match || Number(match[1]) > Number(match[2]) || Number(match[2]) > 3) throw new Error(`invalid --shard "${value}" (want i/n, n<=3)`);
  return {index: Number(match[1]), count: Number(match[2])};
}
export function medianSeconds(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(median * 1000) / 1000;
}
export function stableStageLabel(label) {
  return String(label).replace(/ \(\+\d+ files\)$/, '');
}
export function sameStageLabel(left, right) {
  return left === right || stableStageLabel(left) === stableStageLabel(right);
}
export function normalizeDurationTable(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const source = data.stages;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const cleaned = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof key !== 'string' || key.trim() === '') continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
    cleaned[key] = value;
  }
  const values = Object.values(cleaned);
  if (values.length === 0) return null;
  const shards = data.vitestShardSeconds;
  const vitestPair = shards && typeof shards === 'object' && !Array.isArray(shards) ? [shards['2/2'], shards['1/2']] : null;
  const vitestShardSeconds = vitestPair && vitestPair.every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)
    ? {'1/2': shards['1/2'], '2/2': shards['2/2']}
    : null;
  return {
    stages: cleaned,
    medianSeconds: medianSeconds(values),
    sourceRunIds: Array.isArray(data.sourceRunIds) ? data.sourceRunIds : [],
    generatedAt: typeof data.generatedAt === 'string' ? data.generatedAt : null,
    ...(vitestShardSeconds ? {vitestShardSeconds} : {}),
  };
}
function readDurationTable(path) {
  try {
    const text = readFileSync(path, 'utf8');
    const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const table = normalizeDurationTable(JSON.parse(body));
    if (!table) reportDurationFallback(path);
    return table;
  } catch {
    reportDurationFallback(path);
    return null;
  }
}
let cachedDefault;
function defaultDurationTable() {
  if (cachedDefault !== undefined) return cachedDefault;
  const path = fileURLToPath(DURATION_FILE);
  cachedDefault = readDurationTable(path);
  return cachedDefault;
}
function resolveDurationTable(options) {
  if (Object.hasOwn(options, 'durations')) return normalizeDurationTable(options.durations);
  if (Object.hasOwn(options, 'durationsPath')) return readDurationTable(options.durationsPath);
  return defaultDurationTable();
}
export function stageWeightDetail(command, table) {
  const label = describeStage(command[0], command.slice(1));
  const known = table.stages[label];
  if (typeof known === 'number' && Number.isFinite(known)) return {label, seconds: known, source: 'exact'};
  const stable = stableStageLabel(label);
  const hits = Object.entries(table.stages).filter(([key, value]) =>
    stableStageLabel(key) === stable && typeof value === 'number' && Number.isFinite(value));
  if (hits.length === 1) return {label, seconds: hits[0][1], source: 'stable'};
  return {label, seconds: table.medianSeconds, source: 'median'};
}
export function stageWeight(command, table) {
  return stageWeightDetail(command, table).seconds;
}
function sumWeights(weights, from, to) {
  let total = 0;
  for (let index = from; index < to; index += 1) total += weights[index];
  return total;
}
// Contiguous optimum for two lanes. pytest-split's duration_based_chunks greedily cuts at total/n; that target is
// wrong here because vitest shard 2/2 is pinned to notify 1/2 and shard 1/2 to notify 2/2. Scanning every
// boundary is still O(n), keeps order, and picks one deterministic cut (smaller gap, then the earlier boundary).
export function chooseContiguousCut(weights, extras = VITEST_PAIRED_SECONDS) {
  if (weights.length < 2) return null;
  const prefix = [0];
  for (const weight of weights) prefix.push(prefix[prefix.length - 1] + weight);
  const total = prefix[prefix.length - 1];
  const leftExtra = extras[0] ?? 0;
  const rightExtra = extras[1] ?? 0;
  let best = null;
  for (let cut = 1; cut < weights.length; cut += 1) {
    const left = prefix[cut] + leftExtra;
    const right = total - prefix[cut] + rightExtra;
    const gapMs = Math.round(Math.abs(left - right) * 1000);
    if (!best || gapMs < best.gapMs) best = {k: cut, gapMs, left, right};
  }
  return best;
}
export function shardStagesByCount(all, index, count) {
  const serial = all.findIndex(args => args.includes(SERIAL_LANE));
  const cuts = serial >= 0 ? [serial, serial + 1] : [Math.ceil(all.length / 3), Math.ceil(2 * all.length / 3)];
  const bounds = count === 1 ? [0, all.length]
    : count === 2 ? [0, serial >= 0 ? serial : Math.ceil(all.length / 2), all.length]
    : [0, ...cuts, all.length];
  return all.slice(bounds[index - 1], bounds[index]);
}
export function planNotifyLanes(commands, options = {}) {
  const table = resolveDurationTable(options);
  if (!table) return null;
  const details = commands.map(command => stageWeightDetail(command, table));
  const weights = details.map(detail => detail.seconds);
  const extras = options.extras ?? vitestExtrasFromTable(table);
  const chosen = chooseContiguousCut(weights, extras);
  const serial = commands.findIndex(args => args.includes(SERIAL_LANE));
  const countCut = serial >= 0 ? serial : Math.ceil(commands.length / 2);
  const cut = Number.isInteger(options.cut) ? options.cut : (chosen?.k ?? countCut);
  const notify = [sumWeights(weights, 0, cut), sumWeights(weights, cut, weights.length)];
  const lanes = [notify[0] + (extras[0] ?? 0), notify[1] + (extras[1] ?? 0)];
  return {
    cut, countCut, durationCut: chosen?.k ?? null, notify, vitest: [...extras],
    lanes, gapSeconds: Math.abs(lanes[0] - lanes[1]), details,
  };
}
export function shardStages(all, index, count, options = {}) {
  // n=3 stays the serial-isolation cut: that shard count exists to peel off the concurrency=1 lane, and the
  // existing lane test locks that shape. The two CI lanes are n=2.
  if (count !== 2 || all.length < 2) return shardStagesByCount(all, index, count);
  const table = resolveDurationTable(options);
  if (!table) return shardStagesByCount(all, index, count);
  const weights = all.map(command => stageWeight(command, table));
  const chosen = chooseContiguousCut(weights, options.extras ?? vitestExtrasFromTable(table));
  if (!chosen) return shardStagesByCount(all, index, count);
  const bounds = [0, chosen.k, all.length];
  return all.slice(bounds[index - 1], bounds[index]);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const shard = parseShard(process.argv.slice(2));
  // ci.yml sets this only when scripts/ci-skip-decision.mjs classified the PR as assets-only (no code changed).
  if (process.env.G211_CI_SKIP_NOTIFY === '1') {
    console.log('notify skipped: CI change mode=assets (only assets/data changed; npm test still runs)');
    process.exit(0);
  }
  if (shard) console.log(`notify shard ${shard.index}/${shard.count}: ${shardStages(stages, shard.index, shard.count).length} of ${stages.length} stages`);
  process.exitCode = runNotifySuite(shard ? shardStages(stages, shard.index, shard.count) : stages);
}
