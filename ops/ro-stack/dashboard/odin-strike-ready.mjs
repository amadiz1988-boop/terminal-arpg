// G8L-211 奧丁之擊：大招就緒的開場（使用者 12/22 R33；數值照中控的 ref/creep.py）。星空霧從四邊慢慢呼吸、一口比一口更靠中間，四周的世界跟著褪色變暗，只有角色身邊還是原色——玩家自己發現不對勁，伸手一碰，霧就退開、光跟著手指走。
// 不寫字、沒有往外擴的圈、沒有裂痕。奧丁之眼按鈕外圈的金環一直在，怪不夠多時只剩金環（R32）。
// 霧要蓋過按鈕與小地圖，那些是網頁元件、在遊戲畫布上面，所以霧是一張疊在最上面的小畫布（0.75 倍 css 解析度、自己一個 WebGL 環境，一次一支著色器）；世界褪色在遊戲畫布上做（odin-strike.mjs veil）。疊層一律 pointer-events: none，底下照樣按得到。
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, smooth = x => { const t = clamp(x); return t * t * (3 - 2 * t); };
// ★ 呼吸的數值（霧寬以畫面短邊 720 計）。breathMs 一口氣多久、out 吐氣佔幾成；deep／shallow 每口最裡面／退回時的寬度；hold 到第 5 口後再呼吸幾口；backMs 慢慢退回；restMs 休息多久再從第 1 口來；touchMs 手指碰了退多快、退到 edge；goneMs 怪不夠多／收起／離開時多快退掉；hintFrom 第幾口才示範劃法
export const CREEP = Object.freeze({ breathMs: 3200, out: 0.58, deep: Object.freeze([70, 125, 195, 275, 355]), shallow: Object.freeze([26, 52, 92, 148, 215]), hold: 5, backMs: 2600, restMs: 10000, touchMs: 800, edge: 48, goneMs: 900, start: 6, hintFrom: 3 });
export const READY = Object.freeze({ z: 42, scale: 0.75 }); // 疊在哪一層（全螢幕的眼 39～41 之上、視窗之下）；霧的解析度（css px 的倍數）

// 開始後第 ms 毫秒，霧有多寬；phase：in 靠攏與停在最裡面呼吸、back 慢慢退、rest 休息。breath：第幾口（0 起，可超過 5）
export function creepWidth(ms) {
  const B = CREEP.breathMs, n = CREEP.deep.length, live = B * (n + CREEP.hold), loop = live + CREEP.backMs + CREEP.restMs, u = ms % loop; if (u >= live + CREEP.backMs) return { w: 0, phase: 'rest', breath: -1 };
  if (u >= live) return { w: CREEP.shallow[n - 1] * (1 - smooth((u - live) / CREEP.backMs)), phase: 'back', breath: -1 };
  const k = Math.floor(u / B), v = (u % B) / B, i = Math.min(k, n - 1), from = k === 0 ? CREEP.start : CREEP.shallow[Math.min(k, n) - 1]; return { w: v < CREEP.out ? mix(from, CREEP.deep[i], smooth(v / CREEP.out)) : mix(CREEP.deep[i], CREEP.shallow[i], smooth((v - CREEP.out) / (1 - CREEP.out))), phase: 'in', breath: k };
}
// 霧的狀態：start 從第 1 口開始、touch 手指碰了（退到邊緣、停在那裡）、stop 退掉。at(毫秒) → { w 霧寬, on 濃度 0～1, deep 世界褪色幾成 0～1, breath }
export function createCreep() {
  let mode = 'off', t0 = 0, from = { w: 0, on: 0 }, calm = false;
  const at = t => {
    const ms = t - t0; let w = 0, on = 0, breath = -1, phase = mode;
    if (mode === 'in' && calm) { w = CREEP.edge; on = smooth(ms / 1200); } // 省電、減少動態：只有邊緣淡霧，不靠攏
    else if (mode === 'in') { const c = creepWidth(ms); w = c.w; breath = c.breath; phase = c.phase; on = c.phase === 'rest' ? 0 : smooth(ms / 1200); }
    else if (mode === 'touch') { const k = smooth(ms / CREEP.touchMs); w = mix(from.w, CREEP.edge, k); on = mix(from.on, 1, k); }
    else if (mode === 'out') { const k = smooth(ms / CREEP.goneMs); w = from.w * (1 - k); on = from.on * (1 - k); }
    return { w, on, deep: clamp((w - 60) / 300) * on, breath, phase, ms };
  }, go = (next, t) => { from = at(t); mode = next; t0 = t; };
  return { at, mode: () => mode, start(t, quiet = false) { if (mode === 'in' && calm === quiet) return; calm = quiet; go('in', t); }, touch(t) { if (mode !== 'touch') go('touch', t); }, stop(t) { if (mode !== 'off' && mode !== 'out') go('out', t); }, reset() { mode = 'off'; from = { w: 0, on: 0 }; } };
}
// 示範的一刀：每次換位置、換方向，不出畫面 → { x, y, angle, length }
export function hintStroke(rnd, W, H) { const m = Math.min(W, H), length = m * (0.52 + 0.2 * rnd()), angle = rnd() * Math.PI * 2, hx = Math.abs(Math.cos(angle)) * length / 2 + 40, hy = Math.abs(Math.sin(angle)) * length / 2 + 60; return { x: mix(Math.min(hx, W / 2), Math.max(W - hx, W / 2), rnd()), y: mix(Math.min(hy, H / 2), Math.max(H - hy, H / 2), rnd()), angle, length }; }

