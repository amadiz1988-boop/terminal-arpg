// G8L-211 金色波利（原型）：怪群裡竄的一隻金屬金波利，點中＝金幣噴發＋轉蛋代幣 1～100 像拉霸一樣滾動再停下，越高光效越大，100 是滿版金光。
// 金色＝換 256 色盤（使用者 12/22：RO 原生的色盤替換，不是整張染黃；對照 ref/金色波利調色對照.png 第 4 格）：讀原廠 poring.spr（Loaders/Sprite.js:79-82 色盤在檔尾 1024 位元組），
// 只換色盤再交給 Legacy 自己的解析（Sprite.switchToRGBA／compile，同 ThreadEventHandler LOAD_FILE 'spr'）與快取，之後每個動作（跳、受擊、死亡）都是原廠那條路畫，不另做圖檔。
// 機率（使用者 12/22 定案）：1～5 70%、6～20 25%、21～99 4.5%、100 0.5%；這裡只給畫面用的假抽獎，正式的數字要由伺服器給。
export const TOKEN_ODDS = Object.freeze([Object.freeze({ from: 1, to: 5, p: 0.70 }), Object.freeze({ from: 6, to: 20, p: 0.25 }), Object.freeze({ from: 21, to: 99, p: 0.045 }), Object.freeze({ from: 100, to: 100, p: 0.005 })]);
export function drawTokens(rnd = Math.random) { let r = rnd(); for (const row of TOKEN_ODDS) { if (r < row.p) return row.from + Math.floor(rnd() * (row.to - row.from + 1)); r -= row.p; } return 1; }
// 光效等級 0～4：1～5、6～20、21～59、60～99、100
export const tokenTier = n => (n >= 100 ? 4 : n >= 60 ? 3 : n >= 21 ? 2 : n >= 6 ? 1 : 0);

const GOLD = [[0, 74, 34, 4], [0.22, 150, 84, 8], [0.45, 222, 148, 20], [0.66, 255, 205, 54], [0.84, 255, 240, 150], [1, 255, 255, 240]]; // 深棕→琥珀→金→奶白（ref/gold.py）
const clamp01 = x => Math.min(1, Math.max(0, x)), lum = (p, i) => (p[i * 4] * 0.299 + p[i * 4 + 1] * 0.587 + p[i * 4 + 2] * 0.114) / 255;
// palette：1024 位元組（RGBA×256）。used：這張圖真的用到的色號（算明暗範圍用）。色號 0 是透明，不動；很暗的（眼、嘴）保留原色；其餘照自己的明暗查金屬漸層
export function goldPalette(palette, used = Array.from({ length: 255 }, (_, i) => i + 1)) {
  const out = Uint8Array.from(palette), body = used.filter(i => { const c = [0, 1, 2].map(k => palette[i * 4 + k]), hi = Math.max(...c); return i > 0 && hi > 0 && (hi - Math.min(...c)) / hi > 0.12; }).map(i => lum(palette, i)).sort((a, b) => a - b);
  const lo = body[Math.floor(body.length * 0.03)] ?? 0, hi = body[Math.min(body.length - 1, Math.floor(body.length * 0.99))] ?? 1;
  for (const i of used) { if (!i) continue; const L = lum(palette, i), n = clamp01(0.5 + (clamp01((L - lo) / Math.max(0.05, hi - lo)) - 0.5) * 1.55), keep = clamp01((L - 0.16) / 0.10); let k = 1; while (k < GOLD.length - 1 && GOLD[k][0] < n) k++; const a = GOLD[k - 1], b = GOLD[k], t = clamp01((n - a[0]) / (b[0] - a[0])); for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round((a[c + 1] + (b[c + 1] - a[c + 1]) * t) * keep + palette[i * 4 + c] * (1 - keep)); }
  return out;
}
// 拉霸：第 t 毫秒顯示什麼數字。先快轉、愈來愈慢，停在 n；越大的數字轉越久（吊胃口）。progress 1＝停了
export const reelMs = n => 620 + 220 * tokenTier(n);
export function reelAt(n, t, seed = 7) { const T = reelMs(n); if (t >= T) return { value: n, done: true, jump: 0 }; const k = clamp01(t / T), steps = 9 + 5 * tokenTier(n), at = steps * (1 - (1 - k) ** 2.4), i = Math.floor(at); const h = Math.imul(i * 2654435761 + seed, 1597334677) >>> 0; return { value: i >= steps - 1 ? n : 1 + h % (n > 20 ? 100 : 30), done: false, jump: at - i }; }

