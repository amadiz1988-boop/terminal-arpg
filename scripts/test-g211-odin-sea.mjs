// G8L-211 海面（odin-sea*.mjs；使用者 12/25 看過 ocean.mp4、storm.mp4 樣片）。純規則＋拿 Legacy 真的原文驗著色器錨點＋假 gl 走一次進圖、每格、離圖。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { modelGlslFill } from './gen-odin-rbl-bundle.mjs';
import { KNOBS } from '../ops/ro-stack/dashboard/odin-balance.mjs';
import * as G from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { worldModels } from '../ops/ro-stack/dashboard/odin-gfx-world-glsl.mjs';
import { SEA_SEE, createChunks, cutPosted, seesBall } from '../ops/ro-stack/dashboard/odin-map-chunks.mjs';
import { AT, COUNT, bedCode, injectBoats, seaCode, shoreCode, splashCode } from '../ops/ro-stack/dashboard/odin-sea-glsl.mjs';
import { BOAT, WRAP, bigWave, createBoat, createWaves, ease, heightAt, onBoat, rise, seaState, stormSize } from '../ops/ro-stack/dashboard/odin-sea-swell.mjs';
import { SEAS, installSea, seaBalls, seaChoice, seaMaps, seaPit } from '../ops/ro-stack/dashboard/odin-sea.mjs';
import { CAUSTIC, readWater, waterUrl } from '../ops/ro-stack/dashboard/odin-water-pack.mjs';

const store = (v = null) => ({ v, getItem() { return this.v; }, setItem(_, x) { this.v = x; } }), near = (a, b, e, why) => assert.ok(Math.abs(a - b) <= e, `${why ?? ''} ${a} vs ${b}`);
const came = [0.952, 0.305], at = (waves, S, t) => { waves.step(S, t); return waves; }; // 艾爾貝塔：浪從哪邊來
// 兩艘船：綁在碼頭、離岸拋錨（位置與大小同艾爾貝塔的素材包）
const SHIPS = [{ at: [208, 218], along: [1, 0], half: [12, 5], dock: -1, gap: 5, loose: 0, open: 0.45 }, { at: [260.5, 72], along: [0.6, 0.8], half: [12, 5], dock: 1, gap: 30, loose: 1, open: 1 }];

test('開關：預設關；?sea=new、?sea=mild 打開並記住；?sea=old 退回原廠水；網址寫錯不算數', () => {
  const s = store(); assert.equal(seaChoice('', s), 'old'); assert.equal(seaChoice('?sea=new', s), 'new'); assert.equal(seaChoice('', s), 'new', 'remembered'); assert.equal(seaChoice('?sea=mild', s), 'mild'); assert.equal(seaChoice('?sea=typo', s), 'mild'); assert.equal(seaChoice('?sea=old', s), 'old'); assert.equal(seaChoice('', s), 'old');
  assert.equal(seaChoice('?sea=new', { getItem() { throw new Error('private'); }, setItem() { throw new Error('private'); } }), 'new', '無痕視窗：只照網址');
});

// ---- 長浪與船 ----
test('海況跟著風連續變：風每變一點，海面每一點只變一點點；晴天沒有長浪；1800 秒歸零接得起來', () => {
  const a = createWaves(came), b = createWaves(came); for (let w = 0; w < 1; w += 0.01) { at(a, seaState(w, 1), 100); at(b, seaState(w + 0.01, 1), 100); for (const [x, z] of [[230, 200], [250, 90], [12, 270]]) near(heightAt(a, x, z), heightAt(b, x, z), 0.35, `風 ${w.toFixed(2)}`); }
  assert.equal(bigWave(seaState(0.25, 1)), 0); assert.ok(seaState(0.45, 1) > 0.1 && seaState(0.6, 1) < 0.5 && seaState(1, 1) > 0.7); assert.equal(stormSize('rain', 0.9), 1);
  { let n = 0; for (let i = 0; i < 400; i++) n += seaState(1, stormSize('storm', i / 400)) === 1; assert.equal(n / 400, 0.25, '四場暴風雨約一場颱風'); } assert.ok(seaState(1, stormSize('storm', 0.9)) < 0.8);
  for (const S of [0.4, 1]) near(heightAt(at(a, S, 0), 230, 200), heightAt(at(b, S, WRAP), 230, 200), 1e-6);
  for (const S of [0.78, 1]) { at(a, S, 0); const k = [...a].reduce((p, q) => (q.w[3] > p.w[3] ? q : p)); assert.ok(k.period >= 8 && k.period <= 12, `最大那條浪 ${k.period} 秒一個`); }
  assert.equal(rise(0.06), 0); for (let S = 0; S < 1; S += 0.01) near(rise(S), rise(S + 0.01), 0.02);
  near(ease(0, 1, 75), 1 - 1 / Math.E, 1e-9); assert.equal(ease(0.4, 1, -5), 0.4, '時鐘倒退：不動');
});
test('船：升降與左右搖有上限；綁著的那一側動得比外側少；登船板在碼頭上的那一頭不動；甲板有人就停住；慢慢搖不抖', () => {
  const waves = createWaves(came), h = (x, z) => heightAt(waves, x, z);
  for (const s of SHIPS) {
    const o = createBoat(s), q = new Float32Array(8), k = s.loose ? 1 : 0; let dock = 0, sea = 0, turns = 0, dir = 0, was = 0;
    for (let t = 0; t < 300; t += 1 / 30) {
      waves.step(1, t); o.step(1 / 30, h, 1, 1); o.pack(q, 0); const nx = -q[5], nz = q[4], side = d => { const x = s.at[0] + nx * s.half[1] * d * s.dock, z = s.at[1] + nz * s.half[1] * d * s.dock; return Math.abs(onBoat(q, x, 4.8, z, 0)[1] - 4.8 - q[2]); };
      dock = Math.max(dock, side(1)); sea = Math.max(sea, side(-1)); assert.ok(Math.abs(o.now.heave) <= BOAT.heave[k] + BOAT.sink + 1e-6 && Math.abs(o.now.roll) <= BOAT.roll[k] + 1e-6 && Math.abs(o.now.pitch) <= BOAT.pitch[k] + 1e-6);
      if (o.tied) { const e = (s.half[1] + s.gap) * s.dock, P = [s.at[0] + nx * e, 4.8, s.at[1] + nz * e]; onBoat(q, ...P, 0).forEach((c, i) => near(c, P[i], 1e-4, '登船板')); }
      const d = Math.sign(o.now.heave - was); if (t > 5 && d && dir && d !== dir) turns++; dir = d || dir; was = o.now.heave;
    }
    if (o.tied) assert.ok(dock < 0.75 * sea, `${dock} ${sea}`); assert.ok(2 * 295 / turns > 4.5, `平均 ${2 * 295 / turns} 秒一上一下`);
    for (let t = 0; t < 40; t += 1 / 30) o.step(1 / 30, h, 1, 0); near(o.now.heave, 0, 0.02); near(o.now.roll, 0, 0.1); assert.ok(o.has(...s.at)); assert.ok(!o.has(s.at[0] + 40, s.at[1]));
  }
});

