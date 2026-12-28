// G8L-211 角色與怪物每格少算（g211-fps-actors；使用者 12/23：每格的工作量砍一半以上，畫質維持）。
// 原廠（Legacy）每格對場上每一個人、怪、掉落物都從頭做一遍：走路與動作 → 查檔、挑動作圖、排圖層 → 腳下亮度 → 名字血條的位置（Renderer/Entity/EntityRender.js:92 render），
// 在不在畫面裡都一樣；小視窗、漫畫分格那一遍（odin-hunt-stage.mjs second）又全部再來一次，連走路、排序都重做。這裡分三種：
//   畫得到的：照原廠整套做；頭上沒有字也沒有血條的，不算那幾個位置。
//   畫不到的：只走路、推進動作、出聲（聲音記在動作圖裡）、記遠近與身形（導演挑鏡要用）；不排圖層、不算亮度、不碰名字血條。
//   城裡的 NPC 畫不到的（使用者 12/25「看不到就不畫」）：整個睡著，走路、動作、面向、影子、圖都不碰，一格只比一個數字。離畫面幾格就睡多久：鏡頭動了幾格（roam）、會走的居民最快走幾格都先扣掉，扣完才再看一次；最久 5 秒看一次。
//   小視窗、分格那一遍：只畫那顆鏡頭看得到的，遠近照那顆鏡頭排；走路、動作一格只推進一次（先畫的那一遍做，主畫面沿用），不動主畫面的排序。
// 原廠對照：Legacy 自己的剔除（EntityManager.js:352 getCulling、:407 cull）只在省電模式開，量的是離主角幾格，不看鏡頭；整隻跳過，連位置都停住，再入鏡會瞬移、死亡動畫不收尾
//   （上游 #1649 之後補了一部分：b40696b EntityManager.js cull 的 culledToProcess）。我們的鏡頭會貼近、會轉，照鏡頭判斷才準；畫不到的照樣走路、照樣推進動作。
// 看不看得到用實際的圖判斷：每個動作檔把所有動作的每一張圖量一次，記最寬、最高、最低（大隻怪、騎乘、翅膀、揮到最遠的武器都在裡面），主畫面再加影子伸多遠。
// vendor 檔不動：打包時在 EntityRender.js 的 render 裡插三個呼叫（scripts/gen-odin-rbl-bundle.mjs ACTOR_VIEW_SWAPS）；沒裝（installActorView 沒叫過）就完全是原廠。

import { aside, bodyOf, held, later, mark, nextBeat, noteOf, odd, packed, settle } from './odin-actor-still.mjs';

export const KEEP = 256; // 畫不到的玩家每幾格摸一次全部的檔：30 秒沒人用的檔會被清掉（Core/MemoryManager.js _rememberTime），轉回來那一格就少了頭或武器
const PAD = 0.25, f32 = Math.fround; // PAD（格）：原廠把人抬高 0.2 格（EntityRender.js:402）

