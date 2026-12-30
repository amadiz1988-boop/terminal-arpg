// G8L-211 會生活的城鎮：把劇本（odin-town-plan.mjs）畫到 Legacy 的畫面上。預設開（使用者 12/25），網址加 ?life=old 關（記在這支裝置上；?life=new 再打開）。
// 只管鏡頭看得到的地方加外面一圈：其他地方不算、不畫、不下載。劇本照伺服器時刻查，所以站在一起的玩家看到同一位走同一條路，走過去才看到的人也已經走到一半；伺服器 0 封包。
// 沒有自己的計時器：frame() 掛在 Legacy 每格的回呼裡（odin-rbl-stage.mjs minimapFrame）。
// 走路不用 Legacy 的走格子：每格直接寫 entity 的位置、面向、走了幾格（walk.total 一直是 0，EntityWalk.js:659 就不插手；腳步動畫照走了幾格推進，EntityRender.js:983-1016，不會滑步）。
// ★伺服器上的那一位（站在原位）和劇本裡的那一位不同時出現：進圖時資料已備好，就只畫劇本的；資料晚到，等他離開鏡頭才換。
import { fireworksShow, gameDay } from './odin-gfx-sky.mjs';
import { STEP, heading, spin } from './odin-town-path.mjs';
import { STILL, castAt, createTown, whereIs as placeOf } from './odin-town-plan.mjs';

export const LIFE = Object.freeze({
  ring: [4, 4.5], early: 34, // 鏡頭外幾格就放進畫面、幾格外收掉；離主角幾格內才細看
  ahead: [0, 4000, 9000], // 先解圖：現在、幾毫秒後會走進來的人
  most: 24, looks: 24, spare: 12000, // 同時最多畫幾位、最多留幾位的走路圖在記憶體（共用名額 seats 給得更少就聽它的）、離開畫面後多久沒有要回來就放掉
  check: 250, slow: 8000, closing: 10, // 多久重看一次誰該在畫面上；離得遠的照「最快每秒靠近幾格」算出多久後才可能走近，那之前不看（最久 slow）
  pop: 400, bare: 5000, veil: 6000, // 不得已在鏡頭內出現時的淡入、鏡頭內沒人走多久才准；剛進圖時最多讓載入畫面等多久
  jump: 3000, drift: 0.1, // 時鐘差超過這麼多就直接跳，不然每秒最多追 0.1 秒（人不會閃一下）
  busy: [[20, 16, 0], [8, 6, 0.4]], tired: 0.45, // 附近真人幾位以上（降到幾位以下才恢復）→ NPC 留幾成；手機吃力時留幾成。只在鏡頭外增減
  body: 0.95, reach: 1.6, sway: 4, // 走路時和真人至少隔幾格、前後幾格開始讓、每秒最多挪幾格（只在自己的畫面上側身，最多差不到一格）
  follow: 5, stick: 5000, lose: 10000, // 玩家在跟誰：幾格內、跟多久才算、離開多久才取消
  glance: 2, look: 1500, // 玩家從幾格內走過，站著的人看過去多久
  notice: [40000, 90000], stare: 2800, // 被跟多久會有反應、看你多久
  halt: 2600, hurry: 0.3, // 正在忙的人被玩家叫住：停多久說一句，之後走快幾成追回行程
  finger: 22, moving: 34, tall: 2.6, slack: 28, // 點人：左右至少幾點內都算、走動中的人放寬到幾點、人有多高（格）；slack：什麼都沒點中時，離身體邊緣幾點內最近的居民也算（手指比滑鼠粗）
  about: 22, // 打招呼找路時，只看玩家四周幾格內的人
  visit: 200000, // 來打招呼的人一趟最久多久：這段時間內要出城的不來
  crowd: 3, show: 3000, turn: 3600, // 同時最多幾個表情（連站著的人的隨機表情一起算）、亮多久、說話時看著對方多久
});
const GID = 1960000000, SPAN = 100000; // 只在畫面上的人用的編號：離 rAthena 的 NPC 編號（1.1 億起）很遠
const IDLE = Object.freeze({ action: 0, frame: 0, repeat: true, play: true }), WALKING = Object.freeze({ action: 1, frame: 0, repeat: true, play: true }), SHOW = Object.freeze({ action: 2, frame: 0, repeat: false, play: true, next: IDLE });
const FRONT = new Set([0, 1, 2, 6, 7]); // 面向鏡頭的五個方向（EntityRender.js:796-800）：招牌動作只有這幾張圖

