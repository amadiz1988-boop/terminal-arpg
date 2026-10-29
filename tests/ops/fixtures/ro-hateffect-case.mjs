// Original, tiny fixtures for the hat-effect packer (no client bytes). Writers here are independent of the code under test:
// every expected value is a literal declared in this file, then encoded into STR/BMP/TGA/Lua bytes.
// Also the probe entry for the in-memory mutation children: `node ro-hateffect-case.mjs <mode>`.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { brotliCompressSync, brotliDecompressSync, constants as zconstants } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const root = new URL('../../../scripts/lib/', import.meta.url);
const lib = name => import(new URL(name, root).href);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const BS = '\\';

// ---------- binary writers -------------------------------------------------------------------------------------------
const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const f32 = n => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
const name128 = text => { const b = Buffer.alloc(128); Buffer.from(text, 'latin1').copy(b); return b; };

/** key: {frame,type,pos,uv,xy,aniframe,anitype,delay,angle,color,src,dst,mt} -> 124 bytes */
export function keyBytes(k) {
  return Buffer.concat([i32(k.frame), u32(k.type), ...k.pos.map(f32), ...k.uv.map(f32), ...k.xy.map(f32), f32(k.aniframe), u32(k.anitype), f32(k.delay), f32(k.angle),
    ...k.color.map(f32), u32(k.src), u32(k.dst), u32(k.mt)]);
}
export function strBytes({ fps = 60, maxKey, layers, version = 0x94, magic = 'STRM' }) {
  const parts = [Buffer.from(magic, 'latin1'), u32(version), u32(fps), u32(maxKey), u32(layers.length), Buffer.alloc(16, 7)];
  for (const l of layers) parts.push(i32(l.names.length), ...l.names.map(name128), i32(l.keys.length), ...l.keys.map(keyBytes));
  return Buffer.concat(parts);
}
const key = (frame, type, extra = {}) => ({ frame, type, pos: [1.5, -2.25], uv: [0, 0, 1, 0, 0, 1, 1, 1], xy: [-10, -10, 10, -10, -10, 10, 10, 10], aniframe: 0, anitype: 1,
  delay: 4, angle: 512, color: [255, 128, 64, 255], src: 5, dst: 7, mt: 0, ...extra });
// A declared STR: two layers, a delta key with +Infinity delay and a -0 position, a repeated texture name.
export const DECLARED_STR = Object.freeze({
  fps: 60, maxKey: 30,
  layers: [
    { names: ['t1.bmp', 'shared.bmp'], keys: [key(0, 0), key(30, 1, { delay: Infinity, pos: [-0, 0.5], angle: 1024, color: [-255, 0, 51, 0] })] },
    { names: ['t2.tga', 't1.bmp'], keys: [key(5, 0, { anitype: 3, delay: 0.5, uv: [0.25, 0.125, 0.5, 0.125, 0.25, 0.75, 0.5, 0.75] })] },
  ],
});

/** pixels: array of [r,g,b] (24 bit) bottom-up rows are written by the helper from top-down input */
export function bmp24(width, height, topDown) {
  const stride = Math.ceil(width * 3 / 4) * 4, data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b] = topDown[y * width + x], o = (height - 1 - y) * stride + x * 3;
    data[o] = b; data[o + 1] = g; data[o + 2] = r;
  }
  const head = Buffer.alloc(54); head.write('BM'); head.writeUInt32LE(54 + data.length, 2); head.writeUInt32LE(54, 10); head.writeUInt32LE(40, 14);
  head.writeInt32LE(width, 18); head.writeInt32LE(height, 22); head.writeUInt16LE(1, 26); head.writeUInt16LE(24, 28); head.writeUInt32LE(data.length, 34);
  return Buffer.concat([head, data]);
}
export function bmp8(width, height, palette, topDownIndex) {
  const stride = Math.ceil(width / 4) * 4, data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[(height - 1 - y) * stride + x] = topDownIndex[y * width + x];
  const pal = Buffer.alloc(palette.length * 4);
  palette.forEach(([r, g, b], i) => { pal[i * 4] = b; pal[i * 4 + 1] = g; pal[i * 4 + 2] = r; });
  const head = Buffer.alloc(54); head.write('BM'); head.writeUInt32LE(54 + pal.length + data.length, 2); head.writeUInt32LE(54 + pal.length, 10); head.writeUInt32LE(40, 14);
  head.writeInt32LE(width, 18); head.writeInt32LE(height, 22); head.writeUInt16LE(1, 26); head.writeUInt16LE(8, 28); head.writeUInt32LE(palette.length, 46);
  return Buffer.concat([head, pal, data]);
}
/** flags bit 5 = top-left origin. pixels top-down [r,g,b,a]. rle: encode as one raw packet per row. */
export function tga32(width, height, topDown, { top = false, rle = false } = {}) {
  const order = [];
  for (let n = 0; n < height; n++) { const y = top ? n : height - 1 - n; for (let x = 0; x < width; x++) order.push(topDown[y * width + x]); }
  let body;
  if (!rle) body = Buffer.concat(order.map(([r, g, b, a]) => Buffer.from([b, g, r, a])));
  else {
    const out = [];
    for (let at = 0; at < order.length;) {
      const same = order[at].join() === order[at + 1]?.join();
      if (same) { let n = 1; while (at + n < order.length && n < 128 && order[at + n].join() === order[at].join()) n++; const [r, g, b, a] = order[at]; out.push(Buffer.from([0x80 | (n - 1), b, g, r, a])); at += n; }
      else { let n = 1; while (at + n < order.length && n < 128 && order[at + n].join() !== order[at + n + 1]?.join()) n++; out.push(Buffer.from([n - 1]), ...order.slice(at, at + n).map(([r, g, b, a]) => Buffer.from([b, g, r, a]))); at += n; }
    }
    body = Buffer.concat(out);
  }
  const head = Buffer.alloc(18); head[2] = rle ? 10 : 2; head.writeUInt16LE(width, 12); head.writeUInt16LE(height, 14); head[16] = 32; head[17] = 8 | (top ? 0x20 : 0);
  return Buffer.concat([head, body]);
}
export function tga24(width, height, topDown) {
  const head = Buffer.alloc(18); head[2] = 2; head.writeUInt16LE(width, 12); head.writeUInt16LE(height, 14); head[16] = 24;
  const rows = [];
  for (let y = height - 1; y >= 0; y--) for (let x = 0; x < width; x++) { const [r, g, b] = topDown[y * width + x]; rows.push(Buffer.from([b, g, r])); }
  return Buffer.concat([head, ...rows]);
}

