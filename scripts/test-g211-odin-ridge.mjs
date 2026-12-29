// G8L-211 遠山（odin-ridge.mjs）的規則，不開瀏覽器：假的 WebGL 記下每一筆。真的畫出來的樣子：test-g211-odin-ridge-browser.mjs。
// 規則一句話：只有「清單裡的圖、真的看得到地平線、平衡器還給」時才抓、才畫；其他時候一張圖都不抓、一筆都不畫。每個判斷點一個變異，必須紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { FAR, setFarMap, setSkyAir, setSkyLook, skyChoice } from '../ops/ro-stack/dashboard/odin-sky.mjs';
import { RIDGES } from '../ops/ro-stack/dashboard/odin-ridge-maps.mjs';
import { KNOBS } from '../ops/ro-stack/dashboard/odin-balance.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = file => readFileSync(join(DASH, file), 'utf8'), SOURCE = read('odin-ridge.mjs'); let seq = 0;
const load = (from, to) => { if (from !== undefined) assert.equal(SOURCE.split(from).length, 2, `變異錨點要剛好一處：${from}`); const text = (from === undefined ? SOURCE : SOURCE.replace(from, () => to)).replace(/from '\.\/(.+?)'/g, (_, f) => `from '${pathToFileURL(join(DASH, f)).href}'`); return import(`data:text/javascript;base64,${Buffer.from(`${text}\n// ${seq++}`).toString('base64')}`); };

// 鏡頭：yaw 0＝朝北（+z）、90＝朝東（+x）；pitch 正＝抬頭。照 Legacy：modelView 的第 i 欄＝世界第 i 軸在眼睛座標
const DEG = Math.PI / 180, projection = (fov = 50, aspect = 393 / 852) => { const f = 1 / Math.tan(fov * DEG / 2), p = new Float32Array(16); p[0] = f / aspect; p[5] = f; p[10] = -1; p[11] = -1; p[14] = -1; return p; };
function view([x, y, z], yaw, pitch) {
  const a = yaw * DEG, b = pitch * DEG, f = [Math.sin(a) * Math.cos(b), -Math.sin(b), Math.cos(a) * Math.cos(b)], u = [Math.sin(a) * -Math.sin(b), -Math.cos(b), Math.cos(a) * -Math.sin(b)], r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]], m = new Float32Array(16);
  for (let i = 0; i < 3; i++) { m[i * 4] = r[i]; m[i * 4 + 1] = u[i]; m[i * 4 + 2] = -f[i]; } const e = [x, y, z]; for (let k = 0; k < 3; k++) m[12 + k] = -(m[k] * e[0] + m[4 + k] * e[1] + m[8 + k] * e[2]); m[15] = 1; return m;
}
function stage(mod, options = {}) {
  const log = { draws: [], tex: new Set(), urls: [], uni: {}, blend: null, mask: true }, now = { map: 'prt_fild08', share: 1 }, waiting = [];
  const gl = new Proxy({ getParameter: () => [0, 0, 393, 852], getProgramParameter: () => !options.broken, getProgramInfoLog: () => 'broken', isContextLost: () => false, getUniformLocation: (_, name) => name, createTexture: () => { const t = {}; log.tex.add(t); return t; }, deleteTexture: t => assert.ok(log.tex.delete(t)),
    uniform4f: (k, ...v) => { log.uni[k] = v; }, uniform2f: (k, ...v) => { log.uni[k] = v; }, viewport: (...v) => { log.view = v; }, blendFunc: (...v) => { log.blend = v; }, blendFuncSeparate: (...v) => { log.blend = v; }, depthMask: v => { log.mask = v; }, drawArrays: () => log.draws.push({ ...log.uni, view: log.view, blend: log.blend, mask: log.mask }) }, { get: (o, k) => o[k] ?? (/^[A-Z_0-9]+$/.test(k) ? k : () => ({})) });
  const image = () => ({ closed: false, close() { this.closed = true; } });
  const ridge = mod.createRidge({ map: () => now.map, amount: () => now.share, load: url => { log.urls.push(url); return options.fail?.() ? Promise.reject(new Error('404')) : options.slow ? new Promise(ok => { waiting.push(() => ok(image())); }) : Promise.resolve(image()); } });
  const look = (tick, { eye = [200, -10, 200], yaw = 0, pitch = 0 } = {}) => { const n = log.draws.length; ridge.draw(gl, view(eye, yaw, pitch), projection(), tick); return log.draws.length - n; };
  return { gl, ridge, log, now, look, waiting, async ready() { look(0); await setImmediate(); look(1); return look(5000); } };
}
const map = (extra = {}) => setFarMap({ mapped: true, width: 400, height: 400, sheet: () => null, edge: new Uint8Array(8192), ...extra });
const quiet = async fn => { const was = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = was; } };

