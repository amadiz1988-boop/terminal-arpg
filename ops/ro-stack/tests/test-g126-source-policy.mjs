import test from 'node:test';
import assert from 'node:assert/strict';
import {sealReleaseData,validateReleaseData,RELEASE_SCHEMA,EXECUTOR_SCHEMA} from '../krm-release-data.mjs';
import {webRuntimeSourceClass} from '../web-runtime-source-policy.mjs';
const modulePath='ops/ro-stack/player-gameplay-log.mjs';
function data(p=modulePath){const h='1'.repeat(64),j='2'.repeat(64),sha='3'.repeat(40);
  const paths=['ops/ro-stack/dashboard/app.js','ops/ro-stack/dashboard/index.html',p];
  return sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:'G126_POLICY_TEST',owner_task_id:'G126',kind:'WEB_ONLY',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:h,adapter:'canonical-dashboard'},
    sources:Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:'https://github.com/amadiz1988-boop/'+({web:'terminal-arpg',native:'ghost-island-rathena',assets:'ghost-island-assets'}[k])+'.git',ref:'refs/heads/test',sha}])),
    predecessor:{product:{deploy_id:'OLD',fence:35,receipt_sha256:h,inventory_sha256:h,native_sha:sha,asset_sha:sha},transaction:{transaction_id:'OLD',fence:35,revision:3,status:'FINALIZED',receipt_sha256:h}},
    inventory:paths.map(path=>({path,sha256:j,size:1,source_class:'GIT_SOURCE'})),changes:paths.map(path=>({path,operation:'REPLACE',before_sha256:h,after_sha256:j})),
    private_assets:{manifest_sha256:h,package_sha256:h,required_paths:[]},database:{policy:'RETAIN',schema_before:h,schema_after:h,old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});
}
test('G126 exact three-file WEB_ONLY replacement passes release consumer',()=>{assert.equal(webRuntimeSourceClass(modulePath),'DASHBOARD_WEB_SOURCE');assert.equal(validateReleaseData(data()).changes.length,3);});
for(const p of ['ops/ro-stack/other-server.mjs','ops/ro-stack/player-gameplay-log.mjs.bak','ops/ro-stack/../player-gameplay-log.mjs','ops/ro-stack/player-gameplay-log.sql'])
  test('G126 rejects adjacent or invalid module '+p,()=>{assert.equal(webRuntimeSourceClass(p),null);assert.throws(()=>validateReleaseData(data(p)));});
test('G126 retains Native and database boundary',()=>{for(const edit of [d=>d.sources.native.sha='4'.repeat(40),d=>d.database.policy='EXPAND',d=>d.inventory[2].source_class='NATIVE_BINARY']){const d=data();edit(d);assert.throws(()=>validateReleaseData(sealReleaseData(d)),/WEB_ONLY_BOUNDARY/);}});
