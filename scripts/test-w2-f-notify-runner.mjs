import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {plan, stages, compilePlan, notifyActions, runNotifySuite} from './run-notify-suite.mjs';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';

const baseline = JSON.parse(readFileSync(new URL('./fixtures/notify-suite-migration-baseline.json', import.meta.url)));
const script = (entry, args = []) => ({runner: 'script', node: [], entry, args});
function fixture(run) {
  const dir = mkdtempSync(join(tmpdir(), 'notify-runner-'));
  const cwd = process.cwd();
  const context = process.env.NODE_TEST_CONTEXT;
  mkdirSync(join(dir, 'scripts'));
  // The fixture starts an independent runner, not a recursive node:test worker.
  delete process.env.NODE_TEST_CONTEXT;
  try {process.chdir(dir); run(dir);}
  finally {
    if (context === undefined) delete process.env.NODE_TEST_CONTEXT;
    else process.env.NODE_TEST_CONTEXT = context;
    process.chdir(cwd);
    rmSync(dir, {recursive: true, force: true});
  }
}

test('real notify execution runs served-channels under the Node test runner, not as static-files argv', {timeout: 60000}, () => {
  const windows = compilePlan(plan, undefined, 'win32');
  const selected = plan.filter((_stage, i) => windows[i].includes('scripts/test-dashboard-static-files.mjs') || windows[i].includes('scripts/test-dashboard-served-channels.mjs'));
  fixture(dir => {
    for (const file of compilePlan(selected, undefined, 'win32').flat().filter(arg => arg.endsWith('.mjs'))) {
      const label = file.includes('static-files') ? 'A' : file.includes('served-channels') ? 'B' : '';
      writeFileSync(join(dir, file), `import assert from 'node:assert/strict';
import {appendFileSync} from 'node:fs';
${label === 'B' ? "assert.ok(process.env.NODE_TEST_CONTEXT, 'served-channels requires the real test runner');" : ''}
${label ? `appendFileSync('marks.txt', '${label}\\n');` : ''}\n`);
    }
    assert.equal(runNotifySuite(selected, 'win32'), 0);
    assert.equal(readFileSync(join(dir, 'marks.txt'), 'utf8'), 'A\nB\n');
  });
});

test('notify migration preserves all nine original stages, exact arguments, order and 210 file arguments', () => {
  assert.equal(baseline.length, 9);
  assert.equal(baseline.flat().filter(arg => arg.endsWith('.mjs')).length, 210);
  assert.equal(createHash('sha256').update(JSON.stringify(baseline)).digest('hex'),
    '5b53822c587c4aafeef4a4255500c1c7080519076a3cc8be6d221c28bce3f64e');
  const command = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).scripts['test:g211-notify'];
  assert.ok(command.length < 8191);
  assert.match(command, /^node scripts\/run-notify-suite\.mjs/);
});

test('scheduled notify executes every frozen file once; disk discovery owns the added-file inventory', () => {
  const windows = compilePlan(plan, undefined, 'win32');
  const files = notifyActions(plan, undefined, 'win32').flatMap(action => action.files);
  const frozen = new Set(baseline.flat().filter(arg => arg.endsWith('.mjs')));
  assert.equal(files.length, new Set(files).size, 'no repeated files across stages or npm lifecycles');
  for (const file of frozen) assert.ok(files.includes(file), `missing frozen file: ${file}`);
  const serial = windows.filter(args => args.includes('--test-concurrency=1'));
  const parallel = windows.filter(args => args.includes('--test-concurrency=2'));
  assert.equal(serial.length, 1);
  assert.equal(parallel.length, 1);
  assert.deepEqual(serial[0].slice(4), [
    'scripts/test-dashboard-served-channels.mjs',
    'scripts/test-check-no-handler-native-wait.mjs',
    'scripts/test-check-no-handler-native-wait-dated.mjs',
    'scripts/test-handler-native-wait-review.mjs',
    'scripts/test-handler-native-wait-runtime.mjs',
    'scripts/test-handler-native-wait-release.mjs',
    'scripts/test-handler-native-wait-wiring.mjs',
  ]);
});

