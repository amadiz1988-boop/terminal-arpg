// Card Alchemist film: 五疼遊戲. One 8 s silent film (private local asset, not in Git):
//   0.0 to 5.0 s  ambient loop (idle, scolding wave at 1.6 s, idle)
//   5.0 to 8.0 s  shock segment (flash, card thrust, violet burst), then back to idle.
// The shock plays when the service opens and after each confirmed result is dismissed.
// Presentation only: it never reads or changes synthesis state.
import {create} from './krm-frozen-shared.mjs';
import {serviceMusic} from './service-audio.mjs';
const ROOT = '/assets/ui-themes/card-alchemist/';
// SHA256 prefix of the private bytes (not in Git). Same 16-hex filename rule as Valkyrie.
const WUTENG_HASH = Object.freeze({
  loop: '8b855411de3b20dd', poster: '23e0ff8b215e87a1', bgm: 'de88b1122115df44',
});
export const CARD_ALCHEMIST_FILM = Object.freeze({
  src: ROOT + 'wuteng-loop.' + WUTENG_HASH.loop + '.mp4',
  poster: ROOT + 'wuteng-poster.' + WUTENG_HASH.poster + '.jpg',
  loopEnd: 4.92, greetAt: 1.7, shockAt: 5.0, hitAt: 5.18, shockEnd: 7.35,
});
// Background music: user-supplied 五疼遊戲 track, 4 s fade-in baked into the file. Loops while the
// service is open, follows the global music volume, and ducks while a synthesis reel plays.
export const CARD_ALCHEMIST_BGM = Object.freeze({src: ROOT + 'wuteng-bgm.' + WUTENG_HASH.bgm + '.mp3', duck: 0.36});
export const CARD_ALCHEMIST_NAME = '五疼遊戲';
export const CARD_ALCHEMIST_LINES = Object.freeze([
  '卡片打到就是要合成', '不要跟我說難合', '我不可能合不到', '非洲人才用買的', '機率是三小', '林北歐洲人合一次就中',
]);
// Mouth position in the 16:9 film (fraction of width/height) for the shock and idle frames.
const MOUTH = Object.freeze({shock: [0.712, 0.39], idle: [0.709, 0.32]});
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function cardAlchemistStage(scene, {music: withMusic = true, shockPolicy} = {}) {
  const T = CARD_ALCHEMIST_FILM;
  const video = create('video', 'card-alchemist-film');
  Object.assign(video, {loop: false, playsInline: true, preload: 'auto', poster: T.poster, muted: true});
  video.setAttribute('playsinline', ''); video.setAttribute('muted', ''); video.setAttribute('disablepictureinpicture', ''); video.setAttribute('aria-hidden', 'true');
  video.src = T.src;
  const lines = create('div', 'card-alchemist-lines'); lines.setAttribute('aria-live', 'polite');
  scene.prepend(video, lines); scene.classList.add('card-alchemist-scene');
  let mode = 'shock', hitDone = false, greeted = false, frameId = 0, disposed = false, timers = [], greetIndex = 0, shockStarted = 0, policyPaused = false;
  const music = withMusic ? serviceMusic(scene, {src: CARD_ALCHEMIST_BGM.src, className: 'card-alchemist-bgm'}) : null;
  const mixBgm = () => music?.setLevel(scene.querySelector('.csr-stage') ? CARD_ALCHEMIST_BGM.duck : 1);
  const clearTimers = () => { for (const id of timers) clearTimeout(id); timers = []; };
  // Map a point of the cover-fitted film to scene pixels.
  // Uses the video's own box, so the phone film strip and the desktop full-scene film both map correctly.
  const filmPoint = ([fx, fy]) => {
    const vb = video.getBoundingClientRect(), sb = scene.getBoundingClientRect();
    const sw = vb.width || scene.clientWidth, sh = vb.height || scene.clientHeight, s = Math.max(sw / 1280, sh / 720);
    const dw = 1280 * s, dh = 720 * s, [px, py] = (getComputedStyle(video).objectPosition || '50% 50%').split(' ').map(v => parseFloat(v) / 100);
    return [vb.left - sb.left + (sw - dw) * (isNaN(px) ? .5 : px) + fx * dw, vb.top - sb.top + (sh - dh) * (isNaN(py) ? .5 : py) + fy * dh];
  };
  // A line bursts from his mouth, swells toward the player's face and blows past the camera.
  const fly = (text, index, total, from) => {
    const node = create('div', 'card-alchemist-fly', text), last = index === total - 1;
    if (last) node.classList.add('card-alchemist-fly-final');
    lines.append(node);
    const [mx, my] = filmPoint(from), sw = scene.clientWidth, sh = scene.clientHeight;
    // Aim each line at a different spot around the screen centre, so the burst fans out at the viewer.
    const aim = [[.42, .38], [.6, .3], [.38, .62], [.62, .66], [.5, .48], [.5, .5]][index % 6];
    const tx = sw * aim[0] - mx, ty = sh * aim[1] - my, spin = ((index * 53) % 17 - 8);
    const end = last ? 3.4 : 2.6 + (index % 3) * .35, duration = last ? 1700 : 1150;
    node.style.left = mx + 'px'; node.style.top = my + 'px';
    const anim = node.animate([
      {transform: 'translate(-50%,-50%) scale(.12) rotate(' + spin + 'deg)', opacity: 0, filter: 'blur(0px)'},
      {transform: 'translate(calc(-50% + ' + tx * .25 + 'px), calc(-50% + ' + ty * .25 + 'px)) scale(.7) rotate(' + spin * .6 + 'deg)', opacity: 1, offset: .22},
      {transform: 'translate(calc(-50% + ' + tx * .7 + 'px), calc(-50% + ' + ty * .7 + 'px)) scale(' + (end * .55) + ') rotate(' + spin * .25 + 'deg)', opacity: 1, filter: 'blur(0px)', offset: last ? .62 : .7},
      {transform: 'translate(calc(-50% + ' + tx + 'px), calc(-50% + ' + ty + 'px)) scale(' + end + ') rotate(0deg)', opacity: 0, filter: 'blur(6px)'},
    ], {duration, easing: 'cubic-bezier(.35,.0,.85,.6)', fill: 'forwards'});
    anim.finished.then(() => node.remove(), () => node.remove());
    return node;
  };
  // Rapid-fire rant: each line flies out in turn.
  const rant = () => {
    clearTimers(); lines.replaceChildren();
    CARD_ALCHEMIST_LINES.forEach((text, i) => timers.push(setTimeout(() => {
      if (!disposed) fly(text, i, CARD_ALCHEMIST_LINES.length, MOUTH.shock);
    }, 60 + i * 340)));
  };
  // One line while he waves in the idle loop.
  const greet = () => {
    if (lines.childElementCount) return;
    fly(CARD_ALCHEMIST_LINES[greetIndex++ % CARD_ALCHEMIST_LINES.length], 4, 6, MOUTH.idle);
  };
  const quake = () => {
    if (reducedMotion()) return;
    scene.classList.remove('card-alchemist-quake'); void scene.offsetWidth; scene.classList.add('card-alchemist-quake');
  };
  scene.addEventListener('animationend', e => { if (e.target === scene) scene.classList.remove('card-alchemist-quake'); });
  const play = () => { if (syncPlayback()) void video.play().catch(() => {}); };
  const syncPlayback = () => {
    const allowed = shockPolicy?.(video.currentTime) ?? true;
    if (!allowed) { policyPaused = true; video.pause(); }
    else if (policyPaused) { policyPaused = false; video.currentTime = 0; void video.play().catch(() => {}); }
    if (!allowed && (mode === 'shock' || video.currentTime >= T.shockAt)) {
      mode = 'ambient'; hitDone = true; video.currentTime = 0; clearTimers(); lines.replaceChildren();
      scene.classList.remove('card-alchemist-quake'); video.classList.remove('card-alchemist-zoom');
    }
    return allowed;
  };
  const shock = () => {
    if (disposed || !syncPlayback()) return;
    mode = 'shock'; hitDone = false;
    if (video.readyState >= 1) video.currentTime = T.shockAt;
    play(); shockStarted = performance.now(); lines.replaceChildren(); clearTimers();
  };
  video.addEventListener('loadedmetadata', () => { if (syncPlayback() && mode === 'shock') video.currentTime = T.shockAt; }, {once: true});
  video.addEventListener('ended', () => { mode = 'ambient'; video.currentTime = 0; play(); });
  const onVisibility = () => { syncPlayback(); if (document.hidden) video.pause(); else play(); };
  document.addEventListener('visibilitychange', onVisibility);
  const tick = () => {
    if (disposed) return;
    syncPlayback();
    const now = video.currentTime;
    if (mode === 'ambient' && now >= T.loopEnd) { video.currentTime = 0; greeted = false; }
    if (mode === 'ambient' && !greeted && now >= T.greetAt && now < T.loopEnd) { greeted = true; greet(); }
    // The rant starts on the card thrust; if the film cannot seek or play, it still starts after a short wait.
    if (mode === 'shock' && !hitDone && (now >= T.hitAt && now < T.shockEnd || performance.now() - shockStarted > 1500)) { hitDone = true; quake(); rant(); }
    video.classList.toggle('card-alchemist-zoom', mode === 'shock' && now >= T.hitAt && now < T.shockEnd);
    mixBgm();
    frameId = requestAnimationFrame(tick);
  };
  frameId = requestAnimationFrame(tick);
  play(); shockStarted = performance.now();
  return {video, shock, syncPlayback, dispose: () => {
    disposed = true; cancelAnimationFrame(frameId); clearTimers(); document.removeEventListener('visibilitychange', onVisibility);
    video.pause(); video.removeAttribute('src'); video.load();
    music?.dispose();
  }};
}