const frameOf = (spr, l) => (l.index < 0 ? null : spr.frames[l.index + (l.spr_type === 1 ? spr.old_rgba_index : 0)]); // 哪一張圖：同 EntityRender.js:1076-1095
// 一個動作檔的所有圖最寬、往上、往下伸到哪（圖的點）。main：照自己的錨點畫；hang：掛在身體的錨點上（減掉自己的錨點，EntityRender.js:817）；hook：自己的錨點離腳底多遠；loud：有沒有帶聲音
export function measure(spr, act) {
  const s = { main: [0, 0, 0], hang: [0, 0, 0], hook: [0, 0, 0], loud: false }, grow = (b, x, y, w, h) => { b[0] = Math.max(b[0], Math.abs(x) + w); b[1] = Math.max(b[1], h - y); b[2] = Math.max(b[2], h + y); };
  for (const action of act.actions) for (const { layers, pos: [p], sound } of action.animations) {
    const hx = p?.x ?? 0, hy = p?.y ?? 0; grow(s.hook, hx, hy, 0, 0); if (act.sounds[sound]) s.loud = true;
    for (const l of layers) {
      const f = frameOf(spr, l); if (!f) continue; let w = Math.abs(f.width * l.scale[0]) / 2, h = Math.abs(f.height * l.scale[1]) / 2; if (l.angle) w = h = Math.hypot(w, h); // 轉幾度都蓋得住
      grow(s.main, l.pos[0], l.pos[1], w, h); grow(s.hang, l.pos[0] - hx, l.pos[1] - hy, w, h);
    }
  }
  return s;
}
// 投影矩陣 → 視錐的五個面（鏡頭座標、已正規化）：左、右、下、上、鏡頭前面
export function planesOf(P, out = new Float64Array(20)) {
  for (let k = 0; k < 5; k++) {
    for (let j = 0; j < 4; j++) out[k * 4 + j] = P[j * 4 + 3] + (k === 4 ? 0 : P[j * 4 + (k >> 1)] * (k & 1 ? -1 : 1));
    const n = Math.hypot(out[k * 4], out[k * 4 + 1], out[k * 4 + 2]) || 1; for (let j = 0; j < 4; j++) out[k * 4 + j] /= n;
  }
  return out;
}

let L = null, pane = false, on = true, pick = true; // L：Legacy 的物件（installActorView）；pane：正在畫小視窗、分格；pick：這一格有沒有人要用滑鼠外框
let cast = null, beat = 0, ex = 0, ey = 0, ez = 0, far = 0, wide = 0, up = 0, down = 0, disk = 0; // cast：這一格人形影子最長伸多遠（不投影＝null）；其餘是剛剛問的那個人：在哪、多遠、圖往左右、往上、往下最多伸幾格，腳下圓影最多幾格
const planes = new Float64Array(20), stepped = new Set(); // stepped：這一格已經走過路的（先畫了小視窗的那一格、有影子而且在走路的人；特效類的在第二趟才畫，畫完那趟才清：MapRenderer.js:393、404）
const known = new Map(), worn = new WeakMap(); // known：動作檔名 → measure（檔名一樣內容就一樣，清掉重載也不用重量）；worn：玩家 → 身上那幾個檔與大小

