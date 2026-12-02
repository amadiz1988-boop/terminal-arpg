import { createHash } from 'node:crypto';
import { existsSync, statSync, mkdirSync, writeFileSync, renameSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { decodeAct } from './ro-client-image.mjs';
import { robePass } from './ro-appearance-robe-policy.mjs';
import { parsePack } from './ro-appearance-consumer.mjs';

// Only a validated metadata-v2 single-action/direction object is a minimum-unit exception.
function encodedLimit(bytes) {
  // W0 hat effects: a texture is the smallest unit (it cannot be split), same hard limit as a direction pack.
  if (isRtx(bytes)) return 524288;
  let meta;
  try { ({ meta } = parsePack(bytes)); } catch { return LIMITS.objEncMax; }
  const directional = meta.v === 2;
  return directional ? 524288 : LIMITS.objEncMax;
}

export const GROUPS = Object.freeze({ stand: 0, walk: 8, sit: 16, attack: 40, attack2: 80, attack3: 88 });
export const LIMITS = Object.freeze({ objEncMax: 262144, objDecMax: 8388608, framesMax: 2048, layersPerFrameMax: 64, dimMax: 1024 });
export const PROFILE = Object.freeze({ id: 'rbl-compat-1', groups: GROUPS, directions: 8, msPerTick: 25,
  robePass: 'dir3-5-front', order: ['headBack', 'robe:B', 'body', 'hair', 'headMid', 'headTop', 'headBottom', 'robe:F', 'weapon', 'shield'] });
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value));
// RTX1 (W0 hat-effect textures, new object type) uses q11 so the 512 KiB single-texture limit holds without raising it; every other type stays q5.
const isRtx = bytes => bytes.length > 4 && bytes.subarray(0, 4).toString('latin1') === 'RTX1';
const encode = bytes => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: isRtx(bytes) ? 11 : 5 } });
export const encodeStored = encode;
function check(value, label) { if (!value) throw new Error(label); }
function checkRss() { check(process.memoryUsage().rss <= 1536 * 1048576, 'CAP_EXCEEDED rss'); }

// #281 makeWriter.put (05645c81:285-303): same rel counts/writes once, existing same-size is not rewritten.
// r3 changes only the physical representation: one .br, hash/URL still identify the uncompressed content.
export function makeWriter({ out, maxFiles = 40000, maxBytes = 1024 ** 3 }) {
  const state = { files: 0, bytes: 0, written: 0, referenced: new Map() };
  const put = (rel, bytes) => {
    check(/^(obj\/[a-f0-9]{16}\.(?:rap|rfx|rtx)|shard\/[a-z0-9_-]+\.[a-f0-9]{16}\.json|root\.[a-f0-9]{16}\.json)$/.test(rel), 'Invalid store rel');
    const digest = sha256(bytes);
    check(rel.includes(digest.slice(0, 16)), 'Content hash mismatch');
    if (state.referenced.has(rel)) {
      check(state.referenced.get(rel).sha256 === digest, 'h16 collision');
      return state.referenced.get(rel);
    }
    checkRss();
    const encoded = encode(bytes);
    const directionException = rel.startsWith('obj/') && encoded.length > LIMITS.objEncMax && encoded.length <= encodedLimit(bytes);
    if (!directionException) {
      if (rel.startsWith('obj/')) check(encoded.length <= LIMITS.objEncMax, 'CAP_EXCEEDED encoded object');
    }
    check(state.files + 1 <= maxFiles, 'CAP_EXCEEDED files');
    check(state.bytes + encoded.length <= maxBytes, 'CAP_EXCEEDED bytes');
    const info = { rel, sha256: digest, enc: encoded.length };
    state.files += 1; state.bytes += encoded.length; state.referenced.set(rel, info);
    const file = join(out, `${rel}.br`);
    if (existsSync(file) && statSync(file).size === encoded.length) {
      check(readFileSync(file).equals(encoded), 'Immutable store conflict');
      return info;
    }
    check(!existsSync(file), 'Immutable store conflict');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, encoded); renameSync(`${file}.tmp`, file); state.written += 1;
    checkRss();
    return info;
  };
  return { state, put };
}

