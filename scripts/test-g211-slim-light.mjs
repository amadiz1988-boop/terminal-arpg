// G8L-211 光影瘦身：照地圖面積給的尺寸（odin-gfx-world.mjs sizesOf）、用不到的原廠光照圖還掉再載回來（odin-ground-light.mjs）、清晰版切到背景就停（odin-map-textures-late.mjs）
import assert from 'node:assert/strict'; import { test } from 'node:test'; import { gzipSync } from 'node:zlib';
import { createGroundLight, gndName, lightmapOf } from '../ops/ro-stack/dashboard/odin-ground-light.mjs';
import { lightmapImage } from '../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs';
import { PLANES, WORLD, createWorld, sizesOf } from '../ops/ro-stack/dashboard/odin-gfx-world.mjs';
import { createLate, LATE } from '../ops/ro-stack/dashboard/odin-map-textures-late.mjs';
import { GROUND_UPLOAD_SWAPS } from './gen-odin-rbl-bundle.mjs';

const FIT = { low: [320, 256], lamp: [160, 128], tile: 128, shadow: 1024, near: 768 }, COUNT = 5;
const pack = fit => ({ v: 4, crc: 7, count: COUNT, ...(fit ? { fit } : {}), ...Object.fromEntries(['sun', 'ind', 'atlas', 'verts'].map(k => [k, { file: `${k}.x`, sha256: 'a'.repeat(64), bytes: 1 }])) });
async function load(fit) {
  const cuts = [], drawn = [], made = [], keep = [globalThis.createImageBitmap, globalThis.OffscreenCanvas], gl = new Proxy({}, { get: (o, k) => (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : (...a) => { if (String(k).startsWith('texStorage')) made.push([k, ...a]); return String(k).startsWith('create') ? {} : k === 'isEnabled' ? false : undefined; }) });
  globalThis.createImageBitmap = async (src, ...box) => { if (box.length > 1) cuts.push(box.slice(0, 4)); return { src, width: 8, height: 24, close() {} }; };
  globalThis.OffscreenCanvas = class { getContext() { return { drawImage: (b, ...a) => { if (b.src === 'ind') drawn.push(a); }, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }; } };
  try { const w = createWorld({ gl, WebGL: { createShaderProgram: () => ({ uniform: {}, attribute: { aPosition: 0 } }) }, glState: { viewport: [0, 0, 1, 1], blend: [] }, floorMesh: () => null, fetchBlob: async url => { const k = url.split('/').pop().split('.')[0]; return { blob: async () => (k === 'verts' ? new Blob([gzipSync(new Uint8Array(COUNT * PLANES))]) : k) }; } }); await w.load(pack(fit), 7); return { cuts, drawn, made, pack: w.pack }; } finally { [globalThis.createImageBitmap, globalThis.OffscreenCanvas] = keep; }
}

void test('清單沒寫尺寸（已上線的十張）：和原本一樣大；寫了就照寫的切、照寫的配', async () => {
  const old = await load(); assert.deepEqual(old.cuts, [[0, 0, 1024, 1024], [0, 1024, 1024, 1024], [0, 2048, 1024, 768]]);
  assert.deepEqual(old.drawn.map(a => a.slice(0, 4)), [[0, 0, 1024, 1024], [512, 2560, 256, 256], [0, 2048, 1024, 512], [256, 2560, 256, 256]], '主程式查的那幾塊：天光、倍率、反彈、整天亮的燈');
  assert.deepEqual(sizesOf({}), { low: [1024, 1024], lamp: [1024, 1024], tile: 256, shadow: WORLD.shadow.size, near: WORLD.near });
  const now = await load(FIT); assert.deepEqual(now.cuts, [[0, 0, 320, 256], [0, 256, 160, 128], [0, 384, 512, 384]]);
  assert.deepEqual(now.drawn.map(a => a.slice(0, 4)), [[0, 0, 320, 256], [256, 640, 128, 128], [0, 384, 512, 256], [128, 640, 128, 128]]);
  assert.deepEqual(now.drawn.map(a => a.slice(4)), old.drawn.map(a => a.slice(4)), '主程式那一份的排法不變');
  const has = (m, f, w, h) => m.some(c => c.includes(f) && c.includes(w) && c.includes(h)); assert.ok(has(now.made, 'RGB10_A2', 320, 256) && has(now.made, 'RGBA8', 768, 768) && has(now.made, 'DEPTH_COMPONENT16', 1024, 1024)); assert.deepEqual([now.pack.size, now.pack.shadowSize, now.pack.nearSize], [[320, 256], 1024, 768]);
});

