import assert from 'node:assert/strict';
import {dashboardAssetUrl} from './lib/dashboard-asset-version-test.mjs';
import {readDashboardTestFile as readFileSync} from './lib/dashboard-asset-version-test.mjs';
import {execFileSync} from 'node:child_process';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import {projectMerchantCategory, merchantSessionScope} from '../ops/ro-stack/merchant-category-projection.mjs';
const base='3b9a02c97befd301b72ecbbe48eb603106181ed6';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',windowsHide:true});
const read=p=>readFileSync(p,'utf8').replaceAll('\r\n','\n');
const dashboard=read('ops/ro-stack/dashboard.mjs');
const worldTreeAssets=['world-tree-frame.js','world-tree-minimap.js','world-tree-minimap.css','world-tree-v3b.png']
 .map(name=>'ops/ro-stack/dashboard/'+name);

test('World Tree minimap code and raster remain classified, tracked and reachable from the release entry',()=>{
 const classification=JSON.parse(read('docs/project-control/web-asset-classification-v6.json'));
 const classified=[...classification.active_code_files,...classification.active_presentation_assets];
 const entry=read('ops/ro-stack/dashboard/index.html')+read('ops/ro-stack/dashboard/world-tree-minimap.js');
 for(const file of worldTreeAssets){
  assert.ok(classified.includes(file),file);
  assert.equal(git('ls-files','--',file).trim(),file);
  assert.ok(entry.includes('/'+file.split('/').pop()),file);
 }
});
test('existing Production runtime files change only at the two service integration surfaces',()=>{
 const old=git('ls-tree','-r','--name-only',base,'--','ops/ro-stack','public','scripts').trim().split('\n');
 const changed=git('diff','--name-only',base,'--','ops/ro-stack','public','scripts').trim().split('\n').filter(Boolean);
 assert.deepEqual(changed.filter(f=>old.includes(f)).sort(),['ops/ro-stack/dashboard.mjs','ops/ro-stack/dashboard/index.html']);
});
test('preserved gameplay log, minimap, skill, navigation and governance are exact baseline source',()=>{
 for(const file of ['ops/ro-stack/dashboard/app.js','ops/ro-stack/dashboard/styles.css','ops/ro-stack/player-gameplay-log.mjs',
  'ops/ro-stack/dashboard/minimap-presence.js','ops/ro-stack/dashboard/original-minimap.js','ops/ro-stack/dashboard/skill-tree-layouts.json',
  'ops/ro-stack/persistent-agent/relocation-command-surface.mjs','ops/ro-stack/production-promotion-gate.mjs',
  'ops/ro-stack/production-deployment-state.mjs','ops/ro-stack/deploy-native-candidate.mjs','ops/ro-stack/deploy-dashboard-manifest.ps1',
  'docs/project-control/production-release-authority.json'])assert.equal(read(file),git('show',`${base}:${file}`).replaceAll('\r\n','\n'),file);
 const before=git('show',`${base}:ops/ro-stack/dashboard.mjs`);
 assert.equal(dashboard.match(/farmOperations\.assertCurrent\(\)/g).length,before.match(/farmOperations\.assertCurrent\(\)/g).length);
 assert.ok(dashboard.includes("if (action === 'start_farm') farmOperations.recordActivation(charId, commandId);"));
 assert.ok(dashboard.includes('const account = await resolveRequestAccount();'));
});
for(const service of ['merchant','refine','kafra']){
 test(`${service} GET rejects anonymous and invokes only its account-scoped reader`,async()=>{
  const start=dashboard.indexOf(`if (url.pathname === '/api/${service}' && request.method === 'GET') {`);
  assert.ok(start>dashboard.indexOf('const account = await resolveRequestAccount();'));
  const code=dashboard.slice(start,dashboard.indexOf('\n    }',start)+6);
  let reads=0;
  const reader=`read${service[0].toUpperCase()+service.slice(1)}Snapshot`;
  class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
  const context={url:{pathname:`/api/${service}`,searchParams:new URLSearchParams()},
   request:{method:'GET',headers:{cookie:'fixture-session'}},response:{},HttpError,
   projectMerchantCategory,merchantSessionScope,cookie:request=>request.headers.cookie,resolveItemAsset:()=>null,
   json:(_r,status,value)=>({status,value}),[reader]:async a=>{reads++;return a;}};
  const run=account=>runInNewContext(`(async()=>{${code}})()`,{...context,account});
  await assert.rejects(run(null),e=>e.status===401);assert.equal(reads,0);
  const account={accountId:8,characterId:7};const result=await run(account);
  assert.equal(result.status,200);assert.equal(reads,1);
  if(service==='merchant')assert.deepEqual(JSON.parse(JSON.stringify(result.value)),
   projectMerchantCategory(account,{accountId:8,sessionScope:merchantSessionScope('fixture-session')}));
  else assert.equal(result.value,account);
 });
}
test('all three panels coexist with baseline scripts and separate service styles',()=>{
 const html=read('ops/ro-stack/dashboard/index.html');
 for(const service of ['merchant','refine','kafra']){
  assert.equal(html.match(new RegExp(`id="${service}"`,'g')).length,1);
  assert.ok(html.includes(`/${service}-ui.mjs`));assert.ok(html.includes(`/${service}-ui.css`));
 }
 for(const asset of ['minimap-presence.js','app.js','ui-theme.js'])assert.ok(html.includes(dashboardAssetUrl(asset)+'"'));
});
