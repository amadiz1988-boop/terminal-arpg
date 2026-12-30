// G8L-211 頭上的驚嘆號（使用者 12/30）：就是遊戲原本那顆「!」表情，只染色——主線金、支線天藍；玩家走近照原本的動作冒出來，停在那一格，走遠、問完就淡出，同時最多幾個。位置和大小照原廠表情（EntityAttachments.js head、SpriteRenderer.vs）。
// 誰有記號由伺服器說（E:/codex-task-data/g211-story-game/接口.md 的 marks），這裡只畫。沒有記號要畫的那幾格一個顯示卡指令都不送。
// 畫法：全部人共用一張小圖、一次畫完；排在一格的最後（後製、鏡頭水珠之後），所以夜裡不變暗、雨天不糊。每 PICK 毫秒才重挑一次人，每格只算挑中那幾位的泡泡在畫面哪裡。
import { keepGl } from './odin-hunt-panes.mjs';

export const MARK = Object.freeze({ most: 4, near: 7, far: 9, pick: 250, fade: 260 }); // near 走進幾格出現、far 走出幾格才收（中間不閃）
export const KINDS = Object.freeze({ main: 0, side: 1 });
const PER = 35, HEAD = 100, ZOOM = 3; // RO 精靈 35 點＝一格；表情掛在腳上方幾點；圖放大幾倍存（貼近看才利）
const BOX = Object.freeze({ x: -25, y: -29, w: 32, h: 36 }); // 整段動作都在這個框裡（以表情掛點為原點，往下為正）

// 現在該亮的人：people [{ id, kind, x, y }]；had：上一次亮著的編號。主線先、近的先
export function pickMarks(people, me, had = new Set(), rule = MARK) {
  const L = []; for (const p of people) { const d = Math.max(Math.abs(p.x - me[0]), Math.abs(p.y - me[1])); if (d <= (had.has(p.id) ? rule.far : rule.near) && Object.hasOwn(KINDS, p.kind)) L.push({ ...p, d }); }
  return L.toSorted((a, b) => KINDS[a.kind] - KINDS[b.kind] || a.d - b.d).slice(0, rule.most);
}
// 伺服器送來的一份 marks 併進手上的（all：整份換掉；null：熄掉）。first：每個人開場那句的錄音，一樣併
export function mergeMarks(now, marks) {
  const fresh = marks.all || now?.map !== marks.map, next = fresh ? {} : { ...now.on }, first = Object.fromEntries(Object.entries({ ...(fresh ? {} : now.first), ...marks.first }).filter(([, url]) => url)); for (const [id, kind] of Object.entries(marks.on ?? {})) { if (Object.hasOwn(KINDS, kind ?? '')) next[id] = kind; else delete next[id]; } const go = Object.hasOwn(marks, 'go') ? marks.go : fresh ? null : now?.go ?? null; return { map: marks.map, on: next, ...(Object.keys(first).length && { first }), ...(go && { go }) }; // go：小地圖主線下一位那一個點
}
// 站著的人：「地圖:外觀:x,y」（外觀是 ? 時只比座標）→ 座標對人。回「x,y」→ [外觀, 編號, 種類]
export function standingMarks({ map, on }) {
  const at = new Map(); for (const [id, kind] of Object.entries(on)) { const [m, cls, xy] = id.split(':'); if (m === map && xy) { if (!at.has(xy)) at.set(xy, []); at.get(xy).push([cls, id, kind]); } } return at;
}

// ---- 圖：直排一種顏色一列，橫排是冒出來的每一格，最後一格就是停著的樣子
const VS = `#version 300 es
uniform vec4 uAt[${MARK.most}]; uniform vec3 uHow[${MARK.most}]; uniform vec2 uGrid; out vec2 v; out float a;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); vec4 p = uAt[gl_InstanceID]; vec3 h = uHow[gl_InstanceID]; v = (h.xy + vec2(q.x, 1.0 - q.y)) / uGrid; a = h.z; gl_Position = vec4(p.xy + q * p.zw, 0.0, 1.0); }`;
const FS = `#version 300 es
precision mediump float; uniform sampler2D uTex; in vec2 v; in float a; out vec4 o;
void main() { o = texture(uTex, v) * a; }`;

