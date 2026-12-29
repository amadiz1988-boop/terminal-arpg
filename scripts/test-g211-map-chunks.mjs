// G8L-211 FPS-8：地圖切塊（odin-map-chunks.mjs）與貼圖疊（odin-map-stacks.mjs）的規則，不開瀏覽器。
// 一條規則一個檢查，標準答案都在這裡自己算（頂點自己乘矩陣、著色器的式子從原文抄出來跑），不用被測檔的算式：
//   切：展開回來＝原本的編號、外框包住自己的點（樹擺到最遠、浪最高最低、整段動畫也是）；挑：畫面上可能有的三角形一個都不能少、先後不變、而且真的只送該送的；
//   鏡頭動：不用每格重挑、停下來換回貼緊的；主畫面＋小窗、主畫面＋漫畫四個小格都不互相擠掉；遮擋詢問：著色器會算數的點都送到；沒洞的排前面（FPS-9）：分得乾淨、各自的先後不變、不要求的視角照原本；不會丟點的那一份（C8）：只拿掉丟點那幾句；俯視也不混色：記成不透明的真的不透明；疊：透明度與第幾張一點誤差都沒有、連著的併一筆、放掉的都還。
// 變異：每個判斷各改壞一次都要紅（「故意少畫一塊」在裡面）。畫出來的逐點對照在 test-g211-map-chunks-browser.mjs；真客戶端地圖的對照見 g211-fps-chunks/REPORT.md。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import glMatrix from '../ops/ro-stack/dashboard/vendor/rbl/Utils/gl-matrix.js';
import modelsVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import modelsFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import fadeGlsl from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/OccluderFade.glsl.raw.js';
import groundFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import groundVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import { injectGround, injectModels, injectModelsVs } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { WEATHER, gust } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { clientCut, packGround, sharedVertices } from '../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs';
import { chunkFill } from './gen-odin-rbl-bundle.mjs';
import { H, W, WAVE, altitude, animated, camera, ground, hill, models, rng, water } from './lib/map-chunks-town.mjs';
import { GAP, keepOrder, tiesOf } from './odin-map-ties.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard'), url = f => pathToFileURL(join(DASH, f)).href, read = f => readFileSync(join(DASH, f), 'utf8');
const ANIM = read('vendor/rbl/Renderer/Map/AnimatedModels.js'), SRC = { chunks: read('odin-map-chunks.mjs'), stacks: read('odin-map-stacks.mjs'), anim: chunkFill('Renderer/Map/AnimatedModels.js', ANIM) }, { mat4 } = glMatrix;
let seq = 0; const dataUrl = code => `data:text/javascript;base64,${Buffer.from(`${code}\n// ${seq++}`).toString('base64')}`;
const link = (code, stacks) => code.replace("'./odin-map-stacks.mjs'", `'${stacks}'`).replace(/'\.\/(odin-fresh-\w+\.mjs)'/g, (_, f) => `'${url(f)}'`); // 當成網址載入時沒有「同一個資料夾」：相對路徑換成完整的
async function load(src = SRC) { const stacks = dataUrl(src.stacks), chunks = link(src.chunks, stacks); return { ...await import(stacks), ...await import(dataUrl(chunks)), stacksUrl: stacks, animSource: src.anim, chunksSource: chunks }; }

// ---- 共用：一次載圖（照 Worker 送出的順序），留著原本那份對答案
function townOf(m) {
  const alt = altitude(), mesh = clientCut(ground()), G = { ...packGround(mesh, { textures: ['a', 'b'], lightmap: { count: 4 }, width: W / 2, height: H / 2 }), waterMesh: water(), type: 0 }, M = models(); Object.assign(M, sharedVertices(M)); G.waterVertCount = G.waterMesh.length / 5;
  const was = { ground: G.index.slice(), models: M.index.slice(), vertices: M.vertices.slice() };
  for (const [type, data] of [['MAP_ALTITUDE', alt], ['MAP_WORLD', { water: { waveHeight: -WAVE } }], ['MAP_GROUND', G], ['MAP_MODELS', M]]) m.cutPosted({ type, data }); // 浪高有負的（RSW 原樣）
  const all = n => Uint32Array.from({ length: n }, (_, i) => i);
  return { alt, G, M, was, kinds: [ // 名字、切塊表、原本的編號、逐角座標、幾個數一角、每批到第幾個角、上下多少（浪）
    { name: '地面', cut: G.chunks, index: was.ground, pos: mesh, stride: 12, ends: [was.ground.length], up: 0 },
    { name: '模型', cut: M.chunks, index: was.models, pos: M.buffer, stride: 9, ends: M.infos.map(i => i.vertOffset + i.vertCount), up: 0 },
    { name: '水面', cut: G.waterChunks, index: all(G.waterVertCount), pos: G.waterMesh, stride: 5, ends: [G.waterVertCount], up: WAVE }] };
}
// 假的繪圖環境：記送了什麼、畫了什麼、還有幾個沒還
function fakeGl() {
  const g = { ups: 0, bytes: 0, draws: [], binds: [], live: new Set(), el: null, unit: 0, calls: [] }, make = kind => () => { const o = { kind }; g.live.add(o); return o; }, drop = o => { if (o) g.live.delete(o); };
  Object.assign(g, { createBuffer: make('buffer'), deleteBuffer: drop, createTexture: make('texture'), deleteTexture: drop, createFramebuffer: make('fb'), deleteFramebuffer: drop, bindBuffer(t, b) { if (t === 'ELEMENT_ARRAY_BUFFER') g.el = b; },
    bufferData(t, a, u, o, n) { assert.equal(t, 'ELEMENT_ARRAY_BUFFER'); g.el.data = a.slice(o, o + n); g.el.size = n; g.ups++; g.bytes += n * 4; }, bindTexture(t, x) { g.binds.push(x); },
    drawElements(mode, n, type, at) { assert.deepEqual([mode, type], ['TRIANGLES', 'UNSIGNED_INT']); assert.ok(at / 4 + n <= g.el.size, '畫的範圍在送上去的那一塊裡'); g.draws.push(g.el.data.subarray(at / 4, at / 4 + n)); }, getParameter: () => 'was' });
  return new Proxy(g, { get: (o, k) => (k in o ? o[k] : /^[A-Z0-9_]+$/.test(String(k)) ? String(k) : (...a) => { g.calls.push([k, ...a]); }) });
}
const clipOf = c => mat4.multiply(mat4.create(), c.proj, c.view);
const spots = (m, k, v) => { const X = k.pos[v * k.stride], Y = k.pos[v * k.stride + 1], Z = k.pos[v * k.stride + 2]; return (k.up ? [-k.up, k.up] : [0]).map(u => [0, 1, 3].map(r => m[r] * X + m[4 + r] * (Y + u) + m[8 + r] * Z + m[12 + r])); };
// 三角形有沒有可能出現在畫面上：不是整個落在同一邊外面。k.up：水面上下最多到哪
const maybe = (m, k, v) => { let o = 15; for (let j = v; j < v + 3; j++) for (const [x, y, w] of spots(m, k, j)) o &= (x < -w) | ((x > w) << 1) | ((y < -w) << 2) | ((y > w) << 3); return o === 0; };
// 這一段的外框（8 個角自己乘）是不是整個在放寬後的某一邊外面：挑的標準答案
function boxOut(c, box, o, [wide, slack]) {
  const m = clipOf(c), n = (r, s) => Math.hypot(...[0, 4, 8].map(i => wide * m[3 + i] + s * m[r + i]));
  for (const [r, s] of [[0, 1], [0, -1], [1, 1], [1, -1]]) { let best = -Infinity; for (let q = 0; q < 8; q++) { const p = [box[o + (q & 1 ? 3 : 0)], box[o + (q & 2 ? 4 : 1)], box[o + (q & 4 ? 5 : 2)]], at = i => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]; best = Math.max(best, wide * at(3) + s * at(r)); } if (best + slack * n(r, s) < -1e-6) return true; }
  return false;
}
function sent(gl, k) { // 送出的編號對回第幾個三角形；順著原本的順序找不到＝先後變了
  const mask = new Uint8Array(k.index.length / 3); let p = 0; for (const d of gl.draws) for (let i = 0; i < d.length; i += 3) { while (p < mask.length && !(k.index[p * 3] === d[i] && k.index[p * 3 + 1] === d[i + 1] && k.index[p * 3 + 2] === d[i + 2])) p++; assert.ok(p < mask.length, `${k.name}：三角形的先後變了`); mask[p++] = 1; }
  return mask;
}
const CAMS = Array.from({ length: 36 }, (_, i) => { const r = rng(i + 1), at = [10 + r() * (W - 20), 0, 10 + r() * (H - 20)]; at[1] = hill(at[0], at[2]) - 1; return camera(glMatrix, { at, yaw: i * 47, pitch: [230, 205, 184, 150][i % 4], dist: [62, 25, 12, 5][i % 4], fov: [15, 30, 50, 84][i % 4], aspect: i % 3 ? 0.46 : 1.6, place: i % 5 ? [0.5, 0.5] : [0.2 + r() * 0.6, 0.25 + r() * 0.5] }); });
const own = Array.from({ length: 20 }, (_, b) => ({ b }));

// ---- 1. 切塊表
function cutRules(m, t = townOf(m)) {
  for (const { name, cut, index, pos, stride, ends, up } of t.kinds) {
    const { rel, runs, box } = cut, n = box.length / 6; assert.ok(n > 20, `${name}：有切開`); assert.equal(runs.length, n * 2 + 2); assert.equal(runs[n * 2], index.length, `${name}：收尾到最後一個角`);
    if (name === '水面') assert.equal(rel, null); else { assert.ok(rel instanceof Uint16Array); assert.equal(rel.length, index.length); }
    for (let r = 0; r < n; r++) { assert.ok(runs[r * 2 + 2] > runs[r * 2]); for (let v = runs[r * 2]; v < runs[r * 2 + 2]; v++) { assert.equal((rel ? rel[v] : v) + runs[r * 2 + 1], index[v], `${name}：展開回來是原本的編號`); for (let i = 0; i < 3; i++) { const q = pos[v * stride + i], e = i === 1 ? up : 0; assert.ok(q - e >= box[r * 6 + i] - 1e-4 && q + e <= box[r * 6 + 3 + i] + 1e-4, `${name}：外框包住自己的點`); } } }
    assert.deepEqual([...cut.ends].map(r => runs[r * 2]), ends, `${name}：每張貼圖到第幾段`);
  }
  assert.deepEqual([t.G.index, t.M.index], [null, null], '切好就不送整份編號');
  // 編號差太遠（超過 16 位元）：拆成兩段，照樣還原；底數不是第一個編號。同一面自己就差這麼遠：整份改 32 位元
  const pos = new Float32Array(15 * 3).fill(1);
  for (const [index, type] of [[[70003, 70001, 70002, 2, 1, 3, 65530, 0, 1, 70000, 70004, 70005, 5, 6, 7], Uint16Array], [[40000, 40001, 40002, 65540, 65541, 65542, 3, 4, 5, 9, 9, 9, 8, 8, 8], Uint16Array], [[70003, 70001, 70002, 2, 1, 3, 65536, 0, 1, 70000, 70004, 70005, 5, 6, 7], Uint32Array]]) {
    const far = m.cutMap(pos, 3, Uint32Array.from(index), [9, 9, 15], 3, 32); // 中間那張貼圖沒有東西
    assert.ok(far.box.length / 6 >= 2 && far.rel instanceof type); assert.deepEqual([...far.ends].map(r => far.runs[r * 2]), [9, 9, 15]); for (let r = 0; r < far.box.length / 6; r++) for (let v = far.runs[r * 2]; v < far.runs[r * 2 + 2]; v++) assert.equal(far.rel[v] + far.runs[r * 2 + 1], index[v], '編號差太遠也要還原');
  }
  const whole = m.cutMap(pos, 3, Uint32Array.of(0, 65535, 1, 2, 3, 4), [6], 3, 32); assert.equal(whole.box.length / 6, 1, '剛好放得下就不拆');
  m.cutPosted({ type: 'MAP_PROGRESS', data: 3 }); m.cutPosted(undefined); const empty = { buffer: new Float32Array(0), infos: [], index: new Uint32Array(0) }; m.cutPosted({ type: 'MAP_MODELS', data: empty }); assert.equal(empty.chunks, undefined, '沒有模型的圖不切');
  assert.equal(m.createChunks(undefined), null); assert.equal(m.createChunks({ box: new Float32Array(0) }), null, '沒有切塊資料：呼叫端照舊整張送');
}

