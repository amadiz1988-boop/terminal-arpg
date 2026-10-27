// In-memory mutations (module.registerHooks, no mutant file on disk) of the position-single-source rule: each must turn
// scripts/test-g211-position-single-source.mjs red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const HELPERS = 'state-sse-helpers.mjs', BROKER = 'state-sse.mjs';
const MUTANTS = [
  ['coldBody keeps the body', HELPERS, '  if (!isObject(body)) return body;\n  const result', '  return body;\n  const result'],
  ['derived playerX survives', HELPERS, "derived: ['map', 'playerX', 'playerY']", "derived: ['map', 'playerY']"],
  ['character x survives', HELPERS, "character: ['map', 'x', 'y']", "character: ['map', 'y']"],
  ['character map survives', HELPERS, "character: ['map', 'x', 'y']", "character: ['x', 'y']"],
  ['refresh read stores the raw body', BROKER, 'viewer.body = coldBody(result.body);', 'viewer.body = result.body;'],
  ['refresh hash sees the raw body', BROKER, 'const hash = stateHash(viewer.body);' + String.fromCharCode(10) + '      const frames', 'const hash = stateHash(result.body);' + String.fromCharCode(10) + '      const frames'],
  ['wake read stores the raw body', BROKER, 'viewer.body = coldBody(viewer === readers[0] ? result.body : structuredClone(result.body));', 'viewer.body = viewer === readers[0] ? result.body : structuredClone(result.body);'],
];
const hook = (file, from, to) => `import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith('/${file}')) return result;
  const source = String(result.source).split(String.fromCharCode(13)).join('');
  if (source.split(${JSON.stringify(from)}).length !== 2) throw new Error('mutation anchor not unique: ' + ${JSON.stringify(from.slice(0, 40))});
  return { ...result, source: source.replace(${JSON.stringify(from)}, () => ${JSON.stringify(to)}) };
} });`;
const target = new URL('./test-g211-position-single-source.mjs', import.meta.url);

for (const [name, file, from, to] of MUTANTS) {
  test(`mutant killed: ${name}`, () => {
    const preload = 'data:text/javascript;base64,' + Buffer.from(hook(file, from, to)).toString('base64');
    const run = spawnSync(process.execPath, ['--import', preload, target.pathname.replace(/^\/([A-Za-z]:)/, '$1')], { encoding: 'utf8', timeout: 60_000 });
    assert.ifError(run.error);
    const text = run.stdout + run.stderr;
    assert.doesNotMatch(text, /mutation anchor not unique|SyntaxError/, 'broken instrumentation is not a kill: ' + text.slice(0, 600));
    assert.notEqual(run.status, 0, `mutant survived: ${name}`);
  });
}
test('the unmutated suite is green (the kills above are not instrumentation noise)', () => {
  const run = spawnSync(process.execPath, [target.pathname.replace(/^\/([A-Za-z]:)/, '$1')], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.ok(readFileSync(target, 'utf8').length > 0);
});
