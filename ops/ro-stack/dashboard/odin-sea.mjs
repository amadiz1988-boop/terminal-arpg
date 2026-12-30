// G8L-211 海面（使用者 12/25 看過樣片：「早點上」）：有海的圖換成自己算的海。大小浪、天空倒影、波光、靠岸變淺看得到底、碼頭與船邊的白沫、沙灘的拍岸浪、雨打海面；風越大浪越高，船跟著浪起伏。
// 原廠對照：roBrowserLegacy 的水是一張 32 格循環的貼圖鋪滿、半透明疊在水底上（Renderer/Map/Water.js），天氣不影響它，船是地圖裡不會動的模型。
// 預設開（odin-water-pack.mjs SEAS 那幾張圖）。?sea=new 再加第二批（暴風撞牆的水花、浪尖白霧、打玩家與玻璃的那一道浪：odin-sea-crash.mjs、odin-sea-wash.mjs；預設關）、?sea=mild 回到預設、?sea=old 退回原廠水，記在這支裝置上。
// 長浪與船的算式：odin-sea-swell.mjs；著色器：odin-sea-glsl.mjs；素材包（離線做好）：odin-water-pack.mjs；掛進畫面增強的接點：odin-water.mjs。
// 畫質平衡器（odin-balance.mjs KNOBS.sea）：第 2 級收掉第二批、最高只到「有浪」，第 3 級換省電那一支；不會換回原廠水。省電檔＝省電那一支：最高到「有浪」，少一層泡沫、水底亮紋與牆的倒影。看不到海的鏡頭：不推浪、不送參數、不畫。
// 原廠水只剩兩種時候：畫面增強關著、素材抓不到。換過去、換回來用 FADE 秒交疊著淡（那段時間兩種都畫）；進圖時還在黑幕後面就直接到位。
// 地面的著色器不改：海面整片接手後，深的海底不照原樣畫（odin-map-chunks.mjs sortSea），看得到一點的換便宜的一支，岸邊那幾片上面再疊一層水底的顏色與濕沙（floor）。看不到海的畫面，地面一點都沒有變貴。
import { trackGlState } from './odin-gfx.mjs';
import { hash32 } from './odin-gfx-sky.mjs';
import { topDown } from './odin-gfx-world.mjs';
import { SEA_SEE, seesBall } from './odin-map-chunks.mjs';
import { FRESH, FRESH_UNIT, createFresh, freshAt, freshMaps } from './odin-fresh.mjs';
import { CARD_POINTS, cardCode, crashCode, crashCount, createFury, heroAt, layCode } from './odin-sea-crash.mjs';
import { SHORES, SURGE } from './odin-sea-event.mjs';
import { AT, BOATS_MAX, COUNT, FIRES, HEAD, LAP_WAVES, RINGS, SEGS, SURF_GLSL, SURF_WAVES, TRAIL, TROD, bedCode, injectBoats, mirrorCode, seaCode, crownCode, crownMesh, shoreCode, splashCode, stormTop } from './odin-sea-glsl.mjs';
import { DRIP_POINTS, FLOOD_POINTS, KIND, createFlood, dripCode, floodCode } from './odin-sea-surge.mjs';
import { WRAP, bigWave, createBoat, createWaves, ease, heightAt, lapTable, rise, seaState, smooth, stormSize } from './odin-sea-swell.mjs';
import { WADE, createWade } from './odin-wade.mjs';
import { SKY_SHADERS, airOn, photoOf, skyline, skyLook, skyMirror } from './odin-sky.mjs';
import { CAUSTIC, SEAS, fetchWater, putWater, seaFiles, takesAstc } from './odin-water-pack.mjs'; export { SEAS, eventChoice, seaChoice, waterChoice } from './odin-water-pack.mjs';
const FURY = Object.freeze({ file: 'sea-spray', sha: Object.freeze(['becdb0138dff62d2102c0e30f880a29896302f60738a2126bc53a2a574718412', '0eda97402b5f46d413593220261a589e37380773baa45290dbd21fd214ca4725']) }); // 第二批：水膜（玻璃上的水、浪頂的霧）、顆粒、撞牆水花的翻頁圖
export const seaMaps = (salt = true, fresh = false) => ({ ...(salt ? Object.fromEntries(Object.entries(SEAS).map(([k, { level, depthK, surf, boat }]) => [k, { level, depthK, surf, boat }])) : {}), ...(fresh ? freshMaps() : {}) }); // 給背景執行緒（odin-rbl-worker-loads.mjs）：切地圖時把岸邊、海底挑開
// 貼圖放在第幾格（進圖後一直綁著；別的模組沒用這幾格的這一種貼圖）。一個檔一組（seaFiles 的順序），圖名是包裡的名字
const SHEETS = [{ waves: 7, height: 8, chop: 9, foam: 21, gust: 22, splash: 26, marble: 5, drop: 25, slap: 0 }, { shore: 20, mirror: 23, tone: 24, open: 27 }, { caustic: CAUSTIC.unit }], GALES = { sheet: 6, grain: 0, plume: 31 };
export const UNIT = { uWave: 7, uHigh: 8, uChop: 9, uSkyR: 19, uShore: 20, uFoam: 21, uGust: 22, uMir: 23, uTone: 24, uDrop: 25, uSplash: 26, uOpen: 27, uMarble: 5, uSheet: 6, uPlume: 31, uCau: CAUSTIC.unit, uGrain: 0, uBed: 0, uLow: 0, uLut: 0 }; // uGrain、uBed、uLow：每次畫之前才綁（第 0 格人人都用；長住的格子已經滿了，第 28 格是房子貼圖的對照表 odin-map-stacks.mjs）
// 太陽／月亮在照片裡的位置（u、仰角）、光色（線性，和天空平均亮度同一把尺）、光源本身多散（黃昏那張太陽已落下，亮的是一整帶）、整片天的平均（倒影小圖最小那一級，離線算好）
// DIM：夜深時平均天色剩幾成（照片自己也壓暗，odin-sky.mjs PHOTO.night）；STARS：星雲夜的平均天色
const SUNS = { clear: [0.598, 47.1, [2.6, 2.4, 2.05], 0, [0.513, 0.579, 0.709]], cloudy: [0.600, 43.1, [0.9, 0.85, 0.75], 0.01, [0.594, 0.649, 0.647]], overcast: [0.467, 35, [0.04, 0.04, 0.04], 0.03, [0.573, 0.562, 0.543]], dusk: [0.647, 3.6, [0.62, 0.36, 0.14], 0.010, [0.581, 0.541, 0.577]], night: [0.600, 14, [0.050, 0.060, 0.085], 0.002, [0.410, 0.566, 0.667]] }, DIM = [0.20, 0.295, 0.443], STARS = [0.11, 0.125, 0.23];
const NONE = new Float32Array(4), FAR = new Float32Array([1]), RAD = Math.PI / 180, TAU = 2 * Math.PI, CALM = 0.06, WET = 0.02, SAVE = 0.4, OUTER = 8, FADE = 2.5, BLOW = 5.5, LATE = [4, 3], UNDER = [2], STIR = 0.42, MIRROR = 128, BED = 128, SNAP = 256, HULL = BOATS_MAX * 8; // CALM 海況到這裡為止走短的那支；WET 雨量從這裡開始畫水花；SAVE 省電檔最高的海況；OUTER 最外面幾圈（到海平線）；BLOW 風把撞牆的水往岸上吹多快；LATE、UNDER 第二批的哪幾種畫在人物之後、之前；STIR 要起到這麼大的浪才準備第二批；BED 水底的照片幾格見方（一格一點）
// 大浪撞完牆前留一片白：hold 秒全滿、之後每 fade 秒剩三成七；一開始鋪到離岸 near 格，每秒往外 grow 格、最遠 far 格（離岸表到 16 格）。實片：聖塞巴斯提安的海堤（youtube 5fy1WTU52a8，0:20 撞、0:28 還是一整條實心白，寬約 15 公尺）、夏威夷 Kona（RaEeQ7pNBUs，1:09 撞、1:18 近岸仍幾乎全白）；552 個碎浪 0.2～10.4 秒散掉、越大片留越久（Callaghan 等 2012，doi 10.1029/2012JC008147）
const AFTER = Object.freeze({ hold: 1.5, fade: 4.5, near: 6, grow: 1.8, far: 15 });
const HAZE = [30, 380]; // 平常的霾從幾格開始、到幾格全是天邊的顏色
const TILE = [47, 11.3, 2.45], CHOP = 2.6, TURN = [18, 47, -13].map(a => [Math.cos(a * RAD), Math.sin(a * RAD)]), DRIFT = [[0.13, 0.05], [0.09, -0.07], [-0.05, 0.06]]; // 三層小浪：一張圖鋪幾格、轉幾度、每秒漂幾格；下雨時最細那層換成雨打出來的（CHOP）
const KD = [0.62, 0.26, 0.22], CLEAR = [0.013, 0.086, 0.122], ROUGH = [0.034, 0.098, 0.102]; // 每格吃掉多少紅綠藍；平常與暴風的水色（暴風照 NOAA 照片 wea00816：深灰綠、濁）
const LAY = [[1.15, 1.0, 0, 16, 0.32, 0.66], [0.80, 0.8, 0, 16, 0.22, 0.44], [0.62, 0.62, 0, 19, 0.14, 0.27], [0.95, 0.55, 13, 46, 0.26, 0.50], [1.60, 0.50, 38, 110, 0.36, 0.66]]; // 水花五層：格寬、幾秒一輪、從多遠、到多遠、最小、最大（格）
const BARE = Object.freeze({ sway: Object.freeze([]) }); // 沒有光影檔的海邊圖自己帶的場景清單：沒有會擺的植物，只為了讓船建得了頂點小表
const WALKER = new Set([0, 1, 5, 6, 7, 8, 9, 10, 12, 13, 14]), frac = v => v - Math.floor(v); // 會站在甲板上的（Entity.js:110-124）；傳送點、地上的東西不算
// 看得到這片海嗎：每一塊水面一顆球（odin-map-chunks.mjs 切好的外框），貼著圖邊的再往外接幾顆大的（圖外當外海，一直到海平線）
export function seaBalls(box, [w, h], level) {
  const out = [], put = (x, z, r) => out.push([x, -level, z, r]), near = {};
  for (let i = 0; i < box.length; i += 6) {
    const x = (box[i] + box[i + 3]) / 2, z = (box[i + 2] + box[i + 5]) / 2; put(x, z, Math.hypot(box[i + 3] - box[i], box[i + 5] - box[i + 2]) / 2 + 8); // 8：浪高、拍上沙灘的那一段
    const sx = box[i] <= 1 ? -1 : box[i + 3] >= w - 1 ? 1 : 0, sz = box[i + 2] <= 1 ? -1 : box[i + 5] >= h - 1 ? 1 : 0;
    for (const [dx, dz] of [[sx, 0], [0, sz], [sx, sz]]) if (dx || dz) for (const d of [24, 53, 116, 255, 562, 1236]) {
      const r = d * 0.55 + 12, k = `${dx},${dz},${d}`, last = near[k]; if (last && Math.hypot(last[0] - x, last[1] - z) < r * 0.7) continue; near[k] = [x, z]; put(x + dx * d, z + dz * d, r);
    }
  }
  return out;
}
// 清楚的淺水斜著看過去，背後是沒送的海底，會透出天空：在很深的地方鋪一片黑底（比最深的浪谷還低）。整張圖都鋪（視線也會從碼頭的牆腳底下穿過去；陸地自己會蓋住），水面靠著圖邊的那幾塊再一直鋪到海平線。y 往下為正（同地面的頂點）
export function seaPit(box, [w, h], level) {
  const out = [], y = 12 - level, far = 1300, put = (x0, z0, x1, z1) => out.push(x0, y, z0, x1, y, z0, x0, y, z1, x0, y, z1, x1, y, z0, x1, y, z1); if (box.length) put(0, 0, w, h);
  for (let i = 0; i < box.length; i += 6) {
    const west = box[i] < 10, east = box[i + 3] > w - 10, south = box[i + 2] < 10, north = box[i + 5] > h - 10, x0 = Math.max(0, box[i] - 1), x1 = Math.min(w, box[i + 3] + 1), z0 = south ? -far : box[i + 2] - 1, z1 = north ? h + far : box[i + 5] + 1;
    if (west) put(-far, z0, 0, z1); if (east) put(w, z0, w + far, z1); if (south) put(x0, -far, x1, 0); if (north) put(x0, h, x1, h + far);
  }
  return new Float32Array(out);
}
export function installSea({ gl, Water, EntityManager, EffectManager, PostProcess, Altitude, Ground, amount = () => 1, mode = () => 'std', dark = () => true, rough = false, salt = true, fresh = false, Models = null, SpriteBatch = null, torches, loading, me, quiet, splash: soak = () => {}, wet: damp = () => {}, spare = () => {}, fetch = globalThis.fetch }) { // dark()：畫面現在是黑幕嗎；spare(地圖, 拿到了)：跟背景執行緒要原廠水那 32 張小圖；rough：要不要第二批（me、quiet、splash 見 odin-sea-crash.mjs createFury；wet(人, 多濕)：漫上岸的水碰到誰）；salt、fresh：海、淡水（odin-fresh.mjs）各自開不開；Models：淡水倒影要映的房子與樹；SpriteBatch：人物那一批，站在水裡的人切水線用（odin-wade.mjs）；loading()：貼圖、光影還在載嗎
  const glState = trackGlState(gl), U = new Float32Array(COUNT * 4), G = new Float32Array(16), fires = new Float32Array(FIRES * 8 + 4), L = new Float32Array(48), spots = [0, 0], feet = [], dry = [], inner = EntityManager.render, land = Ground.render; // inner：人物影子裝上去之前的那一支；land：畫面增強裝上去之前的原廠地面
  let M = null, early = null, shown = true, live = false, seen = false, due = false, late = false, wet = false, hem = false, mad = false, kicked = false, force = null; // M：這張海圖的東西；live：這一格整片由我們畫（原廠水不畫）；seen：看得到海；due、late、wet、hem、mad：海面、疊在原廠水上的海面、雨打的水花、碼頭邊的小水花、第二批等著畫；force：固定海況
  const put = (at, a, b, c, d) => { U[at] = a; U[at + 1] = b; U[at + 2] = c; U[at + 3] = d; };
  const slice = (at, sec, scale, n, period, tile) => { const t = frac(sec / Math.sqrt(scale) / period) * n, i = Math.floor(t); put(at, i % n, (i + 1) % n, t - i, tile); }; // 循環圖：第幾張、下一張、混多少
  const where = new WeakMap(), loc = (p, name) => { let m = where.get(p); if (!m) where.set(p, m = {}); return name in m ? m[name] : (m[name] = gl.getUniformLocation(p, name)); };
  // ---- 載入：素材與程式一起要，每格最多傳一張圖、接一支程式（畫面還沒揭露：busy）
  const grab = name => { const astc = takesAstc(gl); const get = e => fetchWater(e, astc, { fetch }); return Promise.all(seaFiles(name).map(get)).catch(error => ({ error })); };
  // 同一份原始碼一頁只編一次（同 odin-rbl-effect-free.mjs keepPrograms）：換圖、關掉畫面增強都不刪，河到河、湖到湖接著用，黑幕不必再等它編。222 張河湖池加起來 22 種，不會愈留愈多
  const kept = new Map(), link = ([vs, fs]) => {
    const key = `${vs}\n${fs}`; let e = kept.get(key); if (e) return e; const p = gl.createProgram(); for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); }
    gl.linkProgram(p); kept.set(key, e = { p, u: null, key }); return e;
  };
  function compile(m, tier) { // 平靜、有浪、有浪又下雨；省電檔另外三支，快要用到才編
    for (const [rain, gale] of [[0, 0], [0, 1], [1, 1]]) if (!m.seas[`${tier}${rain}${gale}`]) m.pending.push(m.seas[`${tier}${rain}${gale}`] = link(seaCode({ tier, surf: m.at.surf, rain, gale })));
  }
  function load(m) {
    if (m.at.look) { const ahead = early?.name === m.name ? early.got : null; early = null; return pool.load(m, ahead, got => M === m && m.asked === got, error => fail(m, error)); } // 河湖池
    const got = m.asked = early?.name === m.name ? early.got : grab(m.name); early = null;
    m.pending.push(m.mirror = link(mirrorCode(SKY_SHADERS)), m.deep = link(bedCode(m.at.surf)), m.shore = link(shoreCode(m.at.surf)), m.drops = link(splashCode())); if (m.at.surf) { m.kicks = createFlood(); m.pending.push(m.kick = link(dripCode([...HEAD, ...SURF_GLSL], true))); } else m.pending.push(m.slap = link(crownCode())); compile(m, m.tier = mode() === 'save' ? 0 : 1);
    void got.then(packs => (packs.error ? grab(m.name) : packs)).then(packs => { // 沒抓到再試一次（多半是先抓的那次剛好斷線）
      if (M !== m || m.asked !== got) return; if (packs.error) return fail(m, packs.error);
      m.data = packs[1].data; m.waves = createWaves(m.data.came); m.height = (x, z) => heightAt(m.waves, x, z); m.boats = (m.at.boat ? m.data.ships ?? [] : []).slice(0, BOATS_MAX).map(b => ({ ...createBoat(b), share: 1 })); m.queue = SHEETS.flatMap((list, i) => (packs[i] ? Object.entries(list).map(([sheet, unit]) => [packs[i], sheet, unit]) : []));
      m.hulls = m.boats.map(b => [b.at[0], -m.at.level - 12, b.at[1], Math.hypot(b.half[0], 24) + 6]); m.boats.forEach((b, i) => b.pack(m.hull, i * 8));
    });
  }
  function attach(e) { // 編好了：查位置、把貼圖格指好（一次就好）
    if (e.u) return true; const par = gl.getExtension('KHR_parallel_shader_compile'); if (par && !gl.getProgramParameter(e.p, par.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(e.p, gl.LINK_STATUS)) { const why = gl.getProgramInfoLog(e.p); kept.delete(e.key); gl.deleteProgram(e.p); throw new Error(`著色器編不過：${why}`); }
    const u = {}; for (let i = 0, n = gl.getProgramParameter(e.p, gl.ACTIVE_UNIFORMS); i < n; i++) { const { name } = gl.getActiveUniform(e.p, i); u[name.replace('[0]', '')] = gl.getUniformLocation(e.p, name); }
    const was = glState.program; gl.useProgram(e.p); for (const [name, unit] of Object.entries({ ...UNIT, ...FRESH_UNIT })) if (u[name]) gl.uniform1i(u[name], unit); gl.useProgram(was); e.u = u; return true;
  }
  function shapes(m) { // 跟著鏡頭的扇形網格（每個點只存第幾圈、左右；圈距在頂點著色器裡算）、倒影小圖
    const grid = new Float32Array((RINGS + 1) * (SEGS + 1) * 2), index = new Uint16Array(RINGS * SEGS * 6); let k = 0, q = 0; for (let i = 0; i <= RINGS; i++) for (let j = 0; j <= SEGS; j++) { grid[k++] = i; grid[k++] = j / SEGS - 0.5; }
    for (let i = 0; i < RINGS; i++) for (let j = 0; j < SEGS; j++) { const a = i * (SEGS + 1) + j, b = a + SEGS + 1; for (const v of [a, b, a + 1, a + 1, b, b + 1]) index[q++] = v; } // 由近到遠：前面的浪擋住的不必算
    const mesh = (data, at, ids, size = 2, each = 0) => { const vao = gl.createVertexArray(), was = glState.buffer; gl.bindVertexArray(vao); for (const [target, list] of [[gl.ARRAY_BUFFER, data], [gl.ELEMENT_ARRAY_BUFFER, ids]]) if (list) { const b = gl.createBuffer(); m.buffers.push(b); gl.bindBuffer(target, b); gl.bufferData(target, list, gl.STATIC_DRAW); } gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0); if (each) gl.vertexAttribDivisor(at, each); gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, was); m.vaos.push(vao); return vao; };
    m.grid = mesh(grid, 0, index); m.face = mesh(new Float32Array([-1, -1, 3, -1, -1, 3]), gl.getAttribLocation(m.mirror.p, 'aPos'), null); m.vaos.push(m.empty = gl.createVertexArray());
    m.edge = m.at.surf ? null : list => { m.piers = list.length / 4; if (!m.piers) return; const [at, ids] = crownMesh(), vao = m.pier = mesh(at, 1, ids, 3), was = glState.buffer, b = gl.createBuffer(); m.crown = ids.length; m.buffers.push(b); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, list, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(0, 1); gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, was); }; // 站在水裡的牆（sortSea 找的）：地面好了才有（step）
    [, m.fbo] = canvas(m, UNIT.uSkyR, MIRROR, true); m.lut = gl.createTexture(); m.textures.push(m.lut); gl.bindTexture(gl.TEXTURE_2D, m.lut); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, lapTable(WRAP / (m.at.surf ? SURF_WAVES : LAP_WAVES))); for (const [key, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, v); [m.bed, m.bedFb] = canvas(m, 0, SNAP, false);
  }
  function canvas(m, unit, size, mips) { // 自己畫的小圖。size：一個數＝方的，[寬, 高]
    const [w, h = w] = [size].flat();
    const t = gl.createTexture(), fb = gl.createFramebuffer(), was = glState.fb; m.textures.push(t); m.fbos.push(fb); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, mips ? Math.log2(w) + 1 : 1, gl.RGBA8, w, h);
    for (const [key, v] of [[gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, v); gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, was); return [t, fb];
  }
  // 第二批（暴風）：這張圖第一次要起大浪才下載、才編，平常天氣一樣都不多。浪要一分多鐘才長上去，真的要畫的時候早就好了；進圖時外面已經是大浪＝黑幕多等它一下（busy）。抓不到＝只有第一批
  function rouse(m) {
    const asked = m.asked; m.gale = 1; m.galeAt = m.now; m.crash = link(crashCode(stormTop())); m.cards = link(cardCode(AT, COUNT)); if (Object.hasOwn(SHORES, m.name)) { m.flood = link(floodCode(HEAD)); m.drips = link(dripCode(HEAD)); } // 後兩支：浪漫得上岸的圖才有
    void fetchWater(FURY, takesAstc(gl), { fetch }).catch(() => null).then(pack => { if (M === m && m.asked === asked) { m.blow = pack; if (!pack) m.gale = -1; } });
  }
  function more(m) { // 做一件；還有能馬上做的回 true
    try {
      if (m.blow && m.data) { for (const [sheet, unit] of Object.entries(GALES)) m.queue.push([m.blow, sheet, unit]); m.blow = null; m.fury = createFury(m.data, { me, quiet, ground: (x, z) => Altitude.getCellHeight(x, z) - m.at.level, splash: (from, few, soon) => soak({ from, few, soon, sheet: m.sheet }), wet: damp }); m.pending.push(m.crash, m.cards, ...(m.flood ? [m.flood, m.drips] : [])); if (m.data.walls?.length) { const code = seaCode({ surf: m.at.surf, rain: 1, gale: 1, hero: 1 }); m.pending.push(m.seas.hero = link(code), m.seas.lay = link(layCode(code, AT, COUNT))); } return true; }
      const next = m.queue?.shift(); if (next) { const t = putWater(gl, ...next); m.textures.push(t); if (next[1] === 'marble' || next[1] === 'slap') m[next[1] === 'slap' ? 'foamy' : 'marble'] = t; if (next[1] in GALES) (m.sheet ??= {})[next[1]] = t; return true; }
      if (m.pending.length) { if (!attach(m.pending[0])) return false; const e = m.pending.shift(); if (e !== m.mirror) m.cold.push(e); else e.u.uRideW = null; return true; } // 倒影小圖不收雲飄的參數：那一段讀的方向是天空自己的頂點程式算的，這裡沒有，收了整張變黑（海和泡沫跟著黑）
      if (!m.ready && m.queue && (!m.at.look || m.still)) { (m.at.look ? pool.build : shapes)(m); m.ready = true; } if (m.gale === 1 && m.fury && !m.cold.length) m.gale = 2;
    } catch (error) { fail(m, error); } return false;
  }
  const pump = (from = performance.now()) => { while (M?.asked && !M.failed && more(M) && performance.now() - from < 4); }; // 一格最多佔 4 毫秒
  function drop(m) { // 離圖、關眼：建過的全部放掉（編好的程式留著，見 kept）
    pool.free(m);
    raise(m); for (const t of m.textures) gl.deleteTexture(t); for (const b of m.buffers) gl.deleteBuffer(b); for (const v of m.vaos) gl.deleteVertexArray(v); for (const f of m.fbos) gl.deleteFramebuffer(f);
    m.textures = []; m.buffers = []; m.vaos = []; m.fbos = []; m.seas = {}; m.pending = []; m.cold = []; m.queue = m.mirror = m.deep = m.shore = m.drops = m.slap = m.crash = m.cards = m.flood = m.drips = m.kick = m.kicks = m.fury = m.sheet = m.blow = m.sky = m.floor = m.pit = null; m.gale = m.fierce = 0; m.skyAt = -Infinity; m.shot = { x: NaN, z: NaN, t: 0, n: 0 }; m.asked = m.mix = null; m.ready = false; live = seen = due = late = wet = hem = mad = false; sink(m, false);
  }
  const sink = (m, on) => { if (m.sunk !== on) { Ground.g8lMesh?.chunks.dry(on); m.sunk = on; } }; // 海面整片接手：深的海底不照原樣畫
  function fail(m, error) { if (M !== m || m.failed) return; m.failed = String(error?.message ?? error); if (!(m.mix > 0)) drop(m); console.warn(`海面用原廠水：${m.name} ${m.failed}`); } // 已經在畫的（換檔時新的那支編不過）：step 慢慢換成原廠水，換完才放掉
  // 原廠那 32 張水面小圖平常不載（背景執行緒 odin-map-textures.mjs packedWater）：要退回原廠水、或海面三秒還沒好，才去要。回傳還缺不缺：缺的時候海面照畫、原廠水不畫，不會有一格是黑的或沒有水
  function lacking(m, need) {
    if (m.spare === true) return false; if (m.got) { gl.activeTexture(gl.TEXTURE0); Water.g8lFill(gl, m.got); m.got = null; } if (Water.g8lFull()) { m.spare = true; return false; }
    if (need && m.spare === null) { m.spare = performance.now(); spare(m.name, images => { if (M === m) m.got = images; }); } return true;
  }
  const covers = name => (salt && Object.hasOwn(SEAS, name)) || (fresh && Object.hasOwn(FRESH, name));
  function enter(name) {
    const at = SEAS[name] ?? freshAt(name); M = { name, at, still: null, tone: null, air: null, asked: null, ready: false, failed: null, tier: 1, data: null, queue: null, pending: [], cold: [], seas: {}, mirror: null, deep: null, shore: null, drops: null, slap: null, edge: null, pier: null, piers: 0, foamy: null, crash: null, cards: null, flood: null, drips: null, fury: null, sheet: null, blow: null, gale: 0, galeAt: 0, warmAt: -Infinity, fierce: 0, rich: 1, glow: 0, trod: { x: NaN, z: NaN, on: false, path: [], near: [0, 0, 0] }, kick: null, kicks: null, surge: null, aft: null, eye: [0, 0, 0], sent: false, low: null, textures: [], buffers: [], vaos: [], fbos: [], fbo: null, bed: null, bedFb: null, floor: null, pit: null, deeps: 0, spot: [0, 0], shot: { x: NaN, z: NaN, t: 0, n: 0 }, now: 0, view: null, proj: null, grid: null, face: null, empty: null,
      box: null, balls: null, hulls: [], hit: 0, boats: [], hull: Float32Array.from({ length: HULL }, (_, i) => Number(i % 8 === 4)), sailed: true, waves: null, height: null, sunk: false, out: 0, mix: null, tick: 0, fresh: true, last: 0, lookAt: -Infinity,
      spare: true, got: null, since: null, S: 0, wind: 0.25, rain: 0, mist: 0, storm: { segment: NaN, kind: '', before: 0, after: 0 }, yaw: 0, half: 0.5, steep: 0, points: 0, sky: null, skyAt: -Infinity, mixUntil: -Infinity, kind: undefined, k: 0, sun: [0, 1, 0], color: [0, 0, 0], goal: [0, 0, 0], spread: 0 };
    if (mode() !== 'off') load(M); // 畫面增強關著：不下載、不編；進圖後才打開的話 step 會補。gale：第二批 0 還不用、1 準備中、2 好了、-1 抓不到
  }
  function aside(fb, size, soft, draw) { // 暫時改畫到小圖，畫完全部還原。soft：疊上去幾成（0＝直接換掉）
    const { fb: main, program } = glState, [x, y, w, h] = glState.viewport, blend = glState.on[gl.BLEND], depth = glState.on[gl.DEPTH_TEST], cull = glState.on[gl.CULL_FACE];
    const [sw, sh = sw] = [size].flat(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, sw, sh); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); if (soft) { gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, soft); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); } else gl.disable(gl.BLEND);
    draw(); gl.bindFramebuffer(gl.FRAMEBUFFER, main); gl.viewport(x, y, w, h); gl.depthMask(true); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); if (blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND); if (depth) gl.enable(gl.DEPTH_TEST); if (cull) gl.enable(gl.CULL_FACE); gl.useProgram(program);
  }
  const pool = createFresh({ gl, glState, land: land && ((...a) => land.call(Ground, gl, ...a)), atlas: () => Ground.g8lAtlas?.tex ?? null, Models, torches, fetch, link, canvas, aside, loading }); // 河、湖、池塘、護城河
  // ---- 天空倒影小圖（清畫面之前更新，不打斷場景那一張）：平常一秒一次；換照片時 3 秒內每 0.12 秒疊一次，不會突然變色
  function reflect(m, t) {
    if (t - m.skyAt < (t < m.mixUntil ? 120 : 1000)) return;
    const was = glState.program; gl.useProgram(m.mirror.p); const indoor = m.at.look?.room, s = indoor ? pool.room(m) : skyMirror(gl, m.mirror.u), look = skyLook(), kind = photoOf(look), row = SUNS[kind], flat = !m.at.look && Boolean(s) && !airOn && s.kind !== kind;
    // 一般俯視不畫天空：照片不會下載，留著的是上次沉浸時的天氣（雨天沉浸完放晴，海還是陰的）→ 光源與天色照「現在該是哪一張」的表（只有海；河湖池照舊）
    if (flat) { s.kind = kind; s.k = 1; s.off = row ? row[0] - Math.atan2(look.sun[0], look.sun[2]) / TAU : 0; } if (s && !m.at.look) { const c = row ? row[4].map((v, i) => v * (1 + (DIM[i] - 1) * look.night)) : STARS; gl.uniform4f(m.mirror.u.uAmb, c[0], c[1], c[2], flat ? 0.85 : 0); s.flat = flat; m.mirror.amb = true; } else if (m.at.look && m.mirror.amb) { gl.uniform4f(m.mirror.u.uAmb, 0, 0, 0, 0); m.mirror.amb = false; } /* 河湖池不用：同一支，上一張圖是海 */ gl.useProgram(was); if (!s) return;
    if (m.sky && (s.kind !== m.sky.kind || s.flat !== m.sky.flat || (s.kind !== null && s.k < 0.999))) m.mixUntil = t + 3000; const soft = m.sky !== null && t - m.skyAt < 5000 && (indoor || t < m.mixUntil) ? 0.35 : 0; m.sky = s; m.skyAt = t; if (s.kind === null) s.k = 1;
    aside(m.fbo, MIRROR, soft, () => { gl.useProgram(m.mirror.p); gl.bindVertexArray(m.face); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0 + UNIT.uSkyR); gl.generateMipmap(gl.TEXTURE_2D); gl.activeTexture(gl.TEXTURE0); });
    if (s.kind === m.kind) aim(m);
  }
  function aim(m) { // 光源的方向與顏色：照片裡的位置；沒有照片（俯視久了、漸層天空）就用天空自己的太陽，夜裡它就是月亮；室內沒有
    if (m.at.look?.room) return; const row = SUNS[m.kind], d = m.sun;
    if (row) { const az = (row[0] - m.sky.off) * TAU, e = row[1] * RAD; d[0] = Math.sin(az) * Math.cos(e); d[1] = Math.sin(e); d[2] = Math.cos(az) * Math.cos(e); m.goal = row[2]; m.spread = row[3]; return; }
    const { sun, cover, night, sunVisible } = skyLook(), n = Math.hypot(...sun) || 1, day = sunVisible * (1 - 0.85 * cover) * (1 - night), moon = night * (1 - cover); d[0] = sun[0] / n; d[1] = -sun[1] / n; d[2] = sun[2] / n; m.goal = [2.6 * day + 0.05 * moon, 2.4 * day + 0.06 * moon, 2.05 * day + 0.085 * moon]; m.spread = 0.004;
  }
  // ---- 每格推一次：海況、雨、光、誰在船上、船搖到哪
  function swell(m, env, cap) { // 照現在的天氣，海要長到多大
    const w = env.weather, s = m.storm; if (s.segment !== w.segment || s.kind !== w.kind) { const size = (kind, segment) => stormSize(kind, kind === 'storm' ? hash32('typhoon', env.climate, segment) / 2 ** 32 : 0); m.storm = { segment: w.segment, kind: w.kind, before: size(w.prevKind, w.segment - 1), after: size(w.kind, w.segment) }; }
    const { before, after } = m.storm; return Math.min(cap, force ?? Math.max(w.sea?.swell ?? 0, seaState(w.wind, before + (after - before) * (w.blend ?? 1)))); // 同一段天氣，同圖的人看到一樣大的浪
  }
  function weather(m, env, cap, dt) { // mist：真的起霧、沙塵才算（下雨自己的水霧在 uAir.a）
    const w = env.weather, goal = swell(m, env, cap); m.mist = smooth(0.25, 1, w.fog); if (m.fresh) { m.S = goal; m.wind = w.wind; m.rain = w.rain; return; }
    { const o = m.waves?.long ? 1 : 0; m.out = m.fresh || Math.abs(o - m.out) < 0.001 ? o : ease(m.out, o, dt, 1.5); } // 在不在外海：遠方的霾慢慢換過去，不閃一下
    m.S = ease(m.S, goal, dt, m.S > cap ? 2 : 75); m.wind = ease(m.wind, w.wind, dt); m.rain = ease(m.rain, w.rain, dt, 2); // 畫質收下來時約 6 秒平下來；平常跟著風慢慢長、慢慢平
  }
  function light(m, dt) { // 換光源（換照片）：先把波光收掉，換方向，再放出來
    if (!m.sky) return; const first = m.kind === undefined; if (first || (m.kind !== m.sky.kind && m.k < 0.06)) { m.kind = m.sky.kind; aim(m); if (first) { m.k = m.sky.k; for (let i = 0; i < 3; i++) m.color[i] = m.goal[i]; } }
    m.k = ease(m.k, m.kind === m.sky.kind ? m.sky.k : 0, dt, 0.3); for (let i = 0; i < 3; i++) m.color[i] = ease(m.color[i], m.goal[i], dt, 2);
  }
  // 主角在淺水裡走過的路（odin-sea-glsl.mjs TRAIL）：每 gap 格記一點，最新那一點在腳前面一點點、跟著腳走；站住就不再更新，舊的自己散掉。只有踩得到水的沙灘、河湖池要算（碼頭上的人碰不到水；室內的水不畫這條）；上岸、一次跳太遠（瞬移）＝斷開。
  // 一起送圍住它們的圓：圓外的像素整段跳過，沒在水裡走就一個都不算
  function tread(m, secs) {
    const at = me?.(), s = m.trod, P = s.path; let n = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    if (at) {
      const go = Math.hypot(at[0] - s.x, at[1] - s.z), was = [s.x, s.z]; s.x = at[0]; s.z = at[1]; if (!(go < 3) || m.at.level - Altitude.getCellHeight(at[0] - 0.5, at[1] - 0.5) < 0.03) s.on = false;
      else if (go > 1e-3) { if (!s.on) { s.on = true; P.unshift([...was, secs, 1], [...was, secs, 0]); } if (Math.hypot(at[0] - P[1][0], at[1] - P[1][1]) >= TRAIL.gap) P.splice(1, 0, [...at, secs, 1]); P[0] = [at[0] + (at[0] - was[0]) / go * 0.22, at[1] + (at[1] - was[1]) / go * 0.22, secs, 1]; }
    }
    while (P.length && (P.length > TROD || secs - P[Math.max(0, P.length - 2)][2] > TRAIL.life)) P.pop(); if (P.length < 2) { P.length = 0; s.on = false; }
    for (const [x, z, t0, on] of P) { put(AT.uTrod + 4 * n++, x, z, secs - t0, n < P.length ? on : 0); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    if (n < TROD) put(AT.uTrod + 4 * n, 0, 0, 0, -1); s.near = n ? [(x0 + x1) / 2, (z0 + z1) / 2, (Math.hypot(x1 - x0, z1 - z0) / 2 + TRAIL.reach) ** 2] : [0, 0, 0];
  }
  function sail(m, t, dt) { // 甲板上有人：那艘船慢慢停下來（人的位置不能跟著船動）
    if (t - m.lookAt > 500) { m.lookAt = t; for (const b of m.boats) b.crew = false; EntityManager.forEach(e => { if (!WALKER.has(e.objecttype) || e.hideEntity || e.job === 45 || !e.position) return; for (const b of m.boats) if (!b.crew && b.has(e.position[0] + 0.5, e.position[1] + 0.5) && Altitude.getCellHeight(e.position[0], e.position[1]) > m.at.level + 2.5) b.crew = true; }); }
    for (let i = 0; i < m.boats.length; i++) { const b = m.boats[i]; b.share = m.fresh ? Number(!b.crew) : ease(b.share, b.crew ? 0 : 1, dt, 4); b.step(m.fresh ? 60 : dt, m.height, m.S, live ? b.share : b.share * m.mix); b.pack(m.hull, i * 8); }
  }
  const sees = (balls, see, from) => { for (let i = 0, n = balls.length; i < n; i++) { const b = balls[(from + i) % n]; if (see(b[0], b[1], b[2], b[3])) return (from + i) % n; } return -1; };
  // 這一格的參數（海面和水花用同一份）
  function frame(m, mv, pr, fog, secs) {
    const { at, data, S, wind, rain, spot } = m, tall = S * smooth(CALM, 0.2, S), big = S > CALM, H = glState.viewport[3], tanX = (1 + Math.abs(pr[8])) / pr[0], tanY = (1 + Math.abs(pr[9])) / pr[5], yaw = Math.atan2(-mv[2], -mv[10]), pitch = Math.asin(Math.max(-1, Math.min(1, mv[6]))); // 小視窗、漫畫分格的鏡頭中心是偏的
    const down = Math.max(0, -pitch) + Math.atan(tanY), far = Math.max(0.05, -pitch - Math.atan(tanY)), half = down > 1.2 ? Math.PI : Math.min(Math.PI, Math.atan(tanX / Math.max(0.15, Math.cos(down))) * 1.25 + 0.06), step = 2 * half / SEGS, k = 0.75 + 0.8 * wind, thin = Math.min(1, (1 - m.rich) * 2.2), eye = i => -(mv[i * 4] * mv[12] + mv[i * 4 + 1] * mv[13] + mv[i * 4 + 2] * mv[14]);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) U[i * 4 + j] = pr[j] * mv[i * 4] + pr[4 + j] * mv[i * 4 + 1] + pr[8 + j] * mv[i * 4 + 2] + pr[12 + j] * mv[i * 4 + 3];
    m.yaw = yaw; m.half = half; m.steep = -(Math.sin(pitch) + tanY * Math.cos(pitch)) / Math.hypot(1, tanX, tanY); const ahead = pitch < -0.05 ? Math.min(30, Math.max(0, -eye(1) - at.level) / Math.tan(-pitch)) : 30; spot[0] = eye(0) + Math.sin(yaw) * ahead; spot[1] = eye(2) + Math.cos(yaw) * ahead; // 鏡頭看著哪裡（最多往前 30 格）：水底的照片照那一塊
    put(AT.uEye, eye(0), -eye(1), eye(2), 2 / pr[5] / H); const high = -eye(1) - at.level, up = Math.max(2, S > 0.45 ? 0.8 * bigWave(S) : 0, heroAt(m.fury?.hero, secs)[1] * m.fierce), from = Math.max(0, (high - up) / Math.tan(Math.min(1.5, down)) - 2), span = (high + 2) / Math.tan(far) - from + 2, tele = from > 3 && span < 60; // 俯視看不到腳邊：圈從看得到的地方排起、排得密，浪才有形狀。up：浪頭多高（高的浪離鏡頭近，會從更近的地方遮進畫面）
    put(AT.uGrid, tele ? from : 0, tele ? span / 1.718 : 0.25, Math.round(yaw / step) * step, half * 2); put(AT.uRing, tele ? 0.02 : 0.1, 50, big ? 4.6 : 8, big ? 34 : 12); // 近段每圈放大一成、50 圈到 37 格；起大浪時中段加密，浪才有形狀
    const haze = HAZE[1] * (1 + m.out * Math.max(0, high / 8 - 1)), mist = at.look ? 1 : m.mist; put(AT.uLevel, at.level, 0.8761, wind, secs % WRAP); put(AT.uRect, 0, 0, 1 / data.size[0], 1 / data.size[1]); put(AT.uTk, 1.5 * TILE[0], 1.5 * TILE[1], 1.5 * (rain < WET ? TILE[2] : CHOP), HAZE[0] + (fog.near - HAZE[0]) * mist); put(AT.uTl, Math.log2(TILE[0]), Math.log2(TILE[1]), Math.log2(rain < WET ? TILE[2] : CHOP), 1 / Math.max(1, haze - HAZE[0] + (fog.far - fog.near - haze + HAZE[0]) * mist)); // 外海（long 有給）：站得越高看得越遠，不然船被浪抬高時遠海會變成一整片天邊的顏色。霾：平常最後一段慢慢融進天邊的顏色，海平線不是一刀切；起霧時（河湖池一直都）照遊戲自己的霧
    put(AT.uAmp, 0.62 * k * (1 + 0.55 * S), 0.55 * k * (1 + 0.55 * S) * (1 - 0.25 * Math.min(1, rain)) * (1 - smooth(0.5, 0.7, S)), rain < WET ? 0.6 * k * (1 - smooth(0.004, WET, rain)) : 0.85 * Math.min(1.25, Math.sqrt(rain)) * smooth(WET, 0.06, rain), 0.02589); // 最細那層換圖的那一刻剛好是 0
    for (let i = 0; i < 3; i++) { const fine = i === 2 && rain >= WET, t = fine ? CHOP : TILE[i], turn = TURN[i]; put(AT.uM0 + i * 4, turn[0] / t, turn[1] / t, frac(DRIFT[i][0] * secs / t), frac(DRIFT[i][1] * secs / t)); if (fine) slice(AT.uI0 + i * 4, secs, 1, 16, 1.2, t); else slice(AT.uI0 + i * 4, secs, t / 48, 64, 8, t); }
    put(AT.uKd, KD[0], KD[1], KD[2], (1 + 2 * S) * 20 * at.depthK * (0.25 * KD[0] + 0.45 * KD[1] + 0.30 * KD[2])); const seen = skyline(mv), air = seen ?? fog.color, misty = Boolean((fog.use && fog.exist) || (seen && !at.look)); /* 看得到天邊：沒開霧的晴天、夜晚，遠海也要融進去（河湖池照遊戲的霧） */ put(AT.uAir, air[0], air[1], air[2], misty ? 1 / 1500 + 0.0052 * rain ** 1.3 : 0); put(AT.uFx, rain, live ? 1 : m.mix ?? 1, rain >= WET ? 90 : m.tier ? 70 - 25 * thin : 45, m.spread);
    put(AT.uSurf, at.surf, WRAP / (at.surf ? SURF_WAVES : LAP_WAVES), 10, 0.5); { const t = frac(secs / CAUSTIC.period) * CAUSTIC.n; put(AT.uLap, 0.52 * k, 1 / 16, 0.25 + 0.5 * (1 - m.rich), 3.0 + 4.2 * S); put(AT.uNet, Math.floor(t), frac(t), 0.46 * (1 - smooth(0.3, 0.6, S)) * (0.4 + 0.6 * Math.min(1, m.color[0] * m.k * 0.6)) * (1 - thin), thin); /* thin：平衡器第 3 級起，看不太出來的細節收掉幾成；1＝都不讀圖了 */ } put(AT.uRain, rain, Math.min(1, 0.08 * Math.min(1, rain * 10) + 0.67 * rain), 0.15 * rain, 0.36); put(AT.uSunD, m.sun[0], m.sun[1], m.sun[2], misty ? 1 : 0); put(AT.uSunC, m.color[0], m.color[1], m.color[2], m.k * (1 - smooth(0.002, WET, rain)));
    const dirt = Math.min(1, 1.15 * S); put(AT.uDeep, CLEAR[0] + (ROUGH[0] - CLEAR[0]) * dirt, CLEAR[1] + (ROUGH[1] - CLEAR[1]) * dirt, CLEAR[2] + (ROUGH[2] - CLEAR[2]) * dirt, SEA_SEE / at.depthK); put(AT.uPx, H, pr[5], S < 0.7 ? 110 : 1e-3, 1 / (1 + smooth(2.8, 5, pr[5]) * (pr[5] / 1.92 - 1))); // 110：中間那層浪畫到幾格（暴風時被長浪和白沫蓋住，看不出來，不畫）；最後一格：望遠鏡頭（一般俯視 15 度）換算成沉浸鏡頭（55 度）看起來多遠
    { const c = m.trod.near; put(AT.uGlow, c[0], c[1], c[2], m.glow); } if (at.look) return pool.frame(m, U, secs, fog); // 河湖池：沒有長浪
    for (let i = 0; i < 5; i++) { const { w, g, period, steep } = m.waves[i]; put(AT.uW0 + i * 4, w[0], w[1], w[2], w[3]); put(AT.uG0 + i * 4, g[0], g[1], g[2], 0); if (i) { U[AT.uFade + i - 1] = period / 1.7; U[AT.uBrk + i - 1] = Math.max(0.35, 0.86 - 14 * steep + 0.45 * (1 - S)); } }
    const long = m.waves.long; if (long) U.set(long, AT.uLong); else U[AT.uLong + 3] = 0;
    put(AT.uStorm, tall, bigWave(S), data.top, rise(S)); put(AT.uGale, -data.came[0], -data.came[1], 1.12 * smooth(0.42, 1.02, S), smooth(0.15, 0.4, S)); put(AT.uOpenK, 1 / data.size[0], 1 / data.size[1], 1 / (1 + 0.55 * bigWave(S)), smooth(0.42, 0.56, S)); // 風和浪同方向；最後一格：順風的泡沫絲，雨天的海況（0.4）還沒有
  }
  function rage(m, secs, dt) { // 第二批每格推一次：要在 frame 之後（用它算好的鏡頭），畫之前（浪牆的位置放進同一份參數）。降級、和原廠水交疊、省電：一秒左右淡掉
    const ok = live && m.tier > 0 && amount('sea') >= 1; m.fierce = ease(m.fierce, ok ? 1 : 0, dt, 0.4); m.sent = false; mad = live && m.gale === 2 && m.fierce > 0.01 && m.S > 0.45; for (let i = 0; i < 3; i++) m.eye[i] = U[AT.uEye + i];
    const ev = m.air?.sea ?? null; if (ev !== m.surge?.ev) m.surge = ev && { ...ev.surge, ev, hit: ev.surge ? secs + (ev.surge.at + SURGE.crest - ev.ms) / 1000 : -1 }; if (mad) m.fury.step(secs, dt, m.S, m.waves, m.eye, m.yaw, m.half, ok && m.rain > 0.3, m.surge?.hit > 0 ? m.surge : null, people); const h = mad ? m.fury.hero : null, spot = heroAt(h, secs); if (h) put(AT.uHero, h.at[0], h.at[1], h.n[0], h.n[1]); put(AT.uHero2, spot[0], spot[1] * m.fierce, h ? h.wide : 1, h ? h.deep : 0); if (h && secs >= h.hit) m.aft = h; const gone = m.aft ? secs - m.aft.hit : Infinity, white = m.fierce * Math.min(1, gone * 3) * Math.min(1, (m.aft?.amp ?? 0) / 9) * Math.exp(-Math.max(0, gone - AFTER.hold) / AFTER.fade); put(AT.uAft, m.aft?.at[0] ?? 0, m.aft?.at[1] ?? 0, white > 0.02 ? white : 0, Math.min(AFTER.far, AFTER.near + AFTER.grow * gone));
    if (h?.low && mad && m.seas.hero?.u && m.seas.lay?.u) lower(m); else if (m.low) raise(m);
  }
  const people = f => EntityManager.forEach(e => { if (WALKER.has(e.objecttype) && !e.hideEntity && e.job !== 45) f(e); });
  const raise = m => { const b = m.low; if (b) { gl.deleteTexture(b.tex); gl.deleteRenderbuffer(b.deep); gl.deleteFramebuffer(b.fb); m.low = null; } };
  function lower(m) { // 浪牆逼到眼前：海先畫成長寬各一半（場景還沒開始畫，換畫布不打斷），畫場景時貼上去（paint）。縮圖跟著讀糊半層，泡沫才不會閃
    const { fb: main, viewport: [x, y, w, h] } = glState, W = (w + 1) >> 1, H = (h + 1) >> 1; gl.activeTexture(gl.TEXTURE0); if (m.low && (m.low.W !== W || m.low.H !== H)) raise(m);
    if (!m.low) { const b = m.low = { W, H, tex: gl.createTexture(), deep: gl.createRenderbuffer(), fb: gl.createFramebuffer(), at: [0, 0, 0, 0] }; gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindRenderbuffer(gl.RENDERBUFFER, b.deep); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, W, H); gl.bindRenderbuffer(gl.RENDERBUFFER, null); gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, b.tex, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, b.deep); } else gl.bindFramebuffer(gl.FRAMEBUFFER, m.low.fb);
    const b = m.low, sharp = U[AT.uEye + 3]; b.at[0] = x; b.at[1] = y; b.at[2] = 1 / w; b.at[3] = 1 / h; gl.bindTexture(gl.TEXTURE_2D, null); gl.viewport(0, 0, W, H); gl.clearBufferfv(gl.COLOR, 0, NONE); gl.clearBufferfv(gl.DEPTH, 0, FAR); U[AT.uEye + 3] = sharp * 1.5; b.off = true; paint(m, m.seas.hero); b.off = false; U[AT.uEye + 3] = sharp;
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); gl.bindFramebuffer(gl.FRAMEBUFFER, main); gl.viewport(x, y, w, h); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); // 再清一次：手機的顯示卡就不必把剛才那張空的場景讀回來
  }
  // ---- 水底與沙灘（地面畫完接著畫）
  const corner = (v, n) => Math.round(Math.min(Math.max(v, BED / 2), n - BED / 2) / 16) * 16 - BED / 2;
  function shoot(m, normal, fog, light) { // 從正上方把鏡頭附近的地面（BED 格見方）照成一張小照片（SNAP 點；一格兩點：一格一點會抽到沙粒的亮點暗點，和旁邊的沙接不起來；河湖池那張一格一點，只拿來算光）：原廠地面自己畫，時段、天氣、光都一樣。1.5 秒補照一次、疊上去三成五（雲影和天色不會一跳一跳）；看的地方走遠了，換一塊重照
    const { shot, now, spot, data: { size } } = m, x = corner(spot[0], size[0]), z = corner(spot[1], size[1]), moved = !(Math.abs(x - shot.x) <= 16 && Math.abs(z - shot.z) <= 16); if (!moved && Math.abs(now - shot.t) < 1500) return null;
    if (moved) { shot.x = x; shot.z = z; shot.n = 0; } shot.t = now; shot.n++; const rect = [shot.x + 0.1, shot.z + 0.1, BED - 0.2, BED - 0.2], still = m.at.look ? null : m.lamps; still?.still(true); aside(m.bedFb, m.at.look ? BED : SNAP, shot.n > 3 ? 0.35 : 0, () => land.call(Ground, gl, ...topDown(rect), normal, { ...fog, use: false }, light)); still?.still(false); return rect; // 往內縮一點：剛好 8×8 塊，不會多挑一圈
  }
  function base(m, fog, secs) { // 這兩支另外要的參數；其餘和海面共用 U
    const t = frac(secs / CAUSTIC.period) * CAUSTIC.n; G[0] = live ? 1 : m.mix; G[1] = m.at.depthK; G[2] = 2.6; G[3] = m.tier && m.rain < 0.3 ? 0 : 1; G[4] = Math.floor(t); G[5] = frac(t); G[6] = Math.min(1, m.color[0] * 0.6); G[8] = fog.near; G[9] = 1 / Math.max(1, fog.far - fog.near); G[10] = Number(Boolean(fog.use && fog.exist)); G[11] = 1.25 + 1.55 * U[AT.uStorm]; G[14] = G[15] = 1 / BED;
    const { list, even } = m.lamps ?? { list: [], even: [1, 1, 1] }, k = even.map(v => 1 / (v * (1 - 0.26 * (m.air?.wet ?? 0)))), n = fires[FIRES * 8 + 3] = Math.min(FIRES, list.length); // 會走動的火光：照片已經乘過這一刻的光，除掉它＝要多亮幾倍（0.26、0.9、0.25 同 odin-gfx-glsl.mjs 的濕地與燈光上限）
    for (let i = 0; i < n; i++) { const l = list[i], o = i * 8; for (let c = 0; c < 3; c++) { fires[o + c] = l[c]; fires[o + 4 + c] = l[4 + c] * k[c]; } fires[o + 3] = 1 / l[3] ** 2; } for (let c = 0; c < 3; c++) fires[FIRES * 8 + c] = 0.9 * k[c] / Math.max(m.tone?.[c] ?? 1, 0.25);
  }
  function floor(m, mv, pr, cold = null) { // cold：暖機，只畫那一支、畫在畫面外
    const { chunks, vertices } = Ground.g8lMesh, was = glState.program, blend = glState.on[gl.BLEND]; G[12] = m.shot.x || 0; G[13] = m.shot.z || 0;
    if (m.floor === null) { // 地面的頂點換一種讀法（只要位置）、很深的那片黑底：都只建一次
      const old = glState.buffer, mesh = (buffer, stride, data) => { const vao = gl.createVertexArray(); m.vaos.push(vao); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); if (data) { m.buffers.push(buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); } gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0); gl.bindVertexArray(null); return vao; }, pit = seaPit(m.box ?? [], m.data.size, m.at.level);
      m.floor = mesh(vertices, 36); m.deeps = pit.length / 3; if (m.deeps) m.pit = mesh(gl.createBuffer(), 0, pit); gl.bindBuffer(gl.ARRAY_BUFFER, old);
    }
    const go = (e, part) => { if (cold ? cold !== e : !e.u || !(chunks.sea(gl, part, false) || (part === 'bed' && m.sunk && m.pit))) return; gl.useProgram(e.p); gl.uniformMatrix4fv(e.u.uModelViewMat, false, mv); gl.uniformMatrix4fv(e.u.uProjectionMat, false, pr); gl.uniform4fv(e.u.U, U); gl.uniform4fv(e.u.uSea, G); gl.uniform4fv(e.u.uFire, fires); if (cold) return void gl.drawArrays(gl.TRIANGLES, 0, 3); chunks.sea(gl, part); if (part === 'bed' && m.sunk && m.pit) { gl.bindVertexArray(m.pit); gl.drawArrays(gl.TRIANGLES, 0, m.deeps); gl.bindVertexArray(m.floor); } };
    gl.bindTexture(gl.TEXTURE_2D, m.bed); gl.bindVertexArray(m.floor); if (blend) gl.disable(gl.BLEND); go(m.deep, 'bed');
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false); gl.depthFunc(gl.LEQUAL); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2); go(m.shore, 'shore'); // 房子先畫的時候地面用 LESS（odin-map-chunks.mjs groundOpaque），它畫完自己會改回 LEQUAL
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); if (!blend) gl.disable(gl.BLEND); gl.bindVertexArray(null); gl.useProgram(was);
  }
  if (land) Ground.render = function (g, mv, pr, normal, fog, light) { // 裝在畫面增強之前：它每格叫原廠地面的時候接著畫。太陽的影子圖（正交投影）、暖機（畫在畫面外）不算
    const r = land.apply(this, arguments), m = M; if (m?.at.look) { if (pr[15] !== 1) pool.lit(m, normal, fog, light); if (seen && m.sunk && Ground.g8lMesh && pr[15] !== 1 && glState.viewport[0] >= 0) pool.floor(m, U, shoot(m, normal, fog, light)); return r; } if (!seen || !m.shore?.u || pr[15] === 1 || glState.viewport[0] < 0) return r; // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
    const { chunks } = Ground.g8lMesh ?? {}; if (chunks?.sea(gl, 'shore', false) || chunks?.sea(gl, 'bed', false)) { shoot(m, normal, fog, light); floor(m, mv, pr); } return r;
  };
  function rock(m, main, sailed) { m.sailed = sailed; if (!main?.g8lBoat) return; gl.useProgram(main); gl.uniform4fv(loc(main, 'uG211Boat'), m.hull); if (main.g8lPlain) { gl.useProgram(main.g8lPlain); gl.uniform4fv(loc(main.g8lPlain, 'uG211Boat'), m.hull); } }
  const flat = () => 0, moor = (m, main) => { for (let i = 0; i < m.boats.length; i++) { m.boats[i].step(1e6, flat, 0, 0); m.boats[i].pack(m.hull, i * 8); } rock(m, main, false); }; // 船擺回地圖裡原本的樣子
  function step({ modelView: mv, projection: pr, fog, env, state, level, t, programs, lamps = null }) { // lamps：會走動的火光（odin-gfx.mjs moving），沒有＝null
    live = seen = due = late = wet = hem = mad = false; const m = M; if (!m) return; const want = shown && Boolean(state.sky && env) && (amount('sea') > 0 || Boolean(m.at.look)), secs = t / 1000; m.now = t; m.view = mv; m.proj = pr; m.lamps = lamps;
    if (want && !m.asked && !m.failed) load(m); if ((rough || env?.weather.sea) && want && !m.at.look && m.asked && !m.gale && level < 3 && swell(m, env, Math.min(1, amount('sea'))) > STIR) rouse(m); pump(); const goal = want && m.ready && !m.failed ? 1 : 0, was = m.sunk, gap = Math.min(0.1, Math.max(0, secs - m.tick)) / FADE, bare = lacking(m, !goal && (!want || m.failed || !dark() || secs - (m.since ??= secs) > 3)); m.tick = secs;
    if (m.mix === null) { if (m.ready) m.mix = goal && dark() ? 1 : 0; } else if (bare) { if (goal) m.mix = 1; } else m.mix = !(shown && state.sky && m.ready) ? goal : goal ? Math.min(1, m.mix + gap) : Math.max(0, m.mix - gap); // 關掉畫面增強、量測時切換：馬上換；其他都慢慢淡
    if (!(m.mix > 0) && !was) { if (m.sailed) moor(m, programs.models); if (m.asked && (m.failed || mode() === 'off')) drop(m); return; } // 原廠水；畫面增強關著、壞掉了＝全部放掉
    sink(m, m.mix === 1); live = was || m.mix === 1; // 剛要離開：先把海底送回來，下一格才畫原廠水，不會閃一格黑
    const tier = level >= 3 ? 0 : 1, dt = Math.max(0, secs - m.last); if (!m.at.look) { if (tier !== m.tier) compile(m, tier); if (level === 2) compile(m, 0); } m.tier = tier; m.balls ??= !m.box?.length ? [[m.data.size[0] / 2, -m.at.level, m.data.size[1] / 2, 4000]] : m.at.look ? pool.balls(m.box, m.at.level) : seaBalls(m.box, m.data.size, m.at.level); // 沒切塊（?chunks 關）：一律當看得到
    const see = seesBall(mv, pr), sea = sees(m.balls, see, m.hit), hull = m.boats.length > 0 && (sea >= 0 || sees(m.hulls, see, 0) >= 0), shore = m.gale === 2 ? env?.weather.sea?.surge?.shore : null; seen = sea >= 0 || Boolean(shore && see(shore.o[0], -m.at.level, shore.o[1], shore.half + 11)); if (sea >= 0) m.hit = sea; // shore：背對著海也看得到水漫過腳邊
    if (seen || hull || m.fresh) { m.last = secs; if (env) { weather(m, env, Math.min(amount('sea'), tier ? 1 : SAVE), dt); if (!m.at.look) m.rich = m.fresh ? amount('spray') : ease(m.rich, amount('spray'), dt, 1); m.tone = env.tod?.tint ?? [1, 1, 1]; m.air = env.weather; const lit = (env.weather.sea?.glow ?? 0) * (env.tod?.night ?? 0) * (1 + 0.3 * skyLook().cover); m.glow = m.fresh ? lit : ease(m.glow, lit, dt, 3); if (!lit && m.glow < 1e-3) m.glow = 0; if (m.at.surf || (m.at.look && !m.at.look.room)) tread(m, secs); m.kicks?.step(secs); } m.waves?.step(m.S, secs % WRAP); if (hull) { sail(m, t, dt); rock(m, programs.models, true); } m.fresh = false; }
    if (seen && !m.at.look) { gl.activeTexture(gl.TEXTURE0 + UNIT.uMarble); gl.bindTexture(gl.TEXTURE_2D, m.marble); if (m.sheet?.sheet) { gl.activeTexture(gl.TEXTURE0 + UNIT.uSheet); gl.bindTexture(gl.TEXTURE_2D, m.sheet.sheet); } gl.activeTexture(gl.TEXTURE0); } // 玻璃疊上去的那條路（odin-glass.mjs ovm）每格把第 1～11 格的一般貼圖解開；拍牆的蕾絲白沫、起浪的那支和浪花用到。要在 rage 之前：浪牆逼近時海先在那裡畫成一半大
    if (seen || m.cold.length) { if (t - m.skyAt > 2500) reflect(m, t); light(m, dt); frame(m, mv, pr, fog, secs); if (!m.at.look) base(m, fog, secs); if (m.fury) rage(m, secs, dt); } due = seen && live; late = seen && !live; if (seen && m.edge && Ground.g8lMesh) { m.edge(Ground.g8lMesh.chunks.piers ?? []); m.edge = null; } wet = seen && m.rain >= WET && m.drops !== null; hem = seen && m.piers > 0;
    if (m.cold.length && (dark() || Math.abs(t - m.warmAt) > 300)) { m.warmAt = t; warm(m); } // 黑幕後面一格一支；玩到一半才要的（起大浪）隔 0.3 秒一支，不連著掉格
  }
  // ---- 畫
  const over = () => { gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); }, done = was => { gl.bindVertexArray(null); gl.depthMask(true); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(was); };
  function paint(m, e, deep = true) { // 寫深度：景深要讀海面的距離，人和水花才會被浪遮住；和原廠水交疊時不寫（人已經畫好了）
    if (m.at.look) return pool.paint(m, e, U, deep, over, done);
    const was = glState.program, cull = glState.on[gl.CULL_FACE], b = m.low && !m.low.off && e === m.seas.hero ? m.low : null; if (b) { e = m.seas.lay; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, b.tex); } else { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.lut); } gl.useProgram(e.p); gl.uniform4fv(e.u.U, U); if (b) gl.uniform4fv(e.u.uAt, b.at); over(); if (m.low?.off) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(deep); if (cull) gl.disable(gl.CULL_FACE); gl.bindVertexArray(m.grid); gl.drawElements(gl.TRIANGLES, (U[AT.uRing + 1] + U[AT.uRing + 3] + OUTER) * SEGS * 6, gl.UNSIGNED_SHORT, 0); done(was); if (cull) gl.enable(gl.CULL_FACE);
  }
  const startOf = (i, w) => Math.floor(0.5 * w * i * (i - 1) + 4 * i + 1e-3);
  function fan(k, fx, fz, h) { // 鏡頭前面那個扇形，換成格子的排法：回傳扇形中線偏多少
    const z = Math.abs(fz) >= Math.abs(fx), along = z ? fz : fx, psi = Math.atan2(z ? fx : fz, Math.abs(along)), a = Math.tan(Math.max(-1.3, psi - h)); L[k] = z ? 0 : 1; L[k + 1] = Math.sign(along) || 1; L[k + 2] = a; L[k + 3] = Math.max(0.1, Math.tan(Math.min(1.3, psi + h)) - a); return Math.abs(psi);
  }
  function splash(m) { // 雨打在海上：一顆一個點，沒有頂點緩衝、不上傳
    const h = Math.min(0.62, m.half), x = Math.sin(m.yaw), z = Math.cos(m.yaw); spots[0] = fan(40, x, z, h); spots[1] = fan(44, 0.79864 * x + 0.60182 * z, 0.79864 * z - 0.60182 * x, h); let n = 0;
    for (let l = 0; l < 5; l++) { const [c, P, d0, d1, s0, s1] = LAY[l], f = l === 1 ? 1 : 0, psi = spots[f], w = L[40 + f * 4 + 3], from = startOf(Math.max(0, Math.floor(d0 * 0.86 * Math.cos(Math.min(1.5, psi + h)) / c) - 1), w), at = l * 4; L[at] = c; L[at + 1] = P; L[at + 2] = n; L[at + 3] = from; L[at + 20] = d0; L[at + 21] = d1; L[at + 22] = s0; L[at + 23] = s1; n += startOf(Math.ceil(d1 * Math.cos(Math.max(0, psi - h)) / c) + 1, w) - from; }
    const was = glState.program, e = m.drops; m.points = n; gl.useProgram(e.p); gl.uniform4fv(e.u.U, U); gl.uniform4fv(e.u.uLay, L); over(); gl.depthMask(false); gl.bindVertexArray(m.empty); gl.drawArrays(gl.POINTS, 0, n); done(was);
  }
  function hits(m, modes, warmup = false) { // 碼頭上的水、白霧、浪頂的霧帶：同一支程式，沒有頂點緩衝；參數一格只送一次
    const was = glState.program, cull = glState.on[gl.CULL_FACE], { p, u } = m.crash, { fury } = m; gl.useProgram(p); if (!m.sent) { m.sent = true; gl.uniform4fv(u.U, U); if (fury.n) gl.uniform4fv(u.uC, fury.rows); if (fury.m) gl.uniform4fv(u.uP, fury.puffs); }
    over(); gl.depthMask(false); if (cull) gl.disable(gl.CULL_FACE); gl.bindVertexArray(m.empty); for (const k of modes) { const n = warmup ? 6 : crashCount(k, fury, U[AT.uHero2 + 1]); if (n > 0) { gl.uniform4f(u.uHow, k, BLOW * (0.4 + 0.6 * m.S), 1.7, m.fierce); gl.drawArrays(gl.TRIANGLES, 0, n); } }
    done(was); if (cull) gl.enable(gl.CULL_FACE);
  }
  function burst(m, solid, warmup = false) { // 撞牆炸開的水花：一次撞牆一片，自己一支短的程式。solid：畫海之前先畫實心的白水、寫深度，被它蓋住的海不必算；最後（人物、雨花之後）再補半透明的邊，實心那塊深度一樣、不重畫
    const was = glState.program, cull = glState.on[gl.CULL_FACE], { p, u } = m.cards, { fury } = m; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.sheet.grain); gl.useProgram(p); gl.uniform4fv(u.U, U); gl.uniform4fv(u.uC, fury.cards); gl.uniform4f(u.uHow, solid ? 0.97 : 0, BLOW * (0.4 + 0.6 * m.S), solid ? 0.4 : 0.012, m.fierce);
    over(); gl.depthMask(solid); if (!solid) gl.depthFunc(gl.LESS); if (cull) gl.disable(gl.CULL_FACE); gl.bindVertexArray(m.empty); gl.drawArrays(gl.TRIANGLES, 0, warmup ? 6 : fury.c * CARD_POINTS); gl.depthFunc(gl.LEQUAL); done(was); if (cull) gl.enable(gl.CULL_FACE);
  }
  function pour(m, warmup = false) { // 漫上岸的水：寫深度，泡在水裡的腳才會被蓋住
    const was = glState.program, cull = glState.on[gl.CULL_FACE], { p, u } = m.flood; gl.useProgram(p); gl.uniform4fv(u.U, U); m.fury.flood.uni[14] = warmup ? 1 : m.fierce; gl.uniform4fv(u.uS, m.fury.flood.uni); over(); gl.depthMask(true); if (cull) gl.disable(gl.CULL_FACE); gl.bindVertexArray(m.empty); gl.drawArrays(gl.TRIANGLES, 0, warmup ? 6 : FLOOD_POINTS); done(was); if (cull) gl.enable(gl.CULL_FACE);
  }
  function drip(m, { p, u }, { rows, n }, sheet, warmup = false) { // 腳邊濺起來、身上滴下來的水
    const was = glState.program, cull = glState.on[gl.CULL_FACE]; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sheet); gl.useProgram(p); gl.uniform4fv(u.U, U); gl.uniform4fv(u.uD, rows); over(); gl.depthMask(false); if (cull) gl.disable(gl.CULL_FACE); gl.bindVertexArray(m.empty); gl.drawArrays(gl.TRIANGLES, 0, warmup ? 6 : n * DRIP_POINTS); done(was); if (cull) gl.enable(gl.CULL_FACE);
  }
  const kick = (m, front) => { if (m.kicks && m.kick?.u && m.kicks.half(front, m.eye)) drip(m, m.kick, m.kicks, m.foamy); }; // 踩水的水花：人後面的先畫、前面的等人畫完
  function slap(m, warmup = false) { // 浪拍上碼頭的水簾：一段牆一份網格（crownMesh），全部在頂點著色器裡算；沒水花的牆段第一步就丟掉
    const was = glState.program, cull = glState.on[gl.CULL_FACE], e = m.slap; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.foamy); gl.useProgram(e.p); gl.uniform4fv(e.u.U, U); over(); gl.depthMask(false); if (cull) gl.disable(gl.CULL_FACE); gl.bindVertexArray(m.pier); gl.drawElementsInstanced(gl.TRIANGLES, m.crown, gl.UNSIGNED_SHORT, 0, warmup ? 1 : m.piers); done(was); if (cull) gl.enable(gl.CULL_FACE);
  }
  const pick = m => { if (m.at.look) return pool.pick(m, m.rain >= WET); if (mad && U[AT.uHero2 + 1] > 0.01 && m.seas.hero?.u) return m.seas.hero; const kind = m.rain >= WET ? '11' : m.S > CALM || U[AT.uLong + 3] > 0 ? '01' : '00', e = m.seas[m.tier + kind]; return e?.u ? e : m.seas[1 - m.tier + kind]; }; // 剛換檔、新的還在編：先用另一檔的
  function warm(m) { // 每一支照真的狀態在畫面外先畫一次，一格一支（還在載入的黑幕後面）：第一次看到海、起風、下雨那一刻才不會頓
    const e = m.cold.shift(), [x, y, w, h] = glState.viewport; gl.viewport(-2, -2, 1, 1); if (e === m.drops) splash(m); else if (e === m.slap) { if (m.piers) slap(m, true); } else if (e === m.deep || e === m.shore) { if (Ground.g8lMesh) floor(m, m.view, m.proj, e); } else if (e === m.crash) { if (m.fury) hits(m, LATE, true); } else if (e === m.cards) { if (m.fury) burst(m, false, true); } else if (e === m.flood) { if (m.fury) pour(m, true); } else if (e === m.drips) { if (m.fury) drip(m, e, m.fury.flood, m.sheet.grain, true); } else if (e === m.kick) drip(m, e, m.kicks, m.foamy, true); else paint(m, e); gl.viewport(x, y, w, h);
  }
  // 人都在海面之後畫：人物半透明的邊會占住深度，先畫的話身邊會透出一圈沒有水的地。站在水裡的前面多畫一次、不寫深度：那一次只畫水面以下，海面蓋在上面；這裡只畫水面以上（odin-wade.mjs）
  const awash = () => Boolean(mad && M.flood?.u && M.fury.flood.on), sort = e => { if (e.culled || !e.position) return; const p = e.position, deep = Math.max(M.at.level - p[2], awash() ? M.fury.flood.deep(p[0] + 0.5, p[1] + 0.5) : 0); if (deep > 0.03) feet.push(e, deep); else dry.push(e); }, cull = (list, on) => { for (let i = 0; i < list.length; i++) list[i].culled = on; };
  const waders = createWade({ gl, glState, SpriteBatch, units: { shore: UNIT.uShore, sky: UNIT.uSkyR }, splash: (x, z, dx, dz, side, k, deep, who) => M?.kicks?.put(KIND.kick, x + dx * 0.55 - dz * 0.1 * side, 0.01, z + dz * 0.55 + dx * 0.1 * side, [dx, dz], k * (0.35 + Math.min(deep, 0.4)), 0, who) });
  const soaked = m => ({ secs: m.now / 1000, glow: m.glow, lift: m.at.look ? WADE.flat : WADE.lift, surf: m.at.surf ? U.subarray(AT.uSurf, AT.uSurf + 4) : null, clock: U[AT.uLevel + 3], size: m.at.surf ? m.data.size : undefined, lit: m.color.map(v => v * Math.max(m.sun[1], 0)) });
  function hook() { // 裝在 installGfx、人物影子之後
    const { init, render } = Water, { render: folk } = EntityManager, { render: effects } = EffectManager, { prepare } = PostProcess;
    Water.init = function (g, data) { if (M) { M.box = data.g8lChunks?.box ?? null; M.balls = null; M.spare = data.images?.later ? null : true; if (M.at.look && !(M.still = pool.keep(M, data.g8lChunks))) fail(M, '背景執行緒沒給頂點'); } return init.apply(this, arguments); }; // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
    if (Models?.host) { const { host } = Models, { init: build } = host; host.init = function (g, data) { const legs = M?.seas.legs; if (M?.still) { M.still.sunk = data.sunk ?? null; if (legs?.u && !M.cold.includes(legs)) M.cold.push(legs); } return build.apply(this, arguments); }; } // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
    Water.render = function () { if (live) return; if (!M || M.spare === true) render.apply(this, arguments); if (late) { late = false; const use = pick(M); if (use?.u) paint(M, use, false); } }; // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
    EntityManager.render = function (...args) {
      if (!due || args[4]) return folk.apply(this, args); due = false; feet.length = dry.length = 0; const up = awash(); if (M.at.surf || M.at.look || up) EntityManager.forEach(sort);
      const legs = feet.length > 0; if (legs) { waders.begin(feet, soaked(M)); waders.below(); cull(dry, true); glState.veil = true; try { inner.apply(this, args); } finally { glState.veil = false; cull(dry, false); waders.above(); } } kicked = seen; const use = pick(M); if (mad && M.fury.c) burst(M, true); if (use?.u) paint(M, use); if (up) pour(M); if (mad && M.fury.n) hits(M, UNDER); if (kicked) kick(M, false); try { return folk.apply(this, args); } finally { if (legs) waders.end(); }
    };
    EffectManager.render = function (...args) { const r = effects.apply(this, args); if (wet && !args[5]) { wet = false; splash(M); } if (hem && !args[5]) { hem = false; slap(M); } if (mad && !args[5]) { mad = false; hits(M, LATE); if (M.fury.c) burst(M, false); if (M.fury.flood.n && M.drips?.u) drip(M, M.drips, M.fury.flood, M.sheet.grain); } if (kicked && !args[5]) { kicked = false; if (M) kick(M, true); } return r; }; // 水幕最後畫，才蓋得住雨打在海上的小水花
    PostProcess.prepare = function (...args) { if (M?.low && !seen) raise(M); if (seen && M?.sky && !M.low) { reflect(M, performance.now()); if (M.at.look) pool.mirror(M, U); } live = seen = due = late = wet = hem = mad = false; return prepare.apply(this, args); }; // 倒影趁清畫面之前更新，不打斷場景那一張；浪牆逼到眼前那一秒半不更新；上一格沒畫到海，一半大的小圖就還掉
  }
  return { hook, covers, step, enter,
    deep: (x, z) => (M?.fury ? M.fury.flood.deep(x, z) : 0), fx(kind, e, dir, k) { if (M?.fury && M.drips?.u) M.fury.flood.fx(kind, e, dir, k); }, // 漫上岸的水：那一點現在多深、有人在水裡滑倒時濺起來的水（odin-nature-body.mjs）
    ahead(name) { if (mode() !== 'off' && early?.name !== name && M?.name !== name) early = { name, got: SEAS[name] ? grab(name) : pool.grab(freshAt(name)?.look) }; }, // 目的地剛確定：先抓素材
    leave() { if (M) drop(M); M = null; }, lost() { early = null; kept.clear(); if (M) { const { name, box, still } = M; drop(M); enter(name); M.box = box; M.still = still && pool.keep(M, still.cut, still); } },
    shaders(kind, v, f) { if (kind === 'sprite') return waders.shaders(v, f); const x = kind === 'models' && M?.at.boat && !M.failed ? injectBoats(v, M.at.level) : null; return x ? [x, f] : undefined; }, // 只改模型（船）、人物（泡在水裡的那一截）；地面不改
    compiled(p, kind) { if (kind === 'sprite') return waders.compiled(p); const m = M; if (kind !== 'models' || !m?.at.boat || m.failed) return; const was = glState.program; p.g8lBoat = Boolean(loc(p, 'uG211Boat')); if (p.g8lBoat) { gl.useProgram(p); gl.uniform4fv(loc(p, 'uG211Boat'), m.hull); gl.useProgram(was); } },
    busy() { pump(); return Boolean(M?.asked && !M.failed && (!M.ready || M.mix === null || (M.mix > 0 && (M.cold.length || (M.gale === 1 && M.now - M.galeAt < 4000))))) || (typeof M?.spare === 'number' && performance.now() - M.spare < 4000); }, // 備好但還沒決定畫不畫、要畫但還沒暖機、外面已經是大浪而第二批還沒好（最多等 4 秒）、正在等原廠水（最多四秒）：都還在忙
    get scene() { return M?.at.boat && !M.failed ? BARE : null; }, // 有船才建頂點小表（odin-gfx.mjs buildVtx）
    get boat() { const m = M; return !m?.at.boat || !m.asked || m.failed ? null : !m.data ? { wait: true } : { cls: 4, is: m.at.boat, at(x, z) { let best = -1, d = 40; m.boats.forEach((b, i) => { const n = Math.hypot(x - b.at[0], z - b.at[1]); if (n < d) { d = n; best = i; } }); return best; } }; },
    height(x, z, open = 1) { const m = M; return m?.waves && !m.failed && m.mix > 0 ? m.at.level + (m.height(x, z) + rise(m.S)) * open * m.mix : null; }, // 這一刻 (x, z) 的海面多高（往上為正；水龍捲的底部跟著它）。open 迎浪幾成：外海 1、碼頭邊約 0.58（那張表只在顯示卡上，由問的人給）。沒有新海面＝null
    show(on) { shown = on; if (M && M.mix !== null && (on || M.spare === true)) M.mix = Number(on); }, force(S) { force = Number.isFinite(S) ? S : null; if (M) M.fresh = true; }, long(w) { if (M?.waves) M.waves.long = w ?? null; }, strike: () => (M?.fury ? M.fury.force(M.last, M.S, M.eye, M.yaw) : null), // 量測、拍片用：開關、固定海況（null＝照天氣），下一格直接到位；strike：現在就來一道打玩家的浪；long：人在外海的船上：那一道長浪走到哪（longWave，每格給；高 0＝這時沒有浪；null＝不在外海，和平常完全一樣）
    diagnostics: () => (M ? { map: M.name, live, mix: +(M.mix ?? 0).toFixed(2), seen, ready: M.ready, failed: M.failed, spare: M.spare === true ? 'in' : M.spare === null ? 'later' : 'asked', S: +M.S.toFixed(3), wind: +M.wind.toFixed(2), rain: +M.rain.toFixed(2), tier: M.tier, storm: M.storm.after, sky: M.kind, k: +M.k.toFixed(2), points: M.points, gale: M.gale, fierce: +M.fierce.toFixed(2), fury: M.fury?.diagnostics() ?? null, boats: M.boats.map(b => ({ heave: +b.now.heave.toFixed(2), roll: +b.now.roll.toFixed(1), pitch: +b.now.pitch.toFixed(1), share: +b.share.toFixed(2) })), textures: M.textures.length, waiting: (M.queue?.length ?? 0) + M.pending.length + M.cold.length } : null) };
}
