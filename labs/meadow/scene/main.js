// 草原場景：畫面流程、鏡頭、走路、搖桿。景物與公式照 anime-meadow（andrewtdiz，https://github.com/andrewtdiz/anime-meadow ，MIT，見 THIRD_PARTY_NOTICES.md），程式重寫成純 WebGL2。
import { HAZE, NTREES, ROCKS, SHADE, SUN, SUN_TINT, TAU, TREES, GIRTH, abs, atan2, clamp, cos, cross, floor, hypot, landHeight, max, min, mix, norm, pow, sin, sqrt } from './base.js';
import { HULL, HULL_N } from './hull.js';
import * as G from './glsl.js';
import { DEEP, MAN, NONE, box, glOf, lens, mul4, viewOf, SHADOW, LAID } from './gl.js';
import { growPlants } from './plants.js';
import { readStones, unzip } from './stones.js';
import { collar, disc, distance, drift, flowers, flowerShape, layRocks, meadow, patch, tuft } from './things.js';

const Q = new URLSearchParams(location.search), canvas = document.getElementById('c'), hud = document.getElementById('hud'), touch = matchMedia('(pointer: coarse)').matches;
const lite = Q.has('lite') ? Q.get('lite') === '1' : touch, still = Q.get('still'), model = still === 'leaves'; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // 草的亂數固定，兩張圖才比得起來
// 兩級的差別都在這裡
const K = lite ? { near: 5500, far: 4500, leaf: .5, fuller: 1.32, hills: .5, flowers: .5, shadow: 1024, cascades: 1, reach: 42, samples: 4, fine: 0, rock: 0, trees: .5, shafts: false }
  : { near: 11000, far: 9000, leaf: 1, fuller: 1, hills: 1, flowers: 1, shadow: 2048, cascades: 2, reach: 70, samples: 4, fine: 1.5, rock: 18, trees: 1, shafts: true };
const PLOT = lite && !model ? 768 : 0, GRAIN = .05; /* 地面影子小圖：幾格見方、一格幾米 */
const L = glOf(canvas), { gl, U } = L; L.stats.check = Q.has('check'); const B8 = gl.BYTE, UB = gl.UNSIGNED_BYTE;
const pic = async u => createImageBitmap(await (await fetch(u)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), json = async u => (await fetch(u)).json();
async function stones() { const [info, a, b] = await Promise.all([json('tex/rocks.json'), fetch('tex/rocks-lite.bin'), K.rock ? fetch('tex/rocks.bin') : null]); return [info, await readStones(a, info, 'lite'), b && await readStones(b, info, 'full')]; }
// 圖片格式的貼圖要自己上下翻（ImageBitmap 不吃 UNPACK_FLIP_Y）
const flipRaw = b => { const t = gl.createTexture(), f = gl.createFramebuffer(), w = b.width, h = b.height, d = new Uint8Array(w * h * 4), o = new Uint8Array(w * h * 4); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, UB, b); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.readPixels(0, 0, w, h, gl.RGBA, UB, d); for (let y = 0; y < h; y++) o.set(d.subarray(y * w * 4, (y + 1) * w * 4), (h - 1 - y) * w * 4); gl.deleteFramebuffer(f); gl.deleteTexture(t); return new ImageData(new Uint8ClampedArray(o.buffer), w, h); };
/** 貼圖：晶片讀得懂壓縮檔就拿壓縮檔（已經翻好、縮好），否則拿原圖；?png 強迫用原圖，比對用 */
const paint = async n => L.astc && !Q.has('png') && n !== 'clouds' ? { packed: await unzip(await fetch(`tex/${n}.astc`)) } : n === 'life' ? pic(`tex/${n}.png`) : flipRaw(await pic(`tex/${n}.png`));
const t0 = performance.now(), [edges, [shapes, stonesLite, stonesFull], ...pics] = await Promise.all([json('tex/edges.json'), stones(), pic('tex/cover.webp'), ...['leaves', 'rock', 'rockface', 'life', lite ? 'clouds-lite' : 'clouds'].map(paint), pic('tex/hero.png')]);
const [cover, leaves, strokes, face, life, clouds, hero] = pics;
Object.assign(U, {
  uSun: SUN, uSunTint: SUN_TINT, uShade: SHADE, uHaze: HAZE, uMist: [.62, .85, .95], uTime: 0, uMid: [0, 0, 0], uWalker: [0, 0, 0], uFuller: K.fuller, uRich: 1, uFine: 0, uTexel: [0, 0], uSplit: [0, 0, 0, 1], uClip: [0, 0, 0], uGhost: 0, uHull: new Float32Array(model ? [0, 1, 2, 3].flatMap(() => Array.from({ length: HULL_N }, (_, i) => [[-1, -1], [1, -1], [1, 1], [-1, 1]][min(3, i)]).flat()) : HULL),
  uCover: L.texture(cover, { repeat: true, mip: false }), uLeaves: L.texture(leaves, { aniso: lite ? 2 : 4 }), uStrokes: L.texture(strokes, { repeat: true, aniso: 4 }), uFace: L.texture(face, { repeat: true, aniso: 4 }), uLife: L.texture(life), uClouds: L.texture(clouds), uHero: L.texture(hero, { mip: false }),
});

