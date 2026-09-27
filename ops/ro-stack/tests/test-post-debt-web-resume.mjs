import assert from 'node:assert/strict';
import { POST_DEBT as p } from '../post-debt-successor-gate.mjs';
import { resumeWebContext } from '../post-debt-governed-successor.mjs';

const input = () => ({
  manifest: { web_git_sha: 'f9d200dfb51ae6a8c44d1341c8b94ffc6c2d219f' },
  lease: { lease_id: 'existing-lease', status: 'ACTIVE', owner_task_id: p.owner,
    generation: 'POST_DEBT_SUCCESSOR', web_deploy_git_sha: 'f9d200dfb51ae6a8c44d1341c8b94ffc6c2d219f' },
  pending: { lease_id: 'existing-lease', native_stage: 'COMPLETE', web_stage: 'PENDING',
    native_receipt: '.local/ro-stack/existing-native-receipt.json' },
  nativeReceipt: { lease_id: 'existing-lease', native_git_sha: p.nativeAfter,
    native_source_tree: 'native-tree', source_provenance: { sha: p.nativeAfter },
    before_pids: { map: 10 }, after_pids: { map: 20 },
    runtime_health: { pids: { map: 20 } } },
  webProvenance: { sha: 'f9d200dfb51ae6a8c44d1341c8b94ffc6c2d219f',
    tip: 'f9d200dfb51ae6a8c44d1341c8b94ffc6c2d219f' }
});
const valid = resumeWebContext(input());
assert.equal(valid.transaction.lease.lease_id, 'existing-lease');
assert.equal(valid.nativeResult.receiptRel, '.local/ro-stack/existing-native-receipt.json');
assert.equal(valid.plan.runtime.pids.map, 10);
assert.equal(valid.nativeResult.after.pids.map, 20);
let count = 1;
for (const mutate of [
  value => { value.lease.status = 'RELEASED'; },
  value => { value.lease.owner_task_id = 'OTHER'; },
  value => { value.pending.lease_id = 'other-lease'; },
  value => { value.pending.native_stage = 'PENDING'; },
  value => { value.pending.web_stage = 'COMPLETE'; },
  value => { value.nativeReceipt.native_git_sha = p.nativeBefore; },
  value => { value.nativeReceipt.after_pids.map = 21; },
  value => { value.webProvenance.tip = p.webBefore; }
]) {
  const value = input(); mutate(value);
  assert.throws(() => resumeWebContext(value), /POST_DEBT_RESUME_IDENTITY_INVALID/);
  count++;
}
console.log(`POST_DEBT_WEB_RESUME_TESTS=${count} PASS`);
