// CI-824-TW only. Admission for the single health-fixture successor of the
// accepted M1 UI-debt baseline. Standard promotion/finalize rules are intact.
export const POST_DEBT = Object.freeze({
  mode: 'POST_DEBT_GOVERNED_SUCCESSOR_V1',
  decision: 'CI-824-TW:M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1:POST_DEBT_SUCCESSOR_DEPLOY',
  owner: 'F｜M1 最終整合',
  workline: 'M1_TEST_PLAYER_HEALTH_FIXTURE_V1',
  nativeBefore: '6b87b345f18049d4cbba6d68cc1fee0447f6081e',
  webBefore: 'c514feca8042157393060c054631ab7f1c440221',
  webReleaseRef: 'refs/heads/release/ci824-m1-health-fixture-web-v1',
  webChangedPaths: Object.freeze(['ops/ro-stack/dashboard.mjs', 'ops/ro-stack/test-fixture-command.mjs']),
  nativeAfter: 'ac00001cb53bb013e52712329bbfae4539739380',
  debts: Object.freeze(['MINIMAP_MOVING_MARKER', 'PLAYER_LOG_FARM_HANDOFF'])
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sha = value => /^[a-f0-9]{40}$/i.test(String(value || ''));
const hash = value => /^[a-f0-9]{64}$/i.test(String(value || ''));

// `evidence` contains fresh, independently measured facts. Callers must not
// synthesize health, artifact hashes or provenance from the candidate claim.
export function authorizePostDebtSuccessor({ state, debtReceipt, closedJournal, activeLease,
  pendingTransaction, evidence, candidate, mode = 'precheck' }) {
  const errors = [], deny = code => errors.push(code);
  if (state?.deployment_disposition !== 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' ||
      state?.baseline_mode !== 'GITHUB_FIRST' || state?.production_drift !== 'CLOSED') deny('POST_DEBT_STATE_INVALID');
  if (state?.current_native_git_sha !== POST_DEBT.nativeBefore) deny('BASELINE_NATIVE_SHA_MISMATCH');
  if (state?.current_web_git_sha !== POST_DEBT.webBefore) deny('BASELINE_WEB_SHA_MISMATCH');
  if (!same(state?.open_acceptance_debts, POST_DEBT.debts) || state?.open_acceptance_debt_count !== 2 ||
      state?.live_acceptance_results?.pass !== false || state?.m1_local_hunting_done !== false)
    deny('OPEN_ACCEPTANCE_DEBT_MISMATCH');
  if (state?.first_promotion_phase !== 'CLOSED_ACCEPTED_WITH_OPEN_ACCEPTANCE_DEBT' ||
      closedJournal?.journal_status !== 'CLOSED_ACCEPTED_WITH_OPEN_ACCEPTANCE_DEBT' ||
      closedJournal?.terminal_disposition !== 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' ||
      evidence?.closedJournalHashMatches !== true) deny('OLD_JOURNAL_NOT_CLOSED');
  if (activeLease || pendingTransaction || evidence?.otherActiveTransaction === true) deny('ACTIVE_DEPLOYMENT_TRANSACTION');
  if (debtReceipt?.schema_version !== 'ci824-open-ui-debt-v1' ||
      debtReceipt?.result !== 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' ||
      debtReceipt?.native_git_sha !== POST_DEBT.nativeBefore ||
      debtReceipt?.web_git_sha !== POST_DEBT.webBefore ||
      !same(debtReceipt?.open_acceptance_debts, POST_DEBT.debts) ||
      debtReceipt?.live_acceptance_results?.pass !== false ||
      debtReceipt?.m1_local_hunting_done !== false ||
      evidence?.debtReceiptHashMatches !== true) deny('DEBT_BASELINE_RECEIPT_INVALID');
  if (evidence?.productionHashesMatch !== true) deny('PRODUCTION_HASH_MISMATCH');
  if (evidence?.rollbackTupleReady !== true) deny('POST_DEBT_ROLLBACK_TARGET_MISSING');
  if (evidence?.runtimeHealthy !== true) deny('PRODUCTION_UNHEALTHY');
  if (evidence?.openkoreCount !== 0) deny('OPENKORE_RUNTIME_FORBIDDEN');
  if (candidate?.decision !== POST_DEBT.decision || candidate?.owner !== POST_DEBT.owner ||
      candidate?.workline !== POST_DEBT.workline || candidate?.mode !== POST_DEBT.mode)
    deny('POST_DEBT_CANDIDATE_SCOPE_INVALID');
  if (candidate?.nativeSha !== POST_DEBT.nativeAfter || candidate?.nativeParent !== POST_DEBT.nativeBefore ||
      candidate?.nativeAncestor !== true || candidate?.fixtureOnly !== true ||
      candidate?.nativeRemoteProvenance !== true || candidate?.nativeBuildPass !== true ||
      !hash(candidate?.mapServerHash) || !hash(candidate?.schemaHash)) deny('NATIVE_FIXTURE_CANDIDATE_INVALID');
  if (!sha(candidate?.webSha) ||
      (candidate.webSha !== POST_DEBT.webBefore &&
        (candidate.webFixtureOnly !== true || candidate.webRemoteProvenance !== true ||
          candidate.webManifestPass !== true))) deny('WEB_FIXTURE_CANDIDATE_INVALID');
  if (mode === 'deploy' && (candidate?.lease?.status !== 'ACTIVE' ||
      candidate.lease.owner_task_id !== POST_DEBT.owner ||
      candidate.lease.promotion_mode !== POST_DEBT.mode ||
      candidate.lease.native_deploy_git_sha !== POST_DEBT.nativeAfter ||
      candidate.lease.web_deploy_git_sha !== candidate.webSha ||
      candidate.lease.generation !== 'POST_DEBT_SUCCESSOR')) deny('POST_DEBT_LEASE_NOT_OWNED');
  return { eligible: errors.length === 0, errors, decision: POST_DEBT.decision,
    rollback: { nativeSha: POST_DEBT.nativeBefore, webSha: POST_DEBT.webBefore,
      deploymentDisposition: 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT', debts: [...POST_DEBT.debts] } };
}

export function postDebtFinalState(state, receipt, closedJournalPath, closedJournalHash) {
  if (state?.deployment_disposition !== 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' ||
      state?.production_drift !== 'OPEN' || state?.drift_reason !== 'POST_DEBT_SUCCESSOR_PENDING' ||
      receipt?.result !== 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' ||
      receipt?.project_control_decision_id !== POST_DEBT.decision ||
      receipt?.native_git_sha !== POST_DEBT.nativeAfter || !sha(receipt?.web_git_sha) ||
      !same(receipt?.open_acceptance_debts, POST_DEBT.debts) ||
      receipt?.live_acceptance_results?.pass !== false || receipt?.m1_local_hunting_done !== false ||
      !closedJournalPath || !hash(closedJournalHash)) throw Error('POST_DEBT_FINAL_STATE_INVALID');
  return { ...state, current_web_git_sha: receipt.web_git_sha,
    current_native_git_sha: POST_DEBT.nativeAfter,production_drift: 'CLOSED',drift_reason: null,
    deployment_lease: 'FREE', deployment_disposition: 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT',
    open_acceptance_debts: [...POST_DEBT.debts],open_acceptance_debt_count: 2,
    live_acceptance_results: { pass: false },m1_local_hunting_done: false,
    post_debt_successor_closed_journal: closedJournalPath,
    post_debt_successor_closed_journal_sha256: closedJournalHash };
}