// ---- 2. 樹擺到最遠也在外框裡：式子從注入後的頂點著色器抄出來跑
const swayLine = name => new RegExp(`float ${name} = ([^;]+);`).exec(injectModelsVs(modelsVs))[1].replaceAll('sin(', 'Math.sin(').replaceAll('uG211Wind.z', 'wind');
const swayOf = new Function('h', 'wind', 't', 'ph', `const bend = ${swayLine('bend')}; return bend * (${swayLine('sway')});`); // oxlint-disable-line typescript/no-implied-eval, no-new-func -- 著色器自己的式子
function swayRules(m, t = townOf(m)) {
  const { box, runs } = t.M.chunks, b = t.M.buffer, tall = [0, 0]; let most = 0;
  for (let r = 0; r < box.length / 6; r++) for (let v = runs[r * 2]; v < runs[r * 2 + 2]; v++) {
    const [x, y, z] = [0, 1, 2].map(i => b[v * 9 + i]), cx = Math.min(W - 1, Math.max(0, Math.floor(x))), cz = Math.min(H - 1, Math.max(0, Math.floor(z))), c = (cx + cz * W) * 5, g = [0, 1, 2, 3].reduce((a, i) => a + t.alt.cells[c + i], 0) / 4; // odin-gfx.mjs buildVtx：格子中心的高度（Altitude.getCellHeight 雙線性）
    const h = Math.min(255, Math.max(0, Math.round((g - y) * 4))) / 4, far = Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map(k => Math.abs(swayOf(h, m.CHUNK.wind, 0.41 * Math.PI + k * 1.7, 0)))); most = Math.max(most, far); tall[0] = Math.max(tall[0], h);
    for (const d of [far, -far]) assert.ok(x + d >= box[r * 6] - 1e-3 && x + d <= box[r * 6 + 3] + 1e-3 && z + d >= box[r * 6 + 2] - 1e-3 && z + d <= box[r * 6 + 5] + 1e-3, `離地 ${h} 格的點擺了 ${d.toFixed(2)} 格，跑出外框`);
  }
  assert.ok(tall[0] > 30 && most > 1.5, `樣本有夠高、擺得夠遠的樹（${tall[0]} 格、${most.toFixed(2)}）`);
  for (let h = 0; h <= 63.75; h += 0.25) for (let k = 0; k < 400; k++) assert.ok(Math.abs(swayOf(h, m.CHUNK.wind, k * 0.37, k * 0.11)) <= m.swayMost(h) + 1e-9, '擺動上限');
  let windy = 0; for (const w of Object.values(WEATHER)) for (let s = 0; s < 3000; s += 0.5) windy = Math.max(windy, gust(w.wind, s)); assert.ok(windy > 1.1 && windy <= m.CHUNK.wind, `餘量夠最大的風（${windy.toFixed(2)} ≤ ${m.CHUNK.wind}）`);
  // 地面最低處要看外框蓋到的每一塊、每一格四個角：只有遠的那一塊（那一個角）特別低，餘量也要照它算
  for (const [x, z, corner] of [[30, 2, 0], [2, 30, 3], [30, 30, 1], [2, 2, 2]]) { const cells = new Float32Array(32 * 32 * 5); cells[(x + z * 32) * 5 + corner] = 25; const b = Float32Array.of(1, -20, 1, 31, 0, 31), out = m.swayMost(45.125); m.swayBoxes(b, m.lowestGround({ cells, width: 32, height: 32 })); assert.deepEqual([...b], [1 - out, -20, 1 - out, 31 + out, 0, 31 + out].map(Math.fround), `低的在 (${x}, ${z})`); }
  const near = Float32Array.of(1, -20, 1, 5, 0, 5), cliff = new Float32Array(32 * 32 * 5); cliff[(30 + 30 * 32) * 5] = 25; m.swayBoxes(near, m.lowestGround({ cells: cliff, width: 32, height: 32 })); assert.ok(near[3] < 5 + m.swayMost(20.2), '沒蓋到的那一塊不算');
  // 沒收到高度表：當成最高
  const alone = Float32Array.of(1, -2, 1, 2, -1, 2); m.swayBoxes(alone, null); assert.ok(alone[0] <= 1 - m.swayMost(63.75) + 1e-4);
}

// ---- 3. 每個鏡頭：不漏、不亂、不多
function pickRules(m, t = townOf(m)) {
  for (const k of t.kinds) {
    let few = 0; const n = k.cut.box.length / 6;
    for (const [i, c] of CAMS.entries()) {
      const gl = fakeGl(), C = m.createChunks(k.cut), s = C.pick(gl, c.view, c.proj); C.draw(gl, s, k.name === '模型' ? b => own[b] : undefined);
      const mask = sent(gl, k), clip = clipOf(c); for (let v = 0; v < mask.length; v++) if (!mask[v]) assert.ok(!maybe(clip, k, v * 3), `${k.name} 鏡頭 ${i}：畫面上可能有的三角形沒送`);
      const want = Array.from({ length: n }, (_, r) => r).filter(r => !boxOut(c, k.cut.box, r * 6, m.CHUNK.tight)); assert.deepEqual([...(s.ids ?? [])], want, `${k.name} 鏡頭 ${i}：挑中的就是外框碰得到畫面的那幾段`);
      if (want.length < n / 3) few++; assert.equal(gl.el, null, '畫完不留編號緩衝');
      if (k.name === '模型') { const seenBatches = [...new Set(want.map(r => k.cut.ends.findIndex(e => r < e)))]; assert.deepEqual(gl.binds.map(x => x.b), seenBatches, '看不到的貼圖連綁都不綁'); assert.equal(gl.draws.length, seenBatches.length, '一張貼圖最多一筆'); }
      assert.ok(gl.el === null && gl.ups <= 1 && (!s.buffer || s.buffer.size % 2048 === 0), '送上去的大小只有固定幾種');
    }
    assert.ok(few >= CAMS.length / 3, `${k.name}：至少三分之一的鏡頭只送不到三分之一（${few}）`);
  }
  // 正交投影（太陽看下來）：照四個側面挑、不放寬、自己一份，畫面用的那幾份不受影響；範圍沒變不重送
  for (const k of t.kinds) {
    const gl = fakeGl(), C = m.createChunks(k.cut), main = CAMS[1], held = C.pick(gl, main.view, main.proj), was = [...held.ids]; let few = 0;
    for (let i = 0; i < 6; i++) {
      const c = camera(glMatrix, { at: [30 + i * 13, 0, 30 + i * 9], yaw: i * 50, pitch: 200 + i * 12, dist: 90 }), [a, b] = [8 + i * 3, 12 + i]; c.proj.set([1 / a, 0, 0, 0, 0, 1 / b, 0, 0, 0, 0, -0.005, 0, i * 0.1, -i * 0.05, -1, 1]);
      const s = C.pick(gl, c.view, c.proj), want = Array.from({ length: k.cut.box.length / 6 }, (_, r) => r).filter(r => !boxOut(c, k.cut.box, r * 6, [1, 0])); assert.deepEqual([...s.ids], want, `${k.name} 正交 ${i}`); if (want.length < k.cut.box.length / 18) few++;
      const ups = gl.ups; assert.equal(C.pick(gl, c.view, c.proj), s); assert.equal(gl.ups, ups, '同一個太陽不重送'); assert.equal(C.pick(gl, main.view, main.proj), held); assert.equal(gl.ups, ups, '主畫面那份還在'); assert.deepEqual([...held.ids], was);
    }
    assert.ok(few >= 4, `${k.name}：正交也真的少送`); C.free(gl); assert.equal(gl.live.size, 0);
  }
  // 還沒載好的貼圖先不畫，其他照畫
  const gl = fakeGl(), k = t.kinds[1], C = m.createChunks(k.cut), s = C.pick(gl, CAMS[2].view, CAMS[2].proj), b0 = s.batches[0][0]; C.draw(gl, s, b => (b === b0 ? null : own[b])); assert.equal(gl.draws.length, s.batches.length - 1); assert.ok(!gl.binds.some(x => x?.b === b0));
}

