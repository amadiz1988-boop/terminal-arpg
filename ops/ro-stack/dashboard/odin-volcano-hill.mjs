// G8L-211 朱諾山區（yuno_fild03）那座火山的形狀、光影、顏色：平時（odin-view-volcano.mjs）和爆發期（odin-gfx-volcano-near.mjs）共用，兩邊交接才看不出換了一支。純資料與算式，不碰畫面。
const NL = JSON.parse('"\\n"'); // 折行見 odin-sky.mjs
export const VOLCANO = Object.freeze({ map: 'yuno_fild03', crater: Object.freeze([42.5, 369.5]), stand: Object.freeze([77.5, 245.5]), unit: 25, base: 55, mm: 1.45, rings: 44, segs: 112, r0: 0.02, r1: 5.2, power: 1.6, turn: 100 / 0.13, retry: 60000 }); // mm：山高幾單位；turn：煙幾秒一輪（接得起來）；retry：抓不到多久後再試（毫秒）
export const VOLCANO_FILES = Object.freeze(['/ro/client/gfx-bake/volcano/hill.bin?v=b7c071619a62', '/ro/client/gfx-bake/volcano/shade.webp?v=6b05539e1ded']); // 不進 Git，照 gfx-bake 放部署機；v＝sha256 前 12 碼
const V = VOLCANO, clamp = x => Math.min(1, Math.max(0, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export function hillMesh(buffer) { // 高度（極座標）→ 頂點與三角形
  const { rings, segs, r0, r1, power } = V, h = new Int16Array(buffer, 0, rings * segs), xyz = new Float32Array(rings * segs * 3), tri = new Uint16Array((rings - 1) * segs * 6); let k = 0;
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
    const r = r0 + (r1 - r0) * (i / (rings - 1)) ** power, a = j / segs * 2 * Math.PI, v = i * segs + j; xyz.set([r * Math.cos(a), h[v] / 8192, r * Math.sin(a)], v * 3);
    if (i < rings - 1) { const w = i * segs + (j + 1) % segs; tri.set([v, w, v + segs, w, w + segs, v + segs], k); k += 6; }
  }
  return { xyz, tri };
}
// 這一刻的光：地面亮幾成、煙的顏色。白天、黃昏、夜裡三組混（黃昏看太陽多低）
const GROUND = [[1, 1, 1], [0.62, 0.42, 0.33], [0.22, 0.27, 0.40]], STEAM = [[1, 1, 1], [0.92, 0.70, 0.60], [0.10, 0.12, 0.18]];
export function lightNow(env) { const n = clamp(env?.tod?.night ?? 0), low = env && !env.indoor ? (1 - smooth(4, 22, env.sun?.elev ?? 60)) * (1 - n) : 0, w = [1 - n - low, low, n], by = c => [0, 1, 2].map(i => w[0] * c[0][i] + w[1] * c[1][i] + w[2] * c[2][i]); return { ground: by(GROUND), steam: by(STEAM), hot: 0.3 * w[0] + 0.8 * w[1] + w[2] }; } // hot：岩漿的紅看得多清楚（白天淡、夜裡最亮）
// 光影（受光、溝、火口缺口）離線烘成一張從正上方看的灰階圖（shade.webp，±3.2 單位）。霧和顏色跟著高低、遠近慢慢變，在頂點算就好：hillFade＝(多像火山渣, 多紅, 淡進天邊幾成)
export const HILL_GLSL = Object.freeze({
  vertex: ['vec2 hillUv(vec3 p) { return p.xz / 6.4 + 0.5; }', 'vec3 hillFade(vec3 p, vec3 eye) { return vec3(smoothstep(0.35, 1.3, p.y), smoothstep(1.05, 1.4, p.y), clamp(0.06 + 0.05 * length(p - eye) + 0.36 * (1.0 - smoothstep(-0.1, 0.95, p.y)), 0.0, 0.9)); }'].join(NL),
  fragment: ['vec3 hillRock(vec3 k) { return mix(mix(vec3(0.21, 0.15, 0.10), vec3(0.17, 0.125, 0.11), k.x), vec3(0.19, 0.095, 0.07), 0.7 * k.y); } // 越靠火口越是深灰帶紅的火山渣', 'vec3 hillSun(float s) { return vec3(0.13, 0.16, 0.21) + vec3(1.35, 1.16, 0.94) * s * s; } // s：灰階圖那一點'].join(NL),
});
