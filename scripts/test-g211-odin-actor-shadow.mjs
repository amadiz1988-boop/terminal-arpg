// G8L-211 F-1 人物影子跟著光源走（odin-actor-shadow.mjs）。不開瀏覽器：
// - 純規則：挑光源、換光淡入淡出（期望值取自來源 Flux159/roBrowserLegacy 8cfa8cca 的 tests/renderer/ActorShadows.test.js，出處寫在各條）、影子蓋到哪些格。
// - 整條流程：假 gl＋假 Legacy 物件（圖層資料照 vendor/rbl SpriteRenderer.js 真的寫入順序），看誰有影子、往哪倒、先後順序、繪圖次數、有建有刪。
// - 開關關著：影子那一段以外的每個 GL 呼叫都不變（和基底逐次相同的證據在交件 ALL-GATES.md）。
// 著色器真的畫出來的像素（方向、形狀、重疊、斜坡、橋面、燈）：test-g211-odin-actor-shadow-browser.mjs。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ACTOR_SHADOW as A, MASK_FS, followCast, installActorShadow, pickCast, shadowCells, shapeOf } from '../ops/ro-stack/dashboard/odin-actor-shadow.mjs';
import { installGfx, trackGlState } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { gfxCallLog } from './lib/odin-gfx-test-rig.mjs';

const read = p => readFileSync(new URL(`../ops/ro-stack/dashboard/${p}`, import.meta.url), 'utf8');
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);
const day = (dir, power = 0.5) => ({ dir, power });
const lamp = (x, y, z, radius = 8, strength = 1) => [x, y, z, radius, strength, strength, strength];

void test('pickCast 太陽：往光的反方向倒、每格身高偏 水平÷高度 格；太低封頂、太高有下限；頭頂、地平線下、壞值不投影', () => {
  // 來源測試「projects away from vanilla light」：direction [1,-2,0] → dx −0.5、dz 0；[0,-1,0]、[1,1,0]、[NaN,-1,0] → 沒有
  const c = pickCast([0.5, -3, 0.5], day([1, -2, 0]), []);
  near(c.dx, -0.5); near(c.dz, 0); assert.equal(c.id, null);
  near(Math.hypot(...Object.values(pickCast([0, 0, 0], day([-1, -0.01, 0]), [])).slice(1)), A.reach);
  near(pickCast([0, 0, 0], day([0.2, -1, 0]), []).dx, -A.least);
  for (const dir of [[0, -1, 0], [1, 1, 0], [NaN, -1, 0], [0.03, -1, 0]]) assert.equal(pickCast([0, 0, 0], day(dir), []), null, String(dir));
  assert.equal(pickCast([0, 0, 0], day([1, -1, 0], 0), []), null, '太陽沒亮度（全暗）不投影');
});

void test('pickCast 燈：影子背著燈、走到燈的另一邊就換邊；照不到、比腳低、貼在身上的燈不算；最亮的贏，太陽也一起比', () => {
  // 來源測試「moves the projection across a local light」：燈 [2.5,-5,0.5] 半徑 4、地面高 3 → 站 0.5 時 dx −1、站 4.5 時 dx +1、站 9.5 時沒有；另一盞比腳低不算
  const L = [lamp(2.5, -5, 0.5, 4), lamp(3, 0, 0, 30)], at = x => pickCast([x, -3, 0.5], null, L);
  near(at(0.5).dx, -1); near(at(4.5).dx, 1); assert.equal(at(9.5), null);
  assert.equal(at(0.5).id, L[0]);
  assert.equal(pickCast([0.5, 0, 0.5], null, [lamp(0.5 + 0.62, -1.2, 0.5, 3.3)]), null, '自己手上的火把（離身 0.62 格）');
  assert.ok(pickCast([0.5, 0, 0.5], null, [lamp(0.5 + 1.5, -1.2, 0.5, 3.3)]), '旁邊那個人的火把算');
  const near1 = lamp(2, -3, 0, 8), far = lamp(-4, -3, 0, 8);
  assert.equal(pickCast([0, 0, 0], null, [far, near1]).id, near1);
  assert.equal(pickCast([0, 0, 0], day([1, -1, 0], 0.05), [near1]).id, near1, '夜裡：燈比月亮亮');
  assert.equal(pickCast([0, 0, 0], day([1, -1, 0], 5), [near1]).id, null, '白天：太陽比燈亮');
});

void test('pickCast 差不多亮時守住目前那一盞（來源 hold 1.1，這裡 1.2）：不會每幀換邊；真的亮很多才換', () => {
  const a = lamp(-2, -3, 0, 8, 1), b = s => lamp(2, -3, 0, 8, s), was = { id: a, dx: 1, dz: 0, o: 1 };
  assert.equal(pickCast([0, 0, 0], null, [b(1.1), a]).id[0], 2, '沒有目前那一盞：亮的贏');
  assert.equal(pickCast([0, 0, 0], null, [b(1.1), a], was).id[0], -2);
  assert.equal(pickCast([0, 0, 0], null, [b(1.5), a], was).id[0], 2);
  assert.equal(pickCast([0, 0, 0], null, [b(1.1), lamp(-1.9, -3, 0.1, 8, 1)], was).id[0], -1.9, '會走動的火把：位置差一點還是同一盞');
  assert.equal(pickCast([0, 0, 0], day([1, -1, 0], 0.45), [lamp(2, -3, 0, 8, 0.8)]).id[0], 2, '燈 0.51 比太陽 0.45 亮'); assert.equal(pickCast([0, 0, 0], day([1, -1, 0], 0.45), [lamp(2, -3, 0, 8, 0.8)], { id: null, dx: -1, dz: 0, o: 1 }).id, null, '太陽也守得住');
});

void test('followCast 換光：舊的先淡出、新的再淡入，中途不會出現兩個方向中間的影子；同方向平滑跟；很久沒畫就直接到位', () => {
  // 來源測試「fades between opposite lights within one slot」：中途仍是舊方向、結束後是新方向、900 ms 沒畫直接換
  const w = { id: null, dx: 1, dz: 0 }, e = { id: null, dx: -1, dz: 0 };
  let c = followCast(null, w, 16);
  assert.deepEqual(c, { ...w, o: 1 });
  const seen = [];
  for (let i = 0; i < 9; i++) { c = followCast(c, e, 25); seen.push([c.dx, c.o]); }
  assert.ok(seen.every(([dx]) => dx === 1 || dx === -1), JSON.stringify(seen));
  assert.deepEqual(seen, [[1, 0.75], [1, 0.5], [1, 0.25], [-1, 0], [-1, 0.25], [-1, 0.5], [-1, 0.75], [-1, 1], [-1, 1]]);
  assert.deepEqual(followCast({ ...w, o: 1 }, e, 900), { ...e, o: 1 });
  const small = followCast({ ...w, o: 1 }, { id: null, dx: 1.2, dz: 0.1 }, 55);
  near(small.dx, 1 + 0.2 * (1 - Math.exp(-1))); near(small.dz, 0.1 * (1 - Math.exp(-1))); assert.equal(small.o, 1);
  assert.equal(followCast({ ...w, o: 1 }, { id: lamp(0, 0, 0), dx: 1, dz: 0 }, 20).id, null, '太陽換成同方向的燈也要淡：扣的是不同的光');
  assert.equal(followCast({ ...w, o: 0.1 }, null, 20), null); near(followCast({ ...w, o: 1 }, null, 20).o, 0.8); assert.equal(followCast(null, null, 16), null);
});

void test('shadowCells：影子蓋到的每一點都有格子，沒有整格在外面的格子', () => {
  for (const [ax, az, dx, dz] of [[0, 1, 1.4, 0], [-1, 0, 0, 2.2], [Math.SQRT1_2, -Math.SQRT1_2, 0.9, 0.9], [-0.6, 0.8, -0.8, -0.6], [1, 0, 0, -0.45]]) {
    const x = 50.3, z = 40.8, box = [-0.7, 0.9, -0.2, 2.6], got = new Set();
    shadowCells(x, z, ax, az, dx, dz, ...box, (i, j) => { assert.ok(!got.has(`${i},${j}`), '一格一次'); got.add(`${i},${j}`); });
    const want = new Set();
    for (let a = 0.5; a < 60; a++) for (let b = 0.5; b < 120; b++) { const p = box[0] + (box[1] - box[0]) * a / 60, h = box[2] + (box[3] - box[2]) * b / 120; want.add(`${Math.floor(x + ax * p + dx * h)},${Math.floor(z + az * p + dz * h)}`); }
    for (const c of want) assert.ok(got.has(c), `缺 ${c}`);
    assert.ok(got.size <= want.size + 4, `${got.size} 格，實際蓋到 ${want.size}`); // 斜的時候角上可能多一兩格
  }
});

void test('原廠檔的寫法沒變：圖層資料順序、本體 zIndex 150、每個實體自己帶 renderEntity、只有特效實體那次帶 true、腳下特效那次帶 true', () => {
  const sprite = read('vendor/rbl/Renderer/SpriteRenderer.js'), entity = read('vendor/rbl/Renderer/Entity/EntityRender.js'), map = read('vendor/rbl/Renderer/MapRenderer.js');
  const order = [...sprite.slice(sprite.indexOf('let o = SpriteBatch.offset;')).matchAll(/data\[o(?:\+\+)?\] = ([^;]+);/g)].slice(0, 23).map(m => m[1]);
  assert.deepEqual([3, 4, 5, 6, 7, 12, 15, 16, 20, 21, 22].map(i => order[i]), ['this.zIndex++', '(this.offset[0] / 175.0) * this.xSize', '(this.offset[1] / 175.0) * this.ySize - 0.5', '(this.size[0] / 175.0) * this.xSize', '(this.size[1] / 175.0) * this.ySize', 'u0', 'v1', 'this.angle', 'source', 'layer', 'paletteRow']);
  assert.equal(entity.match(/SpriteRenderer\.zIndex = 150;/g).length, 4, '玩家／傭兵、生命體／狼、怪／NPC、其他');
  assert.match(entity, /SpriteRenderer\.zIndex = zIndex - 100;/); assert.match(entity, /SpriteRenderer\.zIndex = originalZ - 10 - idx;/);
  assert.match(entity, /this\.renderEntity = renderEntity;/);
  assert.match(map, /EffectManager\.render\(gl, modelView, projection, fog, tick, true\);\s*\/\/Render Entities \(no effects\)\s*EntityManager\.render\(gl, modelView, projection, fog, false\);/);
});

