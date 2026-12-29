// G8L-211 海底洞窟（iz_dun03、iz_dun04、iz_dun05；使用者看過 sky3、sky4 樣片：「很棒喔」「做好就上」）：整個畫面換成在水裡。
// 名單＝原廠放了海底氣泡（特效 109）的三層。預設關，?undersea=new 打開、?undersea=old 退回原廠（記住）；關著時一支著色器、一個呼叫都不多。
// 每格算一次大家共用：一塊 448 位元組的參數（水色、光紋、水流、頭頂的生物）、一張 180×128 的水色小圖（10 次一秒，變化都是十幾秒一輪）。
// 畫質平衡器（odin-balance.mjs）：第 1 級生物剩一隻、微粒減半；第 2 級生物的影子收掉；第 4 級整套退回原廠的樣子。
import { trackGlState } from './odin-gfx.mjs';
import { takeSky } from './odin-water.mjs';
import { UNIT, createDrawer } from './odin-undersea-draw.mjs';
import { CAUSTIC, fetchWater, takesAstc } from './odin-water-pack.mjs';
import { createLife, mixDepth, roofGrid, softShade } from './odin-undersea-life.mjs';
import { underseaShaders } from './odin-undersea-glsl.mjs';
export const UNDERSEA = Object.freeze({ on: false, block: 7, bytes: 448, // block：這一塊參數綁在幾號
  pack: Object.freeze({ file: 'undersea', sha: Object.freeze(['0ac5eb18f2d513de668d2031c5872401ccc6558f395adc1a29c2a7465c27850e', 'eeaa0e638531f1b66efa564355fe4073fb103e374c9897d997dffc8b050aa354']) }), // 坡度、生物剪影、三層樓的燈與氣泡口；光紋和海面共用一個檔（odin-water-pack.mjs CAUSTIC）
  scene: Object.freeze({ sway: ['malangdo\\ma_etc_01.bmp', 'malangdo\\ma_etc_04.bmp'], building: [], lamp: [] }), // 會擺的水草與珊瑚（有光影包時加進它的清單：odin-gfx.mjs）
  maps: Object.freeze(['iz_dun03', 'iz_dun04', 'iz_dun05']) });