// ---------- Lua 5.1 bytecode (table constructors only, what the client's lubs contain) -----------------------------------
const OP = { MOVE: 0, LOADK: 1, LOADBOOL: 2, GETGLOBAL: 5, GETTABLE: 6, SETGLOBAL: 7, SETTABLE: 9, NEWTABLE: 10, RETURN: 30 };
const abc = (op, a, b, c) => ((b << 23) | (c << 14) | (a << 6) | op) >>> 0;
const abx = (op, a, bx) => ((bx << 14) | (a << 6) | op) >>> 0;
function luaFile(emit) {
  const constants = [], k = value => {
    let at = constants.findIndex(c => c === value); if (at < 0) { constants.push(value); at = constants.length - 1; } return at;
  };
  const code = [];
  emit({ k, rk: value => 0x100 | k(value), code });
  const size = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const str = text => Buffer.concat([size(text.length + 1), Buffer.from(text, 'latin1'), Buffer.from([0])]);
  const consts = constants.map(c => typeof c === 'number' ? Buffer.concat([Buffer.from([3]), (() => { const b = Buffer.alloc(8); b.writeDoubleLE(c); return b; })()])
    : typeof c === 'boolean' ? Buffer.from([1, c ? 1 : 0]) : Buffer.concat([Buffer.from([4]), str(c)]));
  const header = Buffer.from([0x1b, 0x4c, 0x75, 0x61, 0x51, 0, 1, 4, 4, 4, 8, 0]);
  const func = Buffer.concat([size(0), i32(0), i32(0), Buffer.from([0, 0, 2, 8]), i32(code.length), ...code.map(u32), i32(constants.length), ...consts, i32(0), i32(0), i32(0), i32(0)]);
  return Buffer.concat([header, func]);
}
export const idsLub = table => luaFile(({ k, rk, code }) => {
  code.push(abc(OP.NEWTABLE, 0, 0, 0));
  for (const [name, id] of Object.entries(table)) code.push(abc(OP.SETTABLE, 0, rk(name), rk(id)));
  code.push(abx(OP.SETGLOBAL, 0, k('HatEFID')), abc(OP.RETURN, 0, 1, 0));
});
export const infoLub = table => luaFile(({ k, rk, code }) => {
  code.push(abx(OP.GETGLOBAL, 0, k('HatEFID')), abc(OP.NEWTABLE, 1, 0, 0));
  for (const [name, fields] of Object.entries(table)) {
    code.push(abc(OP.GETTABLE, 2, 0, rk(name)), abc(OP.NEWTABLE, 3, 0, 0));
    for (const [field, value] of Object.entries(fields)) {
      if (typeof value === 'boolean') { code.push(abc(OP.LOADBOOL, 4, value ? 1 : 0, 0), abc(OP.SETTABLE, 3, rk(field), 4)); }
      else code.push(abc(OP.SETTABLE, 3, rk(field), rk(value)));
    }
    code.push(abc(OP.SETTABLE, 1, 2, 3));
  }
  code.push(abx(OP.SETGLOBAL, 1, k('hatEffectTable')), abc(OP.RETURN, 0, 1, 0));
});

// One-action effect ACT + SPR (an RGBA frame and an indexed frame), original bytes.
export function effectSprAct() {
  const spr = Buffer.alloc(8 + 8 + 4 + 8 + 1024);
  Buffer.from([83, 80, 1, 2, 1, 0, 1, 0]).copy(spr);
  spr.writeUInt16LE(2, 8); spr.writeUInt16LE(1, 10); spr.writeUInt16LE(2, 12); Buffer.from([1, 2]).copy(spr, 14);
  spr.writeUInt16LE(1, 16); spr.writeUInt16LE(2, 18); spr.set([10, 20, 30, 255, 40, 50, 60, 128], 20);
  for (let i = 0; i < 256; i++) spr.set([i, 255 - i, 7, 0], 28 + i * 4);
  const parts = [Buffer.from([65, 67, 5, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), i32(1), Buffer.alloc(32), i32(2)];
  for (const [idx, type] of [[0, 0], [0, 1]]) parts.push(i32(idx * 3), i32(-4), i32(idx), i32(0), Buffer.from([255, 255, 255, 255]), f32(1), f32(1), i32(0), i32(type), i32(0), i32(0));
  parts.push(i32(-1), i32(0), i32(0)); parts.push(i32(0), f32(4));
  return { spr, act: Buffer.concat(parts) };
}

// ---------- client tree + MANIFEST ----------------------------------------------------------------------------------------
export const SPR_DIR = `data${BS}sprite${BS}${'이팩트'}${BS}digital_space${BS}digital_space`;
export function makeClient(dir, { files, origin = 'data.grf', manifestName = 'MANIFEST.csv' }) {
  const rows = ['cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner'];
  files.forEach(({ path, bytes, source = origin, priority = 3, variant = 0 }) => {
    const safe = path.replace(/[^\x20-\x7e]/g, c => `_u${c.charCodeAt(0).toString(16)}`);
    const file = join(dir, source.replace(/\.grf$/, ''), ...safe.split(BS));
    mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, bytes);
    rows.push(['', path, safe, source, bytes.length, sha(bytes), path.slice(-3), priority, variant, 0].join(','));
  });
  writeFileSync(join(dir, manifestName), rows.join('\n') + '\n');
  return { raw: dir, manifest: join(dir, manifestName) };
}

