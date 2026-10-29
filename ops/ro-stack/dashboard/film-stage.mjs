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
//   focusMode 'subject' + subject (optional, the lobby): hold the character, not an action point, in the middle of the screen
//     and never push in. subject {idle:{point}, shock:{point}} are fractions of the frame as drawn in film.py's idle image and shock
//     image; focus.shock stays the camera pivot. Per media time the subject is where film.py's own camera (shockCamera below) puts it:
//     idle image until timing.hitAt, the shock image under that camera until timing.shockEnd, then the crossfade back to idle over the
//     rest of the file. The frame stays object-fit:cover (it always fills the screen, no blur, no bare edge) and only its object-position
//     moves to keep that point in the middle, as far as the frame edges allow; the scale is never changed to chase the action.
//     Without subject (or focusMode) the focus behaviour above is untouched, which is what the service pages keep.
//   onShockWindow(active) (optional): called from that same clock when the video enters (true) or leaves
//     (false) timing.shockAt to timing.shockEnd, also after a seek. The lobby uses it to step its UI back.
//   (cutout also sets the video back, see recede below.)
//   cutout {src, host?} (optional, needs focus and requestVideoFrameCallback; without either nothing is added): a transparent
//     PNG of the shock frame's character, laid over the page (host, default body: above the UI, which sits outside the scene)
//     from timing.hitAt to timing.shockEnd. Each presented frame it takes film.py's own camera (shockCamera below) about the
//     shock focus, so it sits on the video's character pixel for pixel. A cutout that fails to load is dropped.
// className is the CSS prefix: <className>-film / -banner / -scene / -quake / -bgm / -cutout and the
// --<className>-poster / --<className>-accent variables.
import {create} from './krm-frozen-shared.mjs';
import {serviceMusic} from './service-audio.mjs';
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// The camera film.py applies to the shock image from the hit frame on (u = seconds after timing.hitAt), in 1280-wide film
// pixels: a punch-in that settles, a wobble, a decaying shake, and the white flash that opacity mirrors (1 at the hit frame,
// back to 0 after 0.28 s; the cutout fades in out of it instead of showing at full contrast on a washed-out frame).
// Source: film.py (private asset folder, next to the films): punch 1.0+0.16*exp(-7u)+0.008*sin(5u), shake 18*exp(-4.5u)
// along (sin 63u, cos 51u), flash max(0, 1-u/0.28)*0.9; the pivot is the manifest shockFocus.
const FILM_W = 1280;
export function shockCamera(u) {
  const shake = 18 * Math.exp(-4.5 * u);
  return {scale: 1 + 0.16 * Math.exp(-7 * u) + 0.008 * Math.sin(5 * u), dx: shake * Math.sin(63 * u), dy: shake * Math.cos(51 * u), opacity: 1 - 0.9 * Math.max(0, 1 - u / 0.28)};
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ease = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };   // film.py ease()
const lerp = (a, b, w) => a.map((v, i) => v + (b[i] - v) * w);

// Where the subject point ([x,y], frame fractions) is on the film at media time t: the idle image until the hit, then the shock image
// under shockCamera about the pivot (aspect = frame height / width; dy is in the same pixels as dx), then film.py's crossfade (ease
// from timing.shockEnd to the end of the file, `duration`) back to the idle image.
export function subjectAt(subject, pivot, T, duration, t, aspect) {
  const idle = subject.idle.point;
  if (t < T.hitAt) return idle;
  const cam = shockCamera(t - T.hitAt);
  const shock = subject.shock.point.map((v, i) => pivot[i] + cam.scale * (v - pivot[i]) + (i ? cam.dy / (FILM_W * aspect) : cam.dx / FILM_W));
  if (t < T.shockEnd) return shock;
  if (!(duration > T.shockEnd)) return idle;
  return lerp(shock, idle, ease((t - T.shockEnd) / (duration - T.shockEnd)));
}

// object-position (percent) that puts frame point [fx,fy] in the middle of a cover-fitted box.
// Per axis: the frame overflows the box by (rendered - box); shifting it by p of that overflow puts
// the point at f*rendered - p*(rendered-box), which equals box/2 at p = (f*rendered - box/2)/(rendered-box).
export function coverFocusPosition([fx, fy], box, size) {
  if (!(box.w > 0 && box.h > 0 && size.w > 0 && size.h > 0)) return [fx * 100, fy * 100];
  const k = Math.max(box.w / size.w, box.h / size.h);
  const axis = (f, b, rendered) => rendered - b > 0.5 ? 100 * Math.min(1, Math.max(0, (f * rendered - b / 2) / (rendered - b))) : 50;
  return [axis(fx, box.w, size.w * k), axis(fy, box.h, size.h * k)];
}
const RECEDE_IN = 0.12, RECEDE_OUT = 0.2;
const easeOut = x => 1 - (1 - Math.min(1, Math.max(0, x))) ** 2;
// The rendered size of a cover-fitted frame: the one scale the video and the cutout both use.
export const coverSize = (box, size) => { const k = Math.max(box.w / size.w, box.h / size.h); return {w: size.w * k, h: size.h * k}; };

