// Service entry plays the same Heim-Musk-dall film set as the Rainbow Bridge (heimdall-media.mjs):
// one random ending per transfer, the 16:9 film on wide desktop layouts and the portrait film on phones.
import {HEIMDALL_ASSETS as MUSK_ASSETS, HEIMDALL_TIMING, createFilmSkip, filmReel} from './heimdall-media.mjs';
// Earlier A2 service media stays servable for cached pages; new playback never selects it.
export const LEGACY_HEIMDALL_ASSETS = Object.freeze({
  art: {url:'/assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp', sha256:'06cd03910777132dbd2591e9eb10b22d7c295c13c41a1ea202e97f7f52832fd0'},
  video: {url:'/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4', sha256:'1fe0ba29ba676f54c2f7834107dd76bef973ea95faaa84e3bd66dce8bc59d4d1'},
});
export const HEIMDALL_ASSETS = MUSK_ASSETS;
export const SERVICE_HEIMDALL_MEDIA = Object.freeze([LEGACY_HEIMDALL_ASSETS.art, LEGACY_HEIMDALL_ASSETS.video,
  MUSK_ASSETS.art, MUSK_ASSETS.backdrop, MUSK_ASSETS.closeupBackdrop,
  ...Object.values(MUSK_ASSETS.videos), ...Object.values(MUSK_ASSETS.wideVideos)]);
export {pickFilm as pickServiceFilm} from './heimdall-media.mjs';
// The service side of the page's one film (heimdall-media.mjs filmReel): its overlay (stage), a longer wait for the film, and a muted second try.
export function createServiceMedia(video, {timing = HEIMDALL_TIMING, getAudio = () => ({muted:true, volume:0}), stage = null, skipButton = null, pending = () => 0, ...reelOptions} = {}) {
  const reel = filmReel(video, {timing, ...reelOptions}), me = {};
  let playbackPromise, stopPlayback, generation = 0, played = false, arrivedAsked = false, playing = false;
  // The shared skip (heimdall-media.mjs createFilmSkip): shown only when the server confirmed arrival and pending() (this trip's own loading) is 0.
  const skip = skipButton ? createFilmSkip({button:skipButton, pending, onSkip:() => stopPlayback?.('ended')}) : null;
  video.addEventListener('timeupdate', () => skip?.check());
  const end = () => { if (reel.give(me, played)) video.hidden = true; played = false; };
  function stop() { generation++; stopPlayback?.('cancelled'); end(); }
  async function playOnce() {
      stopPlayback?.('cancelled'); const ticket = ++generation;
      // Repeated gestures and concurrent play calls share the same bounded load and playback promise.
      const mounting = reel.take(me, stage, stage?.firstChild, () => stopPlayback?.('cancelled')); video.hidden = true;
      const loaded = await mounting;
      if (ticket !== generation) return 'cancelled';
      if (loaded !== 'READY') { reel.waited('service'); return 'failed'; }
      const audio = getAudio(); video.muted = audio.muted; video.volume = Math.max(0, Math.min(1, audio.volume));
      video.currentTime = 0; video.hidden = false; played = true; reel.shown('service');
      return new Promise(resolve => {
        let settled = false, timer;
        const finish = result => {
          if (settled) return; settled = true; clearTimeout(timer);
          video.removeEventListener('ended', ended); video.removeEventListener('error', failed);
          stopPlayback = null; playing = false; skip?.reset(); video.pause(); video.hidden = true; resolve(result);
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
        playing = true; if (arrivedAsked) skip?.arrive(); // arrival was confirmed before the film started
      });
  }
  return {
    preload: reel.prepare, stop, scheduleLogin: reel.scheduleLogin, unlock: () => reel.unlock(me),
    // Server arrival confirmed (idempotent; asked before the film starts it applies when it starts; the end of this film forgets it).
    arrived() { arrivedAsked = true; if (playing) skip?.arrive(); },
    play() {
      if(playbackPromise)return playbackPromise;
      const current=playOnce().finally(()=>{if(playbackPromise===current){playbackPromise=null;arrivedAsked=false;end();}});
      playbackPromise=current;return current;
    },
    dispose(){reel.dispose();stop();},
  };
}