// Textures with boundary pixels for the BMP key rule (r>230 && g<20 && b>230 -> 0,0,0,0).
const KEY_CASES = [
  [[231, 19, 231], [0, 0, 0, 0]], [[255, 0, 255], [0, 0, 0, 0]], [[230, 19, 231], [230, 19, 231, 255]], [[231, 20, 231], [231, 20, 231, 255]],
  [[231, 19, 230], [231, 19, 230, 255]], [[231, 19, 255], [0, 0, 0, 0]], [[0, 0, 0], [0, 0, 0, 255]], [[10, 200, 30], [10, 200, 30, 255]],
];
export const BMP_KEY = Object.freeze({ width: 4, height: 2, input: KEY_CASES.map(([rgb]) => rgb), expected: KEY_CASES.map(([, rgba]) => rgba) });
const TGA_PIXELS = [[255, 0, 255, 255], [255, 0, 255, 0], [255, 1, 255, 255], [254, 0, 255, 255], [1, 2, 3, 4], [9, 8, 7, 255]]; // 3x2 top-down
export const TGA_EXPECT = [[0, 0, 0, 0], [0, 0, 0, 0], [255, 1, 255, 255], [254, 0, 255, 255], [1, 2, 3, 4], [9, 8, 7, 255]];

export const EVENT_EXPECT = Array.from({ length: 6 }, () => [7, 8, 9, 255]);
const EVENT_T3 = tga32(3, 2, EVENT_EXPECT);
const flat = (w, h, rgb) => Array.from({ length: w * h }, () => rgb);
export const FIXTURE = {
  sharedA: bmp24(4, 2, flat(4, 2, [10, 20, 30])),
  sharedB: bmp24(4, 2, flat(4, 2, [200, 100, 50])),
  decoy: bmp24(4, 2, flat(4, 2, [1, 2, 3])),
  t1: bmp24(BMP_KEY.width, BMP_KEY.height, BMP_KEY.input),
  t2: tga32(3, 2, TGA_PIXELS),
  t3: tga32(3, 2, TGA_PIXELS, { top: true, rle: true }),
  t4: bmp8(2, 2, [[0, 0, 0], [255, 0, 255], [40, 50, 60]], [0, 1, 2, 1]),
};
const strA = strBytes(DECLARED_STR);
const strB = strBytes({ fps: 30, maxKey: 10, layers: [{ names: ['shared.bmp', 't3.tga'], keys: [key(0, 0), key(10, 0)] }] });
const strMissing = strBytes({ fps: 30, maxKey: 0, layers: [{ names: ['gone.bmp'], keys: [key(0, 0)] }] });
const strBig = strBytes({ fps: 30, maxKey: 0, layers: [{ names: ['huge.tga'], keys: [key(0, 0)] }] });
const strKr = strBytes({ fps: 24, maxKey: 3, layers: [{ names: ['t4.bmp'], keys: [key(0, 0), key(3, 0)] }] });
export function hugeTga() {
  const pixels = randomBytes(1024 * 1024 * 4); // incompressible: > 512 KiB after Brotli
  const head = Buffer.alloc(18); head[2] = 2; head.writeUInt16LE(1024, 12); head.writeUInt16LE(1024, 14); head[16] = 32; head[17] = 8;
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 2] === 255 && pixels[i + 1] === 0 && pixels[i] === 255) pixels[i + 1] = 1; // never exact #FF00FF
  return Buffer.concat([head, pixels]);
}

// Structured, compressible 1024x512 texture: ~546 KB at Brotli q5 (over the 512 KiB hard limit), ~443 KB at q11 (under it).
const COMPRESSIBLE = { w: 1024, h: 512 };
export function compressiblePixels() {
  const { w, h } = COMPRESSIBLE, px = Buffer.alloc(w * h * 4); let seed = 12345;
  for (let i = 0; i < w * h; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    const v = ((i % w) * 3 + Math.floor(i / w) * 5 + ((seed >>> 16) & 15)) & 255;
    px[4 * i] = v; px[4 * i + 1] = v ^ 0x55; px[4 * i + 2] = v >> 1; px[4 * i + 3] = 255;
  }
  return px;
}
export function compressibleTga() {
  const { w, h } = COMPRESSIBLE, px = compressiblePixels();
  const head = Buffer.alloc(18); head[2] = 2; head.writeUInt16LE(w, 12); head.writeUInt16LE(h, 14); head[16] = 32; head[17] = 8;
  return Buffer.concat([head, px]);
}

