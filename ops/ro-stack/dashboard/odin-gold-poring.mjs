// G8L-211 金色波利的外觀：怪群裡竄的一隻金屬金波利（換色盤、光暈、流光），打的時候身上的裂紋與刀痕，砍死時切成的兩片；拉霸怎麼滾、光效分幾級也在這裡。
// 怎麼動、怎麼打在 odin-gold-stage.mjs；金幣、代幣、數字在 odin-gold-show.mjs。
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
// 打的時候再疊一層（同一個遮罩）：越打越多的裂紋、慢慢癒合的刀痕、打中那一下的亮；最後一刀把最後那一格的精靈切成兩片，切面是亮的果凍。
const VS = `#version 300 es
precision highp float; uniform vec2 uRes; uniform vec4 uBox; out vec2 vQ; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); vQ = q; vec2 p = uBox.xy + q * uBox.zw; gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0); }`;
// uLook.x 平常是 1；打的時候倒數就是讓整隻的光（光暈、流光、星光）跟著它暗下去。
// uBody：精靈在 uBox 裡的位置（0～1）；裂紋與兩片：xy＝這塊多大、zw＝精靈多大（格）。uLook：光暈亮度（兩片＝不透明度）、裂紋 0～1、閃亮、刀痕。uCut：刀的法線與離中心多遠（格）。uHalf：這一片移到哪、轉多少、哪一邊
const FS = `#version 300 es
precision highp float; in vec2 vQ; out vec4 o; uniform sampler2D uTex; uniform float uMode, uTime, uSweep, uMirror; uniform vec4 uBody, uLook, uHalf; uniform vec3 uCut;
float h(float n) { return fract(sin(n * 91.7) * 4375.5); }
vec2 seed(ivec2 p) { uint n = uint(p.x) * 1597334677u ^ uint(p.y) * 3812015801u; n = (n ^ (n >> 15u)) * 2246822519u; return vec2(float(n & 65535u), float(n >> 16u)) / 65535.0; }
float crack(vec2 p) { ivec2 c = ivec2(floor(p)); vec2 f = fract(p); float a = 9.0, b = 9.0; for (int j = -1; j < 2; j++) for (int i = -1; i < 2; i++) { ivec2 g = ivec2(i, j); vec2 r = vec2(g) + seed(c + g + 64) - f; float d = dot(r, r); if (d < a) { b = a; a = d; } else b = min(b, d); } return sqrt(b) - sqrt(a); }
float body(vec2 q) { return texture(uTex, vec2(mix(q.x, 1.0 - q.x, uMirror), q.y)).a; }
void main() { vec2 c = vQ * 2.0 - 1.0;
  if (uMode < 0.5) { float r = length(c * vec2(1.0, 1.12)); o = vec4(vec3(1.0, 0.72, 0.22) * exp(-r * r * 3.4) * smoothstep(1.0, 0.6, r) * (0.30 + 0.06 * sin(uTime * 2.6)) * uLook.x, 1.0); return; }
  if (uMode < 1.5) { vec2 q = (vQ - uBody.xy) / uBody.zw; if (min(q.x, q.y) < 0.0 || max(q.x, q.y) > 1.0) discard; float a = body(q), s = q.x * 0.87 + q.y * 0.5 - mix(-0.35, 1.7, uSweep); o = vec4(vec3(1.0, 0.98, 0.84) * (exp(-s * s * 130.0) * 0.85 + exp(-(s - 0.15) * (s - 0.15) * 900.0) * 0.55) * a * min(1.0, uLook.x), 1.0); return; }
  if (uMode > 3.5) { vec2 p = (vQ - 0.5) * uBody.xy - uHalf.xy; float cs = cos(uHalf.z), sn = sin(uHalf.z); p = vec2(p.x * cs + p.y * sn, p.y * cs - p.x * sn); vec2 q = p / uBody.zw + 0.5; float d = (dot(p, uCut.xy) - uCut.z) * uHalf.w; if (d < 0.0 || min(q.x, q.y) < 0.0 || max(q.x, q.y) > 1.0) discard;
    vec4 t = texture(uTex, vec2(mix(q.x, 1.0 - q.x, uMirror), q.y)); o = vec4(mix(t.rgb, vec3(1.0, 0.97, 0.70), smoothstep(0.17, 0.02, d) * 0.92), t.a * uLook.x); return; }
  if (uMode > 2.5) { float a = body(vQ); if (a < 0.02) discard; vec2 p = (vQ - 0.5) * uBody.xy; float e = crack(p * 4.6), grow = smoothstep(0.0, 0.3, uLook.y * 1.25 - length(p) * 0.9), beat = 0.85 + 0.15 * sin(uTime * 17.0), d = dot(p, uCut.xy) - uCut.z, along = smoothstep(0.62, 0.25, abs(dot(p, vec2(-uCut.y, uCut.x))));
    o = vec4((vec3(1.0, 0.95, 0.68) * smoothstep(0.05 + 0.07 * uLook.y, 0.0, e) * 1.1 + vec3(1.0, 0.62, 0.14) * exp(-e * 7.0) * 0.55) * grow * beat * a + vec3(1.0, 0.98, 0.86) * (exp(-d * d * 1500.0) * 1.2 + exp(-d * d * 130.0) * 0.45) * along * uLook.w * a + vec3(1.0, 0.86, 0.5) * uLook.z * a, 1.0); return; }
  vec3 col = vec3(0.0); for (int i = 0; i < 5; i++) { float f = float(i), t = uTime * 0.62 + h(f + 1.0), k = floor(t), p = fract(t); vec2 at = vec2(h(k * 3.1 + f * 7.0) - 0.5, h(k * 5.3 + f * 11.0) - 0.62) * 1.5, v = c - at; float z = sin(3.14159 * p) * mix(0.5, 1.0, h(f + k)); vec2 w = abs(v) / max(z, 0.02); float star = exp(-w.x * 60.0) * exp(-w.y * 9.0) + exp(-w.y * 60.0) * exp(-w.x * 9.0) + 0.5 * exp(-dot(w, w) * 900.0); col += vec3(1.0, 0.98, 0.82) * star * z; } o = vec4(min(col, 1.0) * smoothstep(1.0, 0.85, max(abs(c.x), abs(c.y))) * min(1.0, uLook.x), 1.0); }`;
