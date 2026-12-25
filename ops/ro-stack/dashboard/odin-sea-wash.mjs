// G8L-211 海面第二批：大浪打上擋風玻璃。掛在擋風玻璃「黏在外面的那一層」（odin-glass.mjs over）：玻璃合成完接著畫一次全畫面，2.4 秒後自己消失；留下的水珠、水痕交給原本的水滴系統（glass.soak），手指照樣擦得掉。
// 只動畫面：不影響角色位置和數值。要不要打由海那邊決定（odin-sea-crash.mjs mayHit：離水近、海況大、沒在打、沒在過場、沒開大視窗、沒開「減少動態」、隔夠久）；玻璃關著＝只看得到浪。
// 原廠對照：roBrowserLegacy 沒有。和怪物噴到玻璃（odin-glass-splat-stage.mjs）共用同一個掛點：wearWash 把兩層疊在一起，那邊不用改。
// 時間軸（秒，0＝水碰到玻璃）：掃滿 0.12 → 帶白沫的一整片水、看不清 → 0.30 起從上往下變薄 → 0.95 中間已經看得清楚 → 之後只剩一層往下流的薄水膜 → 2.4 沒了
import { smooth } from './odin-sea-swell.mjs';
export const WASH = Object.freeze({ sweep: 0.12, hold: 0.30, clear: 0.95, end: 2.4, white: 0.70, bend: 0.024 }); // white：最多幾成白沫（其餘是透過水看到的糊掉的景）；bend：景最多歪多少（畫面高的幾成；再大影像會自己摺疊，變成一圈圈瑪瑙紋）
const NL = JSON.parse('"\\n"'), clamp01 = x => Math.min(1, Math.max(0, x));
// 這一刻：cover 掃到畫面幾成、drain 上緣退到離頂端幾成、thick 厚水剩幾成（看不清）、film 薄水膜剩幾成（看得清、微微晃）
export const washAt = (t, W = WASH) => ({ cover: t < 0 ? 0 : clamp01(t / W.sweep) * 1.45, drain: 1.30 * smooth(W.hold - 0.05, W.clear + 0.30, t), thick: smooth(0, 0.08, t) * (1 - smooth(W.hold, W.clear + 0.10, t)), film: smooth(0, 0.1, t) * (1 - smooth(W.clear + 0.15, W.end, t)) });
export const clearAt = (t, v, W = WASH) => { const s = washAt(t, W); return t < 0 || t >= W.end || s.thick < 0.3 || 1 - v < s.drain - 0.30; }; // 給測試：那個高度（0 底～1 頂）這一刻看不看得清楚（厚水不到三成，或水已經退下去）
// 水退掉後留在玻璃上的水滴：上面多、大小不一，大的會自己往下滑；四周多、中間少而且小（中間要看得到遊戲）。[u, v, 半徑（長邊＝1）, 停幾秒]
export function beadsOf(rand, n = 84) { const out = []; for (let i = 0; i < n; i++) { const u = rand(), v = 0.06 + 0.92 * rand() ** 0.8, mid = Math.hypot((u - 0.5) / 0.36, (v - 0.5) / 0.30) < 1; if (mid && rand() < 0.5) continue; out.push([u, v, (mid ? 0.0035 : 0.005) + (mid ? 0.006 : 0.012) * rand() ** 2.4, rand() ** 2 * 2.5]); } return out; }
// uW：(cover, drain, thick, film)、uD：(從哪邊打過來 x, y, 亂數, 最多幾成白)、uA：(寬高比, 強度, 過了幾秒, 0)。水往下流：剛打上來很快，之後慢；從浪那一側掃過來，前緣是碎的；從上往下變薄，每一直條快慢不同；水面的斜度把景往那邊歪
// 白沫的亮度跟著整個畫面走：夜裡不會突然一片白（光敏）
const VS = ['#version 300 es', 'out vec2 vUv; flat out vec3 vMean; uniform sampler2D uSmall; void main() { vMean = textureLod(uSmall, vec2(0.5), 9.0).rgb; vUv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0); }'].join(NL);
const FS = ['#version 300 es', `#define BEND ${WASH.bend.toFixed(3)}`,
  'precision highp float; in vec2 vUv; flat in vec3 vMean; out vec4 o; uniform sampler2D uScene, uSmall, uSpray; uniform vec4 uW, uD, uA;',
  'vec2 sm(vec2 u) { vec2 p = u * 32.0 - 0.5, f = fract(p); return (floor(p) + f * f * (3.0 - 2.0 * f) + 0.5) / 32.0; }',
  'void main() {',
  '  vec2 q = vec2(vUv.x * uA.x, vUv.y); float t = uA.z, fall = 1.5 * (1.0 - exp(-1.5 * t)) + 0.22 * t, sway = 0.012 * sin(q.y * 7.0 + uD.z * 6.0) + 0.006 * sin(q.y * 17.0);',
  '  vec2 u = vec2((q.x + sway) * 1.0 + uD.z, q.y * 0.62 + fall * 0.62); float e = 0.020, a = textureLod(uSpray, sm(u), 3.0).r, ax = textureLod(uSpray, sm(u + vec2(e, 0.0)), 3.0).r, ay = textureLod(uSpray, sm(u + vec2(0.0, e)), 3.0).r, col = textureLod(uSpray, vec2((q.x + sway) * 0.72 + uD.z * 2.0, 0.31), 1.5).r;',
  '  float front = uW.x - (dot(vUv - 0.5, uD.xy) + 0.5), splat = t < 0.4 ? textureLod(uSpray, q * vec2(1.7, 1.3) + uD.z, 0.0).r : 0.5, in1 = smoothstep(0.0, 0.16, front + (splat - 0.5) * 0.45);',
  '  float top = 1.12 - uW.y * (1.02 + 0.30 * (col - 0.5)), left = smoothstep(-0.02, 0.34, top - vUv.y);',
  '  float trail = smoothstep(0.50, 0.95, col) * smoothstep(0.30, 0.62, a), film = uW.w * mix(0.16, 1.0, trail) * smoothstep(-0.25, 0.55, top + 0.55 - vUv.y), deep = uW.z * left, wet = in1 * clamp(max(deep, film * 0.75) + deep * 0.3, 0.0, 1.0); if (wet < 0.004) discard;',
  '  vec2 bend = clamp(vec2(ax - a, ay - a) / e * 0.13, -1.0, 1.0) * vec2(1.0, 0.75); float k = max(deep, film * 0.30); vec2 uv = clamp(vUv + bend * BEND * k * vec2(1.0 / uA.x, 1.0), 0.002, 0.998);',
  '  vec3 back = deep < 0.5 ? textureLod(uScene, uv, 0.0).rgb : vec3(0.0), mean = vMean; if (deep > 0.1) back = mix(back, textureLod(uSmall, uv, 0.7 + 3.3 * deep).rgb, smoothstep(0.10, 0.50, deep)); float Y = dot(mean, vec3(0.33)); vec3 foam = mix(mean, vec3(Y), 0.5) * (1.36 - 0.52 * Y) + 0.08;',
  '  vec2 f = vec2((q.x + sway) * 1.25 - uD.z, q.y * 0.90 + fall * 0.90) + bend * 0.010; float n = deep > 0.03 || t < 0.4 ? textureLod(uSpray, f, 0.0).r * 0.62 + textureLod(uSpray, f * vec2(2.6, 2.3) + 0.4, 0.0).r * 0.38 : 0.0, w = uD.w * deep * sqrt(deep) * smoothstep(0.18, 0.72, n + 0.35 * deep - 0.15) + 0.30 * in1 * uW.z * (1.0 - smoothstep(0.0, 0.22, front));',
  '  float shine = clamp((ay - a) / e * 0.10, -0.16, 0.8) * k; vec3 c = mix(back + mean * 0.34 * deep * max(0.95 - Y, 0.0), foam * (0.74 + 0.48 * n), clamp(w, 0.0, 0.9)) + mean * shine * 0.45; vec3 hot = max(c - 0.62, 0.0); c = min(c, 0.62) + 0.28 * (1.0 - exp(-hot / 0.28)); float al = wet * uA.y; o = vec4(max(c, 0.0) * al, al);',
  '}'].join(NL);
