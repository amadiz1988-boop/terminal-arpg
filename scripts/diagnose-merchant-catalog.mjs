// Read-only comparison of the source-admitted Hub catalog, Merchant snapshot and RO asset index.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { resolve, relative, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const counts = (rows) => {
  const result = new Map();
  for (const row of rows) result.set(Number(row.itemId), (result.get(Number(row.itemId)) ?? 0) + 1);
  return result;
};

export function decodePng(buffer, { pixels = false } = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.subarray(0, 8).equals(pngSignature))
    throw new Error('NOT_PNG');
  let offset = 8;
  let header = null;
  const idat = [];
  let ended = false;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > buffer.length) throw new Error('PNG_CHUNK_TRUNCATED');
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      if (length !== 13 || header) throw new Error('PNG_IHDR_INVALID');
      header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4),
        bitDepth: data[8], colorType: data[9], interlace: data[12] };
    }
    if (type === 'IDAT') idat.push(data);
    if (type === 'IEND') { ended = true; break; }
    offset = end;
  }
  if (!header || !ended || !idat.length || !header.width || !header.height || header.interlace !== 0)
    throw new Error('PNG_UNSUPPORTED_OR_INCOMPLETE');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[header.colorType];
  if (!channels || ![1, 2, 4, 8, 16].includes(header.bitDepth)) throw new Error('PNG_COLOR_UNSUPPORTED');
  const rowBytes = Math.ceil(header.width * channels * header.bitDepth / 8);
  const pixelBytes = Math.max(1, Math.ceil(channels * header.bitDepth / 8));
  if (rowBytes * header.height > 16_000_000) throw new Error('PNG_TOO_LARGE');
  const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: (rowBytes + 1) * header.height });
  if (raw.length !== (rowBytes + 1) * header.height) throw new Error('PNG_SCANLINES_INVALID');
  let previous = Buffer.alloc(rowBytes);
  if (pixels && (header.bitDepth !== 8 || ![2, 6].includes(header.colorType)))
    throw new Error('PNG_PIXEL_FORMAT_UNSUPPORTED');
  const rgba = pixels ? Buffer.alloc(header.width * header.height * 4) : null;
  for (let y = 0; y < header.height; y += 1) {
    const start = y * (rowBytes + 1);
    const filter = raw[start];
    if (filter > 4) throw new Error('PNG_FILTER_INVALID');
    const row = Buffer.from(raw.subarray(start + 1, start + 1 + rowBytes));
    for (let x = 0; x < rowBytes; x += 1) {
      const left = x >= pixelBytes ? row[x - pixelBytes] : 0;
      const up = previous[x];
      const upperLeft = x >= pixelBytes ? previous[x - pixelBytes] : 0;
      const p = left + up - upperLeft;
      const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upperLeft);
      const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upperLeft;
      const add = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? Math.floor((left + up) / 2) : predictor;
      row[x] = (row[x] + add) & 255;
    }
    if (rgba) for (let x = 0; x < header.width; x += 1) {
      const src = x * channels, dst = (y * header.width + x) * 4;
      rgba[dst] = row[src]; rgba[dst + 1] = row[src + 1]; rgba[dst + 2] = row[src + 2];
      rgba[dst + 3] = channels === 4 ? row[src + 3] : 255;
    }
    previous = row;
  }
  return { width: header.width, height: header.height, bitDepth: header.bitDepth, colorType: header.colorType, ...(rgba ? { rgba } : {}) };
}

async function inspectIcon(asset, assetRoot) {
  const webPath = asset?.icon?.webPath;
  if (!webPath || asset.assetStatus !== 'ready') return { status: 'ICON_INDEX_MISSING', file: false, decoded: false };
  const root = resolve(assetRoot);
  const path = resolve(root, '.' + webPath);
  const rel = relative(root, path);
  if (isAbsolute(rel) || rel.startsWith('..')) return { status: 'ICON_PATH_OUTSIDE_ROOT', file: false, decoded: false };
  let bytes;
  try { bytes = await readFile(path); }
  catch (error) { return { status: error.code === 'ENOENT' ? 'ASSET_MISSING' : 'ASSET_UNREADABLE', file: false, decoded: false }; }
  if (bytes.length > 2_000_000) return { status: 'ASSET_TOO_LARGE', file: true, decoded: false };
  const hashMatch = !asset.icon.webSha256 || sha256(bytes) === asset.icon.webSha256;
  try {
    const image = decodePng(bytes);
    const dimensionsMatch = (!asset.icon.webWidth || asset.icon.webWidth === image.width) &&
      (!asset.icon.webHeight || asset.icon.webHeight === image.height);
    return { status: hashMatch && dimensionsMatch ? 'READY' : 'ASSET_IDENTITY_MISMATCH',
      file: true, decoded: true, hashMatch, dimensionsMatch, image };
  } catch (error) { return { status: error.message, file: true, decoded: false, hashMatch }; }
}

