import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {execFileSync} from 'node:child_process';
import { KRM,krmDigest } from '../krm-release-identity.mjs';
import { at,hash,reference,writeNew,read,verifyHistoryReference,verifyG108HubConfigRecord,
  verifyG108JobWebRecord,effectivePredecessor,G108_HUB_CORRECTION,G108_JOB_WEB,verifiedPredecessorOwner } from '../krm-executor-contract.mjs';
import { HUB_FILES,inspectHubPackageTargets,prepareRolloverConfig,rolloverRollback,
  G108_HUB_SOURCE,selectG108HubConfigSource } from '../krm-rollover-admission.mjs';
import { copyVerified,sealRolloverConfigPayloads,verifyKrmConfigSourcePaths,verifyKrmHubConfigMode,
  verifyKrmHubTargetAdmission,
  verifyKrmHubSealedPackage } from '../krm-release-bundle.mjs';
import { applyRolloverConfig } from '../krm-rollover.mjs';

function put(root,name,bytes) {
  const file=at(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);
  return file;
}
function cache(name) {
  const encoded=zlib.deflateSync(Buffer.from([0,1,1,0])),b=Buffer.alloc(28+encoded.length);
  b.writeUInt32LE(b.length,0);b.writeUInt16LE(1,4);b.write(name,8,'ascii');
  b.writeInt16LE(2,20);b.writeInt16LE(2,22);b.writeInt32LE(encoded.length,24);encoded.copy(b,28);return b;
}

test('G108 Job Web preimage backup history is opaque bytes bound to the pinned hash',t=>{
  const tx='.local/ro-stack/krm-transactions/'+G108_HUB_CORRECTION.transaction_id,
    logical=tx+'/'+G108_JOB_WEB.directory+'/payload/web/backup/'+G108_JOB_WEB.row.path,
    nested='.local/ro-stack/krm-transactions/NEXT_TX/bundle/predecessor-evidence/'+logical;
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'g108-job-backup-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  put(temp,'h/0',"import {x} from './y.mjs';\n");
  const forged={path:'h/0',original_path:logical,sha256:hash(at(temp,'h/0'))};
  assert.throws(()=>verifyHistoryReference(temp,forged),/KRM_G108_JOB_BACKUP_CHANGED/);
  assert.throws(()=>verifyHistoryReference(temp,{...forged,original_path:nested}),/KRM_G108_JOB_BACKUP_CHANGED/);
  assert.throws(()=>verifyHistoryReference(temp,{...forged,sha256:G108_JOB_WEB.row.preimage_sha256}),/KRM_G108_JOB_BACKUP_CHANGED/);
  assert.throws(()=>verifyHistoryReference(temp,{...forged,original_path:tx+'/recovery/other/payload/web/backup/x.mjs'}),/JSON/);
  const root=process.env.G108_HUB_PREDECESSOR_ROOT;
  if(!root)return;
  const actual={path:logical,sha256:G108_JOB_WEB.row.preimage_sha256};
  assert.equal(verifyHistoryReference(root,actual),null);
  put(temp,'h/1',fs.readFileSync(at(root,logical)));
  assert.equal(verifyHistoryReference(temp,{path:'h/1',original_path:nested,sha256:G108_JOB_WEB.row.preimage_sha256}),null);
});

