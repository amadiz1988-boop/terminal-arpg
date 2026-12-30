// G8L-211 打招呼的五個表情（使用者 12/25）：NPC 跑來時，畫面下方出現一排大按鈕；按了＝玩家送出原本的 RO 表情（chat-emotes.mjs，掛機中也能用），NPC 照個性回應。按叉叉、點旁邊、走開、13 秒沒按就收掉。
// 只在可以探索時載入（app.js loadOdinExplore）；NPC 的戲在 odin-town-greet.mjs，只在這支手機演。
import { drawEmote, loadSprites } from './chat-emotes.mjs';
import { emotionById } from './emotion-contract.mjs';
import { npcFace } from './hero-card.mjs';
import { heroShut, heroTalk } from './hero-talk.mjs';
import LINES from './odin-greet-lines.mjs';
import { FACES, createGreeter } from './odin-town-greet.mjs';

// 各城本地人的名字和台詞一城一檔，走到那座城、第一次要找人時才抓（no-cache：手機上存的舊版先問過伺服器，沒變只回 304）；抓不到就先當作沒有台詞，過一分鐘再試
export function townLines(get = url => fetch(url, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }), now = () => performance.now()) {
  const towns = new Map();
  return id => {
    const map = String(id).split(':')[0]; let t = towns.get(map);
    if (!t || (t.failed && now() - t.at > 60000)) { towns.set(map, t = { at: now() }); const mine = t; get(`/ro/data/town-locals/${map}.json`).then(p => { mine.people = p; }, () => { mine.failed = true; }); }
    return t.people?.[id] ?? null;
  };
}
// 被玩家搭話時的台詞（使用者 12/26）：第一次點到人才抓，全部的人一檔；抓不到下次點再試。url()：伺服器說的那一份（和錄音同一批，npc-fixed-voice.mjs words）；沒說就用正式機留著的舊檔
export function tapWords(url = () => null, get = () => fetch(url() ?? '/ro/data/town-tap.json', url() ? {} : { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })) {
  let all = null; return id => (all ??= get().catch(() => { all = null; return {}; })).then(v => v[id] ?? null);
}
const STORY_NEAR = 5; // 站著的人幾格內開口（伺服器收 6 格內）
const TIP = 'g8l-npc-tap'; // 可以點人的提示：給過幾次；9＝已經會了，不再出現
const NAMES = ['愛心', '開心', '打招呼', '驚訝', '生氣'];

