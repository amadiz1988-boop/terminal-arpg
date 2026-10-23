// In-memory load mutations; never rewrite the working tree or production files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';
import {mutationResult} from './lib/g211-tt/mutation-results.mjs';

const root = new URL('../', import.meta.url);
const sourceUrl = new URL('ops/ro-stack/character-backup.mjs', root).href;
const tests = ['scripts/test-character-backup.mjs', 'scripts/test-character-backup-adapter.mjs', 'scripts/test-character-backup-cli.mjs'];
const specs = [
  ['numeric-as-text', 'HEX(CAST(${ident(c.name)} AS BINARY))', 'HEX(${ident(c.name)})', 'adapter hex encodes numeric text bytes'],
  ['writers', 'if (options.confirmWritersStopped !== true)', 'if (false)', 'fail closed: writers stop confirmation'],
  ['hash', 'if (sha(bytes) !== options.expectedSha256)', 'if (false)', 'fail closed: hash'],
  ['target', 'if (!equal(saved.target, target))', 'if (false)', 'fail closed: target'],
  ['no-client-defaults', "['host', 'database', 'user'].some(key => typeof target[key] !== 'string')", 'false', 'CLI never falls back to client defaults'],
  ['is-test', "if (flags.length !== 1 || flags[0].is_test !== enc(1))", 'if (false)', 'fail closed: is_test'],
  ['online', 'if (data.char.some(r => r.online !== enc(0)))', 'if (false)', 'fail closed: online'],
  ['shared-neighbor-guard', 'if (!equal(saved.guards, current.guards))', 'if (false)', 'fail closed: shared account drift'],
  ['scope', 'if (rows.some(r => !selected(r, savedPlan[name])))', 'if (false)', 'rehashed malicious file rejected: neighbor'],
  ['relations', 'if (RELATIONS.some(key => savedChar[0][key] !== currentChar[key]))', 'if (false)', 'fail closed: social relation drift'],
  ['unknown-scope', "fail('UNKNOWN_SCOPE');", 'void 0;', 'unknown char table and triggers rejected'],
  ['preimage', 'await durable(options.preimage, current);', 'void 0;', 'unknown char table and triggers rejected; no overwrite backup or preimage'],
  ['pet-shared', "fail('SCOPE_PET_SHARED');", 'void 0;', 'pet egg shared with account storage'],
  ['companion', "if (id && id !== enc(0) && !(data[table] ?? []).some(r => r[key] === id && r.char_id === cid))", 'if (false)', 'homunculus link cannot point'],
  ['delete-boundary', 'DELETE FROM ${ident(name)} WHERE ${clauses.map(c => `(${c})`).join(\' OR \')}', 'DELETE FROM ${ident(name)}', 'real MariaDB adapter uses bound bytes'],
];
const data = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const hook = data(`import {registerHooks} from 'node:module';
const spec = JSON.parse(process.env.G211_BACKUP_MUTATION);
registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  if (url !== spec.url) return loaded;
  const source = String(loaded.source);
  if (source.split(spec.from).length !== 2) throw Error('MUTATION_ANCHOR');
  return {...loaded, source: source.replace(spec.from, spec.to)};
}});`);
const reporter = data(`import reporter from ${JSON.stringify(new URL('./lib/g211-tt/mutation-results.mjs', import.meta.url).href)};
async function* assertions(source) {
  for await (const event of source) {
    if (event.type === 'test:fail') {
      let assertion = false;
      for (let error = event.data.details?.error; error; error = error.cause)
        if (error.code === 'ERR_ASSERTION' || error.name === 'AssertionError') assertion = true;
      if (!assertion) continue;
    }
    yield event;
  }
}
export default source => reporter(assertions(source));`);
function run(spec) {
  assert.ok(freemem() >= 4 * 2 ** 30, '4 GiB free before mutation child');
  const env = {...process.env}; delete env.NODE_TEST_CONTEXT; delete env.G211_BACKUP_MUTATION;
  if (spec) env.G211_BACKUP_MUTATION = JSON.stringify({...spec, url: sourceUrl});
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', ...(spec ? ['--import', hook] : []),
    '--test', '--test-concurrency=1', '--test-timeout=5000', '--test-reporter=' + reporter, ...tests],
  {cwd: fileURLToPath(root), env, windowsHide: true, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024});
  assert.ok(freemem() >= 3 * 2 ** 30, '3 GiB free memory floor');
  return mutationResult(result, spec?.expect);
}
test('backup control passes and all fifteen safety mutations die by matching assertions', {timeout: 180_000}, t => {
  const control = run(); assert.equal(control.green, true, JSON.stringify(control));
  const source = readFileSync(new URL(sourceUrl), 'utf8');
  for (const [id, from, to, expect] of specs) {
    assert.equal(source.split(from).length, 2, id + ' has one exact anchor');
    const result = run({from, to, expect}); t.diagnostic(JSON.stringify({id, ...result}));
    assert.equal(result.killed, true, JSON.stringify({id, ...result}));
  }
});
