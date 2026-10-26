// In-memory load mutations for audit 71/72. Never rewrite the working tree.
// Runs only the new audit file, so a dropped log registration or egg join fails here
// without editing the existing mutation runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';
import {mutationResult} from './lib/g211-tt/mutation-results.mjs';

const root = new URL('../', import.meta.url);
const sourceUrl = new URL('ops/ro-stack/character-backup.mjs', root).href;
const tests = ['scripts/test-character-backup-audit7172.mjs'];
const specs = [
  ['log-atcommand-unregistered', ' interlog atcommandlog', ' interlog', 'registered rAthena log tables are classified'],
  ['log-feeding-char-undeclared', "feedinglog: ['char_id']", "feedinglog: []", 'registered rAthena log tables are classified'],
  ['log-chat-src-undeclared', "chatlog: ['src_charid']", "chatlog: []", 'registered rAthena log tables are classified'],
  ['egg-join-dropped', 'const eggs = [\'inventory\', \'cart_inventory\'].flatMap(owned).filter(r => r.card0 === enc(256));', 'const eggs = [];', 'an inventory pet egg restores with its pet'],
  ['egg-delete-dropped', 'plan.pet = [...(plan.pet ?? []), { pet_id: pendingEggs, char_id: [enc(0)], account_id: [enc(0)], incubate: [enc(1)] }];', 'void pendingEggs;', 'an inventory pet egg restores with its pet'],
  ['storage-egg-allowed', 'if ((includeAccount ? data.storage ?? [] : []).some(r => r.card0 === enc(256))) fail(\'PET_EGG_ACCOUNT_SCOPE_UNSUPPORTED\');', '', 'a pet egg in the cart is restored and a storage egg stays refused'],
  // The holder scan refuses before DELETE. Dropping it and also reducing the DELETE to pet_id
  // alone is what would overwrite B. Both have to stay; this mutation removes both.
  ['egg-delete-pet-id-only',
    "await assertEggsHeldOnlyHere(db, catalog, data, savedEggIds);\n    const petTable = catalog.tables.find(t => t.name === 'pet');\n    const pendingEggs = savedEggIds.filter(id => !(plan.pet ?? []).some(condition => (condition.pet_id ?? []).includes(id)) &&\n      !(data.pet ?? []).some(r => r.pet_id === id && r.char_id === enc(charId)));\n    if (pendingEggs.length) {\n      if (!petTable || !['pet_id', 'char_id', 'account_id', 'incubate'].every(key => has(petTable, key))) fail('PET_EGG_OWNER_MISMATCH');\n      plan.pet = [...(plan.pet ?? []), { pet_id: pendingEggs, char_id: [enc(0)], account_id: [enc(0)], incubate: [enc(1)] }];",
    "const petTable = catalog.tables.find(t => t.name === 'pet');\n    const pendingEggs = savedEggIds.filter(id => !(plan.pet ?? []).some(condition => (condition.pet_id ?? []).includes(id)) &&\n      !(data.pet ?? []).some(r => r.pet_id === id && r.char_id === enc(charId)));\n    if (pendingEggs.length) {\n      if (!petTable || !['pet_id', 'char_id', 'account_id', 'incubate'].every(key => has(petTable, key))) fail('PET_EGG_OWNER_MISMATCH');\n      plan.pet = [...(plan.pet ?? []), { pet_id: pendingEggs }];",
    'restoring A refuses when the egg now belongs to B'],
  // Independent of the scan. The scan stays; only the DELETE predicate loses char_id, account_id,
  // and incubate. A hatched pet (egg gone, char_id=B, incubate=0) must still not be deleted.
  ['egg-delete-pet-id-only-scan-kept',
    'plan.pet = [...(plan.pet ?? []), { pet_id: pendingEggs, char_id: [enc(0)], account_id: [enc(0)], incubate: [enc(1)] }];',
    'plan.pet = [...(plan.pet ?? []), { pet_id: pendingEggs }];',
    'restoring A refuses when B already hatched the pet'],
  // A pet row that is not this character's incubating egg must still fail SCOPE_PET_OWNER.
  // The holder scan is what refuses a second egg. Removing it must turn the two-egg backup green
  // into a pass, which the test asserts must be a refusal.
  ['holder-scan-dropped', 'await assertEggsHeldOnlyHere(adapter, catalog, data, eggIds);', '', 'backup refuses when two characters each hold an egg'],
  ['pet-owner-scope-relaxed', "if (data.pet.some(r => !unhatched(r) && (r.char_id !== cid || ![enc(0), aid].includes(r.account_id)))) fail('SCOPE_PET_OWNER');", '', 'SCOPE_PET_OWNER refuses'],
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
function run(spec) {
  assert.ok(freemem() >= 4 * 2 ** 30, '4 GiB free before mutation child');
  const env = {...process.env}; delete env.NODE_TEST_CONTEXT; delete env.G211_BACKUP_MUTATION;
  if (spec) env.G211_BACKUP_MUTATION = JSON.stringify({...spec, url: sourceUrl});
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', ...(spec ? ['--import', hook] : []),
    '--test', '--test-concurrency=1', '--test-timeout=20000', '--test-reporter=' + reporter, ...tests],
  {cwd: fileURLToPath(root), env, windowsHide: true, encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024});
  assert.ok(freemem() >= 3 * 2 ** 30, '3 GiB free memory floor');
  return mutationResult(result, spec?.expect);
}
test('audit 71/72 control passes and every registered mutation dies by a matching assertion', {timeout: 180_000}, async t => {
  const control = run(); assert.equal(control.green, true, JSON.stringify(control));
  const source = readFileSync(new URL(sourceUrl), 'utf8').replace(/\r\n/g, '\n');
  for (const [id, from, to, expect] of specs) await t.test(id, () => {
    assert.equal(source.split(from).length, 2, id + ' has one exact anchor');
    const result = run({from, to, expect}); t.diagnostic(JSON.stringify({id, ...result}));
    assert.equal(result.killed, true, JSON.stringify({id, ...result}));
  });
});
