import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  buildDurationDocument, buildFileNameIndex, checkDurationDocument, commandFiles, durationsFromGhLog, fileDurationTable,
  isParallelStage, packLongestFirst, parseFileResultMessage, parseTopLevelTestMessage, rebuildNotifyStages, stageLabels,
  vitestShardWallsFromJobs,
} from './gen-notify-stage-durations.mjs';
import {
  describeStage, medianSeconds, normalizeDurationTable, planNotifyLanes, reportDurationFallback, shardStages,
  shardStagesByCount, stageWeightDetail, stages, VITEST_PAIRED_SECONDS, vitestExtrasFromTable,
} from './run-notify-suite.mjs';

const SERIAL = 'scripts/test-check-no-handler-native-wait.mjs';

function partition(commands, count, options) {
  const parts = [];
  for (let index = 1; index <= count; index += 1) parts.push(shardStages(commands, index, count, options));
  return parts;
}

function assertOnce(commands, count, options) {
  const parts = partition(commands, count, options);
  assert.deepEqual(parts.flat(), commands);
  return parts;
}

test('median of an even count averages the two middle values', () => {
  assert.equal(medianSeconds([30, 10]), 20);
  assert.equal(medianSeconds([10, 40, 20]), 20);
});

test('every stage is in exactly one shard, in order, for n=1, 2 and 3', () => {
  const commands = [
    ['node', 'scripts/a.mjs'],
    ['node', 'scripts/b.mjs'],
    ['node', 'scripts/c.mjs'],
    ['node', 'scripts/d.mjs'],
  ];
  const durations = {stages: {'node scripts/a.mjs': 5, 'node scripts/b.mjs': 5, 'node scripts/c.mjs': 80, 'node scripts/d.mjs': 5}};
  for (const count of [1, 2, 3]) assertOnce(commands, count, {durations});
  for (const count of [1, 2, 3]) assertOnce(stages, count, {durations: null});
});

test('the same durations always produce the same shards', () => {
  const commands = [['node', 'scripts/a.mjs'], ['node', 'scripts/b.mjs'], ['node', 'scripts/c.mjs'], ['node', 'scripts/d.mjs']];
  const durations = {stages: {'node scripts/a.mjs': 100, 'node scripts/b.mjs': 100, 'node scripts/c.mjs': 100, 'node scripts/d.mjs': 100}};
  assert.deepEqual(partition(commands, 2, {durations}), partition(commands, 2, {durations}));
  assert.deepEqual(partition(stages, 2, {durations: null}), partition(stages, 2, {durations: null}));
});

