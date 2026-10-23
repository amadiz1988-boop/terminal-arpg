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
  ['hash', 'if (sha(bytes) !== options.expectedSha256)', 'if (false)', 'restore fail closed: hash'],
  ['target', 'if (!equal(saved.target, target))', 'if (false)', 'restore fail closed: target'],
  ['identity', 'if (saved.charId !== charId || saved.accountId !== accountId)', 'if (false)', 'restore fail closed: identity'],
  ['no-client-defaults', "['host', 'database', 'user'].some(key => typeof target[key] !== 'string')", 'false', 'CLI never falls back to client defaults'],
  ['online', 'if (chars[0].online !== enc(0))', 'if (false)', 'fail closed: online target'],
  ['pa-resident', 'if (state.agent_enabled !== enc(0)', 'if (false && state.agent_enabled !== enc(0)', 'fail closed: PA enabled'],
  ['pending', "fail('PENDING_COMMAND');", 'void 0;', 'fail closed: PA pending'],
  ['schema', 'if (saved && (saved.schemaVersion !== sha(json(catalog)) || !equal(saved.catalog, catalog)))', 'if (false)', 'schema mismatch is rejected'],
  ['account-opt-in', 'if (saved.includeAccount !== includeAccount)', 'if (false)', 'IncludeAccount explicitly restores'],
  ['relations', 'if (RELATIONS.some(key => saved.rows.char[0][key] !== currentChar[key]))', 'if (false)', 'restore fail closed: relations'],
  ['preimage', 'await durable(options.preimage, current);', "'omitted';", 'backup and preimage never overwrite'],
  ['engine', "if (t.engine !== 'InnoDB')", 'if (false)', 'unknown character table, nontransactional scope'],
  ['statistics', 'if (!equal(saved.tables, statistics(saved.rows)))', 'if (false)', 'rehashed malicious file rejected: statistics'],
  ['rollback', "await query('ROLLBACK');", "await query('COMMIT');", 'insert failure rolls back'],
  ['scope-lock', 'const data = await adapter.scan(catalog, plan, true);\n      const children', 'const data = await adapter.scan(catalog, plan, false);\n      const children', 'scoped PA reads ignore'],
  ['sibling-pending', 'identity(await adapter.readScope(catalog, cid, accountId, false), cid, accountId);', 'identity(data, cid, accountId);', 'IncludeAccount explicitly restores'],
  ['storage-egg', '...(includeAccount ? data.storage ?? [] : [])', '...[]', 'IncludeAccount refuses incubating pet eggs'],
  ['gacha-scope', 'persistent_agent_live_gacha ', '', 'character-keyed PA gacha rows restore'],
  ['delete-boundary', 'await query(`DELETE FROM ${ident(name)} WHERE ${predicate.sql}`, predicate.args);', 'await query(`DELETE FROM ${ident(name)}`);', 'backup A, change A and online B'],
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
test('backup control passes and all twenty safety mutations die by matching assertions', {timeout: 180_000}, t => {
  const control = run(); assert.equal(control.green, true, JSON.stringify(control));
  const source = readFileSync(new URL(sourceUrl), 'utf8');
  for (const [id, from, to, expect] of specs) {
    assert.equal(source.split(from).length, 2, id + ' has one exact anchor');
    const result = run({from, to, expect}); t.diagnostic(JSON.stringify({id, ...result}));
    assert.equal(result.killed, true, JSON.stringify({id, ...result}));
  }
});
