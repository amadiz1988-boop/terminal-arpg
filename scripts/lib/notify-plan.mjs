import assert from 'node:assert/strict';
import {readdirSync, realpathSync} from 'node:fs';
import {relative, resolve} from 'node:path';

export function normalizeNotifyFile(file) {
  const root = realpathSync.native(process.cwd());
  let absolute = resolve(root, file);
  try {absolute = realpathSync.native(absolute);}
  catch (error) {
    // Schema-only callers also compile not-yet-created files. Other IO errors fail closed.
    if (error.code !== 'ENOENT') throw error;
  }
  return relative(root, absolute).replaceAll('\\', '/');
}
const fileKey = file => process.platform === 'win32' ? file.toLowerCase() : file;
export function discoverNotifyTests() {
  const files = readdirSync('scripts').filter(name => /^test-.*\.mjs$/.test(name))
    .map(name => normalizeNotifyFile('scripts/' + name));
  return [...new Map(files.map(file => [fileKey(file), file])).values()].sort();
}
function npmName(name, registry) {
  assert.ok(typeof name === 'string' && /^(?!-)[\w:.-]+$/.test(name), 'invalid npm script');
  assert.ok(registry && Object.hasOwn(registry, name) && typeof registry[name] === 'string', `missing npm script: ${name}`);
}

