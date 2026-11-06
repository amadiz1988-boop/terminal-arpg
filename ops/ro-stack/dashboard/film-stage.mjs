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
//   reactions [{region:[x0,y0,x1,y1], clip:{src}, startAt}] (optional, the lobby's chest tap; region = fractions of the frame): the returned react(x, y) takes a
//     click's client point, converts it back to a frame fraction through the cover fit (frameFractionAt: the very box, frame size and object-position the video is drawn
//     with) and, when it falls inside a region while the film is in its idle part (before timing.shockAt), plays that clip from startAt on a second video laid over the
//     same stage (one extra <video>, same cover fit, no controls, no button layer). The film pauses under it; when the clip ends the film restarts from 0 (the idle image
//     the clip ends on) and the clip fades out, the fades being the stage's own recede times (RECEDE_IN / RECEDE_OUT). react returns true when it took the click (started,
//     or ignored because a reaction is already playing: never queued) and false when the caller should shock instead; a clip that has not loaded yet is a false.
//   Portrait films (focusMode 'subject' and videoHeight > videoWidth; every landscape film keeps exactly the path above, its camera is burnt into the file):
//     - A box wider than the frame shows the whole frame, centred: the video element (and every reaction clip) takes the frame's exact rectangle, so the cover arithmetic
//       (coverSize, frameFractionAt, placeFront, react) stays the one calculation and a click on the sides falls outside 0-1. Behind it <className>-film-backdrop, a small canvas redrawn
//       from the film each time its clock moves (no second decoder: a second fully decoded video crashed headless Chromium, see the clips below) and enlarged, blurred and dimmed by
//       CSS; a paused film (under a reaction) simply draws nothing new. A box as narrow as the frame or narrower stays cover with the subject centred.
//     - Without a cutout the shock is drawn here, the file has no camera burnt in: impactCamera on the video element (a push-in of PUSH_IN from shockAt, the film.py punch and shake
//       from the hit), <className>-film-flash (the film.py flash) and onShockWindow(active, true) from the hit to the return, which hides the UI. Reduced motion keeps the UI signal only.
//   timing.idleEnd (optional): the end of the idle part; react() takes clicks only before it (the greeting between idleEnd and shockAt goes to the shock).
// className is the CSS prefix: <className>-film / -banner / -scene / -quake / -bgm / -cutout and the
// --<className>-poster / --<className>-accent variables.
import {create, nearShock} from './krm-frozen-shared.mjs';
import {serviceMusic} from './service-audio.mjs';
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// The camera film.py applies to the shock image from the hit frame on (u = seconds after timing.hitAt), in 1280-wide film
// pixels: a punch-in that settles, a wobble, a decaying shake, and the white flash that opacity mirrors (1 at the hit frame,
// back to 0 after 0.28 s; the cutout fades in out of it instead of showing at full contrast on a washed-out frame).
// Source: film.py (private asset folder, next to the films): punch 1.0+0.16*exp(-7u)+0.008*sin(5u), shake 18*exp(-4.5u)
// along (sin 63u, cos 51u), flash max(0, 1-u/0.28)*0.9; the pivot is the manifest shockFocus. filmW: the width dx and dy are wanted in (a film's videoWidth, a rendered width, 1 for
// fractions of the frame width); the shake is the same share of the frame on any film.
const FILM_W = 1280;
export function shockCamera(u, filmW = FILM_W) {
  const shake = 18 * filmW / FILM_W * Math.exp(-4.5 * u);
  return {scale: 1 + 0.16 * Math.exp(-7 * u) + 0.008 * Math.sin(5 * u), dx: shake * Math.sin(63 * u), dy: shake * Math.cos(51 * u), opacity: 1 - 0.9 * Math.max(0, 1 - u / 0.28)};
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ease = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };   // film.py ease()
const lerp = (a, b, w) => a.map((v, i) => v + (b[i] - v) * w);

