import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  CONFIG_FORM_SCHEMA, defaultCanonicalConfig, migrateLegacyConfig, canonicalToOpenKorePreview,
} from '../ops/ro-stack/dashboard/config-schema.mjs';

test('world-tree Kafra source reference agrees with free Native storage', async () => {
  const service = JSON.parse(await readFile(new URL('../ops/ro-stack/world-tree-services/services/kafra.json', import.meta.url), 'utf8'));
  assert.deepEqual(service.fee, { status: 'EXTERNAL', ref: 'npc:F_KafStor fee 0 Zeny' });
});

test('free storage has no editable minimum-Zeny gate', () => {
  assert.equal(CONFIG_FORM_SCHEMA.supply.fields.some(field => /minZeny|minStorageZeny/.test(`${field.path} ${field.matureKey}`)), false);
  assert.equal(Object.hasOwn(defaultCanonicalConfig(0).supply.services.storage, 'minZeny'), false);
});

test('old storage fee is not migrated or projected as a gameplay setting', () => {
  const { config, migration } = migrateLegacyConfig({ configText: 'minStorageZeny 999999\nstorageAuto 1\n' });
  assert.equal(Object.hasOwn(config.supply.services.storage, 'minZeny'), false);
  assert.equal(config.supply.services.storage.enabled, true);
  assert.equal(Object.hasOwn(migration.retained.scalars, 'minStorageZeny'), false);
  assert.equal(migration.unmapped.some(value => value.includes('minStorageZeny')), false);
  assert.doesNotMatch(canonicalToOpenKorePreview(config).configText, /minStorageZeny/);
});

test('existing supply-cycle writer clears the old fee instead of preserving 40', async () => {
  const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function saveSupplyCycle('), source.indexOf('  const buyBlock', source.indexOf('async function saveSupplyCycle(')));
  const entries = body.slice(body.indexOf('for (const [name, value] of [') + 'for (const [name, value] of ['.length, body.indexOf('  ])'));
  // Execute the actual writer entry list; do not start Dashboard or read a real config.
  const values = Function('settings', 'supplyHub', `return [${entries}];`)({ returnWeight: 80, store: true, sell: false }, { storageNpc: 'test', shopNpc: 'test' });
  const oldConfig = new Map([['minStorageZeny', 40]]);
  for (const [key, value] of values) oldConfig.set(key, value);
  assert.equal(oldConfig.get('minStorageZeny'), 0);
});