function sizeOf(f) { // 還沒載好＝null
  let q = known.get(f.act); if (q) return q;
  const act = L.Client.loadFile(f.act), spr = act && L.Client.loadFile(f.spr); if (!spr) return null;
  known.set(f.act, q = measure(spr, act)); return q;
}
const isPlayer = e => e.objecttype === L.Entity.TYPE_PC || e.objecttype === L.Entity.TYPE_MERC;
// 圖最遠伸到哪（寫進 wide、up、down）。還有檔沒載好回 false：照畫，載檔也是原廠那條路叫的
function span(e) {
  const f = e.files, q = sizeOf(f.shadow); let b; if (!q && !e.hideShadow) return false;
  disk = !q ? 0 : 1.3 * Math.hypot(q.main[0], Math.max(q.main[1], q.main[2])) * f.shadow.size * Math.abs(e.xSize) / 175 + PAD; // 原廠腳下的圓影（EntityRender.js:370，大隻的到 5 倍）；1.3：平放在地上的畫法往遠處拉長這麼多（odin-gfx-glsl.mjs g211Lay）
  if (!isPlayer(e)) { const m = f.body.act && f.body.spr ? sizeOf(f.body) : null; if (!m) return false; b = m.main; } else {
    let w = worn.get(e); if (!w) worn.set(e, w = { parts: [f.body, f.shield, f.robe, f.weapon, f.weapon_effect, f.weapon_trail, f.head, f.accessory, f.accessory2, f.accessory3], names: [], box: null, loud: false }); // 前六個照自己的錨點畫、後四個掛在身體錨點上（EntityRender.js:413-468）
    let same = w.box !== null; for (let i = 0; i < 10; i++) if (w.names[i] !== w.parts[i].act) { w.names[i] = w.parts[i].act; same = false; }
    if (!same) { // 換裝、換職業、還沒載齊
      const main = [0, 0, 0], hang = [0, 0, 0], hook = [0, 0, 0], most = (a, c) => { for (let k = 0; k < 3; k++) a[k] = Math.max(a[k], c[k]); }; w.box = f.body.act && f.body.spr ? main : null; w.loud = false;
      for (const [i, p] of w.parts.entries()) { if (!p.spr || !p.act) continue; const q = sizeOf(p); if (q?.loud && i) w.loud = true; if (!q) w.box = null; else if (i < 6) { most(main, q.main); most(hook, q.hook); } else most(hang, q.hang); }
      for (let k = 0; k < 3; k++) main[k] = Math.max(main[k], hook[k] + hang[k]);
    }
    if (!w.box || w.loud) return false; b = w.box; // 袍子、武器自己帶聲音的（素材約一成）也照原廠：畫不到的只替身體出聲
  }
  wide = Math.abs(b[0] * f.body.size * e.xSize) / 175 + PAD; up = Math.max(0, b[1] * f.body.size * e.ySize) / 175 + PAD; down = Math.max(0, b[2] * f.body.size * e.ySize) / 175 + PAD; return true;
}
// 腳底在鏡頭座標的哪裡（ex、ey、ez；同 SpriteBatch.vs Project：x+0.5、−z、y+0.5）、離鏡頭多遠（far；捨入照 EntityRender.js:154-199 depth，排序才會和原廠一樣）
function place(p, m, P) {
  const x = f32(p[0] + 0.5), y = -p[2], z = f32(p[1] + 0.5);
  ex = f32(m[0] * x + m[4] * y + m[8] * z + m[12]); ey = f32(m[1] * x + m[5] * y + m[9] * z + m[13]); ez = f32(m[2] * x + m[6] * y + m[10] * z + m[14]); far = f32(P[3] * ex + P[7] * ey + P[11] * ez + P[15]);
}
// 圖（永遠正對鏡頭的一片）和影子（腳底往外 round 格的球）離畫面幾格。> 0＝都碰不到
function beyond(round) {
  let body = -1, shade = round > 0 ? -1 : 1e9;
  for (let k = 0; k < 20; k += 4) { const u = planes[k], v = planes[k + 1], d = u * ex + v * ey + planes[k + 2] * ez + planes[k + 3]; body = Math.max(body, -(d + Math.abs(u) * wide + (v > 0 ? v * up : -v * down) + PAD)); shade = Math.max(shade, -(d + round)); }
  return Math.min(body, shade);
}
// 上面那顆球是「往哪個方向倒都算」，影子長的時候把畫面外 5、6 格的人都當成看得到。城裡的 NPC 改問影子真正往哪倒：從腳到影子尖端那一條（粗 thick 格）碰不碰得到
function strip(m, c, thick) {
  const long = Math.min(Math.hypot(c.dx, c.dz) * up, cast.most) / (Math.hypot(c.dx, c.dz) || 1), X = c.dx * long, Z = c.dz * long, tx = m[0] * X + m[8] * Z, ty = m[1] * X + m[9] * Z, tz = m[2] * X + m[10] * Z; let out = -1;
  for (let k = 0; k < 20; k += 4) { const u = planes[k], v = planes[k + 1], q = planes[k + 2]; out = Math.max(out, -(u * ex + v * ey + q * ez + planes[k + 3] + thick + Math.max(0, u * tx + v * ty + q * tz))); }
  return out;
}
// 這個人（剛 ask、place 過）連影子離畫面幾格。影子照身高往外伸，腳下那一圈最多 1 格（odin-actor-shadow.mjs update）
function margin(e, p, m) {
  const out = beyond(Math.max(disk, cast ? Math.hypot(Math.min(cast.reach * up, cast.most), Math.max(wide, 1)) + PAD : 0));
  if (out > 0 || e.objecttype !== L.Entity.TYPE_NPC || cast?.toward === undefined) return out;
  let least = beyond(disk); if (least > 0) for (const c of cast.toward(p)) least = Math.min(least, strip(m, c, Math.max(wide, 1) + 2 * PAD)); return least;
}
const heads = e => e.life.display || e.emblem.display || e.display.display || e.dialog.display || e.cast.display || e.room.display; // 頭上的 DOM（EntityRender.js:202-218）
// 主角自己、身上有別的東西的（附掛圖、殘影、光暈、分身、3D 模型、頭上的字與血條）：一律照原廠整套做。大小量不準，跳過也會留下舊的位置
const extra = e => e === L.Session.Entity || e.attachments.list.length > 0 || odd(e) || heads(e);
// 多大：每 6 格問一次、每個人排在不同格（使用者 12/24 第一原則；odin-actor-still.mjs ASK）。位置、遠近、畫不畫得到、身上有沒有別的東西照樣每格看。false＝還有檔沒載好，或袍子武器自己帶聲音
function ask(e) {
  const s = noteOf(e); if (beat >= s.next) { s.next = later(s, s.next === 0); s.all = !span(e); s.wide = wide; s.up = up; s.down = down; s.disk = disk; }
  wide = s.wide; up = s.up; down = s.down; disk = e.hideShadow ? 0 : s.disk; return !s.all; // 人形影子收掉、換成圓影是當格的事（畫質平衡器）
}

