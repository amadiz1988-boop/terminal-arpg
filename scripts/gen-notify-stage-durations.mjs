#!/usr/bin/env node
// Build scripts/notify-stage-durations.json from successful main CI logs, and split the
// --test-concurrency=2 stage in scripts/notify-suite.json into two bins.
//   node scripts/gen-notify-stage-durations.mjs --write [--runs id,id] [--cache dir] [--evidence file]
//   node scripts/gen-notify-stage-durations.mjs --check
//   node scripts/gen-notify-stage-durations.mjs --resplit   (after adding a test by hand or merging two lists: put every file in its bin and order; offline)
// --check (the default) only validates the committed files. It does not call GitHub.
// Stage durations are NOTIFY-STAGE wall deltas. These runners do not print a ✔ path line per
// file; a file's seconds are the sum of its own top-level ✔/✖ name (duration_ms) lines.
// --write packs files longest-first into two stages. A missing per-file table keeps one stage.
import {spawn, execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {StringDecoder} from 'node:string_decoder';
import {fileURLToPath} from 'node:url';
import {buildFileNameIndex, parseTopLevelTestMessage, stripAnsi, vitestShardWallsFromJobs} from './lib/notify-file-durations.mjs';
import {
  chooseContiguousCut, describeStage, medianSeconds, planNotifyLanes, sameStageLabel, shardStagesByCount,
  stageWeightDetail, stages, vitestExtrasFromTable,
} from './run-notify-suite.mjs';

export {buildFileNameIndex, parseTopLevelTestMessage};

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_FILE = fileURLToPath(new URL('./notify-stage-durations.json', import.meta.url));
const STAGE_LINE = /^NOTIFY-STAGE (PASS|FAIL) (\d+) (.*)$/;
const SHARD_LINE = /^notify shard ([1-9]\d*)\/([1-9]\d*):/;
const SERIAL_FILE = 'scripts/test-check-no-handler-native-wait.mjs';
const PR618_EXTRA_WALL_SECONDS = 638;
const PR618_FILES = [
  'scripts/test-g211-odin-entity-port-mutations.mjs',
  'scripts/test-g211-odin-entity-port-perf.mjs',
  'scripts/test-g211-odin-entity-port-r2.mjs',
  'scripts/test-g211-odin-entity-port.mjs',
  'scripts/test-g211-odin-entity-vendor.mjs',
];
const PR618_RUN = 43057322518;
const PR618_JOB = 130654172393;
const FILE_RESULT = /^\u2714 (\S+\.mjs) \(([0-9]+(?:\.[0-9]+)?)ms\)/;
const FILE_METHOD = 'test-name-rollup-v1';
const SUITE_FILE = fileURLToPath(new URL('./notify-suite.json', import.meta.url));

export function parseGhTimestamp(stamp) {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z$/.exec(stamp);
  if (!match) return null;
  const frac = (match[2] ?? '').slice(0, 3).padEnd(3, '0');
  const time = Date.parse(`${match[1]}.${frac}Z`);
  return Number.isFinite(time) ? time : null;
}

export function parseGhLogLine(line) {
  const match = /^([^\t]*)\t([^\t]*)\t(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s?(.*)$/.exec(line.replace(/\r$/, ''));
  if (!match) return null;
  const timeMs = parseGhTimestamp(match[3]);
  if (timeMs == null) return null;
  return {job: match[1], timeMs, message: match[4]};
}

export function stageLabels(commands) {
  return commands.map(command => describeStage(command[0], command.slice(1)));
}

export function createGhLogAccumulator(labelsForShard, filesForShard = () => [], nameIndex = null) {
  const jobs = new Map();
  let seq = 0;
  return {
    push(line) {
      const parsed = parseGhLogLine(line);
      if (!parsed) return;
      const shard = SHARD_LINE.exec(parsed.message);
      const stage = STAGE_LINE.exec(parsed.message);
      const fileHit = parseFileResultMessage(parsed.message);
      const testHit = nameIndex ? parseTopLevelTestMessage(parsed.message) : null;
      if (!shard && !stage && !fileHit && !testHit) return;
      let job = jobs.get(parsed.job);
      if (!job) {
        job = {shard: null, events: [], files: new Map(), tests: new Map(), pending: [], matched: 0, expected: null};
        jobs.set(parsed.job, job);
      }
      if (shard && !job.shard) {
        job.shard = {index: Number(shard[1]), count: Number(shard[2]), timeMs: parsed.timeMs};
        job.expected = labelsForShard(job.shard.index, job.shard.count);
      }
      if (testHit) job.pending.push(testHit);
      if (stage && stage[1] === 'PASS') {
        job.events.push({seq, timeMs: parsed.timeMs, label: stage[3].trim()});
        const want = job.expected?.[job.matched];
        if (want && sameStageLabel(stage[3].trim(), want)) {
          if (nameIndex?.parallelLabel && sameStageLabel(want, nameIndex.parallelLabel)) {
            for (const hit of job.pending) noteTest(job, nameIndex.assign(hit.name), hit);
          }
          job.pending = [];
          job.matched += 1;
        }
      }
      if (fileHit) {
        const prev = job.files.get(fileHit.file) ?? -1;
        if (fileHit.seconds > prev) job.files.set(fileHit.file, fileHit.seconds);
      }
      seq += 1;
    },
    finish() {
      const samples = [];
      const fileSamples = [];
      const report = [];
      for (const [jobName, job] of jobs) {
        if (!job.shard) continue;
        const expected = labelsForShard(job.shard.index, job.shard.count);
        const events = [...job.events].sort((left, right) => left.timeMs - right.timeMs || left.seq - right.seq);
        let cursor = 0;
        let previous = job.shard.timeMs;
        const matched = [];
        for (const event of events) {
          if (event.timeMs < job.shard.timeMs) continue;
          const want = expected[cursor];
          if (!want || !sameStageLabel(event.label, want)) continue;
          matched.push({label: want, seconds: (event.timeMs - previous) / 1000, job: jobName});
          previous = event.timeMs;
          cursor += 1;
        }
        const usable = cursor === expected.length && matched.every(item => item.seconds >= 0 && item.seconds <= 90 * 60);
        report.push({job: jobName, shard: `${job.shard.index}/${job.shard.count}`, expected: expected.length, matched: cursor, usable});
        if (!usable) continue;
        samples.push(...matched);
        const allowed = new Set(filesForShard(job.shard.index, job.shard.count));
        const sums = new Map();
        for (const [key, seconds] of job.tests) {
          const file = key.slice(0, key.indexOf('\0'));
          if (job.files.has(file)) continue;
          sums.set(file, (sums.get(file) ?? 0) + seconds);
        }
        for (const [file, seconds] of job.files) sums.set(file, seconds);
        for (const [file, seconds] of sums) {
          if (allowed.has(file)) fileSamples.push({file, seconds, job: jobName});
        }
      }
      return {samples, jobs: report, files: fileSamples};
    },
  };
}

export function durationsFromGhLog(text, labelsForShard, filesForShard, nameIndex = null) {
  const accumulator = createGhLogAccumulator(labelsForShard, filesForShard, nameIndex);
  for (const line of text.split(/\n/)) accumulator.push(line);
  return accumulator.finish();
}

function byText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function noteTest(job, file, hit) {
  if (!file) return;
  const key = `${file}\0${hit.name}`;
  const prev = job.tests.get(key) ?? 0;
  if (hit.seconds > prev) job.tests.set(key, hit.seconds);
}

export function parseFileResultMessage(message) {
  const clean = stripAnsi(message).trim();
  const match = FILE_RESULT.exec(clean);
  if (!match) return null;
  const seconds = Number(match[2]) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const normalized = match[1].replace(/\\/g, '/');
  const at = normalized.lastIndexOf('scripts/');
  if (at < 0) return null;
  const file = normalized.slice(at);
  if (!file.startsWith('scripts/') || file.includes('..')) return null;
  return {file, seconds};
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

export {vitestShardWallsFromJobs};

function jobsForRun(repo, runId) {
  const text = execFileSync('gh', ['api', `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`], {
    encoding: 'utf8', cwd: ROOT, maxBuffer: 32 * 1024 * 1024,
  });
  const payload = JSON.parse(text);
  return Array.isArray(payload.jobs) ? payload.jobs : [];
}

function vitestShardSummary(repo, runs) {
  const samples = [];
  for (const run of runs) {
    const walls = vitestShardWallsFromJobs(jobsForRun(repo, run.runId));
    if (!walls) throw new Error(`run ${run.runId} missing npmtest shard walls`);
    console.log(`run ${run.runId} vitest 2/2 ${walls['2/2']}s 1/2 ${walls['1/2']}s`);
    samples.push({shard: '1/2', seconds: walls['1/2']}, {shard: '2/2', seconds: walls['2/2']});
  }
  const summary = medianByKey(samples, 'shard');
  if ((summary.counts['1/2'] ?? 0) < 5 || (summary.counts['2/2'] ?? 0) < 5) {
    throw new Error(`vitest shard walls 1/2=${summary.counts['1/2'] ?? 0} 2/2=${summary.counts['2/2'] ?? 0}`);
  }
  return summary;
}

export function medianByKey(samples, key) {
  const buckets = new Map();
  for (const sample of samples) {
    if (typeof sample?.seconds !== 'number' || !Number.isFinite(sample.seconds) || sample.seconds < 0) continue;
    const id = sample[key];
    if (typeof id !== 'string' || id === '') continue;
    const list = buckets.get(id) ?? [];
    list.push(sample.seconds);
    buckets.set(id, list);
  }
  const values = {};
  const counts = {};
  for (const id of [...buckets.keys()].sort(byText)) {
    values[id] = medianSeconds(buckets.get(id));
    counts[id] = buckets.get(id).length;
  }
  return {values, counts};
}

function sortObject(object) {
  return Object.fromEntries(Object.entries(object).sort(([left], [right]) => byText(left, right)));
}

export function taipeiTimestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const value = type => parts.find(part => part.type === type).value;
  return `${value('year')}-${value('month')}-${value('day')}T${value('hour')}:${value('minute')}:${value('second')}+08:00`;
}

export function buildDurationDocument({runs, samples, commands, generatedAt}) {
  const labels = stageLabels(commands);
  const buckets = new Map(labels.map(label => [label, []]));
  for (const sample of samples) {
    const owners = labels.filter(label => sameStageLabel(label, sample.label));
    if (owners.length !== 1) continue;
    buckets.get(owners[0]).push(sample.seconds);
  }
  const stageSeconds = {};
  const sampleCounts = {};
  for (const label of [...buckets.keys()].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))) {
    const values = buckets.get(label);
    if (values.length === 0) continue;
    stageSeconds[label] = medianSeconds(values);
    sampleCounts[label] = values.length;
  }
  return {
    generatedAt,
    unit: 'seconds',
    method: 'median of NOTIFY-STAGE wall deltas from gh run view --log; a stage missing from the file uses the median of the known stages',
    sourceRunIds: runs.map(run => run.runId),
    sources: runs.map(run => ({runId: run.runId, sha: run.sha})),
    stages: stageSeconds,
    samples: sampleCounts,
  };
}

