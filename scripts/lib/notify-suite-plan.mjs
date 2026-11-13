import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// Notify suite planning. The committed declaration (scripts/notify-suite.json) lists only the stable stages and ONE
// parallel placeholder stage with no files; the parallel members are one small file each in scripts/notify-suite.d/.
// The two --test-concurrency=2 bins are derived here, at run time, from the member set + scripts/notify-stage-durations.json,
// so two branches that each add a test never touch the same line (same idea as rAthena's db/import overlay and
// Bazel/Gradle: declared inputs are committed, derived layout is computed, never stored).
export const SERIAL_FILE = 'scripts/test-check-no-handler-native-wait.mjs';
export const PARALLEL_STAGE = 'parallel';
export const DEFAULT_SUITE_PATH = fileURLToPath(new URL('../notify-suite.json', import.meta.url));
export const DEFAULT_REGISTRY_DIR = fileURLToPath(new URL('../notify-suite.d/', import.meta.url));
export const DEFAULT_DURATIONS_PATH = fileURLToPath(new URL('../notify-stage-durations.json', import.meta.url));
// Fallback only. ci.yml pairs notify 1/2 with vitest shard 2/2 and notify 2/2 with shard 1/2.
export const VITEST_PAIRED_SECONDS = Object.freeze([353, 186]);

export function describeStage(program, args) {
  const files = args.filter(arg => /\.m?[jt]s$/.test(arg));
  const rest = files.length ? `${files[0]}${files.length > 1 ? ` (+${files.length - 1} files)` : ''}` : args.join(' ').slice(0, 80);
  return `${program} ${rest}`.replace(/\s+/g, ' ').trim();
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
export function vitestExtrasFromTable(table) {
  const shards = table?.vitestShardSeconds;
  const paired = shards && typeof shards === 'object' && !Array.isArray(shards) ? [shards['2/2'], shards['1/2']] : null;
  if (paired && paired.every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)) return paired;
  return VITEST_PAIRED_SECONDS;
}
// The two derived bins are fresh arrays each load; their wall seconds come from the per-file table, not from a stage label
// (a label changes whenever a new first file or a new file count lands in the bin).
const BIN_WALLS = new WeakMap();
export function stageWeightDetail(command, table) {
  const label = describeStage(command[0], command.slice(1));
  const known = table.stages[label];
  if (typeof known === 'number' && Number.isFinite(known)) return {label, seconds: known, source: 'exact'};
  const stable = stableStageLabel(label);
  const hits = Object.entries(table.stages).filter(([key, value]) =>
    stableStageLabel(key) === stable && typeof value === 'number' && Number.isFinite(value));
  if (hits.length === 1) return {label, seconds: hits[0][1], source: 'stable'};
  const wall = BIN_WALLS.get(command);
  if (typeof wall === 'number') return {label, seconds: wall, source: 'bin'};
  return {label, seconds: table.medianSeconds, source: 'median'};
}
// Contiguous optimum for two lanes (see run-notify-suite.mjs): smaller gap wins, then the earlier boundary.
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

export function byText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
export function isParallelStage(command) {
  return Array.isArray(command) && command.includes('--test-concurrency=2');
}
export function isSerialStage(command) {
  return Array.isArray(command) && command.includes('--test-concurrency=1') && command.includes(SERIAL_FILE);
}
export function commandFiles(command) {
  return command.filter(arg => typeof arg === 'string' && arg.endsWith('.mjs'));
}
function commandPrefix(command) {
  const files = new Set(commandFiles(command));
  return command.filter(arg => !files.has(arg));
}
export function weightTableOf(stageSeconds) {
  const values = Object.values(stageSeconds);
  return {stages: stageSeconds, medianSeconds: values.length ? medianSeconds(values) : 0};
}
export function fileDurationTable(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const source = data.files;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const cleaned = {};
  for (const [key, value] of Object.entries(source)) {
    const file = String(key).replace(/\\/g, '/');
    if (!file.startsWith('scripts/') || file.includes('..')) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
    cleaned[file] = value;
  }
  const values = Object.values(cleaned);
  if (values.length === 0) return null;
  return {files: cleaned, medianSeconds: medianSeconds(values)};
}
// A file missing from the table weighs the table median (new tests are scheduled without waiting for a --write).
export function packLongestFirst(files, table) {
  const weight = file => (typeof table.files[file] === 'number' ? table.files[file] : table.medianSeconds);
  const ranked = [...files].sort((left, right) => weight(right) - weight(left) || byText(left, right));
  const bins = [[], []];
  const sums = [0, 0];
  for (const file of ranked) {
    const bin = sums[1] < sums[0] ? 1 : 0;
    bins[bin].push(file);
    sums[bin] += weight(file);
  }
  for (const bin of bins) bin.sort(byText);
  return {bins, sums, weight};
}

