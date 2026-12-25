// G8L-211 g211-glow-edge（12/25，使用者沙漠夜的截圖）：發光圖的四邊要收到 0，暗的地面上才看不到方框（odin-rbl-worker-loads.mjs softEdges）。
// 期望的出處：使用者「一層層方框邊」；原廠 pok3.tga 四邊透明度 30／255（65×65）。不看實作怎麼收，只看收完的圖：邊是 0、從邊往內沒有一階、中間沒動、不該動的一點都沒動。
// 有客戶端素材時（RO_CLIENT_FULL=<ro-client-full>）連真素材整批掃一次；CI 沒有素材就跳過那一條。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard'), CODE = readFileSync(join(DASH, 'odin-rbl-worker-loads.mjs'), 'utf8').replaceAll('\r\n', '\n');
const { default: Targa } = await import(pathToFileURL(join(DASH, 'vendor/rbl/Loaders/Targa.js')).href);
let seq = 0; const load = code => import(`data:text/javascript;base64,${Buffer.from(`${code}\n// edges ${seq++}`).toString('base64')}`);

// ---- 合成圖：at(x, y) → [r, g, b, a]
function tga(w, h, at) { const b = Buffer.alloc(18 + w * h * 4); b.set([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 32, 8]); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, u, a] = at(x, y); b.set([u, g, r, a], 18 + ((h - 1 - y) * w + x) * 4); } return Uint8Array.from(b).buffer; }
function bmp(w, h, at) { const row = (w * 24 + 31 >> 5) * 4, b = Buffer.alloc(54 + row * h); b.write('BM', 0, 'latin1'); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, u] = at(x, y); b.set([u, g, r], 54 + (h - 1 - y) * row + x * 3); } return Uint8Array.from(b).buffer; }
const look = p => (x, y) => { const i = (y * p.width + x) * 4, d = p.data; return Math.max(d[i], d[i + 1], d[i + 2]) * d[i + 3] / 255; }; // 疊在畫面上有多亮
const sides = p => { const v = look(p), W = p.width, H = p.height, line = (n, f) => Array.from({ length: n }, (_, i) => f(i)); return { top: line(W, x => v(x, 0)), low: line(W, x => v(x, H - 1)), left: line(H, y => v(0, y)), right: line(H, y => v(W - 1, y)) }; };
const most = a => Math.max(...a);
// 打擊白光的樣子：中間 255、四邊中點 30、角落 3
const glow = (x, y, n = 65) => { const u = Math.abs(x - n / 2 + 0.5) / (n / 2), v = Math.abs(y - n / 2 + 0.5) / (n / 2), d = Math.max(u, v); return Math.round(Math.min(255, 255 * Math.exp(-2.14 * d) * (1 - 0.88 * Math.min(u, v) ** 6 * d))); };
const same = (a, b, why) => assert.ok(Buffer.from(a.data.buffer).equals(Buffer.from(b.data.buffer)), why);

