// Manifest identities from ghost-island-assets a0937d618522d673395eb2ce761054d20f59f02f.
// Binary ownership and immutable HTTP caching belong to F's deployment layer.
export const HEIMDALL_ASSETS = Object.freeze({
  art: Object.freeze({ id: 'heimdall.primary_illustration.v1',
    url: '/assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp',
    sha256: '06cd03910777132dbd2591e9eb10b22d7c295c13c41a1ea202e97f7f52832fd0' }),
  video: Object.freeze({ id: 'heimdall.transfer_video.v1',
    url: '/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4',
    sha256: '1fe0ba29ba676f54c2f7834107dd76bef973ea95faaa84e3bd66dce8bc59d4d1' }),
  // Desktop-only 16:9 continuation of the film scene; phones keep the original film.
  backdrop: Object.freeze({ id: 'heimdall.transfer_backdrop.v1',
    url: '/assets/ui-themes/rainbow-bridge/heimdall-transfer-backdrop.82a710085397.webp',
    sha256: '82a710085397c80e85acc07bcdd7e2187205ae05b41c1c3c5507bfdc64d91be4' }),
});
export const HEIMDALL_TIMING = Object.freeze({ login: 2500, readiness: 800, load: 12000, playback: 12000 });
// Mean edge luminance of the film frame the backdrop was painted from.
export const HEIMDALL_BACKDROP_REFERENCE_LUMA = 122;
export function deferHeimdallPreload(connection) {
  return Boolean(connection?.saveData || ['slow-2g', '2g', '3g'].includes(connection?.effectiveType));
}

// Follows the film's own light: samples the outer film columns every frame and
// drives backdrop brightness and glow, so flashes and the final blackout reach the edges.
export function createBackdropSync({ video, backdrop, wide = () => matchMedia('(min-aspect-ratio: 1/1) and (min-width: 701px)').matches,
  reference = HEIMDALL_BACKDROP_REFERENCE_LUMA, frame = requestAnimationFrame, cancel = cancelAnimationFrame }) {
  let raf = 0, ctx, level = 0, glow = [236, 201, 124], sampling = true;
  const apply = (value) => {
    backdrop.style.setProperty('--heimdall-backdrop-light', value.toFixed(3));
    backdrop.style.setProperty('--heimdall-backdrop-glow', Math.max(0, value - 1).toFixed(3));
    backdrop.style.setProperty('--heimdall-backdrop-tint', `rgb(${glow.join(' ')})`);
  };
  function sample() {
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
        return Math.min(2.2, luma / reference);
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
    start() { cancel(raf); level = 0; apply(0); if (wide()) raf = frame(tick); },
    stop() { cancel(raf); raf = 0; level = 0; apply(0); },
  };
}

// One retained video element and one retained preload promise per page.
// No gameplay requests, map changes, arrival assumptions or legacy sound cues.
export function createHeimdallMedia({ video, overlay, status, body = document.body,
  getAudio = () => ({ muted: false, volume: 1 }), createImage = () => new Image(),
  timing = HEIMDALL_TIMING, backdrop = null, backdropSync = null }) {
  let state = 'NOT_REQUESTED', promise, image, backdropImage, loadTimer, loginTimer;
  let generation = 0, accepted = false, stopPlayback, unlockPending = false;
  const sync = backdropSync || (backdrop ? createBackdropSync({ video, backdrop }) : null);
  const emit = () => { overlay.dataset.mediaState = state; };
  emit();
  function preload(priority = 'low') {
    if (priority === 'high') video.setAttribute('fetchpriority', 'high');
    if (promise) return promise;
    state = 'LOADING'; emit();
    image = createImage(); image.src = HEIMDALL_ASSETS.art.url;
    if (backdrop) {
      backdropImage = createImage(); backdropImage.src = HEIMDALL_ASSETS.backdrop.url;
      backdrop.style.backgroundImage = `url("${HEIMDALL_ASSETS.backdrop.url}")`;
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
      video.src = HEIMDALL_ASSETS.video.url;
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
