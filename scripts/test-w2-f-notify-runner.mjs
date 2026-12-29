import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stages, runNotifySuite} from './run-notify-suite.mjs';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';
import {readNotifyRegistry} from './lib/notify-registry.mjs';

const baseline = JSON.parse(readFileSync(new URL('./fixtures/notify-suite-migration-baseline.json', import.meta.url)));

test('notify migration preserves all nine original stages, exact arguments, order and 205 file arguments', () => {
  // 209 → 205：四支測的功能已經拿掉，測試跟著刪（12/16 5b494838f：snapback-r8、snapback-r12b、wake-bound；12/17 23f123296：w2-fix26-readback-settle）。
  assert.equal(baseline.length, 9);
  assert.equal(baseline.flat().filter(arg => arg.endsWith('.mjs')).length, 205);
  assert.equal(createHash('sha256').update(JSON.stringify(baseline)).digest('hex'),
    '53484d5a0aacf1f8759bd0334e390add7f1b36767a08cd6b53ef2cfdff451b2c');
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
    'scripts/test-g211-odin-sight-wiring.mjs', 'scripts/test-g211-odin-sight-mutations.mjs']) {
    assert.ok(registry.added.includes(file), `missing explicit sight registration: ${file}`);
    assert.equal(stages.flat().filter(value => value === file).length, 1, `missing/duplicate sight stage: ${file}`);
  }
});

test('Odin scene and private monster asset tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-mutation-scope.mjs', 'scripts/test-odin-monster-private-assets.mjs', 'scripts/test-odin-close-frames.mjs', 'scripts/test-g211-odin-transition-smooth.mjs', 'scripts/test-odin-seam-gap-mutations.mjs', 'scripts/test-odin-seam-gap.mjs']) {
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

test('G8L-211 PK-N1 hub notify CLI test has both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-pa-hub-notify.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('G8L-211 service shell exit tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-service-shell-exit-browser.mjs', 'scripts/test-service-shell-exit-mutations.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('G8L-211 portable storage and shop tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-portable-big.mjs', 'scripts/test-portable-service.mjs', 'scripts/test-portable-service-browser.mjs', 'scripts/test-portable-service-mutations.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('G8L-211 PK-W2 Kafra values tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-pkw2-kafra-values.mjs', 'scripts/test-g211-pkw2-kafra-values-mutations.mjs']) {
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

// G8L-211 A1 R3 (work order item 3): the self-written eye path is archived with the tests that only test it (REPORT D31). They stay readable in
// scripts/archive/self-written/ but are neither scheduled nor registered, so the suite never runs code the page no longer loads.
test('R3 archived self-written tests are kept in scripts/archive/self-written, unscheduled and unregistered', () => {
  const registry = readNotifyRegistry();
  for (const name of [
    'test-odin-ground-web',
    'test-odin-ground-web-mutations',
    'test-odin-ground-light-web',
    'test-odin-ground-light-web-mutations',
    'test-odin-ground-slope-web',
    'test-odin-ground-light-select',
    'test-odin-ground-slope-mutations',
    'test-odin-a0-async',
    'test-odin-a0-combat',
    'test-odin-a0-combat-mutations',
    'test-odin-combat-scene',
    'test-odin-combat-scene-mutations',
    'test-odin-sight-view',
    'test-odin-sight-view-interaction',
    'test-odin-sight-view-legacy-rules',
    'test-odin-sight-view-mutations',
    'test-odin-sight-view-review-r2',
    'test-odin-sight-view-survivors',
    'test-g211-odin-sight-view',
    'test-g211-fx-eye',
    'test-g211-fx-mutations',
    'test-g211-fx-hook-browser',
    'test-g211-fx-webgl-browser',
    'test-g211-fx-sight-browser',
    'test-g211-fx-sight-eye',
    'test-g211-fx-sight-mutations',
    'test-g211-odin-fx-k6a',
    'test-g211-odin-fx-k6a-mutations',
    'test-g211-odin-fx-k6a-edges',
    'test-g211-odin-fx-k6a-browser',
    'test-g211-odin-skillfx-wiring',
    'test-g211-skillfx-browser',
    'test-g211-odin-k1-skill-packet',
    'test-g211-odin-state-draw',
    'test-g211-odin-state-draw-browser',
    'test-g211-odin-state-draw-mutations',
    'test-g211-odin-state-draw-perf',
    'test-g211-odin-state-draw-life',
    'test-g211-eye-alloc',
    'test-g211-eye-alloc-mutations',
    'test-g211-odin-hero-katar',
    'test-g211-odin-hero-katar-mutations',
  ]) {
    assert.ok(existsSync(new URL(`./archive/self-written/${name}.mjs`, import.meta.url)), `${name} is archived`);
    assert.equal(existsSync(new URL(`./${name}.mjs`, import.meta.url)), false, `${name} left the live tests`);
    assert.equal(stages.flat().filter(arg => arg.includes(`${name}.mjs`)).length, 0, `${name} is not scheduled`);
    assert.equal(registry.added.filter(arg => arg.includes(`${name}.mjs`)).length, 0, `${name} is not registered`);
  }
});

test('G8L-211 chat room P1 tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-chat-room-contract.mjs', 'scripts/test-g211-chatroom-browser.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('G8L-211 glass motion test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-glass-motion.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('G8L-211 gfx enhance test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-gfx.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('G8L-211 gfx day/night weather test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-gfx-sky.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('G8L-211 gfx GPU rain test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-gfx-rain.mjs', 'scripts/test-g211-odin-gfx-rain-fill.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1, file);
    assert.equal(registry.added.filter(arg => arg === file).length, 1, file);
  }
});

test('G8L-211 gfx weather effects test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-gfx-weather.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('G8L-211 gfx lens glass tests have both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-glass.mjs', 'scripts/test-g211-odin-glass-browser.mjs', 'scripts/test-g211-odin-glass-wipe.mjs', 'scripts/test-g211-odin-glass-real.mjs', 'scripts/test-g211-odin-glass-away.mjs', 'scripts/test-g211-odin-glass-water.mjs', 'scripts/test-g211-odin-glass-motes.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1, file);
    assert.equal(registry.added.filter(arg => arg === file).length, 1, file);
  }
});

