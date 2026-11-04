/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f, w and roOdin* are globals */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, pageFixture, runtimeIndex } from './lib/odin-ground-browser.mjs';
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });
const run = async (config, fn) => { const page = await pageFixture(browser,config); try { await fn(page); } finally { await page.close(); } };
test('public mount draws original GND only after opening, keeps one map and cleans close', {timeout:30000}, async () => {
  await run({}, async page => {
    assert.equal(await page.evaluate(()=>f.requests.length),0);
    await page.evaluate(()=>f.open());
    const state = await page.evaluate(()=>f.state());
    assert.equal(state?.status,'ready','opening must load the active original ground');
    assert.ok(state.draws > 0,'public mount must draw the ground layer');
    assert.equal(await page.evaluate(()=>{const n=f.draws.filter(d=>d.kind==='minimap').length;f.step();return f.draws.filter(d=>d.kind==='minimap').length-n;}),0,'ready ground replaces the minimap');
    assert.equal(await page.evaluate(()=>f.requests.filter(r=>r.url.endsWith('.json')).length),2);
    await page.evaluate(()=>{for(let i=0;i<12;i++)f.step();});
    assert.equal(await page.evaluate(()=>f.requests.length),3,'no frame-by-frame reload');
    await page.evaluate(()=>{f.eye.close();f.step(1000);});
    assert.equal(await page.evaluate(()=>f.state().status),'closed');
    assert.equal(await page.evaluate(()=>f.bitmaps.every(b=>b.closed)),true);
    assert.equal(await page.evaluate(()=>f.frames.size),0);
  });
});

test('failed layout or texture retains the existing minimap without per-frame retries', {timeout:30000}, async () => {
  for (const fail of ['south.json','fixture.png','index.json']) await run({fail},async page=>{
    await page.evaluate(()=>f.open());
    assert.equal(await page.evaluate(()=>f.state().status),'failed');
    assert.equal(await page.evaluate(()=>f.draws.some(d=>d.kind==='minimap')),true,'download failure must draw the real minimap');
    assert.equal(await page.evaluate(()=>{const n=f.requests.length;for(let i=0;i<10;i++)f.step();return f.requests.length-n;}),0);
    await page.evaluate(()=>{f.eye.close();f.step(1000);});
    assert.equal(await page.evaluate(()=>f.bitmaps.every(b=>b.closed)),true);
  });
});

test('map change loads once, releases the old textures, and uses dic_dun03 borrowed layout', {timeout:30000}, async()=>{
  await run({},async page=>{
    await page.evaluate(()=>f.open());
    await page.evaluate(async()=>{f.live.map='pay_fild01';f.step();await f.provider.settled();f.step();});
    assert.equal(await page.evaluate(()=>f.state().map),'pay_fild01');
    assert.equal(await page.evaluate(()=>f.bitmaps[0].closed),true);
    assert.equal(await page.evaluate(()=>f.requests.filter(r=>r.url.endsWith('pay.json')).length),1);
    await page.evaluate(async()=>{f.live.map='dic_dun03';f.step();await f.provider.settled();f.step();});
    assert.equal(await page.evaluate(()=>f.state().status),'ready');
    assert.equal(await page.evaluate(()=>f.requests.at(-2).url),'/ro/client/ground/layouts/dic.json');
  });
});

test('close and superseding map abort in-flight work and reject stale completions', {timeout:30000}, async()=>{
  for (const action of ['close','map']) await run({defer:'south.json'},async page=>{
    await page.evaluate(async()=>{f.eye.open(false);f.step();await f.deferred;});
    await page.evaluate(async action=>{
      f.old=f.provider.settled();
      if(action==='close'){f.eye.close();f.step(1000);}
      else {f.live.map='pay_fild01';f.step();await f.provider.settled();f.step();}
    },action);
    assert.equal(await page.evaluate(()=>f.requests.find(r=>r.url.endsWith('south.json')).signal.aborted),true);
    await page.evaluate(async()=>{for(const resolve of f.gates)resolve();await f.old;});
    assert.equal(await page.evaluate(()=>f.state().status),action==='close'?'closed':'ready');
    assert.equal(await page.evaluate(()=>f.state().map),action==='close'?null:'pay_fild01');
    assert.equal(await page.evaluate(()=>f.requests.filter(r=>r.url.endsWith('.png')).length),action==='close'?0:1);
  });
});

