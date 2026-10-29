// W0 hat effects: Gravity STR animation file -> RFX1 object and back.
// Field order and arithmetic follow the client file layout as roBrowserLegacy's Loaders/Str.js reads it
// (43c73a22); the parser here is an independent implementation, compared against that loader offline.
//
//   STR  : 'STRM' | u32 version(0x94) | u32 fps | u32 maxKey | u32 layers | 16 B skipped
//          layer: i32 texcnt | texcnt x 128 B names | i32 keys | keys x 124 B
//          key  : i32 frame | u32 type | f32 pos[2] | f32 uv[8] | f32 xy[8] | f32 aniframe | u32 anitype
//                 | f32 delay | f32 angle | f32 color[4] | u32 src | u32 dst | u32 mtpreset
//   RFX1 : 'RFX1' | u32le jsonLen | JSON  (no object references; textures are NAMES, hashes live in the shard)

export const STR_LIMITS = Object.freeze({ layersMax: 128, texPerLayerMax: 256, keysPerLayerMax: 4096, keysMax: 16384, nameBytes: 128 });
const KEY_BYTES = 124, KEY_FIELDS = 31, DELAY = 22;
const check = (condition, message) => { if (!condition) throw new Error(`STR: ${message}`); };

export function parseStr(input, texturePath = '') {
  const b = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  let o = 0;
  const need = n => check(Number.isSafeInteger(n) && n >= 0 && o + n <= b.length, 'truncated');
  const u32 = () => { need(4); const v = b.readUInt32LE(o); o += 4; return v; };
  const i32 = () => { need(4); const v = b.readInt32LE(o); o += 4; return v; };
  const f32 = () => { need(4); const v = b.readFloatLE(o); o += 4; return v; };
  // Same as BinaryReader.readBinaryString: bytes up to the first NUL, one char per byte.
  const text = n => {
    need(n); const bytes = b.subarray(o, o + n); o += n;
    const stop = bytes.indexOf(0);
    return bytes.subarray(0, stop < 0 ? n : stop).toString('latin1');
  };
  const header = text(4);
  check(header === 'STRM', `incorrect header "${header}"`);
  const version = u32();
  check(version === 0x94, `unsupported version ${version}`);
  const fps = u32(), maxKey = u32(), layernum = u32();
  check(layernum <= STR_LIMITS.layersMax, 'layer count');
  need(16); o += 16;
  const layers = [];
  let totalKeys = 0;
  for (let i = 0; i < layernum; i++) {
    const texcnt = i32();
    check(texcnt >= 0 && texcnt <= STR_LIMITS.texPerLayerMax, 'texture count');
    const texname = [];
    for (let t = 0; t < texcnt; t++) texname.push(`data\\texture\\effect\\${texturePath}${text(STR_LIMITS.nameBytes)}`);
    const anikeynum = i32();
    check(anikeynum >= 0 && anikeynum <= STR_LIMITS.keysPerLayerMax, 'key count');
    totalKeys += anikeynum; check(totalKeys <= STR_LIMITS.keysMax, 'total key count');
    need(anikeynum * KEY_BYTES);
    const animations = [];
    for (let k = 0; k < anikeynum; k++) {
      const frame = i32(), type = u32();
      const pos = [f32(), f32()], uv = Array.from({ length: 8 }, f32), xy = Array.from({ length: 8 }, f32);
      const aniframe = f32(), anitype = u32(), delay = f32(), rawAngle = f32();
      const rawColor = Array.from({ length: 4 }, f32);
      const srcalpha = u32(), destalpha = u32(), mtpreset = u32();
      animations.push({ frame, type, pos, uv, xy, aniframe, anitype, delay, angle: rawAngle / (1024 / 360), color: rawColor.map(c => c / 255.0),
        srcalpha, destalpha, mtpreset, rawAngle, rawColor });
    }
    layers.push({ texcnt, texname, anikeynum, animations });
  }
  return { version, texturePath, header, fps, maxKey, layernum, layers, trailing: b.length - o };
}

// roBrowser keeps pos/uv/xy/color in Float32Array: round to float32 before comparing/serialising.
const f = Math.fround;
export function strObject(parsed) {
  return ({
    version: parsed.version, texturePath: parsed.texturePath, header: parsed.header, fps: parsed.fps, maxKey: parsed.maxKey, layernum: parsed.layernum,
    layers: parsed.layers.map(l => ({ texcnt: l.texcnt, texname: l.texname, anikeynum: l.anikeynum, animations: l.animations.map(a => ({
      frame: a.frame, type: a.type, pos: a.pos.map(f), uv: a.uv.map(f), xy: a.xy.map(f), aniframe: a.aniframe, anitype: a.anitype, delay: a.delay,
      angle: a.angle, color: a.color.map(f), srcalpha: a.srcalpha, destalpha: a.destalpha, mtpreset: a.mtpreset })) })),
  });
}
export const strJson = parsed => JSON.stringify(strObject(parsed));

