// Actual headless Edge Browser, source service-entry UI, isolated probe replay only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {createFixture} from './world-tree-service-switch-browser-fixture.mjs';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const args=Object.fromEntries(Array.from({length:(process.argv.length-2)/2},(_,i)=>[process.argv[i*2+2],process.argv[i*2+3]]));
for(const key of ['--output','--before','--after','--baseline-session'])assert.ok(args[key],`${key} required`);
const out=path.resolve(args['--output']);assert.ok(!out.toLowerCase().includes('ghost-island-production'));mkdirSync(out,{recursive:true});
const kinds={MERCHANT:'商店',REFINE:'精煉',KAFRA:'倉庫',CARD_SYNTHESIS:'卡片合成'},results=[];
const browser=await chromium.launch({headless:true,channel:'msedge'});
try{
  for(const viewport of [{width:1440,height:900},{width:390,height:844}])for(const version of args['--rapid-only']?['after']:['before','after']){
    const fixture=await createFixture({probeFile:args[`--${version}`],version,baselineSession:args['--baseline-session'],cooldownMs:version==='before'?8000:750});
    const context=await browser.newContext({viewport});const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    try{
      await page.goto(fixture.url);await page.waitForFunction(()=>window.fixtureReady===true);
      const scenarios=args['--rapid-only']?Object.entries(kinds).slice(0,3).map(([kind,label],index)=>({kind,label,burst:[1,5,10][index]})):
        Object.entries(kinds).map(([kind,label])=>({kind,label,burst:1}));
      for(const {kind,label,burst}of scenarios){
        if(fixture.metrics.activations)await page.waitForTimeout(version==='before'?8000:750);
        const button=page.getByRole('button',{name:label,exact:true});
        if(burst===1)await button.click();else await button.evaluate((el,count)=>{for(let i=0;i<count;i++)el.click();},burst);
        await page.locator(`#${kind.toLowerCase()} [data-ready="true"]`).waitFor();
        assert.equal(await button.isEnabled(),true);
        const row=await page.evaluate(()=>window.fixtureResults.at(-1));
        assert.equal(row.kind,kind);assert.equal(row.receipt.ready,true);
        if(version==='after'){assert.deepEqual([row.receipt.x,row.receipt.y],[10,10]);assert.equal(row.receipt.travelMode,'HUB_DIRECT');}
        results.push({viewport,version,burst,...row,evidence:kind==='CARD_SYNTHESIS'?'WEB_SOURCE_SEAM_ONLY':'EXTRACTED_NATIVE_OFFLINE_PROBE_REPLAY'});
      }
      assert.equal(fixture.metrics.activations,scenarios.length);assert.equal(fixture.metrics.posts.length,scenarios.length);
      if(version==='after'){assert.equal(fixture.metrics.walks,0);assert.deepEqual(fixture.metrics.position,[10,10]);}
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      assert.deepEqual(errors,[]);
      await page.screenshot({path:path.join(out,`${viewport.width}-${version}.png`),fullPage:true});
    }finally{await context.close();await fixture.close();}
  }
  writeFileSync(path.join(out,'result.json'),JSON.stringify({result:'PASS',layer:'ISOLATED_BROWSER_FIXTURE',results,productionTouched:false,liveLatency:'NOT_MEASURED'},null,2));
  console.log(JSON.stringify({result:'PASS',steps:results.length,output:out,results:results.map(({viewport,version,kind,ms})=>({width:viewport.width,version,kind,ms}))}));
}finally{await browser.close();}
