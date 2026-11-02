import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {registerHooks} from 'node:module';

// Mutations stay in memory; the same public behavior must reject each mutant.
if(process.env.KRM_RETIRED_MUTANT==='policy')registerHooks({load(url,context,next){
  const result=next(url,context);
  if(url.endsWith('/web-runtime-source-policy.mjs')){
    const source=String(result.source),from='RETIRED_WEB_RUNTIME_PATHS.includes(p)';
    assert.ok(source.includes(from),'policy mutation anchor');
    process.stderr.write('RETIRED_MUTANT_APPLIED\n');
    return {...result,source:source.replace(from,'false')};
  }
  return result;
}});
const {deriveWebRelease}=await import('../krm-web-only-inputs.mjs');
const {bytesHash,dataHash,sealReleaseData,validateReleaseData,V2_MODE}=await import('../krm-release-data.mjs');
const {manifestDigest,mutationRows}=await import('../web-complete-manifest.mjs');
const {assertWebPublicationBytes}=await import('../krm-web-authority-publication.mjs');
const {KRM}=await import('../krm-release-identity.mjs');
const {assertRetiredReceiptThroughApply}=await import('./fixtures/krm-retired-receipt.mjs');
const hash=s=>bytesHash(Buffer.from(s)),sha=s=>hash(s).slice(0,40).toLowerCase();
// Independent expectation: IMPORT_MODULES at 06db3ab58^, retired by P4 W-b.
const retired=('agent-events assassin-adapter assassin-service contracts crusader-adapter crusader-service '+
  'event-log first-job-content job-adapter-contract job-quest-service knight-adapter knight-service '+
  'mission-interaction-contract rogue-adapter rogue-service runtime server-agent-bridge service store')
  .split(' ').map(n=>'ops/ro-stack/quest-runtime/'+n+'.mjs').sort();
const retained=['ops/ro-stack/quest-runtime/local-only.mjs','ops/ro-stack/quest-runtime/README.md',
  'ops/ro-stack/quest-runtime-other/runtime.mjs','ops/ro-stack/dashboard/app.js','public/ro/client/retained.png'];
const put=(root,rel,bytes)=>{const f=path.join(root,rel);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,bytes);};

function fixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-retired-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const production=path.join(root,'production'),candidate=path.join(root,'candidate');
  fs.mkdirSync(candidate);
  const files=[...retired,...retained.filter(p=>!p.endsWith('README.md')&&!p.includes('quest-runtime-other/'))].map(p=>({path:p,sha256:hash(p),size:Buffer.byteLength(p),
    source_class:p.startsWith('public/')?'PRIVATE_ASSET_RELEASE':'GIT_SOURCE'}));
  for(const p of [...retired,...retained])put(production,p,p);
  put(candidate,'ops/ro-stack/dashboard/app.js','export const current = true;');
  const sources=Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:'https://github.com/fixture/'+k+'.git',ref:'refs/heads/main',sha:sha(k)}]));
  sources.assets.sha=KRM.assets.git_sha;
  const product={deploy_id:'PREVIOUS',fence:41,receipt_sha256:hash('receipt'),
    inventory_sha256:dataHash(files.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path))),
    native_sha:sources.native.sha,asset_sha:sources.assets.sha};
  const predecessor={files,product,transaction:{transaction_id:'PREVIOUS',fence:41,revision:1,status:'FINALIZED',receipt_sha256:hash('receipt')},
    releaseData:{sources,database:{schema_after:hash('database')}},sql:[],config:[],
    asset_identity:{asset_manifest_sha256:KRM.assets.manifest_sha256,asset_package_sha256:KRM.assets.package_sha256}};
  const source={sha:sha('next web'),paths:['ops/ro-stack/dashboard/app.js'],read:p=>fs.readFileSync(path.join(candidate,p))};
  const release=deriveWebRelease({predecessor,source,webRef:'refs/heads/main',owner:'fixture-owner',transaction:'RETIRED',
    productVersion:'RETIRED',executor:{sha:sha('executor'),fingerprint:hash('executor')}});
  // Inherited unmanaged bytes remain staged as the complete manifest requires.
  for(const r of release.inventory)if(!fs.existsSync(path.join(candidate,r.path)))put(candidate,r.path,r.path);
  const m={schema_version:'web-complete-v1',promotion_mode:V2_MODE,candidate_commit:source.sha,web_git_sha:source.sha,
    candidate_id:'RETIRED',candidate_root:candidate,production_root:production,source_root:candidate,
    canonical_repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',canonical_branch:'main',generated_at:'2026-10-28T00:00:00Z',
    asset_release:KRM.assets.release_tag,asset_manifest_sha256:KRM.assets.manifest_sha256,asset_package_sha256:KRM.assets.package_sha256,release_data:release,
    files:release.inventory.map(r=>({...r,relative_path:r.path,candidate_sha256:r.sha256,production_preimage_sha256:hash(r.path)})),
    removed_files:release.changes.filter(r=>r.operation==='DELETE'),file_count:release.inventory.length,
    total_payload_bytes:release.inventory.reduce((n,r)=>n+r.size,0),
    web_only_governance:{owner_task_id:'fixture-owner',transaction_id:'RETIRED',product_predecessor:'PREVIOUS',product_fence:41,current_fence:41,
      native_changed:false,native_restart:false,sql_changed:false,config_changed:false,assets_changed:false,native_sha:sources.native.sha,asset_sha:sources.assets.sha}};
  m.manifest_digest=manifestDigest(m);
  return {root,production,candidate,release,predecessor,source,m};
}

