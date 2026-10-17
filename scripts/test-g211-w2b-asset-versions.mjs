// G8L-211 W2-B r1 (b1/b3): every page that loads world-tree-return.mjs uses the same ?v= string, so one module instance
// serves the page; the job-change page handles CLOSED (b3) and no player text shows an unknown service code (b2).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dash), 'utf8');

test('b1: index.html, app.js and gacha-shell load world-tree-return.mjs with one identical ?v= string', () => {
  const versions = new Set();
  for (const [file, pattern] of [['index.html', /world-tree-return\.mjs\?v=([\w-]+)/g], ['app.js', /world-tree-return\.mjs\?v=([\w-]+)/g],
    ['gacha-shell.mjs', /world-tree-return\.mjs\?v=([\w-]+)/g]]) {
    const found = [...read(file).matchAll(pattern)].map((m) => m[1]);
    assert.ok(found.length >= 1, `${file} loads world-tree-return.mjs with a version`);
    found.forEach((v) => versions.add(v));
  }
  assert.deepEqual([...versions], ['g197-v5']);
});

test('b3: the job-change page renders CLOSED with the closed text, never as a rejection', () => {
  assert.match(read('job-change-ui.mjs'), /state === 'CLOSED'\) \{ notice\.textContent = String\(detail/);
  assert.ok(read('job-change-session.mjs').includes("this.update('CLOSED', COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED)"));
});

test('state-delta-commands.js loads once, right after state-delta.js and before app.js (app.js skips a missing replay)', () => {
  const html = read('index.html');
  const at = (name) => html.indexOf(`src="/${name}?v=`);
  assert.equal(html.split('src="/state-delta-commands.js?v=').length, 2);
  assert.ok(at('state-delta.js') >= 0 && at('state-delta.js') < at('state-delta-commands.js') && at('state-delta-commands.js') < at('app.js'));
  assert.match(html, /<script src="\/state-delta-commands\.js\?v=[\w-]+" defer><\/script>/);
});
