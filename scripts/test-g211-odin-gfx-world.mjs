// G8L-211 世界光影包（odin-gfx-world.mjs、odin-gfx-world-glsl.mjs、odin-gfx-glsl.mjs WORLD_PACK、worldOn；g211-bake-world 樣品，開關預設關）。
// 1) 開關關著：installGfx 一個光影包的東西都不碰（著色器、GL 呼叫逐次相同）。2) 開著：三支著色器的錨點都在（拿打包替換後的真原文），不再逐點讀舊的四張圖。
// 3) 沒有包、檔案壞掉、模型對不上、下載時換圖：都照舊畫。4) 重的三件事一格最多一件、換鏡頭時一次做完。5) 純函式：矩陣、範圍、拆檔、指紋、日照表。
// 不驗畫面與毫秒：真畫面對照與成本在 g211-bake-world 的 stage2、stage3。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { groundVsFill, modelGlslFill } from './gen-odin-rbl-bundle.mjs';
import { gfxCallLog } from './lib/odin-gfx-test-rig.mjs';
import { BAKE_LIGHT, BAKE_MANIFEST, injectAnimated, injectGround, injectModels, injectModelsVs, SHADOW_FS, WORLD_PACK, worldOf, worldOn, worldUrl } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { installGfx } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { PLANES, WORLD, actorSky, createWorld, leafy, lidOf, overcast, crcOf, facing, nearArea, shadowArea, skyLight, sunMatrices, topDown, unpackVerts, visAt, wallCap, wireWorld, wrapOf } from '../ops/ro-stack/dashboard/odin-gfx-world.mjs';
import { worldAnimated, worldGround, worldModels, worldRead } from '../ops/ro-stack/dashboard/odin-gfx-world-glsl.mjs';
import { STACK } from '../ops/ro-stack/dashboard/odin-map-stacks.mjs';
import { bakeMedia } from '../ops/ro-stack/dashboard/opening-preload.mjs';
import { sharedVertices, transferOwned } from '../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), vendor = async p => (await import(`../ops/ro-stack/dashboard/vendor/rbl/Renderer/${p}`)).default;
const [gVs, gFs, mVs, mFs, aVs, aFs] = await Promise.all(['Map/Ground.vs.raw.js', 'Map/Ground.fs.raw.js', 'Effects/Shaders/GLSL/Models.vs.raw.js', 'Effects/Shaders/GLSL/Models.fs.raw.js', 'Map/AnimatedModels.vs.raw.js', 'Map/AnimatedModels.fs.raw.js'].map(vendor));
const bundled = async (file, fill) => { const src = readFileSync(join(DASH, 'vendor/rbl/Renderer', file), 'utf8'), out = fill(src); return (await import(`data:text/javascript;base64,${Buffer.from(out).toString('base64')}`)).default; };