// ---- 海邊的地面分四類（背景執行緒切地圖時）----
const sandMap = () => { // 40×40 片，往下為正、水面 +1：左邊是陸地，中間一條淺水，再過去慢慢深
  const N = 40, mesh = [], index = [], floor = x => (x < 8 ? -2 : x < 12 ? 1.2 : x < 15 ? 3 : 9.6);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { const at0 = mesh.length / 12; for (const [a, b] of [[0, 0], [1, 0], [1, 1], [1, 1], [0, 1], [0, 0]]) mesh.push(2 * (x + a), floor(x + a), 2 * (z + b), 0, -1, 0, 0, 0, 0, 0, 0, 0); for (let i = 0; i < 6; i++) index.push(at0 + i); }
  return { N, msg: () => ({ type: 'MAP_GROUND', data: { width: N, height: N, mesh: new Float32Array(mesh), index: new Uint32Array(index), waterMesh: new Float32Array(0) } }) };
};
const cellsOf = ({ mesh: m, chunks: c }, from = () => 0, to = null) => { const out = []; for (let r = 0; r < c.box.length / 6; r++) for (let j = from(r) || c.runs[r * 2], end = to ? to(r) : c.runs[r * 2 + 2]; j < end; j += 6) { let x = Infinity, z = Infinity; for (let i = 0; i < 6; i++) { const v = (c.runs[r * 2 + 1] + c.rel[j + i]) * 12; x = Math.min(x, m[v]); z = Math.min(z, m[v + 2]); } out.push(z / 2 * 40 + x / 2); } return out.sort((p, q) => p - q); };
test('海邊的地面分四類：一般、岸邊（水線經過的那一片，有沙灘再加離水四片內的沙）、便宜的海底（整片都在水下）、不送；每一面都還在，沒有海的圖不多一份', () => {
  const { N, msg } = sandMap(), all = [...Array(N * N).keys()], dry = msg(), sand = msg(), rock = msg(), kinds = d => [0, 1, 2, 3].map(k => cellsOf(d, r => (k ? d.chunks.sea[r * 3 + k - 1] : 0), k === 3 ? null : r => d.chunks.sea[r * 3 + k])), at = (a, b) => all.filter(k => k % N >= a && k % N < b);
  cutPosted(dry); cutPosted(sand, { level: -1, depthK: 1, surf: 1, boat: null }); cutPosted(rock, { level: -1, depthK: 1, surf: 0, boat: null }); assert.equal(dry.data.chunks.sea, undefined); assert.deepEqual(cellsOf(dry.data), all); assert.deepEqual(cellsOf(sand.data), all, '只是換了先後');
  assert.deepEqual(kinds(sand.data), [at(0, 3), at(3, 8), at(8, 16), at(16, N)], '離水四片內的沙＋水線那一片／水下看得到一點的（連隔壁那一圈）／深海'); assert.deepEqual(kinds(rock.data), [at(0, 7), at(7, 8), at(8, 16), at(16, N)], '沒有沙灘的圖：陸地都照舊'); assert.ok(SEA_SEE > 3.5, '著色器在 3.5 就全不透明，其餘留給壓縮誤差');
});
test('海面整片接手前後：地面一筆畫到哪、岸邊疊哪一截、便宜的海底哪一截；太陽的影子圖永遠整份；換過鏡頭問的是剛剛那一個', () => {
  const { msg } = sandMap(), g = msg(); cutPosted(g, { level: -1, depthK: 1, surf: 1, boat: null }); const { mesh, chunks: cut } = g.data, L = [], sent = []; let bound = null;
  const gl = { ELEMENT_ARRAY_BUFFER: 1, TRIANGLES: 2, UNSIGNED_INT: 3, DYNAMIC_DRAW: 4, createBuffer: () => ({}), bindBuffer(_, b) { bound = b; }, bufferData(_, list, __, from, n) { bound.list = list.slice(from, from + n); }, drawElements(_, n, __, at) { L.push([...bound.list.subarray(at / 4, at / 4 + n)]); }, deleteBuffer: b => sent.push(b) }, c = createChunks(cut);
  const view = Float32Array.from([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, -40, 40, -200, 1]), proj = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -2, 0]), sun = Float32Array.from([1 / 50, 0, 0, 0, 0, 1 / 50, 0, 0, 0, 0, -0.01, 0, 0, 0, 0, 1]);
  const columns = list => [...new Set(Array.from({ length: list.length / 6 }, (_, i) => Math.min(...list.slice(i * 6, i * 6 + 6).map(v => mesh[v * 12])) / 2))].sort((a, b) => a - b), span = (a, b) => Array.from({ length: b - a }, (_, i) => a + i), main = p => { L.length = 0; c.draw(gl, c.pick(gl, view, p)); return columns(L[0]); }, part = k => { L.length = 0; return c.sea(gl, k) ? columns(L[0]) : []; };
  assert.deepEqual(main(proj), span(0, 40), '還在淡進淡出：海底照原樣'); assert.deepEqual(part('shore'), span(3, 16), '看得到一點的海底也要疊水的顏色'); assert.deepEqual(part('bed'), []);
  c.dry(true); assert.deepEqual(main(proj), span(0, 8)); assert.deepEqual(part('shore'), span(3, 8)); assert.deepEqual(part('bed'), span(8, 16)); L.length = 0; assert.ok(c.sea(gl, 'bed', false) > 0); assert.equal(L.length, 0, '只問有沒有：不畫');
  assert.deepEqual(main(sun), span(0, 40), '從太陽看、從正上方照小照片：整份'); assert.deepEqual(part('bed'), span(8, 16), '問的還是畫面那一個鏡頭'); c.dry(false); assert.deepEqual(main(proj), span(0, 40)); c.free(gl); assert.equal(sent.length, 2, '畫面一份、正交一份');
});

// ---- 看得到海嗎 ----
test('看得到海嗎：水面的塊各一顆球；貼著圖邊的往外接到海平線；背對海＝看不到', () => {
  const box = new Float32Array([0, 0, 0, 32, 1, 32, 100, 0, 100, 132, 1, 132]), balls = seaBalls(box, [280, 280], -8.6); assert.ok(balls.length > 8, '左上角那塊往外接'); assert.ok(balls.some(b => b[0] < -1000)); assert.ok(balls.every(b => b[1] === 8.6)); assert.equal(seaBalls(box.subarray(6), [280, 280], -8.6).length, 1, '圖中間的水塘不往外接');
  const look = deg => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), e = [116, -10, 60]; return Float32Array.from([c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, -(c * e[0] - s * e[2]), -e[1], -(s * e[0] + c * e[2]), 1]); }, pr = Float32Array.from([2, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -2, 0]);
  const hit = deg => { const see = seesBall(look(deg), pr); return seaBalls(box.subarray(6), [280, 280], -8.6).some(b => see(...b)); }; assert.notEqual(hit(0), hit(180), '一個方向看得到、轉過身就看不到');
});

