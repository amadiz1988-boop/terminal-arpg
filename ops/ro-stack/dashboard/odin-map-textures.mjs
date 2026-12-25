// G8L-211 場景貼圖包（g211-tex-ai，樣品）：地面、房子、樹的貼圖離線放大好、壓成 ASTC（連縮小版一起），一張地圖兩個檔（有會動的模型再加一個 anim）；顯示卡直接讀壓縮的，不用解開。開關 texOn（odin-gfx-glsl.mjs）預設開。
// 開著、裝置收 ASTC、gfx-bake 清單裡那張圖有 tex 欄才用。少一個檔、解不開、地面的名單對不上、包裡沒有某一張：那一份照舊抓原本的圖（全在背景執行緒決定，主執行緒收到的一定是能畫的），不會黑、不會缺。
// 原廠對照：roBrowserLegacy 每張貼圖抓 .bmp、瀏覽器解碼、從畫布上傳 RGBA8（Utils/WebGL.js:187-229），地面拼成一張圖集（Renderer/Map/Ground.js:265-320），沒有壓縮貼圖的路。
//   這裡只換「像素從哪來」：地面圖集的格子排法、比例（258 格裡 256）和模型貼圖疊（odin-map-stacks.mjs）都不變，貼圖座標與著色器一個字都不用改。
// 檔案（gzip；gzip 自帶檢查碼，壞檔解不開）：[4 bytes 表頭長度][表頭 JSON][補到 16 的倍數][資料]。表頭 { v, block, sheets: [{ w, h, levels, names, solid }] }：一疊一筆，names＝每一層是哪張貼圖（MapLoader 要檔的那個名字）、solid＝每一層是不是完全沒洞；
//   資料照疊、照縮小版（大到小）、照層排，一個接一個。地面只有一疊一層：names＝這張圖的地面貼圖名單（照順序），solid 一個。
//   會動的模型（旗子、風車）：一張貼圖一疊（一層）。原廠另外送、由主執行緒自己抓圖（Renderer/Map/AnimatedModels.js loadTexture），所以在背景切好、跟著那座模型一起送；沒有這個檔或少了某張，那張照舊抓。
export const TEX = Object.freeze({ v: 1, formats: Object.freeze({ 6: 0x93b4, 8: 0x93b7 }) }); // COMPRESSED_RGBA_ASTC_6x6_KHR、8x8（WEBGL_compressed_texture_astc）
const HOME = 'data\\texture\\', pad = n => Math.ceil(n / 16) * 16;
export const texOf = (entry, v = 1) => { const t = entry?.tex; return t?.v === v && ['ground', 'models'].every(k => typeof t[k]?.file === 'string' && t[k].sha256) ? t : null; }; // gfx-bake 清單一張地圖的 tex 欄。v 1：進場就載包；v 2：進場照舊載原本的圖，站穩後才換（odin-map-textures-late.mjs），包已經在快取裡的才直接用
export const levelBytes = (w, h, level, block) => Math.ceil(Math.max(1, w >> level) / block) * Math.ceil(Math.max(1, h >> level) / block) * 16; // 一層的一個縮小版

