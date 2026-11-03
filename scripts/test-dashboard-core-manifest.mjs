// Drift gate for CORE_SCRIPTS: the browser orders core scripts by <script> tags (index.html) and ES-module imports (service-push.mjs);
// Node orders them by the table. Order truth in one place means these must agree (jsdom takes the same view: the HTML is the truth).
// Also a ratchet: files that still load a core script by hand are listed, the list only shrinks, and new ones are refused.
import assert from 'node:assert/strict';
import test from 'node:test';

import {execFileSync, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {CORE_SCRIPTS, loadDashboardCore} from '../ops/ro-stack/dashboard-core-loader.mjs';
import {candidateFiles, handLoaders} from './lib/dashboard-core-hand-loaders.mjs';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const FILE_TO_NAME = table => new Map(Object.entries(table).map(([name, {file}]) => [file, name]));

export function browserOrder(html, table = CORE_SCRIPTS) {
  const byFile = FILE_TO_NAME(table);
  return [...html.matchAll(/<script\b[^>]*\bsrc="\/([a-z-]+\.js)(?:\?[^"]*)?"/g)].map(m => byFile.get(m[1])).filter(Boolean);
}
export function importOrder(source, table = CORE_SCRIPTS) {
  const byFile = FILE_TO_NAME(table);
  return [...source.matchAll(/^import\s+'\.\/([a-z-]+\.js)';/gm)].map(m => byFile.get(m[1])).filter(Boolean);
}
// every requirement of a listed script must be listed before it; scripts the browser lists must keep the table's relative order
export function orderProblems(order, label, table = CORE_SCRIPTS) {
  const problems = [], names = Object.keys(table);
  order.forEach((name, at) => {
    for (const need of table[name].requires) {
      const where = order.indexOf(need);
      if (where < 0) problems.push(`${label}: ${name} needs ${need}, which is not loaded`);
      else if (where > at) problems.push(`${label}: ${name} is loaded before its requirement ${need}`);
    }
  });
  const tableOrder = order.slice().sort((a, b) => names.indexOf(a) - names.indexOf(b));
  if (tableOrder.join() !== order.join()) problems.push(`${label}: order ${order.join(' > ')} differs from CORE_SCRIPTS order ${tableOrder.join(' > ')}`);
  return problems;
}

test('index.html loads the core scripts in an order CORE_SCRIPTS agrees with', () => {
  const order = browserOrder(read('ops/ro-stack/dashboard/index.html'));
  assert.ok(order.length >= 6, `index.html lists the core scripts (${order.join(', ')})`);
  assert.deepEqual(orderProblems(order, 'index.html'), []);
});

test('service-push.mjs imports its core scripts in an order CORE_SCRIPTS agrees with', () => {
  const order = importOrder(read('ops/ro-stack/dashboard/service-push.mjs'));
  assert.ok(order.includes('state-delta-commands'));
  assert.deepEqual(orderProblems(order, 'service-push.mjs'), []);
});

test('every table row names a shipped file that really provides what the table promises', () => {
  const published = read('ops/ro-stack/dashboard-static-files.mjs');
  for (const [name, row] of Object.entries(CORE_SCRIPTS)) {
    assert.ok(published.includes(`"${row.file}"`) || published.includes(`'${row.file}'`), `${row.file} is in the published static files`);
    for (const need of row.requires) assert.ok(Object.hasOwn(CORE_SCRIPTS, need), `${name} requires an unknown script ${need}`);
    // load alone, with its requirements, in a clean context: the loader throws when a promised global is missing
    assert.doesNotThrow(() => loadDashboardCore({files: [name]}), name);
  }
});

test('classic-script-globals.json: a global defined by a core script is provided by that row', () => {
  const entries = JSON.parse(read('scripts/classic-script-globals.json')).entries;
  const byFile = FILE_TO_NAME(CORE_SCRIPTS);
  for (const entry of entries) {
    const name = byFile.get(entry.definedIn.replace(/^.*\//, ''));
    if (!name) continue;
    assert.ok(CORE_SCRIPTS[name].provides.some(path => path.split('.')[0] === entry.name), `${entry.definedIn} defines ${entry.name}; CORE_SCRIPTS.${name}.provides must say so`);
  }
});

// Mutants run in memory on the pure checkers: each wrong table or wrong HTML must be reported, the real ones must not.
test('mutation: reordering CORE_SCRIPTS, dropping a requirement or swapping browser tags is caught', () => {
  const html = read('ops/ro-stack/dashboard/index.html');
  const real = browserOrder(html);
  assert.deepEqual(orderProblems(real, 'real'), []);
  const names = Object.keys(CORE_SCRIPTS);
  const swapped = (a, b) => { const copy = names.slice(), [i, j] = [copy.indexOf(a), copy.indexOf(b)]; [copy[i], copy[j]] = [copy[j], copy[i]]; return Object.fromEntries(copy.map(n => [n, CORE_SCRIPTS[n]])); };
  assert.notEqual(orderProblems(real, 'table swapped', swapped('skill-family', 'state-delta')).length, 0, 'table lists state-delta before skill-family');
  assert.notEqual(orderProblems(real, 'table swapped', swapped('command-tracking', 'state-delta-commands')).length, 0);
  assert.notEqual(orderProblems(real, 'table swapped', swapped('state-delta-view', 'supply-travel-guard')).length, 0, 'independent scripts also keep the browser order');
  const tagFor = file => new RegExp(`<script[^>]*src="/${file.replace('.', '\\.')}[^>]*></script>\\s*`);
  const [skill, delta] = ['skill-family.js', 'state-delta.js'].map(file => html.match(tagFor(file))[0]);
  assert.notEqual(orderProblems(browserOrder(html.replace(skill, '').replace(delta, `${delta}${skill}`)), 'html swapped').length, 0, 'skill-family after state-delta in index.html');
  assert.notEqual(orderProblems(browserOrder(html.replace(skill, '')), 'html missing').length, 0, 'state-delta without skill-family');
  const noNeed = {...CORE_SCRIPTS, 'state-delta': {...CORE_SCRIPTS['state-delta'], requires: []}};
  assert.notEqual(orderProblems(browserOrder(html.replace(skill, '').replace(delta, `${delta}${skill}`)), 'requirement dropped', noNeed).length, 0, 'table order alone still disagrees with the tags');
  const source = read('ops/ro-stack/dashboard/service-push.mjs');
  const reversed = source.replace("import './skill-family.js';\nimport './state-delta.js';", "import './state-delta.js';\nimport './skill-family.js';");
  assert.notEqual(reversed, source);
  assert.notEqual(orderProblems(importOrder(reversed), 'service-push swapped').length, 0);
});

// Ratchet: files that still load a core script by hand. Anything not in the list is refused; anything in the list must still hold one.
test('ratchet: only files listed in dashboard-core-load-allowlist.json still load a core script by hand', () => {
  const found = handLoaders(candidateFiles(), read);
  const allow = JSON.parse(read('scripts/lsc/dashboard-core-load-allowlist.json')).files;
  assert.deepEqual(allow, [...allow].sort((a, b) => (a < b ? -1 : 1)), 'allowlist stays sorted');
  assert.deepEqual(found.filter(file => !allow.includes(file)), [], 'new hand-written core load: use loadDashboardCore (scripts/lib/load-dashboard-core.mjs)');
  assert.deepEqual(allow.filter(file => !found.includes(file)), [], 'migrated file still on the allowlist: remove it (the list only shrinks)');
  const {maxFiles} = JSON.parse(read('scripts/lsc/dashboard-core-load-baseline.json'));
  assert.ok(Number.isInteger(maxFiles) && allow.length <= maxFiles, `allowlist has ${allow.length} files, baseline allows ${maxFiles} (the baseline only goes down)`);
});

// The generator is the only writer of the allowlist, so it must refuse to grow it (#539 review MAJOR-2): run it on a scratch repo.
test('ratchet: migrate-dashboard-loaders --write refuses a new hand load, accepts a removal and lowers the baseline', () => {
  const dir = mkdtempSync(join(tmpdir(), 'core-ratchet-'));
  const generator = fileURLToPath(new URL('./lsc/migrate-dashboard-loaders.mjs', import.meta.url));
  // edited source text: the generator cannot rewrite it, so it stays a hand load
  const handLoad = "import vm from 'node:vm';\nimport {readFileSync} from 'node:fs';\nvm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8').replace('a', 'b'), {});\n";
  const put = (rel, text) => { mkdirSync(dirname(join(dir, rel)), {recursive: true}); writeFileSync(join(dir, rel), text); };
  const lists = () => [JSON.parse(readFileSync(join(dir, 'scripts/lsc/dashboard-core-load-allowlist.json'), 'utf8')).files,
    JSON.parse(readFileSync(join(dir, 'scripts/lsc/dashboard-core-load-baseline.json'), 'utf8')).maxFiles];
  const run = (...args) => {
    execFileSync('git', ['-C', dir, 'add', '-A']);
    return spawnSync(process.execPath, [generator, ...args, '--root', dir], {encoding: 'utf8', timeout: 60000});
  };
  try {
    execFileSync('git', ['-C', dir, 'init', '-q']);
    put('scripts/test-zz-old.mjs', handLoad);
    put('scripts/lsc/dashboard-core-load-allowlist.json', JSON.stringify({files: ['scripts/test-zz-old.mjs']}));
    put('scripts/lsc/dashboard-core-load-baseline.json', JSON.stringify({maxFiles: 1}));
    put('scripts/test-zz-new.mjs', handLoad);
    const grown = run('--write');
    assert.equal(grown.status, 1, grown.stdout + grown.stderr);
    assert.match(grown.stderr, /RATCHET: new hand-written core load: scripts\/test-zz-new\.mjs/);
    assert.deepEqual(lists(), [['scripts/test-zz-old.mjs'], 1], 'nothing written when the list would grow');
    put('scripts/test-zz-new.mjs', '// gone\n');
    put('scripts/test-zz-old.mjs', '// gone\n');
    const shrunk = run('--write');
    assert.equal(shrunk.status, 0, shrunk.stderr);
    assert.deepEqual(lists(), [[], 0], 'a removal is written and the baseline follows it down');
    assert.equal(run('--check').status, 0);
    // no previous list (deleted or first run): the baseline still caps it
    rmSync(join(dir, 'scripts/lsc/dashboard-core-load-allowlist.json'));
    put('scripts/test-zz-new.mjs', handLoad);
    const fresh = run('--write');
    assert.equal(fresh.status, 1, fresh.stdout + fresh.stderr);
    assert.match(fresh.stderr, /RATCHET: 1 hand-load files exceed the baseline maxFiles 0/);
  } finally { rmSync(dir, {recursive: true, force: true}); }
}, {timeout: 120000});

test('ratchet detector: a hand load of state-delta.js is found, a loadDashboardCore call and a comment are not', () => {
  const sample = {'a.mjs': "vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), ctx);",
    'b.mjs': "loadDashboardCore({files: ['state-delta'], context: ctx});", 'c.mjs': "// vm.runInContext(read('state-delta.js'), c)",
    'd.mjs': "import './x/command-tracking.js';"};
  assert.deepEqual(handLoaders(Object.keys(sample), file => sample[file]), ['a.mjs', 'd.mjs']);
});