export function filmStage(scene, {film, timing: T, ambient = 'pre-shock', music = true, banner, bgm, className = 'film', preload = 'auto', focus, onShockWindow, focusMode = 'cover', subject, cutout}) {
  const fullLoop = ambient === 'full-loop';
  const video = create('video', className + '-film');
  Object.assign(video, {loop: fullLoop, playsInline: true, preload, poster: film.poster, muted: true});
  video.setAttribute('playsinline', ''); video.setAttribute('muted', ''); video.setAttribute('disablepictureinpicture', ''); video.setAttribute('aria-hidden', 'true');
  video.src = film.src; video.dataset.film = film.id;
  const subjectOn = focusMode === 'subject' && !!subject && !!focus;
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
  const front = focus && cutout && video.requestVideoFrameCallback ? create('img', className + '-cutout') : null;
  let frontTime = -1;
  if (front) {
    front.alt = ''; front.decoding = 'async'; front.hidden = true; front.setAttribute('aria-hidden', 'true');
    front.addEventListener('error', () => front.remove());
    front.src = cutout.src; (cutout.host ?? document.body).append(front);
  }
  // The cutout covers the video's rendered frame exactly (same cover size, same object-position, which setPosition hands over) and is moved by the film's camera.
  const placeFront = ([px, py], box) => {
    const {w, h} = coverSize({w: box.width, h: box.height}, {w: video.videoWidth, h: video.videoHeight});
    Object.assign(front.style, {left: box.left + (box.width - w) * px / 100 + 'px', top: box.top + (box.height - h) * py / 100 + 'px', width: w + 'px', height: h + 'px',
      transformOrigin: focus.shock[0] * w + 'px ' + focus.shock[1] * h + 'px'});
  };
  // Depth separation: while the cutout is up the video steps back (className-film-recede, drawn by CSS from --breakout-k: 0 to 1), in over RECEDE_IN s
  // from the hit and out over the RECEDE_OUT s before the return, both from the video's own clock. No cutout shown, no recede.
  const recede = k => {
    video.classList.toggle(className + '-film-recede', k > 0);
    if (k > 0) video.style.setProperty('--breakout-k', k.toFixed(3)); else video.style.removeProperty('--breakout-k');
  };
  const showFront = time => {
    front.hidden = !(front.isConnected && time >= T.hitAt && time < T.shockEnd);
    recede(front.hidden ? 0 : easeOut(Math.min((time - T.hitAt) / RECEDE_IN, (T.shockEnd - time) / RECEDE_OUT)));
    if (front.hidden) return;
    const cam = shockCamera(time - T.hitAt), unit = parseFloat(front.style.width) / FILM_W;
    front.style.transform = 'translate(' + cam.dx * unit + 'px, ' + cam.dy * unit + 'px) scale(' + cam.scale + ')';
    front.style.opacity = cam.opacity;
  };
  // The one place the video's object-position is written: the cutout takes the very same (rounded) position.
  const setPosition = at => {
    const [x, y] = at.map(v => v.toFixed(2));
    video.style.objectPosition = x + '% ' + y + '%';
    if (front && video.videoWidth > 0) placeFront([+x, +y], video.getBoundingClientRect());
    if (front) showFront(frontTime);   // the camera shift is in the cutout's own pixels, so a new size needs it again
  };
  const placeFocus = () => {
    if (subjectOn) { followSubject(frameTime); return; }   // a resize: paint the last frame's subject again
    if (!focusPoint) return;
    setPosition(coverFocusPosition(focusPoint, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight}));
  };
  // Subject mode: the cover fit centred on the subject point where the film has it at this media time.
  let frameTime = 0;
  const followSubject = time => {
    frameTime = time;
    const at = subjectAt(subject, focus.shock, T, video.duration, time, (video.videoHeight || 9) / (video.videoWidth || 16));
    setPosition(coverFocusPosition(at, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight}));
  };
  // fromFrame: the time is the presented frame's own (requestVideoFrameCallback). A seeked or timeupdate read only carries currentTime, which
  // can be a frame off the picture shown, so with frame callbacks it paints the subject only once, before the first frame is there.
  const followFocus = (time, fromFrame = true) => {
    const inShock = time >= T.shockAt && time < T.shockEnd;
    if (subjectOn) { if (fromFrame || !video.requestVideoFrameCallback || !video.style.objectPosition) followSubject(time); }
    else if (focus) {
      const next = inShock ? focus.shock : focus.idle;
      if (next !== focusPoint) { focusPoint = next; placeFocus(); }
    }
    if (inShock !== shockWindow) { shockWindow = inShock; onShockWindow?.(inShock); }
  };
  if (focus || onShockWindow) {
    const read = () => followFocus(video.currentTime, false);
    if (video.requestVideoFrameCallback) {
      const onFrame = (_now, meta) => { frontTime = meta.mediaTime; followFocus(meta.mediaTime); if (front) showFront(meta.mediaTime); vfcId = video.requestVideoFrameCallback(onFrame); };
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
    resizeWatch?.disconnect(); front?.remove(); if (front) recede(0);
    video.pause(); video.removeAttribute('src'); video.load();
    audio?.dispose();
  }};
}
