// HP60 metadata producer. Lifecycle, authority publication and sealing stay in KRM.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {HP60_SUCCESSOR as S,MAIN_TOOLING_REF,assertHp60Contract} from './krm-hp60-successor.mjs';
import {HP60_PINS,hp60Profile,hp60PinnedRelease,importHp60Build} from './krm-hp60-build.mjs';
import {sealReleaseData,validateReleaseData,same,bytesHash} from './krm-release-data.mjs';
import {restoreKrmSealBinding,readKrmSealInput,loadKrmSealBinding} from './krm-release-identity.mjs';
import {verifyAppliedForwardPredecessor} from './krm-rollover-admission.mjs';
import {STATE,hash,read,verifyReference,sameHash,assertRoot} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {manifestDigest} from './web-complete-manifest.mjs';
import {SKILL516} from './krm-skill516-config.mjs';
import {archiveLimits} from './krm-finite-archive.mjs';
import {timedSync} from './krm-timing.mjs';
import {assertWebCandidateReceipt} from './krm-web-candidate-stage.mjs';
const need=(ok,code)=>{if(!ok)throw Error('KRM_HP60_PRODUCER_'+code);};
const toolRoot=fileURLToPath(new URL('../../',import.meta.url));
const json=v=>JSON.stringify(v,null,2)+'\n';
const ref=p=>({path:p,sha256:hash(p)});

