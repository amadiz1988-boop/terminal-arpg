// Service entry plays the same Heim-Musk-dall film set as the Rainbow Bridge (heimdall-media.mjs):
// one random ending per transfer, the 16:9 film on wide desktop layouts and the portrait film on phones.
import {LIFT, liftVoice} from './voice-loudness.mjs';
import {HEIMDALL_ASSETS as MUSK_ASSETS, pickHeimdallEnding, heimdallWideLayout, createFilmSkip, filmReel, filmTrip, wholeFilm} from './heimdall-media.mjs';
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
export function createServiceMedia(video, {timing = {login:2500, readiness:800, load:8000, playback:12000},
  getAudio = () => ({muted:true, volume:0}), pickFilm = pickServiceFilm, skipButton = null, pending = () => 0, covered = () => false, whole = wholeFilm, waiting = () => {}} = {}) {
  let promise, playbackPromise, state = 'NOT_REQUESTED', loadTimer, loginTimer, stopPlayback, generation = 0, accepted = false, unlocking = 0, lastEnding = null, film = null, gone = false, arrivedAsked = false, playing = false, share = 0, shareSeen = null;
  const reel = filmReel(video, whole);
  // The shared skip (heimdall-media.mjs createFilmSkip): shown only when the server confirmed arrival and pending() (this trip's own loading) is 0.
  const skip = skipButton ? createFilmSkip({button:skipButton, pending, onSkip:() => stopPlayback?.('ended')}) : null;
  video.addEventListener('timeupdate', () => skip?.check());
  function preload(priority = 'low') {
    clearTimeout(loginTimer);loginTimer=null;
    if (state === 'FAILED' && priority === 'high') { reel.refused(); promise = null; film = null; } // the player asks for a film that failed: one more try
    if (promise) return promise;
    state = 'LOADING'; gone = false; share = 0;
    promise = new Promise(resolve => {
      const finish = next => {
        if (state !== 'LOADING') return;
        clearTimeout(loadTimer); state = next;
        video.removeEventListener('canplay', ready); video.removeEventListener('error', failed); resolve(next);
      };
      const ready = () => finish('READY'), failed = () => finish('FAILED');
      video.preload = 'auto'; video.loop = false; video.playsInline = true;
      film ??= pickFilm(heimdallWideLayout(), lastEnding); lastEnding = film.ending;
      if (video.dataset) { video.dataset.heimdallEnding = film.ending; video.dataset.heimdallLayout = film.layout; }
      video.poster = MUSK_ASSETS.art.url;
      reel.put(film.url, {priority, stall: timing.load, onShare: n => { share = n; shareSeen?.(); }}).then(() => {
        share = undefined; shareSeen?.();
        video.addEventListener('canplay', ready); video.addEventListener('error', failed);
        loadTimer = setTimeout(failed, timing.load);
        if (video.readyState >= 3) ready();
      }).catch(failed);
    });
    return promise;
  }
  // phone-std 8a: heimdall-media.mjs release / resume, for this element: under the eye's full screen no service can be pressed.
  function release() {
    if (state === 'LOADING') { void promise.then(release); return; }
    if (accepted || unlocking || !video.getAttribute('src') || !covered()) return;
    if (state !== 'READY') film = null;
    promise = null; state = 'NOT_REQUESTED'; gone = true; reel.drop();
  }
  function stop() { accepted=false; generation++; shareSeen=null; waiting(null); stopPlayback?.('cancelled'); video.pause(); video.hidden = true; }
  async function playOnce() {
      stop(); accepted=true; const ticket = generation;
      // Repeated gestures and concurrent play calls share the same bounded load and playback promise.
      const late = setTimeout(() => { if (ticket === generation) { shareSeen = () => waiting(share); shareSeen(); } }, timing.readiness ?? 800);
      const loaded = await preload('high');
      clearTimeout(late);
      if (ticket !== generation) return 'cancelled';
      shareSeen = null; waiting(null);
      if (loaded !== 'READY' || state !== 'READY') return 'failed';
      const audio = getAudio(); video.muted = audio.muted; video.volume = Math.max(0, Math.min(1, audio.volume)); liftVoice(video, LIFT.film);
      video.currentTime = 0; video.hidden = false; film = null;
      return new Promise(resolve => {
        let settled = false, timer;
        const finish = result => {
          if (settled) return; settled = true; clearTimeout(timer);
          video.removeEventListener('ended', ended); video.removeEventListener('error', failed);
          stopPlayback = null; playing = false; skip?.reset(); video.pause(); video.hidden = true; resolve(result);
        };
        const ended = () => {if(video.ended!==false)finish('ended');};
        const failed = () => { state = 'FAILED'; finish('failed'); };
        stopPlayback = finish; video.addEventListener('ended', ended); video.addEventListener('error', failed);
        const mutedRetry=()=>{
          if(settled || ticket!==generation)return;
          if(video.error || video.muted){failed();return;}
          video.muted=true;
          try{Promise.resolve(video.play()).catch(failed);}catch{failed();}
        };
        timer = setTimeout(failed, timing.playback);
        try { Promise.resolve(video.play()).catch(mutedRetry); } catch { mutedRetry(); }
        playing = true; if (arrivedAsked) skip?.arrive(); // arrival was confirmed before the film started
      });
  }
  return {
    preload, stop, release, resume() { if (gone) void preload(); },
    // Server arrival confirmed (idempotent; asked before the film starts it applies when it starts; the end of this film forgets it).
    arrived() { arrivedAsked = true; if (playing) skip?.arrive(); },
    scheduleLogin(connection, stillVisible = () => true) {
      if(loginTimer || promise || deferHeimdallPreload(connection))return;
      loginTimer=setTimeout(()=>{loginTimer=null;if(covered())gone=true;else if(stillVisible())void preload();},timing.login ?? 2500);
    },
    unlock() {
      void preload('high');
      if(accepted || state==='FAILED')return;
      unlocking++;video.muted=true;
      // Directly inside pointer/keyboard activation, before ownership fetch. The click plays too while the pointerdown's play still waits for data: iOS unlocks on the click.
      try {Promise.resolve(video.play()).then(()=>{
        if(!accepted){video.pause();video.currentTime=0;}
      }).catch(()=>{}).finally(()=>{unlocking--;});}catch{unlocking--;}
    },
    play() {
      if(playbackPromise)return playbackPromise;
      // After each finished transfer the next one loads a new random ending.
      const current=filmTrip(reel,playOnce).finally(()=>{if(playbackPromise===current){playbackPromise=null;accepted=false;arrivedAsked=false;
        if(state!=='LOADING'){promise=null;state='NOT_REQUESTED';reel.drop();}}});
      playbackPromise=current;return current;
    },
    dispose(){clearTimeout(loginTimer);stop();},
  };
}
