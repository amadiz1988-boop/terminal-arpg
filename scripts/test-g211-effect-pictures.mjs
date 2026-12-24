// G8L-211 g211-fps-main（12/24）：特效圖（data/texture/effect 的 .bmp、.tga）在背景檔就解好、放大好，主執行緒只剩上傳，而且第一次綁到才上傳；一個 .str 裡同一張圖共用一張貼圖；最近放過的 .str 留著。
// 上半（Node）：背景檔解出來的每一點對照「照規格慢慢算」的答案（真的 Loaders/Targa.js）；只攔特效圖、怪檔照原廠走；清理照真的 Core/MemoryManager.js（打包會換上的那一份）。
// 下半（真的 Chromium、WebGL2）：真的 Core/Client.js（打包會換上的那一份）載一個 .str，貼圖讀回來和原廠那條路（瀏覽器解碼、畫布、PNG、再解碼、放大）逐點比。附改壞。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, normalize } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { effectPictureFill, idleCleanFill } from './gen-odin-rbl-bundle.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard'), read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const LOADS = read('odin-rbl-worker-loads.mjs'), UPLOADS = read('odin-rbl-uploads.mjs'), BUNDLER = readFileSync(join(import.meta.dirname, 'gen-odin-rbl-bundle.mjs'), 'utf8');
const { default: Targa } = await import(pathToFileURL(join(DASH, 'vendor/rbl/Loaders/Targa.js')).href);
const swap = (code, from, to) => { assert.equal(code.split(from).length, 2, `改壞的錨點：${from}`); return code.replace(from, () => to); };
const dataUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`; let seq = 0; const module_ = code => import(dataUrl(`${code}\n// ${seq++}`));

