// Card Alchemist film: 五疼遊戲. One 8 s silent film (private local asset, not in Git):
//   0.0 to 5.0 s  ambient loop (idle, scolding wave at 1.6 s, idle)
//   5.0 to 8.0 s  shock segment (flash, card thrust, violet burst), then back to idle.
// The shock plays when the service opens and after each confirmed result is dismissed.
// Presentation only: it never reads or changes synthesis state.
import {create} from './krm-frozen-shared.mjs';
export const CARD_ALCHEMIST_FILM = Object.freeze({
  src: '/assets/ui-themes/card-alchemist/wuteng-loop.mp4',
  poster: '/assets/ui-themes/card-alchemist/wuteng-poster.jpg',
  loopEnd: 4.92, greetAt: 1.7, shockAt: 5.0, hitAt: 5.18, shockEnd: 7.35,
});
export const CARD_ALCHEMIST_NAME = '五疼遊戲';
export const CARD_ALCHEMIST_LINES = Object.freeze([
  '卡片打到就是要合成', '不要跟我說難合', '我不可能合不到', '非洲人才用買的', '機率是三小', '林北歐洲人合一次就中',
]);
// Bubble anchors (% of the speech column right of the service window), stepping down beside the duelist
// so the rant never covers the controls or his face.
const SLOTS = [[34, 30], [62, 41], [36, 52], [64, 63], [38, 74], [52, 86]];
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function cardAlchemistStage(scene) {
  const T = CARD_ALCHEMIST_FILM;
  const video = create('video', 'card-alchemist-film');
  Object.assign(video, {loop: false, playsInline: true, preload: 'auto', poster: T.poster, muted: true});
  video.setAttribute('playsinline', ''); video.setAttribute('muted', ''); video.setAttribute('disablepictureinpicture', ''); video.setAttribute('aria-hidden', 'true');
  video.src = T.src;
  const banner = create('div', 'card-alchemist-banner');
  banner.append(create('span', 'card-alchemist-role', '卡片合成師'), create('strong', 'card-alchemist-name', CARD_ALCHEMIST_NAME));
  const lines = create('div', 'card-alchemist-lines'); lines.setAttribute('aria-live', 'polite');
  scene.prepend(video, banner, lines); scene.classList.add('card-alchemist-scene');
  let mode = 'shock', hitDone = false, greeted = false, frameId = 0, disposed = false, timers = [], greetIndex = 0, shockStarted = 0;
  const clearTimers = () => { for (const id of timers) clearTimeout(id); timers = []; };
  const bubble = (text, slot, index, total) => {
    const node = create('div', 'card-alchemist-bubble', text);
    const [x, y] = SLOTS[slot % SLOTS.length];
    node.style.left = x + '%'; node.style.top = y + '%';
    node.style.setProperty('--tilt', ((index % 2 ? 1 : -1) * (2 + (index * 37) % 5)) + 'deg');
    node.style.zIndex = String(10 + index);
    if (index === total - 1) node.classList.add('card-alchemist-bubble-final');
    lines.append(node); return node;
  };
  // Rapid-fire rant: every line pops in turn, stays briefly, then the whole burst clears.
  const rant = () => {
    clearTimers(); lines.replaceChildren();
    CARD_ALCHEMIST_LINES.forEach((text, i) => timers.push(setTimeout(() => {
      if (!disposed) bubble(text, i, i, CARD_ALCHEMIST_LINES.length);
    }, 120 + i * 330)));
    timers.push(setTimeout(() => lines.classList.add('card-alchemist-lines-out'), 120 + CARD_ALCHEMIST_LINES.length * 330 + 1500));
    timers.push(setTimeout(() => { lines.replaceChildren(); lines.classList.remove('card-alchemist-lines-out'); }, 120 + CARD_ALCHEMIST_LINES.length * 330 + 1900));
  };
  // One line while he waves in the idle loop.
  const greet = () => {
    if (lines.childElementCount) return;
    const node = bubble(CARD_ALCHEMIST_LINES[greetIndex++ % CARD_ALCHEMIST_LINES.length], 0, 0, 1);
    timers.push(setTimeout(() => node.remove(), 1900));
  };
  const quake = () => {
    if (reducedMotion()) return;
    scene.classList.remove('card-alchemist-quake'); void scene.offsetWidth; scene.classList.add('card-alchemist-quake');
  };
  scene.addEventListener('animationend', e => { if (e.target === scene) scene.classList.remove('card-alchemist-quake'); });
  const play = () => void video.play().catch(() => {});
  const shock = () => {
    if (disposed) return;
    mode = 'shock'; hitDone = false;
    if (video.readyState >= 1) video.currentTime = T.shockAt;
    play(); shockStarted = performance.now(); lines.replaceChildren(); clearTimers();
  };
  video.addEventListener('loadedmetadata', () => { if (mode === 'shock') video.currentTime = T.shockAt; }, {once: true});
  video.addEventListener('ended', () => { mode = 'ambient'; video.currentTime = 0; play(); });
  const onVisibility = () => { if (document.hidden) video.pause(); else play(); };
  document.addEventListener('visibilitychange', onVisibility);
  const tick = () => {
    if (disposed) return;
    const now = video.currentTime;
    if (mode === 'ambient' && now >= T.loopEnd) { video.currentTime = 0; greeted = false; }
    if (mode === 'ambient' && !greeted && now >= T.greetAt && now < T.loopEnd) { greeted = true; greet(); }
    // The rant starts on the card thrust; if the film cannot seek or play, it still starts after a short wait.
    if (mode === 'shock' && !hitDone && (now >= T.hitAt && now < T.shockEnd || performance.now() - shockStarted > 1500)) { hitDone = true; quake(); rant(); }
    video.classList.toggle('card-alchemist-zoom', mode === 'shock' && now >= T.hitAt && now < T.shockEnd);
    frameId = requestAnimationFrame(tick);
  };
  frameId = requestAnimationFrame(tick);
  play(); shockStarted = performance.now();
  return {video, shock, dispose: () => {
    disposed = true; cancelAnimationFrame(frameId); clearTimers(); document.removeEventListener('visibilitychange', onVisibility);
    video.pause(); video.removeAttribute('src'); video.load();
  }};
}