// ---- 4. 鏡頭會動：每一格都不能漏，但不用每格重挑；停下來換回貼緊的；一模一樣的不重送
function moveRules(m, t = townOf(m)) {
  for (const k of t.kinds.slice(0, 2)) {
    const gl = fakeGl(), C = m.createChunks(k.cut), at = i => camera(glMatrix, { at: [40 + i * 0.08, hill(40 + i * 0.08, 50) - 1, 50 + i * 0.05], yaw: i * 0.5, pitch: 190 + 20 * Math.sin(i / 40), dist: 9, fov: 55, aspect: 0.46 });
    const N = 240; for (let i = 0; i < N; i++) { const c = at(i); gl.draws.length = 0; C.draw(gl, C.pick(gl, c.view, c.proj), k.name === '模型' ? b => own[b] : undefined); const mask = sent(gl, k), clip = clipOf(c); for (let v = 0; v < mask.length; v++) if (!mask[v]) assert.ok(!maybe(clip, k, v * 3), `${k.name} 第 ${i} 格：漏了`); }
    assert.ok(gl.ups <= N / 6, `${k.name}：轉著走 ${N} 格只重送 ${gl.ups} 次`); assert.ok(gl.ups >= 4, '真的有動到要重挑');
    for (let i = 0; i < 60; i++) { const q = camera(glMatrix, { at: [70 - i * 0.5, 0, 60], yaw: 40, pitch: 200, dist: 9, fov: 55, aspect: 0.46 }); gl.draws.length = 0; C.draw(gl, C.pick(gl, q.view, q.proj), k.name === '模型' ? b => own[b] : undefined); const mask = sent(gl, k), clip = clipOf(q); for (let v = 0; v < mask.length; v++) if (!mask[v]) assert.ok(!maybe(clip, k, v * 3), `${k.name} 不轉只移 第 ${i} 格：漏了`); }
    for (let i = 0; i < 60; i++) { const q = camera(glMatrix, { at: [60, -2, 55], yaw: i * 3, pitch: 178, dist: 0.01, fov: 55, aspect: 0.46 }); gl.draws.length = 0; C.draw(gl, C.pick(gl, q.view, q.proj), k.name === '模型' ? b => own[b] : undefined); const mask = sent(gl, k), clip = clipOf(q); for (let v = 0; v < mask.length; v++) if (!mask[v]) assert.ok(!maybe(clip, k, v * 3), `${k.name} 站在原地轉頭 第 ${i} 格：漏了`); }
    const c = at(N), moved = gl.ups; let s; for (let i = 0; i < 200; i++) s = C.pick(gl, c.view, c.proj);
    const want = Array.from({ length: k.cut.box.length / 6 }, (_, r) => r).filter(r => !boxOut(c, k.cut.box, r * 6, m.CHUNK.tight)); assert.deepEqual([...s.ids], want, '停下來以後換回貼緊的'); assert.ok(gl.ups - moved <= 2, `停著 200 格最多再送 2 次（${gl.ups - moved}）`);
    const still = gl.ups; for (let i = 0; i < 300; i++) C.pick(gl, c.view, c.proj); assert.equal(gl.ups, still, '站著不動一次都不送'); assert.equal(gl.live.size, 1, '只有一個鏡頭在動：只用一份');
    for (let i = 0; i < 300; i++) { const q = camera(glMatrix, { at: [40 + i * 0.08, 0, 50], yaw: i * 0.5, pitch: 200, dist: 9, fov: 40 + i * 0.05, aspect: 0.46 }); C.pick(gl, q.view, q.proj); } assert.ok(gl.live.size <= 4, `邊走邊拉近拉遠（鏡片每格都不同）：不用開到 ${gl.live.size} 份`);
  }
  // 同一格兩個鏡頭（主畫面＋小窗）：各留一份，不互相擠掉；換第三個鏡頭時剛用的都還在
  const gl = fakeGl(), C = m.createChunks(t.M.chunks), [a, b, c] = [CAMS[1], CAMS[6], CAMS[11]], two = () => { C.pick(gl, b.view, b.proj); C.pick(gl, a.view, a.proj); };
  for (let i = 0; i < 150; i++) two(); const ups = gl.ups; for (let i = 0; i < 150; i++) two(); assert.equal(gl.ups, ups, '兩個鏡頭都不動：不重送');
  assert.equal(gl.live.size, 2); C.pick(gl, c.view, c.proj); const after = gl.ups; two(); assert.equal(gl.ups, after, '剛用的那兩份還在'); C.free(gl); assert.equal(gl.live.size, 0, '離圖全部還');
  // 漫畫：主格每格畫、四個小格輪流：都不動就不重送；主格在走，小格也不用跟著重挑。鏡頭再多，緩衝也只有 eyes 份
  const g2 = fakeGl(), D = m.createChunks(t.M.chunks), cells = [6, 11, 16, 21].map(i => CAMS[i]), page = (i, main) => { const q = cells[i % 4]; D.pick(g2, q.view, q.proj); D.pick(g2, main.view, main.proj); };
  for (let i = 0; i < 200; i++) page(i, a); const quiet = g2.ups; for (let i = 0; i < 200; i++) page(i, a); assert.equal(g2.ups, quiet, '漫畫五格都不動：不重送');
  const walk = i => camera(glMatrix, { at: [40 + i * 0.1, 0, 50], yaw: i * 0.4, pitch: 195, dist: 9, fov: 55, aspect: 0.46 }), lone = fakeGl(), L = m.createChunks(t.M.chunks); for (let i = 0; i < 160; i++) { page(i, walk(i)); const q = walk(i); L.pick(lone, q.view, q.proj); L.pick(lone, q.view, q.proj); } assert.ok(g2.ups - quiet <= lone.ups + 8, `主格在走時小格不用跟著重挑（${g2.ups - quiet}，只有主格是 ${lone.ups}）`);
  for (const q of CAMS.slice(0, 20)) D.pick(g2, q.view, q.proj); assert.equal(g2.live.size, m.CHUNK.eyes); const last = g2.ups; for (const q of CAMS.slice(20 - m.CHUNK.eyes, 20)) D.pick(g2, q.view, q.proj); assert.equal(g2.ups, last, '最近用的那幾份都還在'); D.free(g2); assert.equal(g2.live.size, 0);
}

// ---- 5. 遮擋詢問：著色器（OccluderFade.glsl 模式 4）會算數的點都要送到。那一段照原文重寫
const OCCLUDER = readFileSync(join(DASH, 'vendor/rbl/Renderer/Map/OccluderFade.js'), 'utf8'), RADIUS = Number(/const QUERY_RADIUS = ([\d.]+);/.exec(OCCLUDER)[1]);
function counts(p, e, f) {
  const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0), axis = sub(f, e), rel = sub(p, e), len = Math.max(Math.hypot(...axis), 0.01), k = Math.min(1, Math.max(0, dot(rel, axis) / (len * len)));
  const flat = Math.hypot(axis[0], axis[2]), q = Math.min(1, Math.max(0, (flat / len - 0.3) / 0.3)), s = q * q * (3 - 2 * q), hd = [axis[0], 0, axis[2]].map(v => v / Math.max(flat, 0.01)), cut = axis.map((v, i) => (v / len) * (1 - s) + hd[i] * s), n = Math.hypot(...cut);
  return Math.hypot(...rel.map((v, i) => v - axis[i] * k)) < RADIUS && dot(sub(p, f), cut) / n < -0.5;
}
function nearRules(m, t = townOf(m)) {
  assert.ok(RADIUS > 0 && RADIUS <= m.CHUNK.near, `原廠半徑 ${RADIUS} 要在餘量裡`);
  const k = t.kinds[1], b = k.pos, C = m.createChunks(k.cut); let hits = 0, few = 0, straight = 0, none = 0;
  for (let i = 0; i < 90; i++) {
    const r = rng(i + 77), open = i % 3 === 1, x = open ? 4 + r() * (W - 8) : 40 + r() * 34, z = open ? 4 + r() * (H - 8) : 40 + r() * 34, focus = [x, hill(x, z) - 1.3, z], c = camera(glMatrix, { at: focus, yaw: i % 9 ? r() * 360 : 90 * (i % 4), pitch: open ? 182 + r() * 12 : i % 9 ? 170 + r() * 70 : 180, dist: open ? 4 + r() * 4 : 4 + r() * 58, fov: 40 }), eye = [0, 1, 2].map(j => -(c.view[j * 4] * c.view[12] + c.view[j * 4 + 1] * c.view[13] + c.view[j * 4 + 2] * c.view[14])); if (!(i % 9)) straight++;
    const gl = fakeGl(); C.draw(gl, C.near(gl, c.view, focus), j => own[j]); const got = new Set(gl.draws.flatMap(d => Array.from({ length: d.length / 3 }, (_, q) => `${d[q * 3]},${d[q * 3 + 1]},${d[q * 3 + 2]}`)));
    for (let v = 0; v < k.index.length; v += 3) { const P = [0, 1, 2].map(j => [b[(v + j) * 9], b[(v + j) * 9 + 1], b[(v + j) * 9 + 2]]); let hit = false; if ([0, 1, 2].some(j => Math.min(P[0][j], P[1][j], P[2][j]) > Math.max(eye[j], focus[j]) + 1 || Math.max(P[0][j], P[1][j], P[2][j]) < Math.min(eye[j], focus[j]) - 1)) continue; for (let u = 0; u <= 8 && !hit; u++) for (let w = 0; w <= 8 - u && !hit; w++) hit = counts(P[0].map((q, j) => (q * (8 - u - w) + P[1][j] * u + P[2][j] * w) / 8), eye, focus); if (hit) { hits++; assert.ok(got.has(`${k.index[v]},${k.index[v + 1]},${k.index[v + 2]}`), `第 ${i} 個鏡頭：擋在前面的三角形沒送去問`); } }
    if (gl.draws.reduce((a, d) => a + d.length, 0) < k.index.length / 10) few++;
    const ups = gl.ups; if (!C.near(gl, c.view, focus).batches.length) none++; assert.equal(gl.ups, ups, '同一條線再問一次：不重送');
  }
  // 線剛好和某一軸平行：這一軸只看在不在外框（放大一個半徑）裡
  const wide = m.CHUNK.near; for (const [axis, off, hit] of [0, 1, 2].flatMap(a => [[a, 0.5, true], [a, 1 + wide - 0.05, true], [a, 1 + wide + 0.05, false], [a, 0.05 - wide, true], [a, -wide - 0.05, false]])) {
    const eye = [off, off, off], view = mat4.create(); eye[axis] = -6; const focus = [...eye]; focus[axis] = 6; mat4.identity(view); mat4.translate(view, view, eye.map(v => -v)); const gl = fakeGl(); assert.equal(m.createChunks({ rel: null, runs: Uint32Array.of(0, 0, 3, 0), box: Float32Array.of(0, 0, 0, 1, 1, 1), ends: Uint32Array.of(1) }).near(gl, view, focus).batches.length, Number(hit), `第 ${axis} 軸 ${off}`);
    focus[axis] = -wide - 0.05; assert.equal(m.createChunks({ rel: null, runs: Uint32Array.of(0, 0, 3, 0), box: Float32Array.of(0, 0, 0, 1, 1, 1), ends: Uint32Array.of(1) }).near(gl, view, focus).batches.length, 0, '主角後面的不算');
  }
  // 這次問到的塊數和上次一樣多、但不是同一塊：要換過去
  const pair = m.createChunks({ rel: null, runs: Uint32Array.of(0, 0, 3, 0, 6, 0), box: Float32Array.of(0, 0, 0, 1, 1, 1, 50, 0, 0, 51, 1, 1), ends: Uint32Array.of(2) }), g3 = fakeGl(), ask = x => { const view = mat4.create(); mat4.identity(view); mat4.translate(view, view, [-x, 6, -0.5]); return pair.near(g3, view, [x, 6, 0.5]); };
  assert.deepEqual([...ask(0.5).ids], [0]); assert.deepEqual([...ask(50.5).ids], [1]); assert.deepEqual([...ask(50.5).buffer.data.subarray(0, 3)], [3, 4, 5], '換一塊就重送'); assert.equal(g3.ups, 2);
  assert.ok(hits > 40 && straight >= 10 && few > 60, `樣本有擋到的（${hits}）、多半只送一成以下（${few}／90）`); assert.ok(none >= 5, `有 ${none} 個鏡頭旁邊一個模型都沒有：不用問顯示卡`);
}

