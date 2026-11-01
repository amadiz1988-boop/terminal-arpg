// Mutate only in module memory: assertion failures, not broken instrumentation, prove the Q7 regression tests.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const target = fileURLToPath(new URL('./test-g211-account-viewer-takeover.mjs', import.meta.url));
const mutations = [
  ['same-account replacement retired', 'viewer.accountId === Number(accountId) || viewer.characterId === characterId', 'viewer.characterId === characterId'],
  ['replacements counted against global cap', '[...this.viewers].filter((viewer) => !replaced(viewer)).length >= this.maximumViewers', 'this.viewers.size >= this.maximumViewers'],
  ['wrong cid lends relay ref', 'replaced(v) && v.characterId === characterId && v.relayAttached', 'replaced(v) && v.relayAttached'],
  ['temporary ref leaks after throw', 'finally { if (retained) this.relay.unsubscribe(characterId); }', 'finally {}'],
  ['closed request admitted', 'if (request?.aborted || response.destroyed || response.writableEnded) return false;', 'if (false) return false;'],
  ['sync attach failure leaves viewer behind', 'catch (error) { this.close(viewer); throw error; }', 'catch (error) { throw error; }'],
  ['old wake load not aborted', "wakeState?.loadController?.abort(new Error('state_load_closed'));", '// viewer work not cancelled'],
  ['stalled takeover leaves queued response alive', 'if (viewer.stalledAt !== null) viewer.response.destroy?.();', '// no destroy'],
];
function run(mutation) {
  const hook = mutation ? `import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) {
      const result = next(url, context);
      if (!url.endsWith('/state-sse.mjs')) return result;
      const source = String(result.source).replaceAll('\\r', '');
      const from = ${JSON.stringify(mutation[1])};
      if (source.split(from).length !== 2) throw Error('mutation anchor not unique');
      process.stderr.write('Q7_MUTATION_APPLIED\\n');
      return {...result, source: source.replace(from, () => ${JSON.stringify(mutation[2])})};
    }});` : '';
  const preload = 'data:text/javascript;base64,' + Buffer.from(hook).toString('base64');
  return spawnSync(process.execPath, ['--max-old-space-size=2048', '--import', preload, '--test-timeout=5000', target],
    { encoding: 'utf8', timeout: 20000, maxBuffer: 512 * 1024, windowsHide: true });
}
test('unmutated public account suite passes', { timeout: 25000 }, () => {
  const result = run(); assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
for (const mutation of mutations) test(`Q7 mutation killed: ${mutation[0]}`, { timeout: 25000 }, () => {
  const result = run(mutation), output = result.stdout + result.stderr;
  assert.ifError(result.error);
  assert.equal(result.signal, null, output);
  assert.match(output, /Q7_MUTATION_APPLIED/, 'module hook must actually run');
  assert.doesNotMatch(output, /mutation anchor not unique|SyntaxError|ReferenceError|ERR_MODULE_NOT_FOUND/, output);
  assert.notEqual(result.status, 0, 'mutant survived');
  assert.match(output, /AssertionError|ERR_ASSERTION/, 'a crash/timeout alone is not a mutation kill: ' + output);
});
