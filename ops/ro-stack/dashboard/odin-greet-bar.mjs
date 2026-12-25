// G8L-211 打招呼的五個表情（使用者 12/25）：NPC 跑來時，畫面下方出現一排大按鈕；按了＝玩家送出原本的 RO 表情（chat-emotes.mjs，掛機中也能用），NPC 照個性回應。點旁邊、走開、8 秒沒按就收掉。
// 只在可以探索時載入（app.js loadOdinExplore）；NPC 的戲在 odin-town-greet.mjs，只在這支手機演。
import { drawEmote, loadSprites } from './chat-emotes.mjs';
import { emotionById } from './emotion-contract.mjs';
import LINES from './odin-greet-lines.mjs';
import { FACES, createGreeter } from './odin-town-greet.mjs';

const NAMES = ['愛心', '開心', '打招呼', '驚訝', '生氣'];

// chat：{ about(編號) → 名字，不能聊就回 null；open({ npc, act, stay, done }) → { close } }（odin-npc-chat.mjs）：第六顆「要聊聊嗎」；沒給就只有五個表情
// card：路過版橫幅（臉、名字、那句招呼；找不到臉 show 回 false，就只有小泡泡和按鈕列）
// attach(make)：舞台收下做打招呼的人（odin-town-life.mjs greet）；allowed()：現在可以探索、沒開頁面；send('e:編號')：送玩家的表情
export function mountGreetBar({ attach, allowed, send, chat = null, card = null, layer = () => document.querySelector('.odin-explore'), doc = document, sprites = loadSprites }) {
  let bar = null, greeter = null, talk = null, who = 0, window = null, shown = false;
  const outside = event => { if (!bar.contains(event.target) && !event.target.closest?.('.hero-card')) greeter?.dismiss(); }; // 點橫幅本身不算點旁邊
  function build() {
    bar = doc.createElement('div'); bar.className = 'odin-greet'; bar.hidden = true; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', '回一個表情');
    for (const [k, id] of FACES.entries()) {
      const b = doc.createElement('button'), c = doc.createElement('canvas'); b.type = 'button'; b.setAttribute('aria-label', NAMES[k]); c.width = c.height = 40; b.append(c); bar.append(b);
      b.addEventListener('click', () => { if (greeter?.answer(k)) send(`e:${id}`); });
      void sprites().then(s => drawEmote(c, s, emotionById(id).sprite, 1 / 2)).catch(() => { b.textContent = NAMES[k]; }); // 圖抓不到才寫字
    }
    if (chat) {
      talk = doc.createElement('button'); talk.type = 'button'; talk.className = 'odin-greet-talk'; talk.hidden = true;
      talk.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M4 5h16v11H10l-4 4v-4H4Z"/><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01"/></svg><span>要聊聊嗎</span>';
      talk.addEventListener('click', () => void begin()); bar.append(talk);
    }
    for (const type of ['pointerdown', 'mousedown']) bar.addEventListener(type, event => event.stopPropagation());
  }
  async function begin() { // 先留住他，再開小窗；開不起來就讓他走
    const npc = { id: who, name: chat.about(who) }; if (window || !npc.name || !greeter?.hold(20000)) return;
    hide(); const mine = window = { close() { mine.gone = true; } };
    try { const opened = await chat.open({ npc, card: shown ? card : null, act: (...a) => greeter?.act(...a), stay: ms => greeter?.hold(ms), done: () => { fold(); window = null; } }); if (mine.gone) opened.close(); else if (window === mine) window = opened; }
    catch (error) { fold(); window = null; greeter?.hold(0); console.warn('NPC chat unavailable', error); }
  }
  const fold = () => { if (shown) { shown = false; card.close(); } }; // 橫幅縮小滑出
  const hide = () => { bar.hidden = true; doc.removeEventListener('pointerdown', outside, true); };
  const view = {
    prepare() { if (!bar) build(); }, // 快要有人來了：先把圖備好
    open(id, text) { if (!bar) build(); who = id; if (talk) talk.hidden = !chat.about(id); const home = layer(); if (!home) return; bar.hidden = false; shown = card?.show({ id, name: chat?.about(id) ?? '', text, actions: bar }) ?? false; if (shown) for (const type of ['pointerdown', 'mousedown']) bar.parentNode.addEventListener(type, event => event.stopPropagation()); else if (bar.parentNode !== home) home.append(bar); doc.addEventListener('pointerdown', outside, true); },
    hold: ms => greeter?.hold(ms) ?? false, // 他在等的時候，再留幾毫秒（可以一直續；0＝可以走了）
    close() { const w = window; window = null; w?.close(); fold(); if (bar && !bar.hidden) hide(); }, // 他走了（時間到、玩家走開、換圖）：小窗也收
  };
  let seenAt = -Infinity, seen = false; // 選單、聊天開著時整層會隱藏（chat-dock.css）；量樣式要花時間，每 250 毫秒看一次
  const open = () => { const t = performance.now(), home = layer(); if (t - seenAt > 250) { seenAt = t; seen = Boolean(home) && !home.hidden && getComputedStyle(home).visibility === 'visible'; } return seen; };
  attach(host => { greeter = createGreeter({ ...host, lines: LINES, allowed: () => allowed() && host.ready() && open(), bar: view }); return greeter; });
  return view;
}
