import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stages, runNotifySuite} from './run-notify-suite.mjs';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';

const baseline = JSON.parse(readFileSync(new URL('./fixtures/notify-suite-migration-baseline.json', import.meta.url)));

test('notify migration preserves all nine original stages, exact arguments, order and 209 file arguments', () => {
  assert.equal(baseline.length, 9);
  assert.equal(baseline.flat().filter(arg => arg.endsWith('.mjs')).length, 209);
  assert.equal(createHash('sha256').update(JSON.stringify(baseline)).digest('hex'),
    '550de2a57e6d9d6fb19b36601e19b47fb2ad1ab2b6ec7063e883af7cc9e43443');
  const command = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).scripts['test:g211-notify'];
  assert.ok(command.length < 8191);
  assert.match(command, /^node scripts\/run-notify-suite\.mjs/);
});

test('scheduled notify retains every frozen file and names every added file exactly once', () => {
  const files = stages.flat().filter(arg => arg.endsWith('.mjs'));
  assert.equal(files.filter(file => file === 'scripts/test-g211-account-viewer-takeover.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-g211-account-viewer-takeover-mutations.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-pa-command-hint.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-pa-command-hint-mutations.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-state-sse-capacity-mutations.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-state-sse-capacity.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-u2-mail-hint.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-u2-mail-hint-mutations.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-auction-watch-param.mjs').length, 1);
  // main #522 keeps its registration; #523 appends the approved lobby test.
  assert.equal(files.filter(file => file === 'scripts/test-restart-map-conf.mjs').length, 1);
  // main #521 keeps both manifest registrations; #523 appends the approved lobby test.
  assert.equal(files.filter(file => file === 'scripts/test-web-manifest-runtime.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-web-manifest-runtime-mutations.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-lobby-sins-chest.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-g211-skill-family.mjs').length, 1);
  assert.equal(files.filter(file => file === 'scripts/test-g211-skill-family-mutations.mjs').length, 1);
  const frozen = new Set(baseline.flat().filter(arg => arg.endsWith('.mjs')));
  assert.equal(files.length, new Set(files).size, 'no repeated files across stages');
  for (const file of frozen) assert.ok(files.includes(file), `missing frozen file: ${file}`);
  // Discover the required set independently, using the existing disposition policy.
  const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).scripts;
  const dispositions = JSON.parse(readFileSync(new URL('./fixtures/g211-test-dispositions.json', import.meta.url)));
  const excluded = new Set(dispositions.flatMap(group => group.files));
  const indirect = new Set([
    scripts.pretest ?? '', scripts.test,
    ...stages.filter(([program]) => program === 'npm').map(([, , name]) => scripts[name]),
  ].flatMap(command => command.match(/\bscripts\/test-[\w.-]+\.mjs\b/g) ?? []));
  const required = readdirSync(new URL('./', import.meta.url))
    .filter(name => /^test-.*\.mjs$/.test(name)).map(name => 'scripts/' + name)
    .filter(file => !excluded.has(file) && !indirect.has(file));
  assert.deepEqual([...files].sort(), [...new Set([
    ...frozen, ...required, 'scripts/run-orphan-mutations.mjs',
  ])].sort(), 'every required test must be registered; no unexpected files');
  const serial = stages.filter(args => args.includes('--test-concurrency=1'));
  const parallel = stages.filter(args => args.includes('--test-concurrency=2'));
  assert.equal(serial.length, 1);
  assert.equal(parallel.length, 1);
  const parallelFiles = parallel[0].filter(arg => arg.endsWith('.mjs'));
  assert.deepEqual(parallelFiles, [...parallelFiles].sort(), 'insert parallel notify tests in path order');
  assert.deepEqual(serial[0].slice(4), [
    'scripts/test-check-no-handler-native-wait.mjs',
    'scripts/test-check-no-handler-native-wait-dated.mjs',
    'scripts/test-handler-native-wait-review.mjs',
    'scripts/test-handler-native-wait-runtime.mjs',
    'scripts/test-handler-native-wait-release.mjs',
    'scripts/test-handler-native-wait-wiring.mjs',
  ]);
});

test('CI wiring fixture expands only the connected real runner, preserving all arguments and outer steps', () => {
  const expanded = stages.map(args => args.join(' ')).join(' && ');
  assert.equal(expandNotifyCommand('node scripts/run-notify-suite.mjs'), expanded);
  assert.equal(expandNotifyCommand('npm run before && node scripts/run-notify-suite.mjs && node after.mjs'),
    `npm run before && ${expanded} && node after.mjs`);
  for (const disconnected of ['node other.mjs', 'node scripts/run-notify-suite.mjs.bak', 'node scripts/run-notify-suite.mjs --disabled'])
    assert.equal(expandNotifyCommand(disconnected), disconnected, 'do not invent coverage when the runner is disconnected');
});

test('notify runner propagates child failure and does not continue later stages', () => {
  assert.equal(runNotifySuite([['node', '-e', 'process.exit(23)'], ['node', '-e', 'process.exit(24)']]), 23);
  assert.equal(runNotifySuite([['node', '-e', 'process.exit(0)']]), 0);
});

test('notify runner runs every exit-0 stage in order', () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-runner-'));
  const file = join(dir, 'marks.txt');
  const mark = label => ['node', '-e', `require('fs').appendFileSync(process.argv[1], process.argv[2])`, file, label];
  try {
    assert.equal(runNotifySuite([mark('A\n'), mark('B\n'), mark('C\n')]), 0);
    assert.equal(readFileSync(file, 'utf8'), 'A\nB\nC\n');
  } finally {rmSync(dir, {recursive: true, force: true});}
});