export const HALF_MS = 620; // 兩片從切開到淡掉
// env：gl()、createProgram（Legacy WebGL.createShaderProgram）、SpriteRenderer、Damage、now；at(entity) → { x, y, cell }（css px）；size() → { w, h }；clock()：慢動作時走得慢的鐘（兩片用）
export function installGoldGlow({ gl: context, createProgram, SpriteRenderer, Damage, at, size, now = () => performance.now(), clock = now }) {
  let gl = null, P = null, vao = null, target = null, layer = null, base = null, half = null, front = false; const render = Damage.render, look = { dim: 1, crack: 0, flash: 0, scar: 0, nx: 0, ny: 1, off: 0, plain: false }, seen = { x: 0, y: 0, w: 0, h: 0, cell: 0 };
  Damage.render = function (...a) { if (target || half) try { draw(); } catch (error) { console.error('[gold]', error); target = half = null; } return render.apply(this, a); };
  const quad = (mode, x, y, w, h, t, extra = {}) => { const u = P.uniform, b = size(); gl.uniform2f(u.uRes, b.w, b.h); gl.uniform4f(u.uBox, x, y, w, h); gl.uniform1f(u.uMode, mode); gl.uniform1f(u.uTime, t); gl.uniform1f(u.uSweep, extra.sweep ?? 0); gl.uniform1f(u.uMirror, extra.mirror ? 1 : 0); gl.uniform4f(u.uBody, ...(extra.body ?? [0, 0, 1, 1])); gl.uniform4f(u.uLook, extra.alpha ?? look.dim, look.crack, look.flash, look.scar); gl.uniform3f(u.uCut, look.nx, look.ny, look.off); gl.uniform4f(u.uHalf, ...(extra.half ?? [0, 0, 0, 1])); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  function prepare() { if (gl === context()) return; gl = context(); P = createProgram(gl, VS, FS); vao = gl.createVertexArray(); } // 瀏覽器收回 WebGL 之後換了一個新的：重做
  function draw() {
    const live = target && target.effectColor?.[3] > 0 ? at(target) : null; if (!live && !half) return; prepare();
    const t = now() / 1000, depth = gl.isEnabled(gl.DEPTH_TEST); gl.bindVertexArray(vao); gl.useProgram(P); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(P.uniform.uTex, 0);
    if (live) {
      const p = live, c = p.cell, kx = c * target.xSize / 175, ky = c * target.ySize / 175, mirror = layer?.w < 0; // 一個精靈像素＝xSize/175 格（原廠 5）
      quad(0, p.x - c * 1.5, p.y - c * 2.1, c * 3, c * 3, t); const sweep = (t % 2.6) / 0.62;
      if (layer && !look.plain) { // plain：只留光暈與星光（爆開之後身體是好幾塊，流光不能照著其中一塊掃）
        const w = Math.abs(layer.w) * kx, h = layer.h * ky, x = p.x + layer.x * kx, y = p.y + layer.y * ky; Object.assign(seen, { x, y, w, h, cell: c }); gl.bindTexture(gl.TEXTURE_2D, layer.texture);
        if (sweep < 1) quad(1, x - w / 2, y - h / 2, w, h, t, { sweep, mirror });
        if (look.crack > 0 || look.flash > 0.01 || look.scar > 0.01) quad(3, x - w / 2, y - h / 2, w, h, t, { mirror, body: [w / c, h / c, 0, 0] });
      }
      quad(2, p.x - c * 1.6, p.y - c * 2.3, c * 3.2, c * 3.2, t);
    }
    if (half) drawHalves(t);
    gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, null); gl.useProgram(null); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); if (depth) gl.enable(gl.DEPTH_TEST);
  }
  function drawHalves(t) {
    const k = (clock() - half.t) / HALF_MS; if (k >= 1) { half = null; return; } const p = at(half), c = p.cell, S = 5, open = 1 - (1 - k) ** 2; // 每片畫在 5 格見方的框裡
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.bindTexture(gl.TEXTURE_2D, half.texture);
    for (const side of [-1, 1]) quad(4, p.x + half.x * c - S / 2 * c, p.y + half.y * c - S / 2 * c, S * c, S * c, t, { mirror: half.mirror, body: [S, S, half.w, half.h], alpha: Math.min(1, (1 - k) * 2.6), half: [look.nx * side * (0.05 + 0.85 * open), look.ny * side * (0.05 + 0.85 * open) + 1.5 * k * k, side * 0.75 * k * (look.nx < 0 ? -1 : 1), side] });
  }
  return { // on(entity)：這隻發光；null＝不發。每幀身體那一層的位置從它自己的 renderLayer 抄（EntityRender.js:1066 的算式：寬高×倍率、pos 相加）
    on(entity) { if (target === entity) return; if (target) target.renderLayer = base; target = entity; layer = null; front = false; seen.w = 0; Object.assign(look, { dim: 1, crack: 0, flash: 0, scar: 0, plain: false }); if (!entity) return; base = entity.renderLayer; const own = base; // 原廠的 renderLayer 是掛在每隻身上的：換掉要還原，不能刪
      entity.renderLayer = function (l, spr, pal, scale, pos, type, one) { if (type === 'body' && l.index >= 0) { const f = spr.frames[l.index + (l.spr_type === 1 ? spr.old_rgba_index : 0)]; if (f) layer = { texture: f.texture, w: f.width * l.scale[0] * scale * (l.is_mirror ? -1 : 1), h: f.height * l.scale[1] * scale, x: l.pos[0] + pos[0], y: l.pos[1] + pos[1] }; } const paint = () => own.call(this, l, spr, pal, scale, pos, type, one); if (!front || type !== 'body') return paint();
        // 畫在所有怪的前面，但寫下牠自己的深度：景深照牠的遠近算，不會跟著前面那隻怪一起糊掉
        SpriteRenderer.flushBatch(); gl.depthFunc(gl.ALWAYS); try { SpriteRenderer.runWithDepth(true, true, false, paint); SpriteRenderer.flushBatch(); } finally { gl.depthFunc(gl.LEQUAL); } };
      let depth = entity.depth; Object.defineProperty(entity, 'depth', { configurable: true, enumerable: true, get: () => (front ? -1 : depth), set(v) { depth = v; } }); }, // 排序由遠到近（EntityManager.js:304 sort）：front 時最後畫
    front(on) { front = on; }, // 正在打牠，或畫面被貼著鏡頭的怪整個糊住：畫在所有怪的前面，不被擋住
    target: () => target, look, prepare,
    box: () => (seen.w > 0 ? seen : null), // 上一格畫在哪（中心、大小，css px）
    // 最後一刀：從現在這一格切成兩片（nx, ny 刀的法線；off 離中心幾格）。之後把牠藏起來，兩片自己飛開、淡掉
    split(nx, ny, off) { if (!layer || !target || !seen.w) return false; Object.assign(look, { nx, ny, off }); const c = seen.cell, p = at(target); half = { position: [...target.position], texture: layer.texture, mirror: layer.w < 0, x: (seen.x - p.x) / c, y: (seen.y - p.y) / c, w: seen.w / c, h: seen.h / c, t: clock() }; return true; },
    clear() { half = null; this.on(null); },
  };
}
