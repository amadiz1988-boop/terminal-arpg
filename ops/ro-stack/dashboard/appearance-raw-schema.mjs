// R3 wire contract. Pure validation/resolution; usable independently of the Node store reader.
export const RAW_SCHEMA = 'ro-appearance-raw-shard-v1';
// Decoded original-file bounds, shared by HTTP, parser, runtime and Node pipeline.
const RAW_BINARY_BYTES = 8 * 1048576;
export const RAW_DECODED_LIMITS = Object.freeze({spr:RAW_BINARY_BYTES,act:RAW_BINARY_BYTES,pal:1024});
export const RAW_SPR_EXCEPTIONS = Object.freeze({
  '2e95872daa2cece1': 483980, '923c41ff57070c04': 413129,
  'b867a039ce150e6f': 303797, '578d0a27d4c0fc72': 304042,
});
const h16 = /^[0-9a-f]{16}$/;
function noControls(value) { for (const c of value) if (c.charCodeAt(0) < 32) return false; return true; }
const familyPattern = /^(?:js-[a-z0-9_-]+-(?:male|female)|hair|head|(?:weapon|shield|trail)-[a-z0-9_-]+-(?:male|female))$/;
export function rawCheck(ok, message) { if (!ok) throw Error(`Appearance raw: ${message}`); }
function fields(value, required, optional = []) {
  rawCheck(value && typeof value === 'object' && !Array.isArray(value), 'expected record');
  rawCheck(required.every(k => Object.hasOwn(value, k)) && Object.keys(value).every(k => [...required, ...optional].includes(k)), 'entry fields');
}
export function rawPath(hash, type) {
  rawCheck(typeof hash === 'string' && h16.test(hash) && ['spr', 'act', 'pal'].includes(type), 'invalid raw identity');
  return `raw/${hash}.${type}`;
}
export function rawEncodedLimit(hash, type) { return type === 'spr' && Object.hasOwn(RAW_SPR_EXCEPTIONS, hash) ? 524288 : 262144; }
export function rawShardFamily(rel) {
  const match = /^shard\/r-(.+)\.([0-9a-f]{16})\.json$/.exec(rel);
  rawCheck(match && familyPattern.test(match[1]), 'invalid raw shard path');
  return match[1];
}
export function validateRawDescriptors(root) {
  rawCheck(root.schema === 'ro-appearance-root-v3' && Array.isArray(root.raw) && root.raw.length > 0 && root.raw.length <= 1024, 'v3 raw descriptors');
  const result = new Map();
  for (const row of root.raw) {
    rawCheck(Array.isArray(row) && row.length === 3, 'raw descriptor tuple');
    const [rel, lo, hi] = row; rawCheck(typeof rel === 'string', 'raw descriptor path');
    const family = rawShardFamily(rel);
    rawCheck(typeof lo === 'string' && lo.length > 0 && typeof hi === 'string' && hi.length > 0, 'raw descriptor endpoints');
    rawCheck(!result.has(rel), 'duplicate raw descriptor'); result.set(rel, { family, lo, hi });
  }
  return result;
}
export function validateRawShard(shard, descriptor) {
  fields(shard, ['schema', 'family', 'entries']);
  rawCheck(shard.schema === RAW_SCHEMA && shard.family === descriptor.family, 'shard schema/family mismatch');
  const entries = shard.entries; rawCheck(entries && typeof entries === 'object' && !Array.isArray(entries), 'shard entries');
  const keys = Object.keys(entries);
  // Endpoints are in producer's numeric/name ordering, NOT lexical range bounds.
  rawCheck(keys.length > 0 && keys[0] === descriptor.lo && keys.at(-1) === descriptor.hi, 'shard endpoint mismatch');
  const refs = [];
  for (const [key, entry] of Object.entries(entries)) {
    const js = shard.family.startsWith('js-'), hair = shard.family === 'hair', head = shard.family === 'head';
    const palette = js ? /^p[1-9][0-9]*$/.test(key) : hair && /^[1-9][0-9]*-(male|female)-p[1-9][0-9]*$/.test(key);
    rawCheck(js ? key === 'body' || /^r[1-9][0-9]*$/.test(key) || palette
      : hair || head ? /^[1-9][0-9]*-(male|female)$/.test(key) || palette : key.length > 0 && key.length <= 256 && !key.includes('/') && !key.includes('\\') && noControls(key), 'invalid raw entry key');
    const robe = js && key.startsWith('r');
    fields(entry, palette ? ['p', 'e'] : ['s', 'se', 'a', 'ae'], robe ? ['spr', 'topLayer'] : []);
    if (robe) rawCheck(['job', 'shared'].includes(entry.spr) && Number.isSafeInteger(entry.topLayer) && entry.topLayer >= 0, 'robe metadata');
    for (const [h, size, type] of palette ? [['p', 'e', 'pal']] : [['s', 'se', 'spr'], ['a', 'ae', 'act']]) {
      const rel = rawPath(entry[h], type), enc = entry[size];
      rawCheck(Number.isSafeInteger(enc) && enc > 0 && enc <= rawEncodedLimit(entry[h], type), `encoded budget ${rel}`);
      if (enc > 262144) rawCheck(enc === RAW_SPR_EXCEPTIONS[entry[h]], 'SPR exception accounting');
      refs.push({ rel, enc, type });
    }
  }
  return refs;
}