function originRepo() {
  const url = execFileSync('git', ['-C', ROOT, 'remote', 'get-url', 'origin'], {encoding: 'utf8'}).trim();
  const match = /github\.com[:/]([^/]+\/[^/.]+)/.exec(url);
  if (!match) throw new Error(`cannot read GitHub repo from origin: ${url}`);
  return match[1];
}

function stagesAt(sha) {
  const text = execFileSync('git', ['-C', ROOT, 'show', `${sha}:scripts/notify-suite.json`], {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  });
  return JSON.parse(text);
}

function listRuns(repo, limit) {
  const text = execFileSync('gh', [
    'run', 'list', '--repo', repo, '--branch', 'main', '--workflow', 'ci.yml',
    '--status', 'success', '--limit', '15', '--json', 'databaseId,headSha,event,conclusion,headBranch',
  ], {encoding: 'utf8', cwd: ROOT});
  return JSON.parse(text)
    .filter(row => row.event === 'push' && row.conclusion === 'success' && row.headBranch === 'main')
    .slice(0, limit)
    .map(row => ({runId: row.databaseId, sha: row.headSha}));
}

function inspectRun(repo, runId) {
  const text = execFileSync('gh', [
    'run', 'view', String(runId), '--repo', repo, '--json', 'databaseId,headSha,conclusion,event,headBranch',
  ], {encoding: 'utf8', cwd: ROOT});
  const row = JSON.parse(text);
  if (row.conclusion !== 'success' || row.event !== 'push' || row.headBranch !== 'main') {
    throw new Error(`run ${runId} is not a successful main push (${row.conclusion} ${row.event} ${row.headBranch})`);
  }
  return {runId: row.databaseId, sha: row.headSha};
}

