// Append-only R3 producer. Old root/shard/RAP bytes are copied verbatim to a separate private output.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve, dirname, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { sha256 } from './ro-appearance-pack.mjs';
import { readAppearance } from './ro-appearance-consumer.mjs';
import { RAW_SCHEMA, RAW_DECODED_LIMITS, rawCheck, rawPath, rawEncodedLimit, validateRawDescriptors, validateRawShard } from '../../ops/ro-stack/dashboard/appearance-raw-schema.mjs';
const encode = bytes => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
function physical(path) {
  let p = resolve(path); const suffix = [];
  while (!existsSync(p)) { suffix.unshift(basename(p)); p = dirname(p); }
  const result = resolve(realpathSync.native(p), ...suffix); return process.platform === 'win32' ? result.toLowerCase() : result;
}
export async function buildRawAppearance({ store, baseRoot, out, assets }) {
  store = resolve(store); out = resolve(out);
  const source = physical(store), target = physical(out), repo = physical(fileURLToPath(new URL('../..', import.meta.url)));
  rawCheck(target !== source && !target.startsWith(source + sep) && !source.startsWith(target + sep), 'output must be separate from old store');
  rawCheck(target !== repo && !target.startsWith(repo + sep), 'output must be outside repository');
  rawCheck(Array.isArray(assets) && assets.length > 0, 'empty assets');
  const { root: base } = await readAppearance(store, baseRoot, { shardRels: [], raw: false });
  rawCheck(base.schema === 'ro-appearance-root-v2', 'base root must be v2');
  const state = { files: 0, bytes: 0, written: 0 }, paths = new Set(), hashes = new Map(), families = new Map(), rawFiles = new Map(), deferred = [];
  const put = (rel, encoded, max) => {
    rawCheck(encoded.length > 0 && encoded.length <= max, `encoded budget ${rel}`);
    if (paths.has(rel)) return;
    paths.add(rel); state.files++; state.bytes += encoded.length;
    rawCheck(state.files <= 80000 && state.bytes <= 1024 ** 3, 'generation budget exceeded');
    const file = join(out, `${rel}.br`);
    mkdirSync(dirname(file), { recursive: true });
    const parent = physical(dirname(file)); rawCheck(parent === target || parent.startsWith(target + sep), 'output parent escapes store');
    if (existsSync(file)) rawCheck(physical(file).startsWith(target + sep) && readFileSync(file).equals(encoded), `existing bytes differ/escape ${rel}`);
    else { writeFileSync(file, encoded, { flag: 'wx' }); state.written++; }
  };
  // Source trees are immutable; do not rewrite or recompress legacy files, even on repeated builds.
  const copy = (dir, prefix = '') => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const rel = prefix + entry.name;
      rawCheck(!entry.isSymbolicLink(), 'legacy symlink forbidden');
      if (entry.isDirectory()) { rawCheck(prefix === '' && ['obj', 'shard'].includes(entry.name), 'unexpected legacy directory'); copy(join(dir, entry.name), `${rel}/`); }
      else { rawCheck(entry.isFile() && /^(?:root\.[0-9a-f]{16}\.json|obj\/[0-9a-f]{16}\.rap|shard\/[a-z0-9_-]+\.[0-9a-f]{16}\.json)\.br$/.test(rel), 'unexpected legacy file'); put(rel.slice(0, -3), readFileSync(join(dir, entry.name)), 524288); }
    }
  };
  copy(store);
  const addFile = (bytes, type) => {
    rawCheck(Buffer.isBuffer(bytes) || bytes instanceof Uint8Array, `missing ${type} source`);
    rawCheck(bytes.length <= RAW_DECODED_LIMITS[type], `decoded budget ${type}`);
    rawCheck(process.memoryUsage().rss <= 1536 * 1024 ** 2, 'producer RSS budget');
    bytes = Buffer.from(bytes); const full = sha256(bytes), h = full.slice(0, 16), rel = rawPath(h, type);
    rawCheck(!hashes.has(h) || hashes.get(h) === full, 'truncated SHA collision'); hashes.set(h, full);
    if (rawFiles.has(rel)) return rawFiles.get(rel);
    const encoded = encode(bytes);
    if (type === 'spr' && encoded.length > 524288) { deferred.push({ rel, sha256: full, enc: encoded.length }); rawFiles.set(rel, null); return null; }
    rawCheck(type === 'pal' ? bytes.length === RAW_DECODED_LIMITS.pal : bytes.length >= 6 && bytes.toString('ascii', 0, 2) === (type === 'spr' ? 'SP' : 'AC'), `invalid ${type} source`);
    put(rel, encoded, rawEncodedLimit(h, type)); const info = { h, enc: encoded.length }; rawFiles.set(rel, info); return info;
  };
  for (const input of assets) {
    const asset = input.load ? { ...input, ...input.load() } : input;
    const s = addFile(asset.spr, 'spr'); if (!s) continue;
    const a = addFile(asset.act, 'act');
    const value = { s: s.h, se: s.enc, a: a.h, ae: a.enc, ...(asset.key.startsWith('r') && asset.family.startsWith('js-') ? { spr: asset.sprKind, topLayer: asset.topLayer ?? 0 } : {}) };
    const items = families.get(asset.family) ?? new Map(); families.set(asset.family, items);
    const add = (key, value, sort) => {
      rawCheck(!items.has(key) || JSON.stringify(items.get(key).value) === JSON.stringify(value), `conflicting identity ${asset.family}:${key}`);
      items.set(key, { key, value, sort });
    };
    add(asset.key, value, asset.sort ?? asset.key);
    if (asset.palette) {
      const p = addFile(asset.palette, 'pal'); rawCheck(Number.isSafeInteger(asset.color) && asset.color > 0, 'palette color');
      add(asset.family.startsWith('js-') ? `p${asset.color}` : `${asset.key}-p${asset.color}`, { p: p.h, e: p.enc }, (asset.sort ?? asset.key) + asset.color);
    }
  }
  const raw = [];
  for (const [family, map] of [...families].sort(([a], [b]) => a < b ? -1 : 1)) {
    const items = [...map.values()].sort((a, b) => a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : a.key < b.key ? -1 : 1);
    const doc = list => ({ schema: RAW_SCHEMA, family, entries: Object.fromEntries(list.map(i => [i.key, i.value])) });
    let open = [], ratio = 0.5;
    const flush = () => {
      if (!open.length) return;
      const shard = doc(open), bytes = Buffer.from(JSON.stringify(shard)), rel = `shard/r-${family}.${sha256(bytes).slice(0, 16)}.json`;
      const keys = Object.keys(shard.entries), descriptor = [rel, keys[0], keys.at(-1)];
      const descriptors = validateRawDescriptors({ schema: 'ro-appearance-root-v3', raw: [descriptor] });
      validateRawShard(shard, descriptors.get(rel)); put(rel, encode(bytes), 8192); raw.push(descriptor); open = [];
    };
    for (const item of items) {
      if (open.length) { const bytes = Buffer.from(JSON.stringify(doc([...open, item]))); if (bytes.length * ratio > 6500) { const length = encode(bytes).length; ratio = length / bytes.length; if (length > 7900) flush(); } }
      open.push(item);
    }
    flush();
  }
  const root = { ...base, schema: 'ro-appearance-root-v3', raw };
  validateRawDescriptors(root);
  const bytes = Buffer.from(JSON.stringify(root)), rootRel = `root.${sha256(bytes).slice(0, 16)}.json`;
  put(rootRel, encode(bytes), 16384);
  for (const entry of readdirSync(out, { recursive: true, withFileTypes: true })) {
    rawCheck(!entry.isSymbolicLink(), 'output symlink forbidden');
    if (entry.isFile()) {
      const rel = join(entry.parentPath, entry.name).slice(resolve(out).length + 1).replaceAll('\\', '/');
      rawCheck(rel.endsWith('.br') && paths.has(rel.slice(0, -3)), `unaccounted output file ${rel}`);
    }
  }
  return { rootRel, state, deferred, rawShards: raw.length };
}
