// Real Git, immutable package bytes and the production prepare payload function.
// Baseline rows are isolated predecessor stand-ins, not live authority evidence.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {prepareWebCandidateFiles} from '../krm-web-candidate-sources.mjs';
import {packageDigest} from '../../../scripts/materialize-web-runtime-assets.mjs';
import {verifyWebOverlayChain} from '../krm-executor-contract.mjs';

const digest=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const git=(root,...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,
  env:{...process.env,GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',
    GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}}).trim();
const put=(root,p,bytes)=>{const file=path.join(root,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);return file;};
const row=(p,bytes,source_class='GIT_SOURCE')=>({path:p,source_class,sha256:digest(bytes),size:bytes.length});
function fixture(t){
  const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'g171-prepare-')));
  t.after(()=>{assert.equal(path.dirname(temp),fs.realpathSync.native(os.tmpdir()));fs.rmSync(temp,{recursive:true,force:true});});
  const root=path.join(temp,'production'),source=path.join(temp,'source'),priv=path.join(temp,'private');
  for(const p of [root,source,priv])fs.mkdirSync(p);
  git(source,'init','-q');git(source,'config','core.autocrlf','false');
  const inherited=Buffer.from('inherited\n'),oldApp=Buffer.from('old app\n'),app=Buffer.from('new app\n'),added=Buffer.from('added\n');
  const unchanged='ops/ro-stack/dashboard/unchanged.js',appPath='ops/ro-stack/dashboard/app.js',addPath='ops/ro-stack/dashboard/added.js';
  put(source,unchanged,inherited);put(source,appPath,oldApp);
  git(source,'add','--',unchanged,appPath);git(source,'commit','-q','-m','predecessor');const predecessor=git(source,'rev-parse','HEAD');
  put(source,appPath,app);put(source,addPath,added);git(source,'add','--',appPath,addPath);
  git(source,'commit','-q','-m','candidate');const current=git(source,'rev-parse','HEAD');
  const asset=Buffer.from([0,1,2,255]),assetPath='public/ro/client/items/fixture.png';
  const manifest=Buffer.from(JSON.stringify({assets:[{relative_path:assetPath,size:asset.length,sha256:digest(asset)}],expected_package_tree_sha256:'a'.repeat(64)}));
  const pkg=Buffer.from(JSON.stringify({manifest_sha256:digest(manifest)}));
  put(priv,'manifest.json',manifest);put(priv,'asset-package.json',pkg);put(priv,'assets/'+assetPath,asset);
  const c={root,sourceRoot:source,privateRoot:priv,candidateRoot:path.join(temp,'candidate'),
    profile:{sha:current,paths:[appPath,addPath],added:[addPath],deleted:[]},
    releaseData:{kind:'WEB_ONLY',inventory:[row(unchanged,inherited),row(appPath,app),row(addPath,added),row(assetPath,asset,'PRIVATE_ASSET_RELEASE')]}};
  const b={baseline:[row(unchanged,inherited),row(appPath,oldApp),row(assetPath,asset,'PRIVATE_ASSET_RELEASE')],
    product:{web_sha:predecessor},release:{web_sha:'d'.repeat(40),asset_sha:'c'.repeat(40)},
    asset_identity:{asset_manifest_sha256:digest(manifest),asset_package_sha256:digest(pkg)}};
  // Production deliberately contains matching bytes. Reading them must fail.
  for(const r of b.baseline)put(root,r.path,r.path===assetPath?asset:r.path===unchanged?inherited:oldApp);
  const reads=[],readFile=fs.readFileSync;
  t.mock.method(fs,'readFileSync',(p,...args)=>{
    const name=typeof p==='string'?path.resolve(p):'';reads.push(name);
    assert.ok(!name.toLowerCase().startsWith(root.toLowerCase()+path.sep),'Production payload read');
    return readFile(p,...args);
  });
  return {c,b,temp,root,source,priv,predecessor,current,inherited,unchanged,app,appPath,added,addPath,asset,assetPath,manifest,pkg,reads};
}
const run=f=>prepareWebCandidateFiles(f.c,f.b);

