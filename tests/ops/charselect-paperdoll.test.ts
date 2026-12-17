import {expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {PLAYER_PAGE_FILES, readPlayerPage} from '../../scripts/lib/player-page-source.mjs';
import {runSelectionCase, runSessionProjection, runColdGameplayShowcaseCase} from '../../scripts/lib/charselect-paperdoll-case.mjs';

for(const sample of [
  {job:12,sex:1,headTop:872}, {job:12,sex:0,headTop:40},
  {job:0,sex:1,headTop:0}, {job:0,sex:0,headTop:0}, {job:1,sex:1,headTop:872},
  {job:12,sex:1,headTop:872,staleEquipment:true},
]) it(`public selection API -> DOM -> canvas ${JSON.stringify(sample)}`,async()=>{await runSelectionCase(undefined,sample);});

it('cold gameplay initializes its legacy manifest independently of selection',async()=>{await runColdGameplayShowcaseCase();});
it('unconfigured A0 root is visibly unavailable, never a substitute novice',async()=>{await runSelectionCase(undefined,{appearanceEnabled:false});});

it('entry API projects saved class and all saved appearance fields, not cached account or targetJob',async()=>{await runSessionProjection();});
it('entry API retains pushed effective look separately from saved gameplay class',async()=>{
  await runSessionProjection({effectiveLook:{job:1,hair:1,weapon:0,shield:0,headBottom:0,headTop:40,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0}});
});

for(const mutation of ['baseline','oldJob','noAnchor']) it(`registerHooks public selection ${mutation}`,()=>{
  const fixture=new URL('../../scripts/lib/charselect-paperdoll-case.mjs',import.meta.url).href;
  // G8L-211 M 包：掛勾的是「錨點第一次出現的那個頁面檔」（以前整頁只有 app.js），其餘頁面檔照 PLAYER_PAGE_FILES 順序串回整頁
  const file=PLAYER_PAGE_FILES.find(name=>mutation==='oldJob'?readPlayerPage([name]).includes('look: character.look'):name==='app.js');
  const script=`
    import assert from 'node:assert/strict';
    import {registerHooks} from 'node:module';
    import {readFileSync} from 'node:fs';
    const appUrl=new URL('../../ops/ro-stack/dashboard/${file}',${JSON.stringify(fixture)}).href;
    const appearanceUrl=new URL('../../ops/ro-stack/dashboard/appearance-paperdoll.mjs',${JSON.stringify(fixture)}).href;
    const mutation=${JSON.stringify(mutation)};
    registerHooks({load(url,context,next){const result=next(url,context);if(url===appUrl){let source=String(result.source);if(mutation==='oldJob'){const anchor='look: character.look';assert(source.includes(anchor),'MUTATION_ANCHOR_NOT_FOUND');source=source.replace(anchor,'look: {...character.look, job: character.classId}');console.log('MUTATION_APPLIED');}return {...result,format:'module',source:'export default '+JSON.stringify(source)};}if(url===appearanceUrl&&mutation==='noAnchor'){const anchor='target[0] - own[0]';assert(String(result.source).includes(anchor),'MUTATION_ANCHOR_NOT_FOUND');result.source=String(result.source).replace(anchor,'0').replace('target[1] - own[1]','0');console.log('MUTATION_APPLIED');}return result;}});
    const {default:hooked}=await import(appUrl);
    const source=${JSON.stringify(PLAYER_PAGE_FILES)}.map(name=>name===${JSON.stringify(file)}?hooked:readFileSync(new URL('../../ops/ro-stack/dashboard/'+name,${JSON.stringify(fixture)}),'utf8')).join('\\n');
    const {runSelectionCase}=await import(${JSON.stringify(fixture)});
    await runSelectionCase(source);
    console.log('SELECTION_PUBLIC_PASS');
  `;
  const child=spawnSync(process.execPath,['--max-old-space-size=512','--input-type=module','-e',script],{encoding:'utf8',timeout:30000});
  expect(child.error).toBeUndefined();expect(child.signal).toBeNull();
  expect(child.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|MUTATION_ANCHOR_NOT_FOUND/);
  if(mutation==='baseline'){expect(child.status,child.stderr).toBe(0);expect(child.stdout).toContain('SELECTION_PUBLIC_PASS');}
  else {expect(child.stdout).toContain('MUTATION_APPLIED');expect(child.status).toBe(1);expect(child.stderr).toContain('AssertionError');}
},30000);