/* ---------- 著色器 ---------- */
const clip = model ? s => s.replace('void main() {', 'uniform vec3 uClip; uniform float uGhost;\nvoid main() {\n if (distance(vWorld.xz, uClip.xy) > uClip.z) discard;') : s => s, dim = s => model ? clip(s).replace('vec4(inHaze(c, vWorld), 1.0)', 'vec4(c * vec3(0.37, 0.37, 0.42) + vec3(0.012, 0.006, 0.026), 1.0)') : s, foot = { foot: true }, once = { foot: true, shadow: '' }, deep = { shadow: DEEP() }; // 草的影子先在小圖算好
const PLACE = 'mat4 modelOf() { float c = cos(iAt.w), s = sin(iAt.w); return mat4(iBy.x * c, 0.0, -iBy.x * s, 0.0, 0.0, iBy.y, 0.0, 0.0, iBy.x * s, 0.0, iBy.x * c, 0.0, iAt.xyz, 1.0); }\n#define modelMatrix modelOf()\n#define aBase iBy.zw\n', PUTS = `uniform highp sampler2D uPuts; vec4 iAt, iBy; int kind1;\nvoid lift(int row) { iAt = texelFetch(uPuts, ivec2(0, row), 0); iBy = texelFetch(uPuts, ivec2(1, row), 0); }\n`, NK = Object.keys(shapes).length;
const rockV = G.ROCK_V.replace('attribute vec2 aBase;', PUTS + `uniform vec4 uSeat[${NK}], uSpan[${NK}], uPile[${NK}];\n` + PLACE).replace('attribute vec2 aLayer;', 'attribute vec4 aSeat;\n#define position (uSeat[kind1].xyz + aSeat.xyz * uSpan[kind1].xyz)').replace('aLayer.x, high)', 'uSeat[kind1].w + aSeat.w * uSpan[kind1].w, high)').replace('aLayer.y)', 'aLook.w)').replace('void main() {', 'void main() { kind1 = WHICH; lift(int(uPile[kind1].x) + gl_InstanceID);');
const collarV = G.COLLAR_V.replace('attribute vec2 aBase;', PUTS + PLACE).replace('attribute float aSoft;', 'attribute vec2 aWay; attribute vec4 aRing; uniform highp sampler2D uRims;\n#define aSoft aRing.w').replace('void main() {', 'void main() { lift(gl_InstanceID); vec2 k1 = texelFetch(uPuts, ivec2(2, gl_InstanceID), 0).xy; vec2 on = aWay * (texelFetch(uRims, ivec2(int(aRing.x), int(k1.x)), 0).r * aRing.y + k1.y * aRing.z);').replace('vec4(position, 1.0)', 'vec4(on.x, 0.0, on.y, 1.0)');
let diceSize = 0; const quadV = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const far1 = G.VEIL_F.replace('(i + jitter) / STEPS', '(i + 0.5 + (jitter - 0.5) * 0.45) / STEPS').replace('float d = texture2D(tDepth, at).r;', 'float d = 1.0 - texture2D(tDepth, at).r;'); // 原作的深度是反的
const TONE = `vec3 onScreen(vec3 c, vec2 uv) {
    float peak = max(c.r, max(c.g, c.b)); if (peak > 0.65) c *= (0.65 + 0.50 * (1.0 - exp((0.65 - peak) / 0.90))) / peak;
    vec2 mid = uv - 0.5; c *= 1.0 - dot(mid, mid) * 0.45; c *= 1.05;
    float x = min(c.r, min(c.g, c.b)), off = x < 0.08 ? x - 6.25 * x * x : 0.04; c -= off; peak = max(c.r, max(c.g, c.b));
    if (peak >= 0.76) { float n = 1.0 - 0.0576 / (peak + 0.24 - 0.76); c *= n / peak; c = mix(c, vec3(n), 1.0 - 1.0 / (0.15 * (peak - n) + 1.0)); }
    c = clamp(c, 0.0, 1.0); return mix(pow(c, vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
}`;
const REACH16 = `#define REACH16 ${model ? '1.0' : '16.0\n#define LISTED'}`; // 葉片資料以 16 米為滿格，見 slim
const P = {
  dice: L.program('亂數小圖', quadV, G.DICE_F), land: L.program('地面', G.LAND_V, dim(G.LAND_F(!!PLOT)), PLOT ? { shadow: LAID() } : {}), pave: L.program('地面花色', quadV, G.PAVE_F),
  plot: L.program('地面的影子', quadV, `${SHADOW}${G.LAND}varying vec2 vUv; uniform vec4 uPlotIn; void main() { vec2 p = mix(uPlotIn.xy, uPlotIn.zw, vUv); gl_FragColor = vec4(sceneShade(vec3(p.x, landHeight(p) + 0.018, p.y))); }`), leaf: L.program('葉片', G.LEAF_V, model ? clip(G.LEAF_F).replace(/fragColor|gl_FragColor = vec4\(inHaze\(c, vWorld\), a\);/, 'gl_FragColor = vec4(uGhost > 0.0 ? vec3(0.044 + 0.022 * t.r) : c * 0.5, a);').replace('void main() {', 'void main() { if (uGhost > 1.5) { vec4 q = texture2D(uLeaves, vUv); vec2 e = abs(fract(vUv * 2.0) - 0.5); float edge = step(0.462, max(e.x, e.y)); if (q.a < 0.45 && edge < 0.5) discard; gl_FragColor = vec4(edge > 0.5 ? vec3(0.95, 0.46, 0.12) : vec3(0.92, 0.74, 0.50) * (0.6 + 0.6 * q.r), 1.0); return; }') : G.LEAF_F, { ...foot, defs: REACH16 }), wood: L.program('枝幹', G.WOOD_V, model ? clip(G.WOOD_F).replace('gl_FragColor = vec4(inHaze(c, vWorld), 1.0);', 'gl_FragColor = vec4(mix(vec3(0.16, 0.12, 0.085), vec3(0.74, 0.60, 0.44), 0.35 * light + 0.65 * smoothstep(-0.5, 1.0, dot(up, uSun))), 1.0);') : G.WOOD_F), rock: L.program('石頭', rockV, clip(G.ROCK_F), L.WHICH), collar: L.program('石腳陰影', collarV, G.COLLAR_F),
  near: L.program('近草', G.GRASS_V(34, 0, model ? 60 : 19, .021, .62), dim(G.GRASS_F), once), far: L.program('遠草', G.GRASS_V(96, 13, 54, .060, .66), dim(G.GRASS_F), once), hills: L.program('山坡草', G.GRASS_V(400, 54, 175, .105, .85), clip(G.GRASS_F), once), sprig: L.program('短草', G.SPRIG_V, dim(G.GRASS_F), once), heads: L.program('山坡花', G.HEAD_V, clip(G.HEAD_F)),
  nearOnce: L.program('小圖・近草', G.ONCE_V(false), G.ONCE_F(34, 0, model ? 60 : 19, .17, 7), deep), farOnce: L.program('小圖・遠草', G.ONCE_V(false), G.ONCE_F(96, 13, 54, .42, 6), deep), hillsOnce: L.program('小圖・山坡草', G.ONCE_V(false), G.ONCE_F(400, 54, 175, .85, 6), deep), sprigOnce: L.program('小圖・短草', G.ONCE_V(true), G.ONCE_F(0), deep),
  petals: L.program('近花', G.FLOWER_V(true), clip(G.FLOWER_F(true)), foot), dots: L.program('遠花', G.FLOWER_V(false), clip(G.FLOWER_F(false)), foot),
  country: L.program('遠山', G.FAR_V, G.FAR_F), cards: L.program('遠樹', G.CARD_V, G.CARD_F), mist: L.program('薄霧', G.MIST_V, G.MIST_F), sky: L.program('天空', G.SKY_V.replace('vec4(position.xy, 0.0, 1.0)', 'vec4(position.xy, 1.0, 1.0)'), G.SKY_F), drift: L.program('飄花', G.DRIFT_V, G.DRIFT_F.replace('(2.0 + clamp(vUv.y, 0.004, 0.996)) * 0.25', 'clamp(vUv.y, 0.004, 0.996)')),
  hero: L.program('角色', `
#include <shadowmap_pars_vertex>
uniform vec4 uFrame; uniform vec3 uWalker; uniform vec3 uFace2; uniform vec3 uSun; uniform vec3 uHeroAt; varying vec2 vUv; varying vec3 vWorld; varying float vCast;
void main() {
    bool casting = projectionMatrix[3][3] > 0.5; vec2 q = position.xy; vec3 side = casting ? normalize(vec3(uSun.z, 0.0, -uSun.x)) : uFace2;
    vUv = (uFrame.xy + vec2(q.x + 0.5, 1.0 - q.y)) / uFrame.zw; vec3 mvPosition = vec3(0.0), transformedNormal = vec3(0.0, 1.0, 0.0);
    vWorld = uHeroAt + side * q.x * 2.36 + vec3(0.0, (q.y - 0.15) * 2.95, 0.0); vCast = casting ? 1.0 : 0.0;
    mvPosition = (viewMatrix * vec4(uHeroAt + vec3(0.0, 0.5, 0.0) + uSun * 0.6, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
    #include <shadowmap_vertex>
}`, `
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${G.AIR}
uniform sampler2D uHero; varying vec2 vUv; varying vec3 vWorld; varying float vCast;
void main() {
    vec4 t = texture2D(uHero, vUv); if (t.a < 0.5) discard; vec3 c = pow(t.rgb, vec3(2.2)); // 遊戲的圖原色，在樹蔭裡才跟著變暗
    gl_FragColor = vec4(inHaze(c * mix(vec3(0.42, 0.50, 0.60), vec3(1.10, 1.06, 0.98), vCast > 0.5 ? 1.0 : getShadowMask()), vWorld), 1.0);
}`, foot),
  veil: L.program('空氣', quadV, K.shafts ? far1 : far1.replace('end = min(far, 52.0)', 'end = 0.0')), high: L.program('亮部', quadV, lite ? far1.replace(/STEPS = \d+/, 'STEPS = 8').replace(/gl_FragColor = vec4\(c, 1\.0\);\s*\}$/, 'vec3 raw = texture2D(tScene, vUv).rgb; gl_FragColor = vec4(raw * smoothstep(0.92, 0.93, dot(raw, vec3(0.2126, 0.7152, 0.0722))), sum); }') : 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { vec3 c = texture2D(tDiffuse, vUv).rgb; float v = dot(c, vec3(0.2126, 0.7152, 0.0722)); gl_FragColor = vec4(c * smoothstep(0.92, 0.93, v), 1.0); }'),
  blur: L.program('暈開', quadV, `uniform sampler2D tDiffuse; uniform vec2 uStep; uniform float uWide; varying vec2 vUv; void main() { float s = uWide / 3.0, sum = 0.39894 / s; vec4 c = texture2D(tDiffuse, vUv) * sum; for (float i = 1.0; i < uWide; i += 1.0) { float w = 0.39894 * exp(-0.5 * i * i / (s * s)) / s; c += (texture2D(tDiffuse, vUv + uStep * i) + texture2D(tDiffuse, vUv - uStep * i)) * w; sum += 2.0 * w; } gl_FragColor = c / sum; }`),
  last: L.program('上螢幕', quadV, `uniform sampler2D tDiffuse; ${[0, 1, 2, 3, 4].map(i => `uniform sampler2D uGlow${i};`).join(' ')} varying vec2 vUv; ${TONE}
void main() { vec3 c = texture2D(tDiffuse, vUv).rgb; c += 0.34 * (${[1, .8, .6, .4, .2].map((f, i) => `${mix(f, 1.2 - f, .55).toFixed(4)} * texture2D(uGlow${i}, vUv).rgb`).join(' + ')}); gl_FragColor = vec4(onScreen(c, vUv), 1.0); }`),
  // 手機版：空氣＋上螢幕一次做完，少兩次整頁讀寫；林間光束在 1/4 大小算、放在暈開那張的透明度裡
  one: L.program('手機一次完成', quadV, far1.replace('end = min(far, 52.0)', 'end = 0.0').replace('sum = 0.0', 'sum = texture2D(uGlow2, vUv).a').replace(/void main\(\) \{/, `uniform sampler2D uGlow2; ${TONE}\nvoid main() {`).replace(/gl_FragColor = vec4\(c, 1\.0\);\s*\}$/, 'c += texture2D(uGlow2, vUv).rgb * 0.5; gl_FragColor = vec4(onScreen(c, vUv), 1.0); }')),
  shrink: L.program('縮回', quadV, `varying vec2 vUv; uniform sampler2D tDiffuse; uniform vec2 uFrom; uniform vec2 uTo;
void main() { vec2 at = vUv * uFrom, corner = floor(at - 0.5) + 0.5, reach = 0.9 * max(vec2(1.0), uFrom / uTo); vec3 sum = vec3(0.0); float total = 0.0;
    for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) { vec2 spot = corner + vec2(float(x), float(y)), near = max(vec2(0.0), 1.0 - abs(spot - at) / reach); near = near * near * (3.0 - 2.0 * near); float w = near.x * near.y; sum += texture2D(tDiffuse, spot / uFrom).rgb * w; total += w; }
    gl_FragColor = vec4(sum / max(total, 0.0001), 1.0); }`),
};
for (const k of ['leaf', 'wood', 'rock', 'hero']) { const [n, v, f, o] = P[k].from; P[k + 'Cast'] = L.program(n + '（投影）', v, f, { ...o, shadow: NONE, defs: (o?.defs ?? '') + (k === 'leaf' ? '\n#define QUAD' : '') }); } // 投影的葉片照舊用方卡：影子圖裡一片才十幾格，裁了邊會少一圈
if (model) P.ball = L.program('樹冠的球', 'attribute vec4 aBall; attribute vec2 aHigh; varying vec3 vN; varying vec3 vWorld; varying vec3 vP; void main() { vP = position; vec3 r = vec3(aBall.w, aHigh.x, aBall.w); vN = normalize(position / r); vWorld = aBall.xyz + position * r; gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0); }', 'uniform vec3 uSun; varying vec3 vN; varying vec3 vWorld; varying vec3 vP; void main() { vec3 n = normalize(vN); float l = smoothstep(-0.3, 0.95, dot(n, uSun)); vec3 c = mix(vec3(0.050, 0.040, 0.030), vec3(0.42, 0.34, 0.25), l); float w = min(abs(vP.x) / fwidth(vP.x), min(abs(vP.y) / fwidth(vP.y), abs(vP.z) / fwidth(vP.z))); c = mix(c, vec3(0.62, 0.55, 0.45), 0.35 * (1.0 - smoothstep(0.6, 1.4, w))); gl_FragColor = vec4(c, 1.0); }');
L.ready(); { const T = L.target(G.DICE, G.DICE, { kind: L.SINGLE }); L.pass(P.dice, T); gl.bindTexture(gl.TEXTURE_2D, T.tex); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.REPEAT); U.uDice = T.tex; gl.deleteFramebuffer(T.fb); diceSize = T.size; } // 載入時畫一次，之後只讀