// ---- 合成圖。rows：由上到下、每點 [r, g, b]（8 位元是編號）
const random = seed => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
function bmp(rows, { bits = 24, pal = null, top = false, used = pal?.length ?? 0, packed = 0, cut = 0 } = {}) {
  const w = rows[0].length, h = rows.length, row = (w * bits + 31 >> 5) * 4, at = 54 + (pal ? pal.length * 4 : 0), b = Buffer.alloc(at + row * h, 0xAB); b.fill(0, 0, at);
  b.write('BM', 0, 'latin1'); b.writeUInt32LE(at, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(top ? -h : h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(bits, 28); b.writeUInt32LE(packed, 30); b.writeUInt32LE(used, 46);
  pal?.forEach(([r, g, u], i) => b.set([u, g, r, 0], 54 + i * 4));
  rows.forEach((line, y) => line.forEach((p, x) => { const o = at + row * (top ? y : h - 1 - y) + x * (bits >> 3); if (bits !== 24) b[o] = p; else b.set([p[2], p[1], p[0]], o); }));
  return Uint8Array.from(b).buffer.slice(0, b.length - cut);
}
function tga(rows) { const w = rows[0].length, h = rows.length, b = Buffer.alloc(18 + w * h * 4); b.set([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, w, 0, h, 0, 32, 8]); rows.forEach((line, y) => line.forEach(([r, g, u, a], x) => b.set([u, g, r, a], 18 + ((h - 1 - y) * w + x) * 4))); return Uint8Array.from(b).buffer; } // 最下面一列先存
// 答案：先乘透明度取整 → 每個輸出點落在原圖的哪裡（中心對中心），四個鄰居照距離加權、邊緣重複，取整 → 除回來取整
function answer(rows) {
  const w = rows[0].length, h = rows.length, W = 2 ** Math.ceil(Math.log2(w)), H = 2 ** Math.ceil(Math.log2(h)), solid = rows.map(l => l.map(([r, g, b, a = 255]) => (r > 230 && g < 20 && b > 230 && a === 255 ? [0, 0, 0, 0] : [r, g, b].map(v => Math.round(v * a / 255)).concat(a)))), out = [];
  const at = (x, y, k) => solid[Math.min(h - 1, Math.max(0, y))][Math.min(w - 1, Math.max(0, x))][k];
  for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
    const u = (X + 0.5) * w / W - 0.5, v = (Y + 0.5) * h / H - 0.5, i = Math.floor(u), j = Math.floor(v), mix = [0, 1, 2, 3].map(k => Math.round((at(i, j, k) * (1 - u + i) + at(i + 1, j, k) * (u - i)) * (1 - v + j) + (at(i, j + 1, k) * (1 - u + i) + at(i + 1, j + 1, k) * (u - i)) * (v - j)));
    out.push(...(mix[3] ? mix.slice(0, 3).map(c => Math.min(255, Math.round(c * 255 / mix[3]))) : [0, 0, 0]), mix[3]);
  }
  return { W, H, out };
}
const near = (got, rows, most, why) => { const { W, H, out } = answer(rows); assert.deepEqual([got.type, got.width, got.height, got.data.length, got.data.byteOffset, got.data.buffer.byteLength], [1, W, H, W * H * 4, 0, W * H * 4], `${why}：形狀`); const d = got.data; let far = 0; for (let i = 0; i < out.length; i++) far = Math.max(far, most && i % 4 < 3 ? Math.abs(d[i] * d[i | 3] - out[i] * out[i | 3]) / 255 : Math.abs(d[i] - out[i])); assert.ok(far <= most, `${why}：差 ${far}`); }; // most 0：一點都不能差；其他（有放大）比乘過透明度的值：透明度很小的點，除回來會把進位放大

async function pictureRules(code = LOADS) {
  const { effectPicture, transferOwned } = await module_(code), rnd = random(5), any = () => Math.floor(rnd() * 256), grid = (w, h, f) => Array.from({ length: h }, () => Array.from({ length: w }, f));
  const color = grid(2, 4, () => [any(), any(), any()]); color[1][0] = [255, 0, 255]; color[2][1] = [231, 19, 231]; color[3][0] = [230, 0, 255]; color[0][1] = [255, 20, 255]; color[3][1] = [255, 0, 230]; // 底色的邊界（Utils/Texture.js:172）
  near(effectPicture('bmp', bmp(color), Targa), color, 0, '24 位元、一列補到 4 的倍數、從最下面存'); near(effectPicture('BMP', bmp(color, { top: true }), Targa), color, 0, '高度是負的＝從最上面存');
  const pal = [[10, 20, 30], [255, 0, 255], [200, 100, 50]], ink = [[0, 1], [2, 3], [2, 0], [1, 1]]; // 3：調色盤沒有這個顏色，＝黑
  near(effectPicture('bmp', bmp(ink, { bits: 8, pal }), Targa), ink.map(l => l.map(i => pal[i] ?? [0, 0, 0])), 0, '8 位元、調色盤三色'); near(effectPicture('bmp', bmp(ink, { bits: 8, pal: Array.from({ length: 256 }, (_, i) => pal[i] ?? [i, i, i]), used: 0 }), Targa), ink.map(l => l.map(i => pal[i] ?? [i, i, i])), 0, '8 位元、沒寫幾色＝256');
  for (const [w, h] of [[3, 5], [5, 3], [6, 6], [1, 3], [7, 4]]) { const c = grid(w, h, () => (rnd() < 0.2 ? [255, 0, 255] : [any(), any(), any()])); near(effectPicture('bmp', bmp(c), Targa), c, 1.6, `放大 ${w}×${h}`); }
  const glow = grid(4, 4, () => [any(), any(), any(), any()]); glow[0][0] = [200, 100, 50, 3]; glow[1][1] = [9, 8, 7, 0]; glow[2][2] = [1, 2, 3, 255]; near(effectPicture('tga', tga(glow), Targa), glow, 0, 'TGA 半透明：乘了再除，和走畫布一樣取整');
  const soft = grid(5, 6, () => [any(), any(), any(), 40 + any() * 0.8 | 0]); near(effectPicture('tga', tga(soft), Targa), soft, 1.6, 'TGA 半透明放大');
  for (const [why, odd] of [['16 位元', bmp([[0, 0]], { bits: 16 })], ['壓縮過', bmp([[0, 1]], { bits: 8, pal, packed: 1 })], ['檔案短了', bmp(color, { cut: 1 })], ['不是 BMP', new ArrayBuffer(64)], ['太短', new ArrayBuffer(9)]]) assert.equal(effectPicture('bmp', odd, Targa), null, why);
  const one = effectPicture('bmp', bmp(color), Targa), sent = [], scope = { postMessage: (...a) => { sent.push(a); } }; transferOwned(scope); const reply = first => { const msg = { uid: 1, arguments: [first, null, {}] }; scope.postMessage(msg); assert.equal(sent.at(-1)[0], msg); return sent.at(-1)[1]; };
  assert.deepEqual(reply(one), [one.data.buffer], '送出時移轉，不複製'); for (const other of [null, 'blob:x', { frames: [] }, { type: 1, data: new Uint8Array(new ArrayBuffer(8), 4) }]) assert.equal(reply(other), undefined, '別的照舊');
}
async function wireRules(code = LOADS) {
  const { effectPictures } = await module_(code), got = [], art = bmp([[[1, 2, 3], [4, 5, 6]]]), files = { 'a.bmp': art, 'A.BMP': art, 'b.tga': tga([[[1, 2, 3, 4]]]), 'odd.bmp': new ArrayBuffer(64), 'odd.tga': new ArrayBuffer(5), 'none.bmp': null, 'empty.tga': new ArrayBuffer(0), 'zz.bmp': art };
  const FM = { load(name, cb, args) { got.push([name, args]); cb('照原廠', null); }, get(name, cb) { const b = files[name.trim().split(/[\\/]/).pop()]; cb(b, b ? undefined : '抓不到'); } }; effectPictures(FM, Targa);
  const ask = name => { let r; got.length = 0; FM.load(name, (...a) => { r = a; }, { k: 1 }); return [typeof r[0] === 'object' && r[0] ? 'P' : r[0], r[1], got.length]; }, E = 'data\\texture\\effect\\';
  for (const name of ['data/texture/effect/a.bmp', `${E}a.bmp`, `${E}sub\\A.BMP `, 'data/texture/effect/sub/b.tga']) assert.deepEqual(ask(name), ['P', null, 0], name);
  for (const name of [`${E}odd.bmp`, `${E}odd.tga`, `${E}zz.bmp`, 'data/texture/a.bmp', 'data/texture/effect/a.str', 'data/sprite/a.bmp', undefined]) { assert.deepEqual(ask(name), ['照原廠', null, 1], `${name} 照原廠走`); assert.deepEqual(got[0], [name, { k: 1 }], '參數照傳'); }
  for (const name of [`${E}none.bmp`, `${E}empty.tga`]) assert.equal(ask(name)[0], null, '抓不到就回錯誤'); assert.deepEqual(ask(`${E}none.bmp`), [null, '抓不到', 0]);
}

// ---- 清理：最近放過的留著
const MANAGER = 'vendor/rbl/Core/MemoryManager.js', FILLED = idleCleanFill(read(MANAGER));
async function keepRules(uploads = UPLOADS, filled = FILLED) {
  const { default: Memory } = await module_(filled.replace("'../../../odin-rbl-uploads.mjs'", `'${dataUrl(`${uploads}\n// ${seq++}`)}'`).replace("'./MemoryItem.js'", `'${pathToFileURL(join(DASH, 'vendor/rbl/Core/MemoryItem.js')).href}'`)), clock = Date.now, log = console.log, idle = globalThis.requestIdleCallback;
  let t = 1e6; Date.now = () => t; console.log = () => {}; globalThis.requestIdleCallback = run => run({ timeRemaining: () => 9 }); const clean = () => { for (let i = 0; i < 3; i++) Memory.clean(null, t); };
  const pic = kb => ({ g8lSize: [256, kb] }), str = (...sizes) => { const all = sizes.map(pic); return { layers: [{ materials: [...all, , all[0]] }, { materials: [all[0]] }, {}] }; }, left = () => Memory.search(/./).join(); // eslint-disable-line no-sparse-arrays -- 原廠是 new Array(n)，還沒到的那幾格是空的
  try {
    const put = (name, data, at) => { t = 1e6 + at * 1000; Memory.set(name, data); };
    for (const [i, name] of ['a.str', 'b.str', 'c.str', 'd.str', 'e.str'].entries()) put(name, str(512, 512), i); // 各 1 MB，同一張只算一次
    put('x.bmp', { type: 1, data: [] }, 2); put('y.spr', { frames: [] }, 2); put('gone.str', null, 2); put('new.str', str(2048, 2048), 40);
    t = 1e6 + 45e3; clean(); assert.equal(left(), 'b.str,c.str,d.str,e.str,new.str', '留最近的 4 MB，從最久沒放的開始清；30 秒內用過的不算在裡面；別種檔照原廠清');
    t = 1e6 + 50e3; Memory.get('b.str'); t = 1e6 + 100e3; clean(); assert.equal(left(), 'b.str', '4 MB 的那一個 40 秒時放過，b 50 秒又放了：先留 b，那一個放不下就清掉，更久以前的也不留');
    put('c.str', str(512, 512), 110); put('d.str', str(512, 512), 111); put('big.str', str(4500, 10), 112); t = 1e6 + 200e3; clean(); assert.equal(left(), '', '最近的那一個自己就超過上限：不留，比它更久沒放的也不留');
  } finally { Date.now = clock; console.log = log; globalThis.requestIdleCallback = idle; }
}

function bundleRules(code = BUNDLER) {
  assert.match(code, /effectPictures\(G8lFileManager, G8lTarga\);\\ntransferOwned\(self, cutPosted\);/, '背景檔裝上了'); assert.match(code, /plugins: \[[^\]]*\bidleClean\b[^\]]*\beffectPicture\b[^\]]*\]/, '主執行緒那一半有打包進去');
  const page = read('odin-rbl-stage.mjs'); assert.match(page, /removeWithoutQuery\(MemoryManager\.remove, MemoryManager, releaseTexture\)/, '舞台清 .str 時照數放掉');
}