test('accepted G108 corrected config and Job Web survive no-overlay sealed adoption',
  {skip:!process.env.G108_HUB_PREDECESSOR_ROOT},t=>{
  const root=process.env.G108_HUB_PREDECESSOR_ROOT,p=G108_HUB_CORRECTION,
    tx='.local/ro-stack/krm-transactions/'+p.transaction_id,old=read(at(root,tx+'/bundle/bundle.json')),
    journal=read(at(root,tx+'/journal.json')),terminal=read(at(root,tx+'/final-receipt.json')),records=new Map();
  const load=ref=>{records.set(ref.path,ref);return verifyHistoryReference(root,ref);};
  load(reference(root,at(root,tx+'/journal.json')));
  const corrected=verifyG108HubConfigRecord(load,terminal.config_amendment,old,journal.lease,p.bundle_sha256);
  const job=verifyG108JobWebRecord(load,terminal.web_amendment,old,journal.lease);
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'g108-config-sealed-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  let bytes=0;const history=[...records.values()].map((r,i)=>{
    const content=fs.readFileSync(at(root,r.path));bytes+=content.length;
    assert.ok(bytes<16*1024*1024,'bounded receipt fixture');
    const name='history/'+i;put(temp,name,content);return {...r,path:name,original_path:r.path};
  });
  put(temp,'final.json',fs.readFileSync(at(root,tx+'/final-receipt.json')));
  const next={predecessor:{transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,history,
    journal:history.find(r=>r.original_path===tx+'/journal.json'),
    terminal:{final_receipt:reference(temp,at(temp,'final.json'))}}};
  const effective=effectivePredecessor(next,temp,old,journal.lease);
  assert.equal(effective.chain,null);assert.deepEqual(effective.files,job.files);
  assert.deepEqual(effective.config,corrected.config);assert.equal(effective.config_identity_sha256,corrected.identity);
  const inputs=process.env.G108_SERVICE_INDEX_INPUTS;
  assert.ok(inputs,'actual prepared inputs required');
  const contract=read(at(inputs,'producer-contract.json')),manifest=read(at(inputs,'manifest.json'));
  const adopted=prepareRolloverConfig(root,manifest.candidate_root,manifest,{bundle:old},contract);
  assert.deepEqual(adopted.rows,effective.config);
  assert.equal(verifyKrmHubConfigMode({config_mode:'ADOPT',config:adopted.rows,
    config_identity_sha256:corrected.identity},{...old,config:effective.config,config_identity_sha256:corrected.identity},contract),true);
  assert.throws(()=>effectivePredecessor(next,temp,old,{...journal.lease,lease_id:'foreign'}),/KRM_G108_HUB_IDENTITY/);
  const missing=structuredClone(next);missing.predecessor.history=history.filter(r=>!r.original_path.endsWith('/reconciliation.json'));
  assert.throws(()=>effectivePredecessor(missing,temp,old,journal.lease),/KRM_PREDECESSOR_EVIDENCE_NOT_SEALED/);
  const wrong=structuredClone(next);wrong.predecessor.history.find(r=>r.original_path===terminal.config_amendment.path).sha256='0'.repeat(64);
  assert.throws(()=>effectivePredecessor(wrong,temp,old,journal.lease),/KRM_PREDECESSOR_EVIDENCE_NOT_SEALED/);
  assert.throws(()=>prepareRolloverConfig(root,manifest.candidate_root,manifest,{bundle:old},
    {...contract,rollover:{...contract.rollover,predecessor:{...contract.rollover.predecessor,bundle_sha256:'0'.repeat(64)}}}),/KRM_PREDECESSOR_BUNDLE_CHANGED/);
});
test('bound G108 predecessor owner is verified per generation without changing legacy owner',
  {skip:!process.env.G108_HUB_PREDECESSOR_ROOT},()=>{
  const root=process.env.G108_HUB_PREDECESSOR_ROOT,p=G108_HUB_CORRECTION,
    spec={transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256},base='.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle',
    b=read(at(root,base+'/bundle.json'));
  assert.equal(verifiedPredecessorOwner(spec,root,b),'G8L-108');
  assert.equal(verifiedPredecessorOwner({transaction_id:'legacy'},root,{owner_task_id:KRM.owner}),KRM.owner);
  assert.throws(()=>verifiedPredecessorOwner({...spec,bundle_sha256:'0'.repeat(64)},root,b),/OWNER_UNBOUND/);
  assert.throws(()=>verifiedPredecessorOwner({...spec,transaction_id:'foreign'},root,b),/OWNER_UNBOUND/);
  assert.throws(()=>verifiedPredecessorOwner(spec,root,{...b,producer_binding:undefined}),/BUNDLE_CHANGED/);
  // The same exact producer graph can only be resolved through the supplied
  // captured history; missing/tampered producer evidence never falls back live.
  const refs=[{path:base+'/bundle.json',sha256:p.bundle_sha256},...[b.producer_binding.contract,b.producer_binding.release,b.manifest,b.native_build]
    .map(r=>({...r,path:base+'/'+r.path}))].map(r=>({...r,original_path:r.path}));
  assert.equal(verifiedPredecessorOwner({...spec,history:refs},root,b),'G8L-108');
  for(const name of ['producer-contract.json','producer-release.json']){
    const missing=refs.filter(r=>r.path!==base+'/'+name);
    assert.throws(()=>verifiedPredecessorOwner({...spec,history:missing},root,b),/EVIDENCE_NOT_SEALED/);
    const wrong=refs.map(r=>r.path===base+'/'+name?{...r,sha256:'0'.repeat(64)}:r);
    assert.throws(()=>verifiedPredecessorOwner({...spec,history:wrong},root,b),/EVIDENCE_NOT_SEALED/);
  }
});
test('G108 accepted Git source selects missing NPCs and only their allowlist dependency',
  {skip:!process.env.G108_ACCEPTED_NATIVE_SOURCE},()=>{
  const p=G108_HUB_SOURCE,nativeRoot=process.env.G108_ACCEPTED_NATIVE_SOURCE,
    script=execFileSync('git',['-C',nativeRoot,'show',p.native_sha+':'+p.script_path],{windowsHide:true}),
    scriptBefore=script.subarray(0,script.indexOf(Buffer.from('\n// G8L-108'))),
    configBefore=Buffer.from("@{\r\n  Keep = 'unchanged'\r\n  PersistentAgentServiceNpcAllowlist = @('old_npc','G8L_HubMerchant','G8L_HubRefine','#G8L_HubStorage') // keep\r\n  Other = @(1,2)\r\n}\r\n"),
    input={nativeRoot,nativeSha:p.native_sha,scriptBefore,configBefore},result=selectG108HubConfigSource(input);
  assert.equal(krmDigest(scriptBefore),p.old_script_sha256);
  assert.equal(result.execution_admitted,false);
  assert.equal(result.rows.length,2);
  assert.ok(result.rows[0].bytes.equals(script));
  assert.equal(result.rows[0].sha256,p.script_sha256);
  assert.ok(result.rows[1].bytes.equals(Buffer.from(configBefore.toString().replace("'#G8L_HubStorage')", "'#G8L_HubStorage','G8L_HubCardSynth','G8L_HubJobChange')"))));
  assert.equal(result.rows[1].preimage_sha256,krmDigest(configBefore));
  assert.throws(()=>selectG108HubConfigSource({...input,nativeSha:'0'.repeat(40)}),/ACCEPTED_NATIVE_REQUIRED/);
  assert.throws(()=>selectG108HubConfigSource({...input,scriptBefore:Buffer.concat([scriptBefore,Buffer.from('changed')])}),/PREVIOUS_SERVICES_CHANGED/);
  assert.throws(()=>selectG108HubConfigSource({...input,configBefore:result.rows[1].bytes}),/ALLOWLIST_PREIMAGE_CHANGED/);
  assert.throws(()=>selectG108HubConfigSource({...input,configBefore:Buffer.from(configBefore.toString().replace("'G8L_HubRefine',",''))}),/ALLOWLIST_PREIMAGE_CHANGED/);
  assert.throws(()=>selectG108HubConfigSource({...input,configBefore:Buffer.from(configBefore.toString()+configBefore)}),/ALLOWLIST_LITERAL_REQUIRED/);
});
test('G108 admission rejects an older Hub package relabelled as the accepted Native SHA',t=>{
  const oldNative=KRM.native.accepted_source_sha;KRM.native.accepted_source_sha=G108_HUB_SOURCE.native_sha;
  t.after(()=>{KRM.native.accepted_source_sha=oldNative;});
  assert.throws(()=>setup(t),/G108_HUB_PACKAGE_ACCEPTED_SOURCE_MISMATCH/);
});
export function setup(t, {cardSynthesis=false,jobChange=false}={}) {
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'krm-hub-tooling-')),
    root=path.join(base,'runtime'),sourceRoot=path.join(base,'candidate'),packageRoot=path.join(base,'package'),
    bundleRoot=path.join(base,'bundle'),txRoot=path.join(root,'transaction');
  for(const dir of [root,sourceRoot,packageRoot,bundleRoot,txRoot])fs.mkdirSync(dir);
  const original=KRM.rollover;t.after(()=>{KRM.rollover=original;fs.rmSync(base,{recursive:true,force:true});});
  const prefix='.local/ro-stack/rathena/',configPath='ops/ro-stack/stack.config.psd1',
    launcher='ops/ro-stack/ro-stack.ps1';
  const config=Buffer.from("@{\r\n  Unrelated = 'keep'\r\n  PersistentAgentServiceMapAllowlist = @('prontera')\r\n  PersistentAgentServiceNpcAllowlist = @('old_npc')\r\n  PersistentAgentRefineNpcAllowlist = @('Hollgrehenn')\r\n  PersistentAgentServiceItemAllowlist = @(501)\r\n}\r\n");
  put(root,configPath,config);put(sourceRoot,configPath,config);
  put(root,launcher,'old-launcher');put(sourceRoot,launcher,'new-launcher');
  put(root,prefix+'db/import/map_cache.dat',cache('old_map'));
  put(root,prefix+'db/import/map_index.txt','old_map\t1900\r\n');
  put(root,prefix+'db/map_index.txt','prontera\t0\n');
  put(root,prefix+'conf/import/map_conf.txt','// map imports\r\n');
  put(root,prefix+'npc/scripts_custom.conf','// existing scripts\r\nnpc: npc/custom/old.txt\r\n');
  const ids=Array.from({length:348},(_,i)=>501+i),hub={internalName:'g8l_hub',mapIndex:1990,shared:true,
    instance:false,monsterSpawns:[],services:[
      {npc:'G8L_HubMerchant',displayName:'Donald J. Trump'},
      {npc:'G8L_HubRefine',displayName:'Sindri and Brok'},
      {npc:'#G8L_HubStorage',displayName:null,namePending:true}]};
  if(cardSynthesis)hub.services.push({kind:'CARD_SYNTHESIS',npc:'G8L_HubCardSynth',displayName:'Card Alchemist'});
  if(jobChange){
    ['MERCHANT','REFINE','KAFRA'].forEach((kind,i)=>{hub.services[i].kind=kind;});
    hub.services.push({kind:'JOB_CHANGE',npc:'G8L_HubJobChange',displayName:'\u8f49\u8077\u5c0e\u5e2b'});
  }
  const sources=new Map([
    ['db/import/map_cache.dat',cache('g8l_hub')],
    ['db/import/map_index.txt',Buffer.from('g8l_hub\t1990\n')],
    ['conf/import/g8l_hub_map.conf',Buffer.from('map: g8l_hub\n')],
    ['npc/custom/g8l_service_hub.txt',Buffer.from('g8l_hub,24,20,4\tscript\tSindri and Brok::G8L_HubRefine\t4_M_DWARF,{}\n')],
    ['npc/custom/g8l_service_hub_merchant.txt',Buffer.from('g8l_hub,14,20,4\tshop\tDonald J. Trump::G8L_HubMerchant\t83,501:50\n')],
    ['npc/g8l_service_hub.conf',Buffer.from('npc: npc/custom/g8l_service_hub.txt\nnpc: npc/custom/g8l_service_hub_merchant.txt\n')],
    ['hub.json',Buffer.from(JSON.stringify(hub)+'\n')],
    ['merchant-catalog.json',Buffer.from(JSON.stringify({counts:{items:348},items:ids.map(itemId=>({itemId}))})+'\n')],
    ['service-item-ids.txt',Buffer.from(ids.join(',')+'\n')]]);
  assert.deepEqual([...sources.keys()],HUB_FILES);
  const files=[...sources].map(([name,bytes])=>{put(packageRoot,name,bytes);return {path:name,sha256:krmDigest(bytes),bytes:bytes.length};});
  const packageManifest={schemaVersion:1,mode:'ISOLATED_SOURCE_PACKAGE',productionAdmission:false,
    map:'g8l_hub',mapIndex:1990,shared:true,instance:false,monsterSpawnDefinitions:0,files};
  put(packageRoot,'manifest.json',JSON.stringify(packageManifest,null,2)+'\n');
  const packageSpec={schema_version:'krm-hub-package-v1',package_root:packageRoot,
    manifest_sha256:hash(at(packageRoot,'manifest.json')),native_git_sha:KRM.native.accepted_source_sha};
  const plan=inspectHubPackageTargets(root,packageSpec,config);
  packageSpec.targets=plan.rows.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}));
  KRM.rollover={...original,hub_package:packageSpec,config:{...original.config,mode:'APPLY',path:configPath,
    launcher_path:launcher,preimage_sha256:krmDigest(config),source_sha256:krmDigest(config),
    sha256:krmDigest(plan.bytes),launcher_sha256:hash(at(sourceRoot,launcher)),
    changed_keys:['PersistentAgentServiceMapAllowlist','PersistentAgentServiceNpcAllowlist',
      'PersistentAgentRefineNpcAllowlist','PersistentAgentServiceItemAllowlist']}};
  const manifest={files:[{path:launcher,source_class:'GIT_SOURCE',sha256:hash(at(sourceRoot,launcher)),
    production_preimage_sha256:hash(at(root,launcher)),production_preimage:'PRESENT'}]};
  return {root,sourceRoot,packageRoot,bundleRoot,txRoot,configPath,launcher,config,plan,packageSpec,manifest,prefix};
}

