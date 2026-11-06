import { emptyOdinScene, reduceOdinScene, sampleOdinScene, monsterFrame, ODIN_STAGE } from './odin-combat-scene.mjs';

const MONSTERS='/ro/client/monster-actions/';
const fetchMonsters=async () => {const response=await fetch(`${MONSTERS}manifest.json`);if(!response.ok)throw new Error('Monster atlas unavailable');return response.json();};
const importA0=() => import('./odin-a0-combat.mjs');
const browserImage=url => new Promise((resolve,reject) => {const image=new Image();image.onload=() => resolve(image);image.onerror=reject;image.src=url;});

/** Presentation only: no RAF, timer, sight, game fetch, or classic side-effect import.
 * The shell calls draw with its clock; only createCombatTimeline dispatches cues. */
export function createOdinCombatView({timeline,identity,now=() => performance.now(),
  loadMonsters=fetchMonsters,loadImage=browserImage,clearDamage=() => {},hero=null,heroOptions,loadHero=importA0}={}) {
  // Optional A0 graph: imported on first open, captured once per open (a failure is that
  // open's null), so showcase, monsters and numbers never wait for or depend on it.
  let heroTask=Promise.resolve(hero),heroOpen=0,heroCues=null;
  let active=false,unsubscribe=null,scene=emptyOdinScene(),key='',actor=null,activeSince=Infinity;
  let manifest=null,manifestTask=null;
  const images=new Map();
  function reset() {scene=emptyOdinScene();heroCues&&=[];hero?.reset();clearDamage();}
  function openHero() {
    const serial=++heroOpen;
    heroCues=hero || !heroOptions?null:[];
    if(!heroCues)return;
    heroTask=Promise.resolve().then(loadHero).then(module => {
      hero??=module.createOdinA0Hero({now,...heroOptions});
      if(serial===heroOpen)for(const cue of heroCues)hero.onCue(cue,Number(actor?.heroId));
      return hero;
    }).catch(() => null).finally(() => {if(serial===heroOpen)heroCues=null;});
  }
  function refreshHero() {
    if(!active)return Promise.resolve(false);
    const serial=heroOpen;
    return heroTask.then(value => serial===heroOpen?value?.refresh?.():false).then(ready => ready===true,() => false);
  }
  function syncIdentity() {
    const next=identity(),signature=JSON.stringify([next?.charId,next?.session,next?.heroId]);
    if(signature!==key) {reset();key=signature;activeSince=now();if(active)void refreshHero();}
    actor=next;
    return Number(next?.charId)>0 && Number(next?.heroId)>0;
  }
  function onCue(cue) {
    if(!active || !syncIdentity())return;
    // occurredAt is server occurrence; the ONE timeline supplies the offset. Ignore
    // events that happened while closed/hidden, even if a later hit is still queued.
    if(Date.parse(cue.occurredAt)+(timeline.offset() ?? 0)<activeSince)return;
    scene=reduceOdinScene(scene,cue,Number(actor.heroId));
    if(!hero && heroCues?.push(cue)>64)heroCues.shift(); // accepted before the optional module arrived
    hero?.onCue(cue,Number(actor.heroId));
  }
  function setActive(value) {
    value=Boolean(value);
    if(active===value)return;
    active=value;
    if(!active) {heroOpen++;unsubscribe?.();unsubscribe=null;reset();activeSince=Infinity;return;}
    openHero();activeSince=now();syncIdentity();void refreshHero();
    unsubscribe=timeline.subscribe(onCue);
    if(!manifestTask)manifestTask=Promise.resolve().then(loadMonsters).then(value => {manifest=value;}).catch(() => {manifestTask=null;});
  }
  function imageFor(monster) {
    if(!monster?.file || !/^[a-z0-9_-]+\.png$/i.test(monster.file))return null;
    const url=MONSTERS+monster.file;
    if(!images.has(url)) {
      const record={image:null};images.set(url,record);
      if(images.size>8)images.delete(images.keys().next().value);
      void Promise.resolve().then(() => loadImage(url)).then(image => {record.image=image;}).catch(() => {});
    }
    return images.get(url).image;
  }
  function draw(ctx,t,drawHero) {
    if(!active || !syncIdentity())return;
    const frame=sampleOdinScene(scene,t,Number(actor.heroId)),motion=frame.heroMotion;
    // Optional A0 preparation never blocks the shell's authored showcase fallback.
    const painted=hero?.draw(ctx,t,ODIN_STAGE.hero)===true;
    if(!painted)drawHero?.(ctx,t,{action:motion.action==='attack'?'attack':'stand',start:motion.t,speed:motion.speed,duration:motion.until-motion.t,...ODIN_STAGE.hero});
    const monster=manifest?.monsters?.[frame.mob?.id],rect=monsterFrame(monster,frame.mobMotion,t),image=imageFor(monster);
    if(rect && image) {
      const [sx,sy,w,height,ox,oy]=rect;ctx.save();ctx.imageSmoothingEnabled=false;
      ctx.drawImage(image,sx,sy,w,height,ODIN_STAGE.mob.x-ox,ODIN_STAGE.mob.y-oy,w,height);ctx.restore();
    }
    // Numbers have one outlet: damage-fx-view -> roOdinEyeDamage, on the shared timeline.
    // This view owns actor motion only; never paint another copy on the scene canvas.
  }
  return {setActive,draw,updateAppearance:refreshHero,acceptDamageCue(cue) {
    return active && syncIdentity() && Date.parse(cue.occurredAt)+(timeline.offset() ?? 0)>=activeSince;
  },destroy(){setActive(false);hero?.destroy();images.clear();}};
}
