// S3 memory-only mutants: an assertion kill is required; instrumentation errors never count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const mutants = [
  ['CMD enters OWNER pending', 'pa-notify-relay.mjs',
    'if (this.blocked) { this.metrics.hintsDropped += 1; return false; }', ''],
  ['affected reversed', 'dashboard.mjs', "if (affected === '1') {", "if (affected === '0') {"],
  ['cid omitted', 'dashboard.mjs', 'notifyPersistentAgentCommand(charId);', 'notifyPersistentAgentCommand();'],
];
const hook = (file, from, to) => `import fs from 'node:fs';
import {registerHooks,syncBuiltinESMExports} from 'node:module';
const own = path => String(path).replaceAll('\\\\','/').endsWith('/${file}');
const mutate = source => {
  const text = String(source).replaceAll('\\r\\n','\\n'), from = ${JSON.stringify(from)};
  if (text.split(from).length !== 2) throw Error('mutation anchor drift');
  return text.replace(from, () => ${JSON.stringify(to)});
};
const read = fs.readFileSync;
fs.readFileSync = function(path,...args) {
  const value = read.call(this,path,...args);
  if (!own(path)) return value;
  const changed = mutate(value);
  return Buffer.isBuffer(value) ? Buffer.from(changed) : changed;
};
syncBuiltinESMExports();
registerHooks({load(url,context,next) { const result = next(url,context);
  return own(url) ? {...result,source:mutate(result.source)} : result;
}});`;
function run(preload) {
  assert.ok(freemem() >= 4 * 2 ** 30, 'at least 4 GiB free before mutation child');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--max-old-space-size=1024',
    ...(preload ? ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : []),
    '--test', '--test-timeout=30000', 'scripts/test-pa-command-hint.mjs'],
  { cwd: root, env, encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
}
test('unmutated S3 behaviors pass', { timeout: 60000 }, () => {
  const result = run();
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
for (const [name, file, from, to] of mutants) {
  test(`S3 mutant killed: ${name}`, { timeout: 60000 }, () => {
    const result = run(hook(file, from, to)), output = result.stdout + result.stderr;
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError|RangeError|mutation anchor|timed out|cancelled [1-9]|out of memory/);
    assert.notEqual(result.status, 0, 'mutant survived: ' + name);
    assert.match(output, /ERR_ASSERTION/);
  });
}
