import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

// Node built-ins only: the KRM source Browser runner loads this module alone from a pinned commit and rejects any other import.
// Same RFC 9110 §13.1.2 weak comparison as etagMatches in dashboard/service-entry-media-http.mjs (test-private-media-etag pins them equal).
const etagMatches = (header, etag) => String(header ?? '').split(',').some(item => item.trim() === '*' || item.trim().replace(/^W\//, '') === etag);

// World Tree gacha private media (films, posters, costume icons, pool data). The bytes are user-owned private
// assets and never enter Git; only the hash record below is tracked. Every response re-verifies size and
// SHA-256 against that record, so a drifted or substituted file fails closed with 503 and sends no ETag.
// The ETag is the record sha256 of the bytes that just matched. Logged-in only: private, so a shared cache never
// stores them (RFC 9111 §5.2.2.7); privateCacheHeaders below says how long the player's own browser keeps them.
// Repository fs-read SSOT. Kept in this built-in-only module because the pinned
// KRM media runner deliberately stages only this module and its gacha record.
export const RUNTIME_FS_READS = Object.freeze({
  items: '../../docs/ro-asset-index/items.json',
  itemIcons: '../../docs/ro-asset-index/item-icons.json',
  itemDescriptions: '../../docs/ro-asset-index/item-descriptions.json',
  equipment: '../../docs/ro-asset-index/equipment.json',
  skills: '../../docs/ro-asset-index/skills.json',
  monsters: '../../docs/ro-asset-index/monsters.json',
  npcs: '../../docs/ro-asset-index/npcs.json',
  maps: '../../docs/ro-asset-index/maps.json',
  paperDoll: '../../docs/ro-asset-index/paper-doll.json',
  gachaRecord: '../../docs/project-control/world-tree-gacha-v1-private-assets.json',
  auctionRecord: '../../docs/project-control/world-tree-auction-v1-private-assets.json',
  testFixtures: '../../docs/project-control/canonical-test-fixtures.json',
});
export function runtimeDocUrl(key) {
  if (!Object.hasOwn(RUNTIME_FS_READS, key)) throw Error('RUNTIME_FS_READ_UNREGISTERED: ' + key);
  return new URL(RUNTIME_FS_READS[key], import.meta.url);
}
export const GACHA_ASSET_RECORD = runtimeDocUrl('gachaRecord');
export const defaultGachaAssetRoot = () =>
  process.env.GACHA_PRIVATE_ASSET_ROOT || fileURLToPath(new URL('./gacha-private-assets/', import.meta.url));

export function mediaRange(header, length) {
  if (!header) return { start: 0, end: length - 1, status: 200 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), length - 1) : length - 1;
  return [start, end].every(Number.isSafeInteger) && start >= 0 && start <= end && start < length ? { start, end, status: 206 } : null;
}

// G8L-211 C18: a URL that carries the hash of the recorded bytes (?v=<first 12 to 16 hex>, or name.<16 hex>.ext) can never mean other bytes, so the browser
// keeps the answer a year, the rule asset-versions.mjs has for public files. X-Asset-V lets asset-sw.js store it. Any other URL, or an error (ok is falsy), revalidates.
export function privateCacheHeaders(request, entry, ok) {
  const v = /[?&]v=([0-9a-f]{12,16})(?:&|$)/.exec(request.url ?? '')?.[1];
  const hash = v ?? /\.([0-9a-f]{16})\.[a-z0-9]+$/.exec(entry.path)?.[1];
  return ok && hash && entry.sha256.startsWith(hash)
    ? { 'Cache-Control': 'private, max-age=31536000, immutable', ...(v ? { 'X-Asset-V': v } : {}) } : { 'Cache-Control': 'private, no-cache' };
}

let recordCache = null;
async function record() {
  recordCache ??= readFile(GACHA_ASSET_RECORD, 'utf8').then((text) => {
    const data = JSON.parse(text);
    if (data.schema !== 'world-tree-gacha-private-assets/1' || !Array.isArray(data.files)) throw Error('GACHA_ASSET_RECORD_INVALID');
    return new Map(data.files.map((f) => [f.path, f]));
  }).catch((error) => { recordCache = null; throw error; });
  return recordCache;
}
const fail = (message, status) => { throw Object.assign(new Error(message), { status }); };

// Caller (Dashboard) has already required a logged-in account.
export async function serveGachaMedia(request, response, relative, root = defaultGachaAssetRoot()) {
  let files;
  try { files = await record(); } catch { fail('GACHA_PRIVATE_ASSETS_NOT_ADMITTED', 503); }
  const entry = files.get(relative);
  if (!entry) fail('gacha_asset_not_found', 404);
  let base, target;
  try { base = await realpath(root); target = await realpath(path.join(base, relative)); }
  catch { fail('GACHA_PRIVATE_ASSETS_NOT_ADMITTED', 503); }
  const rel = path.relative(base, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) fail('gacha_asset_path_invalid', 403);
  const bytes = await readFile(target);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== entry.bytes || digest !== entry.sha256) fail('GACHA_PRIVATE_ASSET_DRIFT', 503);
  const etag = `"${entry.sha256}"`;
  const range = mediaRange(request.headers.range, bytes.length);
  const headers = { ...privateCacheHeaders(request, entry, range), ETag: etag, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
  if (etagMatches(request.headers['if-none-match'], etag)) {
    delete headers['Content-Length'];
    response.writeHead(304, headers);
    response.end();
    return;
  }
  if (!range) { response.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + bytes.length }); response.end(); return; }
  const mime = { '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json; charset=utf-8' };
  headers['Content-Type'] = mime[path.extname(relative).toLowerCase()] || 'application/octet-stream';
  headers['Content-Length'] = range.end - range.start + 1;
  if (range.status === 206) headers['Content-Range'] = 'bytes ' + range.start + '-' + range.end + '/' + bytes.length;
  response.writeHead(range.status, headers);
  response.end(request.method === 'HEAD' ? undefined : bytes.subarray(range.start, range.end + 1));
}

