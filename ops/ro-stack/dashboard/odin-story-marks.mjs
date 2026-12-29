// G8L-211 頭上的驚嘆號（使用者 12/30）：主線、支線各一種顏色也各一種形狀；玩家走近才淡入，走遠、問完就淡出，同時最多幾個。
// 誰有記號由伺服器說（E:/codex-task-data/g211-story-game/接口.md 的 marks），這裡只畫。沒有記號要畫的那幾格一個顯示卡指令都不送。
// 畫法：全部人共用一張小圖、一次畫完；排在一格的最後（後製、鏡頭水珠之後），所以夜裡不變暗、雨天不糊。每 PICK 毫秒才重挑一次人，每格只算挑中那幾位的頭頂在畫面哪裡。
import { keepGl } from './odin-hunt-panes.mjs';

export const MARK = Object.freeze({ most: 4, near: 10, far: 12, pick: 250, fade: 260, gap: 5, size: [27, 40], bob: [1900, 1.6] }); // near 走進幾格出現、far 走出幾格才收（中間不閃）；gap 離頭頂幾 css 點；size 最小、最大幾 css 點；bob 上下漂的週期與幅度
export const KINDS = Object.freeze({ main: 0, side: 1 });
const CELL = 128, PER = 35; // 圖上一格幾點；RO 精靈 35 點＝一格

// 現在該亮的人：people [{ id, kind, x, y }]；had：上一次亮著的編號。主線先、近的先
export function pickMarks(people, me, had = new Set(), rule = MARK) {
  const L = []; for (const p of people) { const d = Math.max(Math.abs(p.x - me[0]), Math.abs(p.y - me[1])); if (d <= (had.has(p.id) ? rule.far : rule.near) && Object.hasOwn(KINDS, p.kind)) L.push({ ...p, d }); }
  return L.toSorted((a, b) => KINDS[a.kind] - KINDS[b.kind] || a.d - b.d).slice(0, rule.most);
}
// 伺服器送來的一份 marks 併進手上的（all：整份換掉；null：熄掉）
export function mergeMarks(now, marks) {
  const next = marks.all || now?.map !== marks.map ? {} : { ...now.on }; for (const [id, kind] of Object.entries(marks.on ?? {})) { if (Object.hasOwn(KINDS, kind ?? '')) next[id] = kind; else delete next[id]; } return { map: marks.map, on: next };
}
// 站著的人：「地圖:外觀:x,y」（外觀是 ? 時只比座標）→ 座標對人。回「x,y」→ [外觀, 編號, 種類]
export function standingMarks({ map, on }) {
  const at = new Map(); for (const [id, kind] of Object.entries(on)) { const [m, cls, xy] = id.split(':'); if (m === map && xy) { if (!at.has(xy)) at.set(xy, []); at.get(xy).push([cls, id, kind]); } } return at;
}

// ---- 圖：左主線、右支線
const VS = `#version 300 es
uniform vec4 uAt[${MARK.most}]; uniform vec2 uHow[${MARK.most}]; out vec2 v; out float a;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); vec4 p = uAt[gl_InstanceID]; v = vec2((q.x + uHow[gl_InstanceID].x) * 0.5, 1.0 - q.y); a = uHow[gl_InstanceID].y; gl_Position = vec4(p.xy + (q - vec2(0.5, 0.0)) * p.zw, 0.0, 1.0); }`;
const FS = `#version 300 es
precision mediump float; uniform sampler2D uTex; in vec2 v; in float a; out vec4 o;
void main() { o = texture(uTex, v) * a; }`;

