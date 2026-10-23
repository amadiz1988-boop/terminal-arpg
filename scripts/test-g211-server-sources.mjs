import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
