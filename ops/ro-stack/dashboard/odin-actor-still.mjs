// G8L-211 動作圖沒換就沿用（g211-fps-actors；使用者 12/24 第一原則：算一次、大家共用、隔一陣子才更新；每格重算只留給鏡頭、位置、命中的瞬間）。
// 原廠每格對每隻怪把兩個檔各查一遍、算到第幾張、每一層配位置大小顏色再寫進批次（Renderer/Entity/EntityRender.js:775 renderElement、:1066 renderLayer、SpriteRenderer.js:118），上游最新版也是。
//   一張動作圖通常用 100～150 毫秒，中間六到九格寫的東西一模一樣。這裡記下上次寫的那幾筆和「這張用到什麼時候」；還沒到就照抄，只換這一格的位置、遠近、亮度。
//   用到什麼時候照原廠 calcAnimation 自己用的間隔（走路看走了多遠）；動作、方向、檔、大小、顏色、圖集裡的位置有一樣不同，就照原廠整套重來一次。畫不到的也用同一份筆記：這張還沒演完就不推進。
// 亮度與環境色（Ground.getShadowFactor，odin-gfx.mjs 換成帶顏色的）是外觀：每 ASK 格問一次、每個人錯開；走了四分之一格、正在挨打亮起來的、主角自己照樣每格問。
// vendor 檔不動：由 gen-odin-rbl-bundle.mjs ACTOR_STILL_SWAPS 接進 EntityRender.js、SpriteRenderer.js、SpriteBatch.js；沒裝（installActorStill 沒叫過）就是原廠。
import { reliefOf } from './odin-actor-relief.mjs';
export const ASK = 6, ROW = 24, LONG = 5000; // ASK：外觀隔幾格更新（60 格時每秒 10 次）；ROW：批次一筆幾個數字（SpriteBatch.js:36-48）；LONG：停在最後一張的也每 5 秒照原廠走一次（30 秒沒人查的檔會被清掉，Core/MemoryManager.js）
const FLASH = 150, STEP = 0.25; // FLASH：傷害數字出現後幾毫秒內每格問亮度（受擊亮 80 毫秒，odin-gfx-actor.mjs ACTOR.flash）；STEP：走了幾格就重問
let L = null, on = true, pane = false, cur = null, gap = 150, beat = 0, turn = 0; // pane：正在畫小視窗、分格（那顆鏡頭的面向不同：對得上就沿用，對不上照原廠、不改筆記）；cur：剛剛問的那個人（同一個人一格要問好幾次，只查一次表）；gap：原廠剛剛用的一張幾毫秒；beat：第幾格；turn：下一個新來的排在哪一格
const notes = new WeakMap();
const fresh = e => { const s = { e, doze: -1, since: 0, px: 0, py: 0, mine: false, slot: turn++ % ASK, next: 0, all: true, wide: 0, up: 0, down: 0, disk: 0, // 多大（odin-actor-view.mjs ask；all＝還量不到，整套照原廠）
  at: 0, until: 0, near: 0, far: 0, tick: 0, frame: 0, play: true, save: false, speed: 0, length: 0, repeat: false, action: 0, turn: 0, head: 0, spr: null, act: null, pal: null, size: 0, x1: 0, y1: 0, x2: 0, y2: 0, // 這張動作圖用到什麼時候、當時的樣子、身形
  rows: null, store: new Float32Array(0), from: 0, sheet: null, made: 0, lit: 0, tint: null, row: -1, xs: 0, ys: 0, r: 0, g: 0, b: 0, a: 0, layer: null, // 寫進批次的那幾筆、圖集裡的位置還算不算數
  ask: 0, light: 1, x: 0, y: 0, hit: 0, last: 0 }; notes.set(e, s); return s; }; // 亮度
export const noteOf = e => (cur !== null && cur.e === e ? cur : (cur = notes.get(e) ?? fresh(e)));
export const aside = v => { pane = v; };
export const nextBeat = () => ++beat;
export const later = (s, first, shift = 0) => beat + (first ? 1 + (s.slot + shift) % ASK : ASK); // 下一次什麼時候問：第一次照新來的先後排到不同格，之後每 ASK 格；shift：同一個人的兩件事也錯開