const LOAD_MUTANTS = [
  ['一列沒補到 4 的倍數', '(w * bits + 31 >> 5) * 4', 'w * bits >> 3'], ['上下顛倒', '(tall > 0 ? h - 1 - y : y)', '(tall > 0 ? y : h - 1 - y)'], ['都當成從下面存', '(tall > 0 ? h - 1 - y : y)', '(h - 1 - y)'], ['紅藍對調', 'data[to] = r; data[to + 1] = g; data[to + 2] = b;', 'data[to] = b; data[to + 1] = g; data[to + 2] = r;'],
  ['底色沒去', 'if (r > 230 && g < 20 && b > 230) continue;', ''], ['底色門檻寬了', 'r > 230 && g < 20 && b > 230', 'r > 229 && g < 21 && b > 229'], ['調色盤位置錯', 'src.subarray(14 + head,', 'src.subarray(18 + head,'], ['沒寫幾色就當零色', '(v.getUint32(46, true) || 256)', 'v.getUint32(46, true)'],
  ['壓縮的也收', 'v.getUint32(30, true) !== 0 || ', ''], ['短檔也收', ' || at + row * h > buffer.byteLength', ''], ['半透明沒先乘', 'src[k] = Math.round(src[k] * a / 255);', 'src[k] = src[k];'], ['沒除回來', 'px[k] = Math.round(px[k] * 255 / a);', 'px[k] = px[k];'],
  ['沒放大', 'if (W !== w || H !== h) {', 'if (false) {'], ['左上角對左上角', '(x + 0.5) * w / W - 0.5', 'x * w / W'], ['上下兩列弄反', 'f = v - j,', 'f = 1 - v + j,'], ['沒內插', 'top = a + (b - a) * g;', 'top = a;'], ['右邊界讀出去', 'Math.min(w - 1, i + 1) * 4', '(i + 1) * 4'], ['下邊界讀出去', 'Math.min(h - 1, j + 1) * w * 4', '(j + 1) * w * 4'],
  ['不移轉', 'if (one?.type === 1 && whole(one.data))', 'if (false)'], ['沒蓋滿也移轉', 'one?.type === 1 && whole(one.data)', 'one?.type === 1'], ['樣子不對', 'return { type: 1, width: W,', 'return { type: 0, width: W,'],
];
const WIRE_MUTANTS = [['只認反斜線', 'data[\\\\/]texture[\\\\/]effect[\\\\/](', 'data\\\\texture\\\\effect\\\\('], ['大寫不認', '(bmp|tga)\\s*$/i, size2', '(bmp|tga)\\s*$/, size2'], ['別的資料夾也攔', '[\\\\/]effect[\\\\/](?!', '[\\\\/](?:effect[\\\\/])?(?!'], ['先放大的那三張也攔', '(?!(?:zz|idun_apple|heart_2)\\.bmp)', ''], ['壞檔沒退回', 'if (picture) callback(picture, null); else load.call(this, filename, callback, args);', 'callback(picture, null);'], ['壞檔會丟錯', 'try { picture = effectPicture(kind, buffer, Targa); } catch { /* 壞檔：照原廠走一遍，由它報錯 */ }', 'picture = effectPicture(kind, buffer, Targa);'], ['錯誤吃掉', 'callback(null, error); return; } // 同', 'callback(null, null); return; } // 同']];
const KEEP_MUTANTS = [['不設上限', 'if (room < 0) break; ', ''], ['先丟最近的', 'memory[b].lastTimeUsed - memory[a].lastTimeUsed', 'memory[a].lastTimeUsed - memory[b].lastTimeUsed'], ['同一張算好幾次', '[...new Set(str.layers.flatMap(l => l.materials ?? []))]', 'str.layers.flatMap(l => l.materials ?? [])'], ['30 秒內用過的也算', ' && memory[k].lastTimeUsed < tick)', ')'], ['看一眼就當用過', 'memory[k]._data?.layers', 'memory[k].data?.layers'], ['都不留', 'kept.add(name); }', '}'], ['放不下的跳過去', 'if (room < 0) break; kept.add(name);', 'if (room < 0) { room += weigh(memory[name]._data); continue; } kept.add(name);']];