// ---- 6. 會動的模型：真的 AnimatedModels.js（打包替換過）收模型、照時間跑，每個點隨時都在外框裡
async function animRules(m) {
  const make = code => code.replace(/^import .*$/gm, l => (l.includes('takeMoving') ? 'const g8lTakeMoving = () => [];' : l.includes('odin-map-chunks') ? l.replace("'../../../../odin-map-chunks.mjs'", `'${dataUrl(m.chunksSource)}'`) : l.includes('gl-matrix') ? `import glMatrix from '${url('vendor/rbl/Utils/gl-matrix.js')}';` : ''))
    .replace('const mat3 = glMatrix.mat3;', "const Client = { loadFile() {} }, WebGL = { createShaderProgram: () => ({}) }, GraphicsSettings = { performanceMode: false }, _vertexShader = '', _fragmentShader = '', G8lCamera = { get focus() { return globalThis.g8lFocus; } }, OccluderFade = { injectShader: s => s, QUERY: {}, renderOpaque: (g, u, f) => f(), renderQuery: (g, u, f) => { asked = true; f(); asked = false; } }; export let asked = false; export const cuts = []; const g8lKeep = (...a) => (cuts.push(g8lCutAnimated(...a)), cuts.at(-1));\nconst mat3 = glMatrix.mat3;") + '\nexport const all = () => _animatedModels;';
  const mod = await import(dataUrl(make(m.animSource).replace('g8lCreateChunks(g8lCutAnimated(', 'g8lCreateChunks(g8lKeep('))), A = mod.default, gl = fakeGl();
  const old = await import(dataUrl(make(ANIM))), gl0 = fakeGl(), sent = [0, 0]; for (const [i, g] of [gl, gl0].entries()) g.texSubImage2D = () => { sent[i]++; }; // old：原廠原封不動那一份，同一串時間、同一組鏡頭；sent：矩陣各重傳幾次
  gl0.getParameter = () => 8192; gl0.bindVertexArray = gl0.drawArrays = gl0.bufferData = () => {}; for (const d of animated(glMatrix)) old.default.add(gl0, d);
   let vao = null; const drawn = [], draw = gl.drawElements; gl.getParameter = () => 8192; gl.bindVertexArray = v => { vao = v; }; gl.createVertexArray = () => { const v = {}; gl.live.add(v); return v; }; gl.deleteVertexArray = v => gl.live.delete(v);
  let ab = null; const bind = gl.bindBuffer, fill = gl.bufferData; gl.bindBuffer = (t, b) => { if (t === 'ARRAY_BUFFER') ab = b; else bind(t, b); }; gl.bufferData = (t, ...a) => { if (t === 'ARRAY_BUFFER') ab.data = a[0]; else fill(t, ...a); }; gl.drawElements = (...a) => { draw(...a); drawn.push([mod.asked, vao, gl.draws.at(-1)]); };
  globalThis.g8lFocus = [60, 0, 50]; for (const d of animated(glMatrix)) A.add(gl, d); const list = mod.all(); for (const x of list) for (const i of [0, 1]) x.textureObjects[i] = { i };
  const whole = old.all(); sent.fill(0); let posed = 0; const away = camera(glMatrix, { at: [400, -1, 400], yaw: 200, pitch: 225 }); // away：一座都看不到的地方
  const place = (x, v) => { const b = x.buffer.data, a = v * 10, k = b[a + 9] * 16, M = whole[list.indexOf(x)].matrixData; return [0, 1, 2].map(i => M[k + i] * b[a] + M[k + 4 + i] * b[a + 1] + M[k + 8 + i] * b[a + 2] + M[k + 12 + i]); };
  let skipped = 0, shown = 0;
  for (let f = 0; f <= 220; f++) { // 一格 11 毫秒，一個動畫刻 38 毫秒：一個鏡頭看 8 格：刻到一半才入鏡的也要用那一刻開頭的時間
    const c = Math.floor(f / 8) % 3 === 2 ? away : CAMS[(Math.floor(f / 8) * 7) % CAMS.length]; drawn.length = 0; globalThis.g8lNow = (f * 11) % 2400; globalThis.g8lFocus = c === away ? [400, -1, 400] : [60, 0, 50]; A.render(gl, c.view, c.proj, null, {}, { direction: [0, 1, 0] }, f * 11); old.default.render(gl0, c.view, c.proj, null, {}, { direction: [0, 1, 0] }, f * 11);
    for (const [i, x] of list.entries()) if (drawn.some(d => d[1] === x.vao)) { posed++; assert.deepEqual(x.matrixData, whole[i].matrixData, `${x.filename} 第 ${f * 11} 毫秒：畫到的姿勢和原廠當下一樣`); } if (f === 0) continue; // 第一刻：後面的節還拿不到上一節的位置（原廠就這樣）
    for (const [i, x] of list.entries()) { const { runs, box } = mod.cuts[i]; for (let r = 0; r < box.length / 6; r++) for (let v = runs[r * 2]; v < runs[r * 2 + 2]; v++) for (const [j, q] of place(x, v).entries()) assert.ok(q >= box[r * 6 + j] - 1e-3 && q <= box[r * 6 + 3 + j] + 1e-3, `${x.filename} 第 ${f * 25} 毫秒：跑出外框`); }
    const clip = clipOf(c); for (const x of list) { const n = x.buffer.data.length / 10, got = new Uint8Array(n); let last = -1; for (const [ask, v, d] of drawn) if (!ask && v === x.vao) for (const i of d) { assert.ok(i > last, '會動的模型：先後變了'); last = i; got[i] = 1; }
      const k = { pos: Float32Array.from({ length: n }, (_, v) => place(x, v)).length ? Float32Array.from(Array.from({ length: n }, (_, v) => place(x, v)).flat()) : [], stride: 3, up: 0 }; for (let v = 0; v < n; v += 3) if (got[v]) shown++; else { skipped++; assert.ok(!maybe(clip, k, v), `${x.filename} 第 ${f * 25} 毫秒：畫面上可能有的沒送`); } }
  }
  assert.ok(posed > 60 && sent[0] > 20 && sent[0] < sent[1] * 0.85, `看不到就不算姿勢：重傳 ${sent[1]} → ${sent[0]} 次（畫到 ${posed} 次）`);
  assert.ok(shown > 200 && skipped > shown, `有送有略過（${shown}／${skipped}）`); assert.ok(drawn.length < 60);
  A.free(gl); assert.deepEqual([...gl.live].filter(o => o.kind !== 'texture'), [], '離圖：緩衝都還');
}

// ---- 7. 貼圖疊
const decodeOf = m => new Function('aAlpha', `let vG8lTex, vAlpha, own; ${m.STACK_VS.replaceAll('float ', 'let ').replaceAll('floor(', 'Math.floor(').replace('vec2(0.0)', 'null').replace(/vG8lTex = texelFetch\(uG8lTable, ivec2\(int\((\w+)\) - 1, 0\), 0\)\.rg \* 255\.0/, 'vG8lTex = $1 - 1').replace('fract(g8lA)', '(g8lA - Math.floor(g8lA))').replace(/vec4 g8lTop = vec4\((.*?)\); vG8lTex\.y \+= [^;]*;/, 'own = [$1];')} return own ? [vG8lTex, vAlpha, own] : [vG8lTex, vAlpha];`); // oxlint-disable-line typescript/no-implied-eval, no-new-func -- 著色器自己的式子
async function stackRules(m) {
  // 透明度與第幾張放在同一個數字：每一種都要能原樣拿回來（著色器的式子從原文抄）
  const infos = Array.from({ length: 300 }, (_, b) => ({ keptFrom: b * 256, kept: 256 })), v = new Float32Array(300 * 256 * 9); for (let i = 0; i < 300 * 256; i++) v[i * 9 + 8] = (i % 256) / 255; m.codeTexture(v, infos);
  const decode = decodeOf(m);
  for (let i = 0; i < 300 * 256; i++) { const [b, a] = decode(v[i * 9 + 8]); assert.ok(b === Math.floor(i / 256) && Math.fround(a) === Math.fround((i % 256) / 255), `第 ${i} 個：第幾張、透明度`); } assert.deepEqual(decode(1), [null, 1], '沒換過的數字照原樣'); assert.deepEqual(decode(0.5), [null, 0.5]);
  // 片段著色器：每一疊都讀得到自己那一個
  const pickFs = new Function('s', `${/if \(s < .*(?= \}$)/.exec(m.STACK_FS)[0].replaceAll('texture(uDiffuse, uv)', '0').replace(/texture\(uG8lStack\[(\d+)\], p\)/g, '$1 + 1')}`); for (let s = 0; s <= m.STACK.most; s++) assert.equal(pickFs(s), s, '第幾疊讀哪一張'); // oxlint-disable-line typescript/no-implied-eval, no-new-func -- 同上
  assert.ok(m.STACK.most + 3 <= 16 && !/\bflat\b/.test(m.STACK_FS), '手機一支著色器最多 16 張圖');
  // 分疊：一樣大的放一起、太大的切開、最多 most 疊、裝不下的照舊；搬完舊的都放掉
  const gl = fakeGl(), program = { uniform: { uG8lTable: 1, 'uG8lStack[0]': 2 } }, twin = { uniform: { uG8lTable: 3, 'uG8lStack[0]': 4 } }, said = () => gl.calls.filter(c => ['useProgram', 'uniform1i', 'uniform1iv'].includes(c[0])).map(c => [c[1], c[0] === 'uniform1iv' ? c[2].length : c[2]]), size = b => (b < 40 ? [256, 256] : b < 52 ? [128, 128] : [8 << (b % 7), 8 << Math.floor((b - 52) / 7)]), objects = Array.from({ length: 80 }, (_, b) => { const t = gl.createTexture(); t.g8lSize = size(b); return { complete: true, texture: t }; }); objects[60].texture.g8lSize = undefined;
  const was = objects.map(o => o.texture), S = m.createStacks(gl, program, 80), before = gl.live.size; assert.equal(before, 81);
  assert.deepEqual(said(), [[program, undefined], [1, 28], [2, 10]], '貼圖疊在第幾格'); program.g8lTell(twin); assert.deepEqual(said().slice(3), [[twin, undefined], [3, 28], [4, 10]], '不會丟點的那一份編好時也說一次');
  { const g = fakeGl(), told = []; g.useProgram = p => told.push(p); m.createStacks(g, { ...program, g8lPlain: twin }, 80); assert.deepEqual(told.map(p => p === twin), [false, true], '下一張圖兩份都要再說：換了新的 WebGL 環境，留著的那一份貼圖格全部歸零，沒洞的房子整筆被拒畫'); }
  for (let i = 0; i < 3; i++) { const n = gl.calls.filter(c => c[0] === 'texStorage3D').length; S.step(objects); assert.equal(gl.calls.filter(c => c[0] === 'texStorage3D').length, n + 1, '一格只搬一疊'); } for (let i = 0; i < 40; i++) S.step(objects);
  const kept = gl.calls.filter(c => c[0] === 'texStorage3D'), copies = gl.calls.filter(c => c[0] === 'copyTexSubImage3D'); assert.equal(kept.length, m.STACK.most, '最多幾疊'); assert.ok(kept.every(c => c[4] * c[5] * c[6] * 4 <= m.STACK.bytes && c[3] === 'RGBA8' && c[2] === 1), '一疊不超過上限'); assert.deepEqual([kept[0].slice(4), kept[1].slice(4), kept[2].slice(4)], [[256, 256, 32], [128, 128, 12], [256, 256, 8]], '裝最多張的先');
  assert.equal(copies.length, kept.reduce((a, c) => a + c[6], 0), '每一層都搬了'); objects.forEach((o, b) => assert.equal(S.has(b), !gl.live.has(was[b]), `第 ${b} 張：疊了的舊貼圖要放掉、沒疊的留著`)); assert.ok(!S.has(60) && objects[60].texture === was[60] && S.has(0) && objects[0].texture === null, '不知道長寬的不疊');
  const table = gl.calls.filter(c => c[0] === 'texImage2D').at(-1).at(-1); for (let b = 0; b < 80; b++) if (S.has(b)) { const i = copies.findIndex((c, q) => gl.calls.filter(x => x[0] === 'framebufferTexture2D' && x[4])[q][4] === was[b]); assert.equal(copies[i][5], table[b * 2 + 1], '表上的第幾層＝搬去的那一層'); assert.deepEqual(copies[i].slice(8), size(b), '搬整張'); }
  assert.deepEqual(gl.calls.filter(c => c[0] === 'bindFramebuffer').map(c => c[2]).slice(1, 2), ['was'], '讀取緩衝還回去'); assert.equal(gl.calls.filter(c => c[0] === 'activeTexture').at(-1)[1], 'TEXTURE0', '貼圖格還回第 0 格');
  const calls = gl.calls.length; S.step(objects); assert.equal(gl.calls.length, calls, '搬完就沒事');
  // 畫：連著疊好的併成一筆，中間有自己畫的就斷開；一個編號都不能少、先後不變
  const t = townOf(m), k = t.kinds[1], C = m.createChunks(k.cut), g2 = fakeGl(), s = C.pick(g2, CAMS[1].view, CAMS[1].proj), seen = s.batches.map(x => x[0]); assert.ok(seen.length >= 7, `樣本看得到 ${seen.length} 批`);
  for (const loose of [[], [seen[2]], [seen[0], seen.at(-1)], [seen[3], seen[4]], seen]) { g2.draws.length = g2.binds.length = 0; const stacks = { map: 'map', has: b => !loose.includes(b) }; C.draw(g2, s, b => own[b], stacks); let runs = 0, open = false; for (const b of seen) { if (loose.includes(b)) { runs++; open = false; } else if (!open) { runs++; open = true; } } assert.equal(g2.draws.length, runs, `自己畫 ${loose.length} 張時 ${runs} 筆`); assert.deepEqual(g2.binds, ['map', ...loose.filter(b => seen.includes(b)).sort((a, b) => a - b).map(b => own[b])]); const one = fakeGl(); C.draw(Object.assign(one, { el: null }), s, b => own[b]); assert.deepEqual(g2.draws.flatMap(d => [...d]), one.draws.flatMap(d => [...d]), '編號和不疊的時候一樣'); }
  S.free(); assert.deepEqual([...gl.live].filter(o => !was.includes(o) || S.has(was.indexOf(o))), [], '離圖：疊、表、畫框都還'); assert.equal(m.createStacks(gl, { uniform: {} }, 5), null, '著色器沒換過就不疊'); assert.equal(m.createStacks(gl, program, 0), null);
}