test('Hub package plans exact merged targets and seals source paths before Native',async t=>{
  const f=setup(t),before=hash(at(f.root,f.configPath));
  const result=prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{});
  assert.equal(result.rows.length,10);assert.equal(result.payloads.length,9);
  assert.equal(hash(at(f.root,f.configPath)),before);
  assert.match(result.bytes.toString(),/Unrelated = 'keep'/);
  assert.match(result.bytes.toString(),/PersistentAgentServiceMapAllowlist = @\('prontera','g8l_hub'\)/);
  assert.match(result.bytes.toString(),/PersistentAgentServiceNpcAllowlist = @\('old_npc','G8L_HubMerchant','G8L_HubRefine','#G8L_HubStorage'\)/);
  assert.match(result.bytes.toString(),/PersistentAgentRefineNpcAllowlist = @\('Hollgrehenn','G8L_HubRefine'\)/);
  assert.equal([...result.bytes.toString().matchAll(/\b501\b/g)].length,1);
  assert.equal(result.rows.filter(x=>x.preimage_sha256===null).length,4);
  put(f.bundleRoot,'payload/'+f.launcher,'new-launcher');
  sealRolloverConfigPayloads(f.bundleRoot,result);
  for(const row of result.rows)assert.equal(hash(at(f.bundleRoot,row.source)).toLowerCase(),row.sha256.toLowerCase());
  assert.equal(verifyKrmConfigSourcePaths(result.rows,f.packageSpec),true);
  assert.throws(()=>verifyKrmConfigSourcePaths(result.rows.map((r,i)=>i===2
    ? {...r,source:'config/unreviewed.txt'}:r),f.packageSpec),/KRM_CONFIG_SOURCE_PATH_INVALID/);
  const manifest=JSON.parse(fs.readFileSync(at(f.packageRoot,'manifest.json'),'utf8'));
  copyVerified(at(f.packageRoot,'manifest.json'),at(f.bundleRoot,'hub-package/manifest.json'),
    f.packageSpec.manifest_sha256);
  const sealed={schema_version:'krm-hub-package-seal-v1',manifest:{path:'hub-package/manifest.json',
    sha256:f.packageSpec.manifest_sha256},files:manifest.files.map(row=>{
      const destination='hub-package/'+row.path;
      copyVerified(at(f.packageRoot,row.path),at(f.bundleRoot,destination),row.sha256);
      return {path:destination,sha256:row.sha256};
    })};
  assert.equal(verifyKrmHubSealedPackage(f.bundleRoot,sealed,f.packageSpec),true);
  fs.appendFileSync(at(f.bundleRoot,sealed.files[0].path),'drift');
  assert.throws(()=>verifyKrmHubSealedPackage(f.bundleRoot,sealed,f.packageSpec),
    /KRM_HUB_SEALED_SOURCE_CHANGED/);
  assert.equal(fs.existsSync(at(f.root,f.prefix+'npc/g8l_service_hub.conf')),false);
});

