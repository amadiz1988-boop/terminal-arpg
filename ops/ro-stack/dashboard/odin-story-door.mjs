// G8L-211 手札的入口：遊戲畫面裡右上、全螢幕鈕正下方那本小皮書（狩獵、世界樹、城鎮都在；奧丁之眼沒開就沒有畫面，也沒有書）。平常不動，只有三種時候動一次就停：進場景（沒打開過手札的人掀書角加一行字，其他人掃過一道金光）、拿到新線索（紙片飛進書裡）。
// 樣子都在 odin-story.css；圖載不到就是原本的線條圖示。沒有紅點、數字、「新」（使用者 12/30）。
const LINES = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M12 6.2C10 4.7 7.3 4.2 4 4.5v13.3c3.3-.3 6 .2 8 1.7 2-1.5 4.7-2 8-1.7V4.5c-3.3-.3-6 .2-8 1.7Zm0 0v13.3"/></svg>';
export const DOOR = Object.freeze({ wait: 2000, glint: 1200, lift: 1800, tip: 4000, fly: 900, hop: 450, text: '這本手札，是給你的' }); // 毫秒：進場景多久才動、各動多久

export function storyDoor({ doc, win, read, me, hall = false, rules = DOOR }) { // hall：大廳左排那一顆，大小和字照旁邊的鍵（mobile-nav.css .ui-key）； read()：打開手札；me()：自己的角色 { id }
  const el = doc.createElement('button'), opened = new Set(); let at = null, wait = 0, still = 0, tip = null, tipping = 0; // opened：存不了的瀏覽器至少這一頁記得
  el.type = 'button'; el.className = hall ? 'ui-key story-open story-hall' : 'story-open ro-ui-primitive'; el.innerHTML = `<i>${LINES}</i><b class="story-door-book"></b><b class="story-door-lift"></b><b class="story-door-glint"></b><small>手札</small>`; el.setAttribute('aria-label', '手札'); el.addEventListener('pointerdown', event => event.stopPropagation()); el.addEventListener('click', () => read());
  const key = id => `ro.story.door.${id}`, known = id => { if (opened.has(id)) return true; try { return Boolean(win.localStorage.getItem(key(id)) || win.localStorage.getItem(`ro.story.at.${id}`)); } catch { return true; } }; // 讀不到紀錄就當開過：寧可不提醒，也不要每次都煩人
  const hush = () => { clearTimeout(tipping); tip?.remove(); tip = null; }, show = (what, ms) => { clearTimeout(still); el.dataset.show = what; still = setTimeout(() => { delete el.dataset.show; }, ms); };
  function dress() { // 掛上去之後才讀得到樣式；載到了才換掉線條圖示
    const [, , url] = /^url\((["']?)(.+)\1\)$/.exec(win.getComputedStyle?.(el).getPropertyValue('--door-book').trim() ?? '') ?? []; if (!url) return; const img = new win.Image(); img.src = url; img.decode().then(() => { el.dataset.art = '1'; }, () => {});
  }
  function greet() {
    const id = me()?.id; if (!el.isConnected || !id) return; if (known(id)) { show('glint', rules.glint); return; }
    show('lift', rules.lift); hush(); tip = doc.createElement('span'); tip.className = 'story-door-tip'; tip.textContent = rules.text; el.append(tip); tipping = setTimeout(hush, rules.tip);
  }
  return {
    el, dress,
    enter(place) { if (place && el.getClientRects?.().length === 0) place = null; /* 奧丁之眼關著、看不到書：等看得到再提醒 */ if (place === at) return; at = place; clearTimeout(wait); hush(); if (place) wait = setTimeout(greet, rules.wait); }, // 換了場景（null＝離開探索畫面）
    opened() { clearTimeout(wait); hush(); const id = me()?.id; if (!id) return; opened.add(id); try { win.localStorage.setItem(key(id), '1'); } catch { /* 不給存 */ } },
    got(from) { // 新線索：紙片從說話的地方飛進來，書跳一下。減少動態：紙片只在書上淡入淡出
      if (!el.isConnected || !el.animate) return; hush(); clearTimeout(wait); clearTimeout(still); el.dataset.show = 'catch'; const slip = doc.createElement('b'); slip.className = 'story-door-slip'; el.append(slip);
      const to = slip.getBoundingClientRect(), box = from?.getBoundingClientRect(), x = (box ? box.left + box.width / 2 : win.innerWidth / 2) - to.left - to.width / 2, y = (box ? box.top + 40 : win.innerHeight * 0.6) - to.top - to.height / 2, calm = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const go = slip.animate(calm ? [{ opacity: 0 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }] : [{ transform: `translate(${x}px, ${y}px) rotate(-18deg) scale(1.5)`, opacity: 0 }, { transform: `translate(${x * 0.92}px, ${y - 26}px) rotate(-8deg) scale(1.7)`, opacity: 1, offset: 0.22 }, { transform: `translate(${x * 0.3}px, ${y * 0.32 - 34}px) rotate(14deg) scale(1.2)`, opacity: 1, offset: 0.68 }, { transform: 'rotate(4deg) scale(0.5)', opacity: 0.9 }], { duration: rules.fly, easing: 'cubic-bezier(.45, .05, .4, 1)' });
      go.finished.then(() => { slip.remove(); show('hop', rules.hop); }, () => slip.remove());
    },
    remove() { clearTimeout(wait); clearTimeout(still); hush(); at = null; delete el.dataset.show; el.remove(); },
  };
}
