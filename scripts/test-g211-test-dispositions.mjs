import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const scripts = JSON.parse(read('package.json')).scripts;
const stages = JSON.parse(read('scripts/notify-suite.json'));
const discovered = readdirSync(new URL('./', import.meta.url))
  .filter(name => /^test-.*\.mjs$/.test(name)).map(name => 'scripts/' + name).sort();
const references = command => command.match(/\bscripts\/test-[\w.-]+\.mjs\b/g) ?? [];
function expand(command, stack = []) {
  const files = references(command);
  for (const [, name] of command.matchAll(/\bnpm (?:run )?([\w:.-]+)/g)) {
    assert.ok(scripts[name], `missing npm entry ${name}`);
    assert.ok(!stack.includes(name), `recursive npm entry ${name}`);
    files.push(...expand(scripts[name], [...stack, name]));
  }
  return files;
}
// A file can have several existing entry points, but only one disposition category.
const automatic = [...new Set([
  ...stages.flatMap(stage => expand(stage.join(' '))),
  ...expand(scripts.pretest ?? ''), ...expand(scripts.test),
])];
export function validateDispositions(files, scheduled, groups) {
  const owners = new Map(files.map(file => [file, []]));
  for (const file of scheduled) {
    assert.ok(owners.has(file), `scheduled test missing on disk: ${file}`);
    owners.get(file).push('notify/npm-test');
  }
  for (const group of groups) {
    assert.ok(['manual', 'STALE', 'HOLD'].includes(group.disposition));
    assert.ok(group.reason?.trim(), 'explicit disposition requires a reason');
    for (const file of group.files) {
      assert.ok(owners.has(file), `obsolete disposition: ${file}`);
      owners.get(file).push(group.disposition);
    }
  }
  for (const [file, entries] of owners)
    assert.equal(entries.length, 1, `${file}: expected exactly one disposition, got ${entries.join(',') || 'UNREGISTERED'}`);
}

test('every discovered scripts/test-*.mjs has exactly one explicit disposition', () => {
  const groups = JSON.parse(read('scripts/fixtures/g211-test-dispositions.json'));
  for (const group of groups) if (group.source) {
    const source = read(group.source);
    for (const file of group.files)
      assert.ok(source.includes(file) || source.includes("'./" + file.slice('scripts/'.length) + "'"), `${group.source} lost its existing entry for ${file}`);
  }
  validateDispositions(discovered, automatic, groups);
});

test('discovery rejects a new orphan, a lost registration and duplicate ownership', () => {
  const file = 'scripts/test-example.mjs';
  const manual = [{disposition: 'manual', reason: 'requires an explicit fixture', files: [file]}];
  validateDispositions([file], [file], []);
  validateDispositions([file], [], manual);
  assert.throws(() => validateDispositions([file, 'scripts/test-new-orphan.mjs'], [file], []), /test-new-orphan.*UNREGISTERED/);
  assert.throws(() => validateDispositions([file], [], []), /test-example.*UNREGISTERED/);
  assert.throws(() => validateDispositions([file], [file], manual), /test-example.*notify\/npm-test,manual/);
  assert.throws(() => validateDispositions([file], [], [...manual, ...manual]), /test-example.*manual,manual/);
  assert.throws(() => validateDispositions([file], [file, file], []), /test-example.*notify\/npm-test,notify\/npm-test/);
  assert.throws(() => validateDispositions([], [], manual), /obsolete disposition/);
});