/* ---------- 網格 ---------- */
const inter = (v, size, fields, div) => ({ buf: L.buffer(v), stride: size * 4, div, at: Object.fromEntries(fields.map(([n, s, o]) => [n, [s, o * 4]])) });
const leafy = n => floor(n * K.leaf), plants = growPlants(), W = plants.wood, six = new Uint16Array([0, 1, 2, 0, 2, 3]);
// 葉片的多邊形：頂點只記第幾個角；三角形先切耳朵，裡面的共用邊最短
const square = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), card = new Float32Array(Array.from({ length: HULL_N }, (_, i) => [i, 0, 0]).flat()), fanOut = (at, out = []) => { while (at.length > 2) { const next = []; for (let i = 0; i < at.length; i += 2) { next.push(at[i]); if (i + 1 < at.length) out.push(at[i], at[i + 1], at[(i + 2) % at.length]); } at = next.length < at.length ? next : []; } return out; }, leafIx = new Uint16Array(fanOut(Array.from({ length: HULL_N }, (_, i) => i)));
const leafMesh = q => Object.assign(L.mesh([inter(card, 3, [['position', 3, 0]]), inter(q.data, 20, [['aFoot', 4, 0], ['aMass', 4, 4], ['aSpray', 4, 8], ['aSkin', 4, 12], ['aPaint', 4, 16]], 1)], leafIx), { count: q.count });
const [crowns, groves, bushes] = model ? [plants.crowns, plants.groves, plants.bushes].map(leafMesh) : [], wood = L.mesh([[W.P, 3, 'position'], [W.N, 3, 'normal'], [W.F, 4, 'aFoot'], [W.S, 4, 'aStem'], [W.B, 4, 'aBark']].map(([v, n, k]) => inter(v, n, [[k, n, 0]])), W.I);
/** 枝幹照樹腳分區，看不到、照不到的區不送 */
const Ix = W.P.length / 3 > 65535 ? Uint32Array : Uint16Array, logs = model ? [] : (() => { const by = new Map(), ix = W.I, made = []; for (let i = 0; i < ix.length; i += 3) { const v = ix[i] * 4, k = floor(W.F[v] / 18) + ',' + floor(W.F[v + 2] / 18); by.has(k) ? by.get(k).push(i) : by.set(k, [i]); } for (const list of by.values()) { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], out = new Ix(list.length * 3); let at = 0; for (const i of list) for (let c = 0; c < 3; c++) { const v = ix[i + c]; out[at++] = v; for (let a = 0; a < 3; a++) { const p = W.P[v * 3 + a] + W.F[v * 4 + a]; lo[a] = min(lo[a], p); hi[a] = max(hi[a], p); } } made.push({ id: made.length, x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2, r: hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 + .6, ix: out }); } return made; })();
/** 要畫的幾區把索引接成一份，一次畫完；區沒換就不重送 */
const pile = () => { let live = new Ix(6), was = '', n = 0; const m = L.mesh(wood.parts, live, gl.DYNAMIC_DRAW); return (P, gs) => { if (model) return L.draw(P, wood); const key = gs.map(g => g.id).join(); if (key !== was) { was = key; n = gs.reduce((a, g) => a + g.ix.length, 0); gl.bindVertexArray(null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib); if (n > live.length) { live = new Ix(Math.ceil(n * 1.25)); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, live, gl.DYNAMIC_DRAW); } let at = 0; for (const g of gs) { live.set(g.ix, at); at += g.ix.length; } gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, live, 0, n); } if (n) L.draw(P, m, 1, 0, n); }; }, timber = pile();
const d0 = disc(), land = L.mesh([inter(d0.v, 3, [['position', 3, 0]])], d0.i), TUFT = [['position', 3, 0], ['aBlade', 4, 3]];
const { kinds, nooks } = layRocks(shapes, edges), mead = meadow(edges, nooks), T4 = [['aTuft', 4, 0]];
const nearAt = patch(11000, 34, rnd), farAt = patch(9000, 96, rnd);
const rim = [0, 0, 0], fan = []; for (let i = 0; i < 6; i++) { rim.push(cos(i / 6 * TAU), sin(i / 6 * TAU), 0); fan.push(0, 1 + i, 1 + (i + 1) % 6); } const heads = L.mesh([inter(new Float32Array(rim), 3, [['position', 3, 0]]), inter(mead.heads, 4, [['aSpot', 4, 0]], 1)], new Uint16Array(fan)), nHead = mead.heads.length / 4;
const F8 = flowers(), nFlower = F8.length / 8, BLOOM = [['aRoot', 4, 0], ['aForm', 4, 4]], shapeOf = c => { const s = flowerShape(c); return [inter(s.v, 5, [['position', 3, 0], ['aPart', 2, 3]]), s.i]; }, [cs, ci] = shapeOf(true), [fs, fi] = shapeOf(false), nearF = new Float32Array(700 * 8), nearPart = { buf: L.buffer(nearF, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW), stride: 32, div: 1, at: { aRoot: [4, 0], aForm: [4, 16] } }, petals = L.mesh([cs, nearPart], ci), dots = L.mesh([fs, inter(F8, 8, BLOOM, 1)], fi);
const D = distance(), country = L.mesh([inter(D.v, 10, [['position', 3, 0], ['normal', 3, 3], ['aLook', 4, 6]])], D.i), cards = L.mesh([inter(new Float32Array([-.5, 0, 0, .5, 0, 0, .5, 1, 0, -.5, 1, 0]), 3, [['position', 3, 0]]), inter(D.trees, 8, [['aSpot', 4, 0], ['aWay', 4, 4]], 1)], six), nCard = D.trees.length / 8, mist = L.mesh([inter(D.mist, 5, [['position', 3, 0], ['aSoft', 2, 3]])], D.mistI);
const gp = [], gi = []; for (let y = 0; y <= 3; y++) for (let x = 0; x <= 2; x++) { gp.push(x / 2 - .5, .5 - y / 3, 0); if (x < 2 && y < 3) { const a = y * 3 + x; gi.push(a, a + 3, a + 1, a + 3, a + 4, a + 1); } } const air = drift(rnd), nAir = lite ? 65 : 130, drifting = L.mesh([inter(new Float32Array(gp), 3, [['position', 3, 0]]), inter(air, 6, [['aSpot', 4, 0], ['aWhat', 2, 4]], 1)], new Uint16Array(gi)), person = L.mesh([inter(new Float32Array([-.5, 0, 0, .5, 0, 0, .5, 1, 0, -.5, 1, 0]), 3, [['position', 3, 0]])], six);
// 石頭：每種形狀兩級，照離鏡頭多遠選；看不到的不送
const FAT = .24; const rocks = [...kinds].map(([name, k]) => ({ name, pebble: name.startsWith('Pebble'), all: new Float32Array(k.puts.flat()), n: k.puts.length, reach: max(...k.outline), outline: k.outline, wide: name.startsWith('Near') ? .42 : name.startsWith('Great') ? .75 : .45 })).sort((a, b) => a.pebble - b.pebble), NR = rocks.length;
/** 同一級的所有石頭：頂點、索引各接成一份；seat／span＝每種的位置範圍；puts＝看得到的擺放（每顆 3 格：兩格擺放、一格第幾種和石腳寬），大石頭在前、小石子在後 */
/** 投影用的粗石頭：每 fat 米見方的點併成一點（挑最靠近中間的那個），壓扁的三角形丟掉。點還是用原本那份，只多一份索引，不用下載 */
const blunt = (q, fat) => {
  const n = q.v.length / 16, seat = new Uint16Array(q.v.buffer, q.v.byteOffset, n * 8), at = [0, 1, 2].map(k => Float32Array.from({ length: n }, (_, i) => q.lo[k] + seat[i * 8 + k] / 65535 * q.span[k])), cells = new Map();
  for (let i = 0; i < n; i++) { const key = at.map(a => floor(a[i] / fat)).join(); (cells.get(key) ?? cells.set(key, []).get(key)).push(i); }
  const to = new Uint32Array(n), out = []; for (const list of cells.values()) { const mid = at.map(a => list.reduce((s, i) => s + a[i], 0) / list.length), far = i => hypot(...at.map((a, k) => a[i] - mid[k])), one = list.reduce((a, b) => far(b) < far(a) ? b : a); for (const i of list) to[i] = one; }
  const had = new Set(); for (let i = 0; i < q.i.length; i += 3) { const t = [to[q.i[i]], to[q.i[i + 1]], to[q.i[i + 2]]]; if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue; const key = [...t].sort((a, b) => a - b).join() + (t[0] < t[1] === t[1] < t[2] || t[1] < t[2] === t[2] < t[0] ? 0 : 1); if (had.has(key)) continue; had.add(key); out.push(...t); }
  return Uint32Array.from(out);
};
const heap = stones => { const all = rocks.map(r => stones[r.name]), thin = rocks.map((r, k) => r.pebble ? new Uint32Array(0) : blunt(all[k], FAT / max(1, ...Array.from({ length: r.n }, (_, i) => r.all[i * 8 + 4])))), nv = all.reduce((a, q) => a + q.v.length / 16, 0), ni = all.reduce((a, q) => a + q.i.length, 0) + thin.reduce((a, q) => a + q.length, 0), v = new Uint8Array(nv * 16), ix = new (nv > 65535 ? Uint32Array : Uint16Array)(ni), froms = new Int32Array(NR), ns = new Int32Array(NR); let a = 0, b = 0; all.forEach((q, i) => { v.set(q.v, a * 16); froms[i] = b * ix.BYTES_PER_ELEMENT; ns[i] = q.i.length; for (let k = 0; k < q.i.length; k++) ix[b + k] = q.i[k] + a; a += q.v.length / 16; b += q.i.length; }); const ns2 = new Int32Array(NR), froms2 = new Int32Array(NR); a = 0; thin.forEach((q, i) => { froms2[i] = b * ix.BYTES_PER_ELEMENT; ns2[i] = q.length; for (let k = 0; k < q.length; k++) ix[b + k] = q[k] + a; b += q.length; a += all[i].v.length / 16; }); const most = rocks.reduce((a, r) => a + r.n, 0);
  return { m: L.mesh([{ buf: L.buffer(v), stride: 16, at: { aSeat: [4, 0, gl.UNSIGNED_SHORT, true], normal: [4, 8, B8, true], aLook: [4, 12, UB, true] } }], ix), froms, ns, froms2, ns2, seat: new Float32Array(all.flatMap(q => q.lo)), span: new Float32Array(all.flatMap(q => q.span)), live: new Float32Array(most * 12), puts: L.table(3, most, L.F32), start: new Float32Array(NR * 4), n: new Int32Array(NR), dark: new Int32Array(NR), big: 0 }; };