function singleParallel(kept, keptBefore, prefix, files) {
  const single = [...prefix, ...[...files].sort(byText)];
  return {
    commands: [...kept.slice(0, keptBefore), single, ...kept.slice(keptBefore)],
    split: false,
    reason: 'missing file durations',
    walls: null,
    bins: null,
    binCommands: null,
  };
}

export function rebuildNotifyStages(commands, fileDocument, options = {}) {
  const parallelIndexes = [];
  commands.forEach((command, index) => { if (isParallelStage(command)) parallelIndexes.push(index); });
  if (parallelIndexes.length === 0) return {commands, split: false, reason: 'no parallel stage', walls: null, bins: null, binCommands: null};
  const anchor = parallelIndexes[0];
  const prefix = commandPrefix(commands[anchor]);
  const seen = new Set();
  const unique = [];
  for (const index of parallelIndexes) {
    for (const file of commandFiles(commands[index])) {
      if (seen.has(file)) continue;
      seen.add(file);
      unique.push(file);
    }
  }
  const kept = commands.filter((_, index) => !parallelIndexes.includes(index));
  const keptBefore = commands.slice(0, anchor).filter(command => !isParallelStage(command)).length;
  const table = fileDurationTable(fileDocument);
  if (!table || unique.length < 2) return singleParallel(kept, keptBefore, prefix, unique);
  const packed = packLongestFirst(unique, table);
  if (packed.bins[0].length === 0 || packed.bins[1].length === 0) return singleParallel(kept, keptBefore, prefix, unique);
  const basis = (options.scaleFiles ?? unique).filter(file => typeof table.files[file] === 'number');
  const basisSum = basis.reduce((sum, file) => sum + table.files[file], 0);
  const wall = options.parallelWallSeconds;
  const scale = typeof wall === 'number' && wall > 0 && basisSum > 0 ? wall / basisSum : 1;
  const walls = packed.sums.map(sum => Math.round(sum * scale * 1000) / 1000);
  const binA = [...prefix, ...packed.bins[0]];
  const binB = [...prefix, ...packed.bins[1]];
  const serialIdx = kept.findIndex(isSerialStage);
  const serial = serialIdx >= 0 ? kept[serialIdx] : null;
  const body = serialIdx >= 0 ? kept.filter((_, index) => index !== serialIdx) : kept.slice();
  let bodyAnchor = keptBefore;
  if (serialIdx >= 0 && serialIdx < keptBefore) bodyAnchor -= 1;
  const head = body.slice(0, bodyAnchor);
  const tail = body.slice(bodyAnchor);
  const weightOf = options.weightOf ?? (() => 1);
  let best = null;
  for (let mid = 0; mid <= tail.length; mid += 1) {
    const seq = [...head, binA, ...tail.slice(0, mid), binB];
    if (serial) seq.push(serial);
    seq.push(...tail.slice(mid));
    const weights = seq.map(command => {
      if (command === binA) return walls[0];
      if (command === binB) return walls[1];
      const seconds = weightOf(command);
      return Number.isFinite(seconds) ? seconds : 0;
    });
    const chosen = chooseContiguousCut(weights, options.extras ?? vitestExtrasFromTable(fileDocument));
    if (!chosen) continue;
    const gap = chosen.gapMs / 1000;
    const ok = gap <= 300 && chosen.left <= 70 * 60;
    if (!best || (ok && !best.ok) || (ok === best.ok && (gap < best.gap - 1e-6 || (Math.abs(gap - best.gap) <= 1e-6 && mid < best.mid)))) {
      best = {mid, gap, ok, cut: chosen.k, laneA: chosen.left, laneB: chosen.right, commands: seq};
    }
  }
  return {
    commands: best.commands, split: true, reason: 'per-file durations', walls, bins: packed.bins,
    binCommands: [binA, binB], gapSeconds: best.gap, cut: best.cut, laneA: best.laneA, laneB: best.laneB, scale,
  };
}

