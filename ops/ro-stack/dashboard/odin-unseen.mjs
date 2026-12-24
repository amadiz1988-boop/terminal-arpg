// G8L-211 看不到的那幾塊不畫（g211-fps-covered SEEN，12/24）：漫畫小格、離場小視窗會蓋掉主畫面的一塊，半開的眼睛只露出畫布的四成；以前整張照畫，再被蓋掉或裁掉。
// 做法：場景開畫之前（PostProcess.prepare 清完畫面），在那幾塊寫上「最近的深度」、不寫顏色；後面的地面、房子、人、雨在那裡全被深度測試擋掉，顯示卡不必算顏色。看得到的每一點和以前逐點相同。
// 後製會讀旁邊的點：邊緣往內縮 MARGIN 點才算看不到，而且這一格有在跑的後製都要說自己最遠讀到幾點外（模組的 reach()）；沒說的、讀得比 MARGIN 遠的（濕玻璃把整張縮小糊開、技能光的光暈）
// 那一格就整張照畫。reach 掛在模組上：以後新加的後製沒寫 reach＝照畫，不會畫錯。
// 原廠對照：roBrowser 整個視窗都是地圖，介面是疊在上面的 DOM，沒有「主畫面被另一個畫面蓋住」；它用深度測試讓後面的東西不畫（MapRenderer.js:311-427 先地面、模型，再人物），這裡只是多給一個最前面的擋板。
export const MARGIN = 32; // 畫布點。景深的模糊最遠約 26 點、乾玻璃最外圈的折射約 26 點（手機直式）
const NL = JSON.parse('"\\n"'); // 打包器不把換行折進字面值（同 odin-dof.mjs）
const VS = ['#version 300 es', 'in vec2 aAt; void main() { gl_Position = vec4(aAt, -1.0, 1.0); }'].join(NL), FS = ['#version 300 es', 'precision lowp float; out vec4 o; void main() { o = vec4(0.0); }'].join(NL);

// 凸多邊形裁掉半平面 a·x + b·y < c 的那一側（Sutherland–Hodgman 的一刀）
function cut(poly, a, b, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], dp = a * p[0] + b * p[1] - c, dq = a * q[0] + b * q[1] - c;
    if (dp >= 0) out.push(p);
    if (dp >= 0 !== dq >= 0) { const t = dp / (dp - dq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
// 凸多邊形每一邊往內 by 點；貼著畫布邊的那一邊不縮（外面沒有東西會來讀）。縮沒了回 []。poly：畫布點、上到下
export function shrink(poly, by, W, H) {
  let area = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; area += p[0] * q[1] - q[0] * p[1]; }
  const side = Math.sign(area); let out = side ? poly : [];
  const rim = (p, q) => (p[0] <= 0 && q[0] <= 0) || (p[1] <= 0 && q[1] <= 0) || (p[0] >= W && q[0] >= W) || (p[1] >= H && q[1] >= H);
  for (let i = 0; i < poly.length && out.length > 2; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 1e-6) continue;
    const a = -side * (q[1] - p[1]) / len, b = side * (q[0] - p[0]) / len; // 往內的單位法線
    out = cut(out, a, b, a * p[0] + b * p[1] + (rim(p, q) ? 0 : by));
  }
  return out.length > 2 ? out : [];
}
// 多邊形 ∩ 長方形 [x0, y0, x1, y1]
export const inBox = (poly, [x0, y0, x1, y1]) => [[1, 0, x0], [-1, 0, -x1], [0, 1, y0], [0, -1, -y1]].reduce((p, k) => (p.length > 2 ? cut(p, ...k) : p), poly);

