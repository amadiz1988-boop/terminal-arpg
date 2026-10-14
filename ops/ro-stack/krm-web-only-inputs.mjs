// WEB_ONLY v2 input producer for the G8L-169 runbook. Reads Production only
// read-only; writes exactly into a fresh, empty, non-production directory.
// Never publishes authority, acquires a lease, restarts or deploys anything.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {sealReleaseData,validateReleaseData,fixedExecutorIdentity,dataHash,bytesHash,EXECUTOR_SCHEMA,RELEASE_SCHEMA,WEB_PRIVATE_ADD,validatePrivateAdditionPackage} from './krm-release-data.mjs';
import {createGachaPrivateCandidate} from './krm-gacha-private-assets.mjs';
import {validateCutover,AUTHORITY_REF,AUTHORITY_PATH,REPOSITORY} from './krm-v2-authority.mjs';
import {effectivePredecessorInventoryHash,readClosedControlPredecessor} from './krm-rollover-admission.mjs';
import {STATE,hash,read,sameHash,at,reference,verifyReference,assertRoot} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {webRuntimeDeletionClass,webRuntimeReleasePaths,cachedReader,runtimeSupportChanges,assertRuntimeSupportEvidence,WEB_RUNTIME_SOURCE_CLASSES,assertGachaPrivateAssetInventory,GACHA_PRIVATE_ASSET_ROWS,GACHA_ASSET_RECORD_PATH} from './web-runtime-source-policy.mjs';
import {toolingRefForRelease} from './krm-hp60-successor.mjs';
import {ignoredConsoleValid} from './krm-player-browser-evidence.mjs';

const need=(ok,code)=>{if(!ok)throw Error('KRM_WEB_ONLY_INPUTS_'+code);};
const toolRoot=fileURLToPath(new URL('../../',import.meta.url));
const json=v=>JSON.stringify(v,null,2)+'\n';
const sha40=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const hex64=s=>typeof s==='string'&&/^[a-f0-9]{64}$/i.test(s);
const txId=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(s);
// Executor context accepts this owner form only (krm-web-only-executor.mjs context).
const ownerId=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(s);
const PRODUCTION='ghost-island-production';
export const TESTS_SCHEMA='v2-source-browser-tests-v1';
export const ACCEPTANCE_SCHEMA='v2-live-acceptance-v1';
export const PROPOSAL_SCHEMA='krm-web-only-authority-proposal-v1';
const FORMATTER=WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_SUPPORT.evidence_schema;

export function webTransactionId({webSha,date}){
  need(sha40(webSha),'WEB_SHA');
  const d=typeof date==='string'?date.replaceAll('-',''):'';
  need(/^20\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(d),'DATE');
  const id='PC10_G8L169_WEB'+webSha.slice(0,4).toUpperCase()+'_FORWARD_'+d;
  need(txId(id),'TRANSACTION_ID');return id;
}

// Fresh, empty, absolute, real (no reparse) directory outside any Production tree.
export function freshOutputDirectory(output,productionRoot){
  need(typeof output==='string'&&path.isAbsolute(output),'ABSOLUTE_OUTPUT_REQUIRED');
  const resolved=path.resolve(output),lower=resolved.toLowerCase();
  need(!lower.split(path.sep).includes(PRODUCTION),'OUTPUT_INSIDE_PRODUCTION');
  if(productionRoot){const r=path.resolve(productionRoot).toLowerCase();need(lower!==r&&!lower.startsWith(r+path.sep),'OUTPUT_INSIDE_PRODUCTION');}
  need(fs.existsSync(resolved)&&fs.lstatSync(resolved).isDirectory()&&
    fs.realpathSync.native(resolved).toLowerCase()===lower,'FRESH_OUTPUT_DIRECTORY_REQUIRED');
  need(fs.readdirSync(resolved).length===0,'OUTPUT_NOT_EMPTY');
  return resolved;
}
function writeOutputs(dir,files){
  const refs={};
  for(const [name,value] of files){
    const file=path.join(dir,name),bytes=Buffer.from(json(value));
    fs.writeFileSync(file,bytes,{flag:'wx'});refs[name]={path:file,sha256:bytesHash(bytes)};
  }
  return refs;
}
// Absolute path + exact current hash. Every listed evidence file must still exist unchanged.
function evidenceRef(file,kind){
  need(typeof file==='string'&&path.isAbsolute(file)&&fs.existsSync(file)&&fs.lstatSync(file).isFile(),'EVIDENCE_FILE_REQUIRED');
  const resolved=path.resolve(file);need(!resolved.toLowerCase().split(path.sep).includes(PRODUCTION),'EVIDENCE_INSIDE_PRODUCTION');
  return {kind,path:resolved,sha256:hash(resolved)};
}
function readRaw(file,code){
  need(typeof file==='string'&&path.isAbsolute(file)&&fs.existsSync(file)&&fs.lstatSync(file).isFile(),code+'_REQUIRED');
  return fs.readFileSync(file);
}
function readRawJson(file,code){
  readRaw(file,code);
  try{return read(path.resolve(file));}catch{need(false,code+'_JSON');}
}

