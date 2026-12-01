// M36: remove the public-entry guard call or blind its body; the behavioral suites must reject both mutations.
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const cases = [
  {name: 'check-call-deleted', target: './lsc/migrate-dashboard-loaders.mjs', suite: './test-dashboard-core-check.mjs',
    from: 'if (CHECK) checkMigration();', to: '', expected: 'new hand load must fail --check'},
  {name: 'check-blind', target: './lsc/migrate-dashboard-loaders.mjs', suite: './test-dashboard-core-check.mjs',
    from: 'function checkMigration() {', to: 'function checkMigration() { return;', expected: 'new hand load must fail --check'},
  {name: 'options-call-deleted', target: '../ops/ro-stack/dashboard-core-loader.mjs', suite: './test-dashboard-core-loader.mjs',
    from: '  validateOptions(options);', to: '', expected: 'unknown option mode must throw'},
  {name: 'options-body-blind', target: '../ops/ro-stack/dashboard-core-loader.mjs', suite: './test-dashboard-core-loader.mjs',
    from: 'function validateOptions(options) {', to: 'function validateOptions(options) { return;', expected: 'unknown option mode must throw'},
];

for (const mutation of cases) test(`guard mutation: ${mutation.name}`, {timeout: 120000}, () => {
  const target = new URL(mutation.target, import.meta.url).href;
  for (const control of [true, false]) {
    const hook = `import {registerHooks} from 'node:module';
      const target = ${JSON.stringify(target)}, from = ${JSON.stringify(mutation.from)}, to = ${JSON.stringify(mutation.to)};
      registerHooks({load(url, context, next) {
        const result = next(url, context);
        if (url !== target) return result;
        const source = String(result.source);
        if (source.split(from).length !== 2) throw new Error('MUTATION_ANCHOR_NOT_UNIQUE');
        console.error('GUARD_HOOK_APPLIED ${mutation.name}');
        return {...result, source: ${control ? 'source' : 'source.replace(from, to)'}};
      }});`;
    // NODE_OPTIONS carries the hook through node:test workers and the real CLI subprocess; no product file is rewritten.
    const env = {...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=data:text/javascript;base64,${Buffer.from(hook).toString('base64')}`};
    delete env.NODE_TEST_CONTEXT;
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', '--test-concurrency=1', '--test-timeout=90000',
      fileURLToPath(new URL(mutation.suite, import.meta.url))], {env, encoding: 'utf8', timeout: 110000, maxBuffer: 4 * 1024 * 1024, windowsHide: true});
    const output = child.stdout + child.stderr;
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp(`GUARD_HOOK_APPLIED ${mutation.name}`), 'the real public path reached the mutated module');
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError|ERR_TEST_TIMEOUT|MUTATION_ANCHOR_NOT_UNIQUE/);
    assert.equal(child.status, control ? 0 : 1, output);
    if (!control) {
      assert.match(output, /AssertionError/);
      assert.ok(output.includes(mutation.expected), output);
    }
    console.log(`${control ? 'CONTROL_PASS' : 'KILLED'} ${mutation.name} exit=${child.status}${control ? '' : ' assertion=' + mutation.expected}`);
  }
});