// ---- 整條流程：假 gl＋假 Legacy ----
const ACTION = { IDLE: 0, WALK: 1, SIT: 2, DIE: 8 }, POSE = { width: 64, height: 128, originalWidth: 30, originalHeight: 80 };
function world({ sun = [-0.5, -0.707, -0.5], lamps = [], env = null, fail = false, amount, install = installActorShadow } = {}) {
  let faded = null; const calls = [], live = new Set(), on = new Set(['DEPTH_TEST', 'BLEND']), bound = {}; let unit = 0;
  const say = (...a) => { calls.push(a); };
  const known = { getParameter: () => null, isEnabled: k => on.has(k), createTexture: () => { const t = { kind: 'tex' }; live.add(t); return t; }, createFramebuffer: () => { const f = { kind: 'fb' }; live.add(f); return f; }, deleteTexture: t => live.delete(t), deleteFramebuffer: f => live.delete(f),
    enable: k => on.add(k), disable: k => on.delete(k), activeTexture: u => { unit = u; }, bindTexture: (t, x) => { bound[unit] = x; }, bufferData: (t, d, u, from, len) => say('data', Array.from(d.subarray(from, from + len))), drawArraysInstanced: (mode, first, count, inst) => say('draw', count, inst, bound[17 + 100]), clearBufferfv: () => say('clear'), uniform1f: (at, v) => { if (at === 'uK') faded = v; } };
  const gl = new Proxy({ TEXTURE0: 100 }, { get: (o, k) => (k in o ? o[k] : k in known ? known[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : (...a) => { if (/^(blend|bindFramebuffer|depthMask)/.test(String(k))) say(String(k), ...a); return String(k).startsWith('create') ? {} : undefined; }) });
  const w = { calls, live, on, list: [], taken: null, active: true, t: 1000, ground: () => 0, faded: () => faded, gl, get composer() { return EntityComposer; } };
  const SpriteBatch = { MAIN: 1, SHADOW: 0, offset: 0, count: 0, data: new Float32Array(24 * 400), record() { SpriteBatch.offset = SpriteBatch.count++ * 24; return SpriteBatch.data; } };
  const SpriteRenderer = { size: [0, 0], angle: 0, color: [1, 1, 1, 1] }, EntityComposer = { on: false, capture() { return EntityComposer.on; }, remove(e) { say('remove', e.tex); } };
  w.put = (texture, { z = 150, x = 0, y = 0, width = 35, height = 70, source = 1, row = 0, angle = 0, queue = 1, frame } = {}) => { SpriteRenderer.image = { frame }; const d = SpriteBatch.record(queue, texture, null, 0, 0, false, true, true, false), o = SpriteBatch.offset; d.set([0, 0, 0, z, x / 35, y / 35 - 0.5, width / 35, height / 35, 1, 1, 1, 1, 0.1, 0.2, 0.3, 0.4, angle, 0, 1, 0, source, 3, row], o); };
  const EntityManager = { forEach: cb => { for (const e of w.list) if (cb(e) === false) return; }, render(g, mv, pj, fog, effects) { SpriteBatch.count = 0; say('entities', Boolean(effects)); if (!effects) for (const e of w.list) e.renderEntity(); } };
  const PostProcess = { prepare: () => { say('prepare'); } }, EffectManager = { render(g, mv, pj, fog, tick, before) { say('effects', before); } }, Ground = { init() { say('init'); }, free() { say('free'); } };
  const cell = new Float32Array(5), Altitude = { width: 400, height: 400, getCellHeight: (x, y) => -w.ground(x + 0.5, y + 0.5), getCell: (i, j) => { cell.set([w.ground(i, j), w.ground(i + 1, j), w.ground(i, j + 1), w.ground(i + 1, j + 1), 0]); return cell; } };
  w.light = { take: v => { w.taken = v; }, get on() { return w.active; }, sun, lamps, env, uniforms: () => say('light') };
  // 一個人：Legacy renderEntity 的樣子（量身體外框 → 每層 record；玩家＝各層先 capture，最後一張合成圖）
  w.add = (o = {}) => {
    const e = { objecttype: 5, action: 0, job: 1002, ACTION, xSize: 5, ySize: 5, position: [100, 100, 0], effectColor: [1, 1, 1, 1], boundingRect: { x1: -20, x2: 20, y1: 70, y2: -5 }, paint: () => w.put(null, { y: -32, width: 40, height: 75 }), ...o };
    e.renderEntity = w.legacyRender; w.list.push(e); return e;
  };
  w.legacyRender = function () { this.paint(this); };
  w.wear = (e, frame, down) => { EntityComposer.on = true; SpriteRenderer.size = [frame.width, frame.height]; EntityComposer.capture(e, frame, null, [0, down]); EntityComposer.on = false; }; // 頭飾：放在站的位置下面 down 點
  w.player = (o = {}) => w.add({ objecttype: 0, job: 1, tex: { name: 'p' }, paint: e => { EntityComposer.on = true; SpriteRenderer.size = [64, 128]; EntityComposer.capture(e, e.pose ?? POSE, null, [0, -35]); EntityComposer.on = false; w.put(e.tex, { y: -35, width: 100, height: 160, source: 0, row: -1 }); }, ...o });
  // 原廠鏡頭：往下看 down 度（負的＝抬頭）、轉 turn 度、離主角 25 格；at＝從鏡頭看到主角的腳是往下幾度（抬頭時主角在畫面下半部，仍然是往下看到腳）
  w.camera = Array(16).fill(0); w.look = (down, turn = 0, at = down) => {
    const [s, c] = [Math.sin(down * Math.PI / 180), Math.cos(down * Math.PI / 180)], [x, z] = [Math.cos(turn * Math.PI / 180), Math.sin(turn * Math.PI / 180)], m = w.camera;
    Object.assign(m, { 0: x, 1: -z * s, 2: z * c, 4: 0, 5: -c, 6: -s, 8: z, 9: x * s, 10: -x * c, 15: 1 });
    m[12] = -(x + z) * 100.5; m[13] = -(m[1] + m[9]) * 100.5 - 25 * Math.tan((at - down) * Math.PI / 180); m[14] = -(m[2] + m[10]) * 100.5 - 25;
  };
  w.look(50);
  // 影子從畫面上的哪裡開始：比那張圖的下緣高幾格（圖＝原廠看板：站的位置抬高 0.2 格，再照畫面往上 b 格）
  w.above = ([x, z], b, ground = 0) => { const m = w.camera, view = (px, py, pz, up = 0) => [1, 2].map(k => m[k] * px + m[k + 4] * py + m[k + 8] * pz + m[k + 12] + (k === 1 ? up : 0)), [y0, z0] = view(100.5, ground - 0.2, 100.5, b), [y1, z1] = view(x, w.ground(x, z), z); return (y1 / z1 - y0 / z0) * z0; };
  const textures = w.textures = { index: 'I', rgba: 'R', palettes: 'P', indexSize: 2048 }; // still：沒變就沿用上一張遮罩（FPS-4 f）；其他測試每格換一張圖集＝每格都重畫，照舊逐格看內容
  w.shadow = install({ gl, WebGL: { createShaderProgram: () => { if (fail) throw new Error('compile'); return { uniform: { uK: 'uK' } }; } }, Ground, PostProcess, EffectManager, EntityManager, EntityComposer, SpriteBatch, SpriteAtlas: { textures }, SpriteRenderer, Altitude,
    Camera: w.lens = { modelView: w.camera, direction: 0 }, hero: () => w.hero ?? w.list[0], light: w.light, amount, now: () => w.t, step: e => w.step?.(e) });
  w.pane = () => { const { prepare } = PostProcess, from = calls.length; PostProcess.prepare = () => {}; try { EffectManager.render(gl, 'mv2', 'pj2', null, 0, true); EntityManager.render(gl, 'mv2', 'pj2', null, false); } finally { PostProcess.prepare = prepare; } return calls.slice(from); }; // 沉浸多畫的那一格（odin-hunt-stage.mjs second：自己的 prepare、自己的鏡頭）
  w.frame = (ms = 16) => { w.t += ms; if (!w.still) textures.index = {}; const from = calls.length; PostProcess.prepare(gl); EffectManager.render(gl, 'mv', 'pj', null, 0, true); EntityManager.render(gl, 'mv', 'pj', null, false); EffectManager.render(gl, 'mv', 'pj', null, 0, false); EntityManager.render(gl, 'mv', 'pj', null, true); return calls.slice(from); };
  w.free = () => Ground.free(gl);
  // 地面網格（vendor/rbl Loaders/Ground.js compile：每面 6 點、每點 12 個數；上表面 h0 h1 h3 h3 h2 h0，後面可能跟著前側面與右側面）
  w.map = (width, height, h, top = () => true) => {
    const mesh = [], put = (...p) => { for (const [x, y, z] of p) mesh.push(x, y, z, 0, 1, 0, 0, 0, 0, 0, 0, 0); };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const a = [x * 2, h(x * 2, y * 2), y * 2], b = [x * 2 + 2, h(x * 2 + 2, y * 2), y * 2], c = [x * 2, h(x * 2, y * 2 + 2), y * 2 + 2], d = [x * 2 + 2, h(x * 2 + 2, y * 2 + 2), y * 2 + 2];
      if (top(x, y)) put(a, b, d, d, c, a);
      put(c, d, d, d, c, c); put(b, d, d, d, b, b); // 前側面、右側面（兩塊一樣高：高度 0 的牆）
    }
    Ground.init(gl, { mesh: new Float32Array(mesh), width, height });
  };
  w.rows = f => { const d = f.find(c => c[0] === 'data')?.[1] ?? [], out = []; for (let i = 0; i < d.length; i += 20) out.push({ at: d.slice(i, i + 4), side: d.slice(i + 4, i + 7), box: d.slice(i + 8, i + 12), uv: d.slice(i + 12, i + 16), kind: d[i + 16] % 8, layer: d[i + 17], sun: d[i + 16] >= 8 ? 0 : d[i + 18], lamp: d[i + 16] >= 8 || d[i + 16] === 4 ? d[i + 18] : 0, narrow: d[i + 19], turn: d[i + 7] }); return out; };
  w.tiles = f => { const d = f.filter(c => c[0] === 'data')[1]?.[1] ?? [], out = []; for (let i = 0; i < d.length; i += 7) out.push(d.slice(i, i + 6)); const flags = d.filter((_, i) => i % 7 === 6); w.deck = flags.map(v => v & 1); w.sides = flags.map(v => v >> 1); return out; }; // 第 7 個數：1＝模型地板、2＝右下半格要貼、4＝左上半格要貼
  return w;
}
const bodies = rows => rows.filter(r => r.kind !== 4);

