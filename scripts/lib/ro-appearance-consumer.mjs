// Independent Node reference reader for ASSET-CONTRACT v1.1 + the 2026-10-29 r3 amendment.
// SPR interpretation follows roBrowser's Sprite loader; allocation is preceded by stricter validation.
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { TextDecoder } from 'node:util';
import { decodeSpr } from './ro-client-image.mjs';
import { robePass } from './ro-appearance-robe-policy.mjs';

export const LIMITS = Object.freeze({
  objEncMax: 262144, objDecMax: 8388608, framesMax: 2048, layersPerFrameMax: 64, dimMax: 1024,
});
const GROUPS = Object.freeze({ stand: 'S', walk: 'W', sit: 'D', attack: 'A', attack2: 'B', attack3: 'C' });
const PROFILE = {
  id: 'rbl-compat-1', groups: { stand: 0, walk: 8, sit: 16, attack: 40, attack2: 80, attack3: 88 },
  directions: 8, msPerTick: 25, robePass: 'dir3-5-front',
  order: ['headBack', 'robe:B', 'body', 'hair', 'headMid', 'headTop', 'headBottom', 'robe:F', 'weapon', 'shield'],
};
const ROOT_MAX = 16 * 1024, SHARD_MAX = 8 * 1024, SPRITE_SHARD_MAX = 32 * 1024, FIRST_PAINT_MAX = 64 * 1024;
const STORED_OUTPUT_MAX = 64 * 1024 * 1024, INDEX_OUTPUT_MAX = 4 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const own = (value, key) => Object.hasOwn(value, key);
function check(condition, message) { if (!condition) throw new Error(`Appearance: ${message}`); }
function checkMemoryBudget() {
  // Leave headroom below the task's 2 GiB process cap for one bounded Brotli/SPR decode.
  check(process.memoryUsage().rss <= 1536 * 1024 * 1024, 'reference reader memory budget exceeded');
}
function record(value, label) {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  return value;
}
function keys(value, required, optional = [], label = 'schema') {
  record(value, label);
  check(required.every((key) => own(value, key)), `${label} missing required field`);
  check(Object.keys(value).every((key) => required.includes(key) || optional.includes(key)), `${label} unexpected field (dependencies are not allowed)`);
}
function integer(value, min, max, label) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, `${label} out of range`);
}
function limitsPolicy(value = LIMITS, complete = false) {
  record(value, 'limits');
  check(Object.keys(value).every((key) => own(LIMITS, key)), 'unknown limit');
  const limits = { ...LIMITS, ...value };
  for (const [key, max] of Object.entries(LIMITS)) {
    if (complete) check(own(value, key), `missing limit ${key}`);
    integer(limits[key], 1, max, `limits.${key}`);
  }
  return limits;
}
function json(bytes, label) {
  try { return JSON.parse(utf8.decode(bytes)); }
  catch (error) { throw new Error(`Appearance: invalid ${label} UTF-8/JSON`, { cause: error }); }
}
function relativePath(rel) {
  check(typeof rel === 'string' && /^[a-zA-Z0-9_./-]+$/.test(rel)
    && !rel.startsWith('/') && rel.split('/').every((part) => part && part !== '.' && part !== '..'), 'unsafe store path');
  return rel;
}
function pathKind(rel, kind) {
  relativePath(rel);
  const patterns = {
    root: /^root\.([0-9a-f]{16})\.json$/,
    shard: /^shard\/(?:js-[a-z0-9_-]+-(?:male|female)|(?:hair|head)-[0-9]+-[0-9]+|(?:weapon|shield)-[a-z0-9_-]+-(?:male|female))\.([0-9a-f]{16})\.json$/,
    obj: /^obj\/([0-9a-f]{16})\.rap$/,
  };
  const match = patterns[kind].exec(rel);
  check(match, `invalid ${kind} path ${rel}`);
  return match[1];
}
function contentHash(rel, bytes, kind) {
  check(pathKind(rel, kind) === hash(bytes).slice(0, 16), `hash mismatch ${rel}`);
}

/** Decode a stored Brotli representation, bounded before allocating the output. */
export function decodeStoredContent(encoded, maxOutputLength = STORED_OUTPUT_MAX) {
  checkMemoryBudget();
  integer(maxOutputLength, 1, STORED_OUTPUT_MAX, 'maxOutputLength');
  check(Buffer.isBuffer(encoded) || encoded instanceof Uint8Array, 'encoded content must be bytes');
  return brotliDecompressSync(encoded, { maxOutputLength });
}