function streamRunLog(repo, runId, onLine, jobId) {
  const args = ['run', 'view', String(runId), '--log', '--repo', repo];
  if (jobId) args.push('--job', String(jobId));
  return new Promise((resolvePromise, reject) => {
    const child = spawn('gh', args, {cwd: ROOT, windowsHide: true});
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`gh run view ${runId} exceeded 12 minutes`));
    }, 12 * 60 * 1000);
    const take = text => {
      buffer += text;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.length < 2_000_000) onLine(line);
        newline = buffer.indexOf('\n');
      }
      if (buffer.length > 2_000_000) buffer = '';
    };
    child.stdout.on('data', chunk => take(decoder.write(chunk)));
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString('utf8')).slice(-2000); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      take(decoder.end());
      if (buffer) onLine(buffer);
      if (code !== 0) reject(new Error(`gh run view ${runId} exit ${code}: ${stderr.trim()}`));
      else resolvePromise();
    });
  });
}

function readCache(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

function fmt(seconds) {
  return `${(seconds / 60).toFixed(1)} min (${Math.round(seconds)} s)`;
}

function formatPlan(title, plan) {
  return [
    title,
    `  cut=${plan.cut} (count cut ${plan.countCut})`,
    `  notify 1/2 ${fmt(plan.notify[0])} + vitest 2/2 ${plan.vitest[0]} s = lane a ${fmt(plan.lanes[0])}`,
    `  notify 2/2 ${fmt(plan.notify[1])} + vitest 1/2 ${plan.vitest[1]} s = lane b ${fmt(plan.lanes[1])}`,
    `  gap ${fmt(plan.gapSeconds)}`,
  ];
}

function weightTableOf(stageSeconds) {
  const values = Object.values(stageSeconds);
  return {stages: stageSeconds, medianSeconds: values.length ? medianSeconds(values) : 0};
}

function durationTable(commands, binCommands, walls, weightOf) {
  const stageSeconds = {};
  for (const command of commands) {
    const label = describeStage(command[0], command.slice(1));
    if (command === binCommands[0]) stageSeconds[label] = walls[0];
    else if (command === binCommands[1]) stageSeconds[label] = walls[1];
    else stageSeconds[label] = weightOf(command);
  }
  return {stages: stageSeconds};
}

function renderEvidence(document, rebuilt, mainPlan, prPlan, prNote, covered, parallelCount) {
  const goal = plan => plan.gapSeconds <= 300 && plan.lanes[0] <= 70 * 60;
  const lines = [
    `generatedAt ${document.generatedAt}`,
    `sourceRunIds ${document.sourceRunIds.join(', ')}`,
    `parallel wall ${document.parallelWallSeconds}s`,
    `vitest 2/2 ${document.vitestShardSeconds?.['2/2']}s with notify 1/2; vitest 1/2 ${document.vitestShardSeconds?.['1/2']}s with notify 2/2`,
    `file medians ${covered}/${parallelCount}`,
    `bins ${rebuilt.bins.map(bin => bin.length).join(' + ')} files`,
    `bin walls ${rebuilt.walls.join(' + ')} s`,
    ...formatPlan('main duration cut', mainPlan),
    prNote,
    ...formatPlan('#618 duration cut', prPlan),
    `goal main gap<=5min and lane a<=70min: ${goal(mainPlan)}`,
    `goal #618 gap<=5min and lane a<=70min: ${goal(prPlan)}`,
  ];
  return `${lines.join('\n')}\n`;
}

function checkDocument(text, commands = stages) {
  const document = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  return checkDurationDocument(document, commands);
}

export function checkDurationDocument(document, commands = stages) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('durations document is not an object');
  if (!Array.isArray(document.sourceRunIds) || document.sourceRunIds.length < 5) {
    throw new Error('notify-stage-durations.json needs at least 5 source run ids');
  }
  if (typeof document.generatedAt !== 'string' || document.generatedAt.length < 10) throw new Error('missing generatedAt');
  if (typeof document.parallelWallSeconds !== 'number' || !(document.parallelWallSeconds > 0)) throw new Error('missing parallelWallSeconds');
  if (document.vitestShardSeconds != null) {
    const shards = document.vitestShardSeconds;
    const paired = shards && typeof shards === 'object' && !Array.isArray(shards) ? [shards['1/2'], shards['2/2']] : null;
    if (!paired || paired.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
      throw new Error('vitestShardSeconds must be non-negative seconds for shards 1/2 and 2/2');
    }
  }
  const stageValues = Object.values(document.stages ?? {});
  if (stageValues.length === 0 || stageValues.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
    throw new Error('stages must be a non-empty map of non-negative seconds');
  }
  const fileValues = Object.values(document.files ?? {});
  if (fileValues.length === 0 || fileValues.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
    throw new Error('files must be a non-empty map of non-negative seconds');
  }
  const weightTable = weightTableOf(document.stages);
  const rebuilt = rebuildNotifyStages(commands, document, {
    parallelWallSeconds: document.parallelWallSeconds,
    weightOf: command => stageWeightDetail(command, weightTable).seconds,
  });
  if (!rebuilt.split) throw new Error(`notify suite was not split: ${rebuilt.reason}`);
  if (JSON.stringify(rebuilt.commands) !== JSON.stringify(commands)) throw new Error('notify-suite.json drifted from per-file durations');
  if (!Array.isArray(rebuilt.walls) || rebuilt.walls.length !== 2 || rebuilt.walls.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
    throw new Error('bin walls were not derived from per-file durations');
  }
  return document;
}

