import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {webRuntimeReleaseClass,webRuntimeReleasePaths,GACHA_PRIVATE_ASSET_ROWS,assertGachaPrivateAssetInventory} from '../web-runtime-source-policy.mjs';
import {webPath,expectedPayload} from '../web-complete-manifest.mjs';
import {deriveWebRelease} from '../krm-web-only-inputs.mjs';
import {prepareWebCandidateFiles} from '../krm-web-candidate-sources.mjs';
import {bytesHash,dataHash,validateReleaseData,validatePrivateAdditionPackage,sealReleaseData,privateAdditionProfile,GACHA_CLOSED_CONTROL_TRANSACTION} from '../krm-release-data.mjs';
import {gachaPackageMetadata} from '../krm-gacha-private-assets.mjs';
import {assertWebPublicationBytes,buildWebAuthorityProposal} from '../krm-web-authority-publication.mjs';
import {validateManifest} from '../../../scripts/materialize-web-runtime-assets.mjs';

const recordPath='docs/project-control/world-tree-gacha-v1-private-assets.json';
const media='ops/ro-stack/gacha-media.mjs',prefix='ops/ro-stack/gacha-private-assets/';
const recordBytes=fs.readFileSync(new URL('../../../'+recordPath,import.meta.url));
const record=JSON.parse(recordBytes);
const app='ops/ro-stack/dashboard.mjs';
const source={sha:'7'.repeat(40),paths:[app,media,recordPath],read:p=>p===recordPath?recordBytes:
  Buffer.from(p===app?"import './gacha-media.mjs';\n":'export const fixture=true;\n')};

test('exact gacha record is admitted and included by the source policy',()=>{
  assert.equal(webRuntimeReleaseClass(recordPath),'DASHBOARD_WEB_SOURCE');
  assert.equal(webPath(recordPath),recordPath);
  assert.deepEqual(webRuntimeReleasePaths(source.paths,source.read),[recordPath,app,media].sort());
  for(const p of [recordPath+'.bak',recordPath.replace('v1','v2'),'docs/project-control/other-private-assets.json'])
    assert.equal(webRuntimeReleaseClass(p),null,p);
});

test('the gacha runtime cannot ship without its record',()=>{
  const app='ops/ro-stack/dashboard.mjs';
  assert.throws(()=>webRuntimeReleasePaths([app,media],()=>Buffer.from("import './gacha-media.mjs';\n")),/GACHA_ASSET_RECORD_REQUIRED/);
});

test('all exact record media paths fit delivery, while adjacent assets remain excluded',()=>{
  assert.equal(record.fileCount,2766);
  for(const row of record.files)assert.equal(webPath(prefix+row.path),prefix+row.path);
  for(const p of [prefix+'unlisted.mp4',prefix+'gods/films/unlisted.mp4',prefix+'../dashboard/app.js'])
    assert.throws(()=>webPath(p),/UNAUTHORIZED_WEB_PATH|PATH/);
});

test('required private inventory is exact, and the Git record cannot supply private authority',()=>{
  const check=rows=>assertGachaPrivateAssetInventory([recordPath],()=>recordBytes,rows);
  assert.doesNotThrow(()=>check(GACHA_PRIVATE_ASSET_ROWS));
  assert.throws(()=>check(GACHA_PRIVATE_ASSET_ROWS.slice(0,-1)),/GACHA_PRIVATE_ASSET_REQUIRED/);
  for(const delta of [{sha256:'0'.repeat(64)},{size:1},{source_class:'GIT_SOURCE'}])
    assert.throws(()=>check([{...GACHA_PRIVATE_ASSET_ROWS[0],...delta},...GACHA_PRIVATE_ASSET_ROWS.slice(1)]),/GACHA_PRIVATE_ASSET_IDENTITY/);
  assert.throws(()=>assertGachaPrivateAssetInventory([recordPath],()=>Buffer.from('{}'),GACHA_PRIVATE_ASSET_ROWS),/GACHA_ASSET_RECORD_CHANGED/);
});