const heaps = model ? [] : [stonesFull && heap(stonesFull), heap(stonesLite)], lie = h => { U.uSeat = h.seat; U.uSpan = h.span; U.uPile = h.start; U.uPuts = h.puts.tex; };
function putRocks(P, pick) { for (const h of heaps) if (h) { lie(h); L.use(P); L.drawAll(P, h.m, pick ? h.ns2 : h.ns, pick ? h.froms2 : h.froms, pick ? pick(h) : h.n); } }
/** 石腳陰影：每種石頭的輪廓放進一張小表，同一圈三角形畫全部 */
const hoop = collar(), rims = L.table(32, NR, L.ONE, new Float32Array(rocks.flatMap(r => r.outline))), skirt = L.mesh([inter(hoop.v, 6, [['aWay', 2, 0], ['aRing', 4, 2]])], hoop.i); U.uRims = rims.tex; U.uWhich = [0, 0, 0, 0];
function putCollars() { for (const h of heaps) if (h) { lie(h); L.use(P.collar); L.draw(P.collar, skirt, h.big); } }
let rockAt = [1e9, 0, 0, 0, 0]; function pickRocks(cam) { let sun = null; const eye = cam.stand, turn = cam.ahead[0] * rockAt[2] + cam.ahead[1] * rockAt[3] + cam.ahead[2] * rockAt[4]; if (hypot(eye[0] - rockAt[0], eye[2] - rockAt[1]) < 1.5 && turn > .995) return; rockAt = [eye[0], eye[2], ...cam.ahead]; sun = spans().map((c, i) => sunFor(cam, ...c, suns[i])); // 影子照得到的排前面，投影時只送那幾顆
  heaps.forEach((h, k) => { if (!h) return; let n = 0; h.big = 0; rocks.forEach((r, q) => { h.start[q * 4] = n; const from = n; for (const cast of [true, false]) { for (let i = 0; i < r.n; i++) { const o = i * 8, d = hypot(r.all[o] - eye[0], r.all[o + 2] - eye[2]); if ((K.rock ? d < K.rock : false) !== !k) continue; if (r.pebble && d > (lite && !cam.arm ? 14 : 45)) continue; /* 從上往下看時 14 米正好在畫面中間，會看到它冒出來 */ if (!seen(cam, r.all[o], r.all[o + 1], r.all[o + 2], r.reach * r.all[o + 4] * 1.2 + (r.pebble ? 1.6 : 5), .1)) continue; if (sun.some(s => s.has(r.all[o], r.all[o + 1], r.all[o + 2], r.reach * r.all[o + 4] * 1.2 + 6)) !== cast) continue; h.live.set(r.all.subarray(o, o + 8), n * 12); h.live[n * 12 + 8] = q; h.live[n * 12 + 9] = r.wide; n++; } if (cast) h.dark[q] = r.pebble ? 0 : n - from; } h.n[q] = n - from; if (!r.pebble) h.big = n; }); if (n) h.puts.set(h.live, n); }); }
let nNear = 1, flowerAt = [1e9, 0]; function pickFlowers(eye) { const all = floor(nFlower * K.flowers); if (hypot(eye[0] - flowerAt[0], eye[2] - flowerAt[1]) < 1.2) return; flowerAt = [eye[0], eye[2]]; let n = 0; for (let i = 0; i < all && n < 700; i++) { const o = i * 8, x = F8[o] - eye[0], z = F8[o + 1] - eye[2], reach = 8 + (F8[o + 3] === 4 ? 9 : 0); if (x * x + z * z <= reach * reach) nearF.set(F8.subarray(o, o + 8), n++ * 8); } nNear = n; gl.bindBuffer(gl.ARRAY_BUFFER, nearPart.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, nearF, 0, n * 8); }
let balls = null; if (model) { const p = [], ix = [], A = 48, R = 24; for (let j = 0; j <= R; j++) for (let i = 0; i <= A; i++) { const a = i / A * TAU, b = j / R * Math.PI; p.push(sin(b) * cos(a), cos(b), sin(b) * sin(a)); if (i < A && j < R) { const k = j * (A + 1) + i; ix.push(k, k + 1, k + A + 1, k + 1, k + A + 2, k + A + 1); } } const m = plants.demo, q = m.masses.slice(0, 11); balls = Object.assign(L.mesh([inter(new Float32Array(p), 3, [['position', 3, 0]]), inter(new Float32Array(q.flatMap(b => [m.x + b.x, m.y + b.y, m.z + b.z, b.r, b.h, 0])), 6, [['aBall', 4, 0], ['aHigh', 2, 4]], 1)], new Uint16Array(ix)), { count: q.length }); }

// 說明圖三：挑一顆球上朝鏡頭的五張葉片卡，畫上框
let samples = null; if (model) { const d = plants.crowns.data, m = plants.demo, q = m.masses[3], out = []; for (let i = 0; i < d.length && out.length < 100; i += 20) { if (abs(d[i] - m.x) > .01 || abs(d[i + 2] - m.z) > .01 || abs(d[i + 4] - q.x) > .01 || abs(d[i + 6] - q.z) > .01) continue; const n = [d[i + 12], d[i + 13], d[i + 14]]; if (n[0] * .4 + n[2] * .75 + n[1] * .2 < .25) continue; const at = [d[i + 8], d[i + 9], d[i + 10]].map(v => v * 1.42); let far = true; for (let k = 0; k < out.length; k += 20) if (hypot(out[k + 8] - at[0], out[k + 9] - at[1], out[k + 10] - at[2]) < .95) far = false; if (far) out.push(...d.subarray(i, i + 8), ...at, .95, ...d.subarray(i + 12, i + 20)); } samples = L.mesh([inter(card, 3, [['position', 3, 0]]), inter(new Float32Array(out.concat(Array(100 - out.length).fill(0))), 20, [['aFoot', 4, 0], ['aMass', 4, 4], ['aSpray', 4, 8], ['aSkin', 4, 12], ['aPaint', 4, 16]], 1)], leafIx); }

