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
//   focusMode 'subject' + subject + avoid (optional, the lobby): hold the character, not an action point, in the middle of the screen
//     and never push in. subject {idle:{point,box}, shock:{point,box}} are fractions of the frame as drawn in film.py's idle image and
//     shock image (box = head to lowest visible point of the body, weapon tips and loose cloth left out); focus.shock stays the camera
//     pivot. Per media time the subject is where film.py's own camera (shockCamera below) puts it: idle image until timing.hitAt, the
//     shock image under that camera until timing.shockEnd, then the crossfade back to idle over the rest of the file. Only the frame
//     is moved to compensate; the scale is never changed to chase the action. On a portrait phone (width <= 600) the frame is sized so
//     the box fits the screen minus every element matching `avoid` (CSS selector, measured from the DOM: top bar, side columns, bottom
//     bar) and centred on that clear area; a blurred, darkened copy of the poster (one div, no second video) fills what the frame
//     leaves bare. Elsewhere the frame stays object-fit:cover, centred on the subject point. Without subject (or focusMode) the focus
//     behaviour above is untouched, which is what the service pages keep.
//   onShockWindow(active) (optional): called from that same clock when the video enters (true) or leaves
//     (false) timing.shockAt to timing.shockEnd, also after a seek. The lobby uses it to step its UI back.
// className is the CSS prefix: <className>-film / -banner / -scene / -quake / -bgm and the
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

// Where the subject ({point:[x,y], box:[x0,y0,x1,y1]}, frame fractions) is on the film at media time t: the idle image until the hit,
// then the shock image under shockCamera about the pivot (aspect = frame height / width; dy is in the same pixels as dx), then
// film.py's crossfade (ease from timing.shockEnd to the end of the file, `duration`) back to the idle image.
export function subjectAt(subject, pivot, T, duration, t, aspect) {
  const idle = subject.idle;
  if (t < T.hitAt) return idle;
  const cam = shockCamera(t - T.hitAt);
  const move = ([x, y]) => [pivot[0] + cam.scale * (x - pivot[0]) + cam.dx / FILM_W, pivot[1] + cam.scale * (y - pivot[1]) + cam.dy / (FILM_W * aspect)];
  const shock = {point: move(subject.shock.point), box: [...move(subject.shock.box.slice(0, 2)), ...move(subject.shock.box.slice(2))]};
  if (t < T.shockEnd) return shock;
  if (!(duration > T.shockEnd)) return idle;
  const w = ease((t - T.shockEnd) / (duration - T.shockEnd));
  return {point: lerp(shock.point, idle.point, w), box: lerp(shock.box, idle.box, w)};
}

// The part of a scene {w,h} the body may use: the free rectangle (touching no avoided rect, each one grown by margin) with the best
// score, ties to the larger one. Edges come from the screen and from the avoided rects, so the best rectangle is always among them.
// score(region) is the character scale the lobby gets there; the default is the area. Rects are in scene coordinates.
export function clearRegion(size, rects, margin = 0, score = r => (r.x1 - r.x0) * (r.y1 - r.y0)) {
  const pad = rects.map(r => ({left: r.left - margin, top: r.top - margin, right: r.right + margin, bottom: r.bottom + margin}));
  const edges = (base, from, keep) => [...new Set([base, ...pad.map(from)])].filter(keep);
  const xs0 = edges(0, r => r.right, v => v >= 0 && v < size.w), xs1 = edges(size.w, r => r.left, v => v > 0 && v <= size.w);
  const ys0 = edges(0, r => r.bottom, v => v >= 0 && v < size.h), ys1 = edges(size.h, r => r.top, v => v > 0 && v <= size.h);
  let best = {region: {x0: 0, y0: 0, x1: size.w, y1: size.h}, value: -Infinity};
  for (const x0 of xs0) for (const x1 of xs1) {
    if (!(x1 - x0 > 2)) continue;
    const beside = pad.filter(r => r.right > x0 && r.left < x1);
    for (const y0 of ys0) for (const y1 of ys1) {
      if (!(y1 - y0 > 2) || beside.some(r => r.bottom > y0 && r.top < y1)) continue;
      const region = {x0, y0, x1, y1}, value = score(region);
      if (value > best.value || value === best.value && (x1 - x0) * (y1 - y0) > (best.region.x1 - best.region.x0) * (best.region.y1 - best.region.y0)) best = {region, value};
    }
  }
  return best.region;
}

