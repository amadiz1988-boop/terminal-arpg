import {readFile as readBytes, stat as fileStat} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {productionItemDropFile} from './production-item-drop-files.mjs';
import {isVerifiedServiceMedia} from './dashboard/service-entry-media-http.mjs';

// Measured F175–F178 small assets total 22.18 MiB; 32 MiB leaves room without per-viewer copies.
// All Jensen assets fit 2 MiB; Heimdall films (4.16–7.46 MiB) keep their existing delivery path.
export const STATIC_CONTENT_LIMITS = Object.freeze({maxBytes: 32 * 1024 * 1024, maxFileBytes: 2 * 1024 * 1024, maxEntries: 128});
const sameVersion = (a, b) => a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

export function createStaticFileReader({readFile = readBytes, stat = fileStat, cacheable = () => true,
  maxBytes = STATIC_CONTENT_LIMITS.maxBytes, maxFileBytes = STATIC_CONTENT_LIMITS.maxFileBytes,
  maxEntries = STATIC_CONTENT_LIMITS.maxEntries} = {}) {
  for (const limit of [maxBytes, maxFileBytes, maxEntries]) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Static content limits must be positive integers');
  }
  const entries = new Map();
  let bytes = 0, count = 0;
  function remove(path, entry) {
    if (entries.get(path) === entry) entries.delete(path);
    // Obsolete generations retain their reservation until their read settles.
    if (entry.pending) {entry.invalid = true; return;}
    if (!entry.reserved) return;
    entry.reserved = false;
    bytes -= entry.size;
    count--;
  }
  return async function readStaticFile(path, options) {
    // Preserve the fs interface for every other caller, including private media and encoded config reads.
    if (options !== undefined || typeof path !== 'string' || !cacheable(path)) return readFile(path, options);
    const key = resolve(path);
    let metadata;
    try { metadata = await stat(path); }
    catch (error) {
      const entry = entries.get(key);
      if (entry) remove(key, entry);
      throw error;
    }
    const existing = entries.get(key);
    if (existing && !existing.invalid && sameVersion(existing.metadata, metadata)) {
      entries.delete(key); entries.set(key, existing);
      return existing.promise;
    }
    // Admit a replacement generation separately, without reusing or uncharging its old pending read.
    if (existing) remove(key, existing);
    if (metadata.size > maxFileBytes || metadata.size > maxBytes) return readFile(path, options);
    for (const [oldKey, entry] of entries) {
      if (bytes + metadata.size <= maxBytes && count < maxEntries) break;
      if (!entry.pending) remove(oldKey, entry);
    }
    // Pending reservations are never evicted; overload bypasses without a waiting queue.
    if (bytes + metadata.size > maxBytes || count >= maxEntries) return readFile(path, options);
    const entry = {metadata, size: metadata.size, pending: true, reserved: true, invalid: false, promise: null};
    bytes += entry.size;
    count++;
    entries.set(key, entry);
    entry.promise = (async () => {
      try {
        const content = await readFile(path, options);
        let after;
        try { after = await stat(path); } catch { /* An already-read response may finish, but cannot stay cached. */ }
        if (entry.invalid || !after || !sameVersion(metadata, after) || content.length !== metadata.size) remove(key, entry);
        return content;
      } catch (error) { remove(key, entry); throw error; }
      finally { entry.pending = false; if (entry.invalid) remove(key, entry); }
    })();
    return entry.promise;
  };
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const webRoot = join(root, 'ops/ro-stack/dashboard');
const archiveFiles = new Set(['/rainbow-item-search.js', '/ro/data/rainbow-item-drops.json', '/ro/data/rainbow-item-drops.json.gz']
  .map(path => productionItemDropFile(root, path) ?? join(root, 'public', path)));
export const readFile = createStaticFileReader({cacheable(path) {
  const target = resolve(path);
  if (archiveFiles.has(target)) return true;
  const relative = target.startsWith(webRoot + '/') || target.startsWith(webRoot + '\\') ? target.slice(webRoot.length).replaceAll('\\', '/') : '';
  return /^\/assets\/ui-themes\/kafra\/JENSEN\/jensen-[a-z0-9]+\.[0-9a-f]{16}\.(mp4|jpg|wav)$/.test(relative) ||
    (relative.startsWith('/assets/ui-themes/rainbow-bridge/') && isVerifiedServiceMedia(relative));
}});