test('destroy without close aborts in-flight ground work and releases a ready ground', {timeout:30000}, async()=>{
  await run({defer:'south.json'},async page=>{
    await page.evaluate(async()=>{f.eye.open(false);f.step();await f.deferred;f.old=f.provider.settled();f.eye.destroy();});
    assert.equal(await page.evaluate(()=>f.requests.find(r=>r.url.endsWith('south.json')).signal.aborted),true);
    await page.evaluate(async()=>{for(const resolve of f.gates)resolve();await f.old;});
    assert.equal(await page.evaluate(()=>f.state().status),'closed');
    assert.equal(await page.evaluate(()=>f.requests.filter(r=>r.url.endsWith('.png')).length),0);
  });
  await run({},async page=>{
    await page.evaluate(()=>f.open());
    assert.equal(await page.evaluate(()=>f.state().status),'ready');
    await page.evaluate(()=>f.eye.destroy());
    assert.equal(await page.evaluate(()=>f.state().status),'closed');
    assert.equal(await page.evaluate(()=>f.bitmaps.length>0 && f.bitmaps.every(b=>b.closed)),true);
    assert.equal(await page.evaluate(()=>f.frames.size),0);
  });
});

test('close during decode disposes late decoded bitmap, never publishes ready state',{timeout:30000},async()=>{
  await run({deferDecode:true},async page=>{
    await page.evaluate(async()=>{f.eye.open(false);f.step();await f.deferred;f.old=f.provider.settled();f.eye.close();f.step(1000);for(const resolve of f.gates)resolve();await f.old;});
    assert.equal(await page.evaluate(()=>f.state().status),'closed');
    assert.equal(await page.evaluate(()=>f.bitmaps.length),1);
    assert.equal(await page.evaluate(()=>f.bitmaps.every(b=>b.closed)),true);
    assert.equal(await page.evaluate(()=>f.state().textureBytes),0);
  });
});

// GND 1,2,3,4 = SW,SE,NW,NE; up triangles 1-2-4 / 4-3-1 (RBL Ground.js).
// Expected colours are the manually authored texture quadrants, not a duplicate UV algorithm.
for (const [name,tile,expected] of [
  ['normal',[0,0,1,0,1,0,0,1,1],[[255,0,0],[0,255,0],[0,0,255],[255,255,0]]],
  ['rotated',[0,0,0,1,1,1,0,1,0],[[0,0,255],[255,0,0],[255,255,0],[0,255,0]]],
  ['mirrored',[0,1,0,1,0,0,0,1,1],[[0,255,0],[255,0,0],[255,255,0],[0,0,255]]],
]) test('real canvas preserves '+String(name)+' UV and both original up triangles',{timeout:30000},async()=>{
  await run({layout:{tiles:[tile]}},async page=>{
    await page.evaluate(()=>f.open());
    const pixels=await page.evaluate(()=>{
      const c=f.makeCanvas(600,600),ctx=c.getContext('2d');ctx.translate(300,300);
      f.provider.draw(ctx,{map:f.live.map,x:20,y:20});
      // 35px/GAT; y=-26.811555505px/GAT. Points avoid triangle antialias seams.
      return [[314,284],[356,284],[314,257],[356,257]].map(([x,y])=>f.pixel(c,x,y));
    });
    assert.deepEqual(pixels.map(p=>p.slice(0,3)),expected);
    assert.equal(pixels.every(p=>p[3]===255),true);
  });
});

