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
      fetchJson: async () => ({ maps: { prt_fild08: entry } }), fetchBlob: async () => ({ blob: async () => 'B' }) });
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
  const { freeMapData } = await fromSource(code);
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
