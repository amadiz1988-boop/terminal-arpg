import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {expectedPayload} from '../web-complete-manifest.mjs';
import {KRM} from '../krm-release-identity.mjs';

const jpg='public/ro/client/ui/original/login/t_login.jpg';
const bytes=Buffer.from('synthetic retired login image');
const sha=createHash('sha256').update(bytes).digest('hex');
function fixture(t,{amend=true,present=false,reference=false,tracked=false}={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-retired-login-'));
  const original=KRM.rollover,originalWebSha=KRM.web.accepted_source_sha;
  t.after(()=>{KRM.rollover=original;KRM.web.accepted_source_sha=originalWebSha;fs.rmSync(root,{recursive:true,force:true});});
  const put=(p,s)=>{fs.mkdirSync(path.dirname(path.join(root,p)),{recursive:true});fs.writeFileSync(path.join(root,p),s);};
  const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']}).toString().trim();
  put('ops/ro-stack/dashboard/app.js','export const ready=true;\n');
  if(reference)put('ops/ro-stack/dashboard/styles.css',`body{background:url('/ro/client/ui/original/login/t_login.jpg')}\n`);
  if(present||tracked)put(jpg,bytes);
  git('init','--quiet');git('config','core.autocrlf','false');
  git('add','ops/ro-stack/dashboard/app.js');
  if(reference)git('add','ops/ro-stack/dashboard/styles.css');
  if(tracked)git('add',jpg);
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','-m','synthetic source');
  KRM.web.accepted_source_sha=git('rev-parse','HEAD');
  KRM.rollover={predecessor:{terminal:'FINALIZED',web_overlays:amend?[{transaction_id:'OVERLAY',live_amendment:{
    schema_version:'krm-web-overlay-live-amendment-v1',overlay_transaction_id:'OVERLAY',
    live_canonical_sha:'1'.repeat(40),removed:[{path:jpg,predecessor_sha256:sha}]}}]:[]}};
  const manifest={assets:[{relative_path:jpg,sha256:sha,size:bytes.length}]};
  return {root,manifest,git,run:()=>expectedPayload(root,git('rev-parse','HEAD'),manifest),
    amendment:KRM.rollover.predecessor.web_overlays[0]?.live_amendment};
}
test('unchanged private package without a retirement still requires its missing image',t=>{
  const f=fixture(t,{amend:false});assert.throws(f.run,/CANDIDATE_RUNTIME_CLOSURE_FAILED/);
});
test('finalized exact retirement is absent from payload and preserves package metadata',t=>{
  const f=fixture(t),before=JSON.stringify(f.manifest),result=f.run();
  assert.equal(result.paths.includes(jpg),false);assert.equal(result.assets.has(jpg),true);
  assert.equal(JSON.stringify(f.manifest),before);assert.equal(result.closure.errors.length,0);
});
test('resurrected retired image rejects instead of silently redeploying it',t=>{
  const f=fixture(t,{present:true});assert.throws(f.run,/KRM_RETIRED_ASSET_REINTRODUCED/);
});
test('retirement cannot hide an image still referenced by candidate CSS',t=>{
  const f=fixture(t,{reference:true});assert.throws(f.run,/CANDIDATE_RUNTIME_CLOSURE_FAILED/);
});
test('wrong package preimage hash rejects',t=>{
  const f=fixture(t);f.amendment.removed[0].predecessor_sha256='0'.repeat(64);
  assert.throws(f.run,/KRM_RETIRED_ASSET_PROVENANCE_INVALID/);
});
test('retirement cannot remove arbitrary private assets',t=>{
  const f=fixture(t);f.amendment.removed[0].path='public/ro/client/items/501.png';
  assert.throws(f.run,/KRM_RETIRED_ASSET_PROVENANCE_INVALID/);
});
test('tracked source cannot be hidden behind a private retirement',t=>{
  const f=fixture(t,{tracked:true});assert.throws(f.run,/KRM_RETIRED_ASSET_PROVENANCE_INVALID/);
});
test('unfinalized predecessor cannot authorize retirement',t=>{
  const f=fixture(t);KRM.rollover.predecessor.terminal='APPLIED';
  assert.throws(f.run,/KRM_RETIRED_ASSET_AMENDMENT_INVALID/);
});
test('unrelated candidate SHA cannot inherit the KRM retirement',t=>{
  const f=fixture(t);f.git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','--allow-empty','-m','other candidate');
  assert.throws(f.run,/CANDIDATE_RUNTIME_CLOSURE_FAILED/);
});
