import fs from 'node:fs';
import {KRM} from './krm-release-identity.mjs';
import {at,check,equal,sameHash,verifyReference,verifyHistoryReference,reference,transactionPath} from './krm-executor-contract.mjs';
import {verifyToolingContinuationRecord} from './krm-tooling-continuation.mjs';

export const ABORT_TX='CI824_KRM_SERVICE_SUCCESSOR_20260929_07';
export const ABORT_BUNDLE='843F15D1379856E216F8B035CB0B5C94B9ABCDA4CE3B7B85102C67EC14D9D31E';
export const PRODUCT_TX='CI824_KRM_SERVICE_SUCCESSOR_20260928_06';
export const PRODUCT_BUNDLE='5BDE314B1BA3BE7FDB901A263C1F93F251646BA62452D4215254E7AE26594BCD';
export const ABORT_LEASE='90a7785d-c967-40e0-963e-249b3ec2a6b9';
export const ABORT_RECONCILE_FAILURE='KRM_SINGLE_RUNTIME_REQUIRED';
export const abortRelative=id=>'.local/ro-stack/krm-transactions/'+id+'/abort/';
// The abort receipt preserves its own release-data reference; the continuation
// record is re-proved against that sealed release.
function releaseOf(r,id,resolve){
  const ref=r.preserved_history?.find(x=>x.path==='.local/ro-stack/krm-transactions/'+id+'/release-data.json');
  check(ref,'KRM_ABORT_TOOLING_CONTINUATION_RELEASE');return resolve(ref);
}