// Preserve indexed pixels and on-disk RGBA bytes; decodeSpr's RGBA conversion must not be encoded back as SPR.
function readSpr(input, wanted) {
  const b = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength), indexed = [], rgba = [];
  let selectedBytes = 0;
  check(b.length >= 6 && b[0] === 83 && b[1] === 80, 'Invalid SPR');
  const version = b[3] + b[2] / 10, count = b.readUInt16LE(4);
  check(b.length >= (version > 1.1 ? 8 : 6), 'Invalid SPR header');
  const rc = version > 1.1 ? b.readUInt16LE(6) : 0;
  let offset = version > 1.1 ? 8 : 6;
  // RGBA is read at its actual offset, not at EOF-1024 (roBrowser Sprite.readRgbaImage).
  const end = count > 0 ? b.length - 1024 : b.length;
  check(end >= offset, 'SPR missing palette');
  const range = n => check(n >= 0 && offset + n <= end, 'SPR range');
  for (let i = 0; i < count; i++) {
    range(4); const width = b.readUInt16LE(offset), height = b.readUInt16LE(offset + 2); offset += 4;
    check(width > 0 && height > 0 && width <= LIMITS.dimMax && height <= LIMITS.dimMax, 'SPR dimension');
    const sizePixels = width * height;
    if (wanted[0].has(i)) { selectedBytes += sizePixels * 4; check(selectedBytes <= LIMITS.objDecMax, 'CAP_EXCEEDED decoded pixels'); }
    checkRss();
    const pixels = wanted[0].has(i) ? Buffer.alloc(sizePixels) : null;
    if (version < 2.1) { range(sizePixels); if (pixels) b.copy(pixels, 0, offset, offset + sizePixels); offset += sizePixels; }
    else {
      range(2); const size = b.readUInt16LE(offset); offset += 2; range(size); const stop = offset + size; let p = 0;
      while (offset < stop) {
        const v = b[offset++];
        if (v) { check(p < sizePixels, 'RLE overrun'); if (pixels) pixels[p] = v; p++; }
        else { check(offset < stop, 'RLE truncated'); const n = b[offset++] || 2; check(p + n <= sizePixels, 'RLE overrun'); p += n; }
      }
      check(p === sizePixels, 'RLE underrun');
    }
    indexed.push({ width, height, pixels });
  }
  for (let i = 0; i < rc; i++) {
    range(4); const width = b.readUInt16LE(offset), height = b.readUInt16LE(offset + 2); offset += 4;
    check(width > 0 && height > 0 && width <= LIMITS.dimMax && height <= LIMITS.dimMax, 'SPR dimension');
    const size = width * height * 4; range(size);
    if (wanted[1].has(i)) { selectedBytes += size; check(selectedBytes <= LIMITS.objDecMax, 'CAP_EXCEEDED decoded pixels'); }
    rgba.push({ width, height, pixels: wanted[1].has(i) ? b.subarray(offset, offset + size) : null }); offset += size;
  }
  check(offset === end || (count === 0 && b.length - offset <= 1024), 'SPR trailing bytes');
  // RGBA-only sources may have an incomplete, unused palette (1440 has 822 bytes).
  return { indexed, rgba, palette: count > 0 || b.length - offset === 1024 ? b.subarray(offset) : Buffer.alloc(0) };
}
function encodeRle(pixels) {
  const bytes = [];
  for (let i = 0; i < pixels.length;) {
    if (pixels[i]) { bytes.push(pixels[i++]); continue; }
    let n = 0; while (i < pixels.length && pixels[i] === 0 && n < 255) { n++; i++; }
    bytes.push(0, n);
  }
  return Buffer.from(bytes);
}
export const actionSlot = (count, base, dir) => (base + dir) % count;
export function makePack(sprBytes, actBytes, groups = Object.keys(GROUPS), palette, direction) {
  check(groups.length > 0 && new Set(groups).size === groups.length && groups.every(g => g in GROUPS), 'Invalid groups');
  check(direction === undefined || (groups.length === 1 && Number.isInteger(direction) && direction >= 0 && direction < 8), 'Invalid direction');
  check(actBytes.length >= 16 && actBytes[0] === 65 && actBytes[1] === 67, 'Invalid ACT magic');
  const act = decodeAct(actBytes), used = [new Map(), new Map()];
  // A single-direction pack needs only that action (non-directional effect ACTs have one action); full groups need all 8.
  // Legacy EntityRender.js:796-800: act.actions[(action*8+dir) % act.actions.length]. A short ACT is aliased here, at build time (RAP1 stores no ACT length).
  const selected = Object.keys(GROUPS).filter(g => groups.includes(g) && act.actions.length >= 1);
  const wanted = [new Set(), new Set()];
  const directions = group => (direction === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [direction]).map(d => act.actions[actionSlot(act.actions.length, GROUPS[group], d)]);
  for (const group of selected) for (const action of directions(group)) for (const frame of action.frames) for (const layer of frame.layers) {
    if (layer.spriteIndex < 0) continue;
    check(layer.spriteType === 0 || layer.spriteType === 1, 'Invalid SPR type');
    wanted[layer.spriteType].add(layer.spriteIndex);
  }
  check(wanted[0].size + wanted[1].size <= LIMITS.framesMax, 'CAP_EXCEEDED sprite frames');
  const raw = readSpr(sprBytes, wanted);
  // Legacy EntityRender.js:1066-1092 (renderLayer): a layer whose SPR frame is absent is skipped and the other layers still draw. Count it.
  let skipped = 0;
  for (const group of selected) for (const action of directions(group)) for (const frame of action.frames) {
    frame.layers = frame.layers.filter(layer => layer.spriteIndex < 0 || (layer.spriteType ? raw.rgba : raw.indexed)[layer.spriteIndex] || (skipped++, false));
  }
  // v1 remains byte-compatible. Direction packs identify their source explicitly, never by key order.
  const meta = direction === undefined ? { v: 1, groups: {} } : { v: 2, group: groups[0], dir: direction, groups: {} };
  let frames = 0;
  for (const name of selected) {
    const base = GROUPS[name];
    meta.groups[name] = { d: directions(name).map((action, index) => {
      const d = direction ?? index;
      // #281 rounds delay for its PNG preview. RAP1 keeps ACT v2.2+ raw interval, whose table is at EOF.
      const iv = act.version >= 2.2 ? actBytes.readFloatLE(actBytes.length - act.actions.length * 4 + actionSlot(act.actions.length, base, d) * 4) : action.delay / 25;
      check(Number.isFinite(iv) && iv > 0, 'Invalid ACT interval');
      return { iv, f: action.frames.map(frame => {
        check(++frames <= LIMITS.framesMax, 'CAP_EXCEEDED frames');
        check(frame.layers.length <= LIMITS.layersPerFrameMax, 'CAP_EXCEEDED layers');
        const marker = frame.layers.findIndex(l => l.spriteIndex < 0);
        const l = frame.layers.filter(layer => layer.spriteIndex >= 0).map(layer => {
          const type = layer.spriteType;
          check(type === 0 || type === 1, 'Invalid SPR type');
          const source = (type ? raw.rgba : raw.indexed)[layer.spriteIndex];
          check(source, 'ACT sprite out of bounds');
          if (!used[type].has(layer.spriteIndex)) used[type].set(layer.spriteIndex, used[type].size);
          return [used[type].get(layer.spriteIndex), type, layer.offsetX, layer.offsetY, layer.mirror ? 1 : 0,
            layer.scaleX, layer.scaleY, layer.rotation, ...(layer.color.every(v => v === 255) ? [] : [layer.color])];
        });
        const result = { l, a: frame.anchors[0] ? [frame.anchors[0].offsetX, frame.anchors[0].offsetY] : null };
        if (marker >= 0) result.s = frame.layers.slice(0, marker).filter(layer => layer.spriteIndex >= 0).length;
        return result;
      }) };
    }) };
  }
  check(selected.length > 0, 'ACTION_MISSING');
  const header = Buffer.from([83, 80, 1, 2, 0, 0, 0, 0]);
  header.writeUInt16LE(used[0].size, 4); header.writeUInt16LE(used[1].size, 6);
  const parts = [header]; let dec = 0;
  for (const type of [0, 1]) for (const index of used[type].keys()) {
    const frame = (type ? raw.rgba : raw.indexed)[index], pixels = type ? frame.pixels : encodeRle(frame.pixels);
    check(type || pixels.length <= 65535, 'RLE length exceeds SPR v2.1');
    const h = Buffer.alloc(type ? 4 : 6); h.writeUInt16LE(frame.width); h.writeUInt16LE(frame.height, 2);
    if (!type) h.writeUInt16LE(pixels.length, 4);
    parts.push(h, pixels); dec += frame.width * frame.height * 4;
  }
  check(dec <= LIMITS.objDecMax, 'CAP_EXCEEDED decoded pixels');
  check(!palette || palette.length === 1024, 'Invalid palette'); parts.push(palette ?? raw.palette);
  const metadata = json(meta), h = Buffer.alloc(8); h.write('RAP1'); h.writeUInt32LE(metadata.length, 4);
  return { bytes: Buffer.concat([h, metadata, ...parts]), dec, skipped, groups: selected, ...(direction === undefined ? {} : { dir: direction }) };
}