void test('一幀的順序：清畫面前畫遮罩 → 貼地（腳下特效與角色之前）→ 角色；影子在所有角色之前畫完，一格只畫一次、只壓暗', () => {
  const w = world(); w.add(); w.add({ position: [100.4, 100, 0] });
  assert.equal(w.taken, true, '舊的拉長影子讓位'); w.frame();
  const f = w.frame(), names = f.map(c => c[0]);
  const mask = names.indexOf('draw'), prepare = names.indexOf('prepare'), lay = names.indexOf('draw', prepare), feet = f.findIndex(c => c[0] === 'effects' && c[1] === true), who = names.indexOf('entities');
  assert.ok(mask >= 0 && mask < prepare && prepare < lay && lay < feet && feet < who, names.join(' '));
  assert.equal(names.lastIndexOf('draw'), lay, '角色畫了之後不再畫影子');
  assert.deepEqual(f.filter(c => c[0] === 'blendEquation').map(c => c[1]), ['MAX', 'FUNC_ADD'], '疊在一起只算最濃，畫完還原');
  assert.deepEqual(f.slice(prepare).filter(c => /^blendFunc|^depthMask/.test(c[0])).map(c => c[1]), ['ZERO', false, null], '乘上去（只會變暗）、不寫深度，畫完還原'); assert.equal(trackGlState(w.gl).depthMask, true, '深度遮罩也還原了：下一筆要畫才送出去（trackGlState，FPS-10）');
  const tiles = w.tiles(f).map(t => `${t[0]},${t[1]}`); assert.equal(new Set(tiles).size, tiles.length, '兩個人的影子重疊的格子只畫一次');
  assert.ok(w.on.has('DEPTH_TEST') && w.on.has('BLEND'));
});

void test('一人一個影子：怪背著太陽倒；寬度橫過光線、右邊朝畫面右邊；圖、圖集位置、大小照這一幀畫的那張', () => {
  const w = world(); w.add(); w.frame();
  const rows = w.rows(w.frame()), [b] = bodies(rows);
  assert.equal(rows.length, 2, '腳下一圈＋一張剪影');
  near(b.at[0], 100.5, 1e-4); near(w.above(b.at, -5 / 35), A.mid * 40 / 35 * 0.36, 0.01); near(b.at[2], 0.5 / 0.707, 1e-5); near(b.at[3], 0.5 / 0.707, 1e-5);
  near(b.side[0] * b.at[2] + b.side[1] * b.at[3], 0); near(Math.hypot(b.side[0], b.side[1]), 1); assert.ok(b.side[0] > 0, '鏡頭右邊＝+x');
  assert.deepEqual([b.kind, b.layer, +b.uv[0].toFixed(3), +b.uv[3].toFixed(3), b.lamp], [1, 3, 0.1, 0.4, 0]); near(b.sun, 1);
  near(b.box[1], 32 / 35, 1e-5); near(b.box[3], 75 / 35, 1e-5);
});

void test('坐下、死亡、隱身、傳點、原廠標明不畫影子的、GR2 立體怪：沒有影子（和現在同一條規則 castsShadow）；騎乘照畫整張（含坐騎）', () => {
  const w = world(), hero = w.player();
  for (const o of [{ action: ACTION.SIT }, { action: ACTION.DIE }, { effectColor: [1, 1, 1, 0] }, { job: 45 }, { hideShadow: true }, { gr2: 'x' }, { hideEntity: true }, { objecttype: 2 }]) w.add(o);
  w.frame(); assert.equal(bodies(w.rows(w.frame())).length, 1);
  hero.action = ACTION.SIT; w.frame(); assert.equal(w.rows(w.frame()).length, 0, '自己坐下：影子收起來');
  hero.action = ACTION.IDLE; hero.paint = () => w.put(hero.tex, { y: -40, width: 220, height: 200, source: 0, row: -1 }); hero.boundingRect = { x1: -90, x2: 90, y1: 130, y2: -20 }; w.frame();
  near(bodies(w.rows(w.frame()))[0].box[2], 220 / 35, 1e-5);
});

void test('半透明（躲藏中的自己）影子一樣濃；離開畫面的淡出跟著身體一起淡', () => {
  const w = world(), hero = w.player({ effectColor: [1, 1, 1, 0.5] }), mob = w.add({ position: [102, 100, 0] });
  w.frame(); let r = bodies(w.rows(w.frame()));
  near(r.find(x => x.kind === 0).sun, 2, 1e-5); // 合成圖的透明度已經是一半：除回來
  mob.remove_tick = Date.now() - 500; mob.remove_delay = 1000; w.frame(); r = bodies(w.rows(w.frame()));
  assert.ok(Math.abs(r.find(x => x.kind === 1).sun - 0.5) < 0.05); assert.equal(hero.effectColor[3], 0.5);
  const real = Date.now; Date.now = () => 1e12; try { mob.remove_tick = 1e12; mob.remove_delay = 0; w.frame(); assert.equal(bodies(w.rows(w.frame())).find(x => x.kind === 1).sun, 0, '立刻移除（Entity.js:528 時間是 0）：不會算出非數字'); } finally { Date.now = real; }
});

void test('飛行怪：影子貼在腳下那一格，不隨離地高度飄走；腳畫得比站的位置低的怪，從畫出來的腳開始（最多往下 0.35 格）；離地的那一圈大小、濃度都是原樣', () => {
  const w = world(); w.add({ boundingRect: { x1: -20, x2: 20, y1: 120, y2: 60 }, paint: () => w.put(null, { y: -90, width: 40, height: 60 }) }); w.frame();
  let [b] = bodies(w.rows(w.frame())); near(b.box[1] - b.box[3] / 2, 0, 1e-5); assert.deepEqual(b.at.slice(0, 2), [100.5, 100.5], '剪影最低點＝站的那一點');
  for (const v of [[50], [-23, 30, 17], [15, 200]]) { w.look(...v); w.frame(); const [o] = w.rows(w.frame()).filter(q => q.kind === 4); assert.deepEqual(o.at.slice(0, 2), [100.5, 100.5]); near(Math.hypot(o.at[2], o.at[3]), 0.55, 1e-5); near(o.sun, A.contact, 1e-6); }
  w.look(50);
  for (const [y2, base] of [[-5, 0], [-14, -0.25], [-40, -A.sink]]) { // 圖最低點低 5、14、40 像素：剪影的腳底從那裡算（扣掉鞋底 0.15，最多 0.35 格）
    w.list.length = 0; w.add({ boundingRect: { x1: -20, x2: 20, y1: 70, y2 } }); w.frame(); [b] = bodies(w.rows(w.frame())); near(b.box[1], 32 / 35 - base, 1e-5);
    near(w.above(b.at, Math.max(y2 / 35, -A.sink - A.sole)), A.mid * 40 / 35 * 0.36, 0.01);
  }
  w.list.length = 0; w.player({ boundingRect: { x1: -64, x2: 64, y1: 128, y2: -58 } }); w.frame(); const rows = w.rows(w.frame()); [b] = bodies(rows); // 玩家的合成圖四周補了空白：照各層原本的大小量，空白不算腳
  near(w.above(b.at, -5 / 35), A.mid * 0.5, 0.01); near(rows.find(r => r.kind === 4).box[2], 1, 1e-5);
});

