// Service entry plays the same Heim-Musk-dall film set as the Rainbow Bridge (heimdall-media.mjs):
// one random ending per transfer, the 16:9 film on wide desktop layouts and the portrait film on phones.
import {HEIMDALL_ASSETS as MUSK_ASSETS, pickHeimdallEnding, heimdallWideLayout} from './heimdall-media.mjs';
// Earlier A2 service media stays servable for cached pages; new playback never selects it.
export const LEGACY_HEIMDALL_ASSETS = Object.freeze({
  art: {url:'/assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp', sha256:'06cd03910777132dbd2591e9eb10b22d7c295c13c41a1ea202e97f7f52832fd0'},
  video: {url:'/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4', sha256:'1fe0ba29ba676f54c2f7834107dd76bef973ea95faaa84e3bd66dce8bc59d4d1'},
});
export const HEIMDALL_ASSETS = MUSK_ASSETS;
export const SERVICE_HEIMDALL_MEDIA = Object.freeze([LEGACY_HEIMDALL_ASSETS.art, LEGACY_HEIMDALL_ASSETS.video,
  MUSK_ASSETS.art, MUSK_ASSETS.backdrop, MUSK_ASSETS.closeupBackdrop,
  ...Object.values(MUSK_ASSETS.videos), ...Object.values(MUSK_ASSETS.wideVideos)]);
export function pickServiceFilm(wide = heimdallWideLayout(), previous = null, random = Math.random) {
  const ending = pickHeimdallEnding(random, previous);
  return {ending, layout: wide ? 'wide' : 'portrait', url: (wide ? MUSK_ASSETS.wideVideos : MUSK_ASSETS.videos)[ending].url};
}
export const deferHeimdallPreload = connection => Boolean(connection?.saveData || ['slow-2g','2g','3g'].includes(connection?.effectiveType));
// The film closes with a flash that fades to black over its last 1.2 s (measured on all three endings: luma 221 at end-1.2, 42 at end-0.8, 0 at end-0.4).
// When the server has already confirmed arrival, hurry() plays the rest of the film at HURRY_RATE (muted) up to that closing, then at normal speed again:
// the guard (black screen + the arrival status line) stays and the closing itself is never skipped. Fast playback instead of a seek: a seek past the downloaded
// part makes the browser fetch a new range, and the film stalled there for the whole 12 s playback bound on a cold cache (measured on the public site).
export const SERVICE_FILM_CLOSE_S = 1.2, SERVICE_FILM_HURRY_RATE = 4;
export function createServiceMedia(video, {timing = {login:2500, readiness:800, load:12000, playback:12000},
  getAudio = () => ({muted:true, volume:0}), pickFilm = pickServiceFilm, schedule = setTimeout, unschedule = clearTimeout} = {}) {
  let promise, playbackPromise, state = 'NOT_REQUESTED', loadTimer, loginTimer, stopPlayback, generation = 0, accepted = false, unlockPending = false, lastEnding = null, hurried = false;
  let slowTimer, savedMuted = null;
  function normalSpeed() {
    unschedule(slowTimer); slowTimer = undefined;
    if (video.playbackRate !== 1) video.playbackRate = 1;
    if (savedMuted !== null) { video.muted = savedMuted; savedMuted = null; }
  }
  function speedUp() {
    const end = video.duration, target = end - SERVICE_FILM_CLOSE_S;
    if (!hurried || !stopPlayback || slowTimer !== undefined || !Number.isFinite(end) || end <= SERVICE_FILM_CLOSE_S || !(video.currentTime < target)) return;
    savedMuted = video.muted; video.muted = true; video.playbackRate = SERVICE_FILM_HURRY_RATE;
    slowTimer = schedule(normalSpeed, Math.max(0, (target - video.currentTime) / SERVICE_FILM_HURRY_RATE * 1000));
  }
  function preload() {
    clearTimeout(loginTimer);loginTimer=null;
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
      const film = pickFilm(heimdallWideLayout(), lastEnding); lastEnding = film.ending;
      if (video.dataset) { video.dataset.heimdallEnding = film.ending; video.dataset.heimdallLayout = film.layout; }
      video.poster = MUSK_ASSETS.art.url; video.src = film.url; video.load();
      if (video.readyState >= 3) ready();
    });
    return promise;
  }
  function stop() { accepted=false; generation++; stopPlayback?.('cancelled'); video.pause(); video.hidden = true; }
  async function playOnce() {
      stop(); accepted=true; const ticket = generation;
      // An explicit retry may reload a failed asset once. Repeated gestures and
      // concurrent play calls share the same bounded load and playback promise.
      if(state==='FAILED'){promise=null;state='NOT_REQUESTED';}
      const loaded = await preload();
      if (ticket !== generation) return 'cancelled';
      if (loaded !== 'READY' || state !== 'READY') return 'failed';
      const audio = getAudio(); video.muted = audio.muted; video.volume = Math.max(0, Math.min(1, audio.volume));
      video.currentTime = 0; video.hidden = false;
      return new Promise(resolve => {
        let settled = false, timer;
        const finish = result => {
          if (settled) return; settled = true; clearTimeout(timer);
          video.removeEventListener('ended', ended); video.removeEventListener('error', failed); normalSpeed();
          stopPlayback = null; hurried = false; video.pause(); video.hidden = true; resolve(result);
        };
        const ended = () => {if(video.ended!==false)finish('ended');}, failed = () => finish('failed');
        stopPlayback = finish; video.addEventListener('ended', ended); video.addEventListener('error', failed);
        timer = setTimeout(failed, timing.playback);
        const mutedRetry=()=>{
          if(settled || ticket!==generation)return;
          if(video.muted){failed();return;}
          video.muted=true;
          try{Promise.resolve(video.play()).catch(failed);}catch{failed();}
        };
        try { Promise.resolve(video.play()).catch(mutedRetry); } catch { mutedRetry(); }
        speedUp(); // hurry() asked before the film started: it applies from its first frame on
      });
  }
  return {
    preload, stop,
    // Server arrival is confirmed: let the playing film run fast up to its closing (idempotent; a film that has not started yet gets it when it starts).
    hurry() { hurried = true; speedUp(); },
    scheduleLogin(connection, stillVisible = () => true) {
      if(loginTimer || promise || deferHeimdallPreload(connection))return;
      loginTimer=setTimeout(()=>{loginTimer=null;if(stillVisible())void preload();},timing.login ?? 2500);
    },
    unlock() {
      void preload();
      if(accepted || unlockPending || state==='FAILED')return;
      unlockPending=true;video.muted=true;
      // Directly inside pointer/keyboard activation, before ownership fetch.
      try {Promise.resolve(video.play()).then(()=>{
        if(!accepted){video.pause();video.currentTime=0;}
      }).catch(()=>{}).finally(()=>{unlockPending=false;});}catch{unlockPending=false;}
    },
    play() {
      if(playbackPromise)return playbackPromise;
      // After each finished transfer the next one loads a new random ending.
      const current=playOnce().finally(()=>{if(playbackPromise===current){playbackPromise=null;accepted=false;hurried=false;
        if(state==='READY'){promise=null;state='NOT_REQUESTED';}}});
      playbackPromise=current;return current;
    },
    dispose(){clearTimeout(loginTimer);stop();},
  };
}
