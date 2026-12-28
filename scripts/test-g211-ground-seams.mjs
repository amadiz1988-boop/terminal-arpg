// G8L-211 地磚接縫（odin-ground-seams.mjs）：哪幾邊要融算得對；接得起來、有高低差、沒有上面的邊都不動；著色器錨點都在；沒用新貼圖包就完全不做。
// 不驗畫面：同鏡頭對照在 g211-tex-ai/compare-接縫.jpg。
import assert from 'node:assert/strict';
import test from 'node:test';
import { MOST, REACH, SEAMS, STRIP_FS, STRIP_INDEX, STRIP_VS, createSeams, groundSeams, packStrips, stripsNear } from '../ops/ro-stack/dashboard/odin-ground-seams.mjs';

const COLS = 2, at = (col, u) => (col + u * (1 - 2 / 258) + 1 / 258) / COLS;
// 一塊貼圖切 4×4；a～d：四角在貼圖裡的位置（單位 1/4）
const tile = (tex, a, b, c, d) => { const t = { texture: tex }; [a, b, c, d].forEach(([u, v], i) => { t[`u${i + 1}`] = at(tex % COLS, u / 4); t[`v${i + 1}`] = at(Math.floor(tex / COLS), v / 4); }); return t; };
const plain = (tex, x, y) => tile(tex, [x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]), turned = (tex, x, y) => tile(tex, [x, y + 1], [x, y], [x + 1, y + 1], [x + 1, y]);
const land = (W, tiles, heights = []) => ({ width: W, height: tiles.length / W, textures: ['a', 'b', 'c', 'd'], tiles, surfaces: tiles.map((t, i) => ({ height: heights[i] ?? [0, 0, 0, 0], tile_up: t ? i : -1 })) });
const VIEW = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -20, 1], PROJ = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0]; // 從 z＝20 往 -z 看
const flags = g => Array.from({ length: g.width * g.height }, (_, i) => groundSeams(g)[i] & 31);

