import assert from 'node:assert/strict';
import { DECK } from '../ops/ro-stack/dashboard/odin-ship-now.mjs';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import * as skyModule from '../ops/ro-stack/dashboard/odin-sky.mjs';
import { installGfx } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import * as chunksModule from '../ops/ro-stack/dashboard/odin-map-chunks.mjs';
import { rig as gfxRig } from './lib/odin-gfx-test-rig.mjs';
import { camera } from './lib/map-chunks-town.mjs';
import glMatrix from '../ops/ro-stack/dashboard/vendor/rbl/Utils/gl-matrix.js';
import groundFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import groundVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import modelsFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import modelsVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';

const rig = () => {
  const textures = new Set();
  let slices = 0;
  const gl = new Proxy({
    getParameter: () => 8192, getShaderParameter: () => true, getProgramParameter: () => true, isContextLost: () => false,
    createTexture: () => { const t = {}; textures.add(t); return t; }, deleteTexture: t => assert.ok(textures.delete(t)),
    texSubImage2D: () => { slices++; },
  }, { get: (o, key) => o[key] ?? (/^[A-Z_0-9]+$/.test(key) ? 1 : () => ({})) });
  const projection = new Float32Array(16).fill(1);
  return { textures, slices: () => slices, draw: (sky, tick) => sky.draw(gl, projection, projection, tick) };
};

async function exercise(t, { createSky, PHOTO, setSkyLook }, log = () => {}) {
  const r = rig(), bitmaps = new Set(), urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    return { ok: true, blob: async () => new Blob([new Uint8Array(128)]) };
  });
  const bitmap = { value: () => {} };
  const makeBitmap = () => {
    const image = { width: 4096, height: 1024, close: () => assert.ok(bitmaps.delete(image)) };
    bitmaps.add(image);
    return image;
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  let finishDecode;
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: () => bitmap.value() });
  t.after(() => { if (prior) Object.defineProperty(globalThis, 'createImageBitmap', prior); else delete globalThis.createImageBitmap; setSkyLook(null); });
  bitmap.value = makeBitmap;
  const sky = createSky();
  setSkyLook(null);
  r.draw(sky, 0); await setImmediate();
  for (let i = 0; i < PHOTO.strips; i++) r.draw(sky, 1);
  r.draw(sky, 6001);
  assert.equal(sky.diagnostics().shown, 'clear');
  const [shown] = r.textures;
  setSkyLook({ cover: 1, sun: [0, 0, 1], zenith: [0, 0, 0], horizon: [0, 0, 0], glow: [] });
  bitmap.value = () => new Promise(resolve => { finishDecode = resolve; });
  r.draw(sky, 7000); await setImmediate();
  sky.cancelUpload?.();
  assert.equal(sky.diagnostics().loading, null, '離場重置 loading');
  r.draw(sky, 7001); // 新世代不等同步解碼，也不能另外開一份下載。
  finishDecode(makeBitmap()); await setImmediate();
  assert.equal(bitmaps.size, 0, '晚到的舊 bitmap 必須關閉');
  assert.deepEqual([...r.textures], [shown]);
  bitmap.value = makeBitmap;
  for (let i = 0; i < 10; i++) {
    r.draw(sky, 8000 + i); await setImmediate();
    const before = r.slices(); r.draw(sky, 8000 + i);
    assert.equal(r.slices(), before + 1);
    assert.equal(bitmaps.size, 1);
    assert.equal(r.textures.size, 2);
    sky.cancelUpload?.();
    log(`第 ${i + 1} 輪：下載 ${urls.length}，存活貼圖 ${r.textures.size}，存活解碼圖 ${bitmaps.size}`);
    assert.deepEqual([...r.textures], [shown], '離場只刪半成品');
    assert.equal(bitmaps.size, 0, '已開始上傳的 bitmap 必須關閉');
  }
  assert.equal(urls.length, 2, '十次重開不重抓同一張圖');
  assert.equal(new Set(urls).size, 2);
  // phone-std A3：一分鐘沒入鏡才還（連上傳到一半的也收），之後再入鏡照第一次重載
  r.draw(sky, 9000); await setImmediate(); r.draw(sky, 9001); assert.equal(r.textures.size, 2, '一張在用、一張上傳到一半');
  sky.rest(9001 + PHOTO.rest - 1); assert.equal(r.textures.size, 2, '不到一分鐘不動'); sky.rest(9001 + PHOTO.rest);
  assert.deepEqual([r.textures.size, bitmaps.size, sky.diagnostics().alive, sky.diagnostics().shown], [0, 0, 0, null], '一分鐘沒入鏡：全部還給顯示卡');
  sky.rest(9001 + PHOTO.rest * 2); r.draw(sky, 200000); await setImmediate(); for (let i = 0; i < PHOTO.strips; i++) r.draw(sky, 200001); r.draw(sky, 206002);
  assert.deepEqual([r.textures.size, sky.diagnostics().shown], [1, 'overcast'], '再入鏡照樣有照片');
}

