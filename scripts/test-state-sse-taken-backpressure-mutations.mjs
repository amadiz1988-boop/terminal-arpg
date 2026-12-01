// Mutation only: product source is changed in memory; behavior assertions live in the sibling test.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const file = fileURLToPath(new URL('../ops/ro-stack/state-sse-helpers.mjs', import.meta.url));
const mutations = [
  ['ignore false', 'response.write(frame) !== false', 'response.write(frame) !== null'],
  ['no bounded destroy', 'timer = setTimeout(failed, this.congestedCloseMs);', 'timer = setTimeout(() => {}, this.congestedCloseMs);'],
  ['drain does not end', 'response.writableEnded) response.end();', 'response.writableEnded) void 0;'],
  ['deadline survives drain', 'clearTimeout(timer);', 'void timer;'],
  ['drain listener retained', "response.removeListener?.('drain', drained);", ''],
  ['write error leaves socket', 'try { response.end(); } finally { response.destroy?.(); }', 'response.end();'],
  ['no final byte cap', '(response.writableLength ?? 0) + Buffer.byteLength(frame) > this.maximumViewerBufferBytes', 'false'],
  ['takeover ignores final backpressure', 'finishTaken.call(this, viewer.response, this.takenFrame(viewer.characterId));', 'viewer.response.write(this.takenFrame(viewer.characterId)); viewer.response.end();'],
  ['resume ignores final backpressure', 'finishTaken.call(this, response, `retry: 5000\\n${this.takenFrame(characterId)}`);', 'response.write(`retry: 5000\\n${this.takenFrame(characterId)}`); response.end();'],
  ['error does not destroy', 'const failed = () => { cleanup(); response.destroy?.(); };', 'const failed = () => { cleanup(); };'],
];

// Preload mode registers before the real broker imports its helper module.
if (process.env.TAKEN_WRITE_MUTANT !== undefined) {
  const [, from, to] = mutations[Number(process.env.TAKEN_WRITE_MUTANT)];
  registerHooks({load(url, context, next) {
    const result = next(url, context);
    if (url !== new URL('../ops/ro-stack/state-sse-helpers.mjs', import.meta.url).href) return result;
    const source = String(result.source);
    assert.equal(source.split(from).length, 2, 'mutation anchor must be unique');
    return {...result, source: source.replace(from, () => to)};
  }});
} else {
  const source = readFileSync(file, 'utf8');
  for (const [index, [name, from]] of mutations.entries()) {
    test(`taken write mutation killed: ${name}`, {timeout: 30_000}, () => {
      assert.equal(source.split(from).length, 2, 'mutation anchor must be unique');
      const result = spawnSync(process.execPath, ['--max-old-space-size=512',
        '--import', import.meta.url, '--test', '--test-timeout=10000',
        fileURLToPath(new URL('./test-state-sse-taken-backpressure.mjs', import.meta.url))], {
        encoding: 'utf8', windowsHide: true, timeout: 20_000, maxBuffer: 2 * 1024 * 1024,
        env: {...process.env, TAKEN_WRITE_MUTANT: String(index), NODE_TEST_CONTEXT: undefined},
      });
      const output = (result.stdout ?? '') + (result.stderr ?? '');
      assert.equal(result.error, undefined, output);
      assert.equal(result.signal, null, output);
      assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError|mutation anchor must be unique|testTimeoutFailure|cancelledByParent|ERR_TEST_TIMEOUT/);
      assert.equal(result.status, 1, 'mutant survived\n' + output);
      assert.match(output, /AssertionError|ERR_ASSERTION/);
    });
  }
}
