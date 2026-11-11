#!/usr/bin/env node
// Build scripts/notify-stage-durations.json from successful main CI logs.
//   node scripts/gen-notify-stage-durations.mjs --write [--runs id,id] [--cache dir] [--evidence file]
//   node scripts/gen-notify-stage-durations.mjs --check
// --check (the default) only validates the committed file. It does not call GitHub.
// Durations are the median wall seconds from `gh run view <id> --log`: the gap from the
// `notify shard` line, then from each real NOTIFY-STAGE line, to the next one. Lines that
// tests print while a stage is running are ignored unless they are the next expected stage.
import {spawn, execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {StringDecoder} from 'node:string_decoder';
import {fileURLToPath} from 'node:url';
import {
  describeStage, medianSeconds, planNotifyLanes, sameStageLabel, shardStagesByCount, stages,
} from './run-notify-suite.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_FILE = fileURLToPath(new URL('./notify-stage-durations.json', import.meta.url));
const STAGE_LINE = /^NOTIFY-STAGE (PASS|FAIL) (\d+) (.*)$/;
const SHARD_LINE = /^notify shard ([1-9]\d*)\/([1-9]\d*):/;
const HEAVY_STAGE = 'scripts/test-admin-character-lifecycle-mutations.mjs';
const PR618_EXTRA_SECONDS = 638;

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

export function createGhLogAccumulator(labelsForShard) {
  const jobs = new Map();
  let seq = 0;
  return {
    push(line) {
      const parsed = parseGhLogLine(line);
      if (!parsed) return;
      const shard = SHARD_LINE.exec(parsed.message);
      const stage = STAGE_LINE.exec(parsed.message);
      if (!shard && !stage) return;
      let job = jobs.get(parsed.job);
      if (!job) {
        job = {shard: null, events: []};
        jobs.set(parsed.job, job);
      }
      if (shard && !job.shard) job.shard = {index: Number(shard[1]), count: Number(shard[2]), timeMs: parsed.timeMs};
      if (stage && stage[1] === 'PASS') job.events.push({seq, timeMs: parsed.timeMs, label: stage[3].trim()});
      seq += 1;
    },
    finish() {
      const samples = [];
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
        if (usable) samples.push(...matched);
      }
      return {samples, jobs: report};
    },
  };
}

