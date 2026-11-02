// Effective in-memory mutations: an assertion failure is required, loader errors are never kills.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
const mutations = [
  ['lv-zero', 'new Map(value.rows.map(', 'new Map(value.rows.filter(row => row[1] > 0).map(', 'unknown numeric id'],
];
for (const [name, from, to, caseName] of mutations) test(`skill mutant ${name}`, {timeout: 120000}, () => {
  const hook = `import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) { const result = next(url, context);
      if (url.endsWith('/dashboard/state-delta.js')) {
        const source = String(result.source); if (source.split(${JSON.stringify(from)}).length !== 2) throw new Error('MUTATION_ANCHOR');
        return {...result, source: source.replace(${JSON.stringify(from)}, ${JSON.stringify(to)})};
      } return result; }});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`,
    '--test', '--test-concurrency=1', '--test-timeout=60000', '--test-name-pattern', caseName,
    new URL('./test-g211-skill-family.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    {encoding: 'utf8', timeout: 90000, maxBuffer: 2 * 1024 * 1024,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'))});
  const output = child.stdout + child.stderr;
  assert.ifError(child.error);
  assert.equal(child.status, 1, output);
  assert.doesNotMatch(output, /MUTATION_ANCHOR|ReferenceError|SyntaxError|ERR_MODULE_NOT_FOUND|timed out/);
  assert.match(output, /AssertionError|ERR_ASSERTION/, output);
  console.log(`${name}: assertion killed\n${output}`);
});
