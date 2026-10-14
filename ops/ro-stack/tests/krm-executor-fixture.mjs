import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { KRM,krmDigest,krmAdditiveSqlRetention } from '../krm-release-identity.mjs';
import { manifestDigest } from '../web-complete-manifest.mjs';
import { hash,writeNew,read,at,reference,identities,STATE,atomic,phaseRows,STAGES } from '../krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';

export function fixture({realPayload=false,rolloverPrecursor=false,initialFence}={}) {
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-executor-'))),root=path.join(base,'runtime'),bundleRoot=path.join(base,'admitted');
  fs.mkdirSync(root);fs.mkdirSync(bundleRoot);
  const put=(r,p,bytes)=>{const f=at(r,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,bytes);return hash(f);};
  const rows=[['ops/ro-stack/dashboard/app.js','GIT_SOURCE','web-old','web-new'],
    ['public/ro/fixture.png','PRIVATE_ASSET_RELEASE','image-old','image-new'],
    ['public/ro/created.png','PRIVATE_ASSET_RELEASE',null,'new-image']];
  if(rolloverPrecursor)rows.push(['ops/ro-stack/ro-stack.ps1','GIT_SOURCE','launcher-old','launcher-predecessor']);
  const files=rows.map(([p,c,old,bytes])=>({path:p,source:'payload/'+p,source_class:c,
    preimage_sha256:old===null?null:put(root,p,old),sha256:put(bundleRoot,'payload/'+p,bytes)}));
  const native=['login-server.exe','char-server.exe','map-server.exe','conf/persistent_agent_commands.json'].map(p=>({
    path:'.local/ro-stack/rathena/'+p,source:'native/'+p,sha256:put(bundleRoot,'native/'+p,'new-'+p),
    preimage_sha256:put(root,'.local/ro-stack/rathena/'+p,'old-'+p)}));
  const sql=KRM.sql.map((r,i)=>({path:r.path,source:'sql/'+i+'.sql',sha256:put(bundleRoot,'sql/'+i+'.sql','-- fixture '+i)}));
  const manifest={schema_version:'web-complete-v1',promotion_mode:KRM.mode,candidate_id:'isolated-krm',
    candidate_root:bundleRoot,production_root:root,web_git_sha:KRM.web.accepted_source_sha,candidate_commit:KRM.web.accepted_source_sha,
    candidate_native_commit:KRM.native.accepted_source_sha,asset_git_sha:KRM.assets.git_sha,
    canonical_repository:KRM.web.repository,canonical_branch:KRM.web.release_ref.slice(11),
    asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,asset_manifest_sha256:KRM.assets.manifest_sha256,
    generated_at:'isolated',file_count:files.length,total_payload_bytes:files.reduce((n,r)=>n+fs.statSync(at(bundleRoot,r.source)).size,0),
    removed_files:[],files:files.map(r=>({path:r.path,relative_path:r.path,sha256:r.sha256,candidate_sha256:r.sha256,
      source_class:r.source_class,size:fs.statSync(at(bundleRoot,r.source)).size,production_preimage:r.preimage_sha256===null?'ABSENT':'PRESENT',
      ...(r.preimage_sha256?{production_preimage_sha256:r.preimage_sha256}:{})}))};
  manifest.manifest_digest=manifestDigest(manifest);writeNew(at(bundleRoot,'manifest.json'),manifest);
  const state={...(Number.isSafeInteger(initialFence)?{fencing_generation:initialFence}:{}),baseline_mode:'GITHUB_FIRST',deployment_disposition:'PROMOTED',production_drift:'CLOSED',current_deploy_id:'previous',
    current_web_git_sha:KRM.baseline.web_sha,current_native_git_sha:KRM.baseline.native_sha,accepted_capabilities:['historical-capability'],
    last_deploy_receipt:KRM.baseline.receipt,failed_attempt_history:['preserved-failure'],first_promotion_phase:'HISTORICAL_KEEP'};
  writeNew(at(root,STATE),state);writeNew(at(bundleRoot,'baseline.json'),state);
  const rollback={schema_version:'krm-rollback-contract-v1',previous_web_sha:KRM.baseline.web_sha,previous_native_sha:KRM.baseline.native_sha,
    previous_receipt:{path:KRM.baseline.receipt,sha256:KRM.baseline.receipt_sha256},
    native_preimages:native.map(r=>({path:r.path,sha256:r.preimage_sha256})),
    web_preimages:files.map(r=>({path:r.path,sha256:r.preimage_sha256,action:r.preimage_sha256===null?'REMOVE_CREATED_PATH':'RESTORE_PREIMAGE'})),
    sql:KRM.rollback.sql,sql_paths:KRM.sql.map(r=>r.path),automatic_destructive_sql:false,
    additive_sql_retention:krmAdditiveSqlRetention(),lease_release:KRM.rollback.lease_release};
  const preflight={eligible:true,...identities(),admission_manifest_sha256:hash(at(bundleRoot,'manifest.json')),rollback_plan:rollback};
  writeNew(at(bundleRoot,'preflight.json'),preflight);
  const bundle={schema_version:'krm-admitted-bundle-v1',release:identities(),owner_task_id:KRM.owner,production_root:root,test_mode:true,
    preflight:reference(bundleRoot,at(bundleRoot,'preflight.json')),manifest:reference(bundleRoot,at(bundleRoot,'manifest.json')),
    baseline:reference(bundleRoot,at(bundleRoot,'baseline.json')),baseline_sha256:hash(at(root,STATE)),rollback,native,sql,files};
  writeNew(at(bundleRoot,'bundle.json'),bundle);
  const runtime={pass:true,counts:{login:1,char:1,map:1},pids:{login:11,char:12,map:13},dashboard_pid:9000,database_pid:20,
    openkore_runtime_count:0,procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}};
  const calls={sql:KRM.sql.map(()=>0),native:0,assets:0,web:0,start:0,stop:0},sqlState=KRM.sql.map(()=>'BEFORE');
  let failNative=false;
  const adapterFactory=ctx=>({
    snapshot:async()=>structuredClone(runtime),
    inspectSql:async i=>({state:sqlState[i],evidence:{schema:'isolated-'+i}}),
    applySql:async i=>{ctx.assertOwned();calls.sql[i]++;sqlState[i]='AFTER';},
    applyNative:async()=>{
      ctx.assertOwned();const before=structuredClone(runtime);calls.native++;calls.stop++;runtime.counts={login:0,char:0,map:0};
      if(failNative)throw Error('ISOLATED_NATIVE_INTERRUPTION');
      for(const r of ctx.bundle.native)fs.copyFileSync(at(ctx.bundleRoot,r.source),at(root,r.path));
      calls.start++;runtime.counts={login:1,char:1,map:1};runtime.pids={login:21,char:22,map:23};
      return {result:'COMPLETE',artifacts:ctx.bundle.native.map(({path,sha256,preimage_sha256})=>
        ({path,sha256,preimage_sha256})),runtime_before:before,runtime_after:structuredClone(runtime)};
    },
    verifyNative:async r=>{if(r.result!=='COMPLETE'||runtime.counts.map!==1)throw Error('ISOLATED_NATIVE_NOT_COMPLETE');return true;},
    ...(!realPayload?{applyPayload:async phase=>{
      ctx.assertOwned();calls[phase]++;
      const files=phaseRows(ctx.bundle,phase);
      const receiptFile=at(ctx.txRoot,'payload/'+phase+'/deploy-receipt.json');
      const proof=files.map(r=>{
        let backup_path=null;if(r.preimage_sha256){const b=at(ctx.txRoot,'payload/'+phase+'/backup/'+r.path);
          fs.mkdirSync(path.dirname(b),{recursive:true});fs.copyFileSync(at(root,r.path),b);backup_path=path.relative(root,b).replaceAll('\\','/');}
        fs.mkdirSync(path.dirname(at(root,r.path)),{recursive:true});fs.copyFileSync(at(ctx.bundleRoot,r.source),at(root,r.path));
        return {path:r.path,sha256:r.sha256,preimage_sha256:r.preimage_sha256,backup_path};
      });
      runtime.dashboard_pid++;
      writeNew(receiptFile,{schema_version:'krm-payload-receipt-v1',phase,result:'COMPLETE',transaction_id:ctx.transactionId,
        lease_id:ctx.lease.lease_id,owner_task_id:KRM.owner,bundle_sha256:ctx.bundleHash,files:proof,
        ...(ctx.bundle.predecessor?{fencing_generation:ctx.lease.fencing_generation,config_identity_sha256:ctx.bundle.config_identity_sha256}:{})});
      return {receipt:reference(root,receiptFile)};
    }}:{})
  });
  const opts={root,transactionId:'isolated-transaction',bundleFile:at(bundleRoot,'bundle.json'),bundleSha256:hash(at(bundleRoot,'bundle.json')),
    owner:KRM.owner,testMode:true,adapterFactory};
  const acceptance=()=>{
    const tx=at(root,'.local/ro-stack/krm-transactions/'+opts.transactionId),j=read(at(tx,'journal.json'));
    // One acceptance directory per transaction; a finalized predecessor and its successor both accept.
    const dir=fs.existsSync(path.join(base,'acceptance'))?path.join(base,'acceptance-'+opts.transactionId):path.join(base,'acceptance');
    fs.mkdirSync(dir);
    const a={schema_version:'krm-acceptance-v1',transaction_id:opts.transactionId,lease_id:j.lease.lease_id,
      bundle_sha256:opts.bundleSha256,release:identities(),gates:{}};
    for(const key of ['functional','browser','user_visual']){const file=at(dir,key+'.json');writeNew(file,{pass:true,release:identities(),transaction_id:opts.transactionId});
      a.gates[key]={pass:true,evidence:reference(dir,file)};}
    writeNew(at(dir,'acceptance.json'),a);return {acceptanceFile:at(dir,'acceptance.json'),acceptanceSha256:hash(at(dir,'acceptance.json'))};
  };
  return {base,root,bundleRoot,bundle,opts,put,acceptance,calls,runtime,sqlState,set failNative(v){failNative=v;}};
}

