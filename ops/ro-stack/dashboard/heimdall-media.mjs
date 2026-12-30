// 海姆.馬斯克.達爾 V1. Binaries live in the private asset package (heim-musk-dall/v1);
// binary ownership and immutable HTTP caching belong to F's deployment layer.
import { LIFT, liftVoice } from './voice-loudness.mjs';
const THEME = '/assets/ui-themes/rainbow-bridge/';
const asset = (id, file, sha256) => Object.freeze({ id, url: THEME + file, sha256 });
export const HEIMDALL_ENDINGS = Object.freeze(['stern', 'wave', 'salute']);
// Desktop layout (landscape, wider than 700 px) plays the 16:9 film; phones keep the portrait film.
export const HEIMDALL_WIDE_QUERY = '(min-aspect-ratio: 1/1) and (min-width: 701px)';
export const heimdallWideLayout = () => typeof matchMedia === 'function' && matchMedia(HEIMDALL_WIDE_QUERY).matches;
export const HEIMDALL_ASSETS = Object.freeze({
  art: asset('heim-musk-dall.primary_illustration.v1', 'heim-musk-dall-idle.49fd488c8954.webp',
    '49fd488c8954c8c0594939ac292ec33a0dfa16e2ffeadbbb919e847beaa4e0a3'),
  // One film per ending; each teleport plays one at random. Soundtracks are identical.
  videos: Object.freeze({
    stern: asset('heim-musk-dall.transfer_video.stern.v1', 'heim-musk-dall-transfer-stern.e2f42f3550f3.mp4',
      'e2f42f3550f3267674b0f3bcc4acf3be9cd8485e87c439f7c3965a6c56c8c075'),
    wave: asset('heim-musk-dall.transfer_video.wave.v1', 'heim-musk-dall-transfer-wave.473e2633c63f.mp4',
      '473e2633c63f64a9e8c81a0c1261a1ff843c33264896dbec43e9748a16ed683e'),
    salute: asset('heim-musk-dall.transfer_video.salute.v1', 'heim-musk-dall-transfer-salute.8dff351081ee.mp4',
      '8dff351081ee692de22e85ad102186a41c1d176b8a99b303fd6fe1ea8f8ba81f'),
  }),
  // Desktop 16:9 films: same ending, camera and soundtrack, rendered on a wide canvas.
  wideVideos: Object.freeze({
    stern: asset('heim-musk-dall.transfer_video_wide.stern.v1', 'heim-musk-dall-transfer-stern-wide.309755332b13.mp4',
      '309755332b13ba0bb6614ae4027cef590e4835db620a4a1c5887055d5a162d5e'),
    wave: asset('heim-musk-dall.transfer_video_wide.wave.v1', 'heim-musk-dall-transfer-wave-wide.675af16d11b8.mp4',
      '675af16d11b84e017eb60bd73e06f4c23aa8f422ed257e7544a262fefc550ed5'),
    salute: asset('heim-musk-dall.transfer_video_wide.salute.v1', 'heim-musk-dall-transfer-salute-wide.1a4daa4c0cd0.mp4',
      '1a4daa4c0cd0c60ba80e61777744fabf99c8fcc721a946c3879196f5e00b52f6'),
  }),
  // Still continuations: fill the side bars on screens wider than 16:9 only.
  backdrop: asset('heim-musk-dall.transfer_backdrop.full.v1', 'heim-musk-dall-transfer-backdrop.08417e985387.webp',
    '08417e985387c2d7762bd18c2280f492ad9da8d8efcd27741ddb9037438aa1da'),
  closeupBackdrop: asset('heim-musk-dall.transfer_backdrop.closeup.v1', 'heim-musk-dall-transfer-backdrop-closeup.6eca6b994400.webp',
    '6eca6b994400b960b5ca7e87add8bccee7d7e4b067e62a1e551a273f591eb6df'),
});
// The film's camera push runs 4.12 s to 4.95 s, then holds the face close-up to the end.
// The backdrop cross-fades over the last part of the push, when the framing is nearly final.
export const HEIMDALL_CLOSEUP = Object.freeze({ start: 4.72, full: 4.95 });
export const HEIMDALL_TIMING = Object.freeze({ login: 2500, readiness: 800, load: 8000, playback: 12000, hold: 20000 });
// G8L-211 bridge-hold (R4, the user's pick): the frame the film may wait on (the sword in, just lit, the pose set; before the push at 4.12 s; the same in all three endings).
export const HEIMDALL_HOLD_AT = 3.5;
// Mean edge luminance of the wide film at the full-body (1 s) and close-up (5.3 s) framing.
export const HEIMDALL_BACKDROP_REFERENCE_LUMA = Object.freeze({ full: 91, closeup: 117 });
// Random ending; avoids repeating the previous one so consecutive teleports differ.
export function pickHeimdallEnding(random = Math.random, previous = null) {
  const pool = HEIMDALL_ENDINGS.filter(e => e !== previous);
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}
export function closeupMix(time, closeup = HEIMDALL_CLOSEUP) {
  const u = Math.max(0, Math.min(1, (time - closeup.start) / (closeup.full - closeup.start)));
  return u * u * (3 - 2 * u);
}
export function deferHeimdallPreload(connection) {
  return Boolean(connection?.saveData || ['slow-2g', '2g', '3g'].includes(connection?.effectiveType));
}
// 12/06 asset-speed: on a phone (portrait films) the endings the element is not loading go into the HTTP cache too, at an idle moment and at
// low priority, so whichever ending a teleport draws is already here (the films are immutable, so the element's range requests reuse them).
// oxlint-disable-next-line typescript/no-implied-eval -- fn is a callback function, not a string
const whenIdle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 10000 }) : setTimeout(fn, 0));
export function prefetchHeimdallFilms(except, { fetchImpl = globalThis.fetch?.bind(globalThis), idle = whenIdle } = {}) {
  if (!fetchImpl) return;
  idle(() => {
    for (const [ending, asset] of Object.entries(HEIMDALL_ASSETS.videos)) {
      if (ending !== except) fetchImpl(asset.url, { priority: 'low' }).then(response => response.arrayBuffer()).catch(() => {});
    }
  });
}