export function durationsFromGhLog(text, labelsForShard) {
  const accumulator = createGhLogAccumulator(labelsForShard);
  for (const line of text.split(/\n/)) accumulator.push(line);
  return accumulator.finish();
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

function streamRunLog(repo, runId, onLine) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('gh', ['run', 'view', String(runId), '--log', '--repo', repo], {cwd: ROOT, windowsHide: true});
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

export function simulateLanePlans(table) {
  const mainDuration = planNotifyLanes(stages, {durations: table});
  const mainCount = planNotifyLanes(stages, {durations: table, cut: mainDuration.countCut});
  const heavy = stages.findIndex(command => command.includes(HEAVY_STAGE));
  const boosted = structuredClone(table);
  const heavyLabel = describeStage(stages[heavy][0], stages[heavy].slice(1));
  const stored = Object.keys(boosted.stages).find(key => sameStageLabel(key, heavyLabel)) ?? heavyLabel;
  boosted.stages[stored] = (boosted.stages[stored] ?? boosted.medianSeconds) + PR618_EXTRA_SECONDS;
  const prDuration = planNotifyLanes(stages, {durations: boosted});
  const prCount = planNotifyLanes(stages, {durations: boosted, cut: prDuration.countCut});
  const separate = structuredClone(table);
  const extra = ['node', 'scripts/test-g211-odin-entity-port-mutations.mjs'];
  const extraLabel = describeStage(extra[0], extra.slice(1));
  separate.stages[extraLabel] = PR618_EXTRA_SECONDS;
  const inserted = [...stages.slice(0, heavy + 1), extra, ...stages.slice(heavy + 1)];
  const separatePlan = planNotifyLanes(inserted, {durations: separate});
  return {mainDuration, mainCount, prDuration, prCount, separatePlan, heavy, heavyLabel, storedKey: stored};
}

function renderEvidence(document, plans) {
  const counted = Object.values(document.samples);
  const lines = [
    `generatedAt ${document.generatedAt}`,
    `sourceRunIds ${document.sourceRunIds.join(', ')}`,
    `stages with a median ${Object.keys(document.stages).length} / current ${stages.length}`,
    `samples per stage min ${Math.min(...counted)} max ${Math.max(...counted)}`,
    '#618 model: +638s on the existing parallel stage (PR diff inserts the mutation files into that command, not a new stage)',
    `heavy stage index ${plans.heavy} key ${plans.heavyLabel}`,
    ...formatPlan('main count cut', plans.mainCount),
    ...formatPlan('main duration cut', plans.mainDuration),
    ...formatPlan('#618 +638s on the parallel stage, count cut', plans.prCount),
    ...formatPlan('#618 +638s on the parallel stage, duration cut', plans.prDuration),
    ...formatPlan('#618 counterfactual: 638s as its own stage just after the parallel stage', plans.separatePlan),
  ];
  return `${lines.join('\n')}\n`;
}

function checkDocument(text) {
  const document = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  if (!Array.isArray(document.sourceRunIds) || document.sourceRunIds.length < 5) {
    throw new Error('notify-stage-durations.json needs at least 5 source run ids');
  }
  if (typeof document.generatedAt !== 'string' || document.generatedAt.length < 10) throw new Error('missing generatedAt');
  const values = Object.values(document.stages ?? {});
  if (values.length === 0 || values.some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
    throw new Error('stages must be a non-empty map of non-negative seconds');
  }
  return document;
}

async function collectRun(repo, run, cacheDir) {
  const cachePath = cacheDir ? resolve(cacheDir, `run-${run.runId}.json`) : null;
  const cached = cachePath ? readCache(cachePath) : null;
  if (cached && cached.sha === run.sha && Array.isArray(cached.samples)) {
    console.log(`run ${run.runId} cache hit samples=${cached.samples.length}`);
    return cached;
  }
  const commands = stagesAt(run.sha);
  const labelsForShard = (index, count) => stageLabels(shardStagesByCount(commands, index, count));
  const accumulator = createGhLogAccumulator(labelsForShard);
  console.log(`run ${run.runId} ${run.sha} downloading log`);
  await streamRunLog(repo, run.runId, line => accumulator.push(line));
  const {samples, jobs} = accumulator.finish();
  for (const job of jobs) console.log(`  ${job.job} shard ${job.shard} matched ${job.matched}/${job.expected} usable=${job.usable}`);
  const usable = jobs.filter(job => job.usable).length;
  if (usable < 2) throw new Error(`run ${run.runId} produced ${usable} usable lanes`);
  const stored = {runId: run.runId, sha: run.sha, samples, jobs};
  if (cachePath) {
    mkdirSync(dirname(cachePath), {recursive: true});
    writeFileSync(cachePath, `${JSON.stringify(stored)}\n`);
  }
  return stored;
}

async function writeDurations(options) {
  const repo = originRepo();
  const runs = options.runs ? options.runs.map(id => inspectRun(repo, id)) : listRuns(repo, options.limit);
  if (runs.length < 5) throw new Error(`need at least 5 successful main runs, found ${runs.length}`);
  const collected = [];
  for (const run of runs) collected.push(await collectRun(repo, run, options.cacheDir));
  const document = buildDurationDocument({
    runs,
    samples: collected.flatMap(run => run.samples.map(sample => ({...sample, runId: run.runId}))),
    commands: stages,
    generatedAt: taipeiTimestamp(),
  });
  writeFileSync(OUT_FILE, `${JSON.stringify(document, null, 2)}\n`);
  const plans = simulateLanePlans(document);
  const evidence = renderEvidence(document, plans);
  console.log(evidence);
  if (options.evidence) {
    mkdirSync(dirname(options.evidence), {recursive: true});
    writeFileSync(options.evidence, evidence);
  }
  console.log(`wrote ${OUT_FILE}`);
}

function parseArgs(argv) {
  const options = {write: false, runs: null, cacheDir: null, evidence: null, limit: 6};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--write') options.write = true;
    else if (arg === '--check') options.write = false;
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
  const pending = options.write ? writeDurations(options) : Promise.resolve(checkDocument(readFileSync(OUT_FILE, 'utf8')));
  pending.then(document => {
    if (!options.write) console.log(`notify durations ok runs=${document.sourceRunIds.length} stages=${Object.keys(document.stages).length}`);
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