function predecessor(files){
  const native={repository:'https://github.com/fixture/native.git',ref:'refs/heads/main',sha:'1'.repeat(40)};
  const assets={repository:'https://github.com/fixture/assets.git',ref:'refs/heads/main',sha:'2'.repeat(40)};
  return {files,product:{deploy_id:'G171_GACHA_PREDECESSOR',fence:1,receipt_sha256:'3'.repeat(64),
    inventory_sha256:dataHash(files),native_sha:native.sha,asset_sha:assets.sha},
    transaction:{transaction_id:'G171_GACHA_PREDECESSOR',fence:1,revision:13,status:'FINALIZED',receipt_sha256:'3'.repeat(64)},
    releaseData:{sources:{native,assets},database:{schema_after:'4'.repeat(64)}},
    asset_identity:{asset_manifest_sha256:'5'.repeat(64),asset_package_sha256:'6'.repeat(64)},sql:[],config:[]};
}
test('WEB_ONLY derives the record plus all 2766 inherited private rows, or rejects an incomplete pin',()=>{
  const derive=files=>deriveWebRelease({predecessor:predecessor(files),source,
    webRef:'refs/heads/fixture',owner:'G8L171_GACHA_FIXTURE',transaction:'G171_GACHA_CANDIDATE',productVersion:'G171_GACHA_CANDIDATE',
    executor:{sha:'8'.repeat(40),fingerprint:'9'.repeat(64)}});
  const d=derive([...GACHA_PRIVATE_ASSET_ROWS]);
  assert.equal(d.inventory.length,2769);assert.equal(d.private_assets.required_paths.length,2766);
  assert.equal(d.changes.length,3);assert.equal(d.changes[0].path,recordPath);
  assert.equal(d.sources.assets.sha,'2'.repeat(40));
  assert.throws(()=>derive(GACHA_PRIVATE_ASSET_ROWS.slice(1)),/GACHA_PRIVATE_ASSET_REQUIRED/);
});

function sourceFixture(t){
  const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'g171-gacha-')));
  t.after(()=>{assert.equal(path.dirname(temp),fs.realpathSync.native(os.tmpdir()));fs.rmSync(temp,{recursive:true,force:true});});
  const git=(...args)=>execFileSync('git',args,{cwd:temp,encoding:'utf8',windowsHide:true,
    env:{...process.env,GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}}).trim();
  git('init','-q');git('config','core.autocrlf','false');
  for(const p of source.paths){fs.mkdirSync(path.dirname(path.join(temp,p)),{recursive:true});fs.writeFileSync(path.join(temp,p),source.read(p));}
  git('add','--',...source.paths);git('commit','-q','-m','fixture');return {temp,sha:git('rev-parse','HEAD')};
}
test('complete census includes all record paths; deployable inventory requires the pinned private manifest',t=>{
  const {temp,sha}=sourceFixture(t),rows=GACHA_PRIVATE_ASSET_ROWS.map(r=>({...r,relative_path:r.path}));
  const expected=expectedPayload(temp,sha,{assets:rows},{audit:true});
  assert.equal(expected.paths.length,2769);assert.equal(expected.assets.size,2766);
  assert.ok(GACHA_PRIVATE_ASSET_ROWS.every(r=>expected.paths.includes(r.path)));
  const missing=expectedPayload(temp,sha,{assets:[]},{audit:true});
  assert.equal(missing.paths.length,2769);assert.ok(missing.closure.errors.some(e=>e.startsWith('GACHA_PRIVATE_ASSET_REQUIRED:')));
  assert.throws(()=>expectedPayload(temp,sha,{assets:[]}),/GACHA_PRIVATE_ASSET_REQUIRED/);
});