test('sub-cell movement translates cached ground; map edges never wrap or scan the full map',{timeout:30000},async()=>{
  await run({},async page=>{
    await page.evaluate(()=>f.open());
    const result=await page.evaluate(()=>{
      const c=f.makeCanvas(600,600),ctx=c.getContext('2d');ctx.translate(300,300);
      const until=(x,y)=>{let n=0;while(!f.provider.draw(ctx,{map:f.live.map,x,y}) && n<32)n++;return n<32;};
      f.provider.draw(ctx,{map:f.live.map,x:20,y:20});const first=f.pixel(c,328,284),before=f.state().builds;
      ctx.clearRect(-300,-300,600,600);f.provider.draw(ctx,{map:f.live.map,x:20.5,y:20});
      const moved=f.pixel(c,328,284);
      const after=f.state().builds;
      ctx.clearRect(-300,-300,600,600);
      const reachedEdge=until(0,0),edge=f.state(),edgeOutput=f.draws.at(-1).args,outside=f.pixel(c,265,284);
      ctx.clearRect(-300,-300,600,600);
      const reachedFar=until(40,40);
      return {first,moved,before,after,reachedEdge,reachedFar,edge,edgeOutput,outside,farOutside:f.pixel(c,335,284)};
    });
    assert.deepEqual(result.first,[255,0,0,255]);assert.deepEqual(result.moved,[0,255,0,255]);
    assert.equal(result.after,result.before,'movement inside the same GND window must only translate');
    assert.equal(result.reachedEdge,true);assert.equal(result.reachedFar,true);assert.equal(result.edge.cacheTiles,16);assert.deepEqual(result.edgeOutput.slice(2,4),[280,280],'a clamped window outputs only its in-map cells');assert.ok(result.edge.cacheBytes<=700*700*4);
    assert.equal(result.outside[3],0);assert.equal(result.farOutside[3],0);
  });
});

test('visible raster stays one fixed canvas with no per-UV canvases and releases on close',{timeout:30000},async()=>{
  const tiles=Array.from({length:160},()=>[0,0,1,0,1,0,0,1,1]);
  await run({layout:{tiles,surfaces:Array.from({length:400},(_,i)=>i%160)}},async page=>{
    await page.evaluate(()=>f.open());
    const result=await page.evaluate(()=>{
      const c=f.makeCanvas(600,600),ctx=c.getContext('2d');
      let maxWindow=0;
      for(let y=0;y<=40;y+=2)for(let x=0;x<=40;x+=2){
        f.provider.draw(ctx,{map:f.live.map,x,y});
        maxWindow=Math.max(maxWindow,f.state().cacheBytes);
      }
      const canvases=f.groundCanvases.length;
      f.provider.close();return {canvases,maxWindow,closed:f.state()};
    });
    assert.equal(result.canvases,1,'one fixed window canvas for the whole session, none per UV or per crossing');
    assert.ok(result.maxWindow<=700*700*4);
    assert.equal(result.closed.cacheBytes+result.closed.textureBytes+result.closed.dataBytes,0);
  });
});

test('hard data and decoded texture limits fail closed to the minimap',{timeout:30000},async()=>{
  for (const layout of [
    {padding:'x'.repeat(8*1024*1024)},
    {textures:[{path:'/ro/client/ground/textures/fixture.png',width:4096,height:4096}]},
    {surfaces:[400]},
    {textures:[{path:'/ro/client/ground/textures/fixture.png',width:64,height:32}]},
    // A UV quad one affine cannot express would need clipped triangles and break the per-tile cost bound.
    {tiles:[[0,0,1,0.5,1,0,0,1,1]]},
    {tiles:[[0,0.5,1,0,0.5,0,0.5,0.5,1]]},
    {tiles:[[0,0,0,0,0,0,0,0,0]]},
  ]) await run({layout},async page=>{
    await page.evaluate(()=>f.open());
    assert.equal(await page.evaluate(()=>f.state().status),'failed');
    assert.equal(await page.evaluate(()=>f.state().dataBytes+f.state().textureBytes+f.state().cacheBytes),0);
    if (layout.textures?.[0].width===4096) assert.equal(await page.evaluate(()=>f.requests.filter(r=>r.url.endsWith('.png')).length),0,'over-budget decoded dimensions must reject before image download or allocation');
    if (layout.textures?.[0].width===64) assert.equal(await page.evaluate(()=>f.bitmaps.length),0,'encoded dimensions must be checked before bitmap allocation');
    assert.equal(await page.evaluate(()=>f.draws.some(d=>d.kind==='minimap')),true);
    assert.equal(await page.evaluate(()=>f.bitmaps.every(b=>b.closed)),true);
  });
});

