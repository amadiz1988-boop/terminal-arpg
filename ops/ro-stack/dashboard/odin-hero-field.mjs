// G8L-211 野外的天翼主角（使用者 12/25）：橫幅跟著打、打倒後留下來聊幾句、偶爾有人路過打招呼。只在狩獵沉浸開著時；頁面第一次開沉浸才載。
// 主角怪是伺服器的（tw_hero.cpp：22280～22293，每 5 秒放一次招、打 10 下倒），這裡只看事件。留下來和路過的人是這支手機自己演的：伺服器不知道、別人看不到、點不到、不擋路。
// 畫法同城裡的居民（odin-town-life.mjs draw）：每格直接寫位置、面向、走了幾格。沒有自己的計時器與請求：frame() 掛在舞台每格的回呼，沒人的時候只比一次時間。
import { heading } from './odin-town-path.mjs';
import { findWay, onWay } from './odin-town-greet.mjs';
import { hash32 } from './odin-gfx-sky.mjs';
import { heroTalk } from './hero-talk.mjs';

export const FIELD = Object.freeze({
  first: 22280, last: 22293, hp: 10,
  slot: 30 * 60000, early: 5 * 60000, spread: 20 * 60000, late: 15 * 60000, // 路過：每 30 分鐘一格，在格裡第 5～25 分鐘的某一刻（角色編號＋日期算）；不能來就延後，超過 15 分鐘這次算了
  apart: 10 * 60000, retry: 1000, // 離上一位主角怪至少多久；不能來時多久再看一次
  from: [11, 9, 7], near: 2, greet: 3, follow: 5, lost: 22, // 從幾格外走來；停在主角旁幾格；多近開口；主角走開幾格就跟上；離太遠（傳送）重新走過來
  come: 230, run: 150, walk: 330, again: 700, // 每格幾毫秒：走過來、跟上主角（和主角一樣快）、走開；多久重找一次路
  stay: 40000, bow: 1900, bye: 1600, coming: 25000, rise: 600, fade: 400, swing: 1600, beats: 4500, // 沒理他多久就走、認輸演多久、道別站多久、走不到就算了、倒下多久才站起來（怪的跪姿 1 秒淡掉，接著淡入）、淡入淡出、放招後最多等動作多久、兩次重擊動畫至少隔多久
});
const GID = 1960090000; // 在城裡居民那一段編號裡（odin-town-life.mjs owns）：站著的人的隨機表情不會挑到他
const IDLE = Object.freeze({ action: 0, frame: 0, repeat: true, play: true }), WALKING = Object.freeze({ action: 1, frame: 0, repeat: true, play: true });
const cells = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));
const beside = (p, near, m = null) => (x, y) => { if (m && m[2] * (x - p[0]) + m[10] * (y - p[1]) > 0.4) return Math.max(1, cells(x, y, p[0], p[1]) - near); const d = Math.sqrt((x - p[0]) ** 2 + (y - p[1]) ** 2); return d <= near + 0.3 ? 0 : Math.max(1, cells(x, y, p[0], p[1]) - near); }; // 還差幾格：不停在斜角（直拿手機只看得到左右兩格多）；m（鏡頭矩陣）：也不停在鏡頭和主角中間，近鏡會只看到他的後腦勺

// 這個角色第 k 格（從 1970 年起，每 30 分鐘一格，日期已經在裡面）什麼時候有人路過、是誰
export const passAt = (charId, k, rules = FIELD) => k * rules.slot + rules.early + hash32('hero-pass', charId, k) % rules.spread;
export const passWho = (charId, k, list, not = null) => { const n = hash32('hero-who', charId, k) % list.length; return list[n] === not ? list[(n + 1) % list.length] : list[n]; };

