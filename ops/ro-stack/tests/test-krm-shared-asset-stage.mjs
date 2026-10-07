import assert from 'node:assert/strict';import {test} from 'node:test';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {createHash} from 'node:crypto';import {execFileSync} from 'node:child_process';
import {inspectKrmAssetStage} from '../krm-private-asset-gate.mjs';
test('shared stage permits only manifest-bound tracked source and still rejects asset drift and extras',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-shared-stage-'));
 t.after(()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('krm-shared-stage-'));fs.rmSync(root,{recursive:true,force:true});});
 const put=(p,b)=>{fs.mkdirSync(path.dirname(path.join(root,p)),{recursive:true});fs.writeFileSync(path.join(root,p),b);};
 const source='public/ro/client/manifest.json',asset='public/ro/client/a.png',extra='public/ro/client/extra.json';
 put(source,'{}');put(asset,'asset');execFileSync('git',['init','--quiet',root],{windowsHide:true});execFileSync('git',['-C',root,'add','--',source],{windowsHide:true});
 const manifest={asset_count:1,assets:[{relative_path:asset,size:5,sha256:createHash('sha256').update('asset').digest('hex')}]},release={candidate_root:root,files:[{path:source,source_class:'GIT_SOURCE'}]};
 const inspect=()=>inspectKrmAssetStage(root,manifest,release);
 assert.equal(inspect().ok,true);
 put(extra,'{}');assert.equal(inspect().unmanifested_required_asset_count,1);
 execFileSync('git',['-C',root,'add','--',extra],{windowsHide:true});assert.equal(inspect().unmanifested_required_asset_count,1,'tracked but not release-admitted remains forbidden');
 release.files.push({path:extra,source_class:'GIT_SOURCE'});assert.equal(inspect().ok,true);
 execFileSync('git',['-C',root,'rm','--cached','--',extra],{windowsHide:true});assert.equal(inspect().unmanifested_required_asset_count,1,'manifest declaration alone cannot exempt untracked bytes');
 fs.unlinkSync(path.join(root,extra));put(asset,'wrong');assert.equal(inspect().hash_mismatch_count,1);
 put(asset,'asset');release.candidate_root=path.join(root,'other');assert.equal(inspect().unmanifested_required_asset_count,1,'separate asset stage keeps strict no-source behavior');
});
