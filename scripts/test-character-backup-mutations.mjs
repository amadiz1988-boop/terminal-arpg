// In-memory load mutations; never rewrite the working tree or production files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {progressChild} from './lib/progress-child.mjs';
import {readFileSync} from 'node:fs';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import {fileURLToPath} from 'node:url';
import {mutationResult} from './lib/g211-tt/mutation-results.mjs';

const root = new URL('../', import.meta.url);
const sourceUrl = new URL('ops/ro-stack/character-backup.mjs', root).href;
const tests = ['scripts/test-character-backup.mjs', 'scripts/test-character-backup-adapter.mjs', 'scripts/test-character-backup-cli.mjs'];
const specs = [
  ['numeric-as-text', "HEX(CAST(${ident(c.name)} AS BINARY))`).join(',')} FROM ${ident(name)}", "HEX(${ident(c.name)})`).join(',')} FROM ${ident(name)}", 'adapter hex encodes numeric text bytes'],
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
  ['engine', "if (t.engine !== 'InnoDB') fail('TRANSACTIONAL_ENGINE_REQUIRED');\n    if (t.columns", "if (false) fail('TRANSACTIONAL_ENGINE_REQUIRED');\n    if (t.columns", 'unknown character table, nontransactional scope'],
  ['statistics', 'if (!equal(saved.tables, statistics(saved.rows)))', 'if (false)', 'rehashed malicious file rejected: statistics'],
  ['rollback', "await query('ROLLBACK');", "await query('COMMIT');", 'insert failure rolls back'],
  ['scope-lock', "${lock ? ' FOR UPDATE' : ''}", '', 'scoped PA reads ignore'],
  ['sibling-pending', 'identity(await adapter.readScope(catalog, cid, accountId, false), cid, accountId);', 'identity(data, cid, accountId);', 'IncludeAccount explicitly restores'],
  ['storage-egg', "(includeAccount ? ACCOUNT_STORAGE.flatMap(name => data[name] ?? []) : []).some(r => r.card0 === enc(256))", 'false', 'IncludeAccount refuses incubating pet eggs'],
  ['gacha-scope', 'persistent_agent_live_gacha ', '', 'character-keyed PA gacha rows restore'],
  ['delete-boundary', 'await query(`DELETE FROM ${ident(name)} WHERE ${predicate.sql}`, predicate.args);', 'await query(`DELETE FROM ${ident(name)}`);', 'backup A, change A and online B'],
  // REVIEW specs.json has 18 seeds, including two formerly unmatched CRLF anchors.
  ['readback', "if (!equal(statistics(restorable(after)), statistics(replacement))) fail('READBACK_MISMATCH');", '', 'review readback failure'],
  ['precommit-schema', "if (!equal(catalog, finalCatalog)) fail('SCHEMA_MISMATCH');", '', 'review precommit schema failure'],
  ['indirect-delete-uses-saved-ids', 'const plan = scopes(catalog, data, charId, accountId, includeAccount);', 'const plan = savedPlan;', 'review indirect DELETE'],
  ['fk-guard', "fail('SCHEMA_FOREIGN_KEY');", 'void 0;', 'review guard refuses foreign key'],
  ['scope-account', "fail('SCOPE_ACCOUNT');", 'void 0;', 'review guard refuses account column'],
  ['scope-companion', "fail('SCOPE_COMPANION');", 'void 0;', 'review guard refuses companion link'],
  ['scope-pet-owner', "fail('SCOPE_PET_OWNER');", 'void 0;', 'review guard refuses pet owner'],
  ['generated', "fail('SCHEMA_GENERATED');", 'void 0;', 'review guard refuses generated column'],
  ['prefix-unique', "fail('SCHEMA_PREFIX_UNIQUE');", 'void 0;', 'real inspect accepts mysql2'],
  ['live-status-resident', 'if ((data.persistent_agent_live_status ?? []).some(r => r.resident !== enc(0)) ||', 'if (false ||', 'review guard refuses live resident'],
  ['lock-char-first', 'await db.scan(catalog, { char: [{ char_id: [enc(charId)] }] }, true);', '', 'review first locking read'],
  ['preimage-equals-file', "if (resolve(options.preimage) === resolve(file)) fail('INPUT_PATH');", '', 'review preimage equal to input'],
  ['link-forbidden', "fail('LINK_FORBIDDEN');", 'void 0;', 'review symbolic input link'],
  ['saved-validate', '    validateRows(catalog, saved.rows);\n', '\n', 'review saved rows are validated'],
  ['saved-table-set', "fail('SCOPE_TABLE');\n    for (const [name, rows] of Object.entries(saved.rows))", 'void 0;\n    for (const [name, rows] of Object.entries(saved.rows))', 'review saved table set is complete'],
  ['excluded-as-unknown-ok', "!GLOBAL.has(t.name)) fail('UNKNOWN_SCOPE');", '!GLOBAL.has(t.name)) void 0;', 'unregistered table without a char'],
  ['identity-account', 'if (chars.length !== 1 || chars[0].account_id !== enc(accountId))', 'if (chars.length !== 1)', 'review identity account mismatch'],
  ['rollback-on-error', "catch (error) { try { await query('ROLLBACK'); }", 'catch (error) { try { }', 'insert failure rolls back'],
  ['external-unique', "fail('VALUE_MOVED_OUTSIDE_SCOPE');", 'void 0;', 'saved unique_id in another'],
  ['storage-boundary', "fail('STORAGE_CHANGED');", 'void 0;', 'storage count or hash changes'],
  ['inbox-boundary', "fail('MAIL_ATTACHMENTS_CHANGED');", 'void 0;', 'incoming mail with attached zeny'],
  ['auction-boundary', "fail('VALUE_BOUNDARY_CHANGED');", 'void 0;', 'auction seller and buyer escrow'],
  ['audit-policy', 'const restorable = rows => Object.fromEntries(Object.entries(rows).filter(([name]) => !AUDIT.has(name) && !ADMIN.has(name)));', 'const restorable = rows => rows;', 'PA append-only records'],
  ['revision-monotonic', 'r.revision = enc(next);', 'void 0;', 'restored PA revision exceeds'],
  ['char-column-registry', "if (t.columns.some(c => /char/i.test(c.name) && !declared.includes(c.name))) fail('UNKNOWN_SCOPE');", '', 'unclassified seller_char_id'],
  ['driver-nonunique', 'idx.filter(i => i[0] === name && Number(i[4]) === 0)', 'idx.filter(i => i[0] === name && i[4] === 0)', 'real inspect accepts mysql2'],
  ['auction-buyer-key', "BOUNDARY = { auction: ['seller_id', 'buyer_id'],", "BOUNDARY = { auction: ['seller_id'],", 'escrow changes through auction.buyer_id'],
  ['listing-buyer-key', "const BOUNDARY = { auction: ['seller_id', 'buyer_id'], g8l_auction_listing: ['seller_char_id', 'buyer_char_id'],", "const BOUNDARY = { auction: ['seller_id', 'buyer_id'], g8l_auction_listing: ['seller_char_id'],", 'escrow changes through g8l_auction_listing.buyer_char_id'],
  ['intent-key', "g8l_boundary_intent: ['char_id'], mail: ['send_id']", "mail: ['send_id']", 'escrow changes through g8l_boundary_intent.char_id'],
  ['outgoing-mail-key', ", mail: ['send_id'] };", ' };', 'outgoing mail with 500 zeny'],
  ['guild-storage-evidence', 'sharedPlan.guild_storage = [{ guild_id: [currentChar.guild_id] }];', '', 'guild stackable count'],
  ['vip-storage-evidence', 'sharedPlan.vip_storage = [{ account_id: [enc(accountId)] }];', 'void 0;', 'VIP stackable count'],
  ['shared-storage-guard', "fail('SHARED_STORAGE_CHANGED');", 'void 0;', 'guild stackable count'],
  ['guild-ownership-key', 'sharedPlan.guild_storage = [{ guild_id: [currentChar.guild_id] }];', 'sharedPlan.guild_storage = [{ guild_id: [enc(accountId)] }];', 'guild stackable count'],
  ['vip-ownership-key', 'sharedPlan.vip_storage = [{ account_id: [enc(accountId)] }];', 'sharedPlan.vip_storage = [{ account_id: [enc(charId)] }];', 'VIP stackable count'],
  ['shared-storage-account-bypass', "if (!equal(saved.guards?.sharedStorage, guards.sharedStorage))", "if (!includeAccount && !equal(saved.guards?.sharedStorage, guards.sharedStorage))", 'VIP stackable count or hash changes refuse restore with IncludeAccount=true'],
  ['guild-missing-ownership', "if (!currentChar.guild_id) fail('SCHEMA_REQUIRED');", '', 'guild storage cannot be backed up'],
];
const data = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const hook = data(`import {registerHooks} from 'node:module';
const spec = JSON.parse(process.env.G211_BACKUP_MUTATION);
registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  if (url !== spec.url) return loaded;
  const source = String(loaded.source).replace(/\\r\\n/g, '\\n');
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
async function run(spec) {
  ensureFreeMemory(4 * 2 ** 30);
  const env = {...process.env}; delete env.NODE_TEST_CONTEXT; delete env.G211_BACKUP_MUTATION;
  if (spec) env.G211_BACKUP_MUTATION = JSON.stringify({...spec, url: sourceUrl});
  const result = await progressChild(process.execPath, ['--max-old-space-size=512', ...(spec ? ['--import', hook] : []),
    '--test', '--test-concurrency=1', '--test-timeout=120000', '--test-reporter=' + reporter, ...tests],
  {cwd: fileURLToPath(root), env, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024});
  ensureFreeMemory(3 * 2 ** 30);
  return mutationResult(result, spec?.expect);
}
// Each mutation owns its timeout: max(60s, 3 x measured control run). The outer cap is only a runaway backstop, so one slow
// mutation under host load fails alone instead of timing out the whole file (G8L-211). Infinity would inherit the 120s runner cap.
test('backup control passes and all registered safety mutations die by matching assertions', {timeout: 3600000}, async t => {
  const started = Date.now();
  const control = await run(); assert.equal(control.green, true, JSON.stringify(control));
  const mutantTimeout = Math.max(60000, 3 * (Date.now() - started));
  const source = readFileSync(new URL(sourceUrl), 'utf8').replace(/\r\n/g, '\n');
  for (const [id, from, to, expect] of specs) await t.test(id, {timeout: mutantTimeout}, async t => {
    assert.equal(source.split(from).length, 2, id + ' has one exact anchor');
    const result = await run({from, to, expect}); t.diagnostic(JSON.stringify({id, ...result}));
    assert.equal(result.killed, true, JSON.stringify({id, ...result}));
  });
});