export const FOG_VS = `#version 300 es
precision highp float; uniform vec2 uRes; out vec2 vP; void main() { vec2 q = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vP = vec2(q.x, 1.0 - q.y) * uRes; gl_Position = vec4(q * 2.0 - 1.0, 0.0, 1.0); }`;
// 長度都換成「短邊 720」的單位（同 creep.py）。uW 霧寬、uOn 濃度、uDeep 世界褪色幾成、uC 角色。只取星雲圖中央的方形：不會露出圓邊與黑角
export const FOG_FS = `#version 300 es
precision highp float; in vec2 vP; out vec4 o; uniform sampler2D uSky; uniform vec2 uRes, uC; uniform vec3 uTint, uLook; uniform float uW, uOn, uDeep, uT, uSeed; // uLook (柔不柔, 亮度倍率, 取中央多大一塊)；uAim 圖的中心對到畫面哪裡
uniform vec2 uAim;
float h(vec2 p) { vec3 a = fract(vec3(p.xyx) * 0.1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
float n1(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + 1.0), f.x), f.y); }
const mat2 TURN = mat2(0.80, 0.60, -0.60, 0.80); // 每層轉一個角度：看不出格子
float fbm(vec2 p) { vec2 a = TURN * p, b = TURN * a, c = TURN * b; return (n1(a * 6.0) + n1(b * 13.0 + 7.1) * 0.55 + n1(c * 27.0 + 3.7) * 0.30 + n1(TURN * c * 60.0 + 9.2) * 0.16) / 2.01; }
// ★ 霧的顏色（R35、R36）：原色的那幾張直接用原圖的顏色與紋路；調色的那幾張同一張圖、柔一點、最亮不超過 0.74、星點留著（ref/hue6.py fog()）。要改只換這個函式。s 圖上位置、n 雜訊 0～1
vec3 fogColor(vec2 s, float n) {
  vec3 a = textureLod(uSky, s, 0.0).rgb, c = a; if (uLook.x > 0.5) c = min(textureLod(uSky, s, 1.8).rgb * uLook.y, 0.74) + clamp(a - textureLod(uSky, s, 1.2).rgb - 0.10, 0.0, 1.0) * 1.3;
  return min((c * 0.92 + uTint * (0.45 + 0.9 * n)) * (0.88 + 0.22 * uDeep), 1.0); }
void main() {
  float k = 720.0 / min(uRes.x, uRes.y); vec2 P = vP * k, R = uRes * k, e = min(P, R - P); float edge = max(-34.0 * log(exp(-e.x / 34.0) + exp(-e.y / 34.0)), 0.0);
  float raw = 0.62 * fbm(P / 720.0 + vec2(uT * 0.029, uT * 0.021) + uSeed) + 0.38 * fbm(P.yx / 720.0 - vec2(uT * 0.021, uT * 0.029) + uSeed * 1.7 + 5.0), n = 0.5 + 1.75 * (raw - 0.5);
  float m = clamp(1.0 - edge / max(uW * (0.12 + 1.85 * n), 0.5), 0.0, 1.0); m = m * m * (3.0 - 2.0 * m) * uOn; vec2 d = (P - uC * k) * vec2(1.0, 0.86); float q = clamp((length(d) - (110.0 + 90.0 * n)) / 170.0, 0.0, 1.0); m *= q * q * (3.0 - 2.0 * q); // 角色身邊永遠清楚
  if (m < 0.004) { o = vec4(0.0); return; }
  vec3 c = fogColor((P - uAim * k) / max(R.x, R.y) * uLook.z * 0.951 + vec2(sin(uT * 0.35), cos(uT * 0.30)) * 0.010 + 0.5, n);
  o = vec4(c * m, m * 0.95); }`;