export function createWash({ gl, soak = () => {}, now = () => performance.now() }) {
  const p = gl.createProgram(), dir = [0.4, 0.9]; for (const [type, text] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`打上玻璃的著色器編不過：${gl.getProgramInfoLog(p)}`);
  const u = Object.fromEntries(['uScene', 'uSmall', 'uSpray', 'uW', 'uD', 'uA'].map(n => [n, gl.getUniformLocation(p, n)])); let at = null, spray = null, step = 0, seed = 0;
  return {
    hit(from, texture) { at = now(); spray = texture; const l = Math.hypot(...from) || 1; dir[0] = from[0] / l; dir[1] = from[1] / l; seed = Math.random(); step = 0; },
    live: () => at !== null && now() - at < WASH.end * 1000,
    step() { // 掃滿那一刻把原本的水滴沖掉；看得清楚之前放上新的
      if (at === null) return; const t = (now() - at) / 1000; if (step === 0 && t > WASH.sweep) { step = 1; soak({ clear: true, wet: 1 }); } if (step === 1 && t > WASH.hold + 0.25) { step = 2; soak({ drops: beadsOf(Math.random), wet: 1 }); } if (t > WASH.end) at = spray = null;
    },
    draw(g, { input, small, w, h, k = 1 }) {
      if (at === null || !input || !small || !spray) return; const t = (now() - at) / 1000, s = washAt(t); g.useProgram(p);
      g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(u.uScene, 0); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, small); g.uniform1i(u.uSmall, 1); g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, spray); g.uniform1i(u.uSpray, 2);
      g.uniform4f(u.uW, s.cover, s.drain, s.thick, s.film); g.uniform4f(u.uD, dir[0], dir[1], seed, WASH.white); g.uniform4f(u.uA, w / h, Math.min(1, k * 1.2), t, 0); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.drawArrays(g.TRIANGLES, 0, 3); g.disable(g.BLEND); g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);
    },
    warm() { const was = gl.getParameter(gl.VIEWPORT); gl.viewport(-2, -2, 1, 1); gl.useProgram(p); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.useProgram(null); gl.viewport(...was); }, // 開舞台時先畫一次（畫面外）：第一次打上來才不會頓
    clear() { at = spray = null; }, // 換圖、關玻璃、換環境：不演了（程式由 odin-rbl-context.mjs 重放）
  };
}
// 海 → 玻璃：海面不認得玻璃，玻璃裝好了才接上；沒接上（玻璃沒裝）＝一律當成蓋著，海就不會起打玩家的浪
let worn = null;
// 海要問舞台的三件事（odin-sea-crash.mjs createFury）：主角站哪一格、現在能不能打、水碰到玻璃了
export function seaManners({ Session, Camera, Renderer, balance, still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') }) {
  const spot = [0, 0];
  return {
    me() { const p = Session.Entity?.position; if (!p) return null; spot[0] = p[0] + 0.5; spot[1] = p[1] + 0.5; return spot; },
    // fight：不是站著、走路、坐著就算在打；cut：平衡器知道的重頭戲（怪群、斷界、進場、載入），暴雨本身不算；calm：系統開了「減少動態」＝永遠不打
    quiet() { const e = Session.Entity, a = e?.ACTION; return { fight: Boolean(a) && e.action !== a.IDLE && e.action !== a.WALK && e.action !== a.SIT, cut: (balance?.shows ?? []).some(kind => kind !== 'storm'), covered: worn?.covered() ?? true, calm: still?.matches === true }; },
    splash({ from, spray }) { worn?.wash.hit(from, spray); Camera.setQuake(Renderer.tick, 320, 0.10, 0.10, 0.16); }, // 震動給到原廠預設的一到六成（Renderer/Camera.js setQuake：1、0.2、0.24）
  };
}
export function wearWash({ gl, glass, covered = () => false, now }) {
  const wash = createWash({ gl, soak: o => glass.soak(o), now }), { over } = glass; let other = null; wash.warm(); worn = { wash, covered };
  glass.over = layer => { other = layer; }; // 怪物噴到玻璃那一層照舊叫 glass.over(…)
  over({ live: () => wash.live() || Boolean(other?.live()), plain: () => !other?.live(), step(t, env) { other?.step(t, env); wash.step(); }, draw(g, o) { other?.draw(g, o); wash.draw(g, o); }, rub: (...a) => other?.rub(...a), at: (...a) => Boolean(other?.at(...a)), clear(moved) { other?.clear(moved); wash.clear(); }, lost() { other?.lost(); wash.clear(); } });
  return glass;
}
