// G8L-211 地面對角線（odin-rbl-worker-loads.mjs clientCut；g211-bake-world stage-diag）：一格沿官方的「1-2」角切，不是 roBrowser 的「0-3」。
// 用真的 Loaders/Ground.js（打包替換後，gen-odin-rbl-bundle groundFill）編譯合成地面，三角形、貼圖座標、牆、人形影讀的平均高度都驗；開關關掉要和原廠逐位元組相同。
// 不驗畫面：三張圖的新舊對照在 g211-bake-world/stage-diag.jpg。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { groundFill } from './gen-odin-rbl-bundle.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), RBL = join(DASH, 'vendor/rbl'), LOADS = readFileSync(join(DASH, 'odin-rbl-worker-loads.mjs'), 'utf8'), GROUND = readFileSync(join(RBL, 'Loaders/Ground.js'), 'utf8'), SHADOW = readFileSync(join(DASH, 'odin-actor-shadow.mjs'), 'utf8');
globalThis.window ??= globalThis; // Utils/BinaryReader.js 載入時就要
let seq = 0; const url = code => `data:text/javascript;base64,${Buffer.from(`${code}\n// ${seq++}`).toString('base64')}`;
const load = async (source, loads) => (await import(url(source.replaceAll("from '../../../odin-rbl-worker-loads.mjs'", `from '${loads}'`).replaceAll("from '../", `from '${pathToFileURL(RBL).href}/`)))).default;
// 3×2 格、四角高度都不同；每格有上面，第 0 格有前牆、第 1 格有右牆
function ground(GND) {
  const g = Object.create(GND.prototype), W = 3, H = 2;
  return Object.assign(g, { width: W, height: H, version: 1.7, textures: ['a.bmp'], tiles: [{ u1: 0.1, u2: 0.2, u3: 0.3, u4: 0.4, v1: 0.5, v2: 0.6, v3: 0.7, v4: 0.8, light: 0, color: [1, 2, 3, 255] }], lightmap: { count: 1, per_cell: 64, data: new Uint8Array(256) },
    surfaces: Array.from({ length: W * H }, (_, i) => ({ height: [0, 1, 2, 3].map(k => -((i * 7 + k * k * 3) % 11) - k / 4), tile_up: 0, tile_front: i === 0 ? 0 : -1, tile_right: i === 1 ? 0 : -1 })) });
}
async function rules(loads = LOADS, shadow = SHADOW) {
  const at = url(loads), [Legacy, Ours, { clientCut, GROUND_CUT }] = await Promise.all([load(GROUND, at), load(groundFill(GROUND), at), import(at)]);
  const a = ground(Legacy), before = a.compile(-99, 0).mesh, after = ground(Ours).compile(-99, 0).mesh; assert.equal(GROUND_CUT.client, true, '開關預設開'); assert.equal(after.length, before.length);
  const rec = (m, o, v) => [...m.subarray(o + v * 12, o + v * 12 + 12)]; let top = 0, side = 0;
  for (let o = 0; o < before.length; o += 72) {
    const was = [0, 1, 2, 3, 4, 5].map(v => rec(before, o, v)), now = [0, 1, 2, 3, 4, 5].map(v => rec(after, o, v)), [x, z] = [was[0][0] / 2, was[0][2] / 2], c = a.surfaces[z * 3 + x];
    if (!(was[3][0] > was[0][0] && was[3][2] > was[0][2])) { side++; assert.deepEqual(now, was, '牆不動'); continue; }
    top++; const corner = [was[0], was[1], was[4], was[2]]; // 原廠的六筆：角 0、1、3、3、2、0
    corner.forEach((r, k) => { assert.equal(r[1], Math.fround(c.height[k]), `角 ${k} 的高度`); assert.deepEqual([r[0], r[2]], [(x + (k & 1)) * 2, (z + (k >> 1)) * 2], `角 ${k} 的位置`); });
    assert.deepEqual(now, [0, 1, 2, 3, 2, 1].map(k => corner[k]), '兩個三角形是（0、1、2）與（3、2、1）；座標、法線、貼圖、光照整筆跟著角走');
    const face = (p, q, r) => (q[0] - p[0]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[0] - p[0]); assert.ok([[0, 1, 2], [3, 4, 5]].every(t => Math.sign(face(...t.map(i => now[i]))) === Math.sign(face(was[0], was[1], was[2]))), '正反面不變');
  }
  assert.deepEqual([top, side], [6, 2]);
  assert.deepEqual(clientCut(before.slice(), false), before, '關掉＝原廠逐位元組相同'); assert.equal(Buffer.compare(Buffer.from(clientCut(before.slice(), true).buffer), Buffer.from(after.buffer)), 0, '打包替換真的接上');
  // 人形影讀的「每塊平均高度」：兩種切法要讀到同一組數（odin-actor-shadow.mjs Ground.init 那一行）
  const line = shadow.match(/for \(let o = 0; o < mesh\.length; o \+= 72\) if \(.*?\/ 4;/)?.[0]; assert.ok(line, '人形影讀地面的那一行'); const read = mesh => { const floor = new Float32Array(6).fill(NaN); new Function('mesh', 'width', 'floor', line)(mesh, 3, floor); return [...floor]; }; // eslint-disable-line no-new-func -- 原文就是規格
  const mean = a.surfaces.map(c => Math.fround(c.height.reduce((p, q) => p + Math.fround(q), 0) / 4)); assert.deepEqual(read(before), mean); assert.deepEqual(read(after), mean);
}
void test('地面照官方的對角線切；牆不動；關掉和原廠相同；人形影讀到的高度不變', () => rules());
for (const [name, from, to] of [
  ['只搬第一個三角形', ' mesh.copyWithin(o + 60, o + 12, o + 24);', ''],
  ['搬錯角', 'mesh.copyWithin(o + 24, o + 48, o + 60)', 'mesh.copyWithin(o + 24, o + 36, o + 48)'],
  ['法線、貼圖沒跟著搬', 'mesh.copyWithin(o + 60, o + 12, o + 24)', 'mesh.copyWithin(o + 60, o + 12, o + 15)'],
  ['牆也搬', 'if (mesh[o + 36] > mesh[o] && mesh[o + 38] > mesh[o + 2]) { mesh.copyWithin', '{ mesh.copyWithin'],
  ['開關預設關', 'GROUND_CUT = Object.freeze({ client: true })', 'GROUND_CUT = Object.freeze({ client: false })'],
]) void test(`變異 ${name} 必須紅`, async () => { assert.equal(LOADS.split(from).length, 2, `變異錨點：${from}`); await assert.rejects(rules(LOADS.replace(from, () => to)), { code: 'ERR_ASSERTION' }); });
void test('變異 人形影照舊讀第 3 點 必須紅', async () => { const from = 'mesh[o + 36] > mesh[o] && mesh[o + 38] > mesh[o + 2]'; assert.equal(SHADOW.split(from).length, 2); await assert.rejects(rules(LOADS, SHADOW.replace(from, 'mesh[o + 24] > mesh[o] && mesh[o + 26] > mesh[o + 2]')), { code: 'ERR_ASSERTION' }); });