// deps：Legacy 的 { EntityManager, Camera, Session, Altitude }；map() → 現在畫著哪張圖；walker(編號) → 會走動的那一位現在的實體編號；body(實體) → 他的 [圖檔, 動作檔]（量頭頂多高）；picture() → { width, height, data }（Promise，左右各一格）
export function createStoryMarks({ EntityManager, Camera, Session, Altitude, map = () => null, walker = () => null, body = () => null, picture, track = null, calm = () => false, now = () => performance.now(), hidden = () => false, warn = (...a) => globalThis.console?.warn?.(...a) }) {
  let marks = null, here = null, at = null, movers = [], live = [], had = new Set(), due = 0, last = 0, gpu = null, art = null, asked = false, broken = false; const tall = new Map(); const pos = new Float32Array(MARK.most * 4), how = new Float32Array(MARK.most * 2);
  function high(e) { // 頭頂離腳底幾格：站著那一格圖的最上緣
    const key = e._job; if (tall.has(key)) return tall.get(key); const [spr, act] = body(e) ?? []; if (!spr?.frames || !act) return 2.2;
    let top = 0; for (const l of act.actions?.[0]?.animations?.[0]?.layers ?? []) { const f = l.index < 0 ? null : spr.frames[l.index + (l.spr_type === 1 && spr.rgba_index !== 0 ? spr.old_rgba_index : 0)]; if (f?.height > 0) top = Math.max(top, f.height * Math.abs(l.scale[1]) / 2 - l.pos[1]); }
    const cells = top > 0 ? top / PER : 2.2; tall.set(key, cells); return cells;
  }
  function people() {
    const L = []; EntityManager.forEach(e => { const list = at.get(`${Math.round(e.position[0])},${Math.round(e.position[1])}`); if (!list || e.objecttype === e.constructor.TYPE_PC) return; for (const [cls, id, kind] of list) if (cls === '?' || Number(cls) === Number(e._job)) L.push({ id, kind, gid: e.GID, x: e.position[0], y: e.position[1] }); });
    for (const [id, kind] of movers) { const gid = walker(id), e = gid && EntityManager.get(gid); if (e) L.push({ id, kind, gid, x: e.position[0], y: e.position[1] }); }
    return L;
  }
  function choose(t) {
    due = t + MARK.pick; const me = Session.Entity?.position, want = marks?.map === here && me && !hidden() ? pickMarks(people(), me, had) : []; had = new Set(want.map(w => w.id));
    for (const w of want) { const m = live.find(m => m.id === w.id); if (m) Object.assign(m, { kind: w.kind, gid: w.gid }); else live.push({ ...w, a: 0 }); }
    if (want.length && !asked) { asked = true; Promise.resolve().then(picture).then(p => { art = p; }).catch(error => { broken = true; warn('Story marks unavailable', error); }); }
  }
  function make(g) {
    const p = g.createProgram(); for (const [k, s] of [[g.VERTEX_SHADER, VS], [g.FRAGMENT_SHADER, FS]]) { const x = g.createShader(k); g.shaderSource(x, s); g.compileShader(x); g.attachShader(p, x); } g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(`story marks: ${g.getProgramInfoLog(p)}`);
    const tex = g.createTexture(); g.bindTexture(g.TEXTURE_2D, tex); const flip = g.getParameter(g.UNPACK_FLIP_Y_WEBGL), mul = g.getParameter(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, art.width, art.height, 0, g.RGBA, g.UNSIGNED_BYTE, art.data); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, flip); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, mul);
    g.generateMipmap(g.TEXTURE_2D); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR); for (const k of ['TEXTURE_WRAP_S', 'TEXTURE_WRAP_T']) g.texParameteri(g.TEXTURE_2D, g[k], g.CLAMP_TO_EDGE);
    return { p, tex, vao: g.createVertexArray(), u: Object.fromEntries(['uAt', 'uHow', 'uTex'].map(n => [n, g.getUniformLocation(p, n)])) };
  }
  // 這一位的記號底部在畫面哪裡、多大（畫面座標 -1～1）；在畫面外、鏡頭後面回 false
  function place(m, t, W, H, n) {
    const e = EntityManager.get(m.gid); if (!e || !(e.position?.length > 1)) return false;
    const { modelView: v, projection: p } = Camera, X = e.position[0] + 0.5, Y = -(e.position[2] ?? Altitude.getCellHeight(e.position[0], e.position[1])), Z = e.position[1] + 0.5;
    const a = v[0] * X + v[4] * Y + v[8] * Z + v[12], b = v[1] * X + v[5] * Y + v[9] * Z + v[13] + high(e) * (e.ySize ?? 5) / 5, c = v[2] * X + v[6] * Y + v[10] * Z + v[14], w = p[3] * a + p[7] * b + p[11] * c + p[15]; if (!(w > 0)) return false;
    const x = (p[0] * a + p[4] * b + p[8] * c + p[12]) / w, y = (p[1] * a + p[5] * b + p[9] * c + p[13]) / w; if (Math.abs(x) > 1.1 || y > 1.05 || y < -1.1) return false;
    const cell = Math.abs(p[0]) / w / 2 * W, size = Math.min(MARK.size[1], Math.max(MARK.size[0], cell * 0.9)), up = MARK.gap + (calm() ? 0 : MARK.bob[1] * Math.sin((t + m.x * 173 + m.y * 91) / MARK.bob[0] * 2 * Math.PI)), pop = 0.7 + 0.3 * m.a, s = size * pop;
    pos.set([x, y + 2 * up / H, 2 * s / W, 2 * s / H], n * 4); how.set([KINDS[m.kind], m.a * (e.effectColor?.[3] ?? 1)], n * 2); return true;
  }
  return {
    set(next) { marks = next && Object.keys(next.on).length ? next : null; at = marks ? standingMarks(marks) : null; movers = marks ? Object.entries(marks.on).filter(([id]) => !id.includes(':')) : []; due = 0; },
    draw(g) { // 一格的最後叫一次
      if (broken || (!marks && !live.length)) return; const spot = map(); if (spot !== here) { here = spot; live = []; had = new Set(); due = 0; } // 換圖：上一張的當下全收
      const t = now(), gap = Math.min(100, t - last); last = t; if (t >= due) choose(t); if (!live.length || !art || g.isContextLost()) return;
      for (const m of live) m.a = Math.min(1, Math.max(0, m.a + (had.has(m.id) ? gap : -gap) / MARK.fade)); live = live.filter(m => m.a > 0 || had.has(m.id));
      const k = g.canvas.clientWidth > 0 ? g.canvas.width / g.canvas.clientWidth : globalThis.devicePixelRatio || 1, W = g.drawingBufferWidth, H = g.drawingBufferHeight; let n = 0; for (const m of live) if (n < MARK.most && m.a > 0 && place(m, t, W / k, H / k, n)) n++; if (!n) return;
      try { keepGl(g, track, () => { gpu ??= make(g); g.bindVertexArray(gpu.vao); g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, W, H); g.useProgram(gpu.p); g.bindTexture(g.TEXTURE_2D, gpu.tex); g.uniform1i(gpu.u.uTex, 0); g.uniform4fv(gpu.u.uAt, pos); g.uniform2fv(gpu.u.uHow, how); g.enable(g.BLEND); g.blendFuncSeparate(g.ONE, g.ONE_MINUS_SRC_ALPHA, g.ZERO, g.ONE); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, n); }); }
      catch (error) { broken = true; warn('Story marks', error); }
    },
    lost() { gpu = null; },
    diagnostics: () => ({ marks: marks ? Object.keys(marks.on).length : 0, shown: live.map(m => ({ id: m.id, kind: m.kind, a: m.a })), broken }),
  };
}