/* ---------- 看不到的不畫 ---------- */
/** 球（中心、半徑）碰不碰得到鏡頭的視野；slack 是多留的角度（窄視角的鏡頭照比例少留），給隔幾格才重算的清單用 */
const seen = (cam, x, y, z, r, slack = 0) => { const dx = x - cam.eye[0], dy = y - cam.eye[1], dz = z - cam.eye[2], on = v => dx * v[0] + dy * v[1] + dz * v[2], d = on(cam.ahead), spare = slack * cam.slim, h = Math.tan(cam.fov * Math.PI / 360) + spare, w = h * cam.aspect + spare; return d > -r && abs(on(cam.right)) - max(0, d) * w <= r * hypot(1, w) && abs(on(cam.up)) - max(0, d) * h <= r * hypot(1, h); };
const LEAF = [['aFoot', 4, 0], ['aMass', 4, 4], ['aSpray', 4, 8], ['aSkin', 4, 12], ['aPaint', 4, 16]], cardPart = inter(card, 3, [['position', 3, 0]]), squarePart = inter(square, 3, [['position', 3, 0]]);
/** 一片葉子 20 個數（80 位元組）壓成 48：腳照舊，其餘用 16 位元整數（球心、離球心以 16 米為滿格，誤差 0.25 公釐） */
const SLIM = 48;
const i16 = v => Math.round(clamp(v, -1, 1) * 32767), slim = (d, order) => { const b = new ArrayBuffer(order.length * SLIM), f = new Float32Array(b), u = new Uint16Array(b), s = new Int16Array(b); order.forEach((i, n) => { for (let k = 0; k < 4; k++) { f[n * 12 + k] = d[i + k]; s[n * 24 + 8 + k] = i16(d[i + 4 + k] / 16); s[n * 24 + 12 + k] = i16(d[i + 8 + k] / 16); s[n * 24 + 16 + k] = i16(d[i + 12 + k]); u[n * 24 + 20 + k] = Math.round(clamp(d[i + 16 + k], 0, 1) * 65535); } }); return new Uint8Array(b); };
/** 一份會換的編號清單；set 收幾段編號，內容沒變就不重送 */
const roll = (most, part) => { const live = new Uint16Array(most), buf = L.buffer(live, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); let was = ''; return { n: 0, m: L.mesh([part, { buf, stride: 2, div: 1, at: { aLeaf: [1, 0, gl.UNSIGNED_SHORT] } }], part === squarePart ? six : leafIx), set(key, runs) { if (key === was) return; was = key; let n = 0; for (const r of runs) { live.set(r, n); n += r.length; } this.n = n; if (n) { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, live, 0, n); } } }; };
/** 樹冠：每組照八個水平方向各排一份順序（一份只有 38 KB 的編號），畫的時候挑最接近鏡頭的那份，外面的葉片先畫，裡面的就被擋掉不用算 */
const PARTS = 3, WAYS = 8, trees = [], leafs = model ? null : (() => {
  const parts = []; let base = 0; [plants.bushes, plants.crowns, plants.groves].forEach((p, k) => {
    const d = p.data.subarray(0, leafy(p.count) * 20), cell = [9, 1, 18][k], by = new Map(), all = []; for (let i = 0; i < d.length; i += 20) { all.push(i); const q = floor(d[i] / cell) + ',' + floor(d[i + 2] / cell); by.has(q) ? by.get(q).push(i) : by.set(q, [i]); }
    const ids = list => Uint16Array.from(list, i => base + i / 20);
    for (const list of by.values()) {
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], mid = i => [0, 1, 2].map(a => d[i + a] + d[i + 4 + a] + d[i + 8 + a]); for (const i of list) for (let a = 0; a < 3; a++) { const v = d[i + a] + d[i + 4 + a], r = d[i + 7] + 1; lo[a] = min(lo[a], v - r); hi[a] = max(hi[a], v + r); }
      const ways = []; for (let w = 0; w < WAYS; w++) { const c = cos(w / WAYS * TAU), s = sin(w / WAYS * TAU), far = new Map(list.map(i => { const m = mid(i); return [i, m[0] * c + m[2] * s]; })); ways.push(ids(list.slice().sort((a, b) => far.get(b) - far.get(a)))); }
      trees.push({ id: trees.length, x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2, r: hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2, ways, dark: ids(list.filter(i => d[i + 19] <= .40)) }); // 影子只畫四成的葉片，其餘不送
    }
    parts.push(slim(d, all)); base += all.length;
  });
  const data = new Uint8Array(512 * SLIM * Math.ceil(base / 512)); let at = 0; for (const p of parts) { data.set(p, at); at += p.length; } U.uLeafs = L.table(1536, data.length / 512 / SLIM, L.U32, new Uint32Array(data.buffer)).tex; return { lit: roll(base, cardPart), dark: Array.from({ length: PARTS }, () => roll(base, squarePart)) };
})();
/** 看得到的樹由近到遠，一次畫完 */
function canopy(cam) { const on = []; for (const t of trees) if (seen(cam, t.x, t.y, t.z, t.r)) { const dx = cam.eye[0] - t.x, dz = cam.eye[2] - t.z; t.far = hypot(dx, cam.eye[1] - t.y, dz) - t.r * .5; t.way = Math.round((atan2(dz, dx) / TAU + 1) * WAYS) % WAYS; on.push(t); } on.sort((a, b) => a.far - b.far); leafs.lit.set(on.map(t => t.id * WAYS + t.way).join(), on.map(t => t.ways[t.way])); L.draw(P.leaf, leafs.lit.m, leafs.lit.n); }
/* 草：鏡頭走超過 1 米或轉超過 3 度才重挑一次，只留看得到、長得出來的草叢，一種草一次畫完 */
const ground = (() => { const c = new OffscreenCanvas(512, 512).getContext('2d', { willReadFrequently: true }); c.drawImage(cover, 0, 0); return c.getImageData(0, 0, 512, 512).data; })();
/** 半徑 r 米內有沒有可能長草（土超過 0.63 就一定不長），先算好整張 */
const fertile = r => { const n = Math.ceil(r * 4) + 1, a = new Uint8Array(512 * 512), b = new Uint8Array(512 * 512); for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { let v = 0; for (let k = max(0, x - n); k <= min(511, x + n); k++) if (ground[(y * 512 + k) * 4] < .63 * 255 + 1) { v = 1; break; } a[y * 512 + x] = v; } for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { let v = 0; for (let k = max(0, y - n); k <= min(511, y + n); k++) if (a[k * 512 + x]) { v = 1; break; } b[y * 512 + x] = v; } return (x, z) => { const i = floor(x * 4 + 256), j = floor(z * 4 + 256); return max(abs(x), abs(z)) > 53 ? 1 : b[j * 512 + i]; }; };
/** span：跟著人環繞的方塊邊長（0＝固定不動）；from、to：離鏡頭幾米內外才長 */
const cell = { buf: L.buffer(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0])), stride: 12, at: { position: [3, 0] } }; let rows = 0;
const herd = (P, once, blade, rise, wide, data, size, fields, count, o) => { const t = tuft(blade, rise, wide), many = o.each ?? blade, slot = [rows, many], live = new Float32Array(count * size), whole = [inter(t.v, 7, TUFT)], lists = [0, 1].map(() => { const part = { buf: L.buffer(live, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW), stride: size * 4, div: 1, at: Object.fromEntries(fields.map(([n, c, q]) => [n, [c, q * 4]])) }; return { buf: part.buf, n: 0, cells: L.mesh([cell, part], six), m: L.mesh([...whole, part], t.i) }; }); rows += Math.ceil(count / floor(G.ONCE_WIDE / many)); return { P, once, slot, data, size, count, live, lists, now: lists[0], wide, ...o, soil: o.soil ? fertile(wide) : null }; };
// near、sprig 各分遠近兩份：遠的一片少一段，頂點少三到四成（split：離鏡頭幾米分界）
const herds = { near: herd(P.near, P.nearOnce, 7, 3, .17, nearAt, 4, T4, K.near, { span: 34, from: 0, to: model ? 60 : 19, tall: .7, soil: true, split: [0, 10] }), near2: herd(P.near, P.nearOnce, 7, 2, .17, nearAt, 4, T4, K.near, { span: 34, from: 0, to: model ? 60 : 19, tall: .7, soil: true, split: [10, 1e9] }), far: herd(P.far, P.farOnce, 6, 1, .42, farAt, 4, T4, K.far, { span: 96, from: 6, to: 54, tall: .8, soil: true }), hills: herd(P.hills, P.hillsOnce, 6, 1, .85, mead.hills, 4, T4, floor(6500 * K.hills), { span: 0, from: 35, to: 175, tall: 1, soil: true }), sprig: herd(P.sprig, P.sprigOnce, 7, 2, 1, mead.sprigs, 7, [['aSpot', 4, 0], ['aForm', 3, 4]], mead.sprigs.length / 7, { span: 0, from: 0, to: 0, tall: .4, soil: false, each: 1, split: [0, 10] }), sprig2: herd(P.sprig, P.sprigOnce, 7, 1, 1, mead.sprigs, 7, [['aSpot', 4, 0], ['aForm', 3, 4]], mead.sprigs.length / 7, { span: 0, from: 0, to: 0, tall: .4, soil: false, each: 1, split: [10, 1e9] }) };
/** 兩張輪流：寫這一張時，上一格還在讀另一張，不會互相擋。畫好當格就讀（試過改讀上一格的，實機每格反而慢 4 毫秒） */
const onceMaps = [0, 1].map(() => L.target(G.ONCE_WIDE, rows)); U.uRows = rows; U.uSlot = [0, 1];
function onceOver() { const onceMap = onceMaps.reverse()[0]; U.uOnce = onceMap.tex; gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); L.into(onceMap); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]); for (const h of Object.values(herds)) if (h.now.n) { U.uSlot = h.slot; L.use(h.once); L.draw(h.once, h.now.cells, h.now.n); } gl.enable(gl.DEPTH_TEST); }
/** 挑草：走超過半米或轉超過 2 度就重挑。一趟約兩萬叢拆成四格做，全部挑完才一起換上；轉得快的時候照轉速先看「換上來之後」的方向。
 *  轉太急、跳太遠，手上那份蓋不住了，就當格挑完 */
const STEP = 1, SPLIT = 4, flocks = [[herds.near, herds.near2], [herds.far], [herds.hills], [herds.sprig, herds.sprig2]], flock = flocks.reduce((a, [h]) => a + h.count, 0); let grass = null, reap = null, lastCam = null, looked = 0;
/** 鏡頭照轉速再轉 n 格會看哪裡；隔著人看的鏡頭（arm）是繞著人轉，不是原地轉 */
const swing = (cam, d, n) => { const a = d * n, c = cos(a), s = sin(a), spin = v => [v[0] * c + v[2] * s, v[1], v[2] * c - v[0] * s]; const ahead = spin(cam.ahead), go = (p, far) => far ? p.map((v, k) => v + (cam.ahead[k] - ahead[k]) * far) : p; return { ...cam, eye: go(cam.eye, cam.arm), stand: go(cam.stand, cam.arm - cam.back), ahead, right: spin(cam.right), up: spin(cam.up) }; };
function* reaping(cam, r) {
  const e = cam.stand, mx = U.uMid[0], mz = U.uMid[2]; let left = r.pace;
  for (const pair of flocks) {
    const [h] = pair, { data: d, size, span } = h, slack = STEP + h.wide + .6, ns = pair.map(() => 0); let x, z;
    const on = (x, z, y, to) => { if (h.soil && !h.soil(x, z)) return false; let at; return r.eyes.some(c => { const g = hypot(x - c.stand[0], z - c.stand[2]); return g < to + slack && g > h.from - slack && seen(c, x, at ??= (y ?? landHeight(x, z)) + h.tall / 2, z, slack + h.tall / 2, .1); }); };
    for (let i = 0; i < h.count; i++) {
      if (!left--) { yield; left = r.pace - 1; } looked++; const o = i * size; let ok;
      if (size === 7) ok = on(x = d[o], z = d[o + 2], d[o + 1], 58 * max(1, abs(d[o + 4]) * 4.5)); else if (!span) ok = on(x = d[o], z = d[o + 1], undefined, h.to);
      else { x = d[o] + floor((mx - d[o]) / span + .5) * span; z = d[o + 1] + floor((mz - d[o + 1]) / span + .5) * span; const ex = abs(x - mx) > span / 2 - STEP ? x - Math.sign(x - mx) * span : x, ez = abs(z - mz) > span / 2 - STEP ? z - Math.sign(z - mz) * span : z; ok = on(x, z, undefined, h.to) || (ex !== x && on(ex, z, undefined, h.to)) || (ez !== z && (on(x, ez, undefined, h.to) || (ex !== x && on(ex, ez, undefined, h.to)))); } // 快要繞到對面的，兩頭都看
      if (!ok) continue; const w = pair.length > 1 && hypot(x - e[0], z - e[2], cam.arm ? e[1] - U.uHeroAt[1] : 0) >= pair[1].split[0] ? 1 : 0, live = pair[w].live; let n = ns[w]++ * size; for (let k = 0; k < size; k++) live[n + k] = d[o + k];
    }
    r.ns.push([pair, ns]);
  }
}
const angle = (a, b) => Math.acos(clamp(a.ahead[0] * b.ahead[0] + a.ahead[1] * b.ahead[1] + a.ahead[2] * b.ahead[2], -1, 1));
function pickGrass(cam) {
  const e = cam.stand, yaw = v => atan2(v[0], v[2]), turn = lastCam ? Math.asin(clamp(sin(yaw(cam.ahead) - yaw(lastCam.ahead)), -1, 1)) : 0, quick = abs(turn) > .004, far = ({ eyes: [{ stand: a }, { stand: b } = { stand: a }] }) => { const x = b[0] - a[0], z = b[2] - a[2], k = clamp(((e[0] - a[0]) * x + (e[2] - a[2]) * z) / (x * x + z * z || 1), 0, 1); return hypot(e[0] - a[0] - x * k, e[2] - a[2] - z * k); }; lastCam = cam;
  const apart = ({ eyes: [a, b = a] }) => (angle(a, cam) + angle(b, cam) - angle(a, b)) / 2; // 兩個方向之間都算蓋得住，只算超出去的角度
  const lost = !grass || far(grass) > STEP || apart(grass) > .09; if (lost) reap = null; if (!reap && !lost && grass.eyes.length === 1 && !quick && far(grass) < STEP / 2 && apart(grass) < .035) return;
  if (!reap) { reap = { eyes: quick ? [lost ? cam : swing(cam, turn, SPLIT), swing(cam, turn, SPLIT * 2)] : [cam], pace: lost ? 1e9 : Math.ceil(flock / SPLIT), ns: [] }; reap.go = reaping(cam, reap); }
  if (!reap.done && !(reap.done = reap.go.next().done)) return; if (job && !lost && !quick) return; // 影子正在分格重畫就等它畫完，不擠在同一格上傳
  for (const [pair, ns] of reap.ns) pair.forEach((h, i) => { const l = h.now = h.lists.find(l => l !== h.now); l.n = ns[i]; if (l.n) { gl.bindBuffer(gl.ARRAY_BUFFER, l.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, h.live, 0, l.n * h.size); } }); grass = reap; reap = null;
}
const mow = h => { const l = h.now; if (l.n) { U.uSlot = h.slot; L.use(h.P); L.draw(h.P, l.m, l.n); } };

