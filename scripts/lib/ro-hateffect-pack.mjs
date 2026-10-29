// W0 hat effects producer: client HatEffectInfo tables + STR/texture/SPR files -> A0 content-addressed store.
// Reuses A0's writer (h16 identity, .br only, immutable store, 40,000 file / 1 GiB / RSS guards, 512 KiB hard object limit).
//   obj/<h16>.rfx : RFX1  STR animation (names of textures, no hashes)
//   obj/<h16>.rtx : RTX1  one texture, straight RGBA8, original size, already keyed
//   obj/<h16>.rap : RAP1  metadata-v2 single-action pack (action 0 of a non-directional effect ACT) for numeric SPR effects
//   shard/hatfx-<lo>-<hi>.<h16>.json : per hat-effect id: display fields + the COMPLETE object list (objects never depend on objects)
//   root.<h16>.json (ro-hatfx-root-v1)
import { makeWriter, makePack, sha256, encodeStored, LIMITS as PACK_LIMITS } from './ro-appearance-pack.mjs';
import { parsePack } from './ro-appearance-consumer.mjs';
import { parseStr, strToRfx, parseRfx } from './ro-hateffect-str.mjs';
import { decodeTexture, makeRtx, accountedBytes } from './ro-hateffect-texture.mjs';
import { SPR_EFFECTS, SPR_FOLDER, STR_ROOT } from './ro-hateffect-tables.mjs';

export const HATFX_LIMITS = Object.freeze({ rfxEncMax: 262144, rtxEncMax: 524288, sprEncMax: 524288, objDecMax: PACK_LIMITS.objDecMax, shardEncMax: 8192, rootEncMax: 16384, dimMax: 1024 });
export const COMMON_FIELDS = Object.freeze(['pos', 'posX', 'before', 'head', 'ignoreRiding', 'adjPos', 'adjSize', 'doramY']);
const h16 = bytes => sha256(bytes).slice(0, 16);
const json = value => Buffer.from(JSON.stringify(value));
function check(condition, message) { if (!condition) throw new Error(message); }

