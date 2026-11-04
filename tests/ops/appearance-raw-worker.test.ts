import { expect,it } from 'vitest';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import { chromium } from 'playwright';
import { rawBrowserStore } from './fixtures/appearance-raw-browser-case.mjs';
import { decodeAct,decodeSpr } from '../../scripts/lib/ro-client-image.mjs';

// Exact modules in the browser import graph; never an arbitrary source route.
const modules=new Set(['appearance-raw-loader.mjs','appearance-raw-worker.mjs','appearance-raw-runtime.mjs','appearance-raw-program.mjs','appearance-raw-schema.mjs','appearance-raw-binary.mjs','appearance-paperdoll.mjs','appearance-loader.mjs','appearance-pack.mjs']);
it('real Worker prepares all fixture actions directions frames, pixels equal independent reference, 100 switches use zero RPC or postTask',async()=>{
  const store=rawBrowserStore({bodyBinary:{varied:true}}),server=createServer((req,res)=>{
    const path=new URL(req.url!,'http://local').pathname;
    if(path==='/'){res.setHeader('content-type','text/html');res.end('<canvas width="256" height="256"></canvas>');return;}
    if(path.startsWith('/appearance/')){const row=store.files.get(path.slice(12));if(row){const bytes=brotliCompressSync(row.bytes);res.writeHead(200,{'content-type':'application/octet-stream','content-encoding':'br','content-length':bytes.length});res.end(bytes);return;}}
    if(modules.has(path.slice(1))){res.setHeader('content-type','text/javascript');res.end(readFileSync(new URL('../../ops/ro-stack/dashboard'+path,import.meta.url)));return;}
    res.writeHead(404);res.end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
  try{
    browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(30000);
    await page.goto(`http://127.0.0.1:${(server.address() as {port:number}).port}/`);
    await page.addScriptTag({type:'module',content:"import * as api from '/appearance-raw-loader.mjs';window.rawAPI=api;"});
    await page.waitForFunction(()=>Boolean((window as unknown as {rawAPI:unknown}).rawAPI));
    const oracle={body:decodeAct(store.body.act),head:decodeAct(store.head.act),sprites:decodeSpr(store.body.spr).frames.map(f=>({width:f.width,height:f.height,rgba:[...f.rgba]})),headSprites:decodeSpr(store.head.spr).frames.map(f=>({width:f.width,height:f.height,rgba:[...f.rgba]}))};
    const result=await page.evaluate(async({parts,rootRel,oracle})=>{
      const api=(window as unknown as {rawAPI:typeof import('../../ops/ro-stack/dashboard/appearance-raw-loader.mjs')}).rawAPI;
      const methods:string[]=[],NativeWorker=window.Worker;let tasks=0;
      const scheduler=(globalThis as unknown as {scheduler?:{postTask:(...args:unknown[])=>unknown}}).scheduler,oldPostTask=scheduler?.postTask;
      if(scheduler&&oldPostTask)scheduler.postTask=function(...args:unknown[]){tasks++;return oldPostTask.apply(this,args);};
      window.Worker=class extends NativeWorker{postMessage(message:{method:string}){methods.push(message.method);super.postMessage(message);}};
      const loader=api.createRawAppearanceLoader({rootUrl:new URL('/appearance/'+rootRel,location.href).href,autoCollect:false});
      const canvas=document.querySelector('canvas')!,ctx=canvas.getContext('2d',{willReadFrequently:true})!,reference=document.createElement('canvas');reference.width=reference.height=256;const ref=reference.getContext('2d',{willReadFrequently:true})!;
      const actor=api.createRawAppearanceActor({loader,ctx});
      const images=(frames:typeof oracle.sprites)=>frames.map(f=>{const c=document.createElement('canvas');c.width=f.width;c.height=f.height;c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(f.rgba),f.width,f.height),0,0);return c;});
      const sprites=images(oracle.sprites),headSprites=images(oracle.headSprites),isHead=(role:string)=>['hair','headMid','headTop','headBottom'].includes(role);
      const tint=document.createElement('canvas'),referenceCells=new Map<string,ImageBitmap>();
      // Transparent guards ensure both independent cells and atlas pages use the
      // same premultiplied ImageBitmap backend, not Canvas's opaque-source fast path.
      for(const [kind,file,source] of [['body',oracle.body,sprites],['head',oracle.head,headSprites]] as const)for(const a of file.actions)for(const f of a.frames)for(const layer of f.layers){
        const key=kind+':'+layer.spriteIndex+':'+layer.color.join(',');if(referenceCells.has(key)||!source[layer.spriteIndex])continue;
        const image=source[layer.spriteIndex];tint.width=image.width;tint.height=image.height;const t=tint.getContext('2d')!;t.drawImage(image,0,0);
        t.globalCompositeOperation='multiply';t.fillStyle=`rgb(${layer.color.slice(0,3).join(',')})`;t.fillRect(0,0,image.width,image.height);t.globalCompositeOperation='destination-in';t.drawImage(image,0,0);
        const padded=new OffscreenCanvas(image.width+2,image.height+2);padded.getContext('2d')!.drawImage(tint,1,1);referenceCells.set(key,padded.transferToImageBitmap());
      }
      let frames=0,differing=0,maxDelta=0,first='';
      // Independent reference compositor: offline ACT objects + hand-authored RBL
      // role/depth rules. No product program, cell builder or paintCommand.
      function referenceFrame(base:number,dir:number,frame:number){
        ref.clearRect(0,0,256,256);ref.imageSmoothingEnabled=false;
        const behind=dir>1&&dir<6,front=dir>=3&&dir<=5,sitting=base===16;
        const roles=behind?(front?['shield','body','hair','headMid','headTop','headBottom','robe','weapon','weapon_trail']:['shield','robe','body','hair','headMid','headTop','headBottom','weapon','weapon_trail']):['robe','body','hair','headMid','headTop','headBottom','weapon','weapon_trail','shield'];
        const rows=roles.map(role=>{const isHead=['hair','headMid','headTop','headBottom'].includes(role),file=isHead?oracle.head:oracle.body,a=file.actions[(base+dir)%file.actions.length];return {role,isHead,frame:a.frames[Math.min(frame,a.frames.length-1)]};});
        const depth:Record<string,number>={body:150,hair:300,headMid:350,headTop:450,headBottom:550,weapon:500,weapon_trail:500,shield:behind?-1:550,robe:front?(sitting?800:650):(sitting?-100:1)};
        const height=(role:string)=>{const row=rows.find(p=>p.role===role)!,layer=row.frame.layers.at(-1)!;return sprites[layer.spriteIndex].height*layer.scaleY+(role==='robe'?layer.offsetY:0);};
        if(height('robe')+(sitting?0:25)>height('body')+64)depth.robe=front?(sitting?150:251):(sitting?-450:-300);
        const commands:{role:string,layer:typeof rows[0]['frame']['layers'][0],x:number,y:number}[]=[];let ax=0,ay=0;
        for(const row of rows){const own=row.isHead?row.frame.anchors[0]:undefined;for(const layer of row.frame.layers){if(layer.spriteIndex<0||!sprites[layer.spriteIndex])continue;commands.push({role:row.role,layer,x:layer.offsetX+(own?ax-own.offsetX:0),y:layer.offsetY+(own?ay-own.offsetY:0)});}if(!row.isHead&&row.frame.anchors[0]){ax=row.frame.anchors[0].offsetX;ay=row.frame.anchors[0].offsetY;}}
        commands.sort((a,b)=>depth[a.role]-depth[b.role]);
        for(const c of commands){const l=c.layer,image=(isHead(c.role)?headSprites:sprites)[l.spriteIndex],source=referenceCells.get((isHead(c.role)?'head':'body')+':'+l.spriteIndex+':'+l.color.join(','))!;
          ref.save();ref.translate(100+c.x,100+c.y);ref.rotate(l.rotation*Math.PI/180);ref.scale(l.scaleX*(l.mirror?-1:1),l.scaleY);ref.globalAlpha=l.color[3]/255;ref.drawImage(source,1,1,image.width,image.height,-image.width/2,-image.height/2,image.width,image.height);ref.restore();
        }
      }
      try{
        const handle=await actor.prepare({parts,appearanceHash:'a'.repeat(16)});
        const baseStage=handle.current.stage;let phases=0;
        const phaseDetails:{phase:number,bad:number,max:number,first:string}[]=[];
        const compare=()=>{phases++;const info={phase:phases,bad:0,max:0,first:''};phaseDetails.push(info);for(let base=0;base<104;base+=8)for(let dir=0;dir<8;dir++){
          const count=oracle.body.actions[base+dir].frames.length;
          for(let frame=0;frame<count;frame++){
            ctx.clearRect(0,0,256,256);actor.draw({action:base,dir,frame,x:100,y:100});referenceFrame(base,dir,frame);
            const a=ctx.getImageData(0,0,256,256).data,b=ref.getImageData(0,0,256,256).data;
            for(let p=0;p<a.length;p++){const delta=Math.abs(a[p]-b[p]);maxDelta=Math.max(maxDelta,delta);info.max=Math.max(info.max,delta);if(delta){differing++;info.bad++;if(!info.first)info.first=`${base}/${dir}/${frame} byte${p} actual${a[p]} expected${b[p]}`;if(!first)first=`${base}/${dir}/${frame} byte${p} actual${a[p]} expected${b[p]}`;}}
            frames++;
          }
        }};
        compare();await actor.settled();const optimizedStage=handle.current.stage;compare();
        const before=methods.length,beforeTasks=tasks;
        for(let i=0;i<100;i++){actor.update({action:(i%13)*8,dir:i%8,frame:i%3});actor.draw({x:100,y:100});}
        const rpcDelta=methods.length-before,taskDelta=tasks-beforeTasks;
        const colored=parts.map(p=>p.role==='body'?{...p,need:{...p.need,color:1}}:p);await actor.prepare({parts:colored,appearanceHash:'b'.repeat(16)});await actor.settled();
        const paletteRevision=(await loader.prepare({parts:colored,appearanceHash:'b'.repeat(16)})).current.paletteRevision;
        const ledger=loader.snapshot();actor.destroy();loader.dispose();
        return {frames,phases,phaseDetails,baseStage,optimizedStage,differing,maxDelta,first,rpcDelta,taskDelta,paletteRevision,ledger,end:loader.snapshot(),methods};
      }finally{for(const image of referenceCells.values())image.close();actor.destroy();loader.dispose();window.Worker=NativeWorker;if(scheduler&&oldPostTask)scheduler.postTask=oldPostTask;}
    },{parts:store.parts,rootRel:store.rootRel,oracle});
    process.stdout.write('R7_WORKER '+JSON.stringify(result)+'\n');
    expect(result.baseStage).toBe('base');expect(result.optimizedStage).toBe('optimized');expect(result.frames).toBe(520);expect(result.phases).toBe(2);
    expect(result.differing,result.first).toBe(0);expect(result.maxDelta).toBe(0);expect(result.rpcDelta).toBe(0);expect(result.taskDelta).toBe(0);
    expect(result.paletteRevision).toBeGreaterThan(0);expect(result.ledger.peakBytes).toBeLessThanOrEqual(96*1048576);expect(result.end.totalBytes).toBe(0);
  }finally{await browser?.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
},120000);
