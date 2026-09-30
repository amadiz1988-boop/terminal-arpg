// Offline evidence only. Never sends a command or connects to Production.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const root=process.argv[2];
if(!root)throw Error('Usage: node scripts/diagnose-g95-browser-evidence.mjs <original-evidence-directory>');
const load=p=>JSON.parse(readFileSync(join(root,p),'utf8').replace(/^\uFEFF/,''));
const report=load('production-browser-v2/report.json');
const readback=load('browser-failure-readback.json');
const errors=report.apiResults.filter(r=>r.status>=400);
const rows=errors.map((r,index)=>{
  const previous=report.apiResults.filter(p=>p.width===r.width&&p.method==='POST'&&p.path===r.path&&p.at<r.at).at(-1);
  const command=readback.commands.find(c=>c.path===r.path)?.body?.command;
  return {...r,index:index+1,
    browserContext:`fresh-context-width-${r.width}`,
    sessionIdentity:'Account2000163/character150105 checked after login; per-request cookie NOT_CAPTURED',
    requestBody:'NOT_CAPTURED',responseBody:'NOT_CAPTURED',exactUiActionTimestamp:'NOT_CAPTURED',
    priorSameEndpointPost:previous?{at:previous.at,status:previous.status,deltaMs:Date.parse(r.at)-Date.parse(previous.at)}:null,
    commandId:command?.commandId??null,
    authoritativeReadback:command?{status:command.status,action:command.action,acceptedAt:command.acceptedAt,confirmedAt:command.confirmedAt,revision:command.resultingRevision,receipt:command.receipt}:null,
    classification:r.status===401?'ANONYMOUS_TELEMETRY_PRODUCT_DEFECT_REPRODUCED':r.status===409?'AUTO_ONBOARDING_INTENT_REPRODUCED_EXACT_409_REASON_UNKNOWN':r.status===429?'EXPECTED_ADMISSION_REJECTION_EXACT_REASON_UNKNOWN_HARNESS_HAS_NO_COOLDOWN_BARRIER':'PERSISTED_INTENT_RECONCILIATION_EVENTUALLY_CONFIRMED_ORIGINAL_FAIL_RETAINED',
  };
});
console.log(JSON.stringify({productionAccess:false,originalPass:report.pass,originalSha256:createHash('sha256').update(readFileSync(join(root,'production-browser-v2/report.json'))).digest('hex'),rows},null,2));