// ---------- git ----------
function gitRun(root,args,binary=false){
  const r=spawnSync('git',args,{cwd:root,windowsHide:true,timeout:60000,maxBuffer:64*1024*1024,
    env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'},...(binary?{}:{encoding:'utf8'})});
  return r;
}
function gitText(root,...args){const r=gitRun(root,args);need(!r.error&&r.status===0,'GIT_FAILED');return r.stdout.trim();}
// Same checks as `published` in krm-web-only-executor.mjs, including the network ref.
export function verifyPublishedSource(root,ref,sha,{lsRemote}={}){
  need(path.isAbsolute(root||'')&&sha40(sha)&&/^refs\/heads\/[A-Za-z0-9_./-]+$/.test(ref||''),'SOURCE_IDENTITY');
  need(gitText(root,'rev-parse','HEAD')===sha&&gitText(root,'status','--porcelain=v1','--untracked-files=all')==='','SOURCE_NOT_CLEAN_EXACT');
  const origin=gitRun(root,['remote','get-url','origin']);
  need(!origin.error&&origin.status===0&&origin.stdout.trim()===REPOSITORY,'SOURCE_REMOTE_CHANGED');
  const r=lsRemote?lsRemote(root,ref):gitRun(root,['ls-remote','--exit-code','origin',ref]);
  need(!r.error&&r.status===0&&r.stdout.trim().split(/\s+/)[0]===sha,'SOURCE_UNPUBLISHED');
  return {sha,ref,root:path.resolve(root)};
}
export function verifyToolingRoot(root,sha){
  need(path.isAbsolute(root||'')&&sha40(sha),'TOOLING_IDENTITY');
  need(gitText(root,'rev-parse','HEAD')===sha&&gitText(root,'status','--porcelain=v1','--untracked-files=all')==='','TOOLING_NOT_CLEAN_EXACT');
  return {sha,fingerprint:fixedExecutorIdentity(root).sha256};
}
// Exact Git blobs at the Web SHA, materialized with the executor's `cat-file --filters`.
export function gitSourceTree(root,sha){
  need(sha40(sha),'WEB_SHA');
  const r=gitRun(root,['ls-tree','-r','-z',sha]);need(!r.error&&r.status===0,'GIT_TREE');
  const paths=r.stdout.split('\0').filter(Boolean).map(line=>{const [meta,p]=line.split('\t');const [mode,type]=meta.split(' ');return {mode,type,path:p};})
    .filter(x=>x.type==='blob'&&['100644','100755'].includes(x.mode)).map(x=>x.path);
  return {sha,paths,read:p=>{const b=gitRun(root,['cat-file','--filters',sha+':'+p],true);need(!b.error&&b.status===0,'GIT_MATERIALIZATION:'+p);return b.stdout;}};
}

// ---------- predecessor (read-only) ----------
// Mirrors the direct FINALIZED Native path of precheckCompositePredecessor and the
// executor baseline: identities are recomputed from hash-verified terminal records.
export function readFinalizedPredecessor(root,transaction,{closureOptions={}}={}){
  need(txId(transaction),'PREDECESSOR_TRANSACTION');
  const tx='.local/ro-stack/krm-transactions/'+transaction,file=n=>at(root,tx+'/'+n);
  need(fs.existsSync(file('journal.json')),'PREDECESSOR_JOURNAL_REQUIRED');
  const jr=reference(root,file('journal.json')),journal=verifyReference(root,jr);
  need(journal.transaction_id===transaction&&journal.status==='FINALIZED','PREDECESSOR_NOT_FINALIZED');
  const finalRef=reference(root,file('final-receipt.json')),fr=verifyReference(root,finalRef);
  need(journal.final_receipt?.path===finalRef.path&&sameHash(journal.final_receipt.sha256,finalRef.sha256),'PREDECESSOR_FINAL_RECEIPT_CHANGED');
  need(fr.result==='PROMOTED'&&(fr.transaction_id??fr.deploy_id)===transaction&&fr.deploy_id===transaction&&
    fr.bundle?.path===tx+'/bundle/bundle.json'&&sameHash(journal.bundle_sha256,fr.bundle.sha256)&&
    Number.isSafeInteger(fr.fencing_generation)&&journal.lease?.fencing_generation===fr.fencing_generation&&
    sha40(fr.release?.native_sha)&&sha40(fr.release?.asset_sha),'PREDECESSOR_RECEIPT_IDENTITY');
  for(const [n,k] of [['closed.json','receipt'],['lease-released.json','terminal_receipt']]){
    const v=verifyReference(root,reference(root,file(n)));
    need(v[k]?.path===finalRef.path&&sameHash(v[k].sha256,finalRef.sha256),'PREDECESSOR_TERMINAL_CHANGED');
  }
  need(!fs.existsSync(at(root,KRM_LEASE))&&!fs.existsSync(at(root,KRM_PENDING)),'ACTIVE_LEASE_OR_PENDING');
  const state=read(at(root,STATE));
  // An older retained failure marker is legal (assertBundleRelease "retained" branch).
  const marker=state.last_failed_transaction_closure,latest=state.latest_deployment_transaction_state;
  need(state.current_deploy_id===transaction&&state.deployment_lease==='RELEASED'&&!state.pending_krm_transaction,'PREDECESSOR_NOT_CURRENT');
  const direct=state.fencing_generation===fr.fencing_generation;
  need(direct?
    (!marker||Number.isSafeInteger(marker.fencing_generation)&&marker.fencing_generation<fr.fencing_generation)&&
    latest?.transaction_id===transaction&&latest.status==='FINALIZED'&&latest.fence===fr.fencing_generation&&
    latest.revision===journal.revision&&sameHash(latest.receipt_sha256,finalRef.sha256):
    state.fencing_generation===fr.fencing_generation+1&&latest?.status==='FAILED_CLOSED'&&
    marker?.transaction_id===latest.transaction_id&&marker.fencing_generation===state.fencing_generation,'PREDECESSOR_NOT_CURRENT');
  const bundle=verifyReference(root,fr.bundle),bundleDir=tx+'/bundle';
  need(JSON.stringify(bundle.release)===JSON.stringify(fr.release)&&Array.isArray(bundle.files)&&bundle.files.length>0&&
    Array.isArray(bundle.sql),'PREDECESSOR_BUNDLE_IDENTITY');
  const manifest=verifyReference(at(root,bundleDir),bundle.manifest);
  need(typeof manifest.asset_release==='string'&&hex64(manifest.asset_manifest_sha256)&&hex64(manifest.asset_package_sha256),'PREDECESSOR_ASSET_IDENTITY');
  const releaseData=validateCutover(read(file('release-data.json')));
  need(releaseData.release_id===transaction&&releaseData.digest===fr.release_manifest_digest&&
    releaseData.sources.native.sha===fr.release.native_sha&&releaseData.sources.assets.sha===fr.release.asset_sha&&
    releaseData.database.policy==='RETAIN'&&releaseData.database.schema_before===releaseData.database.schema_after,'PREDECESSOR_RELEASE_DATA');
  // Complete deployed Web/asset baseline: every byte is re-hashed in place (read-only).
  const files=bundle.files.map(r=>{
    need(['GIT_SOURCE','PRIVATE_ASSET_RELEASE'].includes(r.source_class)&&hex64(r.sha256),'PREDECESSOR_FILE_CLASS:'+r.path);
    const f=at(root,r.path);need(fs.existsSync(f)&&fs.lstatSync(f).isFile()&&sameHash(hash(f),r.sha256),'PREDECESSOR_PAYLOAD_DRIFT:'+r.path);
    return {path:r.path,sha256:r.sha256.toUpperCase(),size:fs.statSync(f).size,source_class:r.source_class};
  });
  need(new Set(files.map(r=>r.path.toLowerCase())).size===files.length,'PREDECESSOR_INVENTORY_COLLISION');
  const product={deploy_id:transaction,fence:fr.fencing_generation,receipt_sha256:finalRef.sha256,
    inventory_sha256:effectivePredecessorInventoryHash(files),native_sha:fr.release.native_sha,asset_sha:fr.release.asset_sha},
    control=direct?{transaction_id:transaction,fence:fr.fencing_generation,revision:journal.revision,status:'FINALIZED',receipt_sha256:finalRef.sha256}:
      readClosedControlPredecessor(root,{product,journal,release:fr.release,state,closureOptions});
  return {
    product,transaction:control,
    files,sql:bundle.sql,config:bundle.config||[],releaseData,
    asset_identity:{asset_release:manifest.asset_release,asset_manifest_sha256:manifest.asset_manifest_sha256,asset_package_sha256:manifest.asset_package_sha256},
  };
}

// ---------- release ----------
// Pure derivation from a verified predecessor and the exact Git tree. No hard-coded hashes.
export function deriveWebRelease({predecessor:p,source,webRef,owner,transaction,productVersion,executor,privateAddition}){
  need(ownerId(owner)&&txId(transaction)&&transaction!==p.product.deploy_id&&transaction!==p.transaction.transaction_id,'RELEASE_IDENTITY');
  need(sha40(executor?.sha)&&hex64(executor?.fingerprint),'EXECUTOR_IDENTITY');
  need(/^refs\/heads\/[A-Za-z0-9_./-]+$/.test(webRef||'')&&sha40(source?.sha),'WEB_SOURCE');
  const prior=new Map(p.files.map(r=>[r.path,r])),changes=[],next=new Map(prior);
  const read=cachedReader(source.read);
  const shipped=new Set(webRuntimeReleasePaths(source.paths,read));
  if(privateAddition){
    need(shipped.has(GACHA_ASSET_RECORD_PATH),'GACHA_RUNTIME_REQUIRED');
    for(const pin of GACHA_PRIVATE_ASSET_ROWS){
      need(!prior.has(pin.path),'GACHA_ASSET_ALREADY_PRESENT:'+pin.path);
      next.set(pin.path,{...pin});changes.push({path:pin.path,operation:'ADD',before_sha256:null,after_sha256:pin.sha256});
    }
  }
  assertGachaPrivateAssetInventory([...shipped],read,[...next.values()]);
  for(const file of shipped){
    const bytes=read(file),after=bytesHash(bytes),old=prior.get(file);
    if(old&&old.sha256===after){need(old.size===bytes.length,'SIZE_MISMATCH:'+file);continue;}
    need(!old||old.source_class==='GIT_SOURCE','WEB_ONLY_SOURCE_CLASS:'+file);
    changes.push({path:file,operation:old?'REPLACE':'ADD',before_sha256:old?old.sha256:null,after_sha256:after});
    next.set(file,{path:file,sha256:after,size:bytes.length,source_class:'GIT_SOURCE'});
  }
  for(const r of p.files)if(r.source_class==='GIT_SOURCE'&&webRuntimeDeletionClass(r.path)&&!shipped.has(r.path)){
    changes.push({path:r.path,operation:'DELETE',before_sha256:r.sha256,after_sha256:null});next.delete(r.path);
  }
  need(changes.length>0,'NO_WEB_CHANGES');
  changes.sort((a,b)=>a.path.localeCompare(b.path));
  const inventory=[...next.values()].sort((a,b)=>a.path.localeCompare(b.path)),d=p.releaseData;
  const release=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:transaction,owner_task_id:owner,kind:privateAddition?WEB_PRIVATE_ADD:'WEB_ONLY',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:executor.fingerprint.toUpperCase(),adapter:'canonical-dashboard'},
    sources:{web:{repository:REPOSITORY,ref:webRef,sha:source.sha},native:structuredClone(d.sources.native),assets:structuredClone(privateAddition?.sources??d.sources.assets)},
    predecessor:{product:structuredClone(p.product),transaction:structuredClone(p.transaction)},inventory,changes,
    private_assets:{manifest_sha256:privateAddition?.manifest_sha256??p.asset_identity.asset_manifest_sha256,package_sha256:privateAddition?.package_sha256??p.asset_identity.asset_package_sha256,
      ...(privateAddition?{addition:structuredClone(privateAddition.addition)}:{}),
      required_paths:inventory.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>r.path)},
    database:{policy:'RETAIN',schema_before:d.database.schema_after,schema_after:d.database.schema_after,old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:productVersion,executor_exact_sha:executor.sha,
      sql_identity:dataHash(p.sql),config_identity:dataHash(p.config||[]),web_overlay_chain:[],mutation_scope:privateAddition?['WEB','ASSETS']:['WEB'],
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,
        preimages_sha256:dataHash(changes.map(({path,before_sha256})=>({path,before_sha256})))},bundle_sha256:null}});
  validateReleaseData(release);validateCutover(release);
  need(release.sources.native.sha===p.product.native_sha&&(privateAddition||release.sources.assets.sha===p.product.asset_sha),'NON_WEB_SOURCE_CHANGED');
  return release;
}
export function authorityProposal(release,releaseRef){
  validateCutover(release);
  return {schema_version:PROPOSAL_SCHEMA,published:false,
    note:'Proposal only. A separate reviewed authority PR must publish this exact entry; this tool writes no authority.',
    authority_ref:AUTHORITY_REF,authority_path:AUTHORITY_PATH,release_id:release.release_id,
    release_file:releaseRef,
    release_admissions_entry:{[release.release_id]:{status:'ACTIVE',owner_task_id:release.owner_task_id,
      manifest_digest:release.digest,product_version:release.cutover.product_version}},
    executor_requirement:{tooling_ref:toolingRefForRelease(release),tooling_sha:release.cutover.executor_exact_sha,
      executor_fingerprint:release.executor.sha256},
    web_source:release.sources.web,predecessor:release.predecessor,
    changed_paths:release.changes.map(r=>({path:r.path,operation:r.operation})),
    dashboard_formatter_evidence_required:runtimeSupportChanges(release).length>0};
}