// Four solid quadrant UVs and a few holes: every cell's colour is known from its coordinates, independent of the painter.
const quadrants=[[0,0,.5,0,.5,0,0,.5,.5],[0,.5,1,.5,1,0,0,.5,.5],[0,0,.5,0,.5,.5,.5,1,1],[0,.5,1,.5,1,.5,.5,1,1]];
const cellId=(gx,gy)=>gx%7===3 && gy%5===2 ? -1 : (gx*3+gy*5)%4;
const walkLayout={tiles:quadrants,surfaces:Array.from({length:400},(_,i)=>cellId(i%20,Math.floor(i/20)))};
const walkHelpers=()=>{
  const colors=[[255,0,0],[0,255,0],[0,0,255],[255,255,0]], c=f.makeCanvas(900,900), ctx=c.getContext('2d');
  const id=(gx,gy)=>gx%7===3 && gy%5===2 ? -1 : (gx*3+gy*5)%4;
  ctx.translate(450,450);
  globalThis.w={c,ctx,draw(x,y){
    const n=f.draws.length;ctx.clearRect(-450,-450,900,900);
    const ok=f.provider.draw(ctx,{map:f.live.map,x,y,pxPerCell:17.5});
    return {ok,calls:f.draws.length-n,paints:f.draws.slice(n).filter(d=>d.kind==='texture').length};
  },
  // Frames until the window and its look-ahead ring are finished: output only, nothing left to paint.
  settle(x,y){
    let frames=0,maxPaints=0,row;
    do{row=this.draw(x,y);frames++;maxPaints=Math.max(maxPaints,row.paints);}while((!row.ok||row.calls>1)&&frames<64);
    return {frames,maxPaints};
  },
  // Cell centres inside the +-7 GAT window must show their own colour or a hole; one ring outside must be empty.
  wrong(x,y){
    const x0=Math.max(0,Math.floor((x-7)/2)),y0=Math.max(0,Math.floor((y-7)/2)),x1=Math.min(20,Math.floor((x+7)/2)+1),y1=Math.min(20,Math.floor((y+7)/2)+1),bad=[];
    const image=ctx.getImageData(0,0,900,900).data;
    for(let gy=y0-1;gy<=y1;gy++)for(let gx=x0-1;gx<=x1;gx++){
      const px=Math.round(450+((gx+.5)*2-x)*17.5),py=Math.round(450-((gy+.5)*2-y)*17.5*.766044443),at=(py*900+px)*4;
      const inside=gx>=x0&&gx<x1&&gy>=y0&&gy<y1,cell=inside?id(gx,gy):-1,expected=cell<0?[0,0,0,0]:[...colors[cell],255];
      if(expected.some((v,i)=>v!==image[at+i]))bad.push([gx,gy,Array.from(image.slice(at,at+4))]);
    }
    return bad;
  }};
};
// Each row: move to x,y; true when the move is one GND at most, so the look-ahead ring already holds the new window.
// Every row and every frame: at most 4 cell paints, so at most 6 drawImage calls (output 1, scroll 1, cells).
const walk=[
  ['same window, sub-cell',20.5,20,true],
  ['east one GND',22.5,20,true],['north one GND',22.5,22,true],['west one GND',20.5,22,true],['south one GND',20.5,20,true],
  ['north-east diagonal',22.5,22,true],['south-west diagonal',20.5,20,true],['two GND east',24.5,20,false],
  ['walk to west edge 1',20.5,20,false],['walk to west edge 2',16.5,20,false],['walk to west edge 3',12.5,20,false],['walk to west edge 4',8.5,20,false],['west clamp narrows',6.5,20,true],['west clamp narrows more',2.5,20,true],['west edge',0,20,true],
  ['leave west edge',2.5,20,true],['walk south 1',2.5,16.5,false],['walk south 2',2.5,12.5,false],['walk south 3',2.5,8.5,false],['south clamp',2.5,6.5,true],['south-west corner',0,0,true],
  // Diagonal to the north-east corner one GND at a time, then back out of it.
  ...Array.from({length:20},(_,i)=>['diagonal to north-east corner '+(i+1),i*2+2,i*2+2,true]),
  ['back from corner',38,38,true],
];
test('crossing a window scrolls, paints at most 4 cells a frame, and stays exact in every direction and at clamps',{timeout:60000},async()=>{
  await run({layout:walkLayout},async page=>{
    await page.evaluate(async()=>{f.eye.open(false);f.step();await f.provider.settled();});
    assert.equal(await page.evaluate(()=>f.state().builds),1,'first window is built at load, not inside the first frame');
    assert.ok(await page.evaluate(()=>f.draws.filter(d=>d.kind==='texture').length)<=64,'load paints the window only; the ring waits for frames');
    await page.evaluate(walkHelpers);
    const first=await page.evaluate(()=>{const first=w.draw(20,20);return {ok:first.ok,paints:first.paints,wrong:w.wrong(20,20),settled:w.settle(20,20)};});
    assert.equal(first.ok,true);assert.ok(first.paints<=4);assert.deepEqual(first.wrong,[],'first frame after load shows the finished window');
    for(const [name,x,y,ready] of walk){
      const step=await page.evaluate(([x,y])=>{const first=w.draw(x,y),wrong=first.ok?w.wrong(x,y):[],settled=w.settle(x,y);return {first,wrong,settled,settledWrong:w.wrong(x,y)};},[x,y]);
      if(ready)assert.equal(step.first.ok,true,name+' must already be painted ahead');
      if(ready)assert.equal(step.first.paints,0,name+' a crossing with a finished window paints nothing in that frame');
      assert.ok(step.first.paints<=4 && step.first.calls<=6,name+' '+JSON.stringify(step.first));
      assert.deepEqual(step.wrong,[],name);
      assert.ok(step.settled.frames<=26 && step.settled.maxPaints<=4,name+' '+JSON.stringify(step.settled));
      assert.deepEqual(step.settledWrong,[],name);
    }
    assert.equal(await page.evaluate(()=>f.groundCanvases.length),1);
  });
});
// [frames per GND, cells per axis]: 18 frames = 150 ms a GAT at 60 fps, 9 = the same walk at 30 fps, 6 = 50 ms a GAT at 60 fps.
for (const [frames,dx,dy] of [[18,1,0],[18,1,1],[9,1,0],[9,1,1],[6,1,0],[6,1,1]])
  test('crossing through the public mount at '+String(frames)+' frames a GND, step '+String(dx)+','+String(dy)+' keeps the ground drawn and never falls back to the minimap',{timeout:30000},async()=>{
    await run({layout:walkLayout},async page=>{
      await page.evaluate(()=>f.open());
      const moved=await page.evaluate(([frames,dx,dy])=>{
        for(let i=0;i<12;i++)f.step();
        const before=f.state().builds,minimap=f.draws.filter(d=>d.kind==='minimap').length;let maxPaints=0;
        for(let i=1;i<=6;i++){
          f.live.playerX=20+i*2*dx;f.live.playerY=20+i*2*dy;
          for(let t=0;t<frames;t++){const n=f.draws.filter(d=>d.kind==='texture').length;f.step();maxPaints=Math.max(maxPaints,f.draws.filter(d=>d.kind==='texture').length-n);}
        }
        return {builds:f.state().builds-before,minimap:f.draws.filter(d=>d.kind==='minimap').length-minimap,maxPaints};
      },[frames,dx,dy]);
      assert.equal(moved.builds,6);assert.equal(moved.minimap,0,'normal walking must never flash the minimap');
      assert.ok(moved.maxPaints<=4,'paints '+moved.maxPaints);
    });
  });
test('crossing every frame stays within the paint budget, outputs nothing partial, then recovers exact',{timeout:30000},async()=>{
  await run({layout:walkLayout},async page=>{
    await page.evaluate(()=>f.open());await page.evaluate(walkHelpers);
    const stress=await page.evaluate(()=>{
      w.settle(4,4);const rows=[];
      for(let x=6;x<=36;x+=2){const row=w.draw(x,x);rows.push({...row,blank:row.ok||!w.ctx.getImageData(0,0,900,900).data.some(v=>v)});}
      return {rows,settled:w.settle(36,36),wrong:w.wrong(36,36)};
    });
    assert.ok(stress.rows.every(r=>r.paints<=4 && r.calls<=6 && r.blank),JSON.stringify(stress.rows));
    assert.ok(stress.rows.some(r=>!r.ok),'one GND every frame outruns 4 cells a frame');
    assert.ok(stress.settled.frames<=26 && stress.settled.maxPaints<=4,JSON.stringify(stress.settled));
    assert.deepEqual(stress.wrong,[]);
  });
});
test('crossing after a jump keeps at most 4 cell paints per frame, shows the minimap until complete, and never starves',{timeout:30000},async()=>{
  await run({layout:walkLayout},async page=>{
    await page.evaluate(()=>f.open());await page.evaluate(walkHelpers);
    const jump=await page.evaluate(()=>{
      w.settle(10,10);
      const rows=[w.draw(30,30)];
      while(!rows.at(-1).ok && rows.length<32)rows.push(w.draw(30,30));
      return {rows,wrong:w.wrong(30,30)};
    });
    assert.equal(jump.rows[0].ok,false,'a jump larger than the budget must not show a partial ground');
    assert.ok(jump.rows.every(r=>r.paints<=4 && r.calls<=6),JSON.stringify(jump.rows));
    assert.equal(jump.rows.at(-1).ok,true);
    assert.ok(jump.rows.length<=17,'window cells go before look-ahead cells, 64 cells at 4 a frame; took '+jump.rows.length);
    assert.deepEqual(jump.wrong,[]);
    const starve=await page.evaluate(()=>{
      w.settle(10,10);
      let x=30,ok=w.draw(x,x).ok,frames=0;
      while(!ok && frames<32){x+=frames%2?-2:2;ok=w.draw(x,x).ok;frames++;}
      return {ok,frames};
    });
    assert.equal(starve.ok,true,'a crossing during the backlog must keep painted cells');
  });
});
test('a pixel centre on a texel edge samples the lower texel in every raster slot',{timeout:30000},async()=>{
  // Tiles centred on the quadrant edge of the fixture: column and row 17 of a 35 px cell fall exactly on it, at non-dyadic scales.
  const centred=[.75,.625,.875,.375,.9375,.8125].map(r=>{const a=.5-r/2,b=.5+r/2;return [0,a,b,a,b,a,a,b,b];});
  await run({layout:{tiles:centred,surfaces:Array.from({length:400},(_,i)=>i%6)}},async page=>{
    await page.evaluate(()=>f.open());await page.evaluate(walkHelpers);
    const seen=await page.evaluate(()=>{
      const rows=[];
      for(const [x,y] of [[20,20],[22,20],[24,22],[26,24],[28,28]]){
        w.settle(x,y);
        const c=f.groundCanvases[0],d=c.getContext('2d').getImageData(0,0,c.width,c.height).data,color=(px,py)=>Array.from(d.slice((py*c.width+px)*4,(py*c.width+px)*4+4)).join();
        for(let j=0;j<10;j++)for(let i=0;i<10;i++)rows.push([color(i*35+17,j*35+5),color(i*35+5,j*35+17),color(i*35+16,j*35+5),color(i*35+5,j*35+18)]);
      }
      return rows;
    });
    assert.equal(seen.length,500);
    // Raw GND y runs north, so the lower texel of a row is the canvas row below it.
    for(const [column,row,lowerColumn,lowerRow] of seen){assert.equal(column,lowerColumn);assert.equal(row,lowerRow);}
  });
});
test('context restored repaints the whole window instead of scrolling blank pixels',{timeout:30000},async()=>{
  await run({layout:walkLayout},async page=>{
    await page.evaluate(()=>f.open());await page.evaluate(walkHelpers);
    const wrong=await page.evaluate(()=>{
      w.draw(20,20);
      const canvas=f.groundCanvases[0];canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
      canvas.dispatchEvent(new Event('contextrestored'));
      w.draw(20,20);return w.wrong(20,20);
    });
    assert.deepEqual(wrong,[]);
  });
});

