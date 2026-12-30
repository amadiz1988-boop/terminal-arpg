// G8L-211 城鎮質感（odin-gfx-look.mjs；使用者 12/25 看過，預設開，只在 LOOK_PACK.maps 那幾張城鎮）。
// 1) 開關：預設開、?look=old 退回、網址可單獨開、記在裝置上；別的地圖用原本那份著色器。退回舊畫面的順序在 test-g211-odin-gfx-world.mjs。2) 關著：畫面增強的每個 GL 呼叫和完全沒說這件事時相同，光、著色器文字、霧原樣。
// 3) 著色器錨點都在（拿打包替換後的真原文）：錨點不見會悄悄照舊畫，所以要驗真的換了。4) 陰天不加重明暗；時段權重連續、加起來是 1。5) 凹凸小圖：圖集換了才算、高清貼圖包一格放大一倍時照樣算對格。
// 不驗畫面與毫秒：對照圖與成本在 g211-town-look/REPORT.md。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { groundVsFill, modelGlslFill } from './gen-odin-rbl-bundle.mjs';
import { gfxCallLog } from './lib/odin-gfx-test-rig.mjs';
import { LAY_FS } from '../ops/ro-stack/dashboard/odin-actor-shadow.mjs';
import { createActorLook } from '../ops/ro-stack/dashboard/odin-gfx-actor.mjs';
import { covers, injectGround, injectModels, injectModelsVs, LOOK_PACK, SPILL_FS, texOn, worldOn } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { createStone, farAir, heroDepth, hourOf, LOOK, lookGround, lookLight, lookModels, lookOf, lookRead, NONE, PARTS, softSpill } from '../ops/ro-stack/dashboard/odin-gfx-look.mjs';
import { worldGround, worldModels, worldRead } from '../ops/ro-stack/dashboard/odin-gfx-world-glsl.mjs';
import { installGfx, trackGlState } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { STACK } from '../ops/ro-stack/dashboard/odin-map-stacks.mjs';
import { createAura } from '../ops/ro-stack/dashboard/odin-strike-aura.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), bundled = async (file, fill) => (await import(`data:text/javascript;base64,${Buffer.from(fill(readFileSync(join(DASH, 'vendor/rbl/Renderer', file), 'utf8'))).toString('base64')}`)).default;
const box = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const TOWN = lookOf('?look=town', box());

void test('開關：預設開，只有那幾張城鎮；?look=old 整套退回、記在裝置上，new 再打開；可以單獨開；不牽動光影包與貼圖包', () => {
  assert.equal(LOOK_PACK.on, true); assert.deepEqual(PARTS.map(k => lookOf('', box())[k]), PARTS.map(() => true)); assert.deepEqual(PARTS.map(k => TOWN[k]), PARTS.map(() => true)); assert.deepEqual(PARTS.map(k => Boolean(NONE[k])), PARTS.map(() => false));
  const one = lookOf('?look=stone', box()); assert.deepEqual(PARTS.filter(k => one[k]), ['stone']); assert.equal(one.on, true); assert.equal(lookOf('?look=%20亂打', box()).on, false);
  const s = box(); assert.equal(lookOf('?look=old', s).on, false); assert.equal(lookOf('', s).on, false, '記住了'); for (const where of [worldOn, texOn]) assert.equal(where('?look=old', s), true, '只退城鎮質感，光影包與貼圖包照開'); assert.equal(lookOf('?look=new', s).on, true); assert.equal(lookOf('', s).on, true);
  for (const map of ['prontera', 'izlude', 'geffen', 'payon', 'pay_arche']) assert.equal(covers(LOOK_PACK.maps, map), true, map); for (const map of ['g8l_hub', 'prt_fild08', 'prt_fild05', 'pay_dun00', 'prontera2', '', undefined]) assert.equal(covers(LOOK_PACK.maps, map), false, `${map}`);
  assert.equal(covers(true, 'prt_fild08'), true); assert.equal(covers(false, 'prontera'), false);
});