// ---------- raw evidence parsers ----------
// node:test built-in TAP reporter: `node --test --test-reporter=tap --test-reporter-destination=<file> ...`.
export function parseNodeTestTap(text){
  need(typeof text==='string'&&/^TAP version \d+/m.test(text),'SOURCE_TAP_FORMAT');
  need(!/^\s*not ok\b/m.test(text)&&!/^\s*Bail out!/m.test(text),'SOURCE_TEST_FAILED');
  const n=k=>{const m=[...text.matchAll(new RegExp('^# '+k+' (\\d+)\\r?$','gm'))];need(m.length===1,'SOURCE_TAP_SUMMARY');return Number(m[0][1]);};
  const s={tests:n('tests'),pass:n('pass'),fail:n('fail'),cancelled:n('cancelled'),skipped:n('skipped'),todo:n('todo')};
  need(s.tests>0&&s.pass===s.tests&&s.fail===0&&s.cancelled===0&&s.skipped===0&&s.todo===0,'SOURCE_TEST_FAILED');
  return s;
}
const viewportClass=w=>Number.isSafeInteger(w)&&w>=1024?'desktop':Number.isSafeInteger(w)&&w>0&&w<=480?'mobile':null;
// Source-mode checks that Web source cannot measure (krm-source-browser-runner not_applicable[]) are owed by the LIVE run.
// Every entry must say required_live:true and live_required_checks must list exactly those ids; anything else fails closed.
export function liveRequiredChecks(raw){
  const na=raw.not_applicable??[],list=raw.live_required_checks??[];
  need(Array.isArray(na)&&Array.isArray(list)&&na.every(x=>typeof x?.id==='string'&&x.id.length>0&&x.required_live===true)&&
    JSON.stringify(list)===JSON.stringify([...new Set(na.map(x=>x.id))].sort()),'BROWSER_LIVE_REQUIRED_CHECKS');
  return list;
}
// Step-result Browser shape written by scripts/test-g126-log-browser.mjs (evidence object,
// results[]/errors[]/console[]/screenshots[]/cleanup) and the same runner family.
// requiredLive: check ids the live result must have run and passed at both viewport classes.
export function deriveBrowserGates(raw,webSha,{requiredLive=[]}={}){
  need(raw&&typeof raw==='object'&&!Array.isArray(raw),'BROWSER_RESULT_FORMAT');
  need(raw.source===webSha,'BROWSER_SOURCE_SHA');
  need(Array.isArray(raw.results)&&raw.results.length>0&&Array.isArray(raw.errors)&&Array.isArray(raw.console)&&
    Array.isArray(raw.screenshots)&&raw.screenshots.length>0,'BROWSER_RESULT_FORMAT');
  need(raw.errors.length===0,'BROWSER_ERRORS');
  need(raw.pass!==false&&raw.productionTouched!==true&&raw.cleanup?.browser===true&&raw.cleanup?.listener===true,'BROWSER_RUN_INCOMPLETE');
  const consoleErrors=raw.console.filter(x=>x?.type==='error').length;need(consoleErrors===0,'BROWSER_CONSOLE_ERRORS');
  need(ignoredConsoleValid(raw.ignored_console_errors),'BROWSER_IGNORED_CONSOLE');
  const shots=raw.screenshots.map(s=>{
    need(typeof s?.path==='string'&&path.isAbsolute(s.path)&&hex64(s.sha256),'BROWSER_SCREENSHOT_REF');
    const r=evidenceRef(s.path,'browser-screenshot');need(sameHash(r.sha256,s.sha256),'BROWSER_SCREENSHOT_HASH_DRIFT');return r;
  });
  const gate={};
  for(const k of ['desktop','mobile']){
    const rows=raw.results.filter(r=>viewportClass(r?.width)===k),widths=[...new Set(rows.map(r=>r.width))];
    const observed=widths.length>0&&widths.every(w=>shots.some(s=>path.basename(s.path).startsWith(w+'-')));
    const pass=rows.length>0&&rows.every(r=>r.result==='PASS'&&typeof r.name==='string'&&r.name.length>0);
    const login=rows.some(r=>r.result==='PASS'&&/login/i.test(r.name)),select=rows.some(r=>r.result==='PASS'&&/select/i.test(r.name));
    gate[k]={pass,browser_observed:observed,control_count:rows.length,widths,login_select:login&&select};
  }
  need(raw.results.every(r=>viewportClass(r?.width)),'BROWSER_UNKNOWN_VIEWPORT');
  for(const k of ['desktop','mobile'])need(gate[k].pass===true&&gate[k].browser_observed===true&&gate[k].control_count>0,'BROWSER_'+k.toUpperCase()+'_GATE');
  need(gate.desktop.login_select&&gate.mobile.login_select,'PROTECTED_LOGIN_SELECT');
  const owed=liveRequiredChecks(raw);need(Array.isArray(requiredLive),'LIVE_REQUIRED_CHECKS');
  for(const id of requiredLive)need(!owed.includes(id)&&['desktop','mobile'].every(k=>
    raw.results.some(r=>r.name===id&&viewportClass(r.width)===k&&r.result==='PASS')),'LIVE_REQUIRED_CHECK_MISSING:'+id);
  const view=k=>({pass:true,browser_observed:true,control_count:gate[k].control_count,widths:gate[k].widths});
  return {desktop:view('desktop'),mobile:view('mobile'),protected_login_select:'PASS',console_errors:0,screenshots:shots,live_required_checks:owed};
}
function formatterReader(ref,json=true){
  need(path.isAbsolute(ref?.path||'')&&fs.existsSync(ref.path)&&fs.statSync(ref.path).size<=8*1024*1024&&sameHash(hash(ref.path),ref.sha256),'FORMATTER_EVIDENCE_CHANGED');
  return json?read(ref.path):fs.readFileSync(ref.path,'utf8');
}
function formatterEvidence(release,file,report,phase,deployedHash){
  const required=runtimeSupportChanges(release).length>0;
  if(!required){need(!file,'FORMATTER_EVIDENCE_NOT_ALLOWED');return [];}
  need(file,'FORMATTER_EVIDENCE_REQUIRED');
  const ref=evidenceRef(file,FORMATTER);
  assertRuntimeSupportEvidence(release,{...report,evidence:[...report.evidence,ref]},phase,{readEvidence:formatterReader,
    deployedHash:deployedHash||(()=>need(false,'DEPLOYED_HASH_UNAVAILABLE'))});
  return [ref];
}