// 畫不到的這一格：原廠 renderEntity、renderElement 裡除了畫以外的事（EntityRender.js:350 換動作、:785-812 動作推進與聲音、:1104-1111 身形、:131 附掛圖那一步＝導演在那裡量身形）
function pulse(e, s, calcAnimation) {
  if (!e.effectColor[3]) return; // 原廠：完全透明的整段不做（EntityRender.js:129）
  const now = Date.now(), b = e.boundingRect; if (!e.hideEntity && isPlayer(e) && beat % KEEP === 0) for (const p of Object.values(e.files)) for (const name of [p.spr, p.act, p.pal]) if (name) L.Client.loadFile(name);
  if (!e.hideEntity && held(e, s, now)) bodyOf(e, s); // 這張動作圖還沒演完：不用再推進（odin-actor-still.mjs）
  else if (!e.hideEntity) {
    const a = e.animation; if (a.save && a.delay < now) e.setAction(a.save); mark(e, s, now);
    const f = e.files.body, act = f.spr && f.act ? L.Client.loadFile(f.act) : null, spr = act && L.Client.loadFile(f.spr);
    if (spr) {
      const action = act.actions[(e.action * 8 + ((L.Camera.direction + e.direction + 8) % 8)) % act.actions.length], id = calcAnimation(e, action, 'body', now - e.animation.tick), { sound, layers } = action.animations[id];
      if (sound > -1) e.sound.play(act.sounds[sound], e.action, id);
      b.x1 = b.y2 = Infinity; b.x2 = b.y1 = -Infinity;
      for (const l of layers) {
        const g = frameOf(spr, l); if (!g) continue; const w = g.originalWidth * l.scale[0] * f.size / 2, h = g.originalHeight * l.scale[1] * f.size / 2;
        b.x1 = Math.min(b.x1, l.pos[0] - w); b.x2 = Math.max(b.x2, l.pos[0] + w); b.y1 = Math.max(b.y1, h - l.pos[1]); b.y2 = Math.min(b.y2, -l.pos[1] - h);
      }
      settle(e, s);
    }
    if (!isPlayer(e) && spr && L.SpriteBatch.active) packed(L.SpriteBatch, spr); // 新來的怪照舊在進場時就排進圖集（已經在裡面的只比一個編號），不留到轉頭看到牠的那一格
  }
  e.attachments.render(now);
}