/* ---------- 影子 ---------- */
/** 地面的影子先算好：影子圖每次換新，就把鏡頭看得到的那塊地的柔影子算進一張小圖，地面每點從讀 6 次變讀 1 次。
 *  範圍照地面的格子對齊，走路時不會抖；太遠裝不下、或還沒算到的地方，地面自己現算 */
const plotMap = PLOT ? L.target(PLOT, PLOT, { kind: L.SINGLE }) : null; Object.assign(U, { uPlot: plotMap?.tex, uPlotAt: [0, 0, 1], uPlotIn: [0, 0, 0, 0] });
function layShade(cam) {
  const wide = PLOT * GRAIN, t = Math.tan(cam.fov * Math.PI / 360), y = landHeight(U.uMid[0], U.uMid[2]) - cam.eye[1]; let box;
  for (let far = K.reach; ; far *= .85) { // 四個角看出去碰到地面的地方；看到天邊的收在 far 米，裝不下就再收近一點
    const at = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const d = [0, 1, 2].map(k => cam.ahead[k] + cam.right[k] * a * t * cam.aspect + cam.up[k] * b * t), k = min(d[1] < 0 ? y / d[1] : 1e9, (far + cam.back) / hypot(d[0], d[2])); return [cam.eye[0] + d[0] * k, cam.eye[2] + d[2] * k]; });
    box = [0, 1].map(k => [min(...at.map(p => p[k])) - 1, max(...at.map(p => p[k])) + 1]); if (max(...box.map(([a, b]) => b - a)) < wide - GRAIN * 2) break;
  }
  const [x, z] = box.map(([a]) => floor(a / GRAIN)), [w, h] = [x, z].map((a, k) => Math.ceil(box[k][1] / GRAIN) - a), into = n => [(x + n) * GRAIN, (z + n) * GRAIN, (x + w - n) * GRAIN, (z + h - n) * GRAIN];
  gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); L.into(plotMap); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]); gl.viewport(0, 0, w, h); U.uPlotAt = [x * GRAIN, z * GRAIN, 1 / wide]; U.uPlotIn = into(0); L.use(P.plot); L.draw(P.plot, L.tri, 1); U.uPlotIn = into(1); gl.enable(gl.DEPTH_TEST); laidCells = w * h;
}
let laidCells = 0;
/** 地面的花色先畫好：切成 3 米見方的小塊，每塊只畫一次，鏡頭走到新地方才補，一格最多補一塊；還沒補到的地面自己現算。
 *  只有整個畫面遠近差不多的俯角鏡頭才用；貼著地面看的鏡頭，近處和遠處要的粗細差太多，照舊現算 */
const { use: PU, grain: PG, wide: PW } = G.PAVE, CELL = PU * PG, SHEETS = 48; let sheets = null, spots = new Map(), sharp = 0, paves = 0, short = 0, made1 = 0; Object.assign(U, { uPave: null, uPaved: new Float32Array(PW * PW).fill(-1), uPaveAt: [0, 0, 0], uPaveOne: [0, 0, 0] });
function pave(cam) {
  U.uPaveAt[2] = 0; if (!PLOT) return; const t = Math.tan(cam.fov * Math.PI / 360), y = landHeight(U.uHeroAt[0], U.uHeroAt[2]) - cam.eye[1], dot = 2 * t / S.scene.h;
  const hits = [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const d = [0, 1, 2].map(k => cam.ahead[k] + cam.right[k] * a * t * cam.aspect + cam.up[k] * b * t), k = d[1] < -.05 ? y / d[1] : 1e9; return { x: cam.eye[0] + d[0] * k, z: cam.eye[2] + d[2] * k, sees: dot * k * hypot(...d) / -d[1] / 2 }; }), all = hits.map(h => h.sees), [mid, ...quad] = hits;
  if (max(...all) > min(...all) * 2 || PG / 2 / mid.sees > 1.1 || PG / 2 / mid.sees < .5 || quad.some(h => hypot(h.x - cam.stand[0], h.z - cam.stand[2], cam.eye[1] + y - cam.stand[1]) > 32)) return;
  if (abs(mid.sees / sharp - 1) > .12) { sharp = mid.sees; spots.clear(); } if (!sheets) { sheets = L.stack(G.PAVE.size, SHEETS); U.uPave = sheets.tex; }
  // 四邊形各邊往外推，碰得到的小塊都要；看得到的排前面，再來是快要看到的
  const turn = Math.sign((quad[1].x - quad[0].x) * (quad[2].z - quad[1].z) - (quad[1].z - quad[0].z) * (quad[2].x - quad[1].x)), out = (x, z) => max(...quad.map((a, i) => { const b = quad[(i + 1) % 4], ex = b.x - a.x, ez = b.z - a.z; return ((x - a.x) * ez - (z - a.z) * ex) * turn / hypot(ex, ez); })), want = [];
  const [x0, z0] = ['x', 'z'].map(k => floor((min(...quad.map(q => q[k])) - 1) / CELL)); for (let j = 0; j < PW; j++) for (let i = 0; i < PW; i++) { const o = out((x0 + i + .5) * CELL, (z0 + j + .5) * CELL) - CELL * .7072; if (o < 1) want.push({ x: x0 + i, z: z0 + j, o, at: i + j * PW }); }
  want.sort((a, b) => a.o - b.o).splice(SHEETS); paves++; const lack = []; for (const w of want) { w.key = w.x + ',' + w.z; const s = spots.get(w.key); if (s) s.used = paves; else lack.push(w); }
  const seen1 = want.filter(w => w.o < 0).length, blank = lack.filter(w => w.o < 0).length; let left = blank > seen1 / 2 ? 1e9 : 1; if (lack.length) { gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); }
  for (const w of lack) { if (!left--) break; let n = spots.size; if (n >= SHEETS) { let old = null; for (const [k, s] of spots) if (s.used < paves && (!old || s.used < old[1].used)) old = [k, s]; if (!old) break; spots.delete(old[0]); n = old[1].n; } spots.set(w.key, { n, used: paves }); L.into(sheets.each[n]); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]); made1++; U.uPaveOne = [w.x, w.z, sharp]; L.use(P.pave); L.draw(P.pave, L.tri, 1); }
  short = 0; U.uPaved.fill(-1); for (const w of want) { const s = spots.get(w.key); if (s) U.uPaved[w.at] = s.n; else if (w.o < 0) short++; } U.uPaveAt = [x0, z0, 1]; gl.enable(gl.DEPTH_TEST);
}
const pair = () => Array.from({ length: K.cascades }, () => L.shadowMap(K.shadow)); let suns = pair(), back = pair(); const SZ = SUN, SX = norm(cross([0, 1, 0], SZ)), SY = cross(SZ, SX); const hang = () => { U.uDeep0 = U.uShade0 = suns[0].tex; U.uDeep1 = U.uShade1 = suns.at(-1).tex; }; hang(); U.uSun0 = U.uSun1 = U.uSunMan = new Float32Array(16); const manSuns = [L.shadowMap(MAN), L.shadowMap(MAN)]; U.uShadeMan = U.uDeepMan = manSuns[0].tex;
const BIAS = new Float32Array([.5, 0, 0, 0, 0, .5, 0, 0, 0, 0, .5, 0, .5, .5, .5, 1]);
/** 一段視野的外接球；照影子貼圖的格子對齊，走路時影子邊不會抖 */
function sunFor(cam, a, b, map, loose = 0, push = [0, 0, 0]) {
  a += cam.back; b += cam.back;
  const t = Math.tan(cam.fov * Math.PI / 360), k2 = t * t * (1 + cam.aspect * cam.aspect), z = min(b, (a + b) / 2 * (1 + k2)), r = Math.ceil(max(hypot(z - a, a * sqrt(k2)), hypot(b - z, b * sqrt(k2))) * 8) / 8 + loose, c = [0, 1, 2].map(i => cam.eye[i] + cam.ahead[i] * z + push[i]), s = 2 * r / map.w, q = v => c[0] * v[0] + c[1] * v[1] + c[2] * v[2], x = Math.round(q(SX) / s) * s, y = Math.round(q(SY) / s) * s, w = q(SZ), e = [0, 1, 2].map(i => SX[i] * x + SY[i] * y + SZ[i] * w), view = viewOf(SX, SY, SZ, e), proj = box(r, -r - 30, r + 10); return { view, proj, m: mul4(BIAS, mul4(proj, view)), r, has: (x, y, z, R) => { const d = [x - e[0], y - e[1], z - e[2]], on = v => abs(d[0] * v[0] + d[1] * v[1] + d[2] * v[2]); return on(SX) < r + R && on(SY) < r + R; }, texel: 1 / map.w, x, y, c, size: s };
}
const spans = () => K.cascades === 1 ? [[.1, K.reach]] : [[.1, 5.9], [5.9, K.reach]];
/** 景物的影子：鏡頭看的中心跑掉半米，或過了 0.1 秒（樹葉在晃）就重畫一張。重畫分三格做，畫在背面那張，畫完才換上來；照鏡頭正在移動的速度，先對準「換上來之後那幾格」的中間。
 *  範圍多留 1 米。突然跳開 3 米以上（瞬移、急轉）就不分格，當格畫完 */
