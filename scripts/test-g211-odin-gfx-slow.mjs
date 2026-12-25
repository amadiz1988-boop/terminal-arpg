// G8L-211 主程式每格（g211-fps-main）：一秒才變一次的光照參數（環境、級數、烘焙檔、頂點表、這張圖的光）只在變的那一格算、送一次（odin-gfx.mjs relight／due）。
// 規則：不管先變哪一樣，每支程式手上的每個參數都和「全部重算、全部重送」一樣；沒變的那幾格只送真的在動的（雲的位移、風、眼睛、邊緣光）。
// 對照組＝同一串畫面，記錄前先當成換了新環境（contextRestored＋程式的值全部歸零），逼它全部重來。每個判斷各有一個故意改壞（只在記憶體，registerHooks），必須紅。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import groundVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import modelsFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import modelsVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import spriteFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';
import spriteVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.vs.raw.js';
import { gameHour } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { parts } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { BAKE_INDEX } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
const bakeJson = maps => async url => (url === BAKE_INDEX ? { maps: Object.fromEntries(Object.keys(maps).map(m => [m, m])) } : maps[/\/m\/(.+)\.json$/.exec(url)[1]]); // 假的光影清單：索引，再來是那張圖自己的一筆

const GFX = '../ops/ro-stack/dashboard/odin-gfx.mjs', clock = h => { const ms = Date.UTC(2027, 0, 5); return ms + ((h - gameHour(ms) + 24) % 24) / 24 * 7200e3; }, NOON = clock(12), NIGHT = clock(23); // 遊戲一天＝現實 2 小時
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r)); };
globalThis.createImageBitmap = async () => ({ close() {} }); globalThis.OffscreenCanvas = class { getContext() { return { drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) }) }; } }; // 烘焙圖的解碼與縮圖

// 一個舞台：program.state＝顯示卡那邊這支程式手上的值；sends＝這一格送了幾次
async function stage({ installGfx }) {
  let t = 1000, setting = 'std', prog = null, sends = 0, release = null; const programs = [];
  const set = (l, ...v) => { if (!l) return; assert.equal(l.p, prog, `參數送給了別支程式：${l.n}`); sends++; l.p.state[l.n] = v.flatMap(x => (typeof x === 'object' ? [...x] : [x])); };
  const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : typeof k !== 'string' ? undefined : /^[A-Z0-9_]+$/.test(k) ? k : k === 'getUniformLocation' ? (p, n) => (`${p.vs}${p.fs}`.includes(n) ? { p, n } : null)
    : /^uniform/.test(k) ? set : k === 'useProgram' ? p => { prog = p; } : k === 'getParameter' ? () => null : k === 'isEnabled' ? () => false : k.startsWith('create') ? () => ({}) : () => {}) });
  const WebGL = { createShaderProgram: (g, vs, fs) => { const p = { vs, fs, uniform: {}, attribute: { aPosition: 0 }, state: {} }; programs.push(p); return p; } };
  const Ground = { init() {}, free() {}, render() {}, getShadowFactor: () => 0.77 }, Models = { init() {} }, hero = { objecttype: 0, action: 0, ACTION: { SIT: 2, DIE: 8 }, position: [100, 100, 0], direction: 4 };
  const scene = { sway: ['a'], building: [], lamp: [], lights: [[104, -3, 104, 9, 1, 0.8, 0.5], [90, -3, 95, 9, 1, 0.8, 0.5]] }, mv = Float32Array.of(1, 0, 0, 0, 0, 0.94, -0.33, 0, 0, 0.33, 0.94, 0, -100, -33, -120, 1), proj = Float32Array.of(2, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -2, 0); // 鏡頭看著主角與兩盞夜燈：地面、房子只收照得到畫面的燈（g211-fps-chunks）
  const gfx = installGfx({ gl, WebGL, Ground, Models, EffectManager: { add() {}, render() {} }, EntityManager: { forEach(cb) { cb(hero); } }, Entity: { prototype: { hideShadow: false } }, Altitude: { width: 400, height: 400, getCellHeight: () => 0 }, PostProcess: { register(m, g) { m.init(g); }, clean() {} },
    GraphicsSettings: { performanceMode: false }, MapRenderer: { currentMap: 'prt_fild08.gat' }, sources: { groundVs, groundFs, modelsVs, modelsFs, spriteVs, spriteFs }, hero: () => hero, enabled: () => setting, now: () => t,
    fetchJson: bakeJson({ prt_fild08: { file: 'a.png', sha256: 'abc', bytes: 9, gain: 1, res: 2048, rect: [0, 0, 400, 400], scene } }), fetchBlob: () => new Promise(r => { release = () => r({ blob: async () => 'B' }); }) });
  let used; const compile = () => { used = [[groundVs, groundFs], [modelsVs, modelsFs], [spriteVs, spriteFs]].map(([vs, fs]) => WebGL.createShaderProgram(gl, vs, fs)); }; // 地面、模型、角色：現在在用的三支
  gfx.shadowLight.take(true); // 正式舞台的影子歸 odin-actor-shadow.mjs
  gfx.forceTime(NOON); gfx.forceWeather('clear'); Ground.init(gl, {}); await settle();
  const lay = WebGL.createShaderProgram(gl, groundVs, groundFs); compile(); // lay：人影貼地那支，和地面吃同一組光（shadowLight.uniforms）
  let L = Float32Array.of(-0.5, -0.707, -0.5); // 這張圖的光（MapRenderer.js:489-503）；換圖＝另一個陣列
  return { gfx, light(i, v) { L = L.slice(); L[i] = v; }, compile, set setting(v) { setting = v; }, get parts() { return parts(setting !== 'off', setting === 'save' ? 3 : 1); }, bake: async () => { release(); while (gfx.baking()) await settle(); }, map: async tile => { Ground.init(gl, { g211Void: [tile], textures: Array(16) }); await settle(); }, models: () => Models.init(gl, { vertices: new Float32Array(27).fill(-1), infos: [{ filename: 'data/texture/a', keptFrom: 0, kept: 3 }] }),
    frame() { t += 1000 / 60; mv[12] += 0.01; sends = 0; Ground.render(gl, mv, proj, null, null, { direction: L }); const n = sends; prog = lay; gfx.shadowLight.uniforms(lay); return n; },
    fresh() { gfx.contextRestored(); for (const p of programs) p.state = {}; }, factor: () => Ground.getShadowFactor(100, 100),
    state: () => [lay, ...used].map(p => Object.fromEntries(Object.entries(p.state).filter(([k, v]) => v.some(x => x !== 0) && !/uG211L[pc]$/.test(k)).sort())), lamps: () => used[0].state.uG211Ln?.[0] ?? 0 };
}
// 每一步改一樣東西；做完跑一格，看每支程式手上的值
const STEPS = {
  '一開始': () => {}, '入夜（一秒換一次的環境）': s => s.gfx.forceTime(NIGHT), '下雨': s => s.gfx.forceWeather('rain'), '頂點表到了': s => s.models(), '烘焙檔到了': s => s.bake(), '出太陽': s => { s.gfx.forceTime(NOON); s.gfx.forceWeather('clear'); },
  '這張圖的光換了高低': s => s.light(1, -0.4), '省電': s => { s.setting = 'save'; }, '關（太陽方向照原廠給的）': s => { s.setting = 'off'; }, '關著換光的 x': s => s.light(0, 0.3), '關著換光的 z': s => s.light(2, 0.2), '標準': s => { s.setting = 'std'; }, '程式重編（換圖）': s => s.compile(),
  '換圖：純黑地磚換一塊': s => s.map(3), '再換圖（兩張都還沒有烘焙檔）': s => s.map(7),
};
async function sameAsAll(gfx) {
  const [a, b] = [await stage(gfx), await stage(gfx)], count = [], lamps = [];
  for (const [name, change] of Object.entries(STEPS)) {
    for (const s of [a, b]) { await change(s); for (let i = 0; i < 3; i++) s.frame(); }
    b.fresh(); count.push(a.frame()); b.frame(); lamps.push(a.lamps());
    assert.deepEqual(a.gfx.diagnostics().parts, a.parts, `${name}：開著哪幾樣`); assert.deepEqual(a.state(), b.state(), name); assert.equal(a.factor(), b.factor(), `${name}：角色明暗`); assert.deepEqual([...a.gfx.shadowLight.sun], [...b.gfx.shadowLight.sun], `${name}：太陽方向`);
  }
  assert.deepEqual(lamps.slice(0, 6), [0, 3, 3, 3, 3, 0], '夜裡主角的火把＋兩盞夜燈，白天 0 盞');
  assert.ok(count[0] <= 9, `白天沒變的那一格只送雲（地面、模型）、水窪、眼睛、遠景（兩個）、風、邊緣光、人物染色與圓影（uG211Look）：${count[0]}`); // 9 個；以前是 48 個拼成字串比（正式舞台還有 sameUniforms：值一樣的也不送）
}
test('一秒才變一次的光照參數：變哪一樣都和全部重算一樣，沒變的那幾格只送在動的', async () => sameAsAll(await import(GFX)));

