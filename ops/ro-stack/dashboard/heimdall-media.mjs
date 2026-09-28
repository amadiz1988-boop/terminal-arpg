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
    stern: asset('heim-musk-dall.transfer_video.stern.v1', 'heim-musk-dall-transfer-stern.985695009d94.mp4',
      '985695009d949001d5bbb0085d7a133e223166181588663bf66f3697f4dcc79a'),
    wave: asset('heim-musk-dall.transfer_video.wave.v1', 'heim-musk-dall-transfer-wave.937ff4f2c63d.mp4',
      '937ff4f2c63d0b40f220ae09d48e3c1b8306697f39a6418db30277787bd6f3e4'),
    salute: asset('heim-musk-dall.transfer_video.salute.v1', 'heim-musk-dall-transfer-salute.f0fb0dccc84d.mp4',
      'f0fb0dccc84db357a998d2c6274f0b4a131a7bec4ddd83e36021cc937eb88094'),
  }),
  // Desktop 16:9 films: same ending, camera and soundtrack, rendered on a wide canvas.
  wideVideos: Object.freeze({
    stern: asset('heim-musk-dall.transfer_video_wide.stern.v1', 'heim-musk-dall-transfer-stern-wide.133e4c8cf018.mp4',
      '133e4c8cf0186c2c58da45952bfb1dde4612b4b14451f12b55ac1652c86ed5ad'),
    wave: asset('heim-musk-dall.transfer_video_wide.wave.v1', 'heim-musk-dall-transfer-wave-wide.45f3b775c7c5.mp4',
      '45f3b775c7c57bddc9054b3c143b3bd30eb4447fae1260ec9b94d1a317c8ceb4'),
    salute: asset('heim-musk-dall.transfer_video_wide.salute.v1', 'heim-musk-dall-transfer-salute-wide.fb224b03103b.mp4',
      'fb224b03103b73de03b540f4638dce8b903e4f7f5d1b15679845e885364c1203'),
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
export const HEIMDALL_TIMING = Object.freeze({ login: 2500, readiness: 800, load: 12000, playback: 12000 });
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

// One retained video element and one retained preload promise per page.
// No gameplay requests, map changes, arrival assumptions or legacy sound cues.
export function createHeimdallMedia({ video, overlay, status, body = document.body,
  getAudio = () => ({ muted: false, volume: 1 }), createImage = () => new Image(),
  timing = HEIMDALL_TIMING, backdrop = null, backdropSync = null, random = Math.random,
  wide = heimdallWideLayout }) {
  let state = 'NOT_REQUESTED', promise, image, backdropImages = [], loadTimer, loginTimer;
  let generation = 0, accepted = false, stopPlayback, unlockPending = false;
  let ending = null, played = false;
  const sync = backdropSync || (backdrop ? createBackdropSync({ video, backdrop }) : null);
  const emit = () => { overlay.dataset.mediaState = state; };
  emit();
  function preload(priority = 'low') {
    if (priority === 'high') video.setAttribute('fetchpriority', 'high');
    if (promise) return promise;
    state = 'LOADING'; emit();
    ending = pickHeimdallEnding(random, ending);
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
      video.addEventListener('canplay', ready);
      video.addEventListener('error', failed);
      loadTimer = setTimeout(failed, timing.load);
      video.preload = 'auto'; video.loop = false;
      video.setAttribute('fetchpriority', priority);
      video.src = (layout === 'wide' ? HEIMDALL_ASSETS.wideVideos : HEIMDALL_ASSETS.videos)[ending].url;
      video.load();
      if (video.readyState >= 3) ready();
    });
    return promise;
  }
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
    accepted = false; generation++;
    stopPlayback?.(); stopPlayback = undefined;
    video.pause(); sync?.stop(); overlay.classList.add('hidden'); overlay.setAttribute('aria-hidden', 'true');
    status.classList.add('hidden'); body.classList.remove('heimdall-transfer-active');
    // After a teleport, the next preload draws a fresh ending.
    if (played) { played = false; promise = undefined; state = 'NOT_REQUESTED'; emit(); }
  }
  async function play(destination) {
    const ticket = ++generation; accepted = true;
    reveal(); video.classList.add('hidden'); status.classList.add('hidden');
    overlay.dataset.presentation = 'loading';
    let tolerance;
    const loaded = await Promise.race([preload('high'),
      new Promise(resolve => { tolerance = setTimeout(() => resolve('TIMEOUT'), timing.readiness); })]);
    clearTimeout(tolerance);
    if (ticket !== generation) return 'cancelled';
    if (loaded !== 'READY' || state !== 'READY') { showFallback(destination); return 'fallback'; }
    const audio = getAudio(); video.muted = audio.muted;
    video.volume = Math.max(0, Math.min(1, audio.volume));
    video.currentTime = 0; video.classList.remove('hidden');
    overlay.dataset.presentation = 'playing';
    played = true;
    sync?.start();
    return new Promise(resolve => {
      let timer, settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        video.removeEventListener('ended', ended); video.removeEventListener('error', failed);
        stopPlayback = undefined;
        if (ticket === generation && result !== 'cancelled') showFallback(destination);
        resolve(result);
      };
      const ended = () => finish('ended');
      const failed = () => { state = 'FAILED'; emit(); finish('fallback'); };
      stopPlayback = () => finish('cancelled');
      video.addEventListener('ended', ended); video.addEventListener('error', failed);
      // Also bounds stalled playback and play promises that never settle.
      timer = setTimeout(failed, timing.playback);
      try { Promise.resolve(video.play()).catch(failed); } catch { failed(); }
    });
  }
  return {
    get state() { return state; }, preload, play, stop, showFallback,
    scheduleLogin(connection, stillVisible = () => true) {
      if (loginTimer || promise || deferHeimdallPreload(connection)) return;
      loginTimer = setTimeout(() => { loginTimer = null; if (stillVisible()) void preload(); }, timing.login);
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