async function stored(store, rel, encodedMax, outputMax) {
  relativePath(rel);
  const base = resolve(store), file = resolve(base, `${rel}.br`);
  check(file.startsWith(`${base}${sep}`), 'store path escapes root');
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat();
    check(stat.isFile(), `not a stored file ${rel}`);
    integer(stat.size, 1, encodedMax, `encoded budget ${rel}`);
    // Read at most the approved length, even if the file grows after stat().
    const encoded = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < encoded.length) {
      const { bytesRead } = await handle.read(encoded, offset, encoded.length - offset, offset);
      check(bytesRead > 0, `truncated stored file ${rel}`);
      offset += bytesRead;
    }
    const extra = Buffer.alloc(1);
    check((await handle.read(extra, 0, 1, offset)).bytesRead === 0, `stored file changed ${rel}`);
    return { bytes: decodeStoredContent(encoded, outputMax), encodedLength: encoded.length };
  } finally { await handle.close(); }
}

/** Read ONLY rel + '.br'; identity and gzip files are never consulted. */
export async function readStoreBytes(store, rel) {
  const file = await stored(store, rel, 524288, STORED_OUTPUT_MAX);
  if (file.encodedLength > LIMITS.objEncMax) check(parsePack(file.bytes).meta.v === 2, 'encoded object budget exceeded');
  return file.bytes;
}

function validateSpr(bytes, limits) {
  check(bytes.length >= 8 && bytes[0] === 0x53 && bytes[1] === 0x50
    && bytes[2] === 1 && bytes[3] === 2, 'SPR must be v2.1');
  const indexedCount = bytes.readUInt16LE(4), rgbaCount = bytes.readUInt16LE(6);
  integer(indexedCount + rgbaCount, 0, limits.framesMax, 'SPR frame count');
  let offset = 8, dec = 0;
  const end = indexedCount > 0 ? bytes.length - 1024 : bytes.length;
  check(end >= offset, 'SPR missing palette');
  const need = (size) => check(offset + size <= end, 'SPR frame exceeds palette boundary');
  for (let i = 0; i < indexedCount + rgbaCount; i += 1) {
    need(4);
    const width = i < indexedCount ? bytes.readUInt16LE(offset) : bytes.readInt16LE(offset);
    const height = i < indexedCount ? bytes.readUInt16LE(offset + 2) : bytes.readInt16LE(offset + 2);
    offset += 4;
    integer(width, 1, limits.dimMax, 'SPR width');
    integer(height, 1, limits.dimMax, 'SPR height');
    const pixels = width * height;
    dec += pixels * 4;
    check(dec <= limits.objDecMax, 'decoded object budget exceeded');
    if (i >= indexedCount) { need(pixels * 4); offset += pixels * 4; continue; }
    need(2);
    const length = bytes.readUInt16LE(offset); offset += 2;
    need(length);
    const rleEnd = offset + length;
    let produced = 0;
    while (offset < rleEnd) {
      const value = bytes[offset++];
      let count = 1;
      if (value === 0) {
        check(offset < rleEnd, 'SPR incomplete RLE run');
        const run = bytes[offset++];
        count = run === 0 ? 2 : run; // Official 0,0 encodes two transparent pixels.
      }
      produced += count;
      check(produced <= pixels, 'SPR RLE pixel overrun');
    }
    check(produced === pixels, 'SPR RLE pixel count mismatch');
  }
  check(offset === end || (indexedCount === 0 && bytes.length - offset <= 1024), 'SPR trailing bytes or misplaced palette');
  return { indexedCount, rgbaCount, dec };
}

