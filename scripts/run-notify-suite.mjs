import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

import {
  chooseContiguousCut, describeStage, loadNotifySuite, medianSeconds, SERIAL_FILE, stableStageLabel, stageWeightDetail,
  VITEST_PAIRED_SECONDS, vitestExtrasFromTable,
} from './lib/notify-suite-plan.mjs';

export {chooseContiguousCut, describeStage, medianSeconds, stableStageLabel, stageWeightDetail, VITEST_PAIRED_SECONDS, vitestExtrasFromTable};
// The suite declaration (scripts/notify-suite + .json) lists the stable stages only; the parallel members (scripts/notify-suite.d/)
// and the two duration bins are resolved here, deterministically, on every load. Never hand the long file list to cmd.exe.
export const stages = loadNotifySuite().commands;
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
// list is already two derived stages (lib/notify-suite-plan.mjs packs scripts/notify-suite.d members by per-file durations); this cut only picks the
// stage boundary. A missing or unusable durations file keeps the count cut below; CI must not fail closed on it.
const SERIAL_LANE = SERIAL_FILE;
const DURATION_FILE = new URL('./notify-stage-durations.json', import.meta.url);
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
export function stageWeight(command, table) {
  return stageWeightDetail(command, table).seconds;
}
function sumWeights(weights, from, to) {
  let total = 0;
  for (let index = from; index < to; index += 1) total += weights[index];
  return total;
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
  if (shard) console.log(`notify shard ${shard.index}/${shard.count}: ${shardStages(stages, shard.index, shard.count).length} of ${stages.length} stages`);
  process.exitCode = runNotifySuite(shard ? shardStages(stages, shard.index, shard.count) : stages);
}
