import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stages, runNotifySuite} from './run-notify-suite.mjs';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';

const baseline = JSON.parse(readFileSync(new URL('./fixtures/notify-suite-migration-baseline.json', import.meta.url)));

test('notify migration preserves all nine original stages, exact arguments, order and 210 file arguments', () => {
  assert.equal(baseline.length, 9);
  assert.equal(baseline.flat().filter(arg => arg.endsWith('.mjs')).length, 210);
  assert.equal(createHash('sha256').update(JSON.stringify(baseline)).digest('hex'),
    '5b53822c587c4aafeef4a4255500c1c7080519076a3cc8be6d221c28bce3f64e');
  const command = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).scripts['test:g211-notify'];
  assert.ok(command.length < 8191);
  assert.match(command, /^node scripts\/run-notify-suite\.mjs/);
});

test('scheduled notify retains every frozen file and names every added file exactly once', () => {
  const files = stages.flat().filter(arg => arg.endsWith('.mjs'));
  const frozen = new Set(baseline.flat().filter(arg => arg.endsWith('.mjs')));
  assert.equal(files.length, new Set(files).size, 'no repeated files across stages');
  for (const file of frozen) assert.ok(files.includes(file), `missing frozen file: ${file}`);
  assert.deepEqual(files.filter(file => !frozen.has(file)), [
    'scripts/test-pa-readers.mjs',
    'scripts/test-pa-readers-integration.mjs',
    'scripts/test-pa-reader-origins.mjs',
    'scripts/test-g211-gone-preserves-behavior.mjs',
    'scripts/test-g211-cold-gone.mjs',
    'scripts/test-w2-f-reload-bootstrap.mjs',
    'scripts/test-w2-f-arrival-status.mjs',
    'scripts/test-dashboard-asset-versions.mjs',
    'scripts/test-dashboard-asset-build.mjs',
    'scripts/test-dashboard-module-versions.mjs',
    'scripts/test-dashboard-module-csp.mjs',
    'scripts/test-web-readonly-performance.mjs',
    'scripts/test-w2-f-admin-result-identity.mjs',
    'scripts/test-w2-f-social-lifecycle.mjs',
    'scripts/test-w2-f-notify-runner.mjs',
    'scripts/test-g211-standby-reason-text.mjs',
    'scripts/test-w-hunt-a-capability-cache.mjs',
    'scripts/test-w-hunt-a-admission.mjs',
    'scripts/test-w-hunt-a-receipt.mjs',
    'scripts/test-w-hunt-a-closure.mjs',
    'scripts/test-w-hunt-a-film.mjs',
    'scripts/test-w-hunt-a-mutation-reporter.mjs',
    'scripts/test-w2-f-fix32-recovery-events.mjs',
    'scripts/test-w2-f-fix32-overlap-cap.mjs',
    'scripts/test-ci-notify-scheduling.mjs',
    'scripts/test-g211-game-cli.mjs',
    'scripts/test-g211-game-cli-mutations.mjs',
    'scripts/test-character-backup.mjs',
    'scripts/test-character-backup-adapter.mjs',
    'scripts/test-character-backup-cli.mjs',
    'scripts/test-character-backup-mutations.mjs',
    'scripts/test-local-admin-player-session.mjs',
    'scripts/test-admin-game-cli.mjs',
    'scripts/test-admin-game-cli-mutations.mjs',
    'scripts/test-g211-cli-shutdown.mjs',
    'scripts/test-south-gate-spawn-source.mjs',
    'scripts/test-world-tree-merchant-chain.mjs',
    'scripts/test-world-tree-teleport-intent.mjs',
    'scripts/test-world-tree-hub-navigation.mjs',
    'scripts/test-w-result-a-abandon-reconnect.mjs',
    'scripts/test-player-tooling-performance.mjs',
  ]);
  const serial = stages.filter(args => args.includes('--test-concurrency=1'));
  const parallel = stages.filter(args => args.includes('--test-concurrency=2'));
  assert.equal(serial.length, 1);
  assert.equal(parallel.length, 1);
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
