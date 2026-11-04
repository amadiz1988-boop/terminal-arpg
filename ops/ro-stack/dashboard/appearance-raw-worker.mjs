import { createRawRuntime } from './appearance-raw-runtime.mjs';
import { rawCheck as check } from './appearance-raw-schema.mjs';
import { convertRawFrame } from './appearance-raw-binary.mjs';
import { packRawCells, compileRawProgram, planRawHeadMerges, rawProgramBytes } from './appearance-raw-program.mjs';
import { paintCommand } from './appearance-paperdoll.mjs';

/** Fixed 512² pages, with an exact-size page for a single oversized cell.
 * Pixels live only in this transaction; ownership transfers to the main ledger. */
export async function buildRawAtlas(plan,ledger,options,deliver) {
  options.signal?.throwIfAborted();const known=new Set(options.knownPages??[]),base=packRawCells(plan.cells);
  let serial=0;
  function raster(packing,cells,original=plan.cells) {
    const result=[];let output,source,scratch;
    try {
      for(const page of packing.pages) {
        if(known.has(page.key))continue;
        const bytes=page.width*page.height*4,key='atlas:'+ ++serial;ledger.reserve(key,bytes);
        output=new OffscreenCanvas(page.width,page.height);const ctx=output.getContext('2d');ctx.imageSmoothingEnabled=false;
        // Conversion + source + tint + merge target are reserved before any pixel allocation.
        const max=Math.max(...page.cells.map(p=>{const c=cells[p.index];return c.commands?Math.max(...c.commands.map(r=>original[r.cell].width*original[r.cell].height*4)):c.width*c.height*4;}));
        const temp='surface:'+serial;ledger.reserve(temp,max*4);
        try {
          source=new OffscreenCanvas(1,1);scratch=new OffscreenCanvas(1,1);
          const paint=(c,cell)=>{
            const sprite=convertRawFrame(cell.spr,cell.index,cell.palette);source.width=sprite.width;source.height=sprite.height;
            source.getContext('2d').putImageData(new ImageData(sprite.rgba,sprite.width,sprite.height),0,0);
            paintCommand(ctx,{...c,sprite,image:source,color:[...cell.color.slice(0,3),255]},()=>scratch);
          };
          for(const p of page.cells) {
            const cell=cells[p.index];ctx.save();ctx.beginPath();ctx.rect(p.x,p.y,cell.width,cell.height);ctx.clip();
            if(cell.commands){ctx.translate(p.x-cell.left,p.y-cell.top);for(const c of cell.commands){const originalCell=original[c.cell];
              // Retain authored transforms rather than decompose a mirrored matrix.
              const sprite=convertRawFrame(originalCell.spr,originalCell.index,originalCell.palette);source.width=sprite.width;source.height=sprite.height;source.getContext('2d').putImageData(new ImageData(sprite.rgba,sprite.width,sprite.height),0,0);
              ctx.save();ctx.transform(c.a,c.b,c.c,c.d,c.x,c.y);paintCommand(ctx,{x:0,y:0,rotation:0,scaleX:1,scaleY:1,mirror:false,color:originalCell.color,sprite,image:source},()=>scratch);ctx.restore();
            }} else paint({x:p.x+cell.width/2,y:p.y+cell.height/2,rotation:0,scaleX:1,scaleY:1,mirror:false},cell);
            ctx.restore();
          }
          const image=output.transferToImageBitmap();result.push({key:page.key,image,width:page.width,height:page.height,bytes});
        }finally{if(source)source.width=source.height=0;if(scratch)scratch.width=scratch.height=0;ledger.remove(temp);}
        output.width=output.height=0;output=null;
      }
      return result;
    }catch(error){for(const p of result)p.image.close();throw error;}finally{if(output)output.width=output.height=0;}
  }
  const pageKeys=base.pages.map(p=>p.key),program=compileRawProgram(plan,base.placements);
  ledger.reserve('base-program',rawProgramBytes(program));
  let pages=raster(base,plan.cells);
  try{await deliver({stage:'base',pageKeys,pages,program,skippedLayers:plan.skippedLayers});}catch(error){for(const p of pages)p.image.close();throw error;}
  // Base is usable before the optional optimization. Never cross a non-head row.
  options.signal?.throwIfAborted();if(options.mergeHeads===false)return;
  const merged=planRawHeadMerges(plan,options.appearanceHash);
  if(!merged.mergedCells.length)return;
  const packed=packRawCells(merged.mergedCells),bytes=packed.pages.reduce((n,p)=>n+p.width*p.height*4,0);
  if(bytes>6*1048576||ledger.snapshot().totalBytes+bytes+rawProgramBytes(program)>ledger.snapshot().budgetBytes)return;
  const placements=[...base.placements,...packed.placements.map(p=>({...p,page:p.page+base.pages.length}))];
  const optimized=compileRawProgram(merged,placements);ledger.reserve('optimized-program',rawProgramBytes(optimized));
  pages=raster(packed,merged.mergedCells);
  try{await deliver({stage:'optimized',pageKeys:[...pageKeys,...packed.pages.map(p=>p.key)],pages,program:optimized,skippedLayers:plan.skippedLayers});}
  catch(error){for(const p of pages)p.image.close();throw error;}
}

// Concurrent file preparations: no global chain may await a PAL or another look.
if(typeof self!=='undefined'&&typeof self.postMessage==='function'&&typeof document==='undefined') {
  let runtime;const jobs=new Map();
  self.onmessage=async({data})=>{
    const {id,method,args}=data;let job;
    try {
      check(Number.isSafeInteger(id),'RPC id');
      if(method==='init'){check(!runtime,'worker already initialized');runtime=createRawRuntime({...args,buildAtlas:buildRawAtlas});self.postMessage({id,value:true});return;}
      if(method==='cancel'){
        const active=jobs.get(id);active?.controller.abort(Error('APPEARANCE_BUILD_TIMEOUT'));
        // No ACK until runtime finally has released downloads and temporary pixels.
        if(active)await active.task.catch(()=>{});
        self.postMessage({id,cancelled:true});return;
      }
      check(runtime&&['buildLook','snapshot','readyPalettes','dispose'].includes(method),'RPC method');
      let value;
      if(method==='buildLook'){
        job={controller:new AbortController()};jobs.set(id,job);
        job.task=runtime.buildLook({...args,signal:job.controller.signal},result=>{
          job.controller.signal.throwIfAborted();
          const transfer=[...result.pages.map(p=>p.image),...Object.values(result.program).map(a=>a.buffer)];
          // buildRawAtlas owns outgoing pages until delivery succeeds; its catch
          // closes a failed transfer exactly once.
          self.postMessage({id,stage:result},transfer);
        });
        value=await job.task;
      }else value=await runtime[method](args);
      if(!job?.controller.signal.aborted)self.postMessage({id,value});
    }catch(error){if(!job?.controller.signal.aborted)self.postMessage({id,error:error.message});}
    finally{if(job)jobs.delete(id);}
  };
}
