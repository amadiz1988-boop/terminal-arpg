// G8L-211 手札裡看過的過場：放大看那張圖、從頭再播一次（圖＋旁白＋字幕）。按了才載這個檔。
// 重看只看：不送進度、不出現抉擇；播完、按返回、按 Esc 都回到手札原來那一頁（Esc 由手札轉過來）。
import { speak } from './odin-story-talk.mjs';
import { voiceElement } from './npc-voice-player.mjs';

export const REPLAY = Object.freeze({ step: 45, least: 2400, each: 110, rest: 900 }); // 沒有旁白時：逐字一個字幾毫秒、一句最少停多久、每個字多停多久；一句說完歇多久
const picture = src => (typeof src === 'string' && /^\/(?![/\\])/.test(src) ? src : ''); // 只收自己網站的圖

function screen({ cls, name, home, doc, done }) {
  const el = (tag, c, text = '') => { const e = doc.createElement(tag); e.className = c; if (text) e.textContent = text; return e; }, page = el('section', `story-show ${cls}`), back = el('button', 'story-show-back', '返回'), img = el('img', 'story-show-img'), was = doc.activeElement; let open = true;
  back.type = 'button'; img.alt = ''; img.draggable = false; page.setAttribute('role', 'dialog'); page.setAttribute('aria-modal', 'true'); page.setAttribute('aria-label', name); page.append(back, img);
  function close() { if (!open) return; open = false; img.removeAttribute('src'); page.remove(); done(); was?.focus?.({ preventScroll: true }); }
  img.addEventListener('error', () => { img.hidden = true; }); for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel', 'click']) page.addEventListener(type, event => event.stopPropagation(), { passive: true });
  home.append(page); back.focus({ preventScroll: true });
  return { el, page, back, img, close, on: () => open, show(src) { const url = picture(src); if (!url || img.getAttribute('src') === url) return; img.hidden = false; img.src = url; } };
}

export function openStoryPhoto({ scene, home = document.body, doc = document, done = () => {} }) {
  const v = screen({ cls: 'story-show-photo', name: scene.name || '看過的畫面', home, doc, done }); v.show(scene.big ?? scene.src); if (scene.name) v.page.append(v.el('p', 'story-show-name', scene.name)); v.page.addEventListener('click', v.close); return { close: v.close };
}

// lines：[{ text, src?, audioUrl?, captionStarts? }]；src 有寫就換圖，沒寫沿用上一張
export function openStoryReplay({ scene, lines, home = document.body, doc = document, win = window, done = () => {}, rules = REPLAY }) {
  let at = -1, voice = null, player = null, timer = 0, told = false; const v = screen({ cls: 'story-show-replay', name: scene.name || '看過的畫面', home, doc, done: () => { clearTimeout(timer); voice?.stop(); done(); } });
  const words = v.el('div', 'story-show-words'), still = win.matchMedia('(prefers-reduced-motion: reduce)').matches, said = lines.filter(l => typeof l?.text === 'string' && l.text); words.setAttribute('aria-live', 'polite'); v.page.append(words); v.show(scene.big ?? scene.src);
  const later = ms => { clearTimeout(timer); timer = setTimeout(next, ms); };
  function next() {
    if (!v.on()) return; clearTimeout(timer); voice?.stop(); voice = null; const line = said[++at]; if (!line) { v.close(); return; } v.show(line.src); const p = v.el('p', ''), mine = at, n = [...line.text].length, step = still ? 0 : rules.step; words.replaceChildren(p); words.scrollTop = 0; told = false; const since = win.performance.now();
    voice = speak({ line, into: p, win, step, player: () => (player = voiceElement(win, player)), over: heard => { if (!v.on() || mine !== at) return; if (heard) { told = true; later(rules.rest); } else later(Math.max(rules.least, n * (step + rules.each))); } });
    if (step) p.dataset.until = String(since + n * step);
  }
  v.back.addEventListener('click', v.close);
  v.page.addEventListener('click', event => { if (event.target === v.back || !v.on()) return; const p = words.firstChild; if (!told && Number(p?.dataset.until ?? 0) > win.performance.now()) { told = true; voice?.all(); return; } next(); }); // 點一下：字先出齊，再點換下一句
  next(); return { close: v.close, state: () => ({ open: v.on(), at, of: said.length }) };
}
