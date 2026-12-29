// 南門外的草原（?ab=meadow，預設不載）：草、花、新的樹，地面的草土石面換成手繪感。畫法改寫自 anime-meadow（MIT，Andrew DiZenzo；https://github.com/andrewtdiz/anime-meadow），貼圖自己畫；授權見 THIRD_PARTY_NOTICES.md。
// 接線在 odin-meadow-hook.mjs；光照、霧、角色影子都讀遊戲這一格算好的（odin-gfx.mjs sunlight），每格不問顯示晶片。
// ---- base.js
var TAU = Math.PI * 2;
var { sin, cos, abs, min, max, floor, sqrt, hypot, pow, round, exp, atan2 } = Math;
var clamp = (v, a, b) => max(a, min(b, v));
var mix = (a, b, t) => a + (b - a) * t;
var ss = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
var lin = (v) => v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4);
var web = (h) => [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255));
var hex = (h) => `vec3(${web(h).map((v) => v.toFixed(4)).join(", ")})`;
var l = hypot(-0.6, 0.7, 0.38);
var SUN = [-0.6 / l, 0.7 / l, 0.38 / l];
var HAZE = [0.34, 0.6, 0.72];
var MIST = { r: 0.62, g: 0.85, b: 0.95 };
var SUN_TINT = [1.06, 1, 0.9];
var SHADE = [0.15, 0.27, 0.38];
var GIRTH = [0.4, 0.4, 0.4, 0.29, 0.3, 0.17];
var TREES = [[-12.6, -8.8, 1.05, 0.4, 0], [12.4, -11.8, 1.15, 2.1, 1], [2.6, -21, 0.95, 4, 2], [-16.8, 5.6, 1.12, 1.2, 4], [17, 4.2, 1, 5.2, 0], [13.2, 16.4, 1.1, 3.3, 5], [-11.4, 17.6, 1, 0.9, 0], [-8.2, -20.4, 0.86, 2.7, 3]].map(([x, z, size, turn, kind]) => ({ x, z, size, turn, kind }));
var NTREES = TREES.length;
var ROCKS = [[9.4, 8.2, 1.5, 0.75, 0.5], [11.9, 6.4, 1.9, 1.45, 2.2], [-10.4, 0.6, 1.6, 0.9, 4.1], [-14.6, -14.6, 2.3, 1.6, 1.3], [7.2, -13.6, 1.7, 1.05, 3], [-5.6, 14.2, 1.4, 0.6, 5.4]].map(([x, z, r, h, turn]) => ({ x, z, r, h, turn }));
var pathX = (z) => 2.6 * sin(z * 0.11 + 0.9) + 0.9 * sin(z * 0.27 + 2);
function landHeight(x, z) {
  const r = hypot(x, z);
  if (r < 25) return 0;
  const a = atan2(z, x), near = ss(25, 52, r), far = ss(48, 135, r), roll = 2.3 + 1.5 * sin(x * 0.085 + 1.1) * cos(z * 0.075 - 0.4) + 0.9 * sin(x * 0.05 - z * 0.07 + 2), vale = 0.22 + 0.78 * ss(4, 19, abs(x - pathX(z)));
  return near * roll * vale + far * (9 + 5 * sin(a * 3 + 0.8) + 3.5 * sin(a * 5 + 2) + 2 * sin(a * 11 + 0.3)) * (0.35 + 0.65 * vale);
}
var Dice = class {
  constructor(seed) {
    this.seed = seed;
  }
  next() {
    const v = this.seed * 16807 + 11, r = v - floor(v / 2147483647) * 2147483647;
    this.seed = r < 0 ? r + 2147483647 : r >= 2147483647 ? r - 2147483647 : r;
    return this.seed / 2147483647;
  }
  range(a, b) {
    return a + (b - a) * this.next();
  }
};
var Floats = class {
  constructor(n = 1 << 14) {
    this.d = new Float32Array(n);
    this.n = 0;
  }
  put(...v) {
    while (this.n + v.length > this.d.length) {
      const w = new Float32Array(this.d.length * 2);
      w.set(this.d);
      this.d = w;
    }
    for (const x of v) this.d[this.n++] = x;
  }
  full() {
    return this.d.slice(0, this.n);
  }
};
var add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
var mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
var lerp3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
var cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
var len = (a) => hypot(a[0], a[1], a[2]);
var norm = (a) => mul(a, 1 / (len(a) || 1));
var dist = (a, b) => hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
var speck = (x, y) => {
  let k = Math.imul(x, 374761393) + Math.imul(y, 668265263) >>> 0;
  k = Math.imul(k ^ k >>> 13, 1274126177) >>> 0;
  return ((k ^ k >>> 16) & 65535) / 65535;
};
var blur = (x, y) => {
  const i = floor(x), j = floor(y), f = ss(0, 1, x - i), g = ss(0, 1, y - j);
  return mix(mix(speck(i, j), speck(i + 1, j), f), mix(speck(i, j + 1), speck(i + 1, j + 1), f), g);
};
function soilAt(x, z) {
  const trail = 1.3 + 0.4 * sin(z * 0.23) - abs(x - pathX(z)), clearing = 4.7 - hypot((x - 0.4) * 0.86, z + 1.2), side = x > 0 ? 1.15 - abs(z + 2 - 3.2 * sin(x * 0.085)) : -9;
  return max(trail, clearing, side, (blur(x * 0.115 + 31, z * 0.115 + 17) - 0.735) * 15 - 9 * ss(24, 34, hypot(x, z)));
}