export function lifeChoice(search = globalThis.location?.search ?? '', store = null) { // 寫法同 odin-glass.mjs leanChoice，只是沒選過＝開。回 true＝開
  let q = null;
  try { q = new URLSearchParams(search).get('life'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-life', q); else q = store.getItem('g8l-life'); } catch { /* 存不了：只照網址 */ }
  return q !== 'old';
}
// 有劇本的城 → 資料檔內容的雜湊（gen-town-life.mjs --write 會改）：換資料就換網址，同一版程式的每支手機一定拿到同一份
export const VERSION = Object.freeze({ g8l_hub: '98e727939330', prontera: 'e40795d90e30', geffen: '0a26ce8c7853', payon: '3a109885f8d2', morocc: 'aa6f1086f434', izlude: 'fcf3d6c41804', alberta: '84dfcc296796', aldebaran: '1c9db946c9ad', yuno: 'e532c529658e', harboro1: '6b6efd0cbf0a', gonryun: '0abec1353127', louyang: 'dbda40198d1d', ayothaya: 'bf748752be35', einbroch: 'dfb6282e67e3', einbech: 'e8a897bf9f73', moscovia: 'c799b53e311d', brasilis: '9ffb63a7a654', lighthalzen: '5961ca667896', comodo: '8bdbf71c9c9d', dewata: '5298b7bd8f61', umbala: 'c23f2ef07617', amatsu: '338fb31147b3', malaya: 'eeb1a13345f3' });
const BARE = Object.freeze({ T: 7200000, nodes: [], seats: [], still: [], cast: [], script: '' }); // 沒有劇本的圖（室內）：沒有人走動、沒有人來找玩家，只有劇情的人可以點（使用者 12/30）
export const lifeUrl = map => `/ro/data/town-life/${map}.json?v=${VERSION[map]}`;
const read = map => fetch(lifeUrl(map)).then(r => { if (!r.ok) throw new Error(`town life ${r.status}`); return r.json(); });
const apart = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

// 鏡頭：Legacy 的 modelView、projection（Camera.js:536-546），世界座標同 odin-cinema-stage.mjs place()。(x, y) 在鏡頭內，或離鏡頭邊不到 ring 格
export function inView({ modelView: m, projection: q }, x, y, h, ring = 0) {
  const X = x + 0.5, Z = y + 0.5, a = m[0] * X - m[4] * h + m[8] * Z + m[12], b = m[1] * X - m[5] * h + m[9] * Z + m[13], c = m[2] * X - m[6] * h + m[10] * Z + m[14];
  const w = q[3] * a + q[7] * b + q[11] * c + q[15]; if (!(w > 0)) return false;
  const u = (q[0] * a + q[4] * b + q[8] * c + q[12]) / w, v = (q[1] * a + q[5] * b + q[9] * c + q[13]) / w, cell = Math.abs(q[0]) / w, tall = Math.abs(q[5]) / w; // 一格在畫面上多寬、一單位多高
  return Math.abs(u) < 1 + cell * (0.8 + ring) && v < 1 + tall * ring && v > -1 - tall * (3 + ring); // 腳在畫面下緣外，頭還看得到
}

// 打招呼的台詞：Legacy 的對話框（EntityDialog.js）是 12 點、照 1 倍畫，手機上又小又糊。它排好位置後，用同一張畫布照螢幕解析度重畫大一點，並往上讓開頭上的表情
export function bubble(talk, text, size = 15) {
  const c = talk.canvas, g = c.getContext('2d'), k = Math.min(3, globalThis.devicePixelRatio || 1), font = `bold ${size}px Arial, "PingFang TC", "Microsoft JhengHei", sans-serif`; g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 18, h = size + 13; c.width = Math.round(w * k); c.height = Math.round(h * k); g.scale(k, k); // 改大小會清掉畫布和字型
  g.fillStyle = 'rgba(0,0,0,0.58)'; g.beginPath(); if (g.roundRect) g.roundRect(0, 0, w, h, 6); else g.rect(0, 0, w, h); g.fill(); g.font = font; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText(text, 9, h / 2 + 1);
  const lift = Math.max(30, Math.round(globalThis.innerHeight * 0.07)); // 表情泡泡大約這麼高
  Object.assign(c.style, { width: `${w}px`, height: `${h}px` }); const first = !talk.hug; talk.hug = { w, h, lift }; if (!first) return;
  const { render } = talk; talk.render = function (matrix) { render.call(this, matrix); hug(this); }; // 只有頭上有話的時候 Legacy 才會叫它
}
const EDGE = 8, GONE = 24; // 字框離畫面邊至少幾點；人走出畫面幾點後字框跟著他離開，不黏在邊上
function hug({ canvas: c, hug: { w, h, lift } }) { // Legacy 剛把字框擺到他頭上（畫的時候 innerWidth 就是畫面的寬）：照量好的大小夾在畫面內，不重量文字
  const x = parseFloat(c.style.left) + c.width / 2, top = parseFloat(c.style.top) + c.height - h - lift, W = globalThis.innerWidth, out = Math.max(0, -GONE - x, x - W - GONE), left = Math.max(EDGE, Math.min(W - EDGE - w, x - w / 2)) + (x < 0 ? -out : out);
  const to = `translate(${Math.round(left - x + c.width / 2)}px, ${Math.round(Math.max(EDGE, top) - top + c.height - h - lift)}px)`; if (c.style.transform !== to) c.style.transform = to; // Legacy 用畫布的點數置中，這裡補回來
}

// map：先備好哪一座；clock()：伺服器時刻，還沒校正回 null；hero()：主角的 entity；view()：Legacy 的 Camera；get(編號)、drop(編號)：Legacy 的人物；emit(事件)：只給畫面的事件；
// evict(編號)：收掉伺服器送的那一位；restore(事件)：把收著的伺服器事件還給 Legacy；others()：附近的真人 [[x, y], …]；height、walkable(x, y)：地面；path(外觀)：圖檔路徑；
// loaded(外觀)、decode(外觀, 完成)、keep(外觀, 要不要留)、free(外觀)：圖解好了沒、去解、別讓 Legacy 清掉、放掉；unseen：看不看得到（odin-actor-view.mjs 的 stir、asleep、outside、rouse）；seats()：還能畫幾位（舞台的共用名額，和怪同一種：單張圖）；picture(外觀, 誰)：走路圖正面站著的樣子（odin-look-picture.mjs）；dye(外觀, 誰)：他那套顏色的調色盤檔，undye()：離開這座城全放掉（odin-town-dye.mjs）；tired()：手機吃力；idle(fn)：有空時做；warn：出錯時說一聲
export function createTownLife({ map: first, clock, hero, view, get, drop, emit, evict, restore, others = () => [], things = () => [], height, walkable = () => true, path, loaded, decode, keep = () => {}, free = () => {}, unseen = null, seats = () => LIFE.most, picture = () => null, dye = () => null, undye = () => {}, tired = () => false, loading = () => false, load = read, now = () => performance.now(), warn = () => {} }) {
  let greeter = null, map = null, town = null, people = [], actors = [], line = [], on = false, broken = false, gone = true, entered = 0, due = -Infinity, last = null, told = 0, poses = 0, share = 1, crowded = [], sights = null, sight = null; // sights：去看風景、搭船的人（odin-deck-life.mjs createSights）；sight：這張圖用得上才有，進圖時決定（晚載好的當場接上），之後不換
  const elsewhere = new Set(), towns = new Map(), classes = new Map(), sent = new Map(), still = new Map(), chats = [], held = new Map(), said = new Map(), queue = [], stands = new Map(); // stands：伺服器編號 → 站著不動、可以點了聊天的那一位； sent：伺服器這次視野裡的 NPC；still：站著不動、會說話的人的編號；chats：表情亮到什麼時候；held：走路圖 → 上次用到的時刻；said：每個地點說到第幾輪
  const opened = new Map(); // 那座城的劇本到了沒
  const kept = { map: null, who: new Set() }, is = (c, who) => (!c.local && String(c.id) === who) || (c.at && `${map}:${c.id}:${c.at}` === who), stays = q => kept.map === map && [...kept.who].some(who => is(q.p.c, who)); // 頭上有過驚嘆號的人：這次在這座城就不出門旅行
  let bare = null; const scripted = (name = map) => Object.hasOwn(VERSION, name), lively = name => !broken && (scripted(name) || greeter?.peopled?.(name) === true); // 沒有劇本的圖（室內）：開了劇情才算（odin-story.mjs has）
  const wake = () => { if (on || gone || !lively(map)) return false; on = true; adopt(false); return true; }; // 進圖以後劇情才到
  function open(name) { // 抓那座城的劇本，一頁只抓一次。抓到時人已經在那裡就接上
    if (!Object.hasOwn(VERSION, name) || towns.has(name)) return;
    towns.set(name, null);
    opened.set(name, Promise.resolve().then(() => load(name)).then(data => { towns.set(name, createTown(data)); if (map === name && !broken) adopt(false); }).catch(giveUp));
  }
  open(first);
  function adopt(fresh) { // 換成現在這座城的人。fresh：剛進圖（伺服器的人還沒送來，直接畫劇本的）
    const deck = sight?.deck(map) === true; town = (scripted() ? towns.get(map) : deck ? null : bare ??= createTown(BARE)) ?? null; if (sight && (town || deck)) town = sight.town(map, town, walkable); if (!town) return;
    people = [...town.data.cast, ...(town.data.gone ?? []).map(([id, ...at]) => ({ id, at }))].map(c => ({ c, who: c.local ? `${map}:${c.id}:${c.at}` : c.id, own: fresh && clock() !== null, server: null, bad: false, missed: 0, asked: false })); classes.clear(); for (const p of people) classes.set(p.c.id, p);
    actors = town.agents.map((a, i) => ({ a, lap: a, p: people[a.p], gid: GID + i, on: false, fade: 0, leaving: false, look: null, near: Infinity, again: 0, at: {}, off: 0, sx: 0, sy: 0, out: false, u: NaN, vx: 0, vy: 0, vs: 0, halt: 0, lag: 0 }));
    for (const e of sent.values()) meet(e);
    due = -Infinity;
  }

  // ---- 時鐘：伺服器時刻。小誤差慢慢追，人不會閃一下；差太多（手機睡著、重連）才直接跳
  let base = null, mark = 0;
  function time() {
    const s = clock(), p = now();
    if (s === null) return null;
    const mine = base === null ? s : base + p - mark, off = s - mine, most = (p - mark) * LIFE.drift;
    base = Math.abs(off) > LIFE.jump ? s : mine + Math.max(-most, Math.min(most, off));
    mark = p;
    return base;
  }

  // ---- 和伺服器送來的那一位交接
  const whose = e => e && (people.find(p => p.c.local && p.c.id === e.cls && p.c.at[0] === e.x && p.c.at[1] === e.y) ?? (classes.get(e.cls)?.c.local ? undefined : classes.get(e.cls))); // 原廠路人同款會站好幾個：認位置，不只認款式
  function meet(e) { // 記下名單上的人、會說話的人現在的編號。和資料的原位對不上（Native 搬過家）就不認，照舊站著
    const p = whose(e);
    if (p?.c.at && e.x === p.c.at[0] && e.y === p.c.at[1]) p.server = e.id;
    for (const [k, [cls, x, y]] of town.data.still.entries()) if (e.cls === cls && e.x === x && e.y === y) still.set(STILL + k, e.id);
    return p?.server === e.id ? p : null;
  }
  function take(e) { // 伺服器事件先經過這裡。true＝收著，不給 Legacy。劇本還沒到也記，到了才知道誰已經站在那裡
    if (e.e === 'in' && e.kd === 'npc') { sent.set(e.id, e); return town !== null && meet(e)?.own === true; }
    const p = whose(sent.get(e.id)), mine = p !== undefined && p.server === e.id; // 打鬥的事件只有 s、t，沒有 id：不能讓 undefined 等於 undefined
    if (e.e === 'out') { const s = stands.get(e.id); if (s?.guest) greeter.drop(s); stands.delete(e.id); sent.delete(e.id); if (mine) p.server = null; }
    return mine && p.own;
  }
  function handOver(p) { // 站在原位的還在鏡頭內就先不換：走出鏡頭（或根本沒畫出來）才收掉，換成劇本裡的
    if (p.server !== null && get(p.server) && sees(...p.c.at, 0)) return;
    if (p.server !== null) evict(p.server);
    p.own = true;
  }
  function handBack(p) { // 劇本的 → 站在原位的
    if (!p.own) return;
    for (const q of actors) if (q.p === p) away(q);
    p.own = false; if (p.server !== null) restore(sent.get(p.server));
  }

  // ---- 走路圖：一次解一位；最多留 LIFE.looks 位，超過就放掉最久沒用的
  function ready(p, p0) {
    const w = p.c.walk;
    if (loaded(w)) { if (!held.has(w)) keep(w, true); held.set(w, p0); if (held.size > LIFE.looks) release(p0); return true; } // 載入畫面先解好的也算在裡面
    if (p.bad || people.some(q => q.asked)) return false;
    if (held.size >= LIFE.looks && !release(p0)) return false;
    p.asked = true; decode(w, () => { p.asked = false; due = -Infinity; if (loaded(w)) { keep(w, true); held.set(w, now()); } else if (++p.missed > 1) { p.bad = true; handBack(p); } }); // 兩次都解不開（圖還沒放上去）就算了，這一位照舊站著
    return false;
  }
  function release(p0, idle = LIFE.check * 5) {
    const worn = new Set(line.filter(q => q.on).map(q => q.p.c.walk)); let old = null;
    for (const [w, t] of held) if (!worn.has(w) && t < p0 - idle && (old === null || t < held.get(old))) old = w;
    if (old !== null) forget(old);
    return old !== null;
  }
  const forget = w => { held.delete(w); keep(w, false); if (!classes.has(w)) free(w); }; // 走路版就是本人那張（原廠會走的）：站著的那幾位也在用，交給 Legacy 自己清

  // ---- 放進畫面、收掉
  const sees = (x, y, ring) => inView(view(), x, y, height(x, y), ring);
  const stagger = (q, e) => { e.animation.tick -= (q.a.i * 7919) % 30000; }; // 大家的站姿不要同步晃
  function put(q, fade) {
    emit({ e: 'in', at: 0, id: q.gid, kd: 'npc', cls: q.p.c.walk, x: Math.round(q.at.x), y: Math.round(q.at.y), dir: 0, st: 0, spd: 200, opt: 0, lv: 1, nm: '', src: 'sight' });
    const e = get(q.gid);
    q.on = Boolean(e); q.u = NaN; q.fade = fade; q.leaving = q.out = false; q.off = q.sx = q.sy = 0;
    if (e) { stagger(q, e); const pal = dye(q.p.c.walk, q.p.who); if (pal) e.files.body.pal = pal; } // 同款的人各穿各的顏色（odin-town-dye.mjs）；null＝原色
  }
  function away(q) { if (q.guest) greeter.drop(q); if (q.on && get(q.gid)) drop(q.gid); q.on = false; q.look = null; q.halt = q.lag = 0; }
  const whereIs = (q, u, out) => {
    poses++; if (!q.guest || out !== q.at) {
      if (!q.lag || out !== q.at) return town.where(q.a, u, out);
      town.where(q.a, (u - q.lag + town.T) % town.T, out); if (q.halt && out.go) { out.go = false; out.seat = -1; out.left = 1e4; } return out; // 被叫住：站在原路上，之後照原路晚一點點走
    }
    out.seat = -1; out.left = 0; q.look = null; return greeter.pose(q.guest, out); // 正在跟玩家打招呼：不在劇本上，也不加入別人的聊天
  };
  function late(q, gap, p0) { // 停著的時候越欠越多，走起來慢慢還；已經站定就不用還了
    if (q.halt && p0 < q.halt) { q.lag += gap; return; }
    q.halt = 0; q.lag = q.at.on && q.at.seat >= 0 && town.where(q.a, town.time(last), {}).seat === q.at.seat ? 0 : Math.max(0, q.lag - gap * LIFE.hurry);
  }
  // 螢幕上點到誰：人的腳到頭頂那一段，左右給手指留寬。主角、真人、站著的 NPC、怪、地上的東西也一起比，最近的不是居民就當作沒點到（照舊走路）；誰都沒點中，才找手指旁邊最近、可以聊的居民。按下去那一刻問一次（odin-explore.mjs aim）
  function spot(x, y, box, tall = LIFE.tall) {
    const { modelView: m, projection: p } = view(), h = height(x, y), X = x + 0.5, Z = y + 0.5, a = m[0] * X - m[4] * h + m[8] * Z + m[12], b = m[1] * X - m[5] * h + m[9] * Z + m[13], c = m[2] * X - m[6] * h + m[10] * Z + m[14], w = p[3] * a + p[7] * b + p[11] * c + p[15]; if (!(w > 0)) return null;
    const v = b2 => (1 - (p[1] * a + p[5] * b2 + p[9] * c + p[13]) / w) / 2 * box.height + box.top; return { x: (1 + (p[0] * a + p[4] * b + p[8] * c + p[12]) / w) / 2 * box.width + box.left, y: v(b), top: v(b + tall), cell: Math.abs(p[0]) / w / 2 * box.width };
  }
  function standing(e) { // 站著不動、可以聊的那一位（greeter.knows）；不能聊的回 null，照舊當作沒點到
    const who = `${map}:${e.cls}:${e.x},${e.y}`, body = greeter?.knows?.(who) && !whose(e) ? get(e.id) : null; if (!body) return null;
    let q = stands.get(e.id); if (!q) stands.set(e.id, q = { stand: true, p: { who, c: { id: e.cls, walk: e.cls } }, gid: e.id, guest: null, on: true, home: null, at: { x: e.x, y: e.y, d: 0, go: false } }); if (q.home === null) q.at.d = body.direction; return q;
  }
  function turnTo(q) { // 只換面向，不挪位置；聊完轉回原來那一邊
    const e = get(q.gid); if (!e) return; const d = q.guest ? greeter.pose(q.guest, {}).d : q.look?.until > now() ? q.look.d : null; if (d !== null) { q.home ??= e.direction; e.direction = d; } else if (q.home !== null) { e.direction = q.home; q.home = null; }
  }
  function touched(x, y, box) {
    const L = line.filter(q => q.on && q.fade >= 1 && !q.leaving && get(q.gid)).map(q => [get(q.gid).position, q]); let best = null, near = Infinity;
    for (const v of [[mx, my], ...crowded]) L.push([v, null]); for (const e of sent.values()) if (!whose(e)?.own) L.push([[e.x, e.y], standing(e)]); for (const [v, tall] of things()) L.push([v, null, tall]);
    let side = null, off = LIFE.slack; const hit = (at, q) => q && { q, x: at[0], y: at[1], d: q.shown ?? q.at.d };
    for (const [at, q, tall = LIFE.tall] of L) {
      const s = spot(at[0], at[1], box, tall); if (!s) continue; const dx = Math.abs(x - s.x), top = tall < 1 ? s.top : Math.min(s.top, s.y - 2 * LIFE.finger), wide = Math.max(q?.at.go ? LIFE.moving : LIFE.finger, s.cell * 0.6);
      if (q && !greeter?.quiet?.(q)) { const far = Math.hypot(Math.max(0, dx - s.cell * 0.3), Math.max(0, top - y, y - s.y - 8)); if (far <= off) { off = far; side = hit(at, q); } }
      if (dx > wide || y > s.y + 8 || y < top) continue;
      const d = dx - s.y / 1e4; if (d < near) { near = d; best = hit(at, q); } // 一樣近：站前面的
    }
    return near < Infinity ? best : side;
  }
  function mind(q) { // 他照行程現在在忙什麼
    const o = q.at, a = q.a, here = o.go || o.seat < 0 ? null : town.nodes[town.seats[o.seat][2]], next = a.trips[a.k + (o.go ? 0 : 1)], host = n => { const k = n.m?.[0]; if (k === undefined) return null; const nm = sent.get(still.get(STILL + k))?.nm?.split('#')[0].trim(); return { who: town.data.still[k][0], name: /[\u4e00-\u9fff]/.test(nm ?? '') ? nm : null }; };
    if (here && o.left >= 4000) {
      if (here.k === 'friend' || here.k === 'meet') { const pal = line.find(p => p !== q && p.on && !p.at.go && !p.guest && p.at.seat >= 0 && town.nodes[town.seats[p.at.seat][2]] === here); return pal ? { why: 'chat', who: pal.p.who } : here.m?.length ? { why: 'chat', ...host(here) } : { why: 'free' }; }
      return { why: here.k === 'shop' ? 'shop' : 'free' };
    }
    const to = next && town.nodes[town.seats[next.to][2]]; if (!to || to.k === 'sight' || to.k === 'home') return { why: 'free' };
    return to.k === 'friend' ? { why: 'friend', ...host(to) } : { why: to.k };
  }
  // ---- NPC 主動打招呼（odin-town-greet.mjs，頁面可以探索時才載入）：這裡只告訴它誰在哪、接下來會在哪
  const ahead = (q, after, out) => { const ms = last + after; return town.where(q.a, town.time(ms), out); };
  const guests = {
    at: touched, mind, here: ({ q }) => { const e = q.on && !q.leaving && (!q.stand || stands.get(q.gid) === q) ? get(q.gid) : null; return e ? { q, x: e.position[0], y: e.position[1], d: q.shown ?? q.at.d } : null; }, // here：按下時點到的那位，放開時走到哪了；離開視野、換圖了就是空的
    pause(q) { if (q.at.go && q.lag < LIFE.halt * 1.5) { q.halt = now() + LIFE.halt; q.lag ||= 1; whereIs(q, town.time(last), q.at); } glance(q, [mx, my], now(), LIFE.halt); }, // 停一下、看玩家
    foot(q, box) { const e = q?.on && !q.out && get(q.gid); return e ? spot(e.position[0], e.position[1], box) : null; },
    scene: id => { const q = line.find(v => v.guest && v.p.who === id), s = q && scene(q); return s ? sight.hello(id, s) : null; }, // 看風景的人主動開口：說現場的話，算進今天的次數
    doing: q => { const s = scene(q); return s ? sight.doing(q.p.who, s) : null; }, // 聊天的現場資訊：他在哪、在做什麼（代號）
    loading, folk: me => { const home = new Map(town?.agents.map(a => [a.p, town.data.seats[a.home]])); return people.flatMap((p, k) => (p.c.walk && home.has(k) ? [{ id: p.who, d: apart(home.get(k), me) }] : [])); }, // 這座城會走動的每一位：離他家多遠（只用來排先後）
    nearby: r => [...line.filter(q => q.on && q.fade >= 1 && !q.leaving && !q.out && q.near <= r).map(q => ({ q, d: q.near })), ...[...sent.values()].map(e => [Math.max(Math.abs(e.x - mx), Math.abs(e.y - my)), e]).filter(([d, e]) => d <= r && !whose(e)?.own).map(([d, e]) => ({ q: standing(e), d })).filter(p => p.q && !greeter.quiet(p.q))], // 走幾步就點得到、可以聊的人（走動的和站著的）
    look: q => picture(q.p.c.walk, q.p.who), // 沒有人像的人，橫幅用他自己的走路圖
    now, hero: () => { const p = hero()?.position; return p ? [p[0], p[1]] : null; }, walkable, ready: () => on && (!curtain || now() - entered >= LIFE.veil), // 真人多、手機吃力只少放走動的人（quota），打招呼照來：一次本來就只有一位
    people: r => line.filter(q => q.on && q.fade >= 1 && !q.leaving && q.p.own && Math.abs(q.off) < 0.05 && q.near <= r && greets(q) && town.now(q.lap, last + LIFE.visit, stays(q)) === q.a).map(q => ({ q, x: q.at.x, y: q.at.y, d: q.near })), // 快要出城的不來
    busy: after => { // after 毫秒後每個人站哪
      const L = crowded.map(p => [p[0], p[1]]), o = {}; for (const q of actors) { if ((q.on || q.a.rank < share * 100) && town.distance(q.a, town.time(last + after), mx, my)[0] < LIFE.about && ahead(q, after, o).on && apart([o.x, o.y], [mx, my]) < LIFE.about) L.push([o.x, o.y, q]); }
      for (const e of sent.values()) if (!whose(e)?.own && apart([e.x, e.y], [mx, my]) < LIFE.about) L.push([e.x, e.y]); return L;
    },
    next: (q, after) => { const o = {}; for (let t = after; t < after + LIFE.visit; t += 500) if (ahead(q, t, o).on && !o.go && o.a >= 1 && o.left >= 1500) return { x: o.x, y: o.y, d: o.d, t }; return null; }, // 劇本下一次讓他站著的位子
    toward: q => { const o = ahead(q, 0, {}), g = q.a.trips[q.a.k + (o.go ? 0 : 1)]; return g ? town.seats[g.to].slice(0, 2) : null; }, // 他本來要去的地方：講完往那邊走
    back: (q, x, y) => { const o = ahead(q, 0, {}); return o.on && apart([o.x, o.y], [x, y]) < 0.3; }, // 劇本已經走到他站的地方：可以接手了
    // 附近沒有合適的人：從鏡頭外請一位。edge：鏡頭邊外 2～4 格、從玩家腳下走得到的格子（choose 收人的界線 ring 以內）
    edge: () => { if (!actors.length) return [];
      const open = [[Math.round(mx), Math.round(my)]], seen = new Set([open[0][0] * 4096 + open[0][1]]), L = [];
      for (const [x, y] of open) { if (!sees(x, y, 2)) L.push([x, y]); for (const [i, j] of STEP) { const X = x + i, Y = y + j, k = X * 4096 + Y; if (seen.has(k) || !walkable(X, Y) || (i && j && !(walkable(X, y) && walkable(x, Y))) || !sees(X, Y, LIFE.ring[0])) continue; seen.add(k); open.push([X, Y]); } }
      return L;
    },
    call: (fits, roll) => { // 圖還沒解好就先去解，下一次再問；選定了就等他，不一直換人
      const can = q => !q.on && q.p.own && !q.p.bad && !elsewhere.has(q.p.c.id) && fits(q) && greets(q) && town.now(q.lap, last, stays(q)) === q.a && town.now(q.lap, last + LIFE.visit, stays(q)) === q.a;
      if (!called || !actors.includes(called) || !can(called)) { const L = actors.filter(can); called = L[Math.floor(roll() * L.length)] ?? null; }
      return called && ready(called.p, now()) ? called : null;
    },
    bring: (q, x, y) => { called = null; q.at = { on: true, a: 1, x, y, d: 0, go: false, seat: -1, left: 0 }; q.again = 0; put(q, 1); if (q.on && !line.includes(q)) line.push(q); return q.on; },
    off: q => { away(q); q.again = 0; },
    emo: (q, id) => { if (get(q.gid)) { emit({ e: 'emo', id: q.gid, emo: id }); told++; heard(); } }, say: (q, text) => { const talk = get(q.gid)?.dialog; if (talk) { talk.set(text); bubble(talk, text); } },
    show: q => { if (q.stand) return false; const e = get(q.gid), front = Boolean(e) && FRONT.has(((view().direction ?? 0) + e.direction + 8) % 8); if (front) e.setAction(SHOW); return front; },
  };

  let called = null; // 正在請誰來
  let trail = null, since = 0, followed = null, lost = 0, began = 0, noticed = 0, hx = 0, hy = 0, vx = 0, vy = 0;
  const marked = q => [q.p.who, q.p.c.at && `${map}:${q.p.c.id}:${q.p.c.at}`].some(who => who && greeter?.marked?.(who) === true); // 頭上有劇情記號：真人多、手機吃力也照放，不然主線會找不到人；只受畫得下幾位（seats）限制
  function choose(ms, u, me, p0, veiled) { // veiled：載入畫面還蓋著、剛從背景回來：直接就定位
    const fresh = [], soon = [], round = ++rounds, gap = Math.max(0.05, (p0 - since0) / 1000); let best = null, walking = 0, wake = Infinity;
    vx = Math.abs(me[0] - hx) < 8 ? (me[0] - hx) / gap : 0; vy = Math.abs(me[1] - hy) < 8 ? (me[1] - hy) / gap : 0; hx = me[0]; hy = me[1]; since0 = p0; // 主角走多快：前面先備好
    crowded = others(); quota();
    for (const p of people) if (!p.own && !p.bad) handOver(p);
    const close = [];
    for (const q of actors) {
      if (q.on && !get(q.gid)) q.on = false; // 同一張圖傳送、重連時，Legacy 把所有人都清掉了
      const a = elsewhere.has(q.p.c.id) ? null : town.now(q.lap, ms, stays(q)) ?? (q.guest ? q.a : null); if (!a) { away(q); q.at.on = false; q.near = Infinity; continue; } // 出門旅行，不在這座城
      if (a !== q.a) { q.a = a; q.again = 0; }
      if (p0 < q.again) continue; // 還遠得很
      const [d, left] = town.distance(q.a, u, me[0], me[1], LIFE.early);
      if (d > LIFE.early && !q.guest && !q.lag) { away(q); q.near = Infinity; q.again = p0 + Math.max(1, Math.min(LIFE.slow, left / 1.6, (d - LIFE.early) / LIFE.closing * 1000)); continue; }
      whereIs(q, u, q.at); q.near = q.at.on ? apart([q.at.x, q.at.y], me) : Infinity;
      if (q.at.on && q.near > LIFE.early && !q.on && !q.guest) { q.again = p0 + Math.min(LIFE.slow, (q.near - LIFE.early) / LIFE.closing * 1000); continue; } // 這一趟會經過附近，人現在還遠
      close.push(q); if (!q.at.on && q.at.left > 0) wake = Math.min(wake, q.at.left + 50); // 正要從屋裡出來：那一刻就看，淡入到一半才放得上去
      if (q.on) { if (!q.at.on || (!sees(q.at.x, q.at.y, LIFE.ring[1]) && !(q.guest && greeter.coming(q)))) away(q); else if (q.at.go && !q.guest && sees(q.at.x, q.at.y, 0)) { walking++; if (q.near <= LIFE.follow && q.near < (best?.near ?? Infinity)) best = q; } continue; }
      if (!q.p.own || (q.a.rank >= share * 100 && !marked(q))) continue;
      if (q.at.on && sees(q.at.x, q.at.y, LIFE.ring[0])) { fresh.push(q); continue; }
      if (!veiled && (q.a.i + round) % 4) continue; // 往後看幾秒最花時間：四次輪完一遍（一秒）
      const seen = {}; for (const [k, t] of LIFE.ahead.entries()) { whereIs(q, (u + t) % town.T, seen); if (seen.on && sees(seen.x - vx * Math.min(2, t / 1000), seen.y - vy * Math.min(2, t / 1000), LIFE.ring[0])) { soon.push([k, q.near, q]); break; } }
      whereIs(q, u, seen); // 查完未來，接回現在這一趟
    }
    follow(best, p0, me);
    line = actors.filter(q => q.on);
    const left = seats(), room = Math.max(0, Math.min(Math.ceil(LIFE.most * share), left)); let many = line.length; // 讓位時總數也少：橫放看得寬，光照比例少放還是很多
    for (const q of line.toSorted((a, b) => b.near - a.near)) { q.leaving = false; if (many <= room || q.guest || (many <= left && marked(q))) continue; if (!sees(q.at.x, q.at.y, 0)) { away(q); many--; } else if (left <= 0) { q.leaving = true; many--; } } // 名額變少：先收鏡頭外的，鏡頭內的等他走出去
    if (walking) busyAt = p0;
    for (const q of fresh.toSorted((a, b) => marked(b) - marked(a) || a.near - b.near)) {
      if (!ready(q.p, p0) || many >= (marked(q) ? left : room)) continue;
      const hidden = !sees(q.at.x, q.at.y, 0) || q.at.a < 1; if (!hidden && !veiled && p0 - busyAt < LIFE.bare) continue; // 圖來晚了、人已經在鏡頭內：先不放，免得憑空冒出來；鏡頭內空了好幾秒才淡入
      put(q, hidden || veiled ? 1 : 0); many++; if (q.at.go) busyAt = p0; if (!hidden && !veiled) popped++;
    }
    for (const [, , q] of soon.toSorted((a, b) => a[0] - b[0] || a[1] - b[1])) ready(q.p, p0);
    line = actors.filter(q => q.on); for (const q of line) if (held.has(q.p.c.walk)) held.set(q.p.c.walk, p0);
    release(p0, LIFE.spare); // 一次放一位，不擠在同一格
    talk(ms, close);
    due = p0 + Math.min(wake, apart(me, looked) < 0.01 && !veiled && !fresh.length ? LIFE.check * 2 : LIFE.check); looked = [me[0], me[1]]; // 主角站著：人半秒走不到 1.5 格，4 格外就先放好了
  }
  let looked = [NaN, NaN]; // 上次看誰該在場時，主角站哪
  let party = { day: NaN, map: null, show: null }; // 今天的煙火幾點放：一天算一次
  let since0 = 0, busyAt = 0, popped = 0, rounds = 0;
  function quota() { // 真人多、手機吃力：少放幾位。門檻上去、下來不一樣，不會忽有忽無
    const n = crowded.length; let want = 1; for (const [up, down, k] of LIFE.busy) if (n >= up || (share <= k && n >= down)) { want = k; break; }
    share = tired() ? Math.min(want, LIFE.tired) : want;
  }
  function follow(q, p0, me) { // 同一位在旁邊走了 5 秒＝玩家在跟他；離開 10 秒才算不跟了
    if (q !== trail) { trail = q; since = p0; }
    if (q && q !== followed && p0 - since > LIFE.stick) { followed = q; began = since; noticed = 0; }
    if (followed?.near <= LIFE.follow + 3) lost = p0;
    if (followed && p0 - lost > LIFE.lose) followed = null;
    if (!followed || !(p0 - began > LIFE.notice[noticed]) || !followed.on || followed.at.go || followed.at.left < 1500 || followed.near > LIFE.follow || loud()) return;
    const { gid, p: { c } } = followed; // 被跟久了：下次停下來時有反應（彩蛋；只在自己的手機上，不改行程）
    glance(followed, me, p0, LIFE.stare);
    began = Math.max(began, p0 - LIFE.notice[noticed]); // 他走了很久才停：第二個反應也要再隔一陣子，不會兩個連著冒
    emit({ e: 'emo', id: gid, emo: noticed++ ? { quick: 7, cat: 3 }[c.kind] ?? 4 : 1 }); told++; heard();
  }
  function glance(q, at, p0, ms) { q.look = { d: heading(at[0] - q.at.x, at[1] - q.at.y), since: p0, from: q.shown ?? q.at.d, until: p0 + ms }; } // 轉過去看一眼

  function draw(q, u, ms, me, moved, p0) {
    const e = get(q.gid), a = whereIs(q, u, q.at);
    if (!e) { q.on = false; return; }
    q.fade = Math.min(1, q.fade + (q.leaving ? -ms : ms) / LIFE.pop);
    if (!a.on || q.fade <= 0) { away(q); return; } // 進屋了、名額讓給別人了
    let x = a.x, y = a.y;
    if (!q.guest && (a.go || q.off)) [x, y] = aside(q, a, me, ms); // 來打招呼的找路時已經避開真人，再側身會讓到牆裡、彈回來
    e.position[0] = x; e.position[1] = y; e.position[2] = height(x, y) + (q.guest || q.a.sight ? a.hop : 0); if (q.a.sight) perform(q, a, e);
    e.effectColor[3] = a.a * q.fade;
    if (a.go) { if (e.action !== 1) e.setAction(WALKING); e.walk.dist = a.s; e.direction = q.shown = a.d; q.look = null; return; }
    if (e.action === 1) { e.setAction(IDLE); stagger(q, e); }
    if (moved && !q.guest && apart([a.x, a.y], me) <= LIFE.glance && Math.abs(a.x - me[0]) + Math.abs(a.y - me[1]) > 0.5 && (!q.look || q.look.until < p0 + 300)) glance(q, me, p0, LIFE.look); // 只在自己的手機上，不影響行程
    const L = q.look, over = L ? p0 - L.until : 0;
    e.direction = q.shown = L && a.left > 500 ? (over < 0 ? spin(L.from, L.d, p0 - L.since) : spin(L.d, a.d, over)) : a.d;
    if (over > 400) q.look = null;
  }
  function perform(q, a, e) { // 看風景的人：歪一下、冒表情、自言自語（全甲板的句子已經錯開）
    e.g8lLean = q.guest ? 0 : a.tilt; const c = a.cue; if (!c || q.guest || c.t === q.cue) return; q.cue = c.t; if (!sees(e.position[0], e.position[1], 0)) return;
    const v = c.stage ? sight.murmur(q.p.who, town.state(q.a, last).f, c) : c, emo = v?.emo ?? null; if (emo !== null && !loud()) { emit({ e: 'emo', id: q.gid, emo }); told++; heard(); } if (v?.text) { guests.say(q, v.text); if (q.near <= LIFE.early / 4) sight.speak?.(q.p.who, v.text); }
  }
  const scene = q => (q.a?.sight && sight ? town.state(q.a, last) : null), greets = q => { const s = scene(q); return !s || (sight.may(map, last) && sight.greets(q.p.who, s)); }; // 看風景的人什麼時候可以找玩家：甲板平穩、今天次數還有、他有話說。站著不動的 NPC 沒有行程（q.a）
  // 走到真人面前就側身讓過（真人站哪裡劇本不知道）：只挪畫面，往比較空的那一邊，最多不到一格
  function aside(q, a, me, ms) {
    const [i, j] = STEP[a.d], n = Math.sqrt(i * i + j * j), dx = i / n, dy = j / n; let want = 0;
    if (a.go) for (const [ox, oy] of [me, ...crowded]) {
      const f = (ox - a.x) * dx + (oy - a.y) * dy, l = (ox - a.x) * dy - (oy - a.y) * dx; // f 在前面幾格、l 在右邊幾格
      if (Math.abs(f) >= LIFE.reach || Math.abs(l) >= LIFE.body) continue;
      const c = Math.cos(f / LIFE.reach * Math.PI / 2), side = q.off ? Math.sign(q.off) : l > 0 ? -1 : 1, move = side * (LIFE.body + side * l) * c * c; if (Math.abs(move) > Math.abs(want)) want = Math.max(-LIFE.body, Math.min(LIFE.body, move));
    }
    const most = LIFE.sway * ms / 1000; q.off += Math.max(-most, Math.min(most, want - q.off)); if (Math.abs(q.off) < 0.01 && !want) q.off = 0;
    const tx = dy * q.off - q.sx, ty = -dx * q.off - q.sy, far = Math.sqrt(tx * tx + ty * ty), k = far > most ? most / far : 1; q.sx += tx * k; q.sy += ty * k; // 讓到一半轉彎：讓的方向慢慢轉，不一次跳半格
    const x = a.x + q.sx, y = a.y + q.sy;
    return q.off && walkable(Math.round(x), Math.round(y)) ? [x, y] : [a.x, a.y];
  }

  // ---- 說話與招牌動作：每個看得到的地點輪流（內容由時刻決定，每支手機同一句）；不在畫面上的跳過
  function talk(ms, close) {
    const spots = new Map(); for (const q of close) if (q.at.on && !q.at.go && q.at.seat >= 0) { const n = town.seats[q.at.seat][2]; if (!spots.has(n)) spots.set(n, []); spots.get(n).push(q); }
    const day = gameDay(ms); if (party.day !== day || party.map !== map) party = { day, map, show: fireworksShow(map, day) }; const { show } = party, blaze = show !== null && ms >= show.start && ms <= show.end;
    for (const [n, list] of spots) {
      const j = town.slot(n, ms), was = said.get(n); if (was === j) continue;
      said.set(n, j); const t = town.slotAt(n, j), late = ms - t; if (late > 1500) continue;
      const m = list.filter(q => q.at.since - late >= 1000 && q.at.left + late >= 2500).map(q => [q.a.i, q.at.x, q.at.y, q.a.p, q.at.left + late, q.at.since - late]).toSorted((a, b) => a[0] - b[0]);
      if (m.length) for (const k of town.nodes[n].m ?? []) m.push([STILL + k, town.data.still[k][1], town.data.still[k][2], -1, 1e9, 1e9]);
      for (const L of town.chat(n, t, m, town.rains(t), blaze)) queue.push({ t: t + L.wait, ...L });
    }
  }
  function speak(ms, p0) {
    for (let k = queue.length - 1; k >= 0; k--) {
      const s = queue[k]; if (s.t > ms) continue; queue.splice(k, 1); if (ms - s.t > 1500) continue;
      const q = s.who < STILL ? actors[s.who] : null, id = q ? q.on && q.gid : still.get(s.who), e = id ? get(id) : null; if (!e || q?.at.go || q?.guest || q?.out) continue;
      if (q && s.look) glance(q, s.look, p0, LIFE.turn);
      if (s.emo !== undefined) { if (sees(e.position[0], e.position[1], 0) && !loud()) { emit({ e: 'emo', id, emo: s.emo }); told++; heard(); } } else if (s.act && q && e.action === 0 && FRONT.has(((view().direction ?? 0) + e.direction + 8) % 8)) e.setAction(SHOW);
    }
  }
  function loud() { const p0 = now(); while (chats.length && chats[0] <= p0) chats.shift(); return chats.length >= LIFE.crowd; } // 畫面上已經有 3 個表情：站著的人的隨機表情（odin-tw-chatter.mjs）也先不要
  function heard() { chats.push(now() + LIFE.show); }

  // 看不到就不畫（使用者 12/25）：整個人連影子都在畫面外的，這一格什麼都不做，不問劇本、不動 entity（odin-actor-view.mjs 也不畫、不投影）。睡夠了照伺服器時刻算一次現在該在哪；還在外面就接著睡，進來了當格站到該在的地方
  function hidden(q, u, leap) {
    const e = unseen && get(q.gid); if (!e) return false;
    if (leap || q.guest || q.lag || q.leaving || q.fade < 1) { unseen.rouse(e); return q.out = false; }
    if (unseen.asleep(e)) return q.out = true;
    if (!q.out) return false;
    const a = whereIs(q, u, q.at); if (a.on && unseen.outside(e, a.x, a.y, height(a.x, a.y))) return true;
    unseen.rouse(e); q.u = NaN; return q.out = false;
  }

  // 畫面內的人也不用每格問劇本：走著的隔一格照剛才的方向和快慢補一步，站著沒事的四分之一秒問一次。快到轉彎、停下、玩家身邊、正在讓路、淡入淡出、打招呼的照舊每格問
  function coast(q, u, me, moved) { // true＝這一格不用問
    const { at } = q, d = u - q.u; if (!(d > 0) || moved || q.guest || q.lag || q.leaving || q.fade < 1 || q.off || q.look || at.a < 1) return false;
    if (!at.go) return d < LIFE.check && at.left > 1000;
    const e = get(q.gid); if (!q.vs || !e || d > 40 || apart([at.x, at.y], me) < LIFE.reach + 1) return false;
    const [x, y] = [at.x + q.vx * d, at.y + q.vy * d]; e.position[0] = x; e.position[1] = y; e.position[2] = height(x, y); e.walk.dist = at.s + q.vs * d; q.vs = 0; return true;
  }
  function ask(q, u, gap, me, moved, p0) {
    const { x, y, s, d, go } = q.at, dt = u - q.u; draw(q, u, gap, me, moved, p0); q.u = u;
    const { at } = q, on = go && at.go && at.d === d && dt > 0 && dt < 80; q.vx = on ? (at.x - x) / dt : 0; q.vy = on ? (at.y - y) / dt : 0; q.vs = on ? Math.max(0, (at.s - s) / dt) : 0;
  }

  let mx = 0, my = 0, curtain = false;
  function step() {
    const ms = town ? time() : null, me = hero()?.position;
    if (ms === null || !me) return;
    const u = town.time(ms), p0 = now(), gap = last === null ? 0 : ms - last, moved = Math.abs(mx - me[0]) + Math.abs(my - me[1]) > 0.01, leap = Math.abs(gap) > 1000 || Math.abs(mx - me[0]) + Math.abs(my - me[1]) > 8;
    mx = me[0]; my = me[1];
    if (leap) for (const q of actors) q.again = 0; // 從背景回來、被傳到別處：直接到現在該在的位置
    if (last !== null) greeter?.frame(); for (const q of stands.values()) turnTo(q);
    if (p0 >= due || leap || (moved && p0 >= since0 + LIFE.check)) { choose(ms, u, me, p0, leap || (curtain && p0 - entered < LIFE.veil)); for (const q of line) { q.u = u; q.vs = 0; } } // since0：上次看的時候（主角在走也要隔滿 check，不能每格看）。位置剛問過了：補步從現在算起
    for (const q of line) if (q.lag) { if (leap || q.guest) q.lag = q.halt = 0; else late(q, Math.max(0, Math.min(100, gap)), p0); } // 平常沒有人欠
    unseen?.stir(view()); for (const q of line) if (q.on && !hidden(q, u, leap) && (leap || !coast(q, u, me, moved))) ask(q, u, Math.max(0, Math.min(100, gap)), me, moved, p0);
    if (queue.length) speak(ms, p0);
    last = ms;
  }
  function giveUp(error) { // 資料壞了、任何一格出錯：變回現在站著的樣子，這一頁不再試
    broken = true; on = false;
    warn('Odin town life', error);
    try { for (const p of people) handBack(p); } catch (again) { warn('Odin town life', again); }
  }
  function close(next, ms, at) { // 現在到幾秒內會出現在 at 附近的那幾位，由近到遠 [[第幾位, 幾格], …]
    const u = next.time(ms), out = {}, near = new Map();
    for (const lap of next.agents) { const a = next.now(lap, ms); if (a && !near.has(a.p) && next.distance(a, u, ...at, 14)[0] <= 14) { next.where(a, u, out); const d = out.on ? Math.max(Math.abs(out.x - at[0]) * 1.6, Math.abs(out.y - at[1])) : 99; if (d <= 16) near.set(a.p, d); } }
    return [...near].toSorted((a, b) => a[1] - b[1]);
  }
  function leave() { greeter?.leave(); for (const q of stands.values()) turnTo(q); stands.clear(); for (const q of line) away(q); line = []; queue.length = 0; said.clear(); followed = trail = null; last = null; }

  return {
    take,
    enter(name) { // 伺服器送來新的一份視野（進圖、同圖傳送、重連）：從頭來。劇本備好就一開始照劇本；還沒備好的先照舊站著，之後再換手
      leave(); if (name !== map) { if (map !== null) greeter?.moved?.(); undye(); for (const w of held.keys()) forget(w); }
      map = name; sent.clear(); still.clear(); chats.length = 0; town = null; people = []; actors = []; classes.clear();
      sight = sights?.has(name) ? sights : null; const deck = sight?.deck(name) === true; on = lively(name) || (deck && !broken); gone = false; entered = now(); due = -Infinity; curtain = on && (scripted() || deck); busyAt = entered; if (!on) return; greeter?.enter(name);
      const bad = new Set(spoiled); open(name); adopt(true); for (const p of people) if (bad.has(p.c.walk)) Object.assign(p, { bad: true, own: false });
    },
    clear() { for (const p of people) if (p.bad) spoiled.add(p.c.walk); leave(); undye(); on = false; gone = true; }, // 離開這張圖
    frame() { if (!on && wake()) greeter.enter(map); if (!on || !town) return; try { step(); } catch (error) { giveUp(error); } },
    loud, heard, deck: () => sight?.deck(map) === true, // 甲板上：沒有人從外面路過
    sights(v) { // 去看風景的人比進圖晚載好（登入時就站在港口、甲板上）：當場接上，場上的人收掉再淡入一次；已經換手的本地人照舊算換過了
      sights = v; if (map === null || gone || broken || sight || !v.has(map)) return; sight = v; const deck = v.deck(map), own = new Map(people.map(p => [p.who, p]));
      if (deck) on = true; else if (!on || !town) return; // 劇本還沒到：到了那一刻 adopt 自己會帶上
      leave(); adopt(deck); for (const p of people) { const q = own.get(p.who); if (q) Object.assign(p, { own: q.own, bad: q.bad }); } greeter?.enter(map);
    },
    watch(gid, way, ms) { // 抬頭看天上（odin-sky-events.mjs）：停下腳步、轉向那個方位，之後照原路晚一點點走。不是他們＝false
      const q = gid >= GID && gid < GID + SPAN ? line.find(p => p.gid === gid && p.on) : null; if (!q) return false; if (last === null || q.guest) return true;
      if (q.at.go && q.lag < LIFE.halt * 1.5) { q.halt = now() + ms; q.lag ||= 1; whereIs(q, town.time(last), q.at); }
      glance(q, [q.at.x + way[0] * 50, q.at.y + way[1] * 50], now(), ms); return true;
    },
    greet(make) { greeter = make(guests); wake(); if (on) greeter.enter(map); },
    elsewhere(id, out) { if (out) elsewhere.add(id); else elsewhere.delete(id); due = -Infinity; }, // 這支手機把他演在別處（野外）：城裡先不畫，也不會來打招呼；false＝照行程回來
    async around(name, at) { // logo 階段：進場時畫面上會有哪幾位（頁面先載他們第一句的聲音）
      open(name); await opened.get(name); const ms = broken ? null : time(), next = towns.get(name); return ms === null || !next ? [] : close(next, ms, at).map(([p, d]) => { const c = next.data.cast[p]; return { id: c.local ? `${name}:${c.id}:${c.at}` : c.id, d }; });
    },
    owns: entity => entity.GID >= GID && entity.GID < GID + SPAN, gidOf: who => line.find(q => q.on && q.fade >= 1 && !q.leaving && is(q.p.c, String(who)))?.gid ?? null,
    stay(name, list) { if (kept.map !== name) { kept.map = name; kept.who.clear(); } for (const who of list) kept.who.add(String(who)); },
    spot(who) { const q = line.find(q => q.on && q.at.on && is(q.p.c, String(who))); if (q) return q.at; const p = town?.data.map === map && last !== null ? castAt(town, who) : -1; return p < 0 ? null : placeOf(town, p, last, { stay: true }); }, // 他現在在哪（小地圖用）：畫著的照畫的，遠的照劇本
    rows(name, list, at) { // 進場前先解好的圖：名單上的人換成「現在到幾秒內會出現在 at 附近的那幾位」的走路圖
      const ms = broken ? null : time(), next = towns.get(name);
      if (ms === null || !next) return list;
      const cast = next.data.cast, near = close(next, ms, at);
      const picked = [...near].slice(0, 12).map(([p]) => cast[p]), mine = new Set([...cast.filter(c => c.at && !c.local).map(c => c.id), ...(next.data.gone ?? []).map(r => r[0])]);
      return [...picked.map(c => [c.walk, ...at, path(c.walk), c.spr, c.act_]), ...list.filter(r => !mine.has(r[0]) && !cast.some(c => c.local && c.id === r[0] && c.at[0] === r[1] && c.at[1] === r[2]))];
    },
    waiting: () => (curtain &&= on && town !== null && clock() !== null && now() - entered < LIFE.veil && (last === null || (line.length < Math.min(LIFE.most, seats()) && actors.some(q => !q.on && q.p.own && !q.p.bad && q.a.rank < share * 100 && q.near < 20 && q.at.on && sees(q.at.x, q.at.y, 0))))),
    diagnostics: () => ({ on, broken, ready: town !== null, map, t: last, u: town && last !== null ? town.time(last) : null, shown: line.filter(q => q.on).length, walking: line.filter(q => q.on && q.at.go && sees(q.at.x, q.at.y, 0)).length, popped, told, poses, share, looks: held.size, own: people.filter(p => p.own).length, bad: people.filter(p => p.bad).length, followed: followed?.p.c.id ?? null, noticed: followed ? noticed : 0, people: line.filter(q => q.on).map(q => ({ i: q.a.i, id: q.p.c.id, gid: q.gid, x: q.at.x, y: q.at.y, d: q.at.d, go: q.at.go })) }),
  };
}
const spoiled = new Set(); // 圖解不開的走路版：這一頁不再試