// ---- 著色器 ----
const vendor = async (file, fill = s => s) => (await import(`data:text/javascript;base64,${Buffer.from(fill(readFileSync(new URL(`../ops/ro-stack/dashboard/vendor/rbl/Renderer/${file}`, import.meta.url), 'utf8'))).toString('base64')}`)).default;
const model = n => [`Effects/Shaders/GLSL/Models.${n}.raw.js`, s => modelGlslFill(`Renderer/Effects/Shaders/GLSL/Models.${n}.raw.js`, s)];
const samplers = fs => [...fs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?[iu]?sampler\w+\s+([^;]+);/g)].reduce((n, m) => n + m[1].split(',').reduce((k, v) => k + Number(/\[\s*(\d+)\s*\]/.exec(v)?.[1] ?? 1), 0), 0);
test('很深的黑底：水面每一塊往外多一格、靠著圖邊的一直鋪到海平線，陸地那一側的圖外沒有；比最深的浪谷還低', () => {
  const box = new Float32Array([32, 0, 32, 64, 1, 64, 232, 0, 100, 272, 1, 132]), p = seaPit(box, [280, 280], -8.6), at = i => { const q = p.subarray(i * 18, i * 18 + 18), x = [0, 3, 6, 9, 12, 15].map(k => q[k]), z = [2, 5, 8, 11, 14, 17].map(k => q[k]); return [Math.min(...x), Math.min(...z), Math.max(...x), Math.max(...z)]; };
  assert.equal(p.length, 36); assert.deepEqual(at(0), [31, 31, 65, 65]); assert.deepEqual(at(1), [231, 99, 1580, 133]); for (let i = 1; i < p.length; i += 3) assert.ok(Math.abs(p[i] - 20.6) < 1e-5); assert.ok(bedCode()[0].includes('d > 11.0 ? 0.0'), '黑底不加霧'); assert.ok(!seaCode({ surf: 1 })[1].includes('black'));
});
test('著色器：手機一支最多 16 張圖；船接得上模型（有沒有光影包都行）；組出來的字串沒有漏字；水底、沙灘的位置和地面同一條式子', async () => {
  const [gVs, mVs, mFs] = await Promise.all([vendor('Map/Ground.vs.raw.js'), vendor(...model('vs')), vendor(...model('fs'))]), models = { vs: G.injectModelsVs(mVs), fs: G.injectModels(mFs) };
  for (const S of [models, worldModels(models)]) { const v = injectBoats(S.vs, -8.6); assert.ok(v); assert.ok(v.includes('uniform vec4 uG211Boat[16]')); assert.ok(!/undefined|NaN/.test(v)); } assert.equal(injectBoats('unknown', 0), null);
  const place = /gl_Position\s*=\s*(uProjectionMat[^;]+);/.exec(gVs)[1]; for (const [v, f] of [bedCode(), shoreCode(0), shoreCode(1)]) { assert.ok(v.includes(place), '兩支程式算出來的深度要一樣'); assert.ok(!/undefined|NaN/.test(v + f)); assert.ok(samplers(f) <= 16 + 13, '宣告了沒用到的不算'); assert.ok(!f.includes('discard'), '有 discard 手機就不能先挑掉看不到的點'); }
  for (const tier of [0, 1]) for (const surf of [0, 1]) for (const [rain, gale] of [[0, 0], [0, 1], [1, 1]]) { const [v, f] = seaCode({ tier, surf, rain, gale }); assert.ok(!/undefined|NaN/.test(v + f)); assert.ok(samplers(f) <= 16 && samplers(v + f) <= 32); assert.ok(v.includes(`U[${COUNT}]`)); } for (const s of splashCode()) assert.ok(!/undefined|NaN/.test(s));
});
test('素材：每個檔兩種（手機、電腦）各自的內容碼；背景執行緒拿到的小表就是這幾張圖', () => {
  for (const e of [...Object.values(SEAS), CAUSTIC]) { assert.match(waterUrl(e, true), /gfx-bake\/[\w-]+\.bin\?v=[0-9a-f]{12}$/); assert.match(waterUrl(e, false), /-pc\.bin\?v=[0-9a-f]{12}$/); }
  assert.deepEqual(Object.keys(seaMaps()), Object.keys(SEAS)); assert.deepEqual(Object.keys(seaMaps().alberta), ['level', 'depthK', 'surf', 'boat']); assert.ok(SEAS.alberta.boat.test('BG\\al-ship1.bmp')); assert.ok(!SEAS.alberta.boat.test('al-shipyard.bmp'));
});