function validateMeta(meta, limits, counts) {
  const directional = meta.v === 2;
  if (directional) keys(meta, ['v', 'group', 'dir', 'groups'], [], 'pack meta');
  else keys(meta, ['v', 'groups'], [], 'pack meta');
  check(meta.v === 1 || directional, 'pack meta version mismatch');
  record(meta.groups, 'meta.groups');
  const names = Object.keys(meta.groups);
  check(names.length > 0 && names.every((name) => own(GROUPS, name)), 'invalid action groups');
  if (directional) {
    integer(meta.dir, 0, 7, 'direction');
    check(names.length === 1 && names[0] === meta.group, 'direction pack group mismatch');
  }
  let frames = 0;
  for (const group of Object.values(meta.groups)) {
    keys(group, ['d'], [], 'action group');
    check(Array.isArray(group.d) && group.d.length === (directional ? 1 : 8), 'action group direction count mismatch');
    for (const direction of group.d) {
      keys(direction, ['iv', 'f'], [], 'direction');
      check(Number.isFinite(direction.iv) && direction.iv > 0, 'invalid interval iv');
      check(Array.isArray(direction.f) && direction.f.length > 0, 'invalid action frames');
      frames += direction.f.length;
      check(frames <= limits.framesMax, 'action frame budget exceeded');
      for (const frame of direction.f) {
        keys(frame, ['l', 'a'], ['s'], 'action frame');
        check(Array.isArray(frame.l) && frame.l.length <= limits.layersPerFrameMax, 'layer budget exceeded');
        if (own(frame, 's')) integer(frame.s, 0, frame.l.length, 'marker s');
        check(frame.a === null || (Array.isArray(frame.a) && frame.a.length === 2
          && frame.a.every(Number.isSafeInteger)), 'invalid anchor a');
        for (const layer of frame.l) {
          check(Array.isArray(layer) && (layer.length === 8 || layer.length === 9), 'invalid layer tuple');
          const [idx, type, x, y, mir, sx, sy, rot, color] = layer;
          integer(type, 0, 1, 'sprite type');
          integer(idx, 0, (type === 0 ? counts.indexedCount : counts.rgbaCount) - 1, 'sprite index');
          check([x, y, rot].every(Number.isSafeInteger), 'invalid layer position/rotation');
          check((mir === 0 || mir === 1) && Number.isFinite(sx) && Number.isFinite(sy), 'invalid layer transform');
          if (layer.length === 9) check(Array.isArray(color) && color.length === 4
            && color.every((channel) => Number.isInteger(channel) && channel >= 0 && channel <= 255), 'invalid layer color');
        }
      }
    }
  }
}

/** Validate RAP1 metadata and the complete SPR stream BEFORE calling the shared decoder. */
export function parsePack(input, policy = LIMITS) {
  checkMemoryBudget();
  const limits = limitsPolicy(policy);
  check(Buffer.isBuffer(input) || input instanceof Uint8Array, 'pack must be bytes');
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  check(bytes.length <= STORED_OUTPUT_MAX && bytes.length >= 8 && bytes.subarray(0, 4).equals(Buffer.from('RAP1')), 'invalid RAP1 header');
  const jsonLength = bytes.readUInt32LE(4);
  check(jsonLength > 0 && jsonLength <= bytes.length - 8 - 8, 'RAP1 jsonLen exceeds pack');
  const meta = json(bytes.subarray(8, 8 + jsonLength), 'pack metadata');
  const sprBytes = bytes.subarray(8 + jsonLength);
  const counts = validateSpr(sprBytes, limits);
  validateMeta(meta, limits, counts);
  // #281's shared decoder has an unconditional whole-file >=1024 check. With no indexed
  // frames the palette is never used; pad only its private input for tiny RGBA-only streams.
  const decodeBytes = counts.indexedCount === 0 && sprBytes.length < 1024 ? Buffer.concat([sprBytes, Buffer.alloc(1024)]) : sprBytes;
  return { meta, sprite: decodeSpr(decodeBytes), dec: counts.dec };
}