test('Hub config stage copies every sealed file and marks new paths for removal',async t=>{
  const f=setup(t),result=prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{});
  put(f.bundleRoot,'payload/'+f.launcher,'new-launcher');sealRolloverConfigPayloads(f.bundleRoot,result);
  const rollback=rolloverRollback({bundle:{release:{web_sha:'w',native_sha:'n'},native:[]},
    predecessor:{journal:{path:'old/journal.json',sha256:'a'.repeat(64)},bundle_sha256:'b'.repeat(64)}},f.manifest,result);
  assert.equal(rollback.config_preimages.filter(x=>x.action==='REMOVE_CREATED_PATH').length,4);
  for(const row of rollback.config_preimages.filter(x=>x.action==='RESTORE_PREIMAGE')) {
    row.backup_path='transaction/rollback/'+row.path;
    put(f.root,row.backup_path,fs.readFileSync(at(f.root,row.path)));
  }
  writeNew(at(f.root,'transaction/rollback.json'),rollback);
  writeNew(at(f.root,'transaction/journal.json'),{rollback:reference(f.root,at(f.root,'transaction/rollback.json'))});
  const ctx={root:f.root,txRoot:f.txRoot,bundleRoot:f.bundleRoot,transactionId:'hub-fixture',
    bundle:{config:result.rows,config_identity_sha256:krmDigest(JSON.stringify(result.rows))},assertOwned:()=>{}};
  const actual=await applyRolloverConfig(ctx);
  assert.equal(actual.files.length,10);
  for(const row of result.rows)assert.equal(hash(at(f.root,row.path)).toLowerCase(),row.sha256.toLowerCase());
  assert.ok(fs.readFileSync(at(f.root,f.prefix+'db/import/map_cache.dat')).includes(Buffer.from('old_map')));
  assert.ok(fs.readFileSync(at(f.root,f.prefix+'db/import/map_cache.dat')).includes(Buffer.from('g8l_hub')));
  assert.match(fs.readFileSync(at(f.root,f.prefix+'npc/scripts_custom.conf'),'utf8'),/npc: npc\/custom\/old.txt\r\nimport: npc\/g8l_service_hub.conf/);
});

test('interrupted multi-file config keeps the exact partial state for explicit recovery',async t=>{
  const f=setup(t),result=prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{});
  put(f.bundleRoot,'payload/'+f.launcher,'new-launcher');sealRolloverConfigPayloads(f.bundleRoot,result);
  const rollback={config_preimages:result.rows.map(r=>({path:r.path,sha256:r.preimage_sha256,
    action:r.preimage_sha256===null?'REMOVE_CREATED_PATH':'RESTORE_PREIMAGE'}))};
  for(const row of rollback.config_preimages.filter(x=>x.action==='RESTORE_PREIMAGE')) {
    row.backup_path='transaction/rollback/'+row.path;
    put(f.root,row.backup_path,fs.readFileSync(at(f.root,row.path)));
  }
  writeNew(at(f.root,'transaction/rollback.json'),rollback);
  writeNew(at(f.root,'transaction/journal.json'),{rollback:reference(f.root,at(f.root,'transaction/rollback.json'))});
  const ctx={root:f.root,txRoot:f.txRoot,bundleRoot:f.bundleRoot,transactionId:'hub-interrupted',
    bundle:{config:result.rows,config_identity_sha256:krmDigest(JSON.stringify(result.rows))},assertOwned:()=>{}};
  await assert.rejects(applyRolloverConfig(ctx,point=>{
    if(point==='config:file:6')throw Error('FIXTURE_INTERRUPTION');
  }),/FIXTURE_INTERRUPTION/);
  for(const row of result.rows.slice(0,7))
    assert.equal(hash(at(f.root,row.path)).toLowerCase(),row.sha256.toLowerCase());
  for(const row of result.rows.slice(7))assert.equal(fs.existsSync(at(f.root,row.path)),false);
  assert.equal(rollback.config_preimages[6].action,'REMOVE_CREATED_PATH');
  assert.equal(rollback.config_preimages[6].backup_path,undefined);
});

