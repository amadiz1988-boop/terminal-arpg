import { readFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { hash, redact, Blocked, validateSchema } from './contracts.mjs';
import { inside, saveJson } from './evidence.mjs';

export const RECEIPT_SCHEMA = 'ghost-island.test-receipt.v1';
const summarizeCase = c => ({
  CASE_ID:c.CASE_ID, RESULT:c.RESULT, CLASSIFICATION:c.CLASSIFICATION,
  FIRST_BROKEN_TRANSITION:c.FIRST_BROKEN_TRANSITION, FAILURE_CODE:c.FAILURE_CODE,
  LAYERS:c.LAYERS, DIMENSIONS:c.DIMENSIONS,
  EVIDENCE_KEYS:Object.keys(c.ATTEMPTS.at(-1)?.EVIDENCE ?? {}).sort(),
  CLEANUP:c.ATTEMPTS.at(-1)?.CLEANUP ?? [],
});
export function receiptDigest(receipt) {
  const { RECEIPT_DIGEST, ...body } = receipt;
  return hash(body);
}
export async function writeTestReceipt(report, spec, outDir) {
  const artifacts=[report.ARTIFACT, ...report.CASES.flatMap(c=>c.EVIDENCE_PATHS)];
  // Source pointers and runtime hash facts are inline evidence, not artifacts
  // copied into this run directory. Only captured screenshots are file links.
  const collect=value=>{if(!value||typeof value!=='object')return;for(const [key,child] of Object.entries(value)){if(['SCREENSHOT','VISUAL_SCREENSHOT'].includes(key)&&child?.path)artifacts.push(child);else if(child&&typeof child==='object')collect(child);}};
  for(const c of report.CASES)for(const a of c.ATTEMPTS) {
    collect(a.EVIDENCE);for(const step of a.STEPS)collect(step.evidence);
  }
  const evidence=[];
  for(const artifact of artifacts) {
    const full=inside(outDir,artifact.path),path=relative(resolve(outDir),full).replaceAll('\\','/');
    if(evidence.some(e=>e.path===path))continue;
    if(hash(await readFile(full))!==artifact.sha256)throw new Blocked('RECEIPT_ARTIFACT_HASH_MISMATCH:'+path);
    evidence.push({path,sha256:artifact.sha256});
  }
  const receipt=redact({
    RECEIPT_SCHEMA, TEST_EXECUTOR_VERSION:report.EXECUTOR_VERSION,
    TEST_EXECUTOR_SHA:report.EXECUTOR_SHA, TEST_SPEC_SCHEMA:report.SPEC_SCHEMA,
    TEST_SPEC_SHA:report.SPEC_SHA, TEST_SPEC_DIGEST:hash(spec),
    PRODUCT_WEB_SHA:report.PRODUCT_SHA, NATIVE_SHA:report.NATIVE_SHA, ASSET_SHA:report.ASSET_SHA,
    TEST_IDENTITY:report.TEST_IDENTITY, ENVIRONMENT:report.ENVIRONMENT,
    RUN_ID:report.RUN_ID, SEED:spec.SEED??null,
    CASES:report.CASES.map(summarizeCase), EVIDENCE:evidence,
    REPORT:evidence.find(e=>e.path==='report.json'), RESULT:report.RESULT,
    START_TIME:report.START_TIME, END_TIME:report.END_TIME,
    AUTHORITY:'TEST_EVIDENCE_ONLY', DEPLOYMENT_AUTHORITY:false,
  });
  receipt.RECEIPT_DIGEST=receiptDigest(receipt);
  return saveJson(outDir,'test-receipt.json',receipt);
}

export async function verifyTestReceipt(path,{root}) {
  const receipt=JSON.parse(await readFile(path,'utf8'));
  const schema=JSON.parse(await readFile(inside(root,'schemas/unified-test/receipt.schema.json'),'utf8'));
  const errors=validateSchema(receipt,schema);
  if(errors.length||receiptDigest(receipt)!==receipt.RECEIPT_DIGEST)throw new Blocked('TEST_RECEIPT_INVALID');
  if(receipt.TEST_SPEC_SHA!==receipt.TEST_SPEC_DIGEST)throw new Blocked('TEST_SPEC_DIGEST_MISMATCH');
  const base=dirname(resolve(path));
  for(const artifact of receipt.EVIDENCE) {
    if(!artifact.path||artifact.path.startsWith('/')||/^[a-zA-Z]:/.test(artifact.path))throw new Blocked('RECEIPT_RELATIVE_PATH_REQUIRED');
    if(hash(await readFile(inside(base,artifact.path)))!==artifact.sha256)throw new Blocked('TEST_EVIDENCE_TAMPERED:'+artifact.path);
  }
  if(!receipt.EVIDENCE.some(a=>a.path===receipt.REPORT.path&&a.sha256===receipt.REPORT.sha256))throw new Blocked('REPORT_NOT_BOUND');
  const report=JSON.parse(await readFile(inside(base,receipt.REPORT.path),'utf8'));
  const pairs=[['RUN_ID','RUN_ID'],['TEST_EXECUTOR_VERSION','EXECUTOR_VERSION'],['TEST_EXECUTOR_SHA','EXECUTOR_SHA'],['TEST_SPEC_SCHEMA','SPEC_SCHEMA'],['TEST_SPEC_SHA','SPEC_SHA'],['PRODUCT_WEB_SHA','PRODUCT_SHA'],['NATIVE_SHA','NATIVE_SHA'],['ASSET_SHA','ASSET_SHA'],['ENVIRONMENT','ENVIRONMENT'],['TEST_IDENTITY','TEST_IDENTITY'],['RESULT','RESULT'],['START_TIME','START_TIME'],['END_TIME','END_TIME']];
  for(const [a,b] of pairs)if(hash(receipt[a])!==hash(report[b]))throw new Blocked('RECEIPT_REPORT_MISMATCH:'+a);
  if(hash(receipt.CASES)!==hash(report.CASES.map(summarizeCase)))throw new Blocked('RECEIPT_CASE_MISMATCH');
  return {receipt,report};
}

// The deployment owner supplies independently approved hashes and required
// evidence. A valid test receipt is never a grant to deploy or finalize.
export async function verifyAcceptanceReceipt(path,{root,requirements}) {
  const {receipt,report}=await verifyTestReceipt(path,{root});
  for(const key of ['executorSha','specDigest','productWebSha','nativeSha','assetSha'])if(!requirements?.[key])throw new Blocked('ACCEPTANCE_EXPECTATION_REQUIRED:'+key);
  for(const key of ['executorSha','specDigest'])if(!/^[a-f0-9]{64}$/.test(requirements[key]))throw new Blocked('ACCEPTANCE_HASH_INVALID:'+key);
  for(const key of ['productWebSha','nativeSha','assetSha'])if(!/^[a-f0-9]{40}$/.test(requirements[key]))throw new Blocked('ACCEPTANCE_HASH_INVALID:'+key);
  if(!requirements.testIdentity||hash(receipt.TEST_IDENTITY)!==hash(requirements.testIdentity))throw new Blocked('ACCEPTANCE_TEST_IDENTITY_MISMATCH');
  if(!Array.isArray(requirements.caseIds)||!requirements.caseIds.length||new Set(requirements.caseIds).size!==requirements.caseIds.length)throw new Blocked('ACCEPTANCE_CASES_REQUIRED');
  if(hash([...requirements.caseIds].sort())!==hash(receipt.CASES.map(c=>c.CASE_ID).sort()))throw new Blocked('ACCEPTANCE_CASE_SET_MISMATCH');
  for(const [field,key] of [['TEST_EXECUTOR_SHA','executorSha'],['TEST_SPEC_DIGEST','specDigest'],['PRODUCT_WEB_SHA','productWebSha'],['NATIVE_SHA','nativeSha'],['ASSET_SHA','assetSha']])if(receipt[field]!==requirements[key])throw new Blocked('ACCEPTANCE_IDENTITY_MISMATCH:'+field);
  if(!['CANONICAL_LIVE','CANONICAL_READ_ONLY'].includes(receipt.ENVIRONMENT.kind))throw new Blocked('ACCEPTANCE_REQUIRES_CURRENT_CANONICAL_RUN');
  if(!Array.isArray(requirements.layers)||!requirements.layers.length||!Array.isArray(requirements.evidence)||!requirements.evidence.length)throw new Blocked('ACCEPTANCE_REQUIREMENTS_EMPTY');
  if(!['PASS','EXPECTED_REJECT'].includes(receipt.RESULT))throw new Blocked('ACCEPTANCE_RUN_NOT_PASS:'+receipt.RESULT);
  if(receipt.RESULT==='EXPECTED_REJECT'&&!requirements.allowExpectedReject)throw new Blocked('UNEXPECTED_REJECTION_RECEIPT');
  const maxAgeMs=requirements.maxAgeMs??300000;
  if(!Number.isSafeInteger(maxAgeMs)||maxAgeMs<=0)throw new Blocked('ACCEPTANCE_MAX_AGE_INVALID');
  const ended=Date.parse(receipt.END_TIME),now=Date.now();
  if(!Number.isFinite(ended)||ended>now+1000||now-ended>maxAgeMs)throw new Blocked('ACCEPTANCE_RECEIPT_STALE');
  for(const c of receipt.CASES) {
    if(c.RESULT!=='PASS'&&!(c.RESULT==='EXPECTED_REJECT'&&requirements.allowExpectedReject))throw new Blocked('ACCEPTANCE_CASE_NOT_PASS:'+c.CASE_ID);
    for(const layer of requirements.layers)if(c.LAYERS[layer]!=='PASS')throw new Blocked('ACCEPTANCE_LAYER_MISSING:'+layer);
    for(const key of requirements.evidence)if(!c.EVIDENCE_KEYS.includes(key))throw new Blocked('ACCEPTANCE_EVIDENCE_MISSING:'+key);
    if(requirements.residualZero) {
      const ids=requirements.cleanupIds;
      if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'||id.startsWith('adapter:'))||!ids.every(id=>c.CLEANUP.filter(x=>x.id===id).length===1&&c.CLEANUP.some(x=>x.id===id&&x.result==='PASS'&&x.value?.residual===0)))throw new Blocked('ACCEPTANCE_RESIDUAL_UNPROVEN');
    }
  }
  return {RESULT:'PASS',TEST_RUN_ID:receipt.RUN_ID,TEST_EXECUTOR_SHA:receipt.TEST_EXECUTOR_SHA,
    TEST_SPEC_DIGEST:receipt.TEST_SPEC_DIGEST,TEST_RECEIPT_DIGEST:receipt.RECEIPT_DIGEST,
    PRODUCT_WEB_SHA:receipt.PRODUCT_WEB_SHA,NATIVE_SHA:receipt.NATIVE_SHA,ASSET_SHA:receipt.ASSET_SHA,
    REPORT:report.REPORT_SCHEMA,DEPLOYMENT_AUTHORITY:false};
}
