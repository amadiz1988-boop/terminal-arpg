import { normalizeAppearanceLook } from './appearance-paperdoll.mjs';
import { createRawAppearanceActor } from './appearance-raw-loader.mjs';
import { prepareOdinA0Appearance } from './odin-a0-appearance.mjs';

/** One prepared appearance, one timeline clock. Optional preparation cannot suppress fallback. */
export function createOdinA0Hero({lookOf,appearanceOptions,prepare=(look,options) => prepareOdinA0Appearance(look,{...appearanceOptions,...options}),positionOf=() => null,createActor=createRawAppearanceActor}={}) {
  let generation=0,destroyed=false,signature='',snapshot=null,pending=null,actor=null,context=null,motion=null,request=null;
  function discard(){actor?.destroy();actor=null;snapshot?.dispose?.();snapshot=null;}
  function refresh(){
    if(destroyed)return Promise.resolve(false);
    const look=normalizeAppearanceLook(lookOf?.()),key=JSON.stringify(look);
    if(key===signature)return pending??Promise.resolve(snapshot!==null);
    signature=key;const current=++generation;request?.abort();discard();
    if(!look){pending=null;return Promise.resolve(false);}
    request=new AbortController();const signal=request.signal;
    pending=Promise.resolve().then(() => prepare(look,{signal})).then(value => {
      if(destroyed || current!==generation){value?.dispose?.();return false;}
      snapshot=value??null;return snapshot!==null;
    }).catch(() => false);
    return pending;
  }
  function onCue(cue,heroId){
    if(destroyed || cue.entity!==heroId || cue.late || cue.historical || !['motion','hurt','die'].includes(cue.kind))return;
    let dir=motion?.dir??4;
    if(cue.kind==='motion'){
      const from=positionOf(heroId),to=positionOf(cue.facts?.t);
      if([from?.x,from?.y,to?.x,to?.y].every(Number.isFinite)){
        const x=Math.round(to.x-from.x),y=Math.round(to.y-from.y);
        dir=x>=1?(y>=1?5:y===0?6:7):x===0?(y>=1?4:0):(y>=1?3:y===0?2:1);
      }
    }
    motion={...cue,dir};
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
    const nextAt=motion?motion.t+Math.max(motion.until??motion.next??0,(count-1)*delay):Infinity;
    if(kind!=='skill' && kind!=='die' && t>=nextAt){
      action=32;const readyCadence=ready.cadence[action+dir];
      frame=Math.floor((t-nextAt)/readyCadence.intervalMs)%readyCadence.count;
    }
    return actor.draw({action,dir,frame,...position,scale:.5})===true;
  }
  return {refresh,onCue,draw,reset(){generation++;request?.abort();request=null;signature='';pending=null;motion=null;discard();},destroy(){if(destroyed)return;destroyed=true;generation++;request?.abort();request=null;discard();}};
}
