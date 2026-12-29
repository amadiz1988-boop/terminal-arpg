// Isolated fixtures only: every tree is created under os.tmpdir() and removed in finally.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {webTransactionId,freshOutputDirectory,verifyPublishedSource,gitSourceTree,readFinalizedPredecessor,deriveWebRelease,
  authorityProposal,parseNodeTestTap,deriveBrowserGates,buildTestsEvidence,buildAcceptanceEvidence,runCli,
  TESTS_SCHEMA,ACCEPTANCE_SCHEMA} from '../krm-web-only-inputs.mjs';
import {sealReleaseData,validateReleaseData,assertReleaseScope,bytesHash,dataHash,fixedExecutorIdentity,RELEASE_SCHEMA,EXECUTOR_SCHEMA} from '../krm-release-data.mjs';
import {validateCutover,REPOSITORY} from '../krm-v2-authority.mjs';
import {hash,sameHash,read,STATE} from '../krm-executor-contract.mjs';
import {readFinalizedWebProduct} from '../krm-rollover-admission.mjs';
import {assertRuntimeSupportEvidence,WEB_RUNTIME_SOURCE_CLASSES,webRuntimeSourceClass,webRuntimeReleaseClass,
  webRuntimeReleasePaths,POC_RELEASE_ALLOWLIST,WEB_RUNTIME_IMPORT_PATHS,RUNTIME_REQUIRED_TOOLING,isWebToolingPath,
  cachedReader,staticImportSpecifiers} from '../web-runtime-source-policy.mjs';

const WEB='6b18929200250339f9e32c60787006377b5fc0cb',OWNER='HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1';
const PRED='PC10_FIXTURE_NATIVE_FORWARD_20261013',TX='PC10_FIXTURE_WEB_FORWARD_20261013';
const NATIVE='1111111111111111111111111111111111111111',ASSET='2222222222222222222222222222222222222222';
const H=c=>c.repeat(64),sha=b=>bytesHash(Buffer.from(b));
const json=v=>JSON.stringify(v,null,2)+'\n';
function tmp(t){const d=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-web-inputs-')));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
function put(root,rel,body){const f=path.join(root,...rel.split('/'));fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,body);return f;}
function git(root,...args){const r=spawnSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true});assert.equal(r.status,0,r.stderr);return r.stdout.trim();}

// ---------- synthetic FINALIZED Native predecessor ----------
const PROD_FILES={'ops/ro-stack/dashboard/app.js':'old app\n','ops/ro-stack/dashboard/old.js':'old\n',
  'ops/ro-stack/dashboard.mjs':'same\n','docs/readme.md':'doc v1\n','public/ro/client/a.png':'png-bytes'};
const classOf=p=>p.startsWith('public/')?'PRIVATE_ASSET_RELEASE':'GIT_SOURCE';
function predecessorRelease(){
  const inventory=Object.entries(PROD_FILES).map(([p,b])=>({path:p,sha256:sha(b),size:Buffer.byteLength(b),source_class:classOf(p)}))
    .concat([{path:'.local/ro-stack/rathena/map-server.exe',sha256:H('C'),size:3,source_class:'NATIVE_BINARY'}]);
  return sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:PRED,owner_task_id:OWNER,kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:H('D'),adapter:'canonical-krm-native'},
    sources:{web:{repository:REPOSITORY,ref:'refs/heads/fixture-web',sha:'3333333333333333333333333333333333333333'},
      native:{repository:'https://github.com/amadiz1988-boop/ghost-island-rathena.git',ref:'refs/heads/fixture-native',sha:NATIVE},
      assets:{repository:'https://github.com/amadiz1988-boop/ghost-island-assets.git',ref:'refs/heads/fixture-assets',sha:ASSET}},
    predecessor:{product:{deploy_id:'PC10_OLDER_20261012',fence:38,receipt_sha256:H('E'),inventory_sha256:H('F'),native_sha:NATIVE,asset_sha:ASSET},
      transaction:{transaction_id:'PC10_OLDER_20261012',fence:40,revision:13,status:'FINALIZED',receipt_sha256:H('E')}},
    inventory,changes:[{path:'.local/ro-stack/rathena/map-server.exe',operation:'REPLACE',before_sha256:H('B'),after_sha256:H('C')}],
    private_assets:{manifest_sha256:H('a'),package_sha256:H('b'),required_paths:['public/ro/client/a.png']},
    database:{policy:'RETAIN',schema_before:H('9'),schema_after:H('9'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:PRED,executor_exact_sha:'4444444444444444444444444444444444444444',
      sql_identity:H('5'),config_identity:H('6'),web_overlay_chain:[],mutation_scope:['NATIVE'],
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:H('7')},bundle_sha256:H('8')}});
}
function production(t,{status='FINALIZED',stateDelta={}}={}){
  const root=tmp(t),tx='.local/ro-stack/krm-transactions/'+PRED;
  for(const [p,b] of Object.entries(PROD_FILES))put(root,p,b);
  const rd=predecessorRelease(),release={web_sha:rd.sources.web.sha,native_sha:NATIVE,asset_sha:ASSET};
  const manifest=put(root,tx+'/bundle/manifest.json',json({asset_release:'fixture-tag',asset_manifest_sha256:H('a'),asset_package_sha256:H('b')}));
  const bundle={release,files:Object.entries(PROD_FILES).map(([p,b])=>({path:p,sha256:sha(b),source_class:classOf(p),preimage_sha256:sha(b)})),
    sql:[{path:'sql/a.sql',sha256:H('1')}],config:[{path:'ops/ro-stack/stack.config.psd1',sha256:H('2')}],
    native:[],manifest:{path:'manifest.json',sha256:hash(manifest)}};
  const b=put(root,tx+'/bundle/bundle.json',json(bundle));put(root,tx+'/release-data.json',json(rd));
  const fr=put(root,tx+'/final-receipt.json',json({schema_version:'krm-deployment-receipt-v1',deploy_id:PRED,transaction_id:PRED,result:'PROMOTED',
    release,bundle:{path:tx+'/bundle/bundle.json',sha256:hash(b)},fencing_generation:41,release_manifest_digest:rd.digest}));
  const finalRef={path:tx+'/final-receipt.json',sha256:hash(fr)};
  put(root,tx+'/journal.json',json({transaction_id:PRED,status,revision:13,bundle_sha256:hash(b),lease:{fencing_generation:41,status:'ACTIVE'},final_receipt:finalRef}));
  put(root,tx+'/closed.json',json({receipt:finalRef,transaction_id:PRED}));
  put(root,tx+'/lease-released.json',json({terminal_receipt:finalRef,transaction_id:PRED}));
  put(root,STATE,json({current_deploy_id:PRED,fencing_generation:41,deployment_lease:'RELEASED',pending_krm_transaction:null,
    last_failed_transaction_closure:{fencing_generation:36},
    latest_deployment_transaction_state:{transaction_id:PRED,status:'FINALIZED',fence:41,revision:13,receipt_sha256:finalRef.sha256},...stateDelta}));
  return root;
}
function sourceRepo(t,extra={}){
  const root=tmp(t);git(root,'init','-q');git(root,'config','core.autocrlf','false');
  git(root,'config','user.email','fixture@example.invalid');git(root,'config','user.name','fixture');
  const files={'ops/ro-stack/dashboard/app.js':'new app\n','ops/ro-stack/dashboard/new.js':'new\n',
    'ops/ro-stack/dashboard.mjs':'same\n','docs/readme.md':'doc v2\n',...extra};
  for(const [p,b] of Object.entries(files))put(root,p,b);
  git(root,'add','-A');git(root,'commit','-q','-m','fixture');return {root,sha:git(root,'rev-parse','HEAD')};
}
const EXEC={sha:'5555555555555555555555555555555555555555',fingerprint:H('A')};
function derive(t,extra){
  const prod=production(t),src=sourceRepo(t,extra),predecessor=readFinalizedPredecessor(prod,PRED);
  const release=deriveWebRelease({predecessor,source:gitSourceTree(src.root,src.sha),webRef:'refs/heads/codex/g8l169-web',
    owner:OWNER,transaction:TX,productVersion:TX,executor:EXEC});
  return {prod,src,predecessor,release};
}