// Producer tooling facts: clean canonical checkout whose HEAD is published main (equal to or contained by it).
export function assertHp60MainPinFacts(facts,repository){
  need(facts.clean===true&&facts.repository===repository&&(facts.head===facts.remote_tooling_sha||facts.head_published===true)&&
    /^[a-f0-9]{40}$/i.test(facts.head||'')&&/^[a-f0-9]{64}$/i.test(facts.fingerprint||''),'MAIN_EXACT_PIN');
}
// Inputs here are decoded from the hash-checked current bundle and original import.
// This pure assembly is also exercised with isolated evidence, never with test-mode CLI.
export function deriveHp60Producer({contract:oldContract,prior,manifest:oldManifest,build,snapshot,current,facts,limits,webCandidate=null}){
  const {bundle,journal,lease,pending,state,bundleHash,journalHash,load}=snapshot;
  need(prior.release_id===S.predecessor&&prior.owner_task_id===S.owner&&prior.sources.native.sha===S.parent&&
    oldContract.native.accepted_source_sha===S.parent&&bundle.release.native_sha===S.parent,'PARENT_SOURCE');
  need(journal.transaction_id===S.predecessor&&journal.status==='APPLIED'&&journal.revision===S.revision&&
    sameHash(journalHash,S.journal)&&lease.lease_id===S.lease&&lease.owner_task_id===S.owner&&
    lease.fencing_generation===S.fence,'PREDECESSOR_PIN');
  assertHp60MainPinFacts(facts,prior.sources.web.repository);
  const contract=structuredClone(oldContract);
  contract.tooling_ref=MAIN_TOOLING_REF;
  contract.native={...contract.native,accepted_source_sha:S.native,release_ref:build.canonical_branch.startsWith('refs/')?
    build.canonical_branch:'refs/heads/'+build.canonical_branch,release_commit:HP60_PINS.release_commit};
  need(contract.web.accepted_source_sha===S.web&&(contract.web.release_commit??S.web)===S.web,'WEB_PIN');
  contract.web={...contract.web,release_commit:S.web};
  contract.native_build=structuredClone(build.native_build);delete contract.native_build_reuse;
  need(build.native_git_sha===S.native&&build.canonical_repository===contract.native.repository,'BUILD_SOURCE');
  const predecessor={product:structuredClone(prior.predecessor.product),transaction:{transaction_id:S.predecessor,
    fence:S.fence,revision:S.revision,status:'APPLIED',receipt_sha256:journalHash}};
  const spec={terminal:'APPLIED',transaction_id:S.predecessor,owner_task_id:S.owner,lease_id:S.lease,
    bundle_sha256:bundleHash,journal_sha256:journalHash,journal_revision:S.revision,
    release:structuredClone(bundle.release),web_overlays:[]};
  contract.rollover={...contract.rollover,predecessor:spec,native_mode:'APPLY',evidence_closure:'CURRENT_BASELINE_V1',
    config:{...contract.rollover.config,mode:'ADOPT'},asset_additions:[]};
  if(oldContract.rollover?.source_config_amendment){
    const {before,...retained}=bundle.predecessor?.source_config_amendment||{};
    const previous=oldContract.rollover.predecessor;
    need(same(oldContract.rollover.source_config_amendment,SKILL516)&&same(retained,SKILL516)&&
      previous.terminal==='FINALIZED'&&oldContract.rollover.config.path===SKILL516.source.path&&
      before?.path==='.local/ro-stack/krm-transactions/'+previous.transaction_id+'/bundle/config/stack.config.psd1'&&
      sameHash(before.sha256,SKILL516.before_sha256)&&
      sameHash(bundle.config?.find(r=>r.path===SKILL516.source.path)?.sha256,SKILL516.sha256),
      'RETAINED_CONFIG_AMENDMENT');
    // The sealed predecessor already applied this exact source amendment.
    // Retain its evidence and config bytes, without requesting the operation again.
    delete contract.rollover.source_config_amendment;
  }
  hp60Profile(contract);
  // Exact approved maxima belong to this batch; the sealer checks the actual closure.
  // Do not inherit the predecessor's limits or use an uncapped legacy seal.
  contract.rollover.archive_limits=structuredClone(archiveLimits(limits));
  const manifest=structuredClone(oldManifest),byPath=new Map(oldManifest.files.map(r=>[r.path??r.relative_path,r]));
  need(byPath.size===bundle.files.length&&bundle.files.every(r=>byPath.has(r.path)),'WEB_INVENTORY');
  manifest.files=bundle.files.map(r=>{
    const original=byPath.get(r.path),observed=current.get(r.path);
    need(observed&&sameHash(observed.sha256,r.sha256)&&sameHash(original.sha256,r.sha256)&&
      observed.size===original.size&&original.source_class===r.source_class,'WEB_DRIFT:'+r.path);
    const row={...original,path:r.path,relative_path:r.path,sha256:r.sha256,candidate_sha256:r.sha256,
      production_preimage_sha256:r.sha256};delete row.production_preimage;return row;
  });
  // G8L-169: a staged clean exact checkout replaces the moved retained candidate roots.
  if(webCandidate)Object.assign(manifest,assertWebCandidateReceipt(webCandidate,{webSha:S.web,assetSha:manifest.asset_git_sha,files:manifest.files}));
  Object.assign(manifest,{candidate_native_commit:S.native,generated_at:'git:'+S.native,removed_files:[],
    file_count:manifest.files.length,total_payload_bytes:manifest.files.reduce((n,r)=>n+r.size,0)});
  manifest.manifest_digest=manifestDigest(manifest);
  const native=[...build.artifacts.map(r=>({...r,target:'.local/ro-stack/rathena/'+r.path})),
    ...build.config_artifacts.map(r=>({...r,target:'.local/ro-stack/rathena/'+r.source_path}))];
  const oldNative=new Map(bundle.native.map(r=>[r.path,r]));
  need(native.length===oldNative.size&&native.every(r=>oldNative.has(r.target)),'NATIVE_INVENTORY');
  contract.rollover.native_config_preimages=build.config_artifacts.slice(1).map(r=>{
    const target='.local/ro-stack/rathena/'+r.source_path,old=oldNative.get(target);
    return {path:target,sha256:old.sha256,action:'RESTORE_PREIMAGE'};
  });
  for(const r of bundle.config||[]){
    need(sameHash(current.get(r.path)?.sha256,r.sha256),'CONFIG_DRIFT:'+r.path);
    if(r.path===contract.rollover.config.path)Object.assign(contract.rollover.config,{sha256:r.sha256,preimage_sha256:r.sha256});
    if(r.path===contract.rollover.config.launcher_path)contract.rollover.config.launcher_sha256=r.sha256;
  }
  const inventory=[...manifest.files.map(r=>({path:r.path,sha256:r.sha256.toUpperCase(),size:r.size,source_class:r.source_class})),
    ...native.map(r=>({path:r.target,sha256:r.sha256.toUpperCase(),size:r.size,source_class:'NATIVE_BINARY'}))];
  const changes=native.flatMap(r=>{
    const old=oldNative.get(r.target),observed=current.get(r.target);
    need(observed&&sameHash(observed.sha256,old.sha256),'NATIVE_DRIFT:'+r.target);
    // HP60 has no config change; the imported config remains the e783 payload.
    if(r.source_path)need(sameHash(r.sha256,old.sha256),'NATIVE_CONFIG_CHANGED:'+r.target);
    return sameHash(r.sha256,old.sha256)?[]:[{path:r.target,operation:'REPLACE',before_sha256:old.sha256.toUpperCase(),
      after_sha256:r.sha256.toUpperCase()}];
  });
  need(changes.length>0&&prior.database.policy==='RETAIN'&&prior.database.schema_before===prior.database.schema_after,'NATIVE_ONLY');
  const release=sealReleaseData({...prior,release_id:S.transaction,kind:'NATIVE_SUCCESSOR',predecessor,inventory,changes,
    sources:{...prior.sources,native:{repository:contract.native.repository,ref:contract.native.release_ref,sha:S.native}},
    executor:{...prior.executor,sha256:facts.fingerprint},
    cutover:{executor_exact_sha:facts.head,product_version:S.transaction,mutation_scope:['NATIVE']}});
  validateReleaseData(release);assertHp60Contract(release,contract);
  verifyAppliedForwardPredecessor({release,spec,bundle,journal,lease,pending,state,load});
  return {contract,release,manifest};
}