const MUTANTS = [
  ['環境換了沒重算', 'slow?.env !== env || ', '!slow || '], ['換級數沒重算', 'slow.state !== state || ', ''], ['烘焙檔到了沒重算', 'slow.bake !== bake || ', ''], ['頂點表到了沒重算', 'slow.vtx !== vtx || ', ''], ['純黑地磚換了沒送', 'slow.voids !== voids || ', ''],
  ['光的 x 沒看', 'slow.x !== L[0] || ', ''], ['光的 y 沒看', 'slow.y !== L[1] || ', ''], ['光的 z 沒看', ' || slow.z !== L[2]', ''], ['級數變了 state 沒換', 'if (stateOf !== (on ? level : 0))', 'if (stateOf !== (on ? 1 : 0))'],
  ['新編好的程式沒收到', 'const due = p => p.g211 !== slow && Boolean(p.g211 = slow);', 'let last = null; const due = p => (p === programs.ground ? (last !== slow) : true) && Boolean(last = slow);'],
  ['燈熄了沒說', 'if (!n && !p.g211Lamps) return;', 'if (!n) return;'], ['每格都全部重送', '    if (!fresh) return;\n', ''],
];
registerHooks({ load(url, context, next) {
  const at = /odin-gfx\.mjs\?slow=(\d+)/.exec(url), out = next(url, context); if (!at) return out;
  const [name, from, to] = MUTANTS[Number(at[1])], source = String(out.source).replaceAll('\r\n', '\n');
  if (source.split(from).length !== 2) throw new Error(`MUTATION_TOOL_ERROR ${name}：錨點 ${source.split(from).length - 1} 處`);
  return { ...out, source: source.replace(from, () => to) };
} });
for (const [i, [name]] of MUTANTS.entries()) test(`故意改壞必須紅：${name}`, async () => { const gfx = await import(`${GFX}?slow=${i}`); await assert.rejects(sameAsAll(gfx), { code: 'ERR_ASSERTION' }); });