// ---- 7b. 小東西整個一起淡：每個角都知道自己那個東西的頂端中心（照打包換過的式子解回來），大東西、半透明的照原廠
function smallRules(m) {
  const mesh = (x, y, z, w, h, a = 1) => { const q = new Float32Array(12 * 9); for (let v = 0; v < 12; v++) q.set([x + (v & 1 ? w : -w) / 2, y - (v & 2 ? h : 0), z + (v & 4 ? w : -w) / 2, 0, 0, 0, 0, 0, a], v * 9); return q; }; // y 往下為正：y 是底、y − h 是頂
  function Model(list) { this.instances = list; } Model.prototype.compile = function () { return { meshes: [0, 1].flatMap(node => this.instances.map(([x, y, z, w, h, a]) => ({ [node]: mesh(x, y - node * h / 2, z, w, h / 2, a) }))) }; }; // 兩節：下半、上半
  function MapLoader() {} MapLoader.prototype.mergeMeshes = function (list) { list.sort((a, b) => (a.texture > b.texture ? 1 : -1)); }; m.smallThings(Model, MapLoader);
  const things = [[10, -4, 20, 2, 2], [30.3, -4, 20.7, 1.2, 2.2], [50, 0, 50, 8, 3], [60, 0, 60, 1, 9], [70, 0, 70, 2, 2, 0.5], [80.4, 5, 80.1, 3, 7.5]], small = [2, 1, 0, 0, 0, 3], tops = {}; // small：0 不是、1～3 窄中寬
  const list = new Model(things).compile().meshes.flatMap((n, k) => Object.entries(n).map(([t, q]) => ({ texture: `t${1 - t}`, mesh: q, who: k % things.length }))); new MapLoader().mergeMeshes(list, 0);
  const M = { buffer: Float32Array.from(list.flatMap(o => [...o.mesh])), infos: ['t0', 't1'].map((t, i) => ({ filename: t, vertOffset: i * 72, vertCount: 72 })) }; Object.assign(M, sharedVertices(M)); const index = M.index.slice(), decode = decodeOf(m); m.cutPosted({ type: 'MAP_MODELS', data: M });
  list.forEach((o, k) => { const [x, y, z, , h, a = 1] = things[o.who]; for (let c = k * 12; c < k * 12 + 12; c++) {
    const at = index[c] * 9, [batch, alpha, own] = decode(M.vertices[at + 8]), name = `第 ${o.who} 個的第 ${c} 角`; assert.equal(batch, k < 6 ? 0 : 1, `${name}：第幾張貼圖`); assert.ok(Math.abs(alpha - a) < 0.003, `${name}：透明度 ${alpha}`); assert.equal(Boolean(own), Boolean(small[o.who]), `${name}：是不是小東西`);
    if (own) { const top = [0, 1, 2].map(i => (Math.floor(M.vertices[at + i] * 4 + 0.5) + own[i]) / 4); [x, y - h, z].forEach((v, i) => assert.ok(Math.abs(top[i] - v) < 0.126, `${name}：頂端中心 ${i} ${top[i]}，應該是 ${v}`)); assert.deepEqual([...top, own[3] + 1], tops[o.who] ??= [...top, small[o.who]], `${name}：同一個東西每個角解回來是同一個點、一樣寬`); } } });
  const last = new Float32Array(9); last.set([0, 0, 0], 0); last[8] = 1023 * 256 + 255; for (const [x, y, z, half, want] of [[1.5, -7.5, 1.5, 1.5, [6, -30, 6, 2]], [-1.5, 0, -1.5, 0.2, [-6, 0, -6, 0]], [0, -7.5, 1.5, 1.5, [0, -30, 6, 2]], [9, -99, -9, 1, [6, -30, -6, 1]]]) { last[8] = 1023 * 256 + 255; m.codeSmall(last, [0], [[0, 1, x, y, z, half]]); const [b, a, own] = decode(last[8]); assert.deepEqual([b, a, own.map(d => d + 0)], [1022, 1, want], '第 1023 張也沒有誤差；超出範圍就靠邊'); }
  const next = models(); Object.assign(next, sharedVertices(next)); m.cutPosted({ type: 'MAP_MODELS', data: next }); for (let v = 8; v < next.vertices.length; v += 9) assert.equal(next.vertices[v] % 1, 0, '上一張圖的名單不留到下一張');
}

// ---- 8. FPS-9：完全沒洞的排前面（先畫房子、再畫地面與天空、最後才是有洞的樹葉）
function frontRules(m, t = townOf(m)) {
  assert.deepEqual(t.M.infos.map(i => i.thin === true), [false, false, false, false, false, false, false, true, true], '有半透明的那幾批要記下來');
  const k = t.kinds[1], gl = fakeGl(), C = m.createChunks(k.cut), solid = [1, 1, 0, 1, 1, 0, 1, 0, 0], cams = CAMS.slice(0, 12), flat = () => gl.draws.flatMap(d => [...d]);
  const runs = (s, keep) => [...s.ids].filter(r => keep(solid[k.cut.ends.findIndex(e => r < e)])).flatMap(r => [...k.index.subarray(k.cut.runs[r * 2], k.cut.runs[r * 2 + 2])]); // 標準答案：挑中的那幾段，照原本的編號
  const plain = (c, i) => { const s = C.pick(gl, c.view, c.proj); gl.draws.length = 0; C.draw(gl, s, b => own[b]); assert.deepEqual(flat(), runs(s, () => true), `第 ${i} 個鏡頭：沒要求的視角照原本的先後`); };
  assert.equal(C.pick(gl, cams[0].view, cams[0].proj, true).ahead, 0, '貼圖還沒載好：不分'); cams.forEach(plain); C.rank(solid); let both = 0;
  for (const [i, c] of cams.entries()) {
    const s = C.pick(gl, c.view, c.proj, true), part = (p, stacks) => { gl.draws.length = gl.binds.length = 0; C.draw(gl, s, b => own[b], stacks, p); return { list: flat(), n: gl.draws.length }; }, want = v => runs(s, q => q === v);
    assert.deepEqual(part(1).list, want(1), `第 ${i} 個鏡頭：先畫的就是沒洞的，先後不變`); assert.deepEqual(part(2).list, want(0), `第 ${i} 個鏡頭：剩下的，先後不變`); assert.deepEqual(part(0).list, [...want(1), ...want(0)]);
    if (want(1).length && want(0).length) both++; for (const v of [1, 0]) assert.equal(part(v ? 1 : 2, { map: 'map', has: () => true }).n, Number(want(v).length > 0), '疊好的各併成一筆');
    plain(c, i);
  }
  assert.ok(both >= 8, `樣本兩種都看得到（${both}）`);
}

// ---- 9. 夜燈：照得到畫面任何一點的燈一定留著，整顆在鏡頭外的多半拿掉
function ballRules(m) {
  const r = rng(41); let kept = 0, all = 0, lit = 0;
  for (const c of CAMS) { const see = m.seesBall(c.view, c.proj), clip = clipOf(c); for (let i = 0; i < 40; i++) {
    const R = 1.5 + r() * 11, at = [c.focus[0] + (r() - 0.5) * 90, c.focus[1] + (r() - 0.7) * 20, c.focus[2] + (r() - 0.5) * 90], ok = see(...at, R); let hit = false; all++; if (ok) kept++;
    for (let k = 0; k < 240 && !hit; k++) { const a = r() * 6.2832, b = Math.acos(2 * r() - 1), q = R * 0.999 * Math.cbrt(r()), p = [at[0] + q * Math.sin(b) * Math.cos(a), at[1] + q * Math.cos(b), at[2] + q * Math.sin(b) * Math.sin(a)], v = n => clip[n] * p[0] + clip[4 + n] * p[1] + clip[8 + n] * p[2] + clip[12 + n]; hit = v(3) > 0 && Math.abs(v(0)) < v(3) && Math.abs(v(1)) < v(3); }
    if (hit) { lit++; assert.ok(ok, '照得到畫面的燈不准拿掉'); }
    const far = Math.min(...[[0, 1], [0, -1], [1, 1], [1, -1]].map(([a, q]) => { const n = [0, 4, 8, 12].map(j => clip[j + 3] + q * clip[j + a]); return (n[0] * at[0] + n[1] * at[1] + n[2] * at[2] + n[3]) / Math.hypot(n[0], n[1], n[2]); })); if (Math.abs(far + R + 0.1) > 1e-3) assert.equal(ok, far + R + 0.1 > 0, '整顆在某一邊外面的都要拿掉'); // 四個側面自己從投影矩陣算
  } }
  assert.ok(lit > 200 && kept < all * 0.6, `樣本照得到 ${lit}、留下 ${kept}／${all}`); assert.ok(m.seesBall(new Float32Array(16), new Float32Array(16))(1, 2, 3, 4), '還沒有鏡頭時全留');
}

