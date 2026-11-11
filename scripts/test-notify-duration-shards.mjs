import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  buildDurationDocument, durationsFromGhLog, stageLabels,
} from './gen-notify-stage-durations.mjs';
import {
  describeStage, medianSeconds, normalizeDurationTable, planNotifyLanes, shardStages, shardStagesByCount,
  stageWeightDetail, stages, VITEST_PAIRED_SECONDS,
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
