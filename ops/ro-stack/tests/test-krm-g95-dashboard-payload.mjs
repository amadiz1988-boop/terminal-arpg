import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import {G95} from '../krm-web-only-admission.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {hash} from '../krm-executor-contract.mjs';
import {windowsPowerShellEnv} from '../legacy-production-baseline.mjs';
const tool=fileURLToPath(new URL('../deploy-dashboard-manifest.ps1',import.meta.url));
const put=(f,b)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);};
function fixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'g95-dashboard-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const production=path.join(root,'production'),candidate=path.join(root,'candidate');
  const paths=['ops/ro-stack/dashboard.mjs',...G95.paths,'ops/ro-stack/dashboard/styles.css'];
  const files=paths.map(p=>{
    const old=p.endsWith('.html')?'<!doctype html><p>accepted login</p>':p.endsWith('.css')?'body { color: white; }':'export const version = 1;';
    const next=G95.paths.includes(p)?(p.endsWith('.html')?'<!doctype html><p>new game glass</p>':p.endsWith('.css')?'body { color: blue; }':'export const version = 2;'):old;
    const source=path.join(candidate,p),target=path.join(production,p);put(source,next);
    if(!G95.added.includes(p))put(target,old);
    return {path:p,relative_path:p,source_class:'GIT_SOURCE',size:Buffer.byteLength(next),sha256:hash(source),candidate_sha256:hash(source),
      production_preimage:G95.added.includes(p)?'ABSENT':'PRESENT',production_preimage_sha256:G95.added.includes(p)?null:hash(target)};
  });
  const natives=['login','char','map'].map(n=>{const f=path.join(production,'.local/ro-stack/rathena/'+n+'-server.exe');put(f,'unchanged Native sentinel '+n);return {file:f,hash:hash(f)};});
  const m={schema_version:'web-complete-v1',promotion_mode:G95.mode,candidate_id:'G95_PAYLOAD_TEST',candidate_commit:G95.sha,web_git_sha:G95.sha,
    candidate_native_commit:'5b8c789e1192d24ccfa75b1fb390116493210735',candidate_root:candidate,source_root:candidate,production_root:production,
    canonical_repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',canonical_branch:G95.ref.slice(11),generated_at:'2026-09-30T00:00:00Z',
    asset_release:'retained',asset_package_sha256:'a'.repeat(64),asset_manifest_sha256:'b'.repeat(64),files,file_count:files.length,
    total_payload_bytes:files.reduce((n,r)=>n+r.size,0),removed_files:[],web_only_governance:{schema_version:G95.schema,owner_task_id:'G95_TEST_OWNER',transaction_id:'G95_TEST_TX',
      product_predecessor:'S15',product_fence:12,current_fence:13,native_sha:'5b8c789e1192d24ccfa75b1fb390116493210735',asset_sha:'591f755faef9cc235c2d4d5f009ca072dbcbf7e9',
      native_changed:false,native_restart:false,assets_changed:false,sql_changed:false,config_changed:false}};
  m.manifest_digest=manifestDigest(m);const manifest=path.join(root,'manifest.json');put(manifest,JSON.stringify(m));
  const run=(...args)=>{
    const r=spawnSync('powershell.exe',['-NoProfile','-File',tool,'-Manifest',manifest,'-ProductionRoot',production,'-OwnerTaskId','G95_TEST_OWNER','-G95Transaction','G95_TEST_TX','-TestMode',...args],
      {encoding:'utf8',windowsHide:true,env:windowsPowerShellEnv(),timeout:60000,maxBuffer:4*1024*1024});
    let json;try{json=JSON.parse(r.stdout);}catch{assert.fail(r.stdout+'\n'+r.stderr);}
    return {...r,json};
  };
  const original=()=>{for(const r of files)assert.equal(fs.existsSync(path.join(production,r.path))?hash(path.join(production,r.path)):null,r.production_preimage_sha256);
    for(const r of natives)assert.equal(hash(r.file),r.hash);};
  return {root,production,files,run,original,natives};
}
test('canonical PS5.1 full coverage, exactly 8 writes, 6 ABSENT rollback, no Native replacement',t=>{
  const f=fixture(t);let r=f.run('-Precheck');assert.equal(r.status,0,JSON.stringify(r.json));assert.equal(r.json.file_count,8);
  r=f.run('-Deploy');assert.equal(r.status,0,JSON.stringify(r.json));const receipt=JSON.parse(fs.readFileSync(r.json.receipt));
  assert.equal(receipt.files.length,8);assert.deepEqual([...receipt.files_changed].sort(),[...G95.paths].sort());
  assert.deepEqual(receipt.native_pids_before,receipt.native_pids_after);
  for(const row of f.files)assert.equal(hash(path.join(f.production,row.path)),row.sha256);
  const rollback=f.run('-Rollback','-ReceiptPath',r.json.receipt);assert.equal(rollback.status,0,JSON.stringify(rollback.json));f.original();
});
for(const n of [1,4,8])test('canonical failure after '+n+' writes restores preimages and removes only owned additions',t=>{
  const f=fixture(t),r=f.run('-Deploy','-SimulateFailureAfter',String(n));assert.notEqual(r.status,0);assert.ok(r.json.failure_receipt);f.original();
  const failure=JSON.parse(fs.readFileSync(r.json.failure_receipt));assert.equal(failure.final_state,'PREIMAGE_RESTORED');
});