function additionFixture(){
  const baseBytes=Buffer.from('retained private bytes'),old={relative_path:'public/ro/client/retained.png',size:baseBytes.length,
    sha256:bytesHash(baseBytes).toLowerCase(),source_class:'PRIVATE_PACKAGE_REQUIRED'};
  const p=predecessor([{path:old.relative_path,size:old.size,sha256:old.sha256.toUpperCase(),source_class:'PRIVATE_ASSET_RELEASE'}]);
  const packageBytes=gachaPackageMetadata({schema_version:1,assets:[old]},{});
  const pin={sources:{repository:'https://github.com/amadiz1988-boop/ghost-island-assets.git',ref:'refs/tags/world-tree-gacha-v1-fixture',sha:'a'.repeat(40)},
    manifest_sha256:bytesHash(packageBytes.manifestBytes),package_sha256:bytesHash(packageBytes.packageBytes),
    addition:{profile:'world-tree-gacha-v1-private-assets',read_contract_sha256:'b'.repeat(64),asset_release:'world-tree-gacha-v1-fixture'}};
  const args={predecessor:p,source,webRef:'refs/heads/fixture',owner:'G8L171_GACHA_FIXTURE',transaction:'G171_GACHA_CANDIDATE',productVersion:'G171_GACHA_CANDIDATE',executor:{sha:'8'.repeat(40),fingerprint:'9'.repeat(64)},privateAddition:pin};
  return {p,args,pin,...packageBytes,d:deriveWebRelease(args)};
}
test('WEB_PRIVATE_ADD admits exactly 2766 gacha additions and preserves the complete predecessor',()=>{
  const f=additionFixture(),d=validateReleaseData(f.d),m=validatePrivateAdditionPackage(d,f.manifestBytes,f.packageBytes);
  assert.equal(d.kind,'WEB_PRIVATE_ADD');assert.equal(privateAdditionProfile(d).rows.length,2766);
  assert.equal(d.changes.filter(r=>r.path.startsWith(prefix)).length,2766);assert.equal(m.asset_count,2767);
  assert.deepEqual(d.inventory.find(r=>r.path===f.p.files[0].path),f.p.files[0]);
  assert.equal(d.sources.native.sha,f.p.product.native_sha);assert.deepEqual(d.cutover.mutation_scope,['WEB','ASSETS']);
  assert.equal(d.database.policy,'RETAIN');
});
test('gacha private-add rejects row SHA, size, scope, package bytes, incomplete manifest and unpinned ref',()=>{
  const f=additionFixture();
  for(const mutate of [d=>{d.inventory.find(r=>r.path===GACHA_PRIVATE_ASSET_ROWS[0].path).sha256='0'.repeat(64);},
    d=>{d.inventory.find(r=>r.path===GACHA_PRIVATE_ASSET_ROWS[0].path).size++;},
    d=>{d.sources.assets.ref='refs/heads/unreviewed';},d=>{d.private_assets.addition.profile='other';},
    d=>{d.kind='WEB_ONLY';},d=>{d.changes.find(r=>r.path===GACHA_PRIVATE_ASSET_ROWS[0].path).operation='REPLACE';}]){
    const d=structuredClone(f.d);mutate(d);assert.throws(()=>validateReleaseData(sealReleaseData(d)));
  }
  assert.throws(()=>validatePrivateAdditionPackage(f.d,Buffer.from('{}'),f.packageBytes),/PACKAGE_BYTES/);
  const m=JSON.parse(f.manifestBytes);m.assets.pop();const mb=Buffer.from(JSON.stringify(m));
  const d=structuredClone(f.d);d.private_assets.manifest_sha256=bytesHash(mb);
  assert.throws(()=>validatePrivateAdditionPackage(sealReleaseData(d),mb,f.packageBytes),/PACKAGE/);
});
test('non-gacha WEB_ONLY ignores an adjacent gacha record without requiring private rows',()=>{
  const s={sha:source.sha,paths:[app,recordPath],read:p=>p===recordPath?recordBytes:Buffer.from('export const fixture=1;')};
  const d=deriveWebRelease({...additionFixture().args,privateAddition:undefined,predecessor:predecessor([]),source:s});
  assert.equal(d.kind,'WEB_ONLY');assert.deepEqual(d.private_assets.required_paths,[]);
  assert.deepEqual(d.changes.map(r=>r.path),[app]);assert.ok(!d.inventory.some(r=>r.path===recordPath));
});
test('generic materializer admits exact gacha manifest and rejects changed or adjacent assets',()=>{
  const {manifestBytes}=gachaPackageMetadata({schema_version:1,assets:[]},{}),m=JSON.parse(manifestBytes);
  assert.equal(validateManifest(m),m.expected_package_tree_sha256);
  for(const mutate of [x=>x.assets[0].sha256='0'.repeat(64),x=>x.assets[0].size++,x=>x.assets[0].relative_path=prefix+'unlisted.png',
    x=>x.assets[0].source_provenance.kind='AUTHORIZED_CLIENT_FILE_HASH_MATCH']){
    const x=structuredClone(m);mutate(x);assert.throws(()=>validateManifest(x));
  }
});
test('complete census excludes an unused record on a non-gacha source tree',t=>{
  const {temp,sha}=sourceFixture(t);
  fs.writeFileSync(path.join(temp,app),'export const fixture=1;');
  execFileSync('git',['add','--',app],{cwd:temp,windowsHide:true});
  execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-q','-m','non gacha'],{cwd:temp,windowsHide:true});
  const head=execFileSync('git',['rev-parse','HEAD'],{cwd:temp,encoding:'utf8',windowsHide:true}).trim();
  const v=expectedPayload(temp,head,{assets:[]});assert.deepEqual(v.paths,[app]);assert.notEqual(head,sha);
});
test('gacha release receives a main tooling admission, and publication rejects unauthenticated private bytes',()=>{
  const f=additionFixture(),p=structuredClone(f.p);
  p.product.deploy_id='PC10_G8L162_HP60_NATIVE_FORWARD_20261012';p.product.fence=41;
  p.transaction={...p.transaction,transaction_id:p.product.deploy_id,fence:41};
  const d=deriveWebRelease({...f.args,predecessor:p,source:{...source,sha:'6b18929200250339f9e32c60787006377b5fc0cb'},
    owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',transaction:'PC10_G8L169_WEB6B18_FORWARD_20261014'});
  const facts={repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',head:d.cutover.executor_exact_sha,
    remote_tooling_sha:d.cutover.executor_exact_sha,clean:true,fingerprint:d.executor.sha256};
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:facts.repository,
    tooling_ref:'refs/heads/codex/canonical-deployment-tooling-v2',tooling_sha:'c'.repeat(40),
    executor_schema:'krm-fixed-executor-v2',release_manifest_schema:'krm-release-data-v2',release_admissions:{}};
  const a=buildWebAuthorityProposal(authority,d,facts);
  assert.equal(a.release_admissions[d.release_id].tooling_pin.tooling_ref,'refs/heads/main');
  assert.throws(()=>assertWebPublicationBytes(d,p.files,source),/PRIVATE_REMOTE_REQUIRED/);
  assert.throws(()=>assertWebPublicationBytes(d,p.files,source,{proof:{remote_verified:true},payload:new Map([[GACHA_PRIVATE_ASSET_ROWS[0].path,Buffer.alloc(1)]])}),/PRIVATE_ASSET_BYTES/);
});
test('new-main gacha pin binds Web SHA, tooling SHA, ref and transaction prefix before authority publication',()=>{
  const f=additionFixture(),p=structuredClone(f.p),sha='c7f6e98d353a7582ca2d153c255e1ec1c212241a';
  p.product.deploy_id='PC10_G8L162_HP60_NATIVE_FORWARD_20261012';p.product.fence=41;
  p.transaction={...p.transaction,transaction_id:p.product.deploy_id,fence:41};
  const d=deriveWebRelease({...f.args,predecessor:p,source:{...source,sha},webRef:'refs/heads/pin/gacha-web-'+sha.slice(0,8),
    executor:{...f.args.executor,sha},owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
    transaction:'PC10_G8L169_WEBC7F6_FORWARD_20261014'});
  const facts={repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',head:sha,remote_tooling_sha:sha,
    clean:true,fingerprint:d.executor.sha256};
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:facts.repository,
    tooling_ref:'refs/heads/codex/canonical-deployment-tooling-v2',tooling_sha:'c'.repeat(40),executor_schema:'krm-fixed-executor-v2',
    release_manifest_schema:'krm-release-data-v2',release_admissions:{}};
  const a=buildWebAuthorityProposal(authority,d,facts);
  assert.equal(a.release_admissions[d.release_id].tooling_pin.tooling_ref,'refs/heads/main');
  for(const [name,mutate,code] of [
    ['Web SHA',x=>x.sources.web.sha='7'.repeat(40),'KRM_WEB_MAIN_SCOPE'],
    ['Web ref',x=>x.sources.web.ref='refs/heads/unreviewed','KRM_WEB_MAIN_SCOPE'],
    ['transaction prefix',x=>x.release_id='PC10_G8L169_WEB7777_FORWARD_20261014','KRM_WEB_MAIN_SCOPE'],
    ['tooling SHA',x=>x.cutover.executor_exact_sha='7'.repeat(40),'KRM_WEB_MAIN_SCOPE'],
    ['owner',x=>x.owner_task_id='other','KRM_WEB_MAIN_SCOPE'],
    ['adapter',x=>x.executor.adapter='other','KRM_WEB_MAIN_SCOPE'],
    ['uppercase Web SHA',x=>{x.sources.web.sha=sha.toUpperCase();x.cutover.executor_exact_sha=sha.toUpperCase();
      x.sources.web.ref='refs/heads/pin/gacha-web-'+sha.slice(0,8).toUpperCase();},'KRM_WEB_MAIN_SCOPE'],
    ['predecessor fence',x=>x.predecessor.product.fence=42,'KRM_WEB_MAIN_FINALIZED_PREDECESSOR'],
    ['predecessor status',x=>x.predecessor.transaction.status='APPLIED','KRM_WEB_MAIN_FINALIZED_PREDECESSOR'],
    ['Native SHA',x=>x.sources.native.sha='7'.repeat(40),'KRM_WEB_MAIN_FINALIZED_PREDECESSOR'],
    ['retained assets',x=>x.sources.assets.sha=p.product.asset_sha,'KRM_WEB_MAIN_FINALIZED_PREDECESSOR'],
    ['mutation scope',x=>x.cutover.mutation_scope=['WEB'],'KRM_WEB_MAIN_WEB_ONLY_SCOPE'],
    ['non-gacha kind',x=>x.kind='WEB_ONLY','KRM_WEB_PUBLICATION_EXACT_SCOPE'],
  ]){
    const changed=structuredClone(d);mutate(changed);
    assert.throws(()=>buildWebAuthorityProposal(authority,sealReleaseData(changed),facts),{message:code},name);
  }
});
test('new-main private gacha admission preserves fence41 and consumes closed fence42 for fence43',()=>{
  const f=additionFixture(),p=structuredClone(f.p),sha='e4fa1ed35286f02c1dd7a41d59d2588e73702af1';
  p.product.deploy_id='PC10_G8L162_HP60_NATIVE_FORWARD_20261012';p.product.fence=41;
  p.transaction={transaction_id:GACHA_CLOSED_CONTROL_TRANSACTION,fence:42,revision:2,status:'FAILED_CLOSED',receipt_sha256:'c'.repeat(64)};
  const d=deriveWebRelease({...f.args,predecessor:p,source:{...source,sha},webRef:'refs/heads/pin/gacha-web-'+sha.slice(0,8),
    executor:{...f.args.executor,sha},owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',transaction:'PC10_G8L169_WEBE4FA_FORWARD_20261014'}),
    facts={repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',head:sha,remote_tooling_sha:sha,clean:true,fingerprint:d.executor.sha256},
    authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:facts.repository,tooling_ref:'refs/heads/codex/canonical-deployment-tooling-v2',
      tooling_sha:'d'.repeat(40),executor_schema:'krm-fixed-executor-v2',release_manifest_schema:'krm-release-data-v2',release_admissions:{OLD:{retained:true}}},
    proposal=buildWebAuthorityProposal(authority,d,facts);
  assert.equal(d.kind,'WEB_PRIVATE_ADD');assert.equal(d.predecessor.product.fence,41);assert.equal(d.predecessor.transaction.fence+1,43);
  assert.equal(proposal.release_admissions[d.release_id].tooling_pin.tooling_ref,'refs/heads/main');
  assert.deepEqual(proposal.release_admissions.OLD,authority.release_admissions.OLD);
  assert.throws(()=>deriveWebRelease({...f.args,predecessor:p,transaction:GACHA_CLOSED_CONTROL_TRANSACTION}),/RELEASE_IDENTITY/);
});
test('candidate prepare rejects missing required assets before writing any candidate files',t=>{
  const {temp,sha}=sourceFixture(t),row={path:recordPath,source_class:'GIT_SOURCE',sha256:bytesHash(recordBytes),size:recordBytes.length};
  const candidateRoot=path.join(temp,'candidate'),c={root:path.join(temp,'production'),candidateRoot,sourceRoot:temp,
    profile:{sha,paths:[],added:[],deleted:[]},releaseData:{inventory:[row]}};
  const b={product:{web_sha:sha},release:{asset_sha:'2'.repeat(40)},baseline:[row]};
  assert.throws(()=>prepareWebCandidateFiles(c,b),/GACHA_PRIVATE_ASSET_REQUIRED/);
  assert.equal(fs.existsSync(candidateRoot),false);
});