test('天空關開十次：清理半成品、保留原顯示，不多抓同一張圖', t => exercise(t, skyModule, line => t.diagnostic(line))); // 不直接印：十行字混進測試執行器的資料流，偶爾會讓整支讀不出來（基線 8 次紅 1 次）

for (const [id, before, after, failure] of [
  ['晚到圖未關', 'if (!loading || gl !== glRef', 'if (gl !== glRef', /晚到的舊 bitmap 必須關閉/],
  ['半成品未刪', 'glRef.deleteTexture(pending.tex);', '', /離場只刪半成品/],
  ['半成品圖未關', 'pending.image.close?.();', '', /已開始上傳的 bitmap 必須關閉/],
  ['一直不還', 'tick - drawnAt < PHOTO.rest', 'true', /一分鐘沒入鏡/],
  ['馬上就還', '|| tick - drawnAt < PHOTO.rest', '', /不到一分鐘不動/],
  ['半張的沒收', 'this.cancelUpload();', '', /一分鐘沒入鏡/],
  ['取消即丟壓縮檔', '    cancelUpload() {', '    cancelUpload() { compressed = null;', /十次重開不重抓同一張圖/],
]) {
  test(`天空變異：${id}會轉紅`, async t => {
    const code = readFileSync(new URL('../ops/ro-stack/dashboard/odin-sky.mjs', import.meta.url), 'utf8');
    assert.equal(code.split(before).length, 2, '變異錨點');
    const mutated = await import(`data:text/javascript;base64,${Buffer.from(code.replace(before, after)).toString('base64')}`);
    await assert.rejects(exercise(t, mutated), failure);
  });
}

// FPS-1（使用者 12/23：第一次抬頭會卡）：logo 期間只送出去編、不等；第一格在畫面外先畫一筆；真的抬頭時一支都不編、不多問一次結果。換了新環境程式由殼重放，不重編。
function firstLook({ createSky }) {
  const n = { link: 0, asked: 0, texture: 0 }, drawn = [], mixed = []; let view = [0, 0, 1290, 2796], blend = true;
  const gl = new Proxy({ getParameter: k => (k === 'VIEWPORT' ? view : 8192), getProgramParameter: () => { n.asked++; return true; }, linkProgram: () => { n.link++; }, createTexture: () => { n.texture++; return {}; }, viewport: (...v) => { view = v; }, enable: () => { blend = true; }, disable: () => { blend = false; }, drawArrays: () => { drawn.push(view); mixed.push(blend); }, drawElements: () => { drawn.push(view); mixed.push(blend); } }, // 這裡只有混色一種開關
    { get: (o, key) => o[key] ?? (/^[A-Z_0-9]+$/.test(key) ? key : () => ({})) });
  const sky = createSky({ load: () => new Promise(() => {}) }), m = new Float32Array(16).fill(1), full = [0, 0, 1290, 2796];
  sky.start(gl); sky.start(gl); assert.deepEqual([n.link, n.asked, drawn.length], [5, 0, 0], 'logo 期間：五支（整片、整片精簡、往下看、水底、水外）送出去編一次，不等結果');
  for (let i = 0; i < 5; i++) sky.warm(gl);
  assert.equal(drawn.length, 5, '暖機只畫一次（五支各一筆）'); for (const [x, y, w, h] of drawn) assert.ok(x + w <= 0 && y + h <= 0, `畫在畫面外：${drawn[0]}`); assert.deepEqual([view, n.texture], [full, 0], '視埠還回去、不載照片');
  const asked = n.asked; assert.ok(blend, '暖機後混色還回去'); sky.draw(gl, m, m, 1); assert.deepEqual(mixed, Array(6).fill(false), '暖機和真的畫同一套狀態：都不混色'); assert.deepEqual([drawn.length, drawn[5], n.link, n.asked], [6, full, 5, asked], '真的抬頭：整片天空照畫，不編、不問');
  sky.contextRestored(); sky.warm(gl); assert.deepEqual([n.link, drawn.length], [5, 11], '換了新環境：再暖一次，不重編');
  sky.contextRestored(); sky.draw(gl, m, m, 2); sky.warm(gl); assert.equal(drawn.length, 12, '真的畫過（洞穴走出來）就不再暖');
}
test('天空的著色器：logo 期間編、第一格暖機，第一次抬頭不編', () => firstLook(skyModule));
for (const [id, from, to, why] of [
  ['開機時就等結果', 'if (!program) compile(gl); }, // 舞台', 'if (!uniforms) build(gl); }, // 舞台', /不等結果/], ['每格都暖', '      primed = true;\n', '', /只畫一次/], ['畫過了還再暖一次', ' primed = true; // 真的畫了', ' // 真的畫了', /洞穴走出來/],
  ['暖機時照樣混色', 'gl.disable(gl.BLEND); gl.bindVertexArray(vao); for', 'gl.bindVertexArray(vao); for', /同一套狀態/], ['暖機完混色沒還', 'gl.bindVertexArray(null); gl.enable(gl.BLEND); gl.viewport', 'gl.bindVertexArray(null); gl.viewport', /混色還回去/],
  ['暖機畫到畫面上', 'gl.viewport(-2, -2, 1, 1)', 'gl.viewport(0, 0, 1, 1)', /畫在畫面外/], ['視埠沒還', ' gl.viewport(...view);', '', /視埠還回去/], ['換環境重編', 'contextRestored() { uniforms =', 'contextRestored() { program = uniforms =', /不重編/],
]) test(`天空暖機變異：${id}會轉紅`, async () => {
  const code = readFileSync(new URL('../ops/ro-stack/dashboard/odin-sky.mjs', import.meta.url), 'utf8'); assert.equal(code.split(from).length, 2, '變異錨點');
  const mutated = await import(`data:text/javascript;base64,${Buffer.from(code.replace(from, () => to)).toString('base64')}`); assert.throws(() => firstLook(mutated), why);
});

