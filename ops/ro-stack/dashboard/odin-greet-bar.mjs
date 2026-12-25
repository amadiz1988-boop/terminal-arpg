// G8L-211 打招呼的五個表情（使用者 12/25）：NPC 跑來時，畫面下方出現一排大按鈕；按了＝玩家送出原本的 RO 表情（chat-emotes.mjs，掛機中也能用），NPC 照個性回應。點旁邊、走開、8 秒沒按就收掉。
// 只在可以探索時載入（app.js loadOdinExplore）；NPC 的戲在 odin-town-greet.mjs，只在這支手機演。
import { drawEmote, loadSprites } from './chat-emotes.mjs';
import { emotionById } from './emotion-contract.mjs';
import LINES from './odin-greet-lines.mjs';
import { FACES, createGreeter } from './odin-town-greet.mjs';

const NAMES = ['愛心', '開心', '打招呼', '驚訝', '生氣'];

// attach(make)：舞台收下做打招呼的人（odin-town-life.mjs greet）；allowed()：現在可以探索、沒開頁面；send('e:編號')：送玩家的表情
export function mountGreetBar({ attach, allowed, send, layer = () => document.querySelector('.odin-explore'), doc = document, sprites = loadSprites }) {
  let bar = null, greeter = null;
  const outside = event => { if (!bar.contains(event.target)) greeter?.dismiss(); };
  function build() {
    bar = doc.createElement('div'); bar.className = 'odin-greet'; bar.hidden = true; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', '回一個表情');
    for (const [k, id] of FACES.entries()) {
      const b = doc.createElement('button'), c = doc.createElement('canvas'); b.type = 'button'; b.setAttribute('aria-label', NAMES[k]); c.width = c.height = 40; b.append(c); bar.append(b);
      b.addEventListener('click', () => { if (greeter?.answer(k)) send(`e:${id}`); });
      void sprites().then(s => drawEmote(c, s, emotionById(id).sprite, 1 / 2)).catch(() => { b.textContent = NAMES[k]; }); // 圖抓不到才寫字
    }
    for (const type of ['pointerdown', 'mousedown']) bar.addEventListener(type, event => event.stopPropagation());
  }
  const view = {
    prepare() { if (!bar) build(); }, // 快要有人來了：先把圖備好
    open() { if (!bar) build(); const home = layer(); if (!home) return; if (bar.parentNode !== home) home.append(bar); bar.hidden = false; doc.addEventListener('pointerdown', outside, true); },
    hold: ms => greeter?.hold(ms) ?? false, // 他在等的時候，再留幾毫秒（可以一直續；0＝可以走了）
    close() { if (!bar || bar.hidden) return; bar.hidden = true; doc.removeEventListener('pointerdown', outside, true); },
  };
  let seenAt = -Infinity, seen = false; // 選單、聊天開著時整層會隱藏（chat-dock.css）；量樣式要花時間，每 250 毫秒看一次
  const open = () => { const t = performance.now(), home = layer(); if (t - seenAt > 250) { seenAt = t; seen = Boolean(home) && !home.hidden && getComputedStyle(home).visibility === 'visible'; } return seen; };
  attach(host => { greeter = createGreeter({ ...host, lines: LINES, allowed: () => allowed() && host.ready() && open(), bar: view }); return greeter; });
  return view;
}