test('Linux notify selection reports served incompatible and executes static-files plus all six serial guards', {timeout: 60000}, () => {
  const served = 'scripts/test-dashboard-served-channels.mjs';
  const guards = [
    'scripts/test-check-no-handler-native-wait.mjs',
    'scripts/test-check-no-handler-native-wait-dated.mjs',
    'scripts/test-handler-native-wait-review.mjs',
    'scripts/test-handler-native-wait-runtime.mjs',
    'scripts/test-handler-native-wait-release.mjs',
    'scripts/test-handler-native-wait-wiring.mjs',
  ];
  const linux = compilePlan(plan, undefined, 'linux');
  const selected = plan.filter((_stage, i) => linux[i].includes('scripts/test-dashboard-static-files.mjs') || linux[i].includes(guards[0]));
  const inventory = notifyActions(selected, undefined, 'linux');
  assert.deepEqual(inventory.flatMap(action => action.platformIncompatible ?? []), [served]);
  assert.deepEqual(linux.find(args => args.includes('--test-concurrency=1')).slice(4), guards);
  assert.equal(inventory.flatMap(action => action.files).filter(file => file === served).length, 1);
  fixture(dir => {
    const files = ['scripts/test-dashboard-static-files.mjs', ...guards];
    for (const [i, file] of files.entries())
      writeFileSync(join(dir, file), `import {appendFileSync, readFileSync} from 'node:fs';
${i ? "if (readFileSync('marks-0.txt', 'utf8') !== '0\\n') throw new Error('static-files must finish before the serial lane');" : ''}
appendFileSync('marks-${i}.txt', '${i}\\n');\n`);
    assert.equal(runNotifySuite(selected, 'linux'), 0);
    for (const i of files.keys()) assert.equal(readFileSync(join(dir, `marks-${i}.txt`), 'utf8'), `${i}\n`);
  });
});

test('CI wiring fixture expands only the connected real runner, preserving all arguments and outer steps', () => {
  const expanded = stages.map(args => args.join(' ')).join(' && ');
  assert.equal(expandNotifyCommand('node scripts/run-notify-suite.mjs'), expanded);
  assert.equal(expandNotifyCommand('npm run before && node scripts/run-notify-suite.mjs && node after.mjs'),
    `npm run before && ${expanded} && node after.mjs`);
  for (const disconnected of ['node other.mjs', 'node scripts/run-notify-suite.mjs.bak', 'node scripts/run-notify-suite.mjs --disabled'])
    assert.equal(expandNotifyCommand(disconnected), disconnected, 'do not invent coverage when the runner is disconnected');
});

test('notify runner propagates child failure and does not continue later stages', {timeout: 60000}, () => {
  fixture(() => {
    writeFileSync('scripts/test-exit.mjs', "process.exit(Number(process.argv[2]));\n");
    writeFileSync('scripts/test-later.mjs', "throw new Error('later stage must not run');\n");
    assert.equal(runNotifySuite([script('scripts/test-exit.mjs', ['23']), script('scripts/test-later.mjs')]), 23);
    assert.equal(runNotifySuite([script('scripts/test-exit.mjs', ['0'])]), 0);
  });
});

test('notify runner runs every exit-0 stage in order and keeps script args out of test coverage', {timeout: 60000}, () => {
  fixture(dir => {
    const selected = ['A', 'B', 'C'].map(label => {
      const entry = `scripts/test-${label}.mjs`;
      writeFileSync(entry, "import {appendFileSync} from 'node:fs'; appendFileSync('marks.txt', process.argv[2]);\n");
      return script(entry, [label + '\n']);
    });
    assert.equal(runNotifySuite(selected), 0);
    assert.equal(readFileSync(join(dir, 'marks.txt'), 'utf8'), 'A\nB\nC\n');
    assert.deepEqual(notifyActions(selected).flatMap(action => action.files), ['scripts/test-A.mjs', 'scripts/test-B.mjs', 'scripts/test-C.mjs']);
  });
});