test('staged original WebP textures are accepted and drawn',{timeout:30000},async()=>{
  await run({textureFormat:'webp'},async page=>{
    await page.evaluate(()=>f.open());
    assert.equal(await page.evaluate(()=>f.state().status),'ready');
    assert.ok(await page.evaluate(()=>f.state().draws)>0);
  });
  await run({textureFormat:'webp',layout:{textures:[{path:'/ro/client/ground/textures/fixture.webp',width:64,height:32}]}},async page=>{
    await page.evaluate(()=>f.open());
    assert.equal(await page.evaluate(()=>f.state().status),'failed');
    assert.equal(await page.evaluate(()=>f.bitmaps.length),0,'WebP headers must also reject mismatched dimensions before decode');
  });
});

test('shared projection is 35px/GAT, north-up, fixed 230deg with no rotation of x',{timeout:30000},async()=>{
  await run({},async page=>{
    const east=await page.evaluate(()=>roOdinGround.project(1,0));
    assert.equal(east.x,35);assert.equal(east.y,0);
    const north=await page.evaluate(()=>roOdinGround.project(0,1));
    assert.equal(north.x,0);assert.ok(Math.abs(north.y+26.811555505)<1e-9);
  });
});

test('slow continuous diagonal walking spreads look-ahead paints across frames',{timeout:30000},async()=>{
  await run({layout:walkLayout},async page=>{
    await page.evaluate(()=>f.open());await page.evaluate(walkHelpers);
    const rows=await page.evaluate(()=>{
      w.settle(14,14);const rows=[];
      for(let i=1;i<=160;i++){
        const x=14+i*.12,row=w.draw(x,x);rows.push({...row,wrong:row.ok?w.wrong(x,x):[]});
      }
      return rows;
    });
    assert.ok(rows.some(r=>r.paints>0),'the path must actually prepare new cells');
    assert.ok(rows.every(r=>r.paints<=3),'slow walking prepares at most three ring cells a frame');
    assert.ok(rows.every(r=>r.ok),'continuous walking must keep the completed ground visible');
    assert.ok(rows.every(r=>r.wrong.length===0),'prepared windows must retain exact pixels');
  });
});