async function rules(code = CODE) {
  const { effectPicture } = await load(code), { effectPicture: plain } = await load(code.replace('  softEdges(px, W, H);\n', '')), both = (kind, raw) => [effectPicture(kind, raw(), Targa), plain(kind, raw(), Targa)];
  for (const [why, kind, raw] of [['半透明的圖', 'tga', () => tga(65, 65, (x, y) => [255, 255, 255, glow(x, y)])], ['沒有透明度、疊加的圖', 'bmp', () => bmp(65, 65, (x, y) => Array(3).fill(glow(x, y)))]]) {
    const [now, was] = both(kind, raw), v = look(now), w = look(was), n = now.width; assert.ok(most(sides(was).top) > 25, '合成的圖要像原廠那張：邊上有亮');
    for (const [side, line] of Object.entries(sides(now))) assert.equal(most(line), 0, `${why}：${side} 邊要全黑或全透明`);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      assert.ok(v(x, y) <= w(x, y) + 0.01, `${why}：不會變亮`); assert.ok(w(x, y) - v(x, y) <= 32, `${why}：減掉的不超過邊上的那一點（${x},${y}）`);
      if (Math.min(x, y, n - 1 - x, n - 1 - y) >= n / 4) assert.equal(v(x, y), w(x, y), `${why}：中間一半不動`);
    }
    for (let d = 1; d < n / 4; d++) assert.ok(v(d, n / 2) - v(d - 1, n / 2) < 7, `${why}：從邊往內是斜坡，沒有新的一階（第 ${d} 點）`);
  }
  { // 只有一圈細框（雷電、煙塵的圖）：框不見，裡面的亮線照舊
    const [now, was] = both('bmp', () => bmp(64, 64, (x, y) => (x === 0 || y === 0 || x === 63 || y === 63 ? [30, 30, 30] : x >= 30 && x <= 33 ? [90, 90, 255] : [0, 0, 0]))), v = look(now), w = look(was);
    for (const line of Object.values(sides(now))) assert.equal(most(line), 0, '細框收掉'); for (let y = 16; y < 48; y++) assert.equal(v(31, y), w(31, y), '亮線中段不動'); assert.ok(v(31, 8) > 200, '亮線靠邊的地方還在');
  }
  { // 圓環貼著邊：只收最外面，不在環上挖一個缺口
    const ring = (x, y) => { const r = Math.hypot(x - 63.5, y - 63.5); return Array(3).fill(r > 64 ? 0 : Math.round(80 * Math.max(0, r - 30) / 34)); }, [now, was] = both('bmp', () => bmp(128, 128, ring)), v = look(now), w = look(was);
    assert.ok(most(sides(was).top) > 70); assert.equal(most(sides(now).top), 0); for (let d = 4; d < 64; d++) assert.ok(w(64, d) - v(64, d) <= 1, `環的裡面不動（第 ${d} 點）`);
  }
  // 不該動的：一點都不動
  const keep = (why, kind, raw) => same(...both(kind, raw), why);
  keep('圓筒的圖左右是實心的，要接得起來；上下本來就是 0', 'tga', () => tga(64, 64, (x, y) => [255, 200, 90, Math.round(255 * Math.sin(Math.PI * y / 63) ** 2)]));
  keep('鏡射拼起來的翅膀：碰到邊的一小段是實心的', 'bmp', () => bmp(64, 64, (x, y) => (y > 20 && y < 32 && x > 10 ? [180, 180, 180] : [0, 0, 0])));
  keep('被切開、上下拼起來的泡泡：很短但很亮', 'bmp', () => bmp(64, 64, (x, y) => (Math.hypot(x - 32, y) < 5 ? [120, 120, 120] : [0, 0, 0])));
  keep('本來就收乾淨的', 'tga', () => tga(64, 64, (x, y) => [255, 255, 255, Math.min(x, y, 63 - x, 63 - y) * 8]));
  keep('太小的圖', 'bmp', () => bmp(8, 8, () => [20, 20, 20]));
  { // 一邊實心、另一邊淡：只收淡的那一邊
    const [now, was] = both('tga', () => tga(64, 64, (x, y) => [255, 255, 255, Math.round(20 + 220 * y / 63)])), s = sides(now), t = sides(was); assert.equal(most(s.top), 0, '上緣是淡的'); assert.deepEqual(s.low, t.low, '下緣是實心的，不動');
  }
}

