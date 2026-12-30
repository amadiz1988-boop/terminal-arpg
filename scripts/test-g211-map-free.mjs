// G8L-211 記憶體第三批 6：上傳後／離圖後不再用的資料放掉。
//  a. odin-gfx 烘焙貼圖與 CPU 縮圖：完整離圖（Ground.free）就刪；在途那張載好時自己收。
//  b. water.mesh：Water.init 上傳後放掉；Altitude 格表：MapRenderer.free 之後換成空表（odin-rbl-effect-free.mjs freeMapData）。
//  c. Damage 訊息畫布：打包時改成上傳後只留寬高（gen-odin-rbl-bundle.mjs damageMsgCanvas）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { installGfx } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { fakeGl } from './lib/odin-gfx-test-rig.mjs';
import { damageMsgCanvas } from './gen-odin-rbl-bundle.mjs';
import groundVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import modelsFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import modelsVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import spriteFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';
import { BAKE_INDEX } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
const bakeJson = maps => async url => (url === BAKE_INDEX ? { maps: Object.fromEntries(Object.keys(maps).map(m => [m, m])) } : maps[/\/m\/(.+)\.json$/.exec(url)[1]]); // 假的光影清單：索引，再來是那張圖自己的一筆

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = file => readFileSync(new URL(file, DASH), 'utf8');
const fromSource = async (code, extra = '') => import(`data:text/javascript;base64,${Buffer.from(code.replace(/^import .*$/gm, '') + extra).toString('base64')}`);