// Where the subject point ([x,y], frame fractions) is on the film at media time t: the idle image until the hit, then the shock image
// under shockCamera about the pivot (aspect = frame height / width; dy is in the same pixels as dx), then film.py's crossfade (ease
// from timing.shockEnd to the end of the file, `duration`) back to the idle image. filmCamera false: the file has no camera burnt in (impactCamera moves the whole element instead), so the
// shock image's point stays where it is drawn.
export function subjectAt(subject, pivot, T, duration, t, aspect, filmCamera = true) {
  const idle = subject.idle.point;
  if (t < T.hitAt) return idle;
  const cam = shockCamera(t - T.hitAt);
  const shock = subject.shock.point.map((v, i) => !filmCamera ? v : pivot[i] + cam.scale * (v - pivot[i]) + (i ? cam.dy / (FILM_W * aspect) : cam.dx / FILM_W));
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
const RECEDE_IN = 0.12, RECEDE_OUT = 0.2, PUSH_IN = 0.08;
// The camera a film without a burnt-in one gets on its element at media time t (null outside the shock segment): the push-in from shockAt to the hit, then shockCamera, settling
// to rest over the RECEDE_OUT s before the return. dx and dy are fractions of the frame width, flash the white layer's opacity.
export function impactCamera(t, T) {
  if (!(t >= T.shockAt && t < T.shockEnd)) return null;
  if (t < T.hitAt) return {scale: 1 + PUSH_IN * ease((t - T.shockAt) / (T.hitAt - T.shockAt)), dx: 0, dy: 0, flash: 0};
  const cam = shockCamera(t - T.hitAt, 1), rest = clamp((T.shockEnd - t) / RECEDE_OUT, 0, 1);
  return {scale: 1 + (cam.scale - 1) * rest, dx: cam.dx * rest, dy: cam.dy * rest, flash: 1 - cam.opacity};
}
const easeOut = x => 1 - (1 - Math.min(1, Math.max(0, x))) ** 2;
// The rendered size of a cover-fitted frame: the one scale the video and the cutout both use.
export const coverSize = (box, size) => { const k = Math.max(box.w / size.w, box.h / size.h); return {w: size.w * k, h: size.h * k}; };
// Where a client point [x, y] is on the film frame (fractions 0-1) when the frame is cover-fitted in `box` (a DOMRect: left, top, width, height) at object-position [px, py]
// percent: the inverse of the placement placeFront uses (left = box.left + (box.width - w) * px / 100). null while the frame size is not known.
export function frameFractionAt([x, y], box, size, [px, py] = [50, 50]) {
  if (!(box.width > 0 && box.height > 0 && size.w > 0 && size.h > 0)) return null;
  const {w, h} = coverSize({w: box.width, h: box.height}, size);
  return [(x - box.left - (box.width - w) * px / 100) / w, (y - box.top - (box.height - h) * py / 100) / h];
}
const positionOf = video => { const [x, y] = (video.style.objectPosition || '50% 50%').split(/\s+/).map(parseFloat); return [Number.isFinite(x) ? x : 50, Number.isFinite(y) ? y : 50]; };

export function filmStage(scene, {film, timing: T, ambient = 'pre-shock', music = true, banner, bgm, className = 'film', preload = 'auto', focus, onShockWindow, focusMode = 'cover', subject, cutout, reactions = [], shockPolicy}) {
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
  let mode = fullLoop ? 'ambient' : 'shock', hitDone = false, frameId = 0, disposed = false, shockStarted = performance.now(), lastTime = 0, reacting = false, reactionRun = 0, playing = null;
  const audio = music && bgm ? serviceMusic(scene, {src: bgm.src, fadeMs: bgm.fadeMs, className: className + '-bgm'}) : null;
  const quakeClass = className + '-quake';
  const quake = () => {
    if (reducedMotion()) return;
    scene.classList.remove(quakeClass); void scene.offsetWidth; scene.classList.add(quakeClass);
  };
  scene.addEventListener('animationend', e => { if (e.target === scene) scene.classList.remove(quakeClass); });
  const play = () => { syncPlayback(); if (!reacting) void video.play().catch(() => {}); };   // the film stays paused under a playing reaction
  const shock = () => {
    if (disposed || reacting || !syncPlayback()) return;
    mode = 'shock'; hitDone = false; shockStarted = performance.now();
    if (video.readyState >= 1) video.currentTime = T.shockAt;
    play();
  };
  if (!fullLoop) {
    video.addEventListener('loadedmetadata', () => { if (syncPlayback() && mode === 'shock') video.currentTime = T.shockAt; }, {once: true});
    video.addEventListener('ended', () => { mode = 'ambient'; video.currentTime = 0; play(); });
  }
  const onVisibility = () => {
    syncPlayback();
    if (document.hidden) { video.pause(); playing?.pause(); } else if (reacting) void playing?.play().catch(() => {}); else play();
  };
  document.addEventListener('visibilitychange', onVisibility);
  const tick = () => {
    if (disposed) return;
    syncPlayback();
    const now = video.currentTime;
    if (fullLoop) {
      // Every lap passes the hit frame once; a click restarts from shockAt and quakes on the same frame.
      if (lastTime < T.hitAt && now >= T.hitAt && now < T.shockEnd) quake();
      lastTime = now;
    } else {
      if (mode === 'ambient' && now >= T.loopEnd) video.currentTime = 0;
      if (mode === 'shock' && !hitDone && (now >= T.hitAt && now < T.shockEnd || performance.now() - shockStarted > 1500)) { hitDone = true; quake(); }
    }
    paintPortrait(now);
    frameId = requestAnimationFrame(tick);
  };
  frameId = requestAnimationFrame(tick);
  let focusPoint = null, vfcId = 0, resizeWatch = null, shockWindow = false, uiHidden = false;
  const portrait = () => focusMode === 'subject' && video.videoHeight > video.videoWidth;
  const impactOn = () => !cutout && portrait();
  let contained = false, backdrop = null, flash = null, backdropTime = -1, impactShown = false;
  // Whole frame or cover, from the box and the frame alone; the side effects are the element rectangles, the backdrop and the flash layer.
  const fitFrame = () => {
    if (!portrait()) return;
    const W = scene.clientWidth, H = scene.clientHeight, w = H * video.videoWidth / video.videoHeight;
    contained = W - w > 0.5;
    const rect = contained ? {left: (W - w) / 2 + 'px', top: '0px', width: w + 'px', height: H + 'px'} : {left: '', top: '', width: '', height: ''};
    for (const node of [video, ...clips.values()]) Object.assign(node.style, rect);
    if (contained && !backdrop) {
      backdrop = create('canvas', className + '-film-backdrop');
      backdrop.width = 64; backdrop.height = Math.round(64 * video.videoHeight / video.videoWidth); backdrop.setAttribute('aria-hidden', 'true');
      video.before(backdrop);
    }
    if (backdrop) backdrop.hidden = !contained;
    backdropTime = -1;
    if (impactOn() && !flash) { flash = create('div', className + '-film-flash'); flash.setAttribute('aria-hidden', 'true'); scene.append(flash); }
    scene.classList.toggle(className + '-film-impact', impactOn());
  };
  // Once per animation frame: the backdrop when the film's clock has moved, the camera and flash of a film that has none of its own.
  const paintPortrait = now => {
    if (!portrait()) return;
    if (contained && backdrop && now !== backdropTime && video.readyState >= 2 && !video.seeking) { backdropTime = now; backdrop.getContext('2d')?.drawImage(video, 0, 0, backdrop.width, backdrop.height); }
    if (!impactOn() || !flash) return;
    const cam = reducedMotion() ? null : impactCamera(now, T);
    if (!cam) {
      if (impactShown) { impactShown = false; video.style.transform = ''; video.style.transformOrigin = ''; flash.style.opacity = '0'; }
      return;
    }
    impactShown = true;
    const box = {w: video.clientWidth, h: video.clientHeight}, {w, h} = coverSize(box, {w: video.videoWidth, h: video.videoHeight}), [px, py] = positionOf(video), [fx, fy] = focus?.shock ?? [0.5, 0.5];
    const dx = cam.dx * w, dy = cam.dy * w, scale = Math.max(cam.scale, 1 + 2 * Math.max(Math.abs(dx) / box.w, Math.abs(dy) / box.h));   // the shake never bares an edge of a covering frame
    video.style.transformOrigin = (box.w - w) * px / 100 + fx * w + 'px ' + ((box.h - h) * py / 100 + fy * h) + 'px';
    video.style.transform = 'translate(' + dx + 'px, ' + dy + 'px) scale(' + scale + ')';
    flash.style.opacity = cam.flash.toFixed(3);
  };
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
    const cam = shockCamera(time - T.hitAt, parseFloat(front.style.width));
    front.style.transform = 'translate(' + cam.dx + 'px, ' + cam.dy + 'px) scale(' + cam.scale + ')';
    front.style.opacity = cam.opacity;
  };
  // The one place the video's object-position is written: the cutout takes the very same (rounded) position.
  const setPosition = at => {
    const [x, y] = at.map(v => v.toFixed(2));
    video.style.objectPosition = x + '% ' + y + '%';
    if (playing) playing.style.objectPosition = video.style.objectPosition;   // a turn or resize under a playing reaction
    if (front && video.videoWidth > 0) placeFront([+x, +y], video.getBoundingClientRect());
    if (front) showFront(frontTime);   // the camera shift is in the cutout's own pixels, so a new size needs it again
  };
  const placeFocus = () => {
    fitFrame();
    if (subjectOn) { followSubject(frameTime); return; }   // a resize: paint the last frame's subject again
    if (!focusPoint) return;
    setPosition(coverFocusPosition(focusPoint, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight}));
  };
  // Subject mode: the cover fit centred on the subject point where the film has it at this media time.
  let frameTime = 0;
  const followSubject = time => {
    frameTime = time;
    const at = subjectAt(subject, focus.shock, T, video.duration, time, (video.videoHeight || 9) / (video.videoWidth || 16), !impactOn());
    setPosition(coverFocusPosition(at, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight}));
  };
  // fromFrame: the time is the presented frame's own (requestVideoFrameCallback). A seeked or timeupdate read only carries currentTime, which
  // can be a frame off the picture shown, so with frame callbacks it paints the subject only once, before the first frame is there.
  const syncPlayback = () => {
    const allowed = shockPolicy?.(video.currentTime) ?? true;
    // Covered: the film keeps playing its idle part and turns back before the shock frames. Uncovered: nothing is touched, the film runs on from where it is.
    if (!allowed && (mode === 'shock' || nearShock(video, T.shockAt))) {
      mode = 'ambient'; hitDone = true; lastTime = 0; video.currentTime = 0;
      scene.classList.remove(quakeClass);
      if (front) { front.hidden = true; frontTime = 0; recede(0); }
      uiHidden = false;
      if (shockWindow) { shockWindow = false; onShockWindow?.(false); }
    }
    return allowed;
  };
  if (shockPolicy) video.addEventListener('timeupdate', syncPlayback);
  const followFocus = (time, fromFrame = true) => {
    if (!syncPlayback()) time = 0;
    const inShock = time >= T.shockAt && time < T.shockEnd;
    if (subjectOn) { if (fromFrame || !video.requestVideoFrameCallback || !video.style.objectPosition) followSubject(time); }
    else if (focus) {
      const next = inShock ? focus.shock : focus.idle;
      if (next !== focusPoint) { focusPoint = next; placeFocus(); }
    }
    if (inShock !== shockWindow) { shockWindow = inShock; onShockWindow?.(inShock); }
    const hide = impactOn() && time >= T.hitAt && time < T.shockEnd;
    if (hide !== uiHidden) { uiHidden = hide; onShockWindow?.(inShock, hide); }
  };
  if (focus || onShockWindow) {
    const read = () => followFocus(video.currentTime, false);
    if (video.requestVideoFrameCallback) {
      const onFrame = (_now, meta) => { const time = syncPlayback() ? meta.mediaTime : 0; frontTime = time; followFocus(time); if (front) showFront(time); vfcId = video.requestVideoFrameCallback(onFrame); };
      vfcId = video.requestVideoFrameCallback(onFrame);
    } else video.addEventListener('timeupdate', read);
    video.addEventListener('seeked', read);
    video.addEventListener('loadedmetadata', () => { read(); placeFocus(); });
    if (typeof ResizeObserver === 'function') { resizeWatch = new ResizeObserver(placeFocus); resizeWatch.observe(video); if (focusMode === 'subject') resizeWatch.observe(scene); }
    read();
  }
  // Reactions: one extra video per clip over the stage, preloaded, hidden (opacity 0) until its reaction plays. The fades are CSS transitions on .is-on whose length is set here.
  const clips = new Map(), fade = seconds => reducedMotion() ? '0s' : seconds + 's';
  const endReaction = () => {
    if (!reacting || disposed) return;
    const node = playing;
    reactionRun++; reacting = false; playing = null;
    video.currentTime = 0; play();   // the clip ends on the idle image, which is also where the film's loop starts
    node.style.transitionDuration = fade(RECEDE_OUT); node.classList.remove('is-on');
    delete scene.dataset[className + 'Reaction'];
  };
  const beginReaction = (hit, node) => {
    const run = ++reactionRun;
    reacting = true; playing = node; scene.dataset[className + 'Reaction'] = 'playing';
    node.style.objectPosition = video.style.objectPosition;   // framed exactly as the film is right now (idle: the subject held in the middle)
    // Show only once the clip sits on its first frame; a failure to seek or play gives the film back untouched.
    node.addEventListener('seeked', () => {
      if (run !== reactionRun) return;
      video.pause(); node.style.transitionDuration = fade(RECEDE_IN); node.classList.add('is-on');
      void node.play().catch(endReaction);
    }, {once: true});
    node.currentTime = hit.startAt;
  };
  for (const {clip} of Array.isArray(reactions) ? reactions : []) {
    if (clips.has(clip.src)) continue;
    const node = create('video', className + '-film ' + className + '-film-reaction');
    Object.assign(node, {loop: false, playsInline: true, preload: 'metadata', muted: true});   // metadata only: the tap range-reads the clip; a second fully decoded video beside the film crashed headless Chromium under screenshots
    for (const name of ['playsinline', 'muted', 'disablepictureinpicture']) node.setAttribute(name, '');
    node.setAttribute('aria-hidden', 'true');
    for (const type of ['ended', 'error']) node.addEventListener(type, () => { if (node === playing) endReaction(); });
    node.src = clip.src; scene.append(node); clips.set(clip.src, node);
  }
  const react = (x, y) => {
    if (disposed || !clips.size) return false;
    if (reacting) return true;   // playing: the click is dropped, not queued
    if (video.videoWidth <= 0 || !(video.currentTime < T.shockAt)) return false;
    if (T.idleEnd !== undefined && !(video.currentTime < T.idleEnd)) return false;   // the greeting: this film's idle part is over
    const at = frameFractionAt([x, y], video.getBoundingClientRect(), {w: video.videoWidth, h: video.videoHeight}, positionOf(video));
    const hit = at && reactions.find(item => at[0] >= item.region[0] && at[0] < item.region[2] && at[1] >= item.region[1] && at[1] < item.region[3]);
    const node = hit && clips.get(hit.clip.src);
    if (!node || node.readyState < 1 || !(hit.startAt < node.duration)) return false;
    beginReaction(hit, node);
    return true;
  };
  play();
  return {video, pick: film, shock, react, syncPlayback, dispose: () => {
    disposed = true; reactionRun++; cancelAnimationFrame(frameId); document.removeEventListener('visibilitychange', onVisibility);
    for (const node of clips.values()) { node.pause(); node.removeAttribute('src'); node.load(); node.remove(); }
    if (vfcId) video.cancelVideoFrameCallback?.(vfcId);
    resizeWatch?.disconnect(); front?.remove(); if (front) recede(0); backdrop?.remove(); flash?.remove();
    video.pause(); video.removeAttribute('src'); video.load();
    audio?.dispose();
  }};
}