const MUTANTS = [
  ['沒有接上', '  softEdges(px, W, H);\n', ''],
  ['半透明的圖看成顏色', ': px[i + 3]);', ': Math.max(px[i], px[i + 1], px[i + 2]));'],
  ['疊加的圖看成透明度', '(solid ? Math.max(px[i], px[i + 1], px[i + 2]) : px[i + 3])', 'px[i + 3]'],
  ['下緣沒收', 'fade(low, x, H - 1 - y, H)', '0'], ['右緣沒收', 'fade(right, y, W - 1 - x, W)', '0'],
  ['實心的也收', 'return null;\n    return [v,', ';\n    return [v,'],
  ['短而亮的也收', 'some < n / 4 ? over(96) > 0 : ', ''],
  ['整片直接切掉', 'edge[1][i] * (1 - d * 4 / n)', 'edge[1][i] * (d < 1)'],
  ['收到中間去', 'd < n / 4 ? Math.max(edge[1][i] * (1 - d * 4 / n)', 'd < n ? Math.max(edge[1][i] * (1 - d / n)'],
  ['碰到邊的圖案也往內挖', 'Math.min(x, most)', 'x'],
  ['只收整片的，碰到邊的留著', 'Math.max(edge[1][i] * (1 - d * 4 / n), edge[0][i] * (1 - d * 64 / n))', 'edge[1][i] * (1 - d * 4 / n)'],
  ['小圖也收', 'if (W < 16 || H < 16) return;', ''],
];

test('發光圖四邊收到 0、往內是斜坡、中間不動；實心到邊的、拼起來的、本來就乾淨的一點都不動', async () => { await rules(); });
test('改壞的都要紅', async () => {
  await rules(); // 沒改壞的要先是綠的，不然每一個都紅、什麼也沒證明
  const survived = []; for (const [name, from, to] of MUTANTS) { assert.equal(CODE.split(from).length, 2, `改壞的錨點：${name}`); try { await rules(CODE.replace(from, () => to)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name}（${error.message}）`); } }
  console.log(`effect-edges 改壞 ${MUTANTS.length}，漏掉 ${survived.length}`); assert.deepEqual(survived, []);
});

const CLIENT = process.env.RO_CLIENT_FULL;
test('真素材整批：每張特效圖每一邊，不是 0 就一定是實心畫到邊的', { skip: CLIENT ? false : '沒有 RO_CLIENT_FULL' }, async () => {
  const { clientFile, readClientManifest, RECORD_PATH } = await import('./lib/odin-rbl-assets.mjs'), { addKoreanRows } = await import('./lib/odin-rbl-kr.mjs'), { addTwRows } = await import('./lib/odin-rbl-tw.mjs'), { effectPicture } = await load(CODE);
  const manifest = readClientManifest(CLIENT); addKoreanRows(manifest, CLIENT); addTwRows(manifest, CLIENT);
  const keys = JSON.parse(readFileSync(join(import.meta.dirname, '..', RECORD_PATH), 'utf8')).files.map(f => f.key).filter(k => /^data\/texture\/effect\/.*\.(bmp|tga)$/i.test(k)), bad = [], odd = []; let hard = 0;
  for (const key of keys) {
    const picture = effectPicture(key.slice(-3), new Uint8Array(readFileSync(clientFile(CLIENT, manifest.rows.get(key)))).buffer, Targa); if (!picture) { odd.push(key); continue; }
    const solid = picture.data.every((v, i) => i % 4 !== 3 || v === 255), W = picture.width, H = picture.height, at = (x, y) => { const i = (y * W + x) * 4, d = picture.data; return solid ? Math.max(d[i], d[i + 1], d[i + 2]) : Math.min(d[i + 3], Math.max(d[i], d[i + 1], d[i + 2]) ? 255 : 0); };
    if (W < 16 || H < 16) continue; let left = false;
    for (const [side, n, f] of [['上', W, x => at(x, 0)], ['下', W, x => at(x, H - 1)], ['左', H, y => at(0, y)], ['右', H, y => at(W - 1, y)]]) { const line = Array.from({ length: n }, (_, i) => f(i)), top = most(line); if (top > 0) { left = true; if (top <= 96) bad.push(`${key} ${side} ${top}`); } }
    if (left) hard++;
  }
  console.log(`特效圖 ${keys.length} 張，超標 ${bad.length} 條邊，實心畫到邊的 ${hard} 張，另外 ${odd.length} 張不是這裡解的：${odd.join('、')}`); assert.deepEqual(bad, []);
});