const TABLES = `data${BS}luafiles514${BS}lua files${BS}hateffectinfo${BS}`;
const EFFECT = `data${BS}texture${BS}effect${BS}`;
export function buildClients(base, { big = hugeTga() } = {}) {
  const spr = effectSprAct();
  const twIds = { HAT_EF_A: 1, HAT_EF_B: 2, HAT_EF_SPR: 3, HAT_EF_NUM: 4, HAT_EF_MISS: 5, HAT_EF_BIG: 6, HAT_EF_a: 7 };
  const twInfo = {
    HAT_EF_A: { resourceFileName: `efst_a${BS}a.str`, hatEffectPos: -8, hatEffectPosX: 2, isRenderBeforeCharacter: true, isAdjustPositionWhenShrinkState: true },
    HAT_EF_B: { resourceFileName: `efst_b${BS}b.str`, hatEffectPos: 0, hatEffectPosX: 0, isAttachedHead: true, isIgnoreRiding: true, hatEffectExtraDoramY: 3 },
    HAT_EF_SPR: { hatEffectID: 1240, hatEffectPos: 1, hatEffectPosX: 0 },
    HAT_EF_NUM: { hatEffectID: 2310 },
    HAT_EF_MISS: { resourceFileName: `efst_m${BS}m.str` },
    HAT_EF_BIG: { resourceFileName: `efst_big${BS}big.str` },
  };
  const krIds = { HAT_EF_KR: 8, HAT_EF_A: 1 }, krInfo = { HAT_EF_KR: { resourceFileName: `efst_k${BS}k.str`, hatEffectPos: 5 }, HAT_EF_A: { resourceFileName: `efst_a${BS}a.str`, hatEffectPos: 99 } };
  const tw = makeClient(join(base, 'tw'), { files: [
    { path: TABLES + 'hateffectids.lub', bytes: idsLub(twIds) }, { path: TABLES + 'hateffectinfo.lub', bytes: infoLub(twInfo) },
    { path: `${EFFECT}efst_a${BS}a.str`, bytes: strA }, { path: `${EFFECT}efst_a${BS}t1.bmp`, bytes: FIXTURE.t1 }, { path: `${EFFECT}efst_a${BS}t2.tga`, bytes: FIXTURE.t2 },
    { path: `${EFFECT}efst_a${BS}shared.bmp`, bytes: FIXTURE.sharedA },
    { path: `${EFFECT}efst_b${BS}b.str`, bytes: strB }, { path: `${EFFECT}efst_b${BS}shared.bmp`, bytes: FIXTURE.sharedB }, { path: `${EFFECT}efst_b${BS}t3.tga`, bytes: FIXTURE.t3 },
    // flat decoys: the client folder layout puts textures next to the STR, so these must never be picked
    { path: `${EFFECT}t1.bmp`, bytes: FIXTURE.decoy }, { path: `${EFFECT}shared.bmp`, bytes: FIXTURE.decoy }, { path: `${EFFECT}t2.tga`, bytes: FIXTURE.t3 },
    { path: `${EFFECT}efst_m${BS}m.str`, bytes: strMissing }, { path: `${EFFECT}gone.bmp`, bytes: FIXTURE.decoy },
    { path: `${EFFECT}efst_big${BS}big.str`, bytes: strBig }, { path: `${EFFECT}efst_big${BS}huge.tga`, bytes: big },
    { path: SPR_DIR + '.spr', bytes: spr.spr }, { path: SPR_DIR + '.act', bytes: spr.act },
    // same path in a higher-priority archive wins (event=1 < data=3)
    { path: `${EFFECT}efst_b${BS}t3.tga`, bytes: EVENT_T3, source: 'event.grf', priority: 1 },
  ] });
  const kr = makeClient(join(base, 'kr'), { origin: 'data.grf', files: [
    { path: `${EFFECT}efst_k${BS}k.str`, bytes: strKr }, { path: `${EFFECT}efst_k${BS}t4.bmp`, bytes: FIXTURE.t4 },
    { path: `${EFFECT}efst_a${BS}a.str`, bytes: strB }, // would shadow TW's STR if the order were wrong
  ] });
  return { tw, kr, lubs: { twIds: idsLub(twIds), twInfo: infoLub(twInfo), krIds: idsLub(krIds), krInfo: infoLub(krInfo) }, spr };
}

export async function buildStore(base, { ids = [1, 2, 3, 4, 5, 6, 8], useKr = true, out, deferOversize = true, big } = {}) {
  const { manifestSource, chainSources } = await lib('ro-hateffect-source.mjs');
  const { readHatTables } = await lib('ro-hateffect-tables.mjs');
  const { buildHatEffects } = await lib('ro-hateffect-pack.mjs');
  const c = buildClients(base, big ? { big } : undefined);
  const sources = chainSources([manifestSource({ origin: 'tw', ...c.tw }), ...(useKr ? [manifestSource({ origin: 'kr', ...c.kr })] : [])]);
  const tables = readHatTables([{ origin: 'tw', ids: c.lubs.twIds, info: c.lubs.twInfo }, ...(useKr ? [{ origin: 'kr', ids: c.lubs.krIds, info: c.lubs.krInfo }] : [])]);
  const built = buildHatEffects({ out, ids, tables, sources, client: sha('fixture'), deferOversize });
  return { built, tables, sources, clients: c };
}

export const snapshot = dir => readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
  .map(f => { const file = join(f.parentPath, f.name); assert(file.endsWith('.br')); return [file.slice(dir.length).replaceAll('\\', '/'), sha(readFileSync(file))]; })
  .sort(([a], [b]) => a.localeCompare(b));
export const brDecode = file => brotliDecompressSync(readFileSync(file));
export const brEncode = bytes => brotliCompressSync(bytes);

