import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
const mode=process.env.ODIN_SCENE_MUTATION;
const variants={
  'scene-completion-reset':['odin-eye.js','scene = value; syncActor();','scene = value; syncScene();'],
  'scene-admission':['odin-eye.js','cue => syncDamageWindow()\n        && (!options.timeline || Date.parse(cue.occurredAt) + (timeline?.offset() ?? 0) >= damageSince)','cue => !options.scene || scene?.acceptDamageCue(cue) === true'],
  'timeline-null':['odin-eye.js','Date.parse(cue.occurredAt) + (timeline?.offset() ?? 0) >= damageSince','(timeline && Date.parse(cue.occurredAt) + (timeline.offset() ?? 0) >= damageSince)'],
  'entity-filter':['archive/self-written/odin-combat-scene.mjs','    else if (cue.entity!==heroId) return state;',''],
  'scene-dispose':['odin-eye.js','      scene?.destroy?.();',''],
  'scene-dispose-late':['odin-eye.js','value?.destroy?.();',''],
  'scene-dispose-repeat':['odin-eye.js','      if (st.destroyed) return;',''],
  skill:['archive/self-written/odin-combat-scene.mjs'," ?? (motion.action==='skill' ? monster?.actions?.attack : null)",''],
  'reverse-open':['odin-eye.js',"st.opened = true; st.closeAt = null; win.dataset.odinEye = 'open'; prepare(); syncScene(); schedule();","st.opened = true; st.closeAt = null; win.dataset.odinEye = 'open'; prepare(); schedule();"],
  'own-hit':['app.js','    presentCombatCue(next);',''],
  'double-number':['archive/self-written/odin-combat-view.mjs','// Numbers have one outlet:',"for(const hit of frame.hits)ctx.fillText(hit.text,hit.x,hit.y); // Numbers have one outlet:"],
  'damage-window':['app.js','  if (odinDamageView?.isOpen() && odinDamageView.acceptDamageCue?.(cue) === false) return;',''],
  'damage-reset':['odin-eye.js',' safe(options.clearDamage);',''],
  'own-hurt':['archive/self-written/odin-combat-scene.mjs','const motion={','if(cue.kind===\'hurt\' && cue.entity===heroId && state.mob?.entity!==mob.entity)return state; const motion={'],
  speed:['archive/self-written/odin-combat-scene.mjs','speed:cue.speed,',''],
  'speed-view':['archive/self-written/odin-combat-view.mjs','speed:motion.speed,',''],
  'speed-shell':['odin-eye.js','speed || Math.max(25, Number(body.delay) || 100)','Math.max(25, Number(body.delay) || 100)'],
  subscription:['archive/self-written/odin-combat-view.mjs','unsubscribe=timeline.subscribe(onCue);','unsubscribe=() => {};'],
  occurrence:['combat-timeline.mjs','const T0 = local + delayMs;','const T0 = receivedAt + delayMs;'],
  age:['archive/self-written/odin-combat-view.mjs','start:motion.t','start:t'],
  hero:['archive/self-written/odin-combat-view.mjs','else drawHero?.(ctx,t,','else false && drawHero?.(ctx,t,'],
  bridge:['odin-eye.js','scene?.draw(ctx, t, hero,','scene?.draw(ctx, t, null,'],
  attack:['app.js','equipment: characterShowcase.equipment }, action)','equipment: characterShowcase.equipment }, \'stand\')'],
  frame:['odin-eye.js','Math.floor(age /','Math.floor(0 /'],
  anchor:['odin-eye.js','h.anchor(asset, body, dir, layerFrame, frame)','h.anchor(asset, body, dir, 0, 0)'],
  prepare:['odin-eye.js','Promise.resolve(safe(options.prepareHero)).then(() => { st.heroAt = -1e9; }).catch(() => {});','Promise.resolve(null);'],
  closing:['archive/self-written/odin-combat-view.mjs','unsubscribe?.();unsubscribe=null;','unsubscribe=null;'],
  metadata:['combat-timeline.mjs','cue.occurredAt = event.occurredAt ?? new Date(event.atMs).toISOString();','cue.occurredAt = undefined;'],
  app:['app.js','return module.createOdinCombatView({ timeline: log.timeline,','return null; return module.createOdinCombatView({ timeline: log.timeline,'],
  mount:['app.js','globalThis.roOdinEye?.mount({','false && globalThis.roOdinEye?.mount({'],
  body:['odin-eye.js','if (!bodyImg || !hairImg) { unavailable(ctx); return; }','if (!hairImg) { unavailable(ctx); return; }'],
  hair:['odin-eye.js','if (!bodyImg || !hairImg) { unavailable(ctx); return; }','if (!bodyImg) { unavailable(ctx); return; }'],
};
const variant=variants[mode];
if(!variant)throw new Error('MUTATION_TOOL_ERROR unknown mode');
let applied=false;
function transform(source,url) {
  if(!String(url).replaceAll('\\','/').endsWith('/'+variant[0]))return source;
  if(!source.includes(variant[1]))throw new Error('MUTATION_TOOL_ERROR anchor absent: '+mode);
  applied=true;return source.replace(variant[1],variant[2]);
}
registerHooks({load(url,context,nextLoad){const result=nextLoad(url,context);if(result.format==='module' && result.source)return {...result,source:transform(String(result.source),url)};return result;}});
// Classic scripts remain classic scripts in their browser DOM VM, never ESM side effects.
const read=fs.readFileSync;
fs.readFileSync=function(path,...args){const value=read.call(this,path,...args);return typeof value==='string'?transform(value,path):value;};
syncBuiltinESMExports();
process.on('exit',() => {if(!applied){console.error('MUTATION_TOOL_ERROR not applied');process.exitCode=2;}});