// ---------- tests ----------
export function buildTestsEvidence({webSha,owner,release,sourceResults,browserResults,formatterEvidence:formatterFile}){
  need(sha40(webSha)&&ownerId(owner),'TESTS_IDENTITY');
  const d=validateReleaseData(release);
  need(d.sources.web.sha===webSha&&d.owner_task_id===owner,'TESTS_RELEASE_IDENTITY');
  const sourceRef=evidenceRef(sourceResults,'source-tests-node-tap'),tap=parseNodeTestTap(readRaw(sourceResults,'SOURCE_RESULTS').toString('utf8'));
  const browserRef=evidenceRef(browserResults,'source-browser-results'),g=deriveBrowserGates(readRawJson(browserResults,'BROWSER_RESULTS'),webSha);
  const report={schema_version:TESTS_SCHEMA,web_sha:webSha,owner_task_id:owner,release_id:d.release_id,manifest_digest:d.digest,
    pass:true,source_test_count:tap.tests,source_test_summary:tap,protected_login_select:g.protected_login_select,
    desktop:g.desktop,mobile:g.mobile,live_required_checks:g.live_required_checks,evidence:[sourceRef,browserRef,...g.screenshots]};
  report.evidence.push(...formatterEvidence(d,formatterFile,report,'source'));
  for(const e of report.evidence)need(sameHash(hash(e.path),e.sha256),'EVIDENCE_HASH_DRIFT');
  return report;
}

