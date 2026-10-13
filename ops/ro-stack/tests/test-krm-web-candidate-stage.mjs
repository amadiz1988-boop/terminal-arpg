import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {stageWebCandidate,assertWebCandidateReceipt,eolVariants,filesDigest} from '../krm-web-candidate-stage.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const git=(cwd,...a)=>execFileSync('git',a,{cwd,encoding:'utf8',windowsHide:true,
  env:{...process.env,GIT_AUTHOR_NAME:'t',GIT_AUTHOR_EMAIL:'t@t',GIT_COMMITTER_NAME:'t',GIT_COMMITTER_EMAIL:'t@t'}}).trim();
function repo(root,name,files){
  const dir=path.join(root,name);fs.mkdirSync(dir);git(dir,'init','-q');git(dir,'config','core.autocrlf','false');
  for(const [p,b] of Object.entries(files)){fs.mkdirSync(path.dirname(path.join(dir,p)),{recursive:true});fs.writeFileSync(path.join(dir,p),b);}
  git(dir,'add','-A');git(dir,'commit','-q','-m','c');
  const clone=path.join(root,name+'-clone');git(root,'clone','-q','-c','core.autocrlf=true',dir,clone);
  return {origin:dir,clone,sha:git(clone,'rev-parse','HEAD')};
}
function fixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-web-candidate-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const lf=Buffer.from('a\nb\n'),lastCrlf=Buffer.from('x\ny\r\n'),overlay=Buffer.from('{"k":1}\n'),baseAsset=Buffer.from([1,2,3,4]);
  const web=repo(root,'web',{'.gitignore':'private/\n','src/app.js':lf,'src/tail.js':Buffer.from('x\ny\n')});
  const assetRows=[{relative_path:'private/base.bin',size:4,sha256:sha(baseAsset),source_provenance:{kind:'EXACT_HISTORICAL_GIT_BLOB'}},
    {relative_path:'private/overlay.json',size:overlay.length,sha256:sha(overlay),source_provenance:{kind:'X',private_path:'g108/files/overlay.json'}}];
  const assetManifest=Buffer.from(JSON.stringify({assets:assetRows}));
  const assets=repo(root,'assets',{'krm/v1/manifest/manifest.json':assetManifest,'g108/files/overlay.json':overlay});
  const base=path.join(root,'base');fs.mkdirSync(path.join(base,'assets/private'),{recursive:true});
  fs.writeFileSync(path.join(base,'assets/private/base.bin'),baseAsset);
  const row=(p,b,source_class)=>({path:p,sha256:sha(b).toUpperCase(),size:b.length,source_class});
  const manifest={web_git_sha:web.sha,asset_git_sha:assets.sha,asset_manifest_sha256:sha(assetManifest),
    files:[row('.gitignore',Buffer.from('private/\r\n'),'GIT_SOURCE'),row('src/app.js',lf,'GIT_SOURCE'),row('src/tail.js',lastCrlf,'GIT_SOURCE'),
      row('private/base.bin',baseAsset,'PRIVATE_ASSET_RELEASE'),row('private/overlay.json',overlay,'PRIVATE_ASSET_RELEASE')]};
  manifest.file_count=manifest.files.length;
  const input={manifest,manifestSha256:'A'.repeat(64),candidateRoot:web.clone,privateRoot:assets.clone,basePackageRoot:base,
    webRepository:web.origin,assetRepository:assets.origin};
  return {root,web,assets,base,manifest,input,row};
}

test('stages a clean exact checkout from committed blobs, base package and private checkout only',t=>{
  const f=fixture(t);
  const receipt=stageWebCandidate(f.input);
  assert.deepEqual(receipt.counts,{git_source:1,git_blob_bytes:2,base_package:1,private_checkout:1,already_staged:0});
  assert.equal(receipt.production_used,false);assert.equal(receipt.files_digest,filesDigest(f.manifest.files));
  for(const r of f.manifest.files)assert.equal(sha(fs.readFileSync(path.join(f.web.clone,r.path))).toUpperCase(),r.sha256);
  assert.deepEqual(assertWebCandidateReceipt(receipt,{webSha:f.web.sha,assetSha:f.assets.sha,files:f.manifest.files}).candidate_root,f.web.clone);
  assert.equal(stageWebCandidate(f.input).counts.already_staged,2);
  assert.throws(()=>assertWebCandidateReceipt(receipt,{webSha:f.web.sha,assetSha:f.assets.sha,
    files:f.manifest.files.map((r,i)=>i?r:{...r,sha256:'B'.repeat(64)})}),/KRM_WEB_CANDIDATE_RECEIPT/);
  assert.throws(()=>assertWebCandidateReceipt({...receipt,production_used:true},{webSha:f.web.sha,assetSha:f.assets.sha,files:f.manifest.files}),/RECEIPT/);
});

test('arbitrary per-line EOL layouts and unknown bytes are reported, never guessed or receipted',t=>{
  const f=fixture(t);
  f.manifest.files[1]=f.row('src/app.js',Buffer.from('a\r\nb\n\r\n'),'GIT_SOURCE');
  f.manifest.files[3]=f.row('private/base.bin',Buffer.from([9,9,9,9]),'PRIVATE_ASSET_RELEASE');
  assert.throws(()=>stageWebCandidate(f.input),/KRM_WEB_CANDIDATE_(SOURCE_BYTES_UNAVAILABLE|ASSET_PROVENANCE)/);
  f.manifest.files[3]=f.row('private/base.bin',Buffer.from([1,2,3,4]),'PRIVATE_ASSET_RELEASE');
  assert.throws(()=>stageWebCandidate(f.input),/KRM_WEB_CANDIDATE_SOURCE_BYTES_UNAVAILABLE:1:src\/app\.js/);
  assert.equal(eolVariants(Buffer.from('a\nb\n')).length,5);
});

test('semantic edits, production roots and moved sources fail closed',t=>{
  const f=fixture(t);
  fs.writeFileSync(path.join(f.web.clone,'src/app.js'),'changed\n');
  assert.throws(()=>stageWebCandidate(f.input),/KRM_WEB_CANDIDATE_CANDIDATE_NOT_CLEAN:src\/app\.js/);
  git(f.web.clone,'checkout','--','src/app.js');
  assert.throws(()=>stageWebCandidate({...f.input,manifest:{...f.manifest,web_git_sha:'0'.repeat(40)}}),/KRM_WEB_CANDIDATE_WEB_SOURCE/);
  assert.throws(()=>stageWebCandidate({...f.input,manifest:{...f.manifest,asset_manifest_sha256:'0'.repeat(64)}}),/KRM_WEB_CANDIDATE_ASSET_MANIFEST/);
  const prod=path.join(f.root,'ghost-island-production');fs.mkdirSync(prod);
  assert.throws(()=>stageWebCandidate({...f.input,basePackageRoot:prod}),/KRM_WEB_CANDIDATE_BASE_PACKAGE_ROOT/);
  fs.writeFileSync(path.join(f.assets.clone,'stray.txt'),'x');
  assert.throws(()=>stageWebCandidate(f.input),/KRM_WEB_CANDIDATE_ASSET_SOURCE/);
});