function dedupeFiles(items) {
  const byFile = new Map();
  for (const item of items) {
    const prev = byFile.get(item.file);
    if (prev == null || item.seconds > prev) byFile.set(item.file, item.seconds);
  }
  return [...byFile].map(([file, seconds]) => ({file, seconds})).sort((left, right) => byText(left.file, right.file));
}

function blobsAt(sha, files) {
  if (files.length === 0) return new Map();
  const raw = execFileSync('git', ['-C', ROOT, 'cat-file', '--batch'], {
    input: Buffer.from(`${files.map(file => `${sha}:${file}`).join('\n')}\n`),
    maxBuffer: 64 * 1024 * 1024,
  });
  const sources = new Map();
  let offset = 0;
  for (const file of files) {
    const newline = raw.indexOf(0x0a, offset);
    const header = raw.toString('utf8', offset, newline);
    offset = newline + 1;
    if (header.endsWith(' missing')) continue;
    const size = Number(header.slice(header.lastIndexOf(' ') + 1));
    sources.set(file, raw.toString('utf8', offset, offset + size));
    offset += size + 1;
  }
  return sources;
}

function nameIndexAt(sha, parallelLabel, files) {
  const sources = blobsAt(sha, files);
  const claims = new Map();
  const importsOf = source => {
    if (!/test\(\s*[A-Za-z_$][\w$.]*\.name\b/.test(source)) return [];
    const specs = [];
    const re = /from\s+['"](\.\/(?:lib|fixtures)\/[^'"]+)['"]/g;
    let match;
    while ((match = re.exec(source))) {
      const spec = match[1].endsWith('.mjs') ? match[1] : `${match[1]}.mjs`;
      specs.push(`scripts/${spec.slice(2)}`);
    }
    return specs;
  };
  for (const file of files) {
    for (const spec of importsOf(sources.get(file) ?? '')) {
      const prev = claims.get(spec);
      claims.set(spec, prev === undefined || prev === file ? file : null);
    }
  }
  const modules = blobsAt(sha, [...claims.entries()].filter(([, owner]) => owner).map(([spec]) => spec));
  const entries = files.map(file => ({
    file,
    source: sources.get(file) ?? '',
    ownedSources: [...claims.entries()].filter(([, owner]) => owner === file).map(([spec]) => modules.get(spec) ?? ''),
  }));
  return {...buildFileNameIndex(entries), parallelLabel};
}

async function collectRun(repo, run, cacheDir) {
  const cachePath = cacheDir ? resolve(cacheDir, `run-${run.runId}.json`) : null;
  const cached = cachePath ? readCache(cachePath) : null;
  if (cached?.sha === run.sha && cached.fileMethod === FILE_METHOD && Array.isArray(cached.samples) && Array.isArray(cached.files) && typeof cached.parallelSeconds === 'number') {
    console.log(`run ${run.runId} cache hit samples=${cached.samples.length} files=${cached.files.length}`);
    return cached;
  }
  const commands = stagesAt(run.sha);
  const labelsForShard = (index, count) => stageLabels(shardStagesByCount(commands, index, count));
  const filesForShard = (index, count) => shardStagesByCount(commands, index, count).filter(isParallelStage).flatMap(commandFiles);
  const parallel = commands.find(isParallelStage);
  const parallelLabel = parallel ? describeStage(parallel[0], parallel.slice(1)) : null;
  const nameIndex = parallel ? nameIndexAt(run.sha, parallelLabel, commandFiles(parallel)) : null;
  const accumulator = createGhLogAccumulator(labelsForShard, filesForShard, nameIndex);
  console.log(`run ${run.runId} ${run.sha} downloading log`);
  await streamRunLog(repo, run.runId, line => accumulator.push(line));
  const {samples, jobs, files: rawFiles} = accumulator.finish();
  for (const job of jobs) console.log(`  ${job.job} shard ${job.shard} matched ${job.matched}/${job.expected} usable=${job.usable}`);
  const usable = jobs.filter(job => job.usable).length;
  if (usable < 2) throw new Error(`run ${run.runId} produced ${usable} usable lanes`);
  const hits = samples.filter(sample => parallelLabel && sameStageLabel(sample.label, parallelLabel));
  const parallelSeconds = hits.length === 0 ? null : medianSeconds(hits.map(hit => hit.seconds));
  const files = dedupeFiles(rawFiles);
  if (files.length === 0 || typeof parallelSeconds !== 'number') {
    throw new Error(`run ${run.runId} files=${files.length} parallelSeconds=${parallelSeconds}`);
  }
  const stored = {runId: run.runId, sha: run.sha, fileMethod: FILE_METHOD, samples, jobs, files, parallelSeconds};
  if (cachePath) {
    mkdirSync(dirname(cachePath), {recursive: true});
    writeFileSync(cachePath, `${JSON.stringify(stored)}\n`);
  }
  console.log(`run ${run.runId} files=${files.length} parallelSeconds=${parallelSeconds}`);
  return stored;
}

async function pr618Shares(repo, cacheDir, scale) {
  const cachePath = cacheDir ? resolve(cacheDir, 'pr618-files.json') : null;
  let measured = cachePath ? readCache(cachePath)?.files : null;
  if (!measured) {
    const wanted = new Set(PR618_FILES);
    const found = new Map();
    try {
      console.log(`run ${PR618_RUN} downloading lane a log for #618 file times`);
      await streamRunLog(repo, PR618_RUN, line => {
        const parsed = parseGhLogLine(line);
        if (!parsed) return;
        const hit = parseFileResultMessage(parsed.message);
        if (!hit || !wanted.has(hit.file)) return;
        const prev = found.get(hit.file) ?? -1;
        if (hit.seconds > prev) found.set(hit.file, hit.seconds);
      }, PR618_JOB);
      measured = Object.fromEntries(found);
      if (cachePath) {
        mkdirSync(dirname(cachePath), {recursive: true});
        writeFileSync(cachePath, `${JSON.stringify({runId: PR618_RUN, jobId: PR618_JOB, files: measured}, null, 2)}\n`);
      }
    } catch (error) {
      console.log(`pr618 file scan skipped: ${error.message}`);
      measured = {};
    }
  }
  const have = PR618_FILES.filter(file => typeof measured[file] === 'number' && measured[file] > 0);
  const target = PR618_EXTRA_WALL_SECONDS / scale;
  if (have.length === PR618_FILES.length) {
    const total = have.reduce((sum, file) => sum + measured[file], 0);
    return {
      note: `#618 run ${PR618_RUN} proportions scaled to ${PR618_EXTRA_WALL_SECONDS}s wall`,
      files: Object.fromEntries(PR618_FILES.map(file => [file, measured[file] / total * target])),
    };
  }
  const each = target / PR618_FILES.length;
  return {
    note: `#618 equal split of ${PR618_EXTRA_WALL_SECONDS}s wall across ${PR618_FILES.length} added files (measured ${have.length}/${PR618_FILES.length})`,
    files: Object.fromEntries(PR618_FILES.map(file => [file, each])),
  };
}

async function writeDurations(options) {
  const repo = originRepo();
  const runs = options.runs ? options.runs.map(id => inspectRun(repo, id)) : listRuns(repo, options.limit);
  if (runs.length < 5) throw new Error(`need at least 5 successful main runs, found ${runs.length}`);
  const collected = [];
  for (const run of runs) collected.push(await collectRun(repo, run, options.cacheDir));
  const generatedAt = taipeiTimestamp();
  const samples = collected.flatMap(run => run.samples.map(sample => ({...sample, runId: run.runId})));
  const parallelWalls = collected.map(run => run.parallelSeconds).filter(value => typeof value === 'number');
  if (parallelWalls.length < 5) throw new Error(`parallel stage wall from ${parallelWalls.length} runs`);
  const parallelWall = medianSeconds(parallelWalls);
  const nonParallel = stages.filter(command => !isParallelStage(command));
  const weightDocument = buildDurationDocument({runs, samples, commands: nonParallel, generatedAt});
  const weightOf = command => stageWeightDetail(command, weightTableOf(weightDocument.stages)).seconds;
  const fileSummary = medianByKey(collected.flatMap(run => run.files.map(item => ({...item, runId: run.runId}))), 'file');
  const currentParallel = stages.filter(isParallelStage).flatMap(commandFiles);
  const covered = currentParallel.filter(file => typeof fileSummary.values[file] === 'number').length;
  if (covered < currentParallel.length * 0.8) {
    throw new Error(`file durations cover ${covered}/${currentParallel.length}; parser missed the per-file lines`);
  }
  const vitest = vitestShardSummary(repo, runs);
  const extras = [vitest.values['2/2'], vitest.values['1/2']];
  const rebuilt = rebuildNotifyStages(stages, {files: fileSummary.values, vitestShardSeconds: vitest.values}, {
    parallelWallSeconds: parallelWall, weightOf, extras,
  });
  if (!rebuilt.split) throw new Error(`refusing to write an unsplit suite: ${rebuilt.reason}`);
  const stageSeconds = {};
  const sampleCounts = {};
  for (const command of rebuilt.commands) {
    const label = describeStage(command[0], command.slice(1));
    if (command === rebuilt.binCommands[0] || command === rebuilt.binCommands[1]) {
      stageSeconds[label] = command === rebuilt.binCommands[0] ? rebuilt.walls[0] : rebuilt.walls[1];
      sampleCounts[label] = parallelWalls.length;
    } else {
      stageSeconds[label] = weightOf(command);
      const count = weightDocument.samples[label];
      if (typeof count === 'number') sampleCounts[label] = count;
    }
  }
  const document = {
    generatedAt,
    unit: 'seconds',
    method: 'stage medians are NOTIFY-STAGE wall deltas; file seconds are medians of the sum of that file\'s top-level node:test ✔/✖ lines (duration_ms), because these logs do not print a ✔ path line per file; a real ✔ path line wins when one exists; the two --test-concurrency=2 stages are longest-first bins whose walls scale to the historical parallel-stage median; the second bin is placed so the contiguous lane cut is closest, and the serial guards stage follows it; vitestShardSeconds are medians of the npmtest step wall (started_at to completed_at) for npm test --shard 1/2 and 2/2 on the same runs; shard 2/2 pairs with notify 1/2 and shard 1/2 with notify 2/2; a missing pair falls back to 353 and 186',
    sourceRunIds: runs.map(run => run.runId),
    sources: runs.map(run => ({runId: run.runId, sha: run.sha})),
    parallelWallSeconds: parallelWall,
    stages: sortObject(stageSeconds),
    samples: sortObject(sampleCounts),
    files: sortObject(fileSummary.values),
    fileSamples: sortObject(fileSummary.counts),
    vitestShardSeconds: sortObject(vitest.values),
    vitestShardSamples: sortObject(vitest.counts),
  };
  const mainPlan = planNotifyLanes(rebuilt.commands, {
    durations: durationTable(rebuilt.commands, rebuilt.binCommands, rebuilt.walls, weightOf),
    extras,
  });
  const shares = await pr618Shares(repo, options.cacheDir, rebuilt.scale);
  const withExtras = stages.map(command => [...command]);
  withExtras[withExtras.findIndex(isParallelStage)].push(...PR618_FILES);
  const prRebuilt = rebuildNotifyStages(withExtras, {
    files: {...fileSummary.values, ...shares.files},
    vitestShardSeconds: vitest.values,
  }, {
    parallelWallSeconds: parallelWall,
    scaleFiles: currentParallel.filter(file => typeof fileSummary.values[file] === 'number'),
    weightOf,
    extras,
  });
  const prPlan = planNotifyLanes(prRebuilt.commands, {
    durations: durationTable(prRebuilt.commands, prRebuilt.binCommands, prRebuilt.walls, weightOf),
    extras,
  });
  const evidence = renderEvidence(document, rebuilt, mainPlan, prPlan, shares.note, covered, currentParallel.length);
  console.log(evidence);
  if (options.evidence) {
    mkdirSync(dirname(options.evidence), {recursive: true});
    writeFileSync(options.evidence, evidence);
  }
  const laneOk = plan => plan.gapSeconds <= 300 && plan.lanes[0] <= 70 * 60;
  if (!laneOk(mainPlan) || !laneOk(prPlan)) {
    throw new Error(`lane goal missed main gap=${Math.round(mainPlan.gapSeconds)}s a=${Math.round(mainPlan.lanes[0])}s; #618 gap=${Math.round(prPlan.gapSeconds)}s a=${Math.round(prPlan.lanes[0])}s`);
  }
  writeFileSync(OUT_FILE, `${JSON.stringify(document, null, 2)}\n`);
  writeFileSync(SUITE_FILE, `${JSON.stringify(rebuilt.commands, null, 2)}\n`);
  console.log(`wrote ${OUT_FILE}`);
  console.log(`wrote ${SUITE_FILE}`);
  return document;
}

// The committed durations, the files now in the suite (by hand or by a merge): the same split --check asks for. No file is added or dropped.
export function resplit(commands, document) {
  const table = weightTableOf(document.stages);
  return rebuildNotifyStages(commands, document, {parallelWallSeconds: document.parallelWallSeconds, weightOf: command => stageWeightDetail(command, table).seconds}).commands;
}

function parseArgs(argv) {
  const options = {write: false, resplit: false, runs: null, cacheDir: null, evidence: null, limit: 6};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--write') options.write = true;
    else if (arg === '--check') options.write = false;
    else if (arg === '--resplit') options.resplit = true;
    else if (arg === '--runs') options.runs = argv[++index].split(',').map(item => Number(item));
    else if (arg === '--cache') options.cacheDir = resolve(argv[++index]);
    else if (arg === '--evidence') options.evidence = resolve(argv[++index]);
    else if (arg === '--limit') options.limit = Number(argv[++index]);
    else throw new Error(`unknown argument ${arg}`);
  }
  if (options.runs && options.runs.some(id => !Number.isInteger(id) || id <= 0)) throw new Error('bad --runs');
  if (!Number.isInteger(options.limit) || options.limit < 5) throw new Error('--limit must be an integer >= 5');
  return options;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const options = parseArgs(process.argv.slice(2));
  if (options.resplit) writeFileSync(SUITE_FILE, `${JSON.stringify(resplit(stages, JSON.parse(readFileSync(OUT_FILE, 'utf8'))), null, 2)}\n`);
  const pending = options.resplit ? Promise.resolve(JSON.parse(readFileSync(OUT_FILE, 'utf8'))) : options.write ? writeDurations(options) : Promise.resolve(checkDocument(readFileSync(OUT_FILE, 'utf8')));
  pending.then(document => {
    if (!options.write) console.log(`notify durations ok runs=${document.sourceRunIds.length} stages=${Object.keys(document.stages).length}`);
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