const LOOSE = 1, SWAY = .1, JUMP = 3; let laidOf = null, dusk = null, dusks = 0, job = null, wasAt = null; const fresh = () => { dusk = job = null; };
const begin = (map, s, clean = true) => { L.into(map); if (clean) gl.clear(gl.DEPTH_BUFFER_BIT); U.viewMatrix = s.view; U.projectionMatrix = s.proj; };
/** 會投影的東西照頂點數分成三堆，差不多重 */
function share(s) {
  const heavy = []; for (const t of trees) if (s.has(t.x, t.y, t.z, t.r)) heavy.push({ t, w: t.dark.length * 4 }); for (const g of logs) if (s.has(g.x, g.y, g.z, g.r)) heavy.push({ g, w: g.ix.length * .35 }); heaps.forEach((h, k) => h && h.dark.forEach((n, q) => { if (n) heavy.push({ k, q, w: h.ns2[q] * n * .18 }); }));
  const all = heavy.reduce((a, o) => a + o.w, 0), out = Array.from({ length: PARTS }, () => ({ trees: [], logs: [], rocks: heaps.map(() => new Set()) })); let at = 0; for (const o of heavy) { const p = out[min(PARTS - 1, floor((at + o.w / 2) / all * PARTS))]; at += o.w; o.t ? p.trees.push(o.t) : o.g ? p.logs.push(o.g) : p.rocks[o.k].add(o.q); } return out;
}
const darkLogs = Array.from({ length: PARTS }, pile);
function castPart(job, k) {
  const time = U.uTime; U.uTime = job.time; job.made.forEach((s, i) => {
    const p = (job.parts[i] ??= model ? null : share(s))?.[k]; if (model && k) return; begin(back[i], s, !k); gl.disable(gl.CULL_FACE);
    if (model) { L.use(P.leafCast); for (const p of [plants.crowns, plants.groves, plants.bushes]) L.draw(P.leafCast, p.cast ??= L.mesh([squarePart, { buf: L.buffer(p.data), stride: 80, div: 1, at: Object.fromEntries(LEAF.map(([f, c, q]) => [f, [c, q * 4]])) }], six), p.count); }
    else if (p.trees.length) { const r = leafs.dark[k]; r.set(p.trees.map(t => t.id).join(), p.trees.map(t => t.dark)); L.use(P.leafCast); L.draw(P.leafCast, r.m, r.n); }
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); if (model || p.logs.length) { L.use(P.woodCast); darkLogs[k](P.woodCast, p?.logs); } if (p?.rocks.some(q => q.size)) putRocks(P.rockCast, h => h.dark.map((n, q) => p.rocks[heaps.indexOf(h)].has(q) ? n : 0));
  }); U.uTime = time;
}
function shadows(cam, time) {
  gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2);
  const now = spans().map((c, i) => sunFor(cam, ...c, suns[i], LOOSE)), off = made => max(...now.map((s, i) => max(abs(s.x - made[i].x), abs(s.y - made[i].y)))), move = now.map((s, i) => s.c.map((v, k) => wasAt ? v - wasAt[i][k] : 0)); wasAt = now.map(s => s.c);
  const whole = !dusk || time < dusk.time || off(dusk.made) > JUMP; if (whole) job = null; // 沒有舊的可以頂，或差太遠：當格畫完
  if (!job && (whole || time - dusk.time >= SWAY || off(dusk.made) > LOOSE / 2)) job = { time, k: 0, parts: [], made: whole ? now : spans().map((c, i) => sunFor(cam, ...c, suns[i], LOOSE, move[i].map(v => v * PARTS * 1.5))) };
  if (job) { do castPart(job, job.k++); while (whole && job.k < PARTS); if (job.k === PARTS) { [suns, back] = [back, suns]; hang(); dusk = job; job = null; dusks++; } }
  if (!still) { // 角色每格畫，一格的大小和景物那張一樣，邊緣才一樣柔
    const s = dusk.made.at(-1).size, at = [0, 1, 2].map(i => U.uHeroAt[i] + [0, 1, 0][i]), on = v => at[0] * v[0] + at[1] * v[1] + at[2] * v[2], x = Math.round(on(SX) / s) * s, y = Math.round(on(SY) / s) * s, w = on(SZ), r = MAN / 2 * s, view = viewOf(SX, SY, SZ, [0, 1, 2].map(i => SX[i] * x + SY[i] * y + SZ[i] * w)), proj = box(r, -r - 30, r + 10);
    const [manSun] = manSuns.reverse(); U.uShadeMan = U.uDeepMan = manSun.tex; begin(manSun, { view, proj }); gl.disable(gl.CULL_FACE); L.use(P.heroCast); L.draw(P.heroCast, person); U.uSunMan = mul4(BIAS, mul4(proj, view));
  }
  gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.disable(gl.POLYGON_OFFSET_FILL); const made = dusk.made; U.uSun1 = made.at(-1).m; U.uSun0 = made[0].m; U.uSplit = [...cam.ahead.map(v => v / 5.9), -(cam.ahead[0] * cam.stand[0] + cam.ahead[1] * cam.stand[1] + cam.ahead[2] * cam.stand[2]) / 5.9]; U.uTexel = [K.cascades === 1 ? 0 : made[0].texel, made.at(-1).texel]; if (PLOT && laidOf !== dusk) { laidOf = dusk; layShade(cam); }
}

/* ---------- 畫一格 ---------- */
let S = null; function sizes() {
  const w = innerWidth, h = innerHeight, dpr = devicePixelRatio, out = min(lite ? 1.6 : 2, dpr), W0 = Math.round(w * out), H0 = Math.round(h * out); if (S && S.w === W0 && S.h === H0) return; for (const k of ['scene', 'veil', 'tone']) L.drop(S?.[k]); for (const g of S?.glow ?? []) g.forEach(L.drop);
  canvas.width = W0; canvas.height = H0; const fine = K.fine && max(K.fine, out), fw = K.fine ? Math.round(w * fine) : W0, fh = K.fine ? Math.round(h * fine) : H0; S = { w: W0, h: H0, scene: L.target(fw, fh, { kind: lite ? L.SLIM : L.HALF, depth: true, samples: K.samples }), glow: [] }; if (!lite) { S.veil = L.target(fw, fh); S.tone = L.target(fw, fh, { kind: L.BYTE }); }
  let x = Math.round(fw / (lite ? 4 : 2)), y = Math.round(fh / (lite ? 4 : 2)); for (let i = 0; i < (lite ? 1 : 5); i++) { S.glow.push([L.target(x, y), L.target(x, y)]); x = max(1, Math.round(x / 2)); y = max(1, Math.round(y / 2)); }
}
const vec = { uEye: 1, uRight: 1, uUp: 1, uAhead: 1 };
U.uCrowns = new Float32Array(TREES.flatMap(t => { const s = [[5.3, 3.5], [5.3, 3.5], [5.3, 3.4], [4.9, 2.2], [5.6, 2], [5.2, 1.9]][t.kind]; return [t.x, s[0] * t.size, t.z, s[1] * t.size]; }));
U.uStep = [0, 0]; U.uWide = 0; U.uFrame = [0, 0, 9, 8]; U.uFace2 = [1, 0, 0]; U.uHeroAt = [0, 0, 0]; U.uAir = 1; U.uDrift = [0, 0]; U.uRange = [.1, 480]; U.uFrom = [1, 1]; U.uTo = [1, 1];
function frame(cam, time) {
  sizes(); L.stats.draws = L.stats.tris = 0; L.stats.by = {}; const T = S.scene, high = Math.tan(cam.fov * Math.PI / 360), scale = T.h / S.h;
  Object.assign(U, { uTime: time, uMid: [cam.stand[0] + cam.flat[0] * (model ? 19 : 11), 0, cam.stand[2] + cam.flat[2] * (model ? 19 : 11)], cameraPosition: cam.eye, uStand: cam.stand, uBack: cam.back, uRange: [.1 + cam.back / 2, 480 + cam.back], uFine: max(0, Math.log2((lite ? 11.25 : 22.5) / (T.h / 2 / high * Math.PI / 180)) - .25), uEye: cam.eye, uRight: cam.right.map(v => v * high * cam.aspect), uUp: cam.up.map(v => v * high), uAhead: cam.ahead, uDrift: [-810.8 - 2.8 * time, -853.1 - 1.1 * time] });
  pickRocks(cam); pickFlowers(cam.stand); pickGrass(cam); shadows(cam, time); onceOver(); pave(cam);
  U.viewMatrix = viewOf(cam.right, cam.up, cam.ahead.map(v => -v), cam.eye); U.projectionMatrix = lens(cam.fov, cam.aspect, ...U.uRange);
  L.into(T, true); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); gl.clearColor(...(model ? [.0425, .0425, .0425] : [.62, .85, .95]), 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const put = (p, m, n) => { L.use(p); L.draw(p, m, n); }; gl.disable(gl.CULL_FACE);
  put(P.hero, person, still ? 0 : 1);
  if (!model) { L.use(P.leaf); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); canopy(cam); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); }
  else { L.use(P.leaf); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); L.draw(P.leaf, bushes, bushes.count); U.uGhost = 1; gl.depthMask(false); put(P.leaf, crowns, crowns.count); gl.depthMask(true); U.uGhost = 0; gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); put(P.ball, balls, balls.count); U.uGhost = 2; put(P.leaf, samples, 5); U.uGhost = 0; }
  mow(herds.near); mow(herds.near2); mow(herds.sprig); mow(herds.sprig2); put(P.petals, petals, nNear); put(P.dots, dots, floor(nFlower * K.flowers)); mow(herds.far); if (!model) { mow(herds.hills); put(P.heads, heads, floor(nHead * K.hills)); }
  gl.enable(gl.CULL_FACE); L.use(P.wood); timber(P.wood, logs.filter(g => seen(cam, g.x, g.y, g.z, g.r))); if (!model) { putRocks(P.rock); } put(P.land, land, 1);
  if (!model) { put(P.country, country, 1); gl.disable(gl.CULL_FACE); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); put(P.cards, cards, floor(nCard * K.trees)); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.depthMask(false); put(P.sky, L.tri, 1); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); put(P.mist, mist, 1); }
  gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.CULL_FACE); if (!model) { putCollars(); }
  gl.disable(gl.CULL_FACE); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); if (!model) put(P.drift, drifting, nAir); gl.disable(gl.BLEND); L.resolve(T); gl.disable(gl.DEPTH_TEST);
  // 後製
  U.tScene = T.tex; U.tDepth = T.depth; let src = T; U.uAir = 1; if (!lite) { U.uAir = model ? 0 : 1; L.pass(P.veil, S.veil); src = S.veil; }
  U.tDiffuse = src.tex; L.pass(P.high, S.glow[0][0]); S.glow.forEach(([a, b], i) => { if (i) U.tDiffuse = S.glow[i - 1][0].tex; else U.tDiffuse = a.tex; U.uWide = lite ? 9 : [6, 10, 14, 18, 22][i]; U.uStep = [1 / a.w, 0]; L.pass(P.blur, b); U.tDiffuse = b.tex; U.uStep = [0, 1 / a.h]; L.pass(P.blur, a); U['uGlow' + i] = a.tex; });
  if (lite) { U.uGlow2 = S.glow[0][0].tex; U.uAir = 1; L.pass(P.one, null); } else { U.tDiffuse = src.tex; L.pass(P.last, S.tone); U.tDiffuse = S.tone.tex; U.uFrom = [T.w, T.h]; U.uTo = [S.w, S.h]; L.pass(P.shrink, null); }
}