void test('站在地上（使用者 12/24「角色好像浮在空中」）：任何鏡頭高低、方位、體型、坡度，影子在畫面上都從兩腳中間開始，腳下那一圈往下露出鞋底、往上蓋到高的那隻腳', () => {
  const w = world(), worst = { from: 0, under: Infinity, over: Infinity };
  for (const [down, at] of [[50, 50], [35, 35], [20, 25], [0, 20], [-23, 17]]) for (const turn of [0, 34, 150, 185, 270]) for (const [half, low] of [[20, 5], [20, 0], [50, 12], [14, 8]]) for (const hill of [0, 0.3]) {
    const x = Math.cos(turn * Math.PI / 180), z = Math.sin(turn * Math.PI / 180); w.ground = (p, q) => -hill * (-z * (p - 100.5) + x * (q - 100.5)); w.look(down, turn, at); // hill：往遠處走 1 格升高幾格
    w.list.length = 0; w.add({ boundingRect: { x1: -half, x2: half, y1: 70, y2: -low } }); w.frame();
    const [o] = w.rows(w.frame()).filter(q => q.kind === 4), foot = o.box[2] / 2, from = w.above(o.at, -low / 35), edge = k => w.above([o.at[0] + o.at[2] * foot * k, o.at[1] + o.at[3] * foot * k], -low / 35); // edge：圈的上下緣
    worst.from = Math.max(worst.from, Math.abs(from - A.mid * foot)); worst.under = Math.min(worst.under, -edge(-1) / foot); worst.over = Math.min(worst.over, edge(1) / foot);
  }
  assert.ok(worst.from < 0.05, `起點離兩腳中間最多 ${worst.from} 格`); assert.ok(worst.under > 0.15, `鞋底下面露出 ${worst.under}`); assert.ok(worst.over > 0.6, `往上蓋到 ${worst.over}`);
});

void test('鏡頭再貼地、地面背對鏡頭：圈最多拉長到固定倍數（一個人在遮罩裡的像素有上限），不會拖成一長條', () => {
  const w = world(); let most = 0;
  for (let at = -10; at <= 90; at += 1) for (const hill of [-1, -0.4, 0, 0.4, 3]) { w.ground = (_p, q) => -hill * (q - 100.5); w.look(Math.min(at, 60), 0, at === 90 ? 80 : at); w.list.length = 0; w.add(); w.frame(); const o = w.rows(w.frame()).find(q => q.kind === 4); most = Math.max(most, Math.hypot(o.at[2], o.at[3])); assert.ok(Math.hypot(o.at[0] - 100.5, o.at[1] - 100.5) < 2.2, String(o.at)); }
  assert.ok(most <= A.round / A.grazing + 1e-4 && most > 1.5, String(most));
});

void test('呼吸、一跳一跳：圖的下緣上下動，影子的起點不跟著抖；換動作、換面向（換了一張圖）當格到位', () => {
  const w = world(), e = w.add(); w.look(-23, 0, 17); w.frame(); const z = () => bodies(w.rows(w.frame()))[0].at[1], seen = [];
  for (let i = 0; i < 240; i++) { e.boundingRect.y2 = i % 24 < 12 ? -5 : -8; const v = z(); if (i > 60) seen.push(v); } // 0.2 秒一個動作格，上下 0.09 格
  assert.ok(Math.max(...seen) - Math.min(...seen) < 0.06, `抖 ${Math.max(...seen) - Math.min(...seen)}`);
  const still = seen.at(-1); e.boundingRect.y2 = 12; for (let i = 0; i < 12; i++) assert.ok(Math.abs(z() - still) < 0.25, '跳起來 0.2 秒'); e.boundingRect.y2 = -8;
  e.direction = 3; e.boundingRect.y2 = 0; z(); near(w.above(bodies(w.rows(w.frame()))[0].at, 0), A.mid * 40 / 35 * 0.36, 0.03);
});

void test('不投影的圖：殘影、光暈、墊在身後的附掛圖；多層的怪每層都投（疊在一起由 MAX 收掉）', () => {
  const w = world(); w.add({ paint: () => { w.put(null, { z: 1 }); w.put(null, { z: 50 }); w.put(null, { z: 140 }); w.put(null, { queue: 0 }); w.put(null, { z: 150 }); w.put(null, { z: 151, width: 20 }); } }); w.frame();
  assert.deepEqual(bodies(w.rows(w.frame())).map(b => +(b.box[2] * 35).toFixed(0)), [35, 20]);
});

void test('夜裡站在燈旁：背著燈倒、算在「燈」那一格；走出燈光淡回月亮；洞穴沒有火把時淡一點', () => {
  const lamps = [lamp(102.5, -3, 100.5, 8, 1.5)], env = { indoor: false, tod: { sun: [0.46, 0.52, 0.7] }, weather: { sunDim: 1 } }, w = world({ lamps, env }), e = w.add(); w.frame();
  const [b] = bodies(w.rows(w.frame())); assert.ok(b.at[2] < 0 && Math.abs(b.at[3]) < 1e-6, String(b.at)); assert.deepEqual([b.sun, b.lamp], [0, 1]);
  e.position[0] = 85; const seen = []; for (let i = 0; i < 20; i++) { const [x] = bodies(w.rows(w.frame(20))); if (x) seen.push([x.sun, x.lamp]); }
  assert.ok(seen.some(([s, l]) => s === 0 && l > 0 && l < 1) && seen.some(([s, l]) => l === 0 && s > 0 && s < 1), `先淡出燈影再淡入月影 ${JSON.stringify(seen)}`); assert.deepEqual(seen.at(-1), [1, 0]);
  const cave = world({ env: { ...env, indoor: true } }); cave.add(); cave.frame(); near(bodies(cave.rows(cave.frame()))[0].sun, A.caveDim, 1e-5);
});

void test('光在正上方：沒有人形，只留腳下一圈（來源：投不出來就留原本的接地影）', () => {
  const w = world({ sun: [0, -1, 0] }); w.add(); w.frame();
  const f = w.frame(), rows = w.rows(f); assert.deepEqual(rows.map(r => r.kind), [4]); near(rows[0].sun, A.grip, 1e-6); near(rows[0].lamp, A.grip, 1e-6); assert.ok(w.tiles(f).length >= 1);
});

void test('斜坡：每格各用自己四個角的高度；懸崖下高度接不上的格子不畫（不浮在半空）', () => {
  const w = world(); w.add(); w.ground = (x, z) => 0.7 * x + 0.3 * z; w.frame();
  const tiles = w.tiles(w.frame()); assert.ok(tiles.length >= 4);
  for (const [i, j, a, b, c, d] of tiles) { near(a, 0.7 * i + 0.3 * j, 1e-4); near(b, 0.7 * (i + 1) + 0.3 * j, 1e-4); near(c, 0.7 * i + 0.3 * (j + 1), 1e-4); near(d, 0.7 * (i + 1) + 0.3 * (j + 1), 1e-4); }
  w.ground = x => (x > 101 ? 30 : 0); w.frame(); const flat = w.tiles(w.frame()); assert.ok(flat.length && flat.every(t => t[0] <= 100 && t.slice(2).every(h => h === 0)), JSON.stringify(flat));
});

void test('模型做的地板（橋、樓梯、高台）：那幾格不讀底下地面的光；陡坡、扭曲的地面照舊讀；離圖放掉', () => {
  const w = world(), empty = w.shadow.diagnostics().bytes, slope = (x, z) => 1.4 * x - 0.8 * z; w.add(); w.ground = slope; w.map(200, 200, slope); w.frame();
  const decks = () => { const t = w.tiles(w.frame()); assert.ok(t.length >= 4); return new Set(w.deck); };
  assert.deepEqual([...decks()], [0], '陡坡：走路格＝地面');
  const twist = (x, z) => (Math.ceil(x / 2) + Math.ceil(z / 2)) % 2 * 3, bilinear = (x, z) => { const i = Math.floor(x / 2) * 2, j = Math.floor(z / 2) * 2, u = (x - i) / 2, v = (z - j) / 2; return (twist(i, j) * (1 - u) + twist(i + 2, j) * u) * (1 - v) + (twist(i, j + 2) * (1 - u) + twist(i + 2, j + 2) * u) * v; };
  w.ground = bilinear; w.map(200, 200, twist); w.frame(); assert.deepEqual([...decks()], [0], '每塊地面都扭曲');
  w.ground = () => -0.5; w.map(200, 200, () => 0); w.frame(); assert.deepEqual([...decks()], [1], '高半格的檯面（y 往上是負）');
  w.ground = () => 0; w.map(200, 200, () => 0, x => x !== 50); w.frame(); w.tiles(w.frame()); assert.deepEqual([...new Set(w.deck)].toSorted((a, b) => a - b), [0, 1], '有一排沒有鋪地面（只剩隔壁的側面）');
  w.free(); assert.deepEqual(w.shadow.diagnostics().bytes, { ...empty, texture: 0 }, '離圖：高度表與遮罩都放掉');
});

void test('沉浸分格：多畫的那一格照樣貼影子，但不重算、不記它那個鏡頭看到的剪影（不然主畫面的影子每隔一幀換一個樣子）', () => {
  const w = world(); let width = 40; w.add({ paint: () => w.put(null, { y: -32, width, height: 75 }) }); w.frame(); w.frame();
  width = 90; const pane = w.pane(); assert.deepEqual(pane.filter(c => c[0] === 'draw').length, 1, '只有貼地那一筆'); width = 40;
  assert.deepEqual(bodies(w.rows(w.frame())).map(b => +(b.box[2] * 35).toFixed(0)), [40]);
});

void test('成本：怪再多也只多一筆繪圖；玩家（各自一張合成圖）一人一筆；只在遮罩範圍內、最多 96 人', () => {
  const draws = f => f.filter(c => c[0] === 'draw');
  const w = world(); w.player(); w.frame(); assert.equal(draws(w.frame()).length, 3, '主角一人：遮罩 2＋貼地 1');
  for (let i = 0; i < 30; i++) w.add({ position: [95 + (i % 10), 97 + Math.floor(i / 10), 0] });
  w.frame(); let f = w.frame(); assert.equal(draws(f).length, 3, '多 30 隻怪：一樣 3 次'); assert.equal(draws(f)[0][2], 1 + 30 * 2);
  const second = w.player({ position: [101, 101, 0], tex: { name: 'q' } }); w.frame(); f = w.frame(); assert.equal(draws(f).length, 4); assert.ok(draws(f).some(d => d[3] === second.tex));
  w.list.length = 1; w.add({ position: [100 + A.cells, 100, 0] }); w.frame(); assert.equal(bodies(w.rows(w.frame())).length, 1, '範圍外不畫');
  for (let i = 0; i < 150; i++) w.add({ position: [95 + (i % 10), 95 + (i % 12), 0] });
  w.frame(); w.frame(); assert.equal(w.shadow.diagnostics().actors, A.actors);
});