for(const later of ['different','absent'])test('multi-layer inherited Git selects the last overlay containing the row when latest commit is '+later,t=>{
  const f=fixture(t),middle=Buffer.from('middle overlay\n');
  put(f.source,f.unchanged,middle);git(f.source,'add','--',f.unchanged);git(f.source,'commit','-q','-m','middle overlay');
  const middleSha=git(f.source,'rev-parse','HEAD');
  if(later==='absent')git(f.source,'rm','-q','--',f.unchanged);
  else {put(f.source,f.unchanged,'unpromoted later content\n');git(f.source,'add','--',f.unchanged);}
  git(f.source,'commit','-q','-m','latest subset overlay');const latest=git(f.source,'rev-parse','HEAD');
  f.b.baseline=[row(f.unchanged,middle)];f.b.product.web_sha=latest;
  f.b.source_layers=[{transaction_id:'base',web_sha:f.predecessor,files:[row(f.unchanged,f.inherited)]},
    {transaction_id:'middle',web_sha:middleSha,files:[row(f.unchanged,middle)]},
    {transaction_id:'latest',web_sha:latest,files:[row(f.appPath,f.app)]}];
  f.c.profile.paths=[];f.c.profile.added=[];
  run(f);assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.unchanged)),middle);
});

test('latest owning overlay hash mismatch cannot fall back to an older matching layer',t=>{
  const f=fixture(t);
  f.b.baseline=[row(f.unchanged,f.inherited)];f.c.profile.paths=[];f.c.profile.added=[];
  f.b.source_layers=[{transaction_id:'base',web_sha:f.predecessor,files:f.b.baseline},
    {transaction_id:'bad',web_sha:f.current,files:[row(f.unchanged,Buffer.from('wrong'))]}];
  assert.throws(()=>run(f),{message:'G95_INHERITED_SOURCE_HASH_MISMATCH:'+f.unchanged});
  assert.equal(fs.existsSync(f.c.candidateRoot),false);
});

for(const legacy of [false,true])test('verified overlay receipts retain source layers through a later subset and live amendment; legacy='+legacy,t=>{
  const f=fixture(t),middle=Buffer.from('promoted middle\n');
  put(f.source,f.unchanged,middle);git(f.source,'add','--',f.unchanged);git(f.source,'commit','-q','-m','promoted middle');
  const middleSha=git(f.source,'rev-parse','HEAD');
  put(f.source,f.unchanged,'later unpromoted content\n');git(f.source,'add','--',f.unchanged);git(f.source,'commit','-q','-m','later subset');
  const latest=git(f.source,'rev-parse','HEAD'),amended=Buffer.from('amended app\n');
  put(f.source,f.appPath,amended);git(f.source,'add','--',f.appPath);git(f.source,'commit','-q','-m','live amendment');
  const liveSha=git(f.source,'rev-parse','HEAD'),records=new Map(),overlays=[];
  const seal=(p,v)=>{const bytes=Buffer.from(JSON.stringify(v));records.set(p,bytes);return {path:p,sha256:digest(bytes)};};
  const baseRelease={...f.b.release,web_sha:f.predecessor,native_sha:'e'.repeat(40)};
  for(const [i,[sha,r,before]] of [[middleSha,row(f.unchanged,middle),digest(f.inherited)],
    [latest,row(f.appPath,f.app),digest(Buffer.from('old app\n'))]].entries()){
    const tx='overlay'+i,dir='.local/ro-stack/krm-transactions/'+tx+'/',dashboard='.local/ro-stack/dashboard/deploy-receipts/manifest-'+String(i).repeat(32)+'/deploy-receipt.json';
    const final=seal(dir+'final-receipt.json',{schema_version:'web-only-login-final-v1',transaction_id:tx,deploy_id:tx,
      result:'PROMOTED',predecessor:i?'overlay0':'base',web_changed:true,native_changed:false,native_restart:false,
      assets_changed:false,sql_changed:false,config_changed:false,web_git_sha:sha,native_git_sha:baseRelease.native_sha,
      asset_git_sha:baseRelease.asset_sha,fencing_generation:i+1,health:'PASS',openkore_runtime_count:0,
      live_acceptance_results:{pass:true},lease_id:tx,dashboard_deploy_receipt:dashboard,owner_task_id:'fixture',
      files:[legacy?{path:r.path,sha256:r.sha256}:r]});
    overlays.push({transaction_id:tx,final_receipt:final,closed:seal(dir+'closed.json',{transaction_id:tx,status:'CLOSED'}),
      lease_released:seal(dir+'lease-released.json',{transaction_id:tx,lease_id:tx,final_receipt_sha256:final.sha256}),
      dashboard_receipt:seal(dashboard,{result:'CANDIDATE_ACTIVE',final_state:'CANDIDATE_ACTIVE',mode:'DEPLOY',test_mode:false,
        candidate_commit:sha,web_git_sha:sha,native_git_sha:baseRelease.native_sha,rollback_performed:false,
        native_pids_before:[],native_pids_after:[],owner_task_id:'fixture',files_changed:[r.path],
        files:[{path:r.path,candidate_sha256:r.sha256,production_preimage_sha256:before}]})});
  }
  const specs=overlays.map(o=>({transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt.sha256}));
  specs[1].live_amendment={schema_version:'krm-web-overlay-live-amendment-v1',overlay_transaction_id:'overlay1',
    live_canonical_sha:liveSha,files:[{path:f.appPath,receipt_sha256:digest(f.app),sha256:digest(amended),source_lf_sha256:digest(amended)}],removed:[],untracked_removed:[]};
  const chain=verifyWebOverlayChain({spec:{web_overlays:specs},overlays,
    load:ref=>{const bytes=records.get(ref.path);assert.equal(digest(bytes),ref.sha256);return JSON.parse(bytes);},
    base:'base',baseRelease,baseFence:0,baseFiles:f.b.baseline.filter(r=>r.source_class==='GIT_SOURCE')});
  assert.deepEqual(chain.source_layers.map(l=>l.transaction_id),['base','overlay0','overlay1','overlay1@live']);
  f.b.baseline=chain.files;f.b.source_layers=chain.source_layers;f.b.product=chain.last;
  f.c.profile.paths=[];f.c.profile.added=[];run(f);
  assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.unchanged)),middle);
  assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.appPath)),amended);
});

