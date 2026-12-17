// G8L-211 PK-W2 (W-C-15): in-memory (registerHooks) mutants of the Kafra values consumer. Each mutant runs
// scripts/test-g211-pkw2-kafra-values.mjs in a child; a kill is an AssertionError (never a syntax/reference error).
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const file = name => new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url).href;
const CONTRACT = file('kafra-contract.mjs'), UI = file('kafra-ui.mjs');
export const MUTANTS = [
  ['values of another character applied', CONTRACT, [['v.charId !== intent?.charId || ', ''], ['snapshot.charId !== v.charId || ', '']]],
  ['values of another account applied', CONTRACT, [['v.accountId !== intent.accountId ||', ''], ['snapshot.accountId !== v.accountId ||', '']]],
  ['no values, no readback', UI, [['else await this.readback();', 'else {}']]],
  ['same result applied twice / old revision over new', CONTRACT, [['v.revision <= snapshot.revision ||', '']]],
  ['equal revision applied again', CONTRACT, [['v.revision <= snapshot.revision ||', 'v.revision < snapshot.revision ||']]],
  ['older bag generation applied', CONTRACT, [['v.inventoryGeneration < snapshot.inventoryGeneration ||', '']]],
  ['older storage generation applied', CONTRACT, [['v.storageGeneration < snapshot.storageGeneration ||', '']]],
  ['malformed slot applied', CONTRACT, [['validItemIdentity(c.itemIdentity) && c.itemIdentity.itemId === c.itemId', 'true']]],
  ['values never applied', UI, [['if (applied) this.snapshot = applied;', 'if (false) this.snapshot = applied;']]],
  ['bag rows keep the old generation', CONTRACT, [["'inventoryIndex', {inventoryGeneration: v.inventoryGeneration}", "'inventoryIndex', {}"]]],
  ['input snapshot mutated', CONTRACT, [['const kept = rows.filter(r => !touched.has(r[index])).map(r => ({...r, ...extra}));', 'const kept = rows.filter(r => !touched.has(r[index])).map(r => Object.assign(r, extra));']]],
];

function run(target, replacements) {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,context,next){const result=next(url,context);
    if(url!==${JSON.stringify(target)})return result;let source=String(result.source);
    for(const [from,to] of ${JSON.stringify(replacements)})source=source.replace(from,to);return {...result,source};}});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
    '--test', '--test-isolation=none', '--test-reporter=tap', 'scripts/test-g211-pkw2-kafra-values.mjs'], {cwd: root, encoding: 'utf8', timeout: 120_000, windowsHide: true});
  return {status: child.status, error: child.error, output: (child.stdout ?? '') + (child.stderr ?? '')};
}

test('control: the unmutated modules pass', {timeout: 150_000}, () => {
  const result = run(UI, []);
  assert.equal(result.status, 0, result.output.slice(-2000));
});
for (const [name, target, replacements] of MUTANTS) test(`PK-W2 Kafra mutant killed: ${name}`, {timeout: 150_000}, () => {
  const source = readFileSync(fileURLToPath(target), 'utf8');
  for (const [from] of replacements) assert.equal(source.split(from).length, 2, `anchor must be unique: ${from}`);
  const result = run(target, replacements);
  assert.equal(result.error, undefined);
  assert.doesNotMatch(result.output, /SyntaxError|ReferenceError/, 'a broken mutant is not a kill');
  assert.equal(result.status, 1, `SURVIVED: ${name}`);
  assert.match(result.output, /AssertionError|ERR_ASSERTION/);
});