// deps：Legacy 的 { EntityManager, Camera, Session, Altitude }；map() → 現在畫著哪張圖；walker(編號) → 會走動的那一位現在的實體編號；picture() → { width, height, data, steps, delay }（Promise，markPicture）
export function createStoryMarks({ EntityManager, Camera, Session, Altitude, map = () => null, walker = () => null, picture, track = null, calm = () => false, now = () => performance.now(), hidden = () => false, warn = (...a) => globalThis.console?.warn?.(...a) }) {
  let marks = null, here = null, at = null, movers = [], live = [], had = new Set(), due = 0, last = 0, gpu = null, art = null, asked = false, broken = false; const pos = new Float32Array(MARK.most * 4), how = new Float32Array(MARK.most * 3);
  function people() {
    const L = []; EntityManager.forEach(e => { const list = at.get(`${Math.round(e.position[0])},${Math.round(e.position[1])}`); if (!list || e.objecttype === e.constructor.TYPE_PC) return; for (const [cls, id, kind] of list) if (cls === '?' || Number(cls) === Number(e._job)) L.push({ id, kind, gid: e.GID, x: e.position[0], y: e.position[1] }); });
    for (const [id, kind] of movers) { const gid = walker(id), e = gid && EntityManager.get(gid); if (e) L.push({ id, kind, gid, x: e.position[0], y: e.position[1] }); }
    return L;
  }
  function choose(t) {
    due = t + MARK.pick; const me = Session.Entity?.position, want = marks?.map === here && me && !hidden() ? pickMarks(people(), me, had) : []; had = new Set(want.map(w => w.id));
    for (const w of want) { const m = live.find(m => m.id === w.id); if (m) Object.assign(m, { kind: w.kind, gid: w.gid }); else live.push({ ...w, a: 0, born: null }); }
    if (want.length && !asked) { asked = true; Promise.resolve().then(picture).then(p => { art = p; }).catch(error => { broken = true; warn('Story marks unavailable', error); }); }
  }
  function make(g) {
    const p = g.createProgram(); for (const [k, s] of [[g.VERTEX_SHADER, VS], [g.FRAGMENT_SHADER, FS]]) { const x = g.createShader(k); g.shaderSource(x, s); g.compileShader(x); g.attachShader(p, x); } g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(`story marks: ${g.getProgramInfoLog(p)}`);
    const tex = g.createTexture(); g.bindTexture(g.TEXTURE_2D, tex); const flip = g.getParameter(g.UNPACK_FLIP_Y_WEBGL), mul = g.getParameter(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, art.width, art.height, 0, g.RGBA, g.UNSIGNED_BYTE, art.data); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, flip); g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, mul);
    g.generateMipmap(g.TEXTURE_2D); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR); for (const k of ['TEXTURE_WRAP_S', 'TEXTURE_WRAP_T']) g.texParameteri(g.TEXTURE_2D, g[k], g.CLAMP_TO_EDGE);
    return { p, tex, vao: g.createVertexArray(), u: Object.fromEntries(['uAt', 'uHow', 'uTex', 'uGrid'].map(n => [n, g.getUniformLocation(p, n)])) };
  }
  // 這一位的泡泡在畫面哪裡、多大（畫面座標 -1～1，左下角起算）；在畫面外、鏡頭後面回 false
  function place(m, t, n) {
    const e = EntityManager.get(m.gid); if (!e || !(e.position?.length > 1)) return false;
    const { modelView: v, projection: p } = Camera, X = e.position[0] + 0.5, Y = -0.2 - (e.position[2] ?? Altitude.getCellHeight(e.position[0], e.position[1])), /* 0.2：原廠畫人時墊高的（EntityRender.js） */ Z = e.position[1] + 0.5, sx = (e.xSize ?? 5) / 5 / PER, sy = (e.ySize ?? 5) / 5 / PER;
    const a = v[0] * X + v[4] * Y + v[8] * Z + v[12] + BOX.x * sx, b = v[1] * X + v[5] * Y + v[9] * Z + v[13] + (HEAD - BOX.y - BOX.h) * sy, c = v[2] * X + v[6] * Y + v[10] * Z + v[14], w = p[3] * a + p[7] * b + p[11] * c + p[15]; if (!(w > 0)) return false;
    const x = (p[0] * a + p[4] * b + p[8] * c + p[12]) / w, y = (p[1] * a + p[5] * b + p[9] * c + p[13]) / w, W = p[0] * BOX.w * sx / w, H = p[5] * BOX.h * sy / w; if (x > 1 || y > 1 || x + W < -1 || y + H < -1) return false;
    m.born ??= t; pos.set([x, y, W, H], n * 4); how.set([calm() ? art.steps - 1 : Math.min(art.steps - 1, Math.floor((t - m.born) / art.delay)), KINDS[m.kind], m.a * (e.effectColor?.[3] ?? 1)], n * 3); return true;
  }
  return {
    set(next) { marks = next && Object.keys(next.on).length ? next : null; at = marks ? standingMarks(marks) : null; movers = marks ? Object.entries(marks.on).filter(([id]) => !id.includes(':')) : []; due = 0; },
    draw(g) { // 一格的最後叫一次
      if (broken || (!marks && !live.length)) return; const spot = map(); if (spot !== here) { here = spot; live = []; had = new Set(); due = 0; } // 換圖：上一張的當下全收
      const t = now(), gap = Math.min(100, t - last); last = t; if (t >= due) choose(t); if (!live.length || !art || g.isContextLost()) return;
      for (const m of live) m.a = had.has(m.id) ? 1 : Math.max(0, m.a - gap / MARK.fade); live = live.filter(m => m.a > 0 || had.has(m.id));
      const W = g.drawingBufferWidth, H = g.drawingBufferHeight; let n = 0; for (const m of live) if (n < MARK.most && m.a > 0 && place(m, t, n)) n++; if (!n) return;
      try { keepGl(g, track, () => { gpu ??= make(g); g.bindVertexArray(gpu.vao); g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, W, H); g.useProgram(gpu.p); g.bindTexture(g.TEXTURE_2D, gpu.tex); g.uniform1i(gpu.u.uTex, 0); g.uniform4fv(gpu.u.uAt, pos); g.uniform3fv(gpu.u.uHow, how); g.uniform2f(gpu.u.uGrid, art.steps, 2); g.enable(g.BLEND); g.blendFuncSeparate(g.ONE, g.ONE_MINUS_SRC_ALPHA, g.ZERO, g.ONE); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, n); }); }
      catch (error) { broken = true; warn('Story marks', error); }
    },
    lost() { gpu = null; },
    diagnostics: () => ({ marks: marks ? Object.keys(marks.on).length : 0, shown: live.map(m => ({ id: m.id, kind: m.kind, a: m.a })), broken }),
  };
}

