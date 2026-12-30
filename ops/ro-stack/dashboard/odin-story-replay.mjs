// G8L-211 手札裡看過的過場：放大看那張圖、從頭再放一次（影片或圖＋旁白＋字幕）。按了才載這個檔。
// 重看只看：不送進度、不出現抉擇；放完、按返回、按 Esc 都回到手札原來那一頁（Esc 由手札轉過來）。
import { speak } from './odin-story-talk.mjs';
import { voiceElement } from './npc-voice-player.mjs';
import { applyVoiceVolume, audioPrefs } from './audio-prefs.mjs';

export const REPLAY = Object.freeze({ step: 45, least: 4, each: 0.16, stuck: 6000 }); // 沒有旁白時逐字一個字幾毫秒；沒寫總長時最少放幾秒、最後一句每個字多留幾秒；影片多久沒動就改放圖
const own = src => (typeof src === 'string' && /^\/(?![/\\])/.test(src) ? src : ''); // 只收自己網站的檔

function screen({ cls, home, doc, done, leave = '返回' }) {
  const el = (tag, c, text = '') => { const e = doc.createElement(tag); e.className = c; if (text) e.textContent = text; return e; }, page = el('section', `story-show ${cls}`), back = el('button', 'story-show-back', leave), img = el('img', 'story-show-img'), was = doc.activeElement; let open = true;
  back.type = 'button'; img.alt = ''; img.draggable = false; page.setAttribute('role', 'dialog'); page.setAttribute('aria-modal', 'true'); page.setAttribute('aria-label', '看過的畫面'); page.append(back, img);
  function close() { if (!open) return; open = false; img.removeAttribute('src'); page.remove(); done(); was?.focus?.({ preventScroll: true }); }
  img.addEventListener('error', () => { img.hidden = true; }); for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel', 'click']) page.addEventListener(type, event => event.stopPropagation(), { passive: true });
  home.append(page); back.focus({ preventScroll: true });
  return { el, page, back, img, close, on: () => open, show(src) { const url = own(src); if (url) img.src = url; else img.hidden = true; } };
}

export function openStoryPhoto({ film, home = document.body, doc = document, done = () => {} }) {
  const v = screen({ cls: 'story-show-photo', home, doc, done }); v.show(film.poster); v.page.addEventListener('click', v.close); return { close: v.close };
}

// film：{ poster, video?, seconds?, lines?: [{ at, text, audioUrl?, captionStarts? }] }。有影片照影片的時間走，沒有（或放不出來）就放圖、自己算時間；聲音關掉也有字
export function openStoryReplay({ film, serif = false, home = document.body, doc = document, win = window, done = () => {}, leave, rules = REPLAY, given = null, voiceAudio = null, src = url => url, clips }) { // given、voiceAudio：點下去那一刻解鎖過的影片和聲音元素；src、clips：先抓好的檔（odin-story-wait.mjs）； leave：左上那顆寫什麼（第一次看是「跳過」）；serif：字幕要用的宋體到齊了（odin-story-book.mjs serifReady），沒到就用內建的
  const lines = (film.lines ?? []).filter(l => l?.text && Number.isFinite(l.at)).toSorted((a, b) => a.at - b.at), last = lines.at(-1), length = film.seconds > 0 ? film.seconds : Math.max(rules.least, last ? last.at + rules.least + last.text.length * rules.each : 0);
  let at = -1, voice = null, player = voiceAudio, timer = 0, full = 0, zero = win.performance.now(), movie = null;
  const v = screen({ cls: 'story-show-replay', home, doc, leave, done: () => { win.clearTimeout(timer); voice?.stop(); movie?.pause(); movie?.removeAttribute('src'); done(); } }), words = v.el('div', 'story-show-words'); words.setAttribute('aria-live', 'polite'); if (!serif) v.page.dataset.serif = 'own'; v.page.append(words); v.show(film.poster);
  const now = () => (movie ? movie.currentTime : (win.performance.now() - zero) / 1000);
  function say(n) { // 換到第 n 句
    voice?.stop(); at = n; const p = v.el('p', ''), line = lines[n], { step } = rules; words.replaceChildren(p); words.scrollTop = 0; full = win.performance.now() + [...line.text].length * step;
    voice = speak({ line, into: p, win, step, clips, player: () => (player = voiceElement(win, player)) });
  }
  function tick() { // 現在該到哪一句；沒有影片時排下一次（一次性）
    if (!v.on()) return; const t = now() + 0.02, n = lines.findLastIndex(l => l.at <= t); if (n > at) say(n); if (movie) return; win.clearTimeout(timer); if (t >= length) { v.close(); return; } timer = win.setTimeout(tick, Math.max(0, ((lines[n + 1]?.at ?? length) - now()) * 1000));
  }
  function jump(t) { if (movie) movie.currentTime = t; else zero = win.performance.now() - t * 1000; tick(); }
  function picture() { if (!movie) return; const t = movie.currentTime, gone = movie; movie = null; gone.pause(); gone.removeAttribute('src'); gone.remove(); v.img.hidden = false; jump(t); } // 影片放不出來：從同一秒接著放圖
  v.back.addEventListener('click', v.close);
  v.page.addEventListener('click', event => { if (event.target === v.back || !v.on()) return; if (at >= 0 && full > win.performance.now()) { full = 0; voice?.all(); return; } const next = lines[at + 1]; if (next) jump(next.at); else v.close(); }); // 點一下：字先出齊，再點換下一句
  if (own(film.video)) {
    movie = given ?? v.el('video', ''); movie.className = 'story-show-img'; movie.playsInline = true; movie.preload = 'auto'; movie.poster = own(film.poster); movie.muted = audioPrefs().muted || !audioPrefs().soundEnabled; applyVoiceVolume(movie); v.img.hidden = true; v.img.after(movie);
    timer = win.setTimeout(picture, rules.stuck); movie.addEventListener('playing', () => win.clearTimeout(timer)); movie.addEventListener('timeupdate', tick); movie.addEventListener('ended', v.close); movie.addEventListener('error', picture); movie.src = src(film.video);
    const mine = movie; mine.play().catch(() => { if (movie !== mine) return; mine.muted = true; mine.play().catch(picture); }); // 手機不讓有聲音的自動播：先靜音放，字幕照樣有
  } else tick();
  return { close: v.close, state: () => ({ open: v.on(), at, of: lines.length }) };
}