// 使用者 12/29：這支片每次都要完整播完。The whole film is read into this page's memory first and the element plays it from there (blob:, as odin-finger-film.mjs does):
// a <video> given the address asks for the rest of the file whenever it likes, and what it had left to ask was lost when the film waited 40 s before the press (R150, R151).
// Bounded by silence, not by size: stall ms without a byte is a failure, a slow line is not. onShare: the real share read so far (0-99).
export async function wholeFilm(url, { priority = 'low', stall = HEIMDALL_TIMING.load, onShare = () => {},
  fetchImpl = globalThis.fetch?.bind(globalThis) } = {}) {
  const quiet = new AbortController(), parts = [];
  let timer, read = 0;
  const heard = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), stall); };
  heard();
  try {
    const response = await fetchImpl(url, { priority, signal: quiet.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const size = Number(response.headers.get('content-length')), reader = response.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      heard(); parts.push(part.value); read += part.value.length;
      if (size > 0) onShare(Math.min(99, Math.floor(read / size * 100)));
    }
    return URL.createObjectURL(new Blob(parts, { type: 'video/mp4' }));
  } finally { clearTimeout(timer); }
}
// The element and the one film it holds. drop(): element emptied (its decoder goes too), memory given back.
// refused(): the element answered the copy in memory with an error (iPhones did: WebKit 232076, iOS 17.4.1): this film goes once more, from its own address, as before 12/29.
export function filmReel(video, whole = wholeFilm) {
  let held = null, direct = false;
  const empty = () => { video.removeAttribute('src'); video.load(); if (held !== null) URL.revokeObjectURL(held); held = null; };
  return {
    async put(url, options) { const src = direct ? url : await whole(url, options); if (!direct) held = src; video.src = src; video.load(); },
    refused() { if (held === null || !video.error) return false; empty(); direct = true; return true; },
    drop() { if (held !== null || direct) empty(); direct = false; },
    get way() { return direct ? 'direct' : 'blob'; },
  };
}
// How the films of this page went, counts only (使用者的 iPhone 走哪一條): the crash diary's one row 'film', sent when the page is opened next.
const filmCount = { blob: 0, direct: 0, none: 0 };
const noteFilm = way => { filmCount[way]++; void import('./odin-hunt-diary.mjs').then(diary => diary.noteDiary('film', filmCount)).catch(() => {}); };
// One film for one trip: from memory; refused by the element, from its address; then the trip goes on without it. once() → 'ended', 'cancelled' or what the entry calls a lost film.
export async function filmTrip(reel, once, note = noteFilm) {
  const lost = result => result !== 'ended' && result !== 'cancelled';
  let result = await once();
  if (lost(result) && reel.refused()) result = await once();
  if (result !== 'cancelled') note(lost(result) ? 'none' : reel.way);
  return result;
}
// The film was asked for before it was all here: its real share, in the bridge's own bar (styles.css data-hold). undefined: nothing left to count, it is being
// opened. null: here, or given up.
export function paintFilmShare(box, status, name, share) {
  if (typeof share === 'number') { box.dataset.hold = ''; box.style.setProperty('--travel-load', String(share / 100)); } else delete box.dataset.hold;
  if (share === null) { status.classList.add('hidden'); return; }
  status.textContent = `正在前往${name}${share === undefined ? '' : `　${share}%`}`; status.classList.remove('hidden');
}

