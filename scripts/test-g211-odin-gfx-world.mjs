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
import { BAKE_INDEX, BAKE_LIGHT, injectAnimated, injectGround, injectModels, injectModelsVs, injectSpriteBatch, LOOK_PACK, lookOf, SHADOW_FS, SHADOW_VS, WORLD_PACK, worldOf, worldOn, worldUrl } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { installGfx } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { boundary, GAME_DAY, gameSun, sunVector, WEATHER, weatherAt } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { ARC, PLANES, PUNCH, WORLD, shadowOf, createWorld, leafy, overcast, punch, TONE, trueTone, crcOf, facing, nearArea, shadowArea, skyLight, softAt, sunMatrices, topDown, unpackVerts, visAt, wallCap, wireWorld, wrapOf } from '../ops/ro-stack/dashboard/odin-gfx-world.mjs';
import { worldAnimated, worldGround, worldModels, worldRead } from '../ops/ro-stack/dashboard/odin-gfx-world-glsl.mjs';
import { STACK } from '../ops/ro-stack/dashboard/odin-map-stacks.mjs';
import { bakeMedia } from '../ops/ro-stack/dashboard/opening-preload.mjs';
import { sharedVertices, transferOwned } from '../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
// 讀原文再當成模組載入：原廠檔只給瀏覽器用，Node 直接 import 會有副作用（test-g211-rbl-vendor.mjs 守著）。fill＝打包時替換過的內容
const bundled = async (file, fill = src => src) => { const out = fill(readFileSync(join(DASH, 'vendor/rbl/Renderer', file), 'utf8')); return (await import(`data:text/javascript;base64,${Buffer.from(out).toString('base64')}`)).default; }, vendor = file => bundled(file);
const [gVs, gFs, mVs, mFs, aVs, aFs] = await Promise.all(['Map/Ground.vs.raw.js', 'Map/Ground.fs.raw.js', 'Effects/Shaders/GLSL/Models.vs.raw.js', 'Effects/Shaders/GLSL/Models.fs.raw.js', 'Map/AnimatedModels.vs.raw.js', 'Map/AnimatedModels.fs.raw.js'].map(vendor));