// How far the body reaches from its subject point, in film pixels, over both segments: left, right, up (to the head), down (to the lowest
// visible point) and the widest box.
const reaches = (subject, film) => {
  const segs = [subject.idle, subject.shock], most = pick => Math.max(...segs.map(pick));
  return {left: most(({point, box}) => point[0] - box[0]) * film.w, right: most(({point, box}) => box[2] - point[0]) * film.w, width: most(({box}) => box[2] - box[0]) * film.w,
    up: most(({point, box}) => point[1] - box[1]) * film.h, down: most(({point, box}) => box[3] - point[1]) * film.h};
};

// Frame scale for the portrait fit: the cover scale, or smaller so that the body reaches (both segments) fit the clear region with the
// subject point on the screen middle centerX (each side of the point has to fit on its own side, so the point stays centred instead of the
// body being pushed off it), or wider than MAX_BODY_SHARE of the screen (the user's Nikke reference: 60 to 70 percent).
const MAX_BODY_SHARE = 0.7;
export function subjectScale(scene, region, film, subject, centerX) {
  const r = reaches(subject, film);
  return Math.min(Math.max(scene.w / film.w, scene.h / film.h), (centerX - region.x0) / r.left, (region.x1 - centerX) / r.right, (region.y1 - region.y0) / (r.up + r.down), MAX_BODY_SHARE * scene.w / r.width);
}

// Screen row the subject point sits on, the same in idle and shock: the body (head to lowest point) centred down the clear region.
export function subjectCenterY(region, film, s, subject) {
  const r = reaches(subject, film);
  return region.y0 + ((region.y1 - region.y0) - (r.up + r.down) * s) / 2 + r.up * s;
}

