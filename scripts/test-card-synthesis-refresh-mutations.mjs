// Run real controller/surface regressions with one refresh defect at a time; never edit production files.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const at = process.argv.indexOf('--output');
if (at < 0 || !process.argv[at + 1]) throw Error('--output required (use the session scratchpad)');
const out = resolve(process.argv[at + 1]); mkdirSync(out, {recursive: true});
const root = new URL('../', import.meta.url), dir = 'ops/ro-stack/dashboard/';
const session = dir + 'card-synthesis-session.mjs', ui = dir + 'card-synthesis-ui.mjs', app = dir + 'app.js';
const testUrl = new URL('scripts/test-card-synthesis-web.mjs', root);
const variants = [
  ['partial-lock', session, "if (c.reasonCode === 'CARD_SYNTHESIS_INPUT_DELETE_FAILED') this.lockInventory(p, p.inventoryGeneration, c.resultingRevision);", ''],
  ['projection', session, 'const holdings = synthesisHoldings(state.inventory, s.pools);', 'return false; const holdings = synthesisHoldings(state.inventory, s.pools);'],
  ['old-generation', session, 'gen <= s.inventoryGeneration', 'false'],
  ['stale-http', session, 's.inventoryGeneration < this.snapshot.inventoryGeneration', 'false'],
  ['manual-check', session, 'if (this.pending || this.busy || this.checking) return;', 'return;'],
  ['actor-lock', session, 'a?.charId === b?.charId && a?.accountId === b?.accountId', 'true'],
  ['surface-lock', ui, 'controller.inventoryBlocked || ', ''],
  ['surface-event', ui, "window.addEventListener?.('inventory-state', inventoryChanged);", ''],
  ['surface-selection', ui, "} else if (state === 'REJECTED') { chosen = new Map();", "} else if (state === 'REJECTED') {"],
  ['surface-dispose', ui, "window.removeEventListener?.('inventory-state', inventoryChanged);", ''],
  ['app-event', app, "window.dispatchEvent(new CustomEvent('inventory-state', {detail: state}));", 'void 0;'],
];
const original = new Map([session, ui, app].map(p => [p, readFileSync(new URL(p, root), 'utf8')]));
function imports(source, origin, replacements) {
  return source.replace(/(from\s*|import\s*)(['"])(\.[^'"]+)\2/g, (_, prefix, quote, rel) => {
    const url = new URL(rel, origin).href;
    return prefix + quote + (replacements.get(url) ?? url) + quote;
  });
}
let survived = 0;
function run(name, target, source) {
  const mutant = pathToFileURL(resolve(out, name + '-module.mjs'));
  const replacements = target ? new Map([[new URL(target, root).href, mutant.href]]) : new Map();
  if (target) writeFileSync(mutant, imports(source, new URL(target, root), replacements));
  // The UI imports no controller; the test imports the real controller or its single mutated source.
  let tests = imports(readFileSync(testUrl, 'utf8'), testUrl, replacements).replaceAll('import.meta.url', JSON.stringify(testUrl.href));
  // The test reads app.js as part of the page's ordered file list, so the mutated file goes in through that reader's override.
  if (target === app) {
    assert.equal(tests.split('playerPageSource()').length, 2, 'the page source seam moved');
    tests = tests.replace('playerPageSource()', () => `playerPageSource({'app.js': new URL(${JSON.stringify(mutant.href)})})`);
  }
  const path = resolve(out, name + '-test.mjs'); writeFileSync(path, tests);
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-concurrency=1', '--test-timeout=30000', path], {encoding: 'utf8', timeout: 40000, maxBuffer: 2 * 1024 * 1024});
  assert.ifError(result.error);
  const text = result.stdout + result.stderr; writeFileSync(resolve(out, name + '.txt'), text);
  assert.doesNotMatch(text, /SyntaxError|ERR_MODULE_NOT_FOUND|ReferenceError/, 'broken instrumentation');
  if (name === 'baseline') assert.equal(result.status, 0, text);
  else {
    if (result.status !== 0) assert.match(text, /AssertionError/);
    else survived++;
    console.log(`${result.status !== 0 ? 'KILLED' : 'SURVIVED'} ${name}`);
  }
}
run('baseline');
for (const [name, target, from, to] of variants) {
  const source = original.get(target); assert.equal(source.split(from).length, 2, name + ' anchor must be unique');
  run(name, target, source.replace(from, to));
}
console.log(`SYNTHESIS_REFRESH_MUTATIONS total=${variants.length} survived=${survived}`);
assert.equal(survived, 0);