// ---- 打包時插進 EntityRender.js render 的三個呼叫
export const first = e => !(L?.rest && dozing(e, noteOf(e))) && (stepped.size === 0 || !stepped.has(e)); // 走路、動作這一格還沒推進過
export function step(e) { if (first(e)) { stepped.add(e); e.animations.process(); e.walkProcess(); e.entitiesWalkProcess(); } } // 先走這一格（小視窗、影子都比主畫面的人早畫），等一下畫人就不再走
let inset = -9; // 上次畫小視窗是第幾格（小視窗的鏡頭不一樣，開著就不睡）
// ---- 城裡的 NPC 睡著。roam：鏡頭從開始到現在最多動了幾格；s.doze：動到幾格才需要再看他；s.since：什麼時候睡的；s.mine：會走的居民（位置由 odin-town-life.mjs 算，由它叫醒，免得在舊位置閃一下）
const PACE = 0.004, NEAR = 0.3, REST = 5000, SPAN = 48; // PACE：人每毫秒最多走幾格（下雨快走也不到）；NEAR：離畫面這麼近就先醒（原廠三格才重排一次遠近，先量好）；REST：最久睡幾毫秒（30 秒沒人查的檔會被清掉；太陽也會動）；SPAN：主角四周幾格內的人都算得準（再遠的伺服器不送）
let roam = 0, clock = 0; const eye = new Float64Array(20), LENS = [0, 5, 8, 9]; // eye：剛才的鏡頭（modelView），最後四個是投影的寬、高、左右偏、上下偏（LENS）
export function stir({ modelView: m, projection: P }) { // 這一格鏡頭動了多少：主角四周 SPAN 格的四個點，在鏡頭座標裡動最多的那一個（同一格叫幾次都一樣）
  if (!m || !P) return;
  const at = L?.Session.Entity?.position, x = (at?.[0] ?? 0) + 0.5, z = (at?.[1] ?? 0) + 0.5, y = -(at?.[2] ?? 0); let most = 0;
  for (const [i, j] of [[SPAN, 0], [-SPAN, 0], [0, SPAN], [0, -SPAN]]) { let sum = 0; for (let k = 0; k < 3; k++) { const d = (m[k] - eye[k]) * (x + i) + (m[4 + k] - eye[4 + k]) * y + (m[8 + k] - eye[8 + k]) * (z + j) + m[12 + k] - eye[12 + k]; sum += d * d; } most = Math.max(most, sum); }
  let zoom = 0; for (const [k, i] of LENS.entries()) { zoom += Math.abs(P[i] - eye[16 + k]); eye[16 + k] = P[i]; }
  roam += Math.sqrt(most) + zoom * SPAN * 2; // 拉近拉遠（投影變了）：畫面邊跟著掃
  clock = Date.now(); for (let k = 0; k < 16; k++) eye[k] = m[k]; if (zoom) planesOf(P, planes);
}
const napping = (e, s) => s.doze > roam + (s.mine ? (clock - s.since) * PACE : 0) && clock - s.since < REST && on && !pane && beat - inset > 2 && e.position[0] === s.px && e.position[1] === s.py; // 被搬走了就不算
function lull(e, s, out) { // 離畫面 out 格：睡。正在走格子的（伺服器叫牠走）、要收掉的、圖自己帶聲音的不睡
  s.doze = L.rest && out > NEAR && e.objecttype === L.Entity.TYPE_NPC && !e.walk?.total && !e.remove_tick && !known.get(e.files.body.act)?.loud ? roam + out - NEAR : -1;
  if (s.doze > 0) { s.px = e.position[0]; s.py = e.position[1]; s.since = clock; return true; }
  return s.mine = false;
}
export function asleep(e) { const s = noteOf(e), was = s.mine; if (!(s.doze > 0)) return false; s.mine = true; if (napping(e, s)) return true; s.mine = was; return false; } // 居民：true＝這一格什麼都不用做。真的在睡才歸 odin-town-life.mjs 叫醒：剛睡著、這一格就該醒的若也算它的，沒有人會叫，從此隱形
export function outside(e, x, y, z) { // 睡夠了，他現在該在 (x, y, z)：還在畫面外就接著睡（不動他），不然叫醒
  const s = noteOf(e); if (!s.mine || pane || beat - inset <= 2 || !on) { rouse(e); return false; }
  const p = [x, y, z]; wide = s.wide; up = s.up; down = s.down; disk = e.hideShadow ? 0 : s.disk; place(p, eye, eye); return lull(e, s, margin(e, p, eye)); // 遠近這裡用不到
}
export const rouse = e => { const s = noteOf(e); s.doze = -1; s.mine = false; };
const dozing = (e, s) => s.doze > 0 && !pane && (s.mine || napping(e, s));
export function away(e, modelView, projection, calcAnimation) { // true＝畫不到，這一格的事已經做完
  const s = noteOf(e); if (dozing(e, s)) return true;
  if (!L || !on || pane || extra(e) || !ask(e)) return false;
  place(e.position, modelView, projection); const out = margin(e, e.position, modelView); if (out <= 0) { s.doze = -1; return false; }
  e.depth = far; pulse(e, noteOf(e), calcAnimation); lull(e, s, out); const b = e.boundingRect; b.x1 = b.x2 = b.y1 = b.y2 = NaN; // 滑鼠點不到畫面外的人（EntityManager.js:560）
  return true;
}
export function bare(e, modelView, projection) { // true＝頭上的 DOM 與滑鼠外框（EntityRender.js:145 renderGUI）沒事要做，只記遠近。小視窗那一遍連遠近都不寫：主畫面接著會寫
  if (pane) return true;
  if (!L || !on || heads(e) || pick) return false;
  place(e.position, modelView, projection); e.depth = far; return true;
}