function equalShape(actual, expected, label) {
  if (Array.isArray(expected)) {
    check(Array.isArray(actual) && actual.length === expected.length, `${label} mismatch`);
    expected.forEach((value, i) => equalShape(actual[i], value, label));
  } else if (expected !== null && typeof expected === 'object') {
    keys(actual, Object.keys(expected), [], label);
    for (const key of Object.keys(expected)) equalShape(actual[key], expected[key], label);
  } else check(actual === expected, `${label} mismatch`);
}
function numericKey(key, label) { check(/^(0|[1-9][0-9]*)$/.test(key) && Number.isSafeInteger(Number(key)), `invalid ${label} key`); }
function range(value, label) {
  check(Array.isArray(value) && value.length === 2, `invalid ${label} range`);
  integer(value[0], 1, Number.MAX_SAFE_INTEGER, `${label} lo`);
  integer(value[1], value[0], Number.MAX_SAFE_INTEGER, `${label} hi`);
}
function rootDescriptors(root) {
  const rawV3 = root.schema === 'ro-appearance-root-v3';
  keys(root, ['schema', 'assetSet', 'client', 'generator', 'profile', 'jobs', 'jobMap', 'hairMap', 'shards', 'limits', ...(rawV3 ? ['raw'] : [])], [], 'root');
  check(['ro-appearance-root-v1', 'ro-appearance-root-v2', 'ro-appearance-root-v3'].includes(root.schema) && root.generator === 'ro-appearance-gen-v1', 'root schema/generator mismatch');
  if (rawV3) check(Array.isArray(root.raw) && root.raw.length > 0, 'v3 raw descriptors required');
  check(/^[0-9a-f]{64}$/.test(root.assetSet) && /^[0-9a-f]{64}$/.test(root.client), 'invalid assetSet/client fingerprint');
  equalShape(root.profile, PROFILE, 'profile');
  limitsPolicy(root.limits, true);
  check(Array.isArray(root.jobs) && new Set(root.jobs).size === root.jobs.length
    && root.jobs.every((job) => typeof job === 'string' && /^[a-z0-9_-]+$/.test(job)), 'invalid jobs');
  record(root.jobMap, 'jobMap'); record(root.hairMap, 'hairMap');
  for (const [id, job] of Object.entries(root.jobMap)) {
    numericKey(id, 'jobMap'); check(typeof job === 'string' && /^[a-z0-9_-]+$/.test(job), 'invalid jobMap value');
  }
  const validateHairMap = table => {
    record(table, 'hairMap table');
    for (const [id, style] of Object.entries(table)) { numericKey(id, 'hairMap'); integer(style, 1, Number.MAX_SAFE_INTEGER, 'hairMap style'); }
  };
  if (root.schema !== 'ro-appearance-root-v1') {
    keys(root.hairMap, ['M', 'F'], [], 'hairMap');
    for (const table of Object.values(root.hairMap)) validateHairMap(table);
  } else validateHairMap(root.hairMap);
  keys(root.shards, ['jobsex', 'hair', 'head', 'weapon', 'shield'], [], 'root.shards');
  record(root.shards.jobsex, 'jobsex shards');
  const descriptors = new Map();
  const add = (rel, descriptor) => {
    pathKind(rel, 'shard'); check(!descriptors.has(rel), 'duplicate shard path');
    descriptors.set(rel, descriptor);
  };
  for (const [key, rel] of Object.entries(root.shards.jobsex)) {
    check(/^[a-z0-9_-]+-(male|female)$/.test(key), 'invalid jobsex key');
    check(rel.startsWith(`shard/js-${key}.`), 'jobsex shard path/key mismatch');
    add(rel, { kind: 'jobsex', key });
  }
  for (const kind of ['hair', 'head']) {
    check(Array.isArray(root.shards[kind]), `invalid ${kind} shard list`);
    let last = 0;
    for (const entry of root.shards[kind]) {
      check(Array.isArray(entry) && entry.length === 3, 'invalid shard descriptor');
      const [rel, lo, hi] = entry; range([lo, hi], kind);
      check(lo > last, 'overlapping/unsorted shard ranges'); last = hi;
      check(typeof rel === 'string' && rel.startsWith(`shard/${kind}-${lo}-${hi}.`), 'shard path/range mismatch');
      add(rel, { kind, range: [lo, hi] });
    }
  }
  // U4d: weapon/shield shards are keyed by sprite directory + class + sex; null = a pack without that family.
  for (const kind of ['weapon', 'shield']) {
    if (root.shards[kind] === null) continue;
    for (const [key, rel] of Object.entries(record(root.shards[kind], `${kind} shards`))) {
      check(/^[a-z0-9_-]+-(male|female)$/.test(key) && typeof rel === 'string' && rel.startsWith(`shard/${kind}-${key}.`), `${kind} shard path/key mismatch`);
      add(rel, { kind, key });
    }
  }
  return descriptors;
}

/** Resolve only an explicit G1 look identity; never shift IDs or fall back to another style. */
export function lookupHairStyle(root, sex, lookId) {
  check(sex === 'male' || sex === 'female', 'invalid hair sex');
  integer(lookId, 0, Number.MAX_SAFE_INTEGER, 'hair lookId');
  rootDescriptors(root);
  const table = root.schema !== 'ro-appearance-root-v1' ? root.hairMap[sex === 'male' ? 'M' : 'F'] : root.hairMap;
  return own(table, lookId) ? table[lookId] : undefined;
}