export function chooseRobeSprite(jobSpr, sharedSpr) {
  return jobSpr ? { bytes: jobSpr, spr: 'job' } : sharedSpr ? { bytes: sharedSpr, spr: 'shared' } : null;
}
const letters = { stand: 'S', walk: 'W', sit: 'D', attack: 'A', attack2: 'B', attack3: 'C' };
export function buildAppearance({ out, assets, client, jobMap = {}, hairMap = {}, deferIndexes = false, deferOversize = false }) {
  check(/^[a-f0-9]{64}$/.test(client), 'Invalid client fingerprint');
  check(typeof deferOversize === 'boolean', 'Invalid oversize policy');
  const writer = makeWriter({ out }), shards = new Map(), missing = [], sources = [], exceptions = [], oversizeDeferred = [], skippedLayers = [];
  const splits = { packs: 0, groups: 0, directions: 0 };
  const assetOrder = asset => JSON.stringify([asset.kind, asset.job ?? '', asset.id ?? 0, asset.sex, asset.color ?? 0]);
  const ordered = [...assets].sort((a, b) => assetOrder(a).localeCompare(assetOrder(b), 'en'));
  check(new Set(ordered.filter(a => a.kind === 'head' || a.kind === 'robe').map(a => `${a.kind}:${a.id}`)).size <= 2200, 'CAP_EXCEEDED selected views');
  const assetKeys = new Set();
  for (const descriptor of ordered) {
    const asset = descriptor.load ? { ...descriptor, ...descriptor.load() } : descriptor;
    check(['head', 'robe', 'body', 'hair', 'weapon', 'shield'].includes(asset.kind), 'Invalid kind');
    const sprites = asset.kind === 'weapon' || asset.kind === 'shield'; // U4d: id = suffix slug, job = shard key (sprite dir + class)
    check(['male', 'female'].includes(asset.sex), 'Invalid sex');
    if (sprites) check(typeof asset.id === 'string' && /^[a-z0-9_-]+$/.test(asset.id), 'Invalid asset id');
    else if (asset.kind !== 'body') check(Number.isSafeInteger(asset.id) && asset.id > 0, 'Invalid asset id');
    if (asset.kind === 'body' || asset.kind === 'robe' || sprites) check(typeof asset.job === 'string' && /^[a-z0-9_-]+$/.test(asset.job), 'Invalid job');
    check(Number.isSafeInteger(asset.color ?? 0) && (asset.color ?? 0) >= 0, 'Invalid color');
    const identity = assetOrder(asset); check(!assetKeys.has(identity), 'Duplicate asset key'); assetKeys.add(identity);
    if (asset.kind === 'robe' && !asset.pass) {
      const overrides = Object.fromEntries(Object.keys(GROUPS).map(group => [group, robePass(asset.id, asset.job, asset.sex, group)]).filter(([, pass]) => pass !== 'BBBFFFBB'));
      if (Object.keys(overrides).length) asset.pass = overrides;
    }
    if (asset.pass) check(Object.keys(asset.pass).every(group => group in GROUPS && asset.pass[group] === robePass(asset.id, asset.job, asset.sex, group)), 'Unsupported robe pass override');
    const robe = asset.kind === 'robe' ? chooseRobeSprite(asset.jobSpr, asset.sharedSpr) : null;
    const spr = robe?.bytes ?? (asset.kind === 'robe' ? null : asset.spr);
    if (!spr || !asset.act || (asset.color > 0 && !asset.palette)) { missing.push({ key: asset.key, code: 'MISSING_RO_ASSET' }); continue; }
    const actions = decodeAct(asset.act).actions;
    const available = Object.keys(GROUPS).filter(group => actions.length >= 1
      && [0, 1, 2, 3, 4, 5, 6, 7].every(dir => actions[actionSlot(actions.length, GROUPS[group], dir)].frames.length > 0));
    for (const group of Object.keys(GROUPS).filter(group => !available.includes(group))) missing.push({ key: asset.key, code: 'ACTION_MISSING', group });
    if (!available.length) continue;
    const beforeSplits = { ...splits };
    const perGroup = asset.kind === 'body' || asset.kind === 'hair' || sprites;
    const directionalPacks = () => available.flatMap(group => Array.from({ length: 8 }, (_, dir) => {
      const directional = makePack(spr, asset.act, [group], asset.palette, dir);
      parsePack(directional.bytes);
      return directional;
    }));
    let packs, split;
    try {
      const combined = perGroup ? null : makePack(spr, asset.act, available, asset.palette);
      split = combined !== null && encode(combined.bytes).length > LIMITS.objEncMax;
      packs = perGroup || split ? available.map(g => makePack(spr, asset.act, [g], asset.palette)) : [combined];
      if (split) splits.packs++;
      if (split || perGroup) packs = packs.flatMap(pack => encode(pack.bytes).length <= LIMITS.objEncMax ? [pack]
        : (splits.groups++, splits.directions += 8, Array.from({ length: 8 }, (_, dir) => makePack(spr, asset.act, pack.groups, asset.palette, dir))));
    } catch (error) {
      if (!deferOversize || error.message !== 'CAP_EXCEEDED decoded pixels') throw error;
      // A rejected aggregate is never stored; only valid minimum units can establish deferral.
      packs = directionalPacks();
      if (!packs.some(pack => encode(pack.bytes).length > 524288)) throw error;
      split = true;
    }
    // Preflight every final direction/group before writing ANY part of this original pack.
    const oversized = [];
    if (split) for (const pack of packs) {
      const enc = encode(pack.bytes).length;
      if (enc > LIMITS.objEncMax && enc > encodedLimit(pack.bytes)) oversized.push(`${pack.groups[0]}${pack.dir === undefined ? '' : `|${pack.dir}`} ${enc}`);
    }
    if (perGroup) for (const pack of packs) {
      const enc = encode(pack.bytes).length;
      if (enc > LIMITS.objEncMax && enc > encodedLimit(pack.bytes)) oversized.push(`${pack.groups[0]}|${pack.dir} ${enc}`);
    }
    if (deferOversize && oversized.length) {
      // Inventory builds defer the entire asset-sex, never a partial animation or a missing source.
      const directions = directionalPacks().map(pack => ({ group: pack.groups[0], dir: pack.dir, enc: encode(pack.bytes).length }));
      check(directions.some(direction => direction.enc > 524288), `CAP_EXCEEDED encoded object ${asset.kind}:${asset.id}:${asset.sex} ${oversized.join(', ')}`);
      oversizeDeferred.push({ key: asset.key ?? identity, directions });
      Object.assign(splits, beforeSplits);
      continue;
    }
    check(!oversized.length, `CAP_EXCEEDED encoded object ${asset.kind}:${asset.id}:${asset.sex} ${oversized.join(', ')}`);
    const family = ['body', 'robe'].includes(asset.kind) ? 'jobsex' : asset.kind;
    const key = family === 'jobsex' ? `${asset.job}-${asset.sex}` : sprites ? `${asset.job}-${asset.sex}` : family;
    const shardKey = `${family}:${key}`;
    if (!shards.has(shardKey)) shards.set(shardKey, family === 'jobsex'
      ? { schema: 'ro-appearance-shard-v1', kind: family, key, body: {}, robe: {} }
      : sprites ? { schema: 'ro-appearance-shard-v1', kind: family, key, entries: {} }
      : { schema: 'ro-appearance-shard-v1', kind: family, range: [asset.id, asset.id], entries: {} });
    const shard = shards.get(shardKey);
    if (shard.range) { shard.range[0] = Math.min(shard.range[0], asset.id); shard.range[1] = Math.max(shard.range[1], asset.id); }
    const grouped = split ? { groups: available.map(g => letters[g]).join(''), objects: {} } : null;
    for (const pack of packs) {
      const groups = pack.groups;
      const rel = `obj/${sha256(pack.bytes).slice(0, 16)}.rap`;
      const info = writer.put(rel, pack.bytes);
      if (info.enc > LIMITS.objEncMax) exceptions.push({ key: `${asset.key ?? identity}:${groups[0]}|${pack.dir}`, obj: rel, enc: info.enc });
      const entry = { obj: rel, enc: info.enc, dec: pack.dec };
      if (!perGroup) entry.groups = pack.groups.map(g => letters[g]).join('');
      if (split && pack.dir !== undefined) grouped.objects[`${groups[0]}|${pack.dir}`] = { obj: entry.obj, enc: entry.enc, dec: entry.dec };
      else if (split) grouped.objects[groups[0]] = { obj: entry.obj, enc: entry.enc, dec: entry.dec };
      if (asset.kind === 'robe') {
        entry.spr = robe.spr; entry.topLayer = asset.topLayer ?? 0;
        entry.pass = Object.fromEntries(pack.groups.map(g => [g, asset.pass?.[g] ?? 'BBBFFFBB']));
        if (split) {
          grouped.spr = entry.spr; grouped.topLayer = entry.topLayer;
          Object.assign(grouped.pass ??= {}, entry.pass);
        }
        shard.robe[asset.id] = grouped ?? entry;
      } else if (asset.kind === 'head') (shard.entries[asset.id] ??= {})[asset.sex] = grouped ?? entry;
      else {
        const actions = asset.kind === 'body' ? (shard.body[asset.color ?? 0] ??= {})
          : sprites ? (shard.entries[asset.id] ??= {})
          : ((shard.entries[`${asset.id}-${asset.sex}`] ??= {})[asset.color ?? 0] ??= {});
        if (pack.dir === undefined) actions[groups[0]] = entry;
        else ((actions[groups[0]] ??= { objects: {} }).objects)[`${groups[0]}|${pack.dir}`] = entry;
      }
      if (pack.skipped) skippedLayers.push({ key: asset.key, color: asset.color ?? 0, group: pack.groups[0], ...(pack.dir === undefined ? {} : { dir: pack.dir }), count: pack.skipped });
      sources.push({ key: asset.key, color: asset.color ?? 0, paletteSha256: asset.palette ? sha256(asset.palette) : null, palettePath: asset.palettePath ?? null, groups: pack.groups, ...(pack.dir === undefined ? {} : { dir: pack.dir }), obj: rel, spr: robe?.spr, actSha256: sha256(asset.act), sprSha256: sha256(spr) });
    }
    checkRss();
  }
  if (deferIndexes) return { client, shards: [...shards.values()], state: writer.state, missing, sources, exceptions, splits, oversizeDeferred, skippedLayers };
  return { ...writeAppearanceIndexes({ writer, shards: [...shards.values()], client, jobMap, hairMap }), missing, sources, exceptions, splits, oversizeDeferred, skippedLayers };
}