test('normal complete prepare includes unchanged predecessor files, private assets, changed and added files',t=>{
  const f=fixture(t),files=run(f);
  assert.equal(files.length,4);
  for(const r of files){const bytes=fs.readFileSync(path.join(f.c.candidateRoot,r.path));assert.equal(digest(bytes),r.sha256);assert.equal(bytes.length,r.size);}
  assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.unchanged)),f.inherited);
  assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.assetPath)),f.asset);
  assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.appPath)),f.app);
  assert.equal(files.find(r=>r.path===f.addPath).production_preimage,'ABSENT');
  assert.equal(files.find(r=>r.path===f.unchanged).production_preimage_sha256,digest(f.inherited));
});

test('inherited Git uses the exact product commit even when current checkout and base release differ',t=>{
  const f=fixture(t);put(f.source,f.unchanged,'hostile current checkout');
  git(f.source,'add','--',f.unchanged);git(f.source,'commit','-q','-m','different current content');
  f.c.profile.sha=git(f.source,'rev-parse','HEAD');
  run(f);assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.unchanged)),f.inherited);
});

test('inherited Git materialization matches a predecessor CRLF receipt',t=>{
  const f=fixture(t),crlf=Buffer.from('inherited\r\n');f.b.baseline[0]=row(f.unchanged,crlf);
  run(f);assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.unchanged)),crlf);
});

test('predecessor Git hash mismatch fails closed before writing its candidate row',t=>{
  const f=fixture(t);f.b.baseline[0].sha256='0'.repeat(64);
  assert.throws(()=>run(f),{message:'G95_INHERITED_SOURCE_HASH_MISMATCH:'+f.unchanged});
  assert.equal(fs.existsSync(f.c.candidateRoot),false);
});

for(const kind of ['GIT_SOURCE','PRIVATE_ASSET_RELEASE'])test('truly missing '+kind+' never uses matching Production bytes',t=>{
  const f=fixture(t),p='public/ro/client/items/missing.png',r=row(p,f.asset,kind);
  put(f.root,p,f.asset);f.b.baseline=[r];f.c.profile.paths=[];f.c.profile.added=[];
  assert.throws(()=>run(f),{message:'G95_CANDIDATE_SOURCE_REQUIRED:'+p});assert.equal(fs.existsSync(f.c.candidateRoot),false);
});