test('typed plan rejects ambiguous args, duplicate execution, unknown modes and wrong executors before spawn', () => {
  const valid = script('scripts/test-example.mjs');
  for (const [selected, pattern] of [
    [[{...valid, args: ['scripts/test-lost.mjs']}], /script args/],
    [[valid, valid], /duplicate execution/],
    [[{...valid, runner: 'python'}], /unknown runner/],
    [[{...valid, executor: 'python'}], /stage fields/],
    [[{...valid, runner: 'serial-script', files: ['scripts/test-example.mjs']}], /stage fields/],
    [[{runner: 'serial-script', node: [], entry: valid.entry, files: [valid.entry]}], /unknown serial/],
    [[{runner: 'test', node: ['--test-concurrency=1'], files: ['scripts/check-flow-registry.mjs']}], /test files/],
    [[{runner: 'test', node: ['--test-concurrency=8'], files: [valid.entry]}], /bounded test/],
    [[{...valid, node: ['--test-name-pattern=never']}], /unknown Node/],
    [[{...valid, entry: '../scripts/test-example.mjs'}], /entry required/],
    [[['python', valid.entry]], /typed notify/],
    [[], /must not be empty/],
  ]) assert.throws(() => compilePlan(selected), pattern);
});

test('npm action inventory includes pre/post lifecycle, rejects missing scripts, cycles, duplicates and unknown executors', () => {
  const selected = [{runner: 'npm', script: 'fixture'}];
  const registry = {prefixture: 'node scripts/test-pre.mjs', fixture: 'npm run inner', inner: 'node --max-old-space-size=2048 --test --test-concurrency=1 scripts/test-inner.mjs', postfixture: 'node scripts/test-post.mjs'};
  assert.deepEqual(notifyActions(selected, registry).map(action => action.command), [
    ['node', 'scripts/test-pre.mjs'],
    ['node', '--max-old-space-size=2048', '--test', '--test-concurrency=1', 'scripts/test-inner.mjs'],
    ['node', 'scripts/test-post.mjs'],
  ]);
  assert.throws(() => notifyActions(selected, {}), /missing npm/);
  assert.throws(() => notifyActions(selected, {fixture: 'npm run fixture'}), /recursive npm/);
  assert.throws(() => notifyActions(selected, {fixture: 'python scripts/test-inner.mjs'}), /unknown npm executor/);
  assert.throws(() => notifyActions(selected, {fixture: 'node scripts/test-inner.mjs scripts/test-lost.mjs'}), /script args/);
  assert.throws(() => notifyActions(selected, {fixture: 'node scripts/test-inner.mjs', postfixture: 'node scripts/test-inner.mjs'}), /duplicate execution/);
  assert.throws(() => notifyActions(selected, {fixture: 'node scripts/test-inner.mjs || exit 0'}), /unknown npm command/);
  assert.deepEqual(notifyActions(selected, {prefixture: 'node scripts/test-pre.mjs', fixture: 'vitest run'}).flatMap(action => action.files), ['scripts/test-pre.mjs']);
  assert.throws(() => notifyActions(selected, {prefixture: 'node scripts/check-flow-registry.mjs scripts/test-lost.mjs', fixture: 'vitest run'}), /script args/);
  assert.throws(() => notifyActions(selected, {fixture: 'vitest run scripts/test-lost.mjs'}), /unknown Vitest/);
  assert.deepEqual(notifyActions(selected, {fixture: 'node --test scripts/test-inner.mjs'}).map(action => action.command), [['node', '--test', 'scripts/test-inner.mjs']]);
  assert.throws(() => compilePlan([{runner: 'test', node: [], files: ['scripts/test-inner.mjs']}]), /bounded test/);
  assert.throws(() => notifyActions(selected, {fixture: ''}), /empty npm/);
  assert.throws(() => notifyActions(selected, {fixture: 'node --test --test scripts/test-inner.mjs'}), /duplicate Node/);
});