void test('算影子只看上一輪畫出來的人：不為了影子再把全場翻一遍；沒有燈時大家背同一個太陽，走動、離場、離圖照舊', () => {
  const w = world(), me = w.player(), mob = w.add({ position: [102, 100, 0] }); w.frame();
  let turns = 0; const all = w.list; w.hero = me; w.list = { *[Symbol.iterator]() { turns++; yield* all; } }; w.frame(); assert.equal(turns, 2, '掛記錄一次、畫一次；算影子那次拿掉'); w.list = all;
  const at = () => bodies(w.rows(w.frame())).map(r => r.at.slice(0, 2)); mob.position[0] = 103; near(Math.max(...at().map(p => p[0])), 103.5); // 畫完才走的那一步，下一格就跟上
  mob.renderEntity = () => {}; at(); all.pop(); assert.equal(at().length, 1, '離場的那一格沒畫牠，影子也跟著沒有');
  w.add({ position: [101, 100, 0] }); w.frame(); w.free(); assert.equal(w.rows(w.frame()).length, 0, '離開地圖：不留上一張圖的人');
});
void test('省電／關、診斷關掉：一個 GL 呼叫都不多、遮罩貼圖刪掉；開回來再建', () => {
  const w = world(); w.add(); w.frame(); w.frame(); assert.equal(w.live.size, 2);
  w.active = false; let f = w.frame(); assert.equal(w.live.size, 0); assert.equal(w.shadow.diagnostics().bytes.texture, 0);
  f = w.frame(); assert.deepEqual(f.map(c => c[0]), ['prepare', 'effects', 'entities', 'effects', 'entities']);
  w.active = true; w.frame(); w.frame(); assert.equal(w.live.size, 2);
  w.shadow.force(false); assert.equal(w.taken, false, '舊影子接回去'); w.frame(); assert.equal(w.live.size, 0); assert.equal(w.frame().length, 5); w.shadow.force(null); assert.equal(w.taken, true);
});

void test('畫質平衡器（odin-balance.mjs）：淡的時候照幾成畫；收到 0 一個 GL 呼叫都不多、舊的拉長影子也不回來、遮罩貼圖留著；回來不重配、也不畫收掉前的舊剪影', () => {
  let amount = 1; const w = world({ amount: () => amount }), who = w.add(); w.frame(); w.frame(); assert.equal(w.faded(), 1);
  amount = 0.4; w.frame(); assert.equal(w.faded(), 0.4); const kept = [...w.live];
  for (let i = 0; i < 10; i++) {
    amount = 0; assert.deepEqual(w.frame().map(c => c[0]), ['prepare', 'effects', 'entities', 'effects', 'entities']); assert.equal(w.taken, true);
    who.position = [100 + i, 100, 0]; amount = 0.1; assert.equal(w.frame().filter(c => c[0] === 'draw').length, 0, '回來第一格只記剪影'); amount = 1; assert.equal(bodies(w.rows(w.frame())).length, 1);
  }
  assert.deepEqual([...w.live], kept, '10 輪：同一張遮罩');
  amount = 0; w.active = false; w.frame(); amount = 1; w.frame(); assert.equal(w.live.size, 0, '省電／關照舊刪掉');
});

void test('記憶體：最大的地圖、人擠滿時全部加起來不到 4 MB（貼圖 1.8、緩衝區與 JS 各不到 0.5）', () => {
  const w = world(); w.map(256, 256, () => 0); for (let i = 0; i < 150; i++) w.add({ position: [90 + (i % 20), 90 + Math.floor(i / 7), 0] });
  w.frame(); w.frame(); const { texture, buffers, js } = w.shadow.diagnostics().bytes; assert.ok(texture <= 1.9e6 && buffers <= 0.5e6 && js <= 0.5e6 && texture + buffers + js < 4 * 1048576, `${texture} ${buffers} ${js}`);
});

void test('有建有刪：換圖、換新的繪圖環境各六輪，存活數不增加；遮罩加暫存全部不到 4 MB', () => {
  const w = world(); w.add();
  for (let r = 0; r < 6; r++) { w.frame(); w.frame(); assert.equal(w.live.size, 2, `第 ${r + 1} 輪`); assert.equal(w.shadow.diagnostics().bytes.texture, A.res * A.res * 2); w.free(); assert.equal(w.live.size, 0); }
  w.frame(); w.frame(); w.live.clear(); w.shadow.contextRestored(); assert.equal(w.rows(w.frame()).length, 0, '舊環境的剪影不拿來用'); w.frame(); assert.equal(w.live.size, 2, '新環境重建');
});

void test('著色器編不過：不接手，照舊影子', () => { const w = world({ fail: true }); assert.equal(w.shadow, null); assert.equal(w.taken, null); w.add(); assert.equal(w.frame().length, 5); });