// An applied v2 predecessor holds one fence across lease, journal, pending and state.
function stampPredecessorFence(f,fence){
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId),lease={...read(at(f.root,KRM_LEASE)),fencing_generation:fence};
  atomic(at(f.root,KRM_LEASE),lease);atomic(at(tx,'journal.json'),{...read(at(tx,'journal.json')),lease});
  if(fs.existsSync(at(f.root,KRM_PENDING)))atomic(at(f.root,KRM_PENDING),{...read(at(f.root,KRM_PENDING)),fencing_generation:fence});
  atomic(at(f.root,STATE),{...read(at(f.root,STATE)),fencing_generation:fence});
}
// Programmatic fixture only. The production contract is never relaxed: tests
// substitute the exact precursor spec in memory and restore it with cleanup.
export async function rolloverFixture({realPayload=false,terminal=false,initialFence,predecessorFence}={}) {
  const {executeKrm}=await import('../krm-release-executor.mjs');
  const originalSql=KRM.sql;
  let f;
  try {
    KRM.sql=originalSql.slice(0,3);
    f=fixture({rolloverPrecursor:true,initialFence});await executeKrm({...f.opts,action:'apply'});
    if(terminal)await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  } finally {KRM.sql=originalSql;}
  if(Number.isSafeInteger(predecessorFence)&&!terminal)stampPredecessorFence(f,predecessorFence);
  if(originalSql.length===4){f.calls.sql.push(0);f.sqlState.push('BEFORE');}
  const oldOpts={...f.opts},oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+oldOpts.transactionId),
    oldJournal=read(at(oldTx,'journal.json')),oldBundle=read(at(oldTx,'bundle/bundle.json'));
  const dir=at(f.base,'successor');fs.mkdirSync(dir);
  const b=structuredClone(oldBundle),originalSpec=structuredClone(KRM.rollover);
  const fixtureSpec=structuredClone(originalSpec);delete fixtureSpec.hub_package;
  // Scenario fixtures choose their own predecessor mode and asset additions.
  delete fixtureSpec.asset_additions;
  // Fixtures start from a bare KRM predecessor; composite tests add their own overlays.
  const {terminal:_mode,final_receipt_sha256:_receipt,web_overlays:_overlays,...basePredecessor}=originalSpec?.predecessor||{};
  const configPath='ops/ro-stack/stack.config.psd1',launcher='ops/ro-stack/ro-stack.ps1';
  f.put(f.root,configPath,'@{ FeatureOverride = $true; Service = "old" }');
  for(const row of [...b.native,...b.sql,...b.files]) {
    const source=at(f.bundleRoot,row.source),target=at(dir,row.source);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);
    if(b.sql.includes(row))continue;
    row.preimage_sha256=hash(at(f.root,row.path));
    if(row.source_class!=='PRIVATE_ASSET_RELEASE')row.sha256=f.put(dir,row.source,'successor-'+row.path);
  }
  if(originalSql.length===4) {
    const source='sql/3.sql';
    b.sql.push({path:originalSql[3].path,source,sha256:f.put(dir,source,'-- fixture 3')});
    b.sql_adoption_count=3;
  }
  b.config=[{path:configPath,source:'config/stack.config.psd1',preimage_sha256:hash(at(f.root,configPath)),
    sha256:f.put(dir,'config/stack.config.psd1','@{ FeatureOverride = $true; Service = "Hollgrehenn" }')},
    {...b.files.find(r=>r.path===launcher)}];
  // Config rows use precisely the parent's four fields and ordering.
  b.config=b.config.map(({path,source,sha256,preimage_sha256})=>({path,source,sha256,preimage_sha256}));
  b.config_identity_sha256=krmDigest(JSON.stringify(b.config));
  const history=[reference(f.root,at(oldTx,'bundle/bundle.json')),reference(f.root,at(oldTx,'journal.json')),oldJournal.rollback];
  for(const ref of [oldBundle.preflight,oldBundle.manifest,oldBundle.baseline])
    history.push(reference(f.root,at(oldTx,'bundle/'+ref.path)));
  for(const s of STAGES) {
    history.push(oldJournal.stages[s]);const r=read(at(f.root,oldJournal.stages[s].path));
    if(r.actual.receipt)history.push(r.actual.receipt);
  }
  const terminalRefs=terminal?{final_receipt:reference(f.root,at(oldTx,'final-receipt.json')),
    closed:reference(f.root,at(oldTx,'closed.json')),lease_released:reference(f.root,at(oldTx,'lease-released.json'))}:null;
  const p={transaction_id:oldOpts.transactionId,bundle_sha256:oldOpts.bundleSha256,
    journal:reference(f.root,at(oldTx,'journal.json')),lease:terminal?null:reference(f.root,at(f.root,KRM_LEASE)),
    pending:terminal?null:reference(f.root,at(f.root,KRM_PENDING)),state:reference(f.root,at(f.root,STATE)),history,
    ...(terminal?{terminal:terminalRefs}:{})};
  const seal=ref=>{
    const destination='predecessor-evidence/'+ref.path;fs.mkdirSync(path.dirname(at(dir,destination)),{recursive:true});
    fs.copyFileSync(at(f.root,ref.path),at(dir,destination));return {path:destination,sha256:ref.sha256,original_path:ref.path};
  };
  b.predecessor={transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,
    ...Object.fromEntries(['journal','lease','pending','state'].map(k=>[k,p[k]?seal(p[k]):null])),history:p.history.map(seal),
    ...(terminal?{terminal:Object.fromEntries(Object.entries(terminalRefs).map(([k,r])=>[k,seal(r)]))}:{})};
  KRM.rollover={...fixtureSpec,predecessor:{...basePredecessor,transaction_id:p.transaction_id,
    bundle_sha256:p.bundle_sha256,journal_sha256:p.journal.sha256,lease_id:oldJournal.lease.lease_id,release:oldBundle.release,
    ...(terminal?{terminal:'FINALIZED',final_receipt_sha256:terminalRefs.final_receipt.sha256}:{})},
    config:{...originalSpec?.config,path:configPath,launcher_path:launcher,preimage_sha256:b.config[0].preimage_sha256}};
  b.rollback={...b.rollback,predecessor_bundle_sha256:p.bundle_sha256,previous_web_sha:oldBundle.release.web_sha,
    previous_native_sha:oldBundle.release.native_sha,previous_receipt:p.journal,
    native_preimages:b.native.map(r=>({path:r.path,sha256:r.preimage_sha256})),
    web_preimages:b.files.map(r=>({path:r.path,sha256:r.preimage_sha256,action:'RESTORE_PREIMAGE'})),
    config_preimages:b.config.map(r=>({path:r.path,sha256:r.preimage_sha256,action:'RESTORE_PREIMAGE'})),
    additive_sql_retention:krmAdditiveSqlRetention()};
  const m=read(at(f.bundleRoot,'manifest.json'));
  m.files=b.files.map(r=>({path:r.path,relative_path:r.path,sha256:r.sha256,candidate_sha256:r.sha256,source_class:r.source_class,
    size:fs.statSync(at(dir,r.source)).size,production_preimage:'PRESENT',production_preimage_sha256:r.preimage_sha256}));
  m.total_payload_bytes=m.files.reduce((n,r)=>n+r.size,0);m.manifest_digest=manifestDigest(m);
  writeNew(at(dir,'manifest.json'),m);b.manifest=reference(dir,at(dir,'manifest.json'));
  writeNew(at(dir,'baseline.json'),read(at(f.root,STATE)));b.baseline=reference(dir,at(dir,'baseline.json'));b.baseline_sha256=b.baseline.sha256;
  const proof={eligible:true,...identities(),entry:'GOVERNED_PREDECESSOR_ROLLOVER',predecessor:p,
    admission_manifest_sha256:b.manifest.sha256,rollback_plan:b.rollback};
  writeNew(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));
  writeNew(at(dir,'bundle.json'),b);
  Object.assign(f.opts,{transactionId:'isolated-successor',bundleFile:at(dir,'bundle.json'),bundleSha256:hash(at(dir,'bundle.json'))});
  let restoreGateEnvironment=()=>{};
  if(realPayload) {
    // Carry only this temp fixture's precursor spec into the real Node gate
    // launched by canonical PowerShell. No gate response or check is stubbed.
    // The preload rejects an executor invocation unless it is this exact
    // temp transaction's read-only TestMode payload-gate. Other Node helpers
    // (e.g. realpath) are left untouched. Production modules gain no bypass.
    const executor=fileURLToPath(new URL('../krm-release-executor.mjs',import.meta.url));
    const identity=new URL('../krm-release-identity.mjs',import.meta.url).href;
    const preload=at(f.base,'isolated-rollover-gate-preload.mjs');
    fs.writeFileSync(preload,`import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === ${JSON.stringify(executor.toLowerCase())}) {
  const args=Object.fromEntries(process.argv.slice(2).flatMap((x,i,a)=>x.startsWith('--')?[[x.slice(2),a[i+1]]]:[]));
  const root=${JSON.stringify(f.root)};
  if(args.action!=='payload-gate' || args['test-mode']!=='true' || args.transaction!==${JSON.stringify(f.opts.transactionId)} ||
    args.owner!==${JSON.stringify(KRM.owner)} || !args['production-root'] ||
    path.resolve(args['production-root']).toLowerCase()!==root.toLowerCase() ||
    !fs.realpathSync.native(root).toLowerCase().startsWith(fs.realpathSync.native(os.tmpdir()).toLowerCase()+path.sep))
    throw Error('ISOLATED_ROLLOVER_GATE_ONLY');
  const {KRM}=await import(${JSON.stringify(identity)});
  KRM.rollover=${JSON.stringify(KRM.rollover)};
}
`,{flag:'wx'});
    const previous=process.env.NODE_OPTIONS;
    process.env.NODE_OPTIONS=[previous,'--import='+pathToFileURL(preload).href].filter(Boolean).join(' ');
    restoreGateEnvironment=()=>{if(previous===undefined)delete process.env.NODE_OPTIONS;else process.env.NODE_OPTIONS=previous;};
    const isolated=f.opts.adapterFactory;
    f.opts.adapterFactory=ctx=>{
      const a=isolated(ctx);
      if(ctx.bundle.predecessor)delete a.applyPayload;
      return a;
    };
  }
  return {...f,successorBundle:b,successorRoot:dir,oldOpts,oldTx,oldJournal,
    restoreSpec:()=>{restoreGateEnvironment();KRM.rollover=originalSpec;},reseal:()=>{
      atomic(at(dir,'bundle.json'),b);f.opts.bundleSha256=hash(at(dir,'bundle.json'));
    }};
}
