// Independent reference reader for the hat-effect generation (ro-hatfx-root-v1). Same rules as A0's reader:
// strict schemas, hash/size/accounting checks, and NO object-to-object dependencies (everything an id needs is listed in its shard
// entry, so a consumer fetches shard -> objects in two waves). It has no cache/LRU/fetch policy; that is runtime work (W2).
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { decodeStoredContent, parsePack } from './ro-appearance-consumer.mjs';
import { parseRfx } from './ro-hateffect-str.mjs';
import { parseRtx, accountedBytes } from './ro-hateffect-texture.mjs';

const LIMITS = Object.freeze({ rfxEncMax: 262144, rtxEncMax: 524288, sprEncMax: 524288, objDecMax: 8388608, shardEncMax: 8192, rootEncMax: 16384, dimMax: 1024 });
const COMMON = ['pos', 'posX', 'before', 'head', 'ignoreRiding', 'adjPos', 'adjSize', 'doramY'];
const EFFECT_KEYS = ['file', 'repeat', 'attached', 'head', 'before', 'yOffset'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const own = (value, key) => Object.hasOwn(value, key);
function check(condition, message) { if (!condition) throw new Error(`HatFx: ${message}`); }
function record(value, label) { check(value !== null && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`); return value; }
function keys(value, required, label) {
  record(value, label);
  check(required.every(k => own(value, k)) && Object.keys(value).every(k => required.includes(k)), `${label} fields (dependencies are not allowed)`);
}
const integer = (value, min, max, label) => check(Number.isSafeInteger(value) && value >= min && value <= max, `${label} out of range`);

async function stored(store, rel, encodedMax) {
  check(/^[a-zA-Z0-9_./-]+$/.test(rel) && rel.split('/').every(p => p && p !== '.' && p !== '..'), 'unsafe store path');
  const base = resolve(store), file = resolve(base, `${rel}.br`);
  check(file.startsWith(base + sep), 'store path escapes root');
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat();
    check(stat.isFile(), `not a stored file ${rel}`);
    integer(stat.size, 1, encodedMax, `encoded budget ${rel}`);
    const encoded = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < encoded.length) {
      const { bytesRead } = await handle.read(encoded, offset, encoded.length - offset, offset);
      check(bytesRead > 0, `truncated stored file ${rel}`); offset += bytesRead;
    }
    check((await handle.read(Buffer.alloc(1), 0, 1, offset)).bytesRead === 0, `stored file changed ${rel}`);
    return { bytes: decodeStoredContent(encoded, 64 * 1024 * 1024), encodedLength: encoded.length };
  } finally { await handle.close(); }
}
function parseJson(bytes, label) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error(`HatFx: invalid ${label} UTF-8/JSON`); }
}
function relHash(rel, pattern) {
  const match = pattern.exec(rel); check(match, `invalid path ${rel}`); return match[1];
}
const ROOT_RE = /^root\.([0-9a-f]{16})\.json$/, SHARD_RE = /^shard\/hatfx\.([0-9a-f]{16})\.json$/;
const OBJ_RE = { str: /^obj\/([0-9a-f]{16})\.rfx$/, tex: /^obj\/([0-9a-f]{16})\.rtx$/, pack: /^obj\/([0-9a-f]{16})\.rap$/ };
const objRel = (kind, h) => `obj/${h}.${{ str: 'rfx', tex: 'rtx', pack: 'rap' }[kind]}`;

function ref(row, kind, encMax) {
  check(Array.isArray(row) && row.length === 3 && /^[0-9a-f]{16}$/.test(row[0]), `${kind} reference`);
  integer(row[1], 1, encMax, `${kind} enc`); integer(row[2], 0, LIMITS.objDecMax, `${kind} dec`);
  return { kind, rel: objRel(kind, row[0]), enc: row[1], dec: row[2] };
}

/** Validate one shard entry and return the complete, flat object list it needs. */
export function entryRefs(id, entry) {
  record(entry, `entry ${id}`);
  check(entry.kind === 'str' || entry.kind === 'spr', `entry ${id} kind`);
  keys(entry, ['kind', ...COMMON, ...(entry.kind === 'str' ? ['str', 'tex'] : ['effect', 'pack'])], `entry ${id}`);
  for (const k of ['pos', 'posX', 'doramY']) check(typeof entry[k] === 'number' && Number.isFinite(entry[k]), `entry ${id}.${k}`);
  for (const k of ['before', 'head', 'ignoreRiding', 'adjPos', 'adjSize']) check(typeof entry[k] === 'boolean', `entry ${id}.${k}`);
  if (entry.kind === 'spr') {
    keys(entry.effect, EFFECT_KEYS, `entry ${id}.effect`);
    check(typeof entry.effect.file === 'string' && /^[a-z0-9_]+(?:\/[a-z0-9_]+)*$/.test(entry.effect.file), `entry ${id}.effect.file`);
    for (const k of ['repeat', 'attached', 'head', 'before']) check(typeof entry.effect[k] === 'boolean', `entry ${id}.effect.${k}`);
    check(Number.isFinite(entry.effect.yOffset), `entry ${id}.effect.yOffset`);
    return [ref(entry.pack, 'pack', LIMITS.sprEncMax)];
  }
  check(Array.isArray(entry.tex) && entry.tex.length <= 128 * 256, `entry ${id}.tex`);
  return [ref(entry.str, 'str', LIMITS.rfxEncMax), ...entry.tex.map(row => ref(row, 'tex', LIMITS.rtxEncMax))];
}

export async function readHatEffects(store, rootRel, { expectedRoot = rootRel, ids } = {}) {
  check(rootRel === expectedRoot, 'root generation mismatch');
  relHash(rootRel, ROOT_RE);
  const rootFile = await stored(store, rootRel, LIMITS.rootEncMax);
  check(relHash(rootRel, ROOT_RE) === hash(rootFile.bytes).slice(0, 16), `hash mismatch ${rootRel}`);
  const root = parseJson(rootFile.bytes, 'root');
  keys(root, ['schema', 'assetSet', 'client', 'generator', 'limits', 'shards'], 'root');
  check(root.schema === 'ro-hatfx-root-v1' && root.generator === 'ro-hatfx-gen-v1', 'root schema/generator mismatch');
  check(/^[0-9a-f]{64}$/.test(root.assetSet) && /^[0-9a-f]{64}$/.test(root.client), 'invalid assetSet/client fingerprint');
  keys(root.limits, Object.keys(LIMITS), 'limits');
  for (const [k, v] of Object.entries(LIMITS)) check(root.limits[k] === v, `limits.${k} mismatch`);
  keys(root.shards, ['hatfx'], 'root.shards');
  const shardRel = root.shards.hatfx, match = typeof shardRel === 'string' ? SHARD_RE.exec(shardRel) : null;
  check(match, 'invalid shard path');
  const all = new Set([shardRel]), accounting = new Map(), entries = new Map(), shards = new Map();
  {
    const file = await stored(store, shardRel, LIMITS.shardEncMax);
    check(match[1] === hash(file.bytes).slice(0, 16), `hash mismatch ${shardRel}`);
    const shard = parseJson(file.bytes, 'shard');
    keys(shard, ['schema', 'kind', 'entries'], 'shard');
    check(shard.schema === 'ro-hatfx-shard-v1' && shard.kind === 'hatfx', 'shard schema/kind mismatch');
    shards.set(shardRel, shard);
    record(shard.entries, 'entries');
    for (const [key, entry] of Object.entries(shard.entries)) {
      check(/^[1-9][0-9]*$/.test(key) && Number(key) <= 65535, 'entry id'); const id = Number(key);
      const refs = entryRefs(id, entry);
      entries.set(id, { entry, refs });
      for (const r of refs) {
        all.add(r.rel);
        const old = accounting.get(r.rel);
        check(!old || (old.enc === r.enc && old.dec === r.dec && old.kind === r.kind), 'conflicting object accounting');
        accounting.set(r.rel, r);
      }
    }
    check(entries.size > 0, 'empty shard');
  }
  check(root.assetSet === hash([...all].sort().join('\n')), 'assetSet mismatch');
  const wanted = ids === undefined ? [...entries.keys()] : ids;
  const objects = new Map();
  let decodedBytes = 0;
  for (const id of wanted) {
    const item = entries.get(id); check(item, `hat effect ${id} not in generation`);
    for (const r of item.refs) {
      if (objects.has(r.rel)) continue;
      const file = await stored(store, r.rel, r.kind === 'str' ? LIMITS.rfxEncMax : LIMITS.rtxEncMax);
      check(file.encodedLength === r.enc, 'object enc does not match actual Brotli bytes');
      check(relHash(r.rel, OBJ_RE[r.kind]) === hash(file.bytes).slice(0, 16), `hash mismatch ${r.rel}`);
      let parsed, dec;
      if (r.kind === 'str') { parsed = parseRfx(file.bytes); dec = file.bytes.length; }
      else if (r.kind === 'tex') { parsed = parseRtx(file.bytes); dec = accountedBytes(parsed.width, parsed.height); }
      else {
        parsed = parsePack(file.bytes); dec = parsed.dec;
        const groups = Object.keys(parsed.meta.groups);
        check(parsed.meta.v === 2 && parsed.meta.dir === 0 && groups.length === 1 && groups[0] === 'stand', 'effect pack must be a single stand|0 action');
      }
      check(dec === r.dec, 'object dec does not match actual size'); decodedBytes += dec;
      objects.set(r.rel, parsed);
    }
    if (item.entry.kind === 'str') {
      const [first, ...tex] = item.refs, meta = objects.get(first.rel);
      check(meta.textures.length === tex.length, `entry ${id}: texture list does not match the animation`);
    }
  }
  return { root, shards, entries: new Map([...entries].map(([id, v]) => [id, v.entry])), objects, decodedBytes };
}