// 樣片定案的數字。三個一組的是 [淺, 中, 深] 三層樓，由 mixDepth 照比例混
export const LOOK = Object.freeze({
  near: 9, far: 0.4, absorb: [0.135, 0.036, 0.030], scatter: 0.057, horizon: [0.012, 0.055, 0.088], zenith: [0.004, 0.016, 0.034], below: [0.014, 0.055, 0.072], fog: 0.060, // near：隔著幾格水看角色（樣片定案的距離）。遊戲的長鏡頭離角色 45～60 格，照真距離算的話角色、地面、附近的燈全被水吃掉（12/29 正式機）：多退的那一段不算水；far：長鏡頭時地面多照幾成（房子除回去：odin-undersea-glsl.mjs models），晚上也少暗一半（貼近看有鏡頭這邊的燈，長鏡頭照不到、又至少隔 6～9 格水，照原數字接近全黑）；每格吸收（紅最快）、散射；平視、往上、往下的水色
  caustic: [0.35, 0.10, 0.10], causticScale: [0.13, 0.075, 0.075], causticBlur: [0, 3, 3], causticSlow: 0.02, period: 4, coral: 0.62, fadeMs: 2500, body: 0.09, lit: [0.14, 0.21, 0.21], // 光紋（4、5、6 樓：多亮、多密、多糊；4 樓最淺，使用者選看得出網狀的那種）；lit＝地面原廠光照圖改成的顏色
  ambient: [0.18, 0.26, 0.29], diffuse: [0.14, 0.20, 0.22], sub: [0.58, 0.60, 0.58], subR: 6, silt: 0.62, bump: 1, soft: 0.16, murk: 0.24, shadow: 0.50, contact: 0.70, wind: 0.55,
  hand: Object.freeze({ radius: 5.2, color: [0.80, 1.0, 0.98], gain: 0.14, height: 1.2, hand: [0.6, 0.15], flickerDepth: 0, others: 3, otherGain: 0.4, otherRadius: 3 }), // 角色自己的冷光（取代火把，不閃）
  racks: 0.44, lamps: 0.20, lampSlow: 0.03, motes: 900, box: [14, 8, 14], breath: 3.4, haze: 0.17, rackHaze: 0.80, puff: 0.60, glass: [0.0011, 0.22], edge: [0.045, 0.0020, 0.42, 0],
  // 抬頭看到什麼：sky＝(水面多高, 推歪多少, 水面自己的明暗, 太陽亮芯)；ga、gs、gp＝那團柔光（正中央多亮＋寬柔光多明顯、幾度變暗、曲線），照 NOAA nur05549、Ifremer 36837、NOAA expn0410 三張實拍量的
  sky: [[34, 0.013, 0.014, 0.35], [70, 0.012, 0.010, 0.12], [90, 0, 0, 0]], ga: [[0.84, 0.92, 0.97, 0.05], [0.15, 0.58, 0.82, 0], [0.008, 0.115, 0.290, 0]], gs: [[12, 31, 36], [11, 28, 38], [40, 50, 58]], gp: [[1.7, 2.7, 3.8], [1.4, 1.4, 1.5], [1.6, 1.6, 1.6]], breathe: [0.010, 0.014, 0.008], actor: 1.2, // actor：人物、怪物自己多亮（原廠是腳下地面的明暗，4 樓暗處只剩幾成；水裡光從四面八方來，每一處都一樣）
  specks: [[0, 160], [0, 70], [1.3, 9]], snow: [0, 0.03, 0.11], lift: [1.7, 1.45, 1], day: [1.5, 1.2, 1], tilt: [34, 28, 20], yaw: 20, over: [0.95, 0.60, 0], lean: 0.15, // over：頭頂生物的影子多濃；lean：影子往太陽另一邊斜幾成；tilt：太陽在水裡偏離正上方幾度
  sprite: [[1.50, 1.48, 1.48], [1.40, 1.48, 1.55], [1.30, 1.45, 1.60]], nightSky: [[0.06, 0.27, 0.42], [0.72, 0.80, 0.86], [0.97, 0.97, 0.97]], nightDim: [0.50, 0.88, 0.98], // 越深，白天晚上差越少；人物不分深淺、日夜都和原廠一樣亮（顏色偏藍綠），只有四周跟著暗
  beams: [[-58, 13, 13.7, 0.4], [-17, 30, 11.9, 2.1], [20, 18, 15.3, 4.0], [63, 11, 17.1, 5.2]], // 寬柔光：偏正下方幾度、多窄、幾秒起伏一次、錯開
});
export function underseaOn(search = globalThis.location?.search ?? '', store = null) { // 同 odin-gfx-glsl.mjs worldOn
  let q = null; try { q = new URLSearchParams(search).get('undersea'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-undersea', q); else q = store.getItem('g8l-undersea'); } catch { /* 存不了：只照網址 */ }
  return q === 'new' || (q !== 'old' && UNDERSEA.on);
}
const between = (a, b, w) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Array.isArray(v) ? v.map((x, i) => a[k][i] + (x - a[k][i]) * w) : a[k] + (v - a[k]) * w])); // 原廠火把 → 冷光
// 原廠燈色（0.1／0.2／0.2 青、0.2／0.2／0.2 白、0.2／0.1／0.2 紫）→ 發光藻的青、珍珠白、珊瑚紫
const tone = c => { const m = Math.max(...c); return c[0] >= m && c[1] < m * 0.8 ? [0.26, 0.56, 0.95] : c[0] < m * 0.8 ? [0.16, 0.92, 0.78] : [0.42, 0.88, 0.92]; };
// 這張圖的燈、火把架、冒氣泡的地方（素材包裡是 RSW 座標：5 個單位一格、中心在地圖正中央）→ 世界座標
export function placesOf(entry, width, height) {
  const at = p => [p[0] / 5 + width / 2, p[1] / 5, p[2] / 5 + height / 2];
  const racks = entry.racks.map(p => ({ p: at([p[0], p[1] - 9.5, p[2]]), c: [0.24, 0.96, 0.86], r: 8, rack: true })), lamps = entry.lamps.map(l => ({ p: at(l), c: tone(l.slice(4, 7)), r: Math.min(9, l[3] / 13 + 1.5), rack: false })); // 火把架沒有火：長滿發光藻
  return { all: [...racks, ...lamps], vents: entry.vents.map((p, i) => [...at(p), i * 0.618 % 1]) };
}
export const flowAt = t => [0.07 * t + 0.42 * Math.sin(t * 0.55) + 0.10 * Math.sin(t * 1.31 + 1), 0.035 * t + 0.26 * Math.sin(t * 0.47 + 2), 0.07 + 0.231 * Math.cos(t * 0.55) + 0.131 * Math.cos(t * 1.31 + 1), 0.035 + 0.122 * Math.cos(t * 0.47 + 2)]; // 一股水流：慢慢往東北漂＋十來秒一次的來回晃