// "a\b\c.str" -> directory prefix "a\b\" and a safe relative path (no drive, no parent segments).
export function clientRelative(value) {
  const path = String(value).replaceAll('/', '\\');
  const parts = path.split('\\');
  check(path && !path.startsWith('\\') && parts.every(p => p && p !== '.' && p !== '..' && !/[:*?"<>|]/.test(p)), `HATFX_BAD_PATH ${value}`);
  return path;
}

function common(entry) {
  return { pos: entry.pos ?? 0, posX: entry.posX ?? 0, before: entry.before ?? false, head: entry.head ?? false,
    ignoreRiding: entry.ignoreRiding ?? false, adjPos: entry.adjPos ?? false, adjSize: entry.adjSize ?? false, doramY: entry.doramY ?? 0 };
}

export function buildHatEffects({ out, ids, tables, sources, client, deferOversize = true }) {
  check(typeof client === 'function' || /^[a-f0-9]{64}$/.test(client), 'Invalid client fingerprint');
  check(Array.isArray(ids) && ids.length > 0 && ids.every(id => Number.isSafeInteger(id) && id > 0 && id <= 65535) && new Set(ids).size === ids.length, 'Invalid id selection');
  const writer = makeWriter({ out });
  const entries = new Map(), missing = [], unsupported = [], oversizeDeferred = [], used = new Map(), details = [];
  const textureCache = new Map(); // client path (lower case) -> decoded object, shared by every STR in this run
  const read = path => {
    const hit = sources.read(path);
    if (hit) used.set(path.toLowerCase(), hit);
    return hit;
  };
  const stats = { str: { count: 0, enc: 0, raw: 0 }, texture: { refs: 0, unique: 0, enc: 0, dec: 0, encMax: 0 }, spr: { count: 0, enc: 0, dec: 0 } };
  const counted = new Set();
  const put = (rel, bytes) => writer.put(rel, bytes);

  for (const id of [...ids].sort((a, b) => a - b)) {
    const entry = tables.entries.get(id);
    if (!entry) { missing.push({ id, code: tables.names?.has(id) ? 'HATFX_NO_INFO' : 'HATFX_ID_UNKNOWN' }); continue; }
    const base = { id, name: entry.name };
    if (!entry.resource) {
      const effect = SPR_EFFECTS[entry.effectId];
      if (!effect) { unsupported.push({ ...base, reason: entry.effectId !== undefined ? `NO_ROBROWSER_EFFECT ${entry.effectId}` : entry.pair ? 'EFFECT_PAIR' : 'NO_RESOURCE' }); continue; }
      const stem = `data\\sprite\\${SPR_FOLDER}\\${clientRelative(effect.file)}`;
      const spr = read(`${stem}.spr`), act = read(`${stem}.act`);
      if (!spr || !act) { missing.push({ ...base, code: 'SPR_MISSING', file: !spr ? `${stem}.spr` : `${stem}.act` }); continue; }
      let pack;
      try { pack = makePack(spr.bytes, act.bytes, ['stand'], undefined, 0); parsePack(pack.bytes); }
      catch (error) { missing.push({ ...base, code: 'SPR_INVALID', message: error.message }); continue; }
      const enc = encodeStored(pack.bytes).length;
      if (enc > HATFX_LIMITS.sprEncMax || pack.dec > HATFX_LIMITS.objDecMax) {
        check(deferOversize, `CAP_EXCEEDED encoded object spr:${id} ${enc}`);
        oversizeDeferred.push({ key: `hatfx:${id}`, id, objects: [{ kind: 'spr', enc, dec: pack.dec }] }); continue;
      }
      const rel = `obj/${h16(pack.bytes)}.rap`, info = put(rel, pack.bytes);
      if (!counted.has(rel)) { counted.add(rel); stats.spr.count++; stats.spr.enc += info.enc; stats.spr.dec += pack.dec; }
      entries.set(id, { kind: 'spr', ...common(entry), effect: { file: effect.file, repeat: effect.repeat, attached: effect.attached, head: effect.head, before: effect.before, yOffset: effect.yOffset },
        pack: [h16(pack.bytes), info.enc, pack.dec] });
      details.push({ ...base, kind: 'spr', effectId: entry.effectId, objects: 1, enc: info.enc, dec: pack.dec });
      continue;
    }

    let resource;
    try { resource = clientRelative(entry.resource); } catch (error) { missing.push({ ...base, code: 'STR_BAD_PATH', message: error.message }); continue; }
    const strFile = read(STR_ROOT + resource);
    if (!strFile) { missing.push({ ...base, code: 'STR_MISSING', file: STR_ROOT + resource }); continue; }
    // roBrowser: the STR's own directory is the texture directory (EntityAttachments.js:87-108, Str.js:72-80).
    const dir = resource.includes('\\') ? resource.slice(0, resource.lastIndexOf('\\') + 1) : '';
    let rfx, meta;
    try { rfx = strToRfx(parseStr(strFile.bytes, dir)); meta = parseRfx(rfx); }
    catch (error) { missing.push({ ...base, code: 'STR_INVALID', message: error.message }); continue; }
    const textures = [], lost = [];
    for (const name of meta.textures) {
      let path;
      try { path = STR_ROOT + dir + clientRelative(name); } catch (error) { lost.push({ name, code: 'TEXTURE_BAD_PATH' }); continue; }
      const key = path.toLowerCase();
      if (!textureCache.has(key)) {
        const file = read(path);
        if (!file) { textureCache.set(key, { code: 'TEXTURE_MISSING', path }); }
        else {
          try {
            const image = decodeTexture(name, file.bytes), bytes = makeRtx(image.width, image.height, image.rgba);
            textureCache.set(key, { bytes, width: image.width, height: image.height, dec: accountedBytes(image.width, image.height), enc: encodeStored(bytes).length, format: image.format, rel: `obj/${h16(bytes)}.rtx` });
          } catch (error) { textureCache.set(key, { code: 'TEXTURE_INVALID', path, message: error.message }); }
        }
      }
      const cached = textureCache.get(key);
      if (cached.code) lost.push({ name, code: cached.code, message: cached.message }); else textures.push({ name, ...cached });
    }
    if (lost.length) { missing.push({ ...base, code: 'TEXTURE_UNAVAILABLE', resource: entry.resource, textures: lost }); continue; }

    // Preflight every object of this id before the first one is written (no partial animations in the store).
    const rfxEnc = encodeStored(rfx).length;
    const oversize = [];
    if (rfxEnc > HATFX_LIMITS.rfxEncMax) oversize.push({ kind: 'str', name: entry.resource, enc: rfxEnc });
    for (const t of textures) {
      if (t.enc > HATFX_LIMITS.rtxEncMax || t.dec > HATFX_LIMITS.objDecMax) oversize.push({ kind: 'texture', name: t.name, enc: t.enc, dec: t.dec });
    }
    if (oversize.length) {
      check(deferOversize, `CAP_EXCEEDED encoded object hatfx:${id} ${JSON.stringify(oversize)}`);
      oversizeDeferred.push({ key: `hatfx:${id}`, id, objects: oversize }); continue;
    }
    const strRel = `obj/${h16(rfx)}.rfx`, strInfo = put(strRel, rfx);
    if (!counted.has(strRel)) { counted.add(strRel); stats.str.count++; stats.str.enc += strInfo.enc; stats.str.raw += rfx.length; }
    const rows = textures.map(t => {
      const info = put(t.rel, t.bytes);
      stats.texture.refs++;
      if (!counted.has(t.rel)) {
        counted.add(t.rel); stats.texture.unique++; stats.texture.enc += info.enc; stats.texture.dec += t.dec; stats.texture.encMax = Math.max(stats.texture.encMax, info.enc);
      }
      return [t.rel.slice(4, 20), info.enc, t.dec];
    });
    entries.set(id, { kind: 'str', ...common(entry), str: [h16(rfx), strInfo.enc, rfx.length], tex: rows });
    details.push({ ...base, kind: 'str', resource: entry.resource, layers: meta.layers.length, keys: meta.layers.reduce((n, l) => n + l.k.length, 0), fps: meta.fps, maxKey: meta.maxKey, lastKey: meta.lastKey,
      textures: rows.length, enc: strInfo.enc + rows.reduce((n, r) => n + r[1], 0), dec: rows.reduce((n, r) => n + r[2], 0) });
  }

  // One shard `hatfx.<h16>.json` (ASSET-CONTRACT: shard <= 8 KiB br). More ids than fit = CAP_EXCEEDED, never a raised limit.
  check(entries.size > 0, 'Empty hat effect selection');
  const shard = { schema: 'ro-hatfx-shard-v1', kind: 'hatfx', entries: Object.fromEntries([...entries].sort(([a], [b]) => a - b)) };
  const shardBytes = json(shard), shardRel = `shard/hatfx.${h16(shardBytes)}.json`;
  check(encodeStored(shardBytes).length <= HATFX_LIMITS.shardEncMax, 'CAP_EXCEEDED shard');
  put(shardRel, shardBytes);
  stats.texture.decodedUnique = new Set([...textureCache.values()].filter(t => t.rel).map(t => t.rel)).size;
  const assetSet = sha256([...writer.state.referenced.keys()].sort().join('\n'));
  // `client` may be a function of every source file actually read (path -> sha256), so the root fingerprints exactly its inputs.
  const usedPaths = [...used.entries()].map(([path, v]) => [path, v.sha256]);
  const fingerprint = typeof client === 'function' ? client(usedPaths) : client;
  check(/^[a-f0-9]{64}$/.test(fingerprint), 'Invalid client fingerprint');
  const root = { schema: 'ro-hatfx-root-v1', assetSet, client: fingerprint, generator: 'ro-hatfx-gen-v1', limits: HATFX_LIMITS, shards: { hatfx: shardRel } };
  const bytes = json(root), rootRel = `root.${h16(bytes)}.json`;
  check(encodeStored(bytes).length <= HATFX_LIMITS.rootEncMax, 'CAP_EXCEEDED root');
  put(rootRel, bytes);
  return { rootRel, fingerprint, state: writer.state, entries, details, missing, unsupported, oversizeDeferred, stats,
    sources: [...used.values()].map(v => ({ sha256: v.sha256, origin: v.origin, source: v.source, safePath: v.safePath })), usedPaths };
}
