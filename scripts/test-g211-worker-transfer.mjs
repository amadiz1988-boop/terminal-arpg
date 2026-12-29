#!/usr/bin/env node
// G8L-211 M08、M09（12/17 載圖尖峰）：odin-rbl-worker-loads.mjs transferOwned／groundFloats＋gen-odin-rbl-bundle 的 Ground.js 錨點。
//   M08：真的 vendor MapLoader（只換 FileManager，回真的 GND／GAT 類別建的地圖）照 ThreadEventHandler.js LOAD_MAP 的 ondata 送出；
//        送出用 structuredClone(msg, { transfer })＝瀏覽器 postMessage 的同一套序列化。主執行緒收到的逐位元組＝不移轉時；
//        地面五張、走路格、模型合併頂點的底層被移走（Worker 那份歸 0）；載入照樣走完（Worker 送出後沒有再讀）；同一塊只列一次、不蓋滿的不移轉。
//   M09：Ground.js 經打包錨點轉換後 compile 的每個輸出（網格、水面、頂點數）與原檔逐位元組相同；陣列剛好長度、不加長。
//        合成地面涵蓋：上／前／右面各自有無、地圖邊（前、右面在最後一列／行不出）、四角高度各自高於或低於水面。
//   打包：產生的 Worker 檔帶這兩段。
// 南門等真圖：收到的每包逐位元組雜湊改前改後相同，見 g211-mem-budget/tools/loadpeak.mjs（客戶端檔不進 repo）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const repo = resolve(import.meta.dirname, '..'), DASH = join(repo, 'ops/ro-stack/dashboard'), RBL = join(DASH, 'vendor/rbl');
const LOADS = readFileSync(join(DASH, 'odin-rbl-worker-loads.mjs'), 'utf8');
const GROUND = readFileSync(join(RBL, 'Loaders/Ground.js'), 'utf8');
const MAPLOADER = readFileSync(join(RBL, 'Loaders/MapLoader.js'), 'utf8');
const BUNDLER = readFileSync(join(repo, 'scripts/gen-odin-rbl-bundle.mjs'), 'utf8');
const WORKER = readFileSync(join(DASH, 'odin-rbl-bundle/ThreadEventHandler.js'), 'utf8');
globalThis.self ??= globalThis; // Utils/BinaryReader.js 取 self
const swap = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
const dataUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
let seq = 0;
const loadsModule = (loads = LOADS) => import(dataUrl(`${loads}\n// ${seq++}`));
// Ground.js 以 data: 載入：相對路徑換成檔案網址；groundFloats 指到這一版的 loads
const groundClass = async (source, loadsUrl) => (await import(dataUrl(`${source
  .replace("from '../../../odin-rbl-worker-loads.mjs'", `from '${loadsUrl}'`).replaceAll("from '../", `from '${pathToFileURL(RBL).href}/`)}\n// ${seq++}`))).default;
const { default: GAT } = await import(pathToFileURL(join(RBL, 'Loaders/Altitude.js')).href);

// 合成地面：W×H 格，tile 0..2；各格上／前／右面依種子有無（-1），四角高度在水面上下
function synthGround(GND, W = 9, H = 7, seed = 7) {
  let s = seed; const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const g = Object.create(GND.prototype);
  g.width = W; g.height = H; g.textures = ['a.bmp', 'b.bmp']; g.version = 1.7;
  g.tiles = [0, 1, 2].map(i => ({ u1: 0.1 * i, u2: 0.2 + i / 7, u3: 0.3, u4: 0.4 + i / 9, v1: 0.5, v2: 0.6 / (i + 1), v3: 0.7, v4: 0.8, light: i, color: [10 * i, 20, 30, 255] }));
  g.lightmap = { count: 3, per_cell: 64, data: Uint8Array.from({ length: 3 * 4 * 64 }, (_, i) => (i * 37) & 255) };
  g.surfaces = Array.from({ length: W * H }, () => ({
    height: [0, 1, 2, 3].map(() => (rnd() - 0.5) * 7.3), // 水面 level 0、waveHeight 1 → 上下都有
    tile_up: rnd() < 0.8 ? (rnd() * 3) | 0 : -1, tile_front: rnd() < 0.6 ? (rnd() * 3) | 0 : -1, tile_right: rnd() < 0.6 ? (rnd() * 3) | 0 : -1,
  }));
  return g;
}
const bytes = v => Buffer.from(v.buffer, v.byteOffset, v.byteLength);

const filler = async (bundler = BUNDLER) => (await import(dataUrl(`${bundler.slice(bundler.indexOf('export const GROUND_SWAPS'), bundler.indexOf('export const GROUND_UPLOAD_SWAPS'))}\n// ${seq++}`))).groundFill;
async function fillRules(loads = LOADS, bundler = BUNDLER) {
  const groundFill = await filler(bundler);
  const loadsUrl = dataUrl(`${loads}\n// ${seq++}`);
  const Original = await groundClass(GROUND, loadsUrl), Filled = await groundClass(groundFill(GROUND), loadsUrl);
  for (const [W, H, seed, level, wave] of [[9, 7, 7, 0, 1], [1, 1, 3, 0, 1], [12, 5, 11, -9, 0], [6, 6, 5, 9, 0]]) {
    const a = synthGround(Original, W, H, seed), b = synthGround(Filled, W, H, seed);
    const want = a.compile(level, wave), got = b.compile(level, wave); (await import(loadsUrl)).clientCut(want.mesh); // 對角線照官方切是另一件事（test-g211-ground-cut.mjs），其他逐位元組照舊
    for (const k of ['mesh', 'waterMesh', 'lightmap', 'tileColor', 'shadowMap']) {
      assert.ok(got[k] instanceof want[k].constructor, `${k} type`);
      assert.ok(bytes(got[k]).equals(bytes(want[k])), `M09 ${W}x${H}/${seed}: ${k} byte for byte`);
      assert.equal(got[k].byteLength, got[k].buffer.byteLength, `${k}: exactly sized, whole buffer`);
    }
    assert.equal(got.meshVertCount, want.meshVertCount); assert.equal(got.waterVertCount, want.waterVertCount);
    if (W === 9) { assert.ok(want.waterVertCount > 0 && want.mesh.length > 0, 'the sample has ground and water'); }
  }
  // 先數再填：數到的就是最後的長度（不靠加長）
  const { groundFloats } = await import(loadsUrl);
  const g = synthGround(Original), out = g.compile(0, 1), floats = groundFloats(g, 0, 1);
  assert.equal(floats.mesh.a.length, out.mesh.length, 'M09: counted mesh = compiled'); assert.equal(floats.water.a.length, out.waterMesh.length, 'M09: counted water = compiled');
  // 數少了（不該發生）：照樣加長、不寫壞，done() 剛好長度
  const short = groundFloats({ width: 0, height: 0, surfaces: [] }, 0, 0).mesh; short.push(1, 2, 3); short.push(4.1);
  assert.deepEqual([...short.done()], [1, 2, 3, Math.fround(4.1)]); assert.equal(short.done().buffer.byteLength, 16);
}

// M08：真 MapLoader 跑一次載入，ondata 照 ThreadEventHandler.js:154-156 的形狀送出
async function transferRules(loads = LOADS) {
  const { transferOwned, ownedBuffers } = await loadsModule(loads), { cutPosted } = await import(pathToFileURL(join(DASH, 'odin-map-chunks.mjs')).href); // FPS-8：打包進 Worker 的就是 transferOwned(self, cutPosted)
  const GND = await groundClass((await filler())(GROUND), dataUrl(LOADS)); // 打包替換後的（phone-std A2：多送 quads、index）
  const ground = synthGround(GND); ground.water = { level: 0, waveHeight: 1 };
  const gat = Object.create(GAT.prototype); gat.width = 9; gat.height = 7; gat.cells = Float32Array.from({ length: 9 * 7 * 5 }, (_, i) => i / 3);
  const model = { alpha: 1, hasAnimation: () => false, createInstance() {}, compile: () => ({ meshes: [{ 0: Float32Array.from({ length: 18 }, (_, i) => i + 0.5) }], textures: ['m.bmp'] }) };
  const world = { files: { gnd: 'x.gnd', gat: 'x.gat' }, models: [{ filename: 'm.rsm' }], water: { level: 0, waveHeight: 1 }, compile() { return { water: this.water, light: {}, sound: [], effect: [] }; } };
  const files = { 'data\\x.rsw': world, 'data\\x.gnd': ground, 'data\\x.gat': gat, 'data\\model\\m.rsm': model };
  globalThis.__g8lFakeFiles = { filesAlias: {}, load(name, done) { queueMicrotask(() => done(files[name] ?? `blob:${name}`)); } };
  const { default: MapLoader } = await import(dataUrl(`${swap(MAPLOADER, "import FileManager from '../Core/FileManager.js';", 'const FileManager = globalThis.__g8lFakeFiles;')}\n// ${seq++}`));
  const got = [], copies = [], scope = { postMessage(msg, transfer) { copies.push(structuredClone(msg)); got.push({ msg: structuredClone(msg, { transfer }), transfer: transfer ?? [] }); } };
  transferOwned(scope, cutPosted);
  const sent = {};
  const done = new Promise((ok, fail) => {
    const map = new MapLoader();
    map.onprogress = progress => scope.postMessage({ type: 'MAP_PROGRESS', data: progress, request: 1 });
    map.onload = (success, error) => (success ? ok() : fail(Error(error)));
    map.ondata = (type, data) => { sent[type] = data; scope.postMessage({ type, data, request: 1 }); };
    map.load('x.rsw');
  });
  await done; // 載入走完：Worker 送出後沒有再讀被移走的陣列
  const byType = Object.fromEntries(got.map((g, i) => [g.msg.type, { ...g, copy: copies[i] }]));
  const cut = ['rel', 'runs', 'box', 'ends'].map(k => `chunks.${k}`), at = (data, path) => path.split('.').reduce((o, k) => o[k], data); // FPS-8：切好塊就不用再送整份編號（index 是 null），改送切塊表；水面沒有編號，所以沒有 rel；clear＝地面每一段是不是完全不透明（俯視不混色用）
  const want = { MAP_ALTITUDE: ['cells'], MAP_GROUND: ['mesh', 'quads', ...cut, 'chunks.clear', 'waterChunks.runs', 'waterChunks.box', 'waterChunks.ends', 'waterMesh', 'lightmap', 'tileColor', 'shadowMap', 'kinds', 'seams'], MAP_MODELS: ['buffer', 'vertices', ...cut] };
  for (const [type, keys] of Object.entries(want)) {
    const { msg, copy, transfer } = byType[type];
    assert.equal(transfer.length, keys.length, `M08 ${type}: moves ${keys.join(',')}`);
    for (const k of keys) {
      assert.ok(bytes(at(msg.data, k)).equals(bytes(at(copy.data, k))), `M08 ${type}.${k}: the main thread gets the same bytes`);
      assert.ok(at(msg.data, k).length > 0, `${type}.${k} not empty`);
      assert.equal(at(sent[type], k).byteLength, 0, `M08 ${type}.${k}: the worker's copy is gone (moved, not copied)`);
    }
  }
  assert.deepEqual([byType.MAP_GROUND.msg.data.index, byType.MAP_MODELS.msg.data.index], [null, null], 'FPS-8: the whole index is not sent as well');
  assert.deepEqual(byType.MAP_GROUND.msg.data.textures, ['blob:data\\texture\\a.bmp', 'blob:data\\texture\\b.bmp'], 'strings still copied');
  assert.equal(byType.MAP_PROGRESS.transfer.length, 0); assert.equal(byType.MAP_WORLD.transfer.length, 0);
  // 同一塊只列一次（重複列 postMessage 會丟 DataCloneError）；不蓋滿的 view、別的訊息、呼叫者自己給的清單都不動
  const shared = new Float32Array(8);
  assert.deepEqual(ownedBuffers({ type: 'MAP_GROUND', data: { mesh: shared, waterMesh: shared, lightmap: new Uint8Array(4).subarray(1), tileColor: null } }), [shared.buffer]);
  assert.deepEqual(ownedBuffers({ type: 'MAP_ANIMATED_MODEL', data: { buffer: shared } }), []);
  assert.deepEqual(ownedBuffers({ uid: 3, arguments: [shared] }), []);
  const mine = [new ArrayBuffer(2)], calls = []; const s2 = { postMessage: (m, t) => calls.push(t) }; transferOwned(s2);
  s2.postMessage({ type: 'MAP_MODELS', data: { buffer: shared, infos: [] } }, mine); s2.postMessage({ type: 'MAP_PROGRESS', data: 1 });
  assert.equal(calls[0], mine); assert.equal(calls[1], undefined, 'nothing to move: posted as before');
}

function bundleRules(bundler = BUNDLER, worker = WORKER) {
  assert.match(bundler, /transferOwned\(self, cutPosted\);/, 'M08 the worker entry installs it');
  assert.match(bundler, /if \(file\.endsWith\('\/vendor\/rbl\/Loaders\/Ground\.js'\)\) return groundFill\(code\);/, 'M09 the worker build rewrites Ground.js');
  assert.match(worker, /MAP_ALTITUDE:\w+=>\[\w+\.cells\]/, 'M08 in the built worker (regenerate: node scripts/gen-odin-rbl-bundle.mjs --write)');
  assert.match(worker, /waterMesh:\w+\.done\(\)/, 'M09 in the built worker');
}

const MUTANTS = [
  ['M08 no transfer', 'return owned.length ? send.call(scope, msg, owned) : send.call(scope, msg);', 'return send.call(scope, msg);'],
  ['M08 no dedupe', 'return pick ? [...new Set(pick(msg.data).filter(whole).map(v => v.buffer))] : [];', 'return pick ? pick(msg.data).filter(whole).map(v => v.buffer) : [];'],
  ['M08 partial views moved', 'v.byteOffset === 0 && v.byteLength === v.buffer.byteLength', 'true'],
  ['M08 caller list dropped', 'if (transfer !== undefined) return send.call(scope, msg, transfer);', ''],
  ['M08 models not moved', ' MAP_MODELS: d => [d.buffer, d.vertices, d.index, ...cut(d)],', ''],
  ['FPS-8 chunk tables not moved', 'const cut = d => [d.chunks, d.waterChunks]', 'const cut = d => []'],
  ['FPS-8 water table not moved', 'const cut = d => [d.chunks, d.waterChunks]', 'const cut = d => [d.chunks]'],
  ['FPS-8 not cut before sending', '    ready(msg);\n', ''],
  ['M08 ground lightmap not moved', 'd.waterMesh, d.lightmap, d.tileColor', 'd.waterMesh, d.tileColor'],
  ['M08 cells not moved', 'MAP_ALTITUDE: d => [d.cells], ', ''],
  ['M09 water edge', 'h[0] > top || h[1] > top || h[2] > top || h[3] > top', 'h[0] > top || h[1] > top || h[2] > top'],
  ['M09 front at edge', "cell.tile_front > -1 && y + 1 < height", 'cell.tile_front > -1'],
  ['M09 right at edge', "cell.tile_right > -1 && x + 1 < width", 'cell.tile_right > -1'],
  ['M09 no float32 slice', 'return this.length === this.a.length ? this.a : this.a.slice(0, this.length);', 'return this.a;'],
  ['M09 grow keeps old', 'a.set(this.a); this.a = a;', 'this.a = a;'],
];

test('M09 Ground.compile filled in place: every output byte for byte the same as Legacy (synthetic grounds)', { timeout: 30_000 }, async () => { await fillRules(); });
test('M08 a map load moves its own arrays to the main thread; same bytes, worker copy freed, load completes (real MapLoader)', { timeout: 30_000 }, async () => { await transferRules(); });
test('the bundled worker carries both', () => { bundleRules(); });
test('mutants', { timeout: 120_000 }, async () => {
  const survived = [];
  const run = async (name, fn) => { try { await fn(); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError) && !/DataCloneError|duplicate|Floats|count/i.test(`${error.name} ${error.message}`)) survived.push(`${name} (${error.message})`); } };
  for (const [name, from, to] of MUTANTS) { const loads = swap(LOADS, from, to); await run(name, async () => { await fillRules(loads); await transferRules(loads); }); }
  await run('M09 anchor swap dropped', () => fillRules(LOADS, swap(BUNDLER, "  [/mesh: new Float32Array\\(mesh\\),/, '...g8lPackGround(g8lClientCut(mesh.done()), this),'], // phone-std A2；clientCut：對角線照官方切\n", '')));
  await run('bundler: no transferOwned', () => bundleRules(swap(BUNDLER, '\\ntransferOwned(self, cutPosted);', '')));
  await run('bundler: Ground.js not rewritten', () => bundleRules(swap(BUNDLER, "if (file.endsWith('/vendor/rbl/Loaders/Ground.js')) return groundFill(code);", '')));
  console.log(`worker-transfer mutants: ${MUTANTS.length + 3}, survived ${survived.length}: ${survived.join('; ')}`);
  assert.deepEqual(survived, []);
});

// 使用者 12/29：城鎮空拍機看海，地圖邊一整條黑框（休格爾）；野外 08 是外面兩格沒鋪、第三格黑
void test('最外圈全黑的地磚不鋪：從邊往內、前面都沒鋪才算；圖中間的黑地磚、邊上有顏色的地磚不動（附變異）', async () => {
  const src = readFileSync(new URL('../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n'), body = src.slice(src.indexOf('export function dropFrame('), src.indexOf('export function groundFloats('));
  const rules = async code => { const { dropFrame } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`), n = 12, tiles = [{ color: [0, 0, 0, 255] }, { color: [9, 0, 0, 0] }], map = rows => ({ width: n, height: n, tiles, surfaces: Array.from({ length: n * n }, (_, i) => ({ tile_right: 1, tile_front: 1, tile_up: rows(i % n, (i / n) | 0, Math.min(i % n, (i / n) | 0, n - 1 - i % n, n - 1 - ((i / n) | 0))) })) }), run = rows => { const m = map(rows); dropFrame(m); return (x, y, k = 'tile_up') => m.surfaces[x + y * n][k]; };
    const ring = run((x, y, d) => (d === 0 || (x === 6 && y === 6) ? 0 : 1)); assert.deepEqual([ring(0, 0), ring(5, 0), ring(0, 7), ring(11, 4), ring(3, 11), ring(1, 1), ring(6, 6)], [-1, -1, -1, -1, -1, 1, 0]); assert.deepEqual([ring(0, 5, 'tile_right'), ring(10, 5, 'tile_right'), ring(5, 0, 'tile_front'), ring(5, 10, 'tile_front'), ring(9, 5, 'tile_right'), ring(5, 5, 'tile_front')], [-1, -1, -1, -1, 1, 1], '連著的側牆也不鋪，裡面的照舊');
    const deep = run((x, y, d) => (d < 2 ? -1 : d === 2 || d === 5 ? 0 : 1)); assert.deepEqual([deep(2, 2), deep(9, 5), deep(5, 9), deep(3, 3), deep(5, 5)], [-1, -1, -1, 1, 0]);
    const inner = run((x, y, d) => (d === 1 ? 0 : 1)); assert.deepEqual([inner(0, 4), inner(1, 4)], [1, 0], '外面有鋪：裡面的黑地磚是圖的內容'); };
  await rules(body); for (const [from, to] of [['c && bare &&', 'c &&'], ['d < 4', 'd < 1'], ['&& !c[0] ', ''], ['cell.tile_up = cell', 'cell'], ['if (x) surfaces', 'if (false) surfaces'], ['if (y) surfaces', 'if (false) surfaces']]) { assert.equal(body.split(from).length, 2, from); await assert.rejects(rules(body.replace(from, to)), assert.AssertionError, from); }
});

// 使用者 12/30：不要兩種水。hu_fild04 等 4 張的水面整片埋在地底下，一點都看不到，原廠照樣鋪、照樣抓一套水圖
test('水面整片埋在地底下的圖不鋪水、地面一個數都不變；有一個角低於水位就和原廠一樣鋪（附變異）', async () => {
  const fill = (await filler())(GROUND), W = 9, H = 7, ground = (GND, corner) => { const g = synthGround(GND, W, H); g.surfaces.forEach((s, i) => { s.height = [2.2, 2.4, 2.6, 2.8]; if (s.tile_up < 0) s.tile_up = 1; if (i === 31) s.height[corner?.[0] ?? 0] = corner?.[1] ?? 3; }); return g; }; // 水位 3、浪高 1：每一格都在水位和浪高之間
  const rules = async loads => { const url = dataUrl(`${loads}\n// ${seq++}`), [Vendor, Ours] = await Promise.all([groundClass(GROUND, url), groundClass(fill, url)]), vendor = ground(Vendor).compile(3, 1), got = ground(Ours).compile(3, 1); assert.equal(vendor.waterVertCount, W * H * 6, '原廠照鋪');
    assert.deepEqual([got.waterVertCount, got.waterMesh.length, got.waterMesh instanceof Float32Array], [0, 0, true]); (await import(url)).clientCut(vendor.mesh); assert.ok(bytes(got.mesh).equals(bytes(vendor.mesh)));
    for (const k of [0, 1, 2, 3]) { const a = ground(Vendor, [k, 3.1]).compile(3, 1), b = ground(Ours, [k, 3.1]).compile(3, 1); assert.ok(bytes(b.waterMesh).equals(bytes(a.waterMesh)), `第 ${k} 個角`); assert.equal(b.waterVertCount, W * H * 6); } };
  await rules(LOADS); for (const [from, to] of [['deep ||= Math.max(...h) > WATER_LEVEL', 'deep = true'], ['Math.max(...h) > WATER_LEVEL', 'h[0] > WATER_LEVEL'], ['> WATER_LEVEL; }', '>= WATER_LEVEL; }']]) await assert.rejects(rules(swap(LOADS, from, to)), assert.AssertionError, from);
});

// 中控 12/30：斐揚南邊近處的水和圖外的水中間一條淺色橫帶。原廠有地磚才鋪水，黑地磚拿掉時上面的水也沒了：同一邊有的鋪到底、有的少幾格
test('拿掉黑地磚時上面的水補回來：每一邊補到和自己最外面那一片一樣齊，每一片和原廠鋪的一個數都不差；整條邊都停在同一格的、裡面沒有水的、原廠本來就沒鋪的不補（附變異）', async () => {
  const W = 16, H = 14, fill = (await filler())(GROUND), black = (x, y) => (y < 2 && x < 9) || x < 2 || (x > 13 && y > 4) || (y === H - 1 && x > 5), bare = (x, y) => x === 11 && y === 1, dry = (x, y) => x > 9 && x < 14 && y === 7;
  const ground = GND => { const g = synthGround(GND, W, H); g.tiles[0].color = [0, 0, 0, 255]; g.tiles[1].color = [9, 20, 30, 255]; g.surfaces = Array.from({ length: W * H }, (_, i) => { const x = i % W, y = (i - x) / W; return { height: Array(4).fill(dry(x, y) ? -9 : 9), tile_up: bare(x, y) ? -1 : black(x, y) ? 0 : 1, tile_front: -1, tile_right: -1 }; }); return g; }; // 9：在水面下；-9：露出水面
  const cells = ({ waterMesh: m }) => { const out = new Map(); for (let o = 0; o < m.length; o += 30) { const key = `${m[o] / 2},${m[o + 2] / 2}`; assert.ok(!out.has(key), `${key} 鋪了兩次`); out.set(key, m.slice(o, o + 30).join()); } return out; };
  const rules = async loads => {
    const url = dataUrl(`${loads}\n// ${seq++}`), vendor = cells(ground(await groundClass(GROUND, url)).compile(3, 1)), out = ground(await groundClass(fill, url)).compile(3, 1), got = cells(out), has = (x, y) => got.has(`${x},${y}`);
    assert.equal(out.waterVertCount, got.size * 6); assert.equal(out.waterMesh.byteLength, out.waterMesh.buffer.byteLength); for (const [key, patch] of got) assert.equal(patch, vendor.get(key), `${key} 和原廠那一片一樣`);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) assert.equal(has(x, y), x > 1 && !bare(x, y) && !dry(x, y) && !(x > 13 && y === 7), `${x},${y}`); // 南、東、北都有鋪到最外面的 → 那三邊的黑地磚全補（含角落）；西邊兩排全黑 → 不補；第 7 列裡面是陸地 → 東邊那兩片不補
  };
  await rules(LOADS); for (const [from, to] of [['more = mendWater(width, height, wet, gone)', 'more = []'], ['gone.has(k) && ', ''], ['wet[at(i, d)] && gone', 'gone'], ['d > line', 'd > 0'], ['d = from;', 'd = 1;'], ['(height - 1 - d) * width + i', 'd * width + i'], ['(i + 1) * width - 1 - d', 'i * width + d'], ['/ 5 || a', '/ 5'], ['/ 5 || b', '/ 5'], ['wet[k] = 1; more', 'more']]) await assert.rejects(rules(swap(LOADS, from, to)), assert.AssertionError, from);
});