function outputDirectory(output){
  need(path.isAbsolute(output||'')&&fs.statSync(output).isDirectory()&&
    fs.realpathSync.native(output).toLowerCase()===path.resolve(output).toLowerCase()&&
    !path.resolve(output).toLowerCase().split(path.sep).includes('ghost-island-production')&&
    fs.readdirSync(output).length===0,'FRESH_NON_PRODUCTION_OUTPUT');
  return path.resolve(output);
}
export function hp60ProducerFiles(draft,build,output){
  const files=new Map(),put=(name,v)=>{
    const bytes=Buffer.from(json(v));files.set(name,bytes);return {path:path.join(output,name),sha256:bytesHash(bytes)};
  };
  const manifestRef=put('manifest.json',draft.manifest),buildRef=put('native-build.json',build);
  const contract=structuredClone(draft.contract);
  contract.binding={manifest_sha256:manifestRef.sha256,native_build_sha256:buildRef.sha256,
    predecessor:draft.release.predecessor,release_manifest_digest:draft.release.digest};
  const contractRef=put('producer-contract.json',contract),releaseRef=put('producer-release.json',draft.release);
  const inputs={contractFile:contractRef.path,contractSha256:contractRef.sha256,releaseFile:releaseRef.path,releaseSha256:releaseRef.sha256,
    manifestPath:manifestRef.path,manifestSha256:manifestRef.sha256,buildReceipt:buildRef.path,buildSha256:buildRef.sha256,owner:S.owner};
  const inputsRef=put('seal-inputs.json',inputs);return {files,inputs,inputsRef};
}
export function produceHp60Inputs(args,facts){return timedSync('hp60.producer',()=>produceMeasured(args,facts));}
function assembleHp60Metadata(args,facts){
  const root=assertRoot(args['production-root'],false),output=outputDirectory(args.output);
  const seed=readKrmSealInput(args.inputs,args['inputs-sha256']);
  const plan=readKrmSealInput(args['capacity-plan'],args['capacity-plan-sha256']);
  const capacity=readKrmSealInput(args['capacity-result'],args['capacity-result-sha256']);
  const limits=archiveLimits(readKrmSealInput(args['archive-limits'],args['archive-limits-sha256']));
  const webCandidate=args['web-candidate']?readKrmSealInput(args['web-candidate'],args['web-candidate-sha256']):null;
  need(plan.scope==='NON_PRODUCTION'&&plan.owner===S.owner&&path.resolve(plan.outputRoot)===output&&
    Number.isSafeInteger(plan.extraBytes)&&plan.extraBytes>0&&capacity.result==='PASS'&&capacity.projectedBytes>=plan.extraBytes&&
    capacity.authority==='CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT'&&capacity.errors?.length===0&&
    sameHash(capacity.plan_sha256,args['capacity-plan-sha256']),'CAPACITY_BINDING');
  const tx=path.join(root,'.local/ro-stack/krm-transactions',S.predecessor),bundleFile=path.join(tx,'bundle/bundle.json');
  const controls=[path.join(root,STATE),path.join(root,KRM_LEASE),path.join(root,KRM_PENDING),path.join(tx,'journal.json'),bundleFile].map(ref);
  const [state,lease,pending,journal,bundle]=controls.map(r=>verifyReference(path.dirname(r.path),{path:path.basename(r.path),sha256:r.sha256}));
  need(sameHash(controls[3].sha256,S.journal)&&sameHash(controls[4].sha256,journal.bundle_sha256),'LIVE_HASH');
  const binding=restoreKrmSealBinding(bundle,path.dirname(bundleFile),verifyReference);
  const manifest=verifyReference(path.dirname(bundleFile),bundle.manifest);
  need(same(binding.release.sources.web,{repository:binding.contract.web.repository,ref:binding.contract.web.release_ref,
    sha:binding.contract.web.accepted_source_sha}),'RETAINED_WEB_SOURCE');
  const current=new Map();
  for(const r of [...bundle.files,...bundle.native,...(bundle.config||[])]){
    const p=path.resolve(root,r.path);
    need(p.toLowerCase().startsWith(path.resolve(root).toLowerCase()+path.sep)&&
      fs.realpathSync.native(p).toLowerCase()===p.toLowerCase()&&fs.lstatSync(p).isFile(),'PAYLOAD_PATH');
    current.set(r.path,{sha256:hash(p),size:fs.statSync(p).size});
    need(sameHash(current.get(r.path).sha256,r.sha256),'PAYLOAD_DRIFT:'+r.path);
  }
  const snapshot={bundle,journal,lease,pending,state,bundleHash:controls[4].sha256,journalHash:controls[3].sha256,
    load:r=>verifyReference(root,r)};
  const nextInput=structuredClone(seed);
  nextInput.contract=structuredClone(binding.contract);
  Object.assign(nextInput.contract,{owner:S.owner,tooling_ref:MAIN_TOOLING_REF,native_build:seed.contract.native_build});
  nextInput.contract.native={...nextInput.contract.native,...seed.contract.native};
  Object.assign(nextInput.contract,hp60PinnedRelease(nextInput.contract));
  nextInput.contract.rollover={...nextInput.contract.rollover,native_mode:'APPLY',
    predecessor:{...nextInput.contract.rollover.predecessor,release:{...bundle.release}}};
  nextInput.roots.metadata=toolRoot;
  // Verify pinned evidence, source, PE binaries and original tests with the existing importer.
  // No receipt/build/config bytes in Production are written or copied.
  const files=new Map(),put=(name,v)=>{
    const bytes=Buffer.from(json(v));files.set(name,bytes);return {path:path.join(output,name),sha256:bytesHash(bytes)};
  };
  const inputRef=put('native-build-input.json',nextInput);
  const build=importHp60Build(nextInput,inputRef.path,inputRef.sha256,{owner:S.owner,sha:S.native});
  const draft=deriveHp60Producer({contract:binding.contract,prior:binding.release,manifest,build,snapshot,current,facts,limits,webCandidate});
  const assembled=hp60ProducerFiles(draft,build,output),{inputs,inputsRef}=assembled;
  for(const [name,bytes] of assembled.files)files.set(name,bytes);
  put('producer-evidence.json',{schema_version:'krm-hp60-producer-evidence-v1',transaction:S.transaction,owner:S.owner,
    tooling_sha:facts.head,executor_fingerprint:facts.fingerprint,seed:ref(args.inputs),controls,
    capacity_plan:ref(args['capacity-plan']),capacity_result:ref(args['capacity-result']),
    archive_limits:ref(args['archive-limits']),web_candidate:webCandidate?ref(args['web-candidate']):null,
    payload_rows:current.size,release_digest:draft.release.digest,production_touched:false,lease_acquired:false});
  const bytes=[...files.values()].reduce((n,b)=>n+b.length,0);
  return {output,files,inputs,inputsRef,draft,controls,bytes,plan};
}
export function hp60MetadataSummary(files){
  const metadata_files=[...files].map(([path,bytes])=>({path,bytes:bytes.length,sha256:bytesHash(bytes)}));
  return {metadata_bytes:metadata_files.reduce((n,r)=>n+r.bytes,0),metadata_files};
}
export function assertHp60MetadataBudget(summary,budget){
  need(summary.metadata_bytes<=budget,
    'METADATA_BUDGET required_bytes='+summary.metadata_bytes+' budget_bytes='+budget);
}
function verifyProducerSources(args,controls){
  for(const [p,sha] of [[args.inputs,args['inputs-sha256']],[args['archive-limits'],args['archive-limits-sha256']],
    [args['capacity-plan'],args['capacity-plan-sha256']],[args['capacity-result'],args['capacity-result-sha256']],
    ...(args['web-candidate']?[[args['web-candidate'],args['web-candidate-sha256']]]:[])])
    need(sameHash(hash(p),sha),'SOURCE_CHANGED_BEFORE_OUTPUT');
  for(const r of controls)need(sameHash(hash(r.path),r.sha256),'LIVE_CHANGED_BEFORE_OUTPUT');
}
// Read-only inspection shares the exact serializer and all input/predecessor checks.
// It returns sizes and hashes only, and never enters the producer write loop.
export function inspectHp60Metadata(args,facts){
  return timedSync('hp60.metadata_inspect',()=>{
    const prepared=assembleHp60Metadata(args,facts);
    verifyProducerSources(args,prepared.controls);
    return {result:'KRM_HP60_PRODUCER_METADATA_MEASURED',...hp60MetadataSummary(prepared.files),
      budget_bytes:prepared.plan.extraBytes,within_budget:prepared.bytes<=prepared.plan.extraBytes,
      production_touched:false,output_written:false,lease_acquired:false};
  });
}
function produceMeasured(args,facts){
  const {output,files,inputs,inputsRef,draft,controls,bytes,plan}=assembleHp60Metadata(args,facts);
  assertHp60MetadataBudget(hp60MetadataSummary(files),plan.extraBytes);
  verifyProducerSources(args,controls);
  for(const [name,bytes] of files)fs.writeFileSync(path.join(output,name),bytes,{flag:'wx'});
  loadKrmSealBinding(inputs);
  for(const r of controls)need(sameHash(hash(r.path),r.sha256),'LIVE_CHANGED_AFTER_OUTPUT');
  return {result:'KRM_HP60_PRODUCER_INPUTS_READY',inputs:inputsRef,release_digest:draft.release.digest,metadata_bytes:bytes,
    archive_limits_bound:true,production_touched:false,lease_acquired:false,admission_published:false};
}
