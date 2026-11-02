import {expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Run the very same public-behavior regression in fresh processes. Hooks only mutate the in-memory source;
// neither a broken anchor, a syntax error nor a timeout counts as a killed mutant.
const root = fileURLToPath(new URL('../..', import.meta.url));
const product = fileURLToPath(new URL('../../ops/ro-stack/dashboard/state-delta-commands.js', import.meta.url));
const mutations = [
  ['remove-rearm', 'job.rearmed = rearmed === true;', 'job.rearmed = false;'],
  ['first-only', '        return resumeRearmed();', '        return 0;'],
];
for (const [name, from, to] of mutations) it(`pending reconciliation mutant ${name} is killed by J-D3 behavior`, () => {
  const hook = `import fs from 'node:fs';
    import {registerHooks, syncBuiltinESMExports} from 'node:module';
    import {resolve} from 'node:path'; import {fileURLToPath} from 'node:url';
    const file = ${JSON.stringify(product)}, from = ${JSON.stringify(from)}, to = ${JSON.stringify(to)};
    const own = path => {try {return resolve(path instanceof URL ? fileURLToPath(path) : path) === file;} catch {return false;}};
    const mutate = source => {const text = String(source); if(text.split(from).length !== 2) throw Error('MUTATION_ANCHOR_DRIFT'); return text.replace(from, () => to);};
    const original = fs.readFileSync;
    fs.readFileSync = function(path, ...args) {const value = original.call(this, path, ...args); if(!own(path)) return value;
      const changed = mutate(value); return Buffer.isBuffer(value) ? Buffer.from(changed) : changed;};
    syncBuiltinESMExports();
    registerHooks({load(url, context, next) {const result = next(url, context);
      return own(new URL(url)) ? {...result, source: mutate(result.source)} : result;}});`;
  const preload = '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64');
  const child = spawnSync(process.execPath, ['--max-old-space-size=1024', preload, '--input-type=module', '--eval',
    "import {pendingRearmScenario} from './scripts/lib/pending-rearm-scenario.mjs'; await pendingRearmScenario();"],
  {cwd: root, encoding: 'utf8', timeout: 90_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
    env: {...process.env, NO_COLOR: '1', FORCE_COLOR: '0'}});
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  console.log(`MUTANT ${name} rc=${child.status}\n${output}`);
  expect(child.error).toBeUndefined(); expect(child.signal).toBeNull();
  expect(output).not.toMatch(/SyntaxError|ReferenceError|MUTATION_ANCHOR_DRIFT|timed out|testTimeoutFailure|ERR_TEST_TIMEOUT/);
  expect(child.status).toBe(1);
  expect(output).toContain('AssertionError');
  expect(output).toContain('ordinary full must read the re-armed pending ID exactly once');
}, 120_000);

// prompt.txt:33-36: remove only the accepted-gone app wiring; reuse both real stream regressions unchanged.
it('pending reconciliation mutant remove-gone-trigger is killed by the real stream behavior', () => {
  const app = fileURLToPath(new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url));
  const from = "        if (result === 'gone') (typeof commandReplayClient === 'function' ? commandReplayClient() : null)?.gone?.();";
  const hook = `import fs from 'node:fs';
    import {registerHooks, syncBuiltinESMExports} from 'node:module';
    import {resolve} from 'node:path'; import {fileURLToPath} from 'node:url';
    const file = ${JSON.stringify(app)}, from = ${JSON.stringify(from)};
    const own = path => {try {return resolve(path instanceof URL ? fileURLToPath(path) : path) === file;} catch {return false;}};
    const mutate = source => {const text = String(source); if(text.split(from).length !== 2) throw Error('MUTATION_ANCHOR_DRIFT'); console.log('MUTATION_APPLIED remove-gone-trigger'); return text.replace(from, '');};
    const original = fs.readFileSync;
    fs.readFileSync = function(path, ...args) {const value = original.call(this, path, ...args); if(!own(path)) return value;
      const changed = mutate(value); return Buffer.isBuffer(value) ? Buffer.from(changed) : changed;};
    syncBuiltinESMExports();
    registerHooks({load(url, context, next) {const result = next(url, context);
      return own(new URL(url)) ? {...result, source: mutate(result.source)} : result;}});`;
  const preload = '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64');
  for (const mutated of [false, true]) {
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', 'node_modules/vitest/vitest.mjs', 'run',
      'tests/ops/command-pending-rearm.test.ts', '--maxWorkers=1', '--pool=forks',
      '--testNamePattern=accepted (NOT_RESIDENT|FORGET) gone reads a parked UUID once on the same live stream',
      '--reporter=verbose'],
    {cwd: root, encoding: 'utf8', timeout: 90_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
      env: {...process.env, NO_COLOR: '1', FORCE_COLOR: '0', NODE_OPTIONS: [process.env.NODE_OPTIONS ?? '', '--max-old-space-size=1024', ...(mutated ? [preload] : [])].join(' ')}});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    console.log(`${mutated ? 'MUTANT remove-gone-trigger' : 'CONTROL gone-trigger'} rc=${child.status}\n${output}`);
    expect(child.error).toBeUndefined(); expect(child.signal).toBeNull();
    expect(output).not.toMatch(/SyntaxError|ReferenceError|MUTATION_ANCHOR_DRIFT|timed out|testTimeoutFailure|ERR_TEST_TIMEOUT/);
    expect(child.status).toBe(mutated ? 1 : 0);
    if (mutated) {
      expect(output).toContain('MUTATION_APPLIED remove-gone-trigger');
      expect(output).toContain('AssertionError: accepted gone must read the re-armed pending ID exactly once');
      expect(output).toContain('2 failed');
    } else expect(output).toContain('2 passed');
  }
}, 240_000);
