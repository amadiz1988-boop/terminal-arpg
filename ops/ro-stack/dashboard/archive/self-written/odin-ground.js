// Original GND up-surfaces only; same fixed projection contract for ground and S11 entities.
// Static HTTP exception (CONNECTION §four exceptions #2). No timer, state request or whole-map paint.
(function attachOdinGround(root) {
  'use strict';
  const LIMITS = Object.freeze({ dataBytes:8*1024*1024, textureBytes:32*1024*1024,
    indexBytes:128*1024, textureCount:512, surfaces:1024*1024, tiles:131072,
    radius:7, windowTiles:8, rasterTiles:10, tilesPerFrame:4, slowRingTilesPerFrame:3, releasesPerFrame:2, cacheSide:700, cacheBytes:700*700*4,
    lightBytes:16*1024*1024 });
  const Y_SCALE = 0.766044443, TIE_NUDGE = -1/1024;
  const projectInto = (out, dx, dy, pxPerCell = 35) => { out.x = dx*pxPerCell; out.y = -dy*pxPerCell*Y_SCALE || 0; return out; };
  const project = (dx, dy, pxPerCell = 35) => projectInto({x:0,y:0}, dx, dy, pxPerCell);
  const layoutPath = path => typeof path === 'string' && /^\/ro\/client\/ground\/layouts\/[a-z\d-]+\.json$/.test(path);
  const texturePath = path => typeof path === 'string' && /^\/ro\/client\/ground\/textures\/[a-z\d-]+\.(png|webp)$/.test(path);
  // The light of a map: lossless pictures read back as numbers, 8x8 lightmap texels per GND surface (glow, shadow) and one colour per surface.
  const lightPath = path => typeof path === 'string' && /^\/ro\/client\/ground\/light\/[a-z\d-]+\.webp$/.test(path);
  const lightImage = (image, width, height) => lightPath(image?.path) && image.width === width && image.height === height;
  const unit = value => value < 0 ? 0 : value > 1 ? 1 : value;
  // Legacy's light, Ground.fs:44-46: clamp(weight x diffuse + ambient) x clamp(env), env = 1-(1-diffuse)(1-ambient) (MapRenderer.js:483-487).
  // The weight is Ground.vs:28-29's max(normal . direction, 0) of each vertex. The floor is drawn flat (user ruling 11/04) but lit as its heights
  // are: the pack bakes the weight per GND corner (scripts/lib/odin-ground-pack.mjs bakeGroundWeight) as its difference from a flat floor's,
  // max(cos(latitude), 0) (normal (0,-1,0), Loaders/Ground.js:357-370; direction y -cos(latitude), MapRenderer.js:491-503), in 1/32767 steps around
  // 32768. A pack made before the weights is a flat floor.
  function lightOf(rsw) {
    return { flat: Math.max(Math.cos(rsw.latitude * Math.PI / 180), 0), diffuse: rsw.diffuse, ambient: rsw.ambient,
      env: rsw.diffuse.map((diffuse, i) => unit(1 - (1 - diffuse) * (1 - rsw.ambient[i]))) };
  }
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
    // The window's GAT radius and the raster's side in GND (window plus the ring): LIMITS by default; a caller whose view is bigger asks for more (draw's view.reach).
    let radius = LIMITS.radius, rasterN = LIMITS.rasterTiles;
    let painted = new Uint8Array(rasterN**2), scrolled = new Uint8Array(rasterN**2);
    let lastX = 0, lastY = 0, lastScale = 0, lastReach = 0;
    const shift = {x:0,y:0}; // draw's one projected corner, rewritten each frame
    let dataBytes = 0, textureBytes = 0, cacheTiles = 0, builds = 0, draws = 0;
    let previousX = NaN, previousY = NaN, ringBudget = LIMITS.tilesPerFrame;
    let tileData = null, tileSide = 0;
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
      tileData=null; tileSide=0;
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
    // A pack made before the light has no light and draws as it did; a light that is present must be whole.
    function validateLight(value) {
      if (value.light===undefined) return;
      // Anything that is not a list throws on its own here, and a throw is a failed ground like any other (select's catch).
      const rsw=value.light?.rsw, triple=color=>color.length===3 && color.every(Number.isFinite);
      if (!Number.isFinite(rsw?.latitude) || !triple(rsw.diffuse) || !triple(rsw.ambient)) throw Error('GROUND_LIGHT');
      if (value.width*value.height*256>LIMITS.lightBytes) throw Error('GROUND_LIGHT_LIMIT');
      if (!lightImage(value.light.glow,value.width*8,value.height*8) || !lightImage(value.light.shadow,value.width*8,value.height*8) ||
          !lightImage(value.light.color,value.width,value.height*2)) throw Error('GROUND_LIGHT_IMAGE');
      // One weight per GND corner. Absent in a pack made before the weights (a flat floor).
      if (value.light.weight!==undefined && !lightImage(value.light.weight,value.width+1,value.height+1)) throw Error('GROUND_LIGHT_IMAGE');
      // alpha: true marks a texture with holes, where the light is taken back off (paintRange); the pack refuses partial alpha. Nothing else may be said.
      if (!value.textures.every(t=>t.alpha===undefined || t.alpha===true)) throw Error('GROUND_LIGHT_TEXTURE');
    }
    // Once per map, at load, as Legacy uploads its lightmap and tile colours once (Renderer/Map/Ground.js:347-351): one picture's pixels as numbers.
    // A superseded load throws like a failed one; select's catch tells them apart, so nothing here returns half a light.
    async function pixels(image, signal, current) {
      const raw=await bytes(image.path,signal,LIMITS.lightBytes);
      const [encodedWidth,encodedHeight]=dimensions(raw);
      if (encodedWidth!==image.width || encodedHeight!==image.height) throw Error('GROUND_LIGHT_DIMENSIONS');
      const decoded=await decode(new Blob([raw],{type:'image/webp'}));
      try {
        if (!current()) throw Error('GROUND_LIGHT_STALE');
        if (decoded.width!==image.width || decoded.height!==image.height) throw Error('GROUND_LIGHT_DIMENSIONS');
        return readBack(decoded.image,image.width,image.height);
      } finally { decoded.close?.(); }
    }
    function readBack(image, width, height) {
      const canvas=makeCanvas(width,height), reader=canvas.getContext('2d',{willReadFrequently:true});
      reader.drawImage(image,0,0);
      const out=reader.getImageData(0,0,width,height).data;
      canvas.width=canvas.height=1;
      return out;
    }
    // Legacy's own lightmap texel (Loaders/Ground.js:246-250): colour in RGB, intensity in A. Tile colours get their alpha back the same way.
    async function loadLight(value, signal, current) {
      if (value.light===undefined) return null;
      const texels=await pixels(value.light.glow,signal,current), shadow=await pixels(value.light.shadow,signal,current);
      const tint=await pixels(value.light.color,signal,current);
      const steps=value.light.weight===undefined?null:await pixels(value.light.weight,signal,current);
      const cells=value.width*value.height, colors=tint.slice(0,cells*4), light=lightOf(value.light.rsw);
      for (let at=3;at<texels.length;at+=4) texels[at]=shadow[at-3];
      for (let cell=0;cell<cells;cell++) colors[cell*4+3]=tint[(cells+cell)*4];
      // Corner weights as numbers, once per map: high byte in red, low byte in green. A flat corner (32768) is the flat weight itself.
      let weights=null;
      if (steps) {
        weights=new Float64Array((value.width+1)*(value.height+1));
        for (let i=0;i<weights.length;i++) weights[i]=light.flat+(steps[i*4]*256+steps[i*4+1]-32768)/32767;
      }
      return {texels,colors,weights,light};
    }
    // A lit map's textures as numbers too, once at load: each lit tile is then computed whole, as Ground.fs does per fragment, and written
    // into the raster with one putImageData. No canvas that is rewritten per tile is ever a drawImage source: a GPU-backed 2D canvas
    // (iOS Safari, user 12/01) may read such a source when it flushes, so every tile of one frame got the light of the frame's last tile.
    function texturePixels(value, decoded) {
      return value.textures.map((texture,i) => readBack(decoded[i].image,texture.width,texture.height));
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
          validateLight(value);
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
          // The light belongs to its layout: it is dropped with it, whichever way the layout goes.
          value.lit=await loadLight(value,token.signal,current);
          if (!current()) return;
          if (value.lit) value.lit.pictures=texturePixels(value,loaded);
          data=value; textures=loaded.splice(0); dataBytes=raw.byteLength; textureBytes=rgba;
          status='ready';
          // Like roBrowser's load-time mesh: the first window is ready before the first frame needs it.
          build(lastX,lastY,lastScale,lastReach,Infinity);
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
    // One tile of pixels per session and scale, written whole into the raster (putImageData copies it at once: no later read of it).
    function tilePixels(side) {
      // Without a 2D context this throws, and the ground fails whole rather than drawing without its light.
      tileData=cacheCtx.createImageData(side,side);tileSide=side;
    }
    // Ground.fs:36-57 for every pixel of one tile: texture x tile colour x ambient x lightmap intensity, plus the posterized lightmap colour
    // (uLightMapUse and uPosterize are both on by default, Preferences/Map.js:31,:38). Varyings as Loaders/Ground.js:451-454,:471-544 gives them:
    // the lightmap runs texel 1 to 7 of the tile's 8 (north is the last row), the tile colour runs from this surface's to its east and north neighbours'.
    // The texel is paint()'s: the same corner affine and tie nudge, nearest texel of the pixel centre.
    function shadeTile(gx,gy,tile,left,top,side) {
      if (tileSide!==side) tilePixels(side);
      const out=tileData.data, texels=data.lit.texels, colors=data.lit.colors, {flat,diffuse,ambient,env}=data.lit.light, width=data.width, row=width*32;
      const texture=data.textures[tile[0]], picture=data.lit.pictures[tile[0]], w=texture.width, h=texture.height, holes=texture.alpha===true;
      const px=tile[1]*w+TIE_NUDGE, py=tile[5]*h+TIE_NUDGE, ux=tile[2]*w-tile[1]*w, uy=tile[6]*h-tile[5]*h, vx=tile[3]*w-tile[1]*w, vy=tile[7]*h-tile[5]*h;
      // The weights of this surface's four corners: south-west, south-east, north-west, north-east.
      const weights=data.lit.weights; let w00=flat, w10=flat, w01=flat, w11=flat;
      if (weights) { const sw=gx+gy*(width+1); w00=weights[sw]; w10=weights[sw+1]; w01=weights[sw+width+1]; w11=weights[sw+width+2]; }
      // The tile colour texture wraps: Renderer/Map/Ground.js:247-256 sets no wrap mode, so it is WebGL's REPEAT.
      const east=(gx+1)%width, north=(gy+1)%data.height;
      const c00=(gx+gy*width)*4, c10=(east+gy*width)*4, c01=(gx+north*width)*4, c11=(east+north*width)*4;
      const solid=(colors[c00+3]&colors[c10+3]&colors[c01+3]&colors[c11+3])===255;
      for (let j=0;j<side;j++) {
        const t=1-(j+.5)/side, v=.5+6*t, v0=Math.floor(v), fv=v-v0, south=(gy*8+v0)*row+gx*32;
        for (let i=0;i<side;i++) {
          const s=(i+.5)/side, u=.5+6*s, u0=Math.floor(u), fu=u-u0, a=south+u0*4, b=a+row, at=(i+j*side)*4;
          const tx=Math.min(w-1,Math.max(0,Math.floor(px+ux*s+vx*t))), ty=Math.min(h-1,Math.max(0,Math.floor(py+uy*s+vy*t))), tex=(tx+ty*w)*4, ta=picture[tex+3]/255;
          const lower=texels[a+3]+(texels[a+7]-texels[a+3])*fu, upper=texels[b+3]+(texels[b+7]-texels[b+3])*fu;
          const intensity=(lower+(upper-lower)*fv)/255;
          // A vertex varying: linear on each of the quad's two triangles, (x,y)(x+1,y)(x+1,y+1) and (x+1,y+1)(x,y+1)(x,y) (Loaders/Ground.js:471-544).
          const weight=s>=t ? w00+(w10-w00)*s+(w11-w10)*t : w00+(w11-w01)*s+(w01-w00)*t;
          for (let c=0;c<3;c++) {
            const near=colors[c00+c]+(colors[c10+c]-colors[c00+c])*s, far=colors[c01+c]+(colors[c11+c]-colors[c01+c])*s;
            const lit=(near+(far-near)*t)*(unit(weight*diffuse[c]+ambient[c])*env[c])*intensity;
            const low=texels[a+c]+(texels[a+4+c]-texels[a+c])*fu, high=texels[b+c]+(texels[b+4+c]-texels[b+c])*fu;
            // Ground.fs:44-56: texture rgb x light (straight alpha: the texel's alpha is not in its colour), plus posterize(),
            // Ground.fs:28-33: floor(c x 255 / 16) x 16 of the filtered sample; the sum saturates as the blend did.
            out[at+c]=lit*picture[tex+c]/255+Math.floor((low+(high-low)*fv)/16)*16;
          }
          // Ground.fs:41 multiplies the alpha too and the ground is blended (Renderer.js:182-183): what the tile colour's alpha removes shows what is under it.
          let alpha=255;
          if (!solid) { const near=colors[c00+3]+(colors[c10+3]-colors[c00+3])*s, far=colors[c01+3]+(colors[c11+3]-colors[c01+3])*s; alpha=near+(far-near)*t; }
          // Ground.fs:37-38 discards a texel under 0.1 alpha, light and all: a texture with holes keeps them.
          out[at+3]=holes?alpha*ta:alpha;
        }
      }
      cacheCtx.putImageData(tileData,left,top);
    }
        // Paint unpainted cells of one GND range up to the budget; returns what is left of it.
    function paintRange(x0,y0,x1,y1,budget) {
      const side=cacheScale*2, n=rasterN;
      for (let gy=Math.max(0,y0);gy<Math.min(data.height,y1);gy++) for (let gx=Math.max(0,x0);gx<Math.min(data.width,x1);gx++) {
        const slot=gx-cx+(gy-cy)*n, id=data.surfaces[gy*data.width+gx];
        if (painted[slot] || id<0) continue;
        if (budget<=0) return 0;
        const tile=data.tiles[id];
        // A lit tile is computed whole (shadeTile); a pack made before the light draws its texture as it did.
        if (data.lit) shadeTile(gx,gy,tile,(gx-cx)*side,(cy+n-1-gy)*side,side);
        else paint(cacheCtx,tile,(gx-cx)*side,(cy+n-1-gy)*side,side);
        painted[slot]=1;budget--;
        if (gx>=wx0 && gx<wx1 && gy>=wy0 && gy<wy1) missing--; else ahead--;
      }
      return budget;
    }
    // Window cells first so a backlog ends soonest; the look-ahead ring takes only what a finite budget leaves.
    function fill(budget) {
      const left=missing>0?paintRange(wx0,wy0,wx1,wy1,budget):budget;
      if (left>0 && left<Infinity) paintRange(cx,cy,cx+rasterN,cy+rasterN,Math.min(left,ringBudget));
      cacheCtx.setTransform(1,0,0,1,0,0);
    }
    // Scroll the kept pixels and their painted flags onto the new raster; nothing here depends on the clamped window.
    function scroll(nx,ny,side) {
      const g=cacheCtx, n=rasterN, ox0=Math.max(nx,cx), oy0=Math.max(ny,cy), ox1=Math.min(nx,cx)+n, oy1=Math.min(ny,cy)+n;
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
    // reach: the GAT cells the caller shows around the player (0: the default window). Capped so the raster stays within cacheSide.
    function build(x,y,scale,reach=0,budget=LIMITS.tilesPerFrame) {
      let crossed=false;
      const r=Math.max(LIMITS.radius,Math.min(Math.ceil(reach)||0,Math.floor(LIMITS.cacheSide/(scale*2))-3)), n=r+3;
      radius=r;
      const slow=Math.abs(x-previousX)<=.125 && Math.abs(y-previousY)<=.125;
      previousX=x;previousY=y;
      const ux=Math.floor((x-radius)/2), uy=Math.floor((y-radius)/2), x0=Math.max(0,ux), y0=Math.max(0,uy);
      const x1=Math.min(data.width,Math.floor((x+radius)/2)+1), y1=Math.min(data.height,Math.floor((y+radius)/2)+1);
      if (x1<=x0 || y1<=y0) return false;
      if (ux-1!==cx || uy-1!==cy || scale!==cacheScale || n!==rasterN) {
        const side=scale*2, full=n*side;
        if (scale!==cacheScale || n!==rasterN) {
          if (n!==rasterN) { rasterN=n;painted=new Uint8Array(n*n);scrolled=new Uint8Array(n*n); } // a new raster size: repainted whole below, like a new scale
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
        for (let gy=Math.max(0,cy);gy<Math.min(data.height,cy+rasterN);gy++) for (let gx=Math.max(0,cx);gx<Math.min(data.width,cx+rasterN);gx++) if (data.surfaces[gy*data.width+gx]>=0) {
          const todo=painted[gx-cx+(gy-cy)*rasterN]?0:1;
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
      lastX=x;lastY=y;lastScale=scale;lastReach=Number(view.reach)||0;
      select(view.map);
      if (retired.length) drainRetired();
      if (status!=='ready') return false;
      try {
        if (!build(x,y,scale,lastReach)) return false;
        const at=projectInto(shift,origin.x-x,origin.y-y,scale);
        ctx.save();ctx.translate(at.x,at.y);ctx.scale(1,Y_SCALE);
        const side=scale*2, w=(wx1-wx0)*side, h=(wy1-wy0)*side;
        ctx.drawImage(cache,(wx0-cx)*side,(cy+rasterN-wy1)*side,w,h,0,0,w,h);ctx.restore();draws++;
        return true;
      } catch { release();status='failed';return false; }
    }
    return Object.freeze({draw,close,settled:()=>pending??Promise.resolve(),state:()=>({map,status,dataBytes,textureBytes,lightBytes:data?.lit?data.lit.texels.length+data.lit.colors.length+(data.lit.weights?.byteLength??0):0,
      cacheTiles,cacheBytes:cache?cache.width*cache.height*4:0,builds,draws})});
  }
  root.roOdinGround=Object.freeze({create,project,projectInto,Y_SCALE,LIMITS});
})(typeof globalThis==='object'?globalThis:this);
