// Jensen Kafra film. One 8 s silent file per costume:
//   0.0 to 5.0 s  ambient loop (idle, greeting wave, idle)
//   5.0 to 8.0 s  shock segment (flash, lunge, light burst), then back to idle.
// The shock plays once when Storage opens and again after every confirmed
// transfer. Sound runs on Web Audio only: a gapless 30 s market crowd loop taken
// from a user-provided recording and a synthesized low thump on each shock
// (see manifest provenance).
import {create,forgeSoundAllowed,forgeVolume,forgeQuake} from './krm-frozen-shared.mjs';
export const KAFRA_FILM_TIMING=Object.freeze({loopEnd:4.92,shockAt:5.0,hitAt:5.18,shockEnd:7.35});
const AMBIENT_LEVEL=0.5,AMBIENT_DUCK=0.3,SHOCK_LEVEL=0.8;
const phoneLayout=()=>window.matchMedia('(max-width: 520px)').matches;
const reducedMotion=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const buffers=new Map();
function loadBuffer(context,url){
  if(!url)return Promise.resolve(null);
  let bytesPromise;
  return globalThis.CommandTracking.boundedAsset(async signal=>{
    if(!buffers.has(url)){
      const work=(async()=>{
        const response=await fetch(url,{signal});signal.throwIfAborted();
        if(!response.ok)throw Error(url);
        const bytes=await response.arrayBuffer();signal.throwIfAborted();return bytes;
      })();
      buffers.set(url,work);
    }
    bytesPromise=buffers.get(url);
    const bytes=await bytesPromise;signal.throwIfAborted();
    const buffer=await context.decodeAudioData(bytes.slice(0));signal.throwIfAborted();return buffer;
  }).catch(()=>{if(buffers.get(url)===bytesPromise)buffers.delete(url);return null;});
}

// The sound toggle speaks the media element vocabulary (muted, volumechange)
// while the film itself always stays muted, so autoplay never blocks it.
class SoundSwitch extends EventTarget{
  constructor(muted){super();this._muted=muted;this.paused=false;this.volume=1;}
  get muted(){return this._muted;}
  set muted(value){value=Boolean(value);if(value===this._muted)return;this._muted=value;this.dispatchEvent(new Event('volumechange'));}
  closest(){return null;}
  play(){return Promise.resolve();}
}