test('Hub-applied predecessor config is adopted without replay and rollback retains its Hub files',t=>{
  const f=setup(t),applied=prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{});
  // Model the governed predecessor that already applied the Hub config stage.
  const bytes=new Map(applied.payloads.map(x=>[x.source,x.bytes]));
  for(const row of applied.rows)put(f.root,row.path,row.path===f.launcher?'new-launcher':bytes.get(row.source));
  for(const row of applied.rows)assert.equal(hash(at(f.root,row.path)).toLowerCase(),row.sha256.toLowerCase());
  const previous={config:applied.rows,config_identity_sha256:krmDigest(JSON.stringify(applied.rows))};
  const applyConfig=KRM.rollover.config,appliedTargets=structuredClone(f.packageSpec.targets);
  const adopt=()=>{
    KRM.rollover={...KRM.rollover,config:{...applyConfig,mode:'ADOPT',preimage_sha256:applyConfig.sha256},
      hub_package:{...f.packageSpec,targets:appliedTargets.map(x=>({...x,preimage_sha256:x.sha256}))}};
  };
  adopt();
  const manifest={files:[{...f.manifest.files[0],production_preimage_sha256:hash(at(f.root,f.launcher))}]};
  const before=applied.rows.map(r=>hash(at(f.root,r.path)));
  const adopted=prepareRolloverConfig(f.root,f.sourceRoot,manifest,{bundle:previous});
  assert.equal(adopted.mode,'ADOPT');assert.deepEqual(adopted.rows,applied.rows);
  assert.equal(verifyKrmHubConfigMode({config_mode:'ADOPT',config:adopted.rows,
    config_identity_sha256:previous.config_identity_sha256},previous),true);
  assert.throws(()=>verifyKrmHubConfigMode({config_mode:'ADOPT',config:adopted.rows.slice(1),
    config_identity_sha256:previous.config_identity_sha256},previous),/KRM_HUB_CONFIG_APPLY_REQUIRED/);
  assert.throws(()=>verifyKrmHubConfigMode({config_mode:'ADOPT',config:adopted.rows,
    config_identity_sha256:'0'.repeat(64)},previous),/KRM_HUB_CONFIG_APPLY_REQUIRED/);
  assert.equal(verifyKrmHubTargetAdmission(adopted.rows.slice(2),KRM.rollover.hub_package,'ADOPT'),true);
  assert.equal(verifyKrmHubTargetAdmission(adopted.rows.slice(2).slice(1),KRM.rollover.hub_package,'ADOPT'),false);
  assert.equal(verifyKrmHubTargetAdmission(adopted.rows.slice(2),{...KRM.rollover.hub_package,
    targets:KRM.rollover.hub_package.targets.map((r,i)=>i===0?{...r,preimage_sha256:'0'.repeat(64)}:r)},'ADOPT'),false);
  assert.equal(adopted.payloads.length,9);
  const adoptedBundle=path.join(path.dirname(f.bundleRoot),'adopted-bundle');
  fs.mkdirSync(adoptedBundle);
  put(adoptedBundle,'payload/'+f.launcher,'new-launcher');
  sealRolloverConfigPayloads(adoptedBundle,adopted);
  for(const row of adopted.rows)
    assert.equal(hash(at(adoptedBundle,row.source)).toLowerCase(),row.sha256.toLowerCase());
  for(const changed of [
    {...adopted,payloads:adopted.payloads.slice(0,-1)},
    {...adopted,payloads:[...adopted.payloads.slice(0,-1),adopted.payloads[0]]},
    {...adopted,payloads:adopted.payloads.map((p,i)=>i===2?{...p,bytes:Buffer.from('drift')}:p)},
    {...adopted,payloads:adopted.payloads.map((p,i)=>i===2?{...p,size:p.size+1}:p)},
    {...adopted,payloads:adopted.payloads.map((p,i)=>i===2?{...p,source:'config/wrong-path'}:p)},
  ]) {
    const reject=path.join(path.dirname(f.bundleRoot),'reject-'+Math.random().toString(36).slice(2));
    fs.mkdirSync(reject);put(reject,'payload/'+f.launcher,'new-launcher');
    assert.throws(()=>sealRolloverConfigPayloads(reject,changed),
      /KRM_CONFIG_PAYLOAD_COVERAGE_INVALID|KRM_CONFIG_ADOPTED_COVERAGE_INVALID/);
  }
  const drifted={...previous,config:applied.rows.map((r,i)=>i===2?{...r,sha256:'0'.repeat(64)}:r)};
  assert.throws(()=>prepareRolloverConfig(f.root,f.sourceRoot,manifest,{bundle:drifted}),
    /KRM_CONFIG_ADOPTION_CHANGED/);
  assert.deepEqual(applied.rows.map(r=>hash(at(f.root,r.path))),before);
  const rollback=rolloverRollback({bundle:{release:{web_sha:'w',native_sha:'n'},native:[]},
    predecessor:{journal:{path:'old/journal.json',sha256:'a'.repeat(64)},bundle_sha256:'b'.repeat(64)}},manifest,adopted);
  assert.equal(rollback.config_preimages.length,10);
  assert.ok(rollback.config_preimages.every((x,i)=>x.action==='RESTORE_PREIMAGE' &&
    x.sha256.toLowerCase()===applied.rows[i].sha256.toLowerCase()));
  // Unpinned applied preimages, a missing Hub row or live drift all fail closed.
  KRM.rollover.hub_package.targets[4].preimage_sha256=null;
  assert.throws(()=>prepareRolloverConfig(f.root,f.sourceRoot,manifest,{bundle:previous}),/KRM_CONFIG_ADOPTION_CHANGED/);
  adopt();
  const short={config:applied.rows.slice(0,2),config_identity_sha256:krmDigest(JSON.stringify(applied.rows.slice(0,2)))};
  assert.throws(()=>prepareRolloverConfig(f.root,f.sourceRoot,manifest,{bundle:short}),/KRM_CONFIG_ADOPTION_CHANGED/);
  const hubFile=at(f.root,f.prefix+'npc/g8l_service_hub.conf'),old=fs.readFileSync(hubFile);
  fs.appendFileSync(hubFile,'drift');
  assert.throws(()=>prepareRolloverConfig(f.root,f.sourceRoot,manifest,{bundle:previous}));
  fs.writeFileSync(hubFile,old);
  assert.equal(prepareRolloverConfig(f.root,f.sourceRoot,manifest,{bundle:previous}).mode,'ADOPT');
});

test('Hub admission fails closed on package, map, target and preimage drift',t=>{
  const f=setup(t);
  const expectFailure=(change,pattern)=>{
    const restore=change();assert.throws(()=>prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{}),pattern);restore();
  };
  expectFailure(()=>{const old=f.packageSpec.targets[0].sha256;f.packageSpec.targets[0].sha256='0'.repeat(64);
    return ()=>f.packageSpec.targets[0].sha256=old;},/KRM_HUB_TARGET_HASH_CHANGED/);
  expectFailure(()=>{const file=at(f.packageRoot,'service-item-ids.txt'),old=fs.readFileSync(file);
    fs.appendFileSync(file,',999');return ()=>fs.writeFileSync(file,old);},/KRM_HUB_SOURCE_CHANGED/);
  expectFailure(()=>{const file=at(f.root,f.prefix+'db/import/map_index.txt'),old=fs.readFileSync(file);
    fs.writeFileSync(file,'g8l_hub\t1990\n');return ()=>fs.writeFileSync(file,old);},/KRM_HUB_MAP_INDEX_COLLISION/);
  expectFailure(()=>{const file=at(f.root,f.prefix+'db/import/map_cache.dat'),old=fs.readFileSync(file);
    fs.writeFileSync(file,cache('g8l_hub'));return ()=>fs.writeFileSync(file,old);},/KRM_HUB_MAP_CACHE_COLLISION/);
  expectFailure(()=>{const file=at(f.root,f.configPath),old=fs.readFileSync(file);
    fs.appendFileSync(file,'unreviewed');return ()=>fs.writeFileSync(file,old);},/KRM_CONFIG_SOURCE_OR_PREIMAGE_CHANGED/);
});


test('G106 exact fourth CardSynth service extends only its bound Hub NPC allowlist',t=>{
  const f=setup(t,{cardSynthesis:true}),before=hash(at(f.root,f.configPath));
  const result=prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{});
  assert.match(result.bytes.toString(),/PersistentAgentServiceNpcAllowlist = @\('old_npc','G8L_HubMerchant','G8L_HubRefine','#G8L_HubStorage','G8L_HubCardSynth'\)/);
  assert.match(result.bytes.toString(),/PersistentAgentServiceMapAllowlist = @\('prontera','g8l_hub'\)/);
  assert.match(result.bytes.toString(),/PersistentAgentRefineNpcAllowlist = @\('Hollgrehenn','G8L_HubRefine'\)/);
  assert.match(result.bytes.toString(),/Unrelated = 'keep'/);
  assert.equal(result.rows.length,10);assert.equal(result.payloads.length,9);
  assert.equal(hash(at(f.root,f.configPath)),before);
  assert.equal(fs.existsSync(at(f.root,f.prefix+'npc/g8l_service_hub.conf')),false);
});