/* ---------- 鏡頭與走路 ---------- */
/** 遊戲的鏡頭離人很遠、視角很窄。草長到多遠、影子到多遠、霧多濃，都改從「站位」算：在鏡頭和人（離鏡頭 arm 米）之間，用 50 度視角看人會一樣大的地方。
 *  真的投影、看不看得到、朝向還是照真的鏡頭。視角 50 度時站位就是鏡頭，畫面不變 */
const standOff = (cam, arm) => { const slim = Math.tan(cam.fov * Math.PI / 360) / Math.tan(25 * Math.PI / 180), back = arm * (1 - slim); return back > .01 ? { ...cam, arm, back, slim, stand: cam.eye.map((v, k) => v + cam.ahead[k] * back) } : { ...cam, arm }; };
const lookFrom = (x, y, z, yaw, pitch, fov = 50) => { const cp = cos(pitch), ahead = [-sin(yaw) * cp, sin(pitch), -cos(yaw) * cp], right = [cos(yaw), 0, -sin(yaw)]; return { eye: [x, y, z], stand: [x, y, z], back: 0, arm: 0, slim: 1, ahead, right, up: cross(right, ahead), flat: [-sin(yaw), 0, -cos(yaw)], fov, aspect: innerWidth / max(1, innerHeight), yaw }; };
const PLACES = { path: [-2, 1.4, -22, 0, .10], gold: [-9, 1.2, -8, -.6, .08], flowers: [-3.2, .9, 14, -.12, .07], boulder: [9, 1.4, -12, .35, .08], clearing: [-14, 1.5, 6, -1.2, .05], first: [.4, 3.9, 19, .06, -.045] };
if (model) { const m = plants.demo, y = .62, D = 19.4, R = 3.9; U.uClip = [m.x, m.z, 8]; PLACES.leaves = [m.x + sin(y) * D - cos(y) * R, 5.2, m.z + cos(y) * D + sin(y) * R, y, -.085, 38]; }
const man = { x: .3, z: 12.5, dir: 0, go: 0, step: 0, yaw: .06, pitch: -.16 }, keys = new Set(), stick = { on: false, x: 0, y: 0 }; Object.assign(man, { x: +(Q.get('x') ?? man.x), z: +(Q.get('z') ?? man.z), yaw: +(Q.get('yaw') ?? man.yaw) });
addEventListener('keydown', e => keys.add(e.code)); addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
const zone = document.getElementById('stick'), knob = zone.firstElementChild, moveStick = e => { const r = zone.getBoundingClientRect(), x = e.clientX - r.left - 60, y = e.clientY - r.top - 60, d = hypot(x, y) || 1, k = min(1, 38 / d); stick.x = x * k / 38; stick.y = y * k / 38; knob.style.transform = `translate(${x * k}px,${y * k}px)`; };
zone.addEventListener('pointerdown', e => { zone.setPointerCapture(e.pointerId); stick.on = true; zone.classList.add('on'); moveStick(e); }); zone.addEventListener('pointermove', e => stick.on && moveStick(e)); for (const n of ['pointerup', 'pointercancel']) zone.addEventListener(n, () => { stick.on = false; stick.x = stick.y = 0; knob.style.transform = ''; zone.classList.remove('on'); });
let drag = null; canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); drag = [e.clientX, e.clientY]; }); canvas.addEventListener('pointermove', e => { if (!drag) return; const k = 2.6 / max(300, innerHeight); man.yaw -= (e.clientX - drag[0]) * k; man.pitch = clamp(man.pitch - (e.clientY - drag[1]) * k, -.75, .30); drag = [e.clientX, e.clientY]; }); for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, () => { drag = null; });
/** ?cam=離人幾米,往下幾度,視角幾度：換成別的鏡頭來量（遊戲平常是 62.5,50,15） */
const EYE = Q.get('cam')?.split(',').map(Number);
const held = (...k) => k.some(c => keys.has(c)) ? 1 : 0;
function walk(dt) {
  let x = stick.x + held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft'), y = -stick.y + held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown'); const n = hypot(x, y); man.go = n > .15 ? min(1, n) : 0;
  if (man.go) { x /= n; y /= n; const v = 3.4 * man.go, s = sin(man.yaw), c = cos(man.yaw), dx = -s * y + c * x, dz = -c * y - s * x; man.x += dx * v * dt; man.z += dz * v * dt; man.dir = atan2(dx, dz); man.step += dt * v * 3.1;
    const out = (ox, oz, r) => { const ax = man.x - ox, az = man.z - oz, d = hypot(ax, az); if (d < r && d > .001) { man.x = ox + ax / d * r; man.z = oz + az / d * r; } }; for (const t of TREES) out(t.x, t.z, (GIRTH[t.kind] + .06) * t.size + .35); for (const r of ROCKS) out(r.x, r.z, r.r * .95 + .35); const f = hypot(man.x, man.z); if (f > 44) { man.x *= 44 / f; man.z *= 44 / f; } }
  const g = landHeight(man.x, man.z), rel = man.dir - man.yaw, d = ((Math.round(-rel / (TAU / 8)) % 8) + 8) % 8; U.uFrame = [man.go ? floor(man.step) % 8 : 8, d, 9, 8]; U.uWalker = [man.x, 0, man.z]; U.uHeroAt = [man.x, g, man.z];
  if (EYE) { const [back, down, fov] = EYE, a = down * Math.PI / 180, cam = standOff(lookFrom(man.x + sin(man.yaw) * back * cos(a), g + 1 + sin(a) * back, man.z + cos(man.yaw) * back * cos(a), man.yaw, -a, fov), Q.has('raw') ? 0 : back); U.uFace2 = cam.right; return cam; }
  const back = 5.6, cp = cos(man.pitch), ex = man.x + sin(man.yaw) * back * cp, ez = man.z + cos(man.yaw) * back * cp, ey = max(landHeight(ex, ez) + .45, g + 1.55 - sin(man.pitch) * back); const cam = lookFrom(ex, ey, ez, man.yaw, man.pitch, 50); U.uFace2 = cam.right; return cam;
}

/* ---------- 主迴圈 ---------- */
const nums = { dt: [], cpu: [], full: [] }, mean = a => a.reduce((s, v) => s + v, 0) / max(1, a.length), one = new Uint8Array(4), keep = (a, v, n) => { a.push(v); if (a.length > n) a.shift(); };
let clock = +(Q.get('t') ?? 4), last = 0, count = 0; const bytes = () => L.texBytes + diceSize + [...suns, ...back].reduce((s, m) => s + m.size, 0) + onceMaps[0].size * 2 + (sheets?.size ?? 0) + (plotMap?.size ?? 0) + manSuns[0].size * 2 + S.scene.size + (S.veil?.size ?? 0) + (S.tone?.size ?? 0) + S.glow.flat().reduce((s, g) => s + g.size, 0);
function tick(now, fixed) {
  const dt = fixed ?? min(.05, (now - last) / 1000 || .016); if (last && !fixed) keep(nums.dt, now - last, 60); last = now; clock += dt; const a = performance.now(); let cam; if (still && PLACES[still]) { const p = PLACES[still]; cam = lookFrom(p[0], landHeight(p[0], p[2]) + p[1], p[2], p[3], p[4], p[5]); U.uWalker = [p[0], model ? 9 : 0, p[2]]; } else cam = walk(dt);
  frame(cam, clock); const b = performance.now(); keep(nums.cpu, b - a, 60); if (++count % 20 === 0 || Q.has('bench')) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, UB, one); keep(nums.full, performance.now() - a, 20); }
  if (count % 15 === 0) hud.firstElementChild.textContent = `每格 ${mean(nums.dt).toFixed(1)} 毫秒　畫完 ${mean(nums.full).toFixed(1)}　程式 ${mean(nums.cpu).toFixed(1)}`;
}
const link = document.getElementById('mode'); link.textContent = lite ? '手機版' : '完整版'; link.onclick = () => { Q.set('lite', lite ? '0' : '1'); location.search = Q; };
if (still || Q.has('clean')) document.body.classList.add('clean');
let run = !Q.has('hold'); (function loop(now) { if (run) tick(now); requestAnimationFrame(loop); })(performance.now());
window.__meadow = { ready: true, looked: () => looked, laid: () => [laidCells, U.uPlotIn, U.uTexel[1], dusk.made.at(-1).r], fresh, dusks: () => dusks, paved: () => ({ on: U.uPaveAt[2], have: spots.size, short, made: made1 }), scene: () => S.scene, names: new Map(Object.values(P).map(p => [p.p, p.name])), load: Math.round(performance.now() - t0), lite, step: dt => tick(performance.now(), dt), man, stick, nums, mean, info: () => ({ by: L.stats.by, draws: L.stats.draws, tris: Math.round(L.stats.tris), size: [S.scene.w, S.scene.h], canvas: [S.w, S.h], mb: +(bytes() / 1048576).toFixed(1), texMb: +(L.texBytes / 1048576).toFixed(1), full: mean(nums.full), cpu: mean(nums.cpu), dt: mean(nums.dt) }), gl };