test('retired imports flow through release DELETE, real Web payload deletion and exact rollback',{timeout:120000},async t=>{
  const f=fixture(t),deletions=f.release.changes.filter(r=>r.operation==='DELETE');
  assert.deepEqual(deletions.map(r=>r.path).sort(),retired,'all retired imports become tombstones');
  for(const r of deletions)assert.deepEqual(r,{path:r.path,operation:'DELETE',before_sha256:hash(r.path),after_sha256:null});
  assert.deepEqual(f.release.inventory.map(r=>r.path).sort(),retained.filter(p=>!p.endsWith('README.md')&&!p.includes('quest-runtime-other/')).sort());
  assert.doesNotThrow(()=>assertWebPublicationBytes(f.release,f.predecessor.files,f.source));
  assert.deepEqual(mutationRows(f.m).filter(r=>r.operation==='DELETE'),deletions);
  for(const operation of ['ADD','REPLACE']){
    const d=structuredClone(f.release),p=retired[0];
    d.changes=[{path:p,operation,before_sha256:operation==='ADD'?null:hash(p),after_sha256:hash('reintroduced')}];
    d.inventory.push({path:p,sha256:hash('reintroduced'),size:12,source_class:'GIT_SOURCE'});
    assert.throws(()=>validateReleaseData(sealReleaseData(d)),/WEB_ONLY_BOUNDARY/);
  }
  const input=path.join(f.root,'manifest.json');fs.writeFileSync(input,JSON.stringify(f.m));
  const script=fileURLToPath(new URL('./fixtures/krm-retired-paths.ps1',import.meta.url));
  const r=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',script,'-ManifestFile',input,
    ...(process.env.KRM_RETIRED_MUTANT==='delete'?['-OmitDeletion']:[])],{encoding:'utf8',windowsHide:true,timeout:110000});
  assert.equal(r.status,0,r.stderr||r.stdout);
  const evidence=JSON.parse(r.stdout.trim());
  assert.deepEqual([...evidence.before].sort(),[...retired,...retained].sort());
  assert.deepEqual([...evidence.after].sort(),[...retained].sort());
  assert.deepEqual([...evidence.restored].sort(),[...evidence.before].sort());
  assert.equal(evidence.pass,true);
  await assertRetiredReceiptThroughApply(t,f.m,evidence.deploy_receipt);
  delete evidence.deploy_receipt;
  console.log(JSON.stringify(evidence));
});

if(!process.env.KRM_RETIRED_MUTANT)for(const mutant of ['policy','delete'])
  test('retired paths behavior kills omitted '+mutant,{timeout:150000},()=>{
    const env={...process.env,KRM_RETIRED_MUTANT:mutant};delete env.NODE_TEST_CONTEXT;
    const r=spawnSync(process.execPath,['--max-old-space-size=2048','--test','--test-timeout=120000',fileURLToPath(import.meta.url)],{
      env,encoding:'utf8',windowsHide:true,timeout:140000,maxBuffer:4*1024*1024});
    assert.equal(r.signal,null);assert.equal(r.status,1,r.stderr||r.stdout);
    assert.match(r.stdout+r.stderr,/RETIRED_MUTANT_APPLIED/);
    assert.match(r.stdout,/AssertionError|ERR_ASSERTION/);
    assert.match(r.stdout,mutant==='policy'?/all retired imports become tombstones/:/G95_WEB_DELETED_CHANGED/);
  });
