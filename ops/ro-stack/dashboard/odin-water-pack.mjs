// G8L-211 水的貼圖包（海面 odin-sea.mjs、海底洞窟共用）：一個檔裝多張圖，連縮小版一起離線做好。手機拿 ASTC（顯示卡直接讀壓縮的）；收不下的裝置（桌機、少數安卓）拿檔名多 -pc 的那份，內容是把 ASTC 解回來再裝的，
//   所以桌機上看到的就是手機的品質。兩通道的圖（坡度、光紋）在兩種裝置都是「亮度＋透明度」，著色器一律讀 .ra，不必分兩份。
// 原廠對照：roBrowserLegacy 的水是 32 張圖各抓、各解、各傳（Renderer/Map/Water.js init），沒有壓縮貼圖的路。包的外形照 odin-map-textures.mjs。
// 檔案（gzip）：[4 bytes 表頭長度][表頭 JSON][補到 16 的倍數][資料]。表頭 { v, data, sheets: [{ name, w, h, n, levels, block, ch, repeat, aniso }] }：data＝這張地圖自己的數字；n＝幾張疊成一疊（1＝一般貼圖）；
//   block＝ASTC 一塊幾乘幾（0＝沒壓縮，ch＝幾個通道）；repeat 接得起來的圖；aniso 斜看時多取幾次樣。資料照張、照縮小版（大到小）、照層排，一個接一個。
export const WATER_ROOT = '/ro/client/gfx-bake/', CAUSTIC = Object.freeze({ file: 'water-caustic', sha: ['18f178df145aece8efd701abc7cdb86cdd0912e7dfcfa61151a046747e1d0405', '1ffa53a146db736146603d51101952edd4c5e7749572c5396be0c682157d3958'], bytes: [322420, 1223041], unit: 12, n: 32, period: 4 }); // 光紋：海、海底、淡水同一個檔。n 張循環，period 秒一輪；每張的兩個通道＝第 i 張與第 i＋1 張，一層只讀一次
export const FRESH_PACK = Object.freeze({ file: 'water-fresh', sha: ['3b62df1d72824463ea99f92b41922d17059f72e88ef8dcc68dd513667c585299', '679b21f047fdf07fac8b1a1db86a15107f984c47e23682051edcbcff47048e61'], bytes: [701342, 2454971] }); // 河、湖、池塘、護城河（odin-fresh.mjs）：波紋、陣風、雨圈，是海面那一包裡的三張
// ---- 海面（odin-sea.mjs）的名單與檔案放在這裡：進場前的下載清單（opening-preload.mjs seaMedia）只要這一小份，不必把整套海面程式抓下來
// 每張圖：level 平常水面多高（格，往上為正）、depthK 深度倍率（淺海調濃）、surf 有沙灘、boat 船的貼圖。浪從哪來、碼頭多高、船在哪都在素材包裡
const SHIP = /(^|[\\/])al-ship\d\.bmp$/i; // 艾爾貝塔的帆船模型，伊斯魯德也擺了一艘
export const SEAS = Object.freeze({
  alberta: Object.freeze({ file: 'sea-alberta', sha: Object.freeze(['85d452fa5f77325bed7d6c96cbd9f9e3cdc6a0317d32665c29c11857232a9609', '5e5fe10e3298aa11b822edb6f964e7198b560af20c2b7d80cc8a5d57c3f100ad']), level: -8.6, depthK: 3.6, surf: 0, boat: SHIP }),
  izlude: Object.freeze({ file: 'sea-izlude', sha: Object.freeze(['888408d38238bc1ac779ce19ee4477042a5e26c750b4024db28e3de7fceca3eb', '8ef37545134355d686f5036c69e5ef5dd03d203d0e5bdf73426cda347371f43a']), level: -9, depthK: 2, surf: 0, boat: SHIP }),
  cmd_fild04: Object.freeze({ file: 'sea-cmd_fild04', sha: Object.freeze(['6507dfc9aaaa25d5c96cc5e664b50a4bbf12d36804ea7d4cb99372b75b30c939', '369b7f7592041a2c7cd96a75e692090eb2db0dd55baf460c341c83467f378771']), level: -1, depthK: 2, surf: 1, boat: null }),
  odin_tem01: Object.freeze({ file: 'sea-odin_tem01', sha: Object.freeze(['08c36415ac4d64279d8d6ede56825d76b29b3fc61f0578c0ba1ca93b2c9e5b57', '806cc055a33d5bfb3b76e2d29e151629968b4740368381b8af34fe5d12255cad']), level: 8, curb: 8.4, depthK: 2, surf: 0, boat: null }), // curb：最外一圈是比水面高一點的擋邊牆，打平成海底（odin-map-chunks.mjs dropCurb）
  odin_tem02: Object.freeze({ file: 'sea-odin_tem02', sha: Object.freeze(['9087a8b042d9f1e9fd9f841eeddbd6fe21cbb0901769015c24a107b7e8218b5b', 'ff85722249fd88d7af10e4cc459d089439541677630dba51d13c832f20dcfc8a']), level: 8, curb: 9, depthK: 2, surf: 0, boat: null }),
  odin_tem03: Object.freeze({ file: 'sea-odin_tem03', sha: Object.freeze(['f131887dae8c89a1bde22f8dbc0b68a25d77d8b7de2552fcd0bc8f322b16135a', '2b1d48700923733b8082dd03bc4dd44ebb32e4b63d33fff1292682990bb36fbe']), level: 8, curb: 9, depthK: 2, surf: 0, boat: null }),
});
const SHARED = Object.freeze({ file: 'sea', sha: Object.freeze(['6818fc004285a0f8f39259889748ac8c08ac3ef6c8baf6acfa1c6945257816c0', 'b8e8d11672e171f25b01d09840fc2e4bcb5f3f231ba159aed36c9df6af3724fe']) }); // 每張海圖共用：浪形、泡沫、水圈、水花
export const seaFiles = name => [SHARED, SEAS[name], CAUSTIC]; // 一張海圖要的檔
// 開關（登入畫面的預載也要問，所以放在這支不載別的模組的檔）：寫在網址上就記在這支裝置上；第一個是預設
const choice = (name, all) => (search = globalThis.location?.search ?? '', store = null) => { // 同 odin-map-chunks.mjs mapChoice
  let q = null; const ok = v => all.includes(v);
  try { q = new URLSearchParams(search).get(name); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (ok(q)) store.setItem(`g8l-${name}`, q); else q = store.getItem(`g8l-${name}`); } catch { /* 存不了：只照網址 */ }
  return ok(q) ? q : all[0];
};
export const seaChoice = choice('sea', ['mild', 'old', 'new']), waterChoice = choice('water', ['new', 'old']), eventChoice = choice('event', ['off', 'typhoon', 'glow']); // 海（預設 mild 平常的海；new 再加暴風那一批、old 退回原廠水）；河、湖、池塘、護城河（預設開，?water=old 退回原廠）；氣象事件試看（odin-sea-event.mjs trial，預設關）
// ---- 讀檔、傳給顯示卡
const ASTC = Object.freeze({ 4: 0x93b0, 5: 0x93b2, 6: 0x93b4, 8: 0x93b7 }), pad = n => Math.ceil(n / 16) * 16, side = (n, l) => Math.max(1, n >> l);
const bytesOf = (s, l) => (s.block ? Math.ceil(side(s.w, l) / s.block) * Math.ceil(side(s.h, l) / s.block) * 16 : side(s.w, l) * side(s.h, l) * s.ch) * s.n;
export function readWater(buffer) { // 解開的檔 → { data, bytes, sheets: { 名字: { …, at } } }；長度不合就丟出去（壞檔不能傳給顯示卡）
  const size = new DataView(buffer).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size))); if (head.v !== 1) throw new Error(`water pack v${head.v}`);
  let at = pad(4 + size); const sheets = {}; for (const s of head.sheets) { sheets[s.name] = { ...s, at }; for (let l = 0; l < s.levels; l++) at += bytesOf(s, l); }
  if (at !== buffer.byteLength) throw new Error(`water pack ${buffer.byteLength}/${at} bytes`);
  return { data: head.data ?? null, bytes: new Uint8Array(buffer), sheets };
}
export const takesAstc = gl => Boolean(gl.getExtension('WEBGL_compressed_texture_astc'));
export const waterUrl = ({ file, sha }, astc) => `${WATER_ROOT}${file}${astc ? '' : '-pc'}.bin?v=${sha[astc ? 0 : 1].slice(0, 12)}`; // sha：[手機那份, 桌機那份]
export const freshFiles = astc => [FRESH_PACK, CAUSTIC].map(e => ({ url: waterUrl(e, astc), bytes: e.bytes[astc ? 0 : 1] })); // 淡水要抓的檔（opening-preload.mjs waterMedia）
export async function fetchWater(entry, astc, { fetch = globalThis.fetch, signal } = {}) {
  const res = await fetch(waterUrl(entry, astc), { signal, priority: 'high' }); if (!res.ok) throw new Error(`HTTP ${res.status} ${entry.file}`);
  return readWater(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
// 傳一張到第 unit 格，之後一直綁在那裡（格子是水專用的，odin-sea.mjs UNIT）。回傳貼圖；放掉就 gl.deleteTexture
export function putWater(gl, pack, name, unit) {
  const s = pack.sheets[name], stack = s.n > 1, target = stack ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, t = gl.createTexture(), format = s.block ? ASTC[s.block] : [0, gl.LUMINANCE, gl.LUMINANCE_ALPHA, gl.RGB, gl.RGBA][s.ch], e = s.aniso > 1 && gl.getExtension('EXT_texture_filter_anisotropic');
  gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); if (s.block) takesAstc(gl); // 每個環境都要說一次才收
  if (s.block) { if (stack) gl.texStorage3D(target, s.levels, format, s.w, s.h, s.n); else gl.texStorage2D(target, s.levels, format, s.w, s.h); }
  for (let l = 0, at = s.at; l < s.levels; l++) {
    const w = side(s.w, l), h = side(s.h, l), size = bytesOf(s, l), px = pack.bytes.subarray(at, at += size);
    if (s.block) { if (stack) gl.compressedTexSubImage3D(target, l, 0, 0, 0, w, h, s.n, format, px); else gl.compressedTexSubImage2D(target, l, 0, 0, w, h, format, px); } else if (stack) gl.texImage3D(target, l, format, w, h, s.n, 0, format, gl.UNSIGNED_BYTE, px); else gl.texImage2D(target, l, format, w, h, 0, format, gl.UNSIGNED_BYTE, px); // 亮度那兩種格式不能先開好再填
  }
  const wrap = s.repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE; for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, s.levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap], [gl.TEXTURE_MAX_LEVEL, s.levels - 1]]) gl.texParameteri(target, k, v);
  if (e) gl.texParameterf(target, e.TEXTURE_MAX_ANISOTROPY_EXT, s.aniso);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.activeTexture(gl.TEXTURE0); return t;
}