// ---- 圖從客戶端的表情檔現做（chat-emotes.mjs loadSprites）：「!」是第 0 個動作，前面一段冒出來，後面一段原本會淡掉，我們停在淡掉之前那一格
// 染色：照原圖的明暗換成金、天藍，黑色的「!」不動；邊緣壓深，藍色陰影地上和夜裡都分得出來
const TINT = { main: [[126, 118, 58, 0], [187, 206, 122, 0], [225, 255, 178, 24], [255, 255, 219, 88]], side: [[126, 4, 52, 122], [187, 16, 104, 196], [225, 66, 176, 250], [255, 140, 222, 255]] };
export function tint(px, kind) {
  const T = TINT[kind]; for (let i = 0; i < px.length; i += 4) { const l = (px[i] + px[i + 1] + px[i + 2]) / 3; if (!px[i + 3] || l < 90) continue; let k = 1; while (k < T.length - 1 && l > T[k][0]) k++; const [a, b] = [T[k - 1], T[k]], f = Math.min(1, Math.max(0, (l - a[0]) / (b[0] - a[0]))); for (let j = 0; j < 3; j++) px[i + j] = a[j + 1] + (b[j + 1] - a[j + 1]) * f; } return px;
}
export const poseSteps = animations => { let n = animations.length; while (n > 1 && !(animations[n - 1].layers.every(l => l.color[3] > 0.95))) n--; return n; };
function still({ spr, act }, kind, step, doc) { // 一格：以掛點為原點，把那一格的幾層疊起來
  const e = doc.createElement('canvas'); e.width = BOX.w * ZOOM; e.height = BOX.h * ZOOM; const c = e.getContext('2d', { willReadFrequently: true }); c.imageSmoothingEnabled = false;
  for (const l of act.actions[0].animations[step].layers) { if (l.index < 0) continue; const img = spr.getCanvasFromFrame(l.index), w = img.width * l.scale[0] * ZOOM, h = img.height * l.scale[1] * ZOOM; c.drawImage(img, (l.pos[0] - BOX.x) * ZOOM - w / 2, (l.pos[1] - BOX.y) * ZOOM - h / 2, w, h); }
  const d = c.getImageData(0, 0, e.width, e.height); tint(d.data, kind); c.putImageData(d, 0, 0); return { canvas: e, px: d.data };
}
export async function markPicture({ sprites, doc = document }) {
  const { emotion } = await sprites(), { animations, delay } = emotion.act.actions[0], steps = poseSteps(animations), w = BOX.w * ZOOM, h = BOX.h * ZOOM, all = new Uint8Array(w * steps * h * 2 * 4);
  for (const [kind, k] of Object.entries(KINDS)) for (let n = 0; n < steps; n++) { const { px } = still(emotion, kind, n, doc); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = (y * w + x) * 4, o = ((k * h + y) * w * steps + n * w + x) * 4, a = px[s + 3] / 255; for (let j = 0; j < 3; j++) all[o + j] = px[s + j] * a; all[o + 3] = px[s + 3]; } } // 先乘好透明度，縮小時邊上不發黑
  return { width: w * steps, height: h * 2, data: all, steps, delay };
}
export async function markIcon(kind, { sprites, doc = document }) { const { emotion } = await sprites(); return still(emotion, kind, poseSteps(emotion.act.actions[0].animations) - 1, doc).canvas; } // 手札分頁上的那一顆