// 一頁裡換來換去：Ground.js 的 init 照打包後的寫法（gen-odin-rbl-bundle.mjs：沒有、或不是這張圖要的那一份，才重編）
void test('只在城鎮：別的地圖用的是原本那份著色器（一個字不差）、角色受光關；進城換新的那份；來回只編一次；設定改舊就整頁都是原本的', () => {
  const walk = options => {
    const built = [], view = { currentMap: '' }, relief = { on: true, maps: LOOK_PACK.maps, bind() {}, onMap() {}, step() {}, k: [0, 0, 0] }, seen = []; let WebGL = null, Ground = null, prog = null;
    gfxCallLog(o => { WebGL = o.WebGL; const make = WebGL.createShaderProgram; WebGL.createShaderProgram = (g, vs, fs) => { built.push(fs); return Object.assign(make(g, vs, fs), { fs }); }; Ground = o.Ground; Ground.init = () => { if (!prog || prog.g8lStale?.()) prog = WebGL.createShaderProgram(null, o.sources.groundVs, o.sources.groundFs); }; const gfx = installGfx({ ...o, MapRenderer: view, relief, ...options }); o.gfx = gfx; return gfx; });
    for (const map of ['prt_fild08.gat', 'prontera.gat', 'g8l_hub.gat', 'geffen.rsw', 'prt_fild08.gat']) { view.currentMap = map; const n = built.length; Ground.init(null, {}); seen.push({ fs: prog.fs, made: built.length - n, relief: relief.on, prog }); Ground.free?.(null); }
    return seen;
  }, on = walk({ packs: LOOK_PACK.maps, look: TOWN }), off = walk({ packs: false, look: NONE });
  assert.deepEqual(on.map(x => x.fs.includes('uG211Stone')), [false, true, false, true, false]); assert.deepEqual(on.map(x => x.relief), [false, true, false, true, false]); assert.equal(on[0].fs, off[0].fs); assert.ok(off.every(x => x.fs === off[0].fs));
  assert.deepEqual(on.map(x => x.made), [0, 1, 0, 0, 0], '每一份只編一次（原本那份 gfxCallLog 開頭編過）'); assert.equal(on[1].prog, on[3].prog); assert.equal(on[0].prog, on[4].prog);
});

void test('關著：每一個 GL 呼叫都和沒說這件事時相同；光、地面著色器原樣', () => {
  gfxCallLog(o => installGfx(o)); // 暖一次（同 test-g211-odin-gfx-world.mjs）
  const plain = gfxCallLog(o => installGfx(o)).log, off = gfxCallLog(o => installGfx({ ...o, look: NONE })).log; assert.deepEqual(off, plain);
  for (const word of ['uG211Stone', 'uG211Far']) assert.ok(!JSON.stringify(plain).includes(word), word);
  const now = { sun: [1, .8, .6], sky: [.4, .5, .6], msun: [1, 1, 1], msky: [.5, .5, .5], lamp: [1, .7, .4] }; assert.deepEqual(lookLight(now, NONE, { elev: 40, night: 0 }), now); assert.equal(lookGround('x', NONE), 'x');
});