test('transaction id is deterministic and fails closed',()=>{
  assert.equal(webTransactionId({webSha:WEB,date:'2026-10-13'}),'PC10_G8L169_WEB6B18_FORWARD_20261013');
  assert.equal(webTransactionId({webSha:WEB,date:'20261013'}),'PC10_G8L169_WEB6B18_FORWARD_20261013');
  for(const bad of [{webSha:WEB.toUpperCase(),date:'20261013'},{webSha:WEB,date:'2026-13-01'},{webSha:WEB}])
    assert.throws(()=>webTransactionId(bad),/KRM_WEB_ONLY_INPUTS_/);
});

test('release derivation passes the real release, cutover and WEB_ONLY scope validators',t=>{
  const {release:d,predecessor:p,src}=derive(t);
  assert.equal(validateReleaseData(d).digest,d.digest);assert.equal(validateCutover(d).kind,'WEB_ONLY');
  assert.deepEqual(d.changes.map(r=>[r.path,r.operation]),[['ops/ro-stack/dashboard/app.js','REPLACE'],
    ['ops/ro-stack/dashboard/new.js','ADD'],['ops/ro-stack/dashboard/old.js','DELETE']]);
  assert.equal(d.changes[0].before_sha256,sha(PROD_FILES['ops/ro-stack/dashboard/app.js']));
  assert.equal(d.changes[0].after_sha256,sha('new app\n'));
  assert.ok(d.inventory.some(r=>r.path==='docs/readme.md'&&r.sha256===sha('doc v1\n')),'non-runtime source is never changed');
  assert.equal(d.predecessor.product.receipt_sha256,p.product.receipt_sha256);
  assert.deepEqual(d.predecessor.transaction,{transaction_id:PRED,fence:41,revision:13,status:'FINALIZED',receipt_sha256:p.product.receipt_sha256});
  assert.equal(d.cutover.sql_identity,dataHash(p.sql));assert.equal(d.cutover.config_identity,dataHash(p.config));
  assert.equal(d.cutover.rollback.preimages_sha256,dataHash(d.changes.map(({path,before_sha256})=>({path,before_sha256}))));
  assert.equal(d.database.schema_before,H('9'));assert.equal(d.sources.web.sha,src.sha);
  // The executor's admission scope check (krm-release-data assertReleaseScope), unchanged.
  const m={release_data:d,candidate_commit:src.sha,web_git_sha:src.sha,canonical_branch:'codex/g8l169-web',
    files:d.inventory.map(r=>({...r})),removed_files:d.changes.filter(x=>x.operation==='DELETE'),
    web_only_governance:{owner_task_id:OWNER,transaction_id:TX,product_predecessor:PRED,product_fence:41,current_fence:41,
      native_changed:false,native_restart:false,sql_changed:false,config_changed:false,assets_changed:false,native_sha:NATIVE,asset_sha:ASSET}};
  const scope=assertReleaseScope(m,{owner:OWNER,product:{transaction_id:PRED,fence:41},current_fence:41,native_sha:NATIVE,asset_sha:ASSET,baseline:p.files});
  assert.equal(scope.next_fence,42);
  const proposal=authorityProposal(d,{path:'C:/x/release.json',sha256:H('0')});
  assert.deepEqual(proposal.release_admissions_entry[TX],{status:'ACTIVE',owner_task_id:OWNER,manifest_digest:d.digest,product_version:TX});
  assert.equal(proposal.published,false);assert.equal(proposal.executor_requirement.tooling_ref,'refs/heads/codex/canonical-deployment-tooling-v2');
});

for(const pin of ['live','web','release'])test('legacy sealed Web admission preserves predecessor source pin: '+pin,t=>{
  const {prod:root,release:d,predecessor:p,src}=derive(t),tx='.local/ro-stack/krm-transactions/'+TX+'/',
    seal=(rel,v)=>{const file=put(root,rel,json(v));return {path:rel,sha256:hash(file)};},
    identity={asset_release:'fixture-tag',asset_manifest_sha256:H('a'),asset_package_sha256:H('b')},
    baseRelease={web_sha:p.releaseData.sources.web.sha,native_sha:NATIVE,asset_sha:ASSET},
    baseline={product:{transaction_id:PRED,fence:41,final_receipt:{sha256:p.product.receipt_sha256},
      ...(pin==='release'?{}:{web_sha:WEB}),...(pin==='live'?{live_canonical_sha:src.sha}:{})},current_fence:41,
      release:baseRelease,baseline:p.files,native:[],config:[],sql:[],asset_identity:identity},
    governance={owner_task_id:OWNER,transaction_id:TX,product_predecessor:PRED,product_fence:41,current_fence:41,
      native_changed:false,native_restart:false,sql_changed:false,config_changed:false,assets_changed:false,native_sha:NATIVE,asset_sha:ASSET},
    files=d.inventory.map(r=>({...r,production_preimage:p.files.some(x=>x.path===r.path)?'PRESENT':'ABSENT',
      production_preimage_sha256:p.files.find(x=>x.path===r.path)?.sha256??null})),
    changed=files.filter(r=>d.changes.some(c=>c.path===r.path)),removed=d.changes.filter(r=>r.operation==='DELETE'),
    manifest=seal(tx+'manifest.json',{release_data:d,candidate_commit:src.sha,web_git_sha:src.sha,
      canonical_branch:d.sources.web.ref.slice(11),files,removed_files:removed,web_only_governance:governance,
      manifest_digest:d.digest,...identity}),
    admission=seal(tx+'admission.json',{schema_version:'krm-v2-admission-v1',eligible:true,test_mode:true,
      transaction_id:TX,owner_task_id:OWNER,manifest_digest:d.digest,manifest,baseline,
      source:{source:{sha:src.sha},tooling:{sha:EXEC.sha}}}),
    dashboardPath='.local/ro-stack/dashboard/deploy-receipts/manifest-'+H('1').slice(0,32)+'/deploy-receipt.json',
    dashboard=seal(dashboardPath,{result:'CANDIDATE_ACTIVE',final_state:'CANDIDATE_ACTIVE',mode:'DEPLOY',test_mode:true,
      candidate_commit:src.sha,web_git_sha:src.sha,native_git_sha:NATIVE,rollback_performed:false,
      native_pids_before:[],native_pids_after:[],owner_task_id:OWNER,files_changed:d.changes.map(r=>r.path),
      files:d.changes.map(c=>({path:c.path,candidate_sha256:c.after_sha256,
        production_preimage_sha256:c.before_sha256??'ABSENT'}))}),
    receiptIdentity={EXECUTOR_SCHEMA:d.executor.schema_version,EXECUTOR_SHA:EXEC.sha,MANIFEST_SCHEMA:d.schema_version,MANIFEST_DIGEST:d.digest},
    final={schema_version:'web-only-v2-final-v1',transaction_id:TX,deploy_id:TX,owner_task_id:OWNER,result:'PROMOTED',
      admission,complete_manifest:manifest,predecessor:PRED,product_fence:41,previous_control_fence:41,fencing_generation:42,
      web_git_sha:src.sha,native_git_sha:NATIVE,asset_git_sha:ASSET,lease_id:'fixture-lease',
      web_changed:true,native_changed:false,native_restart:false,assets_changed:false,sql_changed:false,config_changed:false,
      health:'PASS',openkore_runtime_count:0,live_acceptance_results:{pass:true},files:changed,removed_files:removed,
      consumed_failed_evidence:[],consumed_failed_fence:null,dashboard_deploy_receipt:dashboardPath,dashboard_deploy_receipt_sha256:dashboard.sha256,
      executor_schema:d.executor.schema_version,executor_sha:EXEC.sha,release_manifest_schema:d.schema_version,
      release_manifest_digest:d.digest,product_version:TX,receipt_identity:receiptIdentity},
    finalRef=seal(tx+'final-receipt.json',final),
    lease={lease_id:final.lease_id,transaction_id:TX,owner_task_id:OWNER,fencing_generation:42,status:'ACTIVE',
      promotion_mode:'KRM_DECLARATIVE_WEB_V2',web_deploy_git_sha:src.sha,native_deploy_git_sha:NATIVE,
      admission_manifest_sha256:manifest.sha256,manifest_digest:d.digest,receipt_identity:receiptIdentity,
      ...Object.fromEntries(['executor_schema','executor_sha','release_manifest_schema','release_manifest_digest','product_version'].map(k=>[k,final[k]]))};
  seal(tx+'journal.json',{schema_version:'krm-release-data-v2',status:'FINALIZED',revision:3,transaction_id:TX,
    owner_task_id:OWNER,final_receipt:finalRef,lease,stages:{web:dashboard}});
  seal(tx+'web-only-plan.json',{schema_version:'krm-v2-plan-v1',transaction_id:TX,owner_task_id:OWNER,lease,
    admission:{...admission,path:path.join(root,admission.path)},manifest:{...manifest,path:path.join(root,manifest.path)}});
  seal(tx+'closed.json',{transaction_id:TX,status:'CLOSED',final_receipt_sha256:finalRef.sha256});
  seal(tx+'lease-released.json',{transaction_id:TX,lease_id:lease.lease_id,final_receipt_sha256:finalRef.sha256,fencing_generation:42,result:'RELEASED'});
  const result=readFinalizedWebProduct(root,{deploy_id:TX,receipt_sha256:finalRef.sha256,fence:42,native_sha:NATIVE,asset_sha:ASSET},{testMode:true});
  assert.equal(result.chain.source_layers[0].web_sha,pin==='live'?src.sha:pin==='web'?WEB:baseRelease.web_sha);
  assert.deepEqual(result.chain.source_layers[0].asset_identity,identity);
});

