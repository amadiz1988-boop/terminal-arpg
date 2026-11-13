// registerHooks mutation host is scripts/lib/odin-ground-browser.mjs; no mutant product files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const ground='odin-ground.js', eye='odin-eye.js';
const mutants=[
  ['release all retired bitmaps in one frame',ground,'map switch releases',
    'function drainRetired(budget=LIMITS.releasesPerFrame) {','function drainRetired(budget=Infinity) {'],
  ['remove incremental retirement call',ground,'map switch releases',
    '      if (retired.length) drainRetired();','      drainRetired(Infinity);'],
  ['remove slow walking ring budget',ground,'slow continuous',
    'Math.min(left,ringBudget)','left'],
  ['skip slow walking preparation',ground,'slow continuous',
    'if (missing>0 || (ahead>0 && !crossed)) fill(budget);','if (missing>0) fill(budget);'],
  ['wrong dic_dun03 alias','odin-ground-index.json','runtime index','',''],
  ['delete ground paint call',eye,'public mount',
    'st.opened && ground?.draw(ctx, { map: live?.map, x: self?.x - camera.lagX, y: self?.y - camera.lagY, pxPerCell: 35 / ZM })','false'],
  ['delete existing minimap fallback',eye,'failed layout',
    'if (sw > 0 && sh > 0) ctx.drawImage(img, sx, sy, sw, sh, (sx - px) * kx, (sy - py) * ky, sw * kx, sh * ky);',''],
  ['omit close cleanup',eye,'public mount','      ground?.close();\n      st.wanted = false;','      st.wanted = false;'],
  ['omit destroy ground cleanup',eye,'destroy without close','      ground?.close(); // destroy skips close(): abort in-flight ground loads and release ready textures here too',''],
  ['reload the same map every frame',ground,'public mount',
    "if (nextMap===map && status!=='closed') return;",''],
  ['never change active map',ground,'map change',
    "if (nextMap===map && status!=='closed') return;","if (map && status!=='closed') return;"],
  ['remove abort on close',ground,'close and superseding',
    'controller?.abort(); controller=null; pending=null;','controller=null; pending=null;'],
  ['remove abort on map change',ground,'close and superseding',
    "controller?.abort(); release(true); map=nextMap; status='loading';","release(true); map=nextMap; status='loading';"],
  ['accept stale token',ground,'close and superseding',
    'controller===token && !token.signal.aborted','true'],
  ['use rectangular crop instead of UV transform',ground,'rotated UV',
    'g.setTransform(xx,yx,xy,yy,left-xx*nx-xy*ny,ay-yx*nx-yy*ny);',
    'g.setTransform(side/sw,0,0,side/sh,left-sx*side/sw,top-sy*side/sh);'],
  ['paint only half of the UV quad',ground,'normal UV',
    'g.drawImage(textures[tile[0]].image,sx,sy,sw,sh,sx,sy,sw,sh);','g.drawImage(textures[tile[0]].image,sx,sy,sw,sh/2,sx,sy,sw,sh/2);'],
  ['stop camera translation',ground,'sub-cell movement',
    'project(origin.x-x,origin.y-y,scale)','project(origin.x-20,origin.y-20,scale)'],
  ['disable raster cache reuse',ground,'sub-cell movement',
    'if (ux-1!==cx || uy-1!==cy || scale!==cacheScale) {','if (true) {'],
  ['forget edge clamp',ground,'sub-cell movement',
    'x0=Math.max(0,ux)','x0=ux'],
  ['crossing rebuilds the whole window',ground,'crossing a window',
    'if (ox1>ox0 && oy1>oy0) {','if (false) {'],
  ['delete the incremental paint call',ground,'crossing a window',
    'if (missing>0 || (ahead>0 && !crossed)) fill(budget);',''],
  ['reallocate the window on every crossing',ground,'crossing a window',
    'if (scale!==cacheScale) {','if (true) {'],
  ['delete the scroll blit',ground,'crossing a window',
    'g.drawImage(cache,(cx-nx)*side,(ny-cy)*side);',''],
  ['scroll the wrong way along y',ground,'crossing a window',
    'g.drawImage(cache,(cx-nx)*side,(ny-cy)*side);','g.drawImage(cache,(cx-nx)*side,(cy-ny)*side);'],
  ['scroll over old pixels instead of replacing',ground,'crossing a window',
    "g.globalCompositeOperation='copy';",''],
  ['drop painted flags on scroll',ground,'crossing a window',
    'scrolled[gx-nx+(gy-ny)*n]=painted[gx-cx+(gy-cy)*n];','scrolled[gx-nx+(gy-ny)*n]=0;'],
  ['build the first window inside a frame',ground,'crossing a window',
    'build(lastX,lastY,lastScale,Infinity);',''],
  ['no per-frame paint budget',ground,'crossing after a jump',
    'function build(x,y,scale,budget=LIMITS.tilesPerFrame) {','function build(x,y,scale,budget=Infinity) {'],
  ['no paint budget while crossing every frame',ground,'crossing every frame',
    'function build(x,y,scale,budget=LIMITS.tilesPerFrame) {','function build(x,y,scale,budget=Infinity) {'],
  ['paint the ring in the crossing frame too',ground,'crossing a window',
    'if (missing>0 || (ahead>0 && !crossed)) fill(budget);','if (missing+ahead>0) fill(budget);'],
  ['let the raster slot decide a texel tie',ground,'texel edge',
    'TIE_NUDGE = -1/1024','TIE_NUDGE = 0'],
  ['remove the look-ahead ring',ground,'public mount at 18 frames',
    'if (left>0 && left<Infinity) paintRange(cx,cy,cx+LIMITS.rasterTiles,cy+LIMITS.rasterTiles,Math.min(left,ringBudget));',''],
  ['paint the ring at load',ground,'crossing a window',
    'if (left>0 && left<Infinity)','if (left>0)'],
  ['paint ring cells before window cells',ground,'crossing after a jump',
    'const left=missing>0?paintRange(wx0,wy0,wx1,wy1,budget):budget;','const left=paintRange(cx,cy,cx+LIMITS.rasterTiles,cy+LIMITS.rasterTiles,budget);'],
  ['output the raster without cropping to the window',ground,'crossing a window',
    'ctx.drawImage(cache,(wx0-cx)*side,(cy+LIMITS.rasterTiles-wy1)*side,w,h,0,0,w,h);','ctx.drawImage(cache,0,0);'],
  ['ring cells count as window cells',ground,'crossing a window',
    'if (gx>=x0 && gx<x1 && gy>=y0 && gy<y1) { cacheTiles++;missing+=todo; } else ahead+=todo;','{ cacheTiles++;missing+=todo; }'],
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
    'const Y_SCALE = 0.766044443,','const Y_SCALE = 1,'],
  ['render GND as one GAT',ground,'normal UV',
    'const side=cacheScale*2, n=LIMITS.rasterTiles;','const side=cacheScale, n=LIMITS.rasterTiles;'],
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
