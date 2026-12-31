import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {NATIVE_HOW, nativeRoot as findNativeRoot, skipMissing} from './lib/native-root.mjs';
import {SERVICE_HUB_MAP, SERVICE_KINDS} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';

import {resolveItemAsset} from '../ops/ro-stack/ro-asset-resolver.mjs';

// World Tree merchant chain (offline). Proves the repo-local chain from the Web
// button to the Native item allowlist without touching a runtime:
//   1. NPC identity agrees across Web service config, Native hub.json, the
//      Native hub header and the KRM hub overlay.
//   2. The Native hub package is materialized offline (tools/shared-service-hub/
//      build.py) into a temporary directory.
//   3. The current repo stack.config.psd1 (or supplied effective config)
//      map/NPC/item allowlists must cover
//      g8l_hub, G8L_HubMerchant and every service-item-ids.txt id. An item
//      allowlist equal to [501] fails.
//
//   node scripts/test-world-tree-merchant-chain.mjs --native-root <ghost-island-rathena checkout>
//     [--effective-config <psd1>]  check an operator-supplied effective config copy instead of the repo config
//     [--base-url <url> --cookie <cookie>]  read /api/merchant and require at least one equipment offer
//
// Never reads a production directory: paths containing "production" are refused.
const arg = (name) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
};
const repo = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const nativeRoot = findNativeRoot();
if (!nativeRoot) skipMissing('Native 原始碼', NATIVE_HOW);
const effectiveConfigPath = arg('--effective-config');
const baseUrl = arg('--base-url'), cookie = arg('--cookie');
const refuseProduction = (p) => assert.ok(!/production/i.test(path.resolve(p)), `PRODUCTION_PATH_REFUSED:${p}`);