export function createReady({ doc, box, mount, eye, hero = () => null, rnd = Math.random, beat = () => {}, context = canvas => canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'low-power' }) }) {
  const view = doc.defaultView, creep = createCreep(); let root = null, canvas = null, gl = null, prog = null, made = null, broken = false, sky = null, skyFrom = null, look = {}, ring = null, level = 0, crowd = false, hidden = false, calm = false, off = null, said = new Set(), last = -1, seed = 0, shown = null;
  const later = (fn, ms) => view.setTimeout(fn, ms); // 示範收掉、出招後收乾淨：畫面用的，不碰連線
  const make = (css, parent) => { const e = doc.createElement('div'); e.style.cssText = `position:absolute;pointer-events:none;${css}`; parent.append(e); return e; };
  function build() { if (root) return; root = doc.createElement('div'); root.className = 'odin-strike-ready'; root.setAttribute('aria-hidden', 'true'); place(); (mount?.() ?? doc.body).append(root); if (canvas) root.prepend(canvas); }
  let laid = ''; // 疊層現在的框：遊戲畫布換大小、換位置（視窗 ↔ 全螢幕、轉向）就跟著
  function place(b = box()) { const css = `position:fixed;left:${b.left}px;top:${b.top}px;width:${b.w}px;height:${b.h}px;overflow:hidden;pointer-events:none;z-index:${READY.z}`; if (css === laid && root.style.cssText) return; laid = css; root.style.cssText = css; }
  // 拆成三件：開畫布與環境 → 送去編 → 編好了取位置（odin-strike.mjs 一格叫一件）；沒備到就在第一次要畫時一次做完。環境開一次就留著。
  // 尺寸只在備料（open）給足、放掉（free）時縮成 1×1：WebGL 畫布一改寬高，瀏覽器就停下來等顯示卡做完排隊的工作（追蹤到 GLES2::GetGLError），放在霧出現、放手那幾格會頓。平常只切看不看得見（show）
  const fogSize = b => [Math.max(1, Math.round(b.w * READY.scale)), Math.max(1, Math.round(b.h * READY.scale))], fit = ([w, h]) => { if (canvas.width !== w) canvas.width = w; if (canvas.height !== h) canvas.height = h; };
  let lit = false; const show = on => { lit = on; if (canvas) canvas.style.visibility = on ? '' : 'hidden'; };
  function open() { if (canvas) { fit(fogSize(box())); return; } const [w, h] = fogSize(box()); canvas = Object.assign(doc.createElement('canvas'), { width: w, height: h }); canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'; show(false); build(); root.prepend(canvas); gl = context(canvas); }
  function compile() {
    if (!gl || prog || made || broken) return false; made = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, FOG_VS], [gl.FRAGMENT_SHADER, FOG_FS]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(made, s); } gl.linkProgram(made); return true;
  }
  const compiled = () => { const par = gl?.getExtension('KHR_parallel_shader_compile'); return !made || !par || gl.getProgramParameter(made, par.COMPLETION_STATUS_KHR); };
  function link() {
    if (!made) return; const p = made; made = null; if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { broken = true; console.warn('[odin-strike] fog', gl.getProgramInfoLog(p)); return; }
    prog = p; gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray()); p.at = Object.fromEntries(['uRes', 'uC', 'uTint', 'uLook', 'uAim', 'uW', 'uOn', 'uDeep', 'uT', 'uSeed'].map(k => [k, gl.getUniformLocation(p, k)]));
  }
  const boot = () => { if (!prog) { open(); compile(); link(); } return prog !== null; };
  function stars() { // 星雲圖進貼圖；還沒載到（或載不到）先用一點暗紫頂著，霧照樣有
    if ((!skyFrom && sky) || !gl) return; const fresh = skyFrom; sky ??= gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, sky); if (fresh) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, fresh); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([96, 74, 160, 255]));
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.generateMipmap(gl.TEXTURE_2D); if (fresh) { fresh.width = fresh.height = 1; skyFrom = null; }
  }
  const free = () => { if (sky) gl.deleteTexture(sky); sky = skyFrom = null; if (canvas) fit([1, 1]); }; // 用完了（odin-strike.mjs free）：畫布與星雲貼圖都不佔記憶體
  // 金環：平常就掛在按鈕裡、跟著它走（收合、捲頁都不用重量）；霧蓋住按鈕時疊到霧上面，每幀對準按鈕
  const unring = () => { if (!ring) return; if (ring.parentNode !== root) ring.parentNode.style.position = ''; ring.remove(); ring = null; };
  function paintRing() {
    const el = level > 0 && !hidden ? eye?.() ?? null : null; if (!el) { unring(); return; } const foggy = root !== null && (shown?.on ?? 0) > 0.004, home = foggy ? root : el;
    if (ring && ring.parentNode !== home) unring();
    if (!ring) { ring = make('padding:3.5px;border-radius:999px;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);box-sizing:border-box', home); ring.className = 'odin-strike-ring'; if (!foggy && view.getComputedStyle?.(el).position === 'static') el.style.position = 'relative'; }
    if (foggy) { const r = el.getBoundingClientRect(), b = box(); Object.assign(ring.style, { inset: 'auto', left: `${r.left - b.left - 4}px`, top: `${r.top - b.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` }); } else ring.style.inset = '-4px';
    const fill = level >= 1 && crowd ? 'rgb(222 208 255)' : `conic-gradient(rgb(255 205 87) ${level * 360}deg,rgb(255 205 87 / 22%) 0)`; if (ring.dataset.fill !== fill) { ring.dataset.fill = fill; ring.style.background = fill; }
  }
  function hint() { // 一道光示範劃法：尖尾、頭亮，從一頭滑到另一頭
    if (!root) return; const b = box(), s = hintStroke(rnd, b.w, b.h), e = make(`left:${s.x}px;top:${s.y}px;width:0;height:0;transform:rotate(${s.angle}rad)`, root); e.className = 'odin-strike-hint';
    const comet = make(`left:${-s.length / 2}px;top:-4.5px;width:${s.length * 0.62}px;height:9px;clip-path:polygon(0 50%,78% 0,100% 50%,78% 100%);background:linear-gradient(90deg,transparent,rgb(236 230 255 / 90%) 80%,#fff)`, e), tip = make(`left:${-s.length / 2 - 17}px;top:-17px;width:30px;height:30px;border-radius:50%;border:2px solid rgb(255 255 255 / 75%);background:rgb(255 255 255 / 22%);box-shadow:0 0 18px 3px rgb(170 150 255 / 55%)`, e), way = { duration: 950, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'both' };
    tip.animate?.([{ transform: 'translateX(0)', opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.86 }, { transform: `translateX(${s.length}px)`, opacity: 0 }], way); comet.animate?.([{ transform: `translateX(${-s.length * 0.1}px) scaleX(.05)`, transformOrigin: '0 50%', opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: `translateX(${s.length * 0.38}px) scaleX(1)`, transformOrigin: '0 50%', opacity: 1, offset: 0.9 }, { transform: `translateX(${s.length * 0.44}px) scaleX(1)`, transformOrigin: '0 50%', opacity: 0 }], way); later(() => e.remove(), 1000);
  }
  const noHint = () => root?.querySelector('.odin-strike-hint')?.remove(), wake = t => { if (level >= 1 && crowd && !hidden) { if (creep.mode() !== 'in') { said = new Set(); last = -1; seed = rnd() * 40; } creep.start(t, calm); } else { noHint(); creep.stop(t); } };
  const dim = on => { if (canvas) { canvas.style.transition = on ? 'opacity .22s' : ''; canvas.style.opacity = on ? '0' : '1'; } };
  function leave() { // 出招、關眼、神力沒了：很快淡掉、收乾淨（這時舞台可能已經不畫了，不靠每幀）
    noHint(); level = 0; shown = null; creep.reset(); unring(); view.clearTimeout(off); off = null; if (!root) return;
    dim(true); off = later(() => { off = null; show(false); dim(false); canvas?.remove(); root?.remove(); root = null; }, 260);
  }
  return {
    open, compile, compiled, link, stars, leave, free, live: () => creep.mode() !== 'off', visible: () => creep.mode() === 'in' && (shown?.on ?? 0) > 0.05, // visible：霧看得見（休息、還沒浮出來、正在收＝不算）
    sky(image, nebula = {}) { skyFrom = image; look = nebula; }, // 這一刀的星雲（小圖）與它的參數（odin-strike-nebulae.mjs）
    set({ level: l = level, crowd: c = crowd, hidden: h = hidden, calm: q = calm } = {}, t) { level = l; crowd = c; hidden = h; calm = q; if (level === 0) { if (root || ring) leave(); return; } if (off !== null) { view.clearTimeout(off); off = null; dim(false); } if (creep.mode() !== 'touch') wake(t); paintRing(); }, // 神力、怪夠不夠多、用服務／逛街時收起、省電或減少動態
    touch(t) { noHint(); creep.touch(t); }, // 手指碰了：霧退開
    rest(t) { wake(t); }, // 沒出招就放開：從第 1 口重新開始
    // 每幀叫一次：畫霧、該響的低鼓、該示範的光。回傳現在的狀態（世界褪色要用 deep）
    draw(t) {
      const c = shown = creep.at(t); if (creep.mode() === 'out' && c.on < 0.004) creep.reset(); if (c.on < 0.004 || c.w < 1) { if (lit) { show(false); paintRing(); } return c; } if (!boot()) return c; stars();
      build(); const b = box(); place(b); paintRing(); const [w, h] = fogSize(b), p = hero() ?? { x: b.w / 2, y: b.h / 2 }; fit([w, h]); if (!lit) show(true); gl.viewport(0, 0, w, h); const u = prog.at; gl.uniform2f(u.uRes, b.w, b.h); gl.uniform2f(u.uC, p.x, p.y); const aim = look.aim ? p : { x: b.w / 2, y: b.h / 2 }; gl.uniform2f(u.uAim, aim.x, aim.y); gl.uniform3f(u.uLook, look.soft ?? 0, look.gain ?? 1, look.zoom ?? 0.68); gl.uniform3fv(u.uTint, look.tint ?? [0, 0, 0]); gl.uniform1f(u.uW, c.w); gl.uniform1f(u.uOn, c.on); gl.uniform1f(u.uDeep, c.deep); gl.uniform1f(u.uT, t / 1000 % 3600); gl.uniform1f(u.uSeed, seed); gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (c.phase === 'in' && c.breath >= 0) { const v = c.ms % (CREEP.breathMs * (CREEP.deep.length + CREEP.hold) + CREEP.backMs + CREEP.restMs) - c.breath * CREEP.breathMs, key = `${Math.floor(c.ms / CREEP.breathMs)}`; if (v >= 1620 && !said.has(key)) { said.add(key); beat(Math.min(c.breath, CREEP.deep.length - 1)); } if (c.breath >= CREEP.hintFrom && v >= 480 && last !== key) { last = key; hint(); } }
      return c;
    },
    remove() { creep.reset(); view.clearTimeout(off); off = null; free(); lit = false; gl?.getExtension('WEBGL_lose_context')?.loseContext(); canvas = gl = prog = made = sky = shown = null; broken = false; unring(); root?.remove(); root = null; },
    state: () => ({ level, hidden, crowd, mode: creep.mode(), deep: shown?.deep ?? 0, fog: lit, px: canvas ? canvas.width * canvas.height : 0, shown: Boolean(root), ring: Boolean(ring) }),
  };
}
