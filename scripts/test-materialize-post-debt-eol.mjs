import assert from 'node:assert/strict';
import {reproduceEolLayout,baselineStateAllowsEolProof} from '../ops/ro-stack/post-debt-eol-proof.mjs';
import {POST_DEBT as p} from '../ops/ro-stack/post-debt-successor-gate.mjs';

let count=0;
const test=(name,source,baseline,expected)=>{
  const actual=reproduceEolLayout(Buffer.from(source),Buffer.from(baseline));
  assert.equal(actual.output.toString(),expected);
  assert.equal(actual.normalizedEqual,true);
  assert.match(actual.layoutDigest,/^[A-F0-9]{64}$/);
  console.log(`PASS ${++count} ${name}`);
};
test('LF Git source follows CRLF baseline layout','a\nb\n','a\r\nb\r\n','a\r\nb\r\n');
test('mixed EOL layout preserves each exact terminator','a\nb\nc\n','a\r\nb\nc\r','a\r\nb\nc\r');
test('BOM and final newline preserved','\ufeffa\nb','\ufeffa\r\nb','\ufeffa\r\nb');
for(const [name,source,baseline] of [
  ['content change','a\nb\n','a\nc\n'],
  ['whitespace change','a b\n','a  b\n'],
  ['BOM change','a\n','\ufeffa\n'],
  ['final newline change','a\n','a'],
  ['line count change','a\nb\n','a\n']
]){
  assert.throws(()=>reproduceEolLayout(Buffer.from(source),Buffer.from(baseline)),/SEMANTIC_CONTENT_MISMATCH/);
  console.log(`PASS ${++count} ${name} rejected`);
}
console.log(`POST_DEBT_EOL_TEST_COUNT=${count}`);
const base={current_native_git_sha:p.nativeBefore,current_web_git_sha:p.webBefore,
  production_drift:'CLOSED',deployment_disposition:'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT',deployment_lease:'FREE'};
assert.equal(baselineStateAllowsEolProof(base,null,null),true);
const staged={...base,current_native_git_sha:p.nativeAfter,production_drift:'OPEN',
  drift_reason:'POST_DEBT_SUCCESSOR_PENDING',deployment_lease:'ACTIVE'};
const pending={lease_id:'lease',previous_native_sha:p.nativeBefore,previous_web_sha:p.webBefore,
  target_native_sha:p.nativeAfter,native_stage:'COMPLETE',web_stage:'PENDING',
  project_control_decision_id:p.decision};
const lease={lease_id:'lease',owner_task_id:p.owner,generation:'POST_DEBT_SUCCESSOR',
  status:'ACTIVE',native_deploy_git_sha:p.nativeAfter};
assert.equal(baselineStateAllowsEolProof(staged,pending,lease),true);
assert.equal(baselineStateAllowsEolProof({...staged,current_web_git_sha:'wrong'},pending,lease),false);
assert.equal(baselineStateAllowsEolProof(staged,{...pending,web_stage:'COMPLETE'},lease),false);
assert.equal(baselineStateAllowsEolProof(staged,pending,{...lease,owner_task_id:'other'}),false);
console.log('POST_DEBT_EOL_STAGE_TEST_COUNT=5 PASS');
