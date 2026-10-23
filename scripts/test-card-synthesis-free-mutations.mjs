// Bounded mutations run the same free-contract tests against the real module with one defect.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const at = process.argv.indexOf('--output');
if (at < 0 || !process.argv[at + 1]) throw Error('--output required');
const out = resolve(process.argv[at + 1]); mkdirSync(out, {recursive: true});
const testUrl = new URL('./test-card-synthesis-free.mjs', import.meta.url);
const moduleUrl = new URL('../ops/ro-stack/dashboard/card-synthesis-contract.mjs', import.meta.url);
const original = readFileSync(moduleUrl, 'utf8');
const tests = readFileSync(testUrl, 'utf8').replaceAll('import.meta.url', JSON.stringify(testUrl.href));
const refinements = new URL('./refine-contract.mjs', moduleUrl).href;
const variants = [
  ['require-fee-field', '!int(p.inputCount, 1)', '!int(p.inputCount, 1) || !int(p.zenyCost)'],
  ['restore-balance-gate', 'if (total !== pool.inputCount * batchCount)', "if (snapshot.zeny < 10000 * batchCount) throw Error('ZENY_INSUFFICIENT');\n  if (total !== pool.inputCount * batchCount)"],
  ['balance-limits-bulk', 'MAX_BATCH_GROUPS);', 'MAX_BATCH_GROUPS, Math.floor(snapshot.zeny / 10000));'],
  ['project-fee', 'inputCount: p.inputCount,', 'inputCount: p.inputCount, zenyCost: 0,'],
  ['accept-balance-change', 'v.zenyAfter !== v.zenyBefore', 'false'],
];
let survived = 0;
function run(name, source, testSource = tests) {
  const code = source.replace("'./refine-contract.mjs'", JSON.stringify(refinements));
  const url = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
  const program = testSource.replace("'../ops/ro-stack/dashboard/card-synthesis-contract.mjs'", JSON.stringify(url));
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--input-type=module', '--eval', program], {encoding: 'utf8', timeout: 30000, maxBuffer: 2 * 1024 * 1024});
  assert.ifError(result.error);
  const text = result.stdout + result.stderr;
  writeFileSync(resolve(out, name + '.txt'), text);
  if (name === 'baseline') assert.equal(result.status, 0, text);
  else {
    // A syntax/import failure is broken instrumentation, not a killed mutation.
    assert.doesNotMatch(text, /SyntaxError|ERR_MODULE_NOT_FOUND/);
    const killed = result.status !== 0;
    if (killed) assert.match(text, /fail [1-9][0-9]*/);
    survived += Number(!killed); console.log(`${killed ? 'KILLED' : 'SURVIVED'} ${name}`);
  }
}
run('baseline', original);
for (const [name, from, to] of variants) {
  assert.equal(original.split(from).length, 2, name + ' anchor must be unique');
  run(name, original.replace(from, to));
}
const uiUrl = new URL('../ops/ro-stack/dashboard/card-synthesis-ui.mjs', import.meta.url);
const ui = readFileSync(uiUrl, 'utf8');
const uiAnchor = 'const reasonText = serviceEntryMessage;';
assert.equal(ui.split(uiAnchor).length, 2);
const mutantUi = resolve(out, 'ui-fee-mutant.mjs');
writeFileSync(mutantUi, ui.replace(uiAnchor, "const synthesisFeeLabel = 'Zeny';\n" + uiAnchor));
run('ui-restores-fee', original, tests.replace("const file = name => new URL(", `const file = name => name === 'card-synthesis-ui.mjs' ? new URL(${JSON.stringify(pathToFileURL(mutantUi).href)}) : new URL(`));
console.log(`WEB_FREE_MUTATIONS total=${variants.length + 1} survived=${survived}`);
assert.equal(survived, 0);