function shardReferences(shard, descriptor, limits) {
  const { kind } = descriptor, sprites = kind === 'weapon' || kind === 'shield';
  keys(shard, kind === 'jobsex' ? ['schema', 'kind', 'key', 'body', 'robe'] : sprites ? ['schema', 'kind', 'key', 'entries'] : ['schema', 'kind', 'range', 'entries'], [], 'shard');
  check(shard.schema === 'ro-appearance-shard-v1' && shard.kind === kind, 'shard schema/kind mismatch');
  if (kind === 'jobsex' || sprites) check(shard.key === descriptor.key, 'shard key mismatch');
  else equalShape(shard.range, descriptor.range, 'shard range');
  const references = [];
  const ref = (entry, type, action) => {
    const extras = type === 'robe' ? ['groups', 'spr', 'pass', 'topLayer'] : type === 'head' ? ['groups'] : [];
    record(entry, 'object reference');
    const split = own(entry, 'objects');
    keys(entry, [...(split ? ['objects'] : ['obj', 'enc', 'dec']), ...extras], [], 'object reference');
    let names = [action];
    if (extras.includes('groups')) {
      check(typeof entry.groups === 'string' && /^(?:S?W?D?A?B?C?)$/.test(entry.groups) && entry.groups.length > 0, 'invalid groups flags');
      names = Object.keys(GROUPS).filter((group) => entry.groups.includes(GROUPS[group]));
    }
    if (type === 'robe') {
      check(entry.spr === 'job' || entry.spr === 'shared', 'invalid robe SPR source');
      integer(entry.topLayer, 0, 2147483647, 'robe topLayer');
      keys(entry.pass, names, [], 'robe pass');
      const [, job, sex] = /^(.*)-(male|female)$/.exec(shard.key);
      for (const [group, value] of Object.entries(entry.pass)) check(value === robePass(action, job, sex, group), 'robe pass mismatch');
    }
    const add = (value, groups, dir) => {
      pathKind(value.obj, 'obj');
      integer(value.enc, 1, dir === undefined ? limits.objEncMax : (limits.objEncMax === LIMITS.objEncMax ? 524288 : limits.objEncMax), 'object enc');
      integer(value.dec, 0, limits.objDecMax, 'object dec');
      references.push({ entry: value, names: groups, dir });
    };
    if (split && Object.keys(record(entry.objects, 'group objects')).some(key => key.includes('|'))) {
      const expected = names.flatMap(group => Object.keys(entry.objects).some(key => key.startsWith(`${group}|`))
        ? Array.from({ length: 8 }, (_, dir) => `${group}|${dir}`) : [group]);
      keys(entry.objects, expected, [], 'direction group objects');
      for (const key of expected) {
        const [group, dir] = key.split('|'), value = entry.objects[key];
        keys(value, ['obj', 'enc', 'dec'], [], 'direction group reference');
        add(value, [group], dir === undefined ? undefined : Number(dir));
      }
    } else if (split) {
      keys(entry.objects, names, [], 'group objects');
      for (const group of names) {
        const value = entry.objects[group];
        keys(value, ['obj', 'enc', 'dec'], [], 'group reference');
        add(value, [group]);
      }
    } else add(entry, names);
  };
  const colors = (value, type) => {
    record(value, `${type} colors`);
    for (const [color, actions] of Object.entries(value)) {
      numericKey(color, 'color'); record(actions, 'actions');
      for (const [action, entry] of Object.entries(actions)) {
        check(own(GROUPS, action), 'unknown action group'); ref(entry, type, action);
      }
    }
  };
  if (kind === 'jobsex') {
    colors(shard.body, 'body'); record(shard.robe, 'robe');
    for (const [view, entry] of Object.entries(shard.robe)) { numericKey(view, 'robe view'); ref(entry, 'robe', view); }
  } else if (sprites) {
    record(shard.entries, 'entries');
    for (const [id, actions] of Object.entries(shard.entries)) {
      check(/^[a-z0-9_-]+$/.test(id), 'invalid sprite id'); record(actions, 'sprite actions');
      for (const [action, entry] of Object.entries(actions)) { check(own(GROUPS, action), 'unknown action group'); ref(entry, kind, action); }
    }
  } else {
    record(shard.entries, 'entries');
    for (const [key, entry] of Object.entries(shard.entries)) {
      const match = kind === 'hair' ? /^([1-9][0-9]*)-(male|female)$/.exec(key) : /^([1-9][0-9]*)$/.exec(key);
      check(match && Number(match[1]) >= shard.range[0] && Number(match[1]) <= shard.range[1], 'entry outside shard range');
      if (kind === 'hair') colors(entry, 'hair');
      else {
        keys(entry, [], ['male', 'female'], 'head sexes');
        for (const reference of Object.values(entry)) ref(reference, 'head');
      }
    }
  }
  return references;
}