// ---------- probe modes (run in children so source mutations can be injected) ---------------------------------------------
async function modeTexture() {
  const { decodeTexture, accountedBytes, toPowerOfTwo } = await lib('ro-hateffect-texture.mjs');
  const bmp = decodeTexture('k.bmp', bmp24(BMP_KEY.width, BMP_KEY.height, BMP_KEY.input));
  assert.deepEqual([...bmp.rgba], BMP_KEY.expected.flat());
  const tga = decodeTexture('a.tga', tga32(3, 2, TGA_PIXELS)), top = decodeTexture('a.tga', tga32(3, 2, TGA_PIXELS, { top: true })), rle = decodeTexture('a.tga', tga32(3, 2, TGA_PIXELS, { rle: true, top: true }));
  for (const t of [tga, top, rle]) assert.deepEqual([...t.rgba], TGA_EXPECT.flat());
  // TGA 24-bit and BMP are keyed by DIFFERENT rules: 24-bit TGA keeps magenta, BMP clears it.
  assert.deepEqual([...decodeTexture('m.tga', tga24(1, 1, [[255, 0, 255]])).rgba], [255, 0, 255, 255]);
  assert.deepEqual([...decodeTexture('m.bmp', bmp24(1, 1, [[255, 0, 255]])).rgba], [0, 0, 0, 0]);
  // 32-bit TGA keys only EXACT #FF00FF; the BMP threshold (r>230,g<20,b>230) does not apply to TGA.
  assert.deepEqual([...decodeTexture('m.tga', tga32(1, 1, [[240, 5, 240, 255]])).rgba], [240, 5, 240, 255]);
  const p8 = decodeTexture('p.bmp', FIXTURE.t4);
  assert.deepEqual([...p8.rgba], [0, 0, 0, 255, 0, 0, 0, 0, 40, 50, 60, 255, 0, 0, 0, 0]); // 8-bit BMP goes through the same keying (index 1 = #FF00FF)
  // Utils/WebGL.js toPowerOfTwo: sides rounded up to a power of two; the account counts the rounded size.
  for (const [n, p] of [[1, 1], [2, 2], [3, 4], [100, 128], [128, 128], [129, 256], [900, 1024], [1024, 1024]]) assert.equal(toPowerOfTwo(n), p, `pow2(${n})`);
  assert.equal(accountedBytes(100, 33), 128 * 64 * 4);
  assert.throws(() => decodeTexture('wide.bmp', bmp24(1025, 1, flat(1025, 1, [1, 2, 3]))), /BMP size/);
  assert.throws(() => decodeTexture('x.png', Buffer.alloc(64)), /unsupported format/);
  assert.throws(() => decodeTexture('x.bmp', Buffer.alloc(64)), /BMP header/);
}
async function modeStr() {
  const { parseStr, strToRfx, parseRfx, rfxToStr, strObject } = await lib('ro-hateffect-str.mjs');
  const bytes = strBytes(DECLARED_STR), parsed = parseStr(bytes, `efst_a${BS}`);
  assert.equal(parsed.header, 'STRM'); assert.equal(parsed.version, 0x94); assert.equal(parsed.fps, 60); assert.equal(parsed.maxKey, 30); assert.equal(parsed.layernum, 2);
  assert.deepEqual(parsed.layers[0].texname, [`data${BS}texture${BS}effect${BS}efst_a${BS}t1.bmp`, `data${BS}texture${BS}effect${BS}efst_a${BS}shared.bmp`]);
  const [k0, k1] = parsed.layers[0].animations;
  assert.equal(k0.angle, 512 / (1024 / 360)); assert.equal(k1.angle, 1024 / (1024 / 360));
  assert.deepEqual(k0.color, [255 / 255, 128 / 255, 64 / 255, 255 / 255]); assert.deepEqual(k0.pos, [1.5, -2.25]);
  assert.equal(k1.delay, Infinity); assert.ok(Object.is(k1.pos[0], -0)); assert.deepEqual([k0.srcalpha, k0.destalpha, k1.type], [5, 7, 1]);
  assert.equal(parsed.layers[1].animations[0].anitype, 3); assert.deepEqual(parsed.layers[1].animations[0].uv.slice(0, 2), [0.25, 0.125]);
  // RFX1 round trip keeps every value bit-exact (including -0 and +Infinity) and the texture list is names only.
  const rfx = strToRfx(parsed), meta = parseRfx(rfx);
  assert.deepEqual(meta.textures, ['t1.bmp', 'shared.bmp', 't2.tga']); assert.equal(meta.lastKey, 30);
  assert.deepEqual(meta.layers.map(l => l.t), [[0, 1], [2, 0]]);
  assert.deepStrictEqual(strObject(rfxToStr(meta, `efst_a${BS}`)), strObject(parsed));
  assert.equal(rfx.toString('utf8', 8).includes('Infinity'), false);
  // toto.str-style broken maxKey: stored as is, never repaired; lastKey is the real last key.
  const broken = parseRfx(strToRfx(parseStr(strBytes({ ...DECLARED_STR, maxKey: 0x6d617246 }), '')));
  assert.equal(broken.maxKey, 0x6d617246); assert.equal(broken.lastKey, 30);
  // strict readers
  assert.throws(() => parseStr(strBytes({ ...DECLARED_STR, magic: 'XXXX' }), ''), /incorrect header/);
  assert.throws(() => parseStr(strBytes({ ...DECLARED_STR, version: 0x95 }), ''), /unsupported version/);
  assert.throws(() => parseStr(bytes.subarray(0, bytes.length - 3), ''), /truncated/);
  const bad = JSON.parse(rfx.subarray(8).toString()); bad.dependencies = [];
  const text = Buffer.from(JSON.stringify(bad)), withDeps = Buffer.concat([rfx.subarray(0, 4), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(text.length); return b; })(), text]);
  assert.throws(() => parseRfx(withDeps), /dependencies are not allowed/);
}
async function modeBuild() {
  const base = mkdtempSync(join(tmpdir(), 'hatfx-')), outA = join(base, 'a'), outB = join(base, 'b');
  try {
    const { readHatEffects } = await lib('ro-hateffect-consumer.mjs');
    const { built, tables, sources, clients } = await buildStore(base, { out: outA });
    // classification
    assert.deepEqual(built.details.map(d => d.id), [1, 2, 3, 8]);
    assert.deepEqual(built.unsupported.map(u => [u.id, u.reason]), [[4, 'NO_ROBROWSER_EFFECT 2310']]);
    assert.deepEqual(built.missing.map(m => [m.id, m.code, m.textures?.map(t => t.code)]), [[5, 'TEXTURE_UNAVAILABLE', ['TEXTURE_MISSING']]]);
    assert.deepEqual(built.oversizeDeferred.map(d => [d.id, d.objects[0].kind, d.objects[0].name]), [[6, 'texture', 'huge.tga']]);
    assert(built.oversizeDeferred[0].objects[0].enc > 524288);
    // KR fills only what TW lacks: id 8 from KR, id 1 stays TW's table row and TW's STR
    assert.equal(tables.entries.get(8).tableOrigin, 'kr'); assert.equal(tables.entries.get(1).tableOrigin, 'tw'); assert.equal(tables.entries.get(1).pos, -8);
    // readback with the independent consumer
    const loaded = await readHatEffects(outA, built.rootRel);
    assert.deepEqual([...loaded.entries.keys()], [1, 2, 3, 8]);
    const e1 = loaded.entries.get(1), e2 = loaded.entries.get(2), e3 = loaded.entries.get(3), e8 = loaded.entries.get(8);
    assert.deepEqual([e1.pos, e1.posX, e1.before, e1.head, e1.adjPos], [-8, 2, true, false, true]);
    assert.deepEqual([e2.head, e2.ignoreRiding, e2.doramY, e2.before], [true, true, 3, false]);
    assert.deepEqual(e3.effect, { file: 'digital_space/digital_space', repeat: true, attached: true, head: false, before: true, yOffset: 0 });
    assert.equal(e3.kind, 'spr'); assert.equal(e8.kind, 'str');
    const obj = row => loaded.objects.get(`obj/${row[0]}.rtx`);
    // texture directory = the STR's own directory: same file name in two directories gives two different textures
    const sharedA = obj(e1.tex[1]), sharedB = obj(e2.tex[0]);
    assert.deepEqual([...sharedA.rgba.subarray(0, 4)], [10, 20, 30, 255]); assert.deepEqual([...sharedB.rgba.subarray(0, 4)], [200, 100, 50, 255]);
    assert.notEqual(e1.tex[1][0], e2.tex[0][0]);
    // the decoy in the flat folder is not stored at all
    assert.deepEqual([...obj(e1.tex[0]).rgba], BMP_KEY.expected.flat());     // t1.bmp from efst_a, keyed
    assert.deepEqual([...obj(e1.tex[2]).rgba], TGA_EXPECT.flat());           // t2.tga from efst_a
    assert.deepEqual([...obj(e2.tex[1]).rgba], EVENT_EXPECT.flat());      // event.grf (priority 1) wins over the data.grf copy of efst_b\t3.tga
    // layer 2 of A names t1.bmp again: the animation lists each texture once (3 unique names for 4 layer slots)
    assert.equal(e1.tex.length, 3);
    assert.equal(tables.names.get(7), 'HAT_EF_a'); assert.equal(tables.names.get(1), 'HAT_EF_A'); assert.equal(tables.entries.get(7), undefined);
    // accounting: pow2 bytes for textures, raw bytes for RFX1
    assert.equal(e1.tex[0][2], 4 * 2 * 4); assert.equal(e1.tex[1][2], 4 * 2 * 4); assert.equal(e1.tex[2][2], 4 * 2 * 4);
    assert.equal(e8.tex[0][2], 2 * 2 * 4);
    // deferred id leaves no object behind: only files reachable from the shard exist
    const files = snapshot(outA).map(([f]) => f);
    const referenced = new Set([`/${built.rootRel}.br`]);
    for (const rel of loaded.shards.keys()) referenced.add(`/${rel}.br`);
    for (const rel of loaded.objects.keys()) referenced.add(`/${rel}.br`);
    assert.deepEqual(files.filter(f => !referenced.has(f)), [], 'store holds only referenced files');
    assert.equal(files.length, built.state.files);
    // determinism: same inputs again -> nothing written; a second store is byte-identical
    const again = await buildStore(base, { out: outA });
    assert.equal(again.built.state.written, 0); assert.equal(again.built.rootRel, built.rootRel);
    await buildStore(base, { out: outB });
    assert.deepEqual(snapshot(outA), snapshot(outB));
    // strict mode refuses instead of deferring
    await assert.rejects(buildStore(base, { out: join(base, 'strict'), deferOversize: false }), /CAP_EXCEEDED encoded object hatfx:6/);
    // sources: TW root first
    assert.equal(built.sources.filter(s => s.origin === 'kr').length, 2);
    assert(clients && sources);
    console.log('HATFX_BUILD_OK');
  } finally { rmSync(base, { recursive: true, force: true }); }
}