test('notify canonical identity rejects aliases across script, test, serial and npm; discovery uses that identity', async () => {
  const {symlinkSync} = await import('node:fs');
  const {discoverNotifyTests, normalizeNotifyFile} = await import('./lib/notify-plan.mjs');
  const automatic = new Set([...notifyActions(), ...notifyActions([{runner: 'npm', script: 'test'}])]
    .flatMap(action => action.files.filter(file => file.startsWith('scripts/test-'))));
  const groups = JSON.parse(readFileSync(new URL('./fixtures/g211-test-dispositions.json', import.meta.url)))
    .map(group => group.files.map(normalizeNotifyFile));
  for (const file of discoverNotifyTests()) {
    const owners = Number(automatic.has(file)) + groups.filter(files => files.includes(file)).length;
    assert.equal(owners, 1, `${file}: canonical discovery requires exactly one disposition`);
  }
  fixture(() => {
    writeFileSync('scripts/test-mark.mjs', "throw new Error('duplicate plan must be rejected before spawn');\n");
    symlinkSync('test-mark.mjs', 'scripts/test-alias.mjs', 'file');
    const canonical = 'scripts/test-mark.mjs';
    const aliases = ['scripts/./test-mark.mjs', 'scripts//test-mark.mjs', 'scripts/test-alias.mjs'];
    if (process.platform === 'win32') aliases.push('scripts/TEST-MARK.mjs');
    for (const alias of aliases) {
      for (const extra of [script(alias),
        {runner: 'test', node: ['--test-concurrency=1'], files: [alias]},
        {runner: 'serial-script', node: [], entry: 'scripts/run-orphan-mutations.mjs', files: [alias]},
        {runner: 'npm', script: 'fixture'}]) {
        const selected = [script(canonical), extra];
        const registry = {fixture: `node ${alias}`};
        assert.throws(() => compilePlan(selected, registry), /duplicate execution/, `${alias}: ${extra.runner}`);
        assert.throws(() => notifyActions(selected, registry), /duplicate execution/, `${alias}: inventory`);
      }
      assert.deepEqual(notifyActions([script(alias)]).flatMap(action => action.files), [canonical], alias);
    }
    assert.deepEqual(discoverNotifyTests(), [canonical]);
    assert.deepEqual(discoverNotifyTests(), notifyActions([script('scripts/./test-mark.mjs')]).flatMap(action => action.files));
    if (process.platform !== 'win32') {
      writeFileSync('scripts/test-MARK.mjs', '');
      assert.equal(notifyActions([script(canonical), script('scripts/test-MARK.mjs')]).length, 2, 'case-sensitive platforms retain distinct files');
    }
  });
});

test('npm option names and inherited or unknown names fail closed at top-level and nested invocation', {timeout: 60000}, () => {
  fixture(dir => {
    writeFileSync('scripts/test-mark.mjs', "import {appendFileSync} from 'node:fs'; appendFileSync('marks.txt', 'run\\n');\n");
    const registry = {'--help': 'node scripts/test-mark.mjs', fixture: 'npm run --help'};
    writeFileSync('package.json', JSON.stringify({scripts: registry}));
    for (const name of ['--help', '-h', 'missing', 'toString', '__proto__']) {
      const scripts = Object.assign(Object.create({inherited: 'node scripts/test-mark.mjs'}), registry);
      for (const selected of [[{runner: 'npm', script: name}], [{runner: 'npm', script: 'outer'}]]) {
        scripts.outer = `npm run ${name}`;
        assert.throws(() => compilePlan(selected, scripts), /invalid npm script|missing npm script/, name);
        assert.throws(() => notifyActions(selected, scripts), /invalid npm script|missing npm script/, name);
      }
    }
    assert.throws(() => compilePlan([{runner: 'npm', script: 'inherited'}], Object.create({inherited: 'node scripts/test-mark.mjs'})), /missing npm script/);
    assert.throws(() => runNotifySuite([{runner: 'npm', script: '--help'}]), /invalid npm script/);
    assert.throws(() => readFileSync(join(dir, 'marks.txt')), {code: 'ENOENT'}, 'rejected npm option must not execute a child');
    const valid = {prefixture: 'node scripts/test-mark.mjs', fixture: 'node scripts/test-main.mjs', postfixture: 'node scripts/test-post.mjs'};
    assert.deepEqual(compilePlan([{runner: 'npm', script: 'fixture'}], valid), [['npm', 'run', 'fixture']]);
    assert.deepEqual(notifyActions([{runner: 'npm', script: 'fixture'}], valid).flatMap(action => action.files),
      ['scripts/test-mark.mjs', 'scripts/test-main.mjs', 'scripts/test-post.mjs']);
  });
});