// ---------- acceptance ----------
export function buildAcceptanceEvidence({transaction,owner,webSha,manifest,tests,liveResults,formatterEvidence:formatterFile,productionRoot}){
  need(txId(transaction)&&ownerId(owner)&&sha40(webSha),'ACCEPTANCE_IDENTITY');
  const manifestRef=evidenceRef(manifest,'v2-prepare-manifest'),m=readRawJson(manifest,'MANIFEST'),d=validateReleaseData(m.release_data);
  need(m.promotion_mode==='KRM_DECLARATIVE_WEB_V2'&&m.web_git_sha===webSha&&m.candidate_commit===webSha&&
    m.web_only_governance?.transaction_id===transaction&&m.web_only_governance?.owner_task_id===owner&&
    d.release_id===transaction&&d.owner_task_id===owner&&d.sources.web.sha===webSha,'ACCEPTANCE_MANIFEST_IDENTITY');
  // The same release's tests.json names the checks the source run could not measure; the live result must carry each one.
  const testsRef=evidenceRef(tests,'source-browser-tests'),t=readRawJson(tests,'TESTS');
  need(t.schema_version===TESTS_SCHEMA&&t.web_sha===webSha&&t.owner_task_id===owner&&t.release_id===d.release_id&&
    t.manifest_digest===d.digest&&t.pass===true&&Array.isArray(t.live_required_checks)&&
    t.live_required_checks.every(x=>typeof x==='string'&&x.length>0),'ACCEPTANCE_TESTS_IDENTITY');
  const liveRef=evidenceRef(liveResults,'live-browser-results'),
    g=deriveBrowserGates(readRawJson(liveResults,'LIVE_RESULTS'),webSha,{requiredLive:t.live_required_checks});
  const report={schema_version:ACCEPTANCE_SCHEMA,transaction_id:transaction,owner_task_id:owner,web_sha:webSha,
    manifest_sha256:manifestRef.sha256,manifest_digest:m.manifest_digest,pass:true,console_errors:g.console_errors,
    protected_login_select:g.protected_login_select,desktop:g.desktop,mobile:g.mobile,live_required_checks:t.live_required_checks,
    evidence:[liveRef,testsRef,...g.screenshots]};
  const deployed=productionRoot?(p=>hash(at(path.resolve(productionRoot),p))):null;
  report.evidence.push(...formatterEvidence(d,formatterFile,report,'live',deployed));
  for(const e of report.evidence)need(sameHash(hash(e.path),e.sha256),'EVIDENCE_HASH_DRIFT');
  return report;
}

