import { createRawRuntime } from './appearance-raw-runtime.mjs';
import { rawCheck as check } from './appearance-raw-schema.mjs';
import { paintCommand } from './appearance-paperdoll.mjs';

// Reused across composites: allocating three canvases per frame kept the worker's GC busy.
let source,scratch;
export function rasterComposite(commands,ledger) {
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity,maxFrame=0;
  for(const c of commands) {
    const angle=c.rotation*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
    maxFrame=Math.max(maxFrame,c.sprite.width*c.sprite.height*4);
    for(const x of [-c.sprite.width/2,c.sprite.width/2])for(const y of [-c.sprite.height/2,c.sprite.height/2]) {
      const sx=x*c.scaleX*(c.mirror?-1:1),sy=y*c.scaleY,px=c.x+sx*cos-sy*sin,py=c.y+sx*sin+sy*cos;
      left=Math.min(left,px);right=Math.max(right,px);top=Math.min(top,py);bottom=Math.max(bottom,py);
    }
  }
  if(!Number.isFinite(left)){left=top=0;right=bottom=1;}
  left=Math.floor(left);top=Math.floor(top);right=Math.ceil(right);bottom=Math.ceil(bottom);
  const width=Math.max(1,right-left),height=Math.max(1,bottom-top),bytes=width*height*4;
  check(width<=2048&&height<=2048,'composite dimensions');
  const key='raster-scratch';ledger.reserve(key,bytes+maxFrame*3,true);
  let output;
  try {
    output=new OffscreenCanvas(width,height);source??=new OffscreenCanvas(1,1);scratch??=new OffscreenCanvas(1,1);
    const ctx=output.getContext('2d');ctx.imageSmoothingEnabled=false;ctx.translate(-left,-top);
    for(const c of commands){source.width=c.sprite.width;source.height=c.sprite.height;source.getContext('2d').putImageData(new ImageData(c.sprite.rgba,c.sprite.width,c.sprite.height),0,0);paintCommand(ctx,{...c,image:source},()=>scratch);}
    const canvas=output;output=null;
    return {canvas,bytes,bounds:{left,top,right,bottom},close(){canvas.width=canvas.height=0;}};
  } finally {if(output)output.width=output.height=0;if(source)source.width=source.height=0;if(scratch)scratch.width=scratch.height=0;ledger.remove(key);}
}

async function cloneRaster(raster,{compositeOnly=false}={}) {
  const images=[];let image;
  try {
    image=await createImageBitmap(raster.canvas);
    if(!compositeOnly)for(const s of raster.sprites)images.push(await createImageBitmap(new ImageData(s.rgba,s.width,s.height)));
    return {image,images};
  } catch(error){image?.close();for(const image of images)image.close();throw error;}
}

// Real browser module worker. Serialize RPCs; palette fetch is deliberately deferred.
if(typeof self!=='undefined'&&typeof self.postMessage==='function'&&typeof document==='undefined') {
  let runtime,chain=Promise.resolve();
  self.onmessage=({data})=>{chain=chain.then(async()=>{
    try {
      const {id,method,args}=data;check(Number.isSafeInteger(id),'RPC id');
      if(method==='init'){check(!runtime,'worker already initialized');runtime=createRawRuntime({...args,composite:rasterComposite,cloneComposite:cloneRaster});self.postMessage({id,value:true});return;}
      check(runtime&&['scene','scenes','release','releaseMany','snapshot','readyPalettes','dispose'].includes(method),'RPC method');
      // Capture this request's PAL tasks in RPC order, but do not hold the
      // composition/accounting chain across their network wait.
      if(method==='readyPalettes'){runtime.readyPalettes().then(value=>self.postMessage({id,value}),error=>self.postMessage({id,error:error.message}));return;}
      const value=await runtime[method](args);
      // A batch is one message, so prefetching costs the main thread one task, not one per frame.
      try {self.postMessage({id,value},value?.items?value.items.map(item=>item.image):value?.image?[value.image,...value.images]:[]);}
      catch(error){
        if(value?.image){value.image.close();for(const image of value.images)image.close();runtime.release(value.lease);}
        for(const item of value?.items??[]){item.image.close();runtime.release(item.lease);}
        throw error;
      }
    } catch(error){self.postMessage({id:data.id,error:error.message});}
  });};
}
