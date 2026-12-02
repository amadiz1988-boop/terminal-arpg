import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stages, runNotifySuite} from './run-notify-suite.mjs';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';
import {readNotifyRegistry} from './lib/notify-registry.mjs';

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
  const frozen = new Set(baseline.flat().filter(arg => arg.endsWith('.mjs')));
  const registry = readNotifyRegistry();
  const named = [...registry.existing, ...registry.added];
  assert.equal(named.length, new Set(named).size, 'no repeated registry files');
  for (const [group, entries] of Object.entries(registry))
    assert.deepEqual(entries, [...entries].sort(), `insert ${group} notify registrations in path order`);
  assert.deepEqual([...named].sort(), files.filter(file => !frozen.has(file)).sort(),
    'every non-frozen file must be explicitly registered');
  for (const file of named)
    assert.equal(files.filter(value => value === file).length, 1, `named file must be scheduled exactly once: ${file}`);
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
  const byName = (left, right) => left < right ? -1 : left > right ? 1 : 0;
  assert.deepEqual([...files].sort(byName), [...new Set([
    ...frozen, ...required, 'scripts/run-orphan-mutations.mjs',
  ])].sort(byName), 'every required test must be registered; no unexpected files');
  const serial = stages.filter(args => args.includes('--test-concurrency=1'));
  const parallel = stages.filter(args => args.includes('--test-concurrency=2'));
  assert.equal(serial.length, 1);
  // G8L-211 lane balance: the one parallel list is two duration bins, each still path-sorted.
  assert.equal(parallel.length, 2);
  for (const stage of parallel) {
    const parallelFiles = stage.filter(arg => arg.endsWith('.mjs'));
    assert.deepEqual(parallelFiles, [...parallelFiles].sort((left, right) => left < right ? -1 : left > right ? 1 : 0), 'insert parallel notify tests in path order');
  }
  assert.deepEqual(serial[0].slice(4), [
    'scripts/test-check-no-handler-native-wait.mjs',
    'scripts/test-check-no-handler-native-wait-dated.mjs',
    'scripts/test-handler-native-wait-review.mjs',
    'scripts/test-handler-native-wait-runtime.mjs',
    'scripts/test-handler-native-wait-release.mjs',
    'scripts/test-handler-native-wait-wiring.mjs',
  ]);
});

test('W-SIGHT-1 public behavior and memory mutation tests are explicitly registered and scheduled', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-sight-entities.mjs', 'scripts/test-g211-sight-entity-mutations.mjs', 'scripts/test-g211-odin-n45-mutations.mjs', 'scripts/test-g211-odin-n45-virtue.mjs',
    'scripts/test-g211-sight-mutations.mjs', 'scripts/test-g211-sight-relay.mjs',
    'scripts/test-g211-odin-sight-wiring.mjs', 'scripts/test-g211-odin-sight-mutations.mjs',
    'scripts/test-g211-odin-sight-view.mjs', 'scripts/test-odin-sight-view.mjs', 'scripts/test-odin-sight-view-interaction.mjs', 'scripts/test-odin-sight-view-legacy-rules.mjs', 'scripts/test-odin-sight-view-mutations.mjs', 'scripts/test-odin-sight-view-review-r2.mjs', 'scripts/test-odin-sight-view-survivors.mjs']) {
    assert.ok(registry.added.includes(file), `missing explicit sight registration: ${file}`);
    assert.equal(stages.flat().filter(value => value === file).length, 1, `missing/duplicate sight stage: ${file}`);
  }
});

test('Odin scene and private monster asset tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-fx-hook-browser.mjs', 'scripts/test-g211-mutation-scope.mjs', 'scripts/test-odin-a0-async.mjs', 'scripts/test-odin-a0-combat-mutations.mjs', 'scripts/test-odin-a0-combat.mjs', 'scripts/test-odin-combat-scene.mjs', 'scripts/test-odin-combat-scene-mutations.mjs', 'scripts/test-odin-monster-private-assets.mjs', 'scripts/test-odin-close-frames.mjs', 'scripts/test-g211-odin-transition-smooth.mjs', 'scripts/test-odin-seam-gap-mutations.mjs', 'scripts/test-odin-seam-gap.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('Odin skill cue data-layer test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-skill-cues.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('Odin skill effect wiring test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-skillfx-wiring.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('Odin skill effect page-frame test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-skillfx-browser.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('Odin state cue data-layer test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-state-cues.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('Odin skill cue Legacy differential test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-skill-legacy-diff.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('Odin K1 skill packet wiring test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-k1-skill-packet.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('Odin K1 Legacy tick differential test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-k1-legacy-ticks.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('Odin state cue Legacy differential test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-state-cues-legacy.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('S16-B state draw tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-state-draw.mjs', 'scripts/test-g211-odin-state-draw-life.mjs', 'scripts/test-g211-odin-state-draw-perf.mjs', 'scripts/test-g211-odin-state-draw-browser.mjs', 'scripts/test-g211-odin-state-draw-mutations.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('P1 entity port tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-entity-port.mjs', 'scripts/test-g211-odin-entity-port-perf.mjs', 'scripts/test-g211-odin-entity-port-mutations.mjs', 'scripts/test-g211-odin-entity-vendor.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('B1 vendored screen pipeline test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-rbl-vendor.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('G3 FX scope test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-fx-g3.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('K6a FX SPR/2D tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-fx-k6a.mjs', 'scripts/test-g211-odin-fx-k6a-edges.mjs', 'scripts/test-g211-odin-fx-k6a-mutations.mjs', 'scripts/test-g211-odin-fx-k6a-browser.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('Odin hero katar (weapon view) tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-hero-katar.mjs', 'scripts/test-g211-odin-hero-katar-mutations.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('G4 Legacy parity harness tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-legacy-parity-lock.mjs', 'scripts/test-g211-legacy-parity-paperdoll.mjs', 'scripts/test-g211-legacy-parity-mutations.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('Odin hair colour / attack table tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-hair-attack.mjs', 'scripts/test-g211-odin-hair-attack-mutations.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('S17 distance volume tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-sound-distance.mjs', 'scripts/test-g211-sound-distance-browser.mjs', 'scripts/test-g211-sound-distance-mutations.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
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