// parts：舞台給的（odin-rbl-stage.mjs heroField）。card：hero-card.mjs；layer：橫幅那一層；chat：{ about(編號) → 名字或 null, open(選項) → { close } }
export function createHeroField({ parts, card, layer, faces, chat = null, charId, doc = globalThis.document, now = () => performance.now(), store = null, rules = FIELD }) {
  const { Camera, EntityManager, Entity, Session, Altitude, local, look, clock, hunting, striking, amount, elite } = parts, heroes = Object.keys(faces).filter(id => faces[id].mob && faces[id].walk), keyOf = new Map(heroes.map(id => [faces[id].mob, id]));
  let on = false, H = null, G = null, aside = false, lite = false, due = null, slot = null, metAt = -Infinity, lastWho = null, last = 0, asked = null; const waiting = []; // H：主角怪；G：留下來的、路過的人；waiting：斷界演完才做的事；asked：正在解誰的圖
  const me = () => Session.Entity?.position ?? null, walkable = (x, y) => (Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE) !== 0, emo = id => { if (G?.on) local({ e: 'emo', id: GID, emo: id }); };
  const guard = fn => { if (striking()) waiting.push(fn); else fn(); }; // 斷界（含負片）演出中：橫幅讓路，演完再出
  function want(id) { const w = faces[id].walk; if (asked === w || look.loaded(w)) return; asked = w; look.decode(w, () => { if (asked === w) asked = null; if (look.loaded(w)) look.keep(w, true); }); } // 人要來了才解他的圖

  // ── 主角怪 ──
  function meet(event) {
    if (H?.id === event.id) return; // 走出視野又回來
    if (G && !G.chat) dismiss(); // 路過的讓給正主
    H = { id: event.id, who: keyOf.get(event.cls), hp: rules.hp, mine: false, shown: false, wait: null, at: now() }; metAt = now(); want(H.who); if (closest(event)) face();
  }
  function closest({ x, y }) { const p = me(); if (!p) return false; const d = cells(x, y, p[0], p[1]); let mine = d <= 14; EntityManager.forEach(e => { if (e.objecttype === Entity.TYPE_PC && e !== Session.Entity && cells(x, y, e.position[0], e.position[1]) < d) mine = false; }); return mine; } // 他是來找我的還是找別人的：看離誰最近；猜錯了，打起來再補
  function face() { if (!H || H.shown || G?.chat) return; H.shown = true; void card.fight.show({ id: Number(H.who), hp: H.hp }); }
  function hit(event) {
    if (event.s === Session.AID) { H.mine = true; face(); }
    H.hp = Math.max(1, H.hp - 1); if (H.shown) card.fight.hp(H.hp); // 一下一格；真的倒了才歸零
  }
  function beaten(body) {
    if (G?.phase === 'leave') remove(); const { who, mine, shown } = H, f = faces[who], can = chat?.about(Number(who)); H = null; metAt = now(); if (G) { if (shown) card.fight.lose(); return; } // 正在跟別人聊：這位就走了
    G = guest(who, body, { beaten: mine, phase: 'stay', from: body }); G.until = now() + rules.bow + rules.stay; G.bow = true;
    guard(() => { const g = G; if (g?.who !== who) return; const next = { text: can ? f.after : f.rest, actions: can ? button() : null }; if (shown) card.fight.lose({ next }); else g.next = next; g.until = now() + rules.bow + rules.stay; g.bowed = now() + rules.bow; });
  }
  const gone = () => { if (H?.shown) card.fight.leave(); H = null; metAt = now(); };

  // ── 留下來的、路過的人 ──
  const guest = (who, at, more) => ({ who, x: at[0], y: at[1], d: at[2] ?? 4, on: false, way: null, wayAt: 0, tried: -Infinity, a: 0, chat: null, born: now(), ...more });
  function put(g) { // 圖解好了才放進畫面
    if (!look.loaded(faces[g.who].walk)) { want(g.who); return false; }
    local({ e: 'in', at: 0, id: GID, kd: 'npc', cls: faces[g.who].walk, x: Math.round(g.x), y: Math.round(g.y), dir: 0, st: 0, spd: 200, opt: 0, lv: 1, nm: '', src: 'sight' }); g.on = Boolean(EntityManager.get(GID)); if (g.on && g.bow) { g.bow = false; emo(4); } return g.on;
  }
  function remove() { if (!G) return; if (EntityManager.get(GID)) EntityManager.remove(GID); look.keep(faces[G.who].walk, false); G = null; } // 圖交給 Legacy 自己清：回到世界樹，居民穿的是同一張
  function dismiss() { const g = G; if (!g) return; g.chat?.close(); g.chat = null; void card.close(); g.phase = 'leave'; g.way = null; g.since = now(); g.tried = -Infinity; }
  function button() {
    return heroTalk('聊聊', () => void talk(), doc);
  }
  async function talk() {
    const g = G, id = Number(g?.who); if (!g || g.chat || g.phase === 'leave' || !chat?.about(id)) return; g.until = now() + 20000; const mine = g.chat = { close() { mine.gone = true; } };
    const done = () => { if (G !== g) return; g.chat = null; g.until = Math.min(g.until, now() + 400); };
    try { const opened = await chat.open({ npc: { id, name: chat.about(id) }, scene: { where: 'field', beaten: g.beaten === true }, card, home: layer, act: (face, act) => { if (face !== null) emo(face); if (act === 'hop' || act === 'back') g.jump = { at: now(), n: act === 'hop' ? 2 : 1 }; }, stay: ms => { g.until = now() + ms; }, done }); if (mine.gone || G !== g) opened.close(); else if (g.chat === mine) g.chat = opened; }
    catch (error) { done(); console.warn('NPC chat unavailable', error); }
  }
  // 找路：只在主角走開、還沒在走的時候找，最多每 0.7 秒一次；到主角旁邊 near 格為止
  function chase(g, ms) { const p = me(), t = now(); if (t - g.tried < rules.again) return; g.tried = t; const go = m => findWay([g.x, g.y], beside(p, rules.near, m), { walkable, ms, most: 26 }), way = go(Camera.modelView) ?? go(null); if (way?.length > 1) { g.way = way; g.wayAt = t; } }
  function flee(g) { const p = me(); g.tried = now(); const way = findWay([g.x, g.y], (x, y) => Math.max(0, 10 - cells(x, y, p[0], p[1])), { walkable, ms: rules.walk, most: 16 }); if (way?.length > 1) { g.way = way; g.wayAt = now(); } }
  function seek(g) { g.phase = 'seek'; g.on = false; g.way = null; g.tries = 0; g.met ||= Boolean(g.told); return g; }
  function arrive(g) { // 從外面挑一格走過來：一格畫面試一個方向
    const p = me(), n = g.tries++, r = rules.from[Math.floor(n / 16)], a = (hash32(g.who, Math.floor(g.born)) + n * 5) % 16 * Math.PI / 8, x = Math.round(p[0] + Math.cos(a) * r), y = Math.round(p[1] + Math.sin(a) * r);
    if (!walkable(x, y)) return null; const way = findWay([x, y], beside(p, rules.near, n < 32 ? Camera.modelView : null), { walkable, ms: rules.come, most: 24 }); return way?.length > 2 ? { x, y, way } : null;
  }
  function step(dt) {
    const g = G, p = me(), t = now(); if (!p) return;
    if (!g.on) {
      if (g.phase === 'seek') { if (!look.loaded(faces[g.who].walk)) { want(g.who); if (t - g.born > rules.coming) remove(); return; } const from = arrive(g); if (!from) { if (g.tries >= 48) { if (g.chat) g.tries = 0; else { remove(); void card.close(); } } return; } Object.assign(g, { x: from.x, y: from.y, way: from.way, wayAt: t, phase: g.met ? 'stay' : 'come', born: t }); }
      if (g.bow && t - g.born < rules.rise) return;
      if (!put(g) && t > g.until) { remove(); return; } if (!g.on) return tell(g, t);
    }
    const e = EntityManager.get(GID); if (!e) { g.on = false; if (g.phase === 'leave') remove(); return; } // 傳送、重連時 Legacy 把人都清掉了
    const far = cells(g.x, g.y, p[0], p[1]); let pose = null;
    if (g.way) { pose = onWay(g.way, t - g.wayAt, {}); g.x = pose.x; g.y = pose.y; g.d = pose.d; if (!pose.go) g.way = null; }
    if (g.phase === 'leave') { if (!g.way && t - g.tried > rules.again) { if (g.walked) g.a = 0; else { g.walked = true; flee(g); } } g.a = far >= 8 || t - g.since > 4000 ? Math.max(0, g.a - dt / rules.fade) : g.a; if (g.a <= 0 && t - g.since > 300) { remove(); return; } }
    else {
      g.a = Math.min(1, g.a + dt / rules.fade);
      if (far > rules.lost) { EntityManager.remove(GID); seek(g); return; } // 主角傳走了：從旁邊再走過來
      if (!g.way && far > (g.phase === 'come' ? rules.greet : rules.follow) && !(g.bowed > t)) chase(g, g.phase === 'come' ? rules.come : rules.run);
      if (g.phase === 'come') { if (far <= rules.greet) { g.phase = 'stay'; g.until = t + rules.stay; hello(g); } else if (t - g.born > rules.coming) dismiss(); }
      tell(g, t);
    }
    if (G !== g || !g.on) return;
    const jump = g.jump ? (t - g.jump.at) / 380 : 0; if (g.jump && jump >= g.jump.n) g.jump = null;
    e.position[0] = g.x; e.position[1] = g.y; e.position[2] = Altitude.getCellHeight(g.x, g.y) + (g.jump && !g.way ? Math.sin((jump % 1) * Math.PI) * 0.4 : 0); e.effectColor[3] = g.a;
    if (g.way && pose?.go) { if (e.action !== 1) e.setAction(WALKING); e.walk.dist = pose.s; e.direction = g.d; } else { if (e.action === 1) e.setAction(IDLE); if (g.phase !== 'leave') g.d = heading(p[0] - g.x, p[1] - g.y); e.direction = g.d; }
  }
  function hello(g) { const f = faces[g.who], can = chat?.about(Number(g.who)); g.told = true; emo(2); guard(() => { if (G === g) card.show({ id: Number(g.who), text: f.pass, actions: can ? button() : null }); }); }
  function tell(g, t) { // 認輸演完、時間到
    if (g.bowed && t >= g.bowed) { g.bowed = 0; g.told = true; if (g.next) { card.show({ id: Number(g.who), mood: 'happy', ...g.next }); g.next = null; } emo(18); }
    if (!g.chat && t >= g.until && g.phase === 'stay' && !striking()) { if (!g.bid) { g.bid = true; g.until = t + rules.bye; card.say(faces[g.who].bye); card.face('calm'); emo(9); } else dismiss(); }
  }

  // ── 路過的時刻 ──
  function plan() { const t = clock(); if (!t) { due = now() + rules.retry; return; } let k = Math.floor(t / rules.slot); if (k === slot || t > passAt(charId(), k, rules) + rules.late || String(k) === read()) k++; slot = k; due = now() + Math.max(0, passAt(charId(), k, rules) - t); }
  const read = () => { try { return store?.getItem(`g8l-hero-pass-${charId()}`) ?? null; } catch { return null; } }, write = k => { try { store?.setItem(`g8l-hero-pass-${charId()}`, String(k)); } catch { /* 不能存就只記在這一頁 */ } };
  function boss() { const p = me(); let near = false; EntityManager.forEach(e => { if (e.objecttype === Entity.TYPE_MOB && elite(e._job) && cells(e.position[0], e.position[1], p[0], p[1]) <= 14) near = true; }); return near; }
  function visit(t) { // 到時間了：正在打主角怪、王、斷界、剛打完主角怪就晚一點
    const at = clock(); if (slot === null || !at || at > passAt(charId(), slot, rules) + rules.late) { plan(); return; }
    due = t + rules.retry; if (G || H || striking() || t - metAt < rules.apart || !me() || boss()) return;
    write(slot); G = seek(guest(passWho(charId(), slot, heroes, lastWho), me(), {})); lastWho = G.who; G.until = t + rules.coming; want(G.who); plan();
  }
  function close() { G?.chat?.close(); remove(); card.destroy(); waiting.length = 0; H = null; }

  return {
    draw(event, next) { // 舞台真的畫這一筆的那一刻
      if (!on || event.id === GID) return next(event);
      const mine = H !== null && event.s === H.id && event.e === 'skl', was = mine ? EntityManager.get(H.id)?.animation?.tick : null, body = H !== null && event.e === 'out' && event.id === H.id ? [...EntityManager.get(H.id)?.position ?? []] : null, turn = body && EntityManager.get(H.id)?.direction;
      const out = next(event);
      if (event.e === 'in') { if (event.kd === 'mob' && event.cls >= rules.first && event.cls <= rules.last && keyOf.has(event.cls)) meet(event); }
      else if (H !== null) {
        if (mine) { H.wait = { was, hit: event.amo || 800, until: now() + rules.swing }; if (event.t === Session.AID) face(); }
        else if (event.e === 'hp' && event.id === H.id) { H.hp = Math.max(0, Math.min(rules.hp, event.hp)); if (H.shown) card.fight.hp(H.hp); }
        else if ((event.e === 'act' || event.e === 'skl') && event.t === H.id && event.dmg > 0) hit(event);
        else if (body) { if (event.why === 1 && body.length) { body[2] = turn; beaten(body); } else gone(); }
      }
      return out;
    },
    frame() {
      const t = now(), dt = Math.min(100, t - last); last = t;
      if (hunting() !== on) { on = !on; if (!on) { close(); return; } plan(); EntityManager.forEach(e => { if (!H && e.objecttype === Entity.TYPE_MOB && keyOf.has(e._job) && e.action !== e.ACTION?.DIE) meet({ id: e.GID, cls: e._job, x: e.position[0], y: e.position[1] }); }); }
      if (!on) return;
      if (H === null && G === null && t < due && !waiting.length) return; // 沒人的時候到這裡為止
      const cut = striking(); if (cut !== aside) { aside = cut; layer.classList.toggle('is-aside', cut); } if (!cut) while (waiting.length) waiting.shift()();
      const low = amount('card') < 1; if (low !== lite) { lite = low; layer.classList.toggle('hc-lite', low); if (low) card.fight.fold(); }
      if (H?.wait) { const e = EntityManager.get(H.id); if (!e || t > H.wait.until) H.wait = null; else if (e.animation.tick !== H.wait.was) { if (H.shown && t - (H.beatAt ?? -Infinity) >= rules.beats) { H.beatAt = t; card.fight.strike(H.wait.hit); } H.wait = null; } } // 播放有緩衝：動作真的開始那一格才起算；打中＝起算後 amo 毫秒（12/25 逐位錄過，14 位都是）
      if (G) step(dt); else if (t >= due) visit(t);
    },
    reset() { if (H) { if (H.shown) card.destroy(); H = null; metAt = now(); } if (G?.chat) seek(G); else if (G) { remove(); card.destroy(); } waiting.length = 0; }, // 換圖、重連：主角怪沒了；正在聊的人跟過來
    busy: () => striking() || lite, state: () => ({ on, hero: H && { ...H, wait: Boolean(H.wait) }, guest: G && { who: G.who, phase: G.phase, on: G.on, x: G.x, y: G.y, chat: Boolean(G.chat), until: G.until }, due, slot, aside, lite, metAt }),
  };
}

// 頁面接上：做橫幅那一層、裝進舞台。一頁一次
export function mountHeroField({ stage, faces, mountHeroCard, chat, charId, doc = document, store = globalThis.localStorage }) {
  let field = null; const layer = doc.createElement('div'); layer.className = 'odin-hero-layer'; doc.body.append(layer); const card = mountHeroCard({ faces, home: layer, busy: () => field?.busy() === true });
  field = stage.heroField(parts => createHeroField({ parts, card, layer, faces, chat, charId, doc, store })); return field;
}