// ---- 進圖、每格、離圖（假 gl 記帳）----
const block = 4 * 4 * 2, sheet = (name, n = 1) => ({ name, w: 4, h: 4, n, levels: 1, block: 0, ch: 2, repeat: 1, aniso: 1 });
function packOf(data, sheets) { const h = Buffer.from(JSON.stringify({ v: 1, data, sheets })), from = Math.ceil((4 + h.length) / 16) * 16, b = Buffer.alloc(from + sheets.reduce((n, s) => n + block * s.n, 0), 1); b.writeUInt32LE(h.length); h.copy(b, 4); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }
const PACK = { sea: packOf(null, [sheet('waves', 2), sheet('height', 2), sheet('chop', 2), ...['foam', 'gust', 'splash', 'marble', 'drop'].map(n => sheet(n))]), 'sea-alberta': packOf({ came, top: 4.6, size: [280, 280], ships: SHIPS, walls: [] }, ['shore', 'mirror', 'tone', 'open'].map(n => sheet(n))), 'sea-cmd_fild04': packOf({ came: [0.008, -1], top: 2, size: [400, 400], ships: [], walls: [] }, ['shore', 'mirror', 'tone', 'open'].map(n => sheet(n))), 'water-caustic': packOf(null, [sheet('caustic', 2)]), 'sea-storm': packOf(null, ['spray', 'grain', 'plume'].map(n => sheet(n))) };
const names = text => [...new Set([...text.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?\w+\s+([^;]+);/g)].flatMap(m => m[1].split(',').map(v => v.trim())))];
function ledger() { // 建了幾個、刪了幾個；每次畫的時候用哪支程式
  const live = new Map(), calls = [], masks = [], on = new Set(['BLEND', 'DEPTH_TEST', 'CULL_FACE']), make = k => () => { const o = { k, text: '' }; live.set(o, k); return o; }, drop = o => { live.delete(o); }; let using = null, mask = true; // masks：每次畫的那一刻寫不寫深度
  const base = { canvas: { width: 390, height: 844 }, getExtension: () => null, getParameter: k => (k === 'VIEWPORT' ? [0, 0, 390, 844] : k === 'DEPTH_WRITEMASK' ? true : null), isEnabled: k => on.has(k), getAttribLocation: () => 0, getError: () => 0,
    shaderSource: (s, t) => { s.text = t; }, attachShader: (p, s) => { p.text += s.text; }, getProgramParameter: (p, k) => (k === 'ACTIVE_UNIFORMS' ? names(p.text).length : !p.text.includes('BROKEN')), getProgramInfoLog: () => 'broken', getActiveUniform: (p, i) => ({ name: names(p.text)[i].replace(/\[.*\]/, '[0]') }), getUniformLocation: (p, n) => (p.text.includes(n.replace('[0]', '')) ? { n: n.replace('[0]', ''), p } : null), deleteShader: drop };
  for (const k of ['Texture', 'Buffer', 'Framebuffer', 'VertexArray', 'Program', 'Shader']) { base[`create${k}`] = make(k); base[`delete${k}`] = drop; }
  const gl = new Proxy(base, { get: (o, k) => (k in o ? o[k] : typeof k !== 'string' ? undefined : /^[A-Z0-9_]+$/.test(k) ? k : (...a) => { if (k === 'useProgram') using = a[0]; if (k === 'depthMask') mask = a[0]; if (/^draw/.test(k)) masks.push(mask); if (k === 'enable') on.add(a[0]); if (k === 'disable') on.delete(a[0]); if (/^uniform/.test(k) && a[0] && a[0].p !== using) throw new Error(`${a[0].n} 送錯程式`); calls.push([k, ...a.map(v => (ArrayBuffer.isView(v) ? v.slice() : v)), using]); }), set: (o, k, v) => { o[k] = v; return true; } });
  return { gl, live, calls, masks, on, kinds: () => [...live.values()].filter(k => k !== 'Shader').sort().join() };
}
const until = async (ok, n = 4000) => { for (; n-- && !ok();) await new Promise(r => setTimeout(r, 1)); assert.ok(ok(), 'in time'); };
const CLEAR = { climate: 'coast', weather: { kind: 'clear', prevKind: 'clear', blend: 1, segment: 7, wind: 0.25, rain: 0, fog: 0 }, tod: { night: 0 } }, STORM = { climate: 'coast', weather: { kind: 'storm', prevKind: 'rain', blend: 1, segment: 8, wind: 1, rain: 1.6, fog: 0.25 }, tod: { night: 0 } };
const DOWN = Float32Array.from([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, -140, 140, -60, 1]), UP = Float32Array.from([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -140, -140, 5000, 1]), PR = Float32Array.from([2, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -2, 0]); // 正上方往下看（看得到海）、往天上看（看不到）
function game(map = 'alberta', { packs = PACK, amount = { sea: 1 }, people = [], dark, touch, rough, near = {}, later = false, ...manners } = {}) { // later：原廠水那 32 張先不給（odin-map-textures.mjs packedWater），give() 才到； touch：畫人的那一次多做什麼；rough、manners：第二批（?sea=new）；near：鏡頭裡有幾個岸邊（shore）、便宜的海底（bed）的編號
  const L = ledger(), log = [], urls = [], state = { sky: true, wind: true }, set = { mode: 'std', level: 1, env: CLEAR, view: DOWN }, dry = [], lands = [], fog = { use: false, exist: false, color: [0.6, 0.7, 0.8], near: 1, far: 2 };
  const asks = [], o = { Water: { full: !later, init() {}, render: () => log.push('vendor water'), g8lFull() { return this.full; }, g8lFill(gl, images) { assert.equal(images, 'pictures'); this.full = true; log.push('fill'); } }, EntityManager: { forEach: f => { for (const e of people) if (f(e) === false) return; }, render: (...a) => { log.push(a[4] ? 'effects of people' : `people ${people.filter(e => !e.culled).map(e => e.name).join('')}`); touch?.(L.gl); } }, EffectManager: { render: (...a) => log.push(a[5] ? 'effects under' : 'effects') }, PostProcess: { prepare: () => log.push('clear') }, Altitude: { getCellHeight: (x, y) => people.find(e => e.position[0] === x && e.position[1] === y)?.position[2] ?? 0 }, Ground: { g8lMesh: { vertices: {}, chunks: { dry: v => dry.push(v), sea: (gl, part, draw = true) => { if (near[part] && draw) gl.drawElements('TRIANGLES', near[part], 'UNSIGNED_INT', 0); return near[part] ?? 0; } } }, render(...a) { log.push(a[2][15] === 1 ? 'photo' : 'ground'); lands.push(a); return 'land'; } } };
  const sea = installSea({ gl: L.gl, ...o, amount: k => amount[k] ?? 1, mode: () => set.mode, dark, rough, spare: (name, done) => asks.push({ name, give: () => done('pictures') }), ...manners, fetch: async url => { urls.push(url); const name = /gfx-bake\/([\w-]+?)(-pc)?\.bin/.exec(url)[1]; if (!packs[name]) return { ok: false, status: 404 }; return new Response(gzipSync(new Uint8Array(packs[name]))); } }); sea.hook();
  const program = (kind, text) => { const p = L.gl.createProgram(); L.live.delete(p); p.text = text; sea.compiled(p, kind); return p; }, programs = {}; let t = 1e6;
  const enter = () => { sea.enter(map); programs.models = program('models', 'uniform vec4 uG211Boat[16];'); o.Water.init(L.gl, { images: later ? { later } : [], g8lChunks: { box: new Float32Array([100, 0, 40, 180, 1, 100]) } }); };
  const frame = (ms = 16) => { t += ms; log.length = L.calls.length = 0; o.PostProcess.prepare(); sea.step({ modelView: set.view, projection: PR, fog, env: set.env, state, level: set.level, t, programs }); assert.equal(o.Ground.render(L.gl, set.view, PR, 'normal', fog, 'light'), 'land'); o.EffectManager.render(L.gl, 0, 0, 0, t, true); L.calls.push(['-- people']); o.EntityManager.render(L.gl, 0, 0, 0, false); o.Water.render(); o.EffectManager.render(L.gl, 0, 0, 0, t, false); o.EntityManager.render(L.gl, 0, 0, 0, true); return sea.diagnostics(); };
  return { ...L, ...o, sea, log, urls, asks, state, set, amount, dry, lands, near, fog, programs, enter, frame, draws: () => L.calls.filter(c => /^draw/.test(c[0])), advance: ms => { t += ms; } };
}
const ready = async g => { await until(() => { g.frame(); return !g.sea.busy(); }); for (let i = 0; i < 8; i++) g.frame(); };
const VENDOR = ['clear', 'ground', 'effects under', 'people ', 'vendor water', 'effects', 'effects of people'], OURS = VENDOR.filter(v => v !== 'vendor water');