const results = [];
let currentCheck = 'setup', temp = null;
const check = async (name, fn) => { currentCheck = name; await fn(); results.push(name); console.log('PASS', name); };
const read = (file) => fs.readFileSync(file, 'utf8');
const allowlist = (text, key, integer = false) => {
  const matches = [...text.matchAll(new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*@\\(([^\\r\\n]*)\\)`, 'gm'))];
  assert.equal(matches.length, 1, `allowlist key ${key} must appear exactly once`);
  return integer
    ? [...matches[0][1].matchAll(/\b\d+\b/g)].map((m) => Number(m[0]))
    : [...matches[0][1].matchAll(/'([^']*)'/g)].map((m) => m[1]);
};

try {
  assert.ok(nativeRoot, 'NATIVE_ROOT_REQUIRED: pass --native-root or GHOST_ISLAND_NATIVE_ROOT');
  refuseProduction(nativeRoot);
  if (effectiveConfigPath) refuseProduction(effectiveConfigPath);
  const webService = JSON.parse(read(path.join(repo, 'ops/ro-stack/world-tree-services/services/merchant.json')));
  const hub = JSON.parse(read(path.join(nativeRoot, 'tools/shared-service-hub/hub.json')));
  const header = read(path.join(nativeRoot, 'src/map/persistent_agent_service_hub.hpp'));
  const overlaySource = read(path.join(repo, 'ops/ro-stack/krm-rollover-admission.mjs'));
  const nativeMerchant = hub.services.find((service) => service.kind === 'MERCHANT');
  const headerValue = (name) => header.match(new RegExp(`${name} = "([^"]*)"`))?.[1];

  await check('Web button and service-entry contract expose the merchant kind on g8l_hub', async () => {
    assert.match(read(path.join(repo, 'ops/ro-stack/dashboard/index.html')), /data-world-tree-service="merchant"/);
    assert.ok(SERVICE_KINDS.includes('MERCHANT'));
    assert.equal(SERVICE_HUB_MAP, 'g8l_hub');
  });
  await check('merchant NPC identity agrees across Web config, hub.json, Native header and KRM overlay', async () => {
    assert.equal(webService.open, 'ENABLED');
    assert.equal(hub.internalName, SERVICE_HUB_MAP);
    assert.equal(headerValue('map_name'), SERVICE_HUB_MAP);
    assert.equal(nativeMerchant?.npc, webService.npcId);
    assert.equal(headerValue('merchant_npc'), webService.npcId);
    assert.equal(nativeMerchant.displayName, webService.displayName);
    assert.equal(headerValue('merchant_display_name'), webService.displayName);
    assert.deepEqual([nativeMerchant.x, nativeMerchant.y, nativeMerchant.approachX, nativeMerchant.approachY],
      [webService.position.x, webService.position.y, webService.position.approachX, webService.position.approachY]);
    assert.equal(String(nativeMerchant.sprite), webService.sprite);
    const overlayNpcs = overlaySource.match(/const hubServiceNpcs=\[([^\]]*)\]/)?.[1];
    assert.ok(overlayNpcs?.includes(`'${webService.npcId}'`), 'KRM hubServiceNpcs must name the merchant');
    assert.match(overlaySource, /const hubName='g8l_hub'/);
  });

  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-merchant-chain-'));
  const packageRoot = path.join(temp, 'package');
  await check('Native hub package materializes offline with a merchant script and item id list', async () => {
    execFileSync('python', [path.join(nativeRoot, 'tools/shared-service-hub/build.py'), '--output', packageRoot],
      {cwd: temp, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    const shop = read(path.join(packageRoot, 'npc/custom/g8l_service_hub_merchant.txt'));
    assert.ok(shop.includes(`${SERVICE_HUB_MAP},${nativeMerchant.x},${nativeMerchant.y},4\tshop\t` +
      `${nativeMerchant.displayName}::${nativeMerchant.npc}\t`), 'merchant shop declaration');
    const catalog = JSON.parse(read(path.join(packageRoot, 'merchant-catalog.json')));
    const ids = read(path.join(packageRoot, 'service-item-ids.txt')).trim().split(',').map(Number);
    assert.deepEqual(ids, catalog.items.map((item) => item.itemId));
    const declared = [...shop.matchAll(/\tshop\t[^\t]*\t[^,]*,(\d+):\d+/g)].map((m) => Number(m[1]));
    const added = [...shop.matchAll(/npcshopadditem\("[^"]*",([\d,]+)\)/g)]
      .flatMap((m) => m[1].split(',').map(Number).filter((_, i) => i % 2 === 0));
    const stocked = new Set([...declared, ...added]);
    assert.ok(ids.every((id) => stocked.has(id)), 'every catalog id is stocked by the merchant script');
    const equipment = catalog.items.filter((item) => /weapon|armor|ammo/.test(item.classificationRule));
    assert.ok(equipment.length > 0, 'catalog offers equipment');
  });

  const ids = read(path.join(packageRoot, 'service-item-ids.txt')).trim().split(',').map(Number);
  await check('all Native merchant equipment resolves to the correct Web category and slot', async () => {
    const catalog = JSON.parse(read(path.join(packageRoot, 'merchant-catalog.json')));
    const types = {native_type_weapon: 'Weapon', native_type_armor: 'Armor', native_type_ammo: 'Ammo'};
    const equipment = catalog.items.filter(item => Object.hasOwn(types, item.classificationRule));
    assert.ok(equipment.length > 0, 'Native catalog contains equipment');
    for (const item of equipment) {
      const resolved = resolveItemAsset(item.itemId);
      const expectedType = types[item.classificationRule];
      const label = 'merchant item ' + item.itemId;
      assert.equal(resolved.type, expectedType, label);
      assert.equal(resolved.category, 'equipment', label);
      assert.ok(Number.isInteger(resolved.equipMask) && resolved.equipMask > 0, label + ' missing equip mask');
      assert.ok(resolved.equipLocations?.length, label + ' missing equip locations');
      if (expectedType === 'Ammo') assert.deepEqual(resolved.equipLocations, ['Ammo'], label);
    }
  });

  let effective, source;
  if (effectiveConfigPath) {
    effective = read(effectiveConfigPath); source = 'OPERATOR_EFFECTIVE_CONFIG';
  } else {
    // Main already contains the Hub allowlists; do not replay the retired
    // first-admission overlay against an already-admitted config.
    effective = read(path.join(repo, 'ops/ro-stack/stack.config.psd1')); source = 'REPO_CONFIG';
  }
  await check(`effective allowlists cover g8l_hub, G8L_HubMerchant and every service item (${source})`, async () => {
    const maps = allowlist(effective, 'PersistentAgentServiceMapAllowlist');
    const npcs = allowlist(effective, 'PersistentAgentServiceNpcAllowlist');
    const items = allowlist(effective, 'PersistentAgentServiceItemAllowlist', true);
    assert.notDeepEqual(items, [501], 'EFFECTIVE_ITEM_ALLOWLIST_IS_BASE_[501]: hub overlay not applied');
    assert.ok(maps.includes(SERVICE_HUB_MAP), 'MAP_ALLOWLIST_MISSING_g8l_hub');
    assert.ok(npcs.includes(webService.npcId), `NPC_ALLOWLIST_MISSING_${webService.npcId}`);
    const itemSet = new Set(items), missing = ids.filter((id) => !itemSet.has(id));
    assert.deepEqual(missing, [], `ITEM_ALLOWLIST_MISSING ${missing.length}/${ids.length}`);
  });
  await check('repo base config admits the Hub merchant, Auction and every service item', async () => {
    const base = read(path.join(repo, 'ops/ro-stack/stack.config.psd1'));
    const baseItems = new Set(allowlist(base, 'PersistentAgentServiceItemAllowlist', true));
    assert.ok(ids.every(id => baseItems.has(id)), 'BASE_SERVICE_ITEMS_MISSING');
    assert.ok(allowlist(base, 'PersistentAgentServiceMapAllowlist').includes(SERVICE_HUB_MAP));
    const baseNpcs = allowlist(base, 'PersistentAgentServiceNpcAllowlist');
    assert.ok(baseNpcs.includes('G8L_HubMerchant'));
    assert.equal(baseNpcs.filter(name => name === 'G8L_HubAuction').length, 1);
  });

  if (baseUrl) {
    await check('/api/merchant offers at least one equipment item', async () => {
      const catalog = JSON.parse(read(path.join(packageRoot, 'merchant-catalog.json')));
      const equipmentIds = new Set(catalog.items
        .filter((item) => /weapon|armor|ammo/.test(item.classificationRule)).map((item) => item.itemId));
      const response = await fetch(new URL('/api/merchant', baseUrl), {headers: cookie ? {cookie} : {}});
      assert.equal(response.status, 200, `/api/merchant HTTP ${response.status}`);
      const body = await response.json();
      assert.equal(body.available, true, `merchant unavailable: ${body.reason}`);
      const merchant = body.shops?.find((shop) => shop.npcName === webService.npcId);
      assert.ok(merchant, `${webService.npcId} missing from live catalog`);
      assert.ok(merchant.buy.some((row) => equipmentIds.has(row.itemId)), 'LIVE_CATALOG_HAS_NO_EQUIPMENT');
    });
  }
  console.log(JSON.stringify({result: 'PASS', checks: results.length, serviceItems: ids.length,
    allowlistSource: source, live: baseUrl ? 'CHECKED' : 'NOT_RUN', productionTouched: false}));
} catch (error) {
  console.log(JSON.stringify({result: 'FAIL', currentCheck, checks: results.length, error: error.message}));
  process.exitCode = 1;
} finally {
  if (temp) fs.rmSync(temp, {recursive: true, force: true});
}