void test('開關預設開；退回舊的（?bake=old）時整段畫面（白天、夜晚、省電、關、標準）不碰新光影的任何東西', () => {
  assert.equal(WORLD_PACK.on, true);
  gfxCallLog(o => installGfx(o)); // 暖一次：地面「畫面外先畫一次」整個遊戲只做一次、記在模組裡（odin-map-chunks.mjs groundPass）
  const off = gfxCallLog(o => installGfx({ ...o, packs: false })).log;
  const text = JSON.stringify(off); for (const word of ['uG211World', 'uG211Atlas', 'uG211Vw', 'uG211Sh', 'uG211Near', 'TEXTURE5', 'TEXTURE13', 'DEPTH_COMPONENT16']) assert.ok(!text.includes(word), `關著不該碰 ${word}`);
  assert.ok(JSON.stringify(gfxCallLog(o => installGfx({ ...o, packs: true })).log).includes('uG211World'), '開著才有（這條測試真的量得到）');
});
// 12/29 遷移：以前比對「有光影包時雲影當成 1」那段字；現在那個判斷提早（後面沒有光影包才要的兩個判斷不必走），改成看先後
const endsFirst = fs => { const at = fs.indexOf('vec3 g211Shade(float a) {'), rows = fs.slice(at, fs.indexOf('\n}', at)).split('\n'), stop = rows.findIndex(r => /^ *if \(uG211World > 0\.5\) \{.* return [^}]*; \}$/.test(r)), read = rows.findIndex(r => r.includes('g211Cloud(')); return stop > 0 && stop < read && rows.slice(0, read).filter((r, i) => i !== stop && r.includes('return ')).join() === '  if (uG211On < 0.5) return vec3(a);'; };
void test('著色器：原文與打包替換後的原文都接得上；地面不再讀光照圖、舊烘焙圖、雲影；房屋的小面不讀光影圖；霧搬到頂點', async () => {
  const swapped = { gVs: await bundled('Map/Ground.vs.raw.js', groundVsFill), mVs: await bundled('Effects/Shaders/GLSL/Models.vs.raw.js', s => modelGlslFill('Renderer/Effects/Shaders/GLSL/Models.vs.raw.js', s)), mFs: await bundled('Effects/Shaders/GLSL/Models.fs.raw.js', s => modelGlslFill('Renderer/Effects/Shaders/GLSL/Models.fs.raw.js', s)) };
  for (const [vs, mv, mf] of [[gVs, mVs, mFs], [swapped.gVs, swapped.mVs, swapped.mFs]]) {
    const ground = worldGround(injectGround(vs, gFs)), models = worldModels({ vs: injectModelsVs(mv), fs: injectModels(mf) }), anim = worldAnimated({ vs: aVs, fs: injectAnimated(aFs) }); assert.ok(ground && models && anim, '錨點都在');
    for (const [name, s] of Object.entries({ ground, models, anim })) { assert.ok(s.fs.includes('? g211GradeW(fragColor.rgb) : g211Grade(fragColor.rgb)') && s.fs.indexOf('vec3 g211GradeW') > s.fs.indexOf('uniform float uG211Gray;'), name); assert.ok(!/smoothstep\( ?uFogNear/.test(s.fs), `${name} 的霧不在片段算`); assert.equal(s.fs.split('uniform float uG211World;').length, 2, `${name}：開關只宣告一次`); assert.ok(s.vs.includes('vG211Fog ='), name); assert.ok(!/\/\/[^\n]*uniform (vec|mat|float)/.test(s.vs), `${name}：插進去的註解沒有吃掉原廠同一行的宣告`); }
    assert.ok(ground.fs.includes('uG211World > 0.5 ? vec4(0.0, 0.0, 0.0, 1.0) : texture( uLightmap'), '光照圖'); assert.ok(endsFirst(ground.fs), '雲影：有光影包的，在第一次讀它之前就算完結束；沒有的照樣往下讀');
    const late = ground.fs.replace(/\n( *if \(uG211World > 0\.5\) \{ vec2 k[^\n]*)\n( *float cl = g211Cloud[^\n]*)/, '\n$2\n$1'), always = ground.fs.replace('  if (uG211World > 0.5) { vec2 k', '  { vec2 k'); assert.ok(late !== ground.fs && always !== ground.fs && !endsFirst(late) && !endsFirst(always), '故意改壞：結束點搬到讀雲影之後、不管有沒有光影包都結束，這一句都看得出來');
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
const NOW = { tau: 0.5, sun: [1, 1, 1], sky: [1, 1, 1], bounce: [1, 1, 1], lamp: [0, 0, 0], glow: [0, 0, 0], dir: [0, -1, 0, 0], veil: 0 }, view = Float32Array.from([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, -5, 1]), proj = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0]);

// 一段著色器真的會讀幾張貼圖：從 main 走得到的函式裡用到的取樣器（陣列照長度算）。和瀏覽器裡連結好的程式（ACTIVE_UNIFORMS）比過，數字相同（12/24）
function samplers(source) {
  const s = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''), size = new Map(), body = new Map(), words = t => new Set(t.split(/[^A-Za-z0-9_]+/)), seen = new Set(), go = ['main']; let text = '';
  for (const m of s.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?[iu]?sampler\w+\s+([^;]+);/g)) for (const n of m[1].split(',')) { const [, name, k] = /(\w+)\s*(?:\[\s*(\d+)\s*\])?/.exec(n.trim()); size.set(name, k ? Number(k) : 1); }
  for (const m of s.matchAll(/\b\w+\s+(\w+)\s*\([^(){};]*\)\s*\{/g)) { let d = 1, i = m.index + m[0].length; for (; d && i < s.length; i++) d += s[i] === '{' ? 1 : s[i] === '}' ? -1 : 0; body.set(m[1], (body.get(m[1]) ?? '') + s.slice(m.index + m[0].length, i)); }
  while (go.length) { const f = go.pop(); if (seen.has(f)) continue; seen.add(f); const b = body.get(f) ?? '', w = words(b); text += b; for (const n of body.keys()) if (w.has(n)) go.push(n); }
  const w = words(text); return [...size].reduce((n, [name, k]) => n + (w.has(name) ? k : 0), 0);
}
void test('雨天：模型朝上、淋得到雨的面和旁邊的地一樣深 26%（以前只有地變深，碼頭鐵柱頂像打了燈）；牆面、屋簷下、朝下的面、乾的時候一點都不變', () => {
  const { vs, fs } = worldModels({ vs: injectModelsVs(mVs), fs: injectModels(mFs) }), step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, line = /  vG211Rain = (1\.0 - [^;]+);/.exec(vs)[1], rain = new Function('uG211Wet', 'n', 'sky', 'smoothstep', `return ${line};`); // eslint-disable-line no-new-func -- 著色器那一行就是答案
  const at = (wet, up, sky) => +rain(wet, { y: -up }, sky, step).toFixed(3); assert.deepEqual([at(1, 1, 1), at(0.5, 1, 0.8), at(0, 1, 1), at(1, 0, 1), at(1, -1, 1), at(1, 1, 0.1)], [0.74, 0.87, 1, 1, 1, 1]); assert.ok(at(1, 0.6, 1) < 0.95, '斜屋頂也濕');
  assert.ok(/L \* vG211Rain/.test(fs) && vs.includes('uniform float uG211Wet;') && Number(/uG211Wet\) \* g211Keep/.test(injectGround(gVs, gFs).fs)) === 1 && injectGround(gVs, gFs).fs.includes('1.0 - 0.26 * uG211Wet'), '和地面同一個數');
});
void test('貼圖張數：手機一段著色器最多讀 16 張；五支程式、開著與關著、頂點與片段分開數都不能超過', async () => {
  const [sVs, sFs] = await Promise.all(['SpriteBatch.vs.raw.js', 'SpriteBatch.fs.raw.js'].map(vendor)), mv = await bundled('Effects/Shaders/GLSL/Models.vs.raw.js', s => modelGlslFill('Renderer/Effects/Shaders/GLSL/Models.vs.raw.js', s)), mf = await bundled('Effects/Shaders/GLSL/Models.fs.raw.js', s => modelGlslFill('Renderer/Effects/Shaders/GLSL/Models.fs.raw.js', s));
  const off = { ground: injectGround(await bundled('Map/Ground.vs.raw.js', groundVsFill), gFs), models: { vs: injectModelsVs(mv), fs: injectModels(mf) }, anim: { vs: aVs, fs: injectAnimated(aFs) }, sprite: injectSpriteBatch(sVs, sFs), shadow: { vs: SHADOW_VS, fs: SHADOW_FS } }, on = { ground: worldGround(off.ground), models: worldModels(off.models), anim: worldAnimated(off.anim), sprite: { ...off.sprite, fs: worldRead(off.sprite.fs) }, shadow: { ...off.shadow, fs: worldRead(off.shadow.fs) } };
  const count = set => Object.fromEntries(Object.entries(set).map(([k, p]) => [k, [samplers(p.fs), samplers(p.vs)]])); assert.deepEqual(count(off), { ground: [5, 0], models: [13, 2], anim: [1, 1], sprite: [5, 0], shadow: [2, 0] }); assert.deepEqual(count(on), { ground: [7, 1], models: [15, 5], anim: [1, 3], sprite: [5, 0], shadow: [3, 0] }, '房屋片段只剩一格：要再加貼圖得先拿掉一張');
  for (const set of [off, on]) for (const [k, p] of Object.entries(set)) for (const stage of ['fs', 'vs']) assert.ok(samplers(p[stage]) <= 16, `${k} ${stage}`);
  const more = on.models.fs.replace('void main', 'uniform sampler2D uX[2]; vec4 extra() { return texture(uX[0], vec2(0.0)); }\nvoid main'); assert.equal(samplers(more), 15, '沒叫到的函式不算'); assert.equal(samplers(more.replace(/(void main[^{]*\{)/, '$1 vec4 q = extra();')), 17, '真的用到就要數到（會紅）');
});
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
void test('開關：預設開、不認預設關那一版記的 old；網址 ?bake=new／old 記在這支裝置；背景執行緒聽舞台的（沒說＝全部合併）；預載抓的就是舞台會抓的四個檔', async () => {
  const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; }, s = store(); s.setItem('g8l-bake', 'old'); assert.equal(worldOn('', s), true, '以前記的 old 不算'); assert.equal(worldOn('?bake=old', s), false); assert.equal(worldOn('', s), false, '記住了'); assert.equal(worldOn('?bake=new', s), true); assert.equal(worldOn('', s), true); assert.equal(worldOn('?bake=x', store()), true); assert.equal(worldOn('?bake=old', { getItem() { throw new Error('無痕'); }, setItem() { throw new Error('無痕'); } }), false, '不給存也照網址');
  const sent = [], hear = [], scope = { postMessage: m => sent.push(m), addEventListener: (_, f) => hear.push(f) }, big = () => ({ type: 'MAP_MODELS', data: { buffer: Float32Array.from([...Array(2)].flatMap(() => [[0, 0, 0], [9, 0, 0], [0, 9, 0]].flatMap(p => [...p, 0, 0, 1, 0, 0, 1]))), infos: [{ filename: 'a', vertOffset: 0, vertCount: 6 }] } }); transferOwned(scope); scope.postMessage(big()); const tell = (type, data) => hear.forEach(f => f({ data: { type, data } })), load = map => { tell('LOAD_MAP', map); scope.postMessage(big()); }; tell('G8L_BAKE', { wide: WORLD_PACK.wide, maps: ['prontera'] }); load('prontera.rsw'); load('prt_fild08.rsw'); tell('G8L_BAKE', { wide: WORLD_PACK.wide, maps: true }); load('prt_fild08.rsw'); assert.deepEqual(sent.map(m => m.data.vertices.length / 9), [3, 6, 3, 6], '只有用光影包的那張圖留大面');
  const w = Object.fromEntries(WORLD_PACK.files.map((k, i) => [k, { file: `m.w4-${k}.bin`, sha256: `${i}`.repeat(64), bytes: 10 + i }])), entry = { file: 'm.png', sha256: 'f'.repeat(64), bytes: 99, world: { v: 4, ...w } }, ask = maps => bakeMedia('m', { enabled: () => true, fetch: async url => ({ ok: true, json: async () => (url === BAKE_INDEX ? { maps: { m: 'm.1' } } : maps.m) }) }), had = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store() }); try { globalThis.localStorage.setItem('g8l-bake2', 'old'); assert.equal((await ask({ m: entry })).length, 3, '關著：舊的那張'); globalThis.localStorage.setItem('g8l-bake2', 'new'); assert.deepEqual(await ask({ m: entry }), [{ url: BAKE_INDEX, bytes: null }, { url: '/ro/client/gfx-bake/m/m.1.json', bytes: null }, ...WORLD_PACK.files.map(k => ({ url: worldUrl(w[k]), bytes: w[k].bytes }))]); assert.equal((await ask({ m: { ...entry, world: null } })).length, 3, '沒有包的地圖照舊'); } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: had }); }
});
void test('清單那一欄：版本、四個檔都要對', () => {
  assert.equal(worldOf({ world: W }), W); assert.equal(worldOf(undefined), null); assert.equal(worldOf({}), null); assert.equal(worldOf({ world: { ...W, v: 3 } }), null);
  for (const k of ['sun', 'ind', 'atlas', 'verts']) assert.equal(worldOf({ world: { ...W, [k]: { file: 'x' } } }), null, k);
});
void test('載入一件一件做：做到一半換了圖，做好的貼圖都刪掉、不留半套；分類剛好在中間到也併得進去', async () => {
  for (const until of [2, 4, 7]) { const r = rig(), w = r.make(files()); let n = 0; const base = r.calls.length; await assert.rejects(w.load(W, 7, () => ++n <= until), /left the map/); assert.equal(w.pack, null); const now = r.calls.slice(base), count = k => now.filter(c => c[0] === k).length; assert.equal(count('createTexture'), count('deleteTexture'), `第 ${until} 步換圖`); }
  for (const at of [3, 7, 8]) { const r = rig(), w = r.make(files()); let n = 0; const tags = new Uint8Array(COUNT * 4).fill(9); await w.load(W, 7, () => { if (++n === at) w.tag(tags); return true; }); assert.equal(n, 8); assert.equal(w.pack.table, null, '分類已經併進去'); const up = r.calls.filter(c => c[0] === 'texImage2D' && c[3] === 'RGBA32UI').at(-1).at(-1); assert.equal(up[3], 0x09090909, `第 ${at} 步才到`); }
});
void test('不留到玩的時候才編：四支小著色器在建立時就編好；光暈白天只畫第一次（暖管線），之後入夜才畫', async () => {
  const r = rig(), made = [], w = createWorld({ gl: r.gl, WebGL: { createShaderProgram: () => { made.push(1); return { uniform: {}, attribute: { aPosition: 0, aLamp: 0, aColor: 1 } }; } }, glState: { ...r.state, viewport: [0, 0, 8, 8], blend: [1, 0, 1, 0] }, floorMesh: () => r.floor, fetchBlob: async url => ({ blob: async () => files()[url.split('/').pop().split('?')[0]] }) }); assert.equal(made.length, 4);
  const lamps = { ...W, halos: [[0, 0, 0, 1, 1, 1, 1]] }, drawn = () => r.calls.filter(c => c[0] === 'drawArrays' && c[1] === 'POINTS').length; await w.load(lamps, 7); w.compose(NOW); w.shade({ dir: [0, -1, 0], power: 1, up: 1 }, view, proj, 0, () => {}); w.resolve(NOW, [0, 0, 400, 400]); assert.equal(made.length, 4, '載入、混光、影子、算進地面都沒有再編'); w.halos(view, proj, 0); w.halos(view, proj, 0); assert.equal(drawn(), 1); w.halos(view, proj, 0.5); assert.equal(drawn(), 2);
});
// 手機切去別的 App，系統收掉 WebGL 環境，回來換新的（odin-rbl-context.mjs）：舊環境建的東西拿來用＝什麼都沒畫進去（12/26：光影圖全黑，地面全黑）
void test('換了新的 WebGL 環境：只建一次的東西也重建，沒有一個指令拿到舊環境的', async () => {
  const r = rig(), old = new Set(), stale = new Set(); let renewed = false;
  const gl = new Proxy(r.gl, { get: (o, k) => (typeof o[k] !== 'function' ? o[k] : (...a) => { if (renewed && !String(k).startsWith('delete')) for (const x of a) if (old.has(x)) stale.add(k); const made = o[k](...a); if (!renewed && String(k).startsWith('create')) old.add(made); return made; }) });
  const w = createWorld({ gl, WebGL: { createShaderProgram: () => ({ uniform: {}, attribute: { aPosition: 0, aLamp: 0, aColor: 1 } }) }, glState: { ...r.state, viewport: [0, 0, 8, 8], blend: [1, 0, 1, 0] }, floorMesh: () => r.floor, fetchBlob: async url => ({ blob: async () => files()[url.split('/').pop().split('?')[0]] }) });
  const all = async () => { w.bind(); await w.load({ ...W, halos: [[0, 0, 0, 1, 1, 1, 1]] }, 7); w.bind(true); w.compose(NOW); w.shade({ dir: [0, -1, 0], power: 1, up: 1 }, view, proj, 0, () => {}); w.resolve(NOW, [0, 0, 400, 400]); w.halos(view, proj, 1); w.bind(); };
  await all(); assert.ok(old.size > 15, `量得到（${old.size} 樣）`); renewed = true; w.lost(); await all(); assert.deepEqual([...stale], []);
});
void test('洞穴、室內沒有太陽：不配置影子圖和近地光圖（省 13 MB），也不會去畫', async () => {
  const size = async w => { const r = rig(), m = r.make(files()); await m.load(w, 7); m.compose(NOW); m.shade({ dir: [0, -1, 0], power: w.indoor ? 0 : 1, up: 1 }, view, proj, 0, () => {}); m.resolve(NOW, [0, 0, 400, 400]); return [r.calls.find(c => c[0] === 'texStorage3D')[4], r.calls.filter(c => c[0] === 'texStorage2D').some(c => c[3] === 'RGBA8' && c[4] === WORLD.near), m.stats.drawn + m.stats.resolved]; };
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
void test('角色腳下的底光和地面同一條算式：天光含最暗下限 × 倍率、反彈在兩個時刻之間混、整天亮的燈；洞穴空曠處＝原本的亮度', () => {
  const n = WORLD.cpu, D = new Uint8ClampedArray(n * n * 5 * 4), fill = (x, y, w, h, v) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) D.fill(v, (j * n + i) * 4, (j * n + i) * 4 + 4); }, now = { ks: 0.4, kb: [0.1, 0.2, 0.3], kg: [0.5, 0.6, 0.7], slot: { i: 5, f: 0.25 } }, sq = v => (v / 255) ** 2;
  fill(0, n * 2, n, n, 51); fill(0, n * 3, n, n, 102); fill(64, n * 4 + 64, 64, 64, 200); fill(128, n * 4 + 64, 64, 64, 100); fill(0, n * 4 + 128, 128, 128, 80); const open = 0.2, want = 0.4 * (open + 0.28 * 0.8 ** 8) + 0.6 * (sq(200) * 0.75 + sq(100) * 0.25) + 1.8 * sq(80);
  for (const [u, v] of [[0, 0], [0.5, 0.3], [0.9999, 0.9999]]) assert.ok(Math.abs(softAt(D, u, v, now) - want) < 1e-6); D.fill(0); fill(0, n * 2, n, n, 255); fill(0, n * 3, n, n, 102); assert.ok(Math.abs(softAt(D, 0.5, 0.5, { ...now, ks: 1 }) - 1) < 1e-6, '洞穴');
});