// Follows the film's own light: samples the outer film columns every frame and
// drives backdrop brightness and glow, so flashes and the final blackout reach the edges.
// Also cross-fades the full-body backdrop into the close-up backdrop as the camera pushes in.
export function createBackdropSync({ video, backdrop, wide = heimdallWideLayout,
  reference = HEIMDALL_BACKDROP_REFERENCE_LUMA, closeup = HEIMDALL_CLOSEUP,
  frame = requestAnimationFrame, cancel = cancelAnimationFrame }) {
  let raf = 0, ctx, level = 0, glow = [236, 201, 124], sampling = true, mix = 0;
  const apply = (value) => {
    backdrop.style.setProperty('--heimdall-backdrop-light', value.toFixed(3));
    backdrop.style.setProperty('--heimdall-backdrop-glow', Math.max(0, value - 1).toFixed(3));
    backdrop.style.setProperty('--heimdall-backdrop-tint', `rgb(${glow.join(' ')})`);
    backdrop.style.setProperty('--heimdall-backdrop-closeup', mix.toFixed(3));
  };
  function sample() {
    mix = closeupMix(video.currentTime || 0, closeup);
    const ref = reference.full + (reference.closeup - reference.full) * mix;
    if (sampling && video.readyState >= 2) {
      try {
        ctx ||= Object.assign(document.createElement('canvas'), { width: 2, height: 8 })
          .getContext('2d', { willReadFrequently: true });
        const w = video.videoWidth || 720, h = video.videoHeight || 1280, band = Math.round(w * 0.1);
        ctx.drawImage(video, 0, 0, band, h, 0, 0, 1, 8);
        ctx.drawImage(video, w - band, 0, band, h, 1, 0, 1, 8);
        const px = ctx.getImageData(0, 0, 2, 8).data;
        let r = 0, g = 0, b = 0;
        for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; }
        const n = px.length / 4;
        const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / n;
        glow = [r, g, b].map(v => Math.round(v / n));
        return Math.min(2.2, luma / ref);
      } catch { sampling = false; }
    }
    // Time envelope when frames cannot be read: fade in, hold, fade into the closing black.
    const t = video.currentTime, end = video.duration || 7.34;
    return Math.max(0, Math.min(1, t / 0.4, (end - 1.2 - t) / 0.4 + 1));
  }
  function tick() {
    const target = sample();
    level += (target - level) * (target > level ? 0.55 : 0.35);
    apply(level);
    raf = frame(tick);
  }
  return {
    start() { cancel(raf); level = 0; mix = 0; apply(0); if (wide()) raf = frame(tick); },
    stop() { cancel(raf); raf = 0; level = 0; mix = 0; apply(0); },
  };
}

// The one skip button of every Heimdall film (service entry: service-entry-heimdall.mjs; World Map travel: createHeimdallMedia below).
// 使用者 12/15: the film plays out unless the player chooses to skip, and the button only exists once there is nothing left to wait for:
// the server confirmed arrival (arrived) AND nothing this trip still has to load (pending() === 0). Before that there is no button at all.
export const filmSkipReady = ({ arrived, pending }) => arrived === true && pending === 0;
export const FILM_SKIP_LABEL = '跳過';
// button: the element (hidden until ready). check() is called from the film's own timeupdate/frame ticks: no timer of its own.
export function createFilmSkip({ button, pending = () => 0, onSkip }) {
  let arrived = false;
  button.hidden = true;
  const check = () => { button.hidden = !filmSkipReady({ arrived, pending: pending() }); };
  button.addEventListener('click', () => { if (!button.hidden) onSkip(); });
  return { button, check, arrive() { arrived = true; check(); }, reset() { arrived = false; button.hidden = true; } };
}
export function filmSkipButton(parent) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'heimdall-skip'; button.textContent = FILM_SKIP_LABEL; button.hidden = true;
  parent.append(button); return button;
}