// ---------- CLI ----------
export function parseArgs(argv){
  const [command,...rest]=argv,args={};
  for(let i=0;i<rest.length;i+=2){need(/^--[a-z][a-z0-9-]*$/.test(rest[i]||'')&&typeof rest[i+1]==='string'&&!(rest[i].slice(2) in args),'ARGUMENT');args[rest[i].slice(2)]=rest[i+1];}
  return {command,args};
}
const req=(a,...k)=>{for(const x of k)need(typeof a[x]==='string'&&a[x].length>0,'MISSING_'+x.toUpperCase().replaceAll('-','_'));};
function readPinnedPrivateInputs(a){
  req(a,'private-pin','private-pin-sha256','private-manifest','private-package','private-read-contract');
  const bytes=readRaw(a['private-pin'],'PRIVATE_PIN');need(bytesHash(bytes)===a['private-pin-sha256'].toUpperCase(),'PRIVATE_PIN_HASH');
  return JSON.parse(bytes);
}
export function runCli(argv,{lsRemote}={}){
  const {command,args:a}=parseArgs(argv);
  if(command==='tx'){req(a,'web-sha','date');return {command,transaction_id:webTransactionId({webSha:a['web-sha'],date:a.date})};}
  if(command==='gacha-assets'){
    req(a,'previous-root','previous-sha','previous-manifest-sha256','previous-package-sha256','originals-root','output','capacity-plan');
    const pin=createGachaPrivateCandidate({previousRoot:a['previous-root'],previousSha:a['previous-sha'],manifestSha256:a['previous-manifest-sha256'],
      packageSha256:a['previous-package-sha256'],originalsRoot:a['originals-root'],output:a.output,capacityPlan:a['capacity-plan']});
    return {command,pin,production_touched:false,remote_push:'NOT_RUN'};
  }
  if(command==='release'){
    req(a,'production-root','predecessor-transaction','source-root','web-ref','web-sha','owner','transaction','product-version','executor-sha','output');
    const root=assertRoot(a['production-root'],false),out=freshOutputDirectory(a.output,root);
    verifyPublishedSource(path.resolve(a['source-root']),a['web-ref'],a['web-sha'],{lsRemote});
    const executor=verifyToolingRoot(path.resolve(a['tooling-root']||toolRoot),a['executor-sha']);
    const predecessor=readFinalizedPredecessor(root,a['predecessor-transaction']);
    const release=deriveWebRelease({predecessor,source:gitSourceTree(path.resolve(a['source-root']),a['web-sha']),webRef:a['web-ref'],
      owner:a.owner,transaction:a.transaction,productVersion:a['product-version'],executor,
      ...(a['private-pin']?{privateAddition:readPinnedPrivateInputs(a)}:{})});
    if(a['private-pin']){
      const pin=readPinnedPrivateInputs(a);validatePrivateAdditionPackage(release,readRaw(a['private-manifest'],'PRIVATE_MANIFEST'),readRaw(a['private-package'],'PRIVATE_PACKAGE'));
      need(bytesHash(readRaw(a['private-read-contract'],'PRIVATE_READ_CONTRACT'))===release.private_assets.addition.read_contract_sha256,'PRIVATE_READ_CONTRACT_HASH');
      const r=spawnSync('git',['ls-remote','--exit-code',pin.sources.repository,pin.sources.ref],{cwd:pin.source_root,windowsHide:true,encoding:'utf8',timeout:30000});
      need(!r.error&&r.status===0&&r.stdout.trim()===pin.sources.sha+'\t'+pin.sources.ref,'PRIVATE_UNPUBLISHED');
    }
    const releaseBytes=Buffer.from(json(release)),releaseRef={path:path.join(out,'release.json'),sha256:bytesHash(releaseBytes)};
    const refs=writeOutputs(out,[['release.json',release],['authority-proposal.json',authorityProposal(release,releaseRef)]]);
    need(refs['release.json'].sha256===releaseRef.sha256,'RELEASE_BYTES_CHANGED');
    return {command,release:refs['release.json'],authority_proposal:refs['authority-proposal.json'],manifest_digest:release.digest,
      changes:release.changes.length,production_touched:false,authority_published:false};
  }
  if(command==='tests'){
    req(a,'web-sha','owner','release','source-results','browser-results','output');
    const out=freshOutputDirectory(a.output),releaseFile=path.resolve(a.release);
    const r=buildTestsEvidence({webSha:a['web-sha'],owner:a.owner,release:readRawJson(releaseFile,'RELEASE'),
      sourceResults:a['source-results'],browserResults:a['browser-results'],formatterEvidence:a['formatter-evidence']});
    return {command,tests:writeOutputs(out,[['tests.json',r]])['tests.json'],production_touched:false};
  }
  if(command==='acceptance'){
    req(a,'transaction','owner','web-sha','manifest','tests','live-results','output');
    const prod=a['production-root']?assertRoot(a['production-root'],false):null,out=freshOutputDirectory(a.output,prod);
    const r=buildAcceptanceEvidence({transaction:a.transaction,owner:a.owner,webSha:a['web-sha'],manifest:a.manifest,tests:a.tests,
      liveResults:a['live-results'],formatterEvidence:a['formatter-evidence'],productionRoot:prod});
    return {command,acceptance:writeOutputs(out,[['acceptance.json',r]])['acceptance.json'],production_touched:false};
  }
  need(false,'UNKNOWN_COMMAND');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{console.log(JSON.stringify(runCli(process.argv.slice(2))));}
  catch(e){console.log(JSON.stringify({error:e.message}));process.exitCode=1;}
}
