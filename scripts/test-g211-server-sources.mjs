import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { SERVER_SOURCES } from '../ops/ro-stack/command-gate.mjs';
import { baseRefName, gitShow, refExists, today, loadBaseSnapshot } from './lib/g211-tt/base-ref.mjs';
import { checkServerSources } from './lib/g211-tt/server-source-ratchet.mjs';

const pin = JSON.parse(readFileSync(new URL('./g211-tt/pins/initial-server-sources.json', import.meta.url), 'utf8'));
test('SERVER_SOURCES: source/action inventory only shrinks and deadlines only move earlier', async () => {
  const ref = baseRefName();
  assert.ok(refExists(ref), `RATCHET_BASE_MISSING:${ref}`);
  const code = gitShow(ref, 'ops/ro-stack/command-gate.mjs');
  let base = pin;
  if (code !== null) {
    // Like loadBaseSnapshot, execute the actual base module, preserving relative imports.
    const origin = new URL('../ops/ro-stack/command-gate.mjs', import.meta.url);
    const text = code.replace(/from '(\.\.?\/[^']+)'/g, (_all, spec) => `from '${new URL(spec, origin).href}'`);
    base = (await import('data:text/javascript;base64,' + Buffer.from(text).toString('base64'))).SERVER_SOURCES;
  }
  assert.deepEqual(checkServerSources(SERVER_SOURCES, base, today()), []);
  // Exercise the register re-export loader too when this checkout becomes the base.
  assert.ok((await loadBaseSnapshot()).snapshot.commands.length > 0);
});
test('SERVER_SOURCES: source, action, deadline and expiry mutations fail; deletions pass', () => {
  const base = [{ id: 'test.source', actions: ['a'], why: 'fixture', owner: 'J4', source: 'fixture:1', until: '2026-11-01' }];
  for (const row of [{ ...base[0], id: 'extra' }, { ...base[0], actions: ['a', 'b'] },
    { ...base[0], until: '2026-11-02' }, { ...base[0], owner: '' }])
    assert.ok(checkServerSources([row], base, '2026-10-21').length > 0);
  assert.ok(checkServerSources(base, base, '2026-11-02').length > 0);
  assert.deepEqual(checkServerSources([], base, '2026-10-21'), []);
  assert.deepEqual(checkServerSources([{ ...base[0], actions: [], until: '2026-10-30' }], base, '2026-10-21'), []);
});

// Expected diagnostics come from DECISIONS.md:2091 and the approved declaration contract.
const row = { id: 'test.source', actions: ['a'], why: 'fixture', owner: 'J4', source: 'fixture:1', until: '2026-11-01' };
const added = { ...row, id: 'test.added', actions: ['b'] };
const declaration = 'Server-Source-Increase: test.added DECISIONS.md:2091';
const invalid = ['SERVER_SOURCE_DECLARATION_INVALID'];
const scenarios = [
  { name: 'no declaration', current: [added], body: '', expected: ['SERVER_SOURCE_ADDED:test.added'] },
  { name: 'declared source', current: [added], body: declaration, expected: [] },
  { name: 'wrong id', current: [added], body: declaration.replace('test.added', 'other'), expected: ['SERVER_SOURCE_ADDED:test.added', 'SERVER_SOURCE_DECLARATION_UNUSED:other'] },
  { name: 'two lines', current: [added], body: `${declaration}\n${declaration}`, expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'empty value', current: [added], body: 'Server-Source-Increase:', expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'not a decision reference', current: [added], body: declaration.replace('DECISIONS.md:2091', 'REPORT.md:1'), expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'declared without increase', current: [row], body: declaration, expected: ['SERVER_SOURCE_DECLARATION_UNUSED:test.added'] },
  { name: 'declared deadline extension', current: [{ ...row, actions: ['a', 'b'], until: '2026-11-02' }], body: declaration.replace('test.added', row.id), expected: ['SERVER_SOURCE_DEADLINE:test.source'] },
  { name: 'declared expired source', current: [{ ...added, until: '2026-10-20' }], body: declaration, expected: ['SERVER_SOURCE_EXPIRED:test.added'] },
  { name: 'pure deletion', current: [], body: '', expected: [] },
  { name: 'declared action on existing source', current: [{ ...row, actions: ['a', 'b'] }], body: declaration.replace('test.added', row.id), expected: [] },
  { name: 'other source remains blocked', current: [added, { ...row, id: 'other' }], body: declaration, expected: ['SERVER_SOURCE_ADDED:other'] },
  { name: 'other action remains blocked', current: [added, { ...row, actions: ['a', 'c'] }], body: declaration, expected: ['SERVER_SOURCE_ACTION:test.source:c'] },
  { name: 'declared duplicate remains blocked', current: [added, added], body: declaration, expected: ['SERVER_SOURCE_DUPLICATE:test.added'] },
  { name: 'existing source unused', current: [row], body: declaration.replace('test.added', row.id), expected: ['SERVER_SOURCE_DECLARATION_UNUSED:test.source'] },
  { name: 'deletion with declaration is unused', current: [], body: declaration, expected: ['SERVER_SOURCE_DECLARATION_UNUSED:test.added'] },
  { name: 'body prose and CRLF', current: [added], body: `## Summary\r\n${declaration}\r\nSome text`, expected: [] },
  ...['0', '-1', 'x', '2091 trailing'].map(line => ({ name: `invalid decision line ${line}`, current: [added], body: declaration.replace('2091', line), expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] })),
  { name: 'indented declaration rejected', current: [added], body: ` ${declaration}`, expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'valid plus malformed line', current: [added], body: `${declaration}\nServer-Source-Increase:`, expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'ordinary body has no declaration', current: [added], body: '## Summary\nNo increase declared.', expected: ['SERVER_SOURCE_ADDED:test.added'] },
];
for (const scenario of scenarios) {
  test(`SERVER_SOURCES declaration: ${scenario.name}`, () => {
    assert.deepEqual(checkServerSources(scenario.current, [row], '2026-10-21', scenario.body), scenario.expected);
  });
}

