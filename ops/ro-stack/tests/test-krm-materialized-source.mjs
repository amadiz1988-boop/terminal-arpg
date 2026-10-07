import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {verifyKrmMaterializedSource} from '../web-complete-manifest.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
function fixture(run){
  const base=path.resolve(process.env.G105_SOURCE_FIXTURE_ROOT||os.tmpdir());
  fs.mkdirSync(base,{recursive:true});const root=fs.mkdtempSync(path.join(base,'krm-materialized-'));
  const git=(...args)=>{const r=spawnSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
  const put=(p,b)=>{fs.mkdirSync(path.dirname(path.join(root,p)),{recursive:true});fs.writeFileSync(path.join(root,p),b);};
  const source='first  \nsecond\n',file='code.txt';
  try{
    git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
    git('config','core.autocrlf','false');put('.gitattributes','* -text\n');put(file,source);
    git('add','.gitattributes',file);git('commit','-qm','fixture');
    const m={web_git_sha:git('rev-parse','HEAD'),files:[]},assets={assets:[]};
    const bind=(p,kind='GIT_SOURCE')=>{const b=fs.readFileSync(path.join(root,p));const row={path:p,source_class:kind,size:b.length,sha256:sha(b)};m.files=m.files.filter(r=>r.path!==p).concat(row);return row;};
    bind(file);run({root,git,put,bind,m,assets,source,file,check:()=>verifyKrmMaterializedSource(root,m,assets)});
  }finally{
    assert.equal(path.dirname(path.resolve(root)),base);
    assert.ok(path.basename(root).startsWith('krm-materialized-'));
    fs.rmSync(root,{recursive:true,force:true});
  }
}
test('clean and strictly EOL-only source with independently listed private asset',()=>fixture(f=>{
  assert.deepEqual(f.check(),{eol_files:[],private_files:[]});
  f.put(f.file,f.source.replaceAll('\n','\r\n'));f.bind(f.file);
  f.put('asset.json','{"private":true}\n');const a=f.bind('asset.json','PRIVATE_ASSET_RELEASE');
  f.assets.assets.push({relative_path:a.path,sha256:a.sha256,size:a.size});
  const p=f.check();assert.equal(p.eol_files.length,1);assert.equal(p.private_files.length,1);
}));
for(const [name,edit] of [
  ['semantic content',s=>s.replace('second','third')],
  ['trailing space',s=>s.replace('first  ','first ')],
  ['missing final newline',s=>s.trimEnd()]
])test('reject '+name+' even when payload hash is rebound',()=>fixture(f=>{
  f.put(f.file,edit(f.source));f.bind(f.file);assert.throws(f.check,/SEMANTIC_CONTENT_MISMATCH/);
}));
test('reject raw payload hash drift',()=>fixture(f=>{
  f.put(f.file,f.source.replaceAll('\n','\r\n'));assert.throws(f.check,/PAYLOAD_CHANGED/);
}));
for(const kind of ['extra','unproven','hash','size','classification'])test('reject private asset '+kind,()=>fixture(f=>{
  f.put('asset.json','{}');const a=f.bind('asset.json','PRIVATE_ASSET_RELEASE');
  if(kind==='extra')f.m.files=[];
  if(kind!=='unproven')f.assets.assets=[{relative_path:a.path,sha256:kind==='hash'?'0'.repeat(64):a.sha256,size:kind==='size'?99:a.size}];
  if(kind==='classification')a.source_class='GIT_SOURCE';
  assert.throws(f.check,/UNBOUND_FILE|PRIVATE_PROVENANCE/);
}));
for(const kind of ['staged','deletion','rename'])test('reject '+kind,()=>fixture(f=>{
  if(kind==='staged'){f.put(f.file,f.source.replaceAll('\n','\r\n'));f.bind(f.file);f.git('add',f.file);}
  if(kind==='deletion')fs.unlinkSync(path.join(f.root,f.file));
  if(kind==='rename')f.git('mv',f.file,'renamed.txt');
  assert.throws(f.check,/UNEXPECTED_STATUS/);
}));
test('reject symlink traversal and path escape',()=>fixture(f=>{
  f.put('target/asset.json','{}');fs.symlinkSync(path.join(f.root,'target'),path.join(f.root,'linked'),process.platform==='win32'?'junction':'dir');
  f.bind('target/asset.json','PRIVATE_ASSET_RELEASE');f.assets.assets=[{relative_path:'target/asset.json',sha256:sha(Buffer.from('{}')),size:2}];
  assert.throws(f.check,/REPARSE|UNBOUND_FILE/);
  fs.unlinkSync(path.join(f.root,'linked')); // only this fixture's link
  f.m.files=[{path:'../asset.json',source_class:'PRIVATE_ASSET_RELEASE',size:2,sha256:sha(Buffer.from('{}'))}];
  assert.throws(f.check,/UNBOUND_FILE/); // escaped manifest path cannot authorize the actual status path
}));
test('actual retained payload: 38 EOL-only source files and one private asset', {skip:!process.env.G105_SOURCE_REAL_INPUT},()=>{
  const {root,manifest,assetManifest,assetManifestSha256}=JSON.parse(fs.readFileSync(process.env.G105_SOURCE_REAL_INPUT));
  const bytes=fs.readFileSync(assetManifest);assert.equal(sha(bytes),assetManifestSha256.toLowerCase());
  const p=verifyKrmMaterializedSource(root,JSON.parse(fs.readFileSync(manifest)),JSON.parse(bytes));
  assert.equal(p.eol_files.length,38);assert.equal(p.private_files.length,1);
  assert.equal(p.private_files[0].path,'public/ro/client/effects/bbonline-card-synthesis/assets.json');
});
