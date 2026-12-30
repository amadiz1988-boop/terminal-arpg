// G8L-211 野外的天翼主角（使用者 12/25）：橫幅跟著打、打倒後留下來聊幾句、偶爾有人路過打招呼（野外＝狩獵沉浸開著；城裡＝奧丁之眼看得到就行）。
// 打倒主角一定留下來（使用者 12/30：「他也沒有留下來跟我聊天」）：他直接開聊天窗找玩家說話，FIELD.quiet 沒理他才道別（窗下緣有一條線在縮，odin-chat-patience.mjs）。只開奧丁之眼也算（on＝'eye'，只有這一段，沒有對戰橫幅和路過的）；小畫面會蓋到底部選單，轉成全螢幕才開窗，FIELD.quiet 沒轉就走；掛機走遠了他跟著走；玩家正在跟別人聊、在比斷界、別的視窗蓋著就等結束再開。真的不能留（今天拒絕過他、待滿時間自己走、切到背景時人沒了）用橫幅說一句道別。每一步記進手機紀錄（kind hero）。
// 路過（使用者 12/25）：野外和城裡共用一個節奏，一天合計最多 FIELD.daily 次、不重複同一位，只從正在外出的人裡挑（away：odin-town-travel.mjs，和城裡誰不在同一張表）；世界樹、普隆德拉不來。其他城有居民打招呼時兩套並存，一次只有一個人找玩家（quiet、residents）。
// 主角怪是伺服器的（tw_hero.cpp：22280～22293，每 5 秒放一次招、打 10 下倒），這裡只看事件。留下來和路過的人是這支手機自己演的：伺服器不知道、別人看不到、點不到、不擋路。
// 畫法同城裡的居民（odin-town-life.mjs draw）：每格直接寫位置、面向、走了幾格。沒有自己的計時器與請求：frame() 掛在舞台每格的回呼，沒人的時候只比一次時間。
import { heading } from './odin-town-path.mjs';
import { GREET, findWay, onWay } from './odin-town-greet.mjs';
import { hash32 } from './odin-gfx-sky.mjs';
import { heroTalk } from './hero-talk.mjs';
import { noteDiary } from './odin-hunt-diary.mjs'; import LINES from './odin-greet-lines.mjs'; import TRIP from './odin-trip-lines.mjs';

export const FIELD = Object.freeze({
  first: 22280, last: 22293, hp: 10,
  slot: 30 * 60000, early: 5 * 60000, spread: 20 * 60000, late: 15 * 60000, // 路過：每 30 分鐘一格，在格裡第 5～25 分鐘的某一刻（角色編號＋日期算）；不能來就延後，超過 15 分鐘這次算了
  quiet: 60000, // 打倒後他開的聊天窗：玩家多久沒有任何動作就道別（使用者 12/30「很久都沒有反應」；路過的、居民照 odin-npc-chat.mjs CHAT.idle）
  back: 3000, part: 3500, // 主角怪不見了，多久沒回來才說道別；道別的橫幅留多久
  daily: 5, settle: 10000, // 一天最多幾位（使用者 12/25 定 5；走到面前開口才算；台灣換日，同聊天次數 npc-chat.mjs taiwanDay）；到城後 1～2 倍這麼久才走過來
  apart: 10 * 60000, retry: 1000, // 離上一位主角怪、上一位路過的至少多久；不能來時多久再看一次
  from: [11, 9, 7], near: 2, greet: 3, follow: 5, lost: 22, // follow：聊天時才跟； 從幾格外走來；停在主角旁幾格；多近開口；主角走開幾格就跟上；離太遠（傳送）重新走過來
  come: 230, run: 150, walk: 330, again: 700, // 每格幾毫秒：走過來、跟上主角（和主角一樣快）、走開；多久重找一次路
  stay: 14000, leave: 10, bow: 1900, bye: 1600, coming: 25000, rise: 600, fade: 400, swing: 1600, beats: 4500, // 沒理他多久就走、沒在聊時主角走到幾格外他就算了、認輸演多久、道別站多久、走不到就算了、倒下多久才站起來（怪的跪姿 1 秒淡掉，接著淡入）、淡入淡出、放招後最多等動作多久、兩次重擊動畫至少隔多久
});
const EASY = { refused() {}, ignored() {}, may: () => true, calm: () => true };
const GID = 1960090000; // 在城裡居民那一段編號裡（odin-town-life.mjs owns）：站著的人的隨機表情不會挑到他
const IDLE = Object.freeze({ action: 0, frame: 0, repeat: true, play: true }), WALKING = Object.freeze({ action: 1, frame: 0, repeat: true, play: true });
const cells = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));
const beside = (p, near, m = null) => (x, y) => { if (m && m[2] * (x - p[0]) + m[10] * (y - p[1]) > 0.4) return Math.max(1, cells(x, y, p[0], p[1]) - near); const d = Math.sqrt((x - p[0]) ** 2 + (y - p[1]) ** 2); return d <= near + 0.3 ? 0 : Math.max(1, cells(x, y, p[0], p[1]) - near); }; // 還差幾格：不停在斜角（直拿手機只看得到左右兩格多）；m（鏡頭矩陣）：也不停在鏡頭和主角中間，近鏡會只看到他的後腦勺