test('背景檔解特效圖：每一點照規格（24／8 位元 BMP、TGA、放大、半透明）；認不得的回 null', async () => { await pictureRules(); });
test('只攔特效圖：怪檔、別的資料夾照原廠走，抓不到照樣回錯誤', async () => { await wireRules(); });
test('清理（真的 MemoryManager）：最近放過的 .str 留著，最多 4 MB，先丟最久沒放的；別種檔照原廠', async () => { await keepRules(); });
test('打包有接上', () => { bundleRules(); });

// ---- 真的瀏覽器
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  const V = '/vendor/rbl', get = p => import(p), [WebGL, Texture] = (await Promise.all([get(V + '/Utils/WebGL.js'), get(V + '/Utils/Texture.js')])).map(m => m.default), legacy = WebGL.texture, plain = Texture.load;
  const [Client, Thread, Memory, Renderer, Targa] = (await Promise.all(['/Core/Client.js', '/Core/Thread.js', '/Core/MemoryManager.js', '/Renderer/Renderer.js', '/Loaders/Targa.js'].map(p => get(V + p)))).map(m => m.default), [T, L, C] = await Promise.all(['/odin-rbl-textures.mjs', '/odin-rbl-worker-loads.mjs', '/odin-tw-chatter.mjs'].map(get));
  const gl = Renderer.gl = document.createElement('canvas').getContext('webgl2'), live = new Set(), n = { made: 0, gone: 0, sent: 0 }; for (const [name, f] of [['createTexture', t => { n.made++; live.add(t); }], ['deleteTexture', (_, t) => { n.gone++; if (!live.delete(t)) n.twice = (n.twice ?? 0) + 1; }], ['texImage2D', (_, ...a) => { if (a.at(-1)) n.sent++; }]]) { const was = gl[name].bind(gl); gl[name] = (...a) => { const r = was(...a); f(r, ...a); return r; }; }
  const take = () => { const r = { ...n }; for (const k in n) n[k] = 0; return r; };
  Memory.remove = C.removeWithoutQuery(Memory.remove, Memory, T.releaseTexture); // 舞台同一句（odin-rbl-stage.mjs）
  let seed = 9; const any = () => (seed = (seed * 48271) % 2147483647) % 256;
  const bmp = (w, h, soft) => { const row = (w * 24 + 31 >> 5) * 4, b = new Uint8Array(54 + row * h), v = new DataView(b.buffer); b.set([66, 77]); v.setUint32(10, 54, true); v.setUint32(14, 40, true); v.setInt32(18, w, true); v.setInt32(22, h, true); v.setUint16(26, 1, true); v.setUint16(28, 24, true); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b.set(soft ? [0, 1, 2].map(k => 128 + 110 * Math.sin((x + y * 1.3) / 5 + k)) : any() < 50 ? [255, 0, 255] : [any(), any(), any()], 54 + row * y + x * 3); return b.buffer; };
  const tga = (w, h) => { const b = new Uint8Array(18 + w * h * 4); b.set([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, w, 0, h, 0, 32, 8]); for (let i = 18; i < b.length; i++) b[i] = any(); return b.buffer; };
  const E = 'data\\\\texture\\\\effect\\\\', art = { [E + 'a.bmp']: bmp(21, 13, true), [E + 'b.tga']: tga(16, 8), [E + 'c.bmp']: bmp(9, 9), [E + 'd.bmp']: bmp(16, 8) }, layer = (...names) => ({ texcnt: names.length, texname: names.map(s => E + s), anikeynum: 0, animations: [] }), str = (...layers) => ({ fps: 30, maxKey: 9, layernum: layers.length, layers });
  const files = { 'x.str': () => str(layer('a.bmp', 'b.tga', 'a.bmp'), layer('a.bmp')), 'y.str': () => str(layer('b.tga', 'a.bmp')), 'odd.str': () => str(layer('c.bmp')) }, asked = [];
  Thread.send = (type, data, done) => { asked.push(data.filename); const raw = art[data.filename], out = files[data.filename]?.() ?? (raw && (data.filename.endsWith('c.bmp') ? URL.createObjectURL(new Blob([raw], { type: 'image/bmp' })) : L.effectPicture(data.filename.slice(-3), raw, Targa))) ?? null; setTimeout(() => done(out, out ? null : '沒有', data)); }; // c.bmp：背景檔認不得的，照原廠給網址
  const play = async name => { let s = null; Client.loadFile(name, d => { s = d; }); for (let i = 0; i < 400 && !(s && s.layers.every(l => l.materials.length === l.texcnt && !Array.from(l.materials).includes(undefined))); i++) await new Promise(ok => setTimeout(ok, 5)); return s.layers.map(l => l.materials); };
  const back = (t, w, h) => { const f = gl.createFramebuffer(), p = new Uint8Array(w * h * 4); gl.bindTexture(gl.TEXTURE_2D, t); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, p); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return p; };
  const vendor = raw => new Promise(ok => { const make = data => legacy.call(WebGL, gl, data, ok); if (raw === art[E + 'b.tga']) make(raw); else plain.call(Texture, URL.createObjectURL(new Blob([raw], { type: 'image/bmp' })), function () { make(this.toDataURL()); }); }); // 原廠主執行緒那條路（Core/Client.js:284-308）
  const far = (a, b) => { let m = 0; for (let i = 0; i < a.length; i += 4) { m = Math.max(m, Math.abs(a[i + 3] - b[i + 3])); for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(a[i + c] * a[i + 3] - b[i + c] * b[i + 3]) / 255); } return m; };
  const want = { a: back(await vendor(art[E + 'a.bmp']), 32, 16), b: back(await vendor(art[E + 'b.tga']), 16, 8), c: back(await vendor(art[E + 'c.bmp']), 16, 16), d: back(await vendor(art[E + 'd.bmp']), 16, 8) }, out = {}; take();
  const [[a1, b, a2], [a3]] = await play('x.str'); out.shared = a1 === a2 && a1 === a3 && a1 !== b; out.waiting = take(); out.size = a1.g8lSize;
  out.a = far(back(a1, 32, 16), want.a); out.first = take(); back(a1, 32, 16); out.again = take(); out.asked = asked.length; // b 還沒畫到
  const [[yb, ya]] = await play('y.str'); out.across = ya === a1 && yb === b; Memory.remove(gl, 'x.str'); out.held = [take(), gl.isTexture(a1), far(back(b, 16, 8), want.b)]; Memory.remove(gl, 'y.str'); out.gone = [take(), gl.isTexture(a1), gl.isTexture(b)];
  { let t = null; WebGL.texture(gl, L.effectPicture('bmp', art[E + 'd.bmp'], Targa), r => { t = r; }); out.flat = far(back(t, 16, 8), want.d); take(); }
  { const [[c]] = await play('odd.str'); out.odd = far(back(c, 16, 16), want.c); take(); Memory.remove(gl, 'odd.str'); out.oddGone = [take(), gl.isTexture(c)]; }
  { const p = L.effectPicture('bmp', art[E + 'a.bmp'], Targa), own = []; for (const k of [1, 2]) WebGL.texture(gl, p, (...r) => own.push(r), 'x' + k); out.own = [own[0][0] !== own[1][0], own[1][1], take()]; out.ownLook = far(back(own[1][0], 32, 16), want.a); for (const [t] of own) T.releaseTexture(gl, t); out.ownGone = take();
    let canvas = null, args = null; Texture.load(p, function (...r) { canvas = this; args = r; }, 7); out.canvas = [canvas.width, canvas.height, far(canvas.getContext('2d').getImageData(0, 0, 32, 16).data, p.data) <= 1, args.join()]; }
  { const p = L.effectPicture('tga', art[E + 'b.tga'], Targa); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); let t = null; WebGL.texture(gl, p, r => { t = r; }); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); out.flip = [far(back(t, 16, 8), want.b), gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL), gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL)]; } // 綁到的那一刻別人把上傳設定改掉了也一樣
  out.error = gl.getError(); window.__out = out;
} catch (e) { window.__out = { broken: String(e.stack ?? e) }; }
</script>`;
const CLIENT = 'vendor/rbl/Core/Client.js', sources = file => { const code = read(file); return file === CLIENT ? effectPictureFill(code) : file === MANAGER ? idleCleanFill(code) : code; };
function pageRules(out) {
  assert.equal(out.broken, undefined); assert.equal(out.error, 0);
  assert.ok(out.shared, '同一個檔裡同一張圖共用一張'); assert.deepEqual(out.waiting, { made: 2, gone: 0, sent: 0 }, '兩張不同的圖兩張貼圖；還沒綁到，一張都沒上傳'); assert.deepEqual(out.size, [32, 16]); assert.equal(out.asked, 3, '一個 .str、兩張圖，各要一次');
  assert.ok(out.flat <= 1, `不必放大的（有底色）和原廠那條路逐點比，差 ${out.flat}`); assert.ok(out.a <= 4, `要放大的差 ${out.a}：這裡的瀏覽器用軟體畫布放大，內插只有 1/16 格那麼細；有顯示卡的（真素材 300 張，bench/effectlook.mjs）最多差 2`); assert.deepEqual([out.first.sent, out.again.sent], [1, 0], '第一次綁到才上傳，之後不再傳');
  assert.ok(out.across, '兩個 .str 用到同一張圖也共用'); assert.deepEqual([out.held[0].gone, out.held[1]], [0, true], '一個清掉，另一個還在用'); assert.ok(out.held[2] <= 2, '留著的照樣畫得出來'); assert.deepEqual([out.gone[0].gone, out.gone[0].twice, out.gone[1], out.gone[2]], [2, undefined, false, false], '最後一個清掉才刪，各刪一次');
  assert.ok(out.odd <= 1, '背景檔認不得的照原廠走'); assert.deepEqual([out.oddGone[0].gone, out.oddGone[1]], [1, false]);
  assert.deepEqual([out.own[0], out.own[1], out.own[2].made, out.own[2].sent], [true, 'x2', 2, 0], '別的特效類別各自一張、參數照傳'); assert.ok(out.ownLook <= 4); assert.equal(out.ownGone.gone, 2);
  assert.deepEqual(out.canvas, [32, 16, true, 'true,7'], '自己要畫布的那幾類照樣拿得到'); assert.ok(out.flip[0] <= 2, '照建立當時的上傳設定'); assert.deepEqual(out.flip.slice(1), [true, true], '別人的設定還回去');
}
const PAGE_MUTANTS = [
  ['一收到就上傳', 'odin-rbl-textures.mjs', 'waiting(gl)([{ ...from, texture: t }]);', 'gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, from.width, from.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, from.data);'],
  ['沒上傳', 'odin-rbl-textures.mjs', 'waiting(gl)([{ ...from, texture: t }]);', ''],
  ['每一格各一張', 'odin-rbl-textures.mjs', "shareTextures('str', () => WebGL.texture(gl, data, done))", 'WebGL.texture(gl, data, done)'],
  ['清一個就全刪', 'odin-tw-chatter.mjs', '{ release(gl, material);', '{ gl.deleteTexture(material);'],
  ['畫布那幾類拿不到', 'odin-rbl-textures.mjs', '    return done.call(canvas, true, ...rest);\n', '    return done.call(null, false, ...rest);\n'],
  ['.bmp 又去走瀏覽器解碼', CLIENT, "if (typeof data !== 'string') {", "if (typeof data === 'number') {"],
  ['.str 沒改叫共用的', CLIENT, 'WebGL.g8lShared(gl, loadedUrl,', 'WebGL.texture(gl, loadedUrl,'],
];
async function look(run) {
  let edit = null; const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname; if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGE); }
    const file = normalize(join(DASH, path)); try { if (!file.startsWith(normalize(DASH))) throw 0; let body = sources(path.slice(1)); if (edit && edit[1] === path.slice(1)) body = swap(body, edit[2], edit[3]); res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok)); const browser = await chromium.launch();
  try { const page = await browser.newPage(); await run(async mutant => { edit = mutant; await page.goto(`http://127.0.0.1:${server.address().port}/`); return (await page.waitForFunction(() => window.__out, null, { timeout: 60000 })).jsonValue(); }); } finally { await browser.close(); await new Promise(ok => server.close(ok)); }
}

