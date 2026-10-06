// Exact minimap asset/manager payload through the existing Web primitive.
// TestMode only: simulated lifecycle, no full Web release admission or live proof.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
// Resolve the already admitted dependency before allocating another fixture.
const require=createRequire(import.meta.url),parser=require.resolve('acorn');
assert.equal(createHash('sha256').update(fs.readFileSync(parser)).digest('hex'),'fdb08546776ec6228b03e8d02b40d4ab3255bae5f401adba7ff5dad927ac5c9c');
const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'g110-manifest-')));
const candidate=path.join(root,'candidate'),production=path.join(root,'fixture');
const hash=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const manager='ops/ro-stack/dashboard/original-minimap.js',metadata='public/ro/client/minimaps/manifest.json',asset='public/ro/client/minimaps/g8l_hub.png';
const write=(p,b)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,b);};
const manifestPath=path.join(root,'manifest.json'),receipts=[];
try {
  const files=[manager,metadata,asset].map(rel=>{
    const bytes=fs.readFileSync(rel);write(path.join(candidate,rel),bytes);
    if(rel===asset)return {path:rel,candidate_sha256:hash(bytes),production_preimage:'ABSENT'};
    const before=execFileSync('git',['show','58c5da28be951e3b2eda600770bb2c52d3380d72:'+rel]);
    write(path.join(production,rel),before);
    return {path:rel,candidate_sha256:hash(bytes),production_preimage_sha256:hash(before)};
  });
  const sentinel=path.join(production,'untouched-native-db.sentinel');write(sentinel,'unchanged');
  const plan={candidate_commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),candidate_root:candidate,production_root:production,files};
  const save=()=>write(manifestPath,JSON.stringify(plan));save();
  const tool=path.resolve('ops/ro-stack/deploy-dashboard-manifest.ps1');
  function run(args,expected) {
    const r=spawnSync('pwsh',['-NoProfile','-File',tool,'-TestMode','-Manifest',manifestPath,'-ProductionRoot',production,...args],{encoding:'utf8',windowsHide:true,timeout:30000});
    if(r.error)throw r.error;
    const out=JSON.parse(r.stdout.replace(/^\uFEFF/,''));receipts.push(out);
    assert.equal(out.error??out.result,expected,r.stdout+r.stderr);
    assert.equal(r.status,expected.endsWith('REQUIRED')?1:0,r.stdout+r.stderr);
    return out;
  }
  plan.files=files.filter(f=>f.path!==metadata);save();
  run(['-Precheck'],'MINIMAP_MANIFEST_REQUIRED');
  assert.equal(fs.existsSync(path.join(production,asset)),false);
  plan.files=files;save();
  const before=files.filter(f=>f.path!==asset).map(f=>hash(fs.readFileSync(path.join(production,f.path))));
  const pre=run(['-Precheck'],'PRECHECK_PASS');assert.equal(pre.production_touched,false);
  assert.deepEqual(files.filter(f=>f.path!==asset).map(f=>hash(fs.readFileSync(path.join(production,f.path)))),before);
  const deployed=run(['-Deploy'],'DEPLOY_PASS');
  for(const f of files)assert.equal(hash(fs.readFileSync(path.join(production,f.path))),f.candidate_sha256);
  run(['-Rollback','-ReceiptPath',deployed.receipt],'ROLLBACK_PASS');
  for(const f of files.filter(f=>f.path!==asset))assert.equal(hash(fs.readFileSync(path.join(production,f.path))),f.production_preimage_sha256);
  assert.equal(fs.existsSync(path.join(production,asset)),false);
  assert.equal(fs.readFileSync(sentinel,'utf8'),'unchanged');
  console.log(JSON.stringify({result:'ISOLATED_MINIMAP_PRIMITIVE_PASS',checks:4,payload_paths:files.map(f=>f.path),bytes:files.reduce((n,f)=>n+fs.statSync(path.join(candidate,f.path)).size,0),lifecycle:'SIMULATED',full_release_admission:'NOT_RUN',receipts},null,2));
} finally {
  if (receipts.length < 4) console.error(JSON.stringify({result:'INCOMPLETE',receipts}));
  const temp=fs.realpathSync.native(os.tmpdir())+path.sep;
  assert.ok(root.startsWith(temp)&&path.basename(root).startsWith('g110-manifest-'));
  try {fs.rmSync(root,{recursive:true,force:true});}
  catch(error){console.error('FIXTURE_CLEANUP_FAILED '+root);throw error;}
}