test('release ships every module a shipped runtime module statically imports',t=>{
  const {release:d}=derive(t,{'ops/ro-stack/dashboard.mjs':"import {status} from './http-error-status.mjs';\nimport fs from 'node:fs';\n",
    'ops/ro-stack/http-error-status.mjs':"export {x} from './persistent-agent/first-job-content.mjs';\nexport const status=()=>import('./persistent-agent/map-route.mjs');\n",
    'ops/ro-stack/persistent-agent/first-job-content.mjs':'export const x=1;\n','ops/ro-stack/persistent-agent/map-route.mjs':'export {};\n',
    'ops/ro-stack/unrelated-tool.mjs':'export {};\n'});
  assert.equal(validateReleaseData(d).digest,d.digest);
  const ops=new Map(d.changes.map(r=>[r.path,r.operation]));
  for(const p of ['ops/ro-stack/http-error-status.mjs','ops/ro-stack/persistent-agent/first-job-content.mjs','ops/ro-stack/persistent-agent/map-route.mjs'])
    assert.equal(ops.get(p),'ADD',p);
  assert.equal(ops.get('ops/ro-stack/dashboard.mjs'),'REPLACE');
  assert.ok(!d.inventory.some(r=>r.path==='ops/ro-stack/unrelated-tool.mjs'),'unimported modules stay out');
});

test('release retires imported modules and historical POC source outside the next shipped closure',t=>{
  const prod=production(t),src=sourceRepo(t,{'ops/ro-stack/gacha-media.mjs':'export {};\n'}),
    predecessor=readFinalizedPredecessor(prod,PRED);
  const retired=['ops/ro-stack/gacha-media.mjs','ops/ro-stack/persistent-agent/first-job-content.mjs',
    'ops/ro-stack/dashboard/poc/gacha-v1/preview-server.mjs'];
  for(const p of retired)predecessor.files.push({path:p,sha256:sha('old module'),size:10,source_class:'GIT_SOURCE'});
  const d=deriveWebRelease({predecessor,source:gitSourceTree(src.root,src.sha),webRef:'refs/heads/exact-web',
    owner:OWNER,transaction:TX,productVersion:TX,executor:EXEC});
  assert.equal(validateReleaseData(d).digest,d.digest);
  for(const p of retired){
    assert.equal(d.changes.find(r=>r.path===p)?.operation,'DELETE',p);
    assert.ok(!d.inventory.some(r=>r.path===p),p);
  }
  assert.ok(d.inventory.some(r=>r.path==='docs/readme.md'),'unrelated source retained');
  assert.ok(d.inventory.some(r=>r.path==='public/ro/client/a.png'),'private assets retained');
});

test('a missing, excluded or out-of-boundary import fails closed with the import listed',t=>{
  assert.throws(()=>derive(t,{'ops/ro-stack/dashboard.mjs':"import {serveGachaMedia} from './gacha-media.mjs';\n"}),
    /WEB_RUNTIME_IMPORT_CLOSURE: MISSING ops\/ro-stack\/dashboard\.mjs -> \.\/gacha-media\.mjs/);
  assert.throws(()=>derive(t,{'ops/ro-stack/dashboard/app.js':"import './poc/gacha-v1/preview-server.mjs';\n",'ops/ro-stack/dashboard/poc/gacha-v1/preview-server.mjs':'x\n'}),
    /EXCLUDED ops\/ro-stack\/dashboard\/app\.js -> \.\/poc\/gacha-v1\/preview-server\.mjs/);
  assert.throws(()=>derive(t,{'ops/ro-stack/dashboard.mjs':"import x from '../../docs/readme.md';\n"}),
    /OUTSIDE_BOUNDARY ops\/ro-stack\/dashboard\.mjs -> \.\.\/\.\.\/docs\/readme\.md/);
  assert.deepEqual(webRuntimeReleasePaths(['ops/ro-stack/dashboard.mjs'],()=>Buffer.from("// import x from './gone.mjs'\n")),
    ['ops/ro-stack/dashboard.mjs'],'commented imports are not followed');
});

const GACHA='ops/ro-stack/dashboard/poc/gacha-v1/',AUCTION='ops/ro-stack/dashboard/poc/auction-v1/',POC_TREE={[GACHA+'live.html']:'<link href="styles.css"><script type="module" src="app.js"></script>\n',
  [GACHA+'app.js']:"import { createGachaClient } from './gacha-client.mjs';\nconst u='https://example.test/api/gacha';\n",[GACHA+'styles.css']:'body{}\n',
  [GACHA+'gacha-client.mjs']:'export function createGachaClient() {}\n',
  [GACHA+'preview-server.mjs']:"const root='C:/Users/me/gacha';\n",[GACHA+'index.html']:'<html></html>\n',[GACHA+'check.html']:'<html></html>\n',
  [AUCTION+'live-bootstrap.mjs']:"import {auctionPage} from './app.js';\n",[AUCTION+'app.js']:'export const auctionPage=1;\n',[AUCTION+'styles.css']:'body{}\n',[AUCTION+'live.html']:'<html></html>\n',
  'ops/ro-stack/dashboard/poc/hunt-settings-v3/app.js':'x\n'};
