import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { hash, Blocked } from './contracts.mjs';

export const CANONICAL_PRODUCTION='C:/Users/Administrator/ghost-island-production/ro-stack';
export const CANONICAL_NATIVE='C:/Users/Administrator/source/ghost-island-rathena';
export const LIVE_FEATURES=Object.freeze({
  refine:{role:'CI824_REFINE_TEST',accountId:2000165,charId:150107,nativeFixtureSha:'d29ee97cc4dac714c843ec0f9a77dec27851fd8d',profiles:['M1_REFINE_SETUP_V1','M1_REFINE_CLEANUP_V1'],credentials:'.local/ro-stack/ci824-refine-credentials.json'},
  storage:{role:'CI824_STORAGE_TEST',accountId:2000166,charId:150108,nativeFixtureSha:null,profiles:[],credentials:'.local/ro-stack/ci824-storage-credentials.json'},
  merchant:{role:null,accountId:null,charId:null,nativeFixtureSha:null,profiles:[],credentials:null},
  teleport:{role:null,accountId:null,charId:null,nativeFixtureSha:null,profiles:[],credentials:null},
  'auto-farm':{role:'CI824_AUTOFARM_TEST',accountId:null,charId:null,nativeFixtureSha:null,profiles:[],credentials:'.local/ro-stack/ci824-autofarm-credentials.json'},
});
export function classifyLiveAdmission(feature,snapshot) {
  const policy=LIVE_FEATURES[feature];if(!policy)throw new Blocked('LIVE_FEATURE_NOT_REGISTERED');
  const blockers=[];
  if(snapshot.pendingTransaction||snapshot.leaseStatus==='ACTIVE'||snapshot.drift!=='CLOSED')blockers.push('BLOCKED_BY_RELEASE_IN_PROGRESS');
  if(snapshot.nativeBinaryMatches!==true)blockers.push('BLOCKED_BY_NATIVE_BINARY_PROVENANCE');
  if(!policy.charId)blockers.push('BLOCKED_BY_DEDICATED_IDENTITY_ADMISSION');
  const found=policy.charId&&snapshot.identities?.find(i=>i.logicalRole===policy.role&&i.accountId===policy.accountId&&i.characterId===policy.charId&&i.testFlag===true);
  if(policy.charId&&!found)blockers.push('BLOCKED_BY_PRODUCT_DEPLOY');
  if(policy.nativeFixtureSha&&snapshot.fixtureAncestry?.[feature]!==true)blockers.push('BLOCKED_BY_PRODUCT_DEPLOY');
  if(!policy.nativeFixtureSha||!policy.profiles.length)blockers.push('BLOCKED_BY_FIXTURE_CONTRACT');
  if(!snapshot.credentials?.[feature])blockers.push('BLOCKED_BY_DEDICATED_CREDENTIALS');
  // An available identity does not itself admit a new dispatch implementation.
  if(snapshot.platformTransportAdmitted!==true)blockers.push('BLOCKED_BY_PLATFORM_TRANSPORT_BINDING');
  return {feature,result:blockers.length?'BLOCKED':'PASS',blockers:[...new Set(blockers)],
    identity:{role:policy.role,accountId:policy.accountId,charId:policy.charId},profiles:policy.profiles,
    requiredNativeFixtureSha:policy.nativeFixtureSha,productWebSha:snapshot.webSha,nativeSha:snapshot.nativeSha,assetSha:snapshot.assetSha,
    deployment:{pendingTransaction:snapshot.pendingTransaction,leaseStatus:snapshot.leaseStatus,leaseOwner:snapshot.leaseOwner,drift:snapshot.drift,nativeBinaryMatches:snapshot.nativeBinaryMatches},
    deployedDedicatedIdentity:Boolean(found),nativeFixtureAncestor:snapshot.fixtureAncestry?.[feature]??null,
    observedAt:snapshot.observedAt,gameplayMutation:false,fixtureMutation:false};
}
export async function collectLiveAdmission({workspaceRoot,productionRoot=CANONICAL_PRODUCTION,nativeRoot=CANONICAL_NATIVE}) {
  if(resolve(productionRoot).toLowerCase()!==resolve(CANONICAL_PRODUCTION).toLowerCase()||resolve(nativeRoot).toLowerCase()!==resolve(CANONICAL_NATIVE).toLowerCase())throw new Blocked('CANONICAL_ADMISSION_ROOT_REQUIRED');
  const statePath=join(productionRoot,'.local/ro-stack/production-deployment-state.json');
  const bytes=await readFile(statePath),state=JSON.parse(bytes);
  const registryPath=join(productionRoot,'docs/project-control/canonical-test-fixtures.json');
  const registryBytes=await readFile(registryPath),registry=JSON.parse(registryBytes);
  const leasePath=join(productionRoot,'.local/ro-stack/production-deployment-lease/lease.json');
  const leaseBytes=existsSync(leasePath)?await readFile(leasePath):null,lease=leaseBytes?JSON.parse(leaseBytes):null;
  const sourcePath='src/map/m1_acceptance_fixture.hpp';
  if(!/^[a-f0-9]{40}$/.test(state.current_native_git_sha??''))throw new Blocked('DEPLOYED_NATIVE_SHA_MISSING');
  const sourceBytes=execFileSync('git',['show',state.current_native_git_sha+':'+sourcePath],{cwd:nativeRoot,windowsHide:true,timeout:10000,maxBuffer:2*1024*1024});
  const snapshot={observedAt:new Date().toISOString(),webSha:state.current_web_git_sha,nativeSha:state.current_native_git_sha,assetSha:state.current_asset_git_sha??null,
    pendingTransaction:state.pending_krm_transaction??null,leaseStatus:lease?.status??state.deployment_lease,leaseOwner:lease?.owner_task_id??null,
    drift:state.production_drift,identities:registry.identities??[],credentials:{},fixtureAncestry:{},
    platformTransportAdmitted:false,nativeBinaryMatches:false,
    evidence:{stateSha256:hash(bytes),registrySha256:hash(registryBytes),leaseSha256:leaseBytes?hash(leaseBytes):null,nativeFixtureSource:{commit:state.current_native_git_sha,path:sourcePath,sha256:hash(sourceBytes)}}};
  const binaryPath=resolve(productionRoot,state.current_native_binary_path??'');
  if(binaryPath.toLowerCase().startsWith(resolve(productionRoot).toLowerCase()+'\\')) {
    const binarySha=hash(await readFile(binaryPath));snapshot.evidence.nativeBinarySha256=binarySha;
    snapshot.nativeBinaryMatches=binarySha.toLowerCase()===String(state.current_native_binary_sha256).toLowerCase();
  }
  for(const [feature,policy] of Object.entries(LIVE_FEATURES)) {
    snapshot.credentials[feature]=Boolean(policy.credentials&&existsSync(join(workspaceRoot,policy.credentials)));
    if(policy.nativeFixtureSha)try{execFileSync('git',['merge-base','--is-ancestor',policy.nativeFixtureSha,snapshot.nativeSha],{cwd:nativeRoot,windowsHide:true,timeout:10000,stdio:'pipe'});snapshot.fixtureAncestry[feature]=true;}catch(error){if(error.status!==1)throw error;snapshot.fixtureAncestry[feature]=false;}
  }
  if(hash(await readFile(statePath))!==snapshot.evidence.stateSha256)throw new Blocked('DEPLOYMENT_CHANGED_DURING_ADMISSION_READ');
  return snapshot;
}