test('進圖 → 平靜 → 暴風雨 → 看不到海 → 第 3 級 → 離圖：海在人物之前畫；看不到＝一筆都不畫；退回原廠時海底先回來、兩種水交疊兩秒半慢慢淡；東西全部放掉', async () => {
  const g = game(); assert.equal(g.kinds(), '', '還沒到海邊：什麼都沒有'); g.enter(); assert.equal(g.sea.kind, undefined, '地面用原本那支，不必多編一份'); assert.deepEqual(g.sea.scene, { sway: [] }); assert.deepEqual(g.sea.boat, { wait: true }); assert.equal(g.sea.busy(), true); g.frame(); assert.deepEqual(g.log, VENDOR, '素材還沒到：照原廠'); await ready(g); assert.equal(g.urls.length, 3);
  let d = g.frame(); assert.deepEqual(g.log, OURS); assert.equal(d.live, true); assert.ok(d.S < 0.06, '晴天＝平靜那一支'); assert.equal(d.waiting, 0); assert.deepEqual(g.dry, [true]); assert.equal(g.sea.boat.at(210, 217), 0); assert.equal(g.sea.boat.at(20, 20), -1, '別的東西用到船的貼圖：不跟著搖');
  assert.equal(g.draws().length, 1, '平靜＝一筆'); assert.ok(g.calls.findIndex(c => c[0] === 'drawElements') > g.calls.findIndex(c => c[0] === '-- people')); assert.equal(g.calls.some(c => /^(getParameter|isEnabled|getError|readPixels|getUniformLocation|getProgramParameter|compile|link|create|buffer|texImage)/.test(c[0])), false, '每格不問顯示卡、不編、不上傳');
  g.set.env = STORM; for (let i = 0; i < 400; i++) d = g.frame(1000); assert.ok(d.S > 0.7 && d.rain > 1.5); assert.equal(g.draws().length, 2, '下雨＝海面＋水花'); assert.equal(g.draws()[1][1], 'POINTS'); assert.ok(d.points > 500 && d.points < 12000, `${d.points}`); assert.ok(d.boats.some(b => Math.abs(b.heave) > 0.05)); for (const c of g.calls.filter(c => c[0] === 'uniform4fv')) assert.ok(c[2].every(Number.isFinite), c[1].n);
  g.set.view = UP; g.frame(); g.frame(); assert.equal(g.draws().length, 0); assert.deepEqual(g.log, OURS, '看不到海：原廠水也不必畫'); assert.equal(g.calls.some(c => /^uniform/.test(c[0])), false, '看不到海：一個參數都不送'); g.set.view = DOWN;
  g.amount.sea = 0.4; for (let i = 0; i < 20; i++) d = g.frame(1000); assert.ok(d.S <= 0.41, '第 2 級最高到有浪'); g.amount.sea = 0; g.frame(); assert.deepEqual(g.log, OURS, '這一格海底才剛要送回來'); assert.equal(g.dry.at(-1), false);
  const uni = n => g.calls.findLast(c => c[0] === 'uniform4fv' && c[1].n === n)?.[2], still = b => [2, 6, 7, 10, 14, 15].every(i => Math.abs(b[i]) < 1e-6); g.masks.length = 0; let last = 1, ms = 0, jump = 0, was = uni('uG211Boat')[2];
  for (; ms < 5000; ms += 16) { d = g.frame(16); assert.deepEqual(g.log, VENDOR, '原廠水照畫'); if (!g.draws().length) break; const { mix } = d, sea = g.calls.findIndex(c => c[0] === 'drawElements'); assert.ok(mix <= last + 1e-9 && last - mix < 0.02, `${last} ${mix}`); last = mix; assert.ok(Math.abs(uni('U')[AT.uFx + 1] - mix) < 0.01); assert.ok(sea >= 0 && g.masks.splice(0).every(v => v === false), '交疊時不寫深度'); jump = Math.max(jump, Math.abs(uni('uG211Boat')[2] - was)); was = uni('uG211Boat')[2]; }
  assert.ok(ms > 2300 && ms < 2700, `淡了 ${ms} 毫秒`); assert.ok(still(uni('uG211Boat')), '船擺回原位'); assert.ok(jump < 0.03, `船沒有突然跳：${jump}`); g.frame(); assert.equal(g.calls.some(c => /^uniform/.test(c[0])), false, '退回之後：一個參數都不送');
  g.amount.sea = 1; g.frame(); assert.deepEqual(g.log, VENDOR); for (let i = 0; i < 170; i++) g.frame(16); assert.deepEqual(g.log, OURS, '升回來也是慢慢淡進來'); assert.equal(g.dry.at(-1), true); g.sea.leave(); assert.equal(g.kinds(), '', '離圖 0 件'); assert.equal(g.sea.diagnostics(), null); assert.equal(g.sea.busy(), false); g.frame(); assert.deepEqual(g.log, VENDOR);
});
test('水底與沙灘：原廠地面畫完接著畫，沒送的海底那裡鋪黑底；小照片走遠了或過 1.5 秒才補照；影子圖、暖機、看不到海都不畫；疊的那支不寫深度，狀態全部還原；淡進淡出和海面同一個份量', async () => {
  const g = game('cmd_fild04', { near: { shore: 60, bed: 30 } }), of = p => (p.text.includes('uBed') ? (p.text.includes('vBed') ? 'shore' : 'bed') : 'sea'), mine = () => g.draws().map(c => of(c.at(-1))); g.enter(); g.frame(); assert.deepEqual(g.log, VENDOR); await ready(g); for (let i = 0; i < 9; i++) g.frame(700);
  g.frame(1); assert.deepEqual(g.log, OURS, '剛照過：不必再照'); assert.deepEqual(mine(), ['bed', 'bed', 'shore', 'sea'], '便宜的海底、很深的黑底、岸邊、海面'); g.masks.length = 0; g.frame(1); assert.deepEqual(g.masks, [true, true, false, true], '便宜的海底、黑底是真的底：寫深度；疊上去的不寫'); assert.equal(g.calls.some(c => /^(getParameter|isEnabled|getUniformLocation|create|buffer|texImage|bindFramebuffer)/.test(c[0])), false);
  const shots = ms => { let n = 0; for (let i = 0; i < ms / 100; i++) { g.frame(100); n += g.log.filter(v => v === 'photo').length; } return n; }; assert.equal(shots(6000), 4); g.frame(1600); assert.deepEqual(g.log, ['clear', 'ground', 'photo', ...OURS.slice(2)]); const shot = g.lands.at(-1); assert.equal(shot[4].use, false, '照片裡沒有霧'); assert.equal(g.fog.use, false); assert.equal(shot[3], 'normal'); assert.equal(shot[5], 'light');
  const { calls } = g, at = calls.findIndex(c => c[0] === 'bindFramebuffer'), back = calls.findIndex((c, k) => k > at && c[0] === 'bindFramebuffer'), vp = calls.filter(c => c[0] === 'viewport'); assert.ok(at >= 0 && back > at && calls[back][2] === null); assert.deepEqual(vp.map(c => c.slice(1, 5)), [[0, 0, 128, 128], [0, 0, 390, 844]]); assert.ok(g.on.has('BLEND') && g.on.has('DEPTH_TEST') && g.on.has('CULL_FACE') && !g.on.has('POLYGON_OFFSET_FILL')); assert.deepEqual(calls.filter(c => c[0] === 'depthFunc').map(c => c[1]), ['LEQUAL']);
  const near = g.lands.at(-1)[2]; g.set.view = Float32Array.from(DOWN); g.set.view[12] -= 40; g.frame(1); assert.ok(g.log.includes('photo'), '看的地方走遠了：馬上換一塊'); assert.notEqual(g.lands.at(-1)[2][12], near[12]); g.frame(1); assert.ok(!g.log.includes('photo')); g.set.view = DOWN;
  g.log.length = calls.length = 0; g.Ground.render(g.gl, DOWN, Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), 0, g.fog, 0); g.gl.viewport(-2, -2, 1, 1); g.Ground.render(g.gl, DOWN, PR, 0, g.fog, 0); g.gl.viewport(0, 0, 390, 844); assert.equal(g.draws().length, 0, '太陽的影子圖、暖機：只有原廠地面');
  g.set.view = UP; g.frame(); g.frame(); assert.equal(g.draws().length, 0); assert.equal(calls.some(c => /^uniform/.test(c[0])), false); g.set.view = DOWN; g.near.shore = g.near.bed = 0; g.frame(5000); assert.ok(!g.log.includes('photo') && mine().join() === 'sea', '鏡頭裡沒有岸：不照也不畫'); g.near.shore = 60;
  g.amount.sea = 0; g.frame(); let last = 1; for (let i = 0; i < 100; i++) { const { mix } = g.frame(16), sea = calls.findLast(c => c[0] === 'uniform4fv' && c[1].n === 'uSea'); assert.ok(mix <= last); last = mix; assert.ok(Math.abs(sea[2][0] - mix) < 0.006, '水底的顏色和海面淡得一樣快'); assert.equal(sea[2].length, 16); } for (let i = 0; i < 90; i++) g.frame(16); assert.equal(g.draws().length, 0); assert.deepEqual(g.log, VENDOR); g.sea.leave(); assert.equal(g.kinds(), '', '離圖 0 件');
});
test('關眼＝全部放掉、不下載；再打開才載回來；沒開過的時候進圖什麼都不抓', async () => {
  const g = game(); g.set.mode = 'off'; g.state.sky = false; g.enter(); g.sea.ahead('alberta'); g.frame(); assert.equal(g.urls.length, 0); assert.equal(g.kinds(), ''); assert.equal(g.sea.busy(), false); assert.equal(g.sea.boat, null); assert.deepEqual(g.log, VENDOR);
  g.set.mode = 'std'; g.state.sky = true; g.frame(); await ready(g); g.frame(); assert.deepEqual(g.log, OURS); assert.ok(g.kinds().length > 50); g.set.mode = 'off'; g.state.sky = false; g.frame(); g.frame(); assert.equal(g.kinds(), ''); assert.deepEqual(g.log, VENDOR); g.set.mode = 'std'; g.state.sky = true; g.frame(); await ready(g); g.frame(); assert.deepEqual(g.log, OURS);
});
test('省電檔：另外三支短的，最高到有浪；換檔途中新的還沒編好先用舊的，不會空一格', async () => {
  const g = game(); g.set.mode = 'save'; g.set.level = 3; g.set.env = STORM; g.enter(); await ready(g); let d = g.frame(); assert.equal(d.tier, 0); assert.ok(d.S <= 0.4); g.set.level = 1; d = g.frame(); assert.equal(d.tier, 1); assert.ok(g.draws().length >= 1); assert.deepEqual(g.log, OURS); for (let i = 0; i < 400; i++) d = g.frame(1000); assert.ok(d.S > 0.7);
});
test('素材沒有、壞掉、著色器編不過：照原廠，不卡在載入；載到一半離開收乾淨；先抓的直接用；換了新的 WebGL 環境重新載', async () => {
  const none = game('alberta', { packs: {} }); none.enter(); await until(() => !none.sea.busy()); none.frame(); assert.deepEqual(none.log, VENDOR); assert.equal(none.kinds(), ''); assert.ok(none.sea.diagnostics().failed); assert.equal(none.sea.boat, null, '不再等船'); assert.equal(none.sea.scene, null);
  const bad = game('alberta', { packs: { ...PACK, sea: new ArrayBuffer(8) } }); bad.enter(); await until(() => !bad.sea.busy()); assert.ok(bad.sea.diagnostics().failed); bad.frame(); assert.deepEqual(bad.log, VENDOR);
  const quick = game(); quick.sea.ahead('alberta'); assert.equal(quick.urls.length, 3); quick.enter(); assert.equal(quick.urls.length, 3, '先抓的那一份直接用'); quick.sea.leave(); await new Promise(r => setTimeout(r, 20)); assert.equal(quick.kinds(), ''); assert.equal(quick.sea.busy(), false);
  const g = game(); g.enter(); await ready(g); g.live.clear(); g.sea.lost(); assert.equal(g.sea.busy(), true); g.frame(); assert.deepEqual(g.log, VENDOR); await ready(g); g.frame(); assert.deepEqual(g.log, OURS);
});
test('人：都在海面之後畫；站在水裡的前面多畫一次、不寫深度（海面蓋在腿上，身邊不留一圈乾的）；甲板有人那艘船慢慢停，別艘照搖', async () => {
  const who = (name, x, y, z) => ({ name, objecttype: 0, position: [x, y, z], culled: false }), sand = game('cmd_fild04', { people: [who('A', 100, 100, 0), who('B', 120, 60, -2)], touch: gl => { gl.depthMask(true); gl.drawArrays('POINTS', 0, 1); } }); sand.enter(); assert.equal(sand.sea.scene, null); await ready(sand); sand.masks.length = 0; sand.frame(); assert.deepEqual(sand.log, ['clear', 'ground', 'effects under', 'people B', 'people AB', 'effects', 'effects of people']); assert.deepEqual(sand.masks, [false, true, true, true], '先畫的那次不寫深度；海面、全部的人照寫'); const order = sand.calls.map(c => c[0]); assert.ok(order.includes('drawElements'));
  const deck = game('alberta', { people: [who('C', 208, 218, 0)] }); deck.set.env = STORM; deck.enter(); await ready(deck); let d; let most = [0, 0]; for (let i = 0; i < 600; i++) { d = deck.frame(100); most = most.map((v, k) => Math.max(v, Math.abs(d.boats[k].heave))); } assert.equal(d.boats[0].share, 0); assert.ok(Math.abs(d.boats[0].heave) < 0.02 && most[1] > 0.3, JSON.stringify([d.boats, most]));
});
test('時鐘倒退、停很久、固定海況：都不會壞；平衡器：第 2 級最高到有浪、第 3 級退回原廠；素材晚到（畫面已經亮了）就慢慢淡進來', async () => {
  assert.deepEqual(KNOBS.sea, [1, 1, 0.4, 0, 0]); const g = game(); g.enter(); await ready(g); g.advance(-9e5); let d = g.frame(); assert.ok(Number.isFinite(d.S)); g.advance(3 * 3600e3); d = g.frame(); assert.deepEqual(g.log, OURS); g.sea.force(1); d = g.frame(); assert.equal(d.S, 1); g.sea.force(null); d = g.frame(); assert.ok(d.S < 0.06); g.sea.show(false); g.frame(); g.frame(); assert.deepEqual(g.log, VENDOR); g.sea.show(true); g.frame(); assert.deepEqual(g.log, OURS); for (const c of g.calls.filter(c => c[0] === 'uniform4fv')) assert.ok(c[2].every(Number.isFinite), c[1].n);
  const slow = game('alberta', { dark: () => false }); slow.enter(); await until(() => slow.frame().mix > 0); assert.ok(slow.sea.diagnostics().mix < 0.05); assert.deepEqual(slow.log, VENDOR); for (let i = 0; i < 170; i++) slow.frame(16); assert.deepEqual(slow.log, OURS);
});
test('原廠水先不載：海面好好的就永遠不要；要退回（平衡器、關眼、壞掉、海面遲到）才要，還沒到之前海面照畫、到了才慢慢換；每一格不是我們的水就是原廠的，沒有一格空著', async () => {
  const wet = g => { assert.ok(g.log.includes('vendor water') || g.draws().some(c => c[0] === 'drawElements'), `這一格沒有水：${g.log}`); return g.log.filter(v => v !== 'fill'); }, play = (g, n, want, why) => { for (let i = 0; i < n; i++) { g.frame(); assert.deepEqual(wet(g), want, why); } }, start = async o => { const g = game('alberta', { later: true, ...o }); g.enter(); await ready(g); return g; };
  let g = await start(); play(g, 300, OURS); g.set.env = STORM; play(g, 100, OURS); g.set.view = UP; g.frame(); g.set.view = DOWN; assert.deepEqual([g.asks.length, g.sea.diagnostics().spare], [0, 'later'], '海面好好的：從頭到尾沒要過');
  g.amount.sea = 0; play(g, 60, OURS, '還沒到：海面照畫'); assert.deepEqual([g.asks.map(a => a.name), g.sea.busy(), g.dry.at(-1)], [['alberta'], true, true], '要一次；平衡器知道在載東西'); g.asks[0].give(); assert.deepEqual(g.log.includes('fill'), false, '不在別人畫到一半時傳'); g.frame(); assert.ok(g.log.includes('fill')); assert.equal(g.sea.busy(), false); let mix = 1; for (let i = 0; i < 400 && mix > 0; i++) { const d = g.frame(); wet(g); assert.ok(d.mix <= mix && mix - d.mix < 0.02); ({ mix } = d); } play(g, 5, VENDOR); assert.equal(g.asks.length, 1);
  g.amount.sea = 1; for (let i = 0; i < 200; i++) { g.frame(); wet(g); } play(g, 5, OURS); g.amount.sea = 0; g.frame(); g.frame(); assert.deepEqual(wet(g), VENDOR, '第二次退回：已經有了，馬上開始換'); assert.equal(g.asks.length, 1); g.sea.leave(); assert.equal(g.kinds(), '');
  g = await start(); g.amount.sea = 0; play(g, 3, OURS); g.amount.sea = 1; play(g, 3, OURS); g.asks[0].give(); play(g, 3, OURS, '等的時候又好了：不換'); g.amount.sea = 0; play(g, 1, OURS); g.sea.leave(); // 離圖之後才到的不收
  g = await start(); g.amount.sea = 0; g.frame(); g.sea.leave(); g.enter(); g.asks[0].give(); g.frame(); assert.ok(!g.log.includes('fill'), '上一張圖要的：不拿來用');
  g = await start(); g.set.mode = 'off'; g.state.sky = false; play(g, 5, OURS, '關掉畫面增強：原廠水還沒到，先照畫'); g.asks[0].give(); g.frame(); g.frame(); assert.deepEqual(wet(g), VENDOR); assert.equal(g.kinds(), '', '換完才放掉');
  g = game('alberta', { later: true }); g.set.mode = 'off'; g.state.sky = false; g.enter(); g.frame(); assert.deepEqual([g.asks.length, g.urls.length, g.sea.busy(), g.log.includes('vendor water')], [1, 0, true, false], '進圖時畫面增強就關著：馬上要，黑幕等它，還沒到不亂畫'); g.asks[0].give(); g.frame(); assert.deepEqual([wet(g), g.sea.busy()], [VENDOR, false]);
  g = game('alberta', { later: true, packs: {} }); g.enter(); await until(() => { g.frame(); return g.asks.length > 0; }); assert.ok(g.sea.diagnostics().failed); assert.equal(g.sea.busy(), true, '海面的素材抓不到：黑幕等原廠水'); g.asks[0].give(); g.frame(); assert.deepEqual([wet(g), g.sea.busy()], [VENDOR, false]);
  g = game('alberta', { later: true, dark: () => false }); g.enter(); await until(() => { g.frame(); return g.sea.diagnostics().ready; }); assert.equal(g.asks.length, 1, '黑幕已經揭開、海面還沒好：先要'); g.frame(); g.frame(); assert.deepEqual(wet(g), OURS, '海面先好：直接到位，不從沒有水慢慢淡進來'); g.asks[0].give(); play(g, 5, OURS);
  g = game('alberta', { later: true, packs: {}, fetch: () => new Promise(() => {}) }); g.enter(); for (let i = 0; i < 290; i++) g.frame(10); assert.equal(g.asks.length, 0); for (let i = 0; i < 30; i++) g.frame(10); assert.equal(g.asks.length, 1, '三秒還沒好：先備著');
  g = await start(); const source = g.gl.shaderSource; g.gl.shaderSource = (s, t) => source(s, `${t} BROKEN`); g.set.level = 3; for (let i = 0; i < 20; i++) { g.frame(); wet(g); } assert.ok(g.sea.diagnostics().failed, '換省電檔，新的那支編不過'); assert.equal(g.asks.length, 1); assert.ok(g.kinds().length > 50, '還在畫：不放'); g.asks[0].give(); for (let i = 0; i < 200; i++) { g.frame(); wet(g); } assert.deepEqual(wet(g), VENDOR); assert.equal(g.kinds(), '', '換完放掉'); assert.deepEqual(g.sea.diagnostics().spare, 'in');
});
test('玻璃疊上去的那條路（?glass=dry、over）每格把第 1～11 格的一般貼圖解開：起浪的海面畫之前先把泡沫的紋路綁回去；平靜用不到就不綁', async () => {
  const g = game(), { gl, PostProcess: post } = g, clear = post.prepare; post.prepare = () => { clear(); for (let i = 11; i >= 0; i--) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); } }; // odin-glass.mjs pass() ovm
  const back = () => g.calls.findIndex((c, k) => c[0] === 'bindTexture' && c[2] && g.calls[k - 1][1] === 'TEXTURE05'); g.enter(); await ready(g); g.frame(); assert.equal(back(), -1);
  g.sea.force(0.4); for (let i = 0; i < 3; i++) { g.frame(); const k = back(); assert.ok(k > 0 && k < g.calls.findIndex(c => /^draw/.test(c[0])) && g.live.has(g.calls[k][2])); assert.deepEqual(g.calls[k + 1].slice(0, 2), ['activeTexture', 'TEXTURE0'], '別人都當成第 0 格'); }
  g.set.view = UP; g.frame(); assert.equal(back(), -1, '看不到海'); g.sea.leave(); assert.equal(g.kinds(), '');
});
// ---- 第二批（?sea=new）：撞牆、浪牆、打玻璃 ----
const isWall = o => Boolean(o.text?.includes('#define HERO 1') && !o.text.includes('uHow')); // 有浪牆的那支海面（uHow：水花那一支）
const PIER = { ...PACK, 'sea-alberta': packOf({ came, top: 4.6, size: [280, 280], ships: SHIPS, walls: Array.from({ length: 60 }, (_, i) => [140, 40 + 1.5 * i, 1, 0, 4.6, 0.6, 0]) }, ['shore', 'mirror', 'tone', 'open'].map(n => sheet(n))) };
test('第二批：?sea=mild 一張圖、一支程式都不多抓；?sea=new 平靜時一筆都不多畫，暴風時水沖上碼頭在人之前、水幕與白霧在最後；第 2 級、省電檔、看不到海都收掉；離圖全部放掉', async () => {
  const mild = game('alberta', { packs: PIER }), g = game('alberta', { packs: PIER, rough: true, me: () => [138.5, 80.5], quiet: () => ({}) }); mild.enter(); g.enter(); await ready(mild); await ready(g); assert.equal(mild.urls.length, 3); assert.equal(g.urls.length, 4); assert.ok(g.urls.some(u => u.includes('sea-storm'))); mild.set.env = g.set.env = CLEAR;
  g.frame(); assert.equal(g.draws().length, 1, '平靜＝還是一筆'); g.set.env = mild.set.env = STORM; let d, under = 0, late = 0, most = 0; for (let i = 0; i < 400; i++) { g.frame(1000); mild.frame(1000); } assert.equal(mild.draws().length, 2); assert.equal(mild.sea.diagnostics().fury, null); assert.equal(g.calls.some(c => /^(getParameter|isEnabled|getError|readPixels|getUniformLocation|getProgramParameter|compile|link|create|buffer|texImage)/.test(c[0])), false, '每格不問顯示卡、不編、不上傳');
  g.sea.force(1); for (let i = 0; i < 1200; i++) { d = g.frame(33); const people = g.calls.findIndex(c => c[0] === '-- people'), all = g.draws(), sea = g.calls.findIndex(c => c[0] === 'drawElements'); if (d.fury.n > 1) { under++; assert.ok(all.length >= 4, `${all.length}`); assert.ok(g.calls.findIndex((c, k) => k > sea && c[0] === 'drawArrays') > people); } if (d.fury.m) late++; most = Math.max(most, all.length); for (const c of g.calls) if (c[0] === 'uniform4fv') assert.ok(c[2].every(Number.isFinite), c[1].n); }
  assert.ok(under > 100 && late > 100 && most <= 8, `${under} ${late} ${most}`); assert.deepEqual(g.log.filter(v => v !== 'people '), OURS.filter(v => v !== 'people '));
  const uses = () => g.draws().map(c => c.at(-1)); const hero = g.sea.strike(); assert.ok(hero.hit > 0); const before = uses(); for (let i = 0; i < 180; i++) d = g.frame(33); assert.ok(d.fury.hero); const wall = uses().find(isWall); assert.ok(wall, '浪牆來了：海面換成有浪牆那一支'); assert.ok(!before.includes(wall));
  g.amount.sea = 0.4; for (let i = 0; i < 90; i++) d = g.frame(33); assert.equal(d.fierce, 0); assert.equal(g.draws().length, 2, '第 2 級：收掉，只剩海面和雨打海面'); g.amount.sea = 1; for (let i = 0; i < 90; i++) d = g.frame(33); assert.equal(d.fierce, 1); g.set.level = 3; for (let i = 0; i < 90; i++) d = g.frame(33); assert.equal(d.fierce, 0, '省電檔沒有第二批'); g.set.level = 1; g.set.view = UP; g.frame(); g.frame(); assert.equal(g.draws().length, 0); assert.equal(g.calls.some(c => /^uniform/.test(c[0])), false);
  g.sea.leave(); assert.equal(g.kinds(), '', '離圖 0 件'); mild.sea.leave(); assert.equal(mild.kinds(), '');
});
test('第二批：水碰到玻璃時帶著水絲那張圖；沙灘圖沒有牆＝不編浪牆、不撞；第二批的圖抓不到＝這張圖只有第一批', async () => {
  const wet = [], g = game('alberta', { packs: PIER, rough: true, me: () => [138.5, 80.5], quiet: () => ({}), splash: o => wet.push(o) }); g.set.env = STORM; g.set.view = Float32Array.from([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -80, 7, 134, 1]); g.enter(); await ready(g); g.sea.force(1); for (let i = 0; i < 9000 && !wet.length; i++) g.frame(33); assert.equal(wet.length, 1, '站在碼頭邊朝著海：打到一次'); assert.ok(wet[0].spray); assert.equal(wet[0].from.length, 2);
  const sand = game('cmd_fild04', { rough: true }); sand.set.env = STORM; sand.enter(); await ready(sand); sand.sea.force(1); let d; for (let i = 0; i < 300; i++) d = sand.frame(33); assert.equal(d.fury.n, 0); assert.equal(sand.sea.strike(), null); assert.ok(![...sand.live.keys()].some(isWall)); const lost = game('alberta', { packs: { ...PIER, 'sea-storm': null }, rough: true }); lost.enter(); lost.set.env = STORM; await ready(lost); lost.sea.force(1); for (let i = 0; i < 60; i++) d = lost.frame(33); assert.equal(d.fury, null); assert.equal(lost.draws().length, 2); assert.deepEqual(lost.log, OURS); lost.sea.leave(); assert.equal(lost.kinds(), '');
});