export async function diagnoseMerchantCatalog({ catalog, merchant, assets, assetRoot, inspect = inspectIcon, expected = 348 }) {
  if (!Array.isArray(catalog?.items) || !Array.isArray(catalog?.categoryOrder) ||
      !Array.isArray(merchant?.shops) || !Array.isArray(assets?.indexes?.items))
    throw new Error('DIAGNOSTIC_INPUT_INVALID');
  const expectedRows = catalog.items;
  const actualRows = merchant.shops.flatMap((shop) => shop.buy ?? []);
  const sourceCounts = counts(expectedRows);
  const actualCounts = counts(actualRows);
  const sourceById = new Map(expectedRows.map((row) => [Number(row.itemId), row]));
  const actualById = new Map(actualRows.map((row) => [Number(row.itemId), row]));
  const assetById = new Map(assets.indexes.items.map((row) => [Number(row.itemId), row]));
  const categories = new Set(catalog.categoryOrder.slice(0, -1));
  const categoryCounts = Object.fromEntries([...categories].map((name) => [name, 0]));
  const rows = [];
  for (const itemId of [...new Set([...sourceCounts.keys(), ...actualCounts.keys()])].sort((a, b) => a - b)) {
    const source = sourceById.get(itemId) ?? null;
    const runtime = actualById.get(itemId) ?? null;
    const asset = assetById.get(itemId) ?? null;
    const categoryResolved = Boolean(source && categories.has(source.category));
    if (categoryResolved) categoryCounts[source.category] += 1;
    const nameResolved = Boolean(asset && (asset.zhHantName || asset.canonicalZhHant) &&
      asset.translationStatus !== 'english-fallback');
    const icon = await inspect(asset, assetRoot);
    rows.push({ itemId, catalogPresent: Boolean(source), runtimePresent: Boolean(runtime),
      duplicate: (sourceCounts.get(itemId) ?? 0) > 1 || (actualCounts.get(itemId) ?? 0) > 1,
      sourceClassification: source?.classificationRule ?? null,
      sourceAdmission: source?.admittedSources?.length ?? 0,
      price: { sourceBase: source?.basePrice ?? null, runtimeQuote: runtime?.unitPrice ?? null },
      traditionalChineseName: nameResolved ? (asset.zhHantName || asset.canonicalZhHant) : null,
      nameStatus: nameResolved ? 'RESOLVED' : 'MISSING',
      iconResolverStatus: asset?.icon?.webPath && asset.assetStatus === 'ready' ? 'RESOLVED' : 'MISSING',
      iconPath: asset?.icon?.webPath ?? null, assetFileStatus: icon.file ? 'PRESENT' : icon.status,
      decodeReadabilityStatus: icon.decoded ? 'DECODED' : icon.status,
      iconStatus: icon.status, category: source?.category ?? null, categoryResolved });
  }
  const missing = rows.filter((row) => row.catalogPresent && !row.runtimePresent).map((row) => row.itemId);
  const extra = rows.filter((row) => !row.catalogPresent && row.runtimePresent).map((row) => row.itemId);
  const duplicate = rows.filter((row) => row.duplicate).map((row) => row.itemId);
  const expectedRowsOnly = rows.filter((row) => row.catalogPresent);
  const summary = {
    CATALOG_EXPECTED: expectedRows.length, CATALOG_ACTUAL: actualRows.length,
    MISSING: missing, EXTRA: extra, DUPLICATE: duplicate,
    NAME_RESOLVED: expectedRowsOnly.filter((row) => row.nameStatus === 'RESOLVED').length,
    NAME_MISSING: expectedRowsOnly.filter((row) => row.nameStatus !== 'RESOLVED').map((row) => row.itemId),
    ICON_RESOLVED: expectedRowsOnly.filter((row) => row.iconStatus === 'READY').length,
    ICON_MISSING: expectedRowsOnly.filter((row) => row.iconStatus !== 'READY').map((row) => row.itemId),
    ASSET_MISSING: expectedRowsOnly.filter((row) => row.assetFileStatus === 'ASSET_MISSING').map((row) => row.itemId),
    CATEGORY_RESOLVED: expectedRowsOnly.filter((row) => row.categoryResolved).length,
    CATEGORY_UNRESOLVED: expectedRowsOnly.filter((row) => !row.categoryResolved).map((row) => row.itemId),
    CATEGORY_COUNTS: categoryCounts,
  };
  const valid = expectedRows.length === expected && actualRows.length === expected &&
    !missing.length && !extra.length && !duplicate.length && !summary.CATEGORY_UNRESOLVED.length &&
    !summary.NAME_MISSING.length && !summary.ICON_MISSING.length;
  return { result: valid ? 'PASS' : 'FAIL', firstBrokenTransition: valid ? null :
    missing.length || extra.length || duplicate.length ? 'SOURCE_CATALOG -> MERCHANT_API' : 'MERCHANT_API -> ASSET_INDEX',
    evidenceScope: 'READ_ONLY_SAVED_SNAPSHOTS', sourceSha: catalog.sourceSha ?? null,
    snapshot: { charId: merchant.charId ?? null, map: merchant.map ?? null, revision: merchant.revision ?? null,
      available: merchant.available ?? null, consistent: merchant.consistent ?? null, truncated: merchant.truncated ?? null },
    summary, rows };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!['--catalog', '--merchant', '--assets', '--asset-root', '--expected'].includes(argv[i]) || !argv[i + 1])
      throw new Error('Usage: --catalog <json> --merchant <json> --assets <json> [--asset-root <public-dir>] [--expected <count>]');
    args[argv[i].slice(2)] = argv[i + 1];
  }
  if (!args.catalog || !args.merchant || !args.assets) throw new Error('CATALOG_MERCHANT_ASSETS_REQUIRED');
  return args;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const [catalog, merchant, assets] = await Promise.all(['catalog', 'merchant', 'assets'].map(async (key) =>
      JSON.parse(await readFile(resolve(args[key]), 'utf8'))));
    const report = await diagnoseMerchantCatalog({ catalog, merchant, assets,
      assetRoot: args['asset-root'] ?? join(process.cwd(), 'public'), expected: args.expected == null ? 348 : Number(args.expected) });
    console.log(JSON.stringify(report));
    process.exitCode = report.result === 'PASS' ? 0 : 1;
  } catch (error) {
    console.error(JSON.stringify({ result: 'BLOCKED', firstBrokenTransition: 'CLI -> CATALOG_DIAGNOSTIC', reason: error.message }));
    process.exitCode = 2;
  }
}