// PostProcess：Legacy 的；track(gl)：odin-gfx trackGlState（狀態記著的，不問顯示卡）。
// 預設關（中控 12/24）：電腦上只省 2～7%，等手機數字（免登入測試頁 ?ab=covered）。關著時 Legacy 的 prepare、clean、每個後製模組都是原來那一個，一個 GL 指令都不多。
// 每格省不到 0.3 毫秒就整段刪掉：這個檔、它的測試、odin-dof／odin-glass 的 reach、odin-hunt-panes 的 covers、odin-eye 的 hideFrom 與 odin-eye-post 的 hiddenTriangles、odin-hunt-stage 的 pose、phone-lab 的 covered。
const asked = () => { try { return new URLSearchParams(globalThis.location?.search ?? '').get('covered') === '1'; } catch { return false; } }; // 正式頁網址加 ?covered=1
export function installUnseen({ PostProcess, track, start = asked() }) {
  const known = new Set(), active = new Map(); // known：登記過的後製；active：模組 → 這一格有沒有在跑（Legacy 在 prepare 裡各問一次 isActive），開著才記
  const { register } = PostProcess; let prepare = null, clean = null, on = false;
  PostProcess.register = function (pass, gl) { known.add(pass); if (on) listen(pass); return register.call(this, pass, gl); };
  function listen(pass) {
    if (active.has(pass)) return;
    active.set(pass, false); const ask = pass.isActive; pass.isActive = function () { const yes = ask.apply(this, arguments); active.set(pass, Boolean(yes)); return yes; }; // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
    pass.isActive.was = ask;
  }
  let prog = null, buffer = null, vao = null, made = null, fixed = null, frame = null, shown = 0; // fixed：一直蓋著的（半開眼的三角形）；frame：只有下一格（小格、小視窗）
  const sent = { of: null, n: 0 };
  function build(gl) {
    const shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s; };
    prog = gl.createProgram(); gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS)); gl.bindAttribLocation(prog, 0, 'aAt'); gl.linkProgram(prog);
    vao = gl.createVertexArray(); buffer = gl.createBuffer(); made = gl; sent.of = null;
  }
  const near = () => { for (const [pass, on] of active) if (on && !(pass.reach?.() <= MARGIN)) return false; return true; };
  // 畫布點（上到下）的凸多邊形 → 裁切座標的三角形
  const fan = (polys, W, H) => { const out = []; for (const p of polys) for (let i = 2; i < p.length; i++) for (const [x, y] of [p[0], p[i - 1], p[i]]) out.push(x / W * 2 - 1, 1 - y / H * 2); return new Float32Array(out); };
  function paint(gl, list) {
    if (made !== gl) build(gl);
    const s = track(gl), was = { prog: s.program, buffer: s.buffer, vao: s.vao, mask: s.depthMask }, test = gl.isEnabled(gl.DEPTH_TEST), cull = gl.isEnabled(gl.CULL_FACE);
    gl.useProgram(prog); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    if (sent.of !== list) { gl.bufferData(gl.ARRAY_BUFFER, list, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); sent.of = list; }
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(true); gl.colorMask(false, false, false, false); // 剛清完深度是最遠、Legacy 的比法是 LEQUAL：一定寫得進去
    gl.drawArrays(gl.TRIANGLES, 0, list.length / 2);
    gl.colorMask(true, true, true, true); gl.depthMask(was.mask); if (!test) gl.disable(gl.DEPTH_TEST); if (cull) gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(was.vao ?? null); gl.bindBuffer(gl.ARRAY_BUFFER, was.buffer ?? null); gl.useProgram(was.prog);
    shown++;
  }
  function turn(want) {
    if (Boolean(want) === on) return;
    on = Boolean(want); frame = null;
    if (!on) { Object.assign(PostProcess, { prepare, clean }); for (const pass of active.keys()) pass.isActive = pass.isActive.was; active.clear(); return; }
    ({ prepare, clean } = PostProcess);
    for (const pass of known) listen(pass);
    PostProcess.clean = function () { known.clear(); for (const pass of active.keys()) active.set(pass, false); return clean.apply(this, arguments); }; // oxlint-disable-line prefer-rest-params -- 換圖：清單清空，重新登記前都不算在跑
    PostProcess.prepare = function (gl) {
      const out = prepare.apply(this, arguments), list = frame ?? fixed; // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
      frame = null;
      if (gl && list?.length && near()) paint(gl, list);
      return out;
    };
  }
  turn(start);
  return {
    get on() { return on; }, turn, // turn：測試頁交替比時開關
    warm: gl => { if (on) build(gl); }, // logo 期間先編好，第一次分格不當場編
    contextRestored() { made = null; }, // 換了新的 WebGL 環境：下一次重建
    // 這一格主畫面會被這些蓋住：凸多邊形 poly ∩ 框 box（畫布點、上到下）
    next(covers, W, H) { const list = covers.map(({ poly, box }) => shrink(inBox(poly, box), MARGIN, W, H)).filter(p => p.length); frame = list.length ? fan(list, W, H) : null; },
    // 一直蓋著的三角形（裁切座標）；null＝沒有
    keep(list) { fixed = list; },
    diagnostics: () => ({ on, shown, fixed: fixed ? fixed.length / 6 : 0, near: near(), far: [...active].filter(([m, on]) => on && !(m.reach?.() <= MARGIN)).length }),
  };
}
