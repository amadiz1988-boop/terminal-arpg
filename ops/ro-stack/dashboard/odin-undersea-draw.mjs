// G8L-211 海底洞窟畫圖的那一半：素材包、自己的著色器、每一種東西怎麼送給顯示卡。要畫什麼、多濃由 odin-undersea.mjs 決定。
// 每格都不問顯示卡現在綁著什麼（iPhone 問一次要停下來等）：畫之前的狀態讀 odin-gfx.mjs trackGlState 的記錄，畫完還回去。
import { BASE, BUB, BUBF, COPY, DOME, DOT, FULL, GBUB, GBUBF, GLOWS, HALO, HALOF, LIFE, LIFEF, LITE, MOTE, PANE, RIM, SEE, SILT, SILTF, SKYV } from './odin-undersea-glsl.mjs';
import { CAUSTIC, putWater } from './odin-water-pack.mjs';
export const UNIT = Object.freeze({ caustic: CAUSTIC.unit, see: 13, soft: 20 }); // soft（柔過的影子）：20 是海面、河湖的格子，一張圖最多一種水，不會撞，綁一次就好； 光紋（疊圖）和海面同一格；水色小圖用 13：地面、房子、人物的著色器都沒有用到（只有下雪用，洞裡不下雪），每格重綁
export const SEE_SIZE = Object.freeze([180, 132]), SKY_PART = Object.freeze([48, 96]); // 小圖左上 48×96＝水色，x＝52 起 128×128＝剪影；最下面 4 行＝隔著幾格水剩幾成的表
const SOURCES = { base: [SKYV, BASE], dome: [FULL, DOME], mote: [MOTE, DOT], bub: [BUB, BUBF], halo: [HALO, HALOF], silt: [SILT, SILTF], life: [LIFE, LIFEF], see: [FULL, SEE], pane: [RIM, PANE], gbub: [GBUB, GBUBF] };

