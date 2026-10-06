// Job change film: 女武神 (Valkyrie). Five 8 s silent films (private local assets, not in Git):
//   0.0 to 5.0 s  ambient loop (idle, welcoming gesture, idle)
//   5.0 to 8.0 s  shock segment (flash, light wings, feather burst), then back to idle.
// Each open picks a random Valkyrie, never the same one twice in a row (stored per browser),
// matching the Kafra rotation. Shock plays on open and after a confirmed job change.
// Presentation only: never reads or changes job change state.
import {create, forgeSoundAllowed, forgeVolume, forgeSoundToggle} from './krm-frozen-shared.mjs';
const ROOT = '/assets/ui-themes/valkyrie/';
// Four Symbols plus Qilin; each carries its own accent for the glass window and banner.
export const VALKYRIE_FILMS = Object.freeze([
  {id: 'v1', label: '青龍', accent: '46 160 130'}, {id: 'v2', label: '白虎', accent: '84 104 140'},
  {id: 'v3', label: '朱雀', accent: '205 70 50'}, {id: 'v4', label: '玄武', accent: '40 95 85'}, {id: 'v5', label: '麒麟', accent: '200 150 40'},
].map(f => Object.freeze({...f, src: ROOT + 'valkyrie-' + f.id + '.mp4', poster: ROOT + 'valkyrie-' + f.id + '-poster.jpg'})));
export const VALKYRIE_TIMING = Object.freeze({loopEnd: 4.92, shockAt: 5.0, hitAt: 5.18, shockEnd: 7.35});
// Background music: user-supplied 轉職BGM, looped while the service is open. A 2 s fade-in runs
// once in script (not baked into the file) so later loops restart at full level.
export const VALKYRIE_BGM = Object.freeze({src: ROOT + 'valkyrie-bgm.mp3', level: 0.55, fadeMs: 2000});
const LAST_KEY = 'valkyrie-film-last';
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function pickValkyrie(storage = globalThis.localStorage, random = Math.random) {
  let last = null; try { last = storage?.getItem(LAST_KEY); } catch { /* storage unavailable */ }
  const pool = VALKYRIE_FILMS.filter(f => f.id !== last);
  const pick = pool[Math.floor(random() * pool.length) % pool.length];
  try { storage?.setItem(LAST_KEY, pick.id); } catch { /* storage unavailable */ }
  return pick;
}

export function valkyrieStage(scene, {pick = pickValkyrie()} = {}) {
  const T = VALKYRIE_TIMING;
  const video = create('video', 'valkyrie-film');
  Object.assign(video, {loop: false, playsInline: true, preload: 'auto', poster: pick.poster, muted: true});
  video.setAttribute('playsinline', ''); video.setAttribute('muted', ''); video.setAttribute('disablepictureinpicture', ''); video.setAttribute('aria-hidden', 'true');
  video.src = pick.src; video.dataset.film = pick.id;
  const banner = create('div', 'valkyrie-banner');
  banner.append(create('span', 'valkyrie-role', '轉職導師'), create('strong', 'valkyrie-name', '女武神'), create('span', 'valkyrie-style', pick.label));
  scene.prepend(video, banner); scene.classList.add('valkyrie-scene'); scene.dataset.valkyrie = pick.id;
  scene.style.setProperty('--valkyrie-poster', 'url("' + pick.poster + '")');
  scene.style.setProperty('--valkyrie-accent', pick.accent);
  let mode = 'shock', hitDone = false, frameId = 0, disposed = false, shockStarted = performance.now();
  const bgm = new Audio(VALKYRIE_BGM.src);
  Object.assign(bgm, {loop: true, preload: 'auto', muted: !forgeSoundAllowed(), volume: 0});
  bgm.className = 'valkyrie-bgm'; bgm.hidden = true;
  scene.append(bgm, forgeSoundToggle(bgm, '背景音樂'));
  let fadeFrom = 0;
  const mixBgm = () => {
    const fade = fadeFrom ? Math.min(1, (performance.now() - fadeFrom) / VALKYRIE_BGM.fadeMs) : 0;
    const target = forgeVolume() * VALKYRIE_BGM.level * fade;
    if (Math.abs(target - bgm.volume) > .003) bgm.volume = Math.max(0, Math.min(1, target));
  };
  // Autoplay may wait for the first tap; the fade starts when playback actually starts.
  bgm.addEventListener('playing', () => { if (!fadeFrom) fadeFrom = performance.now(); });
  const startBgm = () => { if (!disposed && bgm.paused) void bgm.play().catch(() => {}); };
  scene.addEventListener('pointerdown', startBgm);
  const quake = () => {
    if (reducedMotion()) return;
    scene.classList.remove('valkyrie-quake'); void scene.offsetWidth; scene.classList.add('valkyrie-quake');
  };
  scene.addEventListener('animationend', e => { if (e.target === scene) scene.classList.remove('valkyrie-quake'); });
  const play = () => void video.play().catch(() => {});
  const shock = () => {
    if (disposed) return;
    mode = 'shock'; hitDone = false; shockStarted = performance.now();
    if (video.readyState >= 1) video.currentTime = T.shockAt;
    play();
  };
  video.addEventListener('loadedmetadata', () => { if (mode === 'shock') video.currentTime = T.shockAt; }, {once: true});
  video.addEventListener('ended', () => { mode = 'ambient'; video.currentTime = 0; play(); });
  const onVisibility = () => { if (document.hidden) { video.pause(); bgm.pause(); } else { play(); startBgm(); } };
  document.addEventListener('visibilitychange', onVisibility);
  const tick = () => {
    if (disposed) return;
    const now = video.currentTime;
    if (mode === 'ambient' && now >= T.loopEnd) video.currentTime = 0;
    if (mode === 'shock' && !hitDone && (now >= T.hitAt && now < T.shockEnd || performance.now() - shockStarted > 1500)) { hitDone = true; quake(); }
    mixBgm();
    frameId = requestAnimationFrame(tick);
  };
  frameId = requestAnimationFrame(tick);
  play(); startBgm();
  return {video, pick, shock, dispose: () => {
    disposed = true; cancelAnimationFrame(frameId); document.removeEventListener('visibilitychange', onVisibility);
    video.pause(); video.removeAttribute('src'); video.load();
    bgm.pause(); bgm.removeAttribute('src'); bgm.load();
  }};
}
