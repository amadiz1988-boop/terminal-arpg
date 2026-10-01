// Acceptance component. Fixed SQL only; no registration or deployment authority.
import {readFile,writeFile,realpath} from 'node:fs/promises';
import {resolve,join,isAbsolute,relative,dirname} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';

export const PRODUCT_SOURCE='3b51746a1201ceb56673d7e452c56527fc7815a1';
export const FORMATTER_PATH='ops/ro-stack/dashboard-db.mjs';
export const PRODUCTION_ROOT='C:/Users/Administrator/ghost-island-production/ro-stack';
export const SQL=Object.freeze({
  identity:'SELECT VERSION(),@@port,DATABASE();',
  accepted:'START TRANSACTION READ ONLY;\nSELECT 1,3,2;\nROLLBACK;',
  rejected:'START TRANSACTION READ ONLY;\nSELECT 0,3,2;\nROLLBACK;',
  normal_result:"SELECT 1,'two',NULL;",
  header_first_result:'START TRANSACTION READ ONLY;\nSELECT 1;\nROLLBACK;',
  empty_result:'START TRANSACTION READ ONLY;\nSELECT 1 WHERE 0;\nROLLBACK;',
});
export const EXPECTED=Object.freeze({accepted:'1\t3\t2',rejected:'0\t3\t2',normal_result:'1\ttwo\tNULL',header_first_result:'1',empty_result:''});
export const sha256=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const fail=(ok,code)=>{if(!ok)throw new Error(code);};
export function assertFixedStatement(sql) {
  fail(Object.values(SQL).includes(sql),'FIXED_SQL_ONLY');
  for(const part of sql.split(';').map(s=>s.trim()).filter(Boolean))
    fail(part==='START TRANSACTION READ ONLY'||part==='ROLLBACK'||/^SELECT (?:VERSION\(\),@@port,DATABASE\(\)|[01](?:,3,2|,'two',NULL| WHERE 0)?)$/.test(part),'STATEMENT_NOT_READONLY');
  return sql;
}
export function parseArgs(args) {
  const out={observe:false};const names={'--production-root':'productionRoot','--candidate-root':'candidateRoot','--mode':'mode','--expected-sha':'expectedSha','--out':'out'};
  for(let i=0;i<args.length;i++) {
    if(args[i]==='--observe'){fail(!out.observe,'DUPLICATE_ARGUMENT');out.observe=true;continue;}
    const key=names[args[i]];fail(key&&!Object.hasOwn(out,key)&&args[i+1]&&!args[i+1].startsWith('--'),'UNKNOWN_OR_INVALID_ARGUMENT');out[key]=args[++i];
  }
  return out;
}
export function caseEvidence(name,readback,runId,start,end) {
  fail(Object.hasOwn(EXPECTED,name)&&typeof readback==='string','CASE_INVALID');
  return {request_kind:'FORMATTER_READONLY_PROBE',request_id:`formatter-readonly-probe-${runId}-${name}`,
    sql_sha256:sha256(SQL[name]),started_at:start,ended_at:end,observed:true,
    expected:EXPECTED[name],readback,pass:readback===EXPECTED[name],
    ...(name==='accepted'||name==='rejected'?{accepted:readback.split('\t')[0]==='1'}:{})};
}
export async function probe(options) {
  fail(options&&Object.keys(options).every(k=>['productionRoot','candidateRoot','mode','expectedSha','out','observe'].includes(k)),'UNKNOWN_OPTION');
  const {productionRoot,candidateRoot,mode,expectedSha,out,observe=false}=options;
  fail(isAbsolute(productionRoot??'')&&resolve(productionRoot).toLowerCase()===resolve(PRODUCTION_ROOT).toLowerCase(),'CANONICAL_ROOT_REQUIRED');
  fail(['preimage','candidate','deployed'].includes(mode)&&/^[a-f0-9]{64}$/i.test(expectedSha??''),'MODE_AND_HASH_REQUIRED');
  const root=mode==='candidate'?candidateRoot:productionRoot;
  fail(isAbsolute(root??'')&&(mode==='candidate'||candidateRoot===undefined),'TARGET_ROOT_INVALID');
  const file=join(root,FORMATTER_PATH),real=await realpath(file);
  fail(resolve(real).toLowerCase()===resolve(file).toLowerCase(),'TARGET_REPARSE_REJECTED');
  const bytes=await readFile(file),formatterSha=sha256(bytes);
  fail(formatterSha===expectedSha.toUpperCase(),'FORMATTER_HASH_MISMATCH');
  if(mode==='candidate') {
    fail(resolve(root).toLowerCase()!==resolve(productionRoot).toLowerCase(),'CANDIDATE_MUST_BE_OUTSIDE_PRODUCTION');
    // Compare the exact checkout-filtered Git blob, including approved CRLF bytes.
    const blob=execFileSync('git',['cat-file','--filters',`${PRODUCT_SOURCE}:${FORMATTER_PATH}`],{cwd:root,windowsHide:true});
    fail(sha256(blob)===formatterSha,'CANDIDATE_SOURCE_MISMATCH');
  }
  for(const statement of Object.values(SQL))assertFixedStatement(statement);
  if(!observe)return {status:'DRY_RUN',formatter_sha256:formatterSha,target:file,mode,sql_hashes:Object.fromEntries(Object.entries(SQL).map(([k,s])=>[k,sha256(s)]))};
  fail(isAbsolute(out??''),'ABSOLUTE_OUTPUT_REQUIRED');
  fail(resolve(await realpath(dirname(out))).toLowerCase()===resolve(dirname(out)).toLowerCase(),'OUTPUT_REPARSE_REJECTED');
  const rel=relative(resolve(productionRoot),resolve(out));
  fail(rel.startsWith('..')||isAbsolute(rel),'EVIDENCE_MUST_BE_OUTSIDE_PRODUCTION');
  // Existing Dashboard credential injection, fixed loopback profile; never echoed.
  const secrets=JSON.parse(await readFile(join(productionRoot,'.local/ro-stack/secrets.json'),'utf8'));
  fail(typeof secrets.databasePassword==='string'&&secrets.databasePassword.length>0,'DB_CREDENTIAL_PATH_UNAVAILABLE');
  const module=await import(pathToFileURL(file).href+'?formatter_sha='+formatterSha);
  fail(sha256(await readFile(file))===formatterSha,'FORMATTER_DRIFT_BEFORE_SQL');
  fail(typeof module.createDashboardDatabase==='function','FACTORY_MISSING');
  const db=module.createDashboardDatabase({host:'127.0.0.1',port:3307,user:'rathena_local',password:secrets.databasePassword,database:'ragnarok',poolSize:1,queueLimit:1,connectTimeoutMs:2500});
  const runId=randomUUID(),started=new Date().toISOString();let core;
  try {
    const identity=await db.queryText(SQL.identity);
    const [version,port,database]=identity.split('\t');
    fail(port==='3307'&&database==='ragnarok'&&/^\d+\./.test(version),'DB_IDENTITY_MISMATCH');
    core={schema_version:'formatter-readonly-probe-core-v1',request_kind:'FORMATTER_READONLY_PROBE',run_id:runId,
      mode,evidence_scope:mode==='candidate'?'SOURCE_CANDIDATE_LIVE_PROTOCOL_CHARACTERIZATION':mode==='preimage'?'PREIMAGE_LIVE_CHARACTERIZATION':'LIVE_FORMATTER_CONFORMANCE',
      formatter_path:FORMATTER_PATH,formatter_sha256:formatterSha,module_path:real,
      tool_sha256:sha256(await readFile(new URL(import.meta.url))),product_source:mode==='candidate'?PRODUCT_SOURCE:null,
      execution:'READ_ONLY',registration_retried:false,autofarm_identity_created:false,mutation_statements_executed:0,
      credential_profile:'EXISTING_DASHBOARD_LOCAL',db:{host_class:'loopback',port:3307,database,server_version:version},
      db_identity_sql_sha256:sha256(SQL.identity),started_at:started,cases:{}};
    for(const name of Object.keys(EXPECTED)) {
      fail(sha256(await readFile(file))===formatterSha,'FORMATTER_DRIFT_BEFORE_SQL');
      const start=new Date().toISOString(),readback=await db.queryText(SQL[name]);
      core.cases[name]=caseEvidence(name,readback,runId,start,new Date().toISOString());
    }
    fail(sha256(await readFile(file))===formatterSha,'FORMATTER_DRIFT_AFTER_SQL');
    core.ended_at=new Date().toISOString();core.observed_at=core.ended_at;
    core.pass=Object.values(core.cases).every(c=>c.pass);
    core.old_defect_reproduced=mode==='preimage'&&!core.cases.accepted.pass&&!core.cases.rejected.pass;
  } finally {await db.close();}
  const raw=JSON.stringify(core,null,2)+'\n';
  await writeFile(out,raw,{flag:'wx'});
  await writeFile(out+'.sha256',sha256(raw)+'\n',{flag:'wx'});
  return {status:mode==='preimage'?(core.old_defect_reproduced?'FAIL_EXPECTED':'PREIMAGE_DEFECT_NOT_REPRODUCED'):(core.pass?'PASS':'FAIL'),path:out,sha256:sha256(raw),cases:core.cases,db:core.db};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {const result=await probe(parseArgs(process.argv.slice(2)));console.log(JSON.stringify(result,null,2));if(['FAIL','PREIMAGE_DEFECT_NOT_REPRODUCED'].includes(result.status))process.exitCode=1;}
  catch {console.error('FORMATTER_PROBE_FAILED_CLOSED; no raw credential or database error emitted');process.exitCode=1;}
}
