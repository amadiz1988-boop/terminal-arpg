// G8L-211 T0: the player-page source list (scripts/lib/player-page-source.mjs) is index.html's own load order,
// misses no marked file, and is read whole and in that order. Expected order comes from index.html, not the list.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { PLAYER_PAGE_DIR, PLAYER_PAGE_FILES, PLAYER_PAGE_MARKER, playerPageSource, readPlayerPage } from './lib/player-page-source.mjs';

const read = name => readFileSync(new URL(name, PLAYER_PAGE_DIR), 'utf8');
// classic (non-module) <script src> of index.html, in document order, as dashboard file names
const classicScripts = html => [...html.matchAll(/<script\b([^>]*)>/g)].map(m => m[1])
  .filter(attrs => !/\btype\s*=\s*["']?(module|importmap)/.test(attrs))
  .map(attrs => attrs.match(/\bsrc\s*=\s*["']\/?([^"'?#]+)/)?.[1]).filter(Boolean);

// what is wrong with `list` against an index.html whose classic scripts are `scripts` (files: name -> text)
function listViolations(list, scripts, text) {
  const out = [];
  if (list.at(-1) !== 'app.js') out.push('app.js is not last');
  for (const name of list) if (!scripts.includes(name)) out.push(`${name} is not loaded by index.html`);
  const inHtml = scripts.filter(name => list.includes(name));
  if (inHtml.join() !== list.filter(name => scripts.includes(name)).join()) out.push(`order ${list.join()} != index.html ${inHtml.join()}`);
  for (const name of scripts)
    if (!list.includes(name) && text(name).split('\n', 3).join('\n').includes(PLAYER_PAGE_MARKER)) out.push(`${name} is marked but not listed`);
  for (const name of list)
    if (name !== 'app.js' && !text(name).split('\n', 3).join('\n').includes(PLAYER_PAGE_MARKER)) out.push(`${name} is listed but not marked`);
  return out;
}

test('the list is index.html classic-script order, ends with app.js and misses no marked file', () => {
  const scripts = classicScripts(read('index.html'));
  assert.ok(scripts.length > 10 && scripts.includes('app.js'), 'index.html classic scripts were found');
  assert.deepEqual(listViolations(PLAYER_PAGE_FILES, scripts, read), []);
  assert.ok(Object.isFrozen(PLAYER_PAGE_FILES));
});

test('the check sees a wrong order, a missing marked file and an unloaded listed file', () => {
  const marked = `// part of the player page, ${PLAYER_PAGE_MARKER}\n`;
  const files = { 'a.js': '', 'player-x.js': marked, 'player-y.js': marked, 'app.js': '' };
  const text = name => files[name];
  assert.deepEqual(listViolations(['player-x.js', 'player-y.js', 'app.js'], ['a.js', 'player-x.js', 'player-y.js', 'app.js'], text), []);
  assert.match(listViolations(['player-y.js', 'player-x.js', 'app.js'], ['a.js', 'player-x.js', 'player-y.js', 'app.js'], text).join(), /order/);
  assert.match(listViolations(['player-x.js', 'app.js'], ['a.js', 'player-x.js', 'player-y.js', 'app.js'], text).join(), /player-y\.js is marked but not listed/);
  assert.match(listViolations(['player-x.js', 'player-y.js', 'app.js'], ['a.js', 'player-x.js', 'app.js'], text).join(), /player-y\.js is not loaded/);
  assert.match(listViolations(['a.js', 'app.js'], ['a.js', 'app.js'], text).join(), /a\.js is listed but not marked/);
  assert.match(listViolations(['app.js', 'player-x.js'], ['player-x.js', 'app.js'], text).join(), /app\.js is not last/);
  // only classic scripts count (module and import map scripts are not part of the shared classic scope); ?v= is dropped
  assert.deepEqual(classicScripts('<script type="importmap">{}</script><script type="module" src="/m.mjs"></script>' +
    '<script src="/a.js?v=1" defer></script><script\n  src="/app.js"\n  defer\n></script>'), ['a.js', 'app.js']);
});

test('the page source is every listed file, whole and in list order; app.js alone comes back byte for byte', () => {
  assert.equal(playerPageSource(), PLAYER_PAGE_FILES.map(read).join('\n'));
  if (PLAYER_PAGE_FILES.length === 1) assert.equal(playerPageSource(), read('app.js'));
  const dir = mkdtempSync(join(tmpdir(), 'player-page-'));
  try {
    writeFileSync(join(dir, 'one.js'), 'const one = 1;\n');
    writeFileSync(join(dir, 'two.js'), 'const two = 2;\n');
    writeFileSync(join(dir, 'app.js'), 'enter();\n');
    const url = pathToFileURL(dir + '/');
    assert.equal(readPlayerPage(['one.js', 'two.js', 'app.js'], url), 'const one = 1;\n\nconst two = 2;\n\nenter();\n');
    writeFileSync(join(dir, 'mutant.js'), 'mutant();\n');
    assert.equal(readPlayerPage(['one.js', 'app.js'], url, { 'app.js': join(dir, 'mutant.js') }), 'const one = 1;\n\nmutant();\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