async function modeConsumer() {
  const base = mkdtempSync(join(tmpdir(), 'hatfx-c-'));
  try {
    const { readHatEffects } = await lib('ro-hateffect-consumer.mjs');
    const { sha256 } = await lib('ro-appearance-pack.mjs');
    const out = join(base, 'ok');
    const { built } = await buildStore(base, { out, ids: [1, 2, 3] });
    await readHatEffects(out, built.rootRel); // baseline passes
    const { cpSync, readdirSync: ls, writeFileSync: wf } = await import('node:fs');
    const NL = String.fromCharCode(10);
    const files = dir => ls(dir, { recursive: true }).map(f => f.replaceAll('\\', '/')).filter(f => f.endsWith('.br')).map(f => f.slice(0, -3));
    const read = (dir, rel) => brDecode(join(dir, `${rel}.br`));
    const write = (dir, rel, bytes) => wf(join(dir, `${rel}.br`), brEncode(bytes));
    const hashed = (kind, bytes, ext) => `${kind}${sha256(bytes).slice(0, 16)}${ext}`;
    // Rewrite shard (and optionally root / assetSet) the way a hostile or buggy producer would: every content hash stays self-consistent.
    const rewrite = (dir, rootRel, { shard: editShard, root: editRoot, drop } = {}) => {
      const shardRel = files(dir).find(f => f.startsWith('shard/')), shard = JSON.parse(read(dir, shardRel));
      editShard?.(shard);
      const sb = Buffer.from(JSON.stringify(shard)), srel = hashed('shard/hatfx.', sb, '.json'); write(dir, srel, sb);
      const root = JSON.parse(read(dir, rootRel)); root.shards.hatfx = srel;
      const objs = files(dir).filter(f => f.startsWith('obj/') && !(drop ?? []).includes(f));
      root.assetSet = sha256([...objs, srel].sort((a, b) => a.localeCompare(b, 'en')).join(NL));
      editRoot?.(root);
      const rb = Buffer.from(JSON.stringify(root)), rr = hashed('root.', rb, '.json'); write(dir, rr, rb); return rr;
    };
    const attempt = async (label, mutate, pattern) => {
      const dir = join(base, label); cpSync(out, dir, { recursive: true });
      const root = await mutate(dir, built.rootRel);
      await assert.rejects(readHatEffects(dir, root ?? built.rootRel), pattern, label);
    };
    await attempt('shard-field', (dir, r) => rewrite(dir, r, { shard: s => { s.entries[1].extra = 1; } }), /entry 1 fields/);
    await attempt('shard-oversize', (dir, r) => rewrite(dir, r, { shard: s => { s.pad = randomBytes(12000).toString('hex'); } }), /encoded budget|fields/);
    await attempt('root-schema', (dir, r) => rewrite(dir, r, { root: root => { root.schema = 'ro-hatfx-root-v2'; } }), /schema/);
    await attempt('root-assetset', (dir, r) => rewrite(dir, r, { root: root => { root.assetSet = '0'.repeat(64); } }), /assetSet/);
    await attempt('root-limits', (dir, r) => rewrite(dir, r, { root: root => { root.limits.rtxEncMax = 2097152; } }), /limits/);
    await attempt('missing-object', (dir) => { rmSync(join(dir, `${files(dir).find(f => f.endsWith('.rfx'))}.br`)); }, /ENOENT/);
    // accounting lies, each with a self-consistent hash chain so ONLY the named check can reject it
    await attempt('enc-mismatch', (dir, r) => rewrite(dir, r, { shard: s => { s.entries[1].tex[0][1] += 1; } }), /enc does not match/);
    await attempt('dec-mismatch', (dir, r) => rewrite(dir, r, { shard: s => { s.entries[1].tex[0][2] += 4; } }), /dec does not match/);
    await attempt('object-hash', (dir, r) => {
      const shardRel = files(dir).find(f => f.startsWith('shard/')), shard = JSON.parse(read(dir, shardRel)), row = shard.entries[1].tex[0];
      const rel = `obj/${row[0]}.rtx`, bytes = Buffer.from(read(dir, rel)); bytes[bytes.length - 1] ^= 1; write(dir, rel, bytes); // same name, different content
      return rewrite(dir, r, { shard: s => { s.entries[1].tex[0][1] = brEncode(bytes).length; } });
    }, /hash mismatch/);
    // an RFX1 that names another object is rejected even though its hash, size and accounting are right (object -> object dependency)
    await attempt('rfx-dependency', (dir, r) => {
      const shardRel = files(dir).find(f => f.startsWith('shard/')), shard = JSON.parse(read(dir, shardRel));
      const old = shard.entries[1].str, oldRel = `obj/${old[0]}.rfx`, meta = JSON.parse(read(dir, oldRel).subarray(8).toString());
      meta.dependencies = [shard.entries[1].tex[0][0]];
      const text = Buffer.from(JSON.stringify(meta)), head = Buffer.alloc(8); head.write('RFX1'); head.writeUInt32LE(text.length, 4);
      const bytes = Buffer.concat([head, text]), nrel = hashed('obj/', bytes, '.rfx'); write(dir, nrel, bytes);
      return rewrite(dir, r, { shard: s => { s.entries[1].str = [nrel.slice(4, 20), brEncode(bytes).length, bytes.length]; }, drop: [oldRel] });
    }, /dependencies are not allowed/);
    // the entry's texture list has to match the animation's texture names
    await attempt('tex-count', (dir, r) => {
      const shard = JSON.parse(read(dir, files(dir).find(f => f.startsWith('shard/')))), last = shard.entries[1].tex.at(-1)[0];
      return rewrite(dir, r, { shard: s => { s.entries[1].tex.pop(); }, drop: [`obj/${last}.rtx`] });
    }, /texture list/);
    console.log('HATFX_CONSUMER_OK');
  } finally { rmSync(base, { recursive: true, force: true }); }
}
async function modeCaps() {
  const base = mkdtempSync(join(tmpdir(), 'hatfx-k-'));
  try {
    const { manifestSource } = await lib('ro-hateffect-source.mjs');
    const { buildHatEffects } = await lib('ro-hateffect-pack.mjs');
    const c = buildClients(base);
    const sources = manifestSource({ origin: 'tw', ...c.tw }), entries = new Map(), names = new Map();
    // 3000 ids that all point at one STR but differ in position: the shard (one file) must stay <= 8 KiB br or the build stops.
    for (let id = 1; id <= 3000; id++) { names.set(id, `HAT_EF_${id}`); entries.set(id, { id, name: `HAT_EF_${id}`, resource: `efst_b${BS}b.str`, pos: Number(randomBytes(3).readUIntBE(0, 3)) / 1000, tableOrigin: 'tw' }); }
    const out = join(base, 'caps');
    assert.throws(() => buildHatEffects({ out, ids: [...entries.keys()], tables: { entries, names }, sources, client: sha('caps') }), /CAP_EXCEEDED shard/);
    // nothing past the failed shard is published: no shard, no root
    const written = readdirSync(out, { recursive: true }).filter(f => /^(shard|root)/.test(String(f).replaceAll('\\', '/')));
    assert.deepEqual(written, []);
    console.log('HATFX_CAPS_OK');
  } finally { rmSync(base, { recursive: true, force: true }); }
}
async function modeWriter() {
  const base = mkdtempSync(join(tmpdir(), 'hatfx-w-'));
  try {
    const { makeWriter, sha256 } = await lib('ro-appearance-pack.mjs');
    const { makeRtx } = await lib('ro-hateffect-texture.mjs');
    // one object over the 512 KiB hard limit is refused before anything is written; at/below it is accepted
    const big = makeRtx(400, 400, randomBytes(400 * 400 * 4)), writer = makeWriter({ out: join(base, 'w') });
    assert(brotliCompressSync(big).length > 524288 && brotliCompressSync(big).length < 1048576); // just over the hard limit, so raising the limit would let it in
    assert.throws(() => writer.put(`obj/${sha256(big).slice(0, 16)}.rtx`, big), /CAP_EXCEEDED encoded object/);
    assert.equal(writer.state.files, 0); assert.deepEqual(readdirSync(base), []);
    const ok = makeRtx(256, 256, randomBytes(256 * 256 * 4)); // ~256 KiB incompressible: above the 256 KiB object target, below the texture hard limit
    assert(brotliCompressSync(ok).length > 262144 && brotliCompressSync(ok).length <= 524288);
    assert.doesNotThrow(() => writer.put(`obj/${sha256(ok).slice(0, 16)}.rtx`, ok));
    // q11: structured texture that is over the hard limit at q5 (546 KB) and under it at q11 (443 KB) is accepted
    const dense = makeRtx(COMPRESSIBLE.w, COMPRESSIBLE.h, compressiblePixels());
    assert(brotliCompressSync(dense, { params: { [zconstants.BROTLI_PARAM_QUALITY]: 5 } }).length > 524288);
    assert.doesNotThrow(() => writer.put(`obj/${sha256(dense).slice(0, 16)}.rtx`, dense));
    assert(statSync(join(base, 'w', `obj/${sha256(dense).slice(0, 16)}.rtx.br`)).size <= 524288);
    console.log('HATFX_WRITER_OK');
  } finally { rmSync(base, { recursive: true, force: true }); }
}

