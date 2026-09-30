import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { hash, redact, Blocked, validateSchema } from './contracts.mjs';

export function inside(root,path) {
  const full=resolve(root,path), rel=relative(resolve(root),full);
  if(isAbsolute(rel)||rel==='..'||rel.startsWith('../')||rel.startsWith('..\\')) throw new Error('ARTIFACT_PATH_ESCAPE');
  return full;
}
// Includes static relative imports, including a child process entrypoint. Runtime
// data reads remain separate evidence and are never implied by this source hash.
export async function sourceClosure(root,entries) {
  const seen=new Set(),files=[];
  async function visit(path) {
    const full=inside(root,path),key=relative(resolve(root),full).replaceAll('\\','/');
    if(seen.has(key))return;seen.add(key);
    const bytes=await readFile(full);files.push({path:key,sha256:hash(bytes)});
    if(/\.m?js$/.test(key))for(const match of bytes.toString('utf8').matchAll(/(?:from\s*|import\s*(?:\(\s*)?)['"](\.[^'"]+)['"]/g))await visit(resolve(full,'..',match[1]));
  }
  for(const path of entries)await visit(path);
  files.sort((a,b)=>a.path.localeCompare(b.path));return files;
}
export async function saveJson(root,name,value) {
  if(!/^[a-zA-Z0-9_.-]+\.json$/.test(name)) throw new Error('ARTIFACT_NAME_INVALID');
  await mkdir(root,{recursive:true}); const path=inside(root,name);
  const bytes=JSON.stringify(redact(value),null,2)+'\n';
  await writeFile(path,bytes,{flag:'wx'}); return {path,sha256:hash(bytes)};
}
export function correlateChain(chain,{charId,runId,caseId,startedAt,commandId,traceId,required}) {
  if(!Array.isArray(chain)||!chain.length||!commandId||!traceId||!charId) throw new Blocked('CHAIN_IDENTITY_MISSING');
  if(!Number.isFinite(startedAt)||!Array.isArray(required)||required.length<2||new Set(required).size!==required.length)throw new Blocked('CHAIN_REQUIREMENTS_INVALID');
  let time=startedAt; const evidence=[];
  for(const kind of required) {
    const row=chain.find(e=>e.kind===kind && Number.isFinite(e.at) && e.at>=time && e.runId===runId && e.caseId===caseId && e.charId===charId && e.commandId===commandId && e.traceId===traceId);
    if(!row) return {ok:false,firstBrokenTransition:(evidence.at(-1)?.kind??'START')+' -> '+kind,evidence};
    if(row.source!=='AUTHORITATIVE'&&['NATIVE_EVENT','RECEIPT','PLAYER_STATE_AFTER'].includes(kind)) return {ok:false,firstBrokenTransition:kind+' -> AUTHORITATIVE_SOURCE',evidence};
    if(kind==='RECEIPT' && row.status!=='CONFIRMED') return {ok:false,firstBrokenTransition:'COMMAND -> CONFIRMED_RECEIPT',evidence};
    evidence.push(row);time=row.at;
  }
  return {ok:true,evidence};
}
export async function loadReplay(path,{specSha,executorVersion,supportedExecutorVersions=[executorVersion]}) {
  const record=JSON.parse(await readFile(path,'utf8'));
  if(record.schema!=='ghost-island.test-replay.v1'||record.specSha!==specSha||!supportedExecutorVersions.includes(record.executorVersion)||record.digest!==hash(record.events)) throw new Blocked('REPLAY_PROVENANCE_MISMATCH');
  if(record.executorVersion!=='1.0.0') {
    const schema=JSON.parse(await readFile(new URL('../../../schemas/unified-test/replay.schema.json',import.meta.url),'utf8'));
    const {envelopeDigest,...body}=record;
    if(validateSchema(record,schema).length||envelopeDigest!==hash(body))throw new Blocked('REPLAY_ENVELOPE_MISMATCH');
  }
  return record;
}
export function failureFingerprint(result) {
  return hash({layer:result.FAIL_LAYER,transition:result.FIRST_BROKEN_TRANSITION,code:result.FAILURE_CODE});
}
export function classifyAttempts(attempts,{baseline=null,context}) {
  const statuses=new Set(attempts.map(a=>a.RESULT));
  if(statuses.has('PASS')&&[...statuses].some(s=>s!=='PASS')) return {result:'FLAKY',classification:'FLAKY'};
  const last=attempts.at(-1); if(!last) return {result:'NOT_RUN',classification:'ENVIRONMENTAL'};
  if(last.RESULT==='FAIL'&&baseline?.RESULT==='FAIL'&&baseline.SPEC_SHA===context.SPEC_SHA&&baseline.ENVIRONMENT_SHA===context.ENVIRONMENT_SHA&&baseline.IDENTITY_SHA===context.IDENTITY_SHA&&baseline.PRODUCT_SHA&&context.PRODUCT_SHA&&baseline.PRODUCT_SHA!==context.PRODUCT_SHA&&baseline.FINGERPRINT===failureFingerprint(last)) return {result:'BASELINE_FAIL',classification:'BASELINE_FAIL'};
  if(last.RESULT==='FAIL'&&baseline?.RESULT==='PASS'&&baseline.SPEC_SHA===context.SPEC_SHA&&baseline.ENVIRONMENT_SHA===context.ENVIRONMENT_SHA&&baseline.IDENTITY_SHA===context.IDENTITY_SHA&&baseline.PRODUCT_SHA&&context.PRODUCT_SHA&&baseline.PRODUCT_SHA!==context.PRODUCT_SHA)return {result:'FAIL',classification:'NEW_REGRESSION'};
  return {result:last.RESULT,classification:last.RESULT==='FAIL'?'DETERMINISTIC_FAIL':['PASS','EXPECTED_REJECT'].includes(last.RESULT)?'DETERMINISTIC_PASS':'ENVIRONMENTAL'};
}
