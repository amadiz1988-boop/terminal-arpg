// G8L-211 世界光影備料（scripts/lib/odin-world-tracer.mjs）：判斷一片牆哪一側是外面、備料時的自動檢查。光線追蹤本身要顯示卡，這裡用假的（回準備好的比例）；
// 真的十張圖結果在 g211-bake-world（算到牆裡的牆面積：舊規則最高 3.28%，新規則 ≤0.17%）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const FILE = new URL('./lib/odin-world-tracer.mjs', import.meta.url), { SIDE_LIMIT, crowd, sidesOf, wrongSides } = await import(FILE.href);
// 一片＝一個 2×2 的正方形（兩個三角形）；along：原廠法線和面的繞向同邊（1）、反邊（-1）、沒有法線（0）
// lie：直立的牆（預設）或平躺的面（flat）
const quad = (i, along, lie) => { const x = i * 10, P = [[0, 0], [2, 0], [0, 2], [2, 2], [0, 2], [2, 0]].map(([u, v]) => (lie ? [x + u, 0, v] : [x + u, v, 0])), n = lie ? [0, -along, 0] : [0, 0, along]; return P.flatMap(p => [...p, ...n, 0, 0, 1]); }; // (2,0,0)×(0,2,0) 朝 +z；(2,0,0)×(0,0,2) 朝 -y（上）
const scene = (alongs, flat = []) => ({ buffer: Float32Array.from(alongs.flatMap((a, i) => quad(i, a, flat.includes(i)))), charts: alongs.map((_, i) => ({ t: i * 2, k: [0, 1, 2], t2: i * 2 + 1, k2: [0, 1, 2], w: 1, h: 1, group: 0 })), infos: [{ leaf: false }] });
// answer[i]＝[繞向那側走得出去的比例, 另一側, 第一下見天, 另一側]
const tracer = answer => ({ calls: [], async run(kind, pts, { base }) { assert.equal(kind, 'outer'); this.calls.push(base); const n = pts.length / 12, out = new Float32Array(n * 4); for (let i = 0; i < n; i++) out.set(answer[Math.round((pts[i * 12] - (pts[i * 12] % 10)) / 10)], i * 4); return out; } });
const CASES = [ // [說明, 原廠法線, 比例, 該選哪側]
  ['繞向那側走得出去', 1, [0.9, 0, 0.4, 0], 1], ['另一側走得出去（原廠法線指錯也不管）', 1, [0, 0.9, 0, 0.4], -1], ['第一下都沒看到天，但一側彈得出去（屋簷下、窄巷）', 1, [0.02, 0.3, 0, 0], -1],
  ['兩側都是外面：看第一下哪側見天多', 1, [0.8, 0.82, 0.1, 0.5], -1], ['兩側一樣：照原廠法線', 1, [0.5, 0.5, 0.2, 0.21], 1], ['兩側一樣、原廠法線反邊', -1, [0.5, 0.5, 0.2, 0.21], -1], ['整片蓋住、沒有法線：照繞向', 0, [0, 0, 0, 0], 1]];

void test('哪一側是外面：走得出去的那側 → 第一下見天多的那側 → 原廠法線；每片看 5 個點', async () => {
  const s = scene(CASES.map(c => c[1])), tr = tracer(CASES.map(c => c[2])), side = await sidesOf(tr, s.buffer, s.charts, s.infos); CASES.forEach(([why, , , want], i) => assert.equal(side[i], want, why)); assert.equal(tr.calls.length, 5); assert.equal(new Set(tr.calls).size, 5, '每個點用不同的亂數');
});
void test('平躺、原廠朝上的面一律算上面（疊在一起的蓮葉，下層的上面走不出去）；原廠朝下的天花板照舊看走不走得出去', async () => {
  const s = scene([1, -1], [0, 1]), answer = [[0, 0.9, 0, 0.4], [0.9, 0, 0.4, 0]]; assert.deepEqual([...await sidesOf(tracer(answer), s.buffer, s.charts, s.infos)], [1, 1]);
  assert.equal((await wrongSides(tracer(answer), s.buffer, s.charts, s.infos, Int8Array.of(1, 1))).percent, 0, '備料檢查不當成算錯');
});
void test('自動檢查：選的那側走不出去、另一側走得出去＝算到牆裡；照面積算百分比；用的點和判斷時不同', async () => {
  const s = scene([1, 1, 1, 1]), answer = [[0.9, 0, 0, 0], [0, 0.9, 0, 0], [0, 0, 0, 0], [0.5, 0.5, 0, 0]], good = await wrongSides(tracer(answer), s.buffer, s.charts, s.infos, Int8Array.of(1, -1, 1, 1)); assert.equal(good.percent, 0, '全對；整片蓋住、兩側都通的不算錯');
  const tr = tracer(answer), bad = await wrongSides(tr, s.buffer, s.charts, s.infos, Int8Array.of(1, 1, 1, 1)); assert.equal(bad.percent, 25); assert.equal(bad.count, 1); assert.equal(bad.worst[0].chart, 1); assert.ok(bad.percent > SIDE_LIMIT && SIDE_LIMIT <= 0.5); assert.equal(tr.calls.length, 4); assert.ok(tr.calls.every(b => b >= 7e8), '亂數和判斷時不同');
});
void test('窗光：8 格內超過 5 扇就收短、小減；零星的窗不動；位置和顏色不變；越擠收越多、不會短過 4.5 格', () => {
  const at = x => [x, -3, 0, 8, 1, 0.6, 0.3, 0], one = [at(0), at(100)]; assert.deepEqual(crowd(one), one); const row = n => crowd(Array.from({ length: n }, (_, i) => at(i * 0.25))), five = row(5), ten = row(10), many = row(30);
  assert.deepEqual(five[2], at(0.5)); assert.ok(ten[3][3] < 8 && ten[3][3] > many[3][3] && many[3][3] > 4.5); assert.ok(ten[3][4] < 1 && ten[3][4] > many[3][4]); assert.deepEqual(ten[3].slice(0, 3), at(0.75).slice(0, 3)); assert.ok(Math.abs(ten[3][5] / ten[3][4] - 0.6) < 1e-9);
});
void test('變異：不看走不走得出去、不看原廠法線、檢查放水，都要紅', async () => {
  const src = readFileSync(FILE, 'utf8').replaceAll('\r\n', '\n'), mutant = async (a, b) => { assert.equal(src.split(a).length, 2, a); return import(`data:text/javascript;base64,${Buffer.from(src.replace(a, () => b).replace(/from '\.\.\//g, `from '${new URL('.', FILE).href}../`)).toString('base64')}`); };
  const s = scene(CASES.map(c => c[1])), run = async m => [...await m.sidesOf(tracer(CASES.map(c => c[2])), s.buffer, s.charts, s.infos)], want = CASES.map(c => c[3]);
  assert.notDeepEqual(await run(await mutant('Math.abs(f - b) > 0.05 ? (f > b ? 1 : -1) : ', '')), want); assert.notDeepEqual(await run(await mutant('o.along < 0 ? -1 : 1;', '1;')), want);
  const lax = await mutant('!up && mine < 0.02 && other > 0.1', 'false'), q = scene([1]); assert.equal((await lax.wrongSides(tracer([[0, 0.9, 0, 0]]), q.buffer, q.charts, q.infos, Int8Array.of(1))).percent, 0, '放水的檢查抓不到（正常版上面已證明會抓）');
});