// ---- 10. C8：不會丟點的那一份——只拿掉 discard 那幾句，其他一個字都不動；有拿不掉的就不做；屬性位置不一樣（共用頂點排法）、編不出來都不用
function plainRules(m) {
  const fs = 'void main() {\n  if (a < 0.1)\n    discard;\n  x = f(b);\n  if (max(c.r, max(c.g, c.b)) < 0.07 * d) discard;\n  if (!fade(p, t.a)) {\n    discard;\n  }\n  if (k) { y = 1.0; }\n}';
  assert.equal(m.opaqueOnly(fs), 'void main() {\n  \n  x = f(b);\n  \n  \n  if (k) { y = 1.0; }\n}', '只拿掉丟點那幾句'); assert.equal(m.opaqueOnly('void main() { while (k) { discard; } }'), null, '有拿不掉的就不做');
  const words = s => s.split(/\s+/).join(' ');
  for (const [name, real] of [['地面', injectGround(groundVs, groundFs).fs], ['房子', injectModels(modelsFs.replace('// #include OccluderFade.glsl', fadeGlsl))]]) { // 正式的兩支：各兩句，拿掉之後就沒有了
    const out = m.opaqueOnly(real), gone = [...real.matchAll(/if [^;{]*(?:\{\s*)?discard;(?:\s*\})?/g)].map(x => x[0]); assert.equal(gone.length, 2, `${name}：丟點的有兩句`); assert.equal(words(gone.reduce((t, g) => t.replace(g, ''), real)), words(out), `${name}：其他的一個字都沒動`);
  }
  // 開關開了才編（關著不多花載圖的時間）、只編一次；共用同一個頂點排法，屬性位置排得不一樣就不用
  const gone = [], told = [], gl = { deleteProgram: p => gone.push(p) }, good = { attribute: { b: 1, a: 0 } }, off = { attribute: { a: 1, b: 0 } }, main = make => { const p = { attribute: { a: 0, b: 1 }, n: 0, g8lMake: () => { p.n++; return make(); }, g8lTell: x => told.push(x) }; return p; }, ask = p => [m.plainOf(gl, p), m.plainOf(gl, p), p.n];
  const p = main(() => good), q = main(() => off), bad = main(() => { throw new Error('編不過'); });
  m.MAP.plain = false; assert.deepEqual(ask(p), [null, null, 0], '開關關著：不編、不用'); m.MAP.plain = true; assert.deepEqual([ask(p), told], [[good, good, 1], [good]], '開了才編、只編一次，貼圖疊在第幾格跟它說一次'); m.MAP.plain = false; assert.equal(m.plainOf(gl, p), null, '玩到一半關掉：馬上用回原本那支'); m.MAP.plain = true;
  assert.deepEqual([ask(q), gone, told.length], [[null, null, 1], [off], 1], '屬性位置不一樣的不用、刪掉'); assert.deepEqual(ask(bad), [null, null, 1], '編不出來就照舊，不再試'); assert.deepEqual([null, {}].map(x => m.plainOf(gl, x)), [null, null], '還沒有程式：照舊');
}

// ---- 11. 俯視也不混色：背景記的「這一段完全不透明」要和真的取樣一樣（格色圖線性內插，每片地撒點自己算），鏡頭裡挑中的全都是才算
function clearRules(m) {
  const w = W / 2, h = H / 2, r = rng(77), color = new Uint8Array(w * h * 4).fill(255); for (let k = 0; k < 40; k++) color[Math.floor(r() * w * h) * 4 + 3] = k % 2 ? 0 : 254; for (let x = 0; x < w; x++) color[(x + (h - 1) * w) * 4 + 3] = 0; color[3] = 0; // 散在各處的洞、差一階的、最下面一整排、左上角那格（牆的座標是 0, 0，不能去看它）
  const mesh = clientCut(ground()), n = mesh.length / 12; for (let v = 0; v < n; v += 6) if (mesh[v * 12 + 1] !== mesh[(v + 4) * 12 + 1] && v % 5 === 0) for (let k = v; k < v + 6; k++) mesh[k * 12 + 10] = mesh[k * 12 + 11] = 0; // 有幾面當成牆：沒有格色
  const d = { mesh, index: Uint32Array.from({ length: n }, (_, i) => i), tileColor: color, width: w, height: h }; m.cutPosted({ type: 'MAP_GROUND', data: d }); const { runs, clear } = d.chunks; assert.equal(clear.length, runs.length / 2 - 1);
  const alpha = (x, y) => color[(Math.min(w - 1, Math.max(0, x)) + Math.min(h - 1, Math.max(0, y)) * w) * 4 + 3], tap = (u, v) => { const x = u * w - 0.5, y = v * h - 0.5, i = Math.floor(x + 1e-4), j = Math.floor(y + 1e-4), a = Math.max(0, x - i), b = Math.max(0, y - j); return [[0, 0, (1 - a) * (1 - b)], [1, 0, a * (1 - b)], [0, 1, (1 - a) * b], [1, 1, a * b]].reduce((s, [p, q, k]) => s + (k > 1e-3 ? alpha(i + p, j + q) * k : 255 * k), 0); };
  let good = 0, bad = 0; for (let k = 0; k < clear.length; k++) { let low = 255, near = false; for (let v = runs[k * 2]; v < runs[k * 2 + 2]; v += 3) { const c = [0, 1, 2].map(i => [mesh[(v + i) * 12 + 10], mesh[(v + i) * 12 + 11]]); if (c.every(p => p[0] === 0 && p[1] === 0)) continue; for (const [u, q] of c) for (let e = 0; e < 25; e++) if (alpha(Math.round(u * w - 0.5) + e % 5 - 2, Math.round(q * h - 0.5) + Math.floor(e / 5) - 2) !== 255) near = true; for (let t = 0; t < 24; t++) { let a = r(), b = r(); if (a + b > 1) { a = 1 - a; b = 1 - b; } if (t < 3) { a = Number(t === 1); b = Number(t === 2); } low = Math.min(low, tap(c[0][0] + a * (c[1][0] - c[0][0]) + b * (c[2][0] - c[0][0]), c[0][1] + a * (c[1][1] - c[0][1]) + b * (c[2][1] - c[0][1]))); } } if (low < 254.99) bad++; assert.ok(low > 254.99 || !clear[k], `第 ${k} 段：有半透明的地方（${low.toFixed(2)}）卻記成不透明`); assert.ok(clear[k] || near, `第 ${k} 段：附近兩格都不透明，要記成不透明`); if (clear[k]) good++; }
  assert.ok(bad > 10 && good > clear.length * 0.4 && good <= clear.length - bad, `樣本：${clear.length} 段裡 ${good} 段記成不透明、${bad} 段真的有半透明`);
  const C = m.createChunks(d.chunks), gl = fakeGl(); let yes = 0, no = 0; for (const c of CAMS) { const s = C.pick(gl, c.view, c.proj), want = [...s.ids].every(i => clear[i] === 1); assert.equal(s.clear, want, '挑中的全都不透明才算'); if (s.ids.length) want ? yes++ : no++; } assert.ok(no > 5, `鏡頭：全不透明 ${yes}、有半透明 ${no}`);
  const all = m.createChunks({ ...d.chunks, clear: new Uint8Array(clear.length).fill(1) }); assert.equal(all.pick(gl, CAMS[0].view, CAMS[0].proj).clear, true); assert.equal(m.createChunks({ ...d.chunks, clear: undefined }).pick(gl, CAMS[0].view, CAMS[0].proj).clear, false, '沒有這張表就照原廠');
}

// ---- 12. 沒洞的先畫：同一平面上疊在一起的要照原本的先後（深度一樣時後畫的贏）；離線找的那支腳本找得到、名單裡的真的不提前
function tieRules(m) {
  const flat = (x0, z0, x1, z1, y) => [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x1, y, z1], [x0, y, z1], [x0, y, z0]], wall = (x0, x1, turned = false) => { const v = [[x0, 0, 5], [x1, 0, 5], [x1, 4, 5], [x1, 4, 5], [x0, 4, 5], [x0, 0, 5]]; return turned ? v.toReversed() : v; }, lean = (a, z) => [[a, 0, z], [a + 3, 3, z], [a + 3, 3, z + 4], [a + 3, 3, z + 4], [a, 0, z + 4], [a, 0, z]];
  const parts = [flat(0, 0, 8, 8, -1.004), flat(-1, -1, 9, 9, -1), wall(0, 4), wall(2, 10, true), wall(10, 14), wall(9, 12), lean(20, 0), lean(20, 1), wall(30, 40).map(([x, y, z]) => [x, y, z + 0.0005]), wall(33, 35)], solid = [0, 1, 0, 1, 1, 1, 0, 1, 1, 1].map(Boolean); // 花（有洞）、草地（低 0.004 格）、海報（有洞）、牆（反面朝前）、只靠著邊的磚、壓在牆和磚上的漆、斜面一對、只有沒洞的一對
  const infos = []; let at = 0; const buffer = Float32Array.from(parts.flatMap(p => { infos.push({ vertOffset: at, vertCount: p.length }); at += p.length; return p.flatMap(v => [...v, 0, 0, 0, 0, 0, 1]); })), ties = tiesOf(buffer, infos);
  assert.deepEqual(ties.map(String).sort(), ['2,3', '3,5', '4,5', '6,7', '8,9'], `同一平面真的疊到的才算（差 ${GAP} 格內）；差 0.004 格的花圃、只靠著邊的都不算`);
  assert.deepEqual([...keepOrder(ties, solid)].sort(), [3, 5, 7], '牆前面有海報；壓在牆上的漆連帶；只有沒洞的疊在一起時先後本來就不變'); assert.deepEqual([...keepOrder(ties, solid.map(() => true))], []);
  // 名單裡的：背景執行緒標成不提前（大小寫、資料夾不影響），別的不動
  const [name] = m.TIED, M = models(); assert.ok(m.TIED.size >= 4 && m.TIED.has('glst-cstle7_1.bmp') && [...m.TIED].every(n => n === n.toLowerCase() && !n.includes('\\'))); Object.assign(M, sharedVertices(M)); M.infos[0].filename = 'data\\texture\\' + name.toUpperCase(); M.infos[4].filename = `data\\texture\\\xc7\xc1\\${name}`; M.infos[5].filename = undefined; m.cutPosted({ type: 'MAP_MODELS', data: M });
  assert.deepEqual(M.infos.map(i => i.thin === true), [true, false, false, false, true, false, false, true, true], '名單裡的兩張、本來就半透明的兩張');
}

const RULES = { 同平面照原本先後: tieRules, 俯視也不混色: clearRules, 不會丟點的那一份: plainRules, 夜燈照不照得到: ballRules, 沒洞的排前面: frontRules, 切塊表: cutRules, 樹擺動的餘量: swayRules, 每個鏡頭不漏不亂不多: pickRules, 鏡頭會動: moveRules, 遮擋詢問: nearRules, 會動的模型: animRules, 貼圖疊: stackRules, 小東西整個一起淡: smallRules };
for (const [name, rule] of Object.entries(RULES)) test(`FPS-8 ${name}`, { timeout: 60_000 }, async () => { await rule(await load()); });

