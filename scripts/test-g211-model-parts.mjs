// G8L-211 新格式模型零件散開（gen-odin-rbl-bundle.mjs modelPartsFill）：.rsm2 每個節點自帶在整個模型裡的位置，原廠只有主節點擺對，其他停在原點。
// 用真的 Loaders/Model.js（打包替換後）讀合成的二進位檔，驗每個節點落在檔案寫的位置；舊格式讀同一個檔，替換前後逐位元組相同。
// 不驗畫面：三張圖的前後對照在 g211-vehicles/ready/rsm2（RO 圖不進 repo）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { modelParts, modelPartsFill } from './gen-odin-rbl-bundle.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), RBL = join(DASH, 'vendor/rbl'), MODEL = readFileSync(join(RBL, 'Loaders/Model.js'), 'utf8');
globalThis.self ??= globalThis; globalThis.window ??= globalThis; // Utils/BinaryReader.js 載入時就要
let seq = 0; const load = async code => (await import(`data:text/javascript;base64,${Buffer.from(`${code.replaceAll("from '../", `from '${pathToFileURL(RBL).href}/`)}\n// ${seq++}`).toString('base64')}`)).default;
const L = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; }, F = (...a) => Buffer.concat(a.map(v => { const b = Buffer.alloc(4); b.writeFloatLE(v); return b; })), U = (...a) => Buffer.concat(a.map(v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; }));
const S = t => Buffer.concat([L(t.length), Buffer.from(t)]), S40 = t => Buffer.concat([Buffer.from(t), Buffer.alloc(40 - t.length)]);
const TRI = [[0, 0, 0], [1, 0, 0], [0, 1, 0]], corners = Buffer.concat([L(3), F(...TRI.flat()), L(3), ...[[0, 0], [1, 0], [0, 1]].map(uv => Buffer.concat([L(-1), F(...uv)]))]);
// 樹幹在原點、樹冠掛在樹幹下、鳥巢掛在樹冠下；檔案裡三個都寫「在整個模型裡的位置」
const PARTS = [['trunk', '', [0, 0, 0]], ['crown', 'trunk', [2, 10, 0]], ['nest', 'crown', [3, 14, 1]]];
const rsm2 = parts => Buffer.concat([Buffer.from('GRSM'), Buffer.from([2, 3]), L(0), L(1), Buffer.from([255]), F(30), L(1), S('trunk'), L(parts.length),
  ...parts.flatMap(([name, up, at]) => [S(name), S(up), L(1), S('a.bmp'), F(1, 0, 0, 0, 1, 0, 0, 0, 1, ...at), corners, L(1), L(24), U(0, 1, 2, 0, 1, 2, 0, 0), L(0), L(0), L(0), L(0), L(0), L(0)]), L(0)]);
const rsm1 = Buffer.concat([Buffer.from('GRSM'), Buffer.from([1, 4]), L(0), L(1), Buffer.from([255]), Buffer.alloc(16), L(1), S40('a.bmp'), S40('trunk'), L(3),
  ...PARTS.flatMap(([name, up, at]) => [S40(name), S40(up), L(1), L(0), F(1, 0, 0, 0, 1, 0, 0, 0, 1), F(.5, 0, 0), F(...at), F(.3), F(0, 1, 0), F(1, 1, 1), corners, L(1), U(0, 1, 2, 0, 1, 2, 0, 0), L(0), L(0), L(0)]), L(0), L(0)]);
const read = (Model, bytes, model = { position: [7, -3, 9], rotation: [0, 30, 0], scale: [.2, .2, .2] }) => { const m = new Model(Uint8Array.from(bytes).buffer); m.createInstance(model, 0, 0); return m.compile().meshes.map(x => x[0]); };
const at = mesh => [...mesh.subarray(0, 3)], near = (a, b, why) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-5, `${why}：${a} 應為 ${b}`));

async function rules(fill = modelPartsFill) {
  const Vendor = await load(MODEL), Ours = await load(fill(MODEL)), flat = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
  const [trunk, ...rest] = read(Ours, rsm2(PARTS), flat).map(at); // 二代 y 往上、世界 y 往下：上下相反
  rest.forEach((p, i) => { const [x, y, z] = PARTS[i + 1][2]; near(p.map((v, k) => v - trunk[k]), [x, -y, z], `${PARTS[i + 1][0]} 相對樹幹`); });
  near(at(read(Vendor, rsm2(PARTS), flat)[1]), at(read(Vendor, rsm2(PARTS), flat)[0]), '原廠照舊把樹冠疊在樹幹上（哪天上游修了這裡會紅，替換就可以拿掉）');
  read(Ours, rsm2(PARTS)).forEach((m, i) => { if (!i) near(at(m), at(read(Vendor, rsm2(PARTS))[0]), '主節點不動'); });
  assert.deepEqual(read(Ours, rsm2(PARTS.slice(0, 1))), read(Vendor, rsm2(PARTS.slice(0, 1))), '只有一個節點的新格式不變');
  const old = read(Ours, rsm1); assert.equal(old.length, 3); assert.notDeepEqual(at(old[0]), at(old[1])); assert.deepEqual(old, read(Vendor, rsm1), '舊格式逐位元組不變');
}
void test('新格式每個零件在檔案寫的位置；舊格式、單一節點、主節點都不變', () => rules());
const LINE = /for \(const node of nodes\) if \(node !== this\.main_node && node\.absoluteTransform\)/;
for (const [name, to] of [['沒算其他節點', 'for (const node of []) if (true)'], ['舊格式也重算一次', 'for (const node of nodes) if (node !== this.main_node)'], ['只算下一層', "for (const node of nodes) if (node !== this.main_node && node.absoluteTransform && node.parentname === this.main_node.name)"]])
  void test(`變異 ${name} 必須紅`, async () => { const code = modelPartsFill(MODEL); assert.match(code, LINE); await assert.rejects(rules(() => code.replace(LINE, () => to)), { code: 'ERR_ASSERTION' }); });
void test('舞台與背景檔兩邊的打包都接上', async () => {
  const gen = readFileSync(join(import.meta.dirname, 'gen-odin-rbl-bundle.mjs'), 'utf8'); assert.match(gen, /plugins: \[[^\]]*\bmodelParts\b[^\]]*\]/);
  assert.match(modelParts.transform(MODEL, join(RBL, 'Loaders/Model.js')), LINE);
  for (const name of ['ThreadEventHandler.js', 'odin-rbl-stage.js']) assert.match(readFileSync(join(DASH, 'odin-rbl-bundle', name), 'utf8'), /\.main_node&&\w+\.absoluteTransform&&/, name); // 打包檔裡真的有這一行
});