export function kafraFilm(pick,shakeTarget,{music=true,shockPolicy}={}){
  const video=create('video','kafra-film');
  Object.assign(video,{loop:false,playsInline:true,preload:'auto',poster:pick.posterUrl,muted:true});
  video.setAttribute('playsinline','');video.setAttribute('disablepictureinpicture','');video.setAttribute('muted','');
  video.setAttribute('aria-hidden','true');
  video.src=pick.url;video.dataset.film=pick.film.id;
  const sound=new SoundSwitch(!forgeSoundAllowed());video.sound=sound;
  let mode='shock',hitDone=false,frameId=0,disposed=false,policyPaused=false;
  // ---- Web Audio: ambience loop + shock hit ----
  const AudioContextClass=window.AudioContext||window.webkitAudioContext;
  const audio=music&&AudioContextClass?new AudioContextClass():null;
  let master,ambientGain,ambientSource=null,shockBuffer=null,pendingShock=false;
  const level=()=>sound.muted||!forgeSoundAllowed()?0:Math.min(1,forgeVolume()/0.7);
  // Data saver keeps the short shock thump but skips the ambience download.
  const saveData=Boolean(navigator.connection?.saveData);
  const onVisibility=()=>{
    if(disposed)return;
    video.syncPlayback();
    if(document.hidden){video.pause();void audio?.suspend().catch(()=>{});}
    else{start();void audio?.resume().catch(()=>{});}
  };
  document.addEventListener('visibilitychange',onVisibility);
  if(audio){
    master=audio.createGain();master.gain.value=0;master.connect(audio.destination);
    ambientGain=audio.createGain();ambientGain.gain.value=AMBIENT_LEVEL;ambientGain.connect(master);
    const applyLevel=(fade=0.4)=>{const now=audio.currentTime;master.gain.cancelScheduledValues(now);master.gain.setValueAtTime(master.gain.value,now);master.gain.linearRampToValueAtTime(level(),now+fade);};
    video.kafraAudioLevel=applyLevel;
    sound.addEventListener('volumechange',()=>{if(!sound.muted)void audio.resume().catch(()=>{});applyLevel(0.25);});
    const unlock=()=>{if(audio.state==='suspended')void audio.resume().then(()=>applyLevel(1.2)).catch(()=>{});};
    shakeTarget.addEventListener('pointerdown',unlock);
    void loadBuffer(audio,saveData?null:pick.ambientUrl).then(buffer=>{
      if(!buffer||disposed)return;
      ambientSource=audio.createBufferSource();ambientSource.buffer=buffer;ambientSource.loop=true;ambientSource.connect(ambientGain);ambientSource.start();
      video.dataset.ambient='playing';
      unlock();applyLevel(1.2);
    });
    void loadBuffer(audio,pick.shockUrl).then(buffer=>{shockBuffer=buffer;if(pendingShock&&buffer){pendingShock=false;playShockAudio();}});
  }
  function playShockAudio(){
    if(!audio||disposed)return;
    if(!shockBuffer){pendingShock=true;return;}
    const source=audio.createBufferSource(),gain=audio.createGain();
    source.buffer=shockBuffer;gain.gain.value=SHOCK_LEVEL;source.connect(gain).connect(master);
    // Align the synthesized hit with the film position where the shock started.
    const offset=Math.max(0,Math.min(shockBuffer.duration-0.05,video.currentTime-KAFRA_FILM_TIMING.shockAt));
    source.start(audio.currentTime,offset);
    video.dataset.shockAudio=String(Number(video.dataset.shockAudio||0)+1);
    const now=audio.currentTime;
    ambientGain.gain.cancelScheduledValues(now);ambientGain.gain.setValueAtTime(ambientGain.gain.value,now);
    ambientGain.gain.linearRampToValueAtTime(AMBIENT_DUCK,now+0.12);
    ambientGain.gain.setValueAtTime(AMBIENT_DUCK,now+1.6);ambientGain.gain.linearRampToValueAtTime(AMBIENT_LEVEL,now+3.2);
  }
  const start=()=>{if(video.syncPlayback())void video.play().catch(()=>{});};
  let shockAudioStarted=false;
  video.syncPlayback=()=>{
    const allowed=shockPolicy?.(video.currentTime)??true;
    if(!allowed){policyPaused=true;video.pause();}
    else if(policyPaused){policyPaused=false;video.currentTime=0;void video.play().catch(()=>{});}
    if(!allowed&&(mode==='shock'||video.currentTime>=KAFRA_FILM_TIMING.shockAt)){
      mode='ambient';video.currentTime=0;pendingShock=false;
      shakeTarget.classList.remove('forge-quake','forge-quake-strong');video.classList.remove('kafra-zoom');
    }
    return allowed;
  };
  video.kafraShock=()=>{
    if(!video.syncPlayback())return;
    mode='shock';hitDone=false;shockAudioStarted=false;
    if(video.readyState>=1)video.currentTime=KAFRA_FILM_TIMING.shockAt;
    start();
  };
  video.addEventListener('loadedmetadata',()=>{if(video.syncPlayback()&&mode==='shock')video.currentTime=KAFRA_FILM_TIMING.shockAt;},{once:true});
  video.addEventListener('ended',()=>{mode='ambient';video.currentTime=0;start();});
  const tick=()=>{
    if(disposed)return;
    video.syncPlayback();
    const now=video.currentTime;
    if(mode==='ambient'&&now>=KAFRA_FILM_TIMING.loopEnd)video.currentTime=0;
    if(mode==='shock'&&!shockAudioStarted&&!video.paused&&now>=KAFRA_FILM_TIMING.shockAt&&now<KAFRA_FILM_TIMING.hitAt+0.3){shockAudioStarted=true;playShockAudio();}
    if(mode==='shock'&&!hitDone&&now>=KAFRA_FILM_TIMING.hitAt){
      hitDone=true;if(!reducedMotion())forgeQuake(shakeTarget,true);
    }
    video.classList.toggle('kafra-zoom',phoneLayout()&&mode==='shock'&&now>=KAFRA_FILM_TIMING.hitAt&&now<KAFRA_FILM_TIMING.shockEnd);
    frameId=requestAnimationFrame(tick);
  };
  const resize=new ResizeObserver(()=>{
    const scene=video.parentElement;
    if(scene)video.style.setProperty('--kafra-closeup-scale',String(Math.max(1,Math.min(2.4,scene.clientHeight/(scene.clientWidth*9/16)))));
  });
  frameId=requestAnimationFrame(()=>{if(video.parentElement)resize.observe(video.parentElement);tick();});
  shakeTarget.addEventListener('animationend',event=>{if(event.target===shakeTarget)shakeTarget.classList.remove('forge-quake','forge-quake-strong');});
  video.merchantCleanup=()=>{
    disposed=true;cancelAnimationFrame(frameId);resize.disconnect();
    document.removeEventListener('visibilitychange',onVisibility);
    try{ambientSource?.stop();}catch{/* already stopped */}
    void audio?.close().catch(()=>{});
  };
  start();
  return video;
}