test('a missing durations file uses the count cut and does not throw', () => {
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'notify-duration-miss-'));
  try {
    const missing = join(dir, 'missing.json');
    assert.deepEqual(shardStages(stages, 1, 2, {durationsPath: missing}), shardStagesByCount(stages, 1, 2));
    assert.deepEqual(shardStages(stages, 2, 2, {durationsPath: missing}), shardStagesByCount(stages, 2, 2));
    assert.deepEqual(shardStages(stages, 1, 2, {durationsPath: dir}), shardStagesByCount(stages, 1, 2));
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('a corrupt or empty durations file uses the count cut and does not throw', () => {
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'notify-duration-bad-'));
  try {
    const path = join(dir, 'bad.json');
    for (const body of ['{', '[]', '{"stages":[]}', '{"stages":{"node scripts/a.mjs":"no"}}', '{"stages":{}}', '{"nope":1}']) {
      writeFileSync(path, body);
      assert.deepEqual(shardStages(stages, 1, 2, {durationsPath: path}), shardStagesByCount(stages, 1, 2), body);
      assert.deepEqual(shardStages(stages, 2, 2, {durationsPath: path}), shardStagesByCount(stages, 2, 2), body);
    }
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('a stage missing from the durations file is estimated with the median and still runs once', () => {
  const commands = [
    ['node', 'scripts/a.mjs'],
    ['node', 'scripts/new.mjs'],
    ['node', 'scripts/c.mjs'],
  ];
  const table = normalizeDurationTable({stages: {'node scripts/a.mjs': 10, 'node scripts/c.mjs': 30}});
  const detail = stageWeightDetail(commands[1], table);
  assert.equal(detail.source, 'median');
  assert.equal(detail.seconds, 20);
  assertOnce(commands, 2, {durations: table});
});

test('a stage whose file count changed still uses the recorded duration', () => {
  const command = ['node', 'scripts/a.mjs', 'scripts/b.mjs', 'scripts/c.mjs', 'scripts/d.mjs', 'scripts/e.mjs'];
  const table = normalizeDurationTable({stages: {'node scripts/a.mjs (+3 files)': 40, 'node scripts/other.mjs': 10}});
  const detail = stageWeightDetail(command, table);
  assert.equal(detail.source, 'stable');
  assert.equal(detail.seconds, 40);
  assert.equal(detail.label, describeStage(command[0], command.slice(1)));
});

test('the two-lane cut balances notify plus the pinned vitest seconds', () => {
  const commands = Array.from({length: 10}, (_, index) => ['node', `scripts/s${index}.mjs`]);
  const durations = {stages: Object.fromEntries(commands.map(command => [describeStage(command[0], command.slice(1)), 100]))};
  const parts = assertOnce(commands, 2, {durations});
  assert.equal(parts[0].length, 4);
  assert.equal(shardStagesByCount(commands, 1, 2).length, 5);
  const plan = planNotifyLanes(commands, {durations});
  const weights = commands.map(() => 100);
  let best = Infinity;
  for (let cut = 1; cut < weights.length; cut += 1) {
    const left = cut * 100 + VITEST_PAIRED_SECONDS[0];
    const right = (weights.length - cut) * 100 + VITEST_PAIRED_SECONDS[1];
    best = Math.min(best, Math.abs(left - right));
  }
  assert.ok(Math.abs(plan.gapSeconds - best) < 0.002);
  const countPlan = planNotifyLanes(commands, {durations, cut: plan.countCut});
  assert.ok(plan.gapSeconds <= countPlan.gapSeconds + 0.002);
});

test('n=3 still isolates the serial Native-wait stage when a duration table is present', () => {
  const middle = shardStages(stages, 2, 3, {durations: {stages: {'node scripts/a.mjs': 1}}});
  assert.equal(middle.length, 1);
  assert.ok(middle[0].includes(SERIAL));
  const renamed = stages.map(args => args.map(arg => arg.replace('test-check-no-handler-native-wait.mjs', 'x.mjs')));
  assertOnce(renamed, 3, {durations: null});
  assert.ok(shardStages(renamed, 2, 3, {durations: null}).length > 1);
});

test('log collection keeps real stage deltas and drops nested NOTIFY-STAGE lines', () => {
  const log = [
    'noise before the jobs',
    'test (a, 1/2, 2/2)\tUNKNOWN STEP\t2026-11-11T00:00:00.0000000Z notify shard 1/2: 2 of 3 stages',
    'test (a, 1/2, 2/2)\tUNKNOWN STEP\t2026-11-11T00:00:02.0000000Z NOTIFY-STAGE PASS 0 node scripts/a.mjs',
    'test (a, 1/2, 2/2)\tUNKNOWN STEP\t2026-11-11T00:00:02.1000000Z NOTIFY-STAGE FAIL 23 node -e process.exit(23)',
    'test (a, 1/2, 2/2)\tUNKNOWN STEP\t2026-11-11T00:00:03.0000000Z ✔ each stage prints NOTIFY-STAGE <PASS|FAIL> <rc> <label>',
    'test (a, 1/2, 2/2)\tUNKNOWN STEP\t2026-11-11T00:00:05.5000000Z NOTIFY-STAGE PASS 0 node scripts/b.mjs (+1 files)',
    'test (b, 2/2, 1/2)\tUNKNOWN STEP\t2026-11-11T00:00:00.0000000Z notify shard 2/2: 1 of 3 stages',
    'test (b, 2/2, 1/2)\tUNKNOWN STEP\t2026-11-11T00:00:04.0000000Z NOTIFY-STAGE PASS 0 npm run test:g211-tt',
  ].join('\n');
  const labelsForShard = (index, count) => {
    assert.equal(count, 2);
    return index === 1 ? ['node scripts/a.mjs', 'node scripts/b.mjs (+1 files)'] : ['npm run test:g211-tt'];
  };
  const collected = durationsFromGhLog(log, labelsForShard);
  assert.deepEqual(collected.samples.map(sample => [sample.label, sample.seconds]), [
    ['node scripts/a.mjs', 2],
    ['node scripts/b.mjs (+1 files)', 3.5],
    ['npm run test:g211-tt', 4],
  ]);
  const truncated = log.split('\n').filter(line => !line.includes('scripts/b.mjs')).join('\n');
  const partial = durationsFromGhLog(truncated, labelsForShard);
  assert.deepEqual(partial.samples.map(sample => sample.label), ['npm run test:g211-tt']);
});

test('the duration document stores medians under the current stage label', () => {
  const commands = [
    ['node', 'scripts/a.mjs', 'scripts/b.mjs', 'scripts/c.mjs', 'scripts/d.mjs', 'scripts/e.mjs'],
    ['node', 'scripts/z.mjs'],
  ];
  const document = buildDurationDocument({
    runs: [{runId: 11, sha: 'abc'}, {runId: 12, sha: 'def'}],
    samples: [
      {runId: 11, label: 'node scripts/a.mjs (+3 files)', seconds: 10},
      {runId: 12, label: 'node scripts/a.mjs (+3 files)', seconds: 30},
      {runId: 11, label: 'node scripts/z.mjs', seconds: 4},
    ],
    commands,
    generatedAt: '2026-11-12T02:00:00+08:00',
  });
  const heavy = stageLabels(commands)[0];
  assert.equal(document.stages[heavy], 20);
  assert.equal(document.samples[heavy], 2);
  assert.equal(document.stages['node scripts/z.mjs'], 4);
  assert.deepEqual(document.sourceRunIds, [11, 12]);
  assert.equal(document.generatedAt, '2026-11-12T02:00:00+08:00');
});

const PARALLEL_FIXTURE = [
  ['npm', 'run', 'test:card-synthesis'],
  ['node', '--max-old-space-size=2048', '--test', '--test-concurrency=2', 'scripts/b.mjs', 'scripts/a.mjs', 'scripts/d.mjs', 'scripts/c.mjs'],
  ['node', 'scripts/mid.mjs'],
  ['node', '--max-old-space-size=2048', '--test', '--test-concurrency=1', 'scripts/test-check-no-handler-native-wait.mjs'],
  ['node', 'scripts/tail.mjs'],
];
const PARALLEL_FILES = ['scripts/a.mjs', 'scripts/b.mjs', 'scripts/c.mjs', 'scripts/d.mjs'];

test('a node:test file result line yields the file and its duration_ms', () => {
  const hit = parseFileResultMessage('✔ scripts\\test-card-synthesis-web.mjs (1621.4259ms)');
  assert.deepEqual(hit, {file: 'scripts/test-card-synthesis-web.mjs', seconds: 1.6214259});
  assert.equal(parseFileResultMessage('✔ outcome copy in state-delta.js matches (0.5111ms)'), null);
  assert.equal(parseFileResultMessage('ℹ duration_ms 1877.5395'), null);
});

test('longest-first packing is deterministic and breaks duration ties by filename', () => {
  const table = fileDurationTable({files: {'scripts/a.mjs': 5, 'scripts/b.mjs': 5, 'scripts/c.mjs': 1}});
  const once = packLongestFirst(['scripts/c.mjs', 'scripts/b.mjs', 'scripts/a.mjs'], table);
  const twice = packLongestFirst(['scripts/b.mjs', 'scripts/c.mjs', 'scripts/a.mjs'], table);
  assert.deepEqual(once.bins, twice.bins);
  assert.deepEqual(once.sums, twice.sums);
  assert.deepEqual(once.bins, [['scripts/a.mjs', 'scripts/c.mjs'], ['scripts/b.mjs']]);
  assert.deepEqual(once.sums, [6, 5]);
});

test('a file missing from the duration table uses the median and the file set is unchanged', () => {
  const table = fileDurationTable({files: {'scripts/a.mjs': 10, 'scripts/c.mjs': 30}});
  assert.equal(table.medianSeconds, 20);
  const packed = packLongestFirst(['scripts/a.mjs', 'scripts/new.mjs', 'scripts/c.mjs'], table);
  assert.equal(packed.weight('scripts/new.mjs'), 20);
  const byName = (left, right) => left < right ? -1 : left > right ? 1 : 0;
  assert.deepEqual(packed.bins.flat().sort(byName), ['scripts/a.mjs', 'scripts/c.mjs', 'scripts/new.mjs']);
  const files = {'scripts/a.mjs': 10, 'scripts/c.mjs': 30, 'scripts/b.mjs': 4};
  const rebuilt = rebuildNotifyStages(PARALLEL_FIXTURE, {files}, {parallelWallSeconds: 40, weightOf: () => 1});
  assert.equal(rebuilt.split, true);
  const after = rebuilt.commands.filter(isParallelStage).flatMap(commandFiles);
  assert.deepEqual([...after].sort(byName), ['scripts/a.mjs', 'scripts/b.mjs', 'scripts/c.mjs', 'scripts/d.mjs']);
  assert.equal(rebuilt.commands.filter(isParallelStage).length, 2);
  const again = rebuildNotifyStages(rebuilt.commands, {files}, {parallelWallSeconds: 40, weightOf: () => 1});
  assert.deepEqual(again.commands, rebuilt.commands);
});

test('missing per-file durations fall back to one parallel stage', () => {
  for (const document of [null, {}, {files: {}}, {files: []}, {files: {'scripts/a.mjs': 'no'}}]) {
    const rebuilt = rebuildNotifyStages(PARALLEL_FIXTURE, document);
    assert.equal(rebuilt.split, false, JSON.stringify(document));
    const parallel = rebuilt.commands.filter(isParallelStage);
    assert.equal(parallel.length, 1);
    assert.deepEqual(commandFiles(parallel[0]), [...PARALLEL_FILES].sort());
    assert.equal(rebuilt.commands.filter(isSerial => isSerial.includes('--test-concurrency=1')).length, 1);
  }
});

test('the committed suite is the generator split of its file durations', () => {
  const document = JSON.parse(readFileSync(new URL('./notify-stage-durations.json', import.meta.url), 'utf8'));
  const table = normalizeDurationTable(document);
  const rebuilt = rebuildNotifyStages(stages, document, {
    parallelWallSeconds: document.parallelWallSeconds,
    weightOf: command => stageWeightDetail(command, table).seconds,
  });
  assert.equal(rebuilt.split, true);
  assert.deepEqual(rebuilt.commands, stages);
  const parallel = stages.filter(isParallelStage);
  assert.equal(parallel.length, 2);
  const files = parallel.flatMap(commandFiles);
  assert.equal(new Set(files).size, files.length);
  const batches = parallel.concat(stages.filter(command => command.includes('--test-concurrency=1') && command.includes('scripts/test-check-no-handler-native-wait.mjs')));
  assert.equal(batches.at(-1).includes('--test-concurrency=1'), true);
});

test('a top-level node:test result line keeps the name and duration_ms', () => {
  assert.deepEqual(parseTopLevelTestMessage('✔ alpha case runs (1500.5ms)'), {name: 'alpha case runs', seconds: 1.5005});
  assert.equal(parseTopLevelTestMessage('  ✔ nested case (10ms)'), null);
  assert.equal(parseTopLevelTestMessage('✔ scripts\\a.mjs (10ms)'), null);
  assert.equal(parseTopLevelTestMessage('ℹ duration_ms 10'), null);
});

test('file names come from exact tests, unique templates, literal ties, and an owned module', () => {
  const index = buildFileNameIndex([
    {file: 'scripts/a.mjs', source: "test('alpha case runs', () => {});\n"},
    {file: 'scripts/b.mjs', source: 'test(`skill mutant ${name}`, () => {});\n'},
    {file: 'scripts/c.mjs', source: "test(`mutant killed: ${name}`, () => {});\nconst name = 'cold body stays';\n"},
    {file: 'scripts/d.mjs', source: "test(`mutant killed: ${name}`, () => {});\nconst name = 'warm body stays';\n"},
    {file: 'scripts/e.mjs', source: 'test(scenario.name, () => {});\n', ownedSources: ["export const VIEW = [{name: 'plan7 monster stays on the page for the whole beat'}];\n"]},
    {file: 'scripts/f.mjs', source: "test('same long name is shared', () => {});\n"},
    {file: 'scripts/g.mjs', source: "test('same long name is shared', () => {});\n"},
  ]);
  assert.equal(index.assign('alpha case runs'), 'scripts/a.mjs');
  assert.equal(index.assign('skill mutant missing-helper'), 'scripts/b.mjs');
  assert.equal(index.assign('mutant killed: cold body stays'), 'scripts/c.mjs');
  assert.equal(index.assign('mutant killed: warm body stays'), 'scripts/d.mjs');
  assert.equal(index.assign('plan7 monster stays on the page for the whole beat'), 'scripts/e.mjs');
  assert.equal(index.assign('same long name is shared'), null);
  assert.deepEqual(index.assign('alpha case runs'), index.assign('alpha case runs'));
});

test('rolled-up file time is the parallel stage only, and a ✔ path line wins', () => {
  const log = [
    'test (a)\tSTEP\t2026-11-11T00:00:00.0000000Z notify shard 1/2: 1 of 2 stages',
    'test (a)\tSTEP\t2026-11-11T00:00:01.0000000Z ✔ alpha case runs (1500ms)',
    'test (a)\tSTEP\t2026-11-11T00:00:01.1000000Z ✔ alpha case runs (200ms)',
    'test (a)\tSTEP\t2026-11-11T00:00:01.2000000Z   ✔ nested case (9000ms)',
    'test (a)\tSTEP\t2026-11-11T00:00:01.3000000Z ✔ scripts\\a.mjs (4000ms)',
    'test (a)\tSTEP\t2026-11-11T00:00:02.0000000Z NOTIFY-STAGE PASS 0 node scripts/a.mjs (+1 files)',
    'test (a)\tSTEP\t2026-11-11T00:00:03.0000000Z ✔ alpha case runs (9000ms)',
    'test (a)\tSTEP\t2026-11-11T00:00:04.0000000Z NOTIFY-STAGE PASS 0 node scripts/b.mjs',
  ].join('\n');
  const index = buildFileNameIndex([{file: 'scripts/a.mjs', source: "test('alpha case runs', () => {});\n"}]);
  index.parallelLabel = 'node scripts/a.mjs (+1 files)';
  const collected = durationsFromGhLog(log, () => ['node scripts/a.mjs (+1 files)', 'node scripts/b.mjs'], () => ['scripts/a.mjs'], index);
  assert.deepEqual(collected.files.map(item => [item.file, item.seconds]), [['scripts/a.mjs', 4]]);
});

test('vitest shard step walls are the npmtest started_at to completed_at pair', () => {
  const jobs = [
    {name: 'fast', steps: [{name: 'npmtest（npm test）', conclusion: 'success', started_at: '2026-11-11T00:00:00Z', completed_at: '2026-11-11T00:01:00Z'}]},
    {name: 'test (a, 1/2, 2/2)', steps: [
      {name: 'notify（test:g211-notify）', conclusion: 'success', started_at: '2026-11-11T07:41:57Z', completed_at: '2026-11-11T08:43:55Z'},
      {name: 'npmtest（npm test）', conclusion: 'success', started_at: '2026-11-11T08:45:30Z', completed_at: '2026-11-11T08:58:45Z'},
    ]},
    {name: 'test (b, 2/2, 1/2)', steps: [
      {name: 'npmtest（npm test）', conclusion: 'skipped', started_at: '2026-11-11T08:26:52Z', completed_at: '2026-11-11T08:26:52Z'},
      {name: 'npmtest（npm test）', conclusion: 'success', started_at: '2026-11-11T08:26:52Z', completed_at: '2026-11-11T08:39:22Z'},
    ]},
  ];
  assert.deepEqual(vitestShardWallsFromJobs(jobs), {'1/2': 750, '2/2': 795});
  assert.equal(vitestShardWallsFromJobs([{name: 'test (a, 1/2, 2/2)', steps: []}]), null);
});

test('a durations table with vitest shard seconds replaces the local 353/186 pair', () => {
  const commands = Array.from({length: 4}, (_, index) => ['node', `scripts/s${index}.mjs`]);
  const stageMap = Object.fromEntries(commands.map(command => [describeStage(command[0], command.slice(1)), 100]));
  const measured = planNotifyLanes(commands, {durations: {stages: stageMap, vitestShardSeconds: {'2/2': 10, '1/2': 0}}});
  const fallback = planNotifyLanes(commands, {durations: {stages: stageMap}});
  const broken = planNotifyLanes(commands, {durations: {stages: stageMap, vitestShardSeconds: {'2/2': 'x', '1/2': 1}}});
  assert.deepEqual(measured.vitest, [10, 0]);
  assert.deepEqual(fallback.vitest, [...VITEST_PAIRED_SECONDS]);
  assert.deepEqual(broken.vitest, [...VITEST_PAIRED_SECONDS]);
  assert.notEqual(measured.cut, fallback.cut);
  assert.deepEqual(vitestExtrasFromTable(normalizeDurationTable({stages: stageMap, vitestShardSeconds: {'2/2': 10, '1/2': 0}})), [10, 0]);
});

test('duration fallback warns, and adds a GitHub annotation only when GITHUB_ACTIONS is set', {timeout: 30000}, () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const source = `
    import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
    import {tmpdir} from 'node:os';
    import {join} from 'node:path';
    import {shardStages, stages} from './scripts/run-notify-suite.mjs';
    const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'notify-duration-warn-'));
    try {
      const bad = join(dir, 'bad.json');
      writeFileSync(bad, '{');
      shardStages(stages, 1, 2, {durationsPath: bad});
      shardStages(stages, 1, 2, {durationsPath: join(dir, 'missing.json')});
    } finally { rmSync(dir, {recursive: true, force: true}); }
  `;
  const run = actions => {
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    if (typeof env.NODE_OPTIONS === 'string') {
      const stripped = env.NODE_OPTIONS.replace(/--import(?:=|\s+)\S+/g, '').trim();
      if (stripped) env.NODE_OPTIONS = stripped;
      else delete env.NODE_OPTIONS;
    }
    if (actions) env.GITHUB_ACTIONS = 'true';
    else delete env.GITHUB_ACTIONS;
    return spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      cwd: root, env, encoding: 'utf8', timeout: 20000, windowsHide: true,
    });
  };
  const plain = run(false);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stderr, /notify durations unavailable, count split fallback: .*bad\.json/);
  assert.match(plain.stderr, /notify durations unavailable, count split fallback: .*missing\.json/);
  assert.doesNotMatch(plain.stdout, /::warning::/);
  const actions = run(true);
  assert.equal(actions.status, 0, actions.stderr);
  assert.match(actions.stderr, /notify durations unavailable, count split fallback: .*bad\.json/);
  assert.match(actions.stdout, /::warning::notify durations unavailable, count split fallback: .*bad\.json/);
  assert.match(actions.stdout, /::warning::notify durations unavailable, count split fallback: .*missing\.json/);
  const warnings = [];
  const logs = [];
  reportDurationFallback('missing.json', {}, {warn: message => warnings.push(message), log: message => logs.push(message)});
  reportDurationFallback('missing.json', {GITHUB_ACTIONS: 'true'}, {warn: message => warnings.push(message), log: message => logs.push(message)});
  assert.equal(warnings.length, 2);
  assert.deepEqual(logs, ['::warning::notify durations unavailable, count split fallback: missing.json']);
});

