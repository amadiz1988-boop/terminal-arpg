// Manifest identities from ghost-island-assets a0937d618522d673395eb2ce761054d20f59f02f.
// Binary ownership and immutable HTTP caching belong to F's deployment layer.
export const HEIMDALL_ASSETS = Object.freeze({
  art: Object.freeze({ id: 'heimdall.primary_illustration.v1',
    url: '/assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp',
    sha256: '06cd03910777132dbd2591e9eb10b22d7c295c13c41a1ea202e97f7f52832fd0' }),
  video: Object.freeze({ id: 'heimdall.transfer_video.v1',
    url: '/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4',
    sha256: '1fe0ba29ba676f54c2f7834107dd76bef973ea95faaa84e3bd66dce8bc59d4d1' }),
});
export const HEIMDALL_TIMING = Object.freeze({ login: 2500, readiness: 800, load: 12000, playback: 12000 });
export function deferHeimdallPreload(connection) {
  return Boolean(connection?.saveData || ['slow-2g', '2g', '3g'].includes(connection?.effectiveType));
}

// One retained video element and one retained preload promise per page.
// No gameplay requests, map changes, arrival assumptions or legacy sound cues.
export function createHeimdallMedia({ video, overlay, status, body = document.body,
  getAudio = () => ({ muted: false, volume: 1 }), createImage = () => new Image(),
  timing = HEIMDALL_TIMING }) {
  let state = 'NOT_REQUESTED', promise, image, loadTimer, loginTimer;
  let generation = 0, accepted = false, stopPlayback, unlockPending = false;
  const emit = () => { overlay.dataset.mediaState = state; };
  emit();
  function preload(priority = 'low') {
    if (priority === 'high') video.setAttribute('fetchpriority', 'high');
    if (promise) return promise;
    state = 'LOADING'; emit();
    image = createImage(); image.src = HEIMDALL_ASSETS.art.url;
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
    reveal(); video.pause(); video.classList.add('hidden');
    overlay.dataset.presentation = 'waiting';
    status.textContent = `正在前往${destination?.name || destination?.mapId || '目的地'}`;
    status.classList.remove('hidden');
  }
  function stop() {
    accepted = false; generation++;
    stopPlayback?.(); stopPlayback = undefined;
    video.pause(); overlay.classList.add('hidden'); overlay.setAttribute('aria-hidden', 'true');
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
