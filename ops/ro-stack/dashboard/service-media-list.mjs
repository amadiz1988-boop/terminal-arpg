// Public service-media list. HTTP immutable cache and the deploy presence check
// both read this. sha256 is produced by scripts/build-service-media-manifest.mjs.
import {createHash} from 'node:crypto';
import manifest from './service-media-manifest.json' with { type: 'json' };

export const SERVICE_MEDIA_CACHE = 'public, max-age=31536000, immutable';

export function serviceMediaAssets() {
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.assets)) throw new Error('service media manifest shape');
  return manifest.assets;
}

const byPath = new Map(serviceMediaAssets().map(row => [row.file, row]));

// Tests pass a list with one row removed or one sha flipped. Production never sets this.
function rows() {
  const override = process.env.SERVICE_MEDIA_ROWS;
  if (!override) return byPath;
  const parsed = JSON.parse(override);
  if (!Array.isArray(parsed)) throw new Error('service media rows shape');
  return new Map(parsed.map(row => [row.file, row]));
}

// A 16 hex name that is not the current published name still belongs to the same
// service slot (the Kafra test builds jensen-k01.<its own hash>.mp4). The prefix
// check below refuses it unless the bytes really start with that hash.
function sameSlot(file) {
  const match = file.match(/^(.*?)[a-z0-9-]*\.[0-9a-f]{16}(\.[a-z0-9]+)$/);
  if (!match) return null;
  for (const row of rows().values()) {
    if (row.cache !== 'public-immutable' || row.hashed !== true) continue;
    const listed = String(row.file).match(/^(.*?)[a-z0-9-]*\.[0-9a-f]{16}(\.[a-z0-9]+)$/);
    if (listed && listed[1] === match[1] && listed[2] === match[2]) return {...row, file, type: row.type};
  }
  return null;
}

export function serviceMediaAsset(pathname) {
  const file = String(pathname ?? '').replaceAll('\\', '/').replace(/^\/+/, '');
  const row = rows().get(file) ?? sameSlot(file);
  if (!row || row.cache !== 'public-immutable' || row.hashed !== true) return null;
  return row;
}

// Hashed names are immutable only while the bytes still start with the name's hex
// (16 for kafra/valkyrie/forge, 12 for Heimdall). Unhashed names stay on 86400.
export function serviceMediaMatches(pathname, content) {
  const row = serviceMediaAsset(pathname);
  if (!row) return null;
  const prefix = String(row.file).match(/\.([0-9a-f]{12,16})\.[a-z0-9]+$/);
  if (!prefix) return null;
  // 12 hex Heimdall names were admitted by exact URL before this list. A listed
  // row keeps that, and the ETag stays the sha the list recorded.
  if (prefix[1].length < 16) return row;
  // A 16 hex name is immutable only while the bytes start with that hex. The ETag
  // is the computed digest, so renamed bytes are refused.
  const sha = createHash('sha256').update(content).digest('hex');
  return sha.startsWith(prefix[1]) ? {...row, sha256: sha} : null;
}
