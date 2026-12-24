// G8L-211 會生活的城鎮：把當天的行程（odin-town-plan.mjs）畫到 Legacy 的畫面上。先關著，網址加 ?life=new 才開（記在這支裝置上；?life=old 取消）。
// 沒有自己的計時器、不對伺服器送任何東西：frame() 掛在 Legacy 每格的回呼裡（odin-rbl-stage.mjs minimapFrame），開著時只多讀一份資料檔和走路圖。
// 走路不用 Legacy 的走格子：每格直接寫 entity 的位置、面向、走了幾格（walk.total 一直是 0，EntityWalk.js:659 就不插手；腳步動畫照走了幾格推進，EntityRender.js:983-1016，不會滑步）。
// 做法同守護者與天翼 NPC 的表情（odin-rbl-stage.mjs spawnGuardian、odin-tw-chatter.mjs）：只在畫面上的人。伺服器上的 NPC 一步都沒動，服務照舊。
// ★同一位任何時刻恰好一個：伺服器送來的那一位（站在原位）和照行程走的這一位二選一，由 own 決定；換手只在「行程也說他正站在原位」或那一位不在畫面上的時候。
import { GAME_DAY, GAME_EPOCH, WEATHER, fireworksShow, gameDay, segmentAt, weatherOfSegment } from './odin-gfx-sky.mjs';
import { heading, spin } from './odin-town-path.mjs';
import { PLAN, STILL, createTown } from './odin-town-plan.mjs';

export const LIFE = Object.freeze({
  near: 17, far: 20, early: 28, // 主角幾格內放進畫面、幾格外收掉、幾格內先把圖解好（直式手機最遠看得到 12 格，轉鏡頭、跑幾步都有餘裕）
  soon: [0, 10000, 20000, 30000], // 進場前預載：現在到 30 秒內會走進來的人
  most: 15, // 同時最多畫幾位（共用名額 seats 給得更少就聽它的）
  check: 250, slow: 4000, closing: 10, // 多久重看一次誰該在畫面上；離得遠的照「最快每秒靠近幾格」算出還要多久才可能走近，那之前不看（最久 slow）
  ahead: 30000, slice: 4, late: 8, // 行程往前排多久、每格最多花幾毫秒排（剛進來、從背景回來要補排時多一點）
  pop: 400, veil: 6000, // 在畫面裡出現、收掉的淡入淡出；剛進圖時最多讓載入畫面等多久
  jump: 3000, drift: 0.1, // 時鐘差超過這麼多就直接跳，不然每秒最多追 0.1 秒（人不會閃一下）
  follow: 5, stick: 5000, lose: 10000, // 玩家在跟誰：幾格內、跟多久才算、離開多久才取消
  glance: 2, look: 1500, // 玩家從幾格內走過，站著的人看過去多久
  notice: [40000, 90000], stare: 2800, // 被跟多久會有反應、看你多久
  crowd: 3, show: 3000, hear: 10, // 主角幾格內同時最多幾個表情（連站著的人的隨機表情一起算）、亮多久
});
const GID = 1960000000; // 只在畫面上的人用的編號：離 rAthena 的 NPC 編號（1.1 億起）很遠
const IDLE = Object.freeze({ action: 0, frame: 0, repeat: true, play: true }), WALKING = Object.freeze({ action: 1, frame: 0, repeat: true, play: true }), SHOW = Object.freeze({ action: 2, frame: 0, repeat: false, play: true, next: IDLE });

const FRONT = new Set([0, 1, 2, 6, 7]); // 面向鏡頭的五個方向（EntityRender.js:796-800）：招牌動作只有這幾張圖