void test('著色器的錨點都在：地面、房屋（每一疊都帶縮小的程度）、人物影子、泛光真的換了', async () => {
  const [gVs, gFs, mVs, mFs] = await Promise.all([['Map/Ground.vs.raw.js', groundVsFill], ['Map/Ground.fs.raw.js'], ['Effects/Shaders/GLSL/Models.vs.raw.js', s => modelGlslFill('Renderer/Effects/Shaders/GLSL/Models.vs.raw.js', s)], ['Effects/Shaders/GLSL/Models.fs.raw.js', s => modelGlslFill('Renderer/Effects/Shaders/GLSL/Models.fs.raw.js', s)]].map(([f, fill = s => s]) => bundled(f, fill)));
  const g = worldGround(injectGround(gVs, gFs)).fs, ground = lookGround(g, TOWN); assert.match(ground, /uniform sampler2D uG211Stone;/); assert.match(ground, /vec2 st = g211Stone\(vG211Pos\)/); assert.equal(lookGround(g, NONE), g);
  const { vs: mv, fs: m } = worldModels({ vs: injectModelsVs(mVs), fs: injectModels(mFs) }), models = lookModels(m); assert.match(models, /uniform vec2 uG211Far;/); assert.match(mv, /uG211Even\.y \* max\(m - vec2\(0\.92, 1\.02\), 0\.0\)/); assert.doesNotMatch(m, /uG211Even/, '亮部收斂只在頂點：片段一個指令都不多'); assert.equal(models.match(/texture\(uG8lStack\[\d\], p, far\)/g).length, STACK.most); assert.doesNotMatch(models, /uG8lStack\[\d\], p\)/);
  assert.match(lookRead(worldRead(LAY_FS)), /uG211SunD\.w - uG211SunD\.y\) \/ \(1\.0 \+ uG211SunD\.w\), uG211Flat\), k, 1\.0\)/); assert.match(lookRead(worldRead(LAY_FS)), /0\.75 \* all\), uG211Flat\)/); assert.match(lookRead(worldRead(LAY_FS)), /uniform float uG211Flat;/);
  assert.match(softSpill(SPILL_FS), /top \* top/); assert.equal(lookGround('沒有錨點', TOWN), null); assert.equal(lookModels('沒有錨點'), null); assert.equal(softSpill('沒有錨點'), '沒有錨點'); // 錨點不見：呼叫的地方用回原本那支
});

void test('時段：三份權重加起來是 1、連續；晴天才換明暗；黃昏的直射偏暖、天光偏冷不發黑；主角離鏡頭多遠', () => {
  let was = hourOf(90, 0); for (let e = 90; e >= -20; e -= 0.5) { const n = e > 0 ? 0 : Math.min(1, -e / 12), h = hourOf(e, n); assert.ok(Math.abs(h.day + h.dusk + h.night - 1) < 1e-9); assert.ok(Math.min(h.day, h.dusk, h.night) >= -1e-9); assert.ok(Math.abs(h.dusk - was.dusk) < 0.15, `${e} 度跳了一下`); was = h; }
  const now = { sun: [1, 1, 1], sky: [1, 1, 1], msun: [1, 1, 1], msky: [1, 1, 1], lamp: [1, 1, 1] }, dusk = lookLight(now, TOWN, { elev: 3, night: 0 }), rain = lookLight(now, TOWN, { elev: 40, night: 0, clear: 0 });
  assert.ok(dusk.sun[0] > dusk.sun[2] * 2); assert.ok(Math.min(...dusk.sky) > 0.6); assert.deepEqual([rain.sun, rain.sky, rain.msun], [now.sun, now.sky, now.msun]);
  const day = farAir(hourOf(60, 0), 0).rgb; assert.ok(day[2] > day[0] * 1.5, '晴天遠處是藍的，不是灰霧');
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -30, 1]; assert.equal(heroDepth(m, [0, 10, 0]), 20); assert.equal(heroDepth(m, null), 0);
});