export function writeAppearanceIndexes({ writer, shards: input, client, jobMap = {}, hairMap = {} }) {
  const keyed = shard => shard.kind === 'jobsex' || shard.kind === 'weapon' || shard.kind === 'shield'; // keyed by string, not an id range
  const shards = new Map(input.map(shard => [keyed(shard) ? `${shard.kind}:${shard.key}` : `${shard.kind}:${String(shard.range[0]).padStart(12, '0')}`, shard]));
  // U4d: weapon/shield stay null (byte-identical roots) unless the build has that family.
  const pointers = { jobsex: {}, hair: [], head: [], weapon: input.some(s => s.kind === 'weapon') ? {} : null, shield: input.some(s => s.kind === 'shield') ? {} : null };
  for (const [, shard] of [...shards].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    const bytes = json(shard), stem = shard.kind === 'jobsex' ? `js-${shard.key}` : keyed(shard) ? `${shard.kind}-${shard.key}` : `${shard.kind}-${shard.range.join('-')}`;
    const rel = `shard/${stem}.${sha256(bytes).slice(0, 16)}.json`;
    // Sprite shards (weapon/shield) carry one reference per suffix x group, so their budget is 32 KiB (a class/sex fetches exactly one).
    check(writer.put(rel, bytes).enc <= (shard.kind === 'weapon' || shard.kind === 'shield' ? 32768 : 8192), 'CAP_EXCEEDED shard');
    if (shard.kind === 'jobsex') pointers.jobsex[shard.key] = rel;
    else if (keyed(shard)) pointers[shard.kind][shard.key] = rel;
    else pointers[shard.kind].push([rel, ...shard.range]);
  }
  const assetSet = sha256([...writer.state.referenced.keys()].sort().join('\n'));
  const root = { schema: 'ro-appearance-root-v1', assetSet, client, generator: 'ro-appearance-gen-v1', profile: PROFILE,
    jobs: [...new Set(Object.keys(pointers.jobsex).map(k => k.replace(/-(male|female)$/, '')))].sort(), jobMap, hairMap, shards: pointers, limits: LIMITS };
  if (hairMap.M && hairMap.F) root.schema = 'ro-appearance-root-v2';
  const bytes = json(root), rootRel = `root.${sha256(bytes).slice(0, 16)}.json`;
  check(writer.put(rootRel, bytes).enc <= 16384, 'CAP_EXCEEDED root');
  return { rootRel, state: writer.state };
}