const CHECKS = {
  async 看不到不畫(mod) {
    map(); const s = stage(mod); for (const pitch of [-90, -60, -45, -35]) assert.equal(s.look(0, { pitch }), 0, `俯視 ${pitch}`); assert.deepEqual(s.log.urls, [], '俯視時一張圖都不抓');
    s.look(10); await setImmediate(); assert.equal(s.log.urls.length, 1, '第一次轉平視才抓'); s.look(20); assert.equal(s.look(5000), 1); assert.equal(s.look(5001, { pitch: -45 }), 0); assert.equal(s.look(5002, { pitch: 80 }), 0, '抬頭看天頂，地平線不在畫面'); assert.equal(s.look(5003, { pitch: 20 }), 1); assert.equal(s.log.urls.length, 1, '之後不再抓');
  },
  async 只有清單裡的圖(mod) {
    for (const name of ['prt_in', 'iz_dun04', 'yuno', 'hu_fild01', 've_fild01', 'toString', '', 'g8l_hub']) { map(); const s = stage(mod); s.now.map = name; s.look(0); await setImmediate(); assert.equal(s.look(5000), 0, name); assert.deepEqual(s.log.urls, [], name); assert.equal(mod.ridgeUrl(name), null, name); }
    assert.equal(mod.ridgeUrl('prt_fild08'), `/ro/client/gfx-bake/ridge/prt_fild08.webp?v=${RIDGES.prt_fild08[0]}`);
  },
  async 沒有地圖資料或洞穴(mod) { setFarMap({ mapped: false, width: 1e6, height: 1e6, sheet: () => null }); const s = stage(mod); s.look(0); await setImmediate(); assert.equal(s.look(5000), 0); assert.deepEqual(s.log.urls, []); map(); setSkyLook({ cave: true, glow: [0, 0, 0] }); s.look(0); assert.deepEqual(s.log.urls, []); setSkyLook(null); },
  async 平衡器(mod) { map(); const s = stage(mod); s.now.share = 0; s.look(0); assert.deepEqual(s.log.urls, [], '關著就不抓'); s.now.share = 1; assert.equal(await s.ready(), 1); assert.equal(s.log.draws.at(-1).uHaze[3], 1); s.now.share = 0.25; s.look(6000); assert.equal(s.log.draws.at(-1).uHaze[3], 0.25, '慢慢淡掉'); s.now.share = 0; assert.equal(s.look(6001), 0); s.now.share = 1; s.ridge.on = false; assert.equal(s.look(6002), 0, '測試頁的開關'); },
  async 浮出來(mod) { map(); const s = stage(mod); s.look(100000); await setImmediate(); s.look(100010); assert.equal(s.log.draws.length, 0, '第一格還是 0'); s.look(100610); assert.ok(Math.abs(s.log.draws.at(-1).uHaze[3] - 0.5) < 0.01, '1.2 秒浮出來，不是忽然出現'); s.look(110000); assert.equal(s.log.draws.at(-1).uHaze[3], 1); },
  async 霧(mod) { map(); const s = stage(mod); await s.ready(); const at = top => { setSkyAir({ rgb: [1, 1, 1], top }); const n = s.look(6000), a = n ? s.log.draws.at(-1).uHaze[3] : 0; setSkyAir(null); return a; }; assert.equal(at(0.12), 1); assert.ok(Math.abs(at(0.32) - 0.5) < 1e-6); assert.equal(at(0.52), 0, '大霧看不到山'); },
  async 換圖(mod) {
    map(); const s = stage(mod, { slow: true }); s.look(0); s.now.map = 'prt_fild01'; s.look(1); assert.equal(s.log.urls.length, 2); for (const go of s.waiting) go(); await setImmediate(); assert.equal(s.log.tex.size, 1, '上一張晚到的圖丟掉'); s.look(2); assert.equal(s.look(5000), 1); assert.equal(s.log.draws.at(-1).uEye[3], RIDGES.prt_fild01[1]);
    s.now.map = 'prt_in'; assert.equal(s.look(6000), 0); assert.equal(s.log.tex.size, 0, '離開就還給顯示卡');
  },
  async 抓不到(mod) { await quiet(async () => { map(); let bad = true; const s = stage(mod, { fail: () => bad }); s.look(0); await setImmediate(); assert.equal(s.look(1000), 0); s.look(59000); await setImmediate(); assert.equal(s.log.urls.length, 1, '一分鐘內不重抓'); bad = false; s.look(60001); await setImmediate(); assert.equal(s.log.urls.length, 2); s.look(60002); assert.equal(s.look(70000), 1); }); },
  async 編不過(mod) { await quiet(async () => { map(); const s = stage(mod, { broken: true }); s.look(0); await setImmediate(); assert.equal(s.look(5000), 0); assert.deepEqual(s.log.urls, []); s.ridge.warm(s.gl); }); },
  async 跟著玩家(mod) {
    map(); const s = stage(mod); await s.ready(); const r = RIDGES.prt_fild08[1], at = (x, z) => { s.look(6000, { eye: [x, -10, z] }); return s.log.draws.at(-1); };
    assert.deepEqual(at(200, 200).uEye.map(Math.round), [0, 0, r * r, r]); const corner = at(20, 30).uEye; assert.deepEqual(corner.slice(0, 2).map(Math.round), [-180, -170], '離圖中央多少'); assert.ok(Math.abs(corner[2] - (r * r - 180 ** 2 - 170 ** 2)) < 100); assert.deepEqual(at(20, 30).uMap.map(Math.round), [20, 30, 400, 400]);
    const out = at(-900, -900).uEye; assert.ok(out[2] > 0 && Math.hypot(out[0], out[1]) <= 0.9501 * r, '鏡頭跑出圈外也不會開根號變負');
  },
  async 只畫那一條(mod) {
    for (const P of [projection(), projection(60, 2.2)]) { const row = (v, m) => { const b = v / P[5], up = [-1, 0, 1].map(u => { const a = u / P[0]; return (m[6] - m[4] * a - m[5] * b) / Math.hypot(a, b, 1); }); return [Math.min(...up), Math.max(...up)]; };
    for (const pitch of [-20, -10, 0, 10, 25]) { const m = view([200, -10, 200], 30, pitch), band = mod.ridgeBand(m, P, 0.15); assert.ok(band, `${pitch}`); assert.ok(band[1] - band[0] < 1.1, `${pitch} 只占一條`); for (let v = -1; v <= 1; v += 0.01) { const [lo, hi] = row(v, m); if (lo < 0.15 && hi > -0.01) assert.ok(v >= band[0] - 1e-6 && v <= band[1] + 1e-6, `${pitch}：第 ${v} 列有山卻沒畫到`); } } }
    assert.equal(mod.ridgeBand(view([200, -10, 200], 0, -50), projection(), 0.3), null);
  },
  async 水邊(mod) {
    const edge = new Uint8Array(8192), wet = (x, z) => { edge[(z * 64 + x) * 2] = 255; }; for (let z = 20; z < 44; z++) wet(63, z); wet(30, 0); const out = mod.shoreMap(edge), east = z => out[z * 64 + 63];
    assert.equal(east(30), 255); for (let z = 44; z < 54; z++) assert.ok(east(z) < east(z - 1) && east(z - 1) - east(z) < 30, `第 ${z} 格慢慢降，不是一刀切`); assert.equal(east(55), 0, '遠一點就完整'); assert.equal(east(9), 0); assert.equal(out[33], 64, '小河口只讓三格'); assert.equal(out[34], 0);
    const corner = new Uint8Array(8192); corner[0] = 255; const c = mod.shoreMap(corner); assert.ok(c[1] > 0 && c[1] === c[64], '轉角兩邊都讓');
    map({ edge }); const s = stage(mod); await s.ready(); assert.equal(s.log.tex.size, 2); s.look(7000); assert.equal(s.log.tex.size, 2, '同一張圖只算一次'); s.now.map = 'prt_in'; s.look(7001); assert.equal(s.log.tex.size, 0);
  },
  async 矮山只畫矮的一條(mod) { map(); const s = stage(mod); await s.ready(); const [lo, hi] = s.log.draws.at(-1).uBand, top = RIDGES.prt_fild08[2] * projection()[5]; assert.ok(RIDGES.prt_fild08[2] < 0.1 && hi >= top && hi < top + 0.08 && lo > -0.1, `${lo}～${hi}，山頂在 ${top}`); },
  async 還回去(mod) { map(); const s = stage(mod); await s.ready(); assert.equal(s.log.mask, true); assert.deepEqual(s.log.blend, ['SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA']); const d = s.log.draws.at(-1); assert.equal(d.mask, false); assert.deepEqual(d.blend, ['SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA', 'ZERO', 'ONE'], '畫布的透明度不能動'); },
  async 暖機(mod) { map(); const s = stage(mod); s.ridge.warm(s.gl); assert.equal(s.log.draws.length, 1); assert.deepEqual(s.log.draws[0].view, [-2, -2, 1, 1], '畫在畫面外'); assert.deepEqual(s.log.view, [0, 0, 393, 852], '視埠還回去'); s.ridge.warm(s.gl); assert.equal(s.log.draws.length, 1, '只暖一次'); assert.deepEqual(s.log.urls, [], '暖機不抓圖'); },
  async 換環境(mod) { map(); const s = stage(mod); await s.ready(); s.log.tex.clear(); s.ridge.contextRestored(); s.look(7000); await setImmediate(); s.look(7001); assert.equal(s.look(9000), 1); assert.equal(s.log.urls.length, 2); },
  async 開關(mod) { const box = new Map(), store = { getItem: k => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) }; assert.equal(mod.ridgeChoice('', store), 'new'); assert.equal(mod.ridgeChoice('?ridge=old', store), 'old'); assert.equal(mod.ridgeChoice('', store), 'old', '記在這支裝置上'); assert.equal(mod.ridgeChoice('?ridge=x', store), 'old'); assert.equal(mod.ridgeChoice('?ridge=new', store), 'new'); assert.equal(skyChoice('', store), 'new', '和天空的開關分開'); },
};
for (const [name, check] of Object.entries(CHECKS)) void test(`遠山：${name}`, async () => check(await load()));