const TREE = /樹|木屋|長椅|泉水|草地|屋簷/, DAY = 864e5, dayOf = ms => Math.floor((ms + 8 * 3600e3) / DAY); // 樹下才說得通的句子（同 npc-backup.mjs NEAR）；台灣的第幾天

// 這個角色第 k 格（從 1970 年起，每 30 分鐘一格，日期已經在裡面）什麼時候有人路過、是誰
export const passAt = (charId, k, rules = FIELD) => k * rules.slot + rules.early + hash32('hero-pass', charId, k) % rules.spread;
export const passWho = (charId, k, list, not = null) => { const n = hash32('hero-who', charId, k) % list.length; return list[n] === not ? list[(n + 1) % list.length] : list[n]; };

// parts：舞台給的（odin-rbl-stage.mjs heroField）。card：hero-card.mjs；layer：橫幅那一層；chat：{ about(編號) → 名字或 null, list() → 能聊的人的編號, open(選項) → { close } }；shown()：橫幅那一層現在看得到；away(編號, 時刻)：這個人正在外出；residents()：城裡的居民上次找玩家說話是什麼時候（正在說＝現在）
export function createHeroField({ parts, card, layer, faces, chat = null, charId, shown = () => true, residents = () => -Infinity, away = () => false, polite = EASY, note = noteDiary, doc = globalThis.document, now = () => performance.now(), store = null, rules = FIELD }) {
  const { Camera, EntityManager, Entity, Session, Altitude, local, look, clock, place, npc = {}, striking, playing = striking, amount, elite } = parts, heroes = Object.keys(faces).filter(id => faces[id].mob && faces[id].walk), keyOf = new Map(heroes.map(id => [faces[id].mob, id]));
  const classes = new Map(Object.entries(npc).map(([id, name]) => [name, Number(id)])), walkOf = id => faces[id]?.walk ?? classes.get(`${npc[id]}_walk`); // 走路的外觀：主角寫在資料裡，居民照外觀名字找
  let on = null, H = null, G = null, aside = false, lite = false, due = null, slot = null, met = null, arrived = 0, left = -Infinity, metAt = -Infinity, lastWho = null, last = 0, asked = null, gap = null, late = null, bye = null; const waiting = [], memo = new Map(); // on：'field'、'town' 或 null；met：遇過的那一格；left：上一個人什麼時候還在；H：主角怪；G：留下來的、路過的人；waiting：斷界演完才做的事；asked：正在解誰的圖；gap：剛不見的主角怪；late：打倒了、等玩家跟別人聊完才過來的；bye：正在說道別的橫幅
  const me = () => Session.Entity?.position ?? null, walkable = (x, y) => (Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE) !== 0, emo = id => { if (G?.on) local({ e: 'emo', id: GID, emo: id }); };
  const guard = fn => { if (striking()) waiting.push(fn); else fn(); }; // 斷界（含負片）演出中：橫幅讓路，演完再出
  const jot = (step, who, why) => note('hero', { step, who: Number(who), why, mode: on === 'field' ? 'immersive' : 'full' }); // 手機紀錄：met 遇到、beaten 打倒、stay 留下、wait 等別人聊完、talk 聊了、left 走了（why：為什麼）
  const prime = (who, ...lines) => { if (on !== 'town' && chat?.voice?.can?.()) void chat.voice.near(lines.filter(Boolean).map(text => [Number(who), text])); }; // 等一下會說的先載好，開口就有聲音；城裡是居民那套在排，不搶
  const first = who => (chat?.about(Number(who)) ? faces[who].after : faces[who].rest);
  function want(id) { const w = walkOf(id); if (asked === w || look.loaded(w)) return; asked = w; look.decode(w, () => { if (asked === w) asked = null; if (look.loaded(w)) look.keep(w, true); }); } // 人要來了才解他的圖

  // ── 主角怪 ──
  function meet(event) {
    if (H?.id === event.id) return; // 走出視野又回來
    if (G && !G.chat) dismiss(); // 路過的讓給正主
    H = { id: event.id, who: keyOf.get(event.cls), hp: rules.hp, mine: false, shown: false, wait: null, at: now() }; if (gap?.id === event.id) { H.hp = gap.hp; H.mine = gap.mine; } else jot('met', H.who); gap = null; metAt = now(); want(H.who); prime(H.who, first(H.who), faces[H.who].bye); if (closest(event)) face();
  }
  function closest({ x, y }) { const p = me(); if (!p) return false; const d = cells(x, y, p[0], p[1]); let mine = d <= 14; EntityManager.forEach(e => { if (e.objecttype === Entity.TYPE_PC && e !== Session.Entity && cells(x, y, e.position[0], e.position[1]) < d) mine = false; }); return mine; } // 他是來找我的還是找別人的：看離誰最近；猜錯了，打起來再補
  function face() { if (!H || H.shown || G?.chat || on !== 'field') return; H.shown = true; bye = null; void card.fight.show({ id: Number(H.who), hp: H.hp }); }
  function hit(event) {
    if (event.s === Session.AID) { H.mine = true; face(); }
    H.hp = Math.max(1, H.hp - 1); if (H.shown) card.fight.hp(H.hp); // 一下一格；真的倒了才歸零
  }
  function beaten(who, body, { mine = false, shown = false } = {}) { // body：倒在哪；不知道就從旁邊走過來
    H = gap = bye = null; metAt = now(); jot('beaten', who); if (G && !G.chat) remove();
    if (!polite.may(who)) { part(who, 'refused', shown); return; }
    if (G || !body) { late = { who, mine }; if (shown) card.fight.lose(); jot('wait', who, G ? 'chat' : 'body'); return; }
    const g = G = guest(who, body, { foe: true, met: true, beaten: mine, phase: 'stay' }); G.until = now() + rules.bow + rules.stay; G.bow = true;
    guard(() => { if (G !== g || g.phase === 'leave') return; if (shown) card.fight.lose(); g.bowed = now() + rules.bow; }); // 認輸演完，tell() 才開口
  }
  function visitor(g, t) { // 打倒留下的開口：直接開聊天窗；沒有人設、聊天沒開的只出橫幅說一句
    g.bowed = 0; g.told = true; g.until = t + rules.stay; const text = first(g.who); jot('stay', g.who); emo(18); card.show({ id: Number(g.who), text, mood: 'happy', shut: shoo }); if (chat?.about(Number(g.who))) void talk({ text, bye: faces[g.who].bye }); else voice(g, text);
  }
  function lost(why) { if (!H) return; metAt = now(); if (H.shown || H.mine) gap = { ...H, why, at: now() }; H = null; } // 走出畫面、待滿時間、換圖、重連：等一下，沒回來才道別
  const gone = () => { if (H?.shown) card.fight.leave(); lost('gone'); };
  function part(who, why, lose = false) { // 不能留：說一句再走。lose：對戰橫幅先認輸
    jot('left', who, why); guard(() => { if (G || H) return; const text = faces[who].bye, at = now() + (lose ? rules.bow : 0); bye = { who, text, at, until: at + rules.part }; if (lose) card.fight.lose({ next: { text } }); else card.show({ id: Number(who), text }); });
  }
  function drop(why) { const g = G; remove(); if (g.foe) part(g.who, why); else void card.close(); } // 走不過來、圖一直沒到
  function follow() { const { who, mine } = late; late = null; if (!polite.may(who)) { part(who, 'refused'); return; } G = seek(guest(who, me(), { foe: true, beaten: mine })); G.until = now() + rules.coming; want(who); prime(who, first(who), faces[who].bye); } // 玩家聊完了，換他過來

  // ── 留下來的、路過的人 ──
  const guest = (who, at, more) => ({ who, x: at[0], y: at[1], d: at[2] ?? 4, on: false, way: null, wayAt: 0, tried: -Infinity, a: 0, chat: null, born: now(), ...more });
  function put(g) { // 圖解好了才放進畫面
    if (!look.loaded(walkOf(g.who))) { want(g.who); return false; }
    local({ e: 'in', at: 0, id: GID, kd: 'npc', cls: walkOf(g.who), x: Math.round(g.x), y: Math.round(g.y), dir: 0, st: 0, spd: 200, opt: 0, lv: 1, nm: '', src: 'sight' }); g.on = Boolean(EntityManager.get(GID)); if (g.on && g.bow) { g.bow = false; emo(4); } return g.on;
  }
  function remove() { if (!G) return; if (EntityManager.get(GID)) EntityManager.remove(GID); look.keep(walkOf(G.who), false); G = null; } // 圖交給 Legacy 自己清：回到世界樹，居民穿的是同一張
  const hang = g => { const c = g?.chat; if (c) { g.chat = null; c.close(); } }; // 我們自己收的：不當成玩家不理他
  const voice = (g, text) => { const p = me(); if (p && shown() && (g.foe || cells(g.x, g.y, p[0], p[1]) <= GREET.leash)) void chat?.speak?.(Number(g.who), text); }; // 有錄音就出聲（odin-npc-voice.mjs）；太遠、橫幅看不到就只出字
  function shoo() { if (!G || G.phase === 'leave') return; void chat?.speak?.(null); polite.refused(G.who); if (G.foe) jot('left', G.who, 'x'); emo(9); dismiss(); } // 按了叉叉
  function dismiss() { const g = G; if (!g) return; hang(g); void card.close(); g.phase = 'leave'; g.way = null; g.since = now(); g.tried = -Infinity; }
  function button() {
    return heroTalk('聊聊', () => void talk(), doc);
  }
  async function talk(greeting = null) { // greeting：打倒留下的，他先說的那句和道別
    const g = G, id = Number(g?.who); if (!g || g.chat || g.phase === 'leave' || !chat?.about(id)) return; g.until = now() + 20000; const mine = g.chat = { close() { mine.gone = true; } };
    const done = ({ why, spoke } = {}) => { if (g.foe && spoke) jot('talk', id); if (G !== g || !g.chat) return; g.chat = null; if (g.foe) jot('left', id, why ?? 'error'); if (why === 'x' || why === 'no' || why === 'mad') polite.refused(g.who); else if (why === 'idle') polite.ignored(); if (why === 'x') emo(9); dismiss(); }; // 他在窗裡道別過了：直接轉身走
    try { const opened = await chat.open({ npc: { id, name: chat.about(id) }, scene: { where: on === 'town' ? on : 'field', beaten: g.beaten === true }, ...(greeting && { greeting, idle: rules.quiet }), card, home: layer, act: (face, act) => { if (face !== null) emo(face); if (act === 'hop' || act === 'back') g.jump = { at: now(), n: act === 'hop' ? 2 : 1 }; }, stay: ms => { g.until = now() + ms; }, done }); if (mine.gone || G !== g) opened.close(); else if (g.chat === mine) g.chat = opened; }
    catch (error) { done(); console.warn('NPC chat unavailable', error); }
  }
  const empty = () => { const taken = new Set(); EntityManager.forEach(e => { if (e.GID !== GID) taken.add(Math.round(e.position[0]) * 4096 + Math.round(e.position[1])); }); return (x, y) => !taken.has(x * 4096 + y); }; // 停下來的那一格沒有別人站著
  // 找路：只在主角走開、還沒在走的時候找，最多每 0.7 秒一次；到主角旁邊 near 格為止
  function chase(g, ms) { const p = me(), t = now(); if (t - g.tried < rules.again) return; g.tried = t; const go = m => findWay([g.x, g.y], beside(p, rules.near, m), { walkable, stop: empty(), ms, most: 26 }), way = go(Camera.modelView) ?? go(null); if (way?.length > 1) { g.way = way; g.wayAt = t; } }
  function flee(g) { const p = me(); g.tried = now(); const way = findWay([g.x, g.y], (x, y) => Math.max(0, 10 - cells(x, y, p[0], p[1])), { walkable, ms: rules.walk, most: 16 }); if (way?.length > 1) { g.way = way; g.wayAt = now(); } }
  function seek(g) { g.phase = 'seek'; g.on = false; g.way = null; g.tries = 0; g.met ||= Boolean(g.told); return g; }
  function arrive(g) { // 從外面挑一格走過來：一格畫面試一個方向
    const p = me(), n = g.tries++, r = rules.from[Math.floor(n / 16)], a = (hash32(g.who, Math.floor(g.born)) + n * 5) % 16 * Math.PI / 8, x = Math.round(p[0] + Math.cos(a) * r), y = Math.round(p[1] + Math.sin(a) * r);
    if (!walkable(x, y)) return null; const way = findWay([x, y], beside(p, rules.near, n < 32 ? Camera.modelView : null), { walkable, stop: empty(), ms: rules.come, most: 24 }); return way?.length > 2 ? { x, y, way } : null;
  }
  function step(dt) {
    const g = G, p = me(), t = now(); if (!p) return;
    if (!g.on) {
      if (g.phase === 'leave') { remove(); return; } // 還沒站出來就要走了
      if (g.phase === 'seek') { if (!look.loaded(walkOf(g.who))) { want(g.who); if (t - g.born > rules.coming) drop('look'); return; } const from = arrive(g); if (!from) { if (g.tries >= 48) { if (g.chat) g.tries = 0; else drop('way'); } return; } Object.assign(g, { x: from.x, y: from.y, way: from.way, wayAt: t, phase: g.met ? 'stay' : 'come', born: t }); }
      if (g.bow && (t - g.born < rules.rise || striking())) return; // 演出中不出來，演完才站起來
      if (!put(g) && t > g.until && !g.foe) { remove(); return; } if (!g.on) return tell(g, t);
    }
    const e = EntityManager.get(GID); if (!e) { g.on = false; if (g.phase === 'leave') remove(); return; } // 傳送、重連時 Legacy 把人都清掉了
    const far = cells(g.x, g.y, p[0], p[1]); let pose = null;
    if (g.way) { pose = onWay(g.way, t - g.wayAt, {}); g.x = pose.x; g.y = pose.y; g.d = pose.d; if (!pose.go) g.way = null; }
    if (g.phase === 'leave') { if (!g.way && t - g.tried > rules.again) { if (g.walked) g.a = 0; else { g.walked = true; flee(g); } } g.a = far >= 8 || t - g.since > 4000 ? Math.max(0, g.a - dt / rules.fade) : g.a; if (g.a <= 0 && t - g.since > 300) { remove(); return; } }
    else {
      g.a = Math.min(1, g.a + dt / rules.fade);
      if (g.phase === 'stay' && !g.chat && !g.foe && far >= rules.leave) { polite.ignored(); dismiss(); return; } // 路過的：主角走了就不追。打倒留下的跟著走（掛機會一直往下一隻去）
      if (far > rules.lost) { EntityManager.remove(GID); seek(g); return; } // 主角傳走了：從旁邊再走過來
      if (!g.way && (g.phase === 'come' || g.chat || g.foe) && far > (g.phase === 'come' ? rules.greet : rules.follow) && !(g.bowed > t && far <= rules.leave)) chase(g, g.phase === 'come' ? rules.come : rules.run);
      if (g.phase === 'come') { if (far <= rules.greet) { g.phase = 'stay'; g.until = t + rules.stay; hello(g); } else if (t - g.born > rules.coming) { if (g.foe) drop('way'); else dismiss(); } }
      tell(g, t);
    }
    if (G !== g || !g.on) return;
    const jump = g.jump ? (t - g.jump.at) / 380 : 0; if (g.jump && jump >= g.jump.n) g.jump = null;
    e.position[0] = g.x; e.position[1] = g.y; e.position[2] = Altitude.getCellHeight(g.x, g.y) + (g.jump && !g.way ? Math.sin((jump % 1) * Math.PI) * 0.4 : 0); e.effectColor[3] = g.a;
    if (g.way && pose?.go) { if (e.action !== 1) e.setAction(WALKING); e.walk.dist = pose.s; e.direction = g.d; } else { if (e.action === 1) e.setAction(IDLE); if (g.phase !== 'leave') g.d = heading(p[0] - g.x, p[1] - g.y); e.direction = g.d; }
  }
  // 路過的話：主角在野外說「pass」；其他時候說出門在外的話（odin-trip-lines.mjs），道別沒另外寫就用他自己的，跳過提到樹下的。沒有出門的話就不來，不拿自己城裡的招呼語頂替
  const says = id => TRIP[id] && { ...LINES[id], ...TRIP[id] };
  function line(g, kind) { const f = faces[g.who], own = on !== 'town' ? f[kind === 'hi' ? 'pass' : 'bye'] : null; if (own) return own; const all = says(g.who)[kind], L = all.filter(s => !TREE.test(s)); return (L.length ? L : all)[hash32('hero-line', kind, g.who, slot) % (L.length || all.length)]; }
  function hello(g) { if (g.foe) { g.bowed = now(); return; } const can = chat?.about(Number(g.who)); g.told = true; count(g.who); plan(); emo(2); guard(() => { if (G !== g || g.phase === 'leave') return; const text = line(g, 'hi'); card.show({ id: Number(g.who), text, actions: can ? button() : null, shut: shoo }); voice(g, text); }); }
  function tell(g, t) { // 認輸演完、時間到
    if (g.foe && g.phase === 'stay' && !g.told) { if (g.bowed && t >= g.bowed && !playing() && shown() && !chat?.busy?.()) visitor(g, t); else if (g.bowed && on === 'eye' && !shown() && t - g.bowed > rules.quiet) { jot('left', g.who, 'small'); dismiss(); } return; } // 還沒開口：在比斷界、別的視窗蓋著、別的聊天開著就等
    if (!g.chat && t >= g.until && g.phase === 'stay' && !striking()) { if (!g.bid) { g.bid = true; polite.ignored(); g.until = t + rules.bye; const text = g.pass ? line(g, 'bye') : faces[g.who].bye; card.say(text); voice(g, text); card.face('calm'); emo(9); if (g.foe) jot('left', g.who, 'quiet'); } else dismiss(); }
  }

  // ── 路過的時刻 ──
  const read = kind => { const key = `g8l-hero-${kind}-${charId()}`; try { return store?.getItem(key) ?? memo.get(key) ?? null; } catch { return memo.get(key) ?? null; } }, write = (kind, v) => { const key = `g8l-hero-${kind}-${charId()}`; memo.set(key, v); try { store?.setItem(key, v); } catch { /* 不能存就只記在這一頁 */ } };
  const today = t => { const [day, who] = (read('day') ?? '').split(':'); return Number(day) === dayOf(t) && who ? who.split(',') : []; }; // 今天來過的人，記在這支手機：重新整理也算
  const count = who => { const t = clock(); if (t) write('day', `${dayOf(t)}:${[...today(t), who].join()}`); metAt = now(); };
  function plan() { // 下一次什麼時候。這一格遇過、（野外）過太久就等下一格；今天滿了就等明天。城裡待不久：時間早就到了也來，只等到城後十幾秒
    const t = clock(); if (!t) { due = now() + rules.retry; return; } let k = Math.floor(t / rules.slot); if (k === met || String(k) === read('pass') || (on !== 'town' && t > passAt(charId(), k, rules) + rules.late)) k++;
    if (today(t).length >= rules.daily) k = Math.max(k, Math.ceil(((dayOf(t) + 1) * DAY - 8 * 3600e3) / rules.slot));
    slot = k; due = now() + Math.max(0, passAt(charId(), k, rules) - t); if (on === 'town') due = Math.max(due, arrived + rules.settle + hash32('hero-town', charId(), k) % rules.settle);
  }
  function roster(t) { // 誰能來：正在外出的主角與居民，要有人設、會走路（只住自己城的 RO 本地人不出門）；今天來過的、畫面上已經有的不來
    const had = new Set(today(t)), seen = new Set(); EntityManager.forEach(e => seen.add(Number(e._job)));
    return [...new Set([...heroes, ...chat?.list?.() ?? []].map(String))].filter(id => faces[id] && !faces[id].town && away(Number(id), t) && walkOf(id) && says(id) && polite.may(id) && !had.has(id) && !seen.has(Number(id)) && !seen.has(walkOf(id)));
  }
  function boss() { const p = me(); let near = false; EntityManager.forEach(e => { if (e.objecttype === Entity.TYPE_MOB && elite(e._job) && cells(e.position[0], e.position[1], p[0], p[1]) <= 14) near = true; }); return near; }
  function visit(t) { // 到時間了：正在打主角怪、王、斷界、剛打完主角怪就晚一點
    const at = clock(); if (slot === null || !at || at > (on === 'town' ? (slot + 1) * rules.slot : passAt(charId(), slot, rules) + rules.late)) { plan(); return; }
    due = t + rules.retry; if (G || H || striking() || t - metAt < rules.apart || !me() || !shown() || !polite.calm() || t - residents() < GREET.every[0] || boss()) return;
    const list = roster(at); met = slot; write('pass', String(slot)); if (!list.length) { plan(); return; } G = seek(guest(passWho(charId(), slot, list, lastWho), me(), { pass: true })); lastWho = G.who; G.until = t + rules.coming; want(G.who); plan(); prime(G.who, line(G, 'hi'));
  }
  function close() { const who = H?.who ?? late?.who ?? (G?.foe && G.phase !== 'leave' ? G.who : null); if (who) jot('left', who, 'eye'); void chat?.speak?.(null); hang(G); remove(); card.destroy(); waiting.length = 0; H = gap = late = bye = null; }

  return {
    draw(event, next) { // 舞台真的畫這一筆的那一刻
      if (!on || event.id === GID) return next(event);
      const mine = H !== null && event.s === H.id && event.e === 'skl', was = mine ? EntityManager.get(H.id)?.animation?.tick : null, foe = event.e === 'out' ? EntityManager.get(event.id) : null, own = H !== null && event.id === H.id, who = own ? H.who : keyOf.get(foe?._job), body = foe ? [...foe.position] : null; if (body) body[2] = foe.direction;
      const out = next(event);
      if (event.e === 'in') { if (event.kd === 'mob' && event.cls >= rules.first && event.cls <= rules.last && keyOf.has(event.cls)) meet(event); }
      else if (event.e === 'out') { if (event.why === 1 && who) beaten(who, body, own ? H : undefined); else if (own) gone(); }
      else if (H !== null) {
        if (mine) { H.wait = { was, hit: event.amo || 800, until: now() + rules.swing }; if (event.t === Session.AID) face(); }
        else if (event.e === 'hp' && event.id === H.id) { H.hp = Math.max(0, Math.min(rules.hp, event.hp)); if (H.shown) card.fight.hp(H.hp); }
        else if ((event.e === 'act' || event.e === 'skl') && event.t === H.id && event.dmg > 0) hit(event);
      }
      return out;
    },
    frame() {
      const t = now(), dt = Math.min(100, t - last); last = t;
      const at = place(), here = at === 'home' ? (on !== 'town' && G?.chat ? on : null) : at; // 回到有居民的城：正在聊的讓他聊完
      if (here !== on) { if (!here) { if (on) close(); on = here; return; } on = here; if (on === 'eye') { if (H?.shown) { card.destroy(); H.shown = false; } if (G && !G.foe) { hang(G); remove(); card.destroy(); } } // 離開狩獵沉浸：對戰橫幅和路過的照舊收掉
      arrived = t; plan(); EntityManager.forEach(e => { if (!H && e.objecttype === Entity.TYPE_MOB && keyOf.has(e._job) && e.action !== e.ACTION?.DIE) meet({ id: e.GID, cls: e._job, x: e.position[0], y: e.position[1] }); }); }
      if (!on) return; if (G) left = t;
      if (H === null && G === null && (t < due || on === 'eye') && !waiting.length && !gap && !late && !bye) return; // 沒人的時候到這裡為止
      const cut = striking(); if (cut !== aside) { aside = cut; layer.classList.toggle('is-aside', cut); } if (!cut) while (waiting.length) waiting.shift()();
      const low = amount('card') < 1; if (low !== lite) { lite = low; layer.classList.toggle('hc-lite', low); if (low) card.fight.fold(); }
      if (H?.wait) { const e = EntityManager.get(H.id); if (!e || t > H.wait.until) H.wait = null; else if (e.animation.tick !== H.wait.was) { if (H.shown && t - (H.beatAt ?? -Infinity) >= rules.beats) { H.beatAt = t; card.fight.strike(H.wait.hit); } H.wait = null; } } // 播放有緩衝：動作真的開始那一格才起算；打中＝起算後 amo 毫秒（12/25 逐位錄過，14 位都是）
      if (gap && t - gap.at >= rules.back) { const { who, why } = gap; gap = null; if (G) jot('left', who, 'chat'); else part(who, why); }
      if (bye) { if (H || G) bye = null; else if (t >= bye.at && !bye.said) { bye.said = true; if (shown()) void chat?.speak?.(Number(bye.who), bye.text); } else if (t >= bye.until) { bye = null; void card.close(); } }
      if (G) step(dt); else if (late && !H && !cut && me()) follow(); else if (t >= due && on !== 'eye' && !late && !gap && !bye) visit(t);
    },
    reset() { arrived = now(); if (on) plan(); if (H) { if (H.shown) card.destroy(); lost('scene'); } if (G?.chat || (G?.foe && G.phase !== 'leave')) seek(G); else if (G) { remove(); card.destroy(); } }, // 換圖、重連、切回來：主角怪沒了；正在聊的、打倒留下的跟過來（等斷界演完才說的話也留著）
    count, room: () => { const t = clock(); return Boolean(t) && today(t).length < rules.daily; }, // 今天還能再有人主動來嗎；別處的居民主動開口也算同一份（odin-deck-life.mjs）
    quiet: () => !G && now() - left >= GREET.every[0], // 居民可以去找玩家說話
    busy: () => striking() || lite, state: () => ({ on, hero: H && { ...H, wait: Boolean(H.wait) }, guest: G && { who: G.who, phase: G.phase, on: G.on, x: G.x, y: G.y, chat: Boolean(G.chat), until: G.until }, due, slot, aside, lite, metAt }),
  };
}

// 頁面接上：做橫幅那一層、裝進舞台。一頁一次
export function mountHeroField({ stage, faces, mountHeroCard, chat, charId, residents, away, polite, doc = document, store = globalThis.localStorage }) {
  let field = null; const layer = doc.createElement('div'); layer.className = 'odin-hero-layer'; doc.body.append(layer); const card = mountHeroCard({ faces, home: layer, busy: () => field?.busy() === true });
  field = stage.heroField(parts => createHeroField({ parts, card, layer, faces, chat, charId, residents, away, polite, shown: () => { const v = getComputedStyle(layer); return v.display !== 'none' && v.visibility === 'visible'; }, doc, store })); return field;
}