void test('總開關關著＝和現在一樣：安裝那段整個在開關裡；odin-gfx 只有「拉長影子」那幾個呼叫會因為讓位而消失', () => {
  const stage = read('odin-gfx-stage.mjs');
  assert.equal(stage.match(/installActorShadow\(/g).length, 1); assert.match(stage, /if \(ACTOR_SHADOW\.on\) \{[^\n]*\n\s*const people = gfx\.actorShadow = installActorShadow\(/);
  const now = gfxCallLog(installGfx), given = gfxCallLog(o => { const g = installGfx(o); g.shadowLight.take(true); return g; });
  const draws = l => l.log.filter(c => c.startsWith('draw')).length; assert.ok(draws(now) >= 8, String(draws(now))); assert.equal(draws(given), 0);
  assert.deepEqual(given.shadows, now.shadows, '原廠圓影的開關照舊（標準關、省電／關開）');
  const count = l => l.log.reduce((m, c) => { const k = c.split('(')[0]; m[k] = (m[k] ?? 0) + 1; return m; }, {}), a = count(now), b = count(given);
  for (const k of Object.keys(b)) assert.ok(b[k] <= a[k], `讓位後多了 ${k}：${a[k]} → ${b[k]}`);
  assert.deepEqual([a.bufferSubData, b.bufferSubData, a.ground, b.ground, a.effects, b.effects], [draws(now), undefined, 20, 20, 40, 40], '少的就是每幀上傳並畫拉長影子那一段，其他照跑');
});

// 原廠收掉一個人（離場、重進同一張圖）時當場刪他的合成圖（EntityManager.js:184、:228、:489 叫 EntityComposer.remove）。影子看的是上一輪畫出來的人，要等下一輪畫人才重排名單：
// 不當場拿掉，下一格的遮罩會綁到剛刪掉的貼圖（主控台印 attempt to use a deleted object，那個位置的影子花一格）。
void test('收掉的人當場離開影子名單：下一格的遮罩不綁他剛刪掉的貼圖，其他人照舊', () => {
  const w = world(), gone = w.player({ position: [101, 100, 0] }), stay = w.player({ tex: { name: 'q' } }), used = f => f.filter(c => c[0] === 'draw' && c[3]?.name).map(c => c[3]); w.frame();
  assert.deepEqual(used(w.frame()), [gone.tex, stay.tex], '兩個玩家各用自己的合成圖');
  w.list.splice(0, 1); w.composer.remove(gone); assert.deepEqual(w.calls.at(-1), ['remove', gone.tex], '原廠照樣刪'); assert.deepEqual(used(w.frame()), [stay.tex], '下一格就沒有他'); assert.deepEqual(used(w.frame()), [stay.tex]);
  w.composer.remove({ tex: 'x' }); assert.deepEqual(used(w.frame()), [stay.tex], '沒有影子的人被收掉：名單不動');
});

// ---- FPS-4 f（使用者 12/23：手機穩 60 格、不發燙）：人物沒動、太陽轉不到 0.2 度，遮罩就沿用上一張，不重畫 ----
const spin = (deg, dir = [-0.5, -0.707, -0.5]) => { const a = deg * Math.PI / 180, c = Math.cos(a), n = Math.sin(a); return [dir[0] * c - dir[2] * n, dir[1], dir[0] * n + dir[2] * c]; }; // 太陽水平轉幾度
const painted = f => f.some(c => c[0] === 'clear'), laid = f => f.filter(c => c[0] === 'draw').at(-1)?.[2] ?? 0; // 這一格有沒有重畫遮罩；貼了幾格地面
function calm(install, more = () => {}) { const w = world({ install }); w.still = true; w.player(); w.add({ position: [102, 101, 0] }); more(w); for (let i = 0; i < 40; i++) { const f = w.frame(); if (painted(f)) w.kept = w.rows(f); } return w; } // 影子跟到定位（followCast 55 毫秒）；kept：遮罩裡現在的那批
const STILL_RULES = {
  '站著不動一分鐘：遮罩一次都不重畫，影子照貼、格子不變；以前每格都重畫': install => {
    const w = calm(install), was = laid(w.frame()); assert.ok(was > 4); for (let i = 0; i < 3600; i++) { const f = w.frame(); assert.equal(painted(f), false, '第 ' + i + ' 格'); assert.equal(laid(f), was); assert.equal(f.filter(c => c[0] === 'data').length, 0, '什麼都不用再傳'); }
  },
  '太陽慢慢走：每轉過約 0.2 度才重畫一次，不到一成；轉一下子就當格重畫': install => {
    const w = calm(install); let n = 0; for (let i = 0; i < 1200; i++) { w.light.sun = spin(i * 0.002); if (painted(w.frame())) n++; } assert.ok(n >= 4 && n <= 30, '20 秒轉 2.4 度，重畫 ' + n + ' 次');
    w.light.sun = spin(2.4 + 1); let hit = 0; for (let i = 0; i < 20; i++) if (painted(w.frame())) hit++; assert.ok(hit >= 3, '一下轉 1 度：跟過去的那幾格都重畫');
    const want = bodies(w.rows(world().frame())).length; assert.equal(want, 0); // 對照：空的世界沒有影子
  },
  '影子和每格重畫的比，位置方向差不到 0.0035（遮罩不到 1 點）': install => {
    const a = calm(install), b = world({ install }); b.player(); b.add({ position: [102, 101, 0] }); for (let i = 0; i < 40; i++) b.frame(); let { kept } = a;
    for (let i = 0; i < 900; i++) { a.light.sun = b.light.sun = spin(i * 0.004); const f = a.frame(), g = b.rows(b.frame()); if (painted(f)) kept = a.rows(f); kept.forEach((r, k) => { for (const [x, y] of [...r.at.map((v, j) => [v, g[k].at[j]]), ...r.side.map((v, j) => [v, g[k].side[j]])]) near(x, y, 0.0035 + 1e-6); assert.deepEqual([r.box, r.uv, r.kind], [g[k].box, g[k].uv, g[k].kind]); }); }
  },
  '真的變了就當格重畫：走動、轉鏡頭、換動作的圖、換方向、淡出、人來人去、玩家合成圖原地換內容、圖集重建': install => {
    const cases = { 走動: w => { w.list[1].position = [102.02, 101, 0]; }, 轉鏡頭: w => { const a = 2 * Math.PI / 180; w.camera.splice(0, 11, Math.cos(a), 0, Math.sin(a), 0, 0, 1, 0, 0, -Math.sin(a), 0, Math.cos(a)); }, 換動作的圖: w => { w.list[1].paint = () => w.put(null, { y: -32, width: 40, height: 75, angle: 0, source: 2 }); }, 換方向: w => { w.list[1].paint = () => w.put(null, { y: -32, width: -40, height: 75 }); },
      半透明: w => { w.list[1].remove_tick = Date.now() - 500; w.list[1].remove_delay = 1000; }, 來一個人: w => { w.add({ position: [98, 99, 0] }); }, 走一個人: w => { w.list.pop(); }, 玩家換動作: w => { w.list[0].pose = { ...POSE }; }, 圖集重建: w => { w.textures.index = 'J'; }, 主角換一格: w => { w.list[0].position = [101, 100, 0]; } };
    for (const [name, change] of Object.entries(cases)) { const w = calm(install); assert.equal(painted(w.frame()), false, name + '：之前沒在重畫'); change(w); assert.ok([w.frame(), w.frame()].some(painted), name + '：兩格內（剪影本來就慢一格）要重畫'); }
  },
  '遮罩被放掉、換了繪圖環境、關掉再開：回來一定重畫，不拿空的遮罩貼': install => {
    for (const who of [() => {}, w => { w.list.shift(); }]) { // 有玩家（自己的貼圖）、只有怪（全在圖集裡）
    const w = calm(install, who); w.active = false; w.frame(); w.active = true; w.frame(); assert.ok(painted(w.frame()), '省電切回來'); for (let i = 0; i < 10; i++) w.frame(); w.live.clear(); w.shadow.contextRestored(); w.frame(); assert.ok(painted(w.frame()), '換環境'); for (let i = 0; i < 10; i++) w.frame(); w.free(); w.frame(); assert.ok(painted(w.frame()), '換圖');
    }
    const pane = calm(install); const f = pane.pane(); assert.equal(f.filter(c => c[0] === 'draw').length, 1, '沉浸多畫的那一格照貼'); assert.equal(painted(pane.frame()), false);
  },
};

// ---- 城裡走路的 NPC（12/25，#1017）：影子隔一格畫一次，往前放半步，離腳最多差半步；主角、怪、其他玩家照舊每格 ----
const TOWN_RULES = {
  '只有 NPC 在走：一半的格不重畫，影子離人不到 0.05 格；離得近、走得快（一步太大）就每格畫': install => {
    globalThis.innerHeight = 844; for (const alone of [false, true]) { const run = (pace, frames = 120) => { const w = calm(install, w => { if (alone) w.list.pop(); w.lens.projection = [2, 0, 0, 0, 0, 1.5]; w.npc = w.add({ position: [98, 101, 0], objecttype: 6, constructor: { TYPE_NPC: 6 } }); }); let n = 0, off = 0, rows = null; const first = w.npc.position[0];
      for (let i = 0; i < frames; i++) { w.npc.position = [first + (i + 1) * pace, 101, 0]; const f = w.frame(); if (painted(f)) { n++; rows = bodies(w.rows(f)); } if (i > 4) off = Math.max(off, Math.min(...rows.map(q => Math.abs(q.at[0] - w.npc.position[0] - 0.5)))); } return [n, off]; };
    const [n, off] = run(0.04); assert.ok(n >= 55 && n <= 70, `120 格重畫 ${n} 次`); assert.ok(off < 0.05, `離人 ${off.toFixed(3)} 格`); assert.ok(run(0.3, 20)[0] >= 19, '一步太大：每格畫'); }
  },
  '旁邊有 NPC 在走，主角、怪、其他玩家一動照樣當格重畫': install => {
    globalThis.innerHeight = 844; for (const k of [0, 1, 2, -1]) { const w = calm(install, w => { w.lens.projection = [2, 0, 0, 0, 0, 1.5]; if (k < 0) w.list.pop(); else w.player({ position: [103, 99, 0] }); w.npc = w.add({ position: [98, 101, 0], objecttype: 6, constructor: { TYPE_NPC: 6 } }); }); let n = 0;
      for (let i = 0; i < 40; i++) { w.npc.position = [98 + i * 0.04, 101, 0]; const e = w.list[Math.max(k, 0)]; e.position = [e.position[0] + 0.04, e.position[1], 0]; if (painted(w.frame())) n++; } assert.ok(n >= 39, `第 ${k} 位：40 格重畫 ${n} 次`); }
  },
};
for (const [name, rule] of Object.entries(TOWN_RULES)) void test('城裡的 NPC：' + name, () => rule(installActorShadow));

// ---- R-trim（12/24，總表 C17）：只貼真的有影子的半格。怪的圖用亂數的（有空角、有洞、會左右翻、會轉），遮罩照 MASK_FS 的算式在這裡重算一遍當標準答案 ----
const dice = seed => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
// 一張怪的圖：中間一塊橢圓、外加一隻手，四角是空的；square＝整張塗滿（2＝只有右邊三成有東西：光從側面來、腳底收窄時會往中間移）；type 1＝RGBA
function blob(r, type = 0, square = false) { const width = 20 + Math.floor(r() * 30), height = 20 + Math.floor(r() * 40), data = new Uint8Array(width * height * (type ? 4 : 1)), arm = Math.floor(r() * height * 0.7), left = r() < 0.5; for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const u = (x + 0.5) / width - 0.5, v = (y + 0.5) / height - 0.5; if (square === 2 ? u > 0.2 : square || u * u * 7 + v * v * 4.4 < 1 && r() > 0.04 || (left ? u < 0 : u > 0) && y >= arm && y < arm + 4) data[(y * width + x + 1) * (type ? 4 : 1) - 1] = 200; } return { type, width, height, data }; }
const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, mixed = (a, b, t) => a + (b - a) * t;
// 地上 (gx, gz) 這一點，這一筆剪影有多濃（MASK_VS 的外框＋MASK_FS）。frame 沒有＝整張都是
function shade(row, frame, narrow, gx, gz, base) {
  const [x, z, dx, dz] = row.at, [ax, az, angle] = row.side, [cx, cy, W, H] = row.box, px = gx - x, pz = gz - z, q = dx * dx + dz * dz, a = px * ax + pz * az, h = (px * dx + pz * dz) / q, run = Math.sqrt(q);
  if (row.kind === 4) { const p = (px * ax + pz * az) / (ax * ax + az * az); return (1 - step(0.3, 1, Math.hypot(p - cx, h - cy) * 2 / W)) * row.sun; }
  const c = Math.cos(-angle * Math.PI / 180), n = Math.sin(-angle * Math.PI / 180), hw = Math.abs(W) / 2, hh = Math.abs(H) / 2, ex = Math.abs(c) * hw + Math.abs(n) * hh + 0.1, ey = Math.abs(n) * hw + Math.abs(c) * hh + 0.1;
  let lo = cx - ex, hi = cx + ex; lo *= lo > 0 ? narrow : 1; hi *= hi < 0 ? narrow : 1; if (a < lo || a > hi || h < Math.max(cy - ey, -0.1) || h > cy + ey) return 0;
  const wide = mixed(narrow, 1, step(0, base, h)), qx = a / wide - cx, qy = h - cy, u = (c * qx + n * qy) / W + 0.5, v = (n * qx - c * qy) / H + 0.5, r = 0.018 + 0.058 * step(0, 2.8, Math.max(h, 0)), rx = r / Math.max(Math.abs(W), 0.001), ry = r / Math.max(Math.abs(H), 0.001);
  const ink = (s, t) => { if (s < 0 || t < 0 || s >= 1 || t >= 1) return 0; if (!frame) return 1; const k = frame.type ? 4 : 1; return frame.data[(Math.floor(t * frame.height) * frame.width + Math.floor(s * frame.width) + 1) * k - 1] ? 1 : 0; }, d = 0.68;
  const s = ink(u, v) * 0.2 + (ink(u + rx, v) + ink(u - rx, v) + ink(u, v + ry) + ink(u, v - ry) + ink(u + d * rx, v + d * ry) + ink(u - d * rx, v - d * ry) + ink(u + d * rx, v - d * ry) + ink(u - d * rx, v + d * ry)) * 0.1;
  return Math.min(1, s * step(-0.1, 0.05, h) * (1 - 0.07 * Math.min(6, Math.max(0, h * run))) * row.sun);
}
// 對照版：原本的做法——照外框和腳底那一排，碰到就整格貼
const WHOLE = ['who = w; if (w.cast) silhouette(w);', 'who = w; const all = (i, j) => tile(i, j, 3); if (w.cast) shadowCells(w.x, w.z, w.ax, w.az, w.dx, w.dz, w.l - 0.1, w.r + 0.1, -0.1, w.t - w.base + 0.1, all); shadowCells(w.x, w.z, rx, rz, -rz, rx, Math.min(w.cast ? w.l : 0, -w.foot) - 0.1, Math.max(w.cast ? w.r : 0, w.foot) + 0.1, -Math.max(0.6, w.deep * w.foot + 0.05), Math.max(0.6, w.deep * w.foot + 0.05), all);'];
const MASKED = { // 標準答案那支抄的是這幾句；著色器改了要一起改
  '柔邊、收窄、腳底': [/float r|vec2 r = \(0\.018 \+ 0\.058 \* smoothstep\(0\.0, 2\.8, max\(vP\.y, 0\.0\)\)\)/, /float wide = mix\(vTurn\.w, 1\.0, smoothstep\(0\.0, vTurn\.z, vP\.y\)\)/, /s \*= smoothstep\(-0\.1, 0\.05, vP\.y\) \* \(1\.0 - 0\.07 \* clamp\(vP\.y \* vRun, 0\.0, 6\.0\)\)/, /1\.0 - smoothstep\(0\.3, 1\.0, length\(vP - vBox\.xy\) \* 2\.0 \/ vBox\.z\)/],
};
// 三十種站法：太陽換方向與高低、鏡頭轉、怪的圖換；再加 120 次「一隻方塊怪一點一點挪」，專門讓影子邊緣剛好落在格線兩側；最後 40 次圖整張偏在腳的一邊（腳下那圈蓋不到，收窄才看得出來）；install＝要驗的版本，whole＝整格都貼的對照（同一份檔，只把挑半格那一步拿掉）
function halfRules(install, whole, shape = shapeOf) {
  const r = dice(5); let had = 0, kept = 0, need = 0, full = 0, must = 0;
  for (let k = 0; k < 190; k++) {
    const lone = k >= 30, frames = Array.from({ length: 4 }, (_, i) => blob(r, !lone && i === 3 ? 1 : 0, lone ? 1 + k % 5 % 2 : i === 1 && k % 2 === 0)), sun = lone ? [[1, -1, 0], [0, -1, -1], [-0.7, -1, 0.7], [0.4, -1, 1.6]][k % 4] : [(r() - 0.5) * 3, -1, (r() - 0.5) * 3], turn = lone ? k % 3 * 0.8 : r() * 6.28, who = Array.from({ length: lone ? 1 : 5 }, (_, i) => ({ at: [98 + r() * 5, 98 + r() * 5], frame: frames[i % 4], flip: r() < 0.5 ? -1 : 1, angle: k % 5 === 4 ? r() * 360 : 0, size: lone && k % 5 % 2 ? 100 : 25 + r() * 45, x: k < 150 ? 0 : k % 2 ? 110 : -110, drop: r() < 0.2 ? 60 : 0 }));
    const run = make => { const w = world({ install: make, sun }); w.camera.splice(0, 11, Math.cos(turn), 0, Math.sin(turn), 0, 0, 1, 0, 0, -Math.sin(turn), 0, Math.cos(turn)); // 鏡頭轉
      for (const p of who) { const width = p.size, height = p.size * p.frame.height / p.frame.width, d = p.angle ? Math.hypot(width, height) / 2 : 0, half = p.angle ? d : width / 2, tall = p.angle ? d : height / 2, y = -height / 2 + 5 - p.drop; w.add({ position: [...p.at, 0], boundingRect: { x1: p.x - half, x2: p.x + half, y1: -y + tall, y2: -y - tall }, paint: () => w.put(null, { x: p.x, y, width: width * p.flip, height, angle: p.angle, frame: p.frame, source: p.frame.type ? 2 : 1 }) }); }
      w.frame(); const f = w.frame(), tiles = w.tiles(f); return { w, f, rows: w.rows(f), cells: new Map(tiles.map((t, i) => [`${t[0]},${t[1]}`, w.sides[i]])) }; };
    const now = run(install), was = run(whole); assert.deepEqual(now.rows, was.rows, '遮罩不變'); if (!lone) had += was.cells.size * 2;
    for (const [at, side] of now.cells) { assert.ok(was.cells.has(at) && side > 0 && side < 4, '只會少、不會多'); if (!lone) kept += (side & 1) + (side >> 1); }
    // 標準答案：遮罩一格 24 點，照圖的內插讀；一點影子都不能少
    const step24 = 1 / 24, own = []; let p = -1; for (const row of now.rows) { if (row.kind === 4) p++; own.push(row.kind === 4 ? null : who[p]?.frame); } // 每個人先一筆腳下那圈、再一筆剪影
    const value = new Map(), texel = (a, b) => { const key = a * 100000 + b; let v = value.get(key); if (v === undefined) { v = 0; now.rows.forEach((row, n) => { v = Math.max(v, shade(row, own[n], row.narrow, (a + 0.5) * step24, (b + 0.5) * step24, row.turn)); }); value.set(key, v = Math.round(v * 255)); } return v; };
    for (const at of was.cells.keys()) { const [i, j] = at.split(',').map(Number); let real = 0; for (let b = 0; b < 24; b++) for (let a = 0; a < 24; a++) { full++;
      const gx = i + (a + 0.27) / 24, gz = j + (b + 0.61) / 24, tx = gx * 24 - 0.5, tz = gz * 24 - 0.5, x0 = Math.floor(tx), z0 = Math.floor(tz), fx = tx - x0, fz = tz - z0, m = mixed(mixed(texel(x0, z0), texel(x0 + 1, z0), fx), mixed(texel(x0, z0 + 1), texel(x0 + 1, z0 + 1), fx), fz) / 255;
      if (m < 0.004) continue; need++; real |= gx - i >= gz - j ? 1 : 2; assert.ok((now.cells.get(at) ?? 0) & (gx - i >= gz - j ? 1 : 2), `第 ${k} 種站法：(${gx.toFixed(2)}, ${gz.toFixed(2)}) 有影子（${m.toFixed(3)}）卻沒貼`); } if (!lone) must += (real & 1) + (real >> 1); }
  }
  assert.ok(need > 8000, `樣本真的有影子的點 ${need}`); assert.ok(kept < had * 0.78 && kept < must * 1.25, `貼的半格：${had} → ${kept}（真的有影子的 ${must}）`); return { had, kept, must, share: need / full };
}
void test('R-trim：只貼真的有影子的半格，一點都不漏；兩個人同一格時補上另一半', async () => { for (const list of Object.values(MASKED)) for (const line of list) assert.match(MASK_FS, line, '標準答案抄的那一句'); const whole = (await load(...WHOLE)).installActorShadow, x = halfRules(installActorShadow, whole); console.log(`半格 ${x.had} → ${x.kept}（真的有影子的 ${x.must} 個半格，面積 ${(x.share * 100).toFixed(0)}%）`); });
function shapeRules(of = shapeOf) {
  const r = dice(11); for (let k = 0; k < 40; k++) {
    const f = blob(r, k % 2), px = f.type ? 4 : 1, s = of(f); assert.equal(of(f), s, '同一張圖只算一次'); let area = 0;
    for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) if (f.data[(y * f.width + x + 1) * px - 1]) { const l = x / f.width - 0.5, t = y / f.height - 0.5; let ok = false; for (let o = 0; o < s.length; o += 4) if (s[o] <= l + 1e-6 && s[o + 1] >= l + 1 / f.width - 1e-6 && s[o + 2] <= t + 1e-6 && s[o + 3] >= t + 1 / f.height - 1e-6) ok = true; assert.ok(ok, `(${x}, ${y}) 有畫東西，不在任何一條裡`); }
    for (let o = 0; o < s.length; o += 4) area += (s[o + 1] - s[o]) * (s[o + 3] - s[o + 2]); assert.ok(s.length / 4 <= 4 && area < (f.type ? 1.2 : 0.99), `四條加起來比整張小（${area.toFixed(2)}）`);
  }
  for (const f of [null, undefined, {}, { data: null, width: 4, height: 4 }, { data: new Uint8Array(3), width: 4, height: 4 }]) assert.deepEqual([...of(f)], [-0.5, 0.5, -0.5, 0.5], '讀不到圖就整張算'); assert.equal(of({ type: 0, width: 4, height: 4, data: new Uint8Array(16) }).length, 0, '整張空的：沒有東西要貼');
}
void test('R-trim：每張圖四橫條，有東西的點都在裡面、算一次大家共用', () => shapeRules());
for (const [name, rule] of Object.entries(STILL_RULES)) void test('FPS-4 f：' + name, () => rule(installActorShadow));

// ---- 走路時腳底和影子的距離（使用者 12/25 iPhone 錄影：站著貼地、一走就浮；第二次報）----
// 數字的出處：官方頭飾背對鏡頭時整張挪到腳底下（玫瑰 1999 走路背面離身體定點 239 點、眼鏡 3 是 240.5、口罩 91 是 309.5；1/35 格一點）；走路時身體圖的底上下動 8～13 點（盜賊女 17）；走一格 150 毫秒（原廠預設）
const FACE_ITEM = { width: 32, height: 16, originalWidth: 12, originalHeight: 10 }, AWAY = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]];
// 走一步照原廠：同一格先被影子叫過，畫人時就不再走（odin-actor-view.mjs step／first）
function walker(install, { hat = 239, fps = 60, hill = 0, mob = false } = {}) {
  const w = world({ install }), stepped = new Set(), bottoms = [-8, -10, -13, -10]; w.look(20, 0, 28); if (hill) w.ground = (x, z) => -hill * (z - 100.5);
  const e = mob ? w.add() : w.player(), paint = e.paint; let go = null, walked = 0, drawn = null;
  const low = () => (e.action === ACTION.WALK ? bottoms[Math.floor(walked * 4) % 4] : -8);
  w.step = o => { if (stepped.has(o)) return; stepped.add(o); if (go) { o.position[0] += go[0]; o.position[1] += go[1]; walked += Math.hypot(...go); o.position[2] = -w.ground(o.position[0] + 0.5, o.position[1] + 0.5); } };
  e.paint = o => { w.step(o); stepped.clear(); o.boundingRect = { x1: -20, x2: 20, y1: 70, y2: low() }; o.pose = { ...POSE, originalHeight: 70 - 2 * low() }; if (!mob && hat) w.wear(o, FACE_ITEM, hat); paint(o); drawn = [...o.position]; };
  return { w, e, move(v) { go = v && v.map(q => q * 1000 / 150 / fps / Math.hypot(...v)); e.action = v ? ACTION.WALK : ACTION.IDLE; e.walk = { total: v ? 8 : 0 }; if (v) e.direction = AWAY.findIndex(q => q[0] === v[0] && q[1] === v[1]); },
    // 這一格畫出來的：圈心在畫面上比「這一格的鞋底」低幾格（＋＝掉在腳下面）、離人真正站的地方左右幾格
    frame() { const f = w.rows(w.frame(1000 / fps)).find(q => q.kind === 4); if (!f) return null; const [x, , h] = drawn, z = drawn[1], m = w.camera, v = (px, py, pz, up = 0) => [1, 2].map(k => m[k] * px + m[k + 4] * py + m[k + 8] * pz + m[k + 12] + (k === 1 ? up : 0)), [y0, z0] = v(x + 0.5, -h - 0.2, z + 0.5, low() / 35), [y1, z1] = v(f.at[0], w.ground(f.at[0], f.at[1]), f.at[1]); return { gap: -(y1 / z1 - y0 / z0) * z0, side: f.at[0] - x - 0.5 }; } };
}
const WALK_RULES = {
  '走八個方向、每秒 60 和 30 格、上下坡、戴著背面會挪到腳下的頭飾：影子都在腳下，和站著一樣，左右不拖在後面'(install) {
    for (const fps of [60, 30]) for (const hill of [0, 0.3, -0.3]) for (const mob of [false, true]) for (const way of AWAY) {
      const p = walker(install, { fps, hill, mob }); p.frame(); p.frame(); const stand = p.frame().gap; assert.ok(stand < 0 && stand > -0.25, `站著 ${stand}`); p.move(way); p.frame(); p.frame();
      for (let i = 0; i < 40; i++) { const { gap, side } = p.frame(), at = `${mob ? '怪' : '人'} 每秒 ${fps} 格 坡 ${hill} 往 ${way} 第 ${i} 格`; assert.ok(gap < 0.08 && gap > -0.3, `${at}：影子掉到鞋底下 ${gap.toFixed(3)} 格`); assert.ok(Math.abs(side) < 0.02, `${at}：偏 ${side.toFixed(3)} 格`); }
      p.move(null); p.frame(); const stop = p.frame(); assert.ok(Math.abs(stop.gap - stand) < 0.06 && Math.abs(stop.side) < 0.02, `停下 ${stop.gap}`);
    }
  },
  '站著：頭飾挪到腳底下多遠都不影響影子站的地方'(install) {
    const at = hat => { const p = walker(install, { hat }); p.frame(); p.frame(); return p.frame().gap; }, bare = at(0); for (const hat of [239, 240.5, 309.5]) near(at(hat), bare, 1e-6);
  },
};
for (const [name, rule] of Object.entries(WALK_RULES)) void test('走路接地：' + name, () => rule(installActorShadow));
const load = (from, to) => { assert.equal(SOURCE.split(from).length, 2, '變異錨點 ' + from); return import('data:text/javascript;base64,' + Buffer.from(SOURCE.replace(from, () => to)).toString('base64')); };
const SOURCE = readFileSync(new URL('../ops/ro-stack/dashboard/odin-actor-shadow.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n').replace(/from '\.\/([\w-]+\.mjs)'/g, (_, file) => 'from ' + JSON.stringify(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url).href));
for (const [name, from, to, hit] of [
  ['一點點差就重畫', 'const STILL = 0.0035;', 'const STILL = 0;', '太陽慢慢走'], ['差很多也不重畫', 'const STILL = 0.0035;', 'const STILL = 0.05;', '影子和每格重畫的比'], ['玩家合成圖換了內容沒發現', 'if (redone || p.rows', 'if (p.rows', '真的變了'], ['圖集重建沒發現', 'p.index !== atlas.index || ', '', '真的變了'],
  ['換圖沒發現', "d !== 0) return false;", "false) return false;", '真的變了'], ['遮罩放掉還拿來貼', 'if (tex && laid && same())', 'if (laid && same())', '遮罩被放掉'], ['地面格又傳一次', 'tiles = was; sentTiles = true;', '', '站著不動一分鐘'], ['拿上一格比，慢慢走永遠不重畫', 'if (tex && laid && same()) {', 'if (tex && laid && same()) { printed.inst.set(inst.subarray(0, rows * ROW));', '影子和每格重畫的比'],
]) void test('改壞也抓得到（FPS-4 f）：' + name, async () => {
  assert.equal(SOURCE.split(from).length, 2, '變異錨點 ' + from); const mod = await import('data:text/javascript;base64,' + Buffer.from(SOURCE.replace(from, () => to)).toString('base64')); const [, rule] = Object.entries(STILL_RULES).find(([k]) => k.startsWith(hit)); assert.throws(() => rule(mod.installActorShadow), assert.AssertionError);
});
for (const [name, from, to, hit] of [['腳底又照整個外框（含頭飾）算', '(q.y2 < Infinity ? Math.max(q.y2, b) : b) * ky', 'b * ky', '站著'], ['腳底又照整個外框（含頭飾）算', '(q.y2 < Infinity ? Math.max(q.y2, b) : b) * ky', 'b * ky', '走八'], ['影子又慢人一格', 'if (cast[i]?.e.walk?.total) step(cast[i].e);', ';', '走八']])
  void test('改壞也抓得到（走路接地）：' + name + '：' + hit, async () => { const bad = await load(from, to), [, rule] = Object.entries(WALK_RULES).find(([k]) => k.startsWith(hit)); assert.throws(() => rule(bad.installActorShadow), { code: 'ERR_ASSERTION' }); });