// ---- declaration + registry -> concrete stage list ----
const ENTRY_NAME = /^test-[\w.-]+\.json$/;
export function readSuiteRegistry(directory = DEFAULT_REGISTRY_DIR) {
  const problems = [];
  const files = [];
  for (const entry of readdirSync(directory, {withFileTypes: true})) {
    if (!entry.isFile() || !ENTRY_NAME.test(entry.name)) { problems.push(`invalid notify-suite.d entry name: ${entry.name}`); continue; }
    let body;
    try { body = JSON.parse(readFileSync(join(directory, entry.name), 'utf8')); } catch { problems.push(`${entry.name}: not valid JSON`); continue; }
    const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body).sort().join() : '';
    if (keys !== 'file,stage') { problems.push(`${entry.name}: want exactly {"file","stage"}`); continue; }
    if (body.stage !== PARALLEL_STAGE) { problems.push(`${entry.name}: unknown stage ${JSON.stringify(body.stage)} (want "${PARALLEL_STAGE}")`); continue; }
    if (typeof body.file !== 'string' || !/^scripts\/test-[\w.-]+\.mjs$/.test(body.file)) { problems.push(`${entry.name}: bad file ${JSON.stringify(body.file)}`); continue; }
    if (`${basename(body.file, '.mjs')}.json` !== entry.name) { problems.push(`${entry.name}: entry name must be the test file name`); continue; }
    files.push(body.file);
  }
  return {files: files.sort(byText), problems: problems.sort(byText)};
}

export function declarationProblems(declaration, registry, rootDir = null) {
  const problems = [...registry.problems];
  if (!Array.isArray(declaration) || declaration.some(command => !Array.isArray(command))) return [...problems, 'notify-suite.json must be an array of commands'];
  const parallel = declaration.filter(isParallelStage);
  if (parallel.length !== 1) problems.push(`notify-suite.json must declare exactly one parallel stage (found ${parallel.length})`);
  else if (commandFiles(parallel[0]).length) problems.push('the parallel stage in notify-suite.json must list no files; add one scripts/notify-suite.d/<test>.json per test');
  const fixed = new Set(declaration.filter(command => !isParallelStage(command)).flatMap(commandFiles));
  for (const file of registry.files) {
    if (fixed.has(file)) problems.push(`${file}: registered in notify-suite.d and also declared in a fixed stage`);
    if (rootDir && !existsSync(resolve(rootDir, file))) problems.push(`${file}: registered but missing on disk`);
  }
  return problems;
}

export function materializeDeclaration(declaration, registryFiles) {
  const at = declaration.findIndex(isParallelStage);
  if (at < 0) throw new Error('notify-suite.json has no parallel stage');
  return declaration.map((command, index) => (index === at ? [...command, ...registryFiles] : command));
}

export function planNotifySuite({declaration, registryFiles, durations}) {
  const commands = materializeDeclaration(declaration, registryFiles);
  const table = weightTableOf(durations?.stages && typeof durations.stages === 'object' ? durations.stages : {});
  const rebuilt = rebuildNotifyStages(commands, durations, {
    parallelWallSeconds: durations?.parallelWallSeconds,
    weightOf: command => stageWeightDetail(command, table).seconds,
  });
  if (rebuilt.binCommands) rebuilt.binCommands.forEach((command, index) => BIN_WALLS.set(command, rebuilt.walls[index]));
  return rebuilt;
}

function readJson(path) {
  const text = readFileSync(path, 'utf8');
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}
export function loadNotifySuite(paths = {}) {
  const declaration = readJson(paths.suitePath ?? DEFAULT_SUITE_PATH);
  const registry = readSuiteRegistry(paths.registryDir ?? DEFAULT_REGISTRY_DIR);
  const problems = declarationProblems(declaration, registry);
  if (problems.length) throw new Error(`notify suite declaration invalid: ${problems.join('; ')}`);
  let durations = null;
  try { durations = readJson(paths.durationsPath ?? DEFAULT_DURATIONS_PATH); } catch (error) {
    durations = null;
    console.warn(`notify suite: durations unreadable (${error.message}); running one parallel stage`);
  }
  return {declaration, registry, durations, ...planNotifySuite({declaration, registryFiles: registry.files, durations})};
}
