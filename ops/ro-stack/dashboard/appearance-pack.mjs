import { validateRawDescriptors } from './appearance-raw-schema.mjs';

// Browser-neutral RAP1 validation. SPR cursor/RLE and RGBA layout follow RBL Sprite.js.
// No decoded pixel allocation occurs until the entire metadata and SPR stream are valid.
export const LIMITS = Object.freeze({ objEncMax: 262144, objDecMax: 8388608, framesMax: 2048, layersPerFrameMax: 64, dimMax: 1024 });
export const GROUPS = Object.freeze({ stand: 'S', walk: 'W', sit: 'D', attack: 'A', attack2: 'B', attack3: 'C' });
export const PROFILE = Object.freeze({ id: 'rbl-compat-1', groups: { stand: 0, walk: 8, sit: 16, attack: 40, attack2: 80, attack3: 88 }, directions: 8, msPerTick: 25,
  robePass: 'dir3-5-front', order: ['headBack', 'robe:B', 'body', 'hair', 'headMid', 'headTop', 'headBottom', 'robe:F', 'weapon', 'shield'] });
const own = (o, k) => Object.hasOwn(o, k);
export function check(ok, message) { if (!ok) throw new Error(`Appearance: ${message}`); }
function record(v) { check(v !== null && typeof v === 'object' && !Array.isArray(v), 'expected object'); return v; }
function keys(v, required, optional = []) { record(v); check(required.every(k => own(v, k)) && Object.keys(v).every(k => required.includes(k) || optional.includes(k)), 'schema fields mismatch'); }
function integer(v, min, max, label = 'integer') { check(Number.isSafeInteger(v) && v >= min && v <= max, `${label} out of range`); }
function equal(actual, expected) {
  if (expected !== null && typeof expected === 'object') {
    check(Array.isArray(actual) === Array.isArray(expected), 'profile shape mismatch');
    check(actual && Object.keys(actual).length === Object.keys(expected).length, 'profile shape mismatch');
    for (const k of Object.keys(expected)) equal(actual[k], expected[k]);
  } else check(actual === expected, 'profile mismatch');
}
export function validateLimits(policy = LIMITS, complete = false) {
  record(policy); check(Object.keys(policy).every(k => own(LIMITS, k)), 'unknown limit');
  const result = { ...LIMITS, ...policy };
  for (const [k, max] of Object.entries(LIMITS)) { if (complete) check(own(policy, k), 'missing limit'); integer(result[k], 1, max, k); }
  return result;
}
export function parseJson(bytes) { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
export function storePath(rel, kind) {
  const patterns = { root: /^root\.[a-f0-9]{16}\.json$/, shard: /^shard\/(?:js-[a-z0-9_-]+-(?:male|female)|(?:hair|head)-[0-9]+-[0-9]+|(?:weapon|shield)-[a-z0-9_-]+-(?:male|female))\.[a-f0-9]{16}\.json$/, obj: /^obj\/[a-f0-9]{16}\.rap$/ };
  check(typeof rel === 'string' && patterns[kind].test(rel), `invalid ${kind} path`); return rel;
}
function numericKey(k) { check(/^(0|[1-9][0-9]*)$/.test(k) && Number.isSafeInteger(Number(k)), 'numeric key mismatch'); }
export function validateAppearanceRoot(root) {
  keys(root, ['schema', 'assetSet', 'client', 'generator', 'profile', 'jobs', 'jobMap', 'hairMap', 'shards', 'limits'], root.schema === 'ro-appearance-root-v3' ? ['raw'] : []);
  check(['ro-appearance-root-v1', 'ro-appearance-root-v2', 'ro-appearance-root-v3'].includes(root.schema) && root.generator === 'ro-appearance-gen-v1', 'root schema/generator mismatch');
  check(/^[a-f0-9]{64}$/.test(root.assetSet) && /^[a-f0-9]{64}$/.test(root.client), 'root fingerprints mismatch');
  equal(root.profile, PROFILE); validateLimits(root.limits, true);
  check(Array.isArray(root.jobs) && new Set(root.jobs).size === root.jobs.length && root.jobs.every(j => typeof j === 'string' && /^[a-z0-9_-]+$/.test(j)), 'jobs mismatch');
  for (const [id, job] of Object.entries(record(root.jobMap))) { numericKey(id); check(typeof job === 'string' && /^[a-z0-9_-]+$/.test(job), 'jobMap mismatch'); }
  const hair = table => { for (const [id, style] of Object.entries(record(table))) { numericKey(id); integer(style, 1, Number.MAX_SAFE_INTEGER, 'hairMap'); } };
  if (root.schema !== 'ro-appearance-root-v1') { keys(root.hairMap, ['M', 'F']); hair(root.hairMap.M); hair(root.hairMap.F); } else hair(root.hairMap);
  keys(root.shards, ['jobsex', 'hair', 'head', 'weapon', 'shield']);
  const descriptors = new Map();
  const add = (rel, descriptor) => { storePath(rel, 'shard'); check(!descriptors.has(rel), 'duplicate shard'); descriptors.set(rel, descriptor); };
  for (const [key, rel] of Object.entries(record(root.shards.jobsex))) {
    check(/^[a-z0-9_-]+-(male|female)$/.test(key) && typeof rel === 'string' && rel.startsWith(`shard/js-${key}.`), 'jobsex pointer mismatch'); add(rel, { kind: 'jobsex', key });
  }
  for (const kind of ['hair', 'head']) {
    check(Array.isArray(root.shards[kind]), 'shard list mismatch'); let last = 0;
    for (const row of root.shards[kind]) {
      check(Array.isArray(row) && row.length === 3, 'range mismatch'); const [rel, lo, hi] = row;
      integer(lo, last + 1, Number.MAX_SAFE_INTEGER); integer(hi, lo, Number.MAX_SAFE_INTEGER); last = hi;
      check(typeof rel === 'string' && rel.startsWith(`shard/${kind}-${lo}-${hi}.`), 'range path mismatch'); add(rel, { kind, range: [lo, hi] });
    }
  }
  // U4d: weapon/shield shards are keyed by sprite directory + class + sex (strings, not id ranges); null = a pack without that family.
  for (const kind of ['weapon', 'shield']) {
    if (root.shards[kind] === null) continue;
    for (const [key, rel] of Object.entries(record(root.shards[kind]))) {
      check(/^[a-z0-9_-]+-(male|female)$/.test(key) && typeof rel === 'string' && rel.startsWith(`shard/${kind}-${key}.`), `${kind} pointer mismatch`); add(rel, { kind, key });
    }
  }
  if (root.schema === 'ro-appearance-root-v3') validateRawDescriptors(root);
  check(descriptors.size <= 1024, 'root metadata budget exceeded'); return descriptors;
}

// Validate all references in a shard, including non-selected groups, without fetching them.
export function validateAppearanceShard(shard, descriptor, limits = LIMITS) {
  const jobsex = descriptor.kind === 'jobsex', sprites = descriptor.kind === 'weapon' || descriptor.kind === 'shield';
  keys(shard, jobsex ? ['schema', 'kind', 'key', 'body', 'robe'] : sprites ? ['schema', 'kind', 'key', 'entries'] : ['schema', 'kind', 'range', 'entries']);
  check(shard.schema === 'ro-appearance-shard-v1' && shard.kind === descriptor.kind, 'shard schema/kind mismatch');
  if (jobsex || sprites) check(shard.key === descriptor.key, 'shard key mismatch'); else equal(shard.range, descriptor.range);
  const references = [];
  function ref(entry, type, action) {
    const extras = type === 'robe' ? ['groups', 'spr', 'pass', 'topLayer'] : type === 'head' ? ['groups'] : [];
    const split = own(record(entry), 'objects'); keys(entry, [...(split ? ['objects'] : ['obj', 'enc', 'dec']), ...extras]);
    let names = [action];
    if (extras.includes('groups')) {
      check(typeof entry.groups === 'string' && /^S?W?D?A?B?C?$/.test(entry.groups) && entry.groups.length > 0, 'groups mismatch');
      names = Object.keys(GROUPS).filter(g => entry.groups.includes(GROUPS[g]));
    }
    if (type === 'robe') {
      check(['job', 'shared'].includes(entry.spr), 'robe source mismatch'); integer(entry.topLayer, 0, 2147483647);
      keys(entry.pass, names); for (const pass of Object.values(entry.pass)) check(pass === 'BBBFFFBB', 'robe pass mismatch');
    }
    function add(value, groups, dir) {
      storePath(value.obj, 'obj'); integer(value.enc, 1, dir === undefined || limits.objEncMax < LIMITS.objEncMax ? limits.objEncMax : 524288, 'object enc'); integer(value.dec, 0, limits.objDecMax, 'object dec');
      references.push({ entry: value, names: groups, dir });
    }
    if (!split) { add(entry, names); return; }
    record(entry.objects);
    const expected = names.flatMap(g => Object.keys(entry.objects).some(k => k.startsWith(`${g}|`)) ? Array.from({ length: 8 }, (_, d) => `${g}|${d}`) : [g]);
    keys(entry.objects, expected);
    for (const k of expected) { const [g, d] = k.split('|'); keys(entry.objects[k], ['obj', 'enc', 'dec']); add(entry.objects[k], [g], d === undefined ? undefined : Number(d)); }
  }
  const colors = (table, type) => {
    for (const [color, actions] of Object.entries(record(table))) {
      numericKey(color); for (const [g, entry] of Object.entries(record(actions))) { check(own(GROUPS, g), 'action mismatch'); ref(entry, type, g); }
    }
  };
  if (jobsex) {
    colors(shard.body, 'body'); for (const [view, entry] of Object.entries(record(shard.robe))) { numericKey(view); ref(entry, 'robe', view); }
  } else if (sprites) {
    // entries[suffix id][group] = one object reference per group, like a body colour table.
    for (const [id, actions] of Object.entries(record(shard.entries))) {
      check(/^[a-z0-9_-]+$/.test(id), 'sprite id mismatch');
      for (const [g, entry] of Object.entries(record(actions))) { check(own(GROUPS, g), 'action mismatch'); ref(entry, descriptor.kind, g); }
    }
  } else for (const [id, value] of Object.entries(record(shard.entries))) {
    const match = descriptor.kind === 'hair' ? /^([1-9][0-9]*)-(male|female)$/.exec(id) : /^([1-9][0-9]*)$/.exec(id);
    check(match && Number(match[1]) >= descriptor.range[0] && Number(match[1]) <= descriptor.range[1], 'entry outside range');
    if (descriptor.kind === 'hair') colors(value, 'hair');
    else { keys(value, [], ['male', 'female']); for (const entry of Object.values(value)) ref(entry, 'head'); }
  }
  check(references.length <= 32768, 'shard references budget exceeded'); return references;
}

function validateMeta(meta, limits, indexedCount, rgbaCount) {
  const directional = meta.v === 2;
  keys(meta, directional ? ['v', 'group', 'dir', 'groups'] : ['v', 'groups']);
  check(meta.v === 1 || directional, 'pack version mismatch'); const names = Object.keys(record(meta.groups));
  check(names.length > 0 && names.every(g => own(GROUPS, g)), 'pack groups mismatch');
  if (directional) { integer(meta.dir, 0, 7); check(names.length === 1 && names[0] === meta.group, 'pack direction group mismatch'); }
  let count = 0;
  for (const group of Object.values(meta.groups)) {
    keys(group, ['d']); check(Array.isArray(group.d) && group.d.length === (directional ? 1 : 8), 'pack direction count mismatch');
    for (const direction of group.d) {
      keys(direction, ['iv', 'f']); check(Number.isFinite(direction.iv) && direction.iv > 0, 'invalid interval');
      check(Array.isArray(direction.f) && direction.f.length > 0, 'empty action frames'); count += direction.f.length; check(count <= limits.framesMax, 'action frame budget exceeded');
      for (const frame of direction.f) {
        keys(frame, ['l', 'a'], ['s']); check(Array.isArray(frame.l) && frame.l.length <= limits.layersPerFrameMax, 'layer budget exceeded');
        if (own(frame, 's')) integer(frame.s, 0, frame.l.length);
        check(frame.a === null || Array.isArray(frame.a) && frame.a.length === 2 && frame.a.every(Number.isSafeInteger), 'anchor mismatch');
        for (const layer of frame.l) {
          check(Array.isArray(layer) && [8, 9].includes(layer.length), 'layer tuple mismatch'); const [idx, type, x, y, mir, sx, sy, rot, color] = layer;
          integer(type, 0, 1); integer(idx, 0, (type ? rgbaCount : indexedCount) - 1);
          check([x, y, rot].every(Number.isSafeInteger) && [0, 1].includes(mir) && [sx, sy].every(Number.isFinite), 'layer transform mismatch');
          if (layer.length === 9) check(Array.isArray(color) && color.length === 4 && color.every(c => Number.isInteger(c) && c >= 0 && c <= 255), 'layer color mismatch');
        }
      }
    }
  }
}

/** Inspection reserves no pixels. decode() is synchronous, creates exactly one RGBA array/frame.
 * @param {Uint8Array} input
 * @param {Partial<Record<keyof typeof LIMITS,number>>} [policy]
 */
export function inspectAppearancePack(input, policy = LIMITS) {
  const limits = validateLimits(policy);
  check(input instanceof Uint8Array && input.byteLength >= 16 && input.byteLength <= 64 * 1048576, 'invalid RAP1 bytes');
  const b = input, v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  check(b[0] === 82 && b[1] === 65 && b[2] === 80 && b[3] === 49, 'invalid RAP1 magic'); const n = v.getUint32(4, true);
  check(n > 0 && n <= b.length - 16 && n <= 4 * 1048576, 'RAP1 jsonLen exceeds pack');
  const meta = parseJson(b.subarray(8, 8 + n)), base = 8 + n;
  check(b[base] === 83 && b[base + 1] === 80 && b[base + 2] === 1 && b[base + 3] === 2, 'SPR must be v2.1');
  const indexedCount = v.getUint16(base + 4, true), rgbaCount = v.getUint16(base + 6, true);
  integer(indexedCount + rgbaCount, 0, limits.framesMax, 'sprite count'); let o = base + 8, dec = 0;
  const end = indexedCount ? b.length - 1024 : b.length, frames = [];
  const need = size => check(o + size <= end, 'SPR range exceeds boundary'); check(end >= o, 'SPR missing palette');
  for (let i = 0; i < indexedCount + rgbaCount; i++) {
    need(4); const indexed = i < indexedCount, width = indexed ? v.getUint16(o, true) : v.getInt16(o, true), height = indexed ? v.getUint16(o + 2, true) : v.getInt16(o + 2, true); o += 4;
    integer(width, 1, limits.dimMax, 'width'); integer(height, 1, limits.dimMax, 'height'); const pixels = width * height;
    dec += pixels * 4; check(dec <= limits.objDecMax, 'decoded object budget exceeded');
    if (indexed) {
      need(2); const length = v.getUint16(o, true); o += 2; need(length); const start = o, stop = o + length; let produced = 0;
      while (o < stop) { const value = b[o++]; let count = 1; if (!value) { check(o < stop, 'RLE truncated'); count = b[o++] || 2; } produced += count; check(produced <= pixels, 'RLE overrun'); }
      check(produced === pixels, 'RLE underrun'); frames.push({ width, height, indexed, start, stop });
    } else { need(pixels * 4); frames.push({ width, height, indexed, start: o }); o += pixels * 4; }
  }
  check(o === end || !indexedCount && b.length - o <= 1024, 'SPR trailing bytes or missing palette');
  validateMeta(meta, limits, indexedCount, rgbaCount);
  return { meta, dec, decode() {
    const decoded = frames.map(frame => {
      const { width, height, start } = frame, rgba = new Uint8ClampedArray(width * height * 4);
      if (frame.indexed) {
        let p = 0, c = start;
        while (c < frame.stop) { const value = b[c++]; if (!value) { p += b[c++] || 2; continue; } const pal = end + value * 4, dst = p++ * 4; rgba[dst] = b[pal]; rgba[dst + 1] = b[pal + 1]; rgba[dst + 2] = b[pal + 2]; rgba[dst + 3] = 255; }
      } else for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const src = start + (y * width + x) * 4, dst = ((height - y - 1) * width + x) * 4;
        rgba[dst] = b[src + 3]; rgba[dst + 1] = b[src + 2]; rgba[dst + 2] = b[src + 1]; rgba[dst + 3] = b[src];
      }
      return { width, height, rgba };
    });
    return { meta, dec, sprite: { frames: decoded, indexedCount } };
  } };
}
export function parseAppearancePack(input, policy = LIMITS) { return inspectAppearancePack(input, policy).decode(); }