for (const [name, from, to] of [['柔邊沒留', 'l -= soft; r += soft;', ''], ['往上的柔邊沒留', 't += soft;', ''], ['遠的那頭柔邊少算', '(t + 0.076) / 2.8', '0'], ['內插那一點沒留', 'edge = 1.42 * S / A.res', 'edge = 0'], ['腳底收窄沒算', 'Math.min(l, l * w.narrow) - edge, Math.max(r, r * w.narrow) + edge', 'l - edge, r + edge'], ['左右翻沒算', 'x + Math.min(c * a0, c * a1) + Math.min(n * b0, n * b1), x + Math.max(c * a0, c * a1) + Math.max(n * b0, n * b1)', 'x + c * a0 + Math.min(n * b0, n * b1), x + c * a1 + Math.max(n * b0, n * b1)'], ['轉的方向反了', 'q = -lay[j + 10] * Math.PI / 180', 'q = lay[j + 10] * Math.PI / 180'],
  ['少看一條', 'o < s.length; o += 4) {\n        const a0', 'o < s.length - 4; o += 4) {\n        const a0'], ['別人的那半格沒補', 'ground[slot[k] * CELL + 6] |= side << 1; return; }', 'return; }'], ['兩半弄反', 'side |= 1;', 'side |= 2;'], ['腳下那圈沒算', 'for (const k of [1, 0.72]) shadowCells(', 'for (const k of [1, 0.72]) if (!w.cast) shadowCells('], ['外框以外的也貼', 'if (!framed(who, i, j)) return;', ''], ['整格都貼（沒省）', ...WHOLE]])
  void test('改壞也抓得到（R-trim）：' + name, async () => { const whole = (await load(...WHOLE)).installActorShadow, bad = await load(from, to); assert.throws(() => halfRules(bad.installActorShadow, whole), { code: 'ERR_ASSERTION' }); });
