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
import {bytesHash,dataHash} from '../krm-release-data.mjs';

const recordPath='docs/project-control/world-tree-gacha-v1-private-assets.json';
const media='ops/ro-stack/gacha-media.mjs',prefix='ops/ro-stack/gacha-private-assets/';
const recordBytes=fs.readFileSync(new URL('../../../'+recordPath,import.meta.url));
const record=JSON.parse(recordBytes);

test('exact gacha record is admitted and included by the source policy',()=>{
  assert.equal(webRuntimeReleaseClass(recordPath),'DASHBOARD_WEB_SOURCE');
  assert.equal(webPath(recordPath),recordPath);
  assert.deepEqual(webRuntimeReleasePaths([media,recordPath],p=>p===recordPath?recordBytes:Buffer.alloc(0)),[recordPath]);
  for(const p of [recordPath+'.bak',recordPath.replace('v1','v2'),'docs/project-control/other-private-assets.json'])
    assert.equal(webRuntimeReleaseClass(p),null,p);
});

test('the gacha runtime cannot ship without its record',()=>{
  const app='ops/ro-stack/dashboard.mjs';
  assert.throws(()=>webRuntimeReleasePaths([app,media],()=>Buffer.from("import './gacha-media.mjs';\n")),/GACHA_ASSET_RECORD_REQUIRED/);
});

test('all exact record media paths fit delivery, while adjacent assets remain excluded',()=>{
  assert.equal(record.fileCount,2145);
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
test('WEB_ONLY derives the record plus all 2145 inherited private rows, or rejects an incomplete pin',()=>{
  const derive=files=>deriveWebRelease({predecessor:predecessor(files),source:{sha:'7'.repeat(40),paths:[recordPath],read:()=>recordBytes},
    webRef:'refs/heads/fixture',owner:'G8L171_GACHA_FIXTURE',transaction:'G171_GACHA_CANDIDATE',productVersion:'G171_GACHA_CANDIDATE',
    executor:{sha:'8'.repeat(40),fingerprint:'9'.repeat(64)}});
  const d=derive([...GACHA_PRIVATE_ASSET_ROWS]);
  assert.equal(d.inventory.length,2146);assert.equal(d.private_assets.required_paths.length,2145);
  assert.equal(d.changes.length,1);assert.equal(d.changes[0].path,recordPath);
  assert.equal(d.sources.assets.sha,'2'.repeat(40));
  assert.throws(()=>derive(GACHA_PRIVATE_ASSET_ROWS.slice(1)),/GACHA_PRIVATE_ASSET_REQUIRED/);
});

function sourceFixture(t){
  const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'g171-gacha-')));
  t.after(()=>{assert.equal(path.dirname(temp),fs.realpathSync.native(os.tmpdir()));fs.rmSync(temp,{recursive:true,force:true});});
  const git=(...args)=>execFileSync('git',args,{cwd:temp,encoding:'utf8',windowsHide:true,
    env:{...process.env,GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}}).trim();
  git('init','-q');git('config','core.autocrlf','false');
  fs.mkdirSync(path.dirname(path.join(temp,recordPath)),{recursive:true});fs.writeFileSync(path.join(temp,recordPath),recordBytes);
  git('add','--',recordPath);git('commit','-q','-m','fixture');return {temp,sha:git('rev-parse','HEAD')};
}
test('complete census includes all record paths; deployable inventory requires the pinned private manifest',t=>{
  const {temp,sha}=sourceFixture(t),rows=GACHA_PRIVATE_ASSET_ROWS.map(r=>({...r,relative_path:r.path}));
  const expected=expectedPayload(temp,sha,{assets:rows},{audit:true});
  assert.equal(expected.paths.length,2146);assert.equal(expected.assets.size,2145);
  assert.ok(GACHA_PRIVATE_ASSET_ROWS.every(r=>expected.paths.includes(r.path)));
  const missing=expectedPayload(temp,sha,{assets:[]},{audit:true});
  assert.equal(missing.paths.length,2146);assert.ok(missing.closure.errors.some(e=>e.startsWith('GACHA_PRIVATE_ASSET_REQUIRED:')));
  assert.throws(()=>expectedPayload(temp,sha,{assets:[]}),/GACHA_PRIVATE_ASSET_REQUIRED/);
});
test('candidate prepare rejects missing required assets before writing any candidate files',t=>{
  const {temp,sha}=sourceFixture(t),row={path:recordPath,source_class:'GIT_SOURCE',sha256:bytesHash(recordBytes),size:recordBytes.length};
  const candidateRoot=path.join(temp,'candidate'),c={root:path.join(temp,'production'),candidateRoot,sourceRoot:temp,
    profile:{sha,paths:[],added:[],deleted:[]},releaseData:{inventory:[row]}};
  const b={product:{web_sha:sha},release:{asset_sha:'2'.repeat(40)},baseline:[row]};
  assert.throws(()=>prepareWebCandidateFiles(c,b),/GACHA_PRIVATE_ASSET_REQUIRED/);
  assert.equal(fs.existsSync(candidateRoot),false);
});
