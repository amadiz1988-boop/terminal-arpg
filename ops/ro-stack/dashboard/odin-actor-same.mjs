// G8L-211 同一張圖不重抓（g211-fps-actors；使用者 12/23：每格的工作量砍一半以上，畫質維持）。
// 原廠每格對看得到的每個玩家，把盾、袍、身體、頭、三頂帽子、武器逐一查檔、算第幾張、每一層配一個物件交給 EntityComposer，最後比一長串鑰匙；多半發現和上一格一樣，沿用原來那張合成圖
//   （Renderer/Entity/EntityRender.js:407-466、EntityComposer.js:39-180）。上游最新版（b40696b shouldCompose）成批畫時乾脆不合成；我們不能照搬：角色的亮邊（odin-gfx-glsl.mjs）會在頭和身體的接縫畫出線。
// 這裡在抓圖層之前先問：動作、面向、身上十個檔名、配件、顏色都和上次一樣，而且每個部位這一刻該第幾張也一樣（轉頭就是換一張） → 合成圖一定一樣，直接再畫一次。
//   出手、挨打這種演完會自己換動作的照原廠（算到最後一張時會順手換動作，不能先算一遍再走原廠）；有狀態光、光暈、殘影、正在淡出的也照原廠。
// 小視窗、分格：原廠一個人只留一張合成圖。小視窗那顆鏡頭的面向不同，開著時兩邊每格輪流把對方的蓋掉、重拼重傳；這裡讓每個小視窗各記自己的一張（兩秒沒畫照原廠放掉）。
// vendor 檔不動：由 gen-odin-rbl-bundle.mjs ACTOR_SAME_SWAPS 接進 EntityRender.js、EntityComposer.js；沒裝（installActorSame 沒叫過）就是原廠。
export const REFRESH = 240; // 每幾格照原廠整套走一次：30 秒沒人查的檔會被清掉（Core/MemoryManager.js _rememberTime）
const UNIT = Object.freeze({ width: 1, height: 1, originalWidth: 1, originalHeight: 1 }), WHITE = Object.freeze([1, 1, 1, 1]);
const FILES = ['body', 'shield', 'robe', 'weapon', 'weapon_effect', 'weapon_trail', 'head', 'accessory', 'accessory2', 'accessory3'], GEAR = ['shield', 'robe', 'weapon', 'accessory', 'accessory2', 'accessory3'];
let L = null, on = true, view = null, owner = null, late = false; // view：正在畫哪個小視窗（null＝主畫面）；owner：這一輪的合成圖記在誰名下；late：這一輪有檔還沒到
// 真機紀錄（12/29 iPhone 忽大忽小）：同一張圖畫出來的高度卻變了幾次、主角整格沒畫幾次，開頁起累計；隨手機紀錄的水位送（odin-hunt-diary.mjs）
const odd = { sizeBad: 0, gone: 0 }; let hero = false;
function drew(e, k) { if (view === null && e === L.Session?.Entity) hero = true; const tall = k.entry.height * L.SpriteRenderer.ySize; if (k.tall !== tall && k.own === e.ySize) odd.sizeBad++; k.tall = tall; k.own = e.ySize; } // 他自己真的變大小、換了一張圖（note 重記）都不算
const parts = [], box = [0, 0, 0, 0], looks = new WeakMap(), seats = new WeakMap(); // parts、box：這一輪抓到的部位、各層的外框；looks：owner → 上次的樣子；seats：人 → 小視窗 → owner
const glowing = e => Boolean(e._virtue || e._enableHalo || e._enableTrail || e._fastMoveTrail || e.remove_tick) || e._castGlow > 0 || e._splitImageAge >= 0;