// ---- a. 烘焙貼圖 ----
async function bakeCycle(install) {
  const entry = { file: 'prt_fild08.png', sha256: 'abc', bytes: 9, gain: 1, res: 2048, rect: [0, 0, 400, 400] };
  const saved = { createImageBitmap: globalThis.createImageBitmap, OffscreenCanvas: globalThis.OffscreenCanvas };
  let gate = null;
  globalThis.createImageBitmap = async () => { await gate; return { close() {} }; };
  globalThis.OffscreenCanvas = class { getContext() { return { drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }; } };
  try {
    const { gl } = fakeGl(), live = new Set();
    gl.createTexture = () => { const t = {}; live.add(t); return t; };
    gl.deleteTexture = t => live.delete(t);
    const freed = [], Ground = { init() {}, render() {}, free: g => freed.push(g), getShadowFactor: () => 0.77 };
    const MapRenderer = { currentMap: 'prt_fild08.gat' };
    const gfx = install({ gl, WebGL: { createShaderProgram: (g, vs, fs) => ({ vs, fs, uniform: {}, attribute: { aPosition: 0 } }) }, Ground, EffectManager: { add() {}, render() {} },
      EntityManager: { forEach() {} }, Entity: { prototype: { hideShadow: false } }, Altitude: { getCellHeight: () => 0 }, PostProcess: { register(m, g) { m.init(g); }, clean() {} },
      GraphicsSettings: { performanceMode: false }, MapRenderer, sources: { groundVs, groundFs, modelsVs, modelsFs, spriteFs }, enabled: () => true, now: () => 1000,
      fetchJson: bakeJson({ prt_fild08: entry }), fetchBlob: async () => ({ blob: async () => 'B' }) });
    const settle = async () => { await new Promise(r => setTimeout(r, 5)); while (gfx.baking()) await new Promise(r => setTimeout(r, 1)); };
    const base = live.size; // noise 等常駐貼圖
    Ground.init(gl, {}); await settle();
    assert.ok(gfx.diagnostics().bake, '烘焙圖載好');
    const loaded = live.size - base;
    Ground.free(gl);
    assert.deepEqual(freed, [gl], '原廠 Ground.free 照樣呼叫');
    const after = live.size - base;
    assert.equal(gfx.diagnostics().bake, null, '離圖放掉烘焙圖（含 CPU 縮圖）');
    // 在途：載到一半就離圖，載好那一刻自己刪。
    let open; gate = new Promise(r => { open = r; });
    Ground.init(gl, {}); await new Promise(r => setTimeout(r, 5));
    Ground.free(gl); open(); await settle();
    assert.equal(live.size - base, 0, '在途那張載好就刪，不留');
    assert.equal(gfx.diagnostics().bake, null);
    return { loaded, after };
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete globalThis[k]; else globalThis[k] = v;
  }
}
test('離圖放掉 odin-gfx 烘焙貼圖與 CPU 縮圖；同圖再進來照 Ground.init 重載', async () => {
  const { loaded, after } = await bakeCycle(installGfx);
  console.log(`烘焙貼圖：載好 ${loaded} 張，離圖後 ${after} 張（2048² RGBA＋mipmap 推算 ${Math.round(2048 * 2048 * 4 * 4 / 3)} B；CPU 縮圖 256²×4＝262144 B）`);
  assert.equal(loaded, 1);
  assert.equal(after, 0);
});
test('變異：離圖不刪烘焙貼圖會轉紅', async () => {
  const code = read('odin-gfx.mjs'), anchor = '    if (bake?.texture) (g ?? gl).deleteTexture(bake.texture);\n    bake = null; mapName = \'\';\n';
  assert.equal(code.replaceAll('\r\n', '\n').split(anchor).length, 2, '變異錨點');
  const base = new URL('.', DASH).href;
  const mutated = code.replaceAll('\r\n', '\n').replace(anchor, '').replace(/from '\.\//g, `from '${new URL('./', DASH).href}`);
  void base;
  const { installGfx: bad } = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
  await assert.rejects(bakeCycle(bad), /放掉烘焙圖|在途那張/);
});

// ---- b. water.mesh、Altitude 格表 ----
async function mapData(code) {
  const { freeMapData } = await fromSource('const HeroMove = {};\n' + code); // import 都拿掉了，載入時就會用到的補一個空的
  const uploads = [], altitude = [];
  const Water = { init(gl, water) { uploads.push(water.mesh?.byteLength ?? null); } };
  const MapRenderer = { freed: 0, free() { this.freed++; } };
  const Altitude = { init(data) { altitude.push(data.cells.length); } };
  freeMapData({ MapRenderer, Water, Altitude });
  freeMapData({ MapRenderer, Water, Altitude }); // 第二次不重包
  const water = { mesh: new Float32Array(300480 / 4), vertCount: 6 };
  Water.init({}, water);
  MapRenderer.free();
  return { uploads, water, altitude, freed: MapRenderer.freed };
}
const effectFree = read('odin-rbl-effect-free.mjs');
test('water.mesh 上傳後放掉；MapRenderer.free 之後 Altitude 換成空表', async () => {
  const r = await mapData(effectFree);
  console.log(`water.mesh：上傳 ${r.uploads[0]} B 後存活 ${r.water.mesh?.byteLength ?? 0} B；Altitude 離圖後格數 ${r.altitude.at(-1)}`);
  assert.deepEqual(r.uploads, [300480], '原廠照樣拿到 mesh 上傳');
  assert.ok(r.water.mesh === null, 'mesh 上傳後放掉');
  assert.equal(r.freed, 1, '原廠 free 照樣呼叫、只一次');
  assert.deepEqual(r.altitude, [0], '離圖後換成空表');
});
for (const [id, before, after, failure] of [
  ['mesh 不放', 'if (water) water.mesh = null; ', '', /mesh 上傳後放掉/],
  ['Altitude 不清', 'Altitude.init(EMPTY_GAT); ', '', /離圖後換成空表/],
  ['重包兩次', 'if (Water.init.dropsMesh) return;', '', /只一次|空表/],
]) {
  test(`變異：${id}會轉紅`, async () => {
    assert.equal(effectFree.split(before).length, 2, '變異錨點');
    await assert.rejects(async () => {
      const r = await mapData(effectFree.replace(before, after));
      assert.ok(r.water.mesh === null, 'mesh 上傳後放掉');
      assert.equal(r.freed, 1, '原廠 free 照樣呼叫、只一次');
      assert.deepEqual(r.altitude, [0], '離圖後換成空表');
    }, failure);
  });
}

// ---- c. Damage 訊息畫布 ----
const DAMAGE = read('vendor/rbl/Renderer/Effects/Damage.js');
test('Damage 訊息畫布：打包時上傳後只留寬高；讀者只讀 canvas 的寬高', () => {
  const out = damageMsgCanvas.transform(DAMAGE, 'E:/x/ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Damage.js');
  assert.equal(out.match(/canvas: \{ width: canvas\.width, height: canvas\.height \}/g)?.length, 2, '兩色各一處');
  assert.doesNotMatch(out, /canvas: canvas\n/);
  // 上傳在留寬高之前就用本地 canvas 做完（texImage2D 讀的是 canvas 變數，不是 .canvas）。
  assert.equal(out.match(/texImage2D\(gl\.TEXTURE_2D, 0, gl\.RGBA, gl\.RGBA, gl\.UNSIGNED_BYTE, canvas\)/g)?.length, 2);
  const reads = [...DAMAGE.matchAll(/\.canvas\.(\w+)/g)].map(m => m[1]);
  assert.ok(reads.length > 0 && reads.every(k => k === 'width' || k === 'height'), `msg 畫布只被讀寬高：${reads}`);
  assert.equal(damageMsgCanvas.transform(DAMAGE, 'E:/x/other.js'), null);
});
test('變異：Damage 錨點對不上要丟錯，不默默略過', () => {
  assert.throws(() => damageMsgCanvas.transform(DAMAGE.replace('canvas: canvas\n', 'canvas: canvas \n'), 'E:/x/vendor/rbl/Renderer/Effects/Damage.js'), /anchor moved/);
});
test('打包有接上 Damage 轉換', () => {
  assert.match(readFileSync(new URL('./gen-odin-rbl-bundle.mjs', import.meta.url), 'utf8'), /plugins: \[[^\]]*\bdamageMsgCanvas\b/);
});

// ---- d. M24（R4-5）：odin-gfx 的模型頂點（Models.init 給的 modelsData）——清單外的圖（manifest 沒有、確定沒有場景清單）不建頂點表，
// 頂點不留到換圖；清單還沒到時照留（晚到的場景要用），場景到了但地形還沒好也照留。存活用 WeakRef＋gc 量（只看 odin-gfx 自己的持有；phone-std A2 起它只留去重後的頂點 vertices）。
async function modelsHeld(install, { inManifest, gateManifest, prior = false }) {
  const { setFlagsFromString } = await import('node:v8'), { runInNewContext } = await import('node:vm');
  setFlagsFromString('--expose-gc'); const gc = runInNewContext('gc');
  const { gl } = fakeGl();
  let open, gate = null; const arm = () => { if (gateManifest) gate = new Promise(r => { open = r; }); };
  const Ground = { init() {}, render() {}, free() {}, getShadowFactor: () => 0.77 }, Models = { init() {} }, MapRenderer = { currentMap: prior ? 'zz_none.gat' : 'pay_fild01.gat' };
  const gfx = install({ gl, WebGL: { createShaderProgram: (g, vs, fs) => ({ vs, fs, uniform: {}, attribute: { aPosition: 0 } }) }, Ground, EffectManager: { add() {}, render() {} },
    EntityManager: { forEach() {} }, Entity: { prototype: { hideShadow: false } }, Altitude: { getCellHeight: () => 0 }, PostProcess: { register(m, g) { m.init(g); }, clean() {} },
    GraphicsSettings: { performanceMode: false }, MapRenderer, Models, sources: { groundVs, groundFs, modelsVs, modelsFs, spriteFs }, enabled: () => true, now: () => 1000,
    fetchJson: async url => { const g = gate; await g; return bakeJson(inManifest ? { pay_fild01: { scene: { lights: [], plants: [] } } } : {})(url); }, fetchBlob: async () => ({ blob: async () => 'B' }) });
  const settle = async () => { await new Promise(r => setTimeout(r, 5)); while (gfx.baking()) await new Promise(r => setTimeout(r, 1)); };
  const alive = async ref => { for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 0)); gc(); } return Boolean(ref.deref()); };
  if (prior) { Ground.init(gl, {}); await settle(); MapRenderer.currentMap = 'pay_fild01.gat'; } // 上一張是清單外的圖（確定沒有）
  arm(); Ground.init(gl, {});
  if (!gateManifest) await settle();
  let ref; (() => { const data = { vertices: new Float32Array(3996972 / 4), infos: [] }; ref = new WeakRef(data.vertices); Models.init(gl, data); })();
  const before = await alive(ref);
  if (gateManifest) { open(); await settle(); }
  return { before, after: await alive(ref) };
}
test('M24 清單外的圖：模型頂點不留到換圖（兩種抵達順序）；清單內但地形還沒好照留', async () => {
  const first = await modelsHeld(installGfx, { inManifest: false, gateManifest: false }); // 清單先到（確定沒有）→ 頂點到了就放
  const later = await modelsHeld(installGfx, { inManifest: false, gateManifest: true }); // 頂點先到 → 清單到了（確定沒有）才放
  const kept = await modelsHeld(installGfx, { inManifest: true, gateManifest: true }); // 清單內：場景到了但 Altitude 還沒好 → 照留（之後建表）
  const next = await modelsHeld(installGfx, { inManifest: true, gateManifest: true, prior: true }); // 上一張確定沒有、這張清單內（那張圖自己的一筆要另外抓：換圖時 sceneSet 要歸零，不然頂點先到就被當成沒有場景丟掉）
  console.log('頂點存活', JSON.stringify({ first, later, kept, next }));
  assert.deepEqual([next.before, next.after], [true, true], '換到清單內的圖：上一張的「確定沒有」不能沿用');
  assert.equal(first.after, false, '清單先到、確定沒有場景：頂點還留著');
  assert.deepEqual([later.before, later.after], [true, false], '頂點先到：清單到之前要留、確定沒有之後要放');
  assert.deepEqual([kept.before, kept.after], [true, true], '清單內的圖：還沒建表前不能放');
});
test('M24 變異必須紅', async () => {
  const code = read('odin-gfx.mjs').replaceAll('\r\n', '\n').replace(/from '\.\//g, `from '${new URL('./', DASH).href}`);
  const load = async src => (await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`)).installGfx;
  const MUT = [
    ['不放', '    if (sceneSet && !scene) modelsData = null;', '    if (false) modelsData = null;', o => o.first.after === false && o.later.after === false],
    ['還沒到也放', '    if (sceneSet && !scene) modelsData = null;', '    if (!scene) modelsData = null;', o => o.later.before === true],
    ['換圖不歸零', ' sceneSet = false; fogBase', ' fogBase', o => o.next.after === true],
    ['清單到了不標記', 'scene = entry?.scene ?? null; const own = water?.now?.scene; if (own && scene && scene !== own) scene = { ...scene, sway: [...(scene.sway ?? []), ...own.sway] }; /* 光影包的清單沒有海底那兩張會擺的（珊瑚、水草） */ sceneSet = true; buildVtx();', 'scene = entry?.scene ?? null; const own = water?.now?.scene; if (own && scene && scene !== own) scene = { ...scene, sway: [...(scene.sway ?? []), ...own.sway] }; /* 光影包的清單沒有海底那兩張會擺的（珊瑚、水草） */ buildVtx();', o => o.first.after === false],
  ];
  const alive = [];
  for (const [name, from, to, ok] of MUT) {
    assert.equal(code.split(from).length, 2, `錨點不是恰一次：${name}`);
    const install = await load(code.replace(from, to));
    const o = { first: await modelsHeld(install, { inManifest: false, gateManifest: false }), later: await modelsHeld(install, { inManifest: false, gateManifest: true }), next: await modelsHeld(install, { inManifest: true, gateManifest: true, prior: true }) };
    if (ok(o)) alive.push(name); else console.log(`KILLED ${name} ${JSON.stringify(o)}`);
  }
  assert.deepEqual(alive, [], '存活的變異');
});

// ---- e. 氣象畫面（odin-sky-events.mjs：日蝕光斑、燈柱影子）比第一張圖晚裝好：天氣開著就先留著那張圖的模型，換圖、天氣關掉就放
async function heldFor(install, wanted) {
  const { gl } = fakeGl(), Ground = { init() {}, render() {}, free() {}, getShadowFactor: () => 0.77 }, Models = { init() {} }, MapRenderer = { currentMap: 'pay_fild01.gat' }, say = { on: wanted };
  const gfx = install({ gl, WebGL: { createShaderProgram: (g, vs, fs) => ({ vs, fs, uniform: {}, attribute: { aPosition: 0 } }) }, Ground, EffectManager: { add() {}, render() {} },
    EntityManager: { forEach() {} }, Entity: { prototype: { hideShadow: false } }, Altitude: { width: 4, height: 4, getCellHeight: () => 0 }, PostProcess: { register(m, g) { m.init(g); }, clean() {} },
    GraphicsSettings: { performanceMode: false }, MapRenderer, Models, sources: { groundVs, groundFs, modelsVs, modelsFs, spriteFs }, enabled: () => true, now: () => 1000,
    fetchJson: bakeJson({ pay_fild01: { scene: { lights: [], plants: [], sway: [] } } }), fetchBlob: async () => ({ blob: async () => 'B' }) });
  gfx.coat.wanted = () => say.on;
  const settle = async () => { await new Promise(r => setTimeout(r, 5)); while (gfx.baking()) await new Promise(r => setTimeout(r, 1)); };
  Ground.init(gl, {}); await settle(); Models.init(gl, { vertices: new Float32Array(9), infos: [] });
  return { gfx, say, gl, Ground, first: gfx.coat.held?.[0] ?? null };
}
test('氣象畫面晚裝好：天氣開著第一張圖的模型留得到，沒開不留；換圖放掉、天氣關掉下一格放掉', async () => {
  assert.equal((await heldFor(installGfx, false)).first, null, '天氣沒開：一份都不留');
  const a = await heldFor(installGfx, true); assert.equal(a.first, 'pay_fild01', '沒有網址參數也要留（正式玩家）'); a.Ground.init(a.gl, {}); assert.equal(a.gfx.coat.held, null, '換圖');
  const b = await heldFor(installGfx, true); b.say.on = false; b.Ground.render(b.gl, new Float32Array(16), new Float32Array(16), new Float32Array(9), { exist: false, use: false, near: 1, far: 9, factor: 1, color: [1, 1, 1] }, { ambient: [1, 1, 1], diffuse: [1, 1, 1], direction: [0, 1, 0], opacity: 1 }, 0); assert.equal(b.gfx.coat.held, null, '後來才知道天氣沒開');
});