void test('地面凹凸小圖：同一張圖集只算一次、換了才重算並丟掉舊的；一格放大一倍時小圖一樣大；做完把狀態還回去', () => {
  const calls = [], made = [], gl = new Proxy({}, { get: (_, k) => (/^[A-Z0-9_]+$/.test(k) ? k : (...a) => { calls.push([k, ...a]); if (k === 'createTexture') { made.push({ n: made.length }); return made.at(-1); } return k.startsWith('create') ? {} : k === 'isEnabled'; }) });
  const state = { fb: null, viewport: [0, 0, 8, 8], program: 'p', buffer: 'b' }, stone = createStone({ gl, WebGL: { createShaderProgram: () => ({ uniform: new Proxy({}, { get: (_, k) => k }), attribute: { aPosition: 0 } }) }, glState: state, vs: '' }), size = () => calls.filter(c => c[0] === 'texStorage2D').at(-1).slice(4);
  assert.equal(stone.ready(null), null); const a = { tex: 'A', w: 1032, h: 516, cell: 258 }, t = stone.ready(a); assert.deepEqual(size(), [516, 258]); const n = calls.length; assert.equal(stone.ready(a), t); assert.deepEqual(calls.slice(n), [['activeTexture', `TEXTURE0${LOOK.stone.unit}`], ['bindTexture', 'TEXTURE_2D', t], ['activeTexture', 'TEXTURE0']], '沒換圖集：只綁回自己那張');
  assert.deepEqual(calls.filter(c => c[0] === 'viewport').at(-1), ['viewport', 0, 0, 8, 8]); assert.deepEqual(calls.filter(c => c[0] === 'useProgram').at(-1), ['useProgram', 'p']); assert.ok(calls.some(c => c[0] === 'enable' && c[1] === 'DEPTH_TEST'));
  stone.ready({ tex: 'B', w: 2064, h: 1032, cell: 516 }); assert.deepEqual(size(), [516, 258]); assert.ok(calls.some(c => c[0] === 'deleteTexture' && c[1] === t)); assert.equal(calls.find(c => c[0] === 'uniform1f' && c[1] === 'uCell' && c[2] === 516)?.length, 3);
});

// 使用者 12/30 斐揚：地面一塊一塊各亮各的。主角身上的星雲和地面凹凸都用第 18 格、都只綁一次，星雲一出現地面就讀到它的亂數（只有紅色），每塊地磚照自己貼圖的轉向得到不同的亮暗，錯到換圖
void test('地面凹凸和主角身上的星雲用同一個貼圖格：輪流畫的時候，各自讀到的都是自己那張；沒有星雲時不重綁', async () => {
  const bound = new Map(), reads = []; let unit = 0, sent = 0, n = 0; const caps = { getParameter: () => null, getUniformLocation: (_, k) => k, isEnabled: () => false, createTexture: () => ({ n: n++ }), activeTexture: u => { sent++; unit = u; }, bindTexture: (t, x) => { sent++; if (t === 'TEXTURE_2D') bound.set(unit, x); }, drawArrays: () => { reads.push(bound.get(18)); } };
  const gl = { canvas: {} }; for (const k of ['bindFramebuffer', 'useProgram', 'bindBuffer', 'viewport', 'blendFunc', 'blendFuncSeparate', 'depthMask', 'bindVertexArray', 'deleteTexture', ...Object.keys(caps)]) gl[k] = caps[k] ?? (() => {});
  const all = new Proxy(gl, { get: (o, k) => o[k] ?? (typeof k !== 'string' ? undefined : k === 'TEXTURE0' ? 0 : /^[A-Z0-9_]+$/.test(k) ? k : k === 'drawingBufferHeight' ? 2532 : () => ({})) }), glState = trackGlState(all), stone = createStone({ gl: all, WebGL: { createShaderProgram: () => ({ uniform: {}, attribute: { aPosition: 0 } }) }, glState, vs: '' });
  let t = 0; const lens = [new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -30, 1]), new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0])];
  const aura = createAura({ gl: all, now: () => (t += 50), level: () => 1, art: () => ({ name: 'a', aura: 'a' }), program: () => ({ p: 'P' }), bitmap: async () => ({ close() {} }), texture: () => ({}), turn: async () => {} }), atlas = { tex: {}, w: 516, h: 516, cell: 258 };
  const mine = stone.ready(atlas); sent = 0; for (let i = 0; i < 9; i++) stone.ready(atlas); assert.ok(sent <= 9 * 2, '沒有星雲：只切換貼圖格，不重綁'); assert.equal(bound.get(18), mine);
  aura.step(); await new Promise(r => { setImmediate(r); }); for (let i = 0; i < 40; i++) aura.step(); assert.ok(aura.state().seen);
  let grain = null; for (let i = 0; i < 3; i++) { stone.ready(atlas); assert.equal(bound.get(18), mine, `第 ${i} 格：地面讀到自己的凹凸`); reads.length = 0; aura.under(...lens, [0, 0, 0]); assert.ok(reads.length > 0 && reads[0] !== mine && reads[0]); grain ??= reads[0]; assert.equal(reads[0], grain, `第 ${i} 格：星雲讀到自己的亂數`); }
  aura.free(); stone.ready(atlas); assert.equal(bound.get(18), mine, '神力歸零、星雲的圖丟掉了：地面照樣讀到自己的');
});

