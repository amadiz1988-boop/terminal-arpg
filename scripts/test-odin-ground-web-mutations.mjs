// registerHooks mutation host is scripts/lib/odin-ground-browser.mjs; no mutant product files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const ground='odin-ground.js', eye='odin-eye.js';
const mutants=[
  ['wrong dic_dun03 alias','odin-ground-index.json','runtime index','',''],
  ['delete ground paint call',eye,'public mount',
    'st.opened && ground?.draw(ctx, { map: live?.map, x: self?.x, y: self?.y, pxPerCell: 35 / ZM })','false'],
  ['delete existing minimap fallback',eye,'failed layout',
    'if (sw > 0 && sh > 0) ctx.drawImage(img, sx, sy, sw, sh, (sx - px) * kx, (sy - py) * ky, sw * kx, sh * ky);',''],
  ['omit close cleanup',eye,'public mount','      ground?.close();',''],
  ['reload the same map every frame',ground,'public mount',
    "if (nextMap===map && status!=='closed') return;",''],
  ['never change active map',ground,'map change',
    "if (nextMap===map && status!=='closed') return;","if (map && status!=='closed') return;"],
  ['remove abort on close',ground,'close and superseding',
    'controller?.abort(); controller=null; pending=null;','controller=null; pending=null;'],
  ['remove abort on map change',ground,'close and superseding',
    "controller?.abort(); release(); map=nextMap; status='loading';","release(); map=nextMap; status='loading';"],
  ['accept stale token',ground,'close and superseding',
    'controller===token && !token.signal.aborted','true'],
  ['use rectangular crop instead of UV transform',ground,'rotated UV',
    'g.setTransform(xx,yx,xy,yy,left-xx*px-xy*py,ay-yx*px-yy*py);',
    'g.setTransform(side/sw,0,0,side/sh,left-sx*side/sw,top-sy*side/sh);'],
  ['paint only half of the UV quad',ground,'normal UV',
    'g.drawImage(textures[tile[0]].image,sx,sy,sw,sh,sx,sy,sw,sh);','g.drawImage(textures[tile[0]].image,sx,sy,sw,sh/2,sx,sy,sw,sh/2);'],
  ['stop camera translation',ground,'sub-cell movement',
    'project(origin.x-x,origin.y-y,scale)','project(origin.x-20,origin.y-20,scale)'],
  ['disable raster cache reuse',ground,'sub-cell movement',
    'if (x0!==wx0 || y0!==wy0 || x1!==wx1 || y1!==wy1 || scale!==cacheScale) {','if (true) {'],
  ['forget edge clamp',ground,'sub-cell movement',
    'Math.max(0,Math.floor((x-LIMITS.radius)/2))','Math.floor((x-LIMITS.radius)/2)'],
  ['crossing rebuilds the whole window',ground,'crossing a window',
    'if (ox1>ox0 && oy1>oy0) {','if (false) {'],
  ['delete the incremental paint call',ground,'crossing a window',
    'if (missing>0) fill(budget);',''],
  ['reallocate the window on every crossing',ground,'crossing a window',
    'if (scale!==cacheScale) {','if (true) {'],
  ['delete the scroll blit',ground,'crossing a window',
    'g.drawImage(cache,(ox0-wx0)*side,(wy1-oy1)*side,w,h,(ox0-x0)*side,(y1-oy1)*side,w,h);',''],
  ['scroll without clipping to the overlap',ground,'crossing a window',
    'g.drawImage(cache,(ox0-wx0)*side,(wy1-oy1)*side,w,h,(ox0-x0)*side,(y1-oy1)*side,w,h);','g.drawImage(cache,(wx0-x0)*side,(y1-wy1)*side);'],
  ['scroll over old pixels instead of replacing',ground,'crossing a window',
    "g.globalCompositeOperation='copy';",''],
  ['drop painted flags on scroll',ground,'crossing a window',
    'scrolled[gx-x0+(gy-y0)*n]=painted[gx-wx0+(gy-wy0)*n];','scrolled[gx-x0+(gy-y0)*n]=0;'],
  ['build the first window inside a frame',ground,'crossing a window',
    'build(lastX,lastY,lastScale,Infinity);',''],
  ['no per-frame paint budget',ground,'crossing after a jump',
    'function build(x,y,scale,budget=LIMITS.tilesPerFrame) {','function build(x,y,scale,budget=Infinity) {'],
  ['show a partial ground during backlog',ground,'crossing after a jump',
    'return missing===0 && cacheTiles>0;','return cacheTiles>0;'],
  ['ignore context restored',ground,'context restored',
    "cache.addEventListener?.('contextrestored',forget);",''],
  ['accept UV quads one affine cannot express',ground,'hard data',
    ' || !rectangular(tile)',''],
  ['keep the window canvas after close',ground,'visible raster',
    'if (cache) { cache.width=cache.height=1; cache=null; cacheCtx=null; }',''],
  ['ignore actual layout byte limit',ground,'hard data',
    'size>limit','false'],
  ['ignore declared RGBA limit',ground,'hard data',
    "if (rgba>LIMITS.textureBytes) throw Error('GROUND_TEXTURE_LIMIT');",''],
  ['retain textures after close',ground,'public mount',
    'for (const texture of textures) texture.close?.();',''],
  ['leak bitmap completed after close',ground,'close during decode',
    'finally { for (const texture of loaded) texture.close?.(); }','finally {}'],
  ['flatten fixed affine camera',ground,'shared projection',
    'const Y_SCALE = 0.766044443;','const Y_SCALE = 1;'],
  ['render GND as one GAT',ground,'normal UV',
    'const side=scale*2,','const side=scale,'],
  ['reject staged WebP textures',ground,'staged original WebP',
    '\\.(png|webp)$','\\.png$'],
  ['allocate before checking image dimensions',ground,'hard data',
    "if (width!==texture.width || height!==texture.height) throw Error('GROUND_IMAGE_DIMENSIONS');",''],
];
function run(mutant) {
  const [name,file,pattern,from,to]=mutant??[];
  const env={...process.env,NODE_OPTIONS:'--max-old-space-size=2048',ODIN_GROUND_MUTANT:JSON.stringify(mutant?{name,file,from,to}:null)};
  delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,['--max-old-space-size=2048','--test',...(pattern?['--test-name-pattern',pattern]:[]),'scripts/test-odin-ground-web.mjs'],{
    cwd:root,encoding:'utf8',timeout:90000,maxBuffer:1024*1024,
    env,
  });
  return {name:name??'control',rc:result.status,out:result.stdout+result.stderr,error:result.error?.message};
}
test('ground public-entry mutants all fail behavioral assertions, with green control',{timeout:300000},()=>{
  const control=run(null);assert.equal(control.rc,0,control.out);
  const survived=[],errors=[];
  for(const mutant of mutants){
    const result=run(mutant);
    const killed=result.rc===1 && /AssertionError/.test(result.out) && !/MUTANT_ANCHOR|ReferenceError|SyntaxError|page.evaluate:/.test(result.out);
    console.log(`${killed?'KILLED':'NOT_KILLED'} ${result.name} rc=${result.rc}`);
    if(!killed){survived.push(result.name);console.log(result.out);}
    if(result.error || /MUTANT_ANCHOR|ReferenceError|SyntaxError/.test(result.out))errors.push(result.name);
  }
  assert.deepEqual(errors,[],'no tool-error kills');assert.deepEqual(survived,[],'zero surviving mutants');
  console.log(JSON.stringify({total:mutants.length,killed:mutants.length-survived.length,survived,errors}));
});