// FPS-9（12/23 手機實測：地面與天空不混色約省一成）：天空每一條輸出的透明度都是 1，沉浸時的地面也是（odin-gfx-glsl.mjs AIR_EDGE）→ 畫的時候關混色、畫完還給 Legacy；一般俯視的地圖邊是半透明的，照舊混
function unblended(sky, install) {
  const seen = { ground: [], sky: [] }, r = gfxRig({ install: o => { o.Ground.render = () => seen.ground.push(r.on.has('BLEND')); return install(o); } }), m = new Float32Array(16).fill(1);
  r.gl.enable('BLEND'); r.frame(); seen.ground.length = 0; /* 先來一格俯視：混色那一套就不用再暖（groundPass） */ for (const air of [true, false]) { skyModule.setAir(air); r.frame(); assert.ok(r.on.has('BLEND'), '地面畫完混色還回去'); } skyModule.setAir(false);
  assert.deepEqual(seen.ground, [false, true], '沉浸時地面不混、俯視照舊');
  const gl = new Proxy({ getProgramParameter: () => true, getParameter: () => 8192, enable: k => { r.on.add(k); }, disable: k => { r.on.delete(k); }, drawArrays: () => seen.sky.push(r.on.has('BLEND')), drawElements: () => seen.sky.push(r.on.has('BLEND')) }, { get: (o, key) => o[key] ?? (/^[A-Z_0-9]+$/.test(key) ? key : () => ({})) }), dome = sky.createSky({ load: () => new Promise(() => {}) });
  dome.start(gl); for (let i = 1; i < 3; i++) { dome.draw(gl, m, m, i); assert.ok(r.on.has('BLEND'), '天空畫完混色還回去'); } assert.deepEqual(seen.sky, [false, false], '天空不混');
}
// 第二步：完全沒洞的房子在地面之前畫（gen-odin-rbl-bundle 接在 Models.js 的 g8lSolids）；地面改成「更近才畫」：剛好同一個深度時還是房子贏，同原本地面先、房子後
// 三刀的開關（odin-map-chunks.mjs MAP）：只開這幾刀跑一次，跑完還原
const knives = (MAP, on, run) => { const was = { ...MAP }; Object.assign(MAP, { first: false, plain: false, top: false }); for (const k of on) MAP[k] = true; try { return run(); } finally { Object.assign(MAP, was); } };
function solidsFirst(install, MAP = chunksModule.MAP) {
  const log = []; let func = 'LEQUAL', drew = true; const r = gfxRig({ install: o => { o.Ground.render = () => log.push(['地面', r.on.has('BLEND'), func]); return install({ ...o, Models: { g8lSolids: (...a) => { log.push(['房子', a.length, func]); return drew; } } }); } });
  r.gl.depthFunc = f => { func = f; }; r.gl.enable('BLEND'); const go = air => { log.length = 0; skyModule.setAir(air); r.frame(); skyModule.setAir(false); assert.deepEqual([func, r.on.has('BLEND')], ['LEQUAL', true], '深度比較與混色還回去'); return structuredClone(log); };
  r.frame(); // 先來一格俯視：另一套就不用再暖（groundPass）
  knives(MAP, ['first'], () => {
    assert.deepEqual(go(true), [['房子', 6, 'LEQUAL'], ['地面', false, 'LESS']], '沉浸：房子先、地面後，地面更近才畫'); assert.deepEqual(go(false), [['地面', true, 'LEQUAL']], '一般俯視照原本');
    drew = false; assert.deepEqual(go(true).at(-1), ['地面', false, 'LEQUAL'], '房子還沒得先畫（貼圖在載）：地面照原本'); drew = true;
  });
  knives(MAP, ['plain', 'top'], () => assert.deepEqual([go(true), go(false)], [[['地面', false, 'LEQUAL']], [['地面', true, 'LEQUAL']]], '開關：房子先畫那一刀關著，沉浸只剩地面不混色'));
}
test('FPS-9 第二步：沒洞的房子先畫，地面與天空只補露出來的地方', () => solidsFirst(installGfx));
// 進圖後還沒抬頭的那幾格：用沉浸那套（不混色、不會丟點的程式）在畫面外畫一次，手機的繪圖管線才不會留到第一次抬頭才編
function warmPass(m, fresh = true) { // m：切塊檔；fresh：剛載入的模組（還沒畫過地面）
  const log = [], full = [0, 0, 1290, 2796]; let view = full, blend = true, cold = true, use = false; const gl = { VIEWPORT: 'V', BLEND: 'B', LESS: 'LESS', LEQUAL: 'LEQUAL', getParameter: () => view, viewport: (...v) => { view = v; }, enable: () => { blend = true; }, disable: () => { blend = false; }, depthFunc: () => {} };
  const say = what => log.push([what, view === full || view.join() === full.join() ? '畫面' : view[0] + view[2] <= 0 && view[1] + view[3] <= 0 ? '外面' : '壞', blend, use]), draw = () => { say('地面'); return 7; };
  const world = { Ground: { g8lUse: (g, on) => { assert.equal(g, gl); use = on; } }, Models: { g8lCold: (...a) => { assert.equal(a.length, 6); return cold; }, g8lSolids: (...a) => { log.push(['房子', a.length === 7 && a[6] === true ? '暖機' : '先畫', view.join() === full.join() ? '畫面' : '外面']); cold = false; return true; } } }, args = [gl, 'mv', 'p', 'n', 'f', 'l'];
  const go = opaque => { log.length = 0; const r = m.groundPass(gl, opaque, draw, world, args); assert.equal(r, 7); assert.deepEqual([view.join(), blend, use], [full.join(), true, false], '視埠、混色、用哪一份都還回去'); return structuredClone(log); };
  knives(m.MAP, ['first', 'plain'], () => {
    if (fresh) { assert.deepEqual(go(true), [['房子', '先畫', '畫面'], ['地面', '畫面', false, false], ['地面', '外面', true, false]], '一進圖就不混色：照舊混色的那一套暖一次，第一次走到地圖邊不頓'); assert.deepEqual(go(true).length, 2, '暖過就不再暖'); cold = true; }
    assert.deepEqual(go(false), [['地面', '畫面', true, false], ['房子', '暖機', '外面'], ['地面', '外面', false, true]], '第一格：照畫，再到畫面外暖一次'); assert.deepEqual(go(false), [['地面', '畫面', true, false]], '暖過就不再暖'); cold = true; assert.deepEqual(go(true).map(x => x.slice(0, 2)), [['房子', '先畫'], ['地面', '畫面']], '沉浸：真的畫，不用暖');
  });
}
function warmLost(m) { const gl = { getParameter: () => null, viewport: () => assert.fail('環境被收走：不暖') }; assert.equal(m.groundPass(gl, false, () => 7, {}, []), 7, '環境被手機收走時（問不到視埠）照畫、不出錯'); }
function warmOff(m) { // 三刀都關（剛載入）：沉浸時地面不混色那一套還是先暖一次，用原本那支程式，房子不動
  const log = []; let blend = true; const gl = { getParameter: () => [0, 0, 9, 9], viewport: (x, y) => log.push(x < 0 ? '外面' : '畫面'), enable: () => { blend = true; }, disable: () => { blend = false; }, depthFunc() {} }, world = { Ground: { g8lUse: (g, on) => log.push(on ? '不丟點' : '原本那支') }, Models: { g8lCold: () => true, g8lSolids: () => { log.push('房子'); return true; } } }, go = opaque => { log.length = 0; m.groundPass(gl, opaque, () => { log.push(blend ? '混' : '不混'); }, world, []); return log.join(' '); };
  knives(m.MAP, [], () => assert.deepEqual([go(false), go(false), go(true)], ['混 外面 原本那支 不混 原本那支 畫面', '混', '不混'], '開關都關：只暖地面不混色那一套，房子不動'));
}
const freshChunks = () => import(`../ops/ro-stack/dashboard/odin-map-chunks.mjs?fresh=${Math.random()}`);
test('C8：沒用到的那一套狀態先在畫面外畫一次，第一次抬頭、走到地圖邊不頓', async () => { warmPass(chunksModule, false); warmPass(await freshChunks()); warmOff(await freshChunks()); warmLost(await freshChunks()); });
// 開關：?map=new 全開、?map=old 全關、?map=first,plain 只開這幾刀，記在裝置上；沒選過＝全開（使用者 12/25）
function mapSwitch(m) {
  const store = () => { const kept = new Map(); return { getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } }; }, s = store(), broken = { getItem() { throw new Error('不給存'); }, setItem() { throw new Error('不給存'); } }, on = (q, to) => Object.entries(m.mapChoice(q, to)).filter(x => x[1]).map(x => x[0]).join();
  assert.deepEqual([on('', store()), on('?map=maybe', store()), on('', broken)], Array(3).fill('first,plain,top'), '沒選過＝全開'); assert.deepEqual([on('?x=1&map=new', s), on('', s), on('?map=maybe', s)], Array(3).fill('first,plain,top'), '?map=new 全開、記住'); assert.deepEqual([on('?map=first,plain', s), on('', s), on('?map=top,x', broken)], ['first,plain', 'first,plain', 'top'], '只開這幾刀、記住；不給存就只照網址'); assert.deepEqual([on('?map=old', s), on('', s)], ['', ''], '?map=old 全關、記住');
  assert.deepEqual({ ...m.MAP }, { first: true, plain: true, top: true }, '沒選過＝全開');
}
test('C8：網址開關 ?map=，手機輪流比快慢用', () => mapSwitch(chunksModule));
function cloudOrder(keep) {
  const log = [], Sky = { init: (...a) => { log.push(a); return 7; } }, Models = { g8lSolids: (...a) => { log.push(a); return true; } }; keep(Sky, Models, { yuno: {} });
  assert.equal(Models.g8lSolids(1, 2), true); assert.equal(Sky.init('gl', 'yuno'), 7); assert.equal(Models.g8lSolids(3), false, '有雲的圖：房子不先畫'); assert.equal(Models.g8lSolids(1, 2, 3, 4, 5, 6, true), true, '有雲的圖也要暖得完，不然每格都再暖一次'); Sky.init('gl', 'prontera'); assert.equal(Models.g8lSolids(4), true, '換到沒雲的圖就恢復');
  assert.deepEqual(log, [[1, 2], ['gl', 'yuno'], [1, 2, 3, 4, 5, 6, true], ['gl', 'prontera'], [4]], '原廠的初始化照叫');
}
test('FPS-9 第二步：有原廠雲的圖（朱諾、昆侖…）照原本的順序畫', () => { cloudOrder(chunksModule.cloudsKeepOrder); for (const { scene } of Object.values(DECK)) assert.match(source('odin-gfx-stage.mjs'), new RegExp(`cloudsKeepOrder\\(Sky, Models, \\{ \\.\\.\\.WeatherTable\\.sky,[^}]*'${scene}\\.rsw': true`), '兩張甲板也照原本的順序：先畫的木地板會被船外的景蓋掉'); assert.ok(source('odin-gfx-stage.mjs').includes('cloudsKeepOrder(Sky, Models, { ...WeatherTable.sky,'), '舞台有接上'); assert.throws(() => cloudOrder((Sky, Models) => chunksModule.cloudsKeepOrder(Sky, Models, {})), /有雲的圖/); });
// C8：照不到畫面的燈（夜裡主角的火把、路燈）不送進著色器；挑哪幾盞、照亮角色的還是原本那份
function lampsSeen(install) {
  const ent = { objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10, 20, 0], direction: 4 }, r = gfxRig({ install, io: { EntityManager: { forEach(cb) { cb(ent); } }, hero: () => ent } }); let sent = [];
  r.gl.uniform1i = (l, v) => { if (l?.n === 'uG211Ln') sent.push(v); }; r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T20:00:00+08:00')); r.gfx.forceWeather('clear');
  const look = at => { const c = camera(glMatrix, { at, yaw: 0, pitch: 200, dist: 20, fov: 30, aspect: 0.5 }); r.advance(17); sent = []; r.Ground.render(r.gl, c.view, c.proj, null, null, { direction: [-0.5, -0.707, -0.5] }); return sent; };
  assert.deepEqual([look([10.5, -1, 20.5]), look([10.5, -1, 20.5])], [[1, 1], [1, 1]], '看著主角：地面、角色，火把要算'); assert.deepEqual(look([300, -1, 300]), [0, 1], '看別的地方：火把照不到，地面不算；角色照舊（腳在畫面外、身體在畫面裡的也要亮）'); assert.equal(r.gfx.diagnostics().lightList.length, 1, '挑燈本身沒變（照亮角色的還是那份）');
}
test('C8：照不到畫面的燈不送進著色器', () => lampsSeen(installGfx));
test('海底的照片：火把另外交給海；拍照那一下地面一盞火把都不收，拍完還原', () => {
  const ent = { objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10, 20, 0], direction: 4 }, sent = []; let lamps; const r = gfxRig({ install: installGfx, io: { water: { now: { step: o => { lamps = o.lamps; } }, shaders: (kind, vs, fs) => [vs, fs], compiled() {}, enter() {}, leave() {} }, EntityManager: { forEach(cb) { cb(ent); } }, hero: () => ent } });
  r.gl.uniform1i = (l, v) => { if (l?.n === 'uG211Ln') sent.push(v); }; r.Ground.init(r.gl, {}); r.gfx.forceWeather('clear'); const look = time => { r.gfx.forceTime(Date.parse(time)); const c = camera(glMatrix, { at: [10.5, -1, 20.5], yaw: 0, pitch: 200, dist: 20, fov: 30, aspect: 0.5 }); r.advance(1100); r.Ground.render(r.gl, c.view, c.proj, null, null, { direction: [-0.5, -0.707, -0.5] }); };
  look('2026-12-09T20:00:00+08:00'); assert.equal(lamps.list.length, 1, '主角的火把'); assert.ok(lamps.even.length === 3 && lamps.even.every(v => v > 0)); sent.length = 0; lamps.still(true); lamps.still(false); assert.deepEqual(sent, [0, 1]); look('2026-12-09T12:55:00+08:00'); assert.equal(lamps, null, '白天沒有火把');
});
// C8：不會丟點的那一份（odin-map-chunks.mjs plainTwin）：只有沉浸、不在洞穴俯瞰時地面才用；房子兩份都要給參數；哪一份收到的都和原本那支一樣
function plainToo(install, MAP = chunksModule.MAP) {
  const shot = (plain, clear = false) => { // plain：地面有沒有那一份；clear：俯視時鏡頭裡的地面是不是全都不透明。回傳：每支程式手上的值、每格問地面要不要用、畫地面時混色開著沒有
    let prog = null; const asked = [], mix = [], made = {}, r = gfxRig({ install: o => { o.gl.getUniformLocation = (p, n) => ({ p, n }); /* 要在安裝前：影子那支裝的時候就編好、記住位置 */ o.Ground.render = () => mix.push(r.on.has('BLEND')); o.Ground.g8lUse = (g, on) => { asked.push(on); return (plain && on && made.ground?.g8lPlain) || made.ground; }; o.Ground.g8lClear = (...a) => { assert.equal(a.length, 3); return clear; }; return install({ ...o, Models: { g8lPlain: () => (MAP.plain ? made.models?.g8lPlain : null), g8lSolids: () => false } }); } });
    for (const [k, vs, fs] of [['ground', groundVs, groundFs], ['models', modelsVs, modelsFs]]) { made[k] = r.WebGL.createShaderProgram(r.gl, vs, fs); made[k].g8lPlain = r.WebGL.createShaderProgram(r.gl, vs, fs, true); assert.ok(/discard;/.test(made[k].fs) && !/discard;/.test(made[k].g8lPlain.fs) && made[k].vs === made[k].g8lPlain.vs, `${k}：只差丟點那幾句`); }
    r.gl.useProgram = p => { prog = p; }; for (const k of ['1i', '1f', '2f', '3f', '4f', '1fv', '3fv', '4fv']) r.gl[`uniform${k}`] = (l, ...v) => { assert.equal(l.p, prog, '參數送給了別支程式'); (prog.got ??= {})[l.n] = v.map(x => (typeof x === 'object' ? [...x] : x)); };
    r.gfx.forceTime(Date.parse('2026-12-09T20:00:00+08:00')); r.gfx.forceWeather('rain'); const all = []; r.gl.enable('BLEND'); r.frame(); asked.length = mix.length = 0; // 先來一格俯視：另一套就不用再暖
    for (const [air, deep] of [[false, 0], [true, 0], [true, 0.5]]) { skyModule.setAir(air); skyModule.setDeep(deep); for (const p of Object.values(made)) for (const q of [p, p.g8lPlain]) q.got = undefined; r.frame(); r.frame(); all.push(structuredClone([made.ground.got, made.ground.g8lPlain.got, made.models.got, made.models.g8lPlain.got].map(x => x ?? null))); } skyModule.setAir(false); skyModule.setDeep(0); return { asked, all, mix };
  }, who = x => x.all.map(q => q.map(v => (v ? 1 : 0)).join(''));
  const F = false, T = true;
  knives(MAP, ['first', 'plain', 'top'], () => {
    const top = shot(true, true); assert.deepEqual([top.asked, top.mix, who(top)[0]], [[T, T, T, T, F, F], Array(6).fill(F), '0111'], '俯視：鏡頭裡的地面全都不透明，也不混色、也用不會丟點的那一份'); assert.deepEqual(top.all[0][3], { ...top.all[0][3], ...top.all[0][2] });
    const a = shot(true), b = shot(false); assert.deepEqual([a.asked, b.asked], [[F, F, T, T, F, F], [F, F, T, T, F, F]], '沉浸才用；洞穴俯瞰要丟掉全黑的地面，不能用');
    assert.deepEqual(who(a), ['1010', '0111', '1011'], '用哪一份就給哪一份'); assert.ok(Object.keys(a.all[1][1]).length >= 12 && Object.keys(a.all[1][3]).length >= 10);
    for (const [k, v] of Object.entries(a.all[1][1])) if (k in b.all[1][0]) assert.deepEqual(v, b.all[1][0][k], `地面 ${k}：和原本那支一樣`); assert.deepEqual(Object.keys(b.all[1][0]).filter(k => !(k in a.all[1][1])), [], '地面一個都沒漏'); assert.deepEqual(a.all[1][3], { ...a.all[1][3], ...a.all[1][2] }, '房子兩份一樣');
  });
  // 每一刀單獨開關：[開哪幾刀, 地面問要不要用不丟點的, 地面混不混色, 沉浸時哪幾支收到參數（地面、地面不丟點、房子、房子不丟點）]
  for (const [on, asked, mix, air] of [[[], [F, F, F, F, F, F], [T, T, F, F, F, F], '1010'], [['first'], [F, F, F, F, F, F], [T, T, F, F, F, F], '1010'], [['plain'], [F, F, T, T, F, F], [T, T, F, F, F, F], '0110'], [['top'], [F, F, F, F, F, F], [F, F, F, F, F, F], '1010'], [['first', 'plain'], [F, F, T, T, F, F], [T, T, F, F, F, F], '0111']])
    knives(MAP, on, () => { const x = shot(true, true); assert.deepEqual([x.asked, x.mix, who(x)[1]], [asked, mix, air], `開關：只開 ${on.join('、') || '沒有'}`); });
}
test('C8：不會丟點的那一份，參數和原本那支一樣、該用的時候才用', () => plainToo(installGfx));
const source = file => readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
test('FPS-9：天空、沉浸時的地面畫的時候不混色，畫完還回去', () => {
  unblended(skyModule, installGfx); const all = source('odin-sky.mjs').match(/ color = vec4\(/g).length; assert.ok(all >= 4); assert.equal(source('odin-sky.mjs').match(/ color = vec4\([^;]*, 1\.0\);/g).length, all, '天空每一條輸出的透明度都是 1（不是 1 就不能關混色）');
});
for (const [id, file, from, to, why] of [
  ['俯視也關', 'odin-gfx.mjs', 'groundPass(g, opaque, draw,', 'groundPass(g, true, draw,', /俯視照舊/], ['俯視不看地面透不透明', 'odin-gfx.mjs', ' || (MAP.top && Ground.g8lClear?.(g, modelView, projection) === true);', ';', /地面全都不透明/], ['沉浸也混', 'odin-map-chunks.mjs', 'gl.disable(gl.BLEND); const r = draw();', 'const r = draw();', /沉浸時地面不混/], ['地面沒還', 'odin-map-chunks.mjs', 'const r = draw(); gl.enable(gl.BLEND);', 'const r = draw();', /地面畫完/],
  ['天空照混', 'odin-sky.mjs', 'gl.depthMask(false); gl.disable(gl.BLEND);', 'gl.depthMask(false);', /天空不混/], ['天空沒還', 'odin-sky.mjs', 'gl.depthMask(true); gl.enable(gl.BLEND);', 'gl.depthMask(true);', /天空畫完/],
  ['照不到的燈也送', 'odin-gfx.mjs', 'lightsSeen = lightsNow.filter(l => seen(l[0], l[1], l[2], l[3]));', 'lightsSeen = lightsNow;', /不算/], ['照得到的也不送', 'odin-gfx.mjs', 'lightsSeen = lightsNow.filter(l => seen(l[0], l[1], l[2], l[3]));', 'lightsSeen = [];', /火把要算/],
  ['俯視那刀關不掉', 'odin-gfx.mjs', '(MAP.top && Ground.g8lClear?.(g, modelView, projection) === true)', 'Ground.g8lClear?.(g, modelView, projection) === true', /開關/], ['不丟點那刀關不掉（地面）', 'odin-gfx.mjs', 'Ground.g8lUse?.(gl, MAP.plain && ', 'Ground.g8lUse?.(gl, ', /開關/], ['房子先畫那刀關不掉（參數）', 'odin-gfx.mjs', '[programs.models, MAP.first && ', '[programs.models, ', /開關/], ['房子先畫那刀關不掉', 'odin-map-chunks.mjs', 'const first = MAP.first ? Models : null,', 'const first = Models,', /開關/],
  ['開關沒記住', 'odin-map-chunks.mjs', "store.setItem('g8l-map', q);", ';', /記住/], ['預設變回關', 'odin-map-chunks.mjs', "on(q ?? 'new')", 'on(q)', /沒選過＝全開/], ['只開這幾刀認錯', 'odin-map-chunks.mjs', '.filter(k => KNIVES.includes(k))', '.filter(k => KNIVES.includes(k)).slice(0, 1)', /只開/],
  ['有雲的圖暖不完', 'odin-map-chunks.mjs', '(!clouds || a[6] === true) && ', '!clouds && ', /暖得完/], ['每格都暖', 'odin-map-chunks.mjs', '!opaque && first?.g8lCold?.(...args)', '!opaque && Boolean(first)', /照原本|暖過就不再暖/], ['另一套每格都暖', 'odin-map-chunks.mjs', '  drawn.add(!opaque); return r;', '  return r;', /暖過就不再暖|俯視照舊/], ['暖在畫面上', 'odin-map-chunks.mjs', 'gl.viewport(-2, -2, 1, 1); paint();', 'paint();', /暖一次/], ['環境被收走時暖機出錯', 'odin-map-chunks.mjs', 'if (!view) return;', '', /不暖|not iterable/], ['暖機視埠沒還', 'odin-map-chunks.mjs', ' paint(); gl.viewport(...view);', ' paint();', /還回去/], ['暖的是另一份程式', 'odin-map-chunks.mjs', 'Ground.g8lUse?.(gl, !opaque && MAP.plain);', 'Ground.g8lUse?.(gl, opaque);', /暖一次|走到地圖邊/], ['暖機照樣混色', 'odin-map-chunks.mjs', 'if (!opaque) gl.disable(gl.BLEND); draw();', 'draw();', /暖一次|只暖/],
  ['洞穴俯瞰也用不丟點的', 'odin-gfx.mjs', 'MAP.plain && opaque && !deep)', 'MAP.plain && opaque)', /洞穴俯瞰|俯視：/], ['俯視也用不丟點的', 'odin-gfx.mjs', 'MAP.plain && opaque && !deep)', 'MAP.plain && !deep)', /沉浸才用/], ['房子那一份沒給參數', 'odin-gfx.mjs', 'for (const p of [programs.models, MAP.first && opaque && Models?.g8lPlain?.(gl)]) if (p) {', 'for (const p of [programs.models]) if (p) {', /用哪一份就給哪一份|俯視：/], ['那一份還留著丟點', 'odin-gfx.mjs', "if (plain) f = opaqueOnly(f) ?? '';", '', /只差丟點那幾句/], ['那一份蓋掉原本那支', 'odin-gfx.mjs', 'if (kind && !plain) programs[kind] = p;', 'if (kind) programs[kind] = p;', /./],
  ['房子沒先畫', 'odin-map-chunks.mjs', 'const first = Models?.g8lSolids?.(...args) === true;', 'const first = false;', /房子先、地面後/], ['共面時地面贏', 'odin-map-chunks.mjs', ' if (first) gl.depthFunc(gl.LESS);', '', /房子先、地面後/], ['深度比較沒還', 'odin-map-chunks.mjs', ' if (first) gl.depthFunc(gl.LEQUAL);', '', /還回去/],
]) test(`FPS-9 變異：${id}會轉紅`, async () => {
  const code = source(file); assert.equal(code.split(from).length, 2, '變異錨點');
  const url = text => `data:text/javascript;base64,${Buffer.from(text.replace(/from '\.\//g, `from '${new URL('../ops/ro-stack/dashboard/', import.meta.url).href}`)).toString('base64')}`, bad = url(code.replace(from, () => to)), mutated = await import(bad);
  const install = file === 'odin-gfx.mjs' ? mutated.installGfx : file === 'odin-map-chunks.mjs' ? (await import(url(source('odin-gfx.mjs').replace("'./odin-map-chunks.mjs'", `'${bad}'`)))).installGfx : installGfx; // 改壞切塊檔時，讓 odin-gfx 載到改壞的那份
  await assert.rejects(async () => { unblended(file === 'odin-sky.mjs' ? mutated : skyModule, install); solidsFirst(install, mutated.MAP); lampsSeen(install); plainToo(install, mutated.MAP); if (mutated.groundPass) { if (id !== '另一套每格都暖') warmPass(mutated, false); warmPass(await import(`${bad}#fresh`)); warmOff(await import(`${bad}#off`)); warmLost(await import(`${bad}#lost`)); cloudOrder(mutated.cloudsKeepOrder); mapSwitch(mutated); } }, why);
});

// 接線：沉浸舞台 set(false)（離開沉浸）要叫 cancelUpload；舞台檔引原廠模組，node 載不起來，只能讀 set(on) 的離場分支。
const leaveBranch = code => /\n {4}set\(on\) \{[\s\S]*?\n {6}if \(!on\) \{([\s\S]*?)\n {6}\}/.exec(code.replaceAll('\r\n', '\n'))?.[1] ?? '';
const cinema = readFileSync(new URL('../ops/ro-stack/dashboard/odin-cinema-stage.mjs', import.meta.url), 'utf8');
test('離開沉浸時舞台作廢未完成的天空上傳', () => {
  assert.match(leaveBranch(cinema), /^\s*skyDome\.cancelUpload\(\);/m);
});
test('沒開沉浸的每一格都問天空該不該還', () => { assert.ok(cinema.includes('if (director().on()) optics(tick); else skyDome.rest(tick);')); });
test('接線變異：離場不叫 cancelUpload 會轉紅', () => {
  assert.equal(cinema.split('skyDome.cancelUpload();').length, 2, '變異錨點');
  assert.doesNotMatch(leaveBranch(cinema.replace('skyDome.cancelUpload();', '')), /cancelUpload/);
});
