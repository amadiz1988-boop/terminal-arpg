// G8L-211: two PRs that each add a notify test must merge without a conflict, and the suite stays valid and deterministic.
// Real git, in a temporary repo. The committed list is declaration + one small registry file per test; the two
// --test-concurrency=2 bins are derived at run time (lib/notify-suite-plan.mjs), so nothing shared is edited per test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkNotifySuiteAt} from './gen-notify-stage-durations.mjs';
import {
  commandFiles, declarationProblems, isParallelStage, loadNotifySuite, planNotifySuite, readSuiteRegistry, stageWeightDetail, weightTableOf,
} from './lib/notify-suite-plan.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false',
  '-c', 'core.autocrlf=false', ...args], {cwd, env, encoding: 'utf8', timeout: 60_000, windowsHide: true});
const must = (cwd, ...args) => {
  const result = git(cwd, ...args);
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stdout}${result.stderr}`);
  return result;
};
const entry = file => JSON.stringify({file, stage: 'parallel'}) + '\n';
const nameOf = file => file.slice('scripts/'.length, -'.mjs'.length);

// A temp repo with the real declaration, registry and durations; every registered test is an empty placeholder file.
function tempRepo({withGit = true} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'notify-noconflict-'));
  mkdirSync(join(dir, 'scripts'));
  cpSync(join(root, 'scripts/notify-suite.json'), join(dir, 'scripts/notify-suite.json'));
  cpSync(join(root, 'scripts/notify-suite.d'), join(dir, 'scripts/notify-suite.d'), {recursive: true});
  cpSync(join(root, 'scripts/notify-stage-durations.json'), join(dir, 'scripts/notify-stage-durations.json'));
  for (const file of readSuiteRegistry(join(dir, 'scripts/notify-suite.d')).files) writeFileSync(join(dir, file), '');
  if (withGit) {
    must(dir, 'init', '-q', '-b', 'main');
    must(dir, 'add', '-A');
    must(dir, 'commit', '-q', '-m', 'base');
  }
  return dir;
}
function addTest(dir, branch, file) {
  must(dir, 'checkout', '-q', '-b', branch, 'main');
  writeFileSync(join(dir, file), '');
  writeFileSync(join(dir, `scripts/notify-suite.d/${nameOf(file)}.json`), entry(file));
  must(dir, 'add', '-A');
  must(dir, 'commit', '-q', '-m', `add ${file}`);
}

test('two branches that each add a notify test merge cleanly and the suite check stays green', {timeout: 180_000}, () => {
  const dir = tempRepo();
  try {
    const a = 'scripts/test-zz-new-a.mjs';
    const b = 'scripts/test-aa-new-b.mjs';
    assert.equal(checkNotifySuiteAt(dir).withoutDuration.length, checkNotifySuiteAt(root).withoutDuration.length);
    addTest(dir, 'pr-a', a);
    addTest(dir, 'pr-b', b);
    must(dir, 'checkout', '-q', 'main');
    must(dir, 'merge', '-q', '--no-edit', '--no-ff', 'pr-a');
    const merged = git(dir, 'merge', '--no-edit', '--no-ff', 'pr-b');
    assert.equal(merged.status, 0, `merge conflicted: ${merged.stdout}${merged.stderr}`);
    assert.equal(must(dir, 'ls-files', '--unmerged').stdout, '');
    const {planned, registry, withoutDuration} = checkNotifySuiteAt(dir);
    for (const file of [a, b]) {
      assert.ok(registry.files.includes(file));
      assert.equal(planned.commands.flatMap(commandFiles).filter(value => value === file).length, 1, `${file} scheduled exactly once`);
      assert.ok(withoutDuration.includes(file), 'a new test with no recorded duration is weighed by the median');
    }
    assert.equal(planned.commands.filter(isParallelStage).length, 2);
    assert.equal(readFileSync(join(dir, 'scripts/notify-suite.json'), 'utf8'), readFileSync(join(root, 'scripts/notify-suite.json'), 'utf8'),
      'adding a test never edits the shared declaration');
  } finally {rmSync(dir, {recursive: true, force: true});}
});

test('control: the old single-array layout does conflict for the same two additions', {timeout: 120_000}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-conflict-control-'));
  try {
    must(dir, 'init', '-q', '-b', 'main');
    const list = items => `${JSON.stringify(items, null, 2)}\n`;
    writeFileSync(join(dir, 'suite.json'), list(['scripts/test-a.mjs', 'scripts/test-m.mjs', 'scripts/test-z.mjs']));
    must(dir, 'add', '-A');
    must(dir, 'commit', '-q', '-m', 'base');
    for (const [branch, file] of [['x', 'scripts/test-b1.mjs'], ['y', 'scripts/test-b2.mjs']]) {
      must(dir, 'checkout', '-q', '-b', branch, 'main');
      writeFileSync(join(dir, 'suite.json'), list(['scripts/test-a.mjs', file, 'scripts/test-m.mjs', 'scripts/test-z.mjs']));
      must(dir, 'commit', '-q', '-am', branch);
    }
    must(dir, 'checkout', '-q', 'x');
    assert.notEqual(git(dir, 'merge', '--no-edit', 'y').status, 0, 'adjacent inserts into one shared list conflict');
  } finally {rmSync(dir, {recursive: true, force: true});}
});

test('the committed registry has one valid entry per parallel test and the declaration holds no parallel members', () => {
  const declaration = JSON.parse(readFileSync(join(root, 'scripts/notify-suite.json'), 'utf8'));
  const registry = readSuiteRegistry();
  assert.deepEqual(registry.problems, []);
  assert.ok(registry.files.length > 0);
  assert.deepEqual(declarationProblems(declaration, registry, root), []);
  const parallel = declaration.filter(isParallelStage);
  assert.equal(parallel.length, 1);
  assert.deepEqual(commandFiles(parallel[0]), []);
});

test('same durations and same files give the same two bins whatever order the files arrive in', () => {
  const declaration = JSON.parse(readFileSync(join(root, 'scripts/notify-suite.json'), 'utf8'));
  const durations = JSON.parse(readFileSync(join(root, 'scripts/notify-stage-durations.json'), 'utf8'));
  const {files} = readSuiteRegistry();
  const first = planNotifySuite({declaration, registryFiles: files, durations});
  const second = planNotifySuite({declaration, registryFiles: [...files].reverse(), durations});
  assert.deepEqual(second.commands, first.commands);
  assert.deepEqual(second.walls, first.walls);
  const bins = first.commands.filter(isParallelStage).map(commandFiles);
  assert.equal(bins.length, 2);
  assert.deepEqual([...bins[0], ...bins[1]].sort(), [...files].sort());
  // a test with no duration still lands in exactly one bin, and a bin whose first file changed (new label) keeps its wall
  const extra = 'scripts/test-aaa-brand-new.mjs';
  const grown = planNotifySuite({declaration, registryFiles: [...files, extra], durations});
  assert.equal(grown.commands.flatMap(commandFiles).filter(file => file === extra).length, 1);
  const table = weightTableOf(durations.stages);
  const grownBins = grown.commands.filter(isParallelStage);
  const holder = grownBins.findIndex(bin => commandFiles(bin)[0] === extra);
  assert.notEqual(holder, -1, 'the new file sorts first in its bin');
  const detail = stageWeightDetail(grownBins[holder], table);
  assert.equal(detail.source, 'bin');
  assert.equal(detail.seconds, grown.walls[holder]);
});

test('missing durations keep one parallel stage with every registered test (CI never fails closed)', () => {
  const declaration = JSON.parse(readFileSync(join(root, 'scripts/notify-suite.json'), 'utf8'));
  const {files} = readSuiteRegistry();
  const plain = planNotifySuite({declaration, registryFiles: files, durations: null});
  const parallel = plain.commands.filter(isParallelStage);
  assert.equal(parallel.length, 1);
  assert.deepEqual([...commandFiles(parallel[0])].sort(), [...files].sort());
});

test('the loader fails loudly on a bad declaration and falls back to one stage when durations are unreadable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-loader-'));
  try {
    const suitePath = join(dir, 'suite.json');
    writeFileSync(suitePath, JSON.stringify([['node', 'scripts/check-x.mjs'], ['node', '--test', '--test-concurrency=2']]));
    const good = join(dir, 'good');
    mkdirSync(good);
    for (const file of ['scripts/test-a.mjs', 'scripts/test-b.mjs']) writeFileSync(join(good, `${nameOf(file)}.json`), entry(file));
    const loaded = loadNotifySuite({suitePath, registryDir: good, durationsPath: join(dir, 'missing.json')});
    assert.equal(loaded.split, false);
    assert.deepEqual(loaded.commands.at(-1).slice(3), ['scripts/test-a.mjs', 'scripts/test-b.mjs']);
    const bad = join(dir, 'bad');
    mkdirSync(bad);
    writeFileSync(join(bad, 'test-a.json'), entry('scripts/test-other.mjs'));
    assert.throws(() => loadNotifySuite({suitePath, registryDir: bad, durationsPath: join(dir, 'missing.json')}), /declaration invalid/);
  } finally {rmSync(dir, {recursive: true, force: true});}
});

test('registry and declaration mistakes are named, one table row per rule', () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-registry-rules-'));
  const declaration = [['node', 'scripts/check-x.mjs'], ['node', '--test', '--test-concurrency=2']];
  const rows = [
    ['entry name is not the test file name', {'test-a.json': entry('scripts/test-b.mjs')}, declaration, /entry name must be the test file name/],
    ['unknown stage', {'test-a.json': JSON.stringify({file: 'scripts/test-a.mjs', stage: 'serial'})}, declaration, /unknown stage/],
    ['extra key', {'test-a.json': JSON.stringify({file: 'scripts/test-a.mjs', stage: 'parallel', note: 1})}, declaration, /exactly/],
    ['not JSON', {'test-a.json': '{'}, declaration, /not valid JSON/],
    ['bad file path', {'test-a.json': JSON.stringify({file: '../test-a.mjs', stage: 'parallel'})}, declaration, /bad file/],
    ['file is an array', {'test-a.json': JSON.stringify({file: ['scripts/test-a.mjs'], stage: 'parallel'})}, declaration, /bad file/],
    ['file is null', {'test-a.json': JSON.stringify({file: null, stage: 'parallel'})}, declaration, /bad file/],
    ['bad entry name',{'a.json': entry('scripts/test-a.mjs')}, declaration, /invalid notify-suite.d entry name/],
    ['also in a fixed stage', {'test-a.json': entry('scripts/test-a.mjs')}, [['node', 'scripts/test-a.mjs'], ...declaration.slice(1)], /also declared in a fixed stage/],
    ['declaration lists parallel members', {'test-a.json': entry('scripts/test-a.mjs')}, [declaration[0], ['node', '--test', '--test-concurrency=2', 'scripts/test-q.mjs']], /must list no files/],
    ['no parallel stage', {'test-a.json': entry('scripts/test-a.mjs')}, [declaration[0]], /exactly one parallel stage/],
    ['registered but missing on disk', {'test-a.json': entry('scripts/test-a.mjs')}, declaration, /missing on disk/],
  ];
  try {
    for (const [name, entries, decl, expected] of rows) {
      const folder = join(dir, name.replace(/\W+/g, '-'));
      mkdirSync(folder);
      for (const [file, body] of Object.entries(entries)) writeFileSync(join(folder, file), body);
      const problems = declarationProblems(decl, readSuiteRegistry(folder), dir);
      assert.ok(problems.some(problem => expected.test(problem)), `${name}: got ${JSON.stringify(problems)}`);
    }
    const ok = join(dir, 'ok');
    mkdirSync(ok);
    writeFileSync(join(ok, 'test-a.json'), entry('scripts/test-a.mjs'));
    mkdirSync(join(dir, 'scripts'));
    writeFileSync(join(dir, 'scripts/test-a.mjs'), '');
    assert.deepEqual(declarationProblems(declaration, readSuiteRegistry(ok), dir), []);
    assert.ok(existsSync(dirname(join(ok, 'x'))));
    // canonical byte order, not whatever order the file system lists names in (NTFS lists test-a before test-Z)
    const mixed = join(dir, 'mixed');
    mkdirSync(mixed);
    for (const file of ['scripts/test-a.mjs', 'scripts/test-Z.mjs']) writeFileSync(join(mixed, `${nameOf(file)}.json`), entry(file));
    assert.deepEqual(readSuiteRegistry(mixed).files, ['scripts/test-Z.mjs', 'scripts/test-a.mjs']);
  } finally {rmSync(dir, {recursive: true, force: true});}
});

test('check fails when a registered test file is missing on disk (rootDir wiring of checkNotifySuiteAt)', () => {
  const dir = tempRepo({withGit: false});
  try {
    assert.doesNotThrow(() => checkNotifySuiteAt(dir));
    const victim = readSuiteRegistry(join(dir, 'scripts/notify-suite.d')).files[0];
    rmSync(join(dir, victim));
    assert.throws(() => checkNotifySuiteAt(dir), error => error.message.includes(`${victim}: registered but missing on disk`));
  } finally {rmSync(dir, {recursive: true, force: true});}
});

test('a durations file with a BOM is read; an unreadable one warns and falls back; registry problems come out sorted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-loader-bom-'));
  try {
    const suitePath = join(dir, 'suite.json');
    writeFileSync(suitePath, JSON.stringify([['node', 'scripts/check-x.mjs'], ['node', '--test', '--test-concurrency=2']]));
    const registryDir = join(dir, 'reg');
    mkdirSync(registryDir);
    for (const file of ['scripts/test-a.mjs', 'scripts/test-b.mjs']) writeFileSync(join(registryDir, `${nameOf(file)}.json`), entry(file));
    const bom = join(dir, 'bom.json');
    writeFileSync(bom, `﻿${readFileSync(join(root, 'scripts/notify-stage-durations.json'), 'utf8')}`);
    assert.equal(loadNotifySuite({suitePath, registryDir, durationsPath: bom}).split, true);
    const warnings = [];
    const original = console.warn;
    console.warn = message => warnings.push(message);
    try { assert.equal(loadNotifySuite({suitePath, registryDir, durationsPath: join(dir, 'nope.json')}).split, false); } finally { console.warn = original; }
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /durations unreadable/);
    const messy = join(dir, 'messy');
    mkdirSync(messy);
    for (const name of ['zz.json', 'aa.json', 'mm.json']) writeFileSync(join(messy, name), '{}');
    const {problems} = readSuiteRegistry(messy);
    assert.equal(problems.length, 3);
    assert.deepEqual(problems, [...problems].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)));
  } finally {rmSync(dir, {recursive: true, force: true});}
});