test('only the exact live gacha and auction POC files ship; the rest of /poc/ stays out',t=>{
  assert.deepEqual([...POC_RELEASE_ALLOWLIST],[GACHA+'live.html',GACHA+'app.js',GACHA+'styles.css',GACHA+'gacha-client.mjs',
    AUCTION+'live-bootstrap.mjs',AUCTION+'app.js',AUCTION+'styles.css']);
  assert.equal(webRuntimeSourceClass('ops/ro-stack/dashboard/app.js'),'DASHBOARD_WEB_SOURCE');
  const {release:d}=derive(t,POC_TREE),ops=new Map(d.changes.map(r=>[r.path,r.operation]));
  for(const p of POC_RELEASE_ALLOWLIST){
    assert.equal(webRuntimeReleaseClass(p),'DASHBOARD_WEB_SOURCE',p);assert.equal(ops.get(p),'ADD',p);
  }
  const shipped=d.inventory.filter(r=>r.path.includes('/poc/')).map(r=>r.path).sort();
  assert.deepEqual(shipped,[...POC_RELEASE_ALLOWLIST].sort());
  for(const p of [GACHA+'preview-server.mjs',GACHA+'index.html',GACHA+'check.html',AUCTION+'live.html','ops/ro-stack/dashboard/poc/hunt-settings-v3/app.js']){
    assert.equal(webRuntimeSourceClass(p),null,p);assert.equal(webRuntimeReleaseClass(p),null,p);
    const forged=structuredClone(d);forged.changes.push({path:p,operation:'ADD',before_sha256:null,after_sha256:H('3')});
    forged.inventory.push({path:p,sha256:H('3'),size:1,source_class:'GIT_SOURCE'});
    assert.throws(()=>validateReleaseData(sealReleaseData(forged)),/WEB_ONLY_BOUNDARY/,p);
  }
});

test('look-alike POC paths are rejected',()=>{
  for(const p of [GACHA+'live.html.bak',GACHA+'Live.html',GACHA+'sub/live.html','ops/ro-stack/dashboard/poc/gacha-v1x/live.html',
    'ops/ro-stack/dashboard/poc/gacha-v2/app.js','ops/ro-stack/dashboard/poc/poc/gacha-v1/app.js',
    'ops/ro-stack/dashboard/x/poc/gacha-v1/styles.css',GACHA+'./app.js',GACHA+'../gacha-v1/app.js','ops/ro-stack/dashboard\\poc\\gacha-v1\\app.js'])
  {assert.equal(webRuntimeSourceClass(p),null,p);assert.equal(webRuntimeReleaseClass(p),null,p);}
  assert.throws(()=>webRuntimeReleasePaths(['ops/ro-stack/dashboard/app.js',GACHA+'app.jsx'],
    ()=>Buffer.from("import './poc/gacha-v1/app.jsx';\n")),/EXCLUDED ops\/ro-stack\/dashboard\/app\.js -> \.\/poc\/gacha-v1\/app\.jsx/);
});

test('a local absolute path in an allowlisted POC file fails closed',t=>{
  for(const [file,leak] of [['app.js',"const r='C:/Users/me/gacha';\n"],['styles.css','body{background:url(c:\\\\x\\\\a.png)}\n'],
    ['live.html','<!-- /home/Users/me/live.html -->\n']])
    assert.throws(()=>derive(t,{...POC_TREE,[GACHA+file]:leak}),new RegExp('WEB_RUNTIME_POC_LOCAL_PATH: '+GACHA+file.replace('.','\\.')),file);
  const read=p=>Buffer.from(p.endsWith('live.html')?"<a href='https://x.test/'>":'');
  assert.deepEqual(webRuntimeReleasePaths([...POC_RELEASE_ALLOWLIST],read),[...POC_RELEASE_ALLOWLIST].sort(),'URL schemes are not local paths');
});

// One forged path per class the fixed import list keeps out: tooling patterns,
// the executor graph, and unlisted non-tooling modules (deploy/Production tools,
// tests outside tests/, plans and config JSON, future modules).
const OUTSIDE={
  krm:['ops/ro-stack/krm-web-only-executor.mjs','ops/ro-stack/krm-new-tool.mjs','ops/ro-stack/krm-release-data.mjs'],
  native:['ops/ro-stack/native-incident-recovery-gate.mjs','ops/ro-stack/persistent-agent/native-new.mjs'],
  deploy:['ops/ro-stack/deploy-native-candidate.mjs','ops/ro-stack/deploy-web-new.mjs'],
  test:['ops/ro-stack/persistent-agent/test-relocation-policy.mjs','ops/ro-stack/web-experience/test-player-web-observatory.mjs',
    'ops/ro-stack/test-new.mjs','ops/ro-stack/persistent-agent/test-fixture-command.mjs'],
  tests:['ops/ro-stack/tests/test-x.mjs','ops/ro-stack/quest-runtime/tests/runtime.mjs'],
  serverManager:['ops/ro-stack/server-manager/index.mjs'],
  policy:['ops/ro-stack/web-runtime-source-policy.mjs','ops/ro-stack/local-ingest-policy.mjs','ops/ro-stack/persistent-agent/new-policy.mjs'],
  crSupply:['ops/ro-stack/quest-runtime/cr-supply-config-test.mjs'],
  executorGraph:['ops/ro-stack/web-complete-manifest.mjs','ops/ro-stack/post-debt-eol-proof.mjs','ops/ro-stack/manifest-runtime-closure.mjs'],
  unlisted:['ops/ro-stack/production-promotion-gate.mjs','ops/ro-stack/production-deployment-state.mjs',
    'ops/ro-stack/amend-active-web-candidate.mjs','ops/ro-stack/bootstrap-legacy-production.mjs',
    'ops/ro-stack/deployment-wrappers/web742-skill516/formal-apply-once.mjs','ops/ro-stack/persistent-agent/audit-world-map-inventory.mjs',
    'ops/ro-stack/plans/G8L-171-web-browser-scenario.json','ops/ro-stack/sql/project-schema-sources.json',
    'ops/ro-stack/world-tree-services/services/kafra.json','ops/ro-stack/new-module.mjs'],
};
test('only the fixed import list ships as Web imports; every outside class is rejected for ADD and REPLACE',t=>{
  assert.equal(WEB_RUNTIME_IMPORT_PATHS.length,new Set(WEB_RUNTIME_IMPORT_PATHS).size);
  for(const p of WEB_RUNTIME_IMPORT_PATHS)assert.equal(webRuntimeReleaseClass(p),'DASHBOARD_WEB_IMPORT',p);
  const {release:d}=derive(t,{});
  for(const [kind,paths] of Object.entries(OUTSIDE))for(const p of paths){
    assert.equal(webRuntimeReleaseClass(p),null,kind+' '+p);
    for(const operation of ['ADD','REPLACE']){
      const forged=structuredClone(d);forged.changes.push({path:p,operation,before_sha256:operation==='ADD'?null:H('2'),after_sha256:H('3')});
      forged.inventory.push({path:p,sha256:H('3'),size:1,source_class:'GIT_SOURCE'});
      assert.throws(()=>validateReleaseData(sealReleaseData(forged)),/WEB_ONLY_BOUNDARY/,kind+' '+operation+' '+p);
    }
  }
  for(const tool of ['krm-web-only-executor.mjs','production-promotion-gate.mjs'])
    assert.throws(()=>derive(t,{'ops/ro-stack/dashboard.mjs':`import {x} from './${tool}';\n`,['ops/ro-stack/'+tool]:'export const x=1;\n'}),
      new RegExp('OUTSIDE_BOUNDARY ops/ro-stack/dashboard\\.mjs -> \\./'+tool.replace('.','\\.')),tool);
});

test('tooling in the import list is only the exact startup set; the executor graph is never listed',()=>{
  assert.deepEqual(WEB_RUNTIME_IMPORT_PATHS.filter(isWebToolingPath),[...RUNTIME_REQUIRED_TOOLING].sort());
  const root=path.resolve(import.meta.dirname,'../../..');
  for(const {path:p} of fixedExecutorIdentity(root).files){
    assert.ok(!WEB_RUNTIME_IMPORT_PATHS.includes(p),p);
    if(!webRuntimeSourceClass(p)){
      if(/^ops\/ro-stack\/.+\.(mjs|js|json)$/.test(p))assert.ok(isWebToolingPath(p),'executor graph module lacks the tooling guard: '+p);
      assert.equal(webRuntimeReleaseClass(p),null,p);
    }
  }
});