void test('開關預設關；關著時整段畫面（白天、夜晚、省電、關、標準）的每一個 GL 呼叫都和完全沒有這個模組時相同', () => {
  assert.equal(WORLD_PACK.on, false);
  const off = gfxCallLog(o => installGfx(o)).log, forced = gfxCallLog(o => installGfx({ ...o, packs: false })).log; assert.deepEqual(off, forced);
  const text = JSON.stringify(off); for (const word of ['uG211World', 'uG211Atlas', 'uG211Vw', 'uG211Sh', 'uG211Near', 'TEXTURE5', 'TEXTURE13', 'DEPTH_COMPONENT16']) assert.ok(!text.includes(word), `關著不該碰 ${word}`);
  assert.ok(JSON.stringify(gfxCallLog(o => installGfx({ ...o, packs: true })).log).includes('uG211World'), '開著才有（這條測試真的量得到）');
});
void test('著色器：原文與打包替換後的原文都接得上；地面不再讀光照圖、舊烘焙圖、雲影；房屋的小面不讀光影圖；霧搬到頂點', async () => {
  const swapped = { gVs: await bundled('Map/Ground.vs.raw.js', groundVsFill), mVs: await bundled('Effects/Shaders/GLSL/Models.vs.raw.js', s => modelGlslFill('Renderer/Effects/Shaders/GLSL/Models.vs.raw.js', s)), mFs: await bundled('Effects/Shaders/GLSL/Models.fs.raw.js', s => modelGlslFill('Renderer/Effects/Shaders/GLSL/Models.fs.raw.js', s)) };
  for (const [vs, mv, mf] of [[gVs, mVs, mFs], [swapped.gVs, swapped.mVs, swapped.mFs]]) {
    const ground = worldGround(injectGround(vs, gFs)), models = worldModels({ vs: injectModelsVs(mv), fs: injectModels(mf) }), anim = worldAnimated({ vs: aVs, fs: injectAnimated(aFs) }); assert.ok(ground && models && anim, '錨點都在');
    for (const [name, s] of Object.entries({ ground, models, anim })) { assert.ok(s.fs.includes('? g211GradeW(fragColor.rgb) : g211Grade(fragColor.rgb)') && s.fs.indexOf('vec3 g211GradeW') > s.fs.indexOf('uniform float uG211Gray;'), name); assert.ok(!/smoothstep\( ?uFogNear/.test(s.fs), `${name} 的霧不在片段算`); assert.equal(s.fs.split('uniform float uG211World;').length, 2, `${name}：開關只宣告一次`); assert.ok(s.vs.includes('vG211Fog ='), name); assert.ok(!/\/\/[^\n]*uniform (vec|mat|float)/.test(s.vs), `${name}：插進去的註解沒有吃掉原廠同一行的宣告`); }
    assert.ok(ground.fs.includes('uG211World > 0.5 ? vec4(0.0, 0.0, 0.0, 1.0) : texture( uLightmap'), '光照圖'); assert.ok(ground.fs.includes('uG211World > 0.5 ? 1.0 : g211Cloud('), '雲影'); assert.ok(ground.fs.includes('uG211Pud.x <= 0.0 ? 0.0 :'), '乾的時候不讀水窪');
    assert.ok(/if \(vG211A\.x >= 0\.0\) \{ vec3 q = textureLod\(uG211Atlas/.test(models.fs), '只有大面讀光影圖'); assert.ok(models.fs.includes('if (uG211World < 0.5) textureSample.rgb *= mix(1.0, g211Cloud'), '雲影在頂點'); assert.ok(!anim.fs.includes('uG211Sh'), '會動的模型：片段不查影子');
  }
  assert.notEqual(worldRead(SHADOW_FS), SHADOW_FS, '影子讀烘焙圖的那一行換了'); assert.ok(worldRead('void main() {}') === 'void main() {}', '沒有那一行就原樣');
  assert.equal(worldGround({ vs: gVs, fs: gFs }), null, '沒注入過的原文：錨點不見就整支不換'); assert.equal(worldModels({ vs: injectModelsVs(mVs), fs: mFs }), null);
});

// ---- 假的顯示卡：記下畫了什麼；整數、深度貼圖不用真的 ----
function rig({ mesh = true } = {}) {
  const calls = [], gl = new Proxy({}, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : (...a) => { calls.push([k, ...a]); return String(k).startsWith('create') ? { k } : String(k) === 'isEnabled' ? false : undefined; }) });
  const picks = [], floor = mesh ? { vertices: {}, stride: 36, chunks: { pick: (g, v, p) => { picks.push([v, p]); return 'seen'; }, draw: (g, s) => calls.push(['ground', s]) } } : null, state = { fb: null, viewport: [0, 0, 1, 1], program: null, buffer: null, depthMask: true, blend: [] };
  const WebGL = { createShaderProgram: () => ({ uniform: new Proxy({}, { get: (_, k) => k }), attribute: { aPosition: 0, aLamp: 0, aColor: 1 } }) };
  return { gl, calls, picks, floor, state, make: files => createWorld({ gl, WebGL, glState: state, floorMesh: () => floor, fetchBlob: async url => { const f = files[url.split('/').pop().split('?')[0]]; if (!f) throw new Error('HTTP 404'); return { blob: async () => f }; } }) };
}
const COUNT = 5, bytes = Uint8Array.from({ length: COUNT * PLANES }, (_, i) => (i * 37 + 11) & 255), W = { v: 4, crc: 7, count: COUNT, gain: 1, bounce: 2, bounceScale: 0.5, lamp: 1, glow: 1, modelSky: 1, taus: [0, 1], sunK: [1, 2], skyK: [2, 1], basis: [[1, 0], [0, 1], [0, 0]], lo: [0, 0, 0], hi: [1, 1, 1], halos: [], ...Object.fromEntries(['sun', 'ind', 'atlas', 'verts'].map(k => [k, { file: `${k}.x`, sha256: 'a'.repeat(64), bytes: 1 }])) };
const files = () => ({ 'sun.x': 'sun', 'ind.x': 'ind', 'atlas.x': 'atlas', 'verts.x': new Blob([gzipSync(bytes)]) });
const shut = []; globalThis.createImageBitmap = async src => ({ src, width: 8, height: 24, close: () => shut.push(src) }); globalThis.OffscreenCanvas = class { getContext() { return { drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(128) }) }; } };
const NOW = { tau: 0.5, sun: [1, 1, 1], sky: [1, 1, 1], lamp: [0, 0, 0], glow: [0, 0, 0], dir: [0, -1, 0, 0], veil: 0 }, view = Float32Array.from([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, -5, 1]), proj = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0]);

