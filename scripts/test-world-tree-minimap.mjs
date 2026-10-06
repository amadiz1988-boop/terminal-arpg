import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const source = fs.readFileSync('ops/ro-stack/dashboard/original-minimap.js', 'utf8');
const app = fs.readFileSync('ops/ro-stack/dashboard/app.js', 'utf8');
const manifestPath = 'public/ro/client/minimaps/manifest.json';
const manifest = JSON.parse(fs.readFileSync(manifestPath));
const hub = manifest.entries.find(e => e.map === 'g8l_hub');
const context = vm.createContext({});
vm.runInContext(source, context);
const api = context.roOriginalMinimap;
const plain = value => JSON.parse(JSON.stringify(value));

test('selected private asset metadata and existing entries remain exact', () => {
  const before = JSON.parse(execFileSync('git', ['show', '58c5da28be951e3b2eda600770bb2c52d3380d72:' + manifestPath]));
  assert.deepEqual(manifest.entries.filter(e => e.map !== 'g8l_hub'), before.entries);
  assert.equal(hub.presentation, 'DECORATIVE');
  assert.equal(hub.calibration, 'UNVERIFIED');
  assert.equal(hub.sourceHash, '0300fdd17dccbe3929fb05a152711dcf5448fa6f82a231e3ce3a8609b955f641');
  assert.equal(hub.outputHash, hub.sourceHash);
  assert.equal(hub.webAsset, '/ro/client/minimaps/g8l_hub.png?v=' + hub.outputHash.slice(0,16));
});

test('manager switches hub/ordinary map, reloads, and retains missing-image fallback', async () => {
  class Image {
    set src(url) {
      const e = manifest.entries.find(e => e.webAsset === url);
      this.width = this.naturalWidth = e.width;
      this.height = this.naturalHeight = e.height;
      queueMicrotask(() => this.onload());
    }
  }
  const options = {fetchImpl: async () => ({ok:true,json:async()=>manifest}),ImageClass:Image};
  const m = api.createManager(options);
  await m.load('g8l_hub');
  assert.equal(m.state('g8l_hub').mode, 'WORLD_TREE_DECORATIVE');
  await m.load('prontera');
  assert.equal(m.state('prontera').mode, 'RO_ORIGINAL');
  assert.equal(m.state('g8l_hub').mode, 'WORLD_TREE_DECORATIVE');
  m.setMode('collision');
  assert.equal(m.state('g8l_hub').mode, 'COLLISION_MAP');
  const reloaded = api.createManager(options);
  await reloaded.load('g8l_hub');
  assert.equal(reloaded.state('g8l_hub').mode, 'WORLD_TREE_DECORATIVE');
  class FailedImage { set src(url) { queueMicrotask(() => this.onerror()); } }
  const failed = api.createManager({...options,ImageClass:FailedImage});
  await failed.load('g8l_hub');
  assert.equal(failed.state('g8l_hub').mode, 'COLLISION_MAP');
  assert.equal(failed.state('g8l_hub').reason, 'ORIGINAL_ASSET_LOAD_FAILED');
});

test('actual painter overlays coordinates and contrast ring at desktop/mobile sizes', () => {
  const painter = app.slice(app.indexOf('function syncMinimapCanvas('), app.indexOf("window.addEventListener('resize'", app.indexOf('function paintMinimap(')));
  for (const width of [720, 330]) {
    const calls=[];
    const ctx={fillRect(){},drawImage(...args){calls.push(['image',...args]);},beginPath(){},arc(...args){calls.push(['dot',...args]);},fill(){},stroke(){calls.push(['outline']);}};
    const canvas={width,height:width,style:{},dataset:{},parentElement:{clientWidth:width+12},getContext:()=>ctx};
    const background={mode:'WORLD_TREE_DECORATIVE',entry:hub,image:{id:'selected-scene'}};
    const c=vm.createContext({document:{createElement:()=>canvas},$:()=>canvas,
      minimapFrame:1,minimapLive:{map:'g8l_hub',playerX:19,playerY:16},minimapLastPaint:0,
      mapField:{width:40,height:32},mapFieldName:'g8l_hub',minimapTerrain:null,minimapTerrainKey:'',
      minimapCombatObserved:false,minimapPlayerStale:false,minimapTracks:new Map(),damageFlashUntil:0,
      originalMinimapApi:()=>api,ensureOriginalMinimapManager:()=>({state:()=>background,getZoom:()=>1}),
      sampleMinimapTrack:()=>({x:19,y:16}),minimapPresenceApi:()=>null,performance:{now:()=>100},requestAnimationFrame:()=>1});
    vm.runInContext(painter+'\npaintMinimap(100);',c);
    assert.equal(canvas.dataset.backgroundMode,'WORLD_TREE_DECORATIVE');
    assert.match(canvas.title,/地形尚未校準/);
    assert.deepEqual(calls[0],['image',background.image,0,0,width,width]);
    assert.deepEqual(calls[1].slice(0,4),['dot',width*19/40,width/2,3]);
    assert.deepEqual(calls[2],['outline']);
    const start=api.worldMapCoordinate({x:14,y:20},{width:40,height:32},{x:0,y:0,width,height:width});
    const end=api.worldMapCoordinate({x:24,y:24},{width:40,height:32},{x:0,y:0,width,height:width});
    assert.ok(end.x>start.x && end.y<start.y);
  }
});

test('late hub field response cannot replace the map selected after leaving', async () => {
  const pending = new Map();
  const field = (w,h) => { const b=new Uint8Array(4+w*h);new DataView(b.buffer).setUint16(0,w,true);new DataView(b.buffer).setUint16(2,h,true);return b.buffer; };
  const start=app.indexOf('function parseFld2('),end=app.indexOf('function sampleMinimapTrack(');
  const c=vm.createContext({Uint8Array,DataView,mapFieldName:'',mapField:null,mapFieldError:'',minimapTerrain:null,minimapTerrainKey:'',
    fetch:url=>new Promise(resolve=>pending.set(url,resolve)),roOriginalMinimap:null});
  vm.runInContext(app.slice(start,end),c);
  const a=c.ensureMap('g8l_hub'),b=c.ensureMap('prontera');
  pending.get('/ro/maps/prontera.fld2.bin?v=2')({ok:true,arrayBuffer:async()=>field(20,30)});await b;
  pending.get('/ro/maps/g8l_hub.fld2.bin?v=2')({ok:true,arrayBuffer:async()=>field(40,32)});await a;
  assert.equal(c.mapFieldName,'prontera');
  assert.deepEqual(plain({width:c.mapField.width,height:c.mapField.height}),{width:20,height:30});
});