// 精靈：把金色版放進 Legacy 的快取，回傳檔名（給 entity.files.body.spr）。L：Legacy 的 { Thread, Sprite, MemoryManager, gl }
const KEY = 'g8l/gold-poring.spr';
export function loadGoldPoring(L, path) {
  // 直接向載檔執行緒要原始位元組（同 Client.js:72 GET_FILE）：Client.getFile 和 loadFile 共用一份快取，場上有普通波利時拿到的是解析好的精靈
  return new Promise((ok, fail) => L.Thread.send('GET_FILE', { filename: path, args: null }, (data, error) => {
    try {
      if (error || !data) throw new Error(String(error ?? 'poring.spr'));
      const buffer = data.buffer ?? data, spr = new L.Sprite(buffer.slice(0)); const used = new Set(); for (const f of spr.frames) if (f.type === 0) for (const v of f.data) used.add(v);
      spr.palette = goldPalette(spr.palette, [...used]); spr.switchToRGBA(); const out = spr.compile(), gl = L.gl;
      for (const f of out.frames) { f.texture = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.bindTexture(gl.TEXTURE_2D, f.texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, f.width, f.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, f.data); for (const [k, v] of [[gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); } // 同 Client.js:312-347
      L.MemoryManager.set(KEY, out); ok(KEY);
    } catch (error) { fail(error); }
  }));
}

// 這一隻換成金色：鎖住它身體的精靈檔名（原廠走動、換動作時會把檔名寫回普通波利，EntityView.js UpdateBody）。動作檔 .act 不動＝所有動作照原廠。精靈還沒載好回 false
export function dressGold(entity, key) {
  const body = entity?.files?.body; if (!key || !body?.spr) return false; if (Object.getOwnPropertyDescriptor(body, 'spr')?.get) return true; Object.defineProperty(body, 'spr', { configurable: true, enumerable: true, get: () => key, set() {} }); return true;
}

// 光：淡光暈（身後）、十字星光、每 2～3 秒掃過一次的流光。流光的遮罩＝這一幀的精靈本身（同一張貼圖的 alpha），所以跟著每個動作變形。畫在 Legacy 的 Damage.render 之前（實體之後），疊加混色。
const VS = `#version 300 es
precision highp float; uniform vec2 uRes; uniform vec4 uBox; out vec2 vQ; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); vQ = q; vec2 p = uBox.xy + q * uBox.zw; gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float; in vec2 vQ; out vec4 o; uniform sampler2D uTex; uniform float uMode, uTime, uSweep, uMirror; uniform vec4 uBody; // uBody：精靈在 uBox 裡的位置（0～1）
float h(float n) { return fract(sin(n * 91.7) * 4375.5); }
void main() { vec2 c = vQ * 2.0 - 1.0;
  if (uMode < 0.5) { float r = length(c * vec2(1.0, 1.12)); o = vec4(vec3(1.0, 0.72, 0.22) * exp(-r * r * 3.4) * (1.0 - smoothstep(0.6, 1.0, r)) * (0.30 + 0.06 * sin(uTime * 2.6)), 1.0); return; }
  if (uMode < 1.5) { vec2 q = (vQ - uBody.xy) / uBody.zw; if (min(q.x, q.y) < 0.0 || max(q.x, q.y) > 1.0) discard; float a = texture(uTex, vec2(mix(q.x, 1.0 - q.x, uMirror), q.y)).a, s = q.x * 0.87 + q.y * 0.5 - mix(-0.35, 1.7, uSweep); o = vec4(vec3(1.0, 0.98, 0.84) * (exp(-s * s * 130.0) * 0.85 + exp(-(s - 0.15) * (s - 0.15) * 900.0) * 0.55) * a, 1.0); return; }
  vec3 col = vec3(0.0); for (int i = 0; i < 5; i++) { float f = float(i), t = uTime * 0.62 + h(f + 1.0), k = floor(t), p = fract(t); vec2 at = vec2(h(k * 3.1 + f * 7.0) - 0.5, h(k * 5.3 + f * 11.0) - 0.62) * 1.5, v = c - at; float z = sin(3.14159 * p) * mix(0.5, 1.0, h(f + k)); vec2 w = abs(v) / max(z, 0.02); float star = exp(-w.x * 60.0) * exp(-w.y * 9.0) + exp(-w.y * 60.0) * exp(-w.x * 9.0) + 0.5 * exp(-dot(w, w) * 900.0); col += vec3(1.0, 0.98, 0.82) * star * z; } o = vec4(min(col, 1.0) * (1.0 - smoothstep(0.85, 1.0, max(abs(c.x), abs(c.y)))), 1.0); }`;
// env：gl、createProgram（Legacy WebGL.createShaderProgram）、Damage、now；at(entity) → { x, y, cell }（css px）；size() → { w, h }
export function installGoldGlow({ gl, createProgram, Damage, at, size, now = () => performance.now() }) {
  let P = null, target = null, layer = null, base = null; const render = Damage.render, vao = gl.createVertexArray();
  Damage.render = function (...a) { try { if (target) draw(); } catch (error) { console.error('[gold]', error); target = null; } return render.apply(this, a); };
  const quad = (mode, x, y, w, h, t, extra = {}) => { const u = P.uniform, b = size(); gl.uniform2f(u.uRes, b.w, b.h); gl.uniform4f(u.uBox, x, y, w, h); gl.uniform1f(u.uMode, mode); gl.uniform1f(u.uTime, t); gl.uniform1f(u.uSweep, extra.sweep ?? 0); gl.uniform1f(u.uMirror, extra.mirror ? 1 : 0); gl.uniform4f(u.uBody, ...(extra.body ?? [0, 0, 1, 1])); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  function draw() {
    const p = at(target); if (!p || !(target.effectColor?.[3] > 0)) return; P ??= createProgram(gl, VS, FS); const t = now() / 1000, c = p.cell, depth = gl.isEnabled(gl.DEPTH_TEST), k = c * 5 / 175; // 一個精靈像素＝5/175 格
    gl.bindVertexArray(vao); gl.useProgram(P); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(P.uniform.uTex, 0);
    quad(0, p.x - c * 1.5, p.y - c * 2.1, c * 3, c * 3, t); const sweep = (t % 2.6) / 0.62;
    if (layer && sweep < 1) { const w = Math.abs(layer.w) * k, h = layer.h * k, x = p.x + layer.x * k - w / 2, y = p.y + layer.y * k - h / 2 - 0; gl.bindTexture(gl.TEXTURE_2D, layer.texture); quad(1, x, y, w, h, t, { sweep, mirror: layer.w < 0 }); }
    quad(2, p.x - c * 1.6, p.y - c * 2.3, c * 3.2, c * 3.2, t);
    gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, null); gl.useProgram(null); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); if (depth) gl.enable(gl.DEPTH_TEST);
  }
  return { // on(entity)：這隻發光；null＝不發。每幀身體那一層的位置從它自己的 renderLayer 抄（EntityRender.js:1066 的算式：寬高×倍率、pos 相加）
    on(entity) { if (target === entity) return; if (target) target.renderLayer = base; target = entity; layer = null; if (!entity) return; base = entity.renderLayer; const own = base; // 原廠的 renderLayer 是掛在每隻身上的：換掉要還原，不能刪
      entity.renderLayer = function (l, spr, pal, scale, pos, type, one) { if (type === 'body' && l.index >= 0) { const f = spr.frames[l.index + (l.spr_type === 1 ? spr.old_rgba_index : 0)]; if (f) layer = { texture: f.texture, w: f.width * l.scale[0] * scale * (l.is_mirror ? -1 : 1), h: f.height * l.scale[1] * scale, x: l.pos[0] + pos[0], y: l.pos[1] + pos[1] }; } return own.call(this, l, spr, pal, scale, pos, type, one); }; },
    target: () => target };
}

// 點中：金幣噴發＋拉霸數字（一張 2D 畫布疊在畫面上、不擋點擊，演完就拿掉）。icon：代幣圖（沒載到就畫一枚金幣）。回傳 { ms }
export function tokenBurst({ doc = globalThis.document, parent, at, box, n, icon = null, now = () => performance.now(), raf = fn => requestAnimationFrame(fn), reduced = false, onStop = () => {} }) {
  const c = doc.createElement('canvas'), tier = tokenTier(n), dpr = Math.min(doc.defaultView.devicePixelRatio || 1, 1.5), W = box.w, H = box.h, g = c.getContext('2d'), T = reelMs(n), hold = 900 + 260 * tier, total = T + hold, t0 = now(); let last = t0, stopped = false;
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.className = 'odin-gold-burst'; c.setAttribute('aria-hidden', 'true'); c.style.cssText = `position:fixed;left:${box.left}px;top:${box.top}px;width:${W}px;height:${H}px;pointer-events:none;z-index:42`; parent.append(c);
  const coins = [], rays = 8 + tier * 4, toss = count => { for (let i = 0; i < count; i++) { const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.9, v = 210 + Math.random() * (230 + 90 * tier); coins.push({ x: at.x, y: at.y - 16, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 6 + Math.random() * 4 + tier * 0.7, p: Math.random() * 6.3, w: 9 + Math.random() * 13, y0: at.y + 6 + Math.random() * 26 }); } };
  if (!reduced) toss([10, 16, 26, 40, 60][tier]);
  const pos = { x: Math.min(W - 80, Math.max(80, at.x)), y: Math.max(130, at.y - 92) }, px = [44, 50, 60, 72, 96][tier];
  function coin(k) { const f = Math.cos(k.p), w = Math.max(0.12, Math.abs(f)); g.save(); g.translate(k.x, k.y); g.scale(w, 1); const edge = g.createLinearGradient(-k.r, -k.r, k.r, k.r); edge.addColorStop(0, '#fffbe0'); edge.addColorStop(0.35, '#ffd23e'); edge.addColorStop(0.7, '#d98a10'); edge.addColorStop(1, '#7a4204'); g.fillStyle = edge; g.beginPath(); g.arc(0, 0, k.r, 0, 6.3); g.fill(); if (icon?.complete && icon.naturalWidth && f > 0) g.drawImage(icon, -k.r * 0.86, -k.r * 0.86, k.r * 1.72, k.r * 1.72); else { g.fillStyle = 'rgba(255,240,170,.85)'; g.beginPath(); g.arc(0, 0, k.r * 0.62, 0, 6.3); g.fill(); } g.restore(); }
  function frame() {
    const t = now() - t0, dt = Math.min(0.05, (now() - last) / 1000); last = now(); if (t >= total) { c.width = c.height = 0; c.remove(); return; }
    const r = reelAt(n, t), out = clamp01((total - t) / 260), pop = r.done ? Math.exp(-(t - T) / 110) : 0; if (r.done && !stopped) { stopped = true; if (!reduced) toss([4, 10, 24, 44, 90][tier]); onStop(n, tier); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); g.globalAlpha = out;
    const glow = (0.25 + 0.16 * tier) * (r.done ? 1 : 0.45), R = (90 + 70 * tier) * (r.done ? 1 + 0.35 * pop : 0.8), d = g.createRadialGradient(pos.x, pos.y, 4, pos.x, pos.y, tier === 4 && r.done ? Math.max(W, H) : R); d.addColorStop(0, `rgba(255,236,170,${glow})`); d.addColorStop(0.45, `rgba(255,178,52,${glow * 0.5})`); d.addColorStop(1, 'rgba(255,150,20,0)'); g.fillStyle = d; g.fillRect(0, 0, W, H);
    if (r.done && tier >= 1 && !reduced) { g.save(); g.translate(pos.x, pos.y); g.rotate(t / 2600); g.globalCompositeOperation = 'lighter'; const L = tier === 4 ? Math.max(W, H) : R * 1.5; for (let i = 0; i < rays; i++) { g.rotate(6.2832 / rays); const q = g.createLinearGradient(0, 0, L, 0); q.addColorStop(0, `rgba(255,222,120,${0.10 + 0.07 * tier})`); q.addColorStop(1, 'rgba(255,190,60,0)'); g.fillStyle = q; g.beginPath(); g.moveTo(0, 0); g.lineTo(L, -L * 0.07); g.lineTo(L, L * 0.07); g.fill(); } g.restore(); }
    for (const k of coins) { k.vy += 980 * dt; k.x += k.vx * dt; k.y += k.vy * dt; k.p += k.w * dt; if (k.y > k.y0 && k.vy > 0) { k.y = k.y0; k.vy *= -0.38; k.vx *= 0.6; } coin(k); }
    const z = px * (r.done ? 1 + 0.55 * pop : 0.92), s = String(r.value), shift = r.done ? 0 : (r.jump - 0.5) * z * 0.7; g.save(); g.translate(pos.x, pos.y); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `italic 900 ${z}px "Arial Black",Impact,sans-serif`; g.lineJoin = 'round'; g.beginPath(); g.rect(-W, -z * 0.62, W * 2, z * 1.24); if (!r.done) g.clip();
    for (const [dy, a] of r.done ? [[0, 1]] : [[shift, 1], [shift - z * 0.95, 0.4], [shift + z * 0.95, 0.4]]) { g.globalAlpha = out * a; g.lineWidth = z * 0.17; g.strokeStyle = '#5a2a00'; g.strokeText(s, 0, dy); g.lineWidth = z * 0.07; g.strokeStyle = '#fff3c0'; g.strokeText(s, 0, dy); const q = g.createLinearGradient(0, dy - z / 2, 0, dy + z / 2); q.addColorStop(0.1, '#fffde8'); q.addColorStop(0.48, '#ffd84a'); q.addColorStop(0.54, '#e58f0c'); q.addColorStop(0.95, '#ffe58a'); g.fillStyle = q; g.fillText(s, 0, dy); } g.restore();
    g.globalAlpha = out * (r.done ? 1 : 0.75); g.font = '700 15px "Noto Sans TC","Microsoft JhengHei",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 4; g.strokeStyle = 'rgba(60,26,0,.85)'; g.fillStyle = '#ffeeb0'; g.strokeText('轉蛋代幣', pos.x, pos.y + px * 0.78); g.fillText('轉蛋代幣', pos.x, pos.y + px * 0.78); raf(frame);
  }
  raf(frame); return { ms: total, element: c };
}