/** Need identities: body/robe use normalized job; hair/head use physical id; equipment uses exact upstream suffix name. */
export function rawIdentity(need) {
  const { kind, job, sex, id, name, color = 0 } = need;
  rawCheck(['male', 'female'].includes(sex), 'invalid sex');
  rawCheck(Number.isSafeInteger(color) && color >= 0, 'invalid color');
  rawCheck(['body', 'hair', 'head', 'robe', 'weapon', 'shield', 'weapon_trail'].includes(kind), 'invalid kind');
  if (['body', 'robe', 'weapon', 'shield', 'weapon_trail'].includes(kind)) rawCheck(typeof job === 'string' && /^[a-z0-9_-]+$/.test(job), 'invalid job');
  if (['hair', 'head', 'robe'].includes(kind)) rawCheck(Number.isSafeInteger(id) && id > 0, 'invalid id');
  if (['weapon', 'shield', 'weapon_trail'].includes(kind)) rawCheck(typeof name === 'string' && name.length > 0, 'equipment requires upstream suffix name');
  const family = kind === 'body' || kind === 'robe' ? `js-${job}-${sex}` : kind === 'hair' || kind === 'head' ? kind : `${kind === 'weapon_trail' ? 'trail' : kind}-${job}-${sex}`;
  const key = kind === 'body' ? 'body' : kind === 'robe' ? `r${id}` : kind === 'hair' || kind === 'head' ? `${id}-${sex}` : name;
  return { family, key, kind, color };
}

/** Route only matching family/range shards. Hair/head endpoints use numeric physical IDs, not lexical order. */
export function rawShardRelsFor(root, need) {
  const { family } = rawIdentity(need);
  return [...validateRawDescriptors(root)].filter(([, d]) => d.family === family
    && (!['hair', 'head'].includes(family) || Number(d.lo.split('-')[0]) <= need.id && Number(d.hi.split('-')[0]) >= need.id)).map(([rel]) => rel);
}
export function resolveRawReference(shards, need) {
  const { family, key, kind, color } = rawIdentity(need);
  const find = key => {
    const matches = [...shards.values()].filter(s => s.family === family && Object.hasOwn(s.entries, key));
    rawCheck(matches.length === 1, `missing/ambiguous entry ${family}:${key}`); return matches[0].entries[key];
  };
  const entry = find(key); let palette;
  if (color > 0) {
    rawCheck(kind === 'body' || kind === 'hair', 'palette only valid for body/hair');
    palette = find(kind === 'body' ? `p${color}` : `${key}-p${color}`);
  }
  return { family, key, entry, palette };
}
