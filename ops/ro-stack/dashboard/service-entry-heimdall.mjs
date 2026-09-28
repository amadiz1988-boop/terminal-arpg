// Narrow semantic port of heimdall-media.mjs @ A2 9c4f78d0859645e3e48f636cd8d3998a2481bcf8.
// Private asset authority: ghost-island-assets a0937d618522d673395eb2ce761054d20f59f02f.
export const HEIMDALL_ASSETS = Object.freeze({
  art: {url:'/assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp', sha256:'06cd03910777132dbd2591e9eb10b22d7c295c13c41a1ea202e97f7f52832fd0'},
  video: {url:'/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4', sha256:'1fe0ba29ba676f54c2f7834107dd76bef973ea95faaa84e3bd66dce8bc59d4d1'},
});
export function createServiceMedia(video, {timing = {readiness:800, load:12000, playback:12000},
  getAudio = () => ({muted:true, volume:0})} = {}) {
  let promise, state = 'NOT_REQUESTED', loadTimer, stopPlayback, generation = 0;
  function preload() {
    if (promise) return promise;
    state = 'LOADING';
    promise = new Promise(resolve => {
      const finish = next => {
        if (state !== 'LOADING') return;
        clearTimeout(loadTimer); state = next;
        video.removeEventListener('canplay', ready); video.removeEventListener('error', failed); resolve(next);
      };
      const ready = () => finish('READY'), failed = () => finish('FAILED');
      video.addEventListener('canplay', ready); video.addEventListener('error', failed);
      loadTimer = setTimeout(failed, timing.load);
      video.preload = 'auto'; video.loop = false; video.playsInline = true;
      video.poster = HEIMDALL_ASSETS.art.url; video.src = HEIMDALL_ASSETS.video.url; video.load();
      if (video.readyState >= 3) ready();
    });
    return promise;
  }
  function stop() { generation++; stopPlayback?.('cancelled'); video.pause(); video.hidden = true; }
  return {
    preload, stop,
    async play() {
      stop(); const ticket = generation; let tolerance;
      const loaded = await Promise.race([preload(), new Promise(r => {tolerance=setTimeout(()=>r('TIMEOUT'),timing.readiness);})]);
      clearTimeout(tolerance);
      if (ticket !== generation) return 'cancelled';
      if (loaded !== 'READY' || state !== 'READY') return 'fallback';
      const audio = getAudio(); video.muted = audio.muted; video.volume = Math.max(0, Math.min(1, audio.volume));
      video.currentTime = 0; video.hidden = false;
      return new Promise(resolve => {
        let settled = false, timer;
        const finish = result => {
          if (settled) return; settled = true; clearTimeout(timer);
          video.removeEventListener('ended', ended); video.removeEventListener('error', failed);
          stopPlayback = null; video.pause(); video.hidden = true; resolve(result);
        };
        const ended = () => finish('ended'), failed = () => finish('fallback');
        stopPlayback = finish; video.addEventListener('ended', ended); video.addEventListener('error', failed);
        timer = setTimeout(failed, timing.playback);
        try { Promise.resolve(video.play()).catch(failed); } catch { failed(); }
      });
    },
  };
}
