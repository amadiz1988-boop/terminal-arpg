#!/usr/bin/env node
import { readFile, writeFile, mkdir, lstat, realpath, open, readdir } from 'node:fs/promises';
import { resolve, relative, isAbsolute, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { hash, validateSchema } from '../../scripts/lib/unified-test/contracts.mjs';
import { sourceClosure } from '../../scripts/lib/unified-test/evidence.mjs';
import { collectDb } from './collect-db.mjs';
import { BUNDLE_SCHEMA, WINDOW, REQUIRED_ITEMS, utcTimeline, validateV1 } from './incident-v1.mjs';
import { VERSION, DOMAINS, normalizeEvents, firstBroken, healthOf, backupVisibility, groupAlerts, protect } from './incident-model.mjs';

const exec=promisify(execFile);
export const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const MAX_BYTES=1048576;
export const HEALTH_URL='http://127.0.0.1:8788/api/health';
const KINDS=['pa-state','pa-events','event-ledger','commands','receipts','deployment','krm-receipts','db-health','native-log','dashboard-log','browser-errors','dump-reference','screenshots','backup'];

// Explicit local evidence only; no directory traversal or symlink transport.
export async function boundedFile(path,limit=MAX_BYTES) {
  const full=resolve(path),parts=[];let cursor=full;
  while(dirname(cursor)!==cursor){parts.push(cursor);cursor=dirname(cursor);}
  for(const p of parts.reverse())if((await lstat(p)).isSymbolicLink())throw new Error('REPARSE_PATH_REJECTED');
  const s=await lstat(full);
  if(!s.isFile()||s.size>limit)throw new Error('INPUT_SIZE_OR_TYPE_INVALID');
  const f=await open(full,'r');
  try{const bytes=Buffer.alloc(limit+1);const {bytesRead}=await f.read(bytes,0,bytes.length,0);if(bytesRead>limit)throw new Error('INPUT_SIZE_LIMIT');return bytes.subarray(0,bytesRead);}finally{await f.close();}
}
export async function readInput(path) {
  const input=JSON.parse((await boundedFile(path)).toString('utf8').replace(/^\uFEFF/,''));
  await validateInput(input);
  return input;
}
export async function boundedTail(path) {
  const full=resolve(path);let cursor=full;
  while(dirname(cursor)!==cursor){if((await lstat(cursor)).isSymbolicLink())throw new Error('REPARSE_PATH_REJECTED');cursor=dirname(cursor);}
  const f=await open(full,'r');
  try{
    const s=await f.stat();if(!s.isFile())throw new Error('INPUT_SIZE_OR_TYPE_INVALID');
    const offset=Math.max(0,s.size-262144),buffer=Buffer.alloc(Math.min(s.size,262144));
    const {bytesRead}=await f.read(buffer,0,buffer.length,offset);
    let text=buffer.subarray(0,bytesRead).toString('utf8');
    if(offset>0)text=text.slice(text.indexOf('\n')+1);
    const lines=text.split(/\r?\n/);text=lines.slice(-200).join('\n');
    return {text,offset,sourceSize:s.size,bytesRead,truncated:offset>0||lines.length>200||text.length>16000};
  }finally{await f.close();}
}
async function validateInput(input) {
  const schema=JSON.parse(await readFile(new URL('./incident-input.schema.json',import.meta.url),'utf8'));
  if(validateSchema(input,schema).length)throw new Error('INPUT_SCHEMA_INVALID');
  if(input.schema!=='ghost-island.incident-input.v1'||!['LOCAL_SYNTHETIC','HISTORICAL_REPLAY'].includes(input.evidenceClass))throw new Error('INPUT_SCHEMA_OR_EVIDENCE_CLASS');
  if((input.observations??[]).length>100||!Array.isArray(input.observations??[])||(input.artifacts??[]).length>20||!Array.isArray(input.artifacts??[]))throw new Error('INPUT_LIMIT');
  for(const a of input.artifacts??[])if(!KINDS.includes(a.kind)||typeof a.path!=='string')throw new Error('ARTIFACT_KIND_INVALID');
  normalizeEvents(input.events??[]);
}
export async function collectLocal() {
  const observedAt=new Date().toISOString();
  const host={platform:os.platform(),uptimeSeconds:os.uptime(),totalMemory:os.totalmem(),freeMemory:os.freemem(),cpuCount:os.cpus().length,cpuUsage:'NOT_MEASURED',clockOffsetMs:null};
  let snapshot={status:'UNAVAILABLE',reason:'WINDOWS_REQUIRED'};
  if(process.platform==='win32')try{
    const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-File',join(ROOT,'ops/server-reliability/collect-snapshot.ps1')],{timeout:15000,maxBuffer:MAX_BYTES,windowsHide:true});
    snapshot={status:'AVAILABLE',...JSON.parse(stdout.replace(/^\uFEFF/,''))};
  }catch{snapshot={status:'UNAVAILABLE',reason:'WINDOWS_SNAPSHOT_FAILED'};}
  let http={status:'UNAVAILABLE',reason:'HEALTH_UNAVAILABLE'};
  const start=performance.now();
  try{
    const res=await fetch(HEALTH_URL,{signal:AbortSignal.timeout(2500),redirect:'error'});
    // Deliberately retain status only; health JSON shape is not assumed to
    // establish PA, database or gameplay readiness.
    http={status:'AVAILABLE',url:HEALTH_URL,httpStatus:res.status,latencyMs:Math.round(performance.now()-start)};
    await res.body?.cancel();
  }catch{}
  return {observedAt,host,snapshot,http,evidenceClass:'LOCAL_READ_ONLY_OBSERVATION'};
}

async function outputDir(name) {
  if(typeof name!=='string'||!/^g8l31-[a-zA-Z0-9_-]{1,100}$/.test(name))throw new Error('OUTPUT_NAME_INVALID');
  const base=join(ROOT,'.local','observability');
  for(const p of [join(ROOT,'.local'),base]) {
    try{if((await lstat(p)).isSymbolicLink())throw new Error('OUTPUT_REPARSE_REJECTED');}catch(e){if(e.code!=='ENOENT')throw e;await mkdir(p);}
  }
  if(await realpath(base)!==base)throw new Error('OUTPUT_REALPATH_MISMATCH');
  const out=join(base,name);await mkdir(out);return out;
}
export async function buildBundle({name,input={schema:'ghost-island.incident-input.v1',evidenceClass:'LOCAL_SYNTHETIC'},local=null,db=null,now=Date.now()}) {
  await validateInput(input);
  const sourceEntries=['ops/server-reliability/incident-bundle.mjs','ops/server-reliability/collect-snapshot.ps1','ops/ro-stack/runtime-incident.lib.ps1','ops/server-reliability/incident-input.schema.json','ops/server-reliability/incident-bundle.schema.json'];
  const sourceBefore=await sourceClosure(ROOT,sourceEntries);
  const events=normalizeEvents(input.events??[]);
  const diagnosis=firstBroken(events,input.transitions??[]);
  const observations=input.observations??[];
  if(observations.some(o=>!DOMAINS.includes(o.layer)))throw new Error('OBSERVATION_LAYER_INVALID');
  const out=await outputDir(name),manifest=[];
  async function save(name,value){const bytes=JSON.stringify(protect(value),null,2)+'\n';if(Buffer.byteLength(bytes)>2*MAX_BYTES)throw new Error('OUTPUT_SIZE_LIMIT');await writeFile(join(out,name),bytes,{flag:'wx'});manifest.push({name,sha256:hash(bytes),bytes:Buffer.byteLength(bytes)});}
  const imported={evidenceClass:input.evidenceClass??'LOCAL_SYNTHETIC',authority:'CALLER_SUPPLIED_NOT_INDEPENDENTLY_VERIFIED'};
  await save('timeline.json',{...imported,ordering:'DISPLAY_ONLY; NO_CROSS_CLOCK_CAUSAL_ORDER',events:utcTimeline(events)});
  await save('health.json',{...imported,layers:DOMAINS.map(layer=>({layer,observations:observations.filter(o=>o.layer===layer).map(o=>({...o,health:healthOf(o,now)})),coverage:observations.some(o=>o.layer===layer)?'IMPORTED':'MISSING'}))});
  await save('host.json',local?{evidenceClass:local.evidenceClass,observedAt:local.observedAt,...local.host}:{status:'NOT_COLLECTED'});
  await save('processes-ports.json',local?{evidenceClass:local.evidenceClass,...local.snapshot}:{status:'NOT_COLLECTED'});
  await save('http-health.json',local?{evidenceClass:local.evidenceClass,observedAt:local.observedAt,...local.http,readiness:'UNKNOWN',progress:'UNKNOWN'}:{status:'NOT_COLLECTED'});
  await save('backup.json',{...imported,...backupVisibility(input.backup,now)});
  await save('db-pa-ledger.json',db??{status:'NOT_COLLECTED',reason:'EXPLICIT_DB_CHAR_REQUIRED'});
  await save('source-identity.json',{version:VERSION,files:sourceBefore,meaning:'COLLECTOR_SOURCE_ONLY_NOT_DEPLOYED_PRODUCT'});
  const artifacts=[];
  for(const [source,kinds] of Object.entries({db:['db-health'],pa:['pa-state'],commands:['commands','receipts'],ledger:['event-ledger','pa-events']}))
    if(db?.sources?.[source]?.status==='AVAILABLE')for(const kind of kinds)artifacts.push({kind,status:'AVAILABLE',file:'db-pa-ledger.json',source,evidenceClass:db.evidenceClass,completeWindow:false});
  for(const [index,a] of (input.artifacts??[]).entries()){
    try{
      const tail=a.kind.endsWith('-log')?await boundedTail(a.path):null;
      const bytes=tail?Buffer.from(tail.text):await boundedFile(a.path);
      const text=bytes.toString('utf8');
      // Text exports only. Dump/screenshot binaries must be referenced by JSON.
      const data=a.kind.endsWith('-log')?text.split(/\r?\n/).slice(-200).join('\n'):JSON.parse(text.replace(/^\uFEFF/,''));
      const file=`evidence-${index}-${a.kind}.json`;
      await save(file,{...imported,kind:a.kind,sourceSha256:tail?null:hash(bytes),sourceWindowSha256:tail?hash(bytes):null,sourceBytes:tail?.sourceSize??bytes.length,offset:tail?.offset??0,redacted:true,truncated:tail?.truncated??false,data});
      artifacts.push({kind:a.kind,status:'AVAILABLE',file});
    }catch(e){artifacts.push({kind:a.kind,status:'UNAVAILABLE',reason:['INPUT_SIZE_OR_TYPE_INVALID','REPARSE_PATH_REJECTED'].includes(e.message)?e.message:'EVIDENCE_READ_FAILED'});}
  }
  const missing=KINDS.filter(k=>!artifacts.some(a=>a.kind===k&&a.status==='AVAILABLE'));
  const incidentId=randomUUID();
  await save('incident.json',{schema:'ghost-island.incident.v1',version:VERSION,incidentId,createdAt:new Date(now).toISOString(),...imported,
    result:diagnosis.firstBrokenTransition==='UNKNOWN'?'BLOCKED':'FAIL',...diagnosis,artifacts,missingEvidence:missing,alerts:groupAlerts(diagnosis.candidates),
    sourceOnly:true,productionMutation:false,recoveryExecuted:false,leaseAcquired:false,
    deployment:{lastSuccessfulProduct:input.deployment?.lastSuccessfulProduct??null,latestTransaction:input.deployment?.latestTransaction??null,correlationIsCausation:false}});
  await save('replay-input.json',{schema:'ghost-island.incident-input.v1',evidenceClass:'HISTORICAL_REPLAY',events,transitions:input.transitions??[],observations,backup:input.backup??null,deployment:input.deployment??null});
  const metadata=new Map();
  const capturedAt=new Date(now).toISOString();
  for(const n of ['incident.json','timeline.json','health.json'])metadata.set(n,{SOURCE:'CALLER_SUPPLIED',TIMESTAMP:capturedAt,COLLECT_STATUS:'IMPORTED',HISTORY:'HISTORY_UNAVAILABLE'});
  metadata.set('host.json',{SOURCE:'LOCAL_OS',TIMESTAMP:local?.observedAt??capturedAt,COLLECT_STATUS:local?'AVAILABLE':'NOT_COLLECTED',HISTORY:'HISTORY_UNAVAILABLE'});
  for(const kind of ['processes','ports']) {
    const available=local?.snapshot?.status==='AVAILABLE';
    await save(kind+'.json',{status:available?'AVAILABLE':'NOT_COLLECTED',data:available?local.snapshot[kind]:null});
    metadata.set(kind+'.json',{SOURCE:'WINDOWS_CIM_NETTCP',TIMESTAMP:local?.snapshot?.observedAt??capturedAt,COLLECT_STATUS:available?'AVAILABLE':'NOT_COLLECTED',HISTORY:'HISTORY_UNAVAILABLE'});
  }
  const mapping={'native-log-window':'native-log','dashboard-log-window':'dashboard-log','pa-state':'pa-state','pa-events':'pa-events','commands':'commands','receipts':'receipts','event-ledger':'event-ledger','db-health':'db-health','deployment-state':'deployment','krm-receipts':'krm-receipts','crash-dump-references':'dump-reference','browser-evidence':'browser-errors'};
  for(const [label,kind] of Object.entries(mapping)) {
    const a=artifacts.find(a=>a.kind===kind&&a.status==='AVAILABLE');
    // Indirection points to a hash-bound payload. Partial query windows never
    // establish receipt absence or full pre-incident history.
    const status=a?'PARTIAL':'NOT_COLLECTED';
    await save(label+'.json',{status,evidenceFile:a?.file??null,source:a?.source??null,completeWindow:false,history:'HISTORY_UNAVAILABLE'});
    metadata.set(label+'.json',{SOURCE:a?.file??kind,TIMESTAMP:a?.source?db.observedAt:capturedAt,COLLECT_STATUS:status,HISTORY:'HISTORY_UNAVAILABLE'});
  }
  const contract={INCIDENT_BUNDLE_SCHEMA:BUNDLE_SCHEMA,INCIDENT_ID:incidentId,T0:capturedAt,...WINDOW,STORAGE_TIMEZONE:'UTC',DISPLAY_TIMEZONE:'Asia/Taipei',POST_WINDOW_STATUS:'NOT_SCHEDULED_ONE_SHOT',ROOT_CAUSE:'UNKNOWN',
    ITEMS:REQUIRED_ITEMS.map(NAME=>({NAME,...metadata.get(NAME),TIMESTAMP:new Date(metadata.get(NAME).TIMESTAMP).toISOString(),HASH:manifest.find(f=>f.name===NAME).sha256}))};
  const bundleSchema=JSON.parse(await readFile(new URL('./incident-bundle.schema.json',import.meta.url),'utf8'));
  validateV1(contract,bundleSchema,{files:manifest});
  await save('incident-bundle-v1.json',contract);
  if(hash(sourceBefore)!==hash(await sourceClosure(ROOT,sourceEntries)))throw new Error('COLLECTOR_SOURCE_CHANGED');
  const manifestBytes=JSON.stringify({schema:'ghost-island.incident-manifest.v1',incidentId,files:manifest},null,2)+'\n';
  await writeFile(join(out,'manifest.json'),manifestBytes,{flag:'wx'});
  return {result:'PASS',meaning:'CAPTURE_COMPLETED_NOT_SYSTEM_HEALTH',bundle:out,manifestSha256:hash(manifestBytes),incidentId,diagnosis,missingEvidence:missing};
}

export async function verifyBundle(path,expectedManifestHash) {
  if(!/^[a-f0-9]{64}$/i.test(expectedManifestHash??''))throw new Error('MANIFEST_HASH_REQUIRED');
  const bytes=await boundedFile(join(path,'manifest.json'));
  if(hash(bytes)!==expectedManifestHash)throw new Error('MANIFEST_HASH_MISMATCH');
  const m=JSON.parse(bytes),seen=new Set();
  if(m.schema!=='ghost-island.incident-manifest.v1'||!Array.isArray(m.files)||m.files.length>50)throw new Error('MANIFEST_INVALID');
  for(const f of m.files){
    if(!/^[a-zA-Z0-9_.-]+\.json$/.test(f.name)||seen.has(f.name))throw new Error('MANIFEST_PATH_INVALID');seen.add(f.name);
    const rel=relative(resolve(path),resolve(path,f.name));if(isAbsolute(rel)||rel.startsWith('..'))throw new Error('MANIFEST_PATH_ESCAPE');
    const content=await boundedFile(join(path,f.name),2*MAX_BYTES);
    if(hash(content)!==f.sha256||content.length!==f.bytes)throw new Error('ARTIFACT_HASH_MISMATCH');
  }
  if((await readdir(path)).some(n=>n!=='manifest.json'&&!seen.has(n)))throw new Error('UNMANIFESTED_FILE');
  if(seen.has('incident-bundle-v1.json'))validateV1(JSON.parse(await boundedFile(join(path,'incident-bundle-v1.json'))),JSON.parse(await readFile(new URL('./incident-bundle.schema.json',import.meta.url),'utf8')),m);
  return {result:'PASS',files:m.files.length,meaning:'INTEGRITY_ONLY_NOT_AUTHENTICITY_OR_GAMEPLAY'};
}
async function main(){
  const args=process.argv.slice(2),get=k=>args[args.indexOf(k)+1];
  for(let i=0;i<args.length;i++){if(['--input','--name','--verify','--manifest-hash','--db-char'].includes(args[i])){if(!args[++i]||args[i].startsWith('--'))throw new Error('ARGUMENT_VALUE_REQUIRED');}else if(!['--capture','--help'].includes(args[i]))throw new Error('UNKNOWN_ARGUMENT');}
  if(args.includes('--verify')){console.log(JSON.stringify(await verifyBundle(get('--verify'),get('--manifest-hash'))));return;}
  if(!args.includes('--capture')){console.log(JSON.stringify({result:'NOT_RUN',mode:'DRY_RUN',version:VERSION,collectors:['host','windows-process-port','http-health','explicit-local-evidence'],writes:'ONLY_WITH_CAPTURE_TO_LOCAL_OBSERVABILITY',mutation:false}));return;}
  const input=args.includes('--input')?await readInput(get('--input')):undefined;
  const db=args.includes('--db-char')?collectDb(Number(get('--db-char'))):null;
  console.log(JSON.stringify(await buildBundle({name:args.includes('--name')?get('--name'):`g8l31-${Date.now()}`,input,local:await collectLocal(),db})));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error(JSON.stringify({result:'BLOCKED',error:'INCIDENT_CAPTURE_OR_VERIFICATION_FAILED'}));process.exitCode=1;});
