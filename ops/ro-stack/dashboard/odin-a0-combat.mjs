import { normalizeAppearanceLook } from './appearance-paperdoll.mjs';
import { createRawAppearanceActor } from './appearance-raw-loader.mjs';

/** One prepared appearance, one timeline clock. Optional preparation cannot suppress fallback. */
export function createOdinA0Hero({lookOf,prepare,positionOf=() => null,createActor=createRawAppearanceActor}={}) {
  let generation=0,destroyed=false,signature='',snapshot=null,pending=null,actor=null,context=null,motion=null;
  function discard(){actor?.destroy();actor=null;snapshot?.dispose?.();snapshot=null;}
  function refresh(){
    if(destroyed)return Promise.resolve(false);
    const look=normalizeAppearanceLook(lookOf?.()),key=JSON.stringify(look);
    if(key===signature)return pending??Promise.resolve(snapshot!==null);
    signature=key;const current=++generation;discard();motion=null;
    if(!look || !prepare){pending=null;return Promise.resolve(false);}
    pending=Promise.resolve().then(() => prepare(look)).then(value => {
      if(destroyed || current!==generation){value?.dispose?.();return false;}
      snapshot=value;return snapshot!==null;
    }).catch(() => false);
    return pending;
  }
  function onCue(cue,heroId){
    if(destroyed || cue.entity!==heroId || cue.late || cue.historical || !['motion','hurt','die'].includes(cue.kind))return;
    motion={...cue,dir:4};
  }
  function draw(ctx,t,position={x:0,y:0}){
    const ready=snapshot;
    if(destroyed || !ready)return false;
    if(context!==ctx){actor?.destroy();context=ctx;actor=createActor({loader:ready.loader,ctx});void actor.prepare(ready).catch(() => {});}
    if(!actor){actor=createActor({loader:ready.loader,ctx});void actor.prepare(ready).catch(() => {});}
    const kind=motion?.action==='skill'?'skill':motion?.kind==='hurt'?'hurt':motion?.kind==='die'?'die':motion?.hand==='left'?'attackLeft':'attack';
    const pick=kind==='skill'?{action:96}:ready.profile?.motions?.[kind];
    let action=motion?Math.floor((pick?.action??44)/8)*8:0;
    const dir=motion?.dir??4,cadence=ready.cadence[action+dir],age=Math.max(0,t-(motion?.t??t));
    const count=pick?.length??cadence.count,delay=motion?.speed||cadence.intervalMs;
    let frame=Math.min(count-1,Math.floor(age/delay))+(pick?.frame??0);
    if(motion && kind!=='skill' && kind!=='die' && t>=motion.t+Math.max(motion.until??motion.next??0,(count-1)*delay)){action=32;frame=0;}
    return actor.draw({action,dir,frame,...position,scale:.5})===true;
  }
  return {refresh,onCue,draw,reset(){generation++;signature='';pending=null;motion=null;discard();},destroy(){if(destroyed)return;destroyed=true;generation++;discard();}};
}
