// W-SIGHT-1 memory-only mutation checks; only assertion failures count as kills.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const emit = "this.emit({ ...event, type: 'sight', cid: channel.cid });";
const mutants = [
  ['delete relay emit call line', 'pa-notify-relay.mjs', `      ${emit}\n`, ''],
  ['drop opaque payload', 'pa-notify-relay.mjs', emit, "this.emit({ type: 'sight', cid: channel.cid });"],
  ['reject sight before state full', 'pa-notify-relay.mjs', "channel && event.v === 1 && event.t === 'sight'", "channel && !channel.awaitingFull && event.v === 1 && event.t === 'sight'"],
  ['remove SSE sight dispatch', 'state-sse.mjs', "['combat','sight','command'", "['combat','command'"],
  ['rename forwarded SSE event', 'pa-notify-relay.mjs', emit, "this.emit({ ...event, type: 'combat', cid: channel.cid });"],
];
const hook = (file, from, to) => `import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith('/${file}')) return result;
  const text = String(result.source).replaceAll('\\r\\n','\\n');
  const from = ${JSON.stringify(from)};
  if (text.split(from).length !== 2) throw Error('mutation anchor drift');
  return {...result, source: text.replace(from, () => ${JSON.stringify(to)})};
}});`;
function run(preload) {
  assert.ok(freemem() >= 4 * 2 ** 30, 'at least 4 GiB free before mutation child');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--max-old-space-size=1024',
    ...(preload ? ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : []),
    '--test', '--test-timeout=30000', 'scripts/test-g211-sight-relay.mjs'],
  { cwd: root, env, encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
}
test('unmutated sight public behaviors pass', { timeout: 60000 }, () => {
  const result = run();
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
for (const [name, file, from, to] of mutants) {
  test(`sight mutant killed: ${name}`, { timeout: 60000 }, () => {
    const result = run(hook(file, from, to)), output = result.stdout + result.stderr;
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError|RangeError|mutation anchor|timed out|cancelled [1-9]|out of memory/);
    assert.notEqual(result.status, 0, 'mutant survived: ' + name);
    assert.match(output, /ERR_ASSERTION/);
  });
}
