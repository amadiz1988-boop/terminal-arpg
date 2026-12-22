// 海姆.馬斯克.達爾 V1. Binaries live in the private asset package (heim-musk-dall/v1);
// binary ownership and immutable HTTP caching belong to F's deployment layer.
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
export const HEIMDALL_TIMING = Object.freeze({ login: 2500, readiness: 800, load: 12000, playback: 12000, hold: 20000, unused: 8000 });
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
const filmOf = (ending, wide) => ({ ending, layout: wide ? 'wide' : 'portrait', url: (wide ? HEIMDALL_ASSETS.wideVideos : HEIMDALL_ASSETS.videos)[ending].url });
export const pickFilm = (wide = heimdallWideLayout(), previous = null, random = Math.random) => filmOf(pickHeimdallEnding(random, previous), wide);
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

// phone-std 8e（使用者 12/22「海姆達爾傳送為什麼要到 40 MB」「太大了，業界怎麼做」）：世界地圖傳送（createHeimdallMedia）和服務（service-entry-heimdall.mjs）演同一組影片、
// 從不同時演。掛著待播的影片就留著解碼器（桌機實測一支約 27 MB，只讀檔頭也一樣），以前兩個入口各掛一支、整場留著。整頁只有這一捲、一個 <video>：
//   平常不掛影片，只把「下一支」的壓縮檔（直版 1.7 MB、橫版 4.7 MB）放在記憶體；玩家按下的那個手勢裡才掛上去並解鎖（iOS 的有聲播放認手勢，解鎖跟著元素）；
//   演完、跳過、取消、失敗都立刻拿下來，再於閒置時抓好下一支。壓縮檔還沒到手就按：直接用網址，照舊等 canplay。
//   要演的那邊用 take() 把元素搬進自己的覆蓋層：同一個工作裡拿出再放進，HTML 規格與 WebKit 都不停片、不重載。
// 從記憶體掛上去到第一格 37～56 毫秒（g211-film-study）。原廠換圖只有讀取畫面、沒有過場影片，無對應。
const REEL = Symbol.for('g8l.film-reel');
const onTurn = fn => { if (typeof matchMedia === 'function') matchMedia(HEIMDALL_WIDE_QUERY).addEventListener('change', fn); };
const inFullScreen = () => globalThis.document?.documentElement?.classList.contains('odin-fs') === true;
// 真機開播多快（odin-hunt-diary.mjs，有舞台才記）：step＝誰演的，filmMs＝按下到第一格；走備用畫面的 step 加 wait、沒有 filmMs。
const diarize = (step, filmMs) => { globalThis[Symbol.for('odin.hunt.diary')]?.current?.note('film', { step, filmMs }); };
export function filmReel(video, { timing = HEIMDALL_TIMING, random = Math.random, wide = heimdallWideLayout, prefetch = prefetchHeimdallFilms, idle = whenIdle,
  fetchImpl = globalThis.fetch?.bind(globalThis), turn = onTurn, covered = inFullScreen, diary = diarize, now = () => performance.now() } = {}) {
  if (video[REEL]) return video[REEL];
  let state = 'NOT_REQUESTED', film = null, last = null, bytes = null, stopFetch = null, mounted = null, loginTimer = null, unusedTimer, owner = null, presser = null, lost = null, pressedAt = null;
  const watchers = [], to = next => { state = next; for (const fn of watchers) fn(state, film); };
  const forget = () => { stopFetch?.abort(); stopFetch = bytes = null; to('NOT_REQUESTED'); };
  // The next trip's film, in the layout of the moment (a turned phone: the same ending in the other layout).
  function choose() {
    clearTimeout(loginTimer); loginTimer = null; // picked before the login's own turn came (an early press): it does not fetch the film once more
    if (film && (film.layout === 'wide') === wide()) return film;
    const was = film; film = was ? filmOf(was.ending, wide()) : pickFilm(wide(), last, random);
    if (was) forget();
    return film;
  }
  function prepare(priority = 'low') {
    const want = choose();
    if (bytes) return bytes;
    const stop = stopFetch = new AbortController();
    to('LOADING');
    return bytes = fetchImpl(want.url, { priority, signal: stop.signal }).then(response => { if (!response.ok) throw Error(String(response.status)); return response.blob(); })
      .then(blob => { if (want === film && stop === stopFetch) { want.blob = blob; to('READY'); } return 'READY'; },
        () => { if (stop === stopFetch) { bytes = stopFetch = null; to('FAILED'); } return 'FAILED'; });
  }
  function mount() {
    if (mounted) return mounted.ready;
    const { url, blob, ending, layout } = choose(), made = blob ? URL.createObjectURL(blob) : null, m = mounted = { made, settle: null, ready: null };
    if (!made) forget(); // the element asks for the file itself: one download, not two
    m.ready = new Promise(resolve => {
      const ready = () => m.settle('READY'), failed = () => { if (film?.url === url) { delete film.blob; forget(); } m.settle('FAILED'); }, timer = setTimeout(failed, timing.load);
      m.settle = result => { clearTimeout(timer); video.removeEventListener('canplay', ready); video.removeEventListener('error', failed); resolve(result); };
      video.addEventListener('canplay', ready); video.addEventListener('error', failed);
      video.preload = 'auto'; video.loop = false; video.playsInline = true;
      Object.assign(video.dataset, { heimdallEnding: ending, heimdallLayout: layout });
      video.src = made ?? url; video.load();
      if (video.readyState >= 3) ready();
    });
    return m.ready;
  }
  function unmount() {
    clearTimeout(unusedTimer); pressedAt = null;
    if (!mounted) return;
    const { made, settle } = mounted; mounted = null; settle('CANCELLED');
    video.pause(); video.removeAttribute('src'); video.load(); // the decoder goes back
    if (made) URL.revokeObjectURL(made);
  }
  const more = () => idle(() => { if (!deferHeimdallPreload(globalThis.navigator?.connection)) void prepare(); });
  const turned = () => { if (film && !mounted && !covered()) void prepare(); };
  turn(turned);
  return (video[REEL] = {
    get state() { return state; }, get film() { return film; }, watch(fn) { watchers.push(fn); }, prepare, turned,
    // Inside the player's own press: the film goes in and plays silently, hidden, until its owner takes it. The click plays too after the pointerdown did: iOS unlocks on the click.
    // Nobody takes it (the finger slid off, the server refused): out again.
    unlock(who) {
      if (owner) return;
      presser = who; pressedAt ??= now(); void mount(); video.muted = true;
      try { Promise.resolve(video.play()).then(() => { if (!owner && mounted) { video.pause(); video.currentTime = 0; } }).catch(() => {}); } catch { /* no playback at all: the owner's own play says so */ }
      clearTimeout(unusedTimer); unusedTimer = setTimeout(() => { if (!owner) { presser = null; unmount(); } }, timing.unused);
    },
    // who shows the film now, in which overlay; resolves when it can play. onLost: another owner takes it (the page never does: each overlay covers the whole page).
    take(who, stage, before, onLost) {
      if (owner && owner !== who) lost?.();
      if (presser !== who) pressedAt = null;
      owner = who; lost = onLost; clearTimeout(unusedTimer);
      if (video.parentNode && video.parentNode !== stage) stage.insertBefore(video, before);
      video.hidden = false; video.classList.remove('hidden');
      return mount();
    },
    // the owner's film is on: how long after the press the first frame was shown.
    shown(step) {
      const from = pressedAt; pressedAt = null; if (from === null) return;
      const seen = () => diary(step, now() - from);
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(seen); else video.addEventListener('timeupdate', seen, { once: true });
    },
    waited(step) { diary(`${step}wait`); },
    drop(who) { if (owner === who) unmount(); },
    // done with it; false: the other side has it or has just pressed, hands off. played: the next trip draws a new ending; its bytes are fetched at an idle moment.
    give(who, played) {
      if ((owner ?? presser ?? who) !== who) return false;
      owner = presser = lost = null; unmount();
      if (played && film) { last = film.ending; film = null; forget(); more(); }
      else if (film && !film.blob && !bytes) more(); // not played, and its bytes are not here (a broken file, or the press was faster): fetched again
      return true;
    },
    scheduleLogin(connection, stillVisible = () => true) {
      if (loginTimer || bytes || deferHeimdallPreload(connection)) return;
      loginTimer = setTimeout(() => {
        loginTimer = null;
        if (!stillVisible()) return;
        void prepare(); if (film.layout === 'portrait') prefetch(film.ending);
      }, timing.login);
    },
    dispose() { clearTimeout(loginTimer); loginTimer = null; },
  });
}