// Deliberately one contiguous aborted child. More general lineage is not an
// implicit fence-mismatch exception. Historical predecessor receipts stay at 5.
export function verifyAbortedLineage({predecessor,journal,bundle,lease,pending,state,lineage,resolve=()=>{throw Error('KRM_ABORT_RESOLVER_REQUIRED');},testMode=false}) {
  check(Array.isArray(lineage)&&lineage.length===1,'KRM_ABORT_LINEAGE_REQUIRED');
  const link=lineage[0],prefix=abortRelative(link.transaction_id);
  check(link.transaction_id!==predecessor.transaction_id && link.receipt?.path===prefix+'receipt.json' &&
    link.journal?.path===prefix.replace(/abort\/$/,'')+'journal.json','KRM_ABORT_LINEAGE_PATH');
  const r=resolve(link.receipt),child=resolve(link.journal),intent=resolve(r.intent),before=resolve(intent.journal_before);
  if(r.tooling_continuation)verifyToolingContinuationRecord(r.tooling_continuation,releaseOf(r,link.transaction_id,resolve));
  check(testMode || link.transaction_id===ABORT_TX && predecessor.transaction_id===PRODUCT_TX &&
    sameHash(predecessor.bundle_sha256,PRODUCT_BUNDLE) && sameHash(r.bundle_sha256,ABORT_BUNDLE) &&
    lease.lease_id===ABORT_LEASE && lease.fencing_generation===6,'KRM_ABORT_LINEAGE_NOT_AUTHORIZED');
  check(r.schema_version==='krm-abort-receipt-v1' && r.transaction_state==='ABORTED' &&
    r.product_state==='RESTORED_TO_PREDECESSOR' && r.health?.pass===true &&
    child.status==='ABORTED' && equal(child.abort_receipt,link.receipt) &&
    child.revision===before.revision+1 && equal(child.stages,before.stages) &&
    equal(child,{...before,status:'ABORTED',revision:before.revision+1,abort_receipt:link.receipt,updated_at:r.completed_at}),
    'KRM_ABORT_TERMINAL_INVALID');
  check(before.status==='READY' && before.revision===8 && r.transaction_id===link.transaction_id &&
    r.owner_task_id===KRM.owner && intent.owner_task_id===KRM.owner &&
    r.lease_id===lease.lease_id && r.fencing_generation===lease.fencing_generation &&
    equal(r.lease,lease) && equal(before.lease,lease) && equal(intent.lease,lease) &&
    equal(intent.pending,pending) && lease.status==='ACTIVE' && lease.owner_task_id===KRM.owner &&
    lease.transaction_id===link.transaction_id && sameHash(lease.bundle_sha256,r.bundle_sha256) &&
    sameHash(before.bundle_sha256,r.bundle_sha256) && sameHash(intent.bundle_sha256,r.bundle_sha256),
    'KRM_ABORT_CONTROL_IDENTITY_INVALID');
  check(journal.status==='APPLIED' && journal.lease.status==='ACTIVE' &&
    journal.lease.lease_id===lease.lease_id && journal.lease.owner_task_id===KRM.owner &&
    journal.lease.fencing_generation+1===lease.fencing_generation &&
    equal(r.predecessor,predecessor) && equal(intent.predecessor,predecessor) &&
    sameHash(r.product_bundle_sha256,predecessor.bundle_sha256) &&
    equal(r.product_release,bundle.release) && lease.predecessor_transaction_id===predecessor.transaction_id,
    'KRM_ABORT_LINEAGE_GAP_OR_PREDECESSOR_CHANGED');
  check(state.production_drift==='OPEN' && state.drift_reason==='KRM_ABORTED_SUCCESSOR_RESTORED' &&
    state.pending_krm_transaction===link.transaction_id && state.fencing_generation===lease.fencing_generation &&
    equal(state.abort_receipt,link.receipt) && state.product_predecessor===predecessor.transaction_id,
    'KRM_ABORT_STATE_UNRECONCILED');
  check(equal(r.preserved_history,intent.preserved_history) && r.preserved_history.length>0 &&
    equal(intent.stage_receipts,before.stages),'KRM_ABORT_HISTORY_INVALID');
  const refs=[link.receipt,link.journal,r.intent,intent.journal_before,...r.preserved_history];
  for(const ref of refs)resolve(ref);
  const expectedStages=[...bundle.sql.map((_,i)=>'sql-'+i),'config','native','assets','web'];
  check(equal(Object.keys(r.rollback_receipts).sort(),expectedStages.sort()),'KRM_ABORT_ROLLBACK_COVERAGE');
  const reconciled=r.terminalization==='POST_FAILURE_RECONCILE';
  check(reconciled ? true : r.terminalization===undefined && r.reconciliation===undefined && r.original_failure===undefined,
    'KRM_ABORT_TERMINALIZATION_INVALID');
  const identity=rows=>rows.map(({path,sha256})=>({path,sha256}));
  const binds=x=>x.transaction_id===r.transaction_id && x.lease_id===r.lease_id && x.owner_task_id===KRM.owner &&
    x.fencing_generation===r.fencing_generation && sameHash(x.bundle_sha256,r.bundle_sha256);
  for(const [stage,ref] of Object.entries(r.rollback_receipts)) {
    if(reconciled && stage==='native') {
      // The original abort failed before writing a Native stage receipt. Its
      // failure stays immutable; a later independent verification stands in.
      check(ref.path===prefix+'reconciliation.json' && equal(ref,r.reconciliation) &&
        r.original_failure?.path===prefix+'failure.json','KRM_ABORT_RECONCILE_PATH');
      const s=resolve(ref),failure=resolve(r.original_failure),o=s.original_attempt||{};refs.push(ref,r.original_failure);
      check(s.schema_version==='krm-abort-reconciliation-v1' && s.stage==='native' && s.result==='VERIFIED' &&
        s.terminalization==='POST_FAILURE_RECONCILE' && s.first_abort_terminalized===false && binds(s) &&
        sameHash(s.product_bundle_sha256,predecessor.bundle_sha256) && equal(s.predecessor,predecessor) &&
        equal(s.expected,identity(bundle.native)) && Array.isArray(s.actual) && s.actual.length===s.expected.length &&
        s.expected.every((x,i)=>s.actual[i].path===x.path && sameHash(s.actual[i].sha256,x.sha256)) &&
        equal(o.failure,r.original_failure) && equal(o.intent,r.intent) &&
        equal(s.restoration_receipts,Object.fromEntries(Object.entries(r.rollback_receipts).filter(([k])=>k!=='native'))) &&
        s.health?.runtime_pass===true && s.health?.dashboard==='PASS' && equal(s.lease,lease),
        'KRM_ABORT_RECONCILE_IDENTITY');
      check(binds(failure) && failure.error===ABORT_RECONCILE_FAILURE && failure.result==='STOP_RECOVER' &&
        failure.second_attempt===false && o.failure_error===failure.error && o.failed_at===failure.at,
        'KRM_ABORT_RECONCILE_FAILURE_LINK');
      for(const k of ['journal_before','native_restored','stop_claim','start_claim']) {
        check(o[k]?.path?.startsWith(prefix),'KRM_ABORT_RECONCILE_PATH');resolve(o[k]);refs.push(o[k]);
      }
      check(equal(o.journal_before,intent.journal_before) &&
        equal(resolve(o.native_restored).files,identity(bundle.native)),'KRM_ABORT_RECONCILE_EVIDENCE');
      continue;
    }
    check(ref.path===prefix+'stages/'+stage+'.json','KRM_ABORT_ROLLBACK_PATH');
    const s=resolve(ref);refs.push(ref);
    check(s.schema_version==='krm-abort-stage-v1' && s.stage===stage && s.result==='RESTORED' &&
      s.transaction_id===r.transaction_id && s.lease_id===r.lease_id && s.fencing_generation===r.fencing_generation &&
      sameHash(s.bundle_sha256,r.bundle_sha256) && sameHash(s.product_bundle_sha256,predecessor.bundle_sha256) &&
      equal(s.expected,s.actual),'KRM_ABORT_ROLLBACK_IDENTITY');
    const expected=stage.startsWith('sql-')?bundle.sql[Number(stage.slice(4))]:
      identity(stage==='native'?bundle.native:stage==='config'?bundle.config:
        bundle.files.filter(x=>(stage==='assets')===(x.source_class==='PRIVATE_ASSET_RELEASE')));
    check(equal(s.expected,expected),'KRM_ABORT_ROLLBACK_PRODUCT_CHANGED');
  }
  return [...new Map(refs.map(x=>[x.path,x])).values()];
}