export const pace = ms => { gap = ms; }; // calcAnimation 用的間隔（EntityRender.js:940 之後）
const turnOf = e => (L.Camera.direction + e.direction + 8) % 8;
// 光暈、殘影、狀態光、3D 模型、分身：會多畫別的。_virtue 是 virtue 的本體（EntityState.js:597）：每隻自己帶一份存取器，讀它在 iPhone Safari 的引擎很慢
export const odd = e => Boolean(e._virtue || e._enableHalo || e._enableTrail || e._fastMoveTrail || e.gr2 || e.gr2Model) || e._castGlow > 0 || e._splitImageAge >= 0;
// 這一刻還是不是記著的那一張
export function held(e, s, at) {
  if (at >= s.until) return false;
  const a = e.animation, f = e.files.body, d = e.walk.dist;
  return d >= s.near && d < s.far && a.tick === s.tick && e.action === s.action && a.play === s.play && a.frame === s.frame && a.save === s.save && a.speed === s.speed && a.length === s.length && a.repeat === s.repeat
    && turnOf(e) === s.turn && e.headDir === s.head && f.spr === s.spr && f.act === s.act && f.pal === s.pal && f.size === s.size;
}
// 原廠要算之前：記下這一刻與當時的樣子（算的時候可能剛好演完、換成下一個動作；時刻記算之前的，剛好跨過一毫秒時寧可早一格重算）
export function mark(e, s, at) {
  const a = e.animation, f = e.files.body; s.at = at; s.until = 0; s.rows = null;
  s.tick = a.tick; s.action = e.action; s.play = a.play; s.frame = a.frame; s.save = a.save; s.speed = a.speed; s.length = a.length; s.repeat = a.repeat; s.turn = turnOf(e); s.head = e.headDir; s.spr = f.spr; s.act = f.act; s.pal = f.pal; s.size = f.size;
}
// 原廠算完：這張用到什麼時候、身形多大。剛好演完換了動作的，下一格和記下的樣子對不上，自然照原廠重來
export function settle(e, s) {
  const a = e.animation, w = e.walk, b = e.boundingRect, at = s.at;
  s.near = -Infinity; s.far = Infinity; s.until = at + LONG; s.x1 = b.x1; s.y1 = b.y1; s.x2 = b.x2; s.y2 = b.y2;
  if (a.play !== false) {
    if (e.action === e.ACTION.WALK && e.objecttype !== L.Entity.TYPE_FALCON) { const p = w._motionPhase; s.near = w.dist; s.far = p > 0 ? w.dist * (Math.floor(p) + 1) / p - 1e-9 : w.dist; } // 走路照里程換張（EntityRender.js:983）
    else s.until = gap > 0 ? Math.min(s.until, a.tick + (Math.floor((at - a.tick) / gap) + 1) * gap) : 0;
  }
  if (a.save) s.until = Math.min(s.until, Math.floor(a.delay) + 1); // 時間到要換的動作（EntityRender.js:350）
}
export const packed = (B, spr) => { if (spr.frames[0]) B.atlasFor(spr, spr.frames[0]); return spr._atlasGeneration; }; // 排進圖集（排過的只比一個編號；換環境後會重新排）。有的檔一張圖都沒有（看不見的 NPC）
export function bodyOf(e, s) { const b = e.boundingRect; b.x1 = s.x1; b.y1 = s.y1; b.x2 = s.x2; b.y2 = s.y2; }

