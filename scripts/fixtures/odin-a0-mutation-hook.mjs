import { registerHooks } from 'node:module';
const mode=process.env.ODIN_A0_MUTATION;
registerHooks({load(url,context,nextLoad){
  const result=nextLoad(url,context);
  if(!url.endsWith('/odin-combat-view.mjs'))return result;
  const source=String(result.source),before=mode==='cue'?'    hero?.onCue(cue,Number(actor.heroId));':mode==='fallback'?'if(!painted)drawHero?.':'',after=mode==='cue'?'':mode==='fallback'?'if(false)drawHero?.':'';
  if(!before || !source.includes(before))throw Error('MUTATION_TOOL_ERROR: missing A0 anchor');
  return {...result,source:source.replace(before,after)};
}});
