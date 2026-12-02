// G8L-211 S11-B R1: run alone by test-odin-sight-view-survivors, since every other test file has the table already: the skill table is no boot load (ROBROWSER-MAP rule 4).
// argv[2] === 'fail': the table cannot be loaded. Prints one JSON line of what it saw.
import { registerHooks } from 'node:module';
const unhandled = [];
let refused = false;
process.on('unhandledRejection', error => { unhandled.push(String(error?.message ?? error)); });
if (process.argv[2] === 'fail') registerHooks({resolve(specifier, context, next) {
  if (specifier.endsWith('odin-skill-tables.generated.js')) { refused = true; throw new Error('table unavailable'); }
  return next(specifier, context);
}});
await import('../../ops/ro-stack/dashboard/archive/self-written/odin-ground.js'); // Unrelated to the table: the page always has it by the first frame.
const {createOdinSightView} = await import('../../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
const row = base => [[base,0,1,1,0,0],[base + 1,0,1,1,0,0]];
const action = base => ({delayMs:[100],rects:[row(base)]});
const atlas = {actions:{stand:action(0), attack:action(2000)}};
let drawn = null;
const ctx = new Proxy({}, {get: (_, key) => key === 'drawImage' ? (image, sx) => { if (image.body) drawn = sx; } : () => {}, set: () => true});
const view = createOdinSightView({monsterOf: () => atlas, imageOf: () => ({body:true}), makeCanvas: () => ({getContext: () => null})});
const world = [{id:1,kd:'pc',cls:0,x:0,y:0,opacity:1,action:'idle',at:0,standAt:0,identity:{dir:0}}, {id:2,kd:'mob',cls:1002,x:3,y:0,opacity:1,action:'idle',at:0,standAt:0,identity:{dir:0}}];
const frame = t => { view.draw(ctx, t, {selfId:1, at:t, entities:world}, {pxPerCell:35, feet:18, paintHero() {}, heroShadow:false}); return Math.floor(drawn / 1000); };
const skill = t => view.onCue({kind:'motion', entity:2, t, action:'skill', skill:5, occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:9, amo:500}});
const out = {atImport:globalThis.roOdinSkillTables !== undefined};
skill(10);
out.beforeAnyFrame = globalThis.roOdinSkillTables !== undefined;
out.cueWithNoTable = frame(20);
for (let i = 0; i < 200 && !globalThis.roOdinSkillTables && !refused; i += 1) await new Promise(resolve => setTimeout(resolve, 10));
await new Promise(resolve => setTimeout(resolve, 10));
out.afterFrame = globalThis.roOdinSkillTables !== undefined;
skill(1000);
frame(1000);
out.cueWithTable = frame(1001);
out.unhandled = unhandled;
console.log(JSON.stringify(out));
