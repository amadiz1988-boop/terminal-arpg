import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import '../ops/ro-stack/dashboard/world-map-grid.js';
import {runInNewContext} from 'node:vm';
const core=globalThis.RainbowWorldMap;
const context={};runInNewContext(fs.readFileSync('ops/ro-stack/dashboard/world-map-grid-config.js','utf8'),context);
const config=context.RainbowWorldMapConfig;
const data=JSON.parse(fs.readFileSync('public/ro/data/map-info.json','utf8'));
const view={...data.worldMap,maps:data.maps};
test('regions preserve source-supported grouping',()=>{ // where the pins stand: test-rainbow-bridge.mjs
 const model=core.grid(view,config);
 const cell=model.cells.find(c=>c.family==='izlude');
 assert.ok(cell.mapIds.includes('iz_dun00'));assert.ok(cell.mapIds.includes('izlude'));
 assert.equal(model.unmapped.length,0);
 const maps=model.cells.flatMap(c=>c.mapIds);assert.equal(new Set(maps).size,349);
 assert.ok(!maps.some(core.hidden));assert.equal(Object.keys(config.parents).length,58);
});
test('server projection may prune parent maps; denied maps are never restored',()=>{
 const projected={regions:view.regions.filter(r=>r.mapIds.includes('iz_dun00')).map(r=>({...r,mapIds:['iz_dun00']})),maps:{iz_dun00:data.maps.iz_dun00}};
 const model=core.grid(projected,config);assert.equal(model.cells.length,1);
 assert.deepEqual(model.cells[0].mapIds,['iz_dun00']);assert.equal(model.cells[0].family,'izlude');
});
test('gray wolf current generator accepts pinned Native coordinate-free rows',()=>{
 const source=fs.readFileSync('scripts/build-ro-map-info.mjs','utf8');
 const literal=source.match(/const match = line\.match\(\s*(\/\^\(\[\^,\\s\][\s\S]*?\/)\s*,?\s*\);/);
 assert.ok(literal,'actual generator expression is required');
 const expression=runInNewContext(literal[1]);
 const native=execFileSync('git',['-C','C:/Users/Administrator/source/ghost-island-rathena','show','0695955e2f1f532ab45dbf4f153fdebea13e436f:npc/re/mobs/fields/gw_fild.txt'],{encoding:'utf8'});
 const rows=native.split(/\r?\n/).map(r=>r.match(expression)).filter(Boolean);
 assert.equal(rows.length,8);
 for(const id of ['gw_fild01','gw_fild02']){
  const detail=JSON.parse(fs.readFileSync(`public/ro/data/map-info/${id}.json`,'utf8'));
  assert.equal(rows.filter(r=>r[1]===id).reduce((sum,r)=>sum+Number(r[3]),0),detail.totalMonsters);
  assert.deepEqual(data.maps[id].fullLevelRange,detail.fullLevelRange);
 }
 assert.ok('pay_fild01,0,0,0,0\tmonster\tPoring\t1002,15,1000,2000'.match(expression));
 assert.equal('//gw_fild01\tmonster\tx\t1002,1'.match(expression)?.[1],'//gw_fild01');
});
// G111b admits exactly one Dashboard change: player-visible farm activation codes.
const G111B_PUBLIC_ERROR_CODES=["    // G111b: farm activation contract codes; the Browser maps them to player text.",
 "    'ATTACK_SKILL_',","    'PROFILE_',","    'HP_POTION_',","    'SELF_RECOVERY_SKILL',","    'SUPPLY_',","    'farm_relocation_in_progress',"];
// G112 changes Dashboard supply/manual travel; its behavior is covered by the
// G112 function tests. The unchanged presentation module retains the accepted
// baseline, including animation duration. service-entry-session.mjs and
// service-entry.mjs were deliberately rewritten (G8L-211 push-based, no polling)
// and are covered by test-service-entry-*.mjs, so they are no longer pinned.
test('unchanged presentation module remains at accepted base 78dc',()=>{
 for(const file of ['ops/ro-stack/dashboard/world-map-teleport-presentation.mjs']){
  let base=execFileSync('git',['show',`78dc7ccb278d23ebb27a51db92ff004067c2804f:${file}`],{encoding:'utf8'}).replace(/\r\n/g,'\n');
  if(file==='ops/ro-stack/dashboard.mjs'){
   const anchor="    'LEGACY_OPENKORE_MIGRATION_REQUIRED',\n";
   assert.equal(base.split(anchor).length,2,'single allowlist anchor');
   base=base.replace(anchor,anchor+G111B_PUBLIC_ERROR_CODES.join('\n')+'\n');
  }
  assert.equal(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n'),base,file);
 }
});
