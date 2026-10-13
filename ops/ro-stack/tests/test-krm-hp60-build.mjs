import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {HP60_PROFILE,HP60_PINS as P,HP60_PATHS,hp60Reference,assertHp60Source,assertHp60Build} from '../krm-hp60-build.mjs';
import {scopedProfile,isScopedProfile} from '../krm-scoped-native-build.mjs';
import {importExistingNativeBuild,inspectExistingNativeBuild} from '../krm-successor-contract.mjs';
import {hp60Contract} from './hp60-contract-fixture.mjs';
const root=fileURLToPath(new URL('../../..',import.meta.url));
const digest=b=>createHash('sha256').update(b).digest('hex');
test('HP60 exact source/profile is admitted through existing scoped dispatch',()=>{
  const c=hp60Contract();assert.equal(isScopedProfile(HP60_PROFILE),true);assert.equal(scopedProfile(c),c.native_build);
  assert.equal(assertHp60Source({head:P.source,tree:P.tree,parent:P.parent,clean:true,repository:P.repository,delta:[...HP60_PATHS].sort()}),true);
});
for(const [name,mutate] of [
  ['old source',c=>c.native_build.source_sha=P.parent],['tree',c=>c.native_build.source_tree='0'.repeat(40)],
  ['parent',c=>c.native_build.parent_sha='0'.repeat(40)],['ref',c=>c.native.release_ref=P.build_ref],['pin',c=>c.native.release_commit=P.source],
  ['owner',c=>c.owner='G8L-162'],['config',c=>c.native_build.config_paths.pop()],
  ['HP60 header',c=>c.native_build.changed_runtime_paths.pop()],['evidence',c=>c.native_build.evidence.build='0'.repeat(64)],
  ['baseline',c=>c.rollover.predecessor.release.native_sha='0'.repeat(40)],['adopt',c=>c.rollover.native_mode='ADOPT'],
  ['extra override',c=>c.native_build.skip_hash=true],
])test('HP60 contract rejects '+name,()=>{const c=hp60Contract();mutate(c);assert.throws(()=>scopedProfile(c),/KRM_HP60_/);});
for(const [name,value] of [['head',P.parent],['tree','0'.repeat(40)],['parent','0'.repeat(40)],['clean',false],['repository','other'],['delta',[]]])
  test('HP60 source rejects '+name,()=>assert.throws(()=>assertHp60Source({head:P.source,tree:P.tree,parent:P.parent,
    clean:true,repository:P.repository,delta:[...HP60_PATHS].sort(),[name]:value}),/SOURCE/));
test('hash-bound evidence rejects missing/changed bytes without copying',t=>{
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'hp60-ref-')));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'proof');fs.writeFileSync(file,'proof');const ref={path:file,bytes:5,sha256:digest('proof')};
  assert.equal(hp60Reference(ref).toString(),'proof');
  fs.writeFileSync(file,'other');assert.throws(()=>hp60Reference(ref),/REFERENCE_CHANGED/);
  assert.throws(()=>hp60Reference({...ref,path:undefined}),/ABSOLUTE_PATH/);
});
test('HP60 original build receipt retains non-deployable provenance',()=>{
  const b={result:'PASS',exitCode:0,sourceSha:P.source,sourceUnchanged:true,configuration:'Release',platform:'x64',
    cleanBuild:'Rebuild',DEPLOYABLE:false,reason:'DEDICATED_IDENTITY_UNBOUND',productionTouched:false,
    leaseAcquired:false,nativeRestart:false,compiler:{installationVersion:'pinned'},binaries:{'char-server.exe':{},'login-server.exe':{},'map-server.exe':{}}};
  const i={sourceSha:P.source,purpose:'SOURCE_BUILD_ONLY',deployable:false,command:['MSBuild.exe','rAthena.sln','/t:Rebuild',
    '/p:Configuration=Release','/p:Platform=x64','/m:2','/nr:false','/p:CL_MPCount=2','/v:minimal']};
  assert.equal(assertHp60Build(b,i),true);
  for(const mutation of [{DEPLOYABLE:true},{sourceUnchanged:false},{exitCode:1},{nativeRestart:true},{platform:'Win32'}])
    assert.throws(()=>assertHp60Build({...b,...mutation},i),/BUILD_RECEIPT/);
  assert.throws(()=>assertHp60Build(b,{...i,command:[...i.command,'/p:SkipTests=true']}),/BUILD_INVOCATION/);
});
test('builder KRM entry requires explicit hash-bound import; old direct SHA remains closed',()=>{
  const run=spawnSync('python',[path.join(root,'scripts/build-native-candidate.py'),'--sha',P.source,
    '--promotion-mode','CI824_KRM_GOVERNED_SUCCESSOR_V1','--verify-remote-only'],{encoding:'utf8',windowsHide:true});
  assert.equal(run.status,1);assert.match(run.stdout,/KRM_HASH_BOUND_IMPORT_REQUIRED/);
});
test('retained exact HP60 build imports and re-verifies; changed receipt and owner fail closed',
  {skip:!process.env.KRM_HP60_INPUT},()=>{
    const file=process.env.KRM_HP60_INPUT,hash=digest(fs.readFileSync(file)),i=JSON.parse(fs.readFileSync(file,'utf8'));
    const b=importExistingNativeBuild(file,hash,{owner:P.owner,sha:P.source});
    assert.equal(b.native_git_sha,P.source);assert.equal(b.receipt_status,'READY_FOR_SEAL_NOT_ADMITTED');
    assert.equal(b.tests_run.length,4);assert.equal(b.production_touched,false);
    assert.deepEqual(inspectExistingNativeBuild(b,i.roots.native,i.contract),b);
    assert.throws(()=>inspectExistingNativeBuild({...b,binary_sha256:'0'.repeat(64)},i.roots.native,i.contract),/RECEIPT_CHANGED/);
    assert.throws(()=>importExistingNativeBuild(file,hash,{owner:'other',sha:P.source}),/OWNER/);
    assert.throws(()=>importExistingNativeBuild(file,'0'.repeat(64),{owner:P.owner,sha:P.source}),/HASH/);
  });