const isFile = file => typeof file === 'string' && /^scripts\/[\w./-]+\.mjs$/.test(file) && !file.includes('..');
const platforms = new Set(['aix', 'android', 'darwin', 'freebsd', 'linux', 'netbsd', 'openbsd', 'sunos', 'win32']);
function fileSpec(value) {
  if (typeof value === 'string') return {file: value};
  assert.ok(value && !Array.isArray(value) && typeof value === 'object', 'explicit test files required');
  assert.deepEqual(Object.keys(value).sort(), ['file', 'platforms'], 'unknown or missing file fields');
  assert.ok(Array.isArray(value.platforms) && value.platforms.length && value.platforms.every(platform => platforms.has(platform)), 'unknown or empty file platforms');
  assert.equal(new Set(value.platforms).size, value.platforms.length, 'duplicate file platforms');
  return value;
}
const stageFiles = stage => (stage.runner === 'script' ? [stage.entry] : stage.files).map(fileSpec);
function strings(values) {
  assert.ok(Array.isArray(values) && values.every(value => typeof value === 'string'), 'expected string array');
}
function nodeOptions(options, test, bounded) {
  strings(options);
  assert.equal(new Set(options.map(option => option.split('=')[0])).size, options.length, 'duplicate Node options');
  if (test && bounded) assert.ok(options.some(option => /^--test-concurrency=[12]$/.test(option)), 'bounded test concurrency required');
  for (const option of options) {
    assert.ok(/^--(?:max-old-space-size=(?:512|1024|2048)|test-timeout=[1-9]\d*|test-concurrency=[12])$/.test(option), `unknown Node option: ${option}`);
    assert.ok(test || !option.startsWith('--test-concurrency'), 'test concurrency requires test runner');
  }
}
export function compileStage(stage, registry, platform = process.platform) {return compile(stage, true, registry, platform);}
function compile(stage, bounded, registry, platform = process.platform) {
  assert.ok(stage && !Array.isArray(stage) && typeof stage === 'object', 'typed notify stage required');
  const keys = {
    script: ['runner', 'node', 'entry', 'args'], test: ['runner', 'node', 'files'],
    'serial-script': ['runner', 'node', 'entry', 'files'], npm: ['runner', 'script'],
  }[stage.runner];
  assert.ok(keys, `unknown runner: ${stage.runner}`);
  assert.deepEqual(Object.keys(stage).sort(), [...keys].sort(), 'unknown or missing stage fields');
  if (stage.runner === 'npm') {
    npmName(stage.script, registry);
    return ['npm', 'run', stage.script];
  }
  nodeOptions(stage.node, stage.runner === 'test', bounded);
  if (stage.runner === 'test' || stage.runner === 'serial-script') {
    assert.ok(Array.isArray(stage.files) && stage.files.length, 'explicit test files required');
    const specs = stage.files.map(fileSpec);
    assert.ok(specs.every(spec => isFile(spec.file)), 'explicit test files required');
    const files = specs.map(spec => normalizeNotifyFile(spec.file));
    const compatible = files.filter((_file, index) => !specs[index].platforms || specs[index].platforms.includes(platform));
    if (stage.runner === 'test') {
      assert.ok(files.every(file => file.startsWith('scripts/test-')), 'test runner requires test files');
      const boundary = stage.node.findIndex(option => option.startsWith('--test-'));
      const split = boundary < 0 ? stage.node.length : boundary;
      return compatible.length ? ['node', ...stage.node.slice(0, split), '--test', ...stage.node.slice(split), ...compatible] : null;
    }
    assert.equal(stage.entry, 'scripts/run-orphan-mutations.mjs', 'unknown serial script executor');
    return compatible.length ? ['node', ...stage.node, stage.entry, ...compatible] : null;
  }
  assert.ok(isFile(stage.entry), 'script entry required');
  const entry = normalizeNotifyFile(stage.entry);
  assert.notEqual(entry, 'scripts/run-orphan-mutations.mjs', 'delegated files require serial-script runner');
  strings(stage.args);
  assert.ok(stage.args.every(arg => !/\.(?:[cm]?js|ts)(?:$|[?#\s])/.test(arg)), 'script args cannot declare test files');
  return ['node', ...stage.node, entry, ...stage.args];
}

// Expand only the existing npm command grammar; unfamiliar shell syntax is an error,
// not guessed coverage. npm still executes the real lifecycle in runNotifySuite.
function npmActions(name, registry, stack) {
  npmName(name, registry);
  assert.ok(!stack.includes(name), `recursive npm script: ${name}`);
  assert.ok(registry[name].trim(), `empty npm script: ${name}`);
  return [`pre${name}`, name, `post${name}`].flatMap(key => {
    if (!Object.hasOwn(registry, key)) return [];
    assert.equal(typeof registry[key], 'string', `invalid npm script body: ${key}`);
    if (!registry[key]) return [];
    return registry[key].split(' && ').flatMap(command => {
      assert.ok(!/[|;&<>"'`]/.test(command), `unknown npm command syntax: ${command}`);
      const [program, ...args] = command.trim().split(/\s+/);
      if (program === 'npm') {
        assert.ok(args.length === 2 && args[0] === 'run', 'unknown npm invocation');
        return npmActions(args[1], registry, [...stack, name]);
      }
      if (program === 'vitest') {
        assert.deepEqual(args, ['run'], 'unknown Vitest invocation; no inferred script-file coverage');
        return [{command: ['vitest', ...args], files: []}];
      }
      assert.equal(program, 'node', 'unknown npm executor');
      const node = [];
      while (args[0]?.startsWith('--')) node.push(args.shift());
      assert.ok(node.filter(arg => arg === '--test').length <= 1, 'duplicate Node test mode');
      const test = node.includes('--test');
      const stage = test ? {runner: 'test', node: node.filter(arg => arg !== '--test'), files: args}
        : {runner: 'script', node, entry: args.shift(), args};
      // Existing npm scripts retain Node's default concurrency; typed notify lanes do not.
      compile(stage, false);
      const files = (test ? stage.files : [stage.entry]).map(normalizeNotifyFile);
      return [{command: test ? ['node', ...node, ...files] : compileStage(stage), files}];
    });
  });
}
export function notifyActions(selected, registry, platform = process.platform) {
  assert.ok(Array.isArray(selected) && selected.length, 'notify plan must not be empty');
  const actions = selected.flatMap(stage => {
    const command = compileStage(stage, registry, platform);
    if (stage.runner === 'npm') return npmActions(stage.script, registry, []);
    const specs = stageFiles(stage);
    const files = specs.map(spec => normalizeNotifyFile(spec.file));
    const platformIncompatible = files.filter((_file, index) => specs[index].platforms && !specs[index].platforms.includes(platform));
    // Keep all declarations for duplicate/disposition checks, separate from executable commands.
    return [{command, files, ...(platformIncompatible.length ? {platformIncompatible} : {})}];
  });
  const files = actions.flatMap(action => action.files);
  assert.equal(files.length, new Set(files.map(fileKey)).size, 'duplicate execution in notify plan');
  return actions;
}
export function compilePlan(selected, registry, platform = process.platform) {
  const actions = notifyActions(selected, registry, platform);
  const incompatible = actions.flatMap(action => action.platformIncompatible ?? []);
  for (const file of incompatible) console.log(`platform-incompatible: ${file}`);
  if (selected.some(stage => stage.runner !== 'npm' && stageFiles(stage).some(spec => spec.platforms)))
    console.log(`platform-incompatible-count: ${incompatible.length}`);
  return selected.map(stage => compileStage(stage, registry, platform)).filter(command => command !== null);
}