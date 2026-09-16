/**
 * Concrete acceptance for the original collection-art pipeline.
 *
 * Proves, for real indexed items spanning consumable / weapon / equipment /
 * ETC / card, that:
 *   1. item_id -> identifiedResourceName resolves through the shared resolver
 *   2. the inventory icon and the collection art are distinct original files
 *   3. RoItemDetail chooses collection-art for the description view
 *   4. cards keep their cardbmp illustration behavior
 *
 * Usage: node scripts/test-ro-item-collection-art-resolution.mjs
 */

import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { resolveItemAsset, resolveEquipmentAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const dashboard = join(root, 'ops', 'ro-stack', 'dashboard');
const publicRo = join(root, 'public', 'ro');
const read = (path) => readFileSync(path, 'utf8');
const webFile = (webPath) => join(publicRo, String(webPath).replace(/^\/ro\//, ''));
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  document: { addEventListener() {}, querySelectorAll() { return []; }, createElement: () => ({}) },
  matchMedia: () => ({ matches: false }),
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(read(join(dashboard, 'ro-ui-kit.js')), sandbox);
const buildModel = sandbox.window.RoOriginalUiKit.RoItemDetail.buildModel;

const cases = [
  { itemId: 501, label: 'consumable', resolver: resolveItemAsset },
  { itemId: 1102, label: 'weapon', resolver: resolveEquipmentAsset },
  { itemId: 2301, label: 'equipment', resolver: resolveEquipmentAsset },
  { itemId: 706, label: 'etc', resolver: resolveItemAsset },
  { itemId: 4001, label: 'card', resolver: resolveItemAsset },
];

const failures = [];
const report = [];
for (const entry of cases) {
  const resolved = entry.resolver(entry.itemId);
  if (!resolved || resolved.diagnosticCode === 'MISSING_RO_ASSET') {
    failures.push(`${entry.itemId}: unresolved`);
    report.push({ ...entry, resolved: false });
    continue;
  }
  const icon = resolved.icon ?? null;
  const collectionArt = resolved.collectionArt ?? null;
  const model = buildModel({}, resolved);
  const iconFile = icon?.webPath ? webFile(icon.webPath) : null;
  const collectionFile = collectionArt?.webPath ? webFile(collectionArt.webPath) : null;
  const row = {
    itemId: entry.itemId,
    label: entry.label,
    aegisName: resolved.aegisName,
    name: resolved.name,
    iconSourcePath: icon?.sourcePath ?? null,
    iconWebPath: icon?.webPath ?? null,
    collectionSourcePath: collectionArt?.sourcePath ?? null,
    collectionWebPath: collectionArt?.webPath ?? null,
    filesDiffer:
      Boolean(icon && collectionArt) &&
      icon.webPath !== collectionArt.webPath &&
      icon.sourcePath !== collectionArt.sourcePath &&
      (existsSync(iconFile) ? sha256(iconFile) : null) !==
        (existsSync(collectionFile) ? sha256(collectionFile) : null),
    detailRole: model.artRole,
    detailSource: model.dedicatedArt?.source ?? null,
  };
  report.push(row);

  if (!icon?.webPath || !existsSync(iconFile)) failures.push(`${entry.itemId}: icon asset missing`);

  if (entry.label === 'card') {
    if (icon?.assetRole !== 'card-art') failures.push(`${entry.itemId}: card art role is not card-art`);
    if (model.artRole !== 'card-art') failures.push(`${entry.itemId}: card detail did not use card-art`);
  } else {
    if (!collectionArt?.webPath || !existsSync(collectionFile))
      failures.push(`${entry.itemId}: collection art missing`);
    if (!row.filesDiffer) failures.push(`${entry.itemId}: icon and collection art are not distinct files`);
    if (model.artRole !== 'collection-art') failures.push(`${entry.itemId}: detail did not use collection-art`);
    if (!collectionArt || model.dedicatedArt?.source !== collectionArt.webPath)
      failures.push(`${entry.itemId}: detail source is not the collection art`);
  }
}

// Bounded fallback: an item whose client collection art truly does not exist
// must fall back to the inventory icon instead of inventing art.
const fallback = resolveItemAsset(909);
const fallbackModel = buildModel({}, fallback);
const fallbackRow = {
  itemId: 909,
  aegisName: fallback?.aegisName,
  collectionArt: fallback?.collectionArt ?? null,
  detailRole: fallbackModel.artRole,
  detailSource: fallbackModel.dedicatedArt?.source ?? null,
  fallbackIcon: fallbackModel.fallbackIcon?.source ?? null,
};
if (fallback?.collectionArt) failures.push('909: unexpected collection art for fallback case');
if (fallbackModel.artRole !== null || !fallbackModel.fallbackIcon)
  failures.push('909: missing collection art did not fall back to the bounded icon');

console.log(JSON.stringify({ result: 'RO_ITEM_COLLECTION_ART_ACCEPTANCE', report, fallback: fallbackRow }, null, 2));
if (failures.length) {
  console.log(`RO_ITEM_COLLECTION_ART_FAIL ${failures.length}`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
} else {
  console.log('RO_ITEM_COLLECTION_ART_PASS');
  process.exitCode = 0;
}