for (const [name, from, to] of [['右邊少一點', '(r + 1 + soft) / W', '(r + soft) / W'], ['每次都重算', 'shapes.set(frame, shape); return shape;', 'return shape;'], ['RGBA 看錯位元組', 'type === 1 ? 4 : 1', '1'], ['下面少一列', 'y < end; y++) {', 'y < end - 1; y++) {']]) void test('改壞也抓得到（R-trim 圖的形狀）：' + name, async () => { const bad = await load(from, to); assert.throws(() => shapeRules(bad.shapeOf), { code: 'ERR_ASSERTION' }); });
for (const [name, from, to, hit] of [['又每格都畫', 'const LEAD = 1.5;', 'const LEAD = 0;', '只有'], ['一直沿用不畫', 'printed.kept || !L.length', '!L.length', '只有'], ['主角在走也照省', 'if (e === me) { if (p[0] !== w.ex || p[1] !== w.ey) return false; continue; }', 'if (e === me) continue;', '旁邊']])
  void test('改壞也抓得到（城裡的 NPC）：' + name, async () => { const bad = await load(from, to), [, rule] = Object.entries(TOWN_RULES).find(([k]) => k.startsWith(hit)); assert.throws(() => rule(bad.installActorShadow), { code: 'ERR_ASSERTION' }); });