export function seat(e) {
  if (view === null) return e;
  let m = seats.get(e); if (!m) seats.set(e, m = new WeakMap()); let s = m.get(view); if (!s) m.set(view, s = {}); return s;
}
// 抓圖層之前（EntityRender.js 的 EntityComposer.begin 那一行）：true＝和上次一樣，已經畫好了
export function same(e, calcAnimation) {
  parts.length = 0; late = false; box[0] = box[2] = Infinity; box[1] = box[3] = -Infinity;
  if (!L || !on) return false;
  owner = seat(e); const k = looks.get(owner), a = e.animation, c = e.effectColor, { SpriteRenderer: S, EntityComposer: C } = L;
  if (!k || S.is2D || ++k.age > REFRESH || e.action !== k.action || (L.Camera.direction + e.direction + 8) % 8 !== k.dir || !(a.repeat || a.play === false) || glowing(e)) return false;
  for (let i = 0; i < 4; i++) if (c[i] !== k.color[i]) return false;
  for (let i = 0; i < GEAR.length; i++) if (e[GEAR[i]] !== k.gear[i]) return false;
  for (let i = 0; i < FILES.length; i++) { const f = k.files[i]; if (f.spr !== k.names[i * 3] || f.act !== k.names[i * 3 + 1] || f.pal !== k.names[i * 3 + 2]) return false; }
  if (k.files[0].size !== k.scale || !C.g8lKept(owner, k.entry, k.key)) return false;
  const tick = Date.now() - a.tick; for (const p of k.parts) { if (calcAnimation(e, p.action, p.type, tick) !== p.id) return false; if (p.sound !== null) e.sound.play(p.sound, e.action, p.id); } // 聲音和張數一個部位一個部位照原廠的順序
  const b = e.boundingRect, r = k.rect; b.x1 = r[0]; b.y1 = r[1]; b.x2 = r[2]; b.y2 = r[3]; // 身形（導演在附掛圖那一步讀）
  // 每個人自己的大小：原廠在抓圖層時設（EntityRender.js:1148），這裡不抓就要自己給。漏掉時沿用前一個人的：一半大的守護神變全尺寸、排在牠後面的主角縮成一半；只有人形影開著（第 0 級、不畫腳下圓影）才會，升降級一跳就忽大忽小
  C.begin(owner); S.xSize = e.xSize; S.ySize = e.ySize; S.angle = 0; S.size[0] = k.size[0]; S.size[1] = k.size[1]; S.color.set(WHITE); C.capture(e, UNIT, null, k.mid); // 人形影子從這裡量外框（odin-actor-shadow.mjs capture）：給它各層合起來的那一框
  C.g8lAgain(owner, k.entry); drew(e, k); return true;
}
// renderElement 裡：這個部位這一刻用了哪一張；late：檔還沒到，或調色盤還沒到先用了圖自己的
export let kind = ''; // 正在抓哪個部位（odin-actor-relief.mjs）
export function part(type, action, id, sound, pending) { kind = type; parts.push({ type, action, id, sound }); if (pending) late = true; }
export function missing() { late = true; }
// 合成圖畫好之後（EntityComposer.end 後面）：記下這次的樣子
export function note(e) {
  if (!L || !on) return; const C = L.EntityComposer, entry = C.g8lUsed; if (entry && view === null && e === L.Session?.Entity) hero = true;
  if (late || !entry || !parts.length || glowing(e)) { looks.delete(owner); return; }
  let k = looks.get(owner); if (!k) looks.set(owner, k = { files: FILES.map(n => e.files[n]), names: [], gear: [], color: [], rect: [], size: [], mid: [] });
  const b = e.boundingRect; k.age = 0; k.action = e.action; k.dir = (L.Camera.direction + e.direction + 8) % 8; k.scale = k.files[0].size; k.entry = entry; k.key = entry.key; k.tall = entry.height * L.SpriteRenderer.ySize; k.own = e.ySize; k.parts = parts.slice();
  for (let i = 0; i < 4; i++) k.color[i] = e.effectColor[i]; for (let i = 0; i < GEAR.length; i++) k.gear[i] = e[GEAR[i]];
  for (let i = 0; i < FILES.length; i++) { const f = k.files[i]; k.names[i * 3] = f.spr; k.names[i * 3 + 1] = f.act; k.names[i * 3 + 2] = f.pal; }
  k.rect[0] = b.x1; k.rect[1] = b.y1; k.rect[2] = b.x2; k.rect[3] = b.y2; k.size[0] = box[1] - box[0]; k.size[1] = box[3] - box[2]; k.mid[0] = (box[0] + box[1]) / 2; k.mid[1] = -(box[2] + box[3]) / 2;
}
// Legacy 的物件由 odin-hunt-stage.mjs 給
export function installActorSame(legacy) {
  L = legacy; const { EntityComposer: C, SpriteRenderer: S } = L, capture = C.capture;
  C.capture = function (entity, frame, palette, offset) { // 外框和人形影子量的同一種算法（那邊包在外面）
    const took = capture.call(this, entity, frame, palette, offset);
    if (took && frame !== UNIT) {
      let w = Math.abs(S.size[0]) * (frame.originalWidth ?? frame.width) / frame.width / 2, h = Math.abs(S.size[1]) * (frame.originalHeight ?? frame.height) / frame.height / 2; if (S.angle) w = h = Math.hypot(w, h);
      box[0] = Math.min(box[0], offset[0] - w); box[1] = Math.max(box[1], offset[0] + w); box[2] = Math.min(box[2], -offset[1] - h); box[3] = Math.max(box[3], -offset[1] + h);
    }
    return took;
  };
  return { view(v) { view = v; }, on(v) { on = v; }, odd: () => odd, tally(count) { if (count && !hero && L.Session?.Entity) odd.gone++; hero = false; } }; // view：odin-hunt-stage.mjs second 畫小視窗、分格的前後；on：對照用
}