test('check derives bin walls from the per-file table when stored bin labels are absent', () => {
  const document = JSON.parse(readFileSync(new URL('./notify-stage-durations.json', import.meta.url), 'utf8'));
  const labels = stages.filter(isParallelStage).map(command => describeStage(command[0], command.slice(1)));
  assert.equal(labels.length, 2);
  delete document.stages[labels[0]];
  delete document.stages[labels[1]];
  assert.equal(checkDurationDocument(document, stages).sourceRunIds.length >= 5, true);
});

test('check still rejects a durations file that cannot rebuild the suite', () => {
  const empty = JSON.parse(readFileSync(new URL('./notify-stage-durations.json', import.meta.url), 'utf8'));
  empty.files = {};
  assert.throws(() => checkDurationDocument(empty, stages), /files must be a non-empty map/);
  // The bins are derived at run time now: a changed duration re-packs them, it can no longer "drift" a committed split.
  const repacked = JSON.parse(readFileSync(new URL('./notify-stage-durations.json', import.meta.url), 'utf8'));
  repacked.files[Object.keys(repacked.files)[0]] = 1e9;
  assert.doesNotThrow(() => checkDurationDocument(repacked, stages));
  const corrupt = JSON.parse(readFileSync(new URL('./notify-stage-durations.json', import.meta.url), 'utf8'));
  corrupt.files[Object.keys(corrupt.files)[0]] = 'slow';
  assert.throws(() => checkDurationDocument(corrupt, stages), /files must be a non-empty map/);
  const badPair = JSON.parse(readFileSync(new URL('./notify-stage-durations.json', import.meta.url), 'utf8'));
  badPair.vitestShardSeconds = {'1/2': -1, '2/2': 1};
  assert.throws(() => checkDurationDocument(badPair, stages), /vitestShardSeconds/);
});

