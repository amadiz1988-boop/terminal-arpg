// Source-controlled rules. No executor may write or learn rules at runtime.
export const FAILURE_CATALOG_VERSION='krm-failure-signatures-v2';
const rule=(error_code,cause_class,first_broken_transition,affected_paths,required_evidence,remediation_id,required_tests,safe_auto_continue,hard_stop_class='NONE')=>
  Object.freeze({error_code,cause_class,first_broken_transition,affected_paths:Object.freeze(affected_paths),
    required_evidence:Object.freeze(required_evidence),remediation_id,required_tests:Object.freeze(required_tests),safe_auto_continue,hard_stop_class});
export const FAILURE_CATALOG=Object.freeze([
  rule('PRIVATE_MP4_PATH_POLICY_MISMATCH','PATH_POLICY','MANIFEST_ADMISSION',['ops/ro-stack/web-runtime-source-policy.mjs'],
    ['complete private manifest','MP4 hashes and provenance'],'REVIEW_EXACT_PRIVATE_PATH_POLICY',['private-mp4-admission'],true),
  rule('KEEP_ALIVE_FETCH_RESET','TRANSPORT','HEALTH_READBACK',['ops/ro-stack/krm-web-only-executor.mjs'],
    ['original request status','fresh bounded read-only health'],'REOBSERVE_WITH_FRESH_CONNECTION',['health-transport'],true),
  rule('HISTORICAL_READER_PATH_POLICY','HISTORY_COMPATIBILITY','PREDECESSOR_READ',['ops/ro-stack/krm-executor-contract.mjs'],
    ['original receipt hash','versioned historical reader'],'REUSE_HISTORICAL_READER',['historical-path-policy'],true),
  rule('HOST_REBOOT_PID_START_DRIFT','RUNTIME_IDENTITY','RUNTIME_CONTINUITY',['ops/ro-stack/krm-post-reboot-reconciliation.mjs'],
    ['host boot proof','unchanged transaction anchors and payload','exact service ownership','fresh sentinel receipt'],
    'HOST_REBOOT_IDENTITY_RECONCILIATION_V1',['post-reboot-reconciliation','post-reboot-lifecycle'],true),
  rule('DASHBOARD_JSON_BOM','SERIALIZATION','GOVERNANCE_JSON_READ',['ops/ro-stack/governance-json.ps1'],
    ['raw JSON bytes','BOM-aware canonical reader'],'USE_CANONICAL_GOVERNANCE_JSON_READER',['governance-json-bom'],true),
  rule('DASHBOARD_CALLER_JOB_SELF_OWNED','SERVICE_OWNERSHIP','DASHBOARD_OWNERSHIP',['ops/ro-stack/dashboard-caller-job.ps1'],
    ['exact caller exclusion','caller-end survival','real current node job bit'],'VERIFY_ACCEPTED_CALLER_JOB_PROOF',['dashboard-caller-job'],true),
  rule('FOREIGN_DEBUG_REGISTRY_DIRTY','SOURCE_CONCURRENCY','CLEAN_CHECKPOINT',['docs/debugging/debug-tool-registry.json'],
    ['exact foreign hunks','own clean checkpoint'],'PRESERVE_FOREIGN_HUNKS_AND_USE_OWN_CHECKPOINT',['source-clean-tree'],true),
  rule('BUILD_RECEIPT_TOOLING_REF_CONTINUITY','PROVENANCE','BUILD_RECEIPT_ADMISSION',['ops/ro-stack/krm-v2-authority.mjs'],
    ['historical executor identity','immutable build receipt','accepted versioned compatibility'],
    'VERIFY_PINNED_TOOLING_LINEAGE',['build-receipt-lineage'],true),
  rule('BROWSER_CLICK_OCCLUDED','BROWSER_GEOMETRY','BROWSER_ACCEPTANCE',['ops/ro-stack/dashboard/app.js'],
    ['rectangles','hit-test stack','overlay and scroll state'],'BROWSER_DOCTOR_SAFE_HIT_TEST',['browser-click-occlusion'],true),
  rule('BROWSER_DIAGNOSTIC_RUNTIME_EXCEPTION','BROWSER_EXCEPTION','BROWSER_ACCEPTANCE',['ops/ro-stack/dashboard/app.js'],
    ['full Runtime.exceptionDetails','null-safe selector inspection'],'BROWSER_DOCTOR_EXCEPTION_TRACE',['browser-diagnostic-exception'],true),
  rule('STALE_BRANCH_VS_CURRENT_PRODUCTION','SEMANTIC_INTEGRATION','SEMANTIC_DELTA',['ops/ro-stack/krm-deploy-plan.mjs'],
    ['current finalized receipt','base and current inventory','candidate semantic delta'],
    'REBASE_OR_CHERRYPICK_ON_CURRENT_PROTECTED_BASE',['stale-base-guard'],true),
  rule('HISTORICAL_DEPLOYED_IDENTITY_VS_CURRENT_CONTINUATION','HISTORICAL_IDENTITY','DASHBOARD_OWNERSHIP',
    ['ops/ro-stack/krm-web-only-executor.mjs'],['historical sealed receipt','current PID/start/path/hash','accepted caller-job proof'],
    'VERIFY_HISTORICAL_AND_CURRENT_IDENTITIES_SEPARATELY',['historical-current-identity'],true),
  rule('DEAD_EXECUTOR_PRE_TERMINAL_INTERRUPT','EXECUTOR_LIFETIME','EXECUTOR_CLAIM',
    ['ops/ro-stack/krm-accelerator-evidence.mjs'],['ESRCH proof','exact lock','unchanged anchors','no competing executor'],
    'GOVERNED_DEAD_EXECUTOR_RECOVERY',['dead-executor-pre-terminal'],true),
  rule('STALE_EXECUTOR_LOCK_AFTER_SESSION_ABORT','EXECUTOR_LIFETIME','EXECUTOR_CLAIM',
    ['ops/ro-stack/krm-g95-stale-lock-recovery.mjs'],['exact lock bytes','owner/lease/fence','single-use archive/receipt'],
    'GOVERNED_EXACT_STALE_LOCK_RECOVERY',['stale-lock-recovery'],true),
  rule('TERMINAL_PREFIX_ORPHANED_BY_EXECUTOR_DEATH','TERMINAL_CAS','TERMINAL_PREFIX',
    ['ops/ro-stack/krm-g95-terminal-resume.mjs'],['immutable terminal plan','historical producer','current resumer','exact prefix/CAS'],
    'RESUME_IMMUTABLE_TERMINAL_PLAN',['terminal-prefix-resume'],true),
  rule('GIT_EOL_MATERIALIZATION_IDENTITY','MATERIALIZATION_POLICY','SOURCE_IDENTITY',
    ['ops/ro-stack/krm-accelerator-evidence.mjs'],['commit/tree/blobs','checkout attributes/config origins','exact filtered bytes/fingerprint'],
    'VERIFY_CANONICAL_CHECKOUT_MATERIALIZATION',['materialization-identity'],true)
]);
const aliases=Object.freeze({KEEPALIVE_FETCH_RESET:'KEEP_ALIVE_FETCH_RESET',HOST_REBOOT_PID_START_CHANGE:'HOST_REBOOT_PID_START_DRIFT',
  DASHBOARD_STATE_JSON_BOM:'DASHBOARD_JSON_BOM',DASHBOARD_SELF_OWNED_JOB_G8L69:'DASHBOARD_CALLER_JOB_SELF_OWNED',
  FOREIGN_DEBUG_REGISTRY_DIRTY_STATE:'FOREIGN_DEBUG_REGISTRY_DIRTY'});
export function failureSignature(code){
  return FAILURE_CATALOG.find(r=>r.error_code===(aliases[code]??code))??rule(code,'UNCLASSIFIED','UNKNOWN',[],
    ['fresh bounded trace','dependency graph and owner classification'],'BOUNDED_DIAGNOSIS_REQUIRED',
    ['dependency-graph-review'],false,'NONE_PENDING_CLASSIFICATION');
}