const RAW_ANGLE = 1024 / 360;
// RFX1 stores the file's own values: angle and color are kept before the loader's /(1024/360) and /255.
export function strToRfx(input) {
  const parsed = Buffer.isBuffer(input) || input instanceof Uint8Array ? parseStr(input, '') : input;
  const names = [], index = new Map(), leaf = name => name.slice('data\\texture\\effect\\'.length + parsed.texturePath.length);
  let lastKey = 0;
  const layers = parsed.layers.map(layer => ({
    t: layer.texname.map(full => {
      const name = leaf(full);
      if (!index.has(name)) { index.set(name, names.length); names.push(name); }
      return index.get(name);
    }),
    k: layer.animations.map(a => {
      lastKey = Math.max(lastKey, a.frame);
      const row = [a.frame, a.type, ...a.pos, ...a.uv, ...a.xy, a.aniframe, a.anitype, a.delay, a.rawAngle, ...a.rawColor, a.srcalpha, a.destalpha, a.mtpreset];
      check(row.length === KEY_FIELDS, 'internal key width');
      // The client files carry +Infinity in `delay` (field 22) of delta keys (752 keys in the 39 STR); JSON stores it as null. Anything else non-finite is invalid.
      return row.map((v, i) => {
        if (Number.isFinite(v)) return v;
        check(i === DELAY && v === Infinity, `non-finite key value at field ${i}`);
        return null;
      });
    }),
  }));
  // JSON.stringify prints -0 as 0; the file's own sign of zero is kept ("-0" parses back to -0).
  const num = v => (Object.is(v, -0) ? '-0' : JSON.stringify(v));
  const body = layers.map(l => `{"t":${JSON.stringify(l.t)},"k":[${l.k.map(row => `[${row.map(num).join(',')}]`).join(',')}]}`).join(',');
  const json = Buffer.from(`{"v":1,"fps":${parsed.fps},"maxKey":${parsed.maxKey},"lastKey":${lastKey},"textures":${JSON.stringify(names)},"layers":[${body}]}`);
  const head = Buffer.alloc(8); head.write('RFX1'); head.writeUInt32LE(json.length, 4);
  return Buffer.concat([head, json]);
}

const RFX_KEYS = ['v', 'fps', 'maxKey', 'lastKey', 'textures', 'layers'];
export function parseRfx(input) {
  const b = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  check(b.length >= 9 && b.subarray(0, 4).toString('latin1') === 'RFX1', 'invalid RFX1 header');
  const length = b.readUInt32LE(4);
  check(length > 0 && length === b.length - 8, 'RFX1 jsonLen mismatch');
  let meta;
  try { meta = JSON.parse(b.subarray(8).toString('utf8')); } catch { throw new Error('STR: RFX1 JSON'); }
  check(meta && typeof meta === 'object' && !Array.isArray(meta), 'RFX1 meta');
  // Objects never reference other objects: unknown fields (hashes, dependency lists) are rejected.
  check(Object.keys(meta).length === RFX_KEYS.length && RFX_KEYS.every(k => Object.hasOwn(meta, k)), 'RFX1 fields (dependencies are not allowed)');
  check(meta.v === 1, 'RFX1 version');
  for (const key of ['fps', 'maxKey', 'lastKey']) check(Number.isSafeInteger(meta[key]) && meta[key] >= 0, `RFX1 ${key}`);
  check(Array.isArray(meta.textures) && meta.textures.length <= STR_LIMITS.layersMax * STR_LIMITS.texPerLayerMax
    && meta.textures.every(n => typeof n === 'string' && n.length > 0 && n.length <= STR_LIMITS.nameBytes), 'RFX1 textures');
  check(Array.isArray(meta.layers) && meta.layers.length <= STR_LIMITS.layersMax, 'RFX1 layers');
  let keys = 0, last = 0;
  for (const layer of meta.layers) {
    check(layer && Object.keys(layer).length === 2 && Array.isArray(layer.t) && Array.isArray(layer.k), 'RFX1 layer');
    check(layer.t.length <= STR_LIMITS.texPerLayerMax && layer.t.every(i => Number.isInteger(i) && i >= 0 && i < meta.textures.length), 'RFX1 layer texture index');
    keys += layer.k.length; check(keys <= STR_LIMITS.keysMax, 'RFX1 key budget');
    for (const row of layer.k) {
      check(Array.isArray(row) && row.length === KEY_FIELDS && row.every((v, i) => Number.isFinite(v) || (i === DELAY && v === null)), 'RFX1 key row');
      last = Math.max(last, row[0]);
    }
  }
  check(last === meta.lastKey, 'RFX1 lastKey mismatch');
  return meta;
}

// Rebuild the loader-shaped structure (what Str.js produces for texturePath) from an RFX1 object.
export function rfxToStr(meta, texturePath = '') {
  const layers = meta.layers.map(layer => ({
    texcnt: layer.t.length,
    texname: layer.t.map(i => `data\\texture\\effect\\${texturePath}${meta.textures[i]}`),
    anikeynum: layer.k.length,
    animations: layer.k.map(r => ({
      frame: r[0], type: r[1], pos: [r[2], r[3]], uv: r.slice(4, 12), xy: r.slice(12, 20), aniframe: r[20], anitype: r[21], delay: r[22] ?? Infinity,
      angle: r[23] / RAW_ANGLE, color: r.slice(24, 28).map(c => c / 255.0), srcalpha: r[28], destalpha: r[29], mtpreset: r[30],
    })),
  }));
  return { version: 0x94, texturePath, header: 'STRM', fps: meta.fps, maxKey: meta.maxKey, layernum: layers.length, layers };
}