// ---- 背景執行緒
export function readPack(buffer) { // 解好的檔 → { pack: { block, bytes, sheets: [{ w, h, levels, n, at, solid }] }, names: [[第一疊每層的名字], …] }；at＝這一疊的資料從第幾個 byte 起。不合就丟出去
  const size = new DataView(buffer).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
  if (head.v !== TEX.v || !TEX.formats[head.block]) throw new Error(`texture pack v${head.v} block ${head.block}`);
  let at = pad(4 + size); const sheets = head.sheets.map(({ w, h, levels, solid }) => { const one = { w, h, levels, solid, n: solid.length, at }; for (let l = 0; l < levels; l++) at += levelBytes(w, h, l, head.block) * one.n; return one; });
  if (at !== buffer.byteLength) throw new Error(`texture pack ${buffer.byteLength}/${at} bytes`);
  return { pack: { block: head.block, bytes: new Uint8Array(buffer), sheets }, names: head.sheets.map(s => s.names) };
}
// 接在 Worker 入口（gen-odin-rbl-bundle.mjs），要在 markVoid 之前（它記在原本那份地面上）。舞台開機時說一聲才開（G8L_TEX：limit＝這張顯示卡最大能放多大的貼圖；index、root＝索引和檔案的網址，由舞台帶過來：在這裡 import odin-gfx-glsl.mjs 會把整包著色器文字帶進背景執行緒那支，沒開的人也要多抓 11 KB）。
const oneOf = (pack, i) => { const s = pack.sheets[i]; let n = 0; for (let l = 0; l < s.levels; l++) n += levelBytes(s.w, s.h, l, pack.block) * s.n; return { block: pack.block, bytes: pack.bytes.slice(s.at, s.at + n), sheets: [{ ...s, at: 0 }] }; }; // 一疊自己一份，送出時整塊移轉
export function packedTextures(scope, MapLoader, fetch = (...a) => globalThis.fetch(...a)) {
  let limit = 0, maps = true, stop = null, list = null, home = null, later = null, floor = null; const { load, loadGroundTextures, sendAnimatedModels } = MapLoader.prototype;
  scope.addEventListener?.('message', event => { if (event.data?.type === 'G8L_TEX') ({ limit, maps = true } = home = event.data.data); else if (event.data?.type === 'G8L_TEX_LATE') void late(event.data.data); }); // maps：哪幾張圖用（true＝每張；odin-gfx-glsl.mjs covers）
  const index = () => (list ??= fetch(home.index).then(x => x.json()).catch(() => { list = null; return null; })), url = f => `${home.root}${f.file}?v=${f.sha256.slice(0, 12)}`, own = (m, map) => (m?.maps?.[map] ? `${home.root}m/${m.maps[map]}.json` : null); // 網址同 odin-gfx-glsl.mjs bakeEntryUrl
  const kept = (what, signal) => fetch(what, { cache: 'only-if-cached', mode: 'same-origin', signal }).then(r => (r.ok ? r : null)).catch(() => null); // 只看快取，沒有就是沒有，不上網
  // v 2：清單那一筆和每一包都已經在快取裡才用，少一個就整張圖照舊（那一筆不在＝沒來過，連等都不用等）
  const again = async (what, signal) => { const t = texOf(await (await kept(what, signal))?.json(), 2); if (!t) return null; const keys = ['ground', 'models', 'anim'].filter(k => t[k]), all = await Promise.all(keys.map(k => kept(url(t[k]), signal))); return all.every(Boolean) ? { ...t, kept: Object.fromEntries(keys.map((k, i) => [k, all[i]])) } : null; };
  // 第二段：主執行緒一次要一種（null＝停）。低優先序、一次一個檔，不和怪物、角色的圖搶
  const late = async want => {
    later?.abort(); later = null; if (!want || !limit) return; const { signal } = later = new AbortController(), { map, kind } = want, say = (data = {}, moved = []) => { if (!signal.aborted) scope.postMessage({ type: 'G8L_TEX_LATE', data: { map, kind, ...data } }, moved); };
    try {
      const low = { signal, priority: 'low' }, what = own(await index(), map), t = what && texOf(await (await fetch(what, low)).json(), 2); if (!t) { say(); return; }
      if (t.hold) { for (const k of ['ground', 'models', 'anim']) if (t[k]) await (await fetch(url(t[k]), low)).body.pipeTo(new WritableStream()); say({ hold: true }); return; } // 只放進快取
      const got = await open(t, kind, signal, low), fits = got && (kind !== 'ground' || (floor?.map === map && got.names[0].join('|') === floor.names)); if (fits) say({ pack: got.pack, names: got.names }, [got.pack.bytes.buffer]); else say();
    } catch (error) { if (!signal.aborted) { console.warn('[odin] map texture pack:', error); say(); } }
  };
  const open = async (entry, file, signal, how = { signal }) => { // 失敗＝null，照舊抓原本的圖（找不到檔的回應也解不開）
    try { const e = await entry, w = e?.[file]; if (!w) return null; const got = readPack(await new Response((e.kept?.[file] ?? await fetch(url(w), how)).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); return got.pack.sheets.every(s => s.w <= limit && s.h <= limit) ? got : null; }
    catch (error) { if (!signal.aborted) console.warn('[odin] map texture pack:', error); return null; }
  };
  MapLoader.prototype.load = function loadPacked(...args) {
    const r = load.apply(this, args), map = String(args[0]).replace(/\.(rsw|gat)$/i, ''); stop?.abort(); stop = null; later?.abort(); floor = null; this.g8lMap = map; if (!limit || !(maps === true || maps.includes(map))) return r;
    const { signal } = stop = new AbortController(), entry = index().then(m => { const what = own(m, map); return !what ? null : m.now?.includes(map) ? fetch(what, { signal }).then(x => x.json()).then(e => texOf(e)) : again(what, signal); }).catch(() => null); // now：進場就載包的那幾張（gen-gfx-bake-index.mjs）
    const models = open(entry, 'models', signal).then(got => new Map(got?.names.flatMap((all, sheet) => all.map((name, layer) => [HOME + name, { g8lTex: got.pack, sheet, layer }])))), q = this.requests, { request, take } = q;
    q.request = file => (file.startsWith(HOME) ? entry.then(e => (e ? null : request.call(q, file))) : request.call(q, file)); // 先要的貼圖（MapLoader.js:313）：這張圖有包就不先抓，輪到時包裡沒有的才抓
    this.g8lTex = { ground: open(entry, 'ground', signal), anim: open(entry, 'anim', signal), moving: null, models: () => { q.take = file => models.then(at => at.get(file) ?? take.call(q, file)); } };
    return r;
  };
  MapLoader.prototype.loadGroundTextures = function loadAtlas(world, ground, callback) {
    const tex = this.g8lTex; floor = { map: this.g8lMap, names: ground.textures.join('|') }; if (!tex) return loadGroundTextures.call(this, world, ground, callback);
    void Promise.all([tex.ground, tex.anim]).then(([got, anim]) => {
      if (anim) { const at = new Map(anim.names.map(([name], i) => [name, i])); tex.moving = name => (at.has(name) ? oneOf(anim.pack, at.get(name)) : null); }
      const own = got?.names[0].join('|') === ground.textures.join('|'); if (own) ground.g8lAtlas = got.pack;
      loadGroundTextures.call(this, world, own ? { ...ground, textures: [] } : ground, (waters, textures) => { tex.models(); callback(waters, own ? ground.textures : textures); }); // 模型開始要貼圖之前才換成包裡的：地面自己要的一定是原本的圖
    });
  };
  MapLoader.prototype.sendAnimatedModels = function sendPacked(models) {
    const moving = this.g8lTex?.moving, { ondata } = this; if (moving) this.ondata = (type, data) => ondata.call(this, type, Object.assign(data, { g8lTex: data.textures.map(moving) })); // 每張圖一個載入器，這是它送的最後一種資料（MapLoader.js:607-613）
    return sendAnimatedModels.call(this, models);
  };
}

// ---- 原廠的水面（12/26）：一種水 32 張循環小圖，原廠是 32 個 JPG 各抓、各解、各傳成沒壓縮的（Renderer/Map/Water.js:102），128×128 一組佔 2 MB、岩漿 256×256 一組 8 MB。
// 這裡一種水一個檔（同上面的格式：一疊 32 層、ASTC 6×6、沒有縮小版，因為原廠沒有），佔 0.24／0.92 MB。每張地圖都用，不管它有沒有自己的貼圖包；裝置不收、?tex=old、沒做過的水種、抓不到：照舊抓那 32 張。
export const WATERS = Object.freeze({ 0: ['821fe1885d17', 239340], 1: ['c34cd2f61518', 233646], 2: ['d78731d92052', 243105], 3: ['e9c6ca06103c', 239574], 4: ['2cfb5890b87c', 915136], 5: ['be37d3040806', 153658], 8: ['ea44c97697d5', 157581] }); // 水種（RSW 的 water.type）：[檔案 sha256 前 12 碼, 位元組]
export const waterFile = (type, root) => (WATERS[type] ? { url: `${root}water-v${type}.bin?v=${WATERS[type][0]}`, bytes: WATERS[type][1] } : null);
export function packedWater(scope, MapLoader, fetch = (...a) => globalThis.fetch(...a)) { // 接在 packedTextures 之前（要包在它裡面：它把圖集記在原本那份地面上，這裡往下傳的是抄一份的）
  let root = null; const NONE = [], { loadGroundTextures } = MapLoader.prototype; scope.addEventListener?.('message', event => { if (event.data?.type === 'G8L_TEX') ({ root } = event.data.data); });
  const get = async ({ url }) => { try { return readPack(await new Response((await fetch(url)).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()).pack; } catch (error) { console.warn('[odin] water pack:', error); return null; } };
  MapLoader.prototype.loadGroundTextures = function loadWater(world, ground, callback) {
    const file = root && ground.waterVertCount ? waterFile(world.water.type, root) : null; if (!file) return loadGroundTextures.call(this, world, ground, callback);
    const water = get(file); // 和地面貼圖同時抓
    loadGroundTextures.call(this, world, { ...ground, waterVertCount: 0 }, (_, textures) => { void water.then(pack => (pack ? callback(pack, textures) : loadGroundTextures.call(this, world, { ...ground, textures: NONE }, images => callback(images, textures)))); });
  };
}

// ---- 主執行緒（接在 Map/Ground.js、Models.js、Water.js）：整疊、整張一次上傳，不解碼、不經過畫布、不當場算縮小版
export function putSheet(gl, pack, sheet, layer = -1) { // layer < 0：整疊（TEXTURE_2D_ARRAY）；不然只拿那一層（TEXTURE_2D）。上傳到現在的貼圖格
  const s = pack.sheets[sheet], all = layer < 0, target = all ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, format = TEX.formats[pack.block], t = readySheet(gl, target, format, s, all ? s.n : 0);
  for (let l = 0, at = s.at; l < s.levels; l++) {
    const w = Math.max(1, s.w >> l), h = Math.max(1, s.h >> l), one = levelBytes(s.w, s.h, l, pack.block);
    if (all) gl.compressedTexSubImage3D(target, l, 0, 0, 0, w, h, s.n, format, pack.bytes.subarray(at, at + one * s.n)); else gl.compressedTexSubImage2D(target, l, 0, 0, w, h, format, pack.bytes.subarray(at + one * layer, at + one * (layer + 1)));
    at += one * s.n;
  }
  return t;
}
export function readySheet(gl, target, format, s, layers) { // 先佔好位置、設好取樣的空貼圖，綁在現在的貼圖格。layers：0＝一張，不然是一疊幾層
  const t = gl.createTexture(); gl.getExtension('WEBGL_compressed_texture_astc'); // 每個環境都要說一次才收
  gl.bindTexture(target, t); if (layers) gl.texStorage3D(target, s.levels, format, s.w, s.h, layers); else gl.texStorage2D(target, s.levels, format, s.w, s.h);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(target, k, v);
  return t;
}
// 模型：放得下的整疊交給貼圖疊，其他各自一張。回傳 Map：第幾批 → 自己那張（null＝在疊裡）；不在裡面的照舊載圖
// 用包的那張圖，去背一刀切：過半才畫、畫就全畫。原廠只丟掉完全透明的點（Models.fs「a == 0.0」），半透明的邊會和「還沒畫到牆」的天空混在一起、又佔住深度，變成葉子邊的白線；縮小版的半透明點更多，不切的話遠處會露出一片片天空。
//   舊貼圖不動（uG8lCut 0）。RO 的去背本來就只有有、沒有兩種，縮小版離線時已把看得見的面積調成和原尺寸一樣（遠處的樹不會變稀）。
// 真的半透明的（玻璃、水、光、薄紗；全遊戲 51 張，表頭 solid 記 2）不切，照原廠混色：疊的那張小表記 +128（odin-map-stacks.mjs SOFT）；會動的模型整座不切
const cutFs = more => `uniform float uG8lCut; vec4 g8lCut(vec4 c) { if (uG8lCut > 0.5${more}) c.a = step(0.5, c.a); return c; }`;
export const CUT_FS = cutFs(''), STACK_CUT_FS = cutFs(' && vG8lTex.x < 127.5');
const cuts = list => (list.some(Boolean) && !list.some(t => t?.g8lSoft) ? 1 : 0); // 一座會動的模型切不切
// 會動的模型：每張貼圖各自一張（原廠也是）。回傳哪幾張換好了；其他照舊載圖
export const takeMoving = (gl, data) => { const own = data.g8lTex?.map(pack => pack && Object.assign(putSheet(gl, pack, 0, 0), { g8lSoft: pack.sheets[0].solid[0] === 2 })) ?? []; data.g8lTex = null; own.g8lCut = cuts(own); return own; };
export const texNow = { on: 0 }; // 這張圖用的是不是新貼圖（觀測用：odin-rbl-stage.mjs where）
export function takeTextures(gl, infos, stacks, program) {
  const own = new Map(), pack = infos.find(i => i.texture?.g8lTex)?.texture.g8lTex; texNow.on = Number(Boolean(pack)); gl.useProgram(program); gl.uniform1f(program.uniform.uG8lCut ?? null, pack ? 1 : 0); if (!pack) return own; // 著色器整頁共用一份：每張圖都說一次
  stacks?.adopt(infos.map(i => i.texture), pack.sheets.map((_, sheet) => () => putSheet(gl, pack, sheet)));
  infos.forEach((info, b) => { const at = info.texture; if (!at?.g8lTex) return; let t = null; if (!stacks?.has(b)) { t = putSheet(gl, pack, at.sheet, at.layer); t.g8lSolid = pack.sheets[at.sheet].solid[at.layer] === 1; } own.set(b, t); info.texture = null; });
  pack.bytes = null; return own; // 名單還有人留著（odin-gfx.mjs modelsData），資料不留
}
// ---- 主執行緒：第二段換上（odin-map-textures-late.mjs；接在 Models.js、AnimatedModels.js 的 g8lSwap）。names：第幾疊第幾層是哪張（不帶 data\\texture\\）
export const layersOf = (pack, names) => new Map(names.flatMap((all, sheet) => all.map((name, layer) => [HOME + name, { g8lTex: pack, sheet, layer }])));
// 每一批都要在包裡，不然不換。create()：開一套新的貼圖疊。回傳新的那一套；objects 的貼圖換成新的，舊的全還
export function swapTextures(gl, { pack, made, names }, files, objects, old, create, program) {
  const all = layersOf(pack, names), at = files.map(f => all.get(f)); if (!at.length || at.some(a => !a)) return null;
  const was = new Set(objects.map(o => o.texture)), stacks = create(), kept = made.map(list => list[0]); stacks.adopt(at, made.map((_, k) => () => { gl.bindTexture(gl.TEXTURE_2D_ARRAY, kept[k]); return kept[k]; }));
  objects.forEach((o, b) => { o.texture = null; if (stacks.has(b)) return; const t = made[at[b].sheet][at[b].layer]; t.g8lSolid = pack.sheets[at[b].sheet].solid[at[b].layer] === 1; o.texture = t; });
  old.free(); for (const t of was) if (t) gl.deleteTexture(t); gl.useProgram(program); gl.uniform1f(program.uniform.uG8lCut ?? null, 1); texNow.on = 1; return stacks;
}
export function swapMoving(gl, made, names, models, sheets) { // 會動的模型：包裡有的換掉，那一座改成一刀切；沒人用到的還掉
  names.forEach((_, i) => { made[i][0].g8lSoft = sheets[i].solid[0] === 2; }); const at = new Map(names.map(([name], i) => [name, made[i][0]])), used = new Set(), gone = new Set();
  for (const m of models) { let hit = false; m.g8lNames.forEach((name, t) => { const next = at.get(name); if (!next || !m.textureObjects[t]) return; gone.add(m.textureObjects[t]); m.textureObjects[t] = next; used.add(next); hit = true; }); if (hit) m.g8lCut = cuts(Object.values(m.textureObjects)); }
  for (const t of [...gone, ...[...at.values()].filter(x => !used.has(x))]) gl.deleteTexture(t);
}
