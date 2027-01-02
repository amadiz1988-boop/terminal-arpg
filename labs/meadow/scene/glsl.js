// 著色器公式抄自 anime-meadow（作者 andrewtdiz，https://github.com/andrewtdiz/anime-meadow ，MIT 授權，見 THIRD_PARTY_NOTICES.md）。
// 由 tools/glslout.py 產生；轉場固定為「已長好」，燈光拿掉，語法在 gl.js 轉成 WebGL2。
import { HULL_N } from './hull.js';
import { hex, MIST, NTREES } from './base.js';
const SPAN = 24, TALL = 6.4, CLOSE = 5.6, SPIKES_ON = 9, SWEEP = 2.9, REACH = 26, RISES = 2.75, RISING = 0.65, GATHER = 3.72, SWELL = 1.9, SKY_DONE = 5.62, BLUE = 1.3, CLIMB = 1.9;
const WAKE = `
const float uWave = 1000.0; const vec3 uFrom = vec3(0.0, 0.0, 8.4);
float wakeAge(vec2 at) { return 1000.0; }
float sprout(float t) { return 1.0; }
`;
const LAMPS = `
vec3 lamplight(vec3 at, vec3 n) { return vec3(0.0); }
`;
export const AIR = `
uniform vec3 uSun;
uniform vec3 uSunTint;
uniform vec3 uShade;
uniform vec3 uHaze;
/** light: 0 full shade, 1 full sun. */
vec3 sunlit(vec3 paint, float light) { return paint * mix(uShade, uSunTint, light); }
/** Haze lies low, so far hills stand clear at the top and melt at the foot. */
vec3 inHaze(vec3 c, vec3 world) {
    vec3 ray = world - cameraPosition; float d = distance(world, uStand);
    float thick = 1.0 - exp(-pow(d / 150.0, 1.35) * mix(0.55, 1.25, exp(-max(0.0, world.y) / 26.0)));
    float glow = pow(max(0.0, dot(ray / max(length(ray), 0.001), uSun)), 6.0);
    c = mix(c, uHaze + vec3(0.30, 0.22, 0.10) * glow, clamp(thick, 0.0, 1.0));
    // The last of the land melts into the mist on the horizon.
    return mix(c, vec3(${MIST.r}, ${MIST.g}, ${MIST.b}) + vec3(0.30, 0.22, 0.10) * glow, smoothstep(165.0, 228.0, length(world.xz)) * 0.9);
}
`;
export const NOISE = `
float hash1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float noise2(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash1(i), hash1(i + vec2(1.0, 0.0)), f.x), mix(hash1(i + vec2(0.0, 1.0)), hash1(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm2(vec2 p) { return noise2(p) * 0.533 + noise2(p * 2.03 + 17.1) * 0.267 + noise2(p * 4.1 + 5.3) * 0.133 + noise2(p * 8.3 + 29.7) * 0.067; }
`;
/** 亂數小圖一邊幾格；一格存一個格角的 hash1。超出範圍就重複（這個場景只有很遠、已經看不出花紋的地方會超出） */
export const DICE = 1024;
/** 畫這張小圖用的 */
export const DICE_F = `${NOISE}
void main() { vec2 i = floor(gl_FragCoord.xy); i -= step(${DICE / 2}.0, i) * ${DICE}.0; gl_FragColor = vec4(hash1(i)); }`;
/** noise2 的樣子不變：四個格角不現算，讓貼圖混一次就好 */
export const SEEK = NOISE.replace(/float noise2[\s\S]*?\n}/, `uniform sampler2D uDice;
float seek(vec2 p) { return textureLod(uDice, p, 0.0).r; }
float noise2(vec2 p) { vec2 i = floor(p), f = p - i; return seek((i + f * f * (3.0 - 2.0 * f) + 0.5) / ${DICE}.0); }`);
export const SOIL = `
/** How much of something "size" metres large can still be seen. */
float seenAt(float size, float sees) { return 1.0 - smoothstep(0.35, 1.10, sees / size); }
/** Tongues of turf at the border, and islets of it a little way out on the sand. Added to "edge". */
float frayAt(vec2 p, float edge, float fleck, float fine, float sees) {
    float islet = noise2(p * 1.9 + vec2(61.0, 17.0));
    return (fine - 0.5) * 0.10 * seenAt(0.10, sees) - 0.24 * smoothstep(0.66, 0.80, islet + (fleck - 0.5) * 0.22) * (1.0 - smoothstep(0.62, 0.86, edge));
}

/** The outline of a small stone: below 1 inside. One corner is knocked off. */
float stoneAt(vec2 o, vec2 turn, float slim) {
    vec2 q = vec2(dot(o, turn), (o.y * turn.x - o.x * turn.y) * slim), a = abs(q);
    return max(pow(a.x * a.x * a.x + a.y * a.y * a.y + 0.000001, 0.33333), abs(q.x * 0.62 + q.y * 0.79) * 1.02);
}
/** Small stones, "s" places to a metre, on a grid turned by "way" so that no rows show. x: 0 on the shaded side to 1 on the lit one; y: the stone; z: the shade beside it; w: a number of its own. */
vec4 pebbleAt(vec2 p, float s, vec2 way, float seed, float some, float least, float most) {
    vec2 q = vec2(p.x * way.x - p.y * way.y, p.x * way.y + p.y * way.x) * s, cell = floor(q);
    float h = hash1(cell + vec2(seed, seed * 1.7));
    if (h > some) return vec4(0.0);
    vec2 r2 = hash2(cell + vec2(seed + 3.0, seed)), sun1 = vec2(-0.845 * way.x - 0.535 * way.y, 0.535 * way.x - 0.845 * way.y);
    float r = mix(least, most, fract(h * 57.3)), turn = h * 913.0;
    vec2 o = (fract(q) - 0.5 - (r2 - 0.5) * (1.0 - 3.0 * r * s)) / (s * r), t = vec2(cos(turn), sin(turn));
    float slim = 1.15 + 0.5 * r2.y, d = stoneAt(o, t, slim), side = clamp(0.5 + 0.62 * dot(o, sun1) * min(1.0, d), 0.0, 1.0);
    return vec4(side, 1.0 - smoothstep(0.84, 1.0, d), (1.0 - smoothstep(0.75, 1.35, stoneAt(o + sun1 * 0.42, t, slim))) * smoothstep(0.8, 1.0, d), r2.x);
}
vec3 pebbled(vec3 c, vec4 k, float fleck, float much) {
    c *= mix(vec3(1.0), vec3(0.60, 0.55, 0.52), k.z * 0.75 * much);
    vec3 body = k.w > 0.75 ? vec3(0.470, 0.500, 0.500) : mix(vec3(0.560, 0.535, 0.470), vec3(0.700, 0.590, 0.400), k.w);
    body *= mix(vec3(0.62, 0.62, 0.70), vec3(1.22, 1.17, 1.05), smoothstep(0.22, 0.80, k.x + (fleck - 0.5) * 0.15));
    return mix(c, body, k.y * much);
}

/** The sand: worn and damp patches, two faint ruts along the path, grain, and stones in drifts. "border" is above 0.5 on sand. */
vec3 sandPaint(vec3 c, vec2 p, float edge, float border, float fleck, float fine, float near, float sees) {
    if (near <= 0.0) return c;
    float worn = noise2(p * 0.75 + vec2(80.0, 3.0)) * 0.7 + fleck * 0.3 + (fine - 0.5) * 0.13 * seenAt(0.10, sees);
    vec3 was = c;
    c = mix(c, vec3(0.900, 0.785, 0.480), 0.42 * smoothstep(0.535, 0.580, worn));
    c *= mix(vec3(1.0), vec3(0.80, 0.77, 0.74), 0.55 * (1.0 - smoothstep(0.325, 0.380, worn)));
    float off = abs(p.x - pathX(p.y) + (noise2(vec2(p.y * 0.6, 7.0)) - 0.5) * 0.35), here = noise2(vec2(p.y * 0.33 + 9.0, p.x * 0.2)) + (fleck - 0.5) * 0.3, a = (off - 0.46) / 0.11, b = (off - 0.68) / 0.07;
    c *= mix(vec3(1.0), vec3(0.80, 0.77, 0.72), 0.75 * exp(-a * a) * smoothstep(0.25, 0.55, here));
    c *= 1.0 + 0.08 * exp(-b * b) * smoothstep(0.35, 0.60, here);
    c *= 1.0 + (noise2(p * 31.0) - 0.5) * 0.13 * seenAt(0.032, sees) + (fine - 0.5) * 0.10 * seenAt(0.10, sees);
    // Stones of three sizes, thickest beside the turf.
    float drift = 0.10 + 0.75 * smoothstep(0.42, 0.72, noise2(p * 0.38 + 50.0)) + 0.35 * (1.0 - smoothstep(0.60, 0.80, edge));
    float s1 = seenAt(0.022, sees), s2 = seenAt(0.054, sees), s3 = seenAt(0.128, sees);
    if (s1 > 0.0) c = pebbled(c, pebbleAt(p, 13.0, vec2(0.0044, -1.0), 11.0, 0.42 * drift, 0.006, 0.014), fleck, 0.65 * s1);
    if (s2 > 0.0) c = pebbled(c, pebbleAt(p, 5.2, vec2(-0.5328, -0.8462), 23.0, 0.40 * drift, 0.014, 0.034), fleck, 0.90 * s2);
    if (s3 > 0.0) c = pebbled(c, pebbleAt(p, 1.9, vec2(0.7654, -0.6435), 37.0, 0.24 * drift, 0.038, 0.080), fleck, s3);
    // Right beside the turf the sand lies in its shade.
    c *= mix(vec3(1.0), vec3(0.66, 0.70, 0.52), 0.70 * (1.0 - smoothstep(0.53, 0.60, border)));
    return mix(was, c, near);
}

/** The turf: dark clover, sunnier patches, larger ones on the hills, and a dark rim where it ends at sand ("rim"). */
vec3 turfPaint(vec3 c, vec2 p, float rim, float fleck, float fine, float near, float sees) {
    float clover = noise2(p * 0.30 + vec2(70.0, 12.0)) * 0.62 + noise2(p * 0.95 + vec2(5.0, 31.0)) * 0.38 + (fleck - 0.5) * 0.10 * near;
    c = mix(c, c * vec3(0.62, 0.80, 1.05), 0.75 * smoothstep(0.54, 0.60, clover));
    c = mix(c, c * vec3(1.22, 1.10, 0.90), 0.55 * (1.0 - smoothstep(0.33, 0.40, clover)));
    if (near < 1.0) {
        float broad = noise2(p * 0.075 + 31.0) * 0.6 + noise2(p * vec2(0.17, 0.21) + 9.0) * 0.4;
        c = mix(c, c * vec3(0.66, 0.84, 1.00), 0.60 * (1.0 - near) * smoothstep(0.53, 0.59, broad));
        c = mix(c, c * vec3(1.20, 1.10, 0.92), 0.50 * (1.0 - near) * (1.0 - smoothstep(0.38, 0.45, broad)));
    }
    c *= 1.0 + (fine - 0.5) * 0.34 * seenAt(0.10, sees);
    return c * mix(vec3(1.0), vec3(0.72, 0.84, 0.80), rim * 0.8);
}

/** Petals that have come down, most of them beside the turf. */
vec3 petalled(vec3 c, vec2 p, float edge, float much) {
    if (much <= 0.0) return c;
    vec2 q = p * 3.1, cell = floor(q); float h = hash1(cell + vec2(7.0, 91.0));
    if (h > 0.02 + 0.30 * (1.0 - smoothstep(0.60, 0.95, edge))) return c;
    vec2 r2 = hash2(cell + vec2(17.0, 5.0)), o = (fract(q) - 0.25 - 0.5 * r2) / 3.1; float turn = h * 431.0, wide = 0.017 + 0.012 * r2.y;
    o = vec2(o.x * cos(turn) + o.y * sin(turn), o.y * cos(turn) - o.x * sin(turn)) / wide;
    float k = abs(o.x), d = max(k, abs(o.y) / (0.62 * sqrt(max(0.02, 1.0 - k * k))));
    vec3 petal = r2.x > 0.95 ? vec3(0.44, 0.60, 0.88) : r2.x > 0.68 ? vec3(0.95, 0.70, 0.18) : vec3(0.93, 0.90, 0.80);
    return mix(c, petal * (0.86 + 0.20 * r2.y), (1.0 - smoothstep(0.8, 1.0, d)) * much);
}
`;
export const LAND = `
float pathX(float z) { return 2.6 * sin(z * 0.11 + 0.9) + 0.9 * sin(z * 0.27 + 2.0); }
float landHeight(vec2 p) {
    float r = length(p);
    if (r < 25.0) return 0.0;
    float a = atan(p.y, p.x), near = smoothstep(25.0, 52.0, r), far = smoothstep(48.0, 135.0, r);
    float roll = 2.3 + 1.5 * sin(p.x * 0.085 + 1.1) * cos(p.y * 0.075 - 0.4) + 0.9 * sin(p.x * 0.05 - p.y * 0.07 + 2.0);
    float vale = 0.22 + 0.78 * smoothstep(4.0, 19.0, abs(p.x - pathX(p.y)));
    return near * roll * vale + far * (9.0 + 5.0 * sin(a * 3.0 + 0.8) + 3.5 * sin(a * 5.0 + 2.0) + 2.0 * sin(a * 11.0 + 0.3)) * (0.35 + 0.65 * vale);
}
`;
export const COVER = `
uniform sampler2D uCover;
vec3 coverAt(vec2 p) {
    // Beyond the painted square the map fades into plain turf.
    float out1 = smoothstep(54.0, 63.0, max(abs(p.x), abs(p.y)));
    return mix(textureLod(uCover, p / 128.0 + 0.5, 0.0).rgb, vec3(0.0, 0.55, 0.7), out1);
}
vec3 greenAt(vec2 p, float tone) {
    vec3 c = mix(${hex("#6CAD42")}, ${hex("#AAD152")}, smoothstep(0.28, 0.72, tone));
    return c;
}
`;
export const LAND_V = `
#include <shadowmap_pars_vertex>
${NOISE}
${WAKE}
${LAND}
varying vec3 vWorld;
varying vec3 vUp;
varying vec3 vView;
void main() {
    vec2 p = position.xz; float grown = smoothstep(0.0, 1.0, wakeAge(p)), e = 0.6;
    vec3 up = normalize(vec3(landHeight(p - vec2(e, 0.0)) - landHeight(p + vec2(e, 0.0)), 2.0 * e, landHeight(p - vec2(0.0, e)) - landHeight(p + vec2(0.0, e))));
    // A hair below the graybox floor, so the two never fight while both are there.
    vWorld = vec3(p.x, landHeight(p) * grown - 0.012, p.y); vUp = up;
    vec3 transformedNormal = normalize((viewMatrix * vec4(up, 0.0)).xyz);
    vec4 mvPosition = viewMatrix * vec4(vWorld, 1.0);
    vView = mvPosition.xyz;
    gl_Position = projectionMatrix * mvPosition;
    #include <shadowmap_vertex>
}`;
/** 地面的花色：只看位置、離多遠（near）、一個畫面點有多大（sees），和光、影子、霧無關 */
export const LAND_PAINT = `
vec3 landPaint(vec2 p, vec3 cover, float near, float sees) {
    // Dabs of a flat brush laid three ways, each way in its own patches. Turning the brush itself would wind the strokes into whorls.
    vec2 q0 = mat2(0.94, 0.34, -0.34, 0.94) * p, q1 = mat2(0.42, -0.91, 0.91, 0.42) * p;
    float lay = smoothstep(0.40, 0.60, noise2(p * 0.42 + 21.0));
    float dab = mix(noise2(q0 * vec2(0.9, 2.3)), noise2(q1 * vec2(0.9, 2.1) + 7.0), lay);
    float fleck = mix(noise2(q0 * vec2(3.0, 7.0) + 11.0), noise2(q1 * vec2(2.8, 6.4) + 3.0), lay), wide = noise2(p * 0.55 + 4.0);
    // The fine paint of soil.ts fades where it would be smaller than a pixel.
    float fine = noise2(p * 9.0 + vec2(q0.x * 3.0, 0.0));
    vec3 green = greenAt(p, cover.y + (dab - 0.5) * 0.30 * near + (wide - 0.5) * 0.22);
    green *= 0.90 + 0.20 * fleck * near;
    float edge = cover.x + (wide - 0.5) * 0.20 + (dab - 0.5) * 0.26 + (fleck - 0.5) * 0.20 * near;
    float border = edge + frayAt(p, edge, fleck, fine, sees), soil = smoothstep(0.500, 0.545, border);
    vec3 earth = mix(${hex("#DAC388")}, ${hex("#ECDAA2")}, smoothstep(0.22, 0.68, wide * 0.50 + dab * 0.50));
    earth = mix(earth, ${hex("#F3E7BA")}, smoothstep(0.60, 0.85, fleck) * 0.40 * near);
    if (soil > 0.0) earth *= 1.0 - 0.13 * smoothstep(0.64, 0.80, noise2(q1 * vec2(1.6, 2.6) + 40.0)) * near;
    // Worn turf shows through at the rim, and flat pale stones sit in the soil.
    earth = mix(earth, vec3(0.420, 0.480, 0.130), (1.0 - smoothstep(0.58, 0.71, edge)) * 0.30);
    vec2 cell = floor(p * 0.85), spot = hash2(cell), out1 = fract(p * 0.85) - 0.25 - spot * 0.5;
    float size = 0.10 + 0.13 * hash1(cell + 19.0), lie = hash1(cell + 5.0) * 3.1416; vec2 off = mat2(cos(lie), sin(lie), -sin(lie), cos(lie)) * out1;
    float slab = pow(pow(abs(off.x), 2.6) + pow(abs(off.y) * 1.6, 2.6), 0.385) + (fleck - 0.5) * 0.05 - size + 0.18;
    // Stones lie in drifts, not everywhere.
    float has = cover.x > 0.38 ? step(0.93 - 0.34 * smoothstep(0.55, 0.75, noise2(p * 0.16 + 50.0)), hash1(cell + 7.0)) * smoothstep(0.38, 0.52, cover.x) : 0.0;
    float stone = has * smoothstep(0.19, 0.168, slab) * near;
    if (soil > 0.0) earth = sandPaint(earth, p, edge, border, fleck, fine, near, sees);
    if (soil < 1.0) green = turfPaint(green, p, smoothstep(0.44, 0.505, border) * (1.0 - soil), fleck, fine, near, sees);
    vec3 c = petalled(mix(green, earth, soil), p, edge, near * seenAt(0.05, sees));
    // The large stones: worn round at the rim, pale where that looks to the sun and dark where it looks away, with a crack or a stain here and there.
    if (stone > 0.0) {
    float rim = smoothstep(0.075, 0.165, slab + (fleck - 0.5) * 0.03) * dot(out1 / max(length(out1), 0.001), vec2(-0.845, 0.535));
    vec3 pale = vec3(0.60, 0.62, 0.50) * (0.86 + 0.28 * dab) * (1.0 - 0.24 * smoothstep(0.62, 0.74, noise2(q1 * vec2(3.2, 9.0) + 60.0))) * (1.0 + (fine - 0.5) * 0.16);
    pale = mix(pale, rim > 0.0 ? vec3(0.830, 0.800, 0.640) : pale * vec3(0.52, 0.55, 0.64), min(1.0, abs(rim)) * 0.85);
    c = mix(c, pale, stone);
    }
    c *= 1.0 - 0.28 * has * smoothstep(0.24, 0.19, slab) * (1.0 - stone) * near;
    return c;
}
`;
/** 地面小圖：花色先畫好，一塊 PAVE.use 格（外圍多留 PAVE.rim 格，接縫才平順），一格 PAVE.grain 米 */
export const PAVE = { size: 256, rim: 2, use: 252, grain: .012, wide: 10, loud: 1.25 };
const PAVE_CELL = (PAVE.use * PAVE.grain).toFixed(4);
export const PAVED = `
uniform mediump sampler2DArray uPave; uniform float uPaved[${PAVE.wide ** 2}]; uniform vec3 uPaveAt; // 每塊在第幾張（沒有是 -1）；從哪一塊起算、開不開
vec4 pavedAt(vec2 p) {
    if (uPaveAt.z < 0.5) return vec4(0.0);
    vec2 k = p / ${PAVE_CELL}, cell = floor(k), at = cell - uPaveAt.xy; if (min(at.x, at.y) < 0.0 || max(at.x, at.y) > ${PAVE.wide - 1}.0) return vec4(0.0);
    float which = uPaved[int(at.x + at.y * ${PAVE.wide}.0 + 0.5)]; if (which < 0.0) return vec4(0.0);
    return vec4(textureLod(uPave, vec3(((k - cell) * ${PAVE.use}.0 + ${PAVE.rim}.0) / ${PAVE.size}.0, which), 0.0).rgb * ${PAVE.loud}, 1.0);
}
`;
export const PAVE_F = `${SEEK}${COVER}${LAND}${SOIL}${LAND_PAINT}
uniform vec3 uPaveOne; // 哪一塊、一個畫面點有多大
void main() { vec2 p = (uPaveOne.xy + (gl_FragCoord.xy - ${PAVE.rim}.0) / ${PAVE.use}.0) * ${PAVE_CELL}; gl_FragColor = vec4(landPaint(p, coverAt(p), 1.0, uPaveOne.z) / ${PAVE.loud}, 1.0); }`;
export const LAND_F = paved => `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${SEEK}
${WAKE}
${AIR}
${LAMPS}
${COVER}
${LAND}
${SOIL}
${LAND_PAINT}
${paved ? PAVED : 'vec4 pavedAt(vec2 p) { return vec4(0.0); }'}
varying vec3 vWorld;
varying vec3 vUp;
varying vec3 vView;
void main() {
    if (uWave < 0.0) discard;
    // While the wave runs, the ground is laid square by square, each from its middle, at the moment the square of the graybox floor there lets go.
    // It is worked out for each spot: taken from the corners of these long triangles, the edge would be a row of spikes. Far off the squares would be single pixels, so there it is a plain edge.
    float age = uWave, hot = 0.0;
    if (uWave < 60.0) {
        vec2 square = floor(vWorld.xz * 2.0), q = abs(fract(vWorld.xz * 2.0) - 0.5); float side = max(q.x, q.y), plain = smoothstep(32.0, 46.0, distance(uStand, vWorld));
        age = mix(wakeAge((square + 0.5) * 0.5) - hash1(square + 3.1) * 0.34, wakeAge(vWorld.xz), plain);
        if (age < 0.0 || (plain < 0.5 && side > 0.5 * smoothstep(-0.02, 0.13, age))) discard;
        hot = (1.0 - plain) * (0.34 * exp(-age * 9.0) + 0.95 * smoothstep(0.38, 0.49, side) * exp(-age * 6.0));
    }
    vec2 p = vWorld.xz; vec3 cover = coverAt(p);
    float near = 1.0 - smoothstep(25.0, 60.0, distance(uStand, vWorld));
    float sees = 0.5 * max(length(dFdx(p)), length(dFdy(p)));
    vec3 c; vec4 laid1 = pavedAt(p); if (laid1.a > 0.0) c = laid1.rgb; else c = landPaint(p, cover, near, sees);
    vec3 up = normalize(vUp); float light = getShadowMask() * smoothstep(0.05, 0.62, dot(up, uSun));
    c = sunlit(c, light) + c * lamplight(vView, normalize((viewMatrix * vec4(up, 0.0)).xyz));
    // Colour floods in hot behind the wave.
    c += vec3(0.80, 0.92, 0.30) * exp(-age * 4.6) * 0.75 + vec3(1.00, 0.95, 0.34) * hot;
    gl_FragColor = vec4(inHaze(c, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const SWAY = `