void test('技能照地：放了才有、放完淡掉；白色的雷光不比火光亮', () => {
  let t = 1000; const a = createActorLook({ now: () => t }), lum = c => c[4] * 0.3 + c[5] * 0.59 + c[6] * 0.11, cast = file => { a.onMap(); a.effect({ effect: { file }, Inst: { position: [5, 5, 0], startTick: 0, endTick: 0 } }); }; assert.deepEqual(a.glows(11, 0.4, [1, 1, 1]), []);
  const peak = {}; for (const file of ['firewall', 'lightning', 'thunderstorm', 'frostdiver', 'magnificat', 'stormgust']) { cast(file); let most = 0; for (let i = 0; i < 600; i++, t += 10) for (const g of a.glows(11, 0.4, [1, 1, 1])) most = Math.max(most, lum(g)); peak[file] = most; assert.deepEqual(a.glows(11, 0.4, [1, 1, 1]), [], `${file} 放完要淡掉`); }
  const lit = Object.values(peak).filter(Boolean); assert.ok(lit.length > 0, JSON.stringify(peak)); assert.ok(Math.max(...lit) <= 0.4 * 0.6 + 1e-9, JSON.stringify(peak));
});
// 12/25 中控看裴揚：帳篷死白、樹影裡的草太黑。收斂只對別的城，普隆德拉（使用者看過的樣子）一個數字都不變
void test('亮暗收斂：普隆德拉、夜裡、雨天不動；別的城影子變亮、曬到的平地一樣亮；收光在頂點做（上面錨點那一項）', () => {
  const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], close = (a, b, k) => assert.ok(Math.abs(a / b - 1) < k, `${a} ${b}`), now = { sun: [1, .8, .5], sky: [.3, .33, .4], msun: [1, .8, .5], msky: [1.2, 1.3, 1.4], lamp: [0, 0, 0], fill: 0, even: [0, 0] }, at = o => lookLight(now, TOWN, { elev: 40, night: 0, flat: 0.8, ...o });
  assert.equal(LOOK.even.maps.prontera, undefined); assert.ok(Object.keys(LOOK.even.maps).every(m => LOOK_PACK.maps.includes(m))); assert.equal(Object.keys(LOOK.even.maps).length, LOOK_PACK.maps.length - 1, '新加的城要在名單裡，不然會有同樣的毛病');
  const seen = at({}), payon = at({ even: 1 }); assert.deepEqual([seen.fill, seen.even], [0, [0, 0]]); for (const o of [{ night: 1 }, { clear: 0 }]) assert.deepEqual(at({ ...o, even: 1 }), at(o));
  close(lum(payon.sun) * 0.8 + lum(payon.sky), lum(seen.sun) * 0.8 + lum(seen.sky), 0.01); assert.ok(lum(payon.sky) > lum(seen.sky) * 1.5); payon.sun.forEach((c, i) => close(c / payon.sun[0], seen.sun[i] / seen.sun[0], 1e-9)); // 直射的顏色不變，只變弱
});
