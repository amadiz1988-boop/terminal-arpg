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
      f.provider.draw(ctx,{map:f.live.map,x:20,y:20});const first=f.pixel(c,328,284),before=f.state().builds;
      ctx.clearRect(-300,-300,600,600);f.provider.draw(ctx,{map:f.live.map,x:20.5,y:20});
      const moved=f.pixel(c,328,284);
      const after=f.state().builds;
      ctx.clearRect(-300,-300,600,600);
      f.provider.draw(ctx,{map:f.live.map,x:0,y:0});
      const edge=f.state(),outside=f.pixel(c,265,284);
      ctx.clearRect(-300,-300,600,600);
      f.provider.draw(ctx,{map:f.live.map,x:40,y:40});
      return {first,moved,before,after,edge,outside,farOutside:f.pixel(c,335,284)};
    });
    assert.deepEqual(result.first,[255,0,0,255]);assert.deepEqual(result.moved,[0,255,0,255]);
    assert.equal(result.after,result.before,'movement inside the same GND window must only translate');
    assert.equal(result.edge.cacheTiles,16);assert.ok(result.edge.cacheBytes<=630*630*4);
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
    assert.ok(result.maxWindow<=560*560*4);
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
    return {ok,calls:f.draws.length-n};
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
// Each row: move to x,y; most drawImage calls allowed (output 1, scroll 1, exposed cells).
const walk=[
  ['same window, sub-cell',20.5,20,1],
  ['east one GND',22.5,20,10],['north one GND',22.5,22,10],['west one GND',20.5,22,10],['south one GND',20.5,20,10],
  ['north-east diagonal',22.5,22,17],['south-west diagonal',20.5,20,17],['two GND east',24.5,20,18],
  ['walk to west edge 1',20.5,20,18],['walk to west edge 2',16.5,20,18],['walk to west edge 3',12.5,20,18],['walk to west edge 4',8.5,20,18],['west clamp narrows',6.5,20,10],['west clamp narrows more',2.5,20,18],['west edge',0,20,18],
  ['leave west edge',2.5,20,10],['walk south 1',2.5,16.5,18],['walk south 2',2.5,12.5,18],['walk south 3',2.5,8.5,18],['south clamp',2.5,6.5,10],['south-west corner',0,0,18],
  // Diagonal to the north-east corner two cells a frame, then back out of it.
  ...Array.from({length:20},(_,i)=>['diagonal to north-east corner '+(i+1),i*2+2,i*2+2,17]),
  ['back from corner',38,38,17],
];
test('crossing a window scrolls, paints only exposed cells, and stays exact in every direction and at clamps',{timeout:60000},async()=>{
  await run({layout:walkLayout},async page=>{
    await page.evaluate(async()=>{f.eye.open(false);f.step();await f.provider.settled();});
    assert.equal(await page.evaluate(()=>f.state().builds),1,'first window is built at load, not inside the first frame');
    await page.evaluate(walkHelpers);
    assert.deepEqual(await page.evaluate(()=>{const first=w.draw(20,20);return {calls:first.calls,wrong:w.wrong(20,20)};}),{calls:1,wrong:[]},'first frame after load only outputs');
    for(const [name,x,y,limit] of walk){
      const step=await page.evaluate(([x,y])=>({...w.draw(x,y),wrong:w.wrong(x,y)}),[x,y]);
      assert.equal(step.ok,true,name);
      assert.ok(step.calls<=limit,name+' used '+step.calls+' drawImage calls, limit '+limit);
      assert.deepEqual(step.wrong,[],name);
    }
    assert.equal(await page.evaluate(()=>f.groundCanvases.length),1);
  });
});
test('crossing through the public mount keeps the ground drawn and never falls back to the minimap',{timeout:30000},async()=>{
  await run({layout:walkLayout},async page=>{
    await page.evaluate(()=>f.open());
    const moved=await page.evaluate(()=>{
      const before=f.state().builds,minimap=f.draws.filter(d=>d.kind==='minimap').length;
      for(let i=1;i<=6;i++){f.live.playerX=20+i*2;f.step();}
      return {builds:f.state().builds-before,minimap:f.draws.filter(d=>d.kind==='minimap').length-minimap};
    });
    assert.equal(moved.builds,6);assert.equal(moved.minimap,0);
  });
});
test('crossing after a jump keeps at most 16 cell paints per frame, shows the minimap until complete, and never starves',{timeout:30000},async()=>{
  await run({layout:{...walkLayout,surfaces:Array.from({length:400},(_,i)=>(i%20+Math.floor(i/20))%4)}},async page=>{
    await page.evaluate(()=>f.open());await page.evaluate(walkHelpers);
    const jump=await page.evaluate(()=>{
      const rows=[];w.draw(10,10);
      for(let x=10;x<=30;x+=4)w.draw(x,x);
      w.draw(10,10);for(let i=0;i<12;i++)w.draw(10,10);
      rows.push(w.draw(30,30));for(let i=0;i<4;i++)rows.push(w.draw(30,30));
      return {rows};
    });
    assert.equal(jump.rows[0].ok,false,'a jump larger than the budget must not show a partial ground');
    assert.ok(jump.rows.every(r=>r.calls<=17),JSON.stringify(jump.rows));
    assert.equal(jump.rows.at(-1).ok,true);
    const starve=await page.evaluate(()=>{
      for(let i=0;i<12;i++)w.draw(10,10);
      let x=30,ok=w.draw(x,x).ok,frames=0;
      while(!ok && frames<16){x+=frames%2?-2:2;ok=w.draw(x,x).ok;frames++;}
      return {ok,frames};
    });
    assert.equal(starve.ok,true,'a crossing during the backlog must keep painted cells');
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

test('runtime index gives all farm maps original ground and explicit dic_dun02 borrowing',()=>{
  const index=runtimeIndex();
  assert.ok(index,'official generator must publish the runtime ground index');
  assert.equal(index.version,1);assert.equal(Object.keys(index.maps).length,281);
  assert.equal(index.maps.dic_dun03,index.maps.dic_dun02);
  assert.match(index.maps.prt_fild08,/^\/ro\/client\/ground\/layouts\/[a-f\d]{64}\.json$/);
});