export function inspectAbortedLineage(root,args) {
  const tx=transactionPath(root,args.lease.transaction_id),lineage=[{transaction_id:args.lease.transaction_id,
    journal:reference(root,at(tx,'journal.json')),receipt:reference(root,at(tx,'abort/receipt.json'))}];
  const history=verifyAbortedLineage({...args,lineage,resolve:r=>verifyHistoryReference(root,{...r,original_path:r.path})});
  assertNoCompetingTransaction(root,args.lease.transaction_id);
  return {lineage,history};
}

export function assertNoCompetingTransaction(root,allowed) {
  const dir=at(root,'.local/ro-stack/krm-transactions');
  for(const id of fs.readdirSync(dir)) {
    const tx=transactionPath(root,id),file=at(tx,'journal.json');
    check(fs.lstatSync(tx).isDirectory(),'KRM_ABORT_TRANSACTION_DIRECTORY_INVALID');
    if(id===allowed)continue;
    check(!fs.existsSync(at(tx,'executor.lock.json')),'KRM_ABORT_COMPETING_EXECUTOR');
    if(fs.existsSync(file))check(['APPLIED','FINALIZED','ABORTED'].includes(JSON.parse(fs.readFileSync(file,'utf8')).status),
      'KRM_ABORT_COMPETING_TRANSACTION');
    else check(!fs.existsSync(at(tx,'handoff.intent.json'))&&!fs.existsSync(at(tx,'initialization.json')),
      'KRM_ABORT_UNKNOWN_TRANSACTION');
  }
}