test('notify platform declarations retain mandatory Windows execution and report Linux incompatibility separately', async () => {
  const {compilePlan: compile, notifyActions: actions} = await import('./lib/notify-plan.mjs');
  const served = 'scripts/test-dashboard-served-channels.mjs';
  const guard = 'scripts/test-check-no-handler-native-wait.mjs';
  const lane = {runner: 'test', node: ['--test-concurrency=1'], files: [{file: served, platforms: ['win32']}, guard]};
  const logs = [];
  const original = console.log;
  console.log = line => logs.push(line);
  try {
    for (const platform of ['win32', 'linux', 'darwin']) {
      logs.length = 0;
      const commands = compile([lane], {}, platform);
      const inventory = actions([lane], {}, platform);
      assert.deepEqual(commands, [['node', '--test', '--test-concurrency=1', ...(platform === 'win32' ? [served, guard] : [guard])]], platform);
      assert.deepEqual(inventory.flatMap(action => action.files), [served, guard], 'disposition retains the declared file');
      assert.deepEqual(inventory.flatMap(action => action.platformIncompatible ?? []), platform === 'win32' ? [] : [served]);
      assert.deepEqual(logs, [], 'compilation and inventory are silent; the runner owns reporting');
      assert.doesNotMatch(logs.join('\n'), /\b(?:pass|skip|ok)\b/i, 'incompatible files are neither pass nor skip');
    }
    logs.length = 0;
    assert.deepEqual(compile([{...lane, files: [lane.files[0]]}], {}, 'linux'), [], 'never emit bare --test and discover unrelated tests');
    assert.deepEqual(logs, [], 'compiler does not report an execution');
    const serial = {runner: 'serial-script', node: [], entry: 'scripts/run-orphan-mutations.mjs', files: [lane.files[0]]};
    assert.deepEqual(compile([serial], {}, 'linux'), [], 'serial executor must not start with no compatible files');
    assert.equal(actions([serial], {}, 'linux')[0].command, null);
    assert.deepEqual(actions([serial], {}, 'linux')[0].platformIncompatible, [served]);
    assert.deepEqual(compile([serial], {}, 'win32'), [['node', 'scripts/run-orphan-mutations.mjs', served]]);
    for (const platform of ['win32', 'linux']) {
      logs.length = 0;
      const plain = {...lane, files: [served, guard]};
      assert.deepEqual(compile([plain], {}, platform), [['node', '--test', '--test-concurrency=1', served, guard]], 'missing declaration retains existing behavior');
      assert.deepEqual(logs, []);
      for (const platforms of [['unknown-os'], ['win32', 'unknown-os'], [], ['win32', 'win32'], 'win32', null]) {
        const invalid = [{...lane, files: [{file: served, platforms}, guard]}];
        assert.throws(() => compile(invalid, {}, platform), /platform/, JSON.stringify(platforms));
        assert.throws(() => actions(invalid, {}, platform), /platform/, 'inventory must also fail closed');
      }
      assert.throws(() => compile([{...lane, files: [{file: served, platforms: ['win32'], ignored: true}]}], {}, platform), /file fields/);
      assert.throws(() => compile([lane, script(served)], {}, platform), /duplicate execution/, 'incompatible files still participate in duplicate validation');
      assert.throws(() => compile([{...lane, files: [{file: 'scripts/check-flow-registry.mjs', platforms: ['win32']}]}], {}, platform), /test files/, 'incompatible files still validate runner semantics');
    }
  } finally {console.log = original;}
});

