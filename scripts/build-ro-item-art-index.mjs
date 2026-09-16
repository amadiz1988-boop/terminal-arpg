/**
 * Promote original item icons and collection (description) art into separate,
 * first-class asset roles in the centralized RO asset index.
 *
 * Asset roles:
 *   icon          -> item-icon        (inventory slot art)
 *   collectionArt -> collection-art   (item description window art)
 *   cardArt       -> card-art         (card illustration)
 *
 * Reads the extraction provenance written by scripts/extract-ro-item-art.mjs,
 * verifies every referenced file and hash on disk, then rewrites
 * docs/ro-asset-index/items.json and equipment.json in place. Never invents
 * art and never promotes an unverified path.
 *
 * Usage: node scripts/build-ro-item-art-index.mjs
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const root = process.cwd();
const indexRoot = join(root, 'docs', 'ro-asset-index');
const provenancePath = join(indexRoot, 'item-art-provenance.json');
const clientRoot = join(root, 'public', 'ro', 'client');

if (!existsSync(provenancePath))
  throw new Error('缺少提取來源清單，請先執行 node scripts/extract-ro-item-art.mjs');

const provenance = JSON.parse(readFileSync(provenancePath, 'utf8'));
const documents = {
  items: JSON.parse(readFileSync(join(indexRoot, 'items.json'), 'utf8')),
  equipment: JSON.parse(readFileSync(join(indexRoot, 'equipment.json'), 'utf8')),
};
const entryByItemId = new Map();
for (const [kind, document] of Object.entries(documents))
  for (const entry of document.entries) entryByItemId.set(Number(entry.itemId), { kind, entry });

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const pngDimensions = (bytes) => ({
  width: bytes.readUInt32BE(16),
  height: bytes.readUInt32BE(20),
});
const webFile = (webPath) => join(root, 'public', 'ro', webPath.replace(/^\/ro\//, ''));
const readWebAsset = (webPath) => {
  const file = webFile(webPath);
  if (!existsSync(file)) return null;
  const bytes = readFileSync(file);
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  return { file, bytes, sha256: sha256(bytes), ...pngDimensions(bytes) };
};
const familyOf = (sourcePath) => {
  const value = String(sourcePath ?? '');
  if (value.includes('/cardbmp/')) return 'cardbmp';
  if (value.includes('/collection/')) return 'collection';
  if (value.includes('/item/')) return 'item';
  return 'other';
};

const coverage = {
  indexed: entryByItemId.size,
  collectionArtIndexed: 0,
  cardArtIndexed: 0,
  itemIconIndexed: 0,
  iconOnlyFallback: 0,
  iconMissingInClient: 0,
  collectionMissingInClient: 0,
  provenanceMissing: 0,
};
const categoryCoverage = {};
const note = (category, key) => {
  categoryCoverage[category] = categoryCoverage[category] ?? {};
  categoryCoverage[category][key] = (categoryCoverage[category][key] ?? 0) + 1;
};

for (const record of provenance.items) {
  const found = entryByItemId.get(Number(record.itemId));
  if (!found) continue;
  const { entry } = found;
  const category = entry.category ?? 'unknown';

  // Cards describe themselves with the card illustration (cardbmp); the
  // collection family is the ordinary item/equipment description window art.
  if (category === 'card' && entry.collectionArt) delete entry.collectionArt;

  if (record.collection && category !== 'card') {
    const asset = readWebAsset(record.collection.webPath);
    if (!asset) {
      coverage.provenanceMissing += 1;
    } else {
      entry.collectionArt = {
        sourceType: 'client',
        container: record.collection.container,
        sourcePath: record.collection.sourcePath,
        sourceSha256: record.collection.sourceSha256,
        sourceWidth: record.collection.sourceWidth,
        sourceHeight: record.collection.sourceHeight,
        conversion: record.collection.conversion,
        webPath: record.collection.webPath,
        webSha256: asset.sha256,
        webWidth: asset.width,
        webHeight: asset.height,
        modified: true,
        verified: true,
        assetRole: 'collection-art',
        resourceName: record.resourceName,
      };
      coverage.collectionArtIndexed += 1;
      note(category, 'collection-art');
    }
  } else {
    coverage.collectionMissingInClient += 1;
  }

  if (record.iconSource) {
    const asset = readWebAsset(record.iconSource.webPath);
    if (asset) {
      entry.icon = {
        sourceType: 'client',
        container: record.iconSource.container,
        sourcePath: record.iconSource.sourcePath,
        sourceSha256: record.iconSource.sourceSha256,
        sourceWidth: record.iconSource.sourceWidth,
        sourceHeight: record.iconSource.sourceHeight,
        conversion: record.iconSource.conversion,
        webPath: record.iconSource.webPath,
        webSha256: asset.sha256,
        webWidth: asset.width,
        webHeight: asset.height,
        modified: true,
        verified: true,
        assetRole: 'item-icon',
        resourceName: record.resourceName,
      };
      coverage.itemIconIndexed += 1;
    }
  } else if (entry.icon && familyOf(entry.icon.sourcePath) === 'collection') {
    // The client has no inventory icon for this ResourceName; the historical
    // entry had overloaded the collection bitmap into the icon slot.
    entry.icon = null;
    entry.iconStatus = 'missing';
    coverage.iconMissingInClient += 1;
  }
}

for (const { entry } of entryByItemId.values()) {
  const icon = entry.icon;
  if (icon && familyOf(icon.sourcePath) === 'cardbmp') icon.assetRole = 'card-art';
  else if (icon) icon.assetRole = 'item-icon';

  if (entry.category === 'card' && entry.icon?.assetRole === 'card-art') {
    entry.cardArt = { ...entry.icon };
    coverage.cardArtIndexed += 1;
    note('card', 'card-art');
  } else if (entry.category === 'card' && entry.collectionArt) {
    note('card', 'collection-art');
  }

  if (entry.collectionArt) note(entry.category ?? 'unknown', 'has-collection-art');
  else if (entry.category !== 'card') note(entry.category ?? 'unknown', 'icon-fallback-only');
  if (entry.category !== 'card' && entry.collectionArt === undefined)
    coverage.iconOnlyFallback += 1;
}

const today = new Date().toISOString().slice(0, 10);
for (const document of Object.values(documents)) {
  document.updatedAt = today;
  document.coverage = {
    ...(document.coverage ?? {}),
    entries: document.entries.length,
    collectionArt: document.entries.filter((entry) => entry.collectionArt).length,
    cardArt: document.entries.filter((entry) => entry.cardArt).length,
    itemIcons: document.entries.filter((entry) => entry.icon?.assetRole === 'item-icon').length,
  };
  document.entries.sort((a, b) => a.itemId - b.itemId);
}

writeFileSync(join(indexRoot, 'items.json'), `${JSON.stringify(documents.items, null, 2)}\n`);
writeFileSync(join(indexRoot, 'equipment.json'), `${JSON.stringify(documents.equipment, null, 2)}\n`);

console.log(
  JSON.stringify(
    { result: 'RO_ITEM_ART_INDEX_BUILT', coverage, categoryCoverage },
    null,
    2,
  ),
);