// ---- glsl.js
var SPAN = 24;
var TALL = 6.4;
var CLOSE = 5.6;
var SPIKES_ON = 9;
var RISES = 2.75;
var RISING = 0.65;
var GATHER = 3.72;
var SWELL = 1.9;
var SKY_DONE = 5.62;
var BLUE = 1.3;
var CLIMB = 1.9;
var WAKE = `
const float uWave = 1000.0; const vec3 uFrom = vec3(0.0, 0.0, 8.4);
float wakeAge(vec2 at) { return 1000.0; }
float sprout(float t) { return 1.0; }
`;
var LAMPS = `
vec3 lamplight(vec3 at, vec3 n) { return vec3(0.0); }
`;
var AIR = `
uniform vec3 uSun;
uniform vec3 uSunTint;
uniform vec3 uShade;
uniform vec3 uHaze;
/** light: 0 full shade, 1 full sun. */
vec3 sunlit(vec3 paint, float light) { return paint * mix(uShade, uSunTint, light); }
/** Haze lies low, so far hills stand clear at the top and melt at the foot. */
vec3 inHaze(vec3 c, vec3 world) {
    vec3 ray = world - cameraPosition; float d = length(ray);
    float thick = 1.0 - exp(-pow(d / 150.0, 1.35) * mix(0.55, 1.25, exp(-max(0.0, world.y) / 26.0)));
    float glow = pow(max(0.0, dot(ray / max(d, 0.001), uSun)), 6.0);
    c = mix(c, uHaze + vec3(0.30, 0.22, 0.10) * glow, clamp(thick, 0.0, 1.0));
    // The last of the land melts into the mist on the horizon.
    return mix(c, vec3(${MIST.r}, ${MIST.g}, ${MIST.b}) + vec3(0.30, 0.22, 0.10) * glow, smoothstep(165.0, 228.0, length(world.xz)) * 0.9);
}
`;
var NOISE = `
float hash1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float noise2(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash1(i), hash1(i + vec2(1.0, 0.0)), f.x), mix(hash1(i + vec2(0.0, 1.0)), hash1(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm2(vec2 p) { return noise2(p) * 0.533 + noise2(p * 2.03 + 17.1) * 0.267 + noise2(p * 4.1 + 5.3) * 0.133 + noise2(p * 8.3 + 29.7) * 0.067; }
`;
var SOIL = `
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
var LAND = `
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
var COVER = `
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
var LAND_V = `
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
var LAND_F = `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${NOISE}
${WAKE}
${AIR}
${LAMPS}
${COVER}
${LAND}
${SOIL}
varying vec3 vWorld;
varying vec3 vUp;
varying vec3 vView;
void main() {
    if (uWave < 0.0) discard;
    // While the wave runs, the ground is laid square by square, each from its middle, at the moment the square of the graybox floor there lets go.
    // It is worked out for each spot: taken from the corners of these long triangles, the edge would be a row of spikes. Far off the squares would be single pixels, so there it is a plain edge.
    float age = uWave, hot = 0.0;
    if (uWave < 60.0) {
        vec2 square = floor(vWorld.xz * 2.0), q = abs(fract(vWorld.xz * 2.0) - 0.5); float side = max(q.x, q.y), plain = smoothstep(32.0, 46.0, length(vView));
        age = mix(wakeAge((square + 0.5) * 0.5) - hash1(square + 3.1) * 0.34, wakeAge(vWorld.xz), plain);
        if (age < 0.0 || (plain < 0.5 && side > 0.5 * smoothstep(-0.02, 0.13, age))) discard;
        hot = (1.0 - plain) * (0.34 * exp(-age * 9.0) + 0.95 * smoothstep(0.38, 0.49, side) * exp(-age * 6.0));
    }
    vec2 p = vWorld.xz; vec3 cover = coverAt(p);
    float near = 1.0 - smoothstep(25.0, 60.0, length(vView));
    // Dabs of a flat brush laid three ways, each way in its own patches. Turning the brush itself would wind the strokes into whorls.
    vec2 q0 = mat2(0.94, 0.34, -0.34, 0.94) * p, q1 = mat2(0.42, -0.91, 0.91, 0.42) * p;
    float lay = smoothstep(0.40, 0.60, noise2(p * 0.42 + 21.0));
    float dab = mix(noise2(q0 * vec2(0.9, 2.3)), noise2(q1 * vec2(0.9, 2.1) + 7.0), lay);
    float fleck = mix(noise2(q0 * vec2(3.0, 7.0) + 11.0), noise2(q1 * vec2(2.8, 6.4) + 3.0), lay), wide = noise2(p * 0.55 + 4.0);
    // The fine paint of soil.ts fades where it would be smaller than a pixel.
    float sees = 0.5 * max(length(dFdx(p)), length(dFdy(p))), fine = noise2(p * 9.0 + vec2(q0.x * 3.0, 0.0));
    vec3 green = greenAt(p, cover.y + (dab - 0.5) * 0.30 * near + (wide - 0.5) * 0.22);
    green *= 0.90 + 0.20 * fleck * near;
    float edge = cover.x + (wide - 0.5) * 0.20 + (dab - 0.5) * 0.26 + (fleck - 0.5) * 0.20 * near;
    float border = edge + frayAt(p, edge, fleck, fine, sees), soil = smoothstep(0.500, 0.545, border);
    vec3 earth = mix(${hex("#DAC388")}, ${hex("#ECDAA2")}, smoothstep(0.22, 0.68, wide * 0.50 + dab * 0.50));
    earth = mix(earth, ${hex("#F3E7BA")}, smoothstep(0.60, 0.85, fleck) * 0.40 * near);
    earth *= 1.0 - 0.13 * smoothstep(0.64, 0.80, noise2(q1 * vec2(1.6, 2.6) + 40.0)) * near;
    // Worn turf shows through at the rim, and flat pale stones sit in the soil.
    earth = mix(earth, vec3(0.420, 0.480, 0.130), (1.0 - smoothstep(0.58, 0.71, edge)) * 0.30);
    vec2 cell = floor(p * 0.85), spot = hash2(cell), out1 = fract(p * 0.85) - 0.25 - spot * 0.5;
    float size = 0.10 + 0.13 * hash1(cell + 19.0), lie = hash1(cell + 5.0) * 3.1416; vec2 off = mat2(cos(lie), sin(lie), -sin(lie), cos(lie)) * out1;
    float slab = pow(pow(abs(off.x), 2.6) + pow(abs(off.y) * 1.6, 2.6), 0.385) + (fleck - 0.5) * 0.05 - size + 0.18;
    // Stones lie in drifts, not everywhere.
    float has = step(0.93 - 0.34 * smoothstep(0.55, 0.75, noise2(p * 0.16 + 50.0)), hash1(cell + 7.0)) * smoothstep(0.38, 0.52, cover.x);
    float stone = has * (1.0 - smoothstep(0.168, 0.19, slab)) * near;
    if (soil > 0.0) earth = sandPaint(earth, p, edge, border, fleck, fine, near, sees);
    if (soil < 1.0) green = turfPaint(green, p, smoothstep(0.44, 0.505, border) * (1.0 - soil), fleck, fine, near, sees);
    vec3 c = petalled(mix(green, earth, soil), p, edge, near * seenAt(0.05, sees));
    // The large stones: worn round at the rim, pale where that looks to the sun and dark where it looks away, with a crack or a stain here and there.
    float rim = smoothstep(0.075, 0.165, slab + (fleck - 0.5) * 0.03) * dot(out1 / max(length(out1), 0.001), vec2(-0.845, 0.535));
    vec3 pale = vec3(0.60, 0.62, 0.50) * (0.86 + 0.28 * dab) * (1.0 - 0.24 * smoothstep(0.62, 0.74, noise2(q1 * vec2(3.2, 9.0) + 60.0))) * (1.0 + (fine - 0.5) * 0.16);
    pale = mix(pale, rim > 0.0 ? vec3(0.830, 0.800, 0.640) : pale * vec3(0.52, 0.55, 0.64), min(1.0, abs(rim)) * 0.85);
    c = mix(c, pale, stone);
    c *= 1.0 - 0.28 * has * (1.0 - smoothstep(0.19, 0.24, slab)) * (1.0 - stone) * near;
    vec3 up = normalize(vUp); float light = getShadowMask() * smoothstep(0.05, 0.62, dot(up, uSun));
    c = sunlit(c, light) + c * lamplight(vView, normalize((viewMatrix * vec4(up, 0.0)).xyz));
    // Colour floods in hot behind the wave.
    c += vec3(0.80, 0.92, 0.30) * exp(-age * 4.6) * 0.75 + vec3(1.00, 0.95, 0.34) * hot;
    gl_FragColor = vec4(inHaze(c, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
var SWAY = `
vec2 windAt(vec2 at) {
    float gust = smoothstep(0.42, 0.86, noise2(at * 0.085 - vec2(uTime * 0.62, uTime * 0.24)));
    return vec2(0.86, 0.34) * (0.10 + gust * 0.62);
}
/** How far a point \`high\` metres up a plant is carried when the wind at its foot is \`wind\`. */
vec2 leaning(vec2 wind, float high, vec2 foot) {
    return (wind + vec2(sin(uTime * 0.9 + foot.x), cos(uTime * 0.7 + foot.y)) * 0.06) * high * high * 0.0046;
}
`;
var LEAF_V = `
#include <common>
#include <lights_pars_begin>
#include <shadowmap_pars_vertex>
attribute vec4 aFoot;  // foot of the plant, and how far toward the sun to look for shadows cast by others
attribute vec4 aMass;  // middle of its mass from the foot, and seconds after the wave that it opens
attribute vec4 aSpray; // from the middle of the mass, and size
attribute vec4 aSkin;  // way the mass faces here, and how much sun gets through to it
attribute vec4 aPaint; // colour, seed
uniform float uTime;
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
void main() {
    vUv = vec2(0.0); vWorld = vec3(0.0); vPaint = vec3(0.0); vMagic = vec3(0.0); vLight = vec4(0.0);
    vec4 mvPosition = vec4(0.0); vec3 transformedNormal = vec3(0.0, 1.0, 0.0);
    vec4 gone = vec4(2.0, 2.0, 2.0, 1.0);
    float seed = aPaint.w;
    vec3 mass = aMass.xyz, spray = aSpray.xyz, n = aSkin.xyz;
    float woke = wakeAge(aFoot.xz), age = woke - aMass.w, own = age - 0.05 - fract(seed * 7.31) * 0.24;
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
    float size = aSpray.w * open * uFuller * (casting ? 1.30 : 1.0);

    vec3 look = casting ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : normalize(cameraPosition - p);
    if (!casting) {
        // Leaves against the lens draw in instead of filling the picture.
        size *= smoothstep(0.55, 1.7, distance(cameraPosition, p) - size * 0.3);
        // Bushes part round whoever walks through them.
        vec2 off = p.xz - uWalker.xz; float brush = (1.0 - smoothstep(0.25, 1.05, length(off))) * (1.0 - smoothstep(0.9, 1.7, p.y - uWalker.y));
        p.xz += off / max(length(off), 0.05) * brush * 0.34; p.y -= brush * 0.10;
        if (size < 0.02) { gl_Position = gone; return; }
    }
    // Turn the card from the way its mass faces to the way it is looked at by the shortest road. It never spins as the view moves.
    vec3 from = normalize(n + (vec3(fract(seed * 13.7), fract(seed * 29.3), fract(seed * 53.9)) - 0.5) * 0.9), f = normalize(mix(from, look, 0.95) + look * 0.03);
    vec3 side = normalize(cross(from, vec3(0.36, 0.48, 0.80) + 0.001)), rise = cross(from, side), v = cross(from, f); float c = dot(from, f), k = 1.0 / max(1.0 + c, 0.06);
    side = side * c + cross(v, side) + v * dot(v, side) * k; rise = rise * c + cross(v, rise) + v * dot(v, rise) * k;
    float turn = seed * 91.0 + toss.y * (0.05 + 0.16 * length(wind)), c0 = cos(turn), s0 = sin(turn);
    vec3 out1 = (side * c0 + rise * s0) * position.x + (rise * c0 - side * s0) * position.y;

    // Each spray bulges a little of its own.
    vec3 facing = normalize(n + out1 * 0.32);
    vLight = vec4(smoothstep(-0.30, 0.92, dot(facing, uSun)) * aSkin.w, 1.0 - abs(dot(n, look)), casting ? -1.0 : smoothstep(14.0, 60.0, distance(cameraPosition, p)), exp(-own * 4.2) * step(uWave, 60.0));
    vPaint = aPaint.rgb;
    vec2 cell = vec2(floor(fract(seed * 17.3) * 2.0), floor(fract(seed * 31.7) * 2.0));
    vUv = (cell + position.xy * 0.5 + 0.5) * 0.5;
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
var LEAF_F = `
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
var WOOD_V = `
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
var WOOD_F = `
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
    float near = 1.0 - smoothstep(12.0, 40.0, distance(cameraPosition, vWorld));
    // Long strokes run up the wood, twisting a little. The pattern is read across the grain, so it closes round the trunk.
    vec2 q = vBark.xy + vec2(vBark.z * 0.17, vBark.z * -0.21) + 20.0; float high = vAge.y;
    float broken = smoothstep(0.30, 0.70, noise2(vec2(vBark.z * 1.1, (q.x + q.y) * 0.9)));
    float ridge = mix(noise2(q * 1.25), noise2(q * 1.55 + 7.0), broken), fine = mix(noise2(q * 4.2 - vBark.z * 0.7), noise2(q * 4.8 + 3.0 + vBark.z * 0.5), broken);
    vec3 up = normalize(vUp);
    float grey = step(0.5, vKind) * step(vKind, 1.5), pine = step(1.5, vKind) * step(vKind, 2.5), birch = step(2.5, vKind);
    vec3 dark = ${hex("#6E5A48")} + grey * vec3(0.040, 0.058, 0.060) + pine * vec3(0.010, -0.026, -0.022) + birch * vec3(0.385, 0.405, 0.375);
    vec3 pale = ${hex("#9E866B")} + grey * vec3(0.070, 0.110, 0.125) + pine * vec3(0.060, -0.045, -0.040) + birch * vec3(0.450, 0.520, 0.530);
    vec3 c = mix(dark, pale, smoothstep(0.22, 0.78, ridge + (fine - 0.5) * 0.34 * near));
    c = mix(c, vec3(0.070, 0.050, 0.044), (1.0 - smoothstep(0.20, 0.36, ridge)) * 0.55 * near * (1.0 - birch));
    // Birch peels in short dark dashes that lie across the trunk.
    float dash = noise2(vec2((q.x - q.y) * 1.05, vBark.z * 9.0)) * 0.74 + noise2(vec2((q.x + q.y) * 0.80, vBark.z * 1.7 + 9.0)) * 0.40;
    c = mix(c, vec3(0.075, 0.062, 0.058), birch * smoothstep(0.70, 0.78, dash) * mix(0.55, 0.92, near));
    // Moss climbs a little way up from the roots, and lies along the tops of the limbs.
    float moss = (1.0 - smoothstep(0.05, 0.62, high + (ridge - 0.5) * 1.1)) * 0.75 + smoothstep(0.45, 0.95, up.y) * 0.35 * step(1.0, high);
    c = mix(c, vec3(0.150, 0.260, 0.045), clamp(moss, 0.0, 0.8) * (1.0 - birch * 0.6) * (0.55 + 0.45 * fine));
    // Where a limb goes in among the leaves it takes their colour, so it melts into them.
    c = mix(vec3(0.030, 0.120, 0.055), c, smoothstep(0.0, 0.55, vBark.w));
    float light = getShadowMask() * smoothstep(-0.08, 0.70, dot(up, uSun) + (ridge - 0.5) * 0.30 * near) * (0.35 + 0.65 * vBark.w);
    // Shade is not flat: the sky lights it from above and the grass from below.
    float round1 = 0.80 + 0.34 * smoothstep(-0.7, 0.7, up.x * -0.5 + up.y * 0.6 + up.z * 0.3) + (ridge - 0.5) * 0.35;
    c = sunlit(c, light) * mix(mix(vec3(2.05, 1.20, 0.84), vec3(1.55, 1.10, 0.92), birch) * round1, vec3(1.0), light) + c * vMagic * 1.3;
    c += vec3(0.020, 0.034, 0.006) * (1.0 - smoothstep(0.0, 1.8, high)) * (1.0 - light);
    c += vec3(0.85, 0.88, 0.32) * exp(-max(0.0, vAge.x) * 3.4) * 0.75;
    gl_FragColor = vec4(inHaze(c, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
var GRASS_V = (span, inner, outer, thick, tall) => `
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
    float seed = fract(aTuft.w + aBlade.w * 7.31), away = distance(cameraPosition.xz, at), border = max(abs(at.x - uMid.x), abs(at.y - uMid.z)) / ${(span / 2).toFixed(1)};
    float age = wakeAge(at) - seed * 0.28;
    vec3 cov = coverAt(at);
    // Sparse on soil, thick on turf. Heights fall away at the rim of the patch and of the soil.
    float grows = (1.0 - smoothstep(0.42, 0.55, cov.x + (seed - 0.5) * 0.16));
    float size = grows * sprout(age * 1.15) * (1.0 - smoothstep(0.86, 1.0, border)) * smoothstep(${(inner * 0.72).toFixed(1)}, ${inner.toFixed(1)}, away + seed * 3.0) * (1.0 - smoothstep(${(outer * 0.8).toFixed(1)}, ${outer.toFixed(1)}, away + seed * 4.0));
    // Blades against the lens sink instead of filling the screen.
    size *= smoothstep(0.35, 1.5, distance(cameraPosition, vec3(at.x, 0.25, at.y)));
    if (size < 0.03 || age < 0.0) { gl_Position = gone; return; }
    float high = ${tall.toFixed(2)} * (0.30 + 0.62 * cov.z) * (0.72 + 0.56 * seed) * size;
    vec3 base = vec3(at.x, landHeight(at) * smoothstep(0.0, 1.5, age) - 0.02, at.y);

    // Long slow gusts roll across the field; each blade also trembles on its own.
    float roll = noise2(at * 0.085 - vec2(uTime * 0.62, uTime * 0.24)), gust = smoothstep(0.42, 0.86, roll);
    vec2 push = vec2(0.86, 0.34) * (0.10 + gust * 0.62) + vec2(sin(uTime * 2.3 + at.x * 1.3 + seed * 6.0), cos(uTime * 2.0 + at.y * 1.5 + seed * 5.0)) * (0.05 + 0.07 * gust);
    vec2 off = at - uWalker.xz; float step1 = length(off);
    push += off / max(step1, 0.05) * (1.0 - smoothstep(0.10, 0.95, step1)) * 1.25 * (1.0 - smoothstep(0.2, 0.7, uWalker.y));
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
    #include <shadowmap_vertex>
    vMagic = lamplight(mvPosition.xyz, transformedNormal);
    float wide = noise2(at * 0.55 + 4.0);
    vRoot = greenAt(at, cov.y + (wide - 0.5) * 0.22) * 0.90;
    vTip = mix(${hex("#95CE4D")}, ${hex("#C5EF65")}, clamp(cov.y * 0.7 + (seed - 0.5) * 0.7 + 0.12, 0.0, 1.0));
    // Bent blades show their pale side: this is what makes a gust visible.
    vTip = mix(vTip, vec3(0.780, 0.980, 0.330), clamp(gust * 0.50 + bent * 0.10, 0.0, 0.7) * (0.6 + 0.4 * seed));
    vMagic += vec3(0.95, 0.95, 0.28) * exp(-age * 3.8) * step(uWave, 60.0);
    vThin = smoothstep(18.0, 60.0, away);
    vWorld = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
var GRASS_F = `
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
var SPRIG_V = `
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
    float away = distance(cameraPosition.xz, at), age = wakeAge(aSpot.xz) - seed * 0.28 - 0.6 * top;
    float size = sprout(age * 1.15) * (1.0 - smoothstep(40.0, 58.0, away / max(1.0, abs(aForm.x) * 4.5))) * smoothstep(0.30, 1.1, distance(cameraPosition, vec3(at.x, aSpot.y, at.y)));
    if (size < 0.03 || age < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float high = abs(aForm.x) * (0.70 + 0.60 * seed) * size, t = position.y, turn = aBlade.z + aForm.z;
    vec3 base = vec3(at.x, aSpot.y * smoothstep(0.0, 1.5, age) - 0.012, at.y), side = vec3(cos(turn), 0.0, sin(turn));
    // They lean outward from the middle of the tuft, and stir in the same gusts as the grass.
    float gust = smoothstep(0.42, 0.86, noise2(at * 0.085 - vec2(uTime * 0.62, uTime * 0.24)));
    vec2 off = at - uWalker.xz, push = (at - aSpot.xz) / max(aForm.y, 0.01) * 0.75 + vec2(0.86, 0.34) * gust * 0.35 + vec2(sin(uTime * 2.3 + at.x * 1.3 + seed * 6.0), cos(uTime * 2.0 + at.y * 1.5 + seed * 5.0)) * 0.06;
    float close1 = length(off); push += off / max(close1, 0.05) * (1.0 - smoothstep(0.10, 0.7, close1)) * (1.0 - smoothstep(0.2, 0.7, uWalker.y));
    vec3 p = base + side * position.x * (0.10 * high + 0.004) * (1.0 - pow(t, 1.6)) + vec3(push.x, 0.0, push.y) * t * t * high + vec3(0.0, t * high * (1.0 - 0.22 * min(1.6, dot(push, push)) * t), 0.0);
    transformedNormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz); mvPosition = viewMatrix * vec4(base + vec3(0.0, 0.05, 0.0), 1.0);
    #include <shadowmap_vertex>
    vMagic = lamplight(mvPosition.xyz, transformedNormal);
    float tone = coverAt(at).y;
    vRoot = mix(greenAt(at, tone) * 0.80, vec3(0.110, 0.270, 0.035), top);
    vTip = mix(mix(vec3(0.300, 0.620, 0.075), vec3(0.560, 0.860, 0.130), clamp(tone * 0.7 + (seed - 0.5) * 0.7 + 0.12, 0.0, 1.0)), vec3(0.420, 0.620, 0.110), top);
    vWorld = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
var HEAD_V = `
attribute vec4 aSpot; // xz, seed, hue
${NOISE}
${WAKE}
${LAND}
varying vec3 vWorld;
varying vec3 vPetal;
varying vec2 vAt;
void main() {
    vAt = position.xy;
    vec2 at = aSpot.xy; float age = wakeAge(at) - fract(aSpot.z * 5.3) * 0.75, away = distance(cameraPosition.xz, at);
    float size = sprout(age * 0.95) * smoothstep(38.0, 48.0, away) * (0.075 + 0.075 * fract(aSpot.z * 3.7)) * (1.0 + away * 0.006);
    vWorld = vec3(at.x, landHeight(at) + 0.42 + 0.30 * aSpot.z, at.y);
    vPetal = aSpot.w < 0.50 ? vec3(0.93, 0.92, 0.84) : aSpot.w < 0.84 ? vec3(0.96, 0.74, 0.12) : vec3(0.36, 0.58, 0.95);
    if (size < 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec3 look = normalize(cameraPosition - vWorld), across = normalize(cross(vec3(0.0, 1.0, 0.0), look)), up = cross(look, across);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld + (across * position.x + up * position.y * 0.72) * size, 1.0);
}`;
var HEAD_F = `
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
var BLOOM = `
uniform float uTime;
uniform vec3 uWalker;
/** False where no flower grows or the wave has not passed. \`lean\` is how far the head is pushed, per metre of stem. */
bool stand(vec4 root, vec4 form, out vec3 base, out vec2 lean, out float high, out float age, out vec3 cov) {
    vec2 at = root.xy; float seed = root.z;
    base = vec3(at.x, 0.0, at.y); lean = vec2(0.0); high = 0.0;
    age = wakeAge(at) - 0.18 - fract(seed * 5.3) * 0.75;
    cov = coverAt(at);
    float grows = (1.0 - smoothstep(0.37, 0.43, cov.x + (fract(seed * 9.1) - 0.5) * 0.05));
    if (age < 0.0 || grows < 0.05) return false;
    float turf = 0.62 * (0.30 + 0.62 * cov.z) * (1.0 - smoothstep(0.34, 0.55, cov.x));
    high = (turf * (1.08 + 0.24 * fract(seed * 3.3)) + form.x) * grows * sprout(age * 0.95);
    base.y = landHeight(at) * smoothstep(0.0, 1.5, age) - 0.01;
    float roll = noise2(at * 0.085 - vec2(uTime * 0.62, uTime * 0.24)), gust = smoothstep(0.42, 0.86, roll);
    lean = vec2(0.86, 0.34) * (0.08 + gust * 0.50) + vec2(sin(uTime * 2.3 + at.x * 1.3 + seed * 6.0), cos(uTime * 2.0 + at.y * 1.5 + seed * 5.0)) * (0.05 + 0.06 * gust);
    vec2 off = at - uWalker.xz; float d = length(off);
    lean += off / max(d, 0.05) * (1.0 - smoothstep(0.10, 0.95, d)) * 1.3 * (1.0 - smoothstep(0.2, 0.7, uWalker.y));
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
var PAINT = `
void paints(float kind, float hue, out vec3 foot, out vec3 tip, out vec3 heart) {
    if (kind < 0.5) { foot = vec3(0.86, 0.94, 0.72); tip = mix(vec3(1.15, 1.15, 1.10), vec3(1.15, 1.09, 0.99), hue); heart = vec3(1.25, 0.66, 0.03); }
    else if (kind < 1.5) { foot = vec3(1.15, 0.66, 0.02); tip = mix(vec3(1.12, 0.84, 0.07), vec3(1.12, 0.94, 0.24), hue); heart = vec3(1.05, 0.58, 0.02); }
    else if (kind < 2.5) { foot = vec3(0.72, 0.90, 1.08); tip = mix(vec3(0.15, 0.46, 1.08), vec3(0.28, 0.64, 1.12), hue); heart = vec3(1.20, 0.90, 0.16); }
    else if (kind < 3.5) { foot = mix(vec3(1.10, 0.84, 0.26), vec3(1.10, 0.66, 0.17), hue); tip = mix(vec3(1.12, 1.02, 0.70), vec3(1.12, 0.88, 0.46), hue); heart = vec3(1.02, 0.56, 0.06); }
    else { foot = vec3(0.90, 0.07, 0.015); tip = mix(vec3(1.25, 0.28, 0.03), vec3(1.25, 0.46, 0.06), hue); heart = tip; }
}
`;
var FLOWER_V = (close) => `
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
    float kind = root.w, away = distance(cameraPosition.xz, root.xy), swap = ${CLOSE.toFixed(1)} + 1.2 * seed + ${SPIKES_ON.toFixed(1)} * step(3.5, kind);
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
var FLOWER_F = (close) => `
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
        paint *= 1.0 - 0.10 * (1.0 - smoothstep(0.0, 0.35, vein)) * (1.0 - v * 0.6) - 0.10 * (1.0 - smoothstep(0.0, 0.16, abs(vAt.x))) * (1.0 - v);
        paint = mix(paint, vec3(1.0, 0.98, 0.92), 0.16 * smoothstep(0.70, 1.0, v));
        if (vKind > 3.5) { paint = mix(paint, vec3(1.0, 0.66, 0.16), 0.55 * smoothstep(0.72, 1.0, v)); }
        // From behind, a petal is thinner in colour and greener at the foot.
        if (!gl_FrontFacing) { paint = mix(paint * 0.80, vec3(0.36, 0.52, 0.14), 0.45 * (1.0 - smoothstep(0.0, 0.45, v))); }
    } else {
        float r = length(vAt); paint = mix(vHeart * vec3(1.0, 1.12, 1.4), vHeart * 0.72, smoothstep(0.25, 1.0, r));
    }` : `
    else if (vKind > 3.5) {
        // Florets stand out on either side by turns.
        float y = clamp(vAt.y * 0.5 + 0.5, 0.0, 1.0), step1 = fract(y * 3.6 + step(0.0, vAt.x) * 0.5), w = (0.95 - 0.55 * y) * (0.42 + 0.58 * pow(max(0.0, sin(3.1416 * pow(step1, 1.6))), 0.8)) * (1.0 - smoothstep(0.9, 1.0, y));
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
var ROCK_V = `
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
var ROCK_F = `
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
    vec3 flat1 = normalize(vUp), p = vRest; float worn = vLook.x, hollow = vLook.y, open = mix(vLook.z, max(vLook.z, 0.72), (1.0 - smoothstep(0.04, 0.18, vFoot.x))), tone = vLook.w;
    // Brush strokes laid on from the side a spot looks to.
    vec3 w = pow(abs(flat1), vec3(6.0)); w /= w.x + w.y + w.z;
    const float size = 0.33;
    vec3 t = texture2D(uStrokes, p.zy * size).rgb * w.x + texture2D(uStrokes, p.xz * size).rgb * w.y + texture2D(uStrokes, p.xy * size + 0.37).rgb * w.z;
    float away = distance(cameraPosition, vWorld), near = 1.0 - smoothstep(12.0, 55.0, away), broad = t.r - 0.5, fine = (t.b - 0.5) * near, wide = noise2(p.xz * 0.8 + p.y * 0.6);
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
    c = mix(c, mix(vec3(0.330, 0.400, 0.150), vec3(0.560, 0.440, 0.230), soil), 0.60 * (1.0 - smoothstep(0.0, 0.34, foot + broad * 0.3 + (wide - 0.5) * 0.3)) * smoothstep(0.05, 0.40, vFoot.w));
    // Moss where it looks up, in cushions with a clear edge; under that edge the rock is damp.
    float edge = (wide - 0.5) * 0.50 + broad * 0.42 + fine * 0.34, look = flat1.y + (n.y - flat1.y) * 0.5 + edge * 0.5 + (noise2(p.xz * 0.8 + 5.0) - 0.5) * 0.55 - 0.25 * worn + 0.30 * (1.0 - smoothstep(0.0, 0.30, vFoot.x + edge * 0.4)) * (1.0 - soil) - 0.6 * (1.0 - smoothstep(0.18, 0.32, vFoot.w));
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
    shade = mix(shade, shade * mix(0.80, 1.20, cast) + c * vec3(0.200, 0.165, 0.095) * (0.4 + 0.6 * soil) * cast, (1.0 - smoothstep(0.10, 0.40, vFoot.w)));
    // Darker where it meets the ground, softly.
    c = mix(shade, lit, light) * mix(0.62, 1.0, smoothstep(-0.02, 0.24, foot + broad * 0.08)) + c * vMagic;
    c += vec3(0.85, 0.88, 0.32) * exp(-max(0.0, vFoot.y) * 3.6) * 0.75;
    gl_FragColor = vec4(inHaze(c, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
var COLLAR_V = `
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
    vec3 p = vec3(at.x, landHeight(at) - 0.008 + 0.0004 * distance(cameraPosition.xz, at) + 0.05 * smoothstep(25.0, 34.0, length(at)), at.y);
    vDark = aSoft * (0.45 + 0.55 * smoothstep(0.05, 0.30, aBase.x)) * smoothstep(0.1, 0.7, age) * mix(1.0, 0.45, smoothstep(25.0, 34.0, length(at))) * (1.0 - smoothstep(60.0, 90.0, distance(cameraPosition.xz, at)));
    gl_Position = age <= 0.1 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
var AROUND = `
float around(float az, float fine, float drift, float other) {
    float n = noise2(vec2(az * fine + drift, other)), k = smoothstep(2.4, 3.0, abs(az));
    return k > 0.0 ? mix(n, noise2(vec2((az < 0.0 ? az + 6.2831853 : az) * fine + drift, other)), k) : n;
}
`;
var FAR0 = `
uniform vec3 uMist;
uniform float uTime;
vec3 farAir(vec3 c, vec3 world, float born) {
    vec3 ray = world - cameraPosition; float d = length(ray), toward = pow(max(0.0, dot(ray / d, uSun)), 5.0);
    vec3 blue = vec3(0.150, 0.440, 0.670) + vec3(0.30, 0.22, 0.10) * toward;
    c = mix(c, blue, mix(0.34, 0.80, smoothstep(235.0, 365.0, d)) + 0.10 * toward);
    float az = atan(ray.x, -ray.z), roll = around(az, 9.0, uTime * 0.020, d * 0.03) * 0.65 + around(az, 26.0, -uTime * 0.035, d * 0.05 + world.y * 0.10) * 0.35;
    float deep = exp(-max(0.0, world.y - 4.0 - 14.0 * roll) / 15.0);
    c = mix(c, uMist + vec3(0.30, 0.22, 0.10) * toward, clamp(deep * mix(0.92, 1.0, smoothstep(250.0, 340.0, d)), 0.0, 1.0));
    return mix(uMist, c, born);
}
`;
var RISE = `
/** 0 before the spot starts to rise, 1 when it stands. */
float risen(float late) { float t = clamp((uWave - ${RISES.toFixed(2)} - late) / ${RISING.toFixed(2)}, 0.0, 1.0); return 1.0 - (1.0 - t) * (1.0 - t) * (1.0 - t); }
`;
var FAR_V = `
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
var FAR_F = `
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
var CARD_V = `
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
var CARD_F = `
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
var MIST_F = `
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
var DRIFT_V = `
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
    vec2 mid = cameraPosition.xz + (uMid.xz - cameraPosition.xz) * 0.72;
    vec2 in1 = fract((p.xz - mid) / ${SPAN.toFixed(1)} + 0.5) - 0.5; p.xz = mid + in1 * ${SPAN.toFixed(1)};
    float up = fract((p.y - fall * t) / ${TALL.toFixed(1)});
    float rim = (1.0 - smoothstep(0.40, 0.5, max(abs(in1.x), abs(in1.y)))) * smoothstep(0.0, 0.10, up) * (1.0 - smoothstep(0.86, 1.0, up));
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
        q = (right * position.x + over * position.y) * aWhat.y * (0.7 + 0.8 * wink) * (1.0 + 0.05 * away);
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
var DRIFT_F = `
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
var SKY_F = `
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
        float front = 1.75 * x * (0.45 + 0.55 * x) - 0.02, open = (1.0 - smoothstep(0.0, 0.42, max(el, 0.0) - front + (drift - 0.5) * 0.20)) * smoothstep(0.0, 0.10, x);
        gl_FragColor = vec4(mix(c, vec3(0.98, 0.96, 0.84), open * (1.0 - open) * 1.1), open);
    }
    // Breaks up the bands that 8 bits would show in a smooth sky.
    gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 160.0;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;
var WHERE = `
uniform sampler2D tDepth;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uAhead;
uniform vec2 uRange;
varying vec2 vUv;
/** How far in front of the lens, in metres. Depth is reversed: 1 near, 0 far. */
float metres(vec2 at) { float d = texture2D(tDepth, at).r; return uRange.x * uRange.y / (uRange.x + d * (uRange.y - uRange.x)); }
`;
var VEIL_F = `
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
    vec3 ray = uAhead + uRight * (vUv.x * 2.0 - 1.0) + uUp * (vUv.y * 2.0 - 1.0); float z = metres(vUv), stretch = length(ray), far = z * stretch;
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
        float under = shaded(at, 0.0) * (1.0 - smoothstep(0.2, 1.6, at.y));
        if (under > 0.0) c = mix(c, c * vec3(3.1, 2.25, 1.55), leaks(along(at), 0.7) * under * uAir * 0.75 * (1.0 - smoothstep(0.10, 0.30, light)));
    }
    // Shafts: the light that hangs in the air between the lens and the place, where it has come through a crown. Only low, under the crowns, where the air is damp.
    const float STEPS = 22.0; float sum = 0.0, end = min(far, 52.0), start = 2.5;
    if (end > start) {
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        for (float i = 0.0; i < STEPS; i += 1.0) {
            vec3 p = uEye + way * mix(start, end, (i + jitter) / STEPS); float s = shaded(p, 1.0);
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

// ---- gl.js
var DEEP = () => SHADOW.replace("uniform highp sampler2DShadow uShade0, uShade1", "uniform highp sampler2D uDeep0, uDeep1").replace(/uShade/g, "uDeep").replace(/float wide.*\n/, "").replace("wide(p, uTexel.y * 1.5)", "TAP(uDeep1, p, uTexel.y * 1.5)").replace(/#define TAP.*\n/, "#define ONE(s, p, x, y) step((p).z, textureLod(s, (p).xy + vec2(x, y), 0.0).r)\n#define TAP(s, p, e) ((ONE(s, p, 0.0, 0.0) * 2.0 + ONE(s, p, e, e * 0.4) + ONE(s, p, -e * 0.4, e) + ONE(s, p, -e, -e * 0.4) + ONE(s, p, e * 0.4, -e)) / 6.0)\n");
var SHADOW = `
uniform highp sampler2DShadow uShade0, uShade1; uniform mat4 uSun0, uSun1; uniform vec2 uTexel; uniform vec4 uSplit;
#define TAP(s, p, e) ((textureLod(s, p, 0.0) * 2.0 + textureLod(s, p + vec3(e, e * 0.4, 0.0), 0.0) + textureLod(s, p + vec3(-e * 0.4, e, 0.0), 0.0) + textureLod(s, p + vec3(-e, -e * 0.4, 0.0), 0.0) + textureLod(s, p + vec3(e * 0.4, -e, 0.0), 0.0)) / 6.0)
/** 遠的那張一格約 6 公分：九點、隔 1.8 格，邊緣才像對方那樣柔 */
float wide(vec3 p, float e) { return (TAP(uShade1, p, e) * 6.0 + textureLod(uShade1, p + vec3(e, e, 0.0) * 1.3, 0.0) + textureLod(uShade1, p + vec3(-e, e, 0.0) * 1.3, 0.0) + textureLod(uShade1, p + vec3(e, -e, 0.0) * 1.3, 0.0) + textureLod(uShade1, p + vec3(-e, -e, 0.0) * 1.3, 0.0)) / 10.0; }
float shadeAt(vec3 at) {
    vec3 p = (uSun0 * vec4(at, 1.0)).xyz; vec2 q = abs(p.xy - 0.5);
    // 照離鏡頭的深度換張，交界淡接（原作也是這樣，所以遠處樹影是圓順的）
    float s = 1.0, k = uTexel.x > 0.0 && max(q.x, q.y) < 0.49 && p.z < 1.0 ? 1.0 - smoothstep(0.62, 0.92, dot(vec4(at, 1.0), uSplit)) : 0.0;
    if (k > 0.0) s = TAP(uShade0, p, uTexel.x);
    if (k >= 1.0) return s;
    p = (uSun1 * vec4(at, 1.0)).xyz; q = abs(p.xy - 0.5); float rim = max(q.x, q.y);
    return mix(rim > 0.495 || p.z > 1.0 ? 1.0 : mix(wide(p, uTexel.y * 1.5), 1.0, smoothstep(0.44, 0.495, rim)), s, k);
}
`;
function convert(src, vertex, { foot = false, defs = "", shadow = foot ? DEEP() : SHADOW } = {}) {
  let s = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "").replace(/#include <(common|lights_pars_begin|tonemapping_fragment|colorspace_fragment)>/g, "").replace(/\b(cast|sample|filter|input|output|partition|active|half|fixed|resource|patch|common|class|union|enum|typedef|template|this|goto|inline|noinline|public|static|extern|external|interface|long|short|double|unsigned|superp|namespace|using|asm|subroutine)\b/g, "$1_");
  const place = "transpose(mat3(viewMatrix)) * (mvPosition.xyz + transformedNormal * 0.03) + cameraPosition";
  if (vertex) s = s.replace("#include <shadowmap_pars_vertex>", foot ? shadow + "varying float vShade;" : "varying vec3 vShadowAt;").replace(/#include <shadowmap_vertex>/g, foot ? `vShade = shadeAt(${place});` : `vShadowAt = ${place};`);
  else s = s.replace("#include <shadowmap_pars_fragment>", foot ? "varying float vShade;" : shadow + "varying vec3 vShadowAt;").replace("#include <shadowmask_pars_fragment>", foot ? "float getShadowMask() { return vShade; }" : "float getShadowMask() { return shadeAt(vShadowAt); }");
  const own2 = (n) => vertex && new RegExp(`\\b${n}\\b`).test(s) && !new RegExp(`attribute \\w+ ${n}\\b`).test(s) ? `in vec3 ${n};
` : "";
  const head = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform mat4 viewMatrix, projectionMatrix; uniform vec3 cameraPosition;
${own2("position")}${own2("normal")}${vertex ? "" : "layout(location = 0) out vec4 fragColor;\n"}${defs}
${/\buWave\b/.test(s) && !/uWave = /.test(s) ? "const float uWave = 1000.0;\n" : ""}`;
  s = s.replace(/\battribute\b/g, "in").replace(/\bvarying\b/g, vertex ? "out" : "in").replace(/\btexture2D\b/g, "texture").replace(/\bgl_FragColor\b/g, "fragColor");
  return head + s;
}
function glOf(canvas, gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, powerPreference: "high-performance" })) {
  if (!gl) throw new Error("這台裝置沒有 WebGL2");
  gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
  gl.getExtension("OES_texture_float_linear");
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic"), U = {}, units = /* @__PURE__ */ new Map(), stats = { by: {}, draws: 0, tris: 0 };
  const shader = (type, text, name) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, text);
    gl.compileShader(s);
    s.src = text;
    s.label = name;
    return s;
  };
  const pending = [];
  function program(name, vs, fs, opt = {}) {
    const p = gl.createProgram(), a = shader(gl.VERTEX_SHADER, convert(vs, true, opt), name), b = shader(gl.FRAGMENT_SHADER, convert(fs, false, opt), name);
    gl.attachShader(p, a);
    gl.attachShader(p, b);
    gl.linkProgram(p);
    const P = { p, name, a, b, from: [name, vs, fs, opt] };
    pending.push(P);
    return P;
  }
  function ready() {
    const bad = [];
    for (const P of pending.splice(0)) {
      if (!gl.getProgramParameter(P.p, gl.LINK_STATUS)) {
        const log = [P.a, P.b].map((s) => gl.getShaderInfoLog(s)).join("") + gl.getProgramInfoLog(P.p), n = +(/ERROR: \d+:(\d+)/.exec(log) ?? [])[1], src = (gl.getShaderInfoLog(P.a) ? P.a : P.b).src.split("\n");
        bad.push(`${P.name}: ${log}
${src.slice(max0(n - 2), n + 1).join("\n").slice(0, 500)}`);
        continue;
      }
      P.attr = {};
      for (let i = 0; i < gl.getProgramParameter(P.p, gl.ACTIVE_ATTRIBUTES); i++) {
        const a = gl.getActiveAttrib(P.p, i);
        P.attr[a.name] = gl.getAttribLocation(P.p, a.name);
      }
      P.uni = [];
      for (let i = 0; i < gl.getProgramParameter(P.p, gl.ACTIVE_UNIFORMS); i++) {
        const u = gl.getActiveUniform(P.p, i);
        P.uni.push({ n: u.name.replace("[0]", ""), t: u.type, l: gl.getUniformLocation(P.p, u.name) });
      }
    }
    if (bad.length) throw new Error(bad.join("\n\n"));
  }
  const max0 = (v) => Math.max(0, v || 0);
  const same = (a, b) => {
    if (a === void 0) return false;
    if (typeof b === "number") return a === b;
    for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
    return true;
  };
  function use(P) {
    gl.useProgram(P.p);
    P.sent ??= /* @__PURE__ */ new Map();
    for (const { n, t, l: l2 } of P.uni) {
      if (t !== gl.FLOAT && t !== gl.FLOAT_VEC2 && t !== gl.FLOAT_VEC3 && t !== gl.FLOAT_VEC4 && t !== gl.FLOAT_MAT4 && t !== gl.INT) {
        if (!P.sent.has(n)) {
          P.sent.set(n, 1);
          gl.uniform1i(l2, api.units[n]);
        }
        continue;
      }
      const v = U[n];
      if (v === void 0) throw new Error(`${P.name} 少了 ${n}`);
      if (same(P.sent.get(n), v)) continue;
      P.sent.set(n, typeof v === "number" ? v : Float64Array.from(v));
      if (t === gl.FLOAT) gl.uniform1f(l2, v);
      else if (t === gl.FLOAT_VEC2) gl.uniform2fv(l2, v);
      else if (t === gl.FLOAT_VEC3) gl.uniform3fv(l2, v);
      else if (t === gl.FLOAT_VEC4) gl.uniform4fv(l2, v);
      else if (t === gl.FLOAT_MAT4) gl.uniformMatrix4fv(l2, false, v);
      else gl.uniform1i(l2, v);
    }
  }
  const buffer = (data, kind = gl.ARRAY_BUFFER, how = gl.STATIC_DRAW) => {
    const b = gl.createBuffer();
    gl.bindVertexArray(null);
    gl.bindBuffer(kind, b);
    gl.bufferData(kind, data, how);
    return b;
  };
  function mesh(parts, ix) {
    const ib = buffer(ix, gl.ELEMENT_ARRAY_BUFFER);
    return { parts, ib, n: ix.length, type: ix instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, vao: /* @__PURE__ */ new Map() };
  }
  function draw(P, m, count = 1, from = 0, n = m.n) {
    if (!count) return;
    let v = m.vao.get(P);
    if (!v) {
      v = gl.createVertexArray();
      gl.bindVertexArray(v);
      for (const q of m.parts) {
        gl.bindBuffer(gl.ARRAY_BUFFER, q.buf);
        for (const [name, [size, off, type = gl.FLOAT, unit = false]] of Object.entries(q.at)) {
          const l2 = P.attr[name];
          if (l2 === void 0 || l2 < 0) continue;
          gl.enableVertexAttribArray(l2);
          gl.vertexAttribPointer(l2, size, type, unit, q.stride, off);
          gl.vertexAttribDivisor(l2, q.div ?? 0);
        }
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib);
      m.vao.set(P, v);
    }
    gl.bindVertexArray(v);
    gl.drawElementsInstanced(gl.TRIANGLES, n, m.type, from, count);
    stats.draws++;
    stats.tris += n / 3 * count;
  }
  let bytes = 0;
  function texture(src, { flip = false, repeat = false, mip = true, aniso: q = 0 } = {}) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    const w = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (q && aniso) gl.texParameteri(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, q);
    bytes += src.width * src.height * 4 * (mip ? 4 / 3 : 1);
    return t;
  }
  const api = { gl, U, stats, program, ready, use, buffer, mesh, draw, texture, units: {} };
  return api;
}

// ---- plants.js
var Leaves = class {
  data = [0, 1, 2, 3, 4].map(() => new Floats(1 << 16));
  get next() {
    return this.data[0].n / 4;
  }
  add(p) {
    const M = p.masses, all = M.length, heavy = min(all, p.heavy ?? all), W = M.map((m) => 1 / m.r), H = M.map((m) => 1 / m.h), dice = p.dice, area = M.reduce((s, m) => s + m.r * (m.r + m.h), 0), [A, B, C, D, E] = this.data;
    for (let own2 = 0; own2 < all; own2++) {
      const m = M[own2], near = [];
      for (let j = 0; j < all; j++) {
        const o = M[j], dx = o.x - m.x, dy = o.y - m.y, dz = o.z - m.z, reach = (o.r + m.r) * 1.2;
        if (j !== own2 && dx * dx + dy * dy + dz * dz < reach * reach) near.push(j);
      }
      const many = round(p.count * m.r * (m.r + m.h) / area), turn = dice.range(0, 6.28);
      for (let i = 0; i < many; i++) {
        const inner = i % 5 === 4, v = 1 - 2 * (i + dice.range(0.1, 0.9)) / many, a = turn + i * 2.39996 + dice.range(-0.25, 0.25), f = sqrt(1 - v * v), lump = 1 + 0.1 * sin(a * 3 + turn) * f + 0.09 * sin(a * 5 - v * 6 + turn * 2) * f, sprig = !inner && dice.next() < 0.1;
        const far = (inner ? dice.range(0.52, 0.72) : sprig ? dice.range(1.05, 1.16) : dice.range(0.82, 1.03)) * lump, dx = cos(a) * f * m.r * far, dz = sin(a) * f * m.r * far, dy = v * m.h * far, x = m.x + dx, y = m.y + dy, z = m.z + dz;
        if (p.floor !== void 0 && y < p.floor + p.spray * 0.18) continue;
        let buried = false, sun = 0, open = 0;
        for (const j of near) {
          const a1 = (x - M[j].x) * W[j], b1 = (y - M[j].y) * H[j], c1 = (z - M[j].z) * W[j];
          if (a1 * a1 + b1 * b1 + c1 * c1 < 0.5476) {
            buried = true;
            break;
          }
        }
        if (buried) continue;
        for (let j = 0; j < heavy; j++) {
          const w = W[j], h = H[j], qx = (x - M[j].x) * w, qy = (y - M[j].y) * h, qz = (z - M[j].z) * w, c1 = qx * qx + qy * qy + qz * qz - 0.9, ux = SUN[0] * w, uy = SUN[1] * h, uz = SUN[2] * w, k1 = ux * ux + uy * uy + uz * uz, b1 = qx * ux + qy * uy + qz * uz, e1 = b1 * b1 - k1 * c1;
          if (e1 > 0) {
            const r = sqrt(e1);
            sun += (max(0, r - b1) - max(0, -r - b1)) / k1;
          }
          const b2 = qy * h, k2 = h * h, e2 = b2 * b2 - k2 * c1;
          if (e2 > 0) {
            const r = sqrt(e2);
            open += (max(0, r - b2) - max(0, -r - b2)) / k2;
          }
        }
        let n = mul(norm([dx / m.r, dy / m.h, dz / m.r]), 0.72);
        const ox = x - p.middle[0], oy = y - p.middle[1], oz = z - p.middle[2], wide = sqrt(ox * ox + oy * oy + oz * oz) + 1e-3;
        n = norm([n[0] + ox / wide * 0.38, n[1] + oy / wide * 0.38 + 0.06, n[2] + oz / wide * 0.38]);
        const reach = p.clear, dim = 0.52 + 0.48 * exp(-open * 0.9 / reach), low = p.floor === void 0 ? 1 : 0.66 + 0.34 * min(1, y / (p.clear * 0.55)), tone = dim * low * dice.range(0.9, 1.1);
        A.put(p.x, p.y, p.z, reach);
        B.put(m.x, m.y, m.z, dice.range(0, 0.05));
        C.put(dx, dy, dz, p.spray * (inner ? 1.15 : sprig ? dice.range(0.55, 0.72) : dice.range(0.72, 1.16)));
        D.put(...n, exp(-sun * 1.5 / reach));
        E.put(p.tint[0] * tone * dice.range(0.92, 1.08), p.tint[1] * tone, p.tint[2] * tone, dice.next());
      }
    }
  }
  /** 把樣板樹的葉片搬到新位置；share < 1 時少放、每片放大（遠處的樹） */
  copy(o, from, to, x, y, z, size, tall, tint, share) {
    const [A, B, C, D, E] = this.data, [a0, b0, c0, d0, e0] = o.data.map((f) => f.d), up = size * tall, wide = size / sqrt(share), shift = x * 7.31 + 1e3 - floor(x * 7.31 + 1e3);
    for (let j = from; j < to; j++) {
      const i = j * 4, part = j * 0.618034;
      if (share < 1 && part - floor(part) >= share) continue;
      const own2 = e0[i + 3] + shift;
      A.put(x, y, z, a0[i + 3] * size);
      B.put(b0[i] * size, b0[i + 1] * up, b0[i + 2] * size, b0[i + 3]);
      C.put(c0[i] * size, c0[i + 1] * up, c0[i + 2] * size, c0[i + 3] * wide);
      D.put(d0[i], d0[i + 1], d0[i + 2], d0[i + 3]);
      E.put(e0[i] * tint[0], e0[i + 1] * tint[1], e0[i + 2] * tint[2], own2 < 1 ? own2 : own2 - 1);
    }
  }
  /** 打散順序，少畫一半時每棵樹平均變薄。回傳交錯排好的 20 個數一片 */
  build() {
    const n = this.next, dice = new Dice(5), order = Array.from({ length: n }, (_, i) => i), out = new Float32Array(n * 20);
    for (let i = n - 1; i > 0; i--) {
      const j = floor(dice.next() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (let j = 0; j < n; j++) for (let k = 0; k < 5; k++) for (let c = 0; c < 4; c++) out[j * 20 + k * 4 + c] = this.data[k].d[order[j] * 4 + c];
    return { data: out, count: n };
  }
};
var Wood = class {
  P = new Floats();
  N = new Floats();
  F = new Floats();
  S = new Floats();
  B = new Floats();
  I = [];
  root = [0, 0, 0];
  leaves = [];
  kind = 0;
  bare(p) {
    let least = 9;
    for (const m of this.leaves) {
      const x = (p[0] - m.x) / m.r, y = (p[1] - m.y) / m.h, z = (p[2] - m.z) / m.r;
      least = min(least, x * x + y * y + z * z);
    }
    return ss(0.86, 1.3, sqrt(least));
  }
  tube(line, R, sides, from, to, shade, flare, dice, joint = null) {
    const first = this.P.n / 3, lobe = dice.range(0, TAU), grain = dice.range(0, 40), wide = max(0.55, R[0] * 6.5), L = line.length;
    let side = [1, 0, 0], run = grain;
    for (let i = 0; i < L; i++) {
      const p = line[i], pa = line[max(0, i - 1)], pb = line[min(L - 1, i + 1)], along = norm(add(pb, pa, -1));
      side = norm(add(side, along, -dot(side, along)));
      const ov = cross(along, side);
      if (i > 0) run += dist(p, line[i - 1]);
      const t = i / (L - 1), high = max(0, p[1]), taper = (R[max(0, i - 1)] - R[min(L - 1, i + 1)]) / max(0.05, dist(pa, pb)), melt = joint === null ? 0 : 0.9 * (1 - ss(wide * 0.1, wide * 0.75, run - grain));
      for (let k = 0; k <= sides; k++) {
        const a = k / sides * TAU, root = flare * exp(-high / 0.42), ridge = cos(a * 5 + lobe) * 0.6 + cos(a * 3 - lobe) * 0.4, r = R[i] * (1 + root * (0.62 + 0.55 * ridge) + flare * 0.055 * ridge), c = cos(a), s = sin(a), d = [side[0] * c + ov[0] * s, side[1] * c + ov[1] * s, side[2] * c + ov[2] * s];
        this.P.put(p[0] + d[0] * r, p[1] + d[1] * r, p[2] + d[2] * r);
        const lift = clamp(taper + root * 0.9, -0.6, 1.2);
        let n = mul(add(d, along, lift), 1 / hypot(1, lift));
        if (joint !== null && melt > 0) n = norm(lerp3(n, norm([p[0] + d[0] * r - joint[0], 0, p[2] + d[2] * r - joint[2]]), melt));
        this.N.put(...n);
        this.F.put(...this.root, this.kind);
        this.S.put(d[0] * r, d[1] * r, d[2] * r, from + (to - from) * t);
        this.B.put(c * wide, s * wide, run, shade[i]);
        if (i > 0 && k > 0) {
          const e = first + i * (sides + 1) + k, q = e - sides - 1;
          this.I.push(q - 1, q, e - 1, e - 1, q, e);
        }
      }
    }
  }
  limb(a, b, c, d, steps, thick, thin, sides, from, to, collar, shade, dice) {
    const line = [], R = [], dark = [];
    for (let i = -1; i <= steps; i++) {
      const t = i < 0 ? 0 : i === 0 ? 0.05 : i / steps, u = 1 - t, p = add(add(add(mul(a, u * u * u), b, 3 * u * u * t), c, 3 * u * t * t), d, t * t * t);
      if (i > 0 && i < steps) {
        p[0] += dice.range(-0.5, 0.5) * thick;
        p[1] += dice.range(-0.4, 0.4) * thick;
        p[2] += dice.range(-0.5, 0.5) * thick;
      }
      line.push(p);
      R.push(i < 0 || i === steps ? 4e-3 : mix(thick, thin, pow(t, 0.7)) * (1 + collar * exp(-t * 7) * ss(0.03, 0.16, t)));
      dark.push(shade * (this.leaves.length > 0 ? this.bare(p) : 1 - ss(0.4, 0.85, t)));
    }
    this.tube(line, R, sides, from, to, dark, 0, dice, collar > 0 ? a : null);
  }
  mark() {
    return [this.P.n / 3, this.I.length];
  }
  copy(o, from, to, size, tall, girth) {
    const shift = this.P.n / 3 - from[0], up = size * tall, st = size * girth, p = o.P.d, n = o.N.d, s = o.S.d, k = o.B.d;
    for (let i = from[0]; i < to[0]; i++) {
      const a = i * 3, b = i * 4, x = s[b], y = s[b + 1], z = s[b + 2];
      this.P.put((p[a] - x) * size + x * st, (p[a + 1] - y) * up + y * st, (p[a + 2] - z) * size + z * st);
      this.N.put(n[a], n[a + 1], n[a + 2]);
      this.F.put(...this.root, this.kind);
      this.S.put(x * st, y * st, z * st, s[b + 3]);
      this.B.put(k[b], k[b + 1], k[b + 2], k[b + 3]);
    }
    for (let i = from[1]; i < to[1]; i++) this.I.push(o.I[i] + shift);
  }
};
var CROWNS = [
  [[0.1, 5.7, 0, 2, 1.55], [2.35, 4.85, 0.35, 1.55, 1.08], [1, 4.7, 2.15, 1.5, 1], [-1.45, 4.95, 1.85, 1.45, 1.1], [-2.5, 4.75, -0.35, 1.55, 1.02], [-0.95, 5, -2.2, 1.45, 1.1], [1.45, 4.8, -1.9, 1.5, 1.05], [1.2, 6.55, 0.95, 1.35, 1.1], [-1.25, 6.6, 0.55, 1.4, 1.15], [0.15, 6.5, -1.3, 1.35, 1.05], [0.05, 7.35, 0.05, 1.3, 0.95]],
  [[-0.3, 6.1, 0.1, 1.9, 1.7], [1.75, 5.35, 0.75, 1.5, 1.1], [0.25, 5.1, 1.95, 1.45, 1.05], [-1.95, 5.3, 1, 1.45, 1.1], [-1.7, 5.05, -1.35, 1.45, 1], [0.75, 5.25, -1.8, 1.5, 1.1], [3.15, 4.55, -0.45, 1.25, 0.86], [0.75, 7.15, 0.7, 1.35, 1.1], [-1.15, 7.3, -0.2, 1.35, 1.1], [0.2, 7.25, -1, 1.25, 1], [-0.15, 8.1, 0.15, 1.15, 0.85]],
  [[0.8, 5.5, 0.1, 1.85, 1.45], [2.7, 5.25, 0.55, 1.5, 1.1], [3.9, 4.75, -0.35, 1.15, 0.85], [1.55, 4.8, 2, 1.4, 1], [-0.75, 4.8, 1.55, 1.4, 0.95], [-1.85, 5.05, -0.25, 1.35, 1], [0.05, 4.85, -1.95, 1.45, 1], [2.2, 5.05, -1.65, 1.35, 1], [1.75, 6.5, 0.45, 1.4, 1.1], [-0.15, 6.45, 0.25, 1.4, 1.1], [0.95, 6.45, -1.05, 1.25, 0.95], [0.75, 7.2, 0.05, 1.1, 0.8]],
  [[0, 5.15, 0, 1.55, 1.9], [1, 4.05, 0.25, 1.1, 0.9], [-0.2, 4.1, 1.05, 1.1, 0.88], [-1.02, 3.95, -0.15, 1.12, 0.9], [0.15, 4.15, -1.02, 1.08, 0.88], [0.72, 5.45, 0.75, 1.1, 1], [-0.78, 5.6, 0.62, 1.08, 1.02], [-0.62, 5.4, -0.8, 1.1, 1], [0.8, 5.65, -0.62, 1.08, 1.02], [0.35, 6.75, 0.42, 0.92, 0.95], [-0.45, 6.9, -0.05, 0.92, 0.95], [0.28, 6.7, -0.48, 0.9, 0.95], [0.02, 7.85, 0, 0.66, 0.9]],
  [],
  [[0.05, 6.25, 0, 0.92, 1.35], [1, 4.7, 0.35, 0.86, 0.62], [-0.8, 5.05, 0.7, 0.88, 0.66], [0.1, 5.25, -1, 0.86, 0.66], [-1.2, 4.1, -0.35, 0.62, 0.44], [-0.8, 6.2, -0.5, 0.82, 0.7], [0.8, 6.45, 0.25, 0.8, 0.72], [-0.1, 7.1, 0.6, 0.78, 0.72], [0.05, 8.2, 0, 0.64, 0.88]]
];
var PINE = 4;
var TIERS = 7;
for (let i = 0; i < TIERS; i++) {
  const t = i / (TIERS - 1);
  CROWNS[PINE].push([0, 3.55 + 5.75 * pow(t, 0.94), 0, mix(1.08, 0.24, t), mix(0.48, 0.78, t)]);
}
for (let i = 0; i < TIERS - 1; i++) {
  const [, y, , w] = CROWNS[PINE][i], many = i < 2 ? 7 : i < 4 ? 6 : 5;
  for (let k = 0; k < many; k++) {
    const a = i * 1.9 + (k + 0.22 * sin(i * 5 + k * 3.7)) / many * TAU, far = w * (1.46 + 0.22 * sin(k * 2.3 + i));
    CROWNS[PINE].push([cos(a) * far, y - 0.38 - 0.1 * sin(k * 4.1 + i * 2), sin(a) * far, w * 0.58, 0.25]);
  }
}
var FORKS = [[0.1, 2.75, 0.05], [-0.1, 2.95, 0], [0.42, 2.6, 0.05], [0.04, 2.4, 0], [0, 9.2, 0], [0.12, 3.35, 0.05]];
var TINTS = ["#569E40", "#4D9A49", "#61A33C", "#D1A724", "#2F7658", "#85AC2D"].map(web);
var BARKS = [0, 0, 0, 1, 2, 3];
var GREENS = ["#569E40", "#4D9A49", "#61A33C", "#3D8846", "#3F905B", "#6EAA3A"].map(web);
var GOLDS = ["#D1A724", "#D49D1F", "#CDB129"].map(web);
var LIMES = ["#89AB2A", "#7DAA30"].map(web);
var PINES = ["#2F7658", "#35714C", "#296E5E"].map(web);
function growPlants(samples) {
  const crowns = new Leaves(), groves = new Leaves(), shapes = new Leaves(), bushes = new Leaves(), logs = new Wood(), wood = new Wood();
  let demo = null;
  function plant(into, wood2, x, z, size, turn, kind, detail, count, spray, dice2) {
    const y = landHeight(x, z), c = cos(turn), s = sin(turn), close = detail > 0.5, at = (a, b, d) => [(a * c + d * s) * size, b * size, (d * c - a * s) * size];
    const masses = CROWNS[kind].map((m) => {
      const p = at(m[0], m[1], m[2]), k = size * dice2.range(0.94, 1.06);
      return { x: p[0], y: p[1] + (close ? 0 : -0.5 * size), z: p[2], r: m[3] * k, h: m[4] * k };
    }), leafy = masses.slice();
    if (close && kind !== PINE) for (const m of masses) for (let i = 0; i < 3; i++) {
      const a = dice2.range(0, TAU), v = dice2.range(-0.25, 0.85), f2 = sqrt(1 - v * v) * 0.74, k = dice2.range(0.4, 0.56);
      leafy.push({ x: m.x + cos(a) * f2 * m.r, y: m.y + v * 0.74 * m.h, z: m.z + sin(a) * f2 * m.r, r: m.r * k, h: m.h * k * 1.1 });
    }
    const middle = [0, masses[0].y - 0.4 * size, 0], tint = mul(TINTS[kind], dice2.range(0.92, 1.1));
    for (const m of masses) {
      middle[0] += m.x / masses.length;
      middle[2] += m.z / masses.length;
    }
    into.add({ x, y, z, clear: (kind > 2 ? 2.4 : 3.3) * size, masses: leafy, middle, tint, spray: spray * size, count, heavy: kind === PINE ? TIERS + 7 : masses.length, dice: dice2 });
    demo ??= { x, y, z, masses: leafy };
    wood2.root = [x, y, z];
    wood2.kind = BARKS[kind];
    wood2.leaves = close ? masses : [];
    if (kind === PINE) return conifer(wood2, masses, size, close, dice2);
    const f = FORKS[kind], fork = at(f[0], f[1] - (close ? 0 : 0.5), f[2]), sway = at(dice2.range(-0.12, 0.12), 0, dice2.range(-0.12, 0.12)), heart = [masses[0].x, masses[0].y, masses[0].z], thick = GIRTH[kind] * size, line = [], R = [], rings = close ? 9 : 4;
    for (let i = 0; i <= rings; i++) {
      const t = i / rings, h = t * t * 0.35 + t * 0.65, p = mul(fork, h);
      p[1] = mix(-0.45, fork[1], h);
      line.push(add(p, sway, sin(h * Math.PI) * 1.2));
      R.push(thick * (1 - 0.26 * h));
    }
    const top = close ? 3 : 1;
    for (let i = 1; i <= top; i++) {
      const t = i / top;
      line.push(lerp3(fork, heart, t * 0.9));
      R.push(t === 1 ? 4e-3 : thick * mix(0.66, 0.2, t));
    }
    wood2.tube(line, R, close ? 15 : 6, 0, 0.72, line.map((p) => close ? wood2.bare(p) : 1 - ss(fork[1] + 0.3 * size, heart[1] - 0.2 * size, p[1])), 0.85, dice2);
    const limbs = close ? masses.length : 5;
    for (let i = 1; i < limbs; i++) {
      const m = masses[i], low = m.y < heart[1], end = [m.x, m.y - m.h * 0.15, m.z], flat = hypot(end[0] - fork[0], end[2] - fork[2]), start = low ? mul(fork, dice2.range(0.68, 1)) : lerp3(fork, heart, dice2.range(0.25, 0.55)), out = [(end[0] - start[0]) / max(0.1, flat), 0, (end[2] - start[2]) / max(0.1, flat)];
      const b = add(start, out, flat * 0.34);
      b[1] += (end[1] - start[1]) * 0.22;
      const d = add(end, out, -flat * 0.3);
      d[1] -= (end[1] - start[1]) * 0.3;
      const girth = thick * (low ? i % 2 === 0 ? dice2.range(0.46, 0.58) : dice2.range(0.28, 0.36) : 0.28), begins = low ? 0.42 : 0.55;
      wood2.limb(start, b, d, end, close ? 7 : 3, girth, girth * 0.2, close ? 8 : 4, begins, begins + 0.34, 0.55, 1, dice2);
      if (!close || !low) continue;
      for (const k of [-1, 1]) {
        const t = dice2.range(0.42, 0.68), u = 1 - t, from = add(add(add(mul(start, u * u * u), b, 3 * u * u * t), d, 3 * u * t * t), end, t * t * t), tip = [m.x - out[2] * k * m.r * 0.62, m.y + dice2.range(-0.15, 0.35) * m.h, m.z + out[0] * k * m.r * 0.62], half = lerp3(from, tip, 0.5);
        half[1] -= 0.12 * size;
        wood2.limb(from, half, half, tip, 3, girth * 0.34, girth * 0.1, 5, begins + 0.24, begins + 0.44, 0, 0.6, dice2);
      }
    }
  }
  function conifer(wood2, masses, size, close, dice2) {
    const line = [], R = [], shade = [], rings = close ? 10 : 4, high = 9.6 * size, lean = dice2.range(-0.1, 0.1) * size;
    for (let i = 0; i <= rings; i++) {
      const t = i / rings, y = mix(-0.45, high, t);
      line.push([lean * sin(t * Math.PI), y, 0]);
      R.push(i === rings ? 4e-3 : GIRTH[PINE] * size * pow(1 - t, 0.85));
      shade.push(1 - ss(2.6 * size, 4.2 * size, y) * 0.75);
    }
    wood2.leaves = [];
    wood2.tube(line, R, close ? 12 : 6, 0, 0.85, shade, 0.65, dice2);
    for (let i = TIERS; i < (close ? masses.length : TIERS + 4); i++) {
      const m = masses[i], start = [0, m.y + 0.34 * size, 0], end = [m.x * 0.9, m.y, m.z * 0.9], bend = lerp3(start, end, 0.5);
      bend[1] += 0.16 * size;
      wood2.limb(start, bend, bend, end, close ? 3 : 2, 0.075 * size, 0.02 * size, close ? 5 : 3, 0.4, 0.7, 0, 0.7, dice2);
    }
    for (let i = 0; i < (close ? 5 : 2); i++) {
      const a = dice2.range(0, TAU), y = dice2.range(1.5, 3) * size, start = [0, y, 0], end = mul([cos(a), 0.22, sin(a)], dice2.range(0.5, 0.95) * size);
      end[1] += y;
      wood2.limb(start, lerp3(start, end, 0.4), lerp3(start, end, 0.7), end, 2, 0.055 * size, 0.02 * size, close ? 5 : 3, 0.35, 0.5, 0, 1, dice2);
    }
  }
  if (samples) return samples.map((p, i) => {
    const L = new Leaves(), W = new Wood();
    if (p.bush) {
      const r = p.bush, h = r * p.tall, dice2 = new Dice(700 + i), many = p.many, masses = [{ x: 0, y: h * 0.5, z: 0, r: r * 0.74, h: h * 0.62 }];
      for (let k = 0; k < many; k++) {
        const a = (k + dice2.range(-0.25, 0.25)) / many * TAU, q = dice2.range(0.4, 0.58);
        masses.push({ x: cos(a) * r * 0.6, y: h * dice2.range(0.26, 0.46), z: sin(a) * r * 0.6, r: r * q, h: h * q * 0.95 });
      }
      L.add({ x: 0, y: 0, z: 0, clear: r * 0.95, masses, middle: [0, -0.1, 0], tint: p.tint, spray: p.spray, count: p.count, dice: dice2, floor: 0.02 });
      return { leaves: L.build(), wood: null };
    }
    plant(L, W, 0, 0, 1, p.turn, p.kind, p.near ? 1 : 0, p.count, p.spray, new Dice(300 + i));
    return { leaves: L.build(), wood: { P: W.P.full(), N: W.N.full(), S: W.S.full(), B: W.B.full(), I: new Uint32Array(W.I) } };
  });
  {
    const dice2 = new Dice(90210), placed = [], BT = [[0.118, 0.29, 0.038], [0.085, 0.35, 0.05], [0.052, 0.32, 0.105]];
    const bush = (x, z, r, tint, tall) => {
      if (hypot(x, z) < 11 || soilAt(x, z) > -r * 0.75 - 0.35 || TREES.some((t) => hypot(t.x - x, t.z - z) < 0.45 + r * 0.55) || placed.some((p) => hypot(p[0] - x, p[1] - z) < (p[2] + r) * 0.62) || ROCKS.some((k) => hypot(k.x - x, k.z - z) < k.r + r * 0.35)) return;
      placed.push([x, z, r]);
      const y = landHeight(x, z), masses = [];
      if (tall) {
        const high = r * dice2.range(1.9, 2.5), turn = dice2.range(0, TAU);
        masses.push({ x: dice2.range(-0.12, 0.12) * r, y: high * 0.68, z: dice2.range(-0.12, 0.12) * r, r: r * 0.46, h: high * 0.27 });
        for (let i = 0; i < 4; i++) {
          const a = turn + (i + dice2.range(-0.3, 0.3)) / 4 * TAU, t = dice2.range(0.26, 0.54), out = r * dice2.range(0.4, 0.62);
          masses.push({ x: cos(a) * out, y: high * t, z: sin(a) * out, r: r * dice2.range(0.36, 0.48), h: high * dice2.range(0.15, 0.21) });
        }
        wood.root = [x, y, z];
        wood.leaves = [];
        for (const m of masses) wood.limb([m.x * 0.12, -0.2, m.z * 0.12], [m.x * 0.4, m.y * 0.3, m.z * 0.4], [m.x * 0.8, m.y * 0.6, m.z * 0.8], [m.x, m.y, m.z], 3, 0.034 * high, 0.01 * high, 5, 0, 0.7, 0.3, 0.8, dice2);
      } else {
        const h = r * dice2.range(0.72, 0.95), turn = dice2.range(0, TAU), many = r > 0.62 ? 4 : 3;
        masses.push({ x: 0, y: h * 0.5, z: 0, r: r * 0.74, h: h * 0.62 });
        for (let i = 0; i < many; i++) {
          const a = turn + (i + dice2.range(-0.25, 0.25)) / many * TAU, k = dice2.range(0.4, 0.58);
          masses.push({ x: cos(a) * r * 0.6, y: h * dice2.range(0.26, 0.46), z: sin(a) * r * 0.6, r: r * k, h: h * k * 0.95 });
        }
      }
      const paint = mul(BT[tint], dice2.range(0.9, 1.12));
      dice2.range(0.02, 0.22);
      bushes.add({ x, y, z, clear: r * (tall ? 1.1 : 0.95), masses, middle: [0, tall ? masses[0].y * 0.5 : -0.1, 0], tint: paint, spray: tall ? 0.6 : 0.36 + r * 0.34, count: round((tall ? 135 : 95) * (0.55 + r * 0.6)), dice: dice2, floor: 0.02 });
    };
    for (const t of TREES) {
      const from = dice2.range(0, TAU), hue = floor(dice2.next() * 3);
      for (let i = 0; i < 5; i++) {
        const a = from + i * 0.62 + dice2.range(-0.2, 0.2), far = t.size * dice2.range(1, 2.3);
        bush(t.x + cos(a) * far, t.z + sin(a) * far, dice2.range(0.42, 0.82), (hue + (dice2.next() < 0.3 ? 1 : 0)) % 3, false);
      }
    }
    for (const k of ROCKS) {
      const from = dice2.range(0, TAU), hue = floor(dice2.next() * 3);
      for (let i = 0; i < 4; i++) {
        const a = from + i * 0.75 + dice2.range(-0.2, 0.2), r = dice2.range(0.4, 0.72), far = k.r + r * dice2.range(0.45, 0.9);
        bush(k.x + cos(a) * far, k.z + sin(a) * far, r, (hue + i % 2) % 3, false);
      }
    }
    for (let i = 0; i < 300; i++) {
      const a = i * 2.39996, drift = blur(cos(a) * 3.1 + 20, sin(a) * 3.1 + 20), far = dice2.range(23.4, 30.5) + (drift < 0.4 ? 1.5 : 0);
      if (dice2.next() > 0.25 + drift * 1.05) continue;
      const hue = floor(blur(cos(a) * 5 + 50, sin(a) * 5 + 9) * 2.99), tall = far > 25.6 && dice2.next() < 0.16;
      bush(cos(a) * far, sin(a) * far, tall ? dice2.range(0.62, 0.95) : dice2.range(0.55, 1.15) + (far > 26 ? 0.25 : 0), dice2.next() < 0.22 ? floor(dice2.next() * 3) : hue, tall);
    }
  }
  const dice = new Dice(4711), LEAFY = [[1500, 1.2], [1500, 1.2], [1500, 1.2], [1250, 1.05], [1500, 0.92], [900, 0.92]];
  for (const t of TREES) plant(crowns, wood, t.x, t.z, t.size, t.turn, t.kind, 1, ...LEAFY[t.kind], dice);
  const GROVES = [[-31, -20, 5, "OELOE"], [-24, -37, 6, "PPOPE"], [-43, -44, 8, "OOBEOLE"], [-30, -66, 9, "PPOEPLP"], [-62, -58, 11, "OOEGLOEE"], [27, -27, 5, "OELOB"], [36, -45, 7, "PEOPEPO"], [24, -62, 6, "OEBE"], [52, -62, 10, "OOGOEGOE"], [36, -92, 11, "EOOEOLO"], [-38, -98, 11, "OELPOGL"], [38, -4, 6, "GEgOG"], [58, -22, 9, "OGEPOP"], [35, 22, 6, "OBlEG"], [56, 30, 9, "POGPOE"], [-38, 6, 6, "OLEGG"], [-60, -12, 9, "PLOOEP"], [-34, 28, 6, "BGBlB"], [-58, 38, 9, "OGELO"], [14, 38, 6, "PEPO"], [-14, 42, 7, "OGEG"], [40, 58, 10, "OEOGG"], [-30, 66, 10, "OOLEO"]];
  const SORTS = { O: [[0, 1, 2], [0, 0, 1], GREENS], E: [[3], [1, 0], GREENS], B: [[5], [3], [GREENS[2], GREENS[5]]], P: [[PINE], [2], PINES], L: [[3, 0], [1, 0], LIMES], l: [[5], [3], LIMES], G: [[3, 3, 0], [1, 0], GOLDS], g: [[5], [3], GOLDS] }, taken = [], patterns = /* @__PURE__ */ new Map(), one = (a) => a[floor(dice.next() * a.length)];
  function hill(x, z, size, letter) {
    const [kinds, barks, leaves] = SORTS[letter], kind = one(kinds), way = floor(dice.next() * (kind < 3 ? 3 : 2)), key = kind * 4 + way;
    let like = patterns.get(key);
    if (!like) {
      const a = shapes.next, b = logs.mark();
      plant(shapes, logs, 0, 0, 1, way * 2.1 + kind, kind, 0, kind === PINE ? 420 : kind === 5 ? 250 : 330, kind === PINE ? 1.35 : kind === 5 ? 1.35 : kind === 3 ? 1.65 : 2, dice);
      patterns.set(key, like = { leaves: [a, shapes.next], wood: [b, logs.mark()] });
    }
    const L = one(leaves), was = TINTS[kind], tone = dice.range(0.9, 1.1), tall = dice.range(0.88, 1.16), y = landHeight(x, z), ratio = [L[0] / was[0] * tone * dice.range(0.92, 1.08), L[1] / was[1] * tone, L[2] / was[2] * tone];
    groves.copy(shapes, ...like.leaves, x, y, z, size, tall, ratio, hypot(x, z) < 50 ? 1 : 0.42);
    wood.root = [x, y, z];
    wood.kind = one(barks);
    wood.copy(logs, ...like.wood, size, tall, mix(0.72, 1.15, (size - 0.6) / 0.9) * dice.range(0.85, 1.2));
    taken.push([x, z, size * (kind < 3 ? 2.4 : 1.6)]);
  }
  for (const [gx, gz, wide, trees] of GROVES) for (let i = 0; i < trees.length; i++) {
    const size = clamp(mix(0.68, 1.28, 1 - i / (trees.length - 1)) + dice.range(-0.14, 0.2), 0.58, 1.5), room = size * ("OL".includes(trees[i]) ? 2.4 : 1.6);
    for (let n = 0; n < 14; n++) {
      const a = dice.range(0, TAU), r = wide * sqrt(dice.next()) * dice.range(0.6, 1.25), x = gx + cos(a) * r, z = gz + sin(a) * r;
      if (hypot(x, z) < 31 || abs(x - pathX(z)) < (z < 0 ? 13 : 8) || taken.some((t) => hypot(t[0] - x, t[1] - z) < (t[2] + room) * 0.86)) continue;
      hill(x, z, size, trees[i]);
      break;
    }
  }
  for (const t of [[-9.5, -60, 0.62, "G"], [-12.6, -65, 0.9, "G"], [13.6, -49, 0.6, "P"], [16.4, -53, 0.8, "P"], [-20.5, -52, 1.05, "P"], [-17.6, -49, 0.72, "P"]]) hill(...t);
  return { crowns: crowns.build(), groves: groves.build(), bushes: bushes.build(), wood: { P: wood.P.full(), N: wood.N.full(), F: wood.F.full(), S: wood.S.full(), B: wood.B.full(), I: new Uint32Array(wood.I) }, hills: taken, demo };
}

// ---- things.js
var F = (a) => new Float32Array(a);
function tuft(blades, rows, wide) {
  const v = [], idx = [];
  for (let b = 0; b < blades; b++) {
    const a = b * 2.399 + 0.4, r = wide * sqrt((b + 0.35) / blades), first = v.length / 7, seed = (b * 0.618 + 0.13) % 1;
    for (let i = 0; i <= rows; i++) for (const s of i === rows ? [0] : [-1, 1]) v.push(s, i / rows, 0, cos(a) * r, sin(a) * r, a * 1.7, seed);
    for (let i = 0; i < rows - 1; i++) {
      const k2 = first + i * 2;
      idx.push(k2, k2 + 1, k2 + 2, k2 + 2, k2 + 1, k2 + 3);
    }
    const k = first + (rows - 1) * 2;
    idx.push(k, k + 1, k + 2);
  }
  return { v: F(v), i: new Uint16Array(idx) };
}
function patch(count, span, rnd) {
  const o = new Float32Array(count * 4), side = Math.ceil(sqrt(count)), cell = span / side;
  for (let i = 0; i < count; i++) {
    const k = i * 7919 % (side * side);
    o.set([(k % side + rnd()) * cell, (floor(k / side) + rnd()) * cell, rnd() * TAU, rnd()], i * 4);
  }
  return o;
}
function flowerShape(close) {
  const v = [], idx = [];
  if (!close) {
    v.push(-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i + 0.5) / 6 * TAU;
      v.push(cos(a) * 1.1, sin(a) * 1.1, 0, 1, 0);
    }
    return { v: F(v), i: new Uint16Array([0, 1, 2, 3, 4, 5, 3, 5, 6, 3, 6, 7, 3, 7, 8]) };
  }
  const strip = (rows, kind, which) => {
    const first = v.length / 5;
    for (const t of rows) v.push(-1, t, 0, kind, which, 1, t, 0, kind, which);
    for (let i = 0; i + 1 < rows.length; i++) {
      const k = first + i * 2;
      idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
  };
  strip([0, 0.45, 0.75, 1], 0, 0);
  for (let i = 0; i < 10; i++) strip([0, 0.4, 0.78, 1], 1, i);
  const f = v.length / 5;
  v.push(0, 0, 0, 2, 0);
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU;
    v.push(cos(a), sin(a), 0, 2, 0);
    idx.push(f, f + 1 + i, f + 1 + (i + 1) % 6);
  }
  return { v: F(v), i: new Uint16Array(idx) };
}

// ---- 南門
var LITE = true;
var HERE = `uniform sampler2D uPlace; uniform sampler2D uHigh; uniform vec2 uWide;
float pathX(float z) { return -9999.0; }
float landHeight(vec2 p) { return textureLod(uHigh, vec2(p.x, -p.y) / uWide, 0.0).r; }`;
var DICE = `float dice(ivec2 c) { uint n = uint(c.x + 4096) * 1597334677u ^ uint(c.y + 4096) * 3812015801u; n = (n ^ (n >> 15u)) * 2654435769u; return float((n ^ (n >> 13u)) & 65535u) / 65535.0; }
float softly(vec2 p) { ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(dice(i), dice(i + ivec2(1, 0)), f.x), mix(dice(i + ivec2(0, 1)), dice(i + 1), f.x), f.y); }`;
var COVER2 = `${DICE}
vec3 coverAt(vec2 p) { vec4 t = textureLod(uPlace, vec2(p.x, -p.y) / uWide, 0.0); float tone = softly(p * 0.05 + 3.0) * 0.5 + softly(p * 0.17 + 40.0) * 0.5;
  return vec3(max(1.0 - t.r, max((1.0 - t.g) * 1.2, (1.0 - t.a) * 2.9)), 0.18 + 0.72 * smoothstep(0.25, 0.75, tone), (0.35 + 0.65 * noise2(p * 0.11 + 9.0)) * (1.0 - 0.75 * t.b)); }`;
var LIGHT = `uniform sampler2D uBake, uNear, uTable, uMask; uniform vec4 uRect, uNearW, uCloud; uniform vec3 uAir0, uMaskAt; uniform float uBaked, uWorld, uFlat;
float cloudy(vec2 g) { return 1.0 - 0.75 * smoothstep(0.30, 0.56, uCloud.x * textureLod(uTable, g * uCloud.y + uCloud.zw, 0.0).r); }
float dayAt(vec2 g) { vec2 k = (g - uNearW.xy) * uNearW.zw, e = abs(k - 0.5); if (uWorld < 0.5) return uBaked > 0.5 ? smoothstep(0.12, 0.80, textureLod(uBake, (g - uRect.xy) / uRect.zw, 0.0).r) : 1.0; if (max(e.x, e.y) < 0.495) return clamp(textureLod(uNear, k, 0.0).a / uFlat, 0.0, 1.0);
  vec3 i = textureLod(uBake, (g - uRect.xy) / uRect.zw, 0.0).rgb, w = vec3(0.2126, 0.7152, 0.0722); return smoothstep(0.3, 0.8, dot(i * i * 4.0, w) / max(dot(uAir0, w), 0.01)); }
float shadeAt(vec3 at) { vec2 g = vec2(at.x, -at.z), m = (g - uMaskAt.xy) * uMaskAt.z, e = abs(m - 0.5); float who = uMaskAt.z > 0.0 && max(e.x, e.y) < 0.5 ? textureLod(uMask, m, 0.0).r : 0.0; return dayAt(g) * cloudy(g) * (1.0 - 0.92 * who); }`;
var SKY = LIGHT.replace(/float shadeAt[\s\S]*$/, "float shadeAt(vec3 at) { return cloudy(vec2(at.x, -at.z)); }");
var OUT = `uniform vec3 uTintD; uniform float uGray, uSunny, uFogOn; uniform vec2 uFogAt; uniform vec3 uFogC;
vec3 meadowOut(vec3 c) { float light = dot(c, vec3(0.30, 0.59, 0.11)); vec3 rich = c * clamp(pow(max(light, 0.002) / 0.34, 0.26), 0.55, 1.18); float top = max(rich.r, max(rich.g, rich.b)) + 0.0001, green = smoothstep(0.02, 0.22, (rich.g - rich.r) / top) * smoothstep(0.55, 0.90, 1.0 - min(rich.r, min(rich.g, rich.b)) / top);
  c = mix(vec3(dot(rich, vec3(0.30, 0.59, 0.11))), rich, 0.96 - 0.12 * green) * mix(vec3(0.90, 1.00, 1.14), vec3(1.05, 1.00, 0.95), smoothstep(0.05, 0.42, light));
  float peak = max(c.r, max(c.g, c.b)); if (peak > 0.65) c *= (0.65 + 0.50 * (1.0 - exp((0.65 - peak) / 0.90))) / peak; c *= 1.05;
  float x = min(c.r, min(c.g, c.b)); c -= x < 0.08 ? x - 6.25 * x * x : 0.04; peak = max(c.r, max(c.g, c.b)); if (peak >= 0.76) { float n = 1.0 - 0.0576 / (peak - 0.52); c *= n / peak; c = mix(c, vec3(n), 1.0 - 1.0 / (0.15 * (peak - n) + 1.0)); }
  c = clamp(c, 0.0, 1.0); c = mix(pow(c, vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.95, 0.98, 1.04), uGray); return c * (1.0 + uTintD); }`;
var AIRY = "uniform vec3 uHazeD; vec3 inHaze(vec3 c, vec3 world) { float d = distance(world, cameraPosition); return mix(c, uHazeD, 0.7 * (1.0 - exp(-pow(d / 150.0, 1.35) * 1.1))); }";
var own = (s) => {
  const first = (a2, c2) => c2 < 0 || a2 >= 0 && a2 < c2, a0 = s.indexOf("float pathX"), c0 = s.indexOf("uniform sampler2D uCover;"), a = a0, b = s.indexOf("* vale);\n}", a);
  if (a >= 0) s = s.slice(0, a) + (first(a0, c0) ? HERE : "") + s.slice(b + 10);
  const c = s.indexOf("uniform sampler2D uCover;");
  if (c >= 0) s = s.slice(0, c) + (first(a0, c0) ? "" : HERE + "\n") + COVER2 + "\n" + s.slice(s.indexOf("vec3 greenAt", c));
  return s.replace(/vec3 inHaze\([\s\S]*?\n\}/, AIRY);
};
var away = `uniform vec4 uHole; `;
var CLUMP = "float clump = noise2(at * 0.75 + 7.0) * 0.65 + noise2(at * 2.3 + 1.0) * 0.35, foot = 1.0 - smoothstep(0.35, 1.3, distance(at, uWalker.xz)); clump = mix(clump, max(clump, 0.62), foot); ";
var turf = (s) => own(s).replace("(1.0 - pow(t, 1.6))", "(1.0 - pow(t, 1.6)) * mix(1.0, 0.35 + 0.65 * smoothstep(0.0, 0.35, t), smoothstep(0.30, 0.50, cov.x))").replace("if (size < 0.03", "if (size < 0.17").replace("float grows = (1.0 - smoothstep(0.42, 0.55, cov.x + (seed - 0.5) * 0.16));", CLUMP + "float grows = 1.0 - smoothstep(0.42, 0.62, cov.x + (seed - 0.5) * 0.30 + (clump - 0.5) * 0.34); float bare = mix(0.56, 0.74, smoothstep(0.70, 1.0, cov.x)), stray = step(bare, noise2(mid * 0.7 + 21.0)) * step(fract(aTuft.w * 13.7), 0.30) * step(cov.x, 1.02) * (0.55 + 0.35 * fract(aTuft.w * 5.3)); if (stray > grows) { grows = stray; at = mix(mid, at, 0.28); }").replace("* size;\n    vec3 base", "* size * (0.55 + 0.95 * smoothstep(0.28, 0.72, clump)) * (1.0 - 0.5 * smoothstep(9.0, 34.0, away));\n    vec3 base").replace("(1.0 - smoothstep(0.10, 0.95, step1)) * 1.25", "(1.0 - smoothstep(0.10, 0.80, step1)) * 0.55").replace("* 0.22) * 0.90;", "* 0.22) * 0.60;").replace("0.0, 0.7) * (0.6 + 0.4 * seed));", "0.0, 0.7) * (0.6 + 0.4 * seed) * 0.45); vTip *= 0.80; float melt = smoothstep(7.0, 22.0, away); vec3 floor0 = greenAt(at, cov.y) * vec3(0.962, 0.980, 0.998); vRoot = mix(vRoot, floor0, melt); vTip = mix(vTip, floor0 * 1.20, melt * 0.85);");
var CROWN = LEAF_F.replace("float mass = clamp(vLight.x, 0.0, 1.0)", "float mass = clamp(max(vLight.x, 0.0) + 0.50 * smoothstep(0.52, 0.66, noise2(vWorld.xz * 0.55 + vWorld.y * vec2(0.41, -0.33))) * smoothstep(-0.05, 0.25, max(vLight.x, 0.0) + 0.12), 0.0, 1.0)").replace("gl_FragColor = vec4(inHaze(c, vWorld), a);", "float deep = 1.0 - smoothstep(0.0, 0.35, light); c *= 1.0 + deep * ((t.r - 0.5) * 1.10 + 0.35 * min(vLight.x, 0.0) + 0.42 * smoothstep(0.42, 0.62, noise2(vWorld.xz * 1.10 + vWorld.y * vec2(0.83, -0.67)))); c += vec3(0.034, 0.022, 0.032) * (1.0 - light); gl_FragColor = vec4(inHaze(c, vWorld), a);");
var finish = (s, hole) => own(s).replace(/void main\(\) \{/, `${OUT}
${hole ? away : ""}void main() {${hole ? " if (gl_FragCoord.z < uHole.w) { float d = distance(gl_FragCoord.xy, uHole.xy) / uHole.z; if (d < 1.0 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > d * d * 0.9 + 0.08) discard; }" : ""}`).replace(/gl_FragColor = vec4\(inHaze\(c, vWorld\), [^;]*\);/, "c = meadowOut(inHaze(c, vWorld)); if (uFogOn > 0.5) c = mix(c, uFogC * (1.0 + uTintD * 0.0), smoothstep(uFogAt.x, uFogAt.y, gl_FragCoord.z / gl_FragCoord.w)); gl_FragColor = vec4(c, 1.0);");
var HULL = [-0.2248, -0.9456, 0.126, -0.9883, 0.6133, -0.707, 0.9961, -52e-4, 0.9961, 0.3406, 0.1817, 0.9662, -0.8595, 0.5852, -0.9858, -0.2255, 0.0302, -0.9747, 0.6386, -0.5388, 0.9785, 0.116, 0.6505, 0.8118, 0.014, 0.8888, -0.418, 0.8242, -0.9141, 0.3438, -0.92, -0.5772, -0.7969, -0.625, -0.4844, -0.8906, 0.3422, -0.9313, 0.9773, -0.2795, 0.9727, 0.3008, 0.3336, 0.9336, -0.7391, 0.729, -0.8255, 0.0248, -0.957, -0.3242, -0.6055, -0.8008, 0.1031, -0.9083, 0.7188, -0.6523, 1, -0.1328, 1, 0.5582, -0.1308, 0.9798, -0.969, 0.4559];
var TREE = "attribute vec4 iTree; attribute vec4 iTint;";
var leafV = own(LEAF_V).replace("smoothstep(-0.30, 0.92, dot(facing, uSun)) * aSkin.w", "(smoothstep(-0.30, 0.92, dot(facing, uSun)) * aSkin.w - 0.6 * (1.0 - smoothstep(-1.0, -0.30, dot(facing, uSun))))").replace(/attribute vec4 aFoot;[\s\S]*?attribute vec4 aPaint;.*\n/, `${TREE} uniform highp sampler2D uCards; uniform vec2 uHull[32]; vec4 pMass, pSpray, pSkin, pPaint, pFoot;
#define aFoot vec4(iTree.xyz, pFoot.w * iTree.w)
#define aMass vec4(pMass.xyz * iTree.w, pMass.w)
#define aSpray (pSpray * iTree.w)
#define aSkin pSkin
#define aPaint vec4(pPaint.rgb * iTint.rgb, fract(pPaint.w + iTint.w))
`).replace(/\bposition\b/g, "corner").replace("void main() {", "void main() { int kth = gl_VertexID & 15, card = gl_VertexID >> 4; ivec2 slot = ivec2((card & 255) * 5, card >> 8); pFoot = texelFetch(uCards, slot, 0); pMass = texelFetch(uCards, slot + ivec2(1, 0), 0); pSpray = texelFetch(uCards, slot + ivec2(2, 0), 0); pSkin = texelFetch(uCards, slot + ivec2(3, 0), 0); pPaint = texelFetch(uCards, slot + ivec2(4, 0), 0); float own1 = aPaint.w; vec2 corner = kth > 7 ? vec2(kth == 9 || kth == 10 ? 1.0 : -1.0, kth > 9 ? 1.0 : -1.0) : uHull[int(floor(fract(own1 * 17.3) * 2.0) + floor(fract(own1 * 31.7) * 2.0) * 2.0) * 8 + kth];").replace("casting && seed > 0.40", "casting && pPaint.w > 0.40");
var woodV = own(WOOD_V).replace("attribute vec4 aFoot;", `${TREE} attribute vec3 pPos; attribute vec4 pStem;
#define aFoot vec4(iTree.xyz, floor(iTint.w * 8.0))
#define aStem vec4(pStem.xyz * iTree.w, pStem.w)
`).replace(/attribute vec4 aStem;.*\n/, "").replace(/\bposition\b/g, "(pPos * iTree.w)");
var FILES = Object.freeze({ "land-grass.webp": "51dde07b7036", "land-rock.webp": "baa8b49807f4", "land-soil.webp": "bdb64bde486b", "leaves.webp": "f8999180bd01", "meadow.bin": "84d69e67b888", "prt_fild08.json": "829c2defd547", "south.webp": "71024abe760b" });
var UNIT = { uNear: 29, uBake: 3, uTable: 4, uMask: 16, uPlace: 17, uLand: 28, uHigh: 22, uLeaves: 25, uCards: 20 };
var GROUND = `uniform float uSouth; uniform vec3 uSun, uSunTint, uShade; uniform sampler2D uPlace; uniform vec2 uWide; uniform highp sampler2DArray uLand; uniform vec3 uHazeD, uEye3; uniform float uFlat; ${OUT.replace(", uFogOn", ", uFogOnX")}
${DICE}
vec4 southLand(vec2 g, float shade, float up, float far, vec3 slope, float high) { // g：遊戲的平面座標；回傳顏色與「這裡歸不歸新畫法」
    vec4 t = texture(uPlace, g / uWide), a = texture(uLand, vec3(g / 16.0, 0.0)), wall = vec4(abs(slope), 0.0); float rock = smoothstep(0.35, 0.65, (1.0 - t.a) * 2.55 + (a.a - 0.5) * 0.7); vec4 b = texture(uLand, rock > 0.5 ? vec3((wall.y > 0.75 * length(slope) ? g : wall.x > wall.z ? vec2(g.y, -high) : vec2(g.x, -high)) / 7.0, 2.0) : vec3(g / 16.0 + 0.37, 1.0)); vec2 p = vec2(g.x, -g.y);
    float broad = smoothstep(0.25, 0.75, softly(p * 0.05 + 3.0) * 0.5 + softly(p * 0.17 + 40.0) * 0.5), edge = 1.0 - t.r + (a.a - 0.5) * 0.9 + (b.a - 0.5) * 0.24, soil = smoothstep(0.500, 0.545, edge);
    vec3 green = mix(vec3(0.1500, 0.4179, 0.0545), vec3(0.4020, 0.6376, 0.0844), smoothstep(0.28, 0.72, 0.18 + 0.72 * broad + a.a - 0.5)) * a.rgb * 1.6 * mix(vec3(1.0), vec3(0.72, 0.84, 0.80), smoothstep(0.44, 0.505, edge) * 0.8);
    vec3 earth = b.rgb * b.rgb * vec3(0.80, 0.78, 0.72) * mix(vec3(1.0), vec3(0.66, 0.70, 0.52), 0.70 * (1.0 - smoothstep(0.53, 0.60, edge)));
    vec3 c = mix(mix(green, earth, soil), b.rgb * b.rgb, step(0.5, rock)); c *= mix(uShade, uSunTint, shade * smoothstep(0.05, 0.62, up)) * (1.0 - 0.22 * t.b); c = mix(c, uHazeD, 0.7 * (1.0 - exp(-pow(far / 150.0, 1.35) * 1.1)));
    return vec4(meadowOut(c), max(rock, smoothstep(0.35, 0.65, t.g + (1.0 - t.a) * 2.55 + (b.a - 0.5) * 0.35))); }
`;
async function installMeadow({ gl, Ground, Models, Altitude, EntityManager, Session, gfx, lite = true, base = "/ro/client/meadow/" }) {
  LITE = lite;
  const at = (n) => `${base}${n}?v=${FILES[n]}`, L = glOf(gl.canvas, gl), { U } = L, S = gfx.glState;
  L.units = UNIT;
  const pic = async (u) => createImageBitmap(await (await fetch(u)).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" }), { trees, bushes, size } = await (await fetch(`${at("prt_fild08.json")}`)).json(), opt = (f) => ({ foot: true, shadow: f });
  const load = async () => {
    const m = await import("./odin-map-textures.mjs"), got = m.readPack(await new Response((await fetch(`${at("meadow.bin")}`)).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()).pack;
    gl.activeTexture(gl.TEXTURE0);
    return [0, 1, 2].map((i) => m.putSheet(gl, got, i, i ? 0 : -1));
  };
  const packed = gl.getExtension("WEBGL_compressed_texture_astc") && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 1024 ? await load().catch((e) => {
    console.warn("[odin] meadow pack:", e);
    return null;
  }) : null;
  const P = {
    leaf: L.program("南門葉", leafV, finish(CROWN, true), opt(SKY)),
    wood: L.program("南門幹", woodV, finish(WOOD_F, true), { shadow: SKY }),
    near: L.program("南門近草", turf(GRASS_V(28, 0, 15, 0.026, 0.8)), finish(GRASS_F), opt(LIGHT)),
    far: L.program("南門遠草", turf(GRASS_V(72, 9, 36, 0.05, 0.74)), finish(GRASS_F), opt(LIGHT)),
    petals: L.program("南門近花", own(FLOWER_V(true)), finish(FLOWER_F(true)), opt(LIGHT)),
    dots: L.program("南門遠花", own(FLOWER_V(false)), finish(FLOWER_F(false)), opt(LIGHT))
  };
  L.ready();
  const W = size[0], H = size[1], high = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) high[y * W + x] = Altitude.getCellHeight(x, y);
  const tH = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tH);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, W, H, 0, gl.RED, gl.FLOAT, high);
  for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
  Object.assign(U, { uSun: SUN, uSunTint: SUN_TINT, uShade: SHADE, uHaze: HAZE, uTime: 0, uFuller: LITE ? 1.3 : 1, uRich: 1, uWalker: [0, 0, 0], uMid: [0, 0, 0], uPlace: packed?.[1] ?? L.texture(await pic(`${at("south.webp")}`), { mip: false }), uHigh: tH, uWide: size, uLeaves: packed?.[2] ?? L.texture(await createImageBitmap(await (await fetch(`${at("leaves.webp")}`)).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" }), { aniso: 4 }), uHole: [0, 0, 1, 0], uSunny: 1, uHazeD: HAZE, uFlat: 1, uNear: null, uMask: null, uMaskAt: [0, 0, 0], uNearW: [0, 0, 0, 0], uWorld: 0, uAir0: [1, 1, 1], uBake: null, uTable: null, uRect: [0, 0, 1, 1], uBaked: 0, uCloud: [0, 0, 0, 0], uTintD: [0, 0, 0], uGray: 0, uFogOn: 0, uFogAt: [0, 1], uFogC: [0, 0, 0] });
  const tiles = packed?.[0] ?? gl.createTexture();
  {
    const pics = packed ? null : await Promise.all(["land-grass", "land-soil", "land-rock"].map((n) => pic(`${at(n + ".webp")}`))), A = gl.TEXTURE_2D_ARRAY;
    gl.activeTexture(gl.TEXTURE0 + UNIT.uLand);
    gl.bindTexture(A, tiles);
    if (pics) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texStorage3D(A, 11, gl.RGBA8, 1024, 1024, 3);
      pics.forEach((b, i) => gl.texSubImage3D(A, 0, 0, 0, i, 1024, 1024, 1, gl.RGBA, gl.UNSIGNED_BYTE, b));
      gl.generateMipmap(A);
    }
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(A, w, gl.REPEAT);
    gl.texParameteri(A, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const e = gl.getExtension("EXT_texture_filter_anisotropic");
    if (e) gl.texParameterf(A, e.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    gl.activeTexture(gl.TEXTURE0);
  }
  const KINDS = [0, 1, 2, 3, 4, 5], NEAR = [[1500, 1.2], [1500, 1.2], [1500, 1.2], [1250, 1.05], [1500, 0.92], [900, 0.92]], FAR = [[620, 1.6], [620, 1.6], [620, 1.6], [560, 1.35], [640, 1.15], [420, 1.1]], BUSH = [[1, 0.85, 4, [0.118, 0.29, 0.038]], [1, 0.95, 3, [0.085, 0.35, 0.05]], [1, 0.72, 4, [0.052, 0.32, 0.105]]], both = [...KINDS.map((k) => ({ kind: k, near: true, turn: k * 1.7, count: NEAR[k][0], spray: NEAR[k][1] })), ...KINDS.map((k) => ({ kind: k, near: false, turn: k * 1.7, count: FAR[k][0], spray: FAR[k][1] })), ...BUSH.map(([bush, tall, many, tint]) => ({ bush, tall, many, tint, spray: 0.62, count: 190 }))];
  const kept = (g) => LITE ? Math.floor(g.leaves.count * 0.6) : g.leaves.count, halfOf = new Uint32Array(1), halfIn = new Float32Array(halfOf.buffer), toHalf = (v) => {
    halfIn[0] = v;
    const x = halfOf[0], e = (x >> 23 & 255) - 112;
    return x >> 16 & 32768 | (e <= 0 ? 0 : e << 10 | x >> 13 & 1023) + (e > 0 ? x >> 12 & 1 : 0);
  };
  let grown = growPlants(both);
  const total = grown.reduce((n, g) => n + kept(g), 0), rows = Math.ceil(total / 256), sheet = new Uint16Array(1280 * rows * 4), FAN = [0, 1, 2, 2, 3, 4, 4, 5, 6, 6, 7, 0, 0, 2, 4, 4, 6, 0], QUAD = [8, 9, 10, 8, 10, 11];
  let begun = 0;
  const mats = grown.map((g, k) => {
    const src = g.leaves.data, first = begun, n = kept(g);
    begun += n;
    for (let i = 0; i < n * 20; i++) sheet[first * 20 + i] = toHalf(src[i]);
    const inst = { buf: L.buffer(new Float32Array(8 * 200), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW), stride: 32, div: 1, at: { iTree: [4, 0], iTint: [4, 16] } }, w = g.wood, part = (d, s, k2) => ({ buf: L.buffer(d), stride: s * 4, at: { [k2]: [s, 0] } }), corners = k > 5 && k < 12 ? QUAD : FAN, out = (ids2, c) => {
      const ix = new Uint32Array(ids2.length * c.length);
      ids2.forEach((id, i) => {
        for (let q = 0; q < c.length; q++) ix[i * c.length + q] = (first + id) * 16 + c[q];
      });
      return ix;
    }, ids = Array.from({ length: n }, (_, i) => i), at2 = ids.map((i) => [0, 1, 2].map((a) => src[i * 20 + 4 + a] + src[i * 20 + 8 + a]));
    return {
      n: 0,
      inst,
      cards: n,
      from: null,
      leaves: L.mesh([inst], out(ids, corners)),
      cast: L.mesh([inst], out(ids.filter((i) => src[i * 20 + 19] <= 0.4), QUAD)),
      wood: w && L.mesh([part(w.P, 3, "pPos"), part(w.N, 3, "normal"), part(w.S, 4, "pStem"), part(w.B, 4, "aBark"), inst], w.I),
      /** 由近到遠重排：後面的葉子被擋掉就不用算。v＝從樹看向鏡頭 */
      face(v) {
        this.from = v;
        const far2 = at2.map((p) => p[0] * v[0] + p[1] * v[1] + p[2] * v[2]);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.leaves.ib);
        gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, out(ids.toSorted((a, b) => far2[b] - far2[a]), corners));
      }
    };
  });
  {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, 1280, rows);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1280, rows, gl.RGBA, gl.HALF_FLOAT, sheet);
    grown = null;
    for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
    Object.assign(U, { uCards: t, uHull: new Float32Array(HULL) });
  }
  let seed = 11;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, hash = (x, z) => {
    const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    return s - Math.floor(s);
  };
  const HIGH = [8.85, 9.4, 8, 8.4, 10.2, 9.3], stand = trees.map(([, x, z, foot, tall]) => {
    const a = Math.sin(x * 0.043 + 1.7) * Math.cos(z * 0.051 - 0.6) + 0.5 * Math.sin(x * 0.11 + z * 0.07), h = hash(x, z), kind = a > 0.75 ? 4 : a < -0.95 ? 3 : h < 0.3 ? 0 : h < 0.55 ? 1 : h < 0.78 ? 2 : h < 0.92 ? 0 : 5, tone = 0.9 + 0.2 * hash(z, x);
    if (z > 318 && Math.abs(x - 170) < 27) return { x, z, y: -foot, kind: 5, size: tall / HIGH[5], tint: [tone * 0.62, tone * 0.92, tone * 1.15], bark: 3.01 / 8 };
    return { x, z, y: -foot, kind, size: tall / HIGH[kind], tint: [tone * (0.94 + 0.12 * h), tone, tone * (0.94 + 0.12 * hash(x + 9, z))], bark: [0, 0, 0, 1, 2, 3][kind] / 8 + 0.01 };
  });
  const lawn = (b, r, w, place, span, side) => {
    const t = tuft(b, r, w), shape = { buf: L.buffer(t.v), stride: 28, at: { position: [3, 0], aBlade: [4, 12] } }, cell = span / side, by = /* @__PURE__ */ new Map(), o = new Float32Array(place.length);
    for (let i = 0; i < place.length; i += 4) {
      const k = Math.min(side - 1, Math.floor(place[i] / cell)) + Math.min(side - 1, Math.floor(place[i + 1] / cell)) * side;
      by.has(k) ? by.get(k).push(i) : by.set(k, [i]);
    }
    let n = 0;
    const list2 = [];
    for (const [k, ids] of by) {
      list2.push({ x: k % side * cell, z: Math.floor(k / side) * cell, n: ids.length, from: n });
      for (const i of ids) o.set(place.subarray(i, i + 4), 4 * n++);
    }
    const buf = L.buffer(o);
    for (const g of list2) g.m = L.mesh([shape, { buf, stride: 16, div: 1, at: { aTuft: [4, g.from * 16] } }], t.i);
    return { span, w: cell, list: list2 };
  }, near = lawn(LITE ? 5 : 7, LITE ? 2 : 3, 0.17, patch(12e3, 28, rnd).subarray(0, (LITE ? 6500 : 12e3) * 4), 28, 6), far = lawn(6, 1, 0.42, patch(9e3, 72, rnd).subarray(0, (LITE ? 4e3 : 9e3) * 4), 72, 8);
  const { grows, turfAt } = await (async () => {
    const b = await pic(`${at("south.webp")}`), w = Math.ceil(size[0] / 4), h = Math.ceil(size[1] / 4), c = new OffscreenCanvas(b.width, b.height).getContext("2d");
    c.drawImage(b, 0, 0);
    let d = c.getImageData(0, 0, b.width, b.height).data, o = new Uint8Array(w * h), W2 = b.width, H2 = b.height, lush = new Uint8Array(W2 * H2);
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
      const i = (y * W2 + x) * 4;
      lush[y * W2 + x] = Math.min(d[i], d[i + 1]);
      if (d[i + 1] > 100) o[Math.floor(y / H2 * h) * w + Math.floor(x / W2 * w)] = 1;
    }
    d = null;
    const turfAt2 = (x, z) => {
      return lush[Math.min(H2 - 1, Math.max(0, Math.floor(z / size[1] * H2))) * W2 + Math.min(W2 - 1, Math.max(0, Math.floor(x / size[0] * W2)))] / 255;
    };
    return { turfAt: turfAt2, grows: (x0, z0, x1, z1) => {
      for (let z = Math.max(0, Math.floor(z0 / 4)); z <= Math.min(h - 1, Math.floor(z1 / 4)); z++) for (let x = Math.max(0, Math.floor(x0 / 4)); x <= Math.min(w - 1, Math.floor(x1 / 4)); x++) if (o[z * w + x]) return true;
      return false;
    } };
  })();
  const floorAt = (x, z) => high[Math.min(H - 1, Math.max(0, Math.floor(z))) * W + Math.min(W - 1, Math.max(0, Math.floor(x)))];
  const shrubs = [], shrub = (x, z, size1) => {
    const h = hash(x * 1.7, z), tone = 0.88 + 0.24 * hash(z, x);
    shrubs.push({ x, z, y: floorAt(x, z), kind: 12 + Math.floor(h * 3), size: size1, tint: [tone * (0.92 + 0.2 * hash(x, z + 3)), tone, tone], bark: h * 0.9 });
  };
  for (const [, x, z, , tall, wide] of bushes) for (let i = 0; i < 6; i++) {
    const a = i * 2.4 + hash(x, z) * 6, d = wide * (i ? 0.16 + 0.16 * hash(x + i, z) : 0);
    shrub(x + Math.cos(a) * d, z + Math.sin(a) * d, tall * (0.36 + 0.16 * hash(x, z + i)));
  }
  for (const t of stand) {
    if (hash(t.x + 5, t.z) > 0.42) continue;
    const a0 = hash(t.x, t.z + 8) * 6.28, n = 1 + Math.floor(hash(t.z, t.x + 2) * 2.6);
    for (let i = 0; i < n; i++) {
      const a = a0 + i * 0.75, d = 1.6 + 1 * hash(t.x + i, t.z), x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d;
      if (turfAt(x, z) > 0.6) shrub(x, z, 0.42 + 0.42 * hash(t.x, t.z + i));
    }
  }
  const all = [...stand, ...shrubs];
  const spot = (x, z) => Math.floor(x * 2) * 1e4 + Math.floor(z * 2), crowd = /* @__PURE__ */ new Set();
  for (const [t, r] of [...stand.map((t2) => [t2, 1.6]), ...shrubs.map((t2) => [t2, 0.4 + t2.size * 1.3])]) for (let a = -r; a <= r; a += 0.5) for (let b = -r; b <= r; b += 0.5) crowd.add(spot(t.x + a, t.z + b));
  const MIXES = [0, 0, 1, 2, 0, 3, 2, 0], SIZE = [0.054, 0.05, 0.046, 0.062], posies = [];
  {
    let q = 77;
    const roll = () => (q = q * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 5200; i++) {
      const cx = roll() * size[0], cz = roll() * size[1], kin = MIXES[Math.floor(roll() * 8)], n = 5 + Math.floor(roll() * 11), wide = 0.25 + 0.8 * roll();
      if (turfAt(cx, cz) < 0.72) continue;
      for (let k = 0; k < n; k++) {
        const a = roll() * 6.283, d = wide * Math.pow(roll(), 0.7), kind = roll() < 0.82 ? kin : Math.floor(roll() * 4);
        const fx = cx + Math.cos(a) * d, fz = cz + Math.sin(a) * d;
        const one = [fx, -fz, roll(), kind, 0.1 + 0.16 * roll(), SIZE[kind] * (1.05 + 0.55 * roll()), roll() * 6.283, roll()];
        if (!crowd.has(spot(fx, fz))) posies.push(one);
      }
    }
  }
  const bed = (close, most) => {
    const f = flowerShape(close), data = new Float32Array(most * 8), buf = L.buffer(data, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    return { data, buf, most, n: 0, m: L.mesh([{ buf: L.buffer(f.v), stride: 20, at: { position: [3, 0], aPart: [2, 12] } }, { buf, stride: 32, div: 1, at: { aRoot: [4, 0], aForm: [4, 16] } }], f.i) };
  }, petals = bed(true, 400), dots = bed(false, LITE ? 700 : 1600);
  let picked = [1e9, 0];
  function bouquet() {
    if (Math.hypot(eye[0] - picked[0], eye[2] - picked[1]) < 1.2) return;
    picked = [eye[0], eye[2]];
    petals.n = dots.n = 0;
    for (const f of posies) {
      const d = Math.hypot(f[0] - eye[0], f[1] - eye[2]);
      for (const [b, reach] of [[petals, 9.5], [dots, 46]]) if (d < reach && b.n < b.most) b.data.set(f, b.n++ * 8);
    }
    for (const b of [petals, dots]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, b.buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.data, 0, b.n * 8);
    }
  }
  function sow(P2, t) {
    L.use(P2);
    const m = U.viewMatrix, q = U.projectionMatrix, row = (i) => [m[i], m[4 + i], m[8 + i]], R = row(0), Up = row(1), F2 = row(2).map((v) => -v), kw = 1 / q[0], kh = 1 / q[5], seen2 = (x, y, z, r) => {
      const d = [x - eye[0], y - eye[1], z - eye[2]], on = (v) => d[0] * v[0] + d[1] * v[1] + d[2] * v[2], a = on(F2);
      return a > -r && Math.abs(on(R)) - Math.max(0, a) * kw <= r * Math.hypot(1, kw) && Math.abs(on(Up)) - Math.max(0, a) * kh <= r * Math.hypot(1, kh);
    }, ends = (v, c) => {
      const at2 = (k) => Math.floor((c - k) / t.span + 0.5) * t.span;
      return [.../* @__PURE__ */ new Set([at2(v), at2(v + t.w)])].map((k) => v + k);
    };
    for (const g of t.list) if (ends(g.x, U.uMid[0]).some((x) => ends(g.z, U.uMid[2]).some((z) => {
      const gx = Math.min(W - 1, Math.max(0, Math.floor(x + t.w / 2))), gz = Math.min(H - 1, Math.max(0, Math.floor(-z - t.w / 2)));
      return seen2(x + t.w / 2, high[gz * W + gx] + 0.3, z + t.w / 2, t.w * 0.72 + 2.5) && grows(x - 0.5, -z - t.w - 0.5, x + t.w + 0.5, -z + 0.5);
    }))) L.draw(P2, g.m, g.n);
  }
  const old = { ground: Ground.render, models: Models.render, people: EntityManager.render }, M = (mod) => {
    const o = new Float32Array(mod);
    for (let i = 4; i < 12; i++) o[i] = -mod[i];
    return o;
  }, list = new Float32Array(8 * 200), stats = {};
  const ground = globalThis.g8lMeadow.grounds, live = () => api.on && size[0] === Altitude.width && size[1] === Altitude.height;
  let info = null, seen = null, eye = [0, 0, 0];
  const NOON = [1.108, 1, 0.867], NOON_SKY = [0.441, 0.4155, 0.3905];
  function facts(mv) {
    const m = M(mv), e = [0, 1, 2].map((i) => -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]));
    U.viewMatrix = m;
    U.cameraPosition = eye = e;
    U.uTime = performance.now() / 1e3 % 3600;
  }
  const ratio = (a, b) => a.map((v, i) => Math.min(1.25, v / Math.max(b[i], 0.01))), slots = /* @__PURE__ */ new Map(), put = (p, n, f, ...v) => {
    let m = slots.get(p);
    if (!m) slots.set(p, m = /* @__PURE__ */ new Map());
    let l2 = m.get(n);
    if (l2 === void 0) m.set(n, l2 = gl.getUniformLocation(p, n));
    if (l2) gl[f](l2, ...v);
  };
  function light() {
    const n = gfx.sunlight(), sunK = ratio(n.sun, NOON), skyK = ratio(n.sky, NOON_SKY), D = n.dir;
    Object.assign(U, { uNearW: n.window ?? [0, 0, 0, 0], uWorld: D ? 1 : 0, uAir0: n.sky, uFlat: D ? Math.max(0.05, (D[3] - D[1]) / (1 + D[3])) : 1, uSunTint: SUN_TINT.map((v, i) => v * sunK[i]), uShade: SHADE.map((v, i) => v * skyK[i]), uHazeD: HAZE.map((v, i) => v * skyK[i]), uRect: n.rect, uBaked: n.has ? 1 : 0, uCloud: n.cloud, uTintD: n.tint, uGray: n.gray });
  }
  let fresh = null;
  Ground.render = function(g, mv, proj, nm, fog, li) {
    const on = live() && proj[15] < 0.5;
    if (on) {
      facts(mv);
      light();
      for (const [n, t] of MINE) {
        gl.activeTexture(gl.TEXTURE0 + UNIT[n]);
        gl.bindTexture(n === "uLand" ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, t);
      }
      gl.activeTexture(gl.TEXTURE0);
    }
    if (on || fresh !== false && proj[15] < 0.5) {
      const was = S.program;
      for (const p of ground) {
        gl.useProgram(p);
        put(p, "uSouth", "uniform1f", on ? 1 : 0);
        if (!on) continue;
        put(p, "uSun", "uniform3fv", SUN);
        put(p, "uSunTint", "uniform3fv", U.uSunTint);
        put(p, "uShade", "uniform3fv", U.uShade);
        put(p, "uHazeD", "uniform3fv", U.uHazeD);
        put(p, "uFlat", "uniform1f", U.uFlat);
        put(p, "uEye3", "uniform3fv", [eye[0], -eye[1], -eye[2]]);
        put(p, "uWide", "uniform2fv", size);
        put(p, "uTintD", "uniform3fv", U.uTintD);
        put(p, "uGray", "uniform1f", U.uGray);
      }
      gl.useProgram(was);
      fresh = on;
    }
    return old.ground.call(this, g, mv, proj, nm, fog, li);
  };
  function borrow(fn) {
    const { program, vao, buffer, depthMask } = S, C = [gl.DEPTH_TEST, gl.BLEND, gl.CULL_FACE], was = C.map((c) => S.on[c]), want = [true, false, false];
    C.forEach((c, i) => {
      if (was[i] !== want[i]) gl[want[i] ? "enable" : "disable"](c);
    });
    gl.depthMask(true);
    fn();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.useProgram(program);
    C.forEach((c, i) => {
      if (was[i] !== want[i]) gl[was[i] ? "enable" : "disable"](c);
    });
    gl.depthMask(depthMask);
  }
  const fresh1 = (key) => {
    const was = seen;
    if (was && key.every((v, i) => Math.abs(v - was[i]) < (i < 3 ? 0.5 : 0.015))) return false;
    seen = key;
    return true;
  };
  function plant(pick, near1, again = true) {
    const fill = again ? mats.map(() => []) : null;
    if (fill) for (const t of all) {
      const d = pick(t);
      if (d === null) continue;
      t.d = d;
      fill[t.kind > 11 ? t.kind : t.kind + (d < near1 ? 0 : 6)].push(t);
    }
    fill?.forEach((ts, k) => {
      ts.sort((a, b) => a.d - b.d);
      mats[k].n = Math.min(200, ts.length);
      mats[k].d = ts[0]?.d ?? 1e9;
      for (let i = 0; i < mats[k].n; i++) {
        const t = ts[i];
        list.set([t.x, t.y, -t.z, t.size, ...t.tint, t.bark], i * 8);
      }
      if (ts.length) {
        gl.bindBuffer(gl.ARRAY_BUFFER, mats[k].inst.buf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, list, 0, mats[k].n * 8);
      }
    });
    const cast = near1 < 0, V = U.viewMatrix, v = [V[2], V[6], V[10]], off = (m) => m.from ? m.from[0] * v[0] + m.from[1] * v[1] + m.from[2] * v[2] : -1, stale = cast ? [] : mats.filter((m) => m.n && off(m) < 0.94).sort((a, b) => off(a) - off(b));
    for (const m of stale) if (!m.from || m === stale[0]) m.face(v);
    if (!cast) stats.behind = Math.max(0, stale.length - 1);
    L.use(P.leaf);
    for (const m of cast ? mats : mats.toSorted((a, b) => a.d - b.d)) cast ? L.draw(P.leaf, m.cast, m.n) : L.draw(P.leaf, m.leaves, m.n, 0, off(m) > 0.8 ? Math.floor(m.leaves.n * api.front / 18) * 18 : m.leaves.n);
    L.use(P.wood);
    for (const m of mats) if (m.wood) L.draw(P.wood, m.wood, m.n);
    return fill;
  }
  Models.render = function(g, mv, proj, nm, fog, li) {
    const r = old.models.call(this, g, mv, proj, nm, fog, li);
    if (!live()) return r;
    if (proj[15] > 0.5) {
      const was = [U.viewMatrix, U.cameraPosition, eye, U.projectionMatrix, U.uHole, U.uFogOn];
      borrow(() => {
        facts(mv);
        U.projectionMatrix = proj;
        U.uHole = [0, 0, 1, 0];
        U.uFogOn = 0;
        const V = U.viewMatrix;
        plant((t) => {
          const x = V[0] * t.x + V[4] * (t.y + 4) - V[8] * t.z + V[12], y = V[1] * t.x + V[5] * (t.y + 4) - V[9] * t.z + V[13];
          return Math.abs(x * proj[0] + proj[12]) < 1 + 8 * Math.abs(proj[0]) && Math.abs(y * proj[5] + proj[13]) < 1 + 8 * Math.abs(proj[5]) ? 0 : null;
        }, -1);
        seen = null;
        stats.cast = (stats.cast ?? 0) + 1;
      });
      [U.viewMatrix, U.cameraPosition, eye, U.projectionMatrix, U.uHole, U.uFogOn] = was;
      return r;
    }
    borrow(() => {
      facts(mv);
      U.projectionMatrix = proj;
      const me = Session.Entity, at2 = me ? [me.position[0] + 0.5, me.position[2], -me.position[1] - 0.5] : [200, 0, -200];
      U.uWalker = [at2[0], 0, at2[2]];
      const f = [-U.viewMatrix[2], -U.viewMatrix[6], -U.viewMatrix[10]], fl = Math.hypot(f[0], f[2]) || 1;
      U.uMid = [(eye[0] + at2[0]) / 2 + f[0] / fl * 4, 0, (eye[2] + at2[2]) / 2 + f[2] / fl * 4];
      Object.assign(U, { uFogOn: fog.use && fog.exist ? 1 : 0, uFogAt: [fog.near, fog.far], uFogC: [...fog.color] });
      {
        const V = U.viewMatrix, q = [at2[0], at2[1] + 1.2, at2[2], 1], v = [0, 1, 2, 3].map((i) => V[i] * q[0] + V[4 + i] * q[1] + V[8 + i] * q[2] + V[12 + i]), c = [0, 1, 2, 3].map((i) => proj[i] * v[0] + proj[4 + i] * v[1] + proj[8 + i] * v[2] + proj[12 + i] * v[3]), vp = S.viewport;
        U.uHole = [(c[0] / c[3] * 0.5 + 0.5) * vp[2] + vp[0], (c[1] / c[3] * 0.5 + 0.5) * vp[3] + vp[1], vp[3] * 0.13, c[2] / c[3] * 0.5 + 0.5 - 2e-4];
      }
      L.stats.draws = L.stats.tris = 0;
      const cone = Math.hypot(1 / proj[0], 1 / proj[5]), fill = plant((t) => {
        const dx = t.x - eye[0], dz = -t.z - eye[2], dy = t.y + 5 - eye[1], d = Math.hypot(dx, dz, dy), z = dx * f[0] + dy * f[1] + dz * f[2], small = t.kind > 11;
        return z < -7 || d > (LITE ? 90 : 150) * (small ? 0.6 : 1) || Math.sqrt(Math.max(0, d * d - z * z)) > Math.max(0, z) * cone + 9 * Math.hypot(1, cone) ? null : d;
      }, LITE ? 18 : 46, fresh1([...eye, ...f]));
      stats.trees = (stats.trees ?? 0) + 1;
      if (fill) stats.shown = fill.map((t) => t.length);
    });
    return r;
  };
  EntityManager.render = function(g, mv, proj, fog, after) {
    if (live() && api.grass && !after) borrow(() => {
      facts(mv);
      U.projectionMatrix = proj;
      U.uMaskAt = gfx.actorShadow?.rect() ?? [0, 0, 0];
      bouquet();
      sow(P.near, near);
      L.use(P.petals);
      L.draw(P.petals, petals.m, petals.n);
      L.use(P.dots);
      L.draw(P.dots, dots.m, dots.n);
      sow(P.far, far);
      Object.assign(stats, L.stats, { flowers: [petals.n, dots.n] });
    });
    return old.people.call(this, g, mv, proj, fog, after);
  };
  const MINE = [["uPlace", U.uPlace], ["uLand", tiles], ["uHigh", U.uHigh], ["uLeaves", U.uLeaves], ["uCards", U.uCards]];
  const api = { gl, on: true, grass: true, front: 1, stats, L, U, set: (o) => {
    if (o.on !== void 0 && o.on !== api.on) {
      globalThis.g8lMeadow.trees?.(o.on);
      seen = null;
    }
    return Object.assign(api, o);
  }, dispose() {
    Ground.render = old.ground;
    Models.render = old.models;
    EntityManager.render = old.people;
  } };
  return api;
}
export {
  FILES,
  GROUND,
  UNIT,
  convert,
  installMeadow
};