// 一個最小的 .gnd：兩張貼圖、五塊光照（有沒有顏色）
function gnd(color) {
  const count = 5, b = Buffer.alloc(26 + 2 * 80 + 16 + count * 256); b.write('GRGN', 0, 'latin1'); b.writeUInt32LE(4, 6); b.writeUInt32LE(4, 10); b.writeUInt32LE(2, 18); b.writeUInt32LE(80, 22); let at = 186; for (const v of [count, 8, 8, 1]) { b.writeUInt32LE(v, at); at += 4; }
  for (let i = 0; i < count * 256; i++) b[at + i] = i % 256 < 64 ? 40 + (i % 97) : color ? i % 11 : 0; return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
const rsw = (name, major = 2, minor = 1, skip = 0) => { const b = Buffer.alloc(240, 0x7a); b.write('GRSW', 0, 'latin1'); b[4] = major; b[5] = minor; const at = 6 + skip; for (const [i, t] of ['x.ini', name, 'x.gat'].entries()) b.write(`${t}\0`, at + i * 40, 'latin1'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }; // 欄位後半留著垃圾字（普隆德拉就是這樣）

void test('原廠光照圖：光影包好了就換成一小張；退回舊畫面時重抓、拼出來和進圖那份逐位元組相同；借別張地面的地圖抓對檔', async () => {
  for (const color of [false, true]) {
    const sent = [], asked = [], file = gnd(color); let map = 'pvp_n_1-2'; const light = createGroundLight({ gl: 'gl', Ground: { g8lLight: (gl, data, n) => sent.push([data, n]) }, root: '/r/', map: () => map, alias: { 'hub.rsw': 'splendide.rsw', 'pvp_y_1-2.gnd': 'pvp.gnd' }, load: async p => { asked.push(p); return p.endsWith('.rsw') ? rsw('pvp_y_1-2.gnd') : file; } });
    await light.restore(); assert.equal(sent.length, 0, '沒還過就不用載'); light.drop(); light.drop(); assert.equal(sent.length, 1); assert.deepEqual([sent[0][0].length, sent[0][0][0], sent[0][1]], [64, 255, 1]);
    await light.restore(); assert.deepEqual(asked, ['/r/data/pvp_n_1-2.rsw', '/r/data/pvp.gnd']); const lightmap = lightmapOf(file); assert.deepEqual([lightmap.count, lightmap.per_cell], [5, 64]); assert.deepEqual(sent[1], [lightmapImage({ lightmap }), 5]); assert.equal(sent[1][0].length, 2 * 3 * 64 * (color ? 4 : 1));
    map = 'hub'; light.onMap(); light.drop(); asked.length = 0; await light.restore(); assert.equal(asked[0], '/r/data/splendide.rsw', '大廳走別名'); map = 'pvp_n_1-2'; sent.length = 2;
    light.drop(); const wait = light.restore(); map = 'prontera'; light.onMap(); await wait; assert.equal(sent.length, 3, '抓的時候換了圖：不能蓋掉新圖的');
  }
  assert.deepEqual([gndName(rsw('prontera.gnd')), gndName(rsw('a.gnd', 2, 2, 1)), gndName(rsw('b.gnd', 2, 6, 5)), gndName(rsw('c.gnd', 1, 9))], ['prontera.gnd', 'a.gnd', 'b.gnd', 'c.gnd']); assert.throws(() => lightmapOf(new ArrayBuffer(64)));
});
void test('抓不到：留著小張、記成還沒載回，下次還能再試', async () => {
  const sent = [], warn = console.warn; let ok = false; console.warn = () => {}; try { const l = createGroundLight({ gl: 0, Ground: { g8lLight: (...a) => sent.push(a) }, root: '/', map: () => 'm', load: async p => { if (!ok) throw new Error('HTTP 404'); return p.endsWith('.rsw') ? rsw('m.gnd') : gnd(true); } }); l.drop(); await l.restore(); assert.deepEqual([sent.length, l.gone], [1, true]); ok = true; await l.restore(); assert.deepEqual([sent.length, l.gone], [2, false]); } finally { console.warn = warn; }
});
void test('打包：地面真的給得出換光照圖的入口', () => { assert.ok(GROUND_UPLOAD_SWAPS.some(([, to]) => String(to).includes('g8lLight: initLightmap'))); });

void test('清晰版：切到背景，正在抓的停下；回來同一包重抓；已經抓到的不丟', () => {
  let at = 0, hidden = false, hear = null; const asked = [], was = globalThis.document; globalThis.document = { get hidden() { return hidden; }, addEventListener: (k, f) => { hear = f; } };
  try {
    const l = createLate({ gl: {}, send: x => asked.push(x?.kind ?? x), map: () => 'm', view: () => new Float32Array(16), quiet: () => true, swap: {}, clear: () => false, saves: () => false, now: () => at }); l.frame(); hidden = true; hear(); assert.deepEqual(asked, [], '還沒開始抓就沒事'); hidden = false; at = LATE.wait + 1; l.frame(); assert.deepEqual(asked, ['ground']);
    hidden = true; hear(); assert.deepEqual(asked, ['ground', null]); hidden = false; hear(); l.frame(); assert.deepEqual(asked, ['ground', null, 'ground']); l.frame(); assert.equal(asked.length, 3);
    hidden = true; hear(); l.got({ map: 'm', kind: 'ground', hold: true }); hidden = false; l.frame(); assert.deepEqual(asked.slice(3), [null], '停之前就已經抓完的：照收，不重抓'); l.reset(); asked.length = 0; at++; l.frame(); at += LATE.wait + 1; l.frame(); assert.deepEqual(asked, ['ground']);
    hidden = true; hear(); l.reset(); hidden = false; l.frame(); assert.equal(asked.at(-1), null, '離圖之後不再抓');
  } finally { globalThis.document = was; }
});