void test('載入：四個檔到齊、指紋與點數都對才算有；壞一個就整包不用；下載時換了圖不能蓋掉新圖的包；分類表先到後到都併得進去', async () => {
  const r = rig(), w = r.make(files()), tags = Uint8Array.from({ length: COUNT * 4 }, (_, i) => i + 1); w.tag(tags); await w.load(W, 7); assert.ok(w.pack); assert.equal(w.pack.table, null, '分類先到：載入時就併好');
  const late = rig().make(files()); await late.load(W, 7); assert.ok(late.pack.table, '分類還沒到：表先留著'); late.tag(tags); assert.equal(late.pack.table, null);
  for (const [why, f, crc, still] of [['模型不是同一份', files(), 8, () => true], ['點數不對', { ...files(), 'verts.x': new Blob([gzipSync(bytes.slice(1))]) }, 7, () => true], ['少一個檔', { ...files(), 'atlas.x': null }, 7, () => true], ['不是壓縮檔', { ...files(), 'verts.x': new Blob(['x']) }, 7, () => true], ['下載時換了圖', files(), 7, () => false]]) { const q = rig().make(f); await assert.rejects(q.load(W, crc, still), undefined, why); assert.equal(q.pack, null, why); }
  const keep = rig().make(files()); await keep.load(W, 7); const had = keep.pack; await assert.rejects(keep.load(W, 7, () => false)); assert.equal(keep.pack, had, '舊圖晚到的包不能動到新圖的'); keep.free(); assert.equal(keep.pack, null);
});
void test('重的三件事：第一格全部做完；之後一格最多一件、兩件都排隊時輪得到；太陽沒動、鏡頭沒動就什麼都不做；換鏡頭（跳很遠）一次做完', async () => {
  const r = rig(), w = r.make(files()); await w.load(W, 7); let sun = NOW, eye = view; const total = () => w.stats.composed + w.stats.drawn + w.stats.resolved, frame = () => { const was = total(); w.compose(sun); w.shade({ dir: sun.dir.slice(0, 3), power: 1, up: 1 }, eye, proj, 0, () => {}); w.resolve(sun, [0, 0, 400, 400]); return total() - was; };
  assert.equal(frame(), 4, '第一格：混光、影子圖兩層、地面'); assert.deepEqual([frame(), frame(), frame()], [0, 0, 0], '沒有變化就不重畫');
  const run = n => Array.from({ length: n }, frame); sun = { ...NOW, tau: 0.6, dir: [0.6, -0.8, 0, 0] }; const after = run(8); assert.ok(Math.max(...after) <= 1, `一格最多一件：${after}`); assert.equal(after.reduce((a, b) => a + b), 4, '四件都做到了'); assert.deepEqual(run(4), [0, 0, 0, 0]);
  const flicker = { ...w.stats }; for (let i = 0; i < 12; i++) { sun = { ...sun, sky: [1 + (i % 2) * 0.2, 1, 1], tau: 0.6 + (i + 1) * 0.01, dir: [0.6 - i * 0.02, -0.8, 0, 0] }; assert.ok(frame() <= 1); } assert.ok(w.stats.drawn > flicker.drawn && w.stats.composed > flicker.composed && w.stats.resolved > flicker.resolved, '光一直變：三件都不會永遠排不到');
  run(8); eye = Float32Array.from(view); eye[12] = -200; const jump = frame(); assert.ok(jump >= 2, `跳很遠：影子圖與地面同一格做完（${jump}）`); assert.ok(w.window, '新的範圍已經可以用');
  sun = { ...sun, dir: [0.6, -0.8, 0, 0] }; run(8); const [m0, c0] = [w.shadow, w.close]; eye = Float32Array.from(eye); eye[12] -= 4; run(8); assert.equal(w.shadow, m0, '走四格：遠層還蓋得住，不重畫'); assert.notEqual(w.close, c0, '近層跟著鏡頭走');
  const none = rig({ mesh: false }), q = none.make(files()); await q.load(W, 7); q.compose(NOW); q.shade({ dir: [0, -1, 0], power: 1, up: 1 }, view, proj, 0, () => {}); q.resolve(NOW, [0, 0, 1, 1]); assert.equal(q.stats.resolved, 0, '沒有切塊資料：不算進地面，也不出錯'); assert.equal(q.window, null);
  const before = w.stats.drawn; w.shade({ dir: [0, -1, 0], power: 0, up: 0 }, view, proj, 0, () => assert.fail('太陽沒了還在畫')); assert.equal(w.stats.drawn, before);
});
void test('開關：預設關；網址 ?light=new／old 記在這支裝置；背景執行緒聽舞台的（沒說＝全部合併）；預載抓的就是舞台會抓的四個檔', async () => {
  const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; }, s = store(); assert.equal(worldOn('', s), false); assert.equal(worldOn('?light=new', s), true); assert.equal(worldOn('', s), true, '記住了'); assert.equal(worldOn('?light=old', s), false); assert.equal(worldOn('', s), false); assert.equal(worldOn('?light=x', store()), false); assert.equal(worldOn('?light=new', { getItem() { throw new Error('無痕'); }, setItem() { throw new Error('無痕'); } }), true, '不給存也照網址');
  const sent = [], hear = [], scope = { postMessage: m => sent.push(m), addEventListener: (_, f) => hear.push(f) }, big = () => ({ type: 'MAP_MODELS', data: { buffer: Float32Array.from([...Array(2)].flatMap(() => [[0, 0, 0], [9, 0, 0], [0, 9, 0]].flatMap(p => [...p, 0, 0, 1, 0, 0, 1]))), infos: [{ filename: 'a', vertOffset: 0, vertCount: 6 }] } }); transferOwned(scope); scope.postMessage(big()); hear.forEach(f => f({ data: { type: 'G8L_LIGHT', data: WORLD_PACK.wide } })); scope.postMessage(big()); assert.deepEqual(sent.map(m => m.data.vertices.length / 9), [3, 6]);
  const w = Object.fromEntries(WORLD_PACK.files.map((k, i) => [k, { file: `m.w4-${k}.bin`, sha256: `${i}`.repeat(64), bytes: 10 + i }])), entry = { file: 'm.png', sha256: 'f'.repeat(64), bytes: 99, world: { v: 4, ...w } }, ask = maps => bakeMedia('m', { enabled: () => true, fetch: async () => ({ ok: true, json: async () => ({ maps }) }) }), had = globalThis.localStorage;
  assert.equal((await ask({ m: entry })).length, 2, '關著：舊的那張'); Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store() }); try { globalThis.localStorage.setItem('g8l-light', 'new'); assert.deepEqual(await ask({ m: entry }), [{ url: BAKE_MANIFEST, bytes: null }, ...WORLD_PACK.files.map(k => ({ url: worldUrl(w[k]), bytes: w[k].bytes }))]); assert.equal((await ask({ m: { ...entry, world: null } })).length, 2, '沒有包的地圖照舊'); } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: had }); }
});
void test('清單那一欄：版本、四個檔都要對', () => {
  assert.equal(worldOf({ world: W }), W); assert.equal(worldOf(undefined), null); assert.equal(worldOf({}), null); assert.equal(worldOf({ world: { ...W, v: 3 } }), null);
  for (const k of ['sun', 'ind', 'atlas', 'verts']) assert.equal(worldOf({ world: { ...W, [k]: { file: 'x' } } }), null, k);
});
void test('洞穴、室內沒有太陽：不配置影子圖和近地光圖（省 13 MB），也不會去畫', async () => {
  const size = async w => { const r = rig(), m = r.make(files()); await m.load(w, 7); m.compose(NOW); m.shade({ dir: [0, -1, 0], power: w.indoor ? 0 : 1, up: 1 }, view, proj, 0, () => {}); m.resolve(NOW, [0, 0, 400, 400]); return [r.calls.filter(c => c[0] === 'texStorage3D').map(c => c[4]).at(-1), r.calls.filter(c => c[0] === 'texStorage2D').some(c => c[3] === 'RGBA8' && c[4] === WORLD.near), m.stats.drawn + m.stats.resolved]; };
  assert.deepEqual(await size(W), [WORLD.shadow.size, true, 3]); assert.deepEqual(await size({ ...W, indoor: true }), [1, false, 0]);
});
void test('傳送時先抓：載入用同一份回應，不抓第二次；先抓失敗的那個檔才再抓；別張圖先抓的不動', async () => {
  const r = rig(), asked = [], bad = new Set(['v']), all = files(), w = createWorld({ gl: r.gl, WebGL: { createShaderProgram: () => ({ uniform: {}, attribute: { aPosition: 0 } }) }, glState: r.state, floorMesh: () => r.floor, fetchBlob: async url => { const n = url.split('/').pop().split('?')[0]; asked.push(n); if (bad.delete(n)) throw new Error('斷線'); return { blob: async () => all[n] }; } });
  bad.clear(); bad.add(W.verts.file); w.ahead(W); w.ahead(W); assert.equal(asked.length, 4, '同一張只抓一次'); await w.load(W, 7); assert.ok(w.pack); assert.deepEqual(asked.slice(4), [W.verts.file]); await w.load(W, 7); assert.equal(asked.length, 9, '用過就放掉，下次照常抓');
  w.ahead({ ...W, verts: { ...W.verts, sha256: 'z'.repeat(64) } }); await w.load(W, 7); assert.equal(asked.length, 17, '別張圖先抓的那份留著');
});
void test('大面的頂點不合併（只在開著時）；展開回來仍和原本一樣；指紋不受「第幾張貼圖」影響、位置一動就不同', () => {
  const tri = (x, s) => [[x, 0, 0], [x + s, 0, 0], [x, s, 0]].flatMap(p => [...p, 0, 0, 1, 0, 0, 1]), soup = Float32Array.from([...tri(0, 1), ...tri(0, 1), ...tri(0, 9), ...tri(0, 9)]), infos = () => [{ filename: 'a', vertOffset: 0, vertCount: 12 }];
  const plain = sharedVertices({ buffer: soup, infos: infos() }), wide = sharedVertices({ buffer: soup, infos: infos() }, 4); assert.equal(plain.vertices.length / 9, 5, '關著：相同的點一律合併（兩個小面 3 點，大面多 2 點）'); assert.equal(wide.vertices.length / 9, 3 + 6, '開著：小面合併、兩個大面各留各的');
  for (const { vertices, index } of [plain, wide]) for (let v = 0; v < 12; v++) assert.deepEqual([...vertices.subarray(index[v] * 9, index[v] * 9 + 9)], [...soup.subarray(v * 9, v * 9 + 9)]);
  const a = Float32Array.from({ length: 9 * 40 }, (_, i) => i / 3), b = a.slice(), c = a.slice(); for (let i = 8; i < b.length; i += 9) b[i] += 256; c[0] += 1; assert.equal(crcOf(a), crcOf(b)); assert.notEqual(crcOf(a), crcOf(c)); assert.notEqual(crcOf(a), crcOf(a.slice(0, 9 * 39)));
});
void test('合併頂點的順序凍結：算好的光影包照它存。這條紅＝已經算好的包全部對不上（會自動退回原本的畫法），要重跑備料與合成；真的要改規則才換這串指紋', async () => {
  const tri = (x, s, u = 0) => [[x, 0, 0], [x + s, 0, 0], [x, s, 0]].flatMap(p => [...p, 0, 0, 1, u, 0, 1]), soup = [tri(0, 1), tri(0, 1), tri(5, 3.9), tri(5, 4), tri(5, 4.1), tri(5, 4.1), tri(5, 3.9), tri(-0, 1), tri(0, 1, 0.5), tri(0, 1), tri(5, 9), tri(0, 1)].flat(); // 重複的、剛好在大小面分界上下的、正負零、只差貼圖座標的；後三個是另一批貼圖
  const print = (merge, wide = WORLD_PACK.wide) => { const infos = [{ filename: 'a', vertOffset: 0, vertCount: 27 }, { filename: 'b', vertOffset: 27, vertCount: 9 }], { vertices, index } = merge({ buffer: Float32Array.from(soup), infos }, wide); return createHash('sha256').update(new Uint8Array(vertices.buffer)).update(new Uint8Array(index.buffer)).update(JSON.stringify(infos)).digest('hex').slice(0, 16); };
  assert.equal(print(sharedVertices), 'c5f6ca46721f976b'); assert.notEqual(print(sharedVertices, 5), 'c5f6ca46721f976b', '界線改成 5 格必須紅');
  const src = readFileSync(join(DASH, 'odin-rbl-worker-loads.mjs'), 'utf8'); for (const [from, to] of [['legs(buffer, v) > wide', 'legs(buffer, v) >= wide'], ['return e[1];', 'return e[2];'], ['table.fill(0, 0, mask + 1); ', '']]) { assert.equal(src.split(from).length, 2, `變異錨點：${from}`); assert.notEqual(print((await import(`data:text/javascript;base64,${Buffer.from(src.replace(from, () => to)).toString('base64')}`)).sharedVertices), 'c5f6ca46721f976b', `變異 ${from} 必須紅`); }
});
void test('拆檔：每一排資料放到顯示卡表的正確位元；大面的 24 位元是座標', () => {
  const p = Array.from({ length: PLANES }, () => new Uint8Array(2)); [[255, 0], [128, 1], [1, 2], [3, 4], [5, 6], [31, 0], [0xba, 0], [0x34, 200], [0x12, 100], [0xab, 50], [0xdc, 0], [0xe, 0], [2, 1]].forEach((v, i) => p[i].set(v));
  const all = new Uint8Array(PLANES * 2); p.forEach((x, i) => all.set(x, i * 2)); const t = unpackVerts(all, 2, Uint32Array.of(0x010203, 9), 4); assert.equal(t.length, 16);
  const [a, b, c, d] = t; assert.equal(a & 4095, 0x234); assert.equal(a >>> 12 & 4095, 0xab1); assert.equal(a >>> 24 & 3, 2, '旗標：大面'); assert.equal(a >>> 26 & 31, 31); assert.equal(b & 0xffffff, 0x050301); assert.equal(b >>> 24, 0xba); assert.equal(c & 1023, 1023, '法線 255 → 1023'); assert.equal(c >>> 10 & 1023, 514); assert.equal(c >>> 20, 0xedc); assert.equal(d, 0x010203); assert.equal(t[4] & 0xffffff, 0x3264c8); assert.equal(t[4] >>> 24 & 3, 1, '旗標：燈頭');
});
void test('矩陣：影子圖座標＝用同兩個矩陣畫出來的位置（多推一點，不會自己遮自己）；俯視的一塊剛好填滿；範圍跟著鏡頭', () => {
  const mul = (m, [x, y, z]) => [0, 1, 2].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]), dir = [0.3, -0.8, 0.52].map((v, i, a) => v / Math.hypot(...a)), m = sunMatrices(dir, [100, -5, 80], 40), at = p => mul(m.proj, mul(m.view, p)), look = p => [0, 1, 2].map(r => m.look[r] * p[0] + m.look[3 + r] * p[1] + m.look[6 + r] * p[2] + m.look[9 + r]);
  for (const p of [[100, -5, 80], [120, -9, 70], [85, 0, 99]]) { const c = at(p), s = look(p); assert.ok(Math.abs(s[0] - (c[0] * 0.5 + 0.5)) < 1e-4 && Math.abs(s[1] - (c[1] * 0.5 + 0.5)) < 1e-4); assert.ok(s[2] < c[2] * 0.5 + 0.5 && s[2] > c[2] * 0.5 + 0.4995, '往太陽推'); }
  const [v, q] = topDown([10, 20, 40, 60]), corner = (x, z) => mul(q, mul(v, [x, -3, z])).slice(0, 2).map(n => Math.round(n * 1e4) / 1e4); assert.deepEqual([corner(10, 20), corner(50, 80), corner(30, 50)], [[-1, -1], [1, 1], [0, 0]]); assert.equal(q[15], 1, '正交：切塊用自己那一份挑（odin-map-chunks.mjs）');
  const down = Float32Array.from([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -50, -60, -30, 1]), area = shadowArea(down, proj, 0); assert.ok(area.radius < WORLD.shadow.max && Math.abs(area.center[0] - 50) < 1e-3, '往下看：以落地點為中心'); assert.equal(shadowArea(view, proj, 0).radius, WORLD.shadow.max, '平視：最大半徑');
  const tele = proj.slice(); tele[0] = tele[5] = 4; assert.equal(nearArea(down, shadowArea(down, tele, 0)), null, '往下看：一層就夠細'); const near = nearArea(view, shadowArea(view, proj, 0)); assert.ok(Math.abs(near.center[2]) <= near.radius, '平視：近層含鏡頭前面一小塊');
});
void test('太陽與月亮、日照表：低於 1 度沒有直射、6 度全亮；夜裡換月亮；日照表在起訖之間才亮、中間那段影子是暗的', () => {
  const s = deg => skyLight([Math.cos(deg * Math.PI / 180), -Math.sin(deg * Math.PI / 180), 0]).power; assert.equal(s(0.5), 0); assert.equal(s(7), 1); assert.ok(s(3) > 0 && s(3) < 1); const day = skyLight([0, -1, 0]), night = skyLight([0, 1, 0]); assert.ok(day.dir[1] < 0 && night.dir[1] < 0, '夜裡照下來的是月亮'); assert.ok(Math.abs(day.tau - 0.5) < 1e-9);
  const row = [0.2, 0.8, 0.45, 0.55]; assert.ok(visAt(row, 0.3) > 0.99 && visAt(row, 0.1) < 0.01 && visAt(row, 0.9) < 0.01 && visAt(row, 0.5) < 0.01); assert.equal(visAt([1, 0, 0.5, 0.5], 0.5), 0, '整天曬不到'); assert.ok(visAt([0, 1, 0.5, 0.5], 0.5) > 0.99, '沒有影段');
  assert.equal(facing(-1, 0.4), 0); assert.ok(facing(0, wrapOf(0.05)) > 0.2, '太陽很低：平地也吃到一點斜光'); assert.equal(facing(0, wrapOf(1)), 0);
});