void test('只有真的接不起來的邊要融', () => {
  assert.deepEqual(flags(land(2, [plain(0, 0, 0), plain(0, 1, 0)])), [16, 16], '同一張接著下一塊');
  assert.deepEqual(flags(land(2, [plain(0, 3, 0), plain(0, 0, 0)])), [16, 16], '貼圖右邊接回左邊（可接續）');
  assert.deepEqual(flags(land(2, [plain(0, 0, 0), plain(0, 2, 0)])), [18, 16], '跳了一塊');
  assert.deepEqual(flags(land(2, [plain(0, 0, 0), plain(1, 1, 0)])), [18, 16], '不同張');
  assert.deepEqual(flags(land(2, [plain(0, 0, 0), turned(0, 1, 0)])), [18, 16], '轉 90 度');
  assert.deepEqual(flags(land(1, [plain(0, 0, 0), plain(0, 0, 1)])), [16, 16], '上下接得起來'); assert.deepEqual(flags(land(1, [plain(0, 0, 0), plain(0, 0, 3)])), [24, 16], '上下接不起來');
});
void test('崖邊、沒有上面的格、扭曲的格不動', () => {
  const two = [plain(0, 0, 0), plain(0, 2, 0)]; assert.deepEqual(flags(land(2, two, [[0, 0, 0, 0], [9, 9, 9, 9]])), [16, 16], '高低差'); assert.deepEqual(flags(land(2, two, [[0, 9, 0, 9], [9, 0, 9, 0]])), [18, 16], '斜坡接著的照融');
  assert.deepEqual(flags(land(2, [plain(0, 0, 0), null])), [16, 0]); assert.deepEqual(flags(land(2, [plain(0, 0, 0), tile(0, [2, 0], [3, 0], [2, 1], [4, 2])])), [16, 0], '扭曲的三個角算不出中間');
  assert.deepEqual(flags({ ...land(2, [plain(0, 0, 0), plain(1, 2, 0)]), textures: ['a.bmp', 'x\\backside.bmp'] }), [16, 0], '地圖外的純黑地磚不混進來');
  assert.equal(groundSeams({ textures: [] }), null);
});
void test('角的座標：16 位元存回來誤差小於地面貼圖四分之一點', () => {
  const g = land(2, [plain(3, 1, 2), turned(1, 0, 0)]), t = groundSeams(g); g.tiles.forEach((q, i) => [1, 2, 3].forEach(k => { const w = t[k * 2 + i]; for (const [a, b] of [[w & 65535, q[`u${k}`]], [w >>> 16, q[`v${k}`]]]) assert.ok(Math.abs(a / 65535 - b) * COLS * 516 < 0.25); }));
});
void test('四個角的高度原封不動存著', () => { const h = [1.5, -2, 3.25, 4], t = groundSeams(land(1, [plain(2, 0, 0)], [h])); assert.equal(t.length, SEAMS.layers); assert.deepEqual([...new Float32Array(t.buffer).subarray(4, 8)], h); });
void test('隔壁的貼圖怎麼接過來：直接接下去優先；到貼圖邊緣而作者拿它頭尾相接過就換另一頭；都不行才照鏡子，而且一定鋪在原來那一側（換邊會因為最多只能亮一倍而留下硬縫）', () => {
  const how = (g, i) => { const w = groundSeams(g)[i]; return [0, 1, 2, 3].flatMap(s => (w >> s & 1 ? [[s, w >> 5 + 3 * s & 7]] : [])); }, two = (a, b, more = []) => land(2, [a, b, ...more]);
  assert.deepEqual(how(two(plain(0, 3, 0), plain(1, 2, 0)), 0), [[1, REACH.on]], '隔壁左邊還有貼圖');
  const edge = two(plain(0, 1, 0), plain(1, 0, 0)); assert.deepEqual([how(edge, 0), how(edge, 1)], [[[1, REACH.mirror]], []], '隔壁左邊沒了');
  const stuck = two(plain(0, 3, 0), plain(1, 0, 0)); assert.deepEqual([how(stuck, 0), how(stuck, 1)], [[[1, REACH.mirror]], []], '兩邊都到底：照鏡子');
  const loop = two(plain(0, 3, 0), plain(1, 0, 0), [plain(1, 3, 1), plain(1, 0, 1)]); assert.deepEqual(how(loop, 0).find(([s]) => s === 1), [1, REACH.wrap], '下一排拿它頭尾相接過：從右邊那頭接（u 加一張）');
  const down = land(1, [plain(0, 0, 3), turned(1, 1, 1)]); assert.deepEqual(how(down, 0), [[3, REACH.on]], '轉 90 度也算得對');
});
void test('接下去的那一段：交界線上和照鏡子一樣（剛好是隔壁的邊），往裡走是反方向；上下的窄條知道左右有沒有鋪', () => {
  assert.ok(STRIP_VS.includes('if (how > 0) { q = p; if (s < 2) q.x += s == 0 ? 1.0 : -1.0; else q.y += s == 2 ? 1.0 : -1.0; }')); assert.ok(STRIP_FS.includes('clamp(min(vCut.x, vCut.y), 0.0, 1.0)'));
  assert.ok(STRIP_VS.includes('vBack = vec3(at(aNext, q), how == 0 ? -t.y : how > 1 ? t.y / 0.35 : 1.0); if (how > 0)') && STRIP_FS.includes('if (vBack.z >= 0.0 && vBack.z < 1.0) b = mix(texture(uDiffuse, vBack.xy), b, smoothstep(0.0, 1.0, vBack.z));'), '換到另一頭接的：交界線上仍是隔壁真正的邊（兩頭的點不一定對得上，12/29 gef_fild03 草地直縫）');
  const t = new Uint32Array(SEAMS.layers), out = new Uint32Array(SEAMS.words * 2); t[0] = 16 | 2 | 8 | REACH.on << 8 | REACH.wrap << 14; packStrips(t, 1, 1, Uint32Array.of(1, 3), 2, out); assert.equal(out[0], 1 | REACH.on << 24); assert.equal(out[SEAMS.words], 3 | REACH.wrap << 24 | 2 << 27);
});
void test('只挑主角四周的窄條，先左右、後上下；走到下一格前不用重挑', () => {
  const W = 60, H = 50, all = new Uint8Array(W * H).fill(10), list = new Uint32Array(MOST), n = stripsNear(all, W, H, 30.5, 25.5, list), has = new Set(list.subarray(0, n)); assert.ok(n <= MOST); assert.equal(has.size, n);
  for (let i = 0; i < W * H; i++) { const dx = Math.max(0, Math.abs(i % W + 0.5 - 30.5) - 1), dy = Math.max(0, Math.abs(Math.floor(i / W) + 0.5 - 25.5) - 1); if (Math.hypot(dx, dy) < SEAMS.far - 0.71) assert.ok(has.has(i * 4 + 3) && has.has(i * 4 + 1), `少了 ${i}`); }
  const kinds = [...list.subarray(0, n)].map(v => (v & 3) >> 1); assert.deepEqual(kinds, [...kinds].sort((x, y) => x - y)); assert.equal(stripsNear(new Uint8Array(W * H), W, H, 30, 25, list), 0); assert.equal(stripsNear(all, W, H, 30, 25, list, i => i === 25 * W + 30), 2, '鏡頭外的不挑'); assert.ok(stripsNear(all, W, H, 0, 0, list) > 0, '地圖角落'); assert.ok([...list.subarray(0, stripsNear(all, W, H, 59.9, 49.9, list))].every(v => v >> 2 < W * H));
});
void test('送出去的一條：自己和隔壁的三個角、自己的高度', () => {
  const g = land(2, [plain(0, 0, 0), plain(1, 2, 0)], [[1, 2, 1, 2], [2, 3, 2, 3]]), t = groundSeams(g), out = new Uint32Array(SEAMS.words); assert.equal(packStrips(t, 2, 1, Uint32Array.of(1), 1, out), SEAMS.words);
  assert.deepEqual([...out.subarray(0, 7)], [1 | REACH.on << 24, t[2], t[4], t[6], t[3], t[5], t[7]]); assert.deepEqual([...new Float32Array(out.buffer).subarray(7)], [1, 2, 1, 2]); assert.equal(STRIP_VS.match(/vec3\(\d, \d, \d\)/g).length, Math.max(...STRIP_INDEX) + 1); assert.ok(STRIP_FS.includes('vec4(0.5 + 0.5 *'), '0.5＝不變');
});
void test('沒用新貼圖包、第 1 級、沒有主角＝不鋪；沒走動不重送；換圖重挑；畫完狀態還原', () => {
  const calls = [], gl = new Proxy({}, { get: (_, k) => (k === k.toUpperCase?.() ? k : (...a) => { calls.push([k, ...a]); return /^create|^isEnabled/.test(k) ? {} : undefined; }) }); let me = [0.5, 0.5]; const count = k => calls.filter(c => c[0] === k).length, last = k => calls.findLast(c => c[0] === k);
  const s = createSeams({ gl, glState: { blend: [1, 2, 3, 4], depthMask: true, program: 'was' }, uni: (p, k) => k, program: () => ({ attribute: { aStrip: 0, aOwn: 1, aNext: 2, aHigh: 3 } }), where: () => me }), map = (b = plain(0, 2, 0)) => { const g = land(2, [plain(0, 0, 0), b]); return { ...g, seams: groundSeams(g) }; }, draw = (share = 1) => { const was = count('drawElementsInstanced'); s.draw(VIEW, PROJ, share, 'atlas'); return count('drawElementsInstanced') - was; };
  s.onMap(map(), false); assert.equal(draw(), 0); assert.equal(calls.length, 0, '沒用新貼圖包：一個指令都不多');
  const g = map(); s.onMap(g, true); assert.equal(g.seams, null, '上傳完就不留'); assert.equal(draw(0), 0, '第 1 級'); assert.equal(draw(), 1, '一筆畫完'); assert.deepEqual(last('drawElementsInstanced'), ['drawElementsInstanced', 'TRIANGLES', 9, 'UNSIGNED_SHORT', 0, 1]);
  assert.deepEqual([calls.filter(c => c[0] === 'depthMask').map(c => c[1]), count('polygonOffset'), last('uniform1f'), last('blendFuncSeparate'), last('useProgram')], [[false, true], 0, ['uniform1f', 'uShare', 1], ['blendFuncSeparate', 1, 2, 3, 4], ['useProgram', 'was']]); draw(); assert.equal(count('bufferData'), 2, '沒走動不重送（另一次是三角形編號）'); draw(0.4); assert.equal(last('uniform1f')[2], 0.4, '收的時候慢慢淡'); s.on = false; assert.equal(draw(), 0, '測試頁關掉'); s.on = true; s.again(); draw(); assert.deepEqual([count('bufferData'), count('createVertexArray')], [4, 2], '繪圖環境重來：頂點表、三角形編號、窄條都要重建'); me = null; assert.equal(draw(), 0, '沒有主角');
  me = [0, 0]; s.onMap(map(), true); draw(); assert.equal(count('bufferData'), 5, '換圖要重挑'); assert.equal(count('createTexture'), 0, '不多用貼圖'); assert.equal(count('createVertexArray'), 2, '頂點設定只做一次（加上換環境那一次）'); s.onMap(map(plain(0, 1, 0)), true); assert.equal(draw(), 0, '整張都接得起來');
});