test('G106 Hub identity rejects unbound NPCs, wildcard, duplicates and malformed services',async t=>{
  const cases=[
    ['unknown fourth NPC',h=>{h.services[3].npc='ForeignCardSynth';}],
    ['wildcard fourth NPC',h=>{h.services[3].npc='G8L_*';}],
    ['duplicated Merchant',h=>{h.services[3].npc='G8L_HubMerchant';}],
    ['fifth service',h=>{h.services.push({...h.services[3]});}],
    ['service order changed',h=>{h.services.unshift(h.services.pop());}],
    ['Merchant removed',h=>{h.services.shift();}],
    ['Refine identity changed',h=>{h.services[1].npc='OtherRefine';}],
    ['Storage identity changed',h=>{h.services[2].npc='G8L_HubStorage';}],
    ['CardSynth kind changed',h=>{h.services[3].kind='MERCHANT';}],
    ['CardSynth display identity changed',h=>{h.services[3].displayName='Other Alchemist';}],
    ['malformed service collection',h=>{h.services={length:4};}],
  ];
  for(const [name,change]of cases)await t.test(name,st=>{
    const f=setup(st,{cardSynthesis:true}),hubFile=at(f.packageRoot,'hub.json'),
      hub=JSON.parse(fs.readFileSync(hubFile,'utf8'));
    change(hub);fs.writeFileSync(hubFile,JSON.stringify(hub)+'\n');
    // Rebind the exact fixture hashes so the rejection must reach Hub identity.
    const manifestFile=at(f.packageRoot,'manifest.json'),manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8')),
      row=manifest.files.find(x=>x.path==='hub.json');
    row.sha256=hash(hubFile);row.bytes=fs.statSync(hubFile).size;
    fs.writeFileSync(manifestFile,JSON.stringify(manifest,null,2)+'\n');
    f.packageSpec.manifest_sha256=hash(manifestFile);
    assert.throws(()=>inspectHubPackageTargets(f.root,f.packageSpec,f.config),/KRM_HUB_IDENTITY_INVALID/);
  });
});


test('G108 exact fifth JobChange service keeps ordered three/four profiles and bound NPC allowlist',t=>{
  const f=setup(t,{cardSynthesis:true,jobChange:true}),before=hash(at(f.root,f.configPath)),
    result=prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{});
  assert.match(result.bytes.toString(),/PersistentAgentServiceNpcAllowlist = @\('old_npc','G8L_HubMerchant','G8L_HubRefine','#G8L_HubStorage','G8L_HubCardSynth','G8L_HubJobChange'\)/);
  assert.match(result.bytes.toString(),/PersistentAgentRefineNpcAllowlist = @\('Hollgrehenn','G8L_HubRefine'\)/);
  assert.match(result.bytes.toString(),/PersistentAgentServiceMapAllowlist = @\('prontera','g8l_hub'\)/);
  assert.match(result.bytes.toString(),/Unrelated = 'keep'/);
  assert.equal(result.rows.length,10);assert.equal(result.payloads.length,9);
  assert.equal(hash(at(f.root,f.configPath)),before);
  assert.equal(fs.existsSync(at(f.root,f.prefix+'npc/g8l_service_hub.conf')),false);
});

test('G108 exact-five Hub rejects unknown, duplicate, extra, kind/name/order and malformed identity',async t=>{
  const cases=[
    ['unknown fifth NPC',h=>{h.services[4].npc='OtherJobChange';}],
    ['wildcard fifth NPC',h=>{h.services[4].npc='G8L_*';}],
    ['duplicate CardSynth',h=>{h.services[4].npc='G8L_HubCardSynth';}],
    ['sixth service',h=>{h.services.push({...h.services[4]});}],
    ['unknown JobChange kind',h=>{h.services[4].kind='OTHER';}],
    ['JobChange display name changed',h=>{h.services[4].displayName='\u8f6c\u804c\u5bfc\u5e08';}],
    ['CardSynth/JobChange order swapped',h=>{[h.services[3],h.services[4]]=[h.services[4],h.services[3]];}],
    ['CardSynth omitted',h=>{h.services.splice(3,1);}],
    ['CardSynth kind changed',h=>{h.services[3].kind='JOB_CHANGE';}],
    ['Merchant kind changed',h=>{h.services[0].kind='OTHER';}],
    ['Refine kind changed',h=>{h.services[1].kind='OTHER';}],
    ['Kafra kind changed',h=>{h.services[2].kind='OTHER';}],
    ['Storage NPC changed',h=>{h.services[2].npc='G8L_HubStorage';}],
    ['null fifth service',h=>{h.services[4]=null;}],
    ['prefix identity only',h=>{h.services[4].npc='G8L_HubJobChangeExtra';}],
    ['malformed service collection',h=>{h.services={length:5};}],
    ['legacy Merchant name changed',h=>{h.services[0].displayName='Other Merchant';}],
  ];
  for(const [name,change]of cases)await t.test(name,st=>{
    const f=setup(st,{cardSynthesis:true,jobChange:true}),hubFile=at(f.packageRoot,'hub.json'),
      hub=JSON.parse(fs.readFileSync(hubFile,'utf8'));
    change(hub);fs.writeFileSync(hubFile,JSON.stringify(hub)+'\n');
    const manifestFile=at(f.packageRoot,'manifest.json'),manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8')),
      row=manifest.files.find(x=>x.path==='hub.json');
    row.sha256=hash(hubFile);row.bytes=fs.statSync(hubFile).size;
    fs.writeFileSync(manifestFile,JSON.stringify(manifest,null,2)+'\n');f.packageSpec.manifest_sha256=hash(manifestFile);
    assert.throws(()=>inspectHubPackageTargets(f.root,f.packageSpec,f.config),/KRM_HUB_IDENTITY_INVALID/);
  });
});