// chat：{ about(編號) → 名字，不能聊就回 null；hi(編號) → 今天的 { hi, bye, re } 或 null；open({ npc, act, stay, done }) → { close } }（odin-npc-chat.mjs）：第六顆「要聊聊嗎」；沒給就只有五個表情
// card：路過版橫幅（臉、名字、那句招呼；本地人先用人像：名單 card.faces 裡「地圖:外觀:x,y」那列，沒有就借同外觀的，規則在 hero-card.mjs npcFace；都沒有才用 look() 拿他自己的走路圖；圖不在手上 show 才回 false，就只有小泡泡和按鈕列）
// polite：誰今天別再來、誰會纏人（odin-manners.mjs）
// box()：畫布在螢幕的位置；mayTap()：開了「點居民搭話」（伺服器設定）；words(編號)：被搭話時的台詞
// stand：站著不動、可以聊的 NPC（odin-stand-talk.mjs）：{ get(編號), enter(城) }；人像借同外觀的，底色換成那座城的
// attach(make)：舞台收下做打招呼的人（odin-town-life.mjs greet）；allowed()：現在可以探索、沒開頁面；send('e:編號')：送玩家的表情
export function mountGreetBar({ attach, allowed, send, chat = null, card = null, polite, turn, layer = () => document.querySelector('.odin-explore'), doc = document, sprites = loadSprites, locals = townLines(), words = tapWords(), stand = null, story = null, walk = () => false, box = () => null, mayTap = () => false, store = null }) {
  const met = new Map(), person = id => met.get(id) ?? stand?.get(id); // met：開始打招呼時是哪一位，就一直是他到聊完；輪班的位子聊到一半過了午夜也不換人，下次打招呼再重認
  const local = id => typeof id === 'string' && id.includes(':'), nameOf = id => person(id)?.name ?? (local(id) ? (chat?.list?.().length ? locals(id)?.name : null) : chat?.about(id)) ?? null;
  const tale = id => story?.find(id) ?? null; let ground = null, coming = null; // 劇情（odin-story-ui.mjs）：這一位有主線、支線；ground：舞台給的位置；coming：正在走過去
  let bar = null, greeter = null, talk = null, who = 0, window = null, shown = false, shoo = null, scene = null, tip = null;
  const outside = event => { if (mayTap() && greeter?.on(event.clientX, event.clientY, box())) return; if (!bar.contains(event.target) && !event.target.closest?.('.hero-card')) greeter?.dismiss(); }; // 點橫幅本身不算點旁邊
  function build() {
    bar = doc.createElement('div'); bar.className = 'odin-greet'; bar.hidden = true; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', '回一個表情');
    for (const [k, id] of FACES.entries()) {
      const b = doc.createElement('button'), c = doc.createElement('canvas'); b.type = 'button'; b.setAttribute('aria-label', NAMES[k]); c.width = c.height = 40; b.append(c); bar.append(b);
      b.addEventListener('click', () => { if (greeter?.answer(k)) send(`e:${id}`); });
      void sprites().then(s => drawEmote(c, s, emotionById(id).sprite, 1 / 2)).catch(() => { b.textContent = NAMES[k]; }); // 圖抓不到才寫字
    }
    if (chat) {
      talk = heroTalk('要聊聊嗎', () => void begin(), doc); talk.classList?.add('odin-greet-talk'); talk.hidden = true; bar.append(talk);
    }
    bar.append(heroShut(() => greeter?.dismiss(true), doc)); shoo = heroShut(() => greeter?.dismiss(true), doc); shoo.classList?.add('is-alone'); // is-alone：他還在旁邊纏的時候，只留一顆叉叉
    for (const b of [bar, shoo]) for (const type of ['pointerdown', 'mousedown']) b.addEventListener(type, event => event.stopPropagation());
  }
  async function begin() { // 先留住他，再開小窗；開不起來就讓他走
    const npc = { id: person(who)?.npc ?? who, name: nameOf(who) }; if (window || !npc.name || !greeter?.hold(20000)) return;
    hide(); const mine = window = { close() { mine.gone = true; } };
    try { const opened = await chat.open({ npc, scene, card: shown ? card : null, act: (...a) => greeter?.act(...a), stay: ms => greeter?.hold(ms), done: ({ why, low } = {}) => { const on = window !== null; fold(); window = null; if (on) greeter?.part(why, low); } }); if (mine.gone) opened.close(); else if (window === mine) window = opened; }
    catch (error) { fold(); window = null; greeter?.hold(0); console.warn('NPC chat unavailable', error); }
  }
  function sheetOf(id, look, name) { const own = person(id)?.face, face = card && (own || local(id)) ? npcFace(id, { own, town: card.faces, look: key => stand?.look?.(key) }) : null, doll = card && local(id) && !face ? look() : null; return face ? { ...face, name } : doll && { name, color: doll.color, faces: { calm: doll.url }, big: { calm: doll.url } }; } // 橫幅上的臉：名單上的人像，沒有就用他自己的走路圖
  const whoOf = q => q.p.who ?? q.p.c.id, far = hit => { const p = ground?.hero(); return p ? Math.max(Math.abs(p[0] - hit.x), Math.abs(p[1] - hit.y)) : Infinity; };
  function approach(hit, x, y, b) { // 站著的人離太遠：主角先走到他旁邊（同玩家自己點那一格地），到了才開口；走不到、玩家改走別處就算了，不再送第二次
    const me = ground.hero(); let best = null, least = Infinity; for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) { const X = Math.round(hit.x) + i, Y = Math.round(hit.y) + j, d = (X - me[0]) ** 2 + (Y - me[1]) ** 2 - Math.abs(i) - Math.abs(j); if ((i || j) && d < least && ground.walkable(X, Y)) { least = d; best = [X, Y]; } }
    if (!best || !walk(...best)) return false; coming = { hit, x, y, b, from: far(hit), until: ground.now() + 8000 }; return true;
  }
  function arrive() { // 舞台每格看一次到了沒；沒有人在走過去時不會叫到
    const { hit, x, y, b, from, until } = coming, d = far(hit); if (!allowed() || !tale(whoOf(hit.q)) || ground.now() > until || d > from + 2) coming = null; else if (d <= STORY_NEAR) { coming = null; greeter?.tap(x, y, b, hit); }
  }
  const fold = () => { if (shown) { shown = false; card.close(); } }; // 橫幅縮小滑出
  const hide = () => { bar.hidden = true; doc.removeEventListener('pointerdown', outside, true); };
  const view = {
    spoke: () => greeter?.spoke() ?? -Infinity,
    prepare() { if (!bar) build(); }, // 快要有人來了：先把圖備好
    aim(x, y) { const b = mayTap() || story?.on() ? box() : null, hit = b === null ? null : greeter?.aim(x, y, b) ?? null; return hit && (mayTap() || tale(whoOf(hit.q))) ? hit : null; }, // 手指按下去：那一刻點到誰；放開時交給 tap
    tap(x, y, aimed) { coming = null; const b = mayTap() || story?.on() ? box() : null; if (b === null) return false; if (!story?.on()) return greeter?.tap(x, y, b, aimed) === true; const hit = aimed === undefined ? view.aim(x, y) : aimed; if (hit?.q.stand && tale(whoOf(hit.q)) && far(hit) > STORY_NEAR && approach(hit, x, y, b)) return true; return greeter?.tap(x, y, b, hit) === true; }, // 玩家點畫面：點到居民回 true
    wantsHint: () => { if (!mayTap()) return false; try { return Number(store?.getItem(TIP) ?? 0) < 3; } catch { return false; } },
    hint(at, done = false) { // 他腳下一圈柔光；null＝收掉，done＝會點了，以後不再提示
      try { if (done) store?.setItem(TIP, '9'); else if (at && !tip) store?.setItem(TIP, String(Number(store.getItem(TIP) ?? 0) + 1)); } catch { /* 不給存（無痕）：這次照樣亮 */ }
      const b = at && box(), p = b ? at(b) : null; if (!p) { tip?.remove(); if (!at) tip = null; return; }
      if (!tip) { tip = doc.createElement('div'); tip.className = 'odin-tap-hint'; tip.setAttribute('aria-hidden', 'true'); tip.textContent = '點他聊聊'; }
      const home = layer(); if (home && tip.parentNode !== home) home.append(tip); const o = home?.getBoundingClientRect(); if (o) tip.style.transform = `translate(${(p.x - o.left).toFixed(1)}px, ${(p.y - o.top).toFixed(1)}px)`;
    },
    open(id, text, look = () => null, from = null) { if (!bar) build(); who = id; scene = from; if (talk) talk.hidden = !nameOf(id); const home = layer(); if (!home) return; bar.hidden = false; const sheet = sheetOf(id, look, nameOf(id) ?? ''); shown = card?.show({ id, name: nameOf(id) ?? '', text, actions: bar, ...(sheet && { who: sheet }) }) ?? false; if (shown) for (const type of ['pointerdown', 'mousedown']) bar.parentNode.addEventListener(type, event => event.stopPropagation()); else if (bar.parentNode !== home) home.append(bar); doc.addEventListener('pointerdown', outside, true); },
    async tale(id, look) { // 有劇情的人：直接開劇情小窗（主線、支線的選項），不出現表情列和自由聊天
      if (window || !greeter?.hold(20000)) return; const mine = window = { close() { mine.gone = true; } }, back = why => { const on = window !== null; fold(); window = null; if (on) greeter?.part(why === 'away' ? 'end' : 'bye'); };
      try { const opened = await story.open({ key: tale(id), id, sheet: sheetOf(id, look, ''), card, stay: ms => greeter?.hold(ms), done: back }); shown = true; if (mine.gone) opened.close('away'); else if (window === mine) window = opened; } catch { if (window === mine) back('bye'); }
    },
    end: () => greeter?.end(), // 玩家開了服務（app.js roNpcTalkEnd）
    hold: ms => greeter?.hold(ms) ?? false, // 他在等的時候，再留幾毫秒（可以一直續；0＝可以走了）
    shoo(on) { if (on) layer()?.append(shoo); else shoo?.remove?.(); },
    close() { const w = window, low = w?.state?.().low === true; window = null; w?.close(); fold(); view.shoo(false); if (bar && !bar.hidden) hide(); return low; }, // 他走了（時間到、玩家走開、換圖）：小窗也收；回傳玩家剛才是不是在難過
  };
  let seenAt = -Infinity, seen = false; // 選單、聊天開著時整層會隱藏（chat-dock.css）；量樣式要花時間，每 250 毫秒看一次
  const open = () => { const t = performance.now(), home = layer(); if (t - seenAt > 250) { seenAt = t; seen = Boolean(home) && !home.hidden && getComputedStyle(home).visibility === 'visible'; } return seen; };
  let town = null; attach(host => { ground = host; const may = () => allowed() && host.ready() && open(); greeter = createGreeter({ ...host, words: async id => person(id)?.tap ?? words(id), tale, knows: id => Boolean(tale(id) ?? stand?.get(id)), hushed: id => { if (tale(id)) return null; const s = stand?.get(id); return s?.quiet ? s : null; }, peopled: map => story?.has?.(map) === true, marked: id => story?.marked?.(id) === true, arrived: map => { town = map; if (map) { stand?.enter(map); stand?.look?.(map); } }, early: allowed, folk: me => [...(host.folk?.(me) ?? []), ...(stand?.around(town, me) ?? [])], npcOf: id => person(id)?.npc ?? id, nameOf, lines: id => { const now = stand?.get(id); if (now) met.set(id, now); else met.delete(id); return now ?? (local(id) ? locals(id) : LINES[id]); }, today: id => host.scene?.(id) ?? chat?.hi?.(id) ?? null, polite, turn, allowed: may, bar: view, voice: chat?.voice, speak: (id, text, tapped) => { if (id === null || may()) void chat?.speak?.(person(id)?.npc ?? id, text, tapped); } }); const { frame } = greeter; greeter.frame = () => { if (coming) arrive(); frame(); }; return greeter; });
  return view;
}
