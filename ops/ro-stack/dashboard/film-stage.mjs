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
//     - Without a cutout everything film_lobby.py burns into a landscape film is drawn here: portraitCamera on the video element (the idle breathing, a push-in from shockAt, the punch,
//       shake and drift from the hit), <className>-film-flash (the flash), one <className>-film-fx canvas (drawFilmFx: floating motes; rays and a burst from the hit, in fxTheme's colours)
//       and onShockWindow(active, true) from the hit to the return, which hides the UI. Reduced motion keeps the UI signal only. All of it reads the film's clock, so while shockPolicy
//       refuses (a window over the lobby: syncPlayback turns the film back before shockAt) the motes go on and no part of the shock happens. A film that cannot go on (waiting, stalled, error) gives the
//       UI back at once and takes the timeline up again when it moves. Per frame only a moved clock is painted (a paused film draws nothing new) and the canvas resources are made once (Legacy EffectManager: built at spawn, the render looks them up). idlePan (0 to 1, optional): on a covering frame the idle part is framed there (0 the film's left edge on the screen's, 1 its right
//       edge; without it the idle face is centred; a film the layout does not list is framed from its focus points the same way); the framing moves to the centred shock face over PAN_BLEND s after the hit and back over the end of the file.
//   timing.idleEnd (optional): the end of the idle part; react() takes clicks only before it (the greeting between idleEnd and shockAt goes to the shock).
//   idleCamera {sourceWidth, from, span, until} (optional; the film and its clips are cut from one wider picture, the idle part of the film pans across it): regions are fractions of the wide picture and the clips are that wide. A click is
//     converted with the pan at its own moment (idlePanAt), the clip's left edge stands that pan left of the film's, and the film goes on from the click when the clip is over. Without it nothing here changes: film fractions, the film's position, back to 0.
//   shockSound (optional; a file whose shock segment has a sound of its own): shock({audible: true}) from a click speaks in that same call (iOS lets sound start only inside the gesture), at the shared sound preferences (applySoundVolume, the path of the card
//     effects). The film is muted again SHOCK_SOUND_TAIL s after the return, back in its idle part, under a clip, on a turn back, on a hidden page, or when the game is muted meanwhile. A shock the film runs into by itself, or any plain shock(), stays muted.
// className is the CSS prefix: <className>-film / -banner / -scene / -quake / -bgm / -cutout and the
// --<className>-poster / --<className>-accent variables.
import {create, nearShock} from './krm-frozen-shared.mjs';
import {serviceMusic} from './service-audio.mjs';
import {applySoundVolume} from './audio-prefs.mjs';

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
// The left edge of the film's window in the wide picture at media time t, as a fraction of its width (the camera holds after `until`).
const idlePanAt = (camera, t) => camera.from + camera.span * ease(t / camera.until);
// SEEK_SLACK: a seek to shockAt may land a frame before it, which is not the film going back.
const SHOCK_SOUND_BASE = 0.25, SHOCK_SOUND_TAIL = 0.7, SEEK_SLACK = 0.5;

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
const RECEDE_IN = 0.12, RECEDE_OUT = 0.2, PUSH_IN = 0.06, BREATH = 0.012, PAN_BLEND = 0.35, SETTLE = 0.6, BURST_SECONDS = 1.8;
// The scale a film rests at: film_lobby.py's idle camera 1.02 on a covering frame; on a whole frame the breathing stays at or under 1, so the frame is never cropped.
export const COVER_REST = 1.02, WHOLE_REST = 1 - BREATH;
// The camera a film without a burnt-in one gets on its element at media time t. Idle: film_lobby.py idle_cam (x 4, y 3 of 1280, one period per idle part). From shockAt: the push-in, at
// most PUSH_IN over rest (under 8%). From the hit: shockCamera times a slow drift in (1.07 to 1.10), with one small second beat; the shake settles over the RECEDE_OUT s before the return
// and the drift eases back to rest by SETTLE s after it, where the idle part starts again. dx and dy are fractions of the frame width, flash the white layer's opacity.
export function portraitCamera(t, T, rest = COVER_REST) {
  if (t < T.shockAt) { const p = 2 * Math.PI * t / T.shockAt; return {scale: rest + BREATH * Math.sin(p), dx: 4 / FILM_W * Math.sin(p), dy: -3 / FILM_W * Math.sin(2 * p), flash: 0}; }
  if (t < T.hitAt) return {scale: rest + PUSH_IN * ease((t - T.shockAt) / (T.hitAt - T.shockAt)), dx: 0, dy: 0, flash: 0};
  if (t >= T.shockEnd + SETTLE) return {scale: rest, dx: 0, dy: 0, flash: 0};
  const u = t - T.hitAt, cam = shockCamera(u, 1), settle = clamp((T.shockEnd - t) / RECEDE_OUT, 0, 1);
  const drift = 1.07 + 0.03 * Math.min(1, u / (T.shockEnd - T.hitAt)), back = 1 - ease((t - (T.shockEnd - 0.8)) / 1.4);
  const punch = 1 + (cam.scale - 1) * settle + 0.012 * Math.exp(-7 * (u - 2.4) ** 2) * settle;
  return {scale: (rest + (drift - rest) * back) * punch, dx: cam.dx * settle, dy: cam.dy * settle, flash: 1 - cam.opacity};
}
// How far the framing is from idle (0) to shock (1) at media time t.
export function shockWeight(t, T, duration) {
  if (t < T.hitAt) return 0;
  if (t < T.shockEnd) return ease((t - T.hitAt) / PAN_BLEND);
  return duration > T.shockEnd ? 1 - ease((t - T.shockEnd) / (duration - T.shockEnd)) : 0;
}
// object-position of a portrait film without a burnt-in camera: idle (idlePan, or the idle face centred), the centred shock face, shockWeight between them. No overflow on an axis: 50.
export function portraitPosition(subject, T, duration, t, box, size, idlePan) {
  const idle = coverFocusPosition(subject.idle.point, box, size), shock = coverFocusPosition(subject.shock.point, box, size);
  if (idlePan !== undefined && coverSize(box, size).w - box.w > 0.5) idle[0] = idlePan * 100;
  return lerp(idle, shock, shockWeight(t, T, duration));
}
// Each character's two colours (film_lobby.py cfg.theme); without any, a white close to what most of the old ones use.
export const FX_THEME = Object.freeze({main: Object.freeze([235, 240, 255]), accent: Object.freeze([255, 245, 230])});
const TAU = 2 * Math.PI;
let seed = 11;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
// Counts are film_lobby.py's, and the ceiling of one frame's work: 80 motes, or 16 rays and 180 + 40 burst pieces (the motes are off by the hit).
export const MOTES = Array.from({length: 80}, () => [rnd(), rnd(), 1.2 + rnd() * 2, 0.25 + rnd() * 0.55, rnd()]);
export const BURST = Array.from({length: 180}, () => [rnd() * TAU, 0.2 + rnd() * 0.55, 1.2 + rnd() * 2.4, rnd()]);
export const PETALS = Array.from({length: 40}, () => [rnd() * TAU, 0.25 + rnd() * 0.5, (rnd() - 0.5) * 6, 0.6 + rnd() * 0.7]);
const mixed = (a, b, k) => a.map((v, i) => Math.round(v * (1 - k) + b[i] * k));
const glow = rgb => {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 32;
  const ctx = sprite.getContext('2d'), fill = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  fill.addColorStop(0, 'rgba(' + rgb + ',0.75)'); fill.addColorStop(1, 'rgba(' + rgb + ',0)');
  ctx.fillStyle = fill; ctx.fillRect(0, 0, 32, 32);
  return sprite;
};
// The rays' two gradients, kept with the sprites and made again only for a new size or theme. They are centred on 0,0 (the draw moves the origin to the pivot) and the strength is globalAlpha.
const rayFills = (ctx, sprites, theme, W, H, S, R) => {
  if (sprites.rayW !== W || sprites.rayH !== H || sprites.rayTheme !== theme) {
    sprites.rayFills = [String(mixed(theme.main, theme.accent, 0.55)), String(theme.main)].map(colour => {
      const fill = ctx.createRadialGradient(0, 0, 20 * S, 0, 0, R * 0.75);
      fill.addColorStop(0, 'rgba(' + colour + ',0.55)'); fill.addColorStop(1, 'rgba(' + colour + ',0)');
      return fill;
    });
    sprites.rayW = W; sprites.rayH = H; sprites.rayTheme = theme;
  }
  return sprites.rayFills;
};
// One canvas frame of film_lobby.py's effects: motes (70% the main colour, the rest white) in the idle part, fading out in the 0.4 s before the shock and back after the return; from the hit
// the 16 rays (main and main-accent, turning slowly) and for BURST_SECONDS the burst (main and accent) and petals (main, lightened). [cx, cy] is the pivot on the stage. clock: the seconds the
// motes have drifted, which does not jump with the film's own t when it loops or turns back.
export function drawFilmFx(ctx, {W, H, t, T, cx, cy, theme, sprites, clock = t}) {
  ctx.clearRect(0, 0, W, H);
  const S = Math.min(W, H) / 390, lap = T.shockAt;
  const motes = t < lap ? 1 - ease((t - (lap - 0.4)) / 0.4) : t > T.shockEnd ? ease((t - T.shockEnd) / SETTLE) : 0;
  ctx.globalCompositeOperation = 'lighter';
  if (motes > 0) {
    ctx.globalAlpha = motes;
    for (const [x0, y0, size, speed, phase] of MOTES) {
      const k = clock / lap + phase, r = size * S * 2.2;
      const x = ((x0 * W + 30 * S * Math.sin(TAU * (k * 2 + phase))) % W + W) % W, y = ((y0 * H - k * H * speed * 0.6) % H + H) % H;
      ctx.drawImage(phase < 0.7 ? sprites.main : sprites.white, x - r, y - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
  }
  if (t >= T.hitAt && t <= T.shockEnd + SETTLE) {
    const u = t - T.hitAt, strength = (0.6 * Math.exp(-u * 1.6) + 0.12) * (t > T.shockEnd ? 1 - ease((t - T.shockEnd) / SETTLE) : 1), R = Math.hypot(W, H);
    const fills = rayFills(ctx, sprites, theme, W, H, S, R);
    ctx.globalAlpha = strength; ctx.translate(cx, cy);
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * TAU + t * 0.11;
      ctx.fillStyle = fills[i % 2]; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, a - 0.07, a + 0.07); ctx.closePath(); ctx.fill();
    }
    ctx.translate(-cx, -cy); ctx.globalAlpha = 1;
    if (u < BURST_SECONDS) {
      const fade = 1 - u / BURST_SECONDS, D = Math.max(W, H), far = 1 - Math.exp(-u * 2.6), farPetal = 1 - Math.exp(-u * 2);
      const burstAlpha = Math.min(1, 1.2 * fade), burstMain = 'rgba(' + theme.main + ',' + burstAlpha + ')', burstAccent = 'rgba(' + theme.accent + ',' + burstAlpha + ')';
      for (const [a, speed, size, phase] of BURST) {
        ctx.fillStyle = phase < 0.65 ? burstMain : burstAccent;
        ctx.beginPath(); ctx.arc(cx + Math.cos(a) * speed * D * far, cy + Math.sin(a) * speed * D * far + 60 * S * u * u, Math.max(0.8, size * S * (1.2 - u * 0.5)), 0, TAU); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(' + mixed(theme.main, [255, 255, 255], 0.4) + ',' + 0.85 * fade + ')';
      for (const [a, speed, spin, size] of PETALS) {
        ctx.beginPath(); ctx.ellipse(cx + Math.cos(a) * speed * D * farPetal, cy + Math.sin(a) * speed * D * farPetal + 70 * S * u * u, 9 * size * S, 3 * size * S, spin * u + a, 0, TAU); ctx.fill();
      }
    }
  }
  ctx.globalCompositeOperation = 'source-over';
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

export function filmStage(scene, {film, timing: T, ambient = 'pre-shock', music = true, banner, bgm, className = 'film', preload = 'auto', focus, onShockWindow, focusMode = 'cover', subject, cutout, reactions = [], shockPolicy, idlePan, fxTheme = FX_THEME, idleCamera, shockSound}) {
  const fullLoop = ambient === 'full-loop';
  // One MediaQueryList for the stage's life, read once and then kept by its change event: this answers once per animation frame.
  let motionQuery = null, motionReduced = false;
  const onMotion = event => { motionReduced = event.matches; };
  const reducedMotion = () => {
    if (!motionQuery) { motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)'); motionReduced = motionQuery.matches; motionQuery.addEventListener?.('change', onMotion); }
    return motionReduced;
  };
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
  let mode = fullLoop ? 'ambient' : 'shock', hitDone = false, frameId = 0, disposed = false, shockStarted = performance.now(), lastTime = 0, reacting = false, reactionRun = 0, playing = null, reactionTime = 0, soundOn = false;
  const audio = music && bgm ? serviceMusic(scene, {src: bgm.src, fadeMs: bgm.fadeMs, className: className + '-bgm'}) : null;
  const quakeClass = className + '-quake';
  const quake = () => {
    if (reducedMotion()) return;
    scene.classList.remove(quakeClass); void scene.offsetWidth; scene.classList.add(quakeClass);
  };
  scene.addEventListener('animationend', e => { if (e.target === scene) scene.classList.remove(quakeClass); });
  const speak = () => { if (!shockSound) return; applySoundVolume(video, SHOCK_SOUND_BASE); soundOn = !video.muted; };
  const silence = () => { if (!soundOn) return; soundOn = false; video.muted = true; };
  const settleSound = now => {
    if (!soundOn) return;
    if (now < T.shockAt - SEEK_SLACK || now >= T.shockEnd + SHOCK_SOUND_TAIL) { silence(); return; }
    applySoundVolume(video, SHOCK_SOUND_BASE); soundOn = !video.muted;
  };
  // The film stays paused under a playing reaction. A browser that refuses the sound must not stop the film.
  const play = () => { syncPlayback(); if (!reacting) void video.play().catch(() => { if (!soundOn) return; silence(); void video.play().catch(() => {}); }); };
  const shock = ({audible = false} = {}) => {
    if (disposed || reacting || !syncPlayback()) return;
    mode = 'shock'; hitDone = false; shockStarted = performance.now();
    if (video.readyState >= 1) video.currentTime = T.shockAt;
    if (audible && video.readyState >= 1) speak(); else silence();
    play();
  };
  if (!fullLoop) {
    video.addEventListener('loadedmetadata', () => { if (syncPlayback() && mode === 'shock') video.currentTime = T.shockAt; }, {once: true});
    video.addEventListener('ended', () => { mode = 'ambient'; video.currentTime = 0; play(); });
  }
  const onVisibility = () => {
    syncPlayback();
    if (document.hidden) { video.pause(); playing?.pause(); silence(); } else if (reacting) void playing?.play().catch(() => {}); else play();
  };
  document.addEventListener('visibilitychange', onVisibility);
  const tick = () => {
    if (disposed) return;
    syncPlayback();
    const now = video.currentTime;
    settleSound(now);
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
  // A portrait film the layout does not list is framed from its focus points, so idlePan and the centred shock face need no layout entry.
  const framing = subject ?? (focus ? {idle: {point: focus.idle}, shock: {point: focus.shock}} : null);
  const followsSubject = () => subjectOn || (!!focus && impactOn());
  let contained = false, backdrop = null, flash = null, fx = null, fxContext = null, fxSprites = null, fxDrawn = false, backdropTime = -1, cameraOn = false, stageW = 0, stageH = 0, paintedTime = -1, paintedPosition = '', moteClock = 0;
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
    backdropTime = -1; paintedTime = -1; stageW = W; stageH = H;
    if (impactOn() && !flash) {
      fx = create('canvas', className + '-film-fx'); flash = create('div', className + '-film-flash');
      fx.setAttribute('aria-hidden', 'true'); flash.setAttribute('aria-hidden', 'true');
      fxContext = fx.getContext('2d'); fxSprites = {main: glow(fxTheme.main), white: glow([255, 250, 245])};
      scene.append(fx, flash);
    }
    if (fx) {
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      fx.width = W * dpr; fx.height = H * dpr; fxContext?.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    scene.classList.toggle(className + '-film-impact', impactOn());
  };
  // Once per animation frame: the backdrop when the film's clock has moved, the camera, flash and effects of a film that has none of its own. A clock standing still (a paused film, one under a
  // reaction or out of data) with the same framing paints nothing: every value below comes from those two, and a new fit or a motion change asks again (paintedTime = -1). The stage size is fitFrame's.
  const paintPortrait = now => {
    if (!portrait()) return;
    if (contained && backdrop && now !== backdropTime && video.readyState >= 2 && !video.seeking) { backdropTime = now; backdrop.getContext('2d')?.drawImage(video, 0, 0, backdrop.width, backdrop.height); }
    if (!impactOn() || !flash) return;
    if (reducedMotion()) {
      if (cameraOn) { cameraOn = false; video.style.transform = ''; video.style.transformOrigin = ''; flash.style.opacity = '0'; }
      if (fxDrawn) { fxDrawn = false; fxContext?.clearRect(0, 0, stageW, stageH); }
      paintedTime = -1;
      return;
    }
    const framed = video.style.objectPosition;
    if (now === paintedTime && framed === paintedPosition) return;
    const step = now - paintedTime;
    if (step > 0 && step < 1) moteClock += step;   // a loop, a turn back or a seek is not drift
    paintedTime = now; paintedPosition = framed;
    const t = now, box = {w: video.clientWidth, h: video.clientHeight}, {w, h} = coverSize(box, {w: video.videoWidth, h: video.videoHeight}), [px, py] = positionOf(video);
    const left = (box.w - w) * px / 100, top = (box.h - h) * py / 100, k = shockWeight(t, T, video.duration), [ix, iy] = focus?.idle ?? [0.5, 0.5], [sx, sy] = focus?.shock ?? [0.5, 0.5];
    if (!reacting) {   // under a reaction the film and the clip stand where the tap found them
      const cam = portraitCamera(t, T, contained ? WHOLE_REST : COVER_REST);
      cameraOn = true;
      video.style.transformOrigin = left + (ix + (sx - ix) * k) * w + 'px ' + (top + (iy + (sy - iy) * k) * h) + 'px';
      video.style.transform = 'translate(' + cam.dx * w + 'px, ' + cam.dy * w + 'px) scale(' + cam.scale + ')';
      flash.style.opacity = cam.flash.toFixed(3);
    }
    if (fxContext) {
      fxDrawn = true;
      drawFilmFx(fxContext, {W: stageW, H: stageH, t, T, cx: (parseFloat(video.style.left) || 0) + left + sx * w, cy: top + sy * h, theme: fxTheme, sprites: fxSprites, clock: moteClock});
    }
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
  // A clip is framed as the film is. A wide clip (same height, so the same cover scale) has its own position: its left edge is the pan of the tap left of the film's.
  const placeClip = node => {
    if (!idleCamera) { node.style.objectPosition = video.style.objectPosition; return; }
    const box = {w: video.clientWidth, h: video.clientHeight}, [px, py] = positionOf(video);
    const filmLeft = (box.w - coverSize(box, {w: video.videoWidth, h: video.videoHeight}).w) * px / 100, clipW = coverSize(box, {w: node.videoWidth, h: node.videoHeight}).w;
    node.style.objectPosition = (filmLeft - idlePanAt(idleCamera, reactionTime) * clipW) / (box.w - clipW) * 100 + '% ' + py + '%';
  };
  // The one place the video's object-position is written: the cutout takes the very same (rounded) position.
  const setPosition = at => {
    const [x, y] = at.map(v => v.toFixed(2));
    video.style.objectPosition = x + '% ' + y + '%';
    if (playing) placeClip(playing);   // a turn or resize under a playing reaction
    if (front && video.videoWidth > 0) placeFront([+x, +y], video.getBoundingClientRect());
    if (front) showFront(frontTime);   // the camera shift is in the cutout's own pixels, so a new size needs it again
  };
  const placeFocus = () => {
    fitFrame();
    if (followsSubject()) { followSubject(frameTime); return; }   // a resize: paint the last frame's subject again
    if (!focusPoint) return;
    setPosition(coverFocusPosition(focusPoint, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight}));
  };
  // Subject mode: the cover fit centred on the subject point where the film has it at this media time.
  let frameTime = 0;
  const followSubject = time => {
    frameTime = time;
    if (impactOn()) { setPosition(portraitPosition(framing, T, video.duration, time, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight}, idlePan)); return; }
    const at = subjectAt(subject, focus.shock, T, video.duration, time, (video.videoHeight || 9) / (video.videoWidth || 16));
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
      silence();
      if (shockWindow) { shockWindow = false; onShockWindow?.(false); }
    }
    return allowed;
  };
  if (shockPolicy) video.addEventListener('timeupdate', syncPlayback);
  // A film without its own camera that cannot go on (no data, a decode error) does not hold the UI back: it returns at once with its taps. The timeline decides again when the film can play or its clock moves.
  let filmStuck = false, stuckAt = 0;
  const followFocus = (time, fromFrame = true) => {
    if (!syncPlayback()) time = 0;
    const inShock = time >= T.shockAt && time < T.shockEnd;
    if (followsSubject()) { if (fromFrame || !video.requestVideoFrameCallback || !video.style.objectPosition) followSubject(time); }
    else if (focus) {
      const next = inShock ? focus.shock : focus.idle;
      if (next !== focusPoint) { focusPoint = next; placeFocus(); }
    }
    if (filmStuck && video.currentTime !== stuckAt) filmStuck = false;
    if (filmStuck) { if (shockWindow) { shockWindow = false; onShockWindow?.(false); } }
    else if (inShock !== shockWindow) { shockWindow = inShock; onShockWindow?.(inShock); }
    const hide = impactOn() && !filmStuck && time >= T.hitAt && time < T.shockEnd;
    if (hide !== uiHidden) { uiHidden = hide; onShockWindow?.(shockWindow, hide); }
  };
  if (focus || onShockWindow) {
    const read = () => followFocus(video.currentTime, false);
    if (video.requestVideoFrameCallback) {
      const onFrame = (_now, meta) => { const time = syncPlayback() ? meta.mediaTime : 0; frontTime = time; followFocus(time); if (front) showFront(time); vfcId = video.requestVideoFrameCallback(onFrame); };
      vfcId = video.requestVideoFrameCallback(onFrame);
    } else video.addEventListener('timeupdate', read);
    const setStuck = on => { if (!impactOn()) return; filmStuck = on; stuckAt = video.currentTime; read(); };
    for (const type of ['waiting', 'stalled', 'error']) video.addEventListener(type, () => setStuck(true));
    for (const type of ['playing', 'canplay']) video.addEventListener(type, () => setStuck(false));
    video.addEventListener('seeked', () => { filmStuck = false; read(); });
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
    if (idleCamera) video.currentTime = reactionTime; else video.currentTime = 0; play();   // the clip ends on the idle image, which is also where the film's loop starts (a panning film: on its picture at the tap)
    node.style.transitionDuration = fade(RECEDE_OUT); node.classList.remove('is-on');
    delete scene.dataset[className + 'Reaction'];
  };
  const beginReaction = (hit, node, time) => {
    const run = ++reactionRun;
    reactionTime = time;
    reacting = true; playing = node; silence(); scene.dataset[className + 'Reaction'] = 'playing';
    if (cameraOn) { node.style.transform = video.style.transform; node.style.transformOrigin = video.style.transformOrigin; }
    placeClip(node);   // framed exactly as the film is right now (idle: the subject held in the middle)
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
    const time = video.currentTime, onFilm = frameFractionAt([x, y], video.getBoundingClientRect(), {w: video.videoWidth, h: video.videoHeight}, positionOf(video));
    const at = onFilm && idleCamera ? [onFilm[0] * video.videoWidth / idleCamera.sourceWidth + idlePanAt(idleCamera, time), onFilm[1]] : onFilm;
    const hit = at && reactions.find(item => at[0] >= item.region[0] && at[0] < item.region[2] && at[1] >= item.region[1] && at[1] < item.region[3]);
    const node = hit && clips.get(hit.clip.src);
    if (!node || node.readyState < 1 || !(hit.startAt < node.duration)) return false;
    beginReaction(hit, node, time);
    return true;
  };
  play();
  return {video, pick: film, shock, react, syncPlayback, dispose: () => {
    disposed = true; reactionRun++; cancelAnimationFrame(frameId); document.removeEventListener('visibilitychange', onVisibility); motionQuery?.removeEventListener?.('change', onMotion);
    for (const node of clips.values()) { node.pause(); node.removeAttribute('src'); node.load(); node.remove(); }
    if (vfcId) video.cancelVideoFrameCallback?.(vfcId);
    resizeWatch?.disconnect(); front?.remove(); if (front) recede(0); backdrop?.remove(); flash?.remove(); fx?.remove();
    video.pause(); video.removeAttribute('src'); video.load();
    audio?.dispose();
  }};
}