/** Validate the complete generation; decode only requested shards (all by default).
 * All shards are inspected to verify assetSet. Only explicit shardRels form a first-paint request.
 * This reference reader deliberately has no runtime cache, LRU, fetch, or fallback policy.
 */
export async function readAppearance(store, rootRel, { expectedRoot = rootRel, shardRels, raw = true, rawShardRels } = {}) {
  check(rootRel === expectedRoot, 'root generation mismatch');
  pathKind(rootRel, 'root');
  const rootFile = await stored(store, rootRel, ROOT_MAX, INDEX_OUTPUT_MAX);
  contentHash(rootRel, rootFile.bytes, 'root');
  const root = json(rootFile.bytes, 'root');
  const descriptors = rootDescriptors(root), limits = limitsPolicy(root.limits, true);
  check(shardRels === undefined || Array.isArray(shardRels), 'shardRels must be an array');
  const selected = new Set(shardRels ?? descriptors.keys());
  for (const rel of selected) check(descriptors.has(rel), 'requested shard not referenced by root');
  const shards = new Map(), allPaths = new Set(descriptors.keys()), selectedRefs = [];
  const identities = new Map();
  let firstPaintBytes = rootFile.encodedLength;
  for (const [rel, descriptor] of descriptors) {
    const file = await stored(store, rel, ['weapon', 'shield'].includes(descriptor.kind) ? SPRITE_SHARD_MAX : SHARD_MAX, INDEX_OUTPUT_MAX);
    contentHash(rel, file.bytes, 'shard');
    const shard = json(file.bytes, 'shard'), refs = shardReferences(shard, descriptor, limits);
    shards.set(rel, shard);
    if (selected.has(rel)) {
      firstPaintBytes += file.encodedLength;
      if (shardRels !== undefined) check(firstPaintBytes <= FIRST_PAINT_MAX, 'first-paint root + shards budget exceeds 64 KiB');
      selectedRefs.push(...refs);
    }
    for (const { entry } of refs) {
      allPaths.add(entry.obj);
      const old = identities.get(entry.obj);
      check(!old || (old.enc === entry.enc && old.dec === entry.dec), 'conflicting object accounting');
      identities.set(entry.obj, entry);
    }
  }
  check(root.assetSet === hash([...allPaths].sort().join('\n')), 'assetSet mismatch');
  const objects = new Map();
  let decodedBytes = 0;
  for (const { entry, names, dir } of selectedRefs) {
    if (!objects.has(entry.obj)) {
      const file = await stored(store, entry.obj, dir === undefined ? limits.objEncMax : (limits.objEncMax === LIMITS.objEncMax ? 524288 : limits.objEncMax), STORED_OUTPUT_MAX);
      check(file.encodedLength === entry.enc, 'object enc does not match actual Brotli bytes');
      contentHash(entry.obj, file.bytes, 'obj');
      const object = parsePack(file.bytes, limits);
      check(object.dec === entry.dec, 'object dec does not match actual pixel bytes');
      decodedBytes += object.dec;
      objects.set(entry.obj, object);
    }
    const actual = Object.keys(objects.get(entry.obj).meta.groups).sort();
    check(actual.length === names.length && actual.every((name, i) => name === [...names].sort()[i]), 'reference groups do not match pack');
    const meta = objects.get(entry.obj).meta;
    check(dir === undefined ? meta.v === 1 : meta.v === 2 && meta.dir === dir && meta.group === names[0], 'reference direction does not match pack');
  }
  const loaded = { root, shards, objects, decodedBytes };
  if (root.schema === 'ro-appearance-root-v3' && raw) {
    const { readRawAppearance } = await import('./ro-appearance-raw-consumer.mjs');
    return readRawAppearance(store, rootRel, { legacy: loaded, rawShardRels, indexEncodedLength: firstPaintBytes });
  }
  return loaded;
}
