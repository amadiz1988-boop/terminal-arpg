import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configControlVisible } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { loadCanonicalConfig, saveCanonicalConfig } from '../ops/ro-stack/dashboard/config-storage.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
import test from 'node:test';
import {
  CONFIG_FORM_SCHEMA, defaultCanonicalConfig, migrateLegacyConfig, canonicalToOpenKorePreview,
} from '../ops/ro-stack/dashboard/config-schema.mjs';

test('world-tree Kafra source reference agrees with free Native storage', async () => {
  const service = JSON.parse(await readFile(new URL('../ops/ro-stack/world-tree-services/services/kafra.json', import.meta.url), 'utf8'));
  assert.deepEqual(service.fee, { status: 'EXTERNAL', ref: 'npc:F_KafStor fee 0 Zeny' });
});

test('free storage retains only a hidden, disabled minimum-Zeny compatibility descriptor', () => {
  const path = 'supply.services.storage.minZeny';
  const descriptor = CONFIG_FORM_SCHEMA.supply.fields.find(field => field.path === path);
  assert.ok(descriptor, 'W1 rollback still needs the stored descriptor until W2 cleanup');
  assert.equal(descriptor.default, 0);
  assert.equal(descriptor.readOnly, true);
  assert.equal(descriptor.matureKey, undefined, 'compatibility data must not become a gameplay setting');
  assert.equal(configControlVisible(path), false);
  assert.equal(defaultCanonicalConfig(0).supply.services.storage.minZeny, 0);
});

test('old storage fee is not migrated or projected as a gameplay setting', () => {
  const { config, migration } = migrateLegacyConfig({ configText: 'minStorageZeny 999999\nstorageAuto 1\n' });
  assert.equal(config.supply.services.storage.minZeny, 0);
  assert.equal(config.supply.services.storage.enabled, true);
  assert.equal(Object.hasOwn(migration.retained.scalars, 'minStorageZeny'), false);
  assert.equal(migration.unmapped.some(value => value.includes('minStorageZeny')), false);
  assert.doesNotMatch(canonicalToOpenKorePreview(config).configText, /minStorageZeny/);
});

test('saving another setting retains an old minimum-Zeny value without changing Native policy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'storage-free-compat-'));
  try {
    const identity = { instancesRoot: root, accountId: 2001, characterId: 6001 };
    const config = defaultCanonicalConfig(0);
    const policy = nativeSupplyPolicy(config);
    config.supply.services.storage.minZeny = 999999;
    assert.deepEqual(nativeSupplyPolicy(config), policy);
    assert.doesNotMatch(canonicalToOpenKorePreview(config).configText, /minStorageZeny/);
    await saveCanonicalConfig({ ...identity, config, expectedRevision: 0 });
    const loaded = await loadCanonicalConfig(identity);
    assert.equal(loaded.config.supply.services.storage.minZeny, 999999);
    loaded.config.supply.weightTriggerPercent = 70;
    const saved = await saveCanonicalConfig({ ...identity, config: loaded.config, expectedRevision: 1 });
    assert.equal(saved.config.supply.services.storage.minZeny, 999999);
    assert.equal((await loadCanonicalConfig(identity)).config.supply.services.storage.minZeny, 999999);
    assert.equal(saved.config.revision, 2);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('existing supply-cycle writer clears the old fee instead of preserving 40', async () => {
  const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + await readFile(new URL('../ops/ro-stack/player-settings.mjs', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function saveSupplyCycle('), source.indexOf('  const buyBlock', source.indexOf('async function saveSupplyCycle(')));
  const entries = body.slice(body.indexOf('for (const [name, value] of [') + 'for (const [name, value] of ['.length, body.indexOf('  ])'));
  // Execute the actual writer entry list; do not start Dashboard or read a real config.
  const values = Function('settings', 'supplyHub', `return [${entries}];`)({ returnWeight: 80, store: true, sell: false }, { storageNpc: 'test', shopNpc: 'test' });
  const oldConfig = new Map([['minStorageZeny', 40]]);
  for (const [key, value] of values) oldConfig.set(key, value);
  assert.equal(oldConfig.get('minStorageZeny'), 0);
});
