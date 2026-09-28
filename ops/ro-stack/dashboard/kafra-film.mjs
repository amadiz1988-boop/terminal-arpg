// Jensen Kafra film. One 8 s file per costume:
//   0.0 to 5.0 s  ambient loop (idle, greeting wave, idle)
//   5.0 to 8.0 s  shock segment (flash, lunge, light burst), then back to idle.
// The shock plays once when Storage opens and again after every confirmed
// transfer. The film carries no audio; the sound toggle gates the RO effects.
import {create,forgeSoundAllowed,forgeVolume,forgeQuake} from './krm-frozen-shared.mjs';
export const KAFRA_FILM_TIMING=Object.freeze({loopEnd:4.92,shockAt:5.0,hitAt:5.18,shockEnd:7.35});
// Original client effects (public/ro/client/sfx/official).
const SHOCK_SOUND='/ro/client/sfx/official/level_up.wav';
const TRANSFER_SOUND='/ro/client/sfx/official/item_pickup.wav';
const phoneLayout=()=>window.matchMedia('(max-width: 520px)').matches;
const reducedMotion=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function kafraFilm(pick,shakeTarget){
  const video=create('video','kafra-film');
  Object.assign(video,{loop:false,playsInline:true,preload:'auto',poster:pick.posterUrl});
  video.setAttribute('playsinline','');video.setAttribute('disablepictureinpicture','');
  video.setAttribute('aria-hidden','true');
  video.src=pick.url;video.dataset.film=pick.film.id;
  video.muted=!forgeSoundAllowed();
  const effects=new Set();
  let mode='shock',hitDone=false,frameId=0;
  const sound=src=>{
    if(video.muted||!forgeSoundAllowed()||!video.isConnected)return;
    const audio=new Audio(src);audio.volume=Math.min(1,forgeVolume()/0.7);effects.add(audio);
    audio.addEventListener('ended',()=>effects.delete(audio),{once:true});void audio.play().catch(()=>{});
  };
  const start=()=>void video.play().catch(()=>{});
  video.kafraShock=(withTransfer=false)=>{
    mode='shock';hitDone=false;
    if(withTransfer)sound(TRANSFER_SOUND);
    if(video.readyState>=1)video.currentTime=KAFRA_FILM_TIMING.shockAt;
    start();
  };
  video.addEventListener('loadedmetadata',()=>{if(mode==='shock')video.currentTime=KAFRA_FILM_TIMING.shockAt;},{once:true});
  video.addEventListener('ended',()=>{mode='ambient';video.currentTime=0;start();});
  const tick=()=>{
    if(!video.isConnected&&video.dataset.mounted){return;}
    const now=video.currentTime;
    if(mode==='ambient'&&now>=KAFRA_FILM_TIMING.loopEnd)video.currentTime=0;
    if(mode==='shock'&&!hitDone&&now>=KAFRA_FILM_TIMING.hitAt){
      hitDone=true;sound(SHOCK_SOUND);if(!reducedMotion())forgeQuake(shakeTarget,true);
    }
    video.classList.toggle('kafra-zoom',phoneLayout()&&mode==='shock'&&now>=KAFRA_FILM_TIMING.hitAt&&now<KAFRA_FILM_TIMING.shockEnd);
    frameId=requestAnimationFrame(tick);
  };
  const resize=new ResizeObserver(()=>{
    const scene=video.parentElement;
    if(scene)video.style.setProperty('--kafra-closeup-scale',String(Math.max(1,Math.min(2.4,scene.clientHeight/(scene.clientWidth*9/16)))));
  });
  frameId=requestAnimationFrame(()=>{video.dataset.mounted='1';if(video.parentElement)resize.observe(video.parentElement);tick();});
  shakeTarget.addEventListener('animationend',event=>{if(event.target===shakeTarget)shakeTarget.classList.remove('forge-quake','forge-quake-strong');});
  video.merchantCleanup=()=>{
    cancelAnimationFrame(frameId);resize.disconnect();
    for(const audio of effects){audio.pause();audio.removeAttribute('src');audio.load();}
    effects.clear();
  };
  start();
  return video;
}
