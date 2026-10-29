// Shared film stage: the playback core behind the Valkyrie job change film (valkyrie-film.mjs)
// and the lobby NPC films. One muted video, a shock segment, a quake on the hit frame, optional
// service BGM. Presentation only: it never reads or changes game state.
//   ambient 'pre-shock' (default): open on the shock segment at timing.shockAt, then loop
//     0 to timing.loopEnd until shock() jumps back to the shock segment.
//   ambient 'full-loop': the file loops natively end to end and passes the shock segment every
//     lap; shock() seeks to timing.shockAt at once.
//   music true (default): open serviceMusic(bgm). false: never touch any music function.
//   focus {idle:[x,y], shock:[x,y]} (fractions of the frame, optional): keeps that point of the
//     object-fit:cover frame in the middle of the video box; the shock point applies from
//     timing.shockAt to timing.shockEnd, driven by the video's own clock (requestVideoFrameCallback,
//     else timeupdate). No timer of its own. Without focus nothing changes (Valkyrie).
//   onShockWindow(active) (optional): called from that same clock when the video enters (true) or leaves
//     (false) timing.shockAt to timing.shockEnd, also after a seek. The lobby uses it to step its UI back.
// className is the CSS prefix: <className>-film / -banner / -scene / -quake / -bgm and the
// --<className>-poster / --<className>-accent variables.
import {create} from './krm-frozen-shared.mjs';
import {serviceMusic} from './service-audio.mjs';
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// object-position (percent) that puts frame point [fx,fy] in the middle of a cover-fitted box.
// Per axis: the frame overflows the box by (rendered - box); shifting it by p of that overflow puts
// the point at f*rendered - p*(rendered-box), which equals box/2 at p = (f*rendered - box/2)/(rendered-box).
export function coverFocusPosition([fx, fy], box, size) {
  if (!(box.w > 0 && box.h > 0 && size.w > 0 && size.h > 0)) return [fx * 100, fy * 100];
  const k = Math.max(box.w / size.w, box.h / size.h);
  const axis = (f, b, rendered) => rendered - b > 0.5 ? 100 * Math.min(1, Math.max(0, (f * rendered - b / 2) / (rendered - b))) : 50;
  return [axis(fx, box.w, size.w * k), axis(fy, box.h, size.h * k)];
}

export function filmStage(scene, {film, timing: T, ambient = 'pre-shock', music = true, banner, bgm, className = 'film', preload = 'auto', focus, onShockWindow}) {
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
  let focusPoint = null, vfcId = 0, resizeWatch = null, shockWindow = false;
  const placeFocus = () => {
    if (!focusPoint) return;
    const [x, y] = coverFocusPosition(focusPoint, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight});
    video.style.objectPosition = x.toFixed(2) + '% ' + y.toFixed(2) + '%';
  };
  const followFocus = time => {
    const inShock = time >= T.shockAt && time < T.shockEnd;
    if (focus) {
      const next = inShock ? focus.shock : focus.idle;
      if (next !== focusPoint) { focusPoint = next; placeFocus(); }
    }
    if (inShock !== shockWindow) { shockWindow = inShock; onShockWindow?.(inShock); }
  };
  if (focus || onShockWindow) {
    const read = () => followFocus(video.currentTime);
    if (video.requestVideoFrameCallback) {
      const onFrame = (_now, meta) => { followFocus(meta.mediaTime); vfcId = video.requestVideoFrameCallback(onFrame); };
      vfcId = video.requestVideoFrameCallback(onFrame);
    } else video.addEventListener('timeupdate', read);
    video.addEventListener('seeked', read);
    video.addEventListener('loadedmetadata', () => { read(); placeFocus(); });
    if (typeof ResizeObserver === 'function') { resizeWatch = new ResizeObserver(placeFocus); resizeWatch.observe(video); }
    read();
  }
  play();
  return {video, pick: film, shock, dispose: () => {
    disposed = true; cancelAnimationFrame(frameId); document.removeEventListener('visibilitychange', onVisibility);
    if (vfcId) video.cancelVideoFrameCallback?.(vfcId);
    resizeWatch?.disconnect();
    video.pause(); video.removeAttribute('src'); video.load();
    audio?.dispose();
  }};
}