export function lifeChoice(search = globalThis.location?.search ?? '', store = null) { // 寫法同 odin-glass.mjs leanChoice。回 true＝開
  let q = null;
  try { q = new URLSearchParams(search).get('life'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-life', q); else q = store.getItem('g8l-life'); } catch { /* 存不了：只照網址 */ }
  return q === 'new';
}
const VERSION = Object.freeze({ g8l_hub: 'bcffba66355f' }); // 資料檔內容的雜湊（gen-town-life.mjs --write 會改）：換資料就換網址，同一版程式的每支手機一定拿到同一份
export const lifeUrl = map => `/ro/data/town-life/${map}.json?v=${VERSION[map]}`;
const read = map => fetch(lifeUrl(map)).then(r => { if (!r.ok) throw new Error(`town life ${r.status}`); return r.json(); });
const apart = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

// clock()：伺服器時刻，還沒校正回 null；hero()：主角的 entity；get(編號)、drop(編號)：Legacy 的人物；emit(事件)：只給畫面的事件；
// camera()：Legacy 鏡頭轉到哪個方向；evict(編號)：收掉伺服器送的那一位；restore(事件)：把收著的伺服器事件還給 Legacy；height(x, y)：地面高度；path(外觀)：圖檔路徑；
// loaded(外觀)、decode(外觀, 完成)：圖解好了沒、去解；seats()：路人還能畫幾位（舞台的共用名額，和怪同一種：單張圖）；idle(fn)：有空時做；warn：出錯時說一聲
export function createTownLife({ map = 'g8l_hub', clock, hero, camera = () => 0, get, drop, emit, evict, restore, height, path, loaded, decode, seats = () => LIFE.most, idle = () => {}, load = read, now = () => performance.now(), warn = () => {} }) {
  let town = null, plan = null, day0 = 0, people = [], on = false, broken = false;
  let entered = 0, due = -Infinity, last = null, // due：下一次要重看誰該在畫面上的時刻
    told = 0, poses = 0, line = []; // line：現在畫面上的人，逐格只算他們
  const classes = new Map(), sent = new Map(), still = new Map(), chats = []; // sent：伺服器這次視野裡的 NPC（編號 → 事件）；still：站著不動、會回話的人的編號；chats：站著的人隨機表情亮到什麼時候
  void Promise.resolve().then(() => load(map)).then(data => {
    town = createTown(data);
    people = data.cast.map((c, i) => ({ i, c, gid: GID + i, own: false, server: null, on: false, bad: false, missed: 0, asked: false, fade: 0, leaving: false, look: null, near: Infinity, again: 0, at: {} }));
    for (const p of people) classes.set(p.c.id, p);
    for (const e of sent.values()) meet(e);
    warm();
  }).catch(giveUp);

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
  // 行程排到 t 之後一點；還在補排（剛進來、從背景回來）就多花一點時間。回傳排到了沒
  function planned(ms) {
    const day = gameDay(ms);
    if (plan?.day !== day || ms - day0 < plan.done - PLAN.keep) { // 換日；或時鐘被往回校到留著的行程之前（重連、伺服器換機）：整天重排
      const from = day0 = GAME_EPOCH + day * GAME_DAY, show = fireworksShow(map, day);
      plan = town.day(day, { rain: at => WEATHER[weatherOfSegment(map, segmentAt(from + at))].rain > 0.3, show: show && [show.start - from, show.end - from] }); last = null;
    }
    const t = ms - day0, end = now() + (plan.done < t ? LIFE.late : LIFE.slice);
    if (plan.done < Math.min(GAME_DAY, t + LIFE.ahead)) plan.run(t + LIFE.ahead, () => now() < end);
    return plan.done >= Math.min(GAME_DAY, t);
  }
  function warm() { const ms = town && !broken ? time() : null; if (ms !== null && !planned(ms)) idle(warm); } // 載入時先把今天到現在的行程排好

  // ---- 和伺服器送來的那一位交接
  function meet(e) { // 記下名單上的人、會回話的人現在的編號。和資料的原位對不上（Native 搬過家）就不認，照舊站著
    const p = classes.get(e.cls);
    if (p && e.x === p.c.at[0] && e.y === p.c.at[1]) p.server = e.id;
    for (const [k, [cls, x, y]] of town.data.still.entries()) if (e.cls === cls && e.x === x && e.y === y) still.set(STILL + k, e.id);
    return p?.server === e.id ? p : null;
  }
  function take(e) { // 伺服器事件先經過這裡。true＝收著，不給 Legacy。關著的時候也記，打開時才知道誰已經站在那裡
    if (e.e === 'in' && e.kd === 'npc') { sent.set(e.id, e); return town !== null && meet(e)?.own === true; }
    const p = classes.get(sent.get(e.id)?.cls), mine = p?.server === e.id;
    if (e.e === 'out') { sent.delete(e.id); if (mine) p.server = null; }
    return mine && p.own;
  }
  function handOver(p) { // 站在原位的 → 照行程走的
    if (p.server !== null && get(p.server)) {
      const { at, c } = p;
      if (!at.on || at.go || Math.abs(at.x - c.at[0]) + Math.abs(at.y - c.at[1]) > 0.1 || !ready(p)) return; // 等到行程也說他站在這裡，換過去看不出來
      evict(p.server); p.own = true; put(p, 1);
      return;
    }
    if (p.server !== null) evict(p.server); // 還在排隊、沒畫出來
    p.own = true;
  }
  function handBack(list) { // 照行程走的 → 站在原位的
    const mine = list.filter(p => p.own);
    for (const p of mine) { away(p); p.own = false; }
    for (const p of mine) if (p.server !== null) restore(sent.get(p.server));
  }

  // ---- 放進畫面、收掉
  function ready(p) { // 圖解好了沒；沒有就排去解，一次一位。兩次都解不開（圖還沒放上去）就算了，這一位照舊站著
    if (loaded(p.c.walk)) return true;
    if (!p.bad && !people.some(q => q.asked)) { p.asked = true; decode(p.c.walk, () => { p.asked = false; due = -Infinity; if (!loaded(p.c.walk) && ++p.missed > 1) { p.bad = true; if (p.own) handBack([p]); } }); }
    return false;
  }
  const stagger = (p, e) => { e.animation.tick -= (p.i * 7919) % 30000; }; // 大家的站姿不要同步晃
  function put(p, fade) {
    emit({ e: 'in', at: 0, id: p.gid, kd: 'npc', cls: p.c.walk, x: Math.round(p.at.x), y: Math.round(p.at.y), dir: 0, st: 0, spd: 200, opt: 0, lv: 1, nm: '', src: 'sight' });
    const e = get(p.gid);
    p.on = Boolean(e); p.fade = fade; p.leaving = false;
    if (e) stagger(p, e);
  }
  function away(p) { if (get(p.gid)) drop(p.gid); p.on = false; p.look = null; p.again = 0; }
  const whereIs = (p, t, out) => { poses++; return plan.where(plan.people[p.i], t, out); };

  // 誰該在畫面上：玩家正在跟的先，再來離主角近的；在屋裡的不算
  let trail = null, since = 0, followed = null, lost = 0, began = 0, noticed = 0;
  function choose(t, me, p0) {
    const veiled = p0 - entered < LIFE.veil / 3; // 還在載入畫面後面：不用淡入，一次多放幾位
    let best = null;
    for (const p of people) {
      if (p.on && !get(p.gid)) { p.on = false; p.again = 0; } // 同一張圖傳送、重連時，Legacy 把所有人都清掉了
      if (p0 < p.again) continue; // 還遠得很
      whereIs(p, t, p.at);
      p.near = p.at.on ? apart([p.at.x, p.at.y], me) : Infinity;
      // 在屋裡的：出門那一刻剛好再看（不管哪支手機都同一刻出現）；其他人湊在同一格一起看
      p.again = p.near === Infinity ? p0 + Math.max(1, Math.min(LIFE.slow, plan.until(plan.people[p.i], t) - t)) : Math.ceil((p0 + Math.max(1, Math.min(LIFE.slow, (p.near - LIFE.early) / LIFE.closing * 1000))) / LIFE.check) * LIFE.check;
      if (!p.own && !p.bad) handOver(p);
      if (p.own && (p.near <= LIFE.early || (!p.at.on && comesOut(p, t, me)))) ready(p);
      if (p.on && p.at.go && p.near <= LIFE.follow && p.near < (best?.near ?? Infinity)) best = p;
    }
    follow(best, p0, me);
    const want = people.filter(p => p.own && p.near <= (p.on ? LIFE.far : LIFE.near)).toSorted((a, b) => (b === followed) - (a === followed) || a.near - b.near), room = Math.max(0, Math.min(LIFE.most, seats()));
    let fresh = veiled ? 3 : 1;
    for (const [k, p] of want.entries()) {
      p.leaving = k >= room;
      if (!p.leaving && !p.on && fresh > 0 && ready(p)) { put(p, veiled ? 1 : 0); fresh--; }
    }
    for (const p of people) if (p.on && !want.includes(p)) away(p);
    line = people.filter(p => p.on);
    due = p0 + LIFE.check; for (const p of people) due = Math.min(due, p.again);
  }
  const comesOut = (p, t, me) => { const a = whereIs(p, t + LIFE.soon[1], {}); return a.on && apart([a.x, a.y], me) <= LIFE.early; }; // 在屋裡、等一下就從旁邊那扇門出來
  function follow(p, p0, me) { // 同一位在旁邊走了 5 秒＝玩家在跟他；離開 10 秒才算不跟了
    if (p !== trail) { trail = p; since = p0; }
    if (p && p !== followed && p0 - since > LIFE.stick) { followed = p; began = since; noticed = 0; }
    if (followed?.near <= LIFE.follow + 3) lost = p0;
    if (followed && p0 - lost > LIFE.lose) followed = null;
    if (!followed || !(p0 - began > LIFE.notice[noticed]) || !followed.on || followed.at.go || followed.near > LIFE.follow || loud()) return;
    const { gid, c } = followed; // 被跟久了：下次停下來時有反應（彩蛋；只在自己的手機上，不改行程）
    glance(followed, me, p0, LIFE.stare);
    emit({ e: 'emo', id: gid, emo: noticed++ ? { quick: 7, cat: 3 }[c.kind] ?? 4 : 1 }); told++;
  }
  function glance(p, me, p0, ms) { p.look = { d: heading(me[0] - p.at.x, me[1] - p.at.y), since: p.look?.since ?? p0, until: p0 + ms }; } // 轉過來看玩家一眼

  function draw(p, t, ms, me, moved, p0) {
    const e = get(p.gid), a = whereIs(p, t, p.at);
    if (!e) { p.on = false; return; }
    p.fade = Math.min(1, p.fade + (p.leaving ? -ms : ms) / LIFE.pop);
    if (!a.on || p.fade <= 0) { away(p); return; } // 進屋了、名額讓給別人了
    e.position[0] = a.x; e.position[1] = a.y; e.position[2] = height(a.x, a.y);
    e.effectColor[3] = a.a * p.fade;
    if (a.go) { if (e.action !== 1) e.setAction(WALKING); e.walk.dist = a.s; e.direction = a.d; p.look = null; return; }
    if (e.action === 1) { e.setAction(IDLE); stagger(p, e); }
    if (moved && apart([a.x, a.y], me) <= LIFE.glance && far(a, me) > 0.5) glance(p, me, p0, Math.max(LIFE.look, (p.look?.until ?? 0) - p0)); // 只在自己的手機上，不影響行程
    const L = p.look, over = L ? p0 - L.until : 0;
    e.direction = L ? (over < 0 ? spin(a.d, L.d, p0 - L.since) : spin(L.d, a.d, over)) : a.d;
    if (over > 400) p.look = null;
  }
  const far = (a, b) => Math.abs(a.x - b[0]) + Math.abs(a.y - b[1]);

  // ---- 說話與招牌動作：行程排好的那一刻播；不在畫面上的跳過
  function speak({ who, emo }) {
    const p = who < STILL ? people[who] : null, id = p ? p.on && p.gid : still.get(who), e = id ? get(id) : null;
    if (!e) return;
    if (emo !== undefined) { emit({ e: 'emo', id, emo }); told++; } else if (p && e.action === 0 && FRONT.has((camera() + e.direction + 8) % 8)) e.setAction(SHOW);
  }
  function loud() { // 站著的人的隨機表情（odin-tw-chatter.mjs）現在先不要：加上行程前後 3 秒的，主角附近已經有 3 個
    const at = hero()?.position, p0 = now();
    if (!on || !plan || last === null || !at) return false;
    while (chats.length && chats[0] <= p0) chats.shift();
    let n = chats.length;
    plan.between(last - LIFE.show, last + LIFE.show, s => { if (s.emo !== undefined && apart([s.x, s.y], at) <= LIFE.hear) n++; });
    return n >= LIFE.crowd;
  }

  let mx = 0, my = 0;
  function step() {
    const ms = town ? time() : null, me = hero()?.position;
    if (ms === null || !me || !planned(ms)) return; // 還在補排：停在原處，排完直接到現在該在的位置
    const t = ms - day0, p0 = now(), gap = last === null ? 0 : t - last, moved = Math.abs(mx - me[0]) + Math.abs(my - me[1]) > 0.01;
    mx = me[0]; my = me[1];
    if (Math.abs(gap) > 1000) for (const p of people) p.again = 0; // 從背景回來：直接到現在該在的位置，不從頭播
    if (p0 >= due || Math.abs(gap) > 1000) choose(t, me, p0);
    for (const p of line) if (p.on) draw(p, t, Math.max(0, Math.min(100, gap)), me, moved, p0);
    if (gap > 0 && gap < 2000) plan.between(last, t, speak);
    last = t;
  }
  function giveUp(error) { // 資料壞了、任何一格出錯：變回現在站著的樣子，這一頁不再試
    broken = true; on = false;
    warn('Odin town life', error);
    try { handBack(people); } catch (again) { warn('Odin town life', again); }
  }

  return {
    take,
    enter(name) { // 伺服器送來新的一份視野（進圖、同圖傳送、重連）：從頭來。都備好就一開始照行程；還沒備好的先照舊站著，之後再換手
      for (const p of people) { away(p); Object.assign(p, { own: name === map && !broken && !p.bad && clock() !== null, server: null, leaving: false, again: 0 }); }
      on = name === map && !broken; sent.clear(); still.clear(); chats.length = 0;
      entered = now(); due = -Infinity; last = null; trail = followed = null; line = [];
    },
    clear() { for (const p of people) away(p); on = false; line = []; }, // 離開這張圖
    turn(open) { if (broken || open === on) return; if (open) { on = true; due = -Infinity; last = null; return; } handBack(people); on = false; }, // 進場後才開關（測試頁用）
    frame() { if (!on) return; try { step(); } catch (error) { giveUp(error); } },
    loud, heard() { chats.push(now() + LIFE.show); },
    owns: entity => entity.GID >= GID && entity.GID < GID + STILL,
    rows(list, at) { // 進場前先解好的圖：名單上的人改成「現在到 30 秒內會出現在 at 附近的那幾位」的走路圖
      const ms = town && !broken ? time() : null;
      if (ms === null) return list;
      const t = planned(ms) ? ms - day0 : null, seen = {};
      if (t === null) idle(warm);
      const near = people.filter(p => (t === null ? apart(p.c.at, at) <= LIFE.near : LIFE.soon.some(v => { whereIs(p, t + v, seen); return seen.on && apart([seen.x, seen.y], at) <= LIFE.near; })));
      return [...list.filter(r => !classes.has(r[0])), ...near.map(p => [p.c.walk, ...at, path(p.c.walk), p.c.spr, p.c.act_])];
    },
    waiting: () => on && town !== null && clock() !== null && now() - entered < LIFE.veil && (last === null || (line.length < Math.min(LIFE.most, seats()) && people.some(p => p.own && !p.bad && !p.on && p.near <= LIFE.near))),
    diagnostics: () => ({ on, broken, ready: town !== null, day: plan?.day ?? null, t: last, done: plan?.done ?? 0, shown: people.filter(p => p.on).length, told, poses, followed: followed?.c.id ?? null, noticed: followed ? noticed : 0, people: people.map(p => ({ id: p.c.id, gid: p.gid, own: p.own, on: p.on, server: p.server, x: p.at.x, y: p.at.y, d: p.at.d, go: p.at.go, inside: p.at.on === false })) }),
  };
}