// World Map travel's side of the reel: its overlay, status line, side backdrops and the hold.
// No gameplay requests, map changes, arrival assumptions or legacy sound cues.
export function createHeimdallMedia({ video, overlay, status, body = document.body,
  getAudio = () => ({ muted: false, volume: 1 }), createImage = () => new Image(),
  timing = HEIMDALL_TIMING, backdrop = null, backdropSync = null, skipButton = null,
  frame = fn => requestAnimationFrame(fn), cancelFrame = id => cancelAnimationFrame(id), clock = () => performance.now(), ...reelOptions }) {
  const reel = filmReel(video, { timing, ...reelOptions }), me = {};
  let generation = 0, stopPlayback, art = null, played = false, arrivedAsked = false, playing = false, endFilm = null, heldBy = null;
  const sync = backdropSync || (backdrop ? createBackdropSync({ video, backdrop }) : null);
  function stills() { // kept in memory from the first film on
    art = [HEIMDALL_ASSETS.art, ...(backdrop ? [HEIMDALL_ASSETS.backdrop, HEIMDALL_ASSETS.closeupBackdrop] : [])].map(a => { const img = createImage(); img.src = a.url; return img; });
    if (!backdrop) return;
    backdrop.style.backgroundImage = `url("${HEIMDALL_ASSETS.backdrop.url}")`;
    backdrop.style.setProperty('--heimdall-closeup-art', `url("${HEIMDALL_ASSETS.closeupBackdrop.url}")`);
  }
  const show = (state, film) => {
    overlay.dataset.mediaState = state;
    if (film) { overlay.dataset.mediaEnding = film.ending; overlay.dataset.mediaLayout = film.layout; if (!art) stills(); }
  };
  reel.watch(show); show(reel.state, reel.film);
  const skip = skipButton ? createFilmSkip({ button: skipButton, pending: () => (heldBy && !heldBy.ready() ? 1 : 0), onSkip: () => endFilm?.() }) : null;
  video.addEventListener('timeupdate', () => skip?.check());
  function reveal() {
    overlay.classList.remove('hidden'); overlay.setAttribute('aria-hidden', 'false');
    body.classList.add('heimdall-transfer-active');
  }
  function showFallback(destination) {
    reveal(); video.pause(); video.classList.add('hidden'); sync?.stop();
    overlay.dataset.presentation = 'waiting';
    status.textContent = `正在前往${destination?.name || destination?.mapId || '目的地'}`;
    status.classList.remove('hidden');
  }
  function stop() {
    generation++; arrivedAsked = false; skip?.reset();
    stopPlayback?.(); stopPlayback = undefined;
    reel.give(me, played); played = false;
    sync?.stop(); overlay.classList.add('hidden'); overlay.setAttribute('aria-hidden', 'true');
    status.classList.add('hidden'); body.classList.remove('heimdall-transfer-active');
  }
  // hold: { ready(), paint(on) } - at HEIMDALL_HOLD_AT the film pauses until ready() (at most timing.hold), paint(true) each frame meanwhile;
  // ready before that frame, it plays straight through and paint is never called.
  async function play(destination, hold = null) {
    const ticket = ++generation;
    const mounting = reel.take(me, overlay, status, () => stopPlayback?.());
    reveal(); video.classList.add('hidden'); status.classList.add('hidden');
    overlay.dataset.presentation = 'loading';
    let tolerance;
    const loaded = await Promise.race([mounting,
      new Promise(resolve => { tolerance = setTimeout(() => resolve('TIMEOUT'), timing.readiness); })]);
    clearTimeout(tolerance);
    if (ticket !== generation) return 'cancelled';
    if (loaded !== 'READY') { showFallback(destination); reel.drop(me); reel.waited('travel'); return 'fallback'; }
    const audio = getAudio(); video.muted = audio.muted;
    video.volume = Math.max(0, Math.min(1, audio.volume));
    video.currentTime = 0; video.classList.remove('hidden');
    overlay.dataset.presentation = 'playing';
    played = true; heldBy = hold; playing = true; reel.shown('travel');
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
        if (ticket === generation && result !== 'cancelled') { showFallback(destination); reel.drop(me); }
        resolve(result);
      };
      const ended = () => finish('ended');
      const failed = () => { reel.waited('travel'); finish('fallback'); };
      stopPlayback = () => finish('cancelled'); endFilm = () => finish('ended');
      video.addEventListener('ended', ended); video.addEventListener('error', failed);
      // Also bounds stalled playback and play promises that never settle; not counted while held.
      const run = () => { timer = setTimeout(failed, timing.playback); try { Promise.resolve(video.play()).catch(failed); } catch { failed(); } };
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
    get state() { return reel.state; }, preload: reel.prepare, turned: reel.turned, play, stop, showFallback, scheduleLogin: reel.scheduleLogin, unlock: () => reel.unlock(me),
    // Server arrival confirmed (idempotent; asked before the film starts it applies when it starts; stop() forgets it).
    arrived() { arrivedAsked = true; if (playing) skip?.arrive(); },
    dispose() { reel.dispose(); stop(); },
  };
}
