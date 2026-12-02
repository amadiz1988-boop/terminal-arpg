// G8L-211 S11-B: the real view, store, session and combat timeline around a recording canvas. Time is injected; no browser or timer.
import { createOdinCombatView } from '../../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs';
import '../../ops/ro-stack/dashboard/archive/self-written/odin-ground.js'; // The page's classic script, before the eye; going without it has its own test.
import '../../ops/ro-stack/dashboard/odin-skill-tables.generated.js'; // The page has it from the first open frame; here it is simply there, the delay has its own test.
import { createCombatTimeline } from '../../ops/ro-stack/dashboard/combat-timeline.mjs';
import { createSightSession, createTimeline } from '../../ops/ro-stack/dashboard/rift-viewer/rift-core.js';
import { item } from './g285-combat-frame.mjs';

export const SELF = 20, MOB = 110000123, LOOK = [0,0,0,0,0,0,0,0,0,0,0,0];
export const STAGE = {pxPerCell:17.5,feet:18};
const ORIGIN = {ox:18,oy:30};
// sx = action*1000 + direction*100 + frame, so one number reads back what was picked.
const ACTIONS = {stand:[0,4,100],move:[1,2,25],attack:[2,3,25],hurt:[3,2,100],die:[4,3,25]};
export const ATLAS = {monsters:{1002:{file:'poring.png',actions:Object.fromEntries(Object.entries(ACTIONS).map(([name,[base,count,delay]]) => [name,{
  delayMs:Array(8).fill(delay),rects:Array.from({length:8},(_,dir) => Array.from({length:count},(_,f) => [base*1000+dir*100+f,0,37,36,ORIGIN.ox,ORIGIN.oy]))}]))}}};
const decode = sx => ({action:Object.keys(ACTIONS)[Math.floor(sx/1000)],dir:Math.floor(sx%1000/100),frame:sx%100});

export const self = (extra = {}) => ({id:SELF,kd:'pc',cls:0,x:100,y:100,dir:0,st:0,spd:150,opt:0,lv:1,look:LOOK,src:'sight',...extra});
export const mob = (id = MOB, extra = {}) => ({e:'in',id,at:1000,kd:'mob',cls:1002,x:103,y:100,dir:0,st:0,spd:150,opt:0,lv:1,look:LOOK,src:'sight',nm:'Poring',...extra});
export const pc = (id, extra = {}) => ({...mob(id),kd:'pc',cls:0,nm:'Other',...extra});

export function createWorld({monsters = ATLAS, stage = STAGE, hero = null, selfExtra = {}, loadMonsters, loadImage, sight = true, identity = () => ({charId:9,heroId:SELF,session:'s'})} = {}) {
  let local = 1000, ss = 0, serial = 0;
  const frames = [], canvases = [], records = [];
  const timeline = createTimeline({delayMs:0,serverClock:{observe(){},offset:() => 0,reset(){}}});
  const session = createSightSession({timeline});
  session.applyState({eye:{on:true}});
  session.ingest({v:1,t:'sight',cid:9,aid:SELF,epoch:'e',k:'base',ss:0,ts:1000,why:'OPEN',map:'prt_fild08',lost:0,self:self(selfExtra)},1000);
  const combat = createCombatTimeline({clock:{now:() => local,requestFrame:fn => frames.push(fn)},delayMs:0});
  const makeCanvas = (w,h) => {
    const canvas = {width:w,height:h,kind:null,getContext:() => new Proxy({},{get:(_,k) => k === 'ellipse' ? () => {canvas.kind = 'shadow';} : k === 'arc' ? () => {canvas.kind = 'marker';} : () => {},set:() => true})};
    canvases.push(canvas);
    return canvas;
  };
  const counts = {manifests:0,images:[]};
  const view = createOdinCombatView({timeline:combat,identity,now:() => local,hero,
    sight:sight ? t => session.view(t) : undefined,makeCanvas,
    loadMonsters:loadMonsters ? () => {counts.manifests += 1; return loadMonsters();} : async () => {counts.manifests += 1; return monsters;},
    loadImage:loadImage ?? (async url => {counts.images.push(url); return {monster:url};})});
  const ctx = new Proxy({globalAlpha:1,imageSmoothingEnabled:true},{get(o,k) {
    if(k === 'drawImage') return (...a) => {if(!a[0])throw new TypeError('drawImage: not an image'); records.push({a,alpha:o.globalAlpha});};
    return k in o ? o[k] : () => {};
  },set(o,k,v) {o[k] = v; return true;}});
  const heroDraws = [];
  const push = (eventType,source,at,facts) => combat.ingest({frameTs:local,receivedAt:local,
    events:[{event:item(++serial,{eventType,atMs:at,source,occurredAt:new Date(at).toISOString(),facts})}]});
  const api = {view,session,timeline,counts,canvases,records,heroDraws,
    get local() {return local;},
    ev(...ev) {session.ingest({v:1,t:'sight',cid:9,aid:SELF,epoch:'e',k:'ev',ss:++ss,ts:ev[0].at,lost:0,ev},ev[0].at);},
    punch(facts,at = local) {
      push('ATTACK_ACT',facts.skl ? 'rathena.clif.skill_damage' : 'rathena.clif.damage',at,
        {s:MOB,t:SELF,sk:'mob',tk:'pc',sc:1002,tc:0,amo:500,dmo:300,dmg:10,dmg2:0,div:1,ty:0,skl:0,lv:0,...facts});
    },
    kill(at = local,entityId = MOB) {push('MONSTER_KILL','rathena.mob.dead',at,{mobId:1002,entityId});},
    async tick(t = local) {
      local = t;
      for (let i = 0; i < 30; i += 1) await Promise.resolve();
      for (const fn of frames.splice(0)) fn(local);
      records.length = 0;
      view.draw(ctx,t,(c,_,p) => heroDraws.push({...p,order:records.length}),stage);
      return api;
    },
    mobs: () => records.filter(r => r.a[0]?.monster).map(r => {
      const [,sx,,w,h,x,y,dw,dh] = r.a, scale = dw/w;
      return {...decode(sx),x:x+ORIGIN.ox*scale,y:y+ORIGIN.oy*scale,scale,dh,h,alpha:r.alpha,index:records.indexOf(r)};
    }),
    shadows: () => records.filter(r => r.a[0]?.kind === 'shadow').map(r => {const [,x,y,w,h] = r.a; return {x:x+w/2,y:y+h/2,w,h,alpha:r.alpha,index:records.indexOf(r)};}),
    markers: () => records.filter(r => r.a[0]?.kind === 'marker').map(r => ({index:records.indexOf(r),alpha:r.alpha})),
  };
  return api;
}
