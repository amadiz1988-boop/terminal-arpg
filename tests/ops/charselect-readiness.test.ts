import {expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {PLAYER_PAGE_FILES, readPlayerPage} from '../../scripts/lib/player-page-source.mjs';
import {runMountFailureCase, runDeferredResolverCase} from '../../scripts/lib/charselect-readiness-case.mjs';

for(const scenario of ['no-root-link','root-404','root-reject','root-invalid-json','body-shard-404','body-shard-reject','body-shard-invalid-json','body-entry-missing','body-object-404','body-object-reject','hidden-root-404']) {
  it(`public selection with real A0 loader: ${scenario}`,async()=>{await runMountFailureCase(scenario);},30000);
}

it('cold gameplay recovers when the real resolver completes after manifest/state',async()=>{await runDeferredResolverCase();},30000);

for(const mutation of ['baseline','noFailureNotice','noResolverRecovery']) it(`registerHooks readiness ${mutation}`,()=>{
  const fixture=new URL('../../scripts/lib/charselect-readiness-case.mjs',import.meta.url).href;
  // G8L-211 M 包：掛勾的是「錨點第一次出現的那個頁面檔」（以前整頁只有 app.js），其餘頁面檔照 PLAYER_PAGE_FILES 順序串回整頁
  const file=PLAYER_PAGE_FILES.find(name=>mutation==='noResolverRecovery'?readPlayerPage([name]).includes('if (characterShowcase.character) await preloadCharacterShowcase();'):name==='app.js');
  const script=`
    import assert from 'node:assert/strict';
    import {registerHooks} from 'node:module';
    import {readFileSync} from 'node:fs';
    const mutation=${JSON.stringify(mutation)};
    const appUrl=new URL('../../ops/ro-stack/dashboard/${file}',${JSON.stringify(fixture)}).href;
    const appearanceUrl=new URL('../../ops/ro-stack/dashboard/appearance-paperdoll.mjs',${JSON.stringify(fixture)}).href;
    registerHooks({load(url,context,next){const result=next(url,context);let source=String(result.source);
      if(url===appearanceUrl&&mutation==='noFailureNotice'){
        const anchor='notice.textContent = unavailableMessage;';assert(source.includes(anchor),'MUTATION_ANCHOR_NOT_FOUND');
        source=source.replace(anchor,'');console.log('MUTATION_APPLIED');return {...result,source};
      }
      if(url===appUrl){
        if(mutation==='noResolverRecovery'){
          const anchor='if (characterShowcase.character) await preloadCharacterShowcase();';assert(source.includes(anchor),'MUTATION_ANCHOR_NOT_FOUND');
          source=source.replace(anchor,'');console.log('MUTATION_APPLIED');
        }
        return {...result,format:'module',source:'export default '+JSON.stringify(source)};
      }
      return result;
    }});
    const {default:hooked}=await import(appUrl);
    const source=${JSON.stringify(PLAYER_PAGE_FILES)}.map(name=>name===${JSON.stringify(file)}?hooked:readFileSync(new URL('../../ops/ro-stack/dashboard/'+name,${JSON.stringify(fixture)}),'utf8')).join('\\n');
    const {runMountFailureCase,runDeferredResolverCase}=await import(${JSON.stringify(fixture)});
    if(mutation!=='noResolverRecovery')await runMountFailureCase('body-object-404',source);
    if(mutation!=='noFailureNotice')await runDeferredResolverCase(source);
    console.log('READINESS_PUBLIC_PASS');
  `;
  const child=spawnSync(process.execPath,['--max-old-space-size=512','--input-type=module','-e',script],{encoding:'utf8',timeout:30000});
  expect(child.error).toBeUndefined();expect(child.signal).toBeNull();
  expect(child.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|MUTATION_ANCHOR_NOT_FOUND/);
  if(mutation==='baseline'){expect(child.status,child.stderr).toBe(0);expect(child.stdout).toContain('READINESS_PUBLIC_PASS');}
  else {expect(child.stdout).toContain('MUTATION_APPLIED');expect(child.status).toBe(1);expect(child.stderr).toContain('AssertionError');}
},30000);
