// Independent original-file reader. Bytes are not parsed/baked into RAP1 and no missing-asset fallback exists.
import { open } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { brotliDecompressSync } from 'node:zlib';
import { TextDecoder } from 'node:util';
import { rawCheck, RAW_DECODED_LIMITS, rawPath, rawEncodedLimit, validateRawDescriptors, validateRawShard, resolveRawReference } from '../../ops/ro-stack/dashboard/appearance-raw-schema.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const utf8 = new TextDecoder('utf-8', { fatal: true });
async function read(store, rel, max, expected) {
  rawCheck(process.memoryUsage().rss <= 1536 * 1024 ** 2, 'reference reader RSS budget');
  rawCheck(/^(?:raw\/[0-9a-f]{16}\.(?:spr|act|pal)|shard\/r-[a-z0-9_-]+\.[0-9a-f]{16}\.json)$/.test(rel), 'unsafe path');
  const base = resolve(store), file = resolve(base, `${rel}.br`);
  rawCheck(file.startsWith(base + sep), 'path escapes store');
  let handle;
  try {
    handle = await open(file, 'r'); const stat = await handle.stat();
    rawCheck(stat.isFile() && stat.size > 0 && stat.size <= max, `encoded budget ${rel}`);
    rawCheck(expected === undefined || stat.size === expected, `encoded size mismatch ${rel}`);
    const encoded = Buffer.alloc(stat.size); let offset = 0;
    while (offset < encoded.length) {
      const { bytesRead } = await handle.read(encoded, offset, encoded.length - offset, offset);
      rawCheck(bytesRead > 0, `truncated ${rel}`); offset += bytesRead;
    }
    rawCheck((await handle.read(Buffer.alloc(1), 0, 1, offset)).bytesRead === 0, `changed file ${rel}`);
    const bytes = brotliDecompressSync(encoded, { maxOutputLength: rel.startsWith('shard/') ? 4 * 1024 * 1024 : RAW_DECODED_LIMITS[rel.split('.').at(-1)] });
    const expectedHash = /\.([0-9a-f]{16})\.json$/.exec(rel)?.[1] ?? /^raw\/([0-9a-f]{16})\./.exec(rel)?.[1];
    rawCheck(sha(bytes).slice(0, 16) === expectedHash, `hash mismatch ${rel}`);
    return { bytes, enc: encoded.length };
  } catch (cause) { throw Error(`Appearance raw: missing/corrupt ${rel}: ${cause.message}`, { cause }); }
  finally { await handle?.close(); }
}
export async function readRawAppearance(store, rootRel, { legacy, rawShardRels, indexEncodedLength = 16384 } = {}) {
  const loaded = legacy ?? await (await import('./ro-appearance-consumer.mjs')).readAppearance(store, rootRel, { shardRels: [], raw: false });
  const descriptors = validateRawDescriptors(loaded.root);
  rawCheck(rawShardRels === undefined || Array.isArray(rawShardRels), 'rawShardRels must be an array');
  const selected = new Set(rawShardRels ?? descriptors.keys());
  for (const rel of selected) rawCheck(descriptors.has(rel), 'unreferenced raw shard');
  const rawShards = new Map(), rawObjects = new Map(), identities = new Map(), entryIds = new Set();
  let indexEnc = 0;
  for (const [rel, descriptor] of descriptors) {
    const file = await read(store, rel, 8192);
    let shard;
    try { shard = JSON.parse(utf8.decode(file.bytes)); }
    catch (cause) { throw Error(`Appearance raw: invalid shard JSON ${rel}`, { cause }); }
    const refs = validateRawShard(shard, descriptor);
    for (const key of Object.keys(shard.entries)) {
      const id = `${shard.family}:${key}`; rawCheck(!entryIds.has(id), `duplicate entry ${id}`); entryIds.add(id);
    }
    for (const ref of refs) {
      rawCheck(!identities.has(ref.rel) || identities.get(ref.rel) === ref.enc, 'conflicting raw accounting'); identities.set(ref.rel, ref.enc);
    }
    if (!selected.has(rel)) continue;
    indexEnc += file.enc;
    if (rawShardRels !== undefined) rawCheck(Number.isSafeInteger(indexEncodedLength) && indexEncodedLength >= 0
      && indexEnc + indexEncodedLength <= 64 * 1024, 'raw first-paint indexes budget');
    rawShards.set(rel, shard);
    for (const ref of refs) if (!rawObjects.has(ref.rel)) {
      const h = ref.rel.slice(4, 20), object = await read(store, ref.rel, rawEncodedLimit(h, ref.type), ref.enc);
      if (ref.type === 'pal') rawCheck(object.bytes.length === RAW_DECODED_LIMITS.pal, 'PAL must be 1024 bytes');
      else rawCheck(object.bytes.length >= 6 && object.bytes.toString('ascii', 0, 2) === (ref.type === 'spr' ? 'SP' : 'AC'), `invalid ${ref.type} header`);
      rawObjects.set(ref.rel, object.bytes);
    }
  }
  return { ...loaded, rawShards, rawObjects };
}
export function resolveRawAsset(loaded, need) {
  const reference = resolveRawReference(loaded.rawShards, need);
  const get = (h, type) => {
    const rel = rawPath(h, type); rawCheck(loaded.rawObjects.has(rel), `missing raw object ${rel}`); return loaded.rawObjects.get(rel);
  };
  return { ...reference, spr: get(reference.entry.s, 'spr'), act: get(reference.entry.a, 'act'),
    palette: reference.palette ? get(reference.palette.p, 'pal') : undefined };
}
