// G8L-211 颱風眼的雲牆：頭頂藍天（夜裡星星），四周一圈往外斜的弧形雲牆慢慢轉（依據 g211-weather-evidence/tables/大浪.md 第 7 項）。只有畫面、不下載；眼外一個指令都不送。
import { HEAD, VS_COMMON, kit, noiseTexture, turns } from './odin-gfx-funnel.mjs';
const NL = String.fromCharCode(10), mix = (a, b, t) => a + (b - a) * t;
export const EYEWALL = Object.freeze({ radius: 150, lean: 70, height: 118, cols: 40, rows: 5, turn: 1 / 420 }); // 腳底半徑、頂端再往外幾格、多高（格）；轉一圈 7 分鐘
export const EYEWALL_VS = [
  HEAD, VS_COMMON, 'uniform vec4 uO; out vec2 vU; out vec3 vD; // uO＝(主角 x, z, 地面, 轉到哪)',
  'void main() {',
  `  int q = gl_VertexID / 6, c = q % ${EYEWALL.cols}, r = q / ${EYEWALL.cols}; vec2 o = corner(gl_VertexID % 6) * 0.5 + 0.5; float a = (float(c) + o.x) / ${EYEWALL.cols}.0, h = (float(r) + o.y) / ${EYEWALL.rows}.0;`,
  `  float R = ${EYEWALL.radius.toFixed(1)} + ${EYEWALL.lean.toFixed(1)} * h * h; vec3 d = vec3(sin(a * 6.2831853), 0.0, cos(a * 6.2831853)); vU = vec2(a, h); vD = d; gl_Position = uP * eyeSpace(vec3(uO.x, uO.z - 12.0, uO.y) + d * R + vec3(0.0, h * ${EYEWALL.height.toFixed(1)}, 0.0));`,
  '}',
].join(NL);
export const EYEWALL_FS = [
  HEAD, 'in vec2 vU; in vec3 vD; out vec4 o; uniform sampler2D uN; uniform vec4 uO; uniform vec4 uS; // 太陽（高度往上為正）、整體',
  'void main() {',
  '  vec2 a = texture(uN, vec2(vU.x * 5.0 + uO.w * 5.0, vU.y * 0.55 + vU.x * 2.0)).rg; float b = texture(uN, vec2(vU.x * 17.0 + uO.w * 17.0, vU.y * 1.9)).r, n = a.r * 0.68 + b * 0.32;',
  '  float w = smoothstep(0.0, 0.07, vU.y) * (1.0 - smoothstep(0.62, 0.98, vU.y - (n - 0.5) * 0.9)), k = w * uS.w; if (k < 0.004) discard;',
  '  float sun = 0.5 - 0.5 * dot(vD, normalize(vec3(uS.x, 0.0, uS.z) + vec3(1e-4, 0.0, 0.0)));',
  '  vec3 c = mix(vec3(0.47, 0.52, 0.6), vec3(0.95, 0.955, 0.965), smoothstep(0.1, 0.85, vU.y * 0.75 + (n - 0.45) * 1.1)) * (0.8 + 0.28 * sun) * uS.y; // 向陽那一面亮、底部灰',
  '  o = vec4(c * k, k);',
  '}',
].join(NL);
// 眼裡的環境：雲散、太陽出來，頭頂是藍天或星空。eye 0～1（odin-sea-event.mjs eyeAt）
export const clearing = (weather, eye) => ({ ...weather, cloud: mix(weather.cloud, 0.1, eye), sunDim: mix(weather.sunDim, 1, eye) });
export function installEyewall({ gl, glState = null, WebGL = null }) {
  const K = kit(gl, glState, WebGL); let made = null, broken = null, draws = 0;
  const prepare = () => { if (made || broken) return Boolean(made); const s = K.save(); try { made = { p: K.build(EYEWALL_VS, EYEWALL_FS), noise: noiseTexture(gl), vao: gl.createVertexArray() }; } catch (e) { broken = String(e?.message ?? e); } K.restore(s); return Boolean(made); };
  return {
    prepare, lost() { made = null; broken = null; }, dispose() { if (made) { gl.deleteProgram(made.p); gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); } made = null; },
    diagnostics: () => ({ draws, ready: Boolean(made), error: broken }),
    frame({ eye, now, view, proj, center, ground, sun, night }) {
      draws = 0; if (!(eye > 0.01) || !center || !prepare()) return 0; const s = K.save(), p = made.p, U = n => K.at(p, n);
      K.begin(made.vao, made.noise, null); gl.useProgram(p); gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj); gl.uniform1i(U('uN'), 12);
      gl.uniform4f(U('uO'), center[0], center[1], ground, turns(now, EYEWALL.turn)); gl.uniform4f(U('uS'), sun[0], mix(1, 0.16, night), sun[2], eye); gl.drawArrays(gl.TRIANGLES, 0, EYEWALL.cols * EYEWALL.rows * 6);
      K.restore(s); return draws = 1;
    },
  };
}