vec2 windAt(vec2 at) {
    float gust = smoothstep(0.42, 0.86, noise2(at * 0.085 - vec2(uTime * 0.62, uTime * 0.24)));
    return vec2(0.86, 0.34) * (0.10 + gust * 0.62);
}
/** How far a point \`high\` metres up a plant is carried when the wind at its foot is \`wind\`. */
vec2 leaning(vec2 wind, float high, vec2 foot) {
    return (wind + vec2(sin(uTime * 0.9 + foot.x), cos(uTime * 0.7 + foot.y)) * 0.06) * high * high * 0.0046;
}
`;
export const LEAF_V = `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_vertex>
#ifdef LISTED
// 葉片資料只存一份在貼圖裡，每片只帶一個編號；換順序、挑掉看不到的，都只是換一份編號清單
attribute float aLeaf;
uniform highp usampler2D uLeafs;
vec4 aFoot, aMass, aSpray, aSkin, aPaint;
void pickUp() {
    int i = int(aLeaf); ivec2 at = ivec2((i % 512) * 3, i / 512); uvec4 a = texelFetch(uLeafs, at, 0), b = texelFetch(uLeafs, at + ivec2(1, 0), 0), c = texelFetch(uLeafs, at + ivec2(2, 0), 0);
    aFoot = uintBitsToFloat(a); aMass = vec4(unpackSnorm2x16(b.x), unpackSnorm2x16(b.y)); aSpray = vec4(unpackSnorm2x16(b.z), unpackSnorm2x16(b.w)); aSkin = vec4(unpackSnorm2x16(c.x), unpackSnorm2x16(c.y)); aPaint = vec4(unpackUnorm2x16(c.z), unpackUnorm2x16(c.w));
}
#else
attribute vec4 aFoot;  // foot of the plant, and how far toward the sun to look for shadows cast by others
attribute vec4 aMass;  // middle of its mass from the foot, and seconds after the wave that it opens
attribute vec4 aSpray; // from the middle of the mass, and size
attribute vec4 aSkin;  // way the mass faces here, and how much sun gets through to it
attribute vec4 aPaint; // colour, seed
void pickUp() {}
#endif
uniform float uTime;
#ifdef QUAD
#define CORNER position.xy
#else
uniform vec2 uHull[${HULL_N * 4}]; // 每格葉子自己的多邊形，空的角落不送去算
#define CORNER uHull[int(cell.x + cell.y * 2.0) * ${HULL_N} + int(position.x)]
#endif
uniform float uFuller;
uniform vec3 uWalker;
uniform vec3 uSun;
${NOISE}
${WAKE}
${SWAY}
${LAMPS}
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vPaint;
varying vec3 vMagic;
varying vec4 vLight; // sun on the mass, how near its outline, how far off, how newly opened
float sunOn(vec3 n) { return smoothstep(-0.30, 0.92, dot(normalize(n), uSun)); }
void main() {
    pickUp();
    vUv = vec2(0.0); vWorld = vec3(0.0); vPaint = vec3(0.0); vMagic = vec3(0.0); vLight = vec4(0.0);
    vec2 cell = vec2(floor(fract(aPaint.w * 17.3) * 2.0), floor(fract(aPaint.w * 31.7) * 2.0)), corner = CORNER;
    vec4 mvPosition = vec4(0.0); vec3 transformedNormal = vec3(0.0, 1.0, 0.0);
    vec4 gone = vec4(2.0, 2.0, 2.0, 1.0);
    float seed = aPaint.w;
    vec3 mass = aMass.xyz * REACH16, spray = aSpray.xyz * REACH16, n = aSkin.xyz;
    float woke = wakeAge(aFoot.xz), age = woke - aMass.w * REACH16, own = age - 0.05 - fract(seed * 7.31) * 0.24;
    vec3 foot = vec3(aFoot.x, aFoot.y * smoothstep(0.0, 1.5, woke), aFoot.z);
    // The sun's view has a flat projection. It draws every third spray, larger, and leaves holes that let flecks of light through.
    bool casting = projectionMatrix[3][3] > 0.5;
    if (own <= 0.0 || (casting && seed > 0.40)) { gl_Position = gone; return; }

    float swell = mix(smoothstep(0.0, 0.5, age), sprout(age * 1.15), 0.75), open = mix(1.0, sprout(own * 1.25), 0.85) * smoothstep(0.0, 0.12, own);
    vec3 local = mass * mix(vec3(0.35, 0.62, 0.35), vec3(1.0), swell) + spray * swell;
    vec2 wind = windAt(foot.xz + local.xz), toss = vec2(sin(uTime * 2.3 + seed * 41.0), cos(uTime * 1.9 + seed * 67.0));
    vec3 p = foot + local;
    p.xz += leaning(windAt(foot.xz), local.y, foot.xz);
    p.xz += wind * 0.13 + toss * (0.012 + 0.035 * length(wind));
    p.y -= dot(wind, n.xz) * 0.10 - toss.x * 0.012;
    float size = aSpray.w * REACH16 * open * uFuller * (casting ? 1.30 : 1.0);

    vec3 look = casting ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : normalize(cameraPosition - p);
    if (!casting) {
        // Leaves against the lens draw in instead of filling the picture.
        size *= smoothstep(0.55, 1.7, distance(cameraPosition, p) - size * 0.3);
        // Bushes part round whoever walks through them.
        vec2 off = p.xz - uWalker.xz; float brush = smoothstep(1.05, 0.25, length(off)) * smoothstep(1.7, 0.9, p.y - uWalker.y);
        p.xz += off / max(length(off), 0.05) * brush * 0.34; p.y -= brush * 0.10;
        if (size < 0.02) { gl_Position = gone; return; }
    }
    // Turn the card from the way its mass faces to the way it is looked at by the shortest road. It never spins as the view moves.
    vec3 from = normalize(n + (vec3(fract(seed * 13.7), fract(seed * 29.3), fract(seed * 53.9)) - 0.5) * 0.9), f = normalize(mix(from, look, 0.95) + look * 0.03);
    vec3 side = normalize(cross(from, vec3(0.36, 0.48, 0.80) + 0.001)), rise = cross(from, side), v = cross(from, f); float c = dot(from, f), k = 1.0 / max(1.0 + c, 0.06);
    side = side * c + cross(v, side) + v * dot(v, side) * k; rise = rise * c + cross(v, rise) + v * dot(v, rise) * k;
    float turn = seed * 91.0 + toss.y * (0.05 + 0.16 * length(wind)), c0 = cos(turn), s0 = sin(turn);
    vec3 ax = side * c0 + rise * s0, ay = rise * c0 - side * s0, out1 = ax * corner.x + ay * corner.y;

    // Each spray bulges a little of its own.
    // 明暗照原本方形卡片的四個角算再拉平，換成多邊形之後才會一模一樣。
    bool low = corner.x >= corner.y; vec2 at = corner * 0.5 + 0.5; vec3 toSun = vec3(sunOn(n - (ax + ay) * 0.32), sunOn(n + (low ? ax - ay : ay - ax) * 0.32), sunOn(n + (ax + ay) * 0.32));
    float mass1 = toSun.x + (toSun.y - toSun.x) * (low ? at.x : at.y) + (toSun.z - toSun.y) * (low ? at.y : at.x);
    vLight = vec4(mass1 * aSkin.w, 1.0 - abs(dot(n, look)), casting ? -1.0 : smoothstep(14.0, 60.0, distance(uStand, p)), exp(-own * 4.2) * step(uWave, 60.0));
    vPaint = aPaint.rgb;
    vUv = (cell + corner * 0.5 + 0.5) * 0.5;
    vec3 anchor = p + n * 0.25 + uSun * aFoot.w * 1.9;
    p += out1 * size * 0.5;
    vWorld = p;
    transformedNormal = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
    mvPosition = viewMatrix * vec4(p, 1.0);
    vMagic = lamplight(mvPosition.xyz, normalize((viewMatrix * vec4(n, 0.0)).xyz));
    gl_Position = projectionMatrix * mvPosition;
    mvPosition = viewMatrix * vec4(anchor, 1.0);
    #include <shadowmap_vertex>
}`;
export const LEAF_F = `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${NOISE}
${AIR}
uniform sampler2D uLeaves;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vPaint;
varying vec3 vMagic;
varying vec4 vLight;
void main() {
    vec4 t = texture2D(uLeaves, vUv);
    float a = clamp((t.a - 0.45) / max(fwidth(t.a), 0.001) + 0.5, 0.0, 1.0);
    if (a < 0.2) discard;
    if (vLight.z < 0.0) {
        // Drawing the shadow map. Holes line up with the sun, so flecks of light find their way through the whole crown.
        vec2 q = vWorld.xz - uSun.xz / uSun.y * vWorld.y;
        if (noise2(q * 2.1 + 3.0) * 0.60 + noise2(q * 5.1) * 0.40 + (texture2D(uLeaves, q * 0.31).r - 0.5) * 1.1 > 0.655) discard;
        gl_FragColor = vec4(1.0);
        return;
    }
    float mass = clamp(vLight.x, 0.0, 1.0), shadow = getShadowMask(), lit = mass * shadow;
    // Single leaves stand out where the sun strikes and melt together in the shade.
    float leaf = (t.r - 0.5) * mix(0.35, 1.5, smoothstep(0.10, 0.75, lit)) * (1.0 - vLight.z * 0.6);
    float light = clamp(lit + leaf * 0.62, 0.0, 1.0);
    // Golden leaves stay warm in the shade; green ones cool toward teal.
    float gold = smoothstep(0.45, 1.3, vPaint.r / max(vPaint.g, 0.001));
    vec3 c = vPaint * mix(mix(vec3(0.42, 0.78, 1.05), vec3(0.90, 0.74, 0.60), gold), vec3(1.0), smoothstep(0.0, 0.35, light + leaf * 0.2));
    c = mix(c, vPaint * mix(vec3(2.30, 1.46, 0.90), vec3(1.62, 1.75, 1.30), gold), smoothstep(0.45, 1.0, light) * (0.72 + 0.5 * (t.g - 0.5)));
    c = mix(sunlit(c, light), c * mix(vec3(0.54, 0.44, 0.30), uSunTint, light), gold);
    // Looking toward the sun, the thin rim of the crown glows.
    float glow = pow(max(0.0, dot(normalize(vWorld - cameraPosition), uSun)), 3.0);
    c += vPaint * vec3(1.9, 1.5, 0.5) * glow * (0.10 + 0.90 * vLight.y * vLight.y) * (0.5 + t.r) * shadow * 0.7;
    c += vPaint * vMagic * 1.4 + (vPaint * 4.5 + vec3(0.42, 0.46, 0.08)) * vLight.w * (0.15 + 1.1 * t.r);
    gl_FragColor = vec4(inHaze(c, vWorld), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const WOOD_V = `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_vertex>
attribute vec4 aFoot; // foot of the plant, kind of bark
attribute vec4 aStem;
attribute vec4 aBark;
uniform float uTime;
${NOISE}
${WAKE}
${SWAY}
${LAMPS}
varying vec3 vWorld;
varying vec3 vUp;
varying vec4 vBark;
varying vec3 vMagic;
varying vec2 vAge; // seconds since the wave, height
varying float vKind;
void main() {
    float woke = wakeAge(aFoot.xz), front = woke / 0.95 * 1.25 - aStem.w;
    vKind = aFoot.w; vBark = aBark; vAge = vec2(woke, position.y); vUp = normal; vWorld = vec3(0.0); vMagic = vec3(0.0);
    vec4 mvPosition = vec4(0.0); vec3 transformedNormal = vec3(0.0, 1.0, 0.0);
    if (woke <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    // The growing tip is thin and thickens behind it. Ahead of it the tube has no width yet, so nothing shows.
    float thick = smoothstep(0.0, 0.34, front), rise = mix(0.62, 1.0, smoothstep(0.0, 0.8, woke));
    vec3 p = position - aStem.xyz * (1.0 - thick);
    p *= vec3(mix(0.45, 1.0, rise), rise, mix(0.45, 1.0, rise));
    p.xz += leaning(windAt(aFoot.xz), max(0.0, p.y), aFoot.xz);
    vWorld = vec3(aFoot.x, aFoot.y * smoothstep(0.0, 1.5, woke), aFoot.z) + p;
    transformedNormal = normalize((viewMatrix * vec4(normal, 0.0)).xyz);
    mvPosition = viewMatrix * vec4(vWorld, 1.0);
    vMagic = lamplight(mvPosition.xyz, transformedNormal);
    gl_Position = projectionMatrix * mvPosition;
    #include <shadowmap_vertex>
}`;
export const WOOD_F = `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${NOISE}
${AIR}
varying vec3 vWorld;
varying vec3 vUp;
varying vec4 vBark;
varying vec3 vMagic;
varying vec2 vAge;
varying float vKind;
void main() {
    float near = 1.0 - smoothstep(12.0, 40.0, distance(uStand, vWorld));
    // Long strokes run up the wood, twisting a little. The pattern is read across the grain, so it closes round the trunk.
    vec2 q = vBark.xy + vec2(vBark.z * 0.17, vBark.z * -0.21) + 20.0; float high = vAge.y;
    float broken = smoothstep(0.30, 0.70, noise2(vec2(vBark.z * 1.1, (q.x + q.y) * 0.9)));
    float ridge = mix(noise2(q * 1.25), noise2(q * 1.55 + 7.0), broken), fine = mix(noise2(q * 4.2 - vBark.z * 0.7), noise2(q * 4.8 + 3.0 + vBark.z * 0.5), broken);
    vec3 up = normalize(vUp);
    float grey = step(0.5, vKind) * step(vKind, 1.5), pine = step(1.5, vKind) * step(vKind, 2.5), birch = step(2.5, vKind);
    vec3 dark = ${hex("#6E5A48")} + grey * vec3(0.040, 0.058, 0.060) + pine * vec3(0.010, -0.026, -0.022) + birch * vec3(0.385, 0.405, 0.375);
    vec3 pale = ${hex("#9E866B")} + grey * vec3(0.070, 0.110, 0.125) + pine * vec3(0.060, -0.045, -0.040) + birch * vec3(0.450, 0.520, 0.530);
    vec3 c = mix(dark, pale, smoothstep(0.22, 0.78, ridge + (fine - 0.5) * 0.34 * near));
    c = mix(c, vec3(0.070, 0.050, 0.044), smoothstep(0.36, 0.20, ridge) * 0.55 * near * (1.0 - birch));
    // Birch peels in short dark dashes that lie across the trunk.
    float dash = noise2(vec2((q.x - q.y) * 1.05, vBark.z * 9.0)) * 0.74 + noise2(vec2((q.x + q.y) * 0.80, vBark.z * 1.7 + 9.0)) * 0.40;
    c = mix(c, vec3(0.075, 0.062, 0.058), birch * smoothstep(0.70, 0.78, dash) * mix(0.55, 0.92, near));
    // Moss climbs a little way up from the roots, and lies along the tops of the limbs.
    float moss = smoothstep(0.62, 0.05, high + (ridge - 0.5) * 1.1) * 0.75 + smoothstep(0.45, 0.95, up.y) * 0.35 * step(1.0, high);
    c = mix(c, vec3(0.150, 0.260, 0.045), clamp(moss, 0.0, 0.8) * (1.0 - birch * 0.6) * (0.55 + 0.45 * fine));
    // Where a limb goes in among the leaves it takes their colour, so it melts into them.
    c = mix(vec3(0.030, 0.120, 0.055), c, smoothstep(0.0, 0.55, vBark.w));
    float light = getShadowMask() * smoothstep(-0.08, 0.70, dot(up, uSun) + (ridge - 0.5) * 0.30 * near) * (0.35 + 0.65 * vBark.w);
    // Shade is not flat: the sky lights it from above and the grass from below.
    float round1 = 0.80 + 0.34 * smoothstep(-0.7, 0.7, up.x * -0.5 + up.y * 0.6 + up.z * 0.3) + (ridge - 0.5) * 0.35;
    c = sunlit(c, light) * mix(mix(vec3(2.05, 1.20, 0.84), vec3(1.55, 1.10, 0.92), birch) * round1, vec3(1.0), light) + c * vMagic * 1.3;
    c += vec3(0.020, 0.034, 0.006) * smoothstep(1.8, 0.0, high) * (1.0 - light);
    c += vec3(0.85, 0.88, 0.32) * exp(-max(0.0, vAge.x) * 3.4) * 0.75;
    gl_FragColor = vec4(inHaze(c, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
/* 草的小圖：一片草（短草是一叢）佔一格，先把整片共用的東西算一次：r 影子、g 陣風、b 色斑、a 地面高度。頂點只讀那一格，不用每個頂點重算 */
export const ONCE_WIDE = 1024;
const ONCE_READ = `
uniform highp sampler2D uOnce; uniform vec2 uSlot; // 從第幾列開始、一叢幾格
vec4 onceAt(float blade) { int many = int(uSlot.y), row = ${ONCE_WIDE} / many; return texelFetch(uOnce, ivec2((gl_InstanceID % row) * many + int(blade), int(uSlot.x) + gl_InstanceID / row), 0); }`;
export const ONCE_V = sprig => `
attribute vec4 ${sprig ? 'aSpot' : 'aTuft'};
uniform vec2 uSlot; uniform float uRows;
flat varying vec4 vTuft; flat varying float vFrom;
void main() {
    int many = int(uSlot.y), row = ${ONCE_WIDE} / many; vTuft = ${sprig ? 'aSpot' : 'aTuft'}; vFrom = float((gl_InstanceID % row) * many);
    vec2 at = vec2(vFrom + position.x * uSlot.y, uSlot.x + float(gl_InstanceID / row) + position.y);
    gl_Position = vec4(at / vec2(${ONCE_WIDE}.0, uRows) * 2.0 - 1.0, 0.0, 1.0);
}`;
/** 位置與長不長的算法和 GRASS_V 同一條，改一邊要改兩邊 */
export const ONCE_F = (span, inner, outer, spread, blades) => `
#include <shadowmap_pars_fragment>
uniform float uTime; uniform vec3 uMid;
${NOISE}
${LAND}
${COVER}
flat varying vec4 vTuft; flat varying float vFrom;
float gustAt(vec2 at) { return smoothstep(0.42, 0.86, noise2(at * 0.085 - vec2(uTime * 0.62, uTime * 0.24))); }
void main() {
${span ? `    float b = floor(gl_FragCoord.x - vFrom), a = b * 2.399 + 0.4, r = ${spread.toFixed(3)} * sqrt((b + 0.35) / ${blades.toFixed(1)});
    vec2 mid = vTuft.xy + floor((uMid.xz - vTuft.xy) / ${span.toFixed(1)} + 0.5) * ${span.toFixed(1)}; float c0 = cos(vTuft.z), s0 = sin(vTuft.z);
    vec2 at = mid + mat2(c0, s0, -s0, c0) * (vec2(cos(a), sin(a)) * r); float seed = fract(vTuft.w + fract(b * 0.618 + 0.13) * 7.31), away = distance(uStand.xz, at);
    if (coverAt(at).x + (seed - 0.5) * 0.16 > 0.551 || away > ${outer.toFixed(1)} || away + seed * 3.0 < ${(inner * .72).toFixed(1)}) { gl_FragColor = vec4(0.0); return; }
    float high = landHeight(at); gl_FragColor = vec4(shadeAt(vec3(at.x, high + 0.07, at.y)), gustAt(at), noise2(at * 0.55 + 4.0), high);` : `    gl_FragColor = vec4(shadeAt(vTuft.xyz + vec3(0.0, 0.068, 0.0)), gustAt(vTuft.xz), 0.0, 0.0);`}
}`;
export const GRASS_V = (span, inner, outer, thick, tall) => `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_vertex>
attribute vec4 aBlade;
attribute vec4 aTuft; // offset xz in the patch, turn, seed
uniform float uTime;
uniform vec3 uMid;
uniform vec3 uWalker;
${NOISE}
${WAKE}
${LAND}
${COVER}
${LAMPS}
${ONCE_READ}
varying float vUp;
varying vec3 vRoot;
varying vec3 vTip;
varying vec3 vWorld;
varying vec3 vMagic;
varying float vThin;
void main() {
    vUp = position.y; vRoot = vec3(0.0); vTip = vec3(0.0); vWorld = vec3(0.0); vMagic = vec3(0.0); vThin = 0.0;
    vec4 mvPosition = vec4(0.0); vec3 transformedNormal = vec3(0.0, 1.0, 0.0);
    vec4 gone = vec4(2.0, 2.0, 2.0, 1.0);
    vec2 mid = aTuft.xy + floor((uMid.xz - aTuft.xy) / ${span.toFixed(1)} + 0.5) * ${span.toFixed(1)};
    float c0 = cos(aTuft.z), s0 = sin(aTuft.z);
    vec2 at = mid + mat2(c0, s0, -s0, c0) * aBlade.xy;
    float seed = fract(aTuft.w + aBlade.w * 7.31), away = distance(uStand.xz, at), border = max(abs(at.x - uMid.x), abs(at.y - uMid.z)) / ${(span / 2).toFixed(1)};
    float age = wakeAge(at) - seed * 0.28;
    vec3 cov = coverAt(at);
    // Sparse on soil, thick on turf. Heights fall away at the rim of the patch and of the soil.
    float grows = smoothstep(0.55, 0.42, cov.x + (seed - 0.5) * 0.16);
    float size = grows * sprout(age * 1.15) * smoothstep(1.0, 0.86, border) * smoothstep(${(inner * 0.72).toFixed(1)}, ${inner.toFixed(1)}, away + seed * 3.0) * (1.0 - smoothstep(${(outer * 0.8).toFixed(1)}, ${outer.toFixed(1)}, away + seed * 4.0));
    // Blades against the lens sink instead of filling the screen.
    size *= smoothstep(0.35, 1.5, distance(cameraPosition, vec3(at.x, 0.25, at.y)));
    if (size < 0.03 || age < 0.0) { gl_Position = gone; return; }
    vec4 once = onceAt(position.z);
    float high = ${tall.toFixed(2)} * (0.30 + 0.62 * cov.z) * (0.72 + 0.56 * seed) * size;
    vec3 base = vec3(at.x, once.a * smoothstep(0.0, 1.5, age) - 0.02, at.y);

    // Long slow gusts roll across the field; each blade also trembles on its own.
    float gust = once.g;
    vec2 push = vec2(0.86, 0.34) * (0.10 + gust * 0.62) + vec2(sin(uTime * 2.3 + at.x * 1.3 + seed * 6.0), cos(uTime * 2.0 + at.y * 1.5 + seed * 5.0)) * (0.05 + 0.07 * gust);
    vec2 off = at - uWalker.xz; float step1 = length(off);
    push += off / max(step1, 0.05) * smoothstep(0.95, 0.10, step1) * 1.25 * smoothstep(0.7, 0.2, uWalker.y);
    // The wave itself lays the grass over as it runs through.
    vec2 out1 = at - uFrom.xz; push += out1 / max(length(out1), 0.1) * exp(-age * 2.4) * 1.1 * step(uWave, 60.0);
    float turn = aBlade.z + aTuft.z, t = position.y;
    vec3 side = vec3(cos(turn), 0.0, sin(turn)), front = vec3(-side.z, 0.0, side.x);
    push += front.xz * (0.16 + 0.34 * fract(seed * 5.7));
    float bent = length(push); push *= min(1.0, 1.25 / max(bent, 0.01)); bent = min(bent, 1.25);
    float width = ${thick.toFixed(4)} * (0.75 + 0.5 * fract(seed * 3.3)) * (1.0 - pow(t, 1.6));
    vec3 p = base + side * position.x * width + vec3(push.x, 0.0, push.y) * t * t * high + vec3(0.0, t * high * (1.0 - 0.36 * bent * bent * t), 0.0);

    // The whole blade takes the shadow at its foot, which keeps the field in clean painted masses.
    vec3 up = vec3(0.0, 1.0, 0.0);
    transformedNormal = normalize((viewMatrix * vec4(up, 0.0)).xyz);
    mvPosition = viewMatrix * vec4(base + vec3(0.0, 0.06, 0.0), 1.0);
    vShade = once.r;
    vMagic = lamplight(mvPosition.xyz, transformedNormal);
    float wide = once.b;
    vRoot = greenAt(at, cov.y + (wide - 0.5) * 0.22) * 0.90;
    vTip = mix(${hex("#95CE4D")}, ${hex("#C5EF65")}, clamp(cov.y * 0.7 + (seed - 0.5) * 0.7 + 0.12, 0.0, 1.0));
    // Bent blades show their pale side: this is what makes a gust visible.
    vTip = mix(vTip, vec3(0.780, 0.980, 0.330), clamp(gust * 0.50 + bent * 0.10, 0.0, 0.7) * (0.6 + 0.4 * seed));
    vMagic += vec3(0.95, 0.95, 0.28) * exp(-age * 3.8) * step(uWave, 60.0);
    vThin = smoothstep(18.0, 60.0, away);
    vWorld = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
export const GRASS_F = `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${AIR}
varying float vUp;
varying vec3 vRoot;
varying vec3 vTip;
varying vec3 vWorld;
varying vec3 vMagic;
varying float vThin;
void main() {
    float up = clamp(vUp, 0.0, 1.0);
    vec3 paint = mix(vRoot, vTip, smoothstep(0.05, 0.95, up) * (1.0 - vThin * 0.55));
    float light = getShadowMask();
    // Sun shines through the tips, so looking toward it the field glows.
    float through = pow(max(0.0, dot(normalize(vWorld - cameraPosition), uSun)), 3.0) * up;
    vec3 c = sunlit(paint, light) + paint * vMagic * (0.5 + up) + vec3(0.42, 0.55, 0.06) * through * light;
    gl_FragColor = vec4(inHaze(c, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const SPRIG_V = `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_vertex>
attribute vec4 aBlade;
attribute vec4 aSpot; // where, seed
attribute vec3 aForm; // height, width, turn
uniform float uTime;
uniform vec3 uWalker;
${NOISE}
${WAKE}
${COVER}
${LAMPS}
${ONCE_READ}
varying float vUp;
varying vec3 vRoot;
varying vec3 vTip;
varying vec3 vWorld;
varying vec3 vMagic;
varying float vThin;
void main() {
    vUp = position.y; vThin = 0.0; vRoot = vec3(0.0); vTip = vec3(0.0); vWorld = vec3(0.0); vMagic = vec3(0.0);
    vec4 mvPosition = vec4(0.0); vec3 transformedNormal = vec3(0.0, 1.0, 0.0);
    float c0 = cos(aForm.z), s0 = sin(aForm.z), top = step(aForm.x, 0.0), seed = fract(aSpot.w + aBlade.w * 7.31);
    vec2 at = aSpot.xz + mat2(c0, s0, -s0, c0) * aBlade.xy * aForm.y;
    float away = distance(uStand.xz, at), age = wakeAge(aSpot.xz) - seed * 0.28 - 0.6 * top;
    float size = sprout(age * 1.15) * (1.0 - smoothstep(40.0, 58.0, away / max(1.0, abs(aForm.x) * 4.5))) * smoothstep(0.30, 1.1, distance(cameraPosition, vec3(at.x, aSpot.y, at.y)));
    if (size < 0.03 || age < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float high = abs(aForm.x) * (0.70 + 0.60 * seed) * size, t = position.y, turn = aBlade.z + aForm.z;
    vec3 base = vec3(at.x, aSpot.y * smoothstep(0.0, 1.5, age) - 0.012, at.y), side = vec3(cos(turn), 0.0, sin(turn));
    // They lean outward from the middle of the tuft, and stir in the same gusts as the grass.
    vec4 once = onceAt(0.0); float gust = once.g;
    vec2 off = at - uWalker.xz, push = (at - aSpot.xz) / max(aForm.y, 0.01) * 0.75 + vec2(0.86, 0.34) * gust * 0.35 + vec2(sin(uTime * 2.3 + at.x * 1.3 + seed * 6.0), cos(uTime * 2.0 + at.y * 1.5 + seed * 5.0)) * 0.06;
    float close1 = length(off); push += off / max(close1, 0.05) * smoothstep(0.7, 0.10, close1) * smoothstep(0.7, 0.2, uWalker.y);
    vec3 p = base + side * position.x * (0.10 * high + 0.004) * (1.0 - pow(t, 1.6)) + vec3(push.x, 0.0, push.y) * t * t * high + vec3(0.0, t * high * (1.0 - 0.22 * min(1.6, dot(push, push)) * t), 0.0);
    transformedNormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz); mvPosition = viewMatrix * vec4(base + vec3(0.0, 0.05, 0.0), 1.0);
    vShade = once.r;
    vMagic = lamplight(mvPosition.xyz, transformedNormal);
    float tone = coverAt(at).y;
    vRoot = mix(greenAt(at, tone) * 0.80, vec3(0.110, 0.270, 0.035), top);
    vTip = mix(mix(vec3(0.300, 0.620, 0.075), vec3(0.560, 0.860, 0.130), clamp(tone * 0.7 + (seed - 0.5) * 0.7 + 0.12, 0.0, 1.0)), vec3(0.420, 0.620, 0.110), top);
    vWorld = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
export const HEAD_V = `
attribute vec4 aSpot; // xz, seed, hue
${NOISE}
${WAKE}
${LAND}
varying vec3 vWorld;
varying vec3 vPetal;
varying vec2 vAt;
void main() {
    vAt = position.xy;
    vec2 at = aSpot.xy; float age = wakeAge(at) - fract(aSpot.z * 5.3) * 0.75, away = distance(uStand.xz, at);
    float size = sprout(age * 0.95) * smoothstep(38.0, 48.0, away) * (0.075 + 0.075 * fract(aSpot.z * 3.7)) * (1.0 + away * 0.006);
    vWorld = vec3(at.x, landHeight(at) + 0.42 + 0.30 * aSpot.z, at.y);
    vPetal = aSpot.w < 0.50 ? vec3(0.93, 0.92, 0.84) : aSpot.w < 0.84 ? vec3(0.96, 0.74, 0.12) : vec3(0.36, 0.58, 0.95);
    if (size < 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec3 look = normalize(cameraPosition - vWorld), across = normalize(cross(vec3(0.0, 1.0, 0.0), look)), up = cross(look, across);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld + (across * position.x + up * position.y * 0.72) * size, 1.0);
}`;
export const HEAD_F = `
${AIR}
varying vec3 vWorld;
varying vec3 vPetal;
varying vec2 vAt;
void main() {
    // Five petals round a yellow heart, once a flower is more than a few pixels large.
    float r = length(vAt), large = 1.0 - smoothstep(0.10, 0.22, fwidth(r));
    if (r > mix(0.86, 0.56 + 0.32 * abs(cos(2.5 * atan(vAt.y, vAt.x + 0.0001))), large)) discard;
    vec3 c = mix(vPetal * (0.84 + 0.18 * r), vec3(0.92, 0.60, 0.10), (1.0 - smoothstep(0.20, 0.28, r)) * large);
    gl_FragColor = vec4(inHaze(sunlit(c, 0.92), vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const BLOOM = `
uniform float uTime;
uniform vec3 uWalker;
/** False where no flower grows or the wave has not passed. \`lean\` is how far the head is pushed, per metre of stem. */
bool stand(vec4 root, vec4 form, out vec3 base, out vec2 lean, out float high, out float age, out vec3 cov) {
    vec2 at = root.xy; float seed = root.z;
    base = vec3(at.x, 0.0, at.y); lean = vec2(0.0); high = 0.0;
    age = wakeAge(at) - 0.18 - fract(seed * 5.3) * 0.75;
    cov = coverAt(at);
    float grows = smoothstep(0.43, 0.37, cov.x + (fract(seed * 9.1) - 0.5) * 0.05);
    if (age < 0.0 || grows < 0.05) return false;
    float turf = 0.62 * (0.30 + 0.62 * cov.z) * smoothstep(0.55, 0.34, cov.x);
    high = (turf * (1.08 + 0.24 * fract(seed * 3.3)) + form.x) * grows * sprout(age * 0.95);
    base.y = landHeight(at) * smoothstep(0.0, 1.5, age) - 0.01;
    float roll = noise2(at * 0.085 - vec2(uTime * 0.62, uTime * 0.24)), gust = smoothstep(0.42, 0.86, roll);
    lean = vec2(0.86, 0.34) * (0.08 + gust * 0.50) + vec2(sin(uTime * 2.3 + at.x * 1.3 + seed * 6.0), cos(uTime * 2.0 + at.y * 1.5 + seed * 5.0)) * (0.05 + 0.06 * gust);
    vec2 off = at - uWalker.xz; float d = length(off);
    lean += off / max(d, 0.05) * smoothstep(0.95, 0.10, d) * 1.3 * smoothstep(0.7, 0.2, uWalker.y);
    vec2 out1 = at - uFrom.xz; lean += out1 / max(length(out1), 0.1) * exp(-age * 2.4) * 0.9 * step(uWave, 60.0);
    // Each stem has a lean of its own.
    lean += vec2(cos(form.z), sin(form.z)) * (0.06 + 0.16 * fract(seed * 7.7));
    float b = length(lean); lean *= min(1.0, 1.2 / max(b, 0.01));
    return true;
}
/** A point on the stem: t is 0 at the root and 1 at the head. */
vec3 stemAt(vec3 base, vec2 lean, float high, float t) {
    return base + vec3(lean.x, 0.0, lean.y) * t * t * high + vec3(0.0, t * high * (1.0 - 0.36 * dot(lean, lean) * t), 0.0);
}
/** Flowers look toward the sun, each a little its own way, and nod with the wind. */
vec3 faceAt(vec4 root, vec4 form, vec2 lean) {
    float a = form.z * 3.0 + root.z * 9.0;
    return normalize(vec3(0.0, 0.62, 0.0) + uSun * 0.85 + vec3(cos(a), 0.0, sin(a)) * (0.20 + 0.45 * fract(root.z * 3.7)) + vec3(lean.x, 0.0, lean.y) * 0.45);
}
`;
export const PAINT = `
void paints(float kind, float hue, out vec3 foot, out vec3 tip, out vec3 heart) {
    if (kind < 0.5) { foot = vec3(0.86, 0.94, 0.72); tip = mix(vec3(1.15, 1.15, 1.10), vec3(1.15, 1.09, 0.99), hue); heart = vec3(1.25, 0.66, 0.03); }
    else if (kind < 1.5) { foot = vec3(1.15, 0.66, 0.02); tip = mix(vec3(1.12, 0.84, 0.07), vec3(1.12, 0.94, 0.24), hue); heart = vec3(1.05, 0.58, 0.02); }
    else if (kind < 2.5) { foot = vec3(0.72, 0.90, 1.08); tip = mix(vec3(0.15, 0.46, 1.08), vec3(0.28, 0.64, 1.12), hue); heart = vec3(1.20, 0.90, 0.16); }
    else if (kind < 3.5) { foot = mix(vec3(1.10, 0.84, 0.26), vec3(1.10, 0.66, 0.17), hue); tip = mix(vec3(1.12, 1.02, 0.70), vec3(1.12, 0.88, 0.46), hue); heart = vec3(1.02, 0.56, 0.06); }
    else { foot = vec3(0.90, 0.07, 0.015); tip = mix(vec3(1.25, 0.28, 0.03), vec3(1.25, 0.46, 0.06), hue); heart = tip; }
}
`;
export const FLOWER_V = (close) => `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_vertex>
attribute vec2 aPart;
attribute vec4 aRoot;
attribute vec4 aForm;
uniform vec3 uSun;
${NOISE}
${WAKE}
${LAND}
${COVER}
${BLOOM}
${PAINT}
${LAMPS}
varying vec2 vAt;      // petal: across and along. disc: the flat of the flower
varying float vPart;   // 0 stem, 1 petal, 2 heart
varying float vKind;
varying float vLit;
varying float vBlur;
varying vec3 vFoot;
varying vec3 vTip;
varying vec3 vHeart;
varying vec3 vWorld;
varying vec3 vMagic;
void main() {
    vAt = position.xy; vPart = aPart.x; vKind = aRoot.w; vLit = 1.0; vBlur = 0.0;
    vFoot = vec3(0.0); vTip = vec3(0.0); vHeart = vec3(0.0); vWorld = vec3(0.0); vMagic = vec3(0.0);
    vec4 mvPosition = vec4(0.0), gone = vec4(2.0, 2.0, 2.0, 1.0); vec3 transformedNormal = vec3(0.0, 1.0, 0.0);
    vec4 root = aRoot; float seed = root.z;
    float kind = root.w, away = distance(uStand.xz, root.xy), swap = ${CLOSE.toFixed(1)} + 1.2 * seed + ${SPIKES_ON.toFixed(1)} * step(3.5, kind);
    vKind = kind;
    if (away ${close ? ">" : "<="} swap) { gl_Position = gone; return; }
    vec3 base, cov; vec2 lean; float high, age;
    if (!stand(root, aForm, base, lean, high, age, cov)) { gl_Position = gone; return; }
    vec3 head = stemAt(base, lean, high, 1.0), n = faceAt(root, aForm, lean), p = head;
    // Buds open after the stem is up. Against the lens they shrink away; far off they are drawn a little large so drifts stay bright.
    float open = smoothstep(0.35, 1.35, age), size = aForm.y * smoothstep(0.02, 0.6, age) * smoothstep(0.30, 0.95, distance(cameraPosition, head)) * (1.0 + 0.55 * smoothstep(8.0, 34.0, away));
    if (size < 0.002) { gl_Position = gone; return; }
    paints(kind, aForm.w, vFoot, vTip, vHeart);
    vec3 look = normalize(cameraPosition - head), sideways = normalize(cross(vec3(0.0, 1.0, 0.0), look));
    bool spike = kind > 3.5;
    if (aPart.x < 0.5) {
        float t = position.y * (spike ? 0.98 : 1.0);
        p = stemAt(base, lean, high, t) + sideways * position.x * (${close ? "0.0034" : "0.0030 + 0.00032 * away"}) * (1.0 - 0.45 * t);
        vFoot = greenAt(root.xy, cov.y) * 0.85; vTip = vec3(0.30, 0.56, 0.09);
    } else {
${close ? `
        vec3 u = normalize(cross(n, vec3(0.31, 0.12, 0.94))), w = cross(n, u);
        if (aPart.x > 1.5) {
            // The heart is a low dome.
            float r = length(position.xy), wide = kind < 0.5 ? 0.30 : kind < 1.5 ? 0.21 : 0.17;
            if (spike) { gl_Position = gone; return; }
            p = head + size * (wide * (u * position.x + w * position.y) + n * (0.10 + 0.13 * (1.0 - r * r)) * wide * 3.0);
            vLit = 0.80 + 0.20 * dot(normalize(n + (u * position.x + w * position.y) * 0.8), uSun);
        } else {
            // Ten slips: ten petals for a daisy, five broad ones in two halves, or florets up a spike.
            float slip = aPart.y, v = position.y, s = position.x, count = 10.0, k = slip;
            bool halves = kind > 0.5 && !spike;
            if (halves) { k = floor(slip * 0.5); float right = slip - k * 2.0; s = right > 0.5 ? (s + 1.0) * 0.5 : (s - 1.0) * 0.5; count = 5.0; }
            float own = fract(seed * 13.7 + k * 0.618), a = (k + (own - 0.5) * 0.22) / count * 6.28318 + aForm.z, prof, wide, cup, rim = 0.0, start = 0.13;
            if (spike) {
                float up = k / 9.0, e = mix(0.45, 1.32, up) + (own - 0.5) * 0.3; a = k * 2.39996 + aForm.z;
                vec3 axis = normalize(vec3(lean.x, 1.1, lean.y)), d = normalize(cross(axis, vec3(cos(a), 0.0, sin(a)))), e2 = cross(axis, d);
                float long1 = size * mix(1.0, 0.72, up) * (0.85 + 0.3 * own) * open; prof = 0.42 * sin(3.1416 * pow(clamp(v, 0.0, 1.0) * 0.96 + 0.02, 0.72)) * (1.0 - 0.2 * v);
                float curl = e + 0.55 * v * v;
                vec3 dir = d * cos(curl) + axis * sin(curl), back = axis * cos(curl) - d * sin(curl);
                p = stemAt(base, lean, high, mix(0.60, 0.985, up)) + dir * v * long1 + e2 * s * prof * long1 * 0.55 + back * abs(s) * prof * long1 * 0.25;
                vLit = 0.78 + 0.22 * dot(normalize(back + d * 0.4), uSun);
                vAt = vec2(s, v);
            } else {
                if (kind < 0.5) { wide = 0.20; cup = 0.10 + (own - 0.5) * 0.35; prof = mix(0.45, 1.0, smoothstep(0.0, 0.55, v)) * (v > 0.95 ? 0.50 : 1.0); }
                else if (kind < 1.5) { wide = 0.50; cup = 0.62; prof = mix(0.20, 1.0, smoothstep(0.0, 0.62, v)) * (v > 0.95 ? 0.62 : 1.0); }
                else if (kind < 2.5) { wide = 0.49; cup = 0.16; prof = mix(0.24, 1.0, smoothstep(0.0, 0.62, v)) * (v > 0.95 ? 0.55 : 1.0); }
                else { wide = 0.46; cup = 0.30; prof = mix(0.16, 1.0, smoothstep(0.0, 0.70, v)) * (v > 0.95 ? 0.80 : 1.0); rim = -0.16; }
                // Round the end of a broad petal: the middle reaches farthest, or dips where the petal is notched.
                float reach = v * (1.0 + (halves ? (rim < 0.0 ? rim * (1.0 - abs(s)) * v : -0.10 * s * s * v) : 0.0)) * (0.90 + 0.20 * own);
                float r = start + reach * (1.0 - start), shut = 1.42 * (1.0 - open);
                vec3 d = u * cos(a) + w * sin(a), e2 = cross(n, d);
                float flat1 = r * cos(shut), tall = r * sin(shut) + cup * r * r * (1.0 - 0.35 * r) + s * s * prof * wide * 0.24 - (kind < 0.5 ? 0.10 * v * v : 0.0);
                p = head + size * (d * flat1 + n * tall + e2 * s * prof * wide * mix(0.45, 1.0, open));
                vec3 bent = normalize(n - d * (2.0 * cup * r) - e2 * s * 0.45);
                vLit = 0.70 + 0.30 * dot(bent, uSun);
                vAt = vec2(s, v);
            }
        }` : `
        if (spike) {
            float t = 0.79 + position.y * 0.22;
            p = stemAt(base, lean, high, t) + sideways * position.x * size * (0.40 - 0.10 * position.y);
        } else {
            // Turned part way to the lens, or a drift would vanish edge on.
            n = normalize(n + look * (0.15 + 0.55 * smoothstep(9.0, 26.0, away)));
            vec3 u = normalize(cross(n, vec3(0.31, 0.12, 0.94))), w = cross(n, u);
            p = head + size * open * (u * position.x + w * position.y);
        }
        vLit = 0.72 + 0.28 * dot(n, uSun);
        vBlur = smoothstep(13.0, 24.0, away);`}
    }
    // The whole flower takes the shade at its foot, as the grass does.
    transformedNormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    mvPosition = viewMatrix * vec4(base + vec3(0.0, 0.06, 0.0), 1.0);
    #include <shadowmap_vertex>
    vMagic = lamplight(mvPosition.xyz, transformedNormal);
    vMagic += vec3(1.25, 1.10, 0.45) * exp(-age * 2.4) * step(uWave, 60.0);
    vWorld = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
export const FLOWER_F = (close) => `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${AIR}
varying vec2 vAt;
varying float vPart;
varying float vKind;
varying float vLit;
varying float vBlur;
varying vec3 vFoot;
varying vec3 vTip;
varying vec3 vHeart;
varying vec3 vWorld;
varying vec3 vMagic;
void main() {
    vec3 paint; float v = clamp(vAt.y, 0.0, 1.0);
    if (vPart < 0.5) { paint = mix(vFoot, vTip, v); }
${close ? `
    else if (vPart < 1.5) {
        paint = mix(vFoot, vTip, smoothstep(0.0, vKind < 0.5 ? 0.45 : vKind > 1.5 && vKind < 2.5 ? 0.34 : 0.62, v));
        // Fine veins, a crease down the middle and a pale lip.
        float vein = abs(fract(vAt.x * 2.5 + 0.5) - 0.5) * 2.0;
        paint *= 1.0 - 0.10 * smoothstep(0.35, 0.0, vein) * (1.0 - v * 0.6) - 0.10 * smoothstep(0.16, 0.0, abs(vAt.x)) * (1.0 - v);
        paint = mix(paint, vec3(1.0, 0.98, 0.92), 0.16 * smoothstep(0.70, 1.0, v));
        if (vKind > 3.5) { paint = mix(paint, vec3(1.0, 0.66, 0.16), 0.55 * smoothstep(0.72, 1.0, v)); }
        // From behind, a petal is thinner in colour and greener at the foot.
        if (!gl_FrontFacing) { paint = mix(paint * 0.80, vec3(0.36, 0.52, 0.14), 0.45 * (1.0 - smoothstep(0.0, 0.45, v))); }
    } else {
        float r = length(vAt); paint = mix(vHeart * vec3(1.0, 1.12, 1.4), vHeart * 0.72, smoothstep(0.25, 1.0, r));
    }` : `
    else if (vKind > 3.5) {
        // Florets stand out on either side by turns.
        float y = clamp(vAt.y * 0.5 + 0.5, 0.0, 1.0), step1 = fract(y * 3.6 + step(0.0, vAt.x) * 0.5), w = (0.95 - 0.55 * y) * (0.42 + 0.58 * pow(max(0.0, sin(3.1416 * pow(step1, 1.6))), 0.8)) * smoothstep(1.0, 0.9, y);
        if (abs(vAt.x) > mix(w, 0.55, vBlur)) discard;
        paint = mix(vFoot, vTip, smoothstep(0.0, 0.55, y + abs(vAt.x) * 0.2)); paint = mix(paint, vec3(1.0, 0.66, 0.16), 0.4 * smoothstep(0.7, 1.0, y));
    } else {
        float r = length(vAt), a = atan(vAt.y, vAt.x), k = vKind < 0.5 ? 5.0 : 2.5, edge = 0.68 + 0.32 * pow(abs(cos(a * k)), 0.5);
        if (r > mix(edge, 0.92, vBlur)) discard;
        paint = mix(vFoot, vTip, smoothstep(0.15, vKind > 1.5 && vKind < 2.5 ? 0.42 : 0.55, r)) * mix(0.84 + 0.16 * edge, 0.93, vBlur);
        paint = mix(vHeart, paint, smoothstep(0.24, 0.32, r + vBlur * 0.06 - (vKind < 0.5 ? 0.04 : -0.06)));
    }`}
    // Petals are thin, so even in shade some light is left in them.
    float light = mix(vPart < 0.5 ? 0.0 : 0.20, 1.0, getShadowMask()) * clamp(vLit, 0.0, 1.0);
    // Light comes through petals held against the sun.
    float through = pow(max(0.0, dot(normalize(vWorld - cameraPosition), uSun)), 3.0) * getShadowMask() * step(0.5, vPart);
    vec3 c = sunlit(paint, light) + paint * vMagic + paint * through * 0.35;
    gl_FragColor = vec4(inHaze(c, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const ROCK_V = `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_vertex>
attribute vec2 aBase; // height of the whole rock, and how much later it comes
attribute vec4 aLook; // worn, hollow, open to the sky
attribute vec2 aLayer; // the layer it lies in, the tone of its flake
${NOISE}
${WAKE}
${LAND}
${LAMPS}
varying vec3 vWorld;
varying vec3 vRest;
varying vec3 vUp;
varying vec3 vMagic;
varying vec4 vFoot; // height above the ground, age, layer, height of the whole rock
varying vec4 vLook; // worn, hollow, open, tone
void main() {
    vec3 foot = modelMatrix[3].xyz, rest = (modelMatrix * vec4(position, 1.0)).xyz;
    mat3 m = mat3(modelMatrix); vec3 up1 = normalize(m * (normal / vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]))));
    float age = wakeAge(foot.xz) - 0.10 - aBase.y, high = aBase.x;
    vRest = rest; vUp = up1; vFoot = vec4(rest.y - landHeight(rest.xz), age, aLayer.x, high); vLook = vec4(aLook.xyz, aLayer.y); vMagic = vec3(0.0); vWorld = rest;
    vec4 mvPosition = vec4(0.0); vec3 transformedNormal = vec3(0.0, 1.0, 0.0);
    if (age <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    // It heaves up through the soil in two pushes, rocking as it comes, and settles.
    float up = mix(smoothstep(0.0, 0.55, age), sprout(age * 0.95), 0.6), rock1 = exp(-age * 3.4) * sin(age * 13.0) * 0.16;
    vec3 p = rest - foot;
    p.y += p.x * rock1; p.x -= p.y * rock1;
    p.y -= (high + 0.35) * (1.0 - up);
    vWorld = vec3(foot.x, foot.y * smoothstep(0.0, 1.5, age + 0.10), foot.z) + p;
    transformedNormal = normalize((viewMatrix * vec4(up1, 0.0)).xyz);
    mvPosition = viewMatrix * vec4(vWorld, 1.0);
    vMagic = lamplight(mvPosition.xyz, transformedNormal);
    gl_Position = projectionMatrix * mvPosition;
    #include <shadowmap_vertex>
}`;
export const ROCK_F = `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${NOISE}
${AIR}
${COVER}
uniform sampler2D uStrokes;
varying vec3 vWorld;
varying vec3 vRest;
varying vec3 vUp;
varying vec3 vMagic;
varying vec4 vFoot;
varying vec4 vLook;
uniform sampler2D uFace;
void main() {
    vec3 flat1 = normalize(vUp), p = vRest; float worn = vLook.x, hollow = vLook.y, open = mix(vLook.z, max(vLook.z, 0.72), smoothstep(0.18, 0.04, vFoot.x)), tone = vLook.w;
    // Brush strokes laid on from the side a spot looks to.
    vec3 w = pow(abs(flat1), vec3(6.0)); w /= w.x + w.y + w.z;
    const float size = 0.33;
    vec3 t = texture2D(uStrokes, p.zy * size).rgb * w.x + texture2D(uStrokes, p.xz * size).rgb * w.y + texture2D(uStrokes, p.xy * size + 0.37).rgb * w.z;
    float away = distance(uStand, vWorld), near = 1.0 - smoothstep(12.0, 55.0, away), broad = t.r - 0.5, fine = (t.b - 0.5) * near, wide = noise2(p.xz * 0.8 + p.y * 0.6);
    // The chiselled face, laid on in the same way: how it leans turns the light, facet by facet; its cracks and a few of its crests are painted.
    const float tile = 0.38462;
    vec3 r1 = texture2D(uFace, p.zy * tile).rgb - 0.5, r2 = texture2D(uFace, p.xz * tile).rgb - 0.5, r3 = texture2D(uFace, p.xy * tile + vec2(0.37, 0.21)).rgb - 0.5;
    vec3 lean = vec3(0.0, r1.y, r1.x) * w.x + vec3(r2.x, 0.0, r2.y) * w.y + vec3(r3.x, r3.y, 0.0) * w.z;
    // The same face once more, much smaller: grain and pits, which only a near lens sees.
    const float small1 = 1.41;
    vec3 g1 = texture2D(uFace, p.zy * small1 + 0.31).rgb - 0.5, g2 = texture2D(uFace, p.xz * small1 + 0.57).rgb - 0.5, g3 = texture2D(uFace, p.xy * small1 + 0.13).rgb - 0.5;
    lean += (vec3(0.0, g1.y, g1.x) * w.x + vec3(g2.x, 0.0, g2.y) * w.y + vec3(g3.x, g3.y, 0.0) * w.z) * 0.30;
    float grain = g1.z * w.x + g2.z * w.y + g3.z * w.z;
    vec3 n = normalize(flat1 - lean * 2.5); float line = r1.z * w.x + r2.z * w.y + r3.z * w.z, crest = clamp(line * 2.2, 0.0, 1.0), crack = clamp(-line * 2.1, 0.0, 1.0);
    float level = smoothstep(0.35, 0.85, flat1.y), foot = vFoot.x / clamp(vFoot.w * 0.9, 0.06, 1.0); // foot: 0 on the ground, 1 a metre up on a large rock and at the top of a pebble
    // Every flake has a tone of its own, from cool grey to warm sand.
    float k = clamp(tone * 0.95 + broad * 0.9 + (wide - 0.5) * 0.5 + level * 0.25, 0.0, 1.0);
    vec3 c = mix(${hex("#9B9F9F")}, ${hex("#CDC3AD")}, k);
    c *= 1.0 + broad * 0.34 + fine * 0.26 + clamp(grain, -0.30, 0.04) * 0.8;
    // Thin layers: here and there a dark line with a pale one under it.
    float s = vFoot.z * 3.0 + (wide - 0.5) * 0.9 + fine * 0.12 + broad * 0.10, row = floor(s), f = s - row, a = (f - 0.5) / 0.07, b = (f - 0.33) / 0.08;
    float some = smoothstep(0.50, 0.68, hash1(vec2(row, 5.0)) * 0.55 + noise2(vec2(p.x + p.z, p.z - p.x) * 0.8 + row * 3.0) * 0.55) * (1.0 - level) * near;
    c *= (1.0 - 0.24 * some * exp(-a * a)) * (1.0 + 0.16 * some * exp(-b * b));
    // Hollows and cracks.
    c *= mix(vec3(1.0), vec3(0.46, 0.45, 0.52), clamp(hollow * 1.3, 0.0, 1.0) * 0.85);
    c *= mix(vec3(1.0), vec3(0.40, 0.39, 0.46), crack * 0.9);
    // At the foot it takes the colour of the ground it stands in.
    vec3 ground = coverAt(p.xz); float soil = smoothstep(0.42, 0.56, ground.x);
    c = mix(c, mix(vec3(0.330, 0.400, 0.150), vec3(0.560, 0.440, 0.230), soil), 0.60 * smoothstep(0.34, 0.0, foot + broad * 0.3 + (wide - 0.5) * 0.3) * smoothstep(0.05, 0.40, vFoot.w));
    // Moss where it looks up, in cushions with a clear edge; under that edge the rock is damp.
    float edge = (wide - 0.5) * 0.50 + broad * 0.42 + fine * 0.34, look = flat1.y + (n.y - flat1.y) * 0.5 + edge * 0.5 + (noise2(p.xz * 0.8 + 5.0) - 0.5) * 0.55 - 0.25 * worn + 0.30 * smoothstep(0.30, 0.0, vFoot.x + edge * 0.4) * (1.0 - soil) - 0.6 * smoothstep(0.32, 0.18, vFoot.w);
    float moss = smoothstep(0.86, 0.86 + max(0.04, fwidth(look)), look), damp = smoothstep(0.76, 0.86, look) * (1.0 - moss);
    vec3 green = mix(${hex("#4B8033")}, ${hex("#88B64C")}, clamp(0.5 + broad * 1.3 + fine * 1.2 + (tone - 0.5) * 0.5, 0.0, 1.0));
    green = mix(green, vec3(0.370, 0.560, 0.105), (1.0 - smoothstep(0.88, 0.99, look)) * 0.5);
    float rubbed = max(worn * smoothstep(-0.30, 0.20, fine + broad + (wide - 0.5) * 0.6), crest * 0.24);
    c = mix(c, vec3(0.860, 0.785, 0.610), rubbed * (0.45 + 0.40 * smoothstep(-0.2, 0.6, n.y)));
    c *= mix(vec3(1.0), vec3(0.62, 0.68, 0.55), damp);
    c = mix(c, green, moss);

    // Planes in warm light and in cool shade, with a short, brushed border between them.
    float d = dot(n, uSun), cast = getShadowMask(), light = cast * smoothstep(0.08, 0.28, d + broad * 0.08 + fine * 0.06), up = n.y * 0.5 + 0.5;
    vec3 lit = sunlit(c, 1.0) * mix(0.62, 1.10, smoothstep(0.08, 0.92, d + broad * 0.06)) * mix(0.70, 1.0, open);
    // Shade is the cool teal of the shade under the trees, never darker than that: a rock must not be a hole in the picture.
    vec3 shade = sunlit(c, 0.0) * vec3(1.42, 1.26, 1.06) * mix(0.92, 1.62, up * up) * mix(0.66, 1.06, open);
    // The ground throws some of its warmth back up, and the sky a pale line along worn edges.
    shade += c * vec3(0.100, 0.080, 0.030) * (1.0 - up) * (1.0 - smoothstep(0.0, 1.0, vFoot.x)) * open + c * vec3(0.07, 0.10, 0.12) * rubbed * 1.8 * up;
    // Round a small stone the bright ground lies on all sides, so its shaded side is never far from the light one. In the shade of something else it is as dark as the rest.
    shade = mix(shade, shade * mix(0.80, 1.20, cast) + c * vec3(0.200, 0.165, 0.095) * (0.4 + 0.6 * soil) * cast, smoothstep(0.40, 0.10, vFoot.w));
    // Darker where it meets the ground, softly.
    c = mix(shade, lit, light) * mix(0.62, 1.0, smoothstep(-0.02, 0.24, foot + broad * 0.08)) + c * vMagic;
    c += vec3(0.85, 0.88, 0.32) * exp(-max(0.0, vFoot.y) * 3.6) * 0.75;
    gl_FragColor = vec4(inHaze(c, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const COLLAR_V = `
attribute vec2 aBase;
attribute float aSoft; // 1 under the rock to 0 at the rim of the collar
${NOISE}
${WAKE}
${LAND}
varying float vDark;
void main() {
    vec2 foot = modelMatrix[3].xz, at = (modelMatrix * vec4(position, 1.0)).xz; float age = wakeAge(foot) - 0.10 - aBase.y;
    // A little farther out on the side away from the sun.
    at += vec2(0.845, -0.535) * (1.0 - aSoft) * 0.10 * min(1.0, aBase.x);
    // A few millimetres over the ground, which itself lies 0.012 low: whatever of a rock is lower than this is darkened too. On the hills the ground is made of large triangles, so there it needs more.
    vec3 p = vec3(at.x, landHeight(at) - 0.008 + 0.0004 * distance(uStand.xz, at) + 0.05 * smoothstep(25.0, 34.0, length(at)), at.y);
    vDark = aSoft * (0.45 + 0.55 * smoothstep(0.05, 0.30, aBase.x)) * smoothstep(0.1, 0.7, age) * mix(1.0, 0.45, smoothstep(25.0, 34.0, length(at))) * (1.0 - smoothstep(60.0, 90.0, distance(uStand.xz, at)));
    gl_Position = age <= 0.1 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
export const COLLAR_F = `
varying float vDark;
void main() { float k = clamp(vDark, 0.0, 1.0); gl_FragColor = vec4(0.006, 0.016, 0.018, 0.62 * k * k * (3.0 - 2.0 * k)); }`;
export const AROUND = `
float around(float az, float fine, float drift, float other) {
    float n = noise2(vec2(az * fine + drift, other)), k = smoothstep(2.4, 3.0, abs(az));
    return k > 0.0 ? mix(n, noise2(vec2((az < 0.0 ? az + 6.2831853 : az) * fine + drift, other)), k) : n;
}
`;
export const FAR0 = `
uniform vec3 uMist;
uniform float uTime;
vec3 farAir(vec3 c, vec3 world, float born) {
    vec3 ray = world - cameraPosition; float d = distance(world, uStand), toward = pow(max(0.0, dot(normalize(ray), uSun)), 5.0);
    vec3 blue = vec3(0.150, 0.440, 0.670) + vec3(0.30, 0.22, 0.10) * toward;
    c = mix(c, blue, mix(0.34, 0.80, smoothstep(235.0, 365.0, d)) + 0.10 * toward);
    float az = atan(ray.x, -ray.z), roll = around(az, 9.0, uTime * 0.020, d * 0.03) * 0.65 + around(az, 26.0, -uTime * 0.035, d * 0.05 + world.y * 0.10) * 0.35;
    float deep = exp(-max(0.0, world.y - 4.0 - 14.0 * roll) / 15.0);
    c = mix(c, uMist + vec3(0.30, 0.22, 0.10) * toward, clamp(deep * mix(0.92, 1.0, smoothstep(250.0, 340.0, d)), 0.0, 1.0));
    return mix(uMist, c, born);
}
`;
export const RISE = `
/** 0 before the spot starts to rise, 1 when it stands. */
float risen(float late) { float t = clamp((uWave - ${RISES.toFixed(2)} - late) / ${RISING.toFixed(2)}, 0.0, 1.0); return 1.0 - (1.0 - t) * (1.0 - t) * (1.0 - t); }
`;
export const FAR_V = `
attribute vec4 aLook;
${RISE}
varying vec3 vWorld;
varying vec3 vUp;
varying vec2 vKind;
varying float vBorn;
varying float vHigh;
void main() {
    float up = risen(aLook.z); vBorn = up; vKind = aLook.xy; vUp = normal; vHigh = position.y;
    vWorld = position - vec3(0.0, (1.0 - up) * aLook.w, 0.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
export const FAR_F = `
${NOISE}
${AIR}
${AROUND}${FAR0}
varying vec3 vWorld;
varying vec3 vUp;
varying vec2 vKind;
varying float vBorn;
varying float vHigh;
void main() {
    vec3 n = normalize(vUp), c; float sun = dot(n, uSun);
    if (vKind.x > 0.5) {
        // Rock: long downward strokes of a dry brush over each flat face.
        float along = dot(vWorld.xz, normalize(vec2(-n.z, n.x) + 0.0001)), stroke = noise2(vec2(along * 0.55 + vKind.y * 9.0, vHigh * 0.045)), dry = noise2(vec2(along * 1.7 + vKind.y * 5.0, vHigh * 0.11));
        float light = smoothstep(-0.05, 0.42, sun + (stroke - 0.5) * 0.30 + (dry - 0.5) * 0.16);
        c = sunlit(mix(vec3(0.300, 0.360, 0.420), vec3(0.560, 0.590, 0.580), stroke * 0.6 + dry * 0.4), light);
        // Neighbouring faces differ in the shade too, by the light of the open sky to one side.
        c *= mix(0.92 + 0.42 * dot(n, vec3(0.535, 0.0, 0.845)) + 0.12 * n.y, 1.0, light * 0.7);
    } else {
        // Turf with darker woods in the folds.
        float r = length(vWorld.xz), a = atan(vWorld.x, -vWorld.z), wood = smoothstep(0.50, 0.58, around(a, r * 0.030, 0.0, vHigh * 0.11 + r) * 0.55 + around(a, r * 0.10, 0.0, vHigh * 0.24 + 5.0) * 0.30 + around(a, r * 0.42, 0.0, vHigh * 0.6) * 0.15);
        c = sunlit(mix(vec3(0.360, 0.600, 0.110), vec3(0.120, 0.360, 0.120), wood), smoothstep(-0.10, 0.62, sun));
    }
    // Mist gathers where a wall stands on the ground. Rock carries the height of that line, plus ten, in vKind.x.
    if (vKind.x > 0.5) c = mix(c, uMist, exp(-max(0.0, vHigh - vKind.x + 10.0) / 8.0) * 0.80);
    gl_FragColor = vec4(farAir(c, vWorld, vBorn), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const CARD_V = `
attribute vec4 aSpot;
attribute vec4 aWay;
${RISE}
varying vec2 vUv;
varying vec3 vWorld;
varying vec4 vWay;
varying float vBorn;
void main() {
    float up = risen(aWay.y); vBorn = up; vWay = aWay; vUv = vec2(position.x, position.y);
    vec2 to = normalize(cameraPosition.xz - aSpot.xz); vec3 foot = aSpot.xyz - vec3(0.0, (1.0 - up) * aWay.z, 0.0);
    vWorld = foot + (vec3(to.y, 0.0, -to.x) * position.x * (aWay.x > 0.72 ? 0.62 : 1.05) + vec3(0.0, position.y, 0.0)) * aSpot.w;
    gl_Position = up <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
export const CARD_F = `
${NOISE}
${AIR}
${AROUND}${FAR0}
varying vec2 vUv;
varying vec3 vWorld;
varying vec4 vWay;
varying float vBorn;
void main() {
    float s = vWay.x * 57.0, d = 9.0, light = 0.0; vec2 p = vUv;
    if (vWay.x > 0.72) {
        // A fir: a narrow cone with drooping tiers.
        float tier = fract(p.y * 4.5 + 0.2); d = abs(p.x) - (1.0 - p.y) * (0.30 + 0.20 * (1.0 - tier)); d = max(d, 0.08 - p.y);
        light = clamp(0.5 - p.x * 1.6 + (tier - 0.5) * 0.5, 0.0, 1.0);
    } else {
        for (int i = 0; i < 6; i++) {
            // One broad head with smaller ones round it, over a short trunk.
            float k = float(i), a = k * 1.7 + s, b = hash1(vec2(k, s + 3.0)), out1 = i == 0 ? 0.0 : 0.17 + 0.08 * b;
            vec2 o = vec2(cos(a) * out1 * 1.15, 0.55 + sin(a) * out1), q = p - o; float r = i == 0 ? 0.27 : 0.15 + 0.07 * hash1(vec2(s + k, 5.0)), e = length(q) - r;
            if (e < d) { d = e; light = clamp(0.52 + dot(q / r, vec2(-0.42, 0.60)), 0.0, 1.0); }
        }
    }
    d += (noise2(p * 17.0 + s) - 0.5) * 0.10;
    d = min(d, max(abs(p.x) - 0.035, p.y - 0.4));
    float a = clamp(0.5 - d / max(fwidth(d), 0.001), 0.0, 1.0);
    if (a < 0.2) discard;
    vec3 c = sunlit(mix(vec3(0.100, 0.320, 0.130), vec3(0.260, 0.540, 0.140), light), smoothstep(0.25, 0.75, light));
    gl_FragColor = vec4(farAir(c, vWorld, vBorn), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const MIST_V = `
attribute vec2 aSoft;
varying vec3 vWorld;
varying vec2 vSoft;
void main() { vWorld = position; vSoft = aSoft; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
export const MIST_F = `
uniform float uTime;
uniform vec3 uMist;
uniform vec3 uSun;
${NOISE}
${AROUND}
varying vec3 vWorld;
varying vec2 vSoft;
void main() {
    float r = length(vWorld.xz), a = atan(vWorld.x, -vWorld.z);
    // Two sheets of noise sliding past each other, drawn out sideways, eat into the top of the bank.
    float puff = around(a, r * 0.018, uTime * 0.045, vWorld.y * 0.075 + r) * 0.6 + around(a, r * 0.052, -uTime * 0.07, vWorld.y * 0.16 - r) * 0.4;
    float thick = vSoft.x * smoothstep(vSoft.y * 0.85 - 0.15, vSoft.y * 0.85 + 0.30, puff) * smoothstep(${RISES.toFixed(2)}, ${(RISES + 1.5).toFixed(2)}, uWave);
    if (thick < 0.004) discard;
    float toward = pow(max(0.0, dot(normalize(vWorld - cameraPosition), uSun)), 5.0);
    gl_FragColor = vec4(uMist * 1.04 + vec3(0.30, 0.22, 0.10) * toward, thick);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const DRIFT_V = `
attribute vec4 aSpot; // place in the box, 0 to 1; seed
attribute vec2 aWhat; // kind, size
uniform float uTime;
uniform vec3 uMid;
uniform vec3 uSun;
${NOISE}
${WAKE}
${LAND}
varying vec2 vUv;
varying vec3 vWorld;
varying float vKind;
varying float vLit;
varying float vShow;
varying vec3 vTint;
vec3 turn(vec3 v, vec3 k, float a) { float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c); }
void main() {
    float kind = aWhat.x, seed = aSpot.w, s = seed * 6.2832, own = fract(seed * 7.31), t = uTime;
    vKind = kind; vUv = vec2(position.x + 0.5, 0.5 - position.y); vWorld = vec3(0.0); vLit = 1.0; vShow = 0.0;
    vTint = own < 0.4 ? vec3(1.0) : own < 0.7 ? vec3(1.0, 0.95, 0.80) : vec3(1.0, 0.90, 0.52);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    bool pollen = kind > 3.5, seedling = kind > 2.5 && !pollen;
    // Each rides the wind at its own pace, curling as it goes.
    float pace = pollen ? 0.22 + 0.20 * own : seedling ? 0.55 + 0.35 * own : 1.05 + 0.75 * own, fall = pollen ? 0.0 : seedling ? -0.05 : 0.13 + 0.10 * own;
    float curl = t * (pollen ? 0.5 + 0.5 * own : 1.1 + 0.8 * own) + s, wide = pollen ? 0.30 : seedling ? 0.16 : 0.30;
    vec3 p = aSpot.xyz * vec3(${SPAN.toFixed(1)}, ${TALL.toFixed(1)}, ${SPAN.toFixed(1)}) + vec3(0.93, 0.0, 0.37) * (pace * t + 0.5 * sin(t * 0.43 + s)) + vec3(-0.37 * cos(curl), 0.0, 0.93 * cos(curl)) * wide;
    vec2 mid = uStand.xz + (uMid.xz - uStand.xz) * 0.72;
    vec2 in1 = fract((p.xz - mid) / ${SPAN.toFixed(1)} + 0.5) - 0.5; p.xz = mid + in1 * ${SPAN.toFixed(1)};
    float up = fract((p.y - fall * t) / ${TALL.toFixed(1)});
    float rim = smoothstep(0.5, 0.40, max(abs(in1.x), abs(in1.y))) * smoothstep(0.0, 0.10, up) * smoothstep(1.0, 0.86, up);
    // Pollen and seeds keep low, over the grass.
    p.y = landHeight(p.xz) + 0.30 + (pollen ? up * 0.42 : seedling ? up * 0.60 : up) * ${TALL.toFixed(1)} + sin(curl) * wide * 0.8;
    float away = distance(cameraPosition, p), show = rim * smoothstep(0.9, 2.4, away) * smoothstep(0.5, 1.7, wakeAge(p.xz) - own);
    if (show < 0.01) return;
    vShow = show;
    vec3 q;
    if (pollen) {
        // It catches the sun as it turns: mostly faint, now and then a bright wink.
        float wink = pow(0.5 + 0.5 * sin(t * (1.3 + 1.6 * own) + s * 5.0), 6.0), toward = pow(max(0.0, dot(normalize(p - cameraPosition), uSun)), 2.0);
        vLit = (0.26 + 1.15 * wink) * (0.75 + 1.1 * toward); vShow = show;
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), over = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        q = (right * position.x + over * position.y) * aWhat.y * (0.7 + 0.8 * wink) * (1.0 + 0.05 * distance(uStand, p));
    } else if (seedling) {
        vec3 to = normalize(vec3(cameraPosition.x - p.x, 0.0, cameraPosition.z - p.z)), side = vec3(to.z, 0.0, -to.x);
        vec3 tall = normalize(vec3(0.0, 1.0, 0.0) + side * 0.30 * sin(t * 0.9 + s) + vec3(0.93, 0.0, 0.37) * 0.22);
        q = (normalize(cross(tall, to)) * position.x + tall * (position.y - 0.2)) * aWhat.y * show;
    } else {
        // The blade spins about its length while the length itself wheels and dips.
        float yaw = t * (0.5 + 0.5 * own) * (seed > 0.5 ? 1.0 : -1.0) + s * 3.0, dip = 0.55 * sin(t * 1.3 + s * 2.0);
        vec3 along = vec3(cos(yaw) * cos(dip), sin(dip), sin(yaw) * cos(dip)), n = turn(normalize(cross(along, vec3(-sin(yaw), 0.0, cos(yaw)))), along, t * (1.4 + 1.5 * own) + s), across = cross(along, n);
        float hollow = kind > 1.5 ? 0.55 : 0.30;
        q = (across * position.x + along * position.y + n * (hollow * position.y * position.y + abs(position.x) * 0.45 * hollow)) * aWhat.y * show;
        float sun = dot(n, uSun), eye = dot(n, cameraPosition - p);
        vLit = 0.72 + 0.34 * clamp(sun * sign(eye), -0.5, 1.0);
    }
    vWorld = p + q;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
export const DRIFT_F = `
${AIR}
uniform sampler2D uLife;
varying vec2 vUv;
varying vec3 vWorld;
varying float vKind;
varying float vLit;
varying float vShow;
varying vec3 vTint;
void main() {
    if (vKind > 3.5) {
        vec2 p = vUv * 2.0 - 1.0, q = clamp(1.0 - abs(p), 0.0, 1.0); float d = length(p);
        float star = (pow(q.x, 16.0) * pow(q.y, 2.0) + pow(q.y, 16.0) * pow(q.x, 2.0)) * clamp(vLit - 0.4, 0.0, 1.0), dot1 = pow(max(0.0, 1.0 - d * 1.9), 2.0);
        gl_FragColor = vec4(vec3(1.0, 0.95, 0.70) * (star * 0.9 + dot1 * 1.1) * vLit * vShow, 0.0);
    } else {
        vec4 c = texture2D(uLife, vec2((floor(vKind + 0.5) + clamp(vUv.x, 0.004, 0.996)) * 0.25, (2.0 + clamp(vUv.y, 0.004, 0.996)) * 0.25));
        // White, cream and pale yellow petals.
        if (abs(vKind - 2.0) < 0.5) { c.rgb *= vTint; }
        float a = vKind > 2.5 ? c.a * 0.9 * smoothstep(0.0, 0.5, vShow) : smoothstep(0.25, 0.75, c.a);
        if (a < 0.02) discard;
        // Leaves are lit from within when the sun is behind them.
        float through = pow(max(0.0, dot(normalize(vWorld - cameraPosition), uSun)), 2.0);
        vec3 lit = inHaze(sunlit(c.rgb * (vKind > 1.5 ? 1.15 : 1.0), clamp(vLit, 0.0, 1.0)) + c.rgb * through * 0.6, vWorld);
        gl_FragColor = vec4(lit * a, a);
    }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const SKY_V = `
varying vec3 vRay;
void main() {
    vRay = transpose(mat3(viewMatrix)) * vec3(position.x / projectionMatrix[0][0], position.y / projectionMatrix[1][1], -1.0);
    gl_Position = vec4(position.xy, 0.0, 1.0); // The far plane: depth is reversed.
}`;
export const SKY_F = `
uniform sampler2D uClouds;
uniform float uFine;
uniform float uRich;
uniform float uTime;
uniform vec3 uSun;
uniform vec3 uMist;
varying vec3 vRay;
${NOISE}
/** Tone and coverage of the painted clouds along an azimuth (0 ahead, turning right) and elevation, in radians. */
vec2 cloudAt(float az, float el, float fine) {
    float back = step(1.5708, abs(az));
    vec2 uv = vec2((az - back * sign(az) * 3.14159265) / 3.17649924 + 0.5, (el * 57.29578 + 1.0) / 48.0);
    vec4 t = textureLod(uClouds, uv, fine);
    return mix(t.rg, t.ba, back);
}
/** How far the clouds hereabouts have formed, 0 to 1. Neighbours are a little apart. */
float formed(float az, float el) {
    float t = clamp((uWave - ${GATHER.toFixed(2)}) / ${SWELL.toFixed(2)} * 1.3 - 0.3 * noise2(vec2(az * 2.4 + 9.0, el * 3.0)), 0.0, 1.0);
    return t * (2.0 - t) * 0.6 + t * t * (3.0 - 2.0 * t) * 0.4;
}
/** Where the clouds are thick, blurred so far that only their mass is left. */
float massAt(float az, float el) { return cloudAt(az, el, 5.0).y; }
void main() {
    vec3 d = normalize(vRay); float up = max(d.y, 0.0), toward = max(0.0, dot(d, uSun));
    float el = asin(clamp(d.y, -1.0, 1.0)), az = atan(d.x, -d.z);

    // Deep blue overhead, cyan lower down, bright mist on the horizon, all of it paler toward the sun.
    vec3 c = mix(vec3(0.020, 0.225, 0.640), vec3(0.090, 0.470, 0.870), exp(-up * 2.8));
    c = mix(c, uMist, exp(-up * 5.2) * 0.95);
    float glow = pow(toward, 5.0);
    c = mix(c, vec3(1.02, 0.99, 0.88), pow(toward, 7.0) * 0.52 + pow(toward, 60.0) * 0.45);
    c = mix(c, vec3(3.2, 2.9, 2.3), smoothstep(0.99930, 0.99965, toward));

    float come = uWave > ${SKY_DONE.toFixed(2)} ? 1.0 : formed(az, el);
    // Thin brushed wisps, high up and flat, so nothing pinches overhead. They fade in last.
    if (uRich > 0.5 && d.y > 0.22) {
        vec2 q = d.xz / (d.y + 0.12); q = mat2(0.82, 0.57, -0.57, 0.82) * q + vec2(uTime * 0.0016, 0.0);
        q.x += (noise2(q * 0.9) - 0.5) * 0.42;
        float strand = noise2(q * vec2(8.0, 0.9) + 4.0) * 0.55 + noise2(q * vec2(26.0, 1.7) + 9.0) * 0.45, patchy = noise2(q * vec2(1.7, 1.0) + 7.7);
        c = mix(c, vec3(1.0, 1.02, 1.04), smoothstep(0.34, 0.90, strand) * smoothstep(0.52, 0.86, patchy) * smoothstep(0.22, 0.60, d.y) * 0.5 * come * come);
    }

    // The painted clouds. They drift to and fro over many minutes, which keeps their light side toward the sun.
    float a = az + 0.10 * sin(uTime * 0.012), t = uTime;
    if (a > 3.14159265) a -= 6.2831853;
    if (a < -3.14159265) a += 6.2831853;
    vec2 swell = vec2(sin(el * 47.0 + a * 19.0 + t * 0.13) + 0.6 * sin(el * 96.0 - a * 57.0 + t * 0.21), sin(a * 41.0 - el * 23.0 + t * 0.11) + 0.6 * sin(a * 88.0 + el * 61.0 - t * 0.19)) * 0.0016;
    vec2 look = vec2(a, el) + swell; float body1 = 1.0;
    if (come < 1.0) {
        // While a cloud forms, each spot shows what lies farther out from its heart. The cloud is smaller for it, with the same crisp edge.
        vec2 inward = vec2(massAt(a + 0.035, el) - massAt(a - 0.035, el), massAt(a, el + 0.035) - massAt(a, el - 0.035));
        look -= inward / (length(inward) + 0.12) * 0.17 * (1.0 - come) * (1.0 - come);
        float heart = massAt(a, el) + (noise2(vec2(a, el) * 26.0 + t * 0.4) - 0.5) * 0.30, need = mix(1.12, -0.25, sqrt(come));
        body1 = smoothstep(need - 0.12, need + 0.12, heart) * smoothstep(0.0, 0.40, come);
    }
    vec2 cloud = cloudAt(look.x, look.y, uFine);
    // It starts as plain white vapour; its folds deepen as it fills.
    cloud.x = mix(0.68, cloud.x, smoothstep(0.10, 0.95, come));
    float cover = smoothstep(0.15, 0.85, cloud.y) * smoothstep(0.0, 0.06, el) * body1;
    vec3 body = mix(vec3(0.360, 0.520, 0.790), vec3(0.640, 0.810, 0.950), smoothstep(0.0, 0.5, cloud.x));
    body = mix(body, vec3(1.08, 1.10, 1.10), smoothstep(0.50, 0.78, cloud.x)); body = mix(body, vec3(1.38, 1.33, 1.22), smoothstep(0.74, 1.0, cloud.x));
    body += vec3(0.50, 0.38, 0.20) * glow * (0.3 + cloud.x);
    // Their feet sink into the mist.
    c = mix(c, mix(body, uMist, exp(-up * 13.0) * 0.95), cover);
    gl_FragColor = vec4(c, 1.0);

    // Blue climbs from the horizon into the grey behind a broad, soft front, with a pale band of morning along it.
    if (uWave < ${(BLUE + CLIMB).toFixed(2)}) {
        float x = max(0.0, uWave - ${BLUE.toFixed(2)}) / ${CLIMB.toFixed(2)}, drift = noise2(vec2(az * 2.6, el * 4.0 - uTime * 0.15)) * 0.6 + noise2(vec2(az * 6.5 + 3.0, el * 9.0 - uTime * 0.25)) * 0.4;
        float front = 1.75 * x * (0.45 + 0.55 * x) - 0.02, open = smoothstep(0.42, 0.0, max(el, 0.0) - front + (drift - 0.5) * 0.20) * smoothstep(0.0, 0.10, x);
        gl_FragColor = vec4(mix(c, vec3(0.98, 0.96, 0.84), open * (1.0 - open) * 1.1), open);
    }
    // Breaks up the bands that 8 bits would show in a smooth sky.
    gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 160.0;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
export const WHERE = `
uniform sampler2D tDepth;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uAhead;
uniform vec2 uRange;
uniform float uBack;
varying vec2 vUv;
/** How far in front of the lens, in metres. Depth is reversed: 1 near, 0 far. */
float metres(vec2 at) { float d = texture2D(tDepth, at).r; return uRange.x * uRange.y / (uRange.x + d * (uRange.y - uRange.x)); }
`;
export const VEIL_F = `
uniform sampler2D tScene;
${WHERE}
uniform vec3 uSun;
uniform vec4 uCrowns[${NTREES}];
uniform float uAir;
uniform vec2 uDrift;
uniform float uTime;
${NOISE}
/** Where the light that reaches a place comes past the ground: the same for all places on one ray of the sun. */
vec2 along(vec3 p) { return p.xz - uSun.xz / uSun.y * p.y; }
/** 0 sun, 1 the middle of the shadow of a cloud. */
float clouded(vec3 p) {
    vec2 q = (along(p) + uDrift) * 0.0165; q += (noise2(q * 1.7 + 3.1) - 0.5) * 0.5;
    return smoothstep(0.40, 0.68, noise2(q) * 0.66 + noise2(q * 2.6 + 5.0) * 0.25 + noise2(q * 6.3 + 1.0) * 0.09);
}
/** How deep a place lies in the shadow of the great crowns, 0 to 1; with under at 1 only of what lies below the leaves. */
float shaded(vec3 p, float under) {
    float k = 0.0;
    for (int i = 0; i < ${NTREES}; i++) {
        vec3 v = uCrowns[i].xyz - p; float t = dot(v, uSun), r = uCrowns[i].w;
        if (t > 0.0) k = max(k, (1.0 - smoothstep(r * 0.70, r * 1.04, sqrt(max(0.0, dot(v, v) - t * t)))) * smoothstep(under * r * 0.45, under * r * 0.95 + 0.001, t));
    }
    return k;
}
/** The holes in a crown (foliage.ts cuts them into its shadow at the same places), wide ones only, swaying a little with the leaves. */
float leaks(vec2 q, float fine) {
    q += vec2(sin(uTime * 0.7 + q.y * 0.6), cos(uTime * 0.55 + q.x * 0.5)) * 0.10;
    return smoothstep(0.50, 0.74, noise2(q * 1.05 + 3.0) * (1.0 - fine) + noise2(q * 2.1 + 3.0) * (0.25 + 0.75 * fine) * 0.8);
}
void main() {
    vec3 c = texture2D(tScene, vUv).rgb;
    if (uAir <= 0.0) { gl_FragColor = vec4(c, 1.0); return; }
    vec3 ray = uAhead + uRight * (vUv.x * 2.0 - 1.0) + uUp * (vUv.y * 2.0 - 1.0); float z = metres(vUv), stretch = length(ray), far = z * stretch - uBack; // 從站位算起的遠近
    bool sky = z > uRange.y * 0.985; vec3 at = uEye + ray * z, way = ray / stretch;
    float toward = max(0.0, dot(way, uSun)), light = dot(c, vec3(0.30, 0.59, 0.11));
    if (!sky) {
        // More between light and shade, by brightness alone, so that no colour grows louder: a little less of each, cool in the shade and warm in the light.
        vec3 rich = c * clamp(pow(max(light, 0.002) / 0.34, 0.26), 0.55, 1.18);
        // Strong greens, the grass in the sun above all, lose a little more than the rest.
        float top = max(rich.r, max(rich.g, rich.b)) + 0.0001, green = smoothstep(0.02, 0.22, (rich.g - rich.r) / top) * smoothstep(0.55, 0.90, 1.0 - min(rich.r, min(rich.g, rich.b)) / top);
        rich = mix(vec3(dot(rich, vec3(0.30, 0.59, 0.11))), rich, 0.96 - 0.12 * green) * mix(vec3(0.90, 1.00, 1.14), vec3(1.05, 1.00, 0.95), smoothstep(0.05, 0.42, light));
        c = mix(c, rich, uAir * (1.0 - 0.5 * smoothstep(60.0, 320.0, far)));
        // The shadows of clouds. What lies in the shade already darkens less.
        float k = clouded(at) * uAir * mix(0.45, 1.0, smoothstep(0.03, 0.22, light));
        c *= mix(vec3(1.0), vec3(0.36, 0.51, 0.66), k * mix(1.0, 0.72, smoothstep(80.0, 320.0, far)));
        // Flecks of sun under the crowns.
        float under = shaded(at, 0.0) * smoothstep(1.6, 0.2, at.y);
        if (under > 0.0) c = mix(c, c * vec3(3.1, 2.25, 1.55), leaks(along(at), 0.7) * under * uAir * 0.75 * (1.0 - smoothstep(0.10, 0.30, light)));
    }
    // Shafts: the light that hangs in the air between the lens and the place, where it has come through a crown. Only low, under the crowns, where the air is damp.
    const float STEPS = 22.0; float sum = 0.0, end = min(far, 52.0), start = 2.5;
    if (end > start) {
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        for (float i = 0.0; i < STEPS; i += 1.0) {
            vec3 p = uEye + way * (uBack + mix(start, end, (i + jitter) / STEPS)); float s = shaded(p, 1.0);
            if (s > 0.0) { vec2 q = along(p); sum += s * smoothstep(0.52, 0.70, noise2(q * 0.52 + vec2(3.0 + 0.05 * uTime, 8.0))) * smoothstep(-0.2, 0.8, p.y) * (1.0 - smoothstep(3.5, 6.5, p.y)); }
        }
        sum *= (end - start) / STEPS;
    }
    c += vec3(1.00, 0.93, 0.70) * (1.0 - exp(-sum * 0.11)) * uAir * (0.40 - 0.24 * toward * toward) * (1.0 - smoothstep(0.10, 0.21, way.y));
    // Toward the sun the haze is bright and warm, more so the more of it lies before a thing.
    if (sky) c += vec3(0.30, 0.33, 0.26) * pow(toward, 4.0) * uAir;
    else c = mix(c, vec3(0.98, 0.92, 0.70), pow(toward, 4.0) * 0.36 * (1.0 - exp(-far / 55.0)) * uAir);
    gl_FragColor = vec4(c, 1.0);
}`;
