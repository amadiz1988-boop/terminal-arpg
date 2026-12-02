import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { makeWriter, writeAppearanceIndexes, sha256 } from './ro-appearance-pack.mjs';
import { decodeStoredContent, parsePack } from './ro-appearance-consumer.mjs';

const encodedSize = value => brotliCompressSync(Buffer.from(JSON.stringify(value)), { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length;
function merge(target, source) {
  for (const [key, value] of Object.entries(source)) {
    if (Object.hasOwn(target, key)) throw Error(`Duplicate shard entry ${key}`);
    target[key] = value;
  }
}
const keyed = shard => shard.kind === 'jobsex' || shard.kind === 'weapon' || shard.kind === 'shield';
function partition(shard) {
  if (keyed(shard)) return [shard];
  const ids = [...new Set(Object.keys(shard.entries).map(key => Number(key.split('-')[0])))].sort((a, b) => a - b);
  const slice = (lo, hi) => ({ schema: shard.schema, kind: shard.kind, range: [ids[lo], ids[hi - 1]],
    entries: Object.fromEntries(Object.entries(shard.entries).filter(([key]) => Number(key.split('-')[0]) >= ids[lo] && Number(key.split('-')[0]) <= ids[hi - 1]).sort(([a], [b]) => a.localeCompare(b, 'en'))) });
  const result = [];
  for (let start = 0; start < ids.length;) {
    let low = start + 1, high = ids.length, best = start;
    while (low <= high) {
      const end = Math.floor((low + high) / 2);
      if (encodedSize(slice(start, end)) <= 8192) { best = end; low = end + 1; } else high = end - 1;
    }
    if (best === start) throw Error('CAP_EXCEEDED single-view shard');
    result.push(slice(start, best)); start = best;
  }
  return result;
}
export function references(shard) {
  const expand = entry => entry.objects ? Object.values(entry.objects) : [entry];
  if (shard.kind === 'jobsex') return [...Object.values(shard.robe).flatMap(expand), ...Object.values(shard.body).flatMap(Object.values).flatMap(expand)];
  if (shard.kind === 'head' || shard.kind === 'weapon' || shard.kind === 'shield') return Object.values(shard.entries).flatMap(Object.values).flatMap(expand);
  return Object.values(shard.entries).flatMap(colors => Object.values(colors).flatMap(Object.values)).flatMap(expand);
}

/** Private shard checkpoints carry indexes, never source bytes. Finalization is independent of invocation boundaries. */
export function assembleShards({ out, parts, client, jobMap = {}, hairMap = {} }) {
  const families = new Map();
  for (const part of parts) {
    if (part.client !== client) throw Error('Client fingerprint mismatch');
    for (const shard of part.shards) {
      const key = shard.kind === 'jobsex' ? `js:${shard.key}` : keyed(shard) ? `${shard.kind}:${shard.key}` : shard.kind;
      if (!families.has(key)) families.set(key, shard.kind === 'jobsex'
        ? { schema: shard.schema, kind: shard.kind, key: shard.key, body: {}, robe: {} }
        : keyed(shard) ? { schema: shard.schema, kind: shard.kind, key: shard.key, entries: {} }
        : { schema: shard.schema, kind: shard.kind, entries: {} });
      const target = families.get(key);
      if (shard.kind === 'jobsex') { merge(target.body, shard.body); merge(target.robe, shard.robe); }
      else merge(target.entries, shard.entries);
    }
  }
  const writer = makeWriter({ out, maxFiles: 40000, maxBytes: 1024 ** 3 });
  const shards = [...families.values()].flatMap(partition);
  // Canonical key order also makes separately produced body/robe inputs converge.
  for (const shard of shards) {
    for (const field of shard.kind === 'jobsex' ? ['body', 'robe'] : ['entries']) shard[field] = Object.fromEntries(Object.entries(shard[field]).sort(([a], [b]) => a.localeCompare(b, 'en')));
    for (const entry of references(shard)) {
      if (writer.state.referenced.has(entry.obj)) {
        if (writer.state.referenced.get(entry.obj).enc !== entry.enc) throw Error('Conflicting object accounting');
        continue;
      }
      const encoded = readFileSync(join(out, `${entry.obj}.br`));
      if (encoded.length !== entry.enc) throw Error('Object enc mismatch');
      if (encoded.length > 524288) throw Error('CAP_EXCEEDED encoded object');
      const bytes = decodeStoredContent(encoded);
      if (encoded.length > 262144 && parsePack(bytes).meta.v !== 2) throw Error('CAP_EXCEEDED encoded object');
      if (entry.obj !== `obj/${sha256(bytes).slice(0, 16)}.rap`) throw Error('Object hash mismatch');
      const info = { rel: entry.obj, enc: encoded.length, sha256: sha256(bytes) };
      writer.state.referenced.set(entry.obj, info); writer.state.files++; writer.state.bytes += encoded.length;
      if (writer.state.files > 40000 || writer.state.bytes > 1024 ** 3) throw Error('CAP_EXCEEDED generation');
    }
  }
  return writeAppearanceIndexes({ writer, shards, client, jobMap, hairMap });
}