const auctionScript=Buffer.from("// CI824_SHARED_SERVICE_HUB_V1. Isolated source; not in shared script load chain.\n// AUCTION is a service-enter endpoint. Trades remain Native command operations.\ng8l_hub,24,12,4\tscript\tAuction Keeper::G8L_HubAuction\t4_F_01,{\n\tclose;\n}\n\n// Display identity is tools/shared-service-hub/hub.json. No instance or spawn.\n// Load with the generated Merchant script only after governed parent integration.\ng8l_hub\tmapflag\ttown\ng8l_hub\tmapflag\tnoskill\ng8l_hub\tmapflag\tnobranch\ng8l_hub\tmapflag\tnomemo\ng8l_hub\tmapflag\tpvp\toff\ng8l_hub\tmapflag\tgvg\toff\ng8l_hub\tmapflag\tgvg_te\toff\ng8l_hub\tmapflag\tbattleground\toff\n\ng8l_hub,24,20,4\tscript\tSindri and Brok::G8L_HubRefine\t4_M_DWARF,{\n\tmes \"Sindri and Brok\";\n\tif (!getbattleflag(\"feature.refineui\")) {\n\t\tmes \"\u670d\u52d9\u76ee\u524d\u5c1a\u672a\u958b\u653e\u3002\";\n\t\tclose;\n\t}\n\tclose2;\n\trefineui();\n\tend;\n}\n\n// Leading # keeps the undecided name out of player-facing labels.\n// Web consumers use displayName=null/namePending=true, never the internal id.\n// Reuse the Prontera 40-Zeny fee; F_KafStor retains skills, ticket, password,\n// inventory, capacity and fee authority. No savepoint or return warp here.\ng8l_hub,19,24,4\tscript\t#G8L_HubStorage\t112,{\n\tmes \"\u8acb\u9078\u64c7\u670d\u52d9\u3002\";\n\tnext;\n\tif (select(\"Use Storage:Cancel\") == 1) {\n\t\tcallfunc \"F_KafStor\",0,40,0;\n\t}\n\tclose;\n}\n\n// G8L-108 single direct-job service. Legacy job quests remain loaded separately.\ng8l_hub,14,24,4\tscript\t\u8f49\u8077\u5c0e\u5e2b::G8L_HubJobChange\t4_F_01,{\n\tmes \"[\u8f49\u8077\u5c0e\u5e2b]\";\n\t.@current = Class;\n\t.@count = g8ljoboptions(3);\n\tif (.@count == 0) { mes g8ljoboptions(1); close; }\n\t.@menu$ = g8ljoboptions(0);\n\tfor (.@i = 0; .@i < .@count; ++.@i) .@jobs[.@i] = g8ljoboptions(2, .@i);\n\tmes \"\u8acb\u9078\u64c7\u4e0b\u4e00\u500b\u8077\u696d\u3002\";\n\t.@choice = select(.@menu$ + \":\u53d6\u6d88\") - 1;\n\tif (.@choice >= .@count) close;\n\t.@target = .@jobs[.@choice];\n\tmes \"\u78ba\u8a8d\u8f49\u8077\u55ce\uff1f\";\n\tif (select(\"\u78ba\u8a8d\u8f49\u8077:\u53d6\u6d88\") == 2) close;\n\tif (g8ljobchange(.@target, .@current)) mes \"\u8f49\u8077\u6210\u529f\u3002\";\n\telse mes \"\u89d2\u8272\u72c0\u614b\u5df2\u66f4\u65b0\uff0c\u8acb\u91cd\u65b0\u78ba\u8a8d\u53ef\u8f49\u8077\u8077\u696d\u3002\";\n\tclose;\n}\n\n// CI-824-TW card synthesis. Pools, cost and the draw are Persistent Agent authority\n// (conf/card_synthesis_pools.json via service_card_synthesis); this NPC only marks the spot.\ng8l_hub,24,24,4\tscript\tCard Alchemist::G8L_HubCardSynth\t4_M_ALCHE_A,{\n\tmes \"[Card Alchemist]\";\n\tmes \"\u5361\u7247\u5408\u6210\u8acb\u7531\u89d2\u8272\u670d\u52d9\u9801\u9762\u9001\u51fa\u3002\";\n\tclose;\n}\n");

import {AUCTION_HUB_UPDATE,verifyAuctionHubUpdate} from '../krm-rollover-admission.mjs';
function auctionHubFixture(t){
  const f=setup(t),applied=prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{}),
    p=AUCTION_HUB_UPDATE,target=f.prefix+p.script_path;
  const inserted=Buffer.from('// AUCTION is a service-enter endpoint. Trades remain Native command operations.\ng8l_hub,24,12,4\tscript\tAuction Keeper::G8L_HubAuction\t4_F_01,{\n\tclose;\n}\n\n');
  assert.ok(auctionScript.includes(inserted));
  const before=Buffer.from(auctionScript.toString().replace(inserted.toString(),''));
  assert.equal(krmDigest(before).toLowerCase(),p.preimage_sha256);
  const payload=new Map(applied.payloads.map(r=>[r.source,r.bytes]));
  for(const row of applied.rows)put(f.root,row.path,row.path===target?before:
    row.path===f.launcher?'new-launcher':payload.get(row.source));
  const rows=applied.rows.map(r=>({...r,sha256:hash(at(f.root,r.path)),preimage_sha256:hash(at(f.root,r.path))})),
    previous={config:rows,config_identity_sha256:krmDigest(JSON.stringify(rows))},c=structuredClone(KRM);
  c.native={...c.native,accepted_source_sha:p.native_sha,repository:'https://github.com/amadiz1988-boop/ghost-island-rathena.git'};
  c.rollover.config={...c.rollover.config,mode:'APPLY',changed_keys:[],sha256:rows[0].sha256,preimage_sha256:rows[0].sha256};
  c.rollover.auction_script_update={...p,native_root:process.env.AUCTION_NATIVE_SOURCE||f.sourceRoot};
  c.rollover.hub_package.targets=rows.slice(2).map(r=>({...r,sha256:r.path===target?p.sha256:r.sha256}));
  const next=rows.map(r=>({...r,sha256:r.path===target?p.sha256:r.sha256})),
    manifest={files:[{...f.manifest.files[0],production_preimage_sha256:rows[1].sha256}]};
  return {...f,c,previous,next,manifest,before,target};
}
test('auction Hub update allows only pinned five-line script delta and retains all other config',t=>{
  const f=auctionHubFixture(t);
  assert.equal(verifyAuctionHubUpdate(f.next,f.previous,f.c),true);
  assert.equal(verifyKrmHubConfigMode({config_mode:'APPLY',config:f.next},f.previous,f.c),true);
  assert.throws(()=>verifyKrmHubConfigMode({config_mode:'ADOPT',config:f.next},f.previous,f.c),/AUCTION_HUB_CONFIG_MODE/);
  for(let i=0;i<10;i++){
    const changed=structuredClone(f.next);changed[i].sha256='0'.repeat(64);
    assert.throws(()=>verifyAuctionHubUpdate(changed,f.previous,f.c),/ONLY_SCRIPT_CHANGE/);
    const preimage=structuredClone(f.next);preimage[i].preimage_sha256=null;
    assert.throws(()=>verifyAuctionHubUpdate(preimage,f.previous,f.c),/ONLY_SCRIPT_CHANGE/);
  }
  for(const mutate of [c=>c.rollover.config.changed_keys=['allowlist'],c=>c.native.accepted_source_sha='0'.repeat(40),
    c=>c.rollover.auction_script_update.script_path='npc/custom/generated.txt',c=>c.rollover.auction_script_update.sha256='0'.repeat(64),
    c=>c.rollover.config.mode='ADOPT',c=>c.rollover.auction_script_update.extra=true]){
    const c=structuredClone(f.c);mutate(c);assert.throws(()=>verifyAuctionHubUpdate(f.next,f.previous,c),/AUCTION_HUB_CONTRACT/);
  }
  assert.throws(()=>verifyAuctionHubUpdate(f.next,{...f.previous,config_identity_sha256:'0'.repeat(64)},f.c),/ONLY_SCRIPT_CHANGE/);
});
test('auction Hub actual Git source seals exact payload and retains rollback preimages',
  {skip:!process.env.AUCTION_NATIVE_SOURCE},t=>{
  const f=auctionHubFixture(t),result=prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{bundle:f.previous},f.c);
  assert.equal(result.mode,'APPLY');assert.equal(result.payloads.length,9);assert.deepEqual(result.rows,f.next);
  put(f.bundleRoot,'payload/'+f.launcher,'new-launcher');sealRolloverConfigPayloads(f.bundleRoot,result);
  assert.ok(fs.readFileSync(at(f.bundleRoot,'config/'+f.target)).equals(auctionScript));
  assert.ok(fs.readFileSync(at(f.root,f.target)).equals(f.before));
  for(const r of result.rows)assert.equal(hash(at(f.bundleRoot,r.source)).toLowerCase(),r.sha256.toLowerCase());
  const rollback=rolloverRollback({bundle:{release:{web_sha:'w',native_sha:'n'},native:[]},
    predecessor:{journal:{path:'old/journal.json',sha256:'a'.repeat(64)},bundle_sha256:'b'.repeat(64)}},f.manifest,result,f.c);
  assert.equal(rollback.config_preimages.length,10);
  assert.ok(rollback.config_preimages.every((r,i)=>r.action==='RESTORE_PREIMAGE'&&r.sha256===f.next[i].preimage_sha256));
  fs.appendFileSync(at(f.root,f.target),'drift');
  assert.throws(()=>prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{bundle:f.previous},f.c));
});

