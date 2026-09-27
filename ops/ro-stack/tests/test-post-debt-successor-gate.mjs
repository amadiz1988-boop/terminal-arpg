import assert from 'node:assert/strict';
import { POST_DEBT as p, authorizePostDebtSuccessor as admit,
  postDebtFinalState } from '../post-debt-successor-gate.mjs';

const good = () => ({
  state: { deployment_disposition: 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT', baseline_mode: 'GITHUB_FIRST',
    production_drift: 'CLOSED', current_native_git_sha: p.nativeBefore, current_web_git_sha: p.webBefore,
    open_acceptance_debts: [...p.debts], open_acceptance_debt_count: 2,
    live_acceptance_results: { pass: false }, m1_local_hunting_done: false,
    first_promotion_phase: 'CLOSED_ACCEPTED_WITH_OPEN_ACCEPTANCE_DEBT' },
  debtReceipt: { schema_version: 'ci824-open-ui-debt-v1', result: 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT',
    native_git_sha: p.nativeBefore, web_git_sha: p.webBefore, open_acceptance_debts: [...p.debts],
    live_acceptance_results: { pass: false }, m1_local_hunting_done: false },
  closedJournal: { journal_status: 'CLOSED_ACCEPTED_WITH_OPEN_ACCEPTANCE_DEBT',
    terminal_disposition: 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' },
  activeLease: null, pendingTransaction: null,
  evidence: { closedJournalHashMatches: true, debtReceiptHashMatches: true,
    productionHashesMatch: true, rollbackTupleReady: true, runtimeHealthy: true,
    openkoreCount: 0, otherActiveTransaction: false },
  candidate: { decision: p.decision, owner: p.owner, workline: p.workline, mode: p.mode,
    nativeSha: p.nativeAfter, nativeParent: p.nativeBefore, nativeAncestor: true,
    fixtureOnly: true, nativeRemoteProvenance: true, nativeBuildPass: true,
    mapServerHash: 'a'.repeat(64), schemaHash: 'b'.repeat(64),
    webSha: p.webBefore, webFixtureOnly: false, webRemoteProvenance: true, webManifestPass: true }
});
let count = 0;
const test = (name, alter, expected) => {
  const input = good(); alter(input);
  const result = admit(input);
  if (expected) assert.ok(result.errors.includes(expected), `${name}: ${JSON.stringify(result)}`);
  else assert.equal(result.eligible, true, `${name}: ${JSON.stringify(result)}`);
  console.log(`PASS ${++count} ${name}`);
};
test('exact open-debt baseline', () => {}, null);
test('wrong deployment state denied', x => { x.state.deployment_disposition = 'PROMOTED'; }, 'POST_DEBT_STATE_INVALID');
test('wrong baseline Native denied', x => { x.state.current_native_git_sha = 'a'.repeat(40); }, 'BASELINE_NATIVE_SHA_MISMATCH');
test('wrong baseline Web denied', x => { x.state.current_web_git_sha = 'a'.repeat(40); }, 'BASELINE_WEB_SHA_MISMATCH');
test('wrong debt set denied', x => { x.state.open_acceptance_debts = [p.debts[0]]; }, 'OPEN_ACCEPTANCE_DEBT_MISMATCH');
test('fake live PASS denied', x => { x.state.live_acceptance_results.pass = true; }, 'OPEN_ACCEPTANCE_DEBT_MISMATCH');
test('old journal open denied', x => { x.closedJournal.journal_status = 'OPEN'; }, 'OLD_JOURNAL_NOT_CLOSED');
test('old journal changed denied', x => { x.evidence.closedJournalHashMatches = false; }, 'OLD_JOURNAL_NOT_CLOSED');
test('active lease denied', x => { x.activeLease = { status: 'ACTIVE' }; }, 'ACTIVE_DEPLOYMENT_TRANSACTION');
test('pending transaction denied', x => { x.pendingTransaction = {}; }, 'ACTIVE_DEPLOYMENT_TRANSACTION');
test('wrong owner denied', x => { x.candidate.owner = 'OTHER'; }, 'POST_DEBT_CANDIDATE_SCOPE_INVALID');
test('wrong Native target denied', x => { x.candidate.nativeSha = 'a'.repeat(40); }, 'NATIVE_FIXTURE_CANDIDATE_INVALID');
test('non-descendant denied', x => { x.candidate.nativeAncestor = false; }, 'NATIVE_FIXTURE_CANDIDATE_INVALID');
test('unapproved Web successor denied', x => { x.candidate.webSha = 'c'.repeat(40); }, 'WEB_FIXTURE_CANDIDATE_INVALID');
test('rollback tuple absent denied', x => { x.evidence.rollbackTupleReady = false; }, 'POST_DEBT_ROLLBACK_TARGET_MISSING');
test('Production unhealthy denied', x => { x.evidence.runtimeHealthy = false; }, 'PRODUCTION_UNHEALTHY');
test('OpenKore nonzero denied', x => { x.evidence.openkoreCount = 1; }, 'OPENKORE_RUNTIME_FORBIDDEN');
test('current hashes changed denied', x => { x.evidence.productionHashesMatch = false; }, 'PRODUCTION_HASH_MISMATCH');
test('debt receipt changed denied', x => { x.evidence.debtReceiptHashMatches = false; }, 'DEBT_BASELINE_RECEIPT_INVALID');
test('lease generation exact on deploy', x => {
  x.mode = 'deploy'; x.candidate.lease = { status: 'ACTIVE', owner_task_id: p.owner,
    promotion_mode: p.mode, native_deploy_git_sha: p.nativeAfter,
    web_deploy_git_sha: p.webBefore, generation: 'POST_DEBT_SUCCESSOR' };
}, null);
test('wrong deploy lease owner denied', x => {
  x.mode = 'deploy'; x.candidate.lease = { status: 'ACTIVE', owner_task_id: 'OTHER',
    promotion_mode: p.mode, native_deploy_git_sha: p.nativeAfter,
    web_deploy_git_sha: p.webBefore, generation: 'POST_DEBT_SUCCESSOR' };
}, 'POST_DEBT_LEASE_NOT_OWNED');
const finalReceipt={result:'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT',project_control_decision_id:p.decision,
  native_git_sha:p.nativeAfter,web_git_sha:'d'.repeat(40),open_acceptance_debts:[...p.debts],
  live_acceptance_results:{pass:false},m1_local_hunting_done:false};
const provisional={...good().state,production_drift:'OPEN',drift_reason:'POST_DEBT_SUCCESSOR_PENDING'};
const final=postDebtFinalState(provisional,finalReceipt,'post-debt.closed.json','a'.repeat(64));
assert.equal(final.production_drift,'CLOSED');
assert.equal(final.deployment_lease,'FREE');
assert.equal(final.current_native_git_sha,p.nativeAfter);
assert.equal(final.current_web_git_sha,finalReceipt.web_git_sha);
assert.deepEqual(final.open_acceptance_debts,[...p.debts]);
assert.equal(final.live_acceptance_results.pass,false);
assert.equal(final.m1_local_hunting_done,false);
console.log(`PASS ${++count} completed successor retains both debts and releases new lease`);
for(const bad of [
  {...finalReceipt,open_acceptance_debts:[]},
  {...finalReceipt,live_acceptance_results:{pass:true}},
  {...finalReceipt,m1_local_hunting_done:true},
  {...finalReceipt,native_git_sha:p.nativeBefore}
]){
  assert.throws(()=>postDebtFinalState(provisional,bad,'post-debt.closed.json','a'.repeat(64)),
    /POST_DEBT_FINAL_STATE_INVALID/);
  console.log(`PASS ${++count} invalid final receipt denied`);
}
console.log(`POST_DEBT_SUCCESSOR_GATE_TESTS=${count} PASS`);