void test('會搖的樹葉：檔名是韓文位元組照 latin1 讀，樹、草、花認得出來，招牌與鐘塔不算；記號加在不透明度上，著色器拿掉再用', async () => {
  const bytes = s => Array.from(new Uint8Array(s), b => String.fromCharCode(b)).join(''), ko = { 대나무: [0xb4, 0xeb, 0xb3, 0xaa, 0xb9, 0xab], 벗꽃: [0xb9, 0xfe, 0xb2, 0xc9], 풀: [0xc7, 0xae], 시계탑: [0xbd, 0xc3, 0xb0, 0xe8, 0xc5, 0xbe], 간판: [0xb0, 0xa3, 0xc6, 0xc7] };
  for (const [k, b] of Object.entries(ko)) assert.equal(leafy({ filename: `data/model/${bytes(b)}.rsm`, textures: ['a.bmp'] }), ['대나무', '벗꽃', '풀'].includes(k), k); assert.equal(leafy({ filename: 'x.rsm', textures: ['b/myo-leaf1.bmp'] }), true);
  const { vs } = worldAnimated({ vs: aVs, fs: injectAnimated(aFs) }); assert.ok(vs.includes('vAlpha = aAlpha > 1.5 ? aAlpha - 2.0 : aAlpha;') && vs.includes('(aAlpha > 1.5 ? 0.85 : 1.0)'));
});
void test('角色明暗：主檔會乘天空色的亮度；洞穴的底光是白光，空曠處的角色不能因此變暗', () => {
  const [r, g, b] = BAKE_LIGHT.sky, dim = 0.2126 * r + 0.7152 * g + 0.0722 * b; assert.ok(Math.abs(actorSky(1, 1, 1, true) * dim - 1) < 1e-9, '洞穴空曠處＝原本的亮度'); assert.ok(dim < 0.6, '沒除掉就會掉到最暗那一階（0.6）'); assert.equal(actorSky(0.5, 2, 1.5, undefined), 1.5, '戶外不動');
});