test('the committed durations file supplies vitest shard walls instead of the local pair', () => {
  const document = JSON.parse(readFileSync(new URL('./notify-stage-durations.json', import.meta.url), 'utf8'));
  const extras = vitestExtrasFromTable(document);
  assert.deepEqual(extras, [document.vitestShardSeconds['2/2'], document.vitestShardSeconds['1/2']]);
  assert.notDeepEqual(extras, [...VITEST_PAIRED_SECONDS]);
  assert.ok(document.vitestShardSamples['1/2'] >= 5);
  assert.equal(document.vitestShardSamples['1/2'], document.vitestShardSamples['2/2']);
});

test('log collection keeps a file duration only for the shard that owns it', () => {
  const log = [
    'test (a)\tSTEP\t2026-11-11T00:00:00.0000000Z notify shard 1/2: 1 of 1 stages',
    'test (a)\tSTEP\t2026-11-11T00:00:01.0000000Z ✔ scripts\\a.mjs (1500.5ms)',
    'test (a)\tSTEP\t2026-11-11T00:00:01.1000000Z ✔ scripts\\other.mjs (10ms)',
    'test (a)\tSTEP\t2026-11-11T00:00:02.0000000Z NOTIFY-STAGE PASS 0 node scripts/a.mjs',
  ].join('\n');
  const collected = durationsFromGhLog(log, () => ['node scripts/a.mjs'], () => ['scripts/a.mjs']);
  assert.deepEqual(collected.files, [{file: 'scripts/a.mjs', seconds: 1.5005, job: 'test (a)'}]);
});