// 每個判斷改壞一次：[說明, 哪個檔, 原文, 換成, 該由哪條抓到]
const MUTANTS = [
  ['故意少畫一塊', 'chunks', '    return n;\n  }\n  return {', '    return Math.max(0, n - 1);\n  }\n  return {', '每個鏡頭不漏不亂不多'],
  ['故意少畫中間一塊', 'chunks', '      seen[n++] = i;\n    }\n    return n;', '      if (i !== 40) seen[n++] = i;\n    }\n    return n;', '每個鏡頭不漏不亂不多'],
  ['一面自己就差太遠沒換 32 位元', 'chunks', 'big ||= h - l > 65535;', '', '切塊表'],
  ['一律 32 位元', 'chunks', 'big ||= h - l > 65535;', 'big = true;', '切塊表'],
  ['編號差太遠不拆', 'chunks', 'if (k !== key || Math.max(hi, h) - Math.min(lo, l) > 65535)', 'if (k !== key)', '切塊表'],
  ['剛好放得下也拆', 'chunks', '> 65535)', '> 65534)', '切塊表'],
  ['不照位置切', 'chunks', 'if (k !== key || Math', 'if (Number.isNaN(key) || Math', '切塊表'],
  ['底數沒跟著變小', 'chunks', 'runs[runs.length - 1] = lo = Math.min(lo, l);', 'lo = Math.min(lo, l);', '切塊表'],
  ['最大編號沒記', 'chunks', 'hi = Math.max(hi, h);\n', '\n', '切塊表'],
  ['外框少看一個角', 'chunks', 'for (let j = 0; j < face; j++) for (let i = 0; i < 3; i++) { const q', 'for (let j = 0; j < face - 1; j++) for (let i = 0; i < 3; i++) { const q', '切塊表'],
  ['外框少看深度', 'chunks', 'for (let i = 0; i < 3; i++) { const q = pos[', 'for (let i = 0; i < 2; i++) { const q = pos[', '切塊表'],
  ['每張貼圖到第幾段記錯', 'chunks', 'last.push(runs.length / 2);', 'last.push(runs.length / 2 - 1);', '切塊表'],
  ['沒收尾', 'chunks', 'runs.push(v, 0); const rel', 'runs.push(v - 3, 0); const rel', '切塊表'],
  ['浪只往上留', 'chunks', 'box[o + 4] += wave;', '', '切塊表'],
  ['浪只往下留', 'chunks', 'box[o + 1] -= wave;', '', '切塊表'],
  ['浪高是負的沒管', 'chunks', 'wave = Math.abs(d.water?.waveHeight || 0);', 'wave = d.water?.waveHeight || 0;', '切塊表'],
  ['整份編號也照送', 'chunks', 'i.thin = true; d.index = null;', 'i.thin = true;', '切塊表'],
  ['沒有切塊資料也硬挑', 'chunks', 'if (!cut?.box?.length) return null;', 'if (!cut) return null;', '切塊表'],
  ['擺動不留餘量', 'chunks', 'swayBoxes(d.chunks.box, low); ', '', '樹擺動的餘量'],
  ['擺動只留一邊', 'chunks', 'box[o + 3] += m; box[o + 5] += m;', 'box[o + 3] += m;', '樹擺動的餘量'],
  ['擺動算式少一段', 'chunks', '(0.55 + 0.45 + 0.18)', '(0.55 + 0.45)', '樹擺動的餘量'],
  ['風算太小', 'chunks', 'wind: 1.5,', 'wind: 1,', '樹擺動的餘量'],
  ['四捨五入沒留', 'chunks', 'low - box[o + 1] + 0.125', 'low - box[o + 1] - 0.5', '樹擺動的餘量'],
  ['地面只看一塊', 'chunks', 'z <= cell(box[o + 5], ground.h); z++', 'z <= cell(box[o + 2], ground.h); z++', '樹擺動的餘量'],
  ['地面只看一欄', 'chunks', 'x <= cell(box[o + 3], ground.w); x++', 'x <= cell(box[o], ground.w); x++', '樹擺動的餘量'],
  ['地面取最高', 'chunks', 'low = Math.max(low, ground.low[', 'low = Math.min(ground.low[', '樹擺動的餘量', ' + x])', ' + x], 1e9)'],
  ['沒有高度表就不留', 'chunks', 'let low = ground ? -Infinity : Infinity;', 'let low = -Infinity;', '樹擺動的餘量'],
  ['放寬變縮小', 'chunks', 'tight: [1.05, 0.5, 0]', 'tight: [0.85, 0, 0]', '每個鏡頭不漏不亂不多'],
  ['少看一邊', 'chunks', '|| d0 * box[o + dx] + d1 * box[o + dy] + d2 * box[o + dz] + d3 < 0) continue;', ') continue;', '每個鏡頭不漏不亂不多'],
  ['挑錯那個角', 'chunks', 'far = v => (v > 0 ? 3 : 0)', 'far = v => (v > 0 ? 0 : 3)', '每個鏡頭不漏不亂不多'],
  ['中心偏了沒算', 'chunks', 'k * p[i + 3] + sign * p[i + axis]', 'k * p[i + 3] + (i === 8 ? 0 : sign * p[i + axis])', '每個鏡頭不漏不亂不多'],
  ['兩邊當成同一邊', 'chunks', 'k * p[i + 3] + sign * p[i + axis]', 'k * p[i + 3] + p[i + axis]', '每個鏡頭不漏不亂不多'],
  ['正交的平移沒算', 'chunks', '+ (i === 3 ? d : 0)', '', '每個鏡頭不漏不亂不多'],
  ['正交擠掉主畫面', 'chunks', 'if (proj[15] === 1) { fill(gl, sun, choose(view, proj, CHUNK.exact)); return sun; }', 'if (proj[15] === 1) { fill(gl, views[0], choose(view, proj, CHUNK.exact)); return views[0]; }', '每個鏡頭不漏不亂不多'],
  ['正交也放寬', 'chunks', 'choose(view, proj, CHUNK.exact)', 'choose(view, proj, CHUNK.loose)', '每個鏡頭不漏不亂不多'],
  ['正交那份沒還', 'chunks', '[...views, sight, sun]', '[...views, sight]', '每個鏡頭不漏不亂不多'],
  ['多幾格沒算', 'chunks', 'side[s * 4 + 3] += slack *', 'side[s * 4 + 3] += 0 *', '每個鏡頭不漏不亂不多'],
  ['底數沒加', 'chunks', 'list[at++] = rel[j] + base;', 'list[at++] = rel[j];', '每個鏡頭不漏不亂不多'],
  ['下一張貼圖沒換', 'chunks', 'b++; open = null; }', 'b++; }', '每個鏡頭不漏不亂不多'],
  ['貼圖對錯一張', 'chunks', 'while (r >= ends[b]) b++;', 'while (r > ends[b]) b++;', '每個鏡頭不漏不亂不多'],
  ['燈不看半徑', 'chunks', '+ (r + 0.1) * k >= 0', '>= 0', '夜燈照不照得到'], ['燈少看一邊', 'chunks', 'return (x, y, z, r) => n.every((k, i) =>', 'return (x, y, z, r) => n.every((k, i) => i === 2 ||', '夜燈照不照得到'], ['燈全留', 'chunks', '+ (r + 0.1) * k >= 0', '+ (r + 99) * k >= 0', '夜燈照不照得到'],
  ['有洞的排前面', 'chunks', 's.split ? [1, 0] : [0]', 's.split ? [0, 1] : [0]', '沒洞的排前面'],
  ['沒記分到哪裡', 'chunks', 'if (part) s.ahead = s.batches.length;', '', '沒洞的排前面'],
  ['俯視也換了先後', 'chunks', 'v.split === split && holds(v.side)', 'holds(v.side)', '沒洞的排前面'],
  ['換了先後沒重送', 'chunks', 's.split = split; s.ids = null;', 's.split = split;', '沒洞的排前面'],
  ['貼圖沒載好就分', 'chunks', 'ahead && front !== null', 'ahead', '沒洞的排前面'],
  ['半透明的沒記', 'stacks', 'if (k < 255) info.thin = true;', '', '沒洞的排前面'],
  ['送的塊不夠大', 'chunks', 'size = Math.ceil(total / step) * step', 'size = Math.floor(total / step) * step', '每個鏡頭不漏不亂不多'],
  ['大小每次都不同', 'chunks', 'size = Math.ceil(total / step) * step', 'size = total', '每個鏡頭不漏不亂不多'],
  ['編號緩衝不解開', 'chunks', '      if (more) gl.drawElements(gl.TRIANGLES, more, gl.UNSIGNED_INT, first * 4);\n      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);', '      if (more) gl.drawElements(gl.TRIANGLES, more, gl.UNSIGNED_INT, first * 4);', '每個鏡頭不漏不亂不多'],
  ['沒載好也畫', 'chunks', 'if (!t) continue; ', '', '每個鏡頭不漏不亂不多'],
  ['永遠沿用上次的', 'chunks', "if (!(a * eye[0] + b * eye[1] + c * eye[2] + w[s + 3] >= 0)) return false;", 'if (Number.isNaN(a)) return false;', '鏡頭會動'],
  ['只看眼睛不看方向', 'chunks', 'if (!(a * corner[k] + b * corner[k + 1] + c * corner[k + 2] >= 0)) return false;', ';', '鏡頭會動'],
  ['每格都重挑', 'chunks', 'let s = views.find(v => v.split === split && holds(v.side));', 'let s = null;', '鏡頭會動'],
  ['小格擠掉彼此', 'chunks', 'eyes: 6,', 'eyes: 3,', '鏡頭會動'],
  ['一個鏡頭也開好幾份', 'chunks', 'views.find(v => v.lens === lens) ?? ', '', '鏡頭會動'],
  ['沒記是哪個鏡片', 'chunks', 's.lens = lens; ', '', '鏡頭會動'],
  ['沒人用的不先用', 'chunks', 'views.find(v => v.used < clock - 12) ?? ', '', '鏡頭會動'],
  ['小格還在用就被換掉', 'chunks', 'v.used < clock - 12', 'v.used < clock - 4', '鏡頭會動'],
  ['動的時候不放寬', 'chunks', 's.loose = clock - made < 20;', 's.loose = false;', '鏡頭會動'],
  ['轉的餘量沒留', 'chunks', 'k = wide + turn * p[axis * 5]', 'k = wide', '鏡頭會動'],
  ['沒記下這次的範圍', 'chunks', 's.side.set(side);', '', '鏡頭會動'],
  ['停下來不換回貼緊', 'chunks', "if (!s || (s.loose && clock - s.made > 90))", 'if (!s)', '鏡頭會動'],
  ['一開始就放寬', 'chunks', 'let clock = 0, made = -Infinity;', 'let clock = 0, made = 0;', '每個鏡頭不漏不亂不多'],
  ['擠掉剛用的那份', 'chunks', '(b.used < a.used ? b : a)', '(b.used > a.used ? b : a)', '鏡頭會動'],
  ['沒記最近用的', 'chunks', 's.used = clock; return s;', 'return s;', '鏡頭會動'],
  ['一樣也重送', 'chunks', '    if (same) return;\n', '', '遮擋詢問'],
  ['段數一樣就當一樣', 'chunks', 'for (let i = 0; same && i < n; i++) same = s.ids[i] === seen[i];', '', '遮擋詢問'],
  ['離圖沒還', 'chunks', 'if (s.buffer) gl.deleteBuffer(s.buffer);', '', '鏡頭會動'],
  ['膠囊半徑改小', 'chunks', 'near: 0.71,', 'near: 0.65,', '遮擋詢問'],
  ['外框漏一個', 'chunks', '        if (a <= b) seen[n++] = i;', '        if (a <= b && i % 9) seen[n++] = i;', '遮擋詢問'],
  ['詢問不留半徑', 'chunks', 'const r = CHUNK.near,', 'const r = 0,', '遮擋詢問'],
  ['詢問漏掉平行的', 'chunks', 'if (from > 0 || to < 0) b = -1; continue;', 'b = -1; continue;', '遮擋詢問'],
  ['詢問只看一半', 'chunks', 'let a = 0, b = 1; // 線段', 'let a = 0, b = 0.5; // 線段', '遮擋詢問'],
  ['詢問整張都送', 'chunks', '        if (a <= b) seen[n++] = i;', '        seen[n++] = i;', '遮擋詢問', "box[o + 4] < lo[1]) continue;", 'box[o + 4] < lo[1]) { seen[n++] = i; continue; }'],
  ['詢問外面的條件反了', 'chunks', 'if (box[o] > hi[0] ||', 'if (box[o] < hi[0] ||', '遮擋詢問'],
  ['看得到也沒算姿勢', 'anim', '\t\tg8lPose(gl, model);\n\n\t\t//', '\t\t//', '會動的模型'], ['看不到也照算', 'anim', '\tif (force) {\n\t\tg8lPose(gl, model);\n\t}', '\tg8lPose(gl, model);', '會動的模型'], ['算成現在的時間', 'anim', '\tconst frame = model.lastFrame;\n', '\tconst frame = globalThis.g8lNow;\n', '會動的模型'],
  ['會轉的當不轉', 'chunks', 'node.rotKeyframes.length || node.rotangle ?', 'node.rotKeyframes.length > 9 ?', '會動的模型'],
  ['會移的只看第一格', 'chunks', 'node.posKeyframes.map(k => k._vec)', '[node.posKeyframes[0]._vec]', '會動的模型'],
  ['會縮放的不看', 'chunks', 'node.scaleKeyFrames.map(k => k._vec)', '[[1, 1, 1]]', '會動的模型'],
  ['上一節沒算', 'chunks', "n = n.parentname && n.parentname !== n.name ? model._nodeMap[n.parentname] : null;", 'n = null;', '會動的模型'],
  ['擺正沒算', 'chunks', 'return moved(model._boxMat, ball);', 'return ball;', '會動的模型'],
  ['實例放大沒算', 'chunks', '.concat(r * Math.max(', '.concat(r * Math.min(1, ', '會動的模型'],
  ['半徑沒算', 'chunks', 'b[2] - c[2]) + b[3]);', 'b[2] - c[2]));', '會動的模型'],
  ['透明度沒乘回來', 'stacks', 'Math.round(vertices[v * 9 + 8] * 255)', 'Math.round(vertices[v * 9 + 8] * 254)', '貼圖疊'],
  ['第幾張差一', 'stacks', '(b + 1) * 256 +', 'b * 256 +', '貼圖疊'],
  ['不透明的除出來差一點', 'stacks', 'g8lA > 254.5 ? 1.0 : g8lA / 255.0', 'g8lA / 256.0', '貼圖疊'],
  ['沒換過的也拆', 'stacks', 'if (aAlpha >= 256.0)', 'if (aAlpha >= 0.0)', '貼圖疊'],
  ['讀錯疊', 'stacks', 'uG8lStack[${a - 1}]', 'uG8lStack[${a === 5 ? 3 : a - 1}]', '貼圖疊'],
  ['只看自己那一節', 'chunks', 'for (let k = j; k < out.meshes.length; k += n) own.push', 'for (let k = j; k < n; k += n) own.push', '小東西整個一起淡'], ['大東西也算', 'chunks', 'hi[0] - lo[0] <= SMALL.wide && hi[2] - lo[2] <= SMALL.wide && ', '', '小東西整個一起淡'], ['太高的也算', 'chunks', ' && hi[1] - lo[1] <= SMALL.tall)', ')', '小東西整個一起淡'], ['排好先後之前就數', 'chunks', 'const got = mergeMeshes.call(this, objects, size); let v = 0; small = [];', 'let v = 0; small = [];', '小東西整個一起淡', 'v = end; } return got;', 'v = end; } return mergeMeshes.call(this, objects, size);'],
  ['半透明的也換', 'stacks', 'if (vertices[o + 8] % 256 === 255) {', 'if (vertices[o + 8] % 1 === 0) {', '小東西整個一起淡'], ['左右前後對調', 'stacks', 'q(g(x) - g(vertices[o])) + 13 * (q(g(z) - g(vertices[o + 2]))', 'q(g(z) - g(vertices[o + 2])) + 13 * (q(g(x) - g(vertices[o]))', '小東西整個一起淡'], ['沒靠到同一組格線', 'stacks', 'q(g(x) - g(vertices[o]))', 'q(g(x - vertices[o]))', '小東西整個一起淡'], ['都當成一樣寬', 'stacks', 'const wide = half <= 0.65 ? 0 : half <= 1.15 ? 1 : 2;', 'const wide = 1;', '小東西整個一起淡'], ['寬度沒送', 'chunks', ', Math.max(hi[0] - lo[0], hi[2] - lo[2]) / 2];', '];', '小東西整個一起淡'], ['小東西變半透明', 'stacks', 'g8lF > 0.0 || g8lA > 254.5', 'g8lA > 254.5', '小東西整個一起淡'], ['名單沒清', 'chunks', 'codeSmall(d.vertices, d.index, small); small = [];', 'codeSmall(d.vertices, d.index, small);', '小東西整個一起淡'],
  ['大小不同也放一起', 'stacks', 'const k = s.join();', "const k = '';", '貼圖疊'],
  ['太大的不切開', 'stacks', 'most = Math.min(255, Math.max(1, Math.floor(STACK.bytes / (w * h * 4))))', 'most = 255', '貼圖疊'],
  ['超過幾疊', 'stacks', '.slice(0, STACK.most)', '', '貼圖疊'],
  ['沒挑裝最多的', 'stacks', '.sort((a, b) => b.length - a.length)', '', '貼圖疊'],
  ['搬了舊的沒放', 'stacks', 'gl.deleteTexture(objects[b].texture); objects', 'objects', '貼圖疊'],
  ['第幾層記錯', 'stacks', 'table[b * 2 + 1] = i;', 'table[b * 2 + 1] = 0;', '貼圖疊'],
  ['讀取緩衝沒還', 'stacks', 'gl.bindFramebuffer(gl.READ_FRAMEBUFFER, was);', '', '貼圖疊'],
  ['每格都重搬', 'stacks', 'plan ??= arrange(objects);', 'plan = arrange(objects);', '貼圖疊'],
  ['疊沒還', 'stacks', 'for (const t of [...stacks, map]) gl.deleteTexture(t);', '', '貼圖疊'],
  ['畫框沒還', 'stacks', 'if (frame) gl.deleteFramebuffer(frame);', '', '貼圖疊'],
  ['格色只看自己那格', 'chunks', 'k < 16; k++) if (!solid(x - 1 + k % 4, y - 1 + (k >> 2)))', 'k < 1; k++) if (!solid(x, y))', '俯視也不混色'], ['格色少看右下', 'chunks', 'solid(x - 1 + k % 4, y - 1 + (k >> 2))', 'solid(x - 3 + k % 4, y - 3 + (k >> 2))', '俯視也不混色'], ['差一階也當不透明', 'chunks', '* width) * 4 + 3] === 255;', '* width) * 4 + 3] > 200;', '俯視也不混色'], ['有一段不透明就算', 'chunks', 's.ids.every(r => clear[r] === 1)', 's.ids.some(r => clear[r] === 1)', '俯視也不混色'], ['一段只看第一片', 'chunks', 'v < runs[r * 2 + 2]; v += 6) {\n      let u', 'v < runs[r * 2] + 6; v += 6) {\n      let u', '俯視也不混色'], ['牆也看格色', 'chunks', 'if (u + w > 0) for (let x', 'for (let x', '俯視也不混色'],
  ['丟點的沒拿乾淨也用', 'chunks', 'return /\\bdiscard\\s*;/.test(out) ? null : out;', 'return out;', '不會丟點的那一份'], ['只認得一種寫法', 'chunks', '\\s*(?:\\{\\s*discard;\\s*\\}|discard;)/g', '\\s*discard;/g', '不會丟點的那一份'], ['連後面那句一起拿掉', 'chunks', '|discard;)/g', '|discard;[^;]*;)/g', '不會丟點的那一份'],
  ['屬性位置不一樣也用', 'chunks', 'if (Object.entries(main.attribute).every(([name, at]) => p.attribute[name] === at)) {', 'if (p) {', '不會丟點的那一份'], ['不用的沒刪', 'chunks', ' else gl.deleteProgram(p); } catch', ' } catch', '不會丟點的那一份'], ['關著也編', 'chunks', 'if (!MAP.plain || !main?.g8lMake) return null;', 'if (!main?.g8lMake) return null;', '不會丟點的那一份'], ['每次都重編', 'chunks', 'if (main.g8lPlain !== undefined) return main.g8lPlain;', '', '不會丟點的那一份'], ['另一份沒說貼圖疊在哪', 'chunks', 'main.g8lTell?.(p); ', '', '不會丟點的那一份'], ['說給原本那支聽', 'stacks', 'const tell = p => { gl.useProgram(p);', 'const tell = p => { gl.useProgram(program);', '貼圖疊'], ['沒留下說的方法', 'stacks', ' program.g8lTell = tell;', '', '貼圖疊'],
  ['名單沒用到', 'chunks', 'if (TIED.has(', 'if (!TIED.size && TIED.has(', '同平面照原本先後'], ['大寫的檔名漏掉', 'chunks', ".split('\\\\').pop().toLowerCase())) i.thin", ".split('\\\\').pop())) i.thin", '同平面照原本先後'],
  ['沒換過的著色器也疊', 'stacks', "if (!at.uG8lTable || !at['uG8lStack[0]'] || !(count > 0)) return null;", '', '貼圖疊'],
  ['疊好的不併', 'chunks', 'if (!more) first = from; more += n; continue; }', 'gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, from * 4); continue; }', '貼圖疊'],
  ['併過頭', 'chunks', 'if (more) { gl.drawElements(gl.TRIANGLES, more, gl.UNSIGNED_INT, first * 4); more = 0; }', '', '貼圖疊'],
  ['最後一筆沒畫', 'chunks', '      if (more) gl.drawElements(gl.TRIANGLES, more, gl.UNSIGNED_INT, first * 4);\n', '', '貼圖疊'],
];
test('FPS-8 變異：每個判斷改壞都要紅', { timeout: 600_000 }, async () => {
  const alive = [];
  for (const [name, file, from, to, rule, ...more] of MUTANTS) {
    let code = SRC[file]; for (const [a, b] of [[from, to], more].filter(x => x.length)) { assert.equal(code.split(a).length, 2, `變異錨點不是恰一次：${name}：${a}`); code = code.replace(a, () => b); }
    let red = null; try { await RULES[rule](await load({ ...SRC, [file]: code })); } catch (error) { red = error; }
    if (!red) alive.push(name); else if (!(red instanceof assert.AssertionError) && !(red instanceof TypeError) && !(red instanceof RangeError)) alive.push(`${name}（${red.message}）`);
  }
  console.log(`FPS-8 變異 ${MUTANTS.length} 個，存活 ${alive.length}：${alive.join('、')}`); assert.deepEqual(alive, []);
});