void test('貼圖格：自己用的三格不和切塊的貼圖疊、人影、天空照片撞，也不超過手機的 32 格', () => {
  const mine = Object.values(WORLD.units); assert.equal(new Set(mine).size, mine.length); for (const u of mine) assert.ok(u > STACK.unit + STACK.most && u < 32, `${u}`);
});
void test('接線：關著全部是空的；開著時光沒換就不再送，換了每支程式剛好再送一次；載入失敗回 null、離圖後不再當成有包', async () => {
  const off = wireWorld({ on: false }); assert.equal(off.on, false); for (const k of ['ground', 'models', 'anim', 'step', 'bind', 'leave', 'free', 'tag', 'arrive', 'ahead', 'scene']) assert.equal(off[k]({ world: { ...W, scene: {} } }), undefined); assert.equal(off.wants({ world: W }), undefined);
  const r = rig(), sent = [], env = { sun: { elev: 60, az: 180 }, tod: { sun: [1, 1, 1], sky: [1, 1, 1], tint: [1, 1, 1], night: 0 }, weather: { sunDim: 1 }, indoor: false }, state = { bake: true, sky: true, lamps: true }; let bake = null, asked = 0; const G = { render() {}, g8lMesh: r.floor };
  const lit = wireWorld({ on: true, gl: r.gl, WebGL: { createShaderProgram: () => ({ uniform: new Proxy({}, { get: (_, k) => k }), attribute: {} }) }, glState: r.state, programs: {}, put: (p, n) => sent.push(n), uni: (p, n) => n, hero: () => null, Altitude: {}, GraphicsSettings: {}, EffectManager: { render() {} }, Ground: G, Models: { render() {} }, AnimatedModels: null, fetchBlob: async url => { const f = files()[url.split('/').pop().split('?')[0]]; if (!f) throw new Error('404'); return { blob: async () => f }; }, frame: () => { asked++; return { state, env, bake, light: [0, -1, 0], comp: 1 }; } }), p = {};
  lit.ground(p); assert.ok(sent.includes('uG211World') && !sent.includes('uG211Sun'), '還沒有包：只送「沒有」'); sent.length = 0; lit.ground(p); assert.equal(sent.length, 0);
  const verts = new Float32Array(9 * COUNT), entry = { rect: [0, 0, 9, 9], world: { ...W, crc: crcOf(verts) } }; assert.equal(lit.wants(entry), true); assert.equal(lit.scene(entry), undefined); const only = { rect: [0, 0, 9, 9], world: { ...entry.world, scene: { sway: ['a'] } } }; assert.deepEqual(lit.scene(only), { ...only, scene: { sway: ['a'] } }, '只有光影包的地圖：植物、燈的清單從 world 拿'); assert.equal(lit.scene({ ...only, scene: { sway: [] } }), undefined, '原本就有清單的不換'); const going = lit.load(entry, () => true); lit.arrive(verts); bake = await going; assert.ok(bake?.texture, '模型晚到：等到了才載'); const got = lit.step(1, () => [0, -1, 0]); assert.ok(lit.now); assert.deepEqual(got, { sun: lit.now.sun, sky: lit.now.sky }, '太陽、天空交給主檔送');
  lit.ground(p); assert.ok(sent.includes('uG211SunD')); sent.length = 0; lit.ground(p); assert.equal(sent.length, 0, '沒換就不再送'); lit.step(1, () => [0, -1, 0]); lit.ground(p); assert.equal(sent.filter(n => n === 'uG211SunD').length, 1);
  const room = [1, 1, 1], step = () => { sent.length = 0; lit.shade(view, proj, null, null, { env: room }); lit.models(p); return sent.includes('uG211MSun'); }; for (let i = 0; i < 9; i++) step(); const was = asked; for (let i = 0; i < 9; i++) assert.equal(step(), false, '每格：沒變就不送'); assert.equal(asked, was, '每格不去要主檔的狀態（那會新建物件）'); room[0] = 0.5; assert.equal(step(), true, '原廠原地改環境色（入夜特效）也要看得到'); assert.equal(step(), false);
  assert.equal(await lit.load({ ...entry, world: { ...W, crc: 1 } }, () => true), null, '指紋不對'); lit.leave(); assert.equal(lit.now, null); assert.equal(lit.atlas, null); assert.deepEqual(lit.at(1, 1, [0, -1, 0]), [0, 1, 1]);
});
void test('正午的地面收一點光（白石地的石縫才不會曬淡）；黃昏、陰雨天、夜裡一點都不動', () => {
  assert.ok(Math.abs(lidOf(0.9, 0, 0) - (1 - WORLD.lid)) < 1e-9); for (const [up, veil, night] of [[0.4, 0, 0], [0.9, 1, 0], [0.9, 0, 1]]) assert.equal(lidOf(up, veil, night), 1); const mid = lidOf(0.6, 0, 0); assert.ok(mid < 1 && mid > 1 - WORLD.lid, '中間慢慢來，不跳');
});
void test('傍晚正對太陽的牆：直射加天光最亮剛好是上限；正午不動；最多收掉一半', () => {
  const sun = [1.24, 0.9, 0.55], sky = [0.5, 0.47, 0.5], k = wallCap(sun, sky); assert.ok(Math.abs(Math.max(...sun.map((c, i) => c * k + sky[i])) - WORLD.wall) < 1e-9); assert.equal(wallCap([0.8, 0.7, 0.5], [0.45, 0.4, 0.4]), 1, '正午'); assert.equal(wallCap([9, 9, 9], sky), 0.5); assert.equal(wallCap([0, 0, 0], sky), 1, '夜裡、洞穴沒有直射');
});
void test('陰雨天：晴天不動、下雨剛好是合成時量好的那個數、暴風雨不會再低、毛毛雨在中間；清單沒有這一欄就不壓', async () => {
  assert.equal(overcast(1, 0.7), 1); assert.ok(Math.abs(overcast(0.55, 0.7) - 0.7) < 1e-9); assert.ok(Math.abs(overcast(0.45, 0.7) - 0.7) < 1e-9); const mid = overcast(0.6, 0.7); assert.ok(mid > 0.7 && mid < 1);
  const w = rig().make(files()); await w.load(W, 7); assert.equal(w.dull(0, 0.5), 1); await w.load({ ...W, dull: [[0.6, 0.8], [1, 1.2]] }, 7); assert.ok(Math.abs(w.dull(0, 0.5) - 0.7) < 1e-9); assert.ok(Math.abs(w.dull(1, 0.5) - 1.1) < 1e-9);
});

