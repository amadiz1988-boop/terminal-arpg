// Shared film stage: the playback core behind the Valkyrie job change film (valkyrie-film.mjs)
// and the lobby NPC films. One muted video, a shock segment, a quake on the hit frame, optional
// service BGM. Presentation only: it never reads or changes game state.
//   ambient 'pre-shock' (default): open on the shock segment at timing.shockAt, then loop
//     0 to timing.loopEnd until shock() jumps back to the shock segment.
//   ambient 'full-loop': the file loops natively end to end and passes the shock segment every
//     lap; shock() seeks to timing.shockAt at once.
//   music true (default): open serviceMusic(bgm). false: never touch any music function.
// className is the CSS prefix: <className>-film / -banner / -scene / -quake / -bgm and the
// --<className>-poster / --<className>-accent variables.
import {create} from './krm-frozen-shared.mjs';
import {serviceMusic} from './service-audio.mjs';
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function filmStage(scene, {film, timing: T, ambient = 'pre-shock', music = true, banner, bgm, className = 'film', preload = 'auto'}) {
  const fullLoop = ambient === 'full-loop';
  const video = create('video', className + '-film');
  Object.assign(video, {loop: fullLoop, playsInline: true, preload, poster: film.poster, muted: true});
  video.setAttribute('playsinline', ''); video.setAttribute('muted', ''); video.setAttribute('disablepictureinpicture', ''); video.setAttribute('aria-hidden', 'true');
  video.src = film.src; video.dataset.film = film.id;
  const nodes = [video];
  if (banner) {
    const box = create('div', className + '-banner');
    box.append(...banner.map(part => create(part.tag, className + '-' + part.cls, part.text)));
    nodes.push(box);
  }
  scene.prepend(...nodes); scene.classList.add(className + '-scene'); scene.dataset[className] = film.id;
  scene.style.setProperty('--' + className + '-poster', 'url("' + film.poster + '")');
  if (film.accent) scene.style.setProperty('--' + className + '-accent', film.accent);
  let mode = fullLoop ? 'ambient' : 'shock', hitDone = false, frameId = 0, disposed = false, shockStarted = performance.now(), lastTime = 0;
  const audio = music && bgm ? serviceMusic(scene, {src: bgm.src, fadeMs: bgm.fadeMs, className: className + '-bgm'}) : null;
  const quakeClass = className + '-quake';
  const quake = () => {
    if (reducedMotion()) return;
    scene.classList.remove(quakeClass); void scene.offsetWidth; scene.classList.add(quakeClass);
  };
  scene.addEventListener('animationend', e => { if (e.target === scene) scene.classList.remove(quakeClass); });
  const play = () => void video.play().catch(() => {});
  const shock = () => {
    if (disposed) return;
    mode = 'shock'; hitDone = false; shockStarted = performance.now();
    if (video.readyState >= 1) video.currentTime = T.shockAt;
    play();
  };
  if (!fullLoop) {
    video.addEventListener('loadedmetadata', () => { if (mode === 'shock') video.currentTime = T.shockAt; }, {once: true});
    video.addEventListener('ended', () => { mode = 'ambient'; video.currentTime = 0; play(); });
  }
  const onVisibility = () => { if (document.hidden) video.pause(); else play(); };
  document.addEventListener('visibilitychange', onVisibility);
  const tick = () => {
    if (disposed) return;
    const now = video.currentTime;
    if (fullLoop) {
      // Every lap passes the hit frame once; a click restarts from shockAt and quakes on the same frame.
      if (lastTime < T.hitAt && now >= T.hitAt && now < T.shockEnd) quake();
      lastTime = now;
    } else {
      if (mode === 'ambient' && now >= T.loopEnd) video.currentTime = 0;
      if (mode === 'shock' && !hitDone && (now >= T.hitAt && now < T.shockEnd || performance.now() - shockStarted > 1500)) { hitDone = true; quake(); }
    }
    frameId = requestAnimationFrame(tick);
  };
  frameId = requestAnimationFrame(tick);
  play();
  return {video, pick: film, shock, dispose: () => {
    disposed = true; cancelAnimationFrame(frameId); document.removeEventListener('visibilitychange', onVisibility);
    video.pause(); video.removeAttribute('src'); video.load();
    audio?.dispose();
  }};
}