const spotOf = p => p[0] * 1e4 + p[2], RAD = Math.PI / 180, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// 頭頂那隻的影子會不會落在畫面裡：影子是從牠身上斜斜往下的一條柱子，每 3 格看一顆球碰不碰得到鏡頭看到的範圍。碰不到就整段不算（每個點都要算的）
export function shades(over, i, m, tan, floor, lean) {
  const r = 0.75 / Math.max(1e-3, Math.hypot(over[i + 2], over[i + 3])) + 3; for (let y = over[i + 4]; y <= floor + 3; y += 3) { const up = y - over[i + 4], p = [over[i] - lean[0] * up, y, over[i + 1] - lean[1] * up], [x, v, z] = [0, 1, 2].map(k => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]); if (r - z > 0 && Math.abs(x) + z * tan[0] < r * Math.hypot(1, tan[0]) && Math.abs(v) + z * tan[1] < r * Math.hypot(1, tan[1])) return true; } return false;
}
// 鏡頭比 near 多退了幾格（m：modelView、pr：投影、p：角色的 [x, y, 高]）。角色快出畫面時（空拍機轉去看別的）平滑變回 0：照真距離
export function stepBack(m, pr, p, near) {
  if (!p) return 0; const x = p[0] + 0.5, y = -p[2] - 1, z = p[1] + 0.5, d = -(m[2] * x + m[6] * y + m[10] * z + m[14]); if (d <= near) return 0;
  const off = Math.max(Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) * pr[0], Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) * pr[5]) / d, s = clamp((1.1 - off) / 0.4, 0, 1); return (d - near) * s * s * (3 - 2 * s);
}
const getPack = (entry, astc) => fetchWater(entry, astc, { signal: AbortSignal.timeout(30000) });
export function installUndersea({ gl, WebGL, Models, Sky, Water, EffectManager, MapEffects, EntityManager, Damage, Altitude, MapRenderer, hero = () => null, amount = () => 1, night = () => 0, random = Math.random, fetchPack = getPack }) {
  const S = LOOK, glState = trackGlState(gl), ub = new Float32Array(UNDERSEA.bytes / 4), over = ub.subarray(64), bound = new Map();
  let map = '', soft = null, here = 0, loading = false, error = null, early = null, drawer = null, block = null; // here：第幾次進圖（在途的載入看到號碼換了就自己收掉）
  let depth = 0, places = null, life = null, roof = null, live = false, part = 0, keep = null, T = 0, eye = [0, 0, 0], diver = [0, 0, 0], stepAt = 0, mixed = 1, fresh = true, dusk = 0, duskAt = -Infinity, seeAt = -Infinity;
  const at = v => mixDepth(v, depth), dim = () => 1 + (at(S.nightDim) - 1) * dusk, wavy = (sec, p) => Math.sin(T * 2 * Math.PI / sec + p);
  // 參數那一塊一裝好就要在：人物與特效的著色器整頁共用，少了它陸地上的人物也畫不出來。內容是 0＝走原廠那一條
  function makeBlock() { block = gl.createBuffer(); gl.bindBuffer(gl.UNIFORM_BUFFER, block); gl.bufferData(gl.UNIFORM_BUFFER, UNDERSEA.bytes, gl.DYNAMIC_DRAW); gl.bindBufferBase(gl.UNIFORM_BUFFER, UNDERSEA.block, block); gl.bindBuffer(gl.UNIFORM_BUFFER, null); }
  const send = () => { gl.bindBuffer(gl.UNIFORM_BUFFER, block); gl.bufferSubData(gl.UNIFORM_BUFFER, 0, ub); gl.bindBuffer(gl.UNIFORM_BUFFER, null); };
  function bind(p, kind = null) {
    const i = gl.getUniformBlockIndex(p, 'UW'), block = i < 0xffffffff; if (!block && !p.uniform?.uwCau) return; bound.set(p, kind); if (block) gl.uniformBlockBinding(p, i, UNDERSEA.block); // 玻璃那支只讀光紋、沒有參數塊
    const was = glState.program; for (const [k, n] of [['uwCau', UNIT.caustic], ['uwSee', UNIT.see], ['uwSoft', UNIT.soft]]) { const x = p.uniform?.[k]; if (x) { if (glState.program !== p) gl.useProgram(p); gl.uniform1i(x, n); } } if (glState.program !== was) gl.useProgram(was);
  }
  makeBlock();
  const covers = name => UNDERSEA.maps.includes(name), grab = () => Promise.all([UNDERSEA.pack, CAUSTIC].map(p => fetchPack(p, takesAstc(gl))));
  const fetched = () => { const p = early ?? grab(); early = null; return p; };
  async function load(name) {
    const mine = ++here, gone = () => mine !== here; loading = true; error = null; let own = null;
    try {
      const packs = await fetched(); if (gone()) return; const entry = packs[0].data?.[name]; if (!entry) throw new Error(`undersea pack: no ${name}`);
      own = createDrawer({ gl, glState, WebGL, bind, glass: S.glass, edge: S.edge }); if (!await own.make(packs, gone, soft)) { drop(own); return; }
      depth = entry.depth; places = placesOf(entry, Altitude.width, Altitude.height); rows = places.all.map(l => [...l.p, l.r, ...l.c.map(v => v * (l.rack ? S.racks : S.lamps))]); for (const l of places.all) if (l.rack) racks.add(spotOf(l.p)); life = createLife({ depth, random, roof: (...a) => roof?.(...a) ?? -Infinity }); drawer = own;
    } catch (e) { if (own && own !== drawer) drop(own); if (!gone()) error = String(e?.message ?? e).slice(0, 120); } finally { if (!gone()) loading = false; } // 素材沒有、壞掉：這張圖照原廠
  }
  const drop = d => { for (const p of d.programs()) bound.delete(p); d.free(); };
  function calm() { // 回到原廠：燈光、霧、共用參數都還回去
    if (keep) { for (const k of ['diffuse', 'ambient', 'env']) keep[k]?.forEach((v, i) => { keep.L[k][i] = v; }); Object.assign(keep.fog, { exist: keep.exist, near: keep.near, far: keep.far }); keep = null; }
    if (live) { live = false; part = 0; takeSky(false); bubbles(false); ub.fill(0); send(); }
  }
  let theirs = [], ours = false; // 原廠的果凍殼氣泡（地圖特效 109）：theirs＝這張圖原廠放的每一口
  function bubbles(on) { // 換成自己的那一格，原廠已經冒出來的一起收掉：第一次進圖素材還在下載，那批先生出來，而且重播不經過 spam，光擋 spam 會兩份一直疊著。退回原廠時翻回它自己的記號，下一格它照 25 格的規則自己生
    if (ours === on) return; ours = on; if (on) EffectManager.remove(null, null, 109); else for (const e of theirs) e.isVisible = false;
  }
  function leave() {
    here++; loading = false; calm(); if (drawer) drop(drawer); drawer = places = life = roof = soft = null; map = ''; near = []; vents = []; rows = []; racks.clear(); theirs = []; listAt[2] = -9; hits.length = puffs.length = sparks.length = pops.length = drops.length = 0; feet = new WeakMap(); for (const [p, kind] of bound) if (kind === 'models') bound.delete(p); // 房子的程式每張圖重編
  }

  // ---- 每格一次，畫地面之前 ----
  const sun = () => { const z = at(S.tilt) * RAD, y = S.yaw * RAD; return [-Math.sin(y) * Math.sin(z), Math.cos(z), Math.cos(y) * Math.sin(z)]; };
  function glow() { // 天空和遠處的水色是同一團光：遠處的房子才會跟著亮
    const s = sun(), k = at(S.nightSky), ga = at(S.ga), dn = [s[0] * s[1], s[1] * s[1] - 1, s[2] * s[1]], l = Math.hypot(...dn), D = dn.map(v => v / l), X = [s[1] * D[2] - s[2] * D[1], s[2] * D[0] - s[0] * D[2], s[0] * D[1] - s[1] * D[0]];
    return { uSun: [...s, 1 + at(S.breathe) * wavy(13.3, 1)], uGa: [...[0, 1, 2].map(i => ga[i] * (1 + (k[i] - 1) * dusk)), ga[3]], uGs: [...at(S.gs), 0], uGp: [...at(S.gp), 0],
      uB: S.beams.flatMap(([a, w, sec, q]) => { const b = (a + 5 * wavy(sec * 2.3, q)) * RAD; return [...D.map((v, i) => v * Math.cos(b) + X[i] * Math.sin(b)), w]; }), uBa: S.beams.map(([, , sec, q]) => 0.7 + 0.3 * wavy(sec, q)) };
  }
  function step({ modelView: m, projection: pr, fog, state, t }) {
    const ready = Boolean(drawer) && state.sky, go = amount('undersea') > 0.5 ? 1 : 0, dt = clamp(t - stepAt, 0, 100); stepAt = t; if (!ready || (!live && !go)) { if (ready) fresh = false; calm(); return; }
    if (!live) { live = true; part = fresh ? 1 : 0; seeAt = -Infinity; } fresh = false; part = go ? Math.min(1, part + dt / S.fadeMs) : Math.max(0, part - dt / S.fadeMs); if (part <= 0 && !go) { calm(); return; } // 剛進圖直接是水裡（黑畫面後面）；平衡器中途要收、要回來才慢慢淡
    const w = part * part * (3 - 2 * part), all = w >= 1, lerp = (a, b) => a + (b - a) * w; mixed = w; takeSky(all); bubbles(all); T = t / 1000 % 3600; if (t - duskAt > 5000) { duskAt = t; dusk = night(); }
    const h = hero(), gap = stepBack(m, pr, h?.position, S.near), off = Math.min(1, gap / S.near), dark = dim();
    const L = MapRenderer.light, k = at(S.day) * (1 + S.far * off) * (dark + (1 - dark) * 0.5 * off), lift = at(S.lift) * dark, [sx, sy, sz] = sun(), vp = glState.viewport;
    if (L && keep?.L !== L) keep = { L, fog, diffuse: [...L.diffuse], ambient: [...L.ambient], env: L.env ? [...L.env] : null, exist: fog.exist, near: fog.near, far: fog.far };
    if (L) for (let i = 0; i < 3; i++) { L.diffuse[i] = lerp(keep.diffuse[i], S.diffuse[i] * k); L.ambient[i] = lerp(keep.ambient[i], S.ambient[i] * k); if (L.env) L.env[i] = lerp(keep.env[i], 1); }
    fog.use = fog.exist = true; fog.near = all || !keep?.exist ? 9e4 : keep.near; fog.far = all || !keep?.exist ? 1e5 : keep.far; // 原廠霧的開關要開著，著色器才走得到水那一段；全在水裡時起訖推到看不見的地方，淡進淡出時照原廠的
    for (let i = 0; i < 3; i++) eye[i] = -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]);
    for (let i = 0; i < 3; i++) diver[i] = eye[i] - m[i * 4 + 2] * gap; // diver：潛水的人在哪（順著鏡頭往前 gap 格）；微粒、附近的燈與氣泡都繞著他
    const c = T * S.causticSlow / S.period * 32, slice = Math.floor(c), sprite = at(S.sprite), put = (o, a, b, d, e) => { ub[o] = a; ub[o + 1] = b; ub[o + 2] = d; ub[o + 3] = e; }, three = (o, v, s, w) => put(o, v[0] * s, v[1] * s, v[2] * s, w);
    put(0, w, T, at(S.caustic) * amount('seacast'), gap); three(4, S.absorb, 1, S.scatter); three(8, S.horizon, lift, S.fog); three(12, S.zenith, lift, sx / sy * S.lean); three(16, S.below, lift, sz / sy * S.lean); put(20, 2 / vp[2], 2 / vp[3], 1 / pr[0], 1 / pr[5]); put(24, -m[4], -m[5], -m[6], eye[1]);
    put(28, ...sprite, S.body); put(32, slice % 32, at(S.causticBlur), c - slice, at(S.causticScale)); three(36, S.lit, 1, S.coral); put(40, ...flowAt(T)); three(44, S.sub, 1, S.subR); put(48, S.silt, S.bump, S.soft, S.murk); put(52, m[0], m[1], m[2], eye[0]); put(56, m[8], m[9], m[10], eye[2]); put(60, S.shadow, 0, S.contact, at(S.snow));
    life.frame(T, h?.position ? [h.position[0] + 0.5, h.position[1] + 0.5] : null, h?.position ? -h.position[2] : 0, over, { over: at(S.over) * dim() * amount('seacast'), most: amount('sealife') > 0.75 ? 2 : amount('sealife') > 0.25 ? 1 : 0 });
    for (let i = 0; i < 48; i += 16) if (over[i + 5] > 0 && !shades(over, i, m, [1 / pr[0], 1 / pr[5]], h?.position ? 6 - h.position[2] : 12, [ub[15], ub[19]])) over[i + 5] = 0;
    ub[61] = over[5] || over[21] || over[37] ? 1 : 0; send(); const due = t - seeAt >= 100 || t < seeAt; if (due) { seeAt = t; drawer.see(glow()); } drawer.textures(); // 小圖：水色、天空 10 次一秒就夠
    const sk = at(S.sky), specks = at(S.specks); drawer.skyMap([sx, sy, sz, 0], [sk[0], sk[1], sk[2], sk[3] * (1 + (at(S.nightSky)[1] - 1) * dusk)], specks, [...eye, T], specks[0] > 0 ? 2 : 3, [0, 1, 2].map(i => [m[i], -m[4 + i], m[8 + i]]), [1 / pr[0], 1 / pr[5]], due); // 有會發光的小點時縮一半，沒有就縮三分之一
  }

  // ---- 水裡的東西 ----
  let near = [], vents = [], rows = [], listAt = [Infinity, 0, -9], feet = new WeakMap(), breathAt = 0, kickAt = -9, dropAt = 0, dropT = 0, burstAt = -9;
  const racks = new Set(), puffs = [], sparks = [], pops = [], hits = [], drops = [], LIGHTS = { at: new Float32Array(64), color: new Float32Array(64), n: 0 }, four = new Float32Array(128), eight = new Float32Array(32), seven = new Float32Array(56);
  const add = (list, max, ...v) => { list.unshift(v); if (list.length > max) list.length = max; }, keepFresh = (list, sec) => { for (let i = list.length; i--;) if (T - list[i][3] >= sec || T < list[i][3] - 1) list.splice(i, 1); }, fill = (to, list, blank = 0) => { to.fill(blank); list.forEach((v, i) => to.set(v, i * 4)); return to; };
  const far = p => Math.hypot(p[0] - diver[0], p[1] - diver[1], p[2] - diver[2]), nearest = (list, spot, reach, n) => list.map(x => [far(spot(x)), x]).filter(x => x[0] < reach).sort((a, b) => a[0] - b[0]).slice(0, n).map(x => x[1]);
  function around(h) { // 附近的燈、氣泡口：半秒一次，或移了 2 格
    if (T - listAt[2] < 0.5 && T >= listAt[2] && Math.hypot(diver[0] - listAt[0], diver[2] - listAt[1]) < 2) return; listAt = [diver[0], diver[2], T];
    near = nearest(places.all, l => l.p, 46, 40); vents = nearest(places.vents, v => v, 26, 24); LIGHTS.at.fill(0); LIGHTS.color.fill(0); const first = h ? 1 : 0;
    near.slice(0, 11).forEach((l, i) => { LIGHTS.at.set([...l.p, l.r], (i + first) * 4); LIGHTS.color.set(l.c, (i + first) * 4); }); LIGHTS.n = first + Math.min(11, near.length);
  }
  function happen(h, tick) { // 腳步揚起泥沙、角色吐氣、打中冒泡
    const [hx, hy, hz] = h ? [h.position[0] + 0.5, -h.position[2], h.position[1] + 0.5] : [0, 0, 0];
    if (h) { LIGHTS.at.set([hx, hy - 1.2, hz, S.hand.radius + 1]); for (let i = 0; i < 3; i++) LIGHTS.color[i] = S.hand.color[i] * S.hand.gain * 1.3; if (T - breathAt > S.breath || T < breathAt) { breathAt = T; add(pops, 16, hx, hy - 1.75, hz, T); } }
    EntityManager.forEach(e => { if (!e.position || (e.objecttype !== 0 && e.objecttype !== 5 && e !== h)) return; const [x, y, z] = e.position; let f = feet.get(e); if (!f) { feet.set(e, f = [x, y, T - random() * 2]); return; }
      if (Math.hypot(x - f[0], y - f[1]) > 0.7 || (e === h && T - f[2] > 2.6)) { f[0] = x; f[1] = y; f[2] = T; if (Math.hypot(x - diver[0], y - diver[2]) < 14) add(puffs, 24, x + 0.5, -z, y + 0.5, T); } });
    for (let i = hits.length; i--;) { const [e, when, crit] = hits[i]; if (tick < when) continue; hits.splice(i, 1); if (!e.position) continue; const x = e.position[0] + 0.5, y = -e.position[2], z = e.position[1] + 0.5; add(pops, 16, x, y - 1, z, T); add(puffs, 24, x, y, z, T); add(sparks, 8, x, y - 1, z, T); if (crit) kickAt = T; }
    keepFresh(puffs, 7); keepFresh(pops, 3); keepFresh(sparks, 7);
  }
  function inWater(view, proj, tick) {
    const h = hero(), who = h?.position ? h : null, v = { view, proj, eye: diver, gap: ub[3], hero: who && [who.position[0] + 0.5, -who.position[2] - 1, who.position[1] + 0.5] }, some = amount('sealife'), w = mixed; around(who); happen(who, tick); drawer.begin(v);
    drawer.creatures(v, life.crowd); drawer.glows(v, near.map(l => { const k = (l.rack ? S.rackHaze : S.haze) * w; return [l.p[0], l.p[1], l.p[2], l.rack ? 4.6 : l.r * 1.4, l.c[0] * k, l.c[1] * k, l.c[2] * k, l.rack ? 420 : 0]; }));
    drawer.puffs(v, LIGHTS, fill(four, puffs), puffs.length, S.puff * w); drawer.motes(v, LIGHTS, fill(eight, sparks, -1e3), S.box, Math.round(S.motes * (1 + 6 * at(S.snow)) * (0.5 + 0.5 * some) * w));
    drawer.bubbles(v, fill(four, vents), Math.round(vents.length * w), 14, 0); drawer.bubbles(v, fill(four, pops), Math.round(pops.length * w), 12, 1); drawer.end(v);
  }
  function onGlass() { // 貼著玻璃往上滑的小氣泡：黏一下、滑一段；平常一兩顆，都靠兩側；爆擊時冒一串
    const w = glState.viewport[2], size = v => v * w / 786, side = () => (random() < 0.5 ? -1 : 1), kick = T >= kickAt ? Math.max(0, 1 - (T - kickAt) / 0.35) : 0, blow = (x, y, r, v) => { if (drops.length < 14) drops.push({ x, y, r, v, s: random() * 6 }); };
    if (T > dropAt || T < dropAt - 9) { dropAt = T + 1.1 + random() * 1.6; const s = side(); for (let i = 0, n = 1 + (random() * 2.4 | 0); i < n; i++) blow(s * (0.62 + random() * 0.34), -1.05 - i * 0.05, 5 + 17 * random() ** 2, 0.16 + random() * 0.2); }
    if (kick > 0.9 && burstAt !== kickAt) { burstAt = kickAt; for (let i = 0; i < 4; i++) blow(side() * (0.62 + random() * 0.33), -0.9 + random() * 0.8, 5 + 12 * random(), 0.5 + random() * 0.5); }
    const dt = clamp(T - dropT, 0, 0.1); dropT = T; for (let i = drops.length; i--;) { const b = drops[i]; b.y += b.v * Math.max(0.08, Math.sin(T * 1.7 + b.s * 3) + 0.55) * dt * 1.4; b.x += 0.03 * Math.sin(T * 2.3 + b.s) * dt; if (b.y >= 1.1) drops.splice(i, 1); }
    drops.forEach((b, i) => seven.set([b.x, b.y, size(b.r), b.s], i * 4)); drawer.glass(mixed, seven, Math.round(drops.length * mixed));
  }

  // ---- 掛在原廠的入口上（陸地上每一個都只多問一句 live）----
  const wrap = (o, k, fn) => { const was = o[k]; o[k] = function (...a) { return fn.call(this, was, a); }; };
  wrap(Sky, 'render', function (was, a) { if (!live) return was.apply(this, a); if (mixed < 1) was.apply(this, a); drawer.dome(mixed); });
  wrap(Water, 'render', function (was, a) { if (!live) return was.apply(this, a); if (mixed < 1) was.apply(this, a); inWater(a[1], a[2], a[5]); });
  wrap(EffectManager, 'spam', function (was, a) { if (ours && a[0]?.effectId === 109) return; return was.apply(this, a); }); // 原廠的氣泡換成自己的
  wrap(MapEffects, 'add', function (was, a) { if (map && a[0]?.id === 109) theirs.push(a[0]); return was.apply(this, a); });
  wrap(Damage, 'render', function (was, a) { if (!live) return was.apply(this, a); onGlass(); const b = a.slice(); b[3] = { ...a[3], use: false, exist: false }; return was.apply(this, b); }); // 傷害數字不進水：任何距離都原色
  wrap(Damage, 'add', function (was, a) { if (live && a[0] > 0 && a[1]?.position && !(a[4] & (Damage.TYPE.HEAL | Damage.TYPE.SP | Damage.TYPE.MISS)) && hits.length < 32) hits.push([a[1], a[2], Boolean(a[4] & Damage.TYPE.CRIT)]); return was.apply(this, a); });
  wrap(Models, 'init', function (was, a) { if (map && Altitude.width) roof = roofGrid({ width: Altitude.width, height: Altitude.height, vertices: a[1]?.vertices, ground: (x, z) => Altitude.getCellHeight(x, z) }); return was.apply(this, a); }); // 高塔有多高：頂點交給原廠之後就放掉了
  return {
    kind: 'undersea', covers, leave, step, scene: UNDERSEA.scene, wind: base => (live ? base + (S.wind - base) * mixed : base), feel: f => (live ? f + (S.actor - f) * mixed : f), get flat() { return live; }, // flat：光從四面八方來，腳下只有一圈柔影，不往一邊倒（odin-actor-shadow.mjs）
    ahead(name) { if (!drawer && !loading && name !== map) { early = grab(); early.catch(() => {}); } },
    enter(name, ground) { map = name; fresh = true; soft = softShade(ground); void load(name); }, busy: () => loading,
    lost() { makeBlock(); for (const [p, kind] of bound) if (gl.isProgram(p)) bind(p, kind); else bound.delete(p); if (!map) return; for (const p of drawer?.programs() ?? []) bound.delete(p); calm(); fresh = true; drawer = null; void load(map); }, // 舊環境的東西都不在了，不用刪
    shaders: (kind, v, f) => underseaShaders(kind, v, f), compiled: bind,
    lamps(o) { return live ? { ...o, mapLights: rows, night: mixed, t: o.t * S.lampSlow, fires: mixed < 1 ? between(o.fires, S.hand, mixed) : S.hand } : o; }, // 冷光不像燭火跳：起伏放慢
    keeps: l => live && racks.has(spotOf(l)), // 光影包沒有烘到火把架（原廠那裡沒有燈）
    life: () => life, diagnostics: () => ({ map, live, part, loading, error, depth, dusk, crowd: life?.crowd.map(c => [c.kind, +c.x.toFixed(1), +c.z.toFixed(1), +c.y.toFixed(1), +c.a.toFixed(2)]) ?? [], near: near.length, vents: vents.length, pops: pops.length, puffs: puffs.length, bound: bound.size }),
  };
}