// ---- 變異：每一條都要能把上面某一條弄紅 ----
const MODULE = readFileSync(join(DASH, 'odin-gfx-world.mjs'), 'utf8').replaceAll(`from './`, `from 'file:///${DASH.replaceAll('\\', '/')}/`), mutant = async (from, to) => { assert.equal(MODULE.split(from).length, 2, `變異錨點：${from}`); return import(`data:text/javascript;base64,${Buffer.from(MODULE.replace(from, () => to)).toString('base64')}`); };
void test('變異：指紋不比、點數不比、換圖不看、一格做兩件、法線放錯位、拆檔放錯位，都要紅', async () => {
  const make = (m, f = files()) => { const r = rig(); return m.createWorld({ gl: r.gl, WebGL: { createShaderProgram: () => ({ uniform: {}, attribute: { aPosition: 0 } }) }, glState: r.state, floorMesh: () => r.floor, fetchBlob: async url => ({ blob: async () => f[url.split('/').pop().split('?')[0]] }) }); };
  const loads = async (from, to, crc, still, f) => { const w = make(await mutant(from, to), f); await w.load(W, crc, still).catch(() => {}); return Boolean(w.pack); };
  assert.equal(await loads('crc !== w.crc || ', '', 8, () => true), true, '指紋不比：錯的包也載進來（正常版上面已證明會擋）'); assert.equal(await loads('!still() || ', '', 7, () => false), true, '換圖不看');
  const both = make(await mutant('if (!cut && turn !== 1) return;', '')); await both.load(W, 7); let most = 0; for (let i = 0; i < 8; i++) { const was = both.stats.composed + both.stats.drawn + both.stats.resolved, now = { ...NOW, tau: 0.5 + i * 0.02, dir: [0.1 * i, -0.8, 0, 0] }, walk = Float32Array.from(view); walk[12] -= 2 * i; both.compose(now); both.shade({ dir: now.dir.slice(0, 3), power: 1, up: 1 }, walk, proj, 0, () => {}); both.resolve(now, [0, 0, 400, 400]); if (i > 0) most = Math.max(most, both.stats.composed + both.stats.drawn + both.stats.resolved - was); } assert.ok(most > 1, '不輪流：同一格做好幾件');
  const wrong = await mutant('hb[i] << 28', 'hb[i] << 24'); assert.notEqual(wrong.unpackVerts(Uint8Array.from({ length: PLANES }, () => 7), 1, null, 1)[2], unpackVerts(Uint8Array.from({ length: PLANES }, () => 7), 1, null, 1)[2]);
});