// Top-left of the scaled frame that puts the subject point on (centerX, centerY). Never clamped: subjectScale already made the body fit
// around that point, and the film's own punch-in (up to 16 percent, gone within 0.5 s) must not pull the point off it.
export function subjectPlacement(sample, film, s, centerX, centerY) {
  return [centerX - sample.point[0] * film.w * s, centerY - sample.point[1] * film.h * s];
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

export function filmStage(scene, {film, timing: T, ambient = 'pre-shock', music = true, banner, bgm, className = 'film', preload = 'auto', focus, onShockWindow, focusMode = 'cover', subject, avoid = ''}) {
  const fullLoop = ambient === 'full-loop';
  const video = create('video', className + '-film');
  Object.assign(video, {loop: fullLoop, playsInline: true, preload, poster: film.poster, muted: true});
  video.setAttribute('playsinline', ''); video.setAttribute('muted', ''); video.setAttribute('disablepictureinpicture', ''); video.setAttribute('aria-hidden', 'true');
  video.src = film.src; video.dataset.film = film.id;
  const subjectOn = focusMode === 'subject' && !!subject && !!focus;
  const backdrop = subjectOn ? create('div', className + '-backdrop') : null;
  if (backdrop) {
    backdrop.setAttribute('aria-hidden', 'true');
    Object.assign(backdrop.style, {position: 'absolute', inset: '0', display: 'none', pointerEvents: 'none', transform: 'scale(1.15)',
      background: 'center / cover no-repeat url("' + film.poster + '")', filter: 'blur(24px) brightness(0.6)'});
  }
  const nodes = backdrop ? [backdrop, video] : [video];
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
    if (subjectOn) { fitDirty = true; followSubject(frameTime); return; }   // a resize: measure again, paint the last frame's subject
    if (!focusPoint) return;
    const [x, y] = coverFocusPosition(focusPoint, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight});
    video.style.objectPosition = x.toFixed(2) + '% ' + y.toFixed(2) + '%';
  };
  // Subject mode: a portrait phone gets the frame sized and moved by hand (fit), anything else the cover fit centred on the subject point.
  // The lobby UI steps back from shockAt (and eases back after shockEnd), so its rects are measured only before QUIET_END.
  const QUIET_END = T.shockAt - 0.3, PORTRAIT_MAX_W = 600, MARGIN = 8, FIT_STYLES = ['position', 'left', 'top', 'right', 'bottom', 'width', 'height', 'transform', 'objectFit', 'maskImage', 'webkitMaskImage', 'maskComposite', 'webkitMaskComposite'];
  const FEATHER = 'linear-gradient(to bottom, transparent, #000 5%, #000 95%, transparent), linear-gradient(to right, transparent, #000 5%, #000 95%, transparent)';
  let fit = null, fitDirty = true, painted = '';
  const bareFrame = () => { for (const key of FIT_STYLES) video.style[key] = ''; painted = 'cover'; backdrop.style.display = 'none'; };
  const measureFit = () => {
    fitDirty = false;
    const rect = scene.getBoundingClientRect(), film = {w: video.videoWidth, h: video.videoHeight};
    if (!(film.w > 0 && film.h > 0 && rect.width > 0 && rect.height > rect.width && rect.width <= PORTRAIT_MAX_W)) { fit = null; return; }
    const rects = [...document.querySelectorAll(avoid)].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0)
      .map(r => ({left: r.left - rect.left, top: r.top - rect.top, right: r.right - rect.left, bottom: r.bottom - rect.top}));
    const size = {w: rect.width, h: rect.height}, key = [size.w, size.h, film.w, film.h, ...rects.flatMap(r => [r.left, r.top, r.right, r.bottom].map(Math.round))].join();
    if (fit?.key === key) return;   // nothing moved since the last measure
    const centreOf = region => clamp(size.w / 2, region.x0 + 1, region.x1 - 1), scaleIn = region => subjectScale(size, region, film, subject, centreOf(region));
    const region = clearRegion(size, rects, MARGIN, scaleIn), s = scaleIn(region);
    fit = {key, film, centerX: centreOf(region), s, centerY: subjectCenterY(region, film, s, subject)};
  };
  let frameTime = 0;
  const followSubject = time => {
    frameTime = time;
    if (fitDirty || time < QUIET_END) measureFit();
    const at = subjectAt(subject, focus.shock, T, video.duration, time, (video.videoHeight || 9) / (video.videoWidth || 16));
    if (!fit) {
      if (painted !== 'cover') bareFrame();
      const next = coverFocusPosition(at.point, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight});
      video.style.objectPosition = next[0].toFixed(2) + '% ' + next[1].toFixed(2) + '%';
      return;
    }
    const [left, top] = subjectPlacement(at, fit.film, fit.s, fit.centerX, fit.centerY), size = [fit.film.w * fit.s, fit.film.h * fit.s];
    if (painted === '' || painted === 'cover') {
      Object.assign(video.style, {position: 'absolute', right: 'auto', bottom: 'auto', left: '0', top: '0', objectFit: 'fill', maskImage: FEATHER, webkitMaskImage: FEATHER, maskComposite: 'intersect', webkitMaskComposite: 'source-in'});
      backdrop.style.display = 'block'; painted = 'fit';
    }
    Object.assign(video.style, {width: size[0].toFixed(2) + 'px', height: size[1].toFixed(2) + 'px', transform: 'translate(' + left.toFixed(2) + 'px, ' + top.toFixed(2) + 'px)'});
  };
  // fromFrame: the time is the presented frame's own (requestVideoFrameCallback). A seeked or timeupdate read only carries currentTime, which
  // can be a frame off the picture shown, so with frame callbacks it paints the subject only once, before the first frame is there.
  const followFocus = (time, fromFrame = true) => {
    const inShock = time >= T.shockAt && time < T.shockEnd;
    if (subjectOn) { if (fromFrame || !video.requestVideoFrameCallback || painted === '') followSubject(time); }
    else if (focus) {
      const next = inShock ? focus.shock : focus.idle;
      if (next !== focusPoint) { focusPoint = next; placeFocus(); }
    }
    if (inShock !== shockWindow) { shockWindow = inShock; onShockWindow?.(inShock); }
  };
  if (focus || onShockWindow) {
    const read = () => followFocus(video.currentTime, false);
    if (video.requestVideoFrameCallback) {
      const onFrame = (_now, meta) => { followFocus(meta.mediaTime); vfcId = video.requestVideoFrameCallback(onFrame); };
      vfcId = video.requestVideoFrameCallback(onFrame);
    } else video.addEventListener('timeupdate', read);
    video.addEventListener('seeked', read);
    video.addEventListener('loadedmetadata', () => { read(); placeFocus(); });
    if (typeof ResizeObserver === 'function') { resizeWatch = new ResizeObserver(placeFocus); resizeWatch.observe(video); }
    if (subjectOn) resizeWatch?.observe(scene);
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
