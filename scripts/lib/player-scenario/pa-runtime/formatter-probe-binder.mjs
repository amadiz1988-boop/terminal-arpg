// Pure data transformation. Candidate/preimage captures can never become live acceptance.
import {createHash} from 'node:crypto';
const hash=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const requireFact=(ok,code)=>{if(!ok)throw new Error(code);};
export function bindFormatterReadback({coreBytes,coreSha256,releaseId,ownerTaskId,manifestDigest,deployedFormatterSha}) {
  requireFact(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(releaseId??'')&&typeof ownerTaskId==='string'&&ownerTaskId.trim().length>0&&/^[a-f0-9]{64}$/i.test(manifestDigest??''),'RELEASE_IDENTITY_REQUIRED');
  requireFact(typeof coreSha256==='string'&&hash(coreBytes)===coreSha256.toUpperCase(),'CORE_HASH_MISMATCH');
  const core=JSON.parse(coreBytes);
  requireFact(core.schema_version==='formatter-readonly-probe-core-v1'&&core.mode==='deployed'&&core.evidence_scope==='LIVE_FORMATTER_CONFORMANCE'&&core.execution==='READ_ONLY'&&core.registration_retried===false&&core.autofarm_identity_created===false&&core.mutation_statements_executed===0,'LIVE_CORE_REQUIRED');
  requireFact(/^[a-f0-9]{64}$/i.test(deployedFormatterSha??'')&&core.formatter_sha256===deployedFormatterSha.toUpperCase(),'FORMATTER_HASH_MISMATCH');
  requireFact(core.pass===true&&Number.isFinite(Date.parse(core.observed_at)),'CORE_NOT_PASS');
  for(const name of ['accepted','rejected']) {
    const c=core.cases?.[name],expected=name==='accepted'?'1\t3\t2':'0\t3\t2';
    requireFact(c?.observed===true&&c.pass===true&&c.request_kind==='FORMATTER_READONLY_PROBE'&&c.readback===expected&&c.expected===expected&&c.accepted===(name==='accepted')&&c.request_id===`formatter-readonly-probe-${core.run_id}-${name}`,'CASE_NOT_OBSERVED');
  }
  return {schema_version:'dashboard-formatter-readback-v1',release_id:releaseId,owner_task_id:ownerTaskId,manifest_digest:manifestDigest,
    formatter_sha256:core.formatter_sha256,execution:'READ_ONLY',request_kind:'FORMATTER_READONLY_PROBE',
    semantic_scope:'LIVE_FORMATTER_CONFORMANCE_NOT_REGISTRATION',registration_retried:false,autofarm_identity_created:false,
    observed_at:core.observed_at,core_probe_sha256:coreSha256.toUpperCase(),accepted:core.cases.accepted,rejected:core.cases.rejected};
}