// G8L-211: World Tree check from the accepted relay mirror, the same pushed state the page shows (0 SQL). The live
// status row is exported every 500 ms, so right after the 「回世界樹」 arrival it still names the field map. When the
// last viewer has just left (the page switched to the gacha page, r2 §1), the position the relay kept then is used.
// The row is read only when neither is held (nobody watched lately, awaiting a full, gone): a single read on a click.
export function gachaHubLive(mirrorOf, readLive, releasedOf = () => null) {
  return async (charId) => {
    const f = mirrorOf(charId)?.f;
    if (typeof f?.map === 'string') return { fresh: true, map: f.map, revision: f.rev ?? null };
    const kept = releasedOf(charId);
    return typeof kept?.map === 'string' ? { fresh: true, map: kept.map, revision: kept.rev ?? null } : readLive(charId);
  };
}

// Entry projection from the existing live-status reader. It only tells the page whether the character is on the
// World Tree map; it grants nothing. Draw/exchange stay closed until the Native gacha contract is admitted.
export async function readGachaEntry(account, readLive, {
  enabled = process.env.GACHA_TRANSACTIONS_ENABLED === 'true', readNative = async () => null,
} = {}) {
  const charId = Number(account?.characterId);
  if (!Number.isSafeInteger(charId) || charId <= 0) return { available: false, onHub: false, reason: 'GACHA_CHARACTER_UNAVAILABLE' };
  let live = null;
  try { live = await readLive(charId); } catch { live = null; }
  const onHub = Boolean(live?.fresh && live.map === 'g8l_hub');
  let native = null;
  if (enabled === true && onHub) {
    try { native = await readNative(account, live); } catch { native = null; }
  }
  const available = Boolean(enabled === true && onHub && native?.available === true &&
    native.charId === charId && native.accountId === Number(account.accountId) &&
    (native.admission?.service_gacha_draw === true || native.admission?.service_gacha_redeem === true));
  return { charId, accountId: Number(account.accountId), available, onHub, map: live?.map ?? null, fresh: Boolean(live?.fresh), native,
    reason: !onHub ? 'GACHA_WORLD_TREE_REQUIRED' : enabled !== true ? 'GACHA_DISABLED' :
      available ? null : 'GACHA_NATIVE_CONTRACT_PENDING' };
}