test('map switch releases at most two old bitmaps per frame before loading the next map',{timeout:30000},async()=>{
  const textures=Array.from({length:7},()=>({path:'/ro/client/ground/textures/fixture.png',width:32,height:32}));
  await run({layout:{textures}},async page=>{
    await page.evaluate(()=>f.open());
    const rows=await page.evaluate(async()=>{
      const rows=[];
      f.live.map='pay_fild01';f.step();rows.push(f.bitmaps.filter(b=>b.closed).length);
      // A superseding map must not lose the retired bitmaps or start a second live set.
      f.live.map='dic_dun03';
      for(let i=0;i<3;i++){f.step();rows.push(f.bitmaps.filter(b=>b.closed).length);}
      await f.provider.settled();f.step();
      return {rows,count:f.bitmaps.length,closed:f.bitmaps.filter(b=>b.closed).length,state:f.state()};
    });
    assert.deepEqual(rows.rows,[2,4,6,7],'a map-change rAF closes no more than two bitmaps');
    assert.equal(rows.closed,7);assert.equal(rows.count,14,'only the final map is decoded');
    assert.equal(rows.state.map,'dic_dun03');assert.equal(rows.state.status,'ready');
    await page.evaluate(()=>{f.live.map='pay_fild01';f.step();f.eye.close();f.step(1000);});
    assert.equal(await page.evaluate(()=>f.bitmaps.every(b=>b.closed)),true,'close flushes the retirement queue without another animation loop');
    assert.equal(await page.evaluate(()=>f.frames.size),0);
  });
});

test('runtime index gives all farm maps original ground and explicit dic_dun02 borrowing',()=>{
  const index=runtimeIndex();
  assert.ok(index,'official generator must publish the runtime ground index');
  assert.equal(index.version,1);assert.equal(Object.keys(index.maps).length,281);
  assert.equal(index.maps.dic_dun03,index.maps.dic_dun02);
  assert.match(index.maps.prt_fild08,/^\/ro\/client\/ground\/layouts\/[a-f\d]{64}\.json$/);
});