void test('貼圖格：自己用的三格不和切塊的貼圖疊、人影、天空照片撞，也不超過手機的 32 格', () => {
  const mine = Object.values(WORLD.units); assert.equal(new Set(mine).size, mine.length); for (const u of mine) assert.ok(u > STACK.unit + STACK.most && u < 32, `${u}`);
});
void test('接線：關著全部是空的；開著時光沒換就不再送，換了每支程式剛好再送一次；載入失敗回 null、離圖後不再當成有包', async () => {
  const off = wireWorld({ on: false }); assert.equal(off.on, false); for (const k of ['ground', 'models', 'anim', 'step', 'bind', 'leave', 'free', 'tag', 'arrive', 'ahead', 'scene']) assert.equal(off[k]({ world: { ...W, scene: {} } }), undefined); assert.equal(off.wants({ world: W }), undefined);
  const r = rig(), sent = [], vals = {}, env = { sun: { elev: 60, az: 180 }, tod: { sun: [1, 1, 1], sky: [1, 1, 1], tint: [1, 1, 1], night: 0 }, weather: { sunDim: 1 }, indoor: false }, state = { bake: true, sky: true, lamps: true }; let bake = null, asked = 0; const G = { render() {}, g8lMesh: r.floor };
  const lit = wireWorld({ on: true, gl: r.gl, WebGL: { createShaderProgram: () => ({ uniform: new Proxy({}, { get: (_, k) => k }), attribute: {} }) }, glState: r.state, programs: {}, put: (p, n, f, ...v) => { sent.push(n); vals[n] = v; }, uni: (p, n) => n, hero: () => null, Altitude: {}, GraphicsSettings: {}, EffectManager: { render() {} }, Ground: G, Models: { render() {} }, AnimatedModels: null, fetchBlob: async url => { const f = files()[url.split('/').pop().split('?')[0]]; if (!f) throw new Error('404'); return { blob: async () => f }; }, frame: () => { asked++; return { state, env, bake, light: [0, -1, 0], comp: 1 }; } }), p = {};
  lit.ground(p); assert.ok(sent.includes('uG211World') && !sent.includes('uG211Sun'), '還沒有包：只送「沒有」'); sent.length = 0; lit.ground(p); assert.equal(sent.length, 0);
  const verts = new Float32Array(9 * COUNT), entry = { rect: [0, 0, 9, 9], world: { ...W, crc: crcOf(verts) } }; assert.equal(lit.wants(entry), true); assert.equal(lit.scene(entry), undefined); const only = { rect: [0, 0, 9, 9], world: { ...entry.world, scene: { sway: ['a'] } } }; assert.deepEqual(lit.scene(only), { ...only, scene: { sway: ['a'] } }, '只有光影包的地圖：植物、燈的清單從 world 拿'); assert.equal(lit.scene({ ...only, scene: { sway: [] } }), undefined, '原本就有清單的不換'); const going = lit.load(entry, () => true); lit.arrive(verts); bake = await going; assert.ok(bake?.texture, '模型晚到：等到了才載'); lit.leave(); const late = ms => new Promise(ok => { setTimeout(ok, ms, 'stuck'); }), left = lit.load(entry, () => false); lit.leave(); const next = lit.load(entry, () => true); lit.arrive(verts); assert.equal(await Promise.race([left, late(500)]), undefined, '模型還沒到就換圖：前一張不再等（不然「烘製中」永遠掛著，黑幕每張圖都等到上限）'); bake = await next; assert.ok(bake?.texture); const got = lit.step(1, () => [0, -1, 0]); assert.ok(lit.now); assert.deepEqual(got, { sun: lit.now.sun, sky: lit.now.sky, sunLum: 1, skyLum: 1 }, '太陽、天空交給主檔送；角色亮度 at() 已經乘好'); assert.equal(lit.at(4, 4).length, 3); assert.ok(lit.at(4, 4).every(Number.isFinite));
  lit.ground(p); assert.ok(sent.includes('uG211SunD')); sent.length = 0; lit.ground(p); assert.equal(sent.length, 0, '沒換就不再送'); lit.step(1, () => [0, -1, 0]); lit.ground(p); assert.equal(sent.filter(n => n === 'uG211SunD').length, 1);
  const room = [1, 1, 1], step = () => { sent.length = 0; lit.shade(view, proj, null, null, { env: room }); lit.models(p); return sent.includes('uG211MSun'); }; for (let i = 0; i < 9; i++) step(); const was = asked; for (let i = 0; i < 9; i++) assert.equal(step(), false, '每格：沒變就不送'); assert.equal(asked, was, '每格不去要主檔的狀態（那會新建物件）'); room[0] = 0.5; assert.equal(step(), true, '原廠原地改環境色（入夜特效）也要看得到'); assert.equal(step(), false);
  const tinted = tint => { entry.world.tint = tint; lit.step(1, () => [0, -1, 0]); step(); return vals.uG211MSky; }, plain = tinted(undefined); assert.deepEqual(tinted([1, 1, 1]), plain, '灰白光的洞穴不變'); tinted([1, 1, 3]).forEach((c, i) => assert.ok(Math.abs(c / plain[i] - [1, 1, 3][i]) < 1e-9, '水底：房屋的藍色照原廠補回來')); entry.world.tint = undefined;
  assert.equal(await lit.load({ ...entry, world: { ...W, crc: 1 } }, () => true), null, '指紋不對'); lit.leave(); assert.equal(lit.now, null); assert.equal(lit.atlas, null); assert.deepEqual(lit.at(1, 1, [0, -1, 0]), [0, 1, 1]);
});
void test('影子用的太陽：最高 50 度、最低 23 度；早上在東南、下午在西南，大半天影子都落在旁邊（正南時影子全藏在東西背後）；平常慢慢走；東升西落、亮暗照真的', () => {
  const start = Math.floor(1798001730000 / GAME_DAY) * GAME_DAY, deg = x => x * 180 / Math.PI; let was = null, day = 0, behind = 0, slow = 0, n = 0;
  for (let t = 0; t < GAME_DAY; t += 10e3) {
    const s = gameSun(start + t), v = sunVector(s.elev, s.az), l = skyLight(v, ARC), real = skyLight(v); assert.ok(Math.abs(Math.hypot(...l.dir) - 1) < 1e-9, '長度剛好 1：短一點點，影子圖會以為太陽一直在動，每 3 格重畫一次'); assert.equal(l.power, real.power); assert.ok(Math.abs(l.real - Math.abs(v[1])) < 1e-12);
    if (l.power === 0) { was = null; continue; } const up = deg(Math.asin(l.up)); assert.ok(up > 22 && up < 50.01, `${up}`); const side = d => deg(Math.atan2(d[0], -d[2])); assert.ok(Math.abs(side(l.dir) - side(real.dir)) < 22, '和天上看到的太陽、月亮同一側（方位差不到 22 度）'); n++;
    if (v[1] < 0) { day++; if (Math.abs(deg(Math.atan2(l.dir[0], -l.dir[2]))) < 30) behind++; } if (was) { const turn = deg(Math.acos(Math.min(1, l.dir.reduce((a, x, i) => a + x * was[i], 0)))) / 10; assert.ok(turn < 0.16, `每秒 ${turn} 度`); if (turn < 0.05) slow++; } was = l.dir;
  }
  assert.ok(day > 250 && behind / day < 0.15, `白天影子藏在背後 ${behind}／${day}`); assert.ok(slow / n > 0.75, '大半天每秒轉不到 0.05 度（影子圖三秒以上才重畫一次）');
  const pm = skyLight(sunVector(gameSun(1798002330000).elev, gameSun(1798002330000).az), ARC).dir, old = [-0.5, -0.7071, -0.5]; assert.ok(deg(Math.acos(pm.reduce((a, x, i) => a + x * old[i], 0))) < 8, '下午和原版固定的方向差不到 8 度');
});
// 接好線、載好包的一份；env.weather 直接改就是換天氣
async function wired(look) {
  const r = rig(), env = { sun: { elev: 60, az: 180 }, tod: { sun: [1, 1, 1], sky: [1, 1, 1], tint: [1, 1, 1], night: 0 }, weather: { sunDim: 1 }, indoor: false }, verts = new Float32Array(9 * COUNT); let bake = null;
  const lit = wireWorld({ on: true, look, gl: r.gl, WebGL: { createShaderProgram: () => ({ uniform: new Proxy({}, { get: (_, k) => k }), attribute: {} }) }, glState: r.state, programs: {}, put() {}, uni: (p, n) => n, hero: () => null, Altitude: {}, GraphicsSettings: {}, EffectManager: { render() {} }, Ground: { render() {}, g8lMesh: r.floor }, Models: { render() {} }, AnimatedModels: null, fetchBlob: async url => ({ blob: async () => files()[url.split('/').pop().split('?')[0]] }), frame: () => ({ state: { bake: true, sky: true, lamps: true }, env, bake, light: [0, -1, 0], comp: 1 }) });
  const going = lit.load({ rect: [0, 0, 9, 9], world: { ...W, crc: crcOf(verts) } }, () => true); lit.arrive(verts); bake = await going; return { lit, env, bake };
}
void test('模型還沒到就離開地圖（載入中切去別的 App、馬上又傳送）：那一次載入要結束、不再抓檔；不然載入計數一直不歸零，之後每張圖都停在載入畫面', async () => {
  const { lit } = await wired(), entry = { rect: [0, 0, 9, 9], world: { ...W, sun: { ...W.sun, file: 'none.x' } } }, soon = p => Promise.race([p, new Promise(ok => setTimeout(ok, 300, '卡住'))]); let here = true;
  lit.leave(); const two = [lit.load(entry, () => here), lit.load(entry, () => here)]; assert.equal(await soon(two[0]), undefined, '後來的那次取代前一次'); assert.equal(await soon(two[1]), '卡住', '模型沒到要等'); here = false; lit.leave(); assert.deepEqual(await soon(Promise.all(two)), [undefined, undefined]);
});
void test('落地影多濃＝直射陽光多強（連續）：陰雨、暴風雨、濃霧、下雪沒有；沙塵在中間；落葉、櫻花差不多全濃。天氣轉換的那幾分鐘每一秒都只變一點點，不會突然出現或消失', async () => {
  for (const k of ['cloudy', 'drizzle', 'rain', 'storm', 'fog', 'snow', 'smog']) assert.equal(shadowOf(WEATHER[k].sunDim), 0, k); assert.equal(shadowOf(WEATHER.clear.sunDim), 1); assert.ok(shadowOf(WEATHER.sand.sunDim) > 0.1 && shadowOf(WEATHER.sand.sunDim) < 0.6); for (const k of ['sakura', 'leaves']) assert.ok(shadowOf(WEATHER[k].sunDim) > 0.8, k);
  const { lit, env } = await wired(), look = ms => { env.weather = weatherAt('prontera', ms); lit.step(1, () => sunVector(50, 220)); return { dark: 1 - lit.now.veil, sun: lit.now.sun[1], sky: lit.now.sky[1] }; }; let turns = 0;
  for (let k = 1; k < 400 && turns < 6; k++) {
    const w = weatherAt('prontera', boundary(k)), [a, b] = [w.prevKind, w.kind].map(x => shadowOf(WEATHER[x].sunDim)); if (Math.abs(a - b) < 0.9) continue; turns++; let was = look(boundary(k) - 5e3), first = was.dark; assert.ok(Math.abs(first - a) < 1e-9);
    for (let s = -4; s < 250; s++) { const n = look(boundary(k) + s * 1e3); assert.ok(Math.abs(n.dark - was.dark) < 0.015, `影子一秒變了 ${n.dark - was.dark}`); assert.ok((n.dark - was.dark) * (b - a) >= -1e-9, '只往一個方向'); for (const c of ['sun', 'sky']) assert.ok(Math.abs(n[c] / was[c] - 1) < 0.02, `${c} 一秒變了 ${n[c] / was[c]}`); was = n; } assert.ok(Math.abs(was.dark - b) < 1e-9);
  } assert.equal(turns, 6, '放晴、變天都碰到');
  const tint = () => lit.now.sky[0] / lit.now.sky[2]; env.weather = { sunDim: 0.55 }; lit.step(1, () => sunVector(50, 220)); const gray = tint(); env.tod.night = 1; lit.step(1, () => sunVector(-50, 40)); const night = tint(); env.tod.night = 0; assert.ok(gray < night * 0.95, '陰雨天的底光比夜裡少摻太陽色，地面才不會偏褐');
  const world = () => lit.diagnostics().drawn, frames = n => { for (let i = 0; i < n; i++) lit.shade(view, proj, null, null, { env: [1, 1, 1] }); }, at = (dim, az) => { env.weather = { ...WEATHER.clear, sunDim: dim }; lit.step(1, () => sunVector(50, az)); };
  at(1, 220); frames(9); const fine = world(); assert.ok(fine > 0); for (let i = 0; i < 9; i++) { at(0.55, 200 - i * 10); frames(3); } assert.equal(world(), fine, '陰雨天太陽再怎麼走，影子圖一次都不畫'); at(1, 100); frames(9); assert.ok(world() > fine, '放晴就重畫');
});
void test('野外的光色拉回原版：亮度不變、只換顏色；底光整天照拉，直射光黃昏留一點暖、沙漠留得更少；陰雨、夜裡不拉；調過的城鎮不套；有舊烘焙的圖拉回它原本的暖光', async () => {
  const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], K = ['sun', 'sky', 'msun', 'msky', 'bounce'], red = c => c[0] / c[2], near = (a, b, e, why) => assert.ok(Math.abs(a - b) < e, `${why} ${a}≠${b}`);
  const raw = () => Object.fromEntries(K.map((n, i) => [n, [1.4, 1, 0.5].map(c => c * (i + 1))])), was = raw(), full = trueTone(raw(), [1, 1, 1], 1, 0), dusk = trueTone(raw(), [1, 1, 1], 1, 0.3); for (const n of K) { near(lum(full[n]), lum(was[n]), 1e-9, '亮度'); near(red(full[n]), 1, 1e-9, '白光'); near(red(dusk[n]), n === 'sky' || n === 'msky' ? 1 : red(dusk.sun), 1e-9, n); } assert.ok(red(dusk.sun) > 1.2 && red(dusk.sun) < red(was.sun)); assert.deepEqual(trueTone(raw(), [1, 1, 1], 0, 0.3), was, '不拉＝一點都不動');
  const { lit, env, bake } = await wired(), at = (elev, more = {}) => { Object.assign(env, { climate: 'temperate', weather: { sunDim: 1 } }, more); env.sun.elev = elev; env.tod.night = more.night ?? 0; lit.step(1, () => sunVector(Math.max(elev, 1), 220)); return structuredClone(Object.fromEntries(K.map(n => [n, lit.now[n]]))); };
  const noon = at(64), low = at(9), sand = at(9, { climate: 'desert' }); for (const n of K) assert.ok(red(noon[n]) > 0.94 && red(noon[n]) < 1.12, `白天接近白光 ${n} ${red(noon[n])}`); assert.ok(red(low.sun) > red(sand.sun) + 0.05 && red(sand.sun) > red(noon.sun), '黃昏留暖，沙漠少'); near(red(low.msky), red(sand.msky), 1e-9, '樹影不跟著變');
  const wet = at(64, { weather: { sunDim: 0.55 } }), night = at(-50, { night: 1 }); assert.ok(red(wet.sun) > red(noon.sun) + 0.1, '陰雨不拉'); assert.ok(red(night.sky) !== red(noon.sky)); bake.entry.file = 'old.bin'; const warm = at(64); assert.ok(red(warm.sun) > red(noon.sun) + 0.1, '舊烘焙的暖光'); for (const n of K) near(lum(warm[n]), lum(noon[n]), 1e-9, '亮度一樣');
  const town = await wired({ ...LOOK_PACK, on: true }), sun = () => { town.lit.step(1, () => sunVector(64, 220)); return [...town.lit.now.sun]; }; town.lit.enter('prontera'); const kept = sun(); town.bake.entry.file = 'old.bin'; assert.deepEqual(sun(), kept, '調過的城鎮不套（套了就會跟著舊烘焙的光色變）');
});
void test('地面的明暗：晴天白天影子裡剩曬到處的三到四成、偏藍，曬到的地方偏暖；陰雨天、夜裡、洞穴一點都不動', () => {
  assert.deepEqual(punch(0.9, 0), { sun: [1, 1, 1], sky: 1, warm: WORLD.warm, wall: 1 }); assert.deepEqual(punch(0.1, 0), punch(0.9, 0));
  for (const [up, share] of [[0.9, 0.66], [0.6, 0.6], [0.15, 0.47]]) { const p = punch(up, 1), m = BAKE_LIGHT.sky.map((c, i) => c + BAKE_LIGHT.sun[i] * p.warm), lit = BAKE_LIGHT.sun.map((c, i) => c * p.sun[i] * share + m[i] * p.sky), left = m.map((c, i) => c * p.sky / lit[i]); assert.ok(left[0] < left[1] && left[1] < left[2], `影子偏藍 ${left}`); assert.ok(left[1] > 0.2 && left[1] < 0.5, `${left}`); }
  const mid = punch(0.35, 1); for (const i of [0, 1, 2]) assert.ok(mid.sun[i] <= Math.max(PUNCH.low[i], PUNCH.high[i]) && mid.sun[i] >= Math.min(PUNCH.low[i], PUNCH.high[i]), '中間慢慢來，不跳');
  assert.match(readFileSync(join(DASH, 'odin-gfx.mjs'), 'utf8'), /drawShadows\([^;]*lit\.now\?\.dir \?\? sunL/, '人物影子和地面影子用同一個太陽');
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
  assert.equal(await loads('crc !== w.crc || ', '', 8, () => true), true, '指紋不比：錯的包也載進來（正常版上面已證明會擋）'); let asked = 0; assert.equal(await loads('if (still()) return; for', 'return; for', 7, () => ++asked <= 1), true, '做到一半換圖不看');
  const both = make(await mutant('if (!cut && turn !== 1) return;', '')); await both.load(W, 7); let most = 0; for (let i = 0; i < 8; i++) { const was = both.stats.composed + both.stats.drawn + both.stats.resolved, now = { ...NOW, tau: 0.5 + i * 0.02, dir: [0.1 * i, -0.8, 0, 0] }, walk = Float32Array.from(view); walk[12] -= 2 * i; both.compose(now); both.shade({ dir: now.dir.slice(0, 3), power: 1, up: 1 }, walk, proj, 0, () => {}); both.resolve(now, [0, 0, 400, 400]); if (i > 0) most = Math.max(most, both.stats.composed + both.stats.drawn + both.stats.resolved - was); } assert.ok(most > 1, '不輪流：同一格做好幾件');
  const wrong = await mutant('hb[i] << 28', 'hb[i] << 24'); assert.notEqual(wrong.unpackVerts(Uint8Array.from({ length: PLANES }, () => 7), 1, null, 1)[2], unpackVerts(Uint8Array.from({ length: PLANES }, () => 7), 1, null, 1)[2]);
});
// 平衡器收到最低一級還是慢：第 2 級先收凹凸，第 4 級整張圖退回舊畫面，舊的光抓到才換；換圖再試（使用者 12/23：「一點一點的降低效能」）
void test('撐不住：第 2 級收地面凹凸；第 4 級退回舊畫面——舊的光到了才換、抓不到或本來就沒有也退；下次進圖再用新的；一鍵實測鎖住時不退', async T => {
  const refetched = [], wasFetch = globalThis.fetch, warn = console.warn; globalThis.fetch = async u => { refetched.push(String(u)); return { ok: false, status: 404 }; }; console.warn = () => {}; T.after(() => { globalThis.fetch = wasFetch; console.warn = warn; });
  const verts = () => new Float32Array(9 * COUNT), rest = () => new Promise(ok => { setTimeout(ok, 5); });
  for (const [name, file, fails] of [['有舊的光', 'old.webp', false], ['本來就沒有', undefined, false], ['抓不到', 'old.webp', true]]) {
    const r = rig(), view = { currentMap: 'prontera.gat' }, relief = { on: true, maps: LOOK_PACK.maps, bind() {}, onMap() {}, step() {}, k: [0, 0, 0], diagnostics: () => null }, balance = { level: 0, shows: [], pinned: false }, amt = { stone: 1 }, asked = []; refetched.length = 0; let t = 1000, prog = null, let_go = null;
    const uni = new Map(), gl = new Proxy(r.gl, { get: (o, k) => (k === 'getUniformLocation' ? (p, n) => n : k === 'uniform4f' ? (n, ...v) => { uni.set(n, v); } : k === 'getParameter' ? () => null : o[k]), set: (o, k, v) => { o[k] = v; return true; } }); gl.canvas = { width: 8, height: 8 };
    const WebGL = { createShaderProgram: () => ({ uniform: new Proxy({}, { get: (_, k) => k }), attribute: { aPosition: 0, aLamp: 0, aColor: 1 } }) }, Models = { init() {}, render() {} }, light = [], Ground = { g8lLight: (g, d, n) => light.push(n), g8lMesh: r.floor, g8lAtlas: { tex: {}, w: 258, h: 258, cell: 258 }, init() { if (!prog || prog.g8lStale?.()) prog = WebGL.createShaderProgram(gl, gVs, gFs); }, free() {}, render() {}, getShadowFactor: () => 1 };
    const gfx = installGfx({ gl, WebGL, Ground, Models, relief, balance, packs: LOOK_PACK.maps, look: lookOf('?look=town', { getItem: () => null, setItem() {} }), amount: k => amt[k] ?? 1, EffectManager: { add() {}, render() {} }, EntityManager: { forEach() {} }, Entity: { prototype: {} }, Altitude: { getCellHeight: () => 0 }, PostProcess: { register(m, g) { m.init(g); }, clean() {} }, GraphicsSettings: {}, MapRenderer: view, now: () => t,
      sources: { groundVs: gVs, groundFs: gFs, modelsVs: mVs, modelsFs: mFs, spriteVs: 'sv', spriteFs: 'sf' }, serverNow: () => Date.parse('2026-12-09T13:00:00+08:00'), fetchJson: async url => (url === BAKE_INDEX ? { maps: { prontera: 'prontera.1' } } : { rect: [0, 0, 9, 9], file, sha256: 'b'.repeat(64), bytes: 1, sun: [1, 1, 1], gain: 1, world: { ...W, crc: crcOf(verts()) } }),
      fetchBlob: async url => { const f = files()[url.split('/').pop().split('?')[0]]; if (f) return { blob: async () => f }; asked.push(url); await new Promise(ok => { let_go = ok; }); if (fails) throw new Error('HTTP 404'); return { blob: async () => 'old' }; } });
    const frame = () => { t += 1100; Ground.render(gl, new Float32Array(16), new Float32Array(16), null, { near: 1, far: 2, exist: false, color: new Float32Array(3) }, { direction: [-0.5, -0.707, -0.5], env: [1, 1, 1] }); }, world = () => gfx.diagnostics().bake?.world === true, enter = async () => { Ground.init(gl, {}); Models.init(gl, { vertices: verts(), infos: [] }); for (let i = 0; gfx.baking() && i < 400; i++) await rest(); frame(); frame(); };
    await enter(); assert.equal(world(), true, name); assert.deepEqual(light, [1], '用不到的原廠光照圖還了'); assert.ok(uni.get('uG211StoneK')[0] > 0); assert.equal(relief.on, true);
    amt.stone = 0; balance.level = 2; frame(); frame(); assert.equal(uni.get('uG211StoneK')[0], 0, '第 2 級：凹凸收掉'); assert.ok(uni.get('uG211StoneK')[3] < 0, '收掉就不讀'); assert.equal(world(), true); balance.level = 3; frame(); assert.equal(world(), true); assert.equal(asked.length, 0);
    balance.pinned = true; balance.level = 4; frame(); await rest(); assert.equal(world(), true, '一鍵實測鎖住：不退'); balance.pinned = false; frame(); await rest(); assert.equal(relief.on, false);
    if (file) { frame(); assert.equal(world(), true, '舊的光還沒到：先不換'); let_go(); await rest(); await rest(); frame(); assert.equal(asked.length, 1); } frame(); assert.equal(world(), false, `${name}：退回舊畫面`); assert.equal(gfx.diagnostics().bake !== null, Boolean(file) && !fails); balance.level = 0; frame(); await rest(); assert.equal(world(), false, '同一張圖不來回換'); assert.equal(refetched.filter(u => u.endsWith('.rsw')).length, 1, '退回舊畫面：原廠光照圖重抓');
    amt.stone = 1; Ground.free(gl); await enter(); assert.equal(world(), true, '下次進圖再試'); assert.equal(relief.on, true); view.currentMap = 'prt_fild08.gat'; Ground.free(gl); await enter(); assert.equal(world(), false); assert.equal(relief.on, false);
  }
});
