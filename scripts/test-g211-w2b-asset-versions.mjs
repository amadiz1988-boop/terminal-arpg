// G8L-211 W2-B r1 (b1/b3): every page that loads world-tree-return.mjs uses the same ?v= string, so one module instance
// serves the page; the job-change page handles CLOSED (b3) and no player text shows an unknown service code (b2).
import assert from 'node:assert/strict';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import test from 'node:test';
import { dashboardModuleUrl, dashboardModuleScriptUrl } from './lib/dashboard-asset-version-test.mjs';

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
  assert.deepEqual([...new Set([...versions].map(v => dashboardModuleUrl(`/world-tree-return.mjs?v=${v}`)))],
    [dashboardModuleScriptUrl(read('index.html'), 'world-tree-return.mjs')]);
});

test('b3: the job-change page renders CLOSED with the closed text, never as a rejection', () => {
  assert.match(read('job-change-ui.mjs'), /state === 'CLOSED'\) \{ notice\.textContent = String\(detail/);
  const session = read('job-change-session.mjs');
  assert.ok(session.includes("notify('CLOSED', COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED)"));
  assert.match(session, /const notify = \(\.\.\.args\) => \{ if \(current\(\)\) this\.update\(\.\.\.args\); \};/);
});

test('state-delta-view.js, command-tracking.js and state-delta-commands.js each load once, in classic helper order before app.js', () => {
  const html = read('index.html');
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)];
  const helpers = ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js', 'app.js'];
  const positions = helpers.map((name) => {
    const found = scripts.filter((match) => match[1].split('?')[0] === `/${name}`);
    assert.equal(found.length, 1, `${name} loads exactly once (including unversioned copies)`);
    assert.match(found[0][1], new RegExp(`^/${name.replaceAll('.', '\\.')}\\?v=[\\w-]+$`));
    assert.match(found[0][0], /\sdefer\b/);
    assert.doesNotMatch(found[0][0], /\b(?:async|type\s*=)/, `${name} must keep classic deferred execution order`);
    return found[0].index;
  });
  assert.ok(positions.every((position, index) => index === 0 || positions[index - 1] < position),
    'state-delta.js → state-delta-view.js → command-tracking.js → state-delta-commands.js → app.js');
  assert.match(html, /<script src="\/state-delta-commands\.js\?v=[\w-]+" defer><\/script>/);
});