test('notify compiler imports and repeated compilation stay silent; only execution reports incompatibility once', {timeout: 60000}, () => {
  const runner = new URL('./run-notify-suite.mjs', import.meta.url).href;
  fixture(dir => {
    const served = 'scripts/test-dashboard-served-channels.mjs';
    const guard = 'scripts/test-check-no-handler-native-wait.mjs';
    for (const [file, label] of [[served, 'served'], [guard, 'guard']])
      writeFileSync(file, `import {appendFileSync} from 'node:fs'; appendFileSync('marks-${label}.txt', '${label}\\n');\n`);
    const lane = {runner: 'test', node: ['--test-concurrency=1'], files: [{file: served, platforms: ['win32']}, guard]};
    for (const platform of ['win32', 'linux']) {
      const code = `const {compilePlan, notifyActions, stages, runNotifySuite} = await import(${JSON.stringify(runner)});
const selected = ${JSON.stringify([lane])};
compilePlan(selected, {}, ${JSON.stringify(platform)});
compilePlan(selected, {}, ${JSON.stringify(platform)});
notifyActions(selected, {}, ${JSON.stringify(platform)});
process.exitCode = runNotifySuite(selected, ${JSON.stringify(platform)});`;
      const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--input-type=module', '--eval', code],
        {cwd: dir, encoding: 'utf8', timeout: 55000, windowsHide: true});
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      const lines = result.stdout.split(/\r?\n/).filter(line => line.startsWith('platform-incompatible'));
      assert.deepEqual(lines, platform === 'win32' ? ['platform-incompatible-count: 0']
        : [`platform-incompatible: ${served}`, 'platform-incompatible-count: 1']);
      assert.equal(readFileSync('marks-guard.txt', 'utf8'), 'guard\n');
      if (platform === 'win32') {
        assert.equal(readFileSync('marks-served.txt', 'utf8'), 'served\n');
        rmSync('marks-served.txt');
      } else assert.throws(() => readFileSync('marks-served.txt'), {code: 'ENOENT'});
      rmSync('marks-guard.txt');
      assert.doesNotMatch(lines.join('\n'), /\b(?:pass|skip|ok)\b/i);
    }
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval',
      `const {compilePlan, stages} = await import(${JSON.stringify(runner)}); compilePlan(); compilePlan();`],
    {cwd: dir, encoding: 'utf8', timeout: 55000, windowsHide: true});
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '', 'import and compilation are not execution/report boundaries');
    const plain = spawnSync(process.execPath, ['--input-type=module', '--eval',
      `const {runNotifySuite} = await import(${JSON.stringify(runner)}); process.exitCode = runNotifySuite(${JSON.stringify([script(guard)])});`],
    {cwd: dir, encoding: 'utf8', timeout: 55000, windowsHide: true});
    assert.ifError(plain.error);
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(plain.stdout, '', 'undeclared plans retain their existing stdout');
    assert.equal(readFileSync('marks-guard.txt', 'utf8'), 'guard\n');
  });
});

test('real served platform declaration keeps all six serial guards and reports exactly one incompatible file', async () => {
  const {compilePlan: compile, notifyActions: actions} = await import('./lib/notify-plan.mjs');
  const served = 'scripts/test-dashboard-served-channels.mjs';
  const logs = [];
  const original = console.log;
  console.log = line => logs.push(line);
  try {
    const registry = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).scripts;
    const windows = compile(plan, registry, 'win32');
    assert.equal(windows.flat().filter(arg => arg === served).length, 1);
    logs.length = 0;
    const linux = compile(plan, registry, 'linux');
    assert.equal(linux.flat().filter(arg => arg === served).length, 0);
    assert.deepEqual(logs, [], 'compiler does not report an execution');
    assert.deepEqual(linux, windows.map(command => command.filter(arg => arg !== served)), 'only served is platform-specific; all arguments, guards and order remain');
    const inventory = actions(plan, registry, 'linux');
    assert.deepEqual(inventory.flatMap(action => action.platformIncompatible ?? []), [served]);
    assert.equal(inventory.flatMap(action => action.files).filter(file => file === served).length, 1);
  } finally {console.log = original;}
});