// Legacy 的物件由 odin-hunt-stage.mjs 給。包在名字血條那層外面（小視窗不用數血條），影子、星雲、疊層定位都包在這外面照舊。
// rest：城裡的 NPC 畫不到就睡著。shadow()：這一刻人形影子最長伸身高的幾倍、最多幾格 { reach, most }，不投＝null；picking()：有沒有人要用滑鼠外框
export function installActorView(legacy) {
  L = { shadow: () => null, picking: () => true, ...legacy }; const { EntityManager, Entity, SpriteRenderer, EntityComposer } = L, render = EntityManager.render;
  EntityManager.render = function (gl, modelView, projection, fog, effects) {
    planesOf(projection, planes);
    // 剛進場的先量遠近再排序：原廠排序用上一格量的，新來的是 0，那一格被當成最近的、最後才畫 → 前面的（鏡頭貼著、還淡得看不見的那隻也算）早就寫好深度，牠就被切掉一塊、邊緣露出一圈草地
    if (!pane) { if (!effects) { beat = nextBeat(); if (L.rest) stir({ modelView, projection }); cast = L.shadow(); pick = L.picking(); if (on) EntityManager.forEach(e => { if (e?.depth === 0) { place(e.position, modelView, projection); e.depth = far; } }); } try { return render.call(this, gl, modelView, projection, fog, effects); } finally { if (effects) stepped.clear(); } }
    const near = [], now = Date.now();
    EntityManager.forEach(e => {
      if (!e || e.culled || (e.objecttype === Entity.TYPE_EFFECT) !== Boolean(effects) || (e.remove_tick && e.remove_tick + e.remove_delay < now)) return; // 到期的由主畫面那一遍移除（EntityManager.js:477）
      if (noteOf(e).mine && noteOf(e).doze > 0) return; // 睡著的居民還在舊位置：小視窗剛打開的這一格不畫，下一格就醒了
      step(e);
      const all = extra(e) || !ask(e); place(e.position, modelView, projection); if (all || beyond(disk) <= 0) near.push([far, e]);
    });
    if (!near.length) { EntityComposer.endFrame(gl); return undefined; }
    near.sort((a, b) => b[0] - a[0]); // 遠的先畫（EntityManager.js:304）
    SpriteRenderer.bind3DContext(gl, modelView, projection, fog); SpriteRenderer.beginBatch(gl); // 順序同 EntityManager.js:447-462
    try { for (const [, e] of near) e.render(modelView, projection); } finally { SpriteRenderer.endBatch(); EntityComposer.endFrame(gl); }
    SpriteRenderer.unbind(gl); return undefined;
  };
  return { pane(v) { pane = v; inset = beat; aside(v); }, on(v) { on = v; } }; // pane：odin-hunt-stage.mjs second 畫小視窗、分格的前後；on：對照用
}