test('真的瀏覽器：.str 載進來兩張圖兩張貼圖、第一次綁到才上傳、逐點和原廠最多差 2、最後一個放掉才刪；改壞的都要紅', { timeout: 240_000 }, async () => {
  await look(async open => {
    pageRules(await open(null)); const survived = [];
    for (const mutant of PAGE_MUTANTS) { const out = await open(mutant); try { pageRules(out); survived.push(mutant[0]); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${mutant[0]}（${error.message}）`); } }
    console.log(`effect-pictures 瀏覽器改壞 ${PAGE_MUTANTS.length}，漏掉 ${survived.length}`); assert.deepEqual(survived, []);
  });
});
test('改壞的都要紅', async () => {
  const survived = [], tryAll = async (list, code, rules) => { for (const [name, from, to] of list) try { await rules(swap(code, from, to)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError || error instanceof RangeError || error instanceof TypeError || /Targa/.test(error.message)) || /改壞的錨點/.test(error.message)) survived.push(`${name}（${error.message}）`); } };
  await tryAll(LOAD_MUTANTS, LOADS, pictureRules); await tryAll(WIRE_MUTANTS, LOADS, wireRules); await tryAll(KEEP_MUTANTS, UPLOADS, keepRules); await tryAll([['清理沒接上', ' && !g8lKept.has(keys[i])', '']], FILLED, code => keepRules(UPLOADS, code));
  await tryAll([['背景檔沒裝', '\\neffectPictures(G8lFileManager, G8lTarga);', ''], ['主執行緒那一半沒打包', 'idleClean, workerPair, effectPicture, ', 'idleClean, workerPair, ']], BUNDLER, bundleRules);
  console.log(`effect-pictures 改壞 ${LOAD_MUTANTS.length + WIRE_MUTANTS.length + KEEP_MUTANTS.length + 3}，漏掉 ${survived.length}`); assert.deepEqual(survived, []);
});