async function modeBuildQ11() {
  const base = mkdtempSync(join(tmpdir(), 'hatfx-q-')), out = join(base, 'o');
  try {
    const { readHatEffects } = await lib('ro-hateffect-consumer.mjs');
    const { sha256 } = await lib('ro-appearance-pack.mjs');
    const big = compressibleTga();
    const q = (bytes, n) => brotliCompressSync(bytes, { params: { [zconstants.BROTLI_PARAM_QUALITY]: n } }).length;
    const { built } = await buildStore(base, { out, big });
    // the same STR that is deferred at q5 is built at q11 (the 420512 case): not deferred, shard lists it, consumer reads it
    assert.deepEqual(built.oversizeDeferred, []);
    assert.deepEqual(built.details.map(d => d.id), [1, 2, 3, 6, 8]);
    const loaded = await readHatEffects(out, built.rootRel);
    assert(loaded.entries.has(6));
    const rtxFiles = readdirSync(join(out, 'obj')).filter(f => f.endsWith('.rtx.br')).map(f => join(out, 'obj', f));
    const largest = rtxFiles.map(f => ({ f, enc: statSync(f).size })).sort((a, b) => b.enc - a.enc)[0];
    const raw = brDecode(largest.f);
    assert(q(raw, 5) > 524288 && largest.enc <= 524288 && largest.enc === q(raw, 11)); // q5 would have been refused
    assert.equal(sha256(raw).slice(0, 16), largest.f.match(/([a-f0-9]{16})\.rtx\.br$/)[1]);
    console.log('HATFX_Q11_OK');
  } finally { rmSync(base, { recursive: true, force: true }); }
}