export function createDrawer({ gl, glState, WebGL, bind, glass, edge }) { // glass、edge：玻璃的樣子（odin-undersea.mjs LOOK）
  const made = {}, tex = {}, none = gl.createVertexArray(), haloVao = gl.createVertexArray(), haloBuf = gl.createBuffer(), HALOS = 40, halos = new Float32Array(HALOS * 8), P = { fb: gl.createFramebuffer(), skyFb: gl.createFramebuffer(), see: null, sky: null }, PANE_SIZE = [160, 320], ROOM = 1.25;
  const u = (p, k) => p.uniform[k] ?? p.uniform[`${k}[0]`] ?? null, pickProg = k => { const p = made[k]; gl.useProgram(p); return p; };
  const texture = (T, unit) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(T, t); return t; };
  const quad = (n = 3) => { gl.bindVertexArray(none); gl.drawArrays(gl.TRIANGLES, 0, n); };
  const small = (unit, w, h, one = null) => { const t = texture(gl.TEXTURE_2D, unit); if (one) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, one ? gl.R8 : gl.RGBA8, w, h, 0, one ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, one); if (one) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
  const attach = (to, t) => { const { fb } = glState; gl.activeTexture(gl.TEXTURE0); gl.bindFramebuffer(gl.FRAMEBUFFER, to); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); };
  // 畫進小圖：借一下 framebuffer 與畫面大小，畫完還回去
  function into(to, x, y, w, h, draw) {
    const { fb, on } = glState, vp = [...glState.viewport], blend = on[gl.BLEND], depth = on[gl.DEPTH_TEST]; gl.bindFramebuffer(gl.FRAMEBUFFER, to); gl.viewport(x, y, w, h); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    draw(); quad(); gl.bindVertexArray(null); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(...vp); if (blend) gl.enable(gl.BLEND); if (depth) gl.enable(gl.DEPTH_TEST);
  }
  // 進圖（黑畫面後面）做一次：貼圖一張一段、著色器一支一段，中間讓主執行緒喘口氣。gone()＝已經離開
  async function make([own, caustic], gone, soft) {
    const rest = () => new Promise(ok => setTimeout(ok, 0));
    for (const [pack, k, unit] of [[own, 'slope', 0], [own, 'life', 0], [caustic, 'caustic', UNIT.caustic]]) { if (gone()) return false; tex[k] = putWater(gl, pack, k, unit); await rest(); } gl.bindTexture(gl.TEXTURE_2D, null);
    for (const [k, [v, f]] of Object.entries(SOURCES)) { if (gone()) return false; made[k] = WebGL.createShaderProgram(gl, v, f); bind(made[k]); await rest(); }
    if (gone()) return false; const was = glState.program;
    tex.soft = small(UNIT.soft, soft.w, soft.h, soft.data); P.see = small(UNIT.see, ...SEE_SIZE); attach(P.fb, P.see);
    const once = (f, fb, box, set) => { const p = WebGL.createShaderProgram(gl, FULL, f); into(fb, ...box, () => { gl.useProgram(p); set(p); }); gl.bindTexture(gl.TEXTURE_2D, null); gl.useProgram(was); gl.deleteProgram(p); }; // 只畫一次的小圖：剪影縮一份、光暈的形狀、玻璃
    once(COPY, P.fb, [52, 0, 128, 128], p => { gl.bindTexture(gl.TEXTURE_2D, tex.life); gl.uniform1i(u(p, 'uT'), 0); });
    const still = (k, w, h, f, set) => { tex[k] = small(0, w, h); attach(P.skyFb, tex[k]); gl.bindTexture(gl.TEXTURE_2D, null); once(f, P.skyFb, [0, 0, w, h], set); };
    still('glow', 128, 128, GLOWS, () => {}); still('pane', ...PANE_SIZE, LITE, p => { gl.uniform1i(u(p, 'uwCau'), UNIT.caustic); gl.uniform2f(u(p, 'uL'), glass[1], edge[2]); });
    gl.bindVertexArray(haloVao); gl.bindBuffer(gl.ARRAY_BUFFER, haloBuf); gl.bufferData(gl.ARRAY_BUFFER, halos.byteLength, gl.DYNAMIC_DRAW); for (const [i, o] of [[0, 0], [1, 16]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, o); gl.vertexAttribDivisor(i, 1); } gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return true;
  }
  // 每格地面之前：兩張共用的圖綁好。別人（下雪、打雷）也用這兩格，所以每格重綁
  const textures = () => { gl.activeTexture(gl.TEXTURE0 + UNIT.caustic); gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex.caustic); gl.activeTexture(gl.TEXTURE0 + UNIT.see); gl.bindTexture(gl.TEXTURE_2D, P.see); gl.activeTexture(gl.TEXTURE0); };
  const see = glow => { gl.activeTexture(gl.TEXTURE0 + UNIT.see); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); into(P.fb, 0, 0, ...SKY_PART, () => { const p = pickProg('see'); for (const k of ['uSun', 'uGa', 'uGs', 'uGp', 'uB', 'uBa']) gl.uniform4fv(u(p, k), glow[k]); }); if (!P.table) { P.table = true; into(P.fb, 0, 128, SEE_SIZE[0], 4, () => {}); } }; // 正在畫的那張不能同時綁著給人讀
  // 天空：先畫進縮小的圖（地面之前，和水色小圖同一個時機，手機不用在畫到一半時換畫面），貼上去時只查一次圖。四周多畫一點（ROOM），一秒重畫 10 次；中間鏡頭轉了就挪著貼，轉出那一圈才提早重畫。
  // k＝縮幾分之一；dir＝[眼睛的右、上、後在世界的方向]（一列一個），tan＝半個畫面的寬高
  let skyDir = null, skyTan = null, slow = 0; const H = new Float32Array(9);
  function lineUp(dir, tan) { // 這一格的畫面 → 天空小圖的座標（投影轉換）；四個角都還在圖裡才回 true
    if (!skyDir) return false; const row = i => [0, 1, 2].map(j => dir[j].reduce((n, v, c) => n + v * skyDir[i][c], 0)), [x, y, z] = [0, 1, 2].map(row), put = (o, r, g) => { for (const [c, m] of [[0, tan[0]], [1, tan[1]], [2, -1]]) H[c * 3 + o] = m * (g ? r[c] * 0.5 / g - z[c] * 0.5 : -z[c]); };
    put(0, x, skyTan[0] * ROOM); put(1, y, skyTan[1] * ROOM); put(2, z, 0);
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const v = [0, 1, 2].map(o => H[o] * a + H[3 + o] * b + H[6 + o]); if (v[2] <= 0.1 || Math.max(Math.abs(v[0] / v[2] - 0.5), Math.abs(v[1] / v[2] - 0.5)) > 0.5) return false; } return true;
  }
  function skyMap(sun, sky, life, eye, k, dir, tan, due) {
    const w = Math.ceil(glState.viewport[2] * ROOM / k), h = Math.ceil(glState.viewport[3] * ROOM / k), same = P.skyW === w && P.skyH === h, down = -dir[2][1] + tan[1] * Math.abs(dir[1][1]) + tan[0] * Math.abs(dir[0][1]) < -0.05; if (lineUp(dir, tan) && same && !(due && (!down || ++slow >= 10))) return; slow = 0;
    gl.activeTexture(gl.TEXTURE0); const was = glState.tex2d.get(gl.TEXTURE0) ?? null;
    if (!same) { if (P.sky) gl.deleteTexture(P.sky); P.sky = small(0, w, h); attach(P.skyFb, P.sky); P.skyW = w; P.skyH = h; }
    into(P.skyFb, 0, 0, w, h, () => { const p = pickProg('dome'); gl.uniform4fv(u(p, 'uSun'), sun); gl.uniform4fv(u(p, 'uSkyA'), sky); gl.uniform3f(u(p, 'uSkyC'), life[0], life[1], ROOM); gl.uniform4fv(u(p, 'uEyeS'), eye); gl.uniform1i(u(p, 'uSkyT'), 0); gl.bindTexture(gl.TEXTURE_2D, tex.slope); }); gl.bindTexture(gl.TEXTURE_2D, was);
    skyDir = dir; skyTan = tan; lineUp(dir, tan);
  }
  function dome(part = 1) { // part：淡進淡出時蓋上去幾成
    const p = pickProg('base'), was = glState.tex2d.get(gl.TEXTURE0) ?? null; gl.uniform1i(u(p, 'uT'), 0); gl.uniformMatrix3fv(u(p, 'uH'), false, H); gl.bindTexture(gl.TEXTURE_2D, P.sky);
    const mask = glState.depthMask, blend = glState.on[gl.BLEND]; const func = [...glState.blend]; gl.depthMask(false); if (part < 1) { gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, part); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); } else gl.disable(gl.BLEND);
    quad(); gl.bindVertexArray(null); gl.depthMask(mask); if (part < 1) gl.blendFuncSeparate(...func); if (blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND); gl.bindTexture(gl.TEXTURE_2D, was);
  }
  // 水裡的東西一次畫完：生物 → 燈的光暈 → 泥沙 → 微粒 → 氣泡。v＝{ view, proj, eye:[x,y,z] }
  function begin(v) { v.was = { mask: glState.depthMask, cull: glState.on[gl.CULL_FACE], depth: glState.on[gl.DEPTH_TEST], blendOn: glState.on[gl.BLEND], blend: [...glState.blend], tex: glState.tex2d.get(gl.TEXTURE0) ?? null, program: glState.program }; v.px = glState.viewport[3] * v.proj[5] / 2; gl.depthMask(false); gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.disable(gl.CULL_FACE); }
  function end(v) { const w = v.was; gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, w.tex); if (w.cull) gl.enable(gl.CULL_FACE); if (!w.depth) gl.disable(gl.DEPTH_TEST); if (!w.blendOn) gl.disable(gl.BLEND); gl.depthMask(w.mask); gl.blendFuncSeparate(...w.blend); gl.useProgram(w.program); }
  const camera = (k, v) => { const p = pickProg(k); gl.uniformMatrix4fv(u(p, 'uView'), false, v.view); gl.uniformMatrix4fv(u(p, 'uProj'), false, v.proj); if (u(p, 'uEye')) gl.uniform4f(u(p, 'uEye'), v.eye[0], v.eye[1], v.eye[2], v.px); return p; };
  const lights = (p, L, max) => { gl.uniform4fv(u(p, 'uLp'), L.at); gl.uniform4fv(u(p, 'uLc'), L.color); gl.uniform1i(u(p, 'uLn'), Math.min(L.n, max)); };
  const points = n => { gl.bindVertexArray(none); gl.drawArrays(gl.POINTS, 0, n); };
  // 長鏡頭離角色幾十格、俯視時又比鯨魚高：會擋在中間的整隻淡掉（影子照樣掃過）。v.hero＝角色 [x, y, z]、v.gap＝鏡頭多退的那一段
  function clear({ view: m, hero: h, gap }, c) {
    if (!h) return 1; const side = (k, x, y, z) => m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12], d = -side(2, c.x, c.y, c.z), far = -side(2, ...h); if (d >= far) return 1;
    const off = Math.hypot(side(0, c.x, c.y, c.z) - side(0, ...h) * d / far, side(1, c.x, c.y, c.z) - side(1, ...h) * d / far), soft = x => { const s = Math.min(1, Math.max(0, x)); return s * s * (3 - 2 * s); };
    return soft((off - c.K.L * 0.5) / 2) * soft((d - gap) / 3 + 1);
  }
  function creatures(v, crowd) {
    if (!crowd.length) return; const p = camera('life', v); gl.bindTexture(gl.TEXTURE_2D, tex.life); gl.uniform1i(u(p, 'uLifeT'), 0); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.bindVertexArray(none);
    for (const i of crowd.map((_, k) => k).sort((a, b) => crowd[a].y - crowd[b].y)) { const c = crowd[i], n = c.K.n, a = c.a * clear(v, c); if (!(a > 0)) continue; gl.uniform3i(u(p, 'uG'), i, n[0], n[1]); gl.uniform4f(u(p, 'uM'), a, c.K.near ?? 1, c.ph, c.g); gl.drawArraysInstanced(gl.TRIANGLES, 0, n[0] * n[1] * 6, c.K.many ?? 1); } // 高的（遠的）先畫
  }
  function glows(v, list) { // list：[x, y, z, 半徑, r, g, b, 核心大小]
    const n = Math.min(HALOS, list.length); if (!n) return; for (let i = 0; i < n; i++) halos.set(list[i], i * 8); gl.bindBuffer(gl.ARRAY_BUFFER, haloBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, halos, 0, n * 8); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.uniform1i(u(camera('halo', v), 'uT'), 0); gl.bindTexture(gl.TEXTURE_2D, tex.glow); gl.blendFunc(gl.ONE, gl.ONE); gl.bindVertexArray(haloVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 8, n);
  }
  function puffs(v, L, at, n, alpha) { if (!n) return; const p = camera('silt', v); gl.uniform4fv(u(p, 'uEm'), at); gl.uniform4f(u(p, 'uKind'), 6, alpha, 0, 0); lights(p, L, 6); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); points(n * 6); }
  function motes(v, L, sparks, box, n) { if (!n) return; const p = camera('mote', v); lights(p, L, 16); gl.uniform4fv(u(p, 'uSp'), sparks); gl.uniform4f(u(p, 'uBox'), box[0], box[1], box[2], 0); gl.blendFunc(gl.ONE, gl.ONE); points(n); }
  function bubbles(v, at, n, each, once) { if (!n) return; const p = camera('bub', v); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform4fv(u(p, 'uEm'), at); gl.uniform4f(u(p, 'uKind'), each, once, 0, 0); points(n * each); }
  // 玻璃：蓋一層水的顏色＋貼著往上滑的小氣泡。不複製整張畫面（手機最貴的那一步）
  function pane(part, drops, n) {
    const { on } = glState, w = glState.viewport[2], h = glState.viewport[3], blend = on[gl.BLEND], depth = on[gl.DEPTH_TEST], func = [...glState.blend], was = glState.tex2d.get(gl.TEXTURE0) ?? null, prog = glState.program; gl.bindTexture(gl.TEXTURE_2D, tex.pane); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
    let p = pickProg('pane'); gl.uniform1i(u(p, 'uT'), 0); gl.uniform1f(u(p, 'uK'), part); gl.blendFunc(gl.ONE, gl.SRC_ALPHA); quad(48); gl.bindTexture(gl.TEXTURE_2D, P.see);
    if (n) { p = pickProg('gbub'); gl.uniform1i(u(p, 'uTex'), 0); gl.uniform2f(u(p, 'uPx'), w, h); gl.uniform2f(u(p, 'uCut'), SKY_PART[0] / SEE_SIZE[0], SKY_PART[1] / SEE_SIZE[1]); gl.uniform4fv(u(p, 'uGb'), drops); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.POINTS, 0, n); }
    gl.bindVertexArray(null); gl.blendFuncSeparate(...func); if (!blend) gl.disable(gl.BLEND); if (depth) gl.enable(gl.DEPTH_TEST); gl.bindTexture(gl.TEXTURE_2D, was); gl.useProgram(prog);
  }
  function free() {
    for (const [T, k] of [[gl.TEXTURE_2D_ARRAY, UNIT.caustic], [gl.TEXTURE_2D, UNIT.see]]) { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(T, null); } gl.activeTexture(gl.TEXTURE0);
    for (const t of [...Object.values(tex), P.see, P.sky]) if (t) gl.deleteTexture(t); for (const p of Object.values(made)) gl.deleteProgram(p); gl.deleteFramebuffer(P.fb); gl.deleteFramebuffer(P.skyFb); gl.deleteBuffer(haloBuf); gl.deleteVertexArray(none); gl.deleteVertexArray(haloVao);
  }
  return { make, textures, see, skyMap, dome, begin, end, creatures, glows, puffs, motes, bubbles, glass: pane, free, programs: () => Object.values(made) };
}