// ---- 打包時插進 EntityRender.js 畫身體那一段的前後（怪、NPC、推車、掉在地上的東西；玩家的合成圖在 odin-actor-same.mjs）
export function again(e, depthMask) { // true＝照抄畫好了
  const B = L?.SpriteBatch; if (!B || !on || !B.active) return false; // 沒有批次（一張一張直接畫）照原廠
  const s = noteOf(e), c = e.effectColor, at = Date.now();
  if (s.rows !== null && c[0] === s.r && c[1] === s.g && c[2] === s.b && c[3] === s.a && e.xSize === s.xs && e.ySize === s.ys && e.renderLayer === s.layer && !e.remove_tick && !odd(e) && held(e, s, at)) {
    if (packed(B, s.sheet) === s.made && (s.row < 0 || B.paletteRow(s.tint.texture, s.tint.palette) === s.row)) { bodyOf(e, s); if (reliefOf(s.sheet) !== s.lit) relight(s); L.SpriteRenderer.g8lAgain(s.rows, depthMask); return true; }
  }
  if (!pane) { mark(e, s, at); s.from = B.g8lMain.count; } return false;
}
function relight(s) { s.lit = reliefOf(s.sheet); for (let i = 21; i < s.rows.length; i += ROW) s.rows[i] = Math.floor(s.rows[i]) + s.lit; } // 方向圖備好了幾成（odin-actor-relief.mjs）
export function keep(e) { // 原廠畫完：把剛寫進批次的那幾筆抄下來
  const B = L?.SpriteBatch; if (!B || !on || pane || !B.active) return;
  const s = noteOf(e), q = B.g8lMain, n = (q.count - s.from) * ROW, base = s.from * ROW, d = q.data, f = e.files.body, c = e.effectColor;
  const act = f.spr && f.act ? L.Client.loadFile(f.act) : null, spr = act && L.Client.loadFile(f.spr), tint = spr && f.pal ? L.Client.loadFile(f.pal) : spr;
  if (!tint || e.remove_tick || odd(e)) return; settle(e, s); // 檔還沒到齊、正在淡出、身上有光：照原廠
  let index = false; for (let i = base; i < base + n; i += ROW) { if (d[i + 20] === B.SOURCE_OWN || d[i + 22] <= B.PALETTE_OWN + 0.5) return; if (d[i + 20] === B.SOURCE_INDEX) index = true; } // 有一層沒進圖集、色盤沒進表：照原廠
  if (s.store.length !== n) s.store = new Float32Array(n);
  for (let i = 0; i < n; i++) s.store[i] = d[base + i];
  s.sheet = spr; s.lit = reliefOf(spr); s.made = spr._atlasGeneration; s.tint = tint; s.row = index ? B.paletteRow(tint.texture, tint.palette) : -1;
  s.xs = e.xSize; s.ys = e.ySize; s.r = c[0]; s.g = c[1]; s.b = c[2]; s.a = c[3]; s.layer = e.renderLayer; s.rows = s.store;
}
// 腳下亮度與環境色（EntityRender.js:341）
export function shade(e, ground) {
  const p = e.position; if (!L || !on) return ground.getShadowFactor(p[0], p[1]);
  const s = noteOf(e), flash = s.hit > 0 && Date.now() >= s.hit; if (flash && Date.now() > s.last + FLASH) s.hit = 0;
  if (beat >= s.ask || flash || e === L.Session.Entity || Math.abs(p[0] - s.x) > STEP || Math.abs(p[1] - s.y) > STEP) { s.ask = later(s, s.ask === 0, ASK / 2); s.x = p[0]; s.y = p[1]; s.light = ground.getShadowFactor(p[0], p[1]); }
  return s.light;
}

// Legacy 的物件由 odin-hunt-stage.mjs 給（要在台版數字、數字上限之後裝：Damage.add 包在它們外面才收得到每一下）
export function installActorStill(legacy) {
  L = legacy; const add = L.Damage.add;
  L.Damage.add = function (...a) { if (a[1]) { const s = noteOf(a[1]); s.last = s.hit > 0 ? Math.max(s.last, a[2]) : a[2]; s.hit = s.hit > 0 ? Math.min(s.hit, a[2]) : a[2]; } return add.apply(this, a); }; // 從第一下到最後一下（Damage.js add：damage、entity、tick；一招多段一次全部給）
  return { on(v) { on = v; } }; // 對照用
}