// One retained video element and one retained preload promise per page.
// No gameplay requests, map changes, arrival assumptions or legacy sound cues.
export function createHeimdallMedia({ video, overlay, status, body = document.body,
  getAudio = () => ({ muted: false, volume: 1 }), createImage = () => new Image(),
  timing = HEIMDALL_TIMING, backdrop = null, backdropSync = null, random = Math.random,
  wide = heimdallWideLayout, prefetch = prefetchHeimdallFilms, skipButton = null, covered = () => false, whole = wholeFilm,
  frame = fn => requestAnimationFrame(fn), cancelFrame = id => cancelAnimationFrame(id), clock = () => performance.now() }) {
  let state = 'NOT_REQUESTED', promise, image, backdropImages = [], loadTimer, loginTimer;
  let generation = 0, accepted = false, stopPlayback, unlockPending = false;
  let ending = null, drawn = false, gone = false, played = false, arrivedAsked = false, playing = false, endFilm = null, heldBy = null, share = 0, shareSeen = null;
  const reel = filmReel(video, whole);
  const sync = backdropSync || (backdrop ? createBackdropSync({ video, backdrop }) : null);
  const emit = () => { overlay.dataset.mediaState = state; };
  emit();
  const skip = skipButton ? createFilmSkip({ button: skipButton, pending: () => (heldBy && !heldBy.ready() ? 1 : 0), onSkip: () => endFilm?.() }) : null;
  video.addEventListener('timeupdate', () => skip?.check());
  function preload(priority = 'low') {
    if (state === 'FAILED' && priority === 'high') { reel.refused(); promise = undefined; } // the player asks for a film that failed: one more try
    if (promise) return promise;
    state = 'LOADING'; gone = false; share = 0; emit();
    if (!drawn) { ending = pickHeimdallEnding(random, ending); drawn = true; } // a film let go unplayed is the one loaded again
    overlay.dataset.mediaEnding = ending;
    const layout = wide() ? 'wide' : 'portrait';
    overlay.dataset.mediaLayout = layout;
    image = createImage(); image.src = HEIMDALL_ASSETS.art.url;
    if (backdrop) {
      backdropImages = [HEIMDALL_ASSETS.backdrop, HEIMDALL_ASSETS.closeupBackdrop].map(a => {
        const img = createImage(); img.src = a.url; return img;
      });
      backdrop.style.backgroundImage = `url("${HEIMDALL_ASSETS.backdrop.url}")`;
      backdrop.style.setProperty('--heimdall-closeup-art', `url("${HEIMDALL_ASSETS.closeupBackdrop.url}")`);
    }
    promise = new Promise((resolve) => {
      const settle = (next) => {
        if (state !== 'LOADING') return;
        clearTimeout(loadTimer);
        video.removeEventListener('canplay', ready);
        video.removeEventListener('error', failed);
        state = next; emit(); resolve(next);
      };
      const ready = () => settle('READY');
      const failed = () => settle('FAILED');
      video.preload = 'auto'; video.loop = false;
      reel.put((layout === 'wide' ? HEIMDALL_ASSETS.wideVideos : HEIMDALL_ASSETS.videos)[ending].url,
        { priority, stall: timing.load, onShare: n => { share = n; shareSeen?.(); } }).then(() => {
        share = undefined; shareSeen?.();
        video.addEventListener('canplay', ready);
        video.addEventListener('error', failed);
        loadTimer = setTimeout(failed, timing.load);
        if (video.readyState >= 3) ready();
      }).catch(failed);
    });
    return promise;
  }
  // phone-std 8a: a paused, hidden film still holds its decoder (about 40 MB on the graphics card, measured). While covered() (app.js: the eye's full screen lies over every button
  // that starts a trip, and the phone's memory is tightest) the element lets the film go; resume(), the way out, loads it into the same element (iOS unlocks the element, not the film).
  function release() {
    if (state === 'LOADING') { void promise.then(release); return; }
    if (accepted || unlockPending || !video.getAttribute('src') || !covered()) return;
    if (state === 'READY') { promise = undefined; state = 'NOT_REQUESTED'; emit(); }
    gone = true; reel.drop(); // its bytes are in the browser's cache: loading it again asks the network for nothing
  }
  function reveal() {
    overlay.classList.remove('hidden'); overlay.setAttribute('aria-hidden', 'false');
    body.classList.add('heimdall-transfer-active');
  }
  function showFallback(destination) {
    reveal(); video.pause(); video.classList.add('hidden'); sync?.stop();
    delete overlay.dataset.hold; overlay.dataset.presentation = 'waiting';
    status.textContent = `正在前往${destination?.name || destination?.mapId || '目的地'}`;
    status.classList.remove('hidden');
  }
  function stop() {
    accepted = false; generation++; arrivedAsked = false; shareSeen = null; skip?.reset();
    stopPlayback?.(); stopPlayback = undefined;
    video.pause(); sync?.stop(); overlay.classList.add('hidden'); overlay.setAttribute('aria-hidden', 'true');
    paintFilmShare(overlay, status, '', null); body.classList.remove('heimdall-transfer-active');
    // After a teleport, the next preload draws a fresh ending.
    if (played) { played = drawn = false; reel.drop(); promise = undefined; state = 'NOT_REQUESTED'; emit(); }
  }
  // hold: { ready(), paint(on) } - at HEIMDALL_HOLD_AT the film pauses until ready() (at most timing.hold), paint(true) each frame meanwhile;
  // ready before that frame, it plays straight through and paint is never called.
  const play = (destination, hold = null) => filmTrip(reel, () => playOnce(destination, hold));
  async function playOnce(destination, hold) {
    const ticket = ++generation; accepted = true;
    reveal(); video.classList.add('hidden'); status.classList.add('hidden');
    overlay.dataset.presentation = 'loading';
    const showShare = () => paintFilmShare(overlay, status, destination?.name || destination?.mapId || '目的地', share);
    const late = setTimeout(() => { if (ticket === generation) { shareSeen = showShare; showShare(); } }, timing.readiness);
    const loaded = await preload('high');
    clearTimeout(late);
    if (ticket !== generation) return 'cancelled';
    shareSeen = null; paintFilmShare(overlay, status, '', null);
    if (loaded !== 'READY' || state !== 'READY') { showFallback(destination); return 'fallback'; }
    const audio = getAudio(); video.muted = audio.muted;
    video.volume = Math.max(0, Math.min(1, audio.volume)); liftVoice(video, LIFT.film);
    video.currentTime = 0; video.classList.remove('hidden');
    overlay.dataset.presentation = 'playing';
    played = true; heldBy = hold; playing = true;
    sync?.start();
    return new Promise(resolve => {
      let timer, settled = false, watching = 0, heldAt = null;
      const finish = (result) => {
        if (settled) return;
        settled = true; clearTimeout(timer); if (watching) cancelFrame(watching);
        if (heldAt !== null) hold.paint(false);
        playing = false; endFilm = null; heldBy = null; skip?.reset();
        video.removeEventListener('ended', ended); video.removeEventListener('error', failed);
        stopPlayback = undefined;
        if (ticket === generation && result !== 'cancelled') showFallback(destination);
        resolve(result);
      };
      const ended = () => finish('ended');
      const failed = () => { state = 'FAILED'; emit(); finish('fallback'); };
      stopPlayback = () => finish('cancelled'); endFilm = () => finish('ended');
      video.addEventListener('ended', ended); video.addEventListener('error', failed);
      // Also bounds stalled playback and play promises that never settle; not counted while held.
      const run = () => {
        timer = setTimeout(failed, timing.playback);
        try { Promise.resolve(video.play()).catch(failed); } catch { failed(); }
      };
      const watch = () => {
        skip?.check();
        if (hold.ready() || (heldAt !== null && clock() - heldAt >= timing.hold)) {
          if (heldAt !== null) { heldAt = null; hold.paint(false); run(); }
          return;
        }
        if (heldAt === null && video.currentTime >= HEIMDALL_HOLD_AT - 0.04) { heldAt = clock(); clearTimeout(timer); video.pause(); video.currentTime = HEIMDALL_HOLD_AT; }
        if (heldAt !== null) hold.paint(true);
        watching = frame(watch);
      };
      run();
      if (hold) watching = frame(watch);
      if (arrivedAsked) skip?.arrive(); // arrival came before the film started
    });
  }
  return {
    get state() { return state; }, preload, play, stop, showFallback, release, resume: () => (gone ? preload() : Promise.resolve()),
    // Server arrival confirmed (idempotent; asked before the film starts it applies when it starts; stop() forgets it).
    arrived() { arrivedAsked = true; if (playing) skip?.arrive(); },
    scheduleLogin(connection, stillVisible = () => true) {
      if (loginTimer || promise || deferHeimdallPreload(connection)) return;
      loginTimer = setTimeout(() => {
        loginTimer = null;
        if (!stillVisible()) return;
        if (covered()) { gone = true; if (!wide()) prefetch(null); return; } // already full screen: only the bytes, the way out loads the film
        void preload();
        if (overlay.dataset.mediaLayout === 'portrait') prefetch(ending);
      }, timing.login);
    },
    unlock() {
      void preload('high');
      if (accepted || unlockPending || state === 'FAILED') return;
      unlockPending = true; video.muted = true;
      // Only a silent hidden preparation inside the confirmation gesture.
      try { Promise.resolve(video.play()).then(() => {
        if (!accepted) { video.pause(); video.currentTime = 0; }
      }).catch(() => {}).finally(() => { unlockPending = false; }); }
      catch { unlockPending = false; }
    },
    dispose() { clearTimeout(loginTimer); stop(); },
  };
}