test('missing changed Git bytes report the source requirement without a Production fallback',t=>{
  const f=fixture(t);f.b.baseline=[row('missing.js',f.app)];f.c.profile.paths=['missing.js'];f.c.profile.added=[];
  put(f.root,'missing.js',f.app);assert.throws(()=>run(f),{message:'G95_CANDIDATE_SOURCE_REQUIRED:missing.js'});
});

test('private immutable package payload mismatch fails closed',t=>{
  const f=fixture(t);f.b.baseline=[f.b.baseline[2]];f.c.profile.paths=[];f.c.profile.added=[];
  put(f.priv,'assets/'+f.assetPath,'wrong bytes');
  assert.throws(()=>run(f),/G95_PRIVATE_SOURCE_SIZE_MISMATCH|G95_INHERITED_SOURCE_HASH_MISMATCH/);
  assert.equal(fs.existsSync(f.c.candidateRoot),false);
});

test('private immutable package same-size payload hash mismatch fails closed',t=>{
  const f=fixture(t);f.b.baseline=[f.b.baseline[2]];f.c.profile.paths=[];f.c.profile.added=[];
  put(f.priv,'assets/'+f.assetPath,Buffer.from([0,1,2,254]));
  assert.throws(()=>run(f),{message:'G95_INHERITED_SOURCE_HASH_MISMATCH:'+f.assetPath});
});

for(const metadata of ['manifest','package'])test('private '+metadata+' pin mismatch fails closed',t=>{
  const f=fixture(t);f.b.baseline=[f.b.baseline[2]];f.c.profile.paths=[];f.c.profile.added=[];
  f.b.asset_identity['asset_'+metadata+'_sha256']='0'.repeat(64);
  assert.throws(()=>run(f),{message:'G95_PRIVATE_'+metadata.toUpperCase()+'_HASH_MISMATCH'});
});

test('base immutable package uses its pinned metadata and tree digest',t=>{
  const f=fixture(t);put(f.priv,'provenance.json','{}');
  f.b.asset_identity.asset_package_sha256=packageDigest(f.priv,'a'.repeat(64));
  assert.equal(run(f).length,4);
});

test('private Git package reads exact pinned objects, not its changed working tree or HEAD',t=>{
  const f=fixture(t),priv=path.join(f.temp,'private-git');fs.mkdirSync(priv);git(priv,'init','-q');git(priv,'config','core.autocrlf','false');
  const names=['krm/v1/manifest/manifest.json','krm/v1/asset-package.json','krm/v1/assets/'+f.assetPath];
  put(priv,names[0],f.manifest);put(priv,names[1],f.pkg);put(priv,names[2],f.asset);
  git(priv,'add','--',...names);git(priv,'commit','-q','-m','pinned package');
  f.b.release.asset_sha=git(priv,'rev-parse','HEAD');f.c.privateRoot=priv;
  put(priv,names[2],Buffer.from([0,1,2,254]));git(priv,'add','--',names[2]);git(priv,'commit','-q','-m','later asset');
  run(f);assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.assetPath)),f.asset);
});

test('private multi-layer inheritance selects the owning layer package and exact asset commit',t=>{
  const f=fixture(t),priv=path.join(f.temp,'private-chain');fs.mkdirSync(priv);git(priv,'init','-q');git(priv,'config','core.autocrlf','false');
  const names=['krm/v1/manifest/manifest.json','krm/v1/asset-package.json','krm/v1/assets/'+f.assetPath];
  put(priv,names[0],f.manifest);put(priv,names[1],f.pkg);put(priv,names[2],f.asset);
  git(priv,'add','--',...names);git(priv,'commit','-q','-m','base asset');const baseSha=git(priv,'rev-parse','HEAD');
  const newer=Buffer.from([0,1,2,254]),m=Buffer.from(JSON.stringify({assets:[{relative_path:f.assetPath,size:newer.length,sha256:digest(newer)}]}));
  const pkg=Buffer.from(JSON.stringify({manifest_sha256:digest(m)}));
  put(priv,names[0],m);put(priv,names[1],pkg);put(priv,names[2],newer);
  git(priv,'add','--',...names);git(priv,'commit','-q','-m','unpromoted asset content');
  f.c.privateRoot=priv;f.c.profile.paths=[];f.c.profile.added=[];f.b.baseline=[f.b.baseline[2]];
  f.b.source_layers=[{transaction_id:'asset-owner',asset_sha:baseSha,asset_identity:f.b.asset_identity,files:f.b.baseline},
    {transaction_id:'later-subset',asset_sha:git(priv,'rev-parse','HEAD'),files:[],
      asset_identity:{asset_manifest_sha256:digest(m),asset_package_sha256:digest(pkg)}}];
  run(f);assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.assetPath)),f.asset);
});

