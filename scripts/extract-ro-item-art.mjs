/**
 * Extract original RO item art for every indexed item, keyed by the client's
 * identified ResourceName.
 *
 * Pipeline contract:
 *   item_id -> identifiedResourceName -> item/<ResourceName>.bmp
 *                                     -> collection/<ResourceName>.bmp
 *   card    -> identifiedResourceName -> cardbmp/<ResourceName>.bmp
 *
 * Each family is a separate original-client asset and is written through its
 * own asset role so one generic "icon" field never hides the real role.
 * Existing files are never overwritten.
 *
 * Usage: node scripts/extract-ro-item-art.mjs [--dry-run]
 * GRF/Client reads are read-only. Output stays inside public/ro/client/.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { openGrf } from './ro-grf.mjs';

const root = process.cwd();
const dryRun = process.argv.includes('--dry-run');
const clientDir =
  process.env.RO_CLIENT_DIR ?? 'C:\\Program Files (x86)\\Gravity\\RagnarokOnline';
const clientOutput = join(root, 'public', 'ro', 'client');
const indexRoot = join(root, 'docs', 'ro-asset-index');
const provenancePath = join(indexRoot, 'item-art-provenance.json');

const loaded = [];
for (const name of ['data.grf', 'data0.grf', 'event.grf']) {
  const path = join(clientDir, name);
  if (!existsSync(path)) continue;
  try {
    loaded.push({ path, grf: openGrf(path) });
  } catch (error) {
    console.warn(`跳過無法讀取的 GRF ${name}：${error.message}`);
  }
}
if (!loaded.length) throw new Error(`找不到可讀取的 RO Client GRF：${clientDir}`);

function findInFamilies(family, resourceFile) {
  for (const { path, grf } of loaded) {
    const entry = grf.findByFamily(family, resourceFile);
    if (entry) return { archivePath: path, grf, entry };
  }
  return null;
}

const readIndex = (name) =>
  JSON.parse(readFileSync(join(indexRoot, name), 'utf8')).entries ?? [];
const entries = [...readIndex('items.json'), ...readIndex('equipment.json')];

const sanitize = (value) => String(value ?? '').replace(/[^\w.-]+/g, '_');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const bmpDimensions = (bytes) => ({
  width: bytes.readInt32LE(18),
  height: Math.abs(bytes.readInt32LE(22)),
});
const toPath = (value) => String(value ?? '').replaceAll('\\', '/');
const familyOf = (sourcePath) => {
  const value = String(sourcePath ?? '');
  if (value.includes('/cardbmp/')) return 'cardbmp';
  if (value.includes('/collection/')) return 'collection';
  if (value.includes('/item/')) return 'item';
  return 'other';
};

const coverage = {
  indexed: entries.length,
  itemIconExtracted: 0,
  cardArtExtracted: 0,
  collectionArtExtracted: 0,
  iconMissingInClient: 0,
  collectionMissingInClient: 0,
};
const manifest = { schemaVersion: 1, clientDir, archives: [], items: [] };

mkdirSync(join(clientOutput, 'collection'), { recursive: true });
mkdirSync(join(clientOutput, 'items'), { recursive: true });

function extract(record, family, found, outDir, targetKey) {
  const bytes = found.grf.read(found.entry);
  const { width, height } = bmpDimensions(bytes);
  const bmpPath = join(outDir, `${targetKey}.bmp`);
  if (!dryRun && !existsSync(bmpPath)) writeFileSync(bmpPath, bytes);
  return {
    assetRole: family === 'cardbmp' ? 'card-art' : family === 'collection' ? 'collection-art' : 'item-icon',
    sourceType: 'client',
    container: basename(found.archivePath),
    sourcePath: toPath(found.entry.name),
    sourceSha256: hash(bytes),
    sourceWidth: width,
    sourceHeight: height,
    conversion: 'BMP to transparent PNG',
    webPath: record.webPath,
    preservedBmpPath: `public/ro/client/${family === 'collection' ? 'collection' : 'items'}/${targetKey}.bmp`,
    verified: true,
  };
}

for (const entry of entries) {
  const itemId = Number(entry.itemId);
  const icon = entry.icon ?? {};
  // Re-runs must not lose items whose icon slot was already demoted to a
  // missing state: fall back to the recorded description art for the resource.
  const anchor = icon.sourcePath
    ? icon
    : entry.cardArt?.sourcePath
      ? entry.cardArt
      : entry.collectionArt?.sourcePath
        ? entry.collectionArt
        : null;
  const iconFamily = familyOf(anchor?.sourcePath);
  const resourceName = basename(toPath(anchor?.sourcePath));
  if (!resourceName || !['item', 'cardbmp', 'collection'].includes(iconFamily)) {
    coverage.iconMissingInClient += 1;
    continue;
  }
  const key = `${itemId}_${sanitize(entry.aegisName ?? entry.internalName ?? itemId)}`;
  const iconWebName = basename(toPath(icon.webPath)) || `${key}.png`;
  const iconTargetKey = basename(iconWebName, '.png');

  const record = { itemId, aegisName: entry.aegisName ?? null, resourceName, iconWebPath: icon.webPath ?? null, iconSource: null, collection: null };

  if (iconFamily === 'item' || iconFamily === 'cardbmp') {
    const found = findInFamilies(iconFamily, resourceName);
    if (found) {
      record.iconSource = extract(record, iconFamily, found, join(clientOutput, 'items'), iconTargetKey);
      record.iconSource.webPath = icon.webPath ?? `/ro/client/items/${iconTargetKey}.png`;
      if (iconFamily === 'cardbmp') coverage.cardArtExtracted += 1;
      else coverage.itemIconExtracted += 1;
    } else {
      coverage.iconMissingInClient += 1;
    }
  }

  // Ordinary items/equipment get description-window art from the collection
  // family. Cards use the dedicated card illustration instead.
  if (entry.category !== 'card' && iconFamily !== 'cardbmp') {
    const collection = findInFamilies('collection', resourceName);
    if (collection) {
      const collectionTargetKey = key;
      record.collection = extract(
        { webPath: `/ro/client/collection/${collectionTargetKey}.png` },
        'collection',
        collection,
        join(clientOutput, 'collection'),
        collectionTargetKey,
      );
      coverage.collectionArtExtracted += 1;
    } else {
      coverage.collectionMissingInClient += 1;
    }
  }

  manifest.items.push(record);
}

if (!dryRun) {
  manifest.archives = loaded.map(({ path, grf }) => ({
    name: basename(path),
    version: grf.version,
    entries: grf.entries.size,
  }));
  writeFileSync(provenancePath, `${JSON.stringify(manifest, null, 2)}\n`);
}

console.log(
  JSON.stringify(
    {
      result: dryRun ? 'RO_ITEM_ART_EXTRACT_DRY_RUN' : 'RO_ITEM_ART_EXTRACTED',
      provenance: dryRun ? null : 'docs/ro-asset-index/item-art-provenance.json',
      coverage,
    },
    null,
    2,
  ),
);

for (const { grf } of loaded) grf.close();
