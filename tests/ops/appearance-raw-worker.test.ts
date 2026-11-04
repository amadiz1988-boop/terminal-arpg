import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import { chromium } from 'playwright';
import { rawBrowserStore } from './fixtures/appearance-raw-browser-case.mjs';

it('real module Worker transfers a cached raster; palette updates pixels and frame leases remain in one ledger', async () => {
  const store=rawBrowserStore(),server=createServer((req,res)=>{
    const path=new URL(req.url!,'http://local').pathname;
    if(path==='/'){res.setHeader('content-type','text/html');res.end('<canvas id="scene" width="390" height="844"></canvas>');return;}
    if(path.startsWith('/appearance/')){const row=store.files.get(path.slice(12));if(row){const br=brotliCompressSync(row.bytes);res.writeHead(200,{'content-type':'application/octet-stream','content-encoding':'br','content-length':br.length});res.end(br);return;}}
    if(/^\/appearance-[a-z-]+\.mjs$/.test(path)){try{res.setHeader('content-type','text/javascript');res.end(readFileSync(new URL('../../ops/ro-stack/dashboard'+path,import.meta.url)));return;}catch{}}
    res.writeHead(404);res.end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});
    await page.goto(`http://127.0.0.1:${(server.address() as {port:number}).port}/`);
    await page.addScriptTag({type:'module',content:"import * as api from '/appearance-raw-loader.mjs'; window.rawAPI=api;"});
    await page.waitForFunction(()=>Boolean((window as unknown as {rawAPI:typeof import('../../ops/ro-stack/dashboard/appearance-raw-loader.mjs')}).rawAPI));
    const result=await page.evaluate(async ({parts,rootRel})=>{
      const {createRawAppearanceLoader,createRawAppearanceScene}=(window as unknown as {rawAPI:typeof import('../../ops/ro-stack/dashboard/appearance-raw-loader.mjs')}).rawAPI;
      let workerCount=0;const NativeWorker=window.Worker;
      window.Worker=class extends NativeWorker{constructor(url:string|URL,options?:WorkerOptions){workerCount++;super(url,options);}};
      const loader=createRawAppearanceLoader({rootUrl:new URL('/appearance/'+rootRel,location.href).href});
      const canvas=document.querySelector('canvas')!,controller=createRawAppearanceScene({loader,canvas});
      try {
        const options={parts:[parts[0]],appearanceHash:'a'.repeat(16),action:'ATTACK1',dir:0,frame:0};
        const cold=performance.now();await controller.update(options);const coldMs=performance.now()-cold;
        controller.draw({x:50,y:50});const pixel=Array.from(canvas.getContext('2d')!.getImageData(92,54,1,1).data);
        const a=await loader.snapshot(),hot=performance.now();await controller.update(options);const hotMs=performance.now()-hot,b=await loader.snapshot();
        const colored={...options,parts:[{...parts[0],need:{...parts[0].need,color:1}}]};
        await controller.update(colored);await loader.readyPalettes();await controller.update(colored);controller.draw({x:50,y:50});
        const palettePixel=Array.from(canvas.getContext('2d')!.getImageData(92,54,1,1).data);
        const times=[];for(let i=0;i<100;i++){const t=performance.now();controller.draw({x:50,y:50});times.push(performance.now()-t);}
        const screen=[];for(let i=0;i<100;i++){const t=performance.now();for(let j=0;j<4;j++)controller.draw({x:50+j*60,y:50});screen.push(performance.now()-t);}
        const layered=await loader.scene({...options,parts}),layersDrawable=layered.commands.every((c:{image:unknown})=>c.image instanceof ImageBitmap),roles=layered.commands.map((c:{role:string})=>c.role);await loader.release(layered);
        let missingError='';try{await controller.update({...options,parts:[{role:'body',need:{kind:'body',job:'absent',sex:'male'}}]});}catch(error){missingError=error instanceof Error?error.message:String(error);}controller.draw();
        const missingAlpha=canvas.getContext('2d')!.getImageData(92,54,1,1).data[3];
        await controller.destroy();const end=await loader.snapshot();
        times.sort((a,b)=>a-b);screen.sort((a,b)=>a-b);
        return {workerCount,pixel,palettePixel,layersDrawable,roles,missingError,missingAlpha,coldMs,hotMs,hits:b.hits-a.hits,steadyBytes:b.totalBytes-a.totalBytes,total:end.totalBytes,budget:end.budgetBytes,p95:times[94],screenP95:screen[94],conversions:end.conversions};
      }finally{await controller.destroy();loader.dispose();}
    },{parts:store.parts,rootRel:store.rootRel});
    process.stdout.write('RAW_BROWSER_BENCH '+JSON.stringify(result)+'\n');
    expect(result.workerCount).toBe(1);expect(result.pixel).toEqual([11,22,33,255]);expect(result.palettePixel).toEqual([199,22,33,255]);
    expect(result.layersDrawable).toBe(true);expect(result.roles).toEqual(['robe','body','hair','headMid','headTop','weapon','weapon_trail','headBottom','shield']);
    expect(result.missingError).not.toBe('');expect(result.missingAlpha).toBe(0);
    expect(result.hits).toBe(1);expect(result.steadyBytes).toBe(0);expect(result.total).toBeLessThanOrEqual(result.budget);expect(result.conversions).toBe(2);
    expect(result.p95).toBeLessThanOrEqual(1);expect(result.screenP95).toBeLessThanOrEqual(4);
  } finally {await browser?.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
},60000);
it('real Worker actor draws the transferred composite with no worker message per frame; eviction is one release message', async () => {
  const store=rawBrowserStore(),server=createServer((req,res)=>{
    const path=new URL(req.url!,'http://local').pathname;
    if(path==='/'){res.setHeader('content-type','text/html');res.end('<canvas id="scene" width="390" height="844"></canvas>');return;}
    if(path.startsWith('/appearance/')){const row=store.files.get(path.slice(12));if(row){const br=brotliCompressSync(row.bytes);res.writeHead(200,{'content-type':'application/octet-stream','content-encoding':'br','content-length':br.length});res.end(br);return;}}
    if(/^\/appearance-[a-z-]+\.mjs$/.test(path)){try{res.setHeader('content-type','text/javascript');res.end(readFileSync(new URL('../../ops/ro-stack/dashboard'+path,import.meta.url)));return;}catch{}}
    res.writeHead(404);res.end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});
    await page.goto(`http://127.0.0.1:${(server.address() as {port:number}).port}/`);
    await page.addScriptTag({type:'module',content:"import * as api from '/appearance-raw-loader.mjs'; window.rawAPI=api;"});
    await page.waitForFunction(()=>Boolean((window as unknown as {rawAPI:typeof import('../../ops/ro-stack/dashboard/appearance-raw-loader.mjs')}).rawAPI));
    const result=await page.evaluate(async ({parts,rootRel})=>{
      const {createRawAppearanceLoader,createRawAppearanceActor}=(window as unknown as {rawAPI:typeof import('../../ops/ro-stack/dashboard/appearance-raw-loader.mjs')}).rawAPI;
      const methods:string[]=[],NativeWorker=window.Worker;
      window.Worker=class extends NativeWorker{postMessage(message:{method:string}){methods.push(message.method);super.postMessage(message);}};
      const loader=createRawAppearanceLoader({rootUrl:new URL('/appearance/'+rootRel,location.href).href});
      const canvas=document.querySelector('canvas')!,ctx=canvas.getContext('2d',{willReadFrequently:true})!;
      const actor=createRawAppearanceActor({loader,ctx,parts:[parts[0]],appearanceHash:'a'.repeat(16),maxActions:1});
      try {
        actor.update({action:'ATTACK1',dir:0,frame:0});await actor.settled();const filled=methods.length;
        for(let n=0;n<30;n++){ctx.clearRect(0,0,390,844);actor.update({action:'ATTACK1',dir:0,frame:n%2});actor.draw({x:50,y:50});}
        const perFrame=methods.length-filled;
        // Frame 1 arrived in a prefetch batch: its bitmap survived the one-message transfer.
        ctx.clearRect(0,0,390,844);const batchedHit=actor.update({action:'ATTACK1',dir:0,frame:1}).hit;actor.draw({x:50,y:50});let batchedAlpha=0;const batchedPixels=ctx.getImageData(0,0,390,844).data;for(let i=3;i<batchedPixels.length;i+=4)if(batchedPixels[i])batchedAlpha++;
        ctx.clearRect(0,0,390,844);actor.update({action:'ATTACK1',dir:0,frame:0});actor.draw({x:50,y:50});
        const pixel=Array.from(ctx.getImageData(92,54,1,1).data);
        const switched=actor.update({action:'HURT',dir:0,frame:0}),held=actor.draw({x:50,y:50});
        await actor.settled();const after=actor.update({action:'HURT',dir:0,frame:0});await new Promise(resolve=>requestIdleCallback(resolve));const ledger=await loader.snapshot();
        return {methods,filled,perFrame,batchedHit,batchedAlpha,pixel,switchedHit:switched.hit,held,afterHit:after.hit,count:after.count,total:ledger.totalBytes,budget:ledger.budgetBytes,releases:methods.filter(m=>m==='release').length,batches:methods.filter(m=>m==='releaseMany').length};
      }finally{await actor.destroy();loader.dispose();window.Worker=NativeWorker;}
    },{parts:store.parts,rootRel:store.rootRel});
    expect(result.perFrame).toBe(0);expect(result.pixel).toEqual([11,22,33,255]);
    expect(result.batchedHit).toBe(true);expect(result.batchedAlpha).toBeGreaterThan(0);
    expect(result.methods.filter(m=>m==='scene')).toEqual([]);
    expect(result.switchedHit).toBe(false);expect(result.held).toBe(true);expect(result.afterHit).toBe(true);expect(result.count).toBe(2);
    // Two-frame action, cap 1: the off-screen frame goes in one batch, the on-screen one when it is replaced.
    expect(result.batches).toBe(2);expect(result.releases).toBe(0);expect(result.total).toBeLessThanOrEqual(result.budget);
  } finally {await browser?.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
},60000);