for(const failure of ['none','manifest','payload','production-root'])test('incremental Git package resolves pinned immutable base: '+failure,t=>{
  const f=fixture(t),priv=path.join(f.temp,'incremental');fs.mkdirSync(priv);git(priv,'init','-q');git(priv,'config','core.autocrlf','false');
  const pkg=Buffer.from(JSON.stringify({manifest_sha256:digest(f.manifest),components:{existing_runtime_release:{
    manifest_sha256:digest(f.manifest),package_sha256:digest(f.pkg)}}}));
  put(priv,'krm/v1/manifest/manifest.json',f.manifest);put(priv,'krm/v1/asset-package.json',pkg);
  git(priv,'add','--','krm/v1/manifest/manifest.json','krm/v1/asset-package.json');git(priv,'commit','-q','-m','incremental metadata');
  f.b.release.asset_sha=git(priv,'rev-parse','HEAD');f.b.asset_identity.asset_package_sha256=digest(pkg);
  f.b.private_base_root=f.priv;f.c.privateRoot=priv;f.b.baseline=[f.b.baseline[2]];f.c.profile.paths=[];f.c.profile.added=[];
  if(failure==='manifest')put(f.priv,'manifest.json','{}');
  if(failure==='payload')put(f.priv,'assets/'+f.assetPath,Buffer.from([0,1,2,254]));
  if(failure==='production-root')f.b.private_base_root=f.root;
  if(failure==='none'){run(f);assert.deepEqual(fs.readFileSync(path.join(f.c.candidateRoot,f.assetPath)),f.asset);}
  else assert.throws(()=>run(f),failure==='manifest'?/G95_PRIVATE_MANIFEST_HASH_MISMATCH/:
    failure==='payload'?/G95_INHERITED_SOURCE_HASH_MISMATCH/:/G95_CANDIDATE_SOURCE_IN_PRODUCTION/);
});

test('private addition payload keeps inherited hash validation',t=>{
  const f=fixture(t);f.b.baseline=[f.b.baseline[2]];f.c.profile.paths=[];f.c.profile.added=[];
  const privateAssets={payload:new Map([[f.assetPath,Buffer.from([0,1,2,254])]])};
  assert.throws(()=>prepareWebCandidateFiles(f.c,f.b,privateAssets),{message:'G95_INHERITED_SOURCE_HASH_MISMATCH:'+f.assetPath});
});

test('deleted files are excluded without requesting unavailable predecessor bytes',t=>{
  const f=fixture(t);f.b.baseline.push(row('deleted.js',Buffer.from('deleted')));f.c.profile.deleted=['deleted.js'];
  assert.equal(run(f).length,4);assert.equal(fs.existsSync(path.join(f.c.candidateRoot,'deleted.js')),false);
});

test('real candidate path boundary rejects a predecessor path escape',t=>{
  const f=fixture(t);f.b.baseline=[row('../escape.js',f.inherited)];
  assert.throws(()=>run(f),/KRM_PATH_ESCAPE/);assert.equal(fs.existsSync(path.join(f.temp,'escape.js')),false);
});

for(const field of ['sourceRoot','privateRoot','candidateRoot'])test(field+' inside Production is rejected before payload reads',t=>{
  const f=fixture(t);f.c[field]=f.root;
  assert.throws(()=>run(f),/G95_CANDIDATE_SOURCE_IN_PRODUCTION/);
});

test('real private source boundary rejects a directory reparse point',t=>{
  const f=fixture(t),link=path.join(f.temp,'private-link');
  fs.symlinkSync(f.priv,link,process.platform==='win32'?'junction':'dir');f.c.privateRoot=link;
  // Remove the link while its target still exists: on Windows, fixture cleanup (rmSync) deletes
  // "private" before "private-link", which strands a dangling junction that nothing can remove.
  try{assert.throws(()=>run(f),/G95_CANDIDATE_SOURCE_REPARSE/);}
  finally{fs.unlinkSync(link);}
});