for (const [name, from, to, rule] of [
  ['俯視也抓', 'if (!band || !ready(gl)) return;', 'if (!ready(gl)) return;', '看不到不畫'],
  ['清單外也畫', 'if (!(share > 0)) return;', '', '只有清單裡的圖'],
  ['原型鍵當成地圖', '(Object.hasOwn(RIDGES, map) ?', '(RIDGES[map] ?', '只有清單裡的圖'],
  ['沒地圖資料照畫', '!land.mapped || cave', 'cave', '沒有地圖資料或洞穴'],
  ['洞穴照畫', '!land.mapped || cave', '!land.mapped', '沒有地圖資料或洞穴'],
  ['不問平衡器', 'row ? amount() : 0', 'row ? 1 : 0', '平衡器'],
  ['測試頁關不掉', 'this.on && row ? amount()', 'row ? amount()', '平衡器'],
  ['收的時候直接消失', 'const alpha = share *', 'const alpha =', '平衡器'],
  ['忽然出現', 'Math.min(1, Math.max(0, (tick - from) / RIDGE.first))', '1', '浮出來'],
  ['大霧照樣看得到', ' * (1 - Math.min(1, Math.max(0, (top - AIR.top) / AIR.fogTop)))', '', '霧'],
  ['換圖不收', 'if (name !== own) { drop(gl); own = name; }', 'own = name;', '換圖'],
  ['晚到的蓋上去', 'if (mine !== ticket || gl.isContextLost?.())', 'if (gl.isContextLost?.())', '換圖'],
  ['失敗每格重抓', 'asked = null; missed = tick;', 'asked = null;', '抓不到'],
  ['失敗就不再抓', 'asked = null; missed = tick;', 'missed = tick;', '抓不到'],
  ['編不過還一直試', 'failed = true;', '', '編不過'],
  ['不跟著玩家', 'let ox = x - land.width / 2, oz = z - land.height / 2;', 'let ox = 0, oz = 0;', '跟著玩家'],
  ['跑出圈外不管', 'if (out > 1) { ox /= out; oz /= out; }', '', '跟著玩家'],
  ['只看畫面正中間那一點', 'side = [-1, 0, 1].map', 'side = [0].map', '只畫那一條'],
  ['整個畫面都畫', '[Math.max(-1, from - 2 / n), Math.min(1, to + 2 / n)]', '[-1, 1]', '只畫那一條'],
  ['水邊一刀切', '(1 - Math.abs(d) / (wide + 1))', '(d === 0 ? 1 : 0)', '水邊'],
  ['小河口也讓一大片', 'Math.min(RIDGE.reach, Math.max(3, run))', 'RIDGE.reach', '水邊'],
  ['水邊的圖沒還', 'for (const t of [tex, shore])', 'for (const t of [tex])', '水邊'],
  ['矮山也畫滿', 'row[2] / Math.max', 'RIDGE.high / Math.max', '矮山只畫矮的一條'],
  ['混色沒還', "gl.depthMask(true); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);", 'gl.depthMask(true);', '還回去'],
  ['深度沒還', 'gl.depthMask(true); ', '', '還回去'],
  ['暖機畫在畫面上', 'gl.viewport(-2, -2, 1, 1);', '', '暖機'],
  ['每格都暖', 'if (primed || !this.on', 'if (!this.on', '暖機'],
  ['換環境還用舊的圖', 'at = vao = tex = shore = coast = asked = null;', 'at = vao = null;', '換環境'],
  ['開關沒記住', "store.setItem('g8l-ridge', q);", ';', '開關'],
]) void test(`變異 ${name} 必須紅`, async () => { const mod = await load(from, to); await assert.rejects(async () => CHECKS[rule](mod), error => error instanceof assert.AssertionError || error instanceof TypeError, `${name} 沒被抓到`); });