import {AUCTION_PINS,AUCTION_PROFILE,AUCTION_RUNTIME} from '../krm-auction-build.mjs';
import {SCOPED_CONFIG} from '../krm-scoped-native-build.mjs';
import {auctionMediaConfig,AUCTION_MEDIA_ROOT} from '../krm-rollover-admission.mjs';
import {AUCTION_SQL_PATH,AUCTION_SQL_HASH,krmAuctionSchema,krmAuctionSchemaSpec} from '../krm-release-identity.mjs';
function be00Contract(c){
  c.native.accepted_source_sha=AUCTION_PINS.source;
  c.rollover.native_mode='APPLY';c.rollover.predecessor={...c.rollover.predecessor,release:{native_sha:AUCTION_PINS.parent}};
  c.native_build={schema_version:1,profile:AUCTION_PROFILE,source_sha:AUCTION_PINS.source,baseline_sha:AUCTION_PINS.parent,parent_sha:AUCTION_PINS.parent,
    release_ref:c.native.release_ref,config_paths:[...SCOPED_CONFIG],changed_runtime_paths:[...AUCTION_RUNTIME],changed_config_paths:[SCOPED_CONFIG[0]],
    evidence:{pins:AUCTION_PINS.pins,baseline:AUCTION_PINS.baseline,source_package:AUCTION_PINS.source_package}};
  return c;
}
test('auction be00 SQL binds exact source profile and retains eight-table contract',()=>{
  const c=be00Contract(structuredClone(KRM));c.sql=Array(6).fill(null).concat({path:AUCTION_SQL_PATH,git_blob_sha256:AUCTION_SQL_HASH,schema_contract:krmAuctionSchemaSpec()});
  assert.equal(krmAuctionSchema(c).tables.length,8);
  for(const change of [x=>x.native_build.source_sha='0'.repeat(40),x=>x.native_build.profile='other',x=>x.sql[6].git_blob_sha256='0'.repeat(64),x=>x.sql[6].schema_contract.tables.pop(),x=>x.rollback.automatic_destructive_sql=true]){
    const bad=structuredClone(c);change(bad);assert.throws(()=>krmAuctionSchema(bad));
  }
});
test('auction be00 media config preserves LF/CRLF and rejects duplicate or unknown preimage',()=>{
  for(const eol of ['\n','\r\n']){
    const before=Buffer.from("@{"+eol+"  StackVersion = '0.1.0'"+eol+"  Keep = 'untouched'"+eol+"}"+eol),out=auctionMediaConfig(before);
    assert.equal(out.toString().replace("  AuctionAssetRootRelative = '"+AUCTION_MEDIA_ROOT+"'"+eol,''),before.toString());
    assert.throws(()=>auctionMediaConfig(out),/PREIMAGE/);
  }
  assert.throws(()=>auctionMediaConfig(Buffer.from('@{}')),/PREIMAGE/);
});
test('auction be00 actual config and NPC prepare retain every unrelated row',{skip:!process.env.AUCTION_NATIVE_SOURCE},t=>{
  const f=auctionHubFixture(t),c=be00Contract(f.c),cfg=c.rollover.config;
  const before=Buffer.from(fs.readFileSync(at(f.root,cfg.path),'utf8').replace('@{\r\n',"@{\r\n  StackVersion = '0.1.0'\r\n"));
  const after=auctionMediaConfig(before);put(f.root,cfg.path,before);put(f.sourceRoot,cfg.path,after);
  f.previous.config[0]={...f.previous.config[0],sha256:krmDigest(before),preimage_sha256:krmDigest(before)};
  f.previous.config_identity_sha256=krmDigest(JSON.stringify(f.previous.config));
  Object.assign(cfg,{preimage_sha256:krmDigest(before),source_sha256:krmDigest(after),sha256:krmDigest(after),changed_keys:['AuctionAssetRootRelative']});
  c.rollover.auction_script_update.native_sha=AUCTION_PINS.source;
  const result=prepareRolloverConfig(f.root,f.sourceRoot,f.manifest,{bundle:f.previous},c);
  assert.ok(result.bytes.equals(after));assert.equal(result.rows.length,10);assert.equal(result.payloads.length,9);
  assert.ok(result.payloads.find(r=>r.source==='config/'+f.target).bytes.equals(auctionScript));
  assert.equal(verifyAuctionHubUpdate(result.rows,f.previous,c),true);
  assert.equal(verifyKrmHubConfigMode({config_mode:'APPLY',config:result.rows},f.previous,c),true);
  for(let i=0;i<10;i++){const rows=structuredClone(result.rows);rows[i].sha256='0'.repeat(64);assert.throws(()=>verifyAuctionHubUpdate(rows,f.previous,c));}
  assert.ok(fs.readFileSync(at(f.root,cfg.path)).equals(before));
  assert.ok(fs.readFileSync(at(f.root,f.target)).equals(f.before));
  const wrong=structuredClone(c);wrong.rollover.config.changed_keys.push('allowlist');assert.throws(()=>verifyAuctionHubUpdate(result.rows,f.previous,wrong));
});