test('this checkout: the fixed import list equals the recomputed closure and nothing else is admitted',async t=>{
  const root=path.resolve(import.meta.dirname,'../../..');
  const paths=git(root,'ls-files','-z','--','ops/ro-stack','docs/ro-asset-index','docs/project-control/world-tree-gacha-v1-private-assets.json').split('\0').filter(p=>p&&fs.existsSync(path.join(root,p)));
  const read=cachedReader(p=>fs.readFileSync(path.join(root,p)));
  const closure=webRuntimeReleasePaths(paths,read);
  assert.deepEqual(closure.filter(p=>!webRuntimeSourceClass(p)),[...WEB_RUNTIME_IMPORT_PATHS]);
  const admitted=paths.filter(p=>webRuntimeReleaseClass(p)==='DASHBOARD_WEB_IMPORT');
  assert.deepEqual(admitted.filter(p=>!closure.includes(p)),[],'admitted import outside the closure');
  const dashboard='ops/ro-stack/dashboard.mjs',dedupe='ops/ro-stack/persistent-agent/teleport-request-dedupe.mjs';
  const source=read(dashboard).toString('utf8');
  assert.ok(staticImportSpecifiers(source).includes('./persistent-agent/teleport-request-dedupe.mjs'));
  assert.ok(WEB_RUNTIME_IMPORT_PATHS.includes(dedupe));assert.ok(closure.includes(dedupe));
  for(const spec of staticImportSpecifiers(source).filter(s=>/^\.\.?\//.test(s))){
    const p=path.posix.normalize(path.posix.join(path.posix.dirname(dashboard),spec.replace(/[?#].*$/,'')));
    assert.ok(closure.includes(p),'Dashboard import missing from release: '+p);
    if(!webRuntimeSourceClass(p))assert.ok(WEB_RUNTIME_IMPORT_PATHS.includes(p),'Dashboard import missing from fixed list: '+p);
  }
  assert.throws(()=>webRuntimeReleasePaths(paths.filter(p=>p!==dedupe),read),
    /MISSING ops\/ro-stack\/dashboard\.mjs -> \.\/persistent-agent\/teleport-request-dedupe\.mjs/);
  const unlisted='ops/ro-stack/persistent-agent/teleport-request-dedupe-extra.mjs';
  assert.equal(webRuntimeReleaseClass(unlisted),null);
  assert.throws(()=>webRuntimeReleasePaths([...paths,unlisted],p=>p===dashboard?
    Buffer.from(source+"\nimport './persistent-agent/teleport-request-dedupe-extra.mjs';\n"):p===unlisted?Buffer.from('export {};'):read(p)),
    /OUTSIDE_BOUNDARY ops\/ro-stack\/dashboard\.mjs -> \.\/persistent-agent\/teleport-request-dedupe-extra\.mjs/);
  // Remove only the fixed-list entry and re-run the real Dashboard closure.
  const policy=read('ops/ro-stack/web-runtime-source-policy.mjs').toString('utf8');
  assert.equal(policy.split('teleport-request-dedupe ').length,2);
  const omitted=policy.replace('teleport-request-dedupe ','')
    .replace('./local-ingest-policy.mjs',pathToFileURL(path.join(root,'ops/ro-stack/local-ingest-policy.mjs')).href)
    .replace('../../docs/project-control/world-tree-gacha-v1-private-assets.json',
      pathToFileURL(path.join(root,'docs/project-control/world-tree-gacha-v1-private-assets.json')).href);
  const file=path.join(tmp(t),'omitted-import-policy.mjs');fs.writeFileSync(file,omitted);
  const missing=await import(pathToFileURL(file).href);
  assert.equal(missing.webRuntimeReleaseClass(dedupe),null);
  assert.throws(()=>missing.webRuntimeReleasePaths(paths,read),
    /OUTSIDE_BOUNDARY ops\/ro-stack\/dashboard\.mjs -> \.\/persistent-agent\/teleport-request-dedupe\.mjs/);
});

test('non-FINALIZED, drifted or non-current predecessors are refused',t=>{
  assert.throws(()=>readFinalizedPredecessor(production(t,{status:'APPLIED'}),PRED),/PREDECESSOR_NOT_FINALIZED/);
  const drift=production(t);fs.writeFileSync(path.join(drift,'ops/ro-stack/dashboard.mjs'),'changed\n');
  assert.throws(()=>readFinalizedPredecessor(drift,PRED),/PREDECESSOR_PAYLOAD_DRIFT/);
  assert.throws(()=>readFinalizedPredecessor(production(t,{stateDelta:{fencing_generation:42}}),PRED),/PREDECESSOR_NOT_CURRENT/);
  assert.throws(()=>readFinalizedPredecessor(production(t,{stateDelta:{last_failed_transaction_closure:{fencing_generation:42}}}),PRED),/PREDECESSOR_NOT_CURRENT/);
  const lease=production(t);put(lease,'.local/ro-stack/production-deployment-lease/lease.json','{}');
  assert.throws(()=>readFinalizedPredecessor(lease,PRED),/ACTIVE_LEASE_OR_PENDING/);
  const p=readFinalizedPredecessor(production(t),PRED);
  assert.throws(()=>deriveWebRelease({predecessor:p,source:{sha:WEB,paths:[],read:()=>null},webRef:'refs/heads/x',owner:OWNER,transaction:PRED,productVersion:TX,executor:EXEC}),/RELEASE_IDENTITY/);
});

test('published source check mirrors the executor and fails closed without network',t=>{
  const src=sourceRepo(t),ok=()=>({status:0,stdout:src.sha+'\trefs/heads/x\n'});
  assert.throws(()=>verifyPublishedSource(src.root,'refs/heads/x',src.sha,{lsRemote:ok}),/SOURCE_REMOTE_CHANGED/);
  git(src.root,'remote','add','origin',REPOSITORY);
  assert.equal(verifyPublishedSource(src.root,'refs/heads/x',src.sha,{lsRemote:ok}).sha,src.sha);
  assert.throws(()=>verifyPublishedSource(src.root,'refs/heads/x',src.sha,{lsRemote:()=>({status:0,stdout:WEB+'\trefs/heads/x\n'})}),/SOURCE_UNPUBLISHED/);
  assert.throws(()=>verifyPublishedSource(src.root,'refs/heads/x',WEB,{lsRemote:ok}),/SOURCE_NOT_CLEAN_EXACT/);
  put(src.root,'untracked.txt','x');
  assert.throws(()=>verifyPublishedSource(src.root,'refs/heads/x',src.sha,{lsRemote:ok}),/SOURCE_NOT_CLEAN_EXACT/);
});

// ---------- raw evidence ----------
const TAP=(n,fail=0)=>`TAP version 13\n# Subtest: a\nok 1 - a\n1..${n}\n# tests ${n}\n# suites 0\n# pass ${n-fail}\n# fail ${fail}\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 5\n`;
function browserRaw(dir,webSha,mutate=r=>r){
  const shots=['1440-login.png','1440-select.png','390-login.png','390-select.png'].map(n=>{const f=put(dir,n,'image:'+n);return {path:f,sha256:bytesHash(fs.readFileSync(f)).toLowerCase()};});
  const rows=[1440,390].flatMap(width=>['protected login visible','protected normal synthetic login submit and selection visible','selection visible bounds']
    .map(name=>({width,height:width===390?844:1000,name,result:'PASS'})));
  return mutate({source:webSha,results:rows,errors:[],console:[{width:1440,type:'warning',text:'decode fallback'}],screenshots:shots,
    cleanup:{browser:true,listener:true},productionTouched:false,pass:true});
}
function rawFiles(t,webSha,{tap=TAP(12),mutate}={}){
  const dir=tmp(t);
  return {dir,tap:put(dir,'source.tap',tap),browser:put(dir,'browser/result.json',json(browserRaw(path.join(dir,'browser'),webSha,mutate)))};
}
// krm-web-only-executor.mjs testEvidence (lines 158-166) and acceptanceObservation (959-967) are not exported.
// Their documented predicates are restated verbatim here, plus the exported formatter contract.
function executorTestsPredicate(r,{sha,owner,release}){
  assert.ok(r.schema_version==='v2-source-browser-tests-v1'&&r.web_sha===sha&&r.owner_task_id===owner&&
    r.pass===true&&Number.isSafeInteger(r.source_test_count)&&r.source_test_count>0&&r.protected_login_select==='PASS'&&
    ['desktop','mobile'].every(k=>r[k]?.pass===true&&r[k].browser_observed===true&&r[k].control_count>0)&&
    Array.isArray(r.evidence)&&r.evidence.length>0,'G95_SOURCE_BROWSER_TESTS_REQUIRED');
  for(const e of r.evidence)assert.ok(path.isAbsolute(e.path||'')&&sameHash(hash(e.path),e.sha256),'G95_TEST_EVIDENCE_CHANGED');
  supportEvidence(release,r,'source');
}
function executorAcceptancePredicate(r,{tx,owner,sha,manifestSha256,release,root}){
  assert.ok(r.schema_version==='v2-live-acceptance-v1'&&r.transaction_id===tx&&r.owner_task_id===owner&&
    r.web_sha===sha&&sameHash(r.manifest_sha256,manifestSha256)&&r.pass===true&&r.console_errors===0&&
    r.protected_login_select==='PASS'&&['desktop','mobile'].every(k=>r[k]?.browser_observed===true&&r[k].pass===true&&r[k].control_count>0)&&
    r.evidence?.length>0,'G95_LIVE_ACCEPTANCE_REQUIRED');
  for(const e of r.evidence)assert.ok(path.isAbsolute(e.path||'')&&sameHash(hash(e.path),e.sha256),'G95_ACCEPTANCE_EVIDENCE_CHANGED');
  supportEvidence(release,r,'live',root);
}
function supportEvidence(release,r,phase,root){
  assertRuntimeSupportEvidence(release,r,phase,{readEvidence:(ref,isJson=true)=>{
    assert.ok(path.isAbsolute(ref?.path||'')&&sameHash(hash(ref.path),ref.sha256),'V2_FORMATTER_EVIDENCE_CHANGED');
    return isJson?read(ref.path):fs.readFileSync(ref.path,'utf8');},deployedHash:p=>hash(path.join(root,...p.split('/')))});
}

test('tests wrapper derives every gate from raw files and satisfies the executor predicate',t=>{
  const {release}=derive(t),sha=release.sources.web.sha,raw=rawFiles(t,sha);
  const r=buildTestsEvidence({webSha:sha,owner:OWNER,release,sourceResults:raw.tap,browserResults:raw.browser});
  assert.equal(r.schema_version,TESTS_SCHEMA);assert.equal(r.source_test_count,12);
  assert.deepEqual([r.desktop.control_count,r.mobile.control_count],[3,3]);
  assert.equal(r.evidence.length,6);assert.ok(r.evidence.every(e=>path.isAbsolute(e.path)&&/^[A-F0-9]{64}$/.test(e.sha256)));
  executorTestsPredicate(r,{sha,owner:OWNER,release});
  // CLI writes exactly one file into a fresh directory and never overwrites.
  const releaseFile=put(raw.dir,'release.json',json(release)),out=tmp(t);
  const cli=['tests','--web-sha',sha,'--owner',OWNER,'--release',releaseFile,'--source-results',raw.tap,'--browser-results',raw.browser,'--output',out];
  const res=runCli(cli);assert.equal(res.tests.sha256,hash(res.tests.path));
  executorTestsPredicate(read(res.tests.path),{sha,owner:OWNER,release});
  assert.throws(()=>runCli(cli),/OUTPUT_NOT_EMPTY/);
  // Evidence drift after generation is rejected by the executor predicate.
  fs.appendFileSync(raw.tap,'# tampered\n');
  assert.throws(()=>executorTestsPredicate(r,{sha,owner:OWNER,release}),/G95_TEST_EVIDENCE_CHANGED/);
});

test('missing or false raw gates never yield pass:true',t=>{
  const {release}=derive(t),sha=release.sources.web.sha;
  const attempt=(o={})=>{const raw=rawFiles(t,o.sha??sha,o);return ()=>buildTestsEvidence({webSha:sha,owner:OWNER,release,sourceResults:raw.tap,browserResults:raw.browser});};
  assert.throws(attempt({tap:TAP(5,1)}),/SOURCE_TEST_FAILED/);
  assert.throws(attempt({tap:TAP(5).replace('ok 1 - a','not ok 1 - a')}),/SOURCE_TEST_FAILED/);
  assert.throws(attempt({tap:TAP(0)}),/SOURCE_TEST_FAILED/);
  assert.throws(attempt({tap:TAP(5).replace('# todo 0\n','')}),/SOURCE_TAP_SUMMARY/);
  assert.throws(attempt({tap:'{"pass":true}'}),/SOURCE_TAP_FORMAT/);
  assert.throws(attempt({sha:WEB}),/BROWSER_SOURCE_SHA/);
  assert.throws(attempt({mutate:r=>{r.results[1].result='FAIL';return r;}}),/BROWSER_DESKTOP_GATE/);
  assert.throws(attempt({mutate:r=>{r.results=r.results.filter(x=>x.width!==390);return r;}}),/BROWSER_MOBILE_GATE/);
  assert.throws(attempt({mutate:r=>{r.results=r.results.filter(x=>!/login/.test(x.name)||x.width!==390);return r;}}),/PROTECTED_LOGIN_SELECT/);
  assert.throws(attempt({mutate:r=>{r.screenshots=r.screenshots.filter(s=>!path.basename(s.path).startsWith('390-'));return r;}}),/BROWSER_MOBILE_GATE/);
  assert.throws(attempt({mutate:r=>{r.console.push({width:390,type:'error',text:'x'});return r;}}),/BROWSER_CONSOLE_ERRORS/);
  const ignored={type:'ignored_error',event:'Log.entryAdded',source:'network',text:'Failed to load resource',
    url:'https://static.cloudflareinsights.com/beacon.min.js',stack_urls:[],page_origin:'https://play.g8land.com',reason:'CLOUDFLARE_ORIGIN_USER_DECISION_20261013'};
  assert.doesNotThrow(attempt({mutate:r=>{r.ignored_console_errors=[ignored];return r;}}));
  assert.throws(attempt({mutate:r=>{r.ignored_console_errors=[{...ignored,url:'https://play.g8land.com/app.js'}];return r;}}),/BROWSER_IGNORED_CONSOLE/);
  assert.throws(attempt({mutate:r=>{r.ignored_console_errors='x';return r;}}),/BROWSER_IGNORED_CONSOLE/);
  assert.throws(attempt({mutate:r=>{r.errors.push({width:390,message:'x'});return r;}}),/BROWSER_ERRORS/);
  assert.throws(attempt({mutate:r=>{delete r.cleanup;return r;}}),/BROWSER_RUN_INCOMPLETE/);
  assert.throws(attempt({mutate:r=>{r.pass=false;return r;}}),/BROWSER_RUN_INCOMPLETE/);
  assert.throws(attempt({mutate:r=>{r.results.push({width:800,name:'tablet',result:'PASS'});return r;}}),/BROWSER_UNKNOWN_VIEWPORT/);
  assert.throws(attempt({mutate:r=>{r.screenshots[0].sha256=H('0');return r;}}),/BROWSER_SCREENSHOT_HASH_DRIFT/);
  const raw=rawFiles(t,sha);fs.unlinkSync(raw.tap);
  assert.throws(()=>buildTestsEvidence({webSha:sha,owner:OWNER,release,sourceResults:raw.tap,browserResults:raw.browser}),/EVIDENCE_FILE_REQUIRED/);
});

test('wrong SHA or owner is rejected for tests',t=>{
  const {release}=derive(t),sha=release.sources.web.sha,raw=rawFiles(t,sha);
  assert.throws(()=>buildTestsEvidence({webSha:WEB,owner:OWNER,release,sourceResults:raw.tap,browserResults:raw.browser}),/TESTS_RELEASE_IDENTITY/);
  assert.throws(()=>buildTestsEvidence({webSha:sha,owner:'OTHER_OWNER',release,sourceResults:raw.tap,browserResults:raw.browser}),/TESTS_RELEASE_IDENTITY/);
  assert.throws(()=>buildTestsEvidence({webSha:sha,owner:'bad owner!',release,sourceResults:raw.tap,browserResults:raw.browser}),/TESTS_IDENTITY/);
});

function formatterContract(dir,release,phase){
  const policy=WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_SUPPORT,change=release.changes.find(r=>r.path==='ops/ro-stack/dashboard-db.mjs');
  const log=put(dir,phase+'-formatter.log','formatter cases observed\n');
  const body={schema_version:policy.evidence_schema,phase,release_id:release.release_id,owner_task_id:release.owner_task_id,
    web_sha:release.sources.web.sha,manifest_digest:release.digest,path:change.path,formatter_sha256:change.after_sha256,
    cases:Object.fromEntries(policy.cases.map(k=>[k,{pass:true,expected:policy.expected[k],actual:policy.expected[k]}])),
    source_log:{path:log,sha256:hash(log)}};
  if(phase==='live'){const api=put(dir,'api-readback.json',json({schema_version:'dashboard-formatter-readback-v1',release_id:release.release_id,
    owner_task_id:release.owner_task_id,manifest_digest:release.digest,formatter_sha256:change.after_sha256,execution:'READ_ONLY',
    registration_retried:false,autofarm_identity_created:false,observed_at:'2026-10-13T00:00:00.000Z',
    accepted:{observed:true,accepted:true,request_id:'r1',readback:'1'},rejected:{observed:true,accepted:false,request_id:'r2',readback:'0'}}));
    body.api_readback={path:api,sha256:hash(api)};}
  return put(dir,phase+'-formatter-contract.json',json(body));
}
test('dashboard-db formatter evidence is required exactly when the release changes it',t=>{
  const plain=derive(t).release,raw=rawFiles(t,plain.sources.web.sha);
  const withDb=derive(t,{'ops/ro-stack/dashboard-db.mjs':'export const db=1;\n'}).release,dbRaw=rawFiles(t,withDb.sources.web.sha);
  assert.throws(()=>buildTestsEvidence({webSha:plain.sources.web.sha,owner:OWNER,release:plain,sourceResults:raw.tap,browserResults:raw.browser,
    formatterEvidence:formatterContract(raw.dir,withDb,'source')}),/FORMATTER_EVIDENCE_NOT_ALLOWED/);
  const args={webSha:withDb.sources.web.sha,owner:OWNER,release:withDb,sourceResults:dbRaw.tap,browserResults:dbRaw.browser};
  assert.throws(()=>buildTestsEvidence(args),/FORMATTER_EVIDENCE_REQUIRED/);
  const r=buildTestsEvidence({...args,formatterEvidence:formatterContract(dbRaw.dir,withDb,'source')});
  assert.equal(r.evidence.filter(e=>e.kind==='dashboard-formatter-contract-v1').length,1);
  executorTestsPredicate(r,{sha:withDb.sources.web.sha,owner:OWNER,release:withDb});
  assert.throws(()=>buildTestsEvidence({...args,formatterEvidence:formatterContract(tmp(t),{...withDb,digest:H('0')},'source')}),/V2_FORMATTER_IDENTITY/);
});

// tests.json as written by the tests command: identity plus the checks the source run left to the live run.
function testsFile(dir,release,{live=[],mutate=r=>r}={}){
  return put(dir,'tests/tests.json',json(mutate({schema_version:TESTS_SCHEMA,web_sha:release.sources.web.sha,owner_task_id:OWNER,
    release_id:release.release_id,manifest_digest:release.digest,pass:true,live_required_checks:live})));
}
const OWED=['c-potions','e-manifest'];
const sourceOwed=r=>({...r,not_applicable:OWED.map(id=>({id,reason:'LIVE_APPLIED_TRANSACTION_ONLY',required_live:true})),live_required_checks:OWED});
const liveRows=(ids,widths=[1440,390])=>r=>({...r,results:[...r.results,...widths.flatMap(width=>ids.map(name=>({width,height:width===390?844:1000,name,result:'PASS'})))]});
function manifestFile(dir,release,{tx=TX,owner=OWNER}={}){
  const sha=release.sources.web.sha;
  return put(dir,'web-manifest.json',json({promotion_mode:'KRM_DECLARATIVE_WEB_V2',candidate_commit:sha,web_git_sha:sha,
    web_only_governance:{transaction_id:tx,owner_task_id:owner},release_data:release,manifest_digest:H('3')}));
}
test('acceptance wrapper binds the manifest hash and satisfies the executor predicate',t=>{
  const {release}=derive(t),sha=release.sources.web.sha,raw=rawFiles(t,sha),manifest=manifestFile(raw.dir,release);
  const tests=testsFile(raw.dir,release),r=buildAcceptanceEvidence({transaction:TX,owner:OWNER,webSha:sha,manifest,tests,liveResults:raw.browser});
  assert.equal(r.schema_version,ACCEPTANCE_SCHEMA);assert.equal(r.manifest_sha256,hash(manifest));assert.equal(r.console_errors,0);
  executorAcceptancePredicate(r,{tx:TX,owner:OWNER,sha,manifestSha256:hash(manifest),release});
  const out=tmp(t),res=runCli(['acceptance','--transaction',TX,'--owner',OWNER,'--web-sha',sha,'--manifest',manifest,'--tests',tests,'--live-results',raw.browser,'--output',out]);
  executorAcceptancePredicate(read(res.acceptance.path),{tx:TX,owner:OWNER,sha,manifestSha256:hash(manifest),release});
  // A different manifest file (same digest-bound release) is never accepted.
  fs.appendFileSync(manifest,' ');
  assert.throws(()=>executorAcceptancePredicate(r,{tx:TX,owner:OWNER,sha,manifestSha256:hash(manifest),release}),/G95_LIVE_ACCEPTANCE_REQUIRED/);
  fs.appendFileSync(raw.browser,' ');
  assert.throws(()=>executorAcceptancePredicate(r,{tx:TX,owner:OWNER,sha,manifestSha256:r.manifest_sha256,release}),/G95_ACCEPTANCE_EVIDENCE_CHANGED/);
});

test('acceptance rejects wrong transaction, owner, SHA, false gates and live formatter gaps',t=>{
  const {release}=derive(t),sha=release.sources.web.sha,raw=rawFiles(t,sha),manifest=manifestFile(raw.dir,release);
  const base={transaction:TX,owner:OWNER,webSha:sha,manifest,tests:testsFile(raw.dir,release),liveResults:raw.browser};
  assert.throws(()=>buildAcceptanceEvidence({...base,transaction:'PC10_OTHER_20261013'}),/ACCEPTANCE_MANIFEST_IDENTITY/);
  assert.throws(()=>buildAcceptanceEvidence({...base,owner:'OTHER_OWNER'}),/ACCEPTANCE_MANIFEST_IDENTITY/);
  assert.throws(()=>buildAcceptanceEvidence({...base,webSha:WEB}),/ACCEPTANCE_MANIFEST_IDENTITY/);
  assert.throws(()=>buildAcceptanceEvidence({...base,manifest:manifestFile(tmp(t),release,{tx:'PC10_OTHER_20261013'})}),/ACCEPTANCE_MANIFEST_IDENTITY/);
  const bad=rawFiles(t,sha,{mutate:r=>{r.results[4].result='BLOCKED';return r;}});
  assert.throws(()=>buildAcceptanceEvidence({...base,liveResults:bad.browser}),/BROWSER_MOBILE_GATE/);
  const withDb=derive(t,{'ops/ro-stack/dashboard-db.mjs':'export const db=1;\n'}),db=withDb.release,dbRaw=rawFiles(t,db.sources.web.sha);
  const dbBase={transaction:TX,owner:OWNER,webSha:db.sources.web.sha,manifest:manifestFile(dbRaw.dir,db),tests:testsFile(dbRaw.dir,db),liveResults:dbRaw.browser};
  assert.throws(()=>buildAcceptanceEvidence(dbBase),/FORMATTER_EVIDENCE_REQUIRED/);
  const live=formatterContract(dbRaw.dir,db,'live');
  assert.throws(()=>buildAcceptanceEvidence({...dbBase,formatterEvidence:live}),/DEPLOYED_HASH_UNAVAILABLE/);
  const deployed=tmp(t);put(deployed,'ops/ro-stack/dashboard-db.mjs','export const db=1;\n');
  const r=buildAcceptanceEvidence({...dbBase,formatterEvidence:live,productionRoot:deployed});
  executorAcceptancePredicate(r,{tx:TX,owner:OWNER,sha:db.sources.web.sha,manifestSha256:hash(dbBase.manifest),release:db,root:deployed});
  fs.writeFileSync(path.join(deployed,'ops/ro-stack/dashboard-db.mjs'),'drift\n');
  assert.throws(()=>buildAcceptanceEvidence({...dbBase,formatterEvidence:live,productionRoot:deployed}),/V2_FORMATTER_DEPLOYED_IDENTITY/);
});

test('source not_applicable checks are required_live and the live acceptance fails closed without them (F2)',t=>{
  const {release}=derive(t),sha=release.sources.web.sha,src=rawFiles(t,sha,{mutate:sourceOwed});
  const tr=buildTestsEvidence({webSha:sha,owner:OWNER,release,sourceResults:src.tap,browserResults:src.browser});
  assert.deepEqual(tr.live_required_checks,OWED);executorTestsPredicate(tr,{sha,owner:OWNER,release});
  for(const bad of [r=>({...sourceOwed(r),live_required_checks:['c-potions']}),r=>({...sourceOwed(r),live_required_checks:undefined}),
    r=>{const x=sourceOwed(r);delete x.not_applicable[1].required_live;return x;}]){
    const b=rawFiles(t,sha,{mutate:bad});
    assert.throws(()=>buildTestsEvidence({webSha:sha,owner:OWNER,release,sourceResults:b.tap,browserResults:b.browser}),/BROWSER_LIVE_REQUIRED_CHECKS/);
  }
  const tests=put(src.dir,'tests/tests.json',json(tr)),manifest=manifestFile(src.dir,release);
  const accept=mutate=>buildAcceptanceEvidence({transaction:TX,owner:OWNER,webSha:sha,manifest,tests,liveResults:rawFiles(t,sha,{mutate}).browser});
  assert.throws(()=>accept(r=>r),/LIVE_REQUIRED_CHECK_MISSING:c-potions/);
  assert.throws(()=>accept(liveRows(['c-potions'])),/LIVE_REQUIRED_CHECK_MISSING:e-manifest/);
  assert.throws(()=>accept(liveRows(OWED,[1440])),/LIVE_REQUIRED_CHECK_MISSING:c-potions/);
  assert.throws(()=>accept(r=>{const x=liveRows(OWED)(r);x.results.find(y=>y.name==='e-manifest'&&y.width===390).result='NOT_APPLICABLE';return x;}),/BROWSER_MOBILE_GATE/);
  // A source result relabelled as live still declares the checks owed, so it never satisfies them.
  assert.throws(()=>accept(r=>sourceOwed(liveRows(OWED)(r))),/LIVE_REQUIRED_CHECK_MISSING:c-potions/);
  const ok=accept(liveRows(OWED));assert.deepEqual(ok.live_required_checks,OWED);
  assert.ok(ok.evidence.some(e=>e.kind==='source-browser-tests'&&e.path===tests));
  executorAcceptancePredicate(ok,{tx:TX,owner:OWNER,sha,manifestSha256:hash(manifest),release});
  const live=rawFiles(t,sha,{mutate:liveRows(OWED)}).browser,args={transaction:TX,owner:OWNER,webSha:sha,manifest,liveResults:live};
  assert.throws(()=>buildAcceptanceEvidence(args),/EVIDENCE_FILE_REQUIRED/);
  for(const mutate of [r=>({...r,live_required_checks:undefined}),r=>({...r,web_sha:WEB}),r=>({...r,manifest_digest:H('9')}),r=>({...r,pass:false})])
    assert.throws(()=>buildAcceptanceEvidence({...args,tests:testsFile(tmp(t),release,{live:OWED,mutate})}),/ACCEPTANCE_TESTS_IDENTITY/);
  assert.throws(()=>runCli(['acceptance','--transaction',TX,'--owner',OWNER,'--web-sha',sha,'--manifest',manifest,'--live-results',live,'--output',tmp(t)]),/MISSING_TESTS/);
});

test('output must be a fresh, empty, absolute, non-production directory',t=>{
  const base=tmp(t);
  assert.throws(()=>freshOutputDirectory('relative/out'),/ABSOLUTE_OUTPUT_REQUIRED/);
  assert.throws(()=>freshOutputDirectory(path.join(base,'missing')),/FRESH_OUTPUT_DIRECTORY_REQUIRED/);
  const prodLike=path.join(base,'ghost-island-production','out');fs.mkdirSync(prodLike,{recursive:true});
  assert.throws(()=>freshOutputDirectory(prodLike),/OUTPUT_INSIDE_PRODUCTION/);
  const root=path.join(base,'root'),inside=path.join(root,'evidence');fs.mkdirSync(inside,{recursive:true});
  assert.throws(()=>freshOutputDirectory(inside,root),/OUTPUT_INSIDE_PRODUCTION/);
  const used=path.join(base,'used');fs.mkdirSync(used);fs.writeFileSync(path.join(used,'tests.json'),'{}');
  assert.throws(()=>freshOutputDirectory(used),/OUTPUT_NOT_EMPTY/);
  const fresh=path.join(base,'fresh');fs.mkdirSync(fresh);assert.equal(freshOutputDirectory(fresh),path.resolve(fresh));
  assert.throws(()=>runCli(['release','--production-root',base,'--predecessor-transaction',PRED,'--source-root',base,'--web-ref','refs/heads/x',
    '--web-sha',WEB,'--owner',OWNER,'--transaction',TX,'--product-version',TX,'--executor-sha',EXEC.sha,'--output',fresh]),/CANONICAL_PRODUCTION_REQUIRED/);
  assert.throws(()=>runCli(['tests','--web-sha',WEB]),/MISSING_OWNER/);
});

test('raw parsers accept the real node:test TAP summary and runner step shape',()=>{
  assert.deepEqual(parseNodeTestTap(TAP(3)),{tests:3,pass:3,fail:0,cancelled:0,skipped:0,todo:0});
  assert.throws(()=>parseNodeTestTap(TAP(3).replace('# skipped 0','# skipped 1')),/SOURCE_TEST_FAILED/);
  assert.throws(()=>deriveBrowserGates([],WEB),/BROWSER_RESULT_FORMAT/);
});