async function modeQ5Others() {
  const base = mkdtempSync(join(tmpdir(), 'hatfx-o-')), out = join(base, 'o');
  try {
    await buildStore(base, { out });
    const q = (bytes, n) => brotliCompressSync(bytes, { params: { [zconstants.BROTLI_PARAM_QUALITY]: n } });
    const seen = { rfx: 0, rap: 0, rtx: 0 };
    for (const f of readdirSync(join(out, 'obj'))) {
      const kind = f.split('.')[1], file = join(out, 'obj', f), raw = brDecode(file);
      seen[kind]++;
      assert(readFileSync(file).equals(q(raw, kind === 'rtx' ? 11 : 5)), `${f}: unexpected compression quality`);
      if (kind !== 'rtx') assert(!q(raw, 11).equals(q(raw, 5)), `${f}: q5 and q11 must differ here so the check can see a change`);
    }
    assert(seen.rfx > 0 && seen.rap > 0 && seen.rtx > 0);
    console.log('HATFX_Q5_OTHERS_OK');
  } finally { rmSync(base, { recursive: true, force: true }); }
}

const modes = { texture: modeTexture, str: modeStr, build: modeBuild, consumer: modeConsumer, writer: modeWriter, caps: modeCaps, buildq11: modeBuildQ11, q5others: modeQ5Others };
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const run = modes[process.argv[2]];
  if (!run) { console.error('unknown mode'); process.exit(2); }
  await run();
}
export { modes };