// ---- 三種樣式（左主線、右支線）。sprites：chat-emotes.mjs loadSprites()（原廠表情圖，甲用）
const star = (c, x, y, r, k) => { c.beginPath(); for (let i = 0; i < 8; i++) { const q = i * Math.PI / 4 - Math.PI / 2, s = i % 2 ? r * k : r; c[i ? 'lineTo' : 'moveTo'](x + Math.cos(q) * s, y + Math.sin(q) * s); } c.closePath(); };
const bar = (c, x, y, w0, w1, h) => { const r0 = w0 / 2, r1 = w1 / 2; c.beginPath(); c.arc(x, y + r0, r0, Math.PI, 0); c.lineTo(x + r1, y + h - r1); c.arc(x, y + h - r1, r1, 0, Math.PI); c.closePath(); };
const shine = (c, y0, y1, ...s) => { const g = c.createLinearGradient(0, y0, 0, y1); s.forEach((v, i) => g.addColorStop(i / (s.length - 1), v)); return g; };
const GOLD = ['#fffbe0', '#ffd94a', '#f09a0c'], SKY = ['#f2fcff', '#74d3ff', '#1c8df0'], DARK = { main: '#5a2c00', side: '#06305f' };
function stroke(c, w, ink) { c.lineJoin = 'round'; c.lineWidth = w; c.strokeStyle = ink; c.stroke(); }
export const STYLES = Object.freeze({
  vendor(c, kind, sprites) { // 甲 原廠任務泡泡：主線＝泡泡＋「!」，支線＝只有「!」
    const { spr } = sprites.emotion, [bubble, stick, dot] = [225, 226, 227].map(i => spr.getCanvasFromFrame(i)), k = 3; c.imageSmoothingEnabled = false;
    const put = (img, x, y) => c.drawImage(img, Math.round(64 + x * k - img.width * k / 2), Math.round(74 + y * k - img.height * k / 2), img.width * k, img.height * k);
    if (kind === 'main') { put(bubble, 0, 6); put(stick, 0, -6); put(dot, 1, 7); } else { put(stick, 0, 0); put(dot, 1, 13); }
    const d = c.getImageData(0, 0, CELL, CELL), px = d.data, ramp = kind === 'main' ? [[92, 44, 0], [255, 182, 20], [255, 250, 214]] : [[6, 40, 92], [52, 164, 255], [236, 250, 255]]; // 照明暗換色，形狀和立體感不動
    for (let i = 0; i < px.length; i += 4) if (px[i + 3]) { const l = (px[i] * 0.45 + px[i + 1] * 0.4 + px[i + 2] * 0.15) / 255, [a, b, q] = l < 0.45 ? [ramp[0], ramp[1], l / 0.45] : [ramp[1], ramp[2], (l - 0.45) / 0.55]; for (let j = 0; j < 3; j++) px[i + j] = a[j] + (b[j] - a[j]) * q; }
    c.putImageData(d, 0, 0);
  },
  crest(c, kind) { // 乙 玻璃徽章：主線＝菱形、支線＝圓泡
    const main = kind === 'main', ink = DARK[kind], S = main ? GOLD : SKY; const shape = r => { c.beginPath(); if (main) { c.save(); c.translate(64, 62); c.rotate(Math.PI / 4); c.roundRect(-r, -r, 2 * r, 2 * r, r * 0.34); c.restore(); } else { c.arc(64, 58, r * 1.12, Math.PI * 0.62, Math.PI * 2.38); c.lineTo(64, 58 + r * 1.62); c.closePath(); } };
    c.shadowColor = main ? 'rgb(255 190 40 / 80%)' : 'rgb(80 190 255 / 80%)'; c.shadowBlur = 12; shape(39); stroke(c, 9, ink); c.shadowBlur = 0; shape(39); c.fillStyle = shine(c, 14, 112, ...S); c.fill(); shape(33); stroke(c, 3, 'rgb(255 255 255 / 85%)');
    c.save(); shape(33); c.clip(); c.fillStyle = 'rgb(255 255 255 / 34%)'; c.beginPath(); c.ellipse(64, 26, 46, 26, 0, 0, 7); c.fill(); c.restore();
    const y = main ? 32 : 30; bar(c, 64, y, 17, 9, 36); stroke(c, 7, ink); c.fillStyle = '#fff'; c.fill(); c.beginPath(); c.arc(64, y + 50, 7.5, 0, 7); stroke(c, 7, ink); c.fill();
  },
  glow(c, kind) { // 丙 光字：主線＝粗「!」下面一顆星、支線＝細「!」外面一圈環
    const main = kind === 'main', ink = DARK[kind], S = main ? GOLD : SKY; c.shadowColor = main ? 'rgb(255 180 20 / 95%)' : 'rgb(70 180 255 / 95%)'; c.shadowBlur = 14;
    if (main) { bar(c, 64, 8, 34, 15, 72); stroke(c, 10, ink); star(c, 64, 102, 23, 0.46); stroke(c, 10, ink); c.shadowBlur = 0; bar(c, 64, 8, 34, 15, 72); c.fillStyle = shine(c, 8, 80, ...S); c.fill(); star(c, 64, 102, 23, 0.46); c.fillStyle = shine(c, 80, 124, ...S); c.fill(); c.fillStyle = 'rgb(255 255 255 / 75%)'; bar(c, 57, 15, 7, 4, 40); c.fill(); }
    else { c.beginPath(); c.arc(64, 64, 47, 0, 7); stroke(c, 14, ink); c.shadowBlur = 0; c.beginPath(); c.arc(64, 64, 47, 0, 7); stroke(c, 7, shine(c, 16, 112, ...S)); bar(c, 64, 30, 19, 9, 42); stroke(c, 9, ink); c.fillStyle = shine(c, 30, 72, ...S); c.fill(); c.beginPath(); c.arc(64, 88, 8.5, 0, 7); stroke(c, 9, ink); c.fillStyle = '#74d3ff'; c.fill(); }
  },
});
export async function markPicture(style = 'crest', { sprites = null, doc = document } = {}) {
  const got = style === 'vendor' ? await sprites() : null, all = new Uint8Array(CELL * 2 * CELL * 4);
  for (const [kind, k] of Object.entries(KINDS)) { const e = doc.createElement('canvas'); e.width = e.height = CELL; const c = e.getContext('2d', { willReadFrequently: true }); STYLES[style](c, kind, got); const px = c.getImageData(0, 0, CELL, CELL).data;
    for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) { const s = (y * CELL + x) * 4, o = (y * CELL * 2 + k * CELL + x) * 4, a = px[s + 3] / 255; for (let j = 0; j < 3; j++) all[o + j] = px[s + j] * a; all[o + 3] = px[s + 3]; } } // 先乘好透明度，縮小時邊上不發黑
  return { width: CELL * 2, height: CELL, data: all };
}
