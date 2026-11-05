// Original GND up-surfaces only; same fixed projection contract for ground and S11 entities.
// Static HTTP exception (CONNECTION §four exceptions #2). No timer, state request or whole-map paint.
(function attachOdinGround(root) {
  'use strict';
  const LIMITS = Object.freeze({ dataBytes:8*1024*1024, textureBytes:32*1024*1024,
    indexBytes:128*1024, textureCount:512, surfaces:1024*1024, tiles:131072,
    radius:7, windowTiles:8, rasterTiles:10, tilesPerFrame:4, slowRingTilesPerFrame:3, releasesPerFrame:2, cacheSide:700, cacheBytes:700*700*4 });
  const Y_SCALE = 0.766044443, TIE_NUDGE = -1/1024;
  const project = (dx, dy, pxPerCell = 35) => ({x:dx*pxPerCell,y:-dy*pxPerCell*Y_SCALE || 0});
  const layoutPath = path => typeof path === 'string' && /^\/ro\/client\/ground\/layouts\/[a-z\d-]+\.json$/.test(path);
  const texturePath = path => typeof path === 'string' && /^\/ro\/client\/ground\/textures\/[a-z\d-]+\.(png|webp)$/.test(path);
  // Inspect the encoded dimensions before any bitmap allocation. Packs currently use lossless WebP.
  function dimensions(raw) {
    if(raw.length<24) throw Error('GROUND_IMAGE_HEADER');
    const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
    if(view.getUint32(0)===0x89504e47 && view.getUint32(4)===0x0d0a1a0a && view.getUint32(12)===0x49484452)
      return [view.getUint32(16),view.getUint32(20)];
    if(view.getUint32(0)!==0x52494646 || view.getUint32(8)!==0x57454250) throw Error('GROUND_IMAGE_HEADER');
    const kind=view.getUint32(12);
    if(kind===0x5650384c && raw.length>=25 && raw[20]===0x2f) {
      const bits=view.getUint32(21,true);return [(bits&0x3fff)+1,((bits>>>14)&0x3fff)+1];
    }
    if(kind===0x56503858 && raw.length>=30) return [1+raw[24]+raw[25]*256+raw[26]*65536,1+raw[27]+raw[28]*256+raw[29]*65536];
    if(kind===0x56503820 && raw.length>=30 && raw[23]===0x9d && raw[24]===1 && raw[25]===0x2a)
      return [view.getUint16(26,true)&0x3fff,view.getUint16(28,true)&0x3fff];
    throw Error('GROUND_IMAGE_HEADER');
  }
  function create(options = {}) {
    const fetcher = options.fetch ?? globalThis.fetch?.bind(globalThis);
    const makeCanvas = options.makeCanvas ?? ((w,h) => { const c=root.document.createElement('canvas');c.width=w;c.height=h;return c; });
    const decode = options.decode ?? (async blob => { const image=await root.createImageBitmap(blob);return {image,width:image.width,height:image.height,close:()=>image.close()}; });
    let index = null, map = null, status = 'closed', controller = null, pending = null;
    let data = null, textures = [], cache = null, cacheCtx = null, cacheScale = 0, origin = null;
    let cx = 0, cy = 0, wx0 = 0, wy0 = 0, wx1 = 0, wy1 = 0, missing = 0, ahead = 0;
    let painted = new Uint8Array(LIMITS.rasterTiles**2), scrolled = new Uint8Array(LIMITS.rasterTiles**2);
    let lastX = 0, lastY = 0, lastScale = 0;
    let dataBytes = 0, textureBytes = 0, cacheTiles = 0, builds = 0, draws = 0;
    let previousX = NaN, previousY = NaN, ringBudget = LIMITS.tilesPerFrame;
    const retired = []; let retirement = null, finishRetirement = null;
    function drainRetired(budget=LIMITS.releasesPerFrame) {
      while (retired.length && budget-->0) retired.pop().close?.();
      if (!retired.length) { finishRetirement?.();retirement=finishRetirement=null; }
    }
    function forget() { cacheScale=cx=cy=wx0=wy0=wx1=wy1=missing=ahead=0;painted.fill(0);previousX=previousY=NaN;ringBudget=LIMITS.tilesPerFrame; }
    function release(defer=false) {
      if (defer && textures.length) {
        // No next-map decoding until this set is gone: at most one decoded map, even through rapid switches.
        if (!retirement) retirement=new Promise(resolve=>{finishRetirement=resolve;});
        retired.push(...textures);
      } else {
        for (const texture of textures) texture.close?.();
        if (!defer) drainRetired(Infinity);
      }
      textures = []; data = null; dataBytes = textureBytes = cacheTiles = 0;
      if (cache) { cache.width=cache.height=1; cache=null; cacheCtx=null; }
      forget(); origin = null;
    }
    function close() {
      controller?.abort(); controller=null; pending=null;
      release(); map=null; status='closed';
    }
    // Bound actual response bytes, not just a possibly absent Content-Length.
    async function bytes(url, signal, limit) {
      const response = await fetcher(url, {signal});
      if (!response.ok || Number(response.headers.get('Content-Length')) > limit) throw Error('GROUND_DOWNLOAD_LIMIT');
      const reader = response.body.getReader(), chunks=[]; let size=0;
      try {
        while (true) {
          const {value,done} = await reader.read(); if (done) break;
          size+=value.byteLength;
          if (signal.aborted || size>limit) throw Error('GROUND_DOWNLOAD_LIMIT');
          chunks.push(value);
        }
      } catch (error) { await reader.cancel().catch(()=>{}); throw error; }
      const out = new Uint8Array(size); let at=0;
      for (const chunk of chunks) { out.set(chunk,at);at+=chunk.byteLength; }
      return out;
    }
    // All 272,797 GND tiles of the 280 packed maps are rectangles in texture space (plain, mirrored or rotated by 90 deg).
    // One affine per tile therefore equals the original 1-2-4 / 4-3-1 triangles, with a constant per-tile cost.
    function rectangular(t) {
      const [,u1,u2,u3,u4,v1,v2,v3,v4]=t;
      if (Math.abs(u1+u4-u2-u3)>1e-6 || Math.abs(v1+v4-v2-v3)>1e-6) return false;
      return (u1===u3 && v1===v2 && u1!==u2 && v1!==v3) || (u1===u2 && v1===v3 && u1!==u3 && v1!==v2);
    }
    function validate(value) {
      if (value.version!==1 || value.gatRatio!==2 || !Number.isInteger(value.width) || !Number.isInteger(value.height) ||
          value.width<1 || value.height<1 || value.width*value.height>LIMITS.surfaces ||
          !Array.isArray(value.surfaces) || value.surfaces.length!==value.width*value.height ||
          !Array.isArray(value.tiles) || value.tiles.length>LIMITS.tiles ||
          !Array.isArray(value.textures) || value.textures.length>LIMITS.textureCount) throw Error('GROUND_LAYOUT');
      let rgba=0;
      for (const t of value.textures) {
        if (!texturePath(t.path) || !Number.isInteger(t.width) || !Number.isInteger(t.height) || t.width<1 || t.height<1) throw Error('GROUND_TEXTURE');
        rgba+=t.width*t.height*4;
      }
      if (rgba>LIMITS.textureBytes) throw Error('GROUND_TEXTURE_LIMIT');
      for (const tile of value.tiles) {
        if (!Array.isArray(tile) || tile.length!==9 || !Number.isInteger(tile[0]) || tile[0]<0 || tile[0]>=value.textures.length ||
            !tile.slice(1).every(n=>Number.isFinite(n) && Math.abs(n)<=32) || !rectangular(tile)) throw Error('GROUND_UV');
      }
      for (const id of value.surfaces) if (!Number.isInteger(id) || id < -1 || id>=value.tiles.length) throw Error('GROUND_SURFACE');
      return rgba;
    }
    function select(nextMap) {
      if (nextMap===map && status!=='closed') return;
      controller?.abort(); release(true); map=nextMap; status='loading';
      const token = new root.AbortController(); controller=token;
      const current = () => controller===token && !token.signal.aborted;
      pending = (async () => {
        const loaded=[];
        try {
          if (retirement) await retirement;
          if (!current()) return;
          if (!index) {
            const raw=await bytes('/ro/data/odin-ground-index.json',token.signal,LIMITS.indexBytes);
            if (!current()) return;
            const value=JSON.parse(new TextDecoder().decode(raw));
            if (value.version!==1 || !value.maps || Object.keys(value.maps).length>1024 || !Object.values(value.maps).every(layoutPath)) throw Error('GROUND_INDEX');
            index=value.maps;
          }
          if (!current()) return;
          const path=Object.hasOwn(index,nextMap) ? index[nextMap] : null;
          if (!layoutPath(path)) throw Error('GROUND_MAP_MISSING');
          const raw=await bytes(path,token.signal,LIMITS.dataBytes);
          if (!current()) return;
          const value=JSON.parse(new TextDecoder().decode(raw)), rgba=validate(value);
          for (const texture of value.textures) {
            const rawTexture=await bytes(texture.path,token.signal,LIMITS.textureBytes);
            if (!current()) return;
            const [width,height]=dimensions(rawTexture);
            if (width!==texture.width || height!==texture.height) throw Error('GROUND_IMAGE_DIMENSIONS');
            const decoded=await decode(new Blob([rawTexture],{type:texture.path.endsWith('.webp')?'image/webp':'image/png'}));
            loaded.push(decoded);
            if (!current()) return;
            if (decoded.width!==texture.width || decoded.height!==texture.height) throw Error('GROUND_TEXTURE_DIMENSIONS');
          }
          if (!current()) return;
          data=value; textures=loaded.splice(0); dataBytes=raw.byteLength; textureBytes=rgba;
          status='ready';
          // Like roBrowser's load-time mesh: the first window is ready before the first frame needs it.
          build(lastX,lastY,lastScale,Infinity);
        } catch {
          if (current()) { release(); status='failed'; }
        } finally { for (const texture of loaded) texture.close?.(); }
      })();
    }
    // Raw GND y increases north: 1,2 at south; 3,4 at north. Corner 1 lands at (left,top+side), 2 and 3 fix the affine.
    function paint(g, tile, left, top, side) {
      const texture=data.textures[tile[0]], w=texture.width, h=texture.height;
      const px=tile[1]*w, py=tile[5]*h, ux=tile[2]*w-px, uy=tile[6]*h-py, vx=tile[3]*w-px, vy=tile[7]*h-py, det=ux*vy-vx*uy;
      const xx=side*vy/det, xy=-side*vx/det, yx=side*uy/det, yy=-side*ux/det, ay=top+side;
      const sx=Math.min(px,px+ux+vx), sy=Math.min(py,py+uy+vy), sw=Math.abs(ux+vx), sh=Math.abs(uy+vy);
      // A pixel centre can land exactly on a texel edge; the source-space nudge sends that tie to the lower texel in every raster slot.
      const nx=px+TIE_NUDGE, ny=py+TIE_NUDGE;
      g.setTransform(xx,yx,xy,yy,left-xx*nx-xy*ny,ay-yx*nx-yy*ny);
      g.drawImage(textures[tile[0]].image,sx,sy,sw,sh,sx,sy,sw,sh);
    }
    // Paint unpainted cells of one GND range up to the budget; returns what is left of it.
    function paintRange(x0,y0,x1,y1,budget) {
      const side=cacheScale*2, n=LIMITS.rasterTiles;
      for (let gy=Math.max(0,y0);gy<Math.min(data.height,y1);gy++) for (let gx=Math.max(0,x0);gx<Math.min(data.width,x1);gx++) {
        const slot=gx-cx+(gy-cy)*n, id=data.surfaces[gy*data.width+gx];
        if (painted[slot] || id<0) continue;
        if (budget<=0) return 0;
        paint(cacheCtx,data.tiles[id],(gx-cx)*side,(cy+n-1-gy)*side,side);
        painted[slot]=1;budget--;
        if (gx>=wx0 && gx<wx1 && gy>=wy0 && gy<wy1) missing--; else ahead--;
      }
      return budget;
    }
    // Window cells first so a backlog ends soonest; the look-ahead ring takes only what a finite budget leaves.
    function fill(budget) {
      const left=missing>0?paintRange(wx0,wy0,wx1,wy1,budget):budget;
      if (left>0 && left<Infinity) paintRange(cx,cy,cx+LIMITS.rasterTiles,cy+LIMITS.rasterTiles,Math.min(left,ringBudget));
      cacheCtx.setTransform(1,0,0,1,0,0);
    }
    // Scroll the kept pixels and their painted flags onto the new raster; nothing here depends on the clamped window.
    function scroll(nx,ny,side) {
      const g=cacheCtx, n=LIMITS.rasterTiles, ox0=Math.max(nx,cx), oy0=Math.max(ny,cy), ox1=Math.min(nx,cx)+n, oy1=Math.min(ny,cy)+n;
      scrolled.fill(0);
      if (ox1>ox0 && oy1>oy0) {
        g.globalCompositeOperation='copy';
        g.drawImage(cache,(cx-nx)*side,(ny-cy)*side);
        g.globalCompositeOperation='source-over';
        for (let gy=oy0;gy<oy1;gy++) for (let gx=ox0;gx<ox1;gx++) scrolled[gx-nx+(gy-ny)*n]=painted[gx-cx+(gy-cy)*n];
      } else g.clearRect(0,0,n*side,n*side);
      const flags=painted;painted=scrolled;scrolled=flags;
    }
    // One fixed canvas per session: the 8x8 window plus one ring painted ahead, so walking one GND finds the window done.
    // Every frame paints at most tilesPerFrame cells; the eye keeps the minimap until the whole window is done, never half a raster.
    // Only load, a pxPerCell change and a restored context paint the window at once (budget Infinity): nothing valid exists to show.
    function build(x,y,scale,budget=LIMITS.tilesPerFrame) {
      let crossed=false;
      const slow=Math.abs(x-previousX)<=.125 && Math.abs(y-previousY)<=.125;
      previousX=x;previousY=y;
      const ux=Math.floor((x-LIMITS.radius)/2), uy=Math.floor((y-LIMITS.radius)/2), x0=Math.max(0,ux), y0=Math.max(0,uy);
      const x1=Math.min(data.width,Math.floor((x+LIMITS.radius)/2)+1), y1=Math.min(data.height,Math.floor((y+LIMITS.radius)/2)+1);
      if (x1<=x0 || y1<=y0) return false;
      if (ux-1!==cx || uy-1!==cy || scale!==cacheScale) {
        const side=scale*2, full=LIMITS.rasterTiles*side;
        if (scale!==cacheScale) {
          if (cache) cache.width=cache.height=full;
          else {
            cache=makeCanvas(full,full);
            // A restored context comes back blank and reset; repaint rather than scroll blank pixels.
            cache.addEventListener?.('contextrestored',forget);
            cacheCtx=cache.getContext('2d');
          }
          if (!cacheCtx) return false;
          cacheCtx.imageSmoothingEnabled=false;forget();cacheScale=scale;budget=Infinity;
        }
        // Slow continuous walking has >=16 frames per GND; spread its ring instead of front-loading four paints.
        ringBudget=slow?LIMITS.slowRingTilesPerFrame:LIMITS.tilesPerFrame;
        scroll(ux-1,uy-1,side);
        cx=ux-1;cy=uy-1;wx0=x0;wy0=y0;wx1=x1;wy1=y1;origin={x:x0*2,y:y1*2};builds++;crossed=true;
        cacheTiles=missing=ahead=0;
        for (let gy=Math.max(0,cy);gy<Math.min(data.height,cy+LIMITS.rasterTiles);gy++) for (let gx=Math.max(0,cx);gx<Math.min(data.width,cx+LIMITS.rasterTiles);gx++) if (data.surfaces[gy*data.width+gx]>=0) {
          const todo=painted[gx-cx+(gy-cy)*LIMITS.rasterTiles]?0:1;
          if (gx>=x0 && gx<x1 && gy>=y0 && gy<y1) { cacheTiles++;missing+=todo; } else ahead+=todo;
        }
      }
      // A crossing whose window is already done only scrolls and outputs; its ring cells start next frame.
      if (missing>0 || (ahead>0 && !crossed)) fill(budget);
      return missing===0 && cacheTiles>0;
    }
    function draw(ctx, view) {
      const x=Number(view.x),y=Number(view.y),scale=view.pxPerCell??35;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !(scale>0 && scale<=35 && Number.isInteger(scale*2)) || !view.map) return false;
      lastX=x;lastY=y;lastScale=scale;
      select(view.map);
      if (retired.length) drainRetired();
      if (status!=='ready') return false;
      try {
        if (!build(x,y,scale)) return false;
        const at=project(origin.x-x,origin.y-y,scale);
        ctx.save();ctx.translate(at.x,at.y);ctx.scale(1,Y_SCALE);
        const side=scale*2, w=(wx1-wx0)*side, h=(wy1-wy0)*side;
        ctx.drawImage(cache,(wx0-cx)*side,(cy+LIMITS.rasterTiles-wy1)*side,w,h,0,0,w,h);ctx.restore();draws++;
        return true;
      } catch { release();status='failed';return false; }
    }
    return Object.freeze({draw,close,settled:()=>pending??Promise.resolve(),state:()=>({map,status,dataBytes,textureBytes,
      cacheTiles,cacheBytes:cache?cache.width*cache.height*4:0,builds,draws})});
  }
  root.roOdinGround=Object.freeze({create,project,Y_SCALE,LIMITS});
})(typeof globalThis==='object'?globalThis:this);