void test('清單：每張都有雜湊與夠大的圈子；剔除的不在；平衡器第 3 級起關', () => {
  assert.ok(Object.keys(RIDGES).length > 100); for (const [name, [hash, r, high]] of Object.entries(RIDGES)) { assert.match(hash, /^[0-9a-f]{12}$/, name); assert.ok(r >= 250 && r < 1600, name); assert.ok(high > 0 && high <= 0.15, name); }
  for (const gone of ['hu_fild01', 've_fild01', 'einbech', 'yuno_fild06', 'moc_fild18', 'mjolnir_08']) assert.ok(!Object.hasOwn(RIDGES, gone), gone); assert.deepEqual(KNOBS.ridge, [1, 1, 1, 0, 0]);
});
void test('接線：沉浸畫完天空才畫，水裡、一般俯視都不畫；?sky=old 或 ?ridge=old 整套不建；天空自己的著色器沒動', () => {
  const text = read('odin-cinema-stage.mjs'); assert.ok(text.includes("ridge = far && ridgeChoice() === 'new' ? createRidge({ map, amount: () => amount('ridge') }) : null")); assert.ok(text.includes('far ? fog : null); if (director().on()) ridge?.draw(gl, modelView, projection, tick); }')); assert.ok(text.includes('if (ownSky) /*')); assert.ok(text.includes('skyDome.warm(gl); ridge?.warm(gl);')); assert.ok(text.includes('skyDome.contextRestored(); ridge?.contextRestored();'));
  assert.ok(read('odin-hunt-stage.mjs').includes("map: () => String(MapRenderer.currentMap ?? '').replace(")); assert.ok(FAR.reach > 0); assert.ok(!read('odin-sky.mjs').includes('uStrip'));
});
