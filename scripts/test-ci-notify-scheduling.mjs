// G8L-211 D23-5: change execution lanes, never the assertions or the selected tests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';

import {plan, compilePlan, notifyActions} from './run-notify-suite.mjs';

const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;

const command = compilePlan(plan, scripts, 'win32').map(args => args.join(' ')).join(' && ');
const batches = command.split(' && ').filter(part => /\bnode .* --test /.test(part));
const guards = [
  'test-check-no-handler-native-wait.mjs',
  'test-check-no-handler-native-wait-dated.mjs',
  'test-handler-native-wait-review.mjs',
  'test-handler-native-wait-runtime.mjs',
  'test-handler-native-wait-release.mjs',
  'test-handler-native-wait-wiring.mjs',
];

test('notify uses two bounded file workers and retains a separate serial handler lane', () => {
  assert.equal(batches.length, 2);
  assert.match(batches[0], /^node --max-old-space-size=2048 --test --test-concurrency=2 /);
  assert.match(batches[1], /^node --max-old-space-size=2048 --test --test-concurrency=1 /);
  assert.deepEqual(batches[1].match(/scripts\/[^ ]+\.mjs/g), ['scripts/test-dashboard-served-channels.mjs', ...guards.map(name => `scripts/${name}`)]);
  assert.ok(command.includes('scripts/test-dashboard-static-files.mjs && ' + batches[1]), 'served-channels immediately follows static-files in the existing serial lane');
});

test('Linux scheduling preserves both bounded lanes and six guards while declaring served incompatible', () => {
  const served = 'scripts/test-dashboard-served-channels.mjs';
  const linux = compilePlan(plan, scripts, 'linux');
  const windows = compilePlan(plan, scripts, 'win32');
  const inventory = notifyActions(plan, scripts, 'linux');
  const linuxBatches = linux.filter(args => args.includes('--test'));
  assert.equal(linuxBatches.length, 2);
  assert.equal(linuxBatches[0][3], '--test-concurrency=2');
  assert.equal(linuxBatches[1][3], '--test-concurrency=1');
  assert.deepEqual(linuxBatches[1].slice(4), guards.map(name => `scripts/${name}`));
  assert.deepEqual(inventory.flatMap(action => action.platformIncompatible ?? []), [served]);
  assert.deepEqual(linux, windows.map(args => args.filter(arg => arg !== served)), 'only served changes execution eligibility');
  assert.equal(inventory.flatMap(action => action.files).filter(file => file === served).length, 1);
  assert.equal(expandNotifyCommand(scripts['test:g211-notify']), compilePlan().map(args => args.join(' ')).join(' && '),
    'the real package entry remains connected on the host platform');
});

test('notify lanes select each literal test once without name or skip filters', () => {
  const files = batches.flatMap(part => part.match(/scripts\/[^ ]+\.mjs/g) ?? []);
  assert.equal(new Set(files).size, files.length);
  assert.ok(files.length > guards.length);
  for (const name of guards) assert.equal(files.filter(file => file === `scripts/${name}`).length, 1);
  assert.doesNotMatch(command, /--test-(?:name|skip)-pattern|--test-only/);
});

test('notify keeps its setup and all trailing guards in their original sequence', () => {
  assert.ok(command.startsWith('npm run test:card-synthesis && node scripts/check-dashboard-syntax.mjs && '));
  assert.ok(command.endsWith(' && node scripts/check-no-state-polling.mjs && node scripts/gen-reason-text.mjs --check && node scripts/check-flow-registry.mjs && node --max-old-space-size=2048 scripts/check-no-handler-native-wait.mjs && npm run test:g211-async-q && npm run test:g211-tt'));
  assert.match(scripts['test:handler-native-wait'], /^node --max-old-space-size=2048 --test --test-concurrency=1 /);
});
