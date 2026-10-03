import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyBundle,boundedFile,ROOT } from './incident-bundle.mjs';
import { normalizedDiagnosis } from './incident-v1.mjs';
import { executeSpec } from '../../scripts/lib/unified-test/core.mjs';
import { replayCaptured } from '../../scripts/lib/unified-test/replay.mjs';
import { verifyTestReceipt } from '../../scripts/lib/unified-test/receipt.mjs';
import { hash,Blocked } from '../../scripts/lib/unified-test/contracts.mjs';

export async function normalizeBundle(bundle,manifestHash) {
  await verifyBundle(bundle,manifestHash);
  const manifestBytes=await boundedFile(join(bundle,'manifest.json'));
  if(hash(manifestBytes)!==manifestHash)throw new Blocked('MANIFEST_CHANGED');
  const manifest=JSON.parse(manifestBytes);
  async function bound(name) {
    const row=manifest.files.find(f=>f.name===name);
    const bytes=await boundedFile(join(bundle,name),2097152);
    if(!row||hash(bytes)!==row.sha256||bytes.length!==row.bytes)throw new Blocked('INCIDENT_PAYLOAD_CHANGED');
    return JSON.parse(bytes);
  }
  const contract=await bound('incident-bundle-v1.json');
  const input=await bound('replay-input.json');
  const incident=await bound('incident.json');
  const result=normalizedDiagnosis(input);
  if(contract.INCIDENT_ID!==incident.incidentId||result.diagnosis.firstBrokenTransition!==incident.firstBrokenTransition)throw new Blocked('INCIDENT_DIAGNOSIS_MISMATCH');
  return {schema:'observability-incident-adapter-v1',incidentId:incident.incidentId,manifestHash,
    evidenceClass:incident.evidenceClass,originAuthenticity:'NOT_INDEPENDENTLY_VERIFIED',
    failureSignature:result.diagnosis.firstBrokenTransition,rootCause:'UNKNOWN',
    missingEvidence:incident.missingEvidence,timeline:result.timeline,inputSha256:result.inputSha256};
}
export function incidentSpec(bundle,manifestHash,expectedSignature) {
  if(typeof expectedSignature!=='string'||!expectedSignature)throw new Error('EXPECTED_SIGNATURE_REQUIRED');
  return {SPEC_SCHEMA:'ghost-island.test-spec.v1',TEST_ID:'g8l31-incident-'+hash(expectedSignature).slice(0,10),FEATURE:'Offline incident diagnosis regression',
    PRECONDITIONS:[],TEST_IDENTITY:{role:'TOOL_FIXTURE'},FIXTURE_PROFILE:null,START_STATE:{},
    ACTIONS:[{ID:'normalize',ADAPTER:'OBSERVABILITY_INCIDENT_ADAPTER',OP:'normalize',LAYER:'L3',INPUT:{bundle,manifestHash},EVIDENCE:['INCIDENT_BUNDLE'],
      ASSERT:[{id:'expected-failure-signature',op:'eq',actual:{$ref:'values.normalize.failureSignature'},expected:expectedSignature}]}],
    EXPECTED_TRANSITIONS:[],AUTHORITATIVE_ASSERTIONS:[],BROWSER_ASSERTIONS:[],VISUAL_ASSERTIONS:[],
    TIMEOUTS:{actionMs:30000,caseMs:60000},RETRY_POLICY:{maxAttempts:1,mutationRetry:false},CLEANUP:[],RESIDUAL_POLICY:'NO_MUTATION',
    REQUIRED_LAYERS:['L3'],EVIDENCE_REQUIRED:['INCIDENT_BUNDLE'],MATRIX:{},PROFILE:'SMOKE',
    NOTES:'Source diagnosis only. UNKNOWN is legal. No gameplay execution or current Production acceptance.'};
}
export function OBSERVABILITY_INCIDENT_ADAPTER() {
  return {layers:['L3'],operations:['normalize'],async run(op,{bundle,manifestHash}) {
    if(op!=='normalize')throw new Blocked('INCIDENT_OPERATION_UNAVAILABLE');
    const value=await normalizeBundle(bundle,manifestHash);
    return {value,evidence:{INCIDENT_BUNDLE:{manifestSha256:manifestHash,incidentId:value.incidentId,originAuthenticity:value.originAuthenticity}}};
  }};
}
// Delegation only: G8L-97 produces the replay envelope, test report and receipt.
export async function INCIDENT_REPLAY_ADAPTER(spec,replayPath,outDir) {
  const result=await replayCaptured(spec,replayPath,{root:ROOT,outDir});
  await verifyTestReceipt(result.TEST_RECEIPT.path,{root:ROOT});
  return result;
}
export async function runIncidentRegression({bundle,manifestHash,expectedSignature,outDir}) {
  const spec=incidentSpec(bundle,manifestHash,expectedSignature);
  const normalized=await normalizeBundle(bundle,manifestHash);
  await mkdir(outDir,{recursive:true});
  await writeFile(join(outDir,'test-spec.json'),JSON.stringify(spec,null,2),{flag:'wx'});
  await writeFile(join(outDir,'normalized-incident.json'),JSON.stringify(normalized,null,2),{flag:'wx'});
  const captured=await executeSpec(spec,{root:ROOT,outDir:join(outDir,'capture'),mode:'OBSERVE',environment:{kind:'LOCAL_SYNTHETIC_TOOL_REPLAY',originClass:normalized.evidenceClass},createAdapters:()=>({OBSERVABILITY_INCIDENT_ADAPTER:OBSERVABILITY_INCIDENT_ADAPTER()})});
  await verifyTestReceipt(captured.TEST_RECEIPT.path,{root:ROOT});
  const path=captured.CASES[0].EVIDENCE_PATHS.find(p=>p.path.endsWith('replay.json')).path;
  const replay=await INCIDENT_REPLAY_ADAPTER(spec,path,join(outDir,'replay'));
  const proof={schema:'incident-regression-proof-v1',evidenceClass:'LOCAL_SYNTHETIC_TOOLCHAIN',incidentSignature:normalized.failureSignature,expectedSignature,
    capturedResult:captured.RESULT,replayResult:replay.RESULT,capturedFailure:captured.CASES[0].FAILURE_CODE,replayFailure:replay.CASES[0].FAILURE_CODE,
    capturedReceipt:captured.TEST_RECEIPT,replayReceipt:replay.TEST_RECEIPT,productionAcceptance:'NOT_RUN'};
  await writeFile(join(outDir,'proof.json'),JSON.stringify(proof,null,2),{flag:'wx'});
  return proof;
}
async function main() {
  const a=process.argv.slice(2);
  if(!a.length){console.log(JSON.stringify({result:'NOT_RUN',mode:'DRY_RUN',mutation:false}));return;}
  if(a.length!==8||a[0]!=='--bundle'||a[2]!=='--manifest-hash'||a[4]!=='--expect'||a[6]!=='--name'||!/^g8l31-[a-zA-Z0-9_-]{1,100}$/.test(a[7]))throw new Error('ARGUMENT_INVALID');
  console.log(JSON.stringify(await runIncidentRegression({bundle:resolve(a[1]),manifestHash:a[3],expectedSignature:a[5],outDir:join(ROOT,'.local','observability',a[7])})));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error(JSON.stringify({result:'BLOCKED',error:'INCIDENT_REPLAY_FAILED'}));process.exitCode=1;});