test('G8L-211 odin strike tests have both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  for (const file of ['', '-browser', '-gesture', '-link', '-notes', '-page'].map(k => `scripts/test-g211-odin-strike${k}.mjs`)) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1, file);
    assert.equal(registry.added.filter(arg => arg === file).length, 1, file);
  }
});

test('G8L-211 TW damage numbers test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-tw-damage.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('G8L-211 hunt cave camera tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-hunt-cave.mjs', 'scripts/test-g211-odin-hunt-cave-mutations.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('G8L-211 town drone tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-drone.mjs', 'scripts/test-g211-odin-drone-mutations.mjs', 'scripts/test-g211-odin-drone-stage.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('G8L-211 drone gyro tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-drone-gyro.mjs', 'scripts/test-g211-odin-drone-gyro-stage.mjs', 'scripts/test-g211-odin-drone-stick-stuck.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('G8L-211 drone auto-explore tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-g211-odin-drone-auto.mjs', 'scripts/test-g211-odin-drone-auto-mutations.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});

test('G8L-211 resume-freeze test has both scheduling and explicit registration', () => {
  const registry = readNotifyRegistry();
  const file = 'scripts/test-g211-odin-resume-freeze.mjs';
  assert.equal(stages.flat().filter(arg => arg === file).length, 1);
  assert.equal(registry.added.filter(arg => arg === file).length, 1);
});

test('G8L-211 TW monster card tests have both scheduling and explicit registrations', () => {
  const registry = readNotifyRegistry();
  for (const file of ['scripts/test-tw-card-items.mjs', 'scripts/test-tw-card-items-browser.mjs']) {
    assert.equal(stages.flat().filter(arg => arg === file).length, 1);
    assert.equal(registry.added.filter(arg => arg === file).length, 1);
  }
});
