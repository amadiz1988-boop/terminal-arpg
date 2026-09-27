import assert from 'node:assert/strict';
import {reconciledState} from '../reconcile-ci824-native-baseline-metadata.mjs';

const old={current_native_git_sha:'6b87',current_web_git_sha:'c514',production_drift:'CLOSED',
  current_native_binary_sha256:'old-map',native_binaries:[{path:'old',sha256:'old'}],
  rollback_metadata:{native:{current_native_binary_sha256:'old-map'}},
  first_promotion_closed_journal_sha256:'immutable',open_acceptance_debts:['A','B']};
const artifacts=[{path:'login-server.exe',sha256:'login'},
  {path:'char-server.exe',sha256:'char'},
  {path:'.local/ro-stack/rathena/map-server.exe',sha256:'map'}];
const next=reconciledState(old,artifacts,'receipt-hash');
assert.deepEqual(next.native_binaries,artifacts);
assert.equal(next.current_native_binary_sha256,'map');
assert.equal(next.native_baseline_metadata_reconciliation,
  '.local/ro-stack/native-baseline-metadata-reconciliation-ci824.json');
assert.equal(next.native_baseline_metadata_reconciliation_sha256,'receipt-hash');
assert.equal(next.current_native_git_sha,old.current_native_git_sha);
assert.equal(next.current_web_git_sha,old.current_web_git_sha);
assert.equal(next.production_drift,old.production_drift);
assert.deepEqual(next.rollback_metadata,old.rollback_metadata);
assert.deepEqual(next.open_acceptance_debts,old.open_acceptance_debts);
assert.equal(next.first_promotion_closed_journal_sha256,old.first_promotion_closed_journal_sha256);
assert.equal(old.native_binaries[0].sha256,'old');
console.log('CI824_NATIVE_BASELINE_METADATA_TESTS=11 PASS');
