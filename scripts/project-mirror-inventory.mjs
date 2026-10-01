// G8L-101 metadata inventory only. Never copies, hashes file contents, or changes a source.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const CLASSES = Object.freeze({A:'SOURCE_AUTHORITY',B:'REQUIRED_CONFIG',C:'PRIVATE_ASSET',
  D:'PRODUCTION_STATE',E:'DATABASE_BACKUP_REQUIRED',F:'RECOVERY_EVIDENCE',G:'GENERATED_REBUILDABLE',
  H:'CACHE_TEMP',I:'LARGE_OPTIONAL_BACKUP',J:'SECRET_SENSITIVE'});
export const BATCH_LIMIT = 5 * 2**30;
export function inside(root, target) {
  const relative=path.relative(path.resolve(root),path.resolve(target));
  return relative==='' || (!path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep));
}
export function classify(kind, name) {
  const p=name.replaceAll('\\','/').toLowerCase(),parts=p.split('/'),base=parts.at(-1);
  if (/^(?:\.env(?:\..*)?|secrets?(?:\..*)?|credentials?(?:\..*)?|id_rsa|id_ed25519|\.git-credentials)$/.test(base)
    || /\.(?:pfx|p12|pem|key|kdbx)$/.test(base)
    || /(?:^|\/)conf\/(?:import\/)?(?:inter_conf\.txt|inter_athena\.conf)$/.test(p)
    || /(?:^|\/)(?:my\.ini|my\.cnf)$/.test(p)
    || p==='.git/config' || /(?:^|\/)(?:oauth|auth|tokens?)[^/]*\.(?:json|env|toml|ini)$/.test(p)) return 'J';
  if(parts[0]==='.git')return 'A';
  if(kind==='recovery')return 'F';
  if(parts.some(x=>x==='tmp'||x==='temp'||x==='cache'||x==='logs'||x==='.cache'||x.startsWith('.tmp-')||x.startsWith('fixture-'))
    || /\.(?:log|dmp|pid)$/.test(p))return 'H';
  const historic=parts.some(x=>/(?:backup|^archive$|krm-transactions|predecessor-evidence|legacy-baseline|native-amendment-deployed)/.test(x));
  if(historic){
    // Metadata receipts can be retained without treating their embedded predecessor payload as source.
    if(/^(?:final-receipt|receipt)\.json$/.test(base))return 'F';
    return 'I';
  }
  if(parts.includes('.git'))return 'I';
  if(parts.some(x=>x==='node_modules'||x==='.vs'||x==='generated'||x==='cmakefiles')
    || /\.(?:obj|iobj|ipdb|pdb|exe|dll|lib|pch)$/.test(p))return 'G';
  if (/(?:receipt|manifest|accepted-capabilit|closed-journal|final-receipt|source-identity|provenance)/.test(base)
    || parts.some(x=>x==='deployment-receipts'||x==='audits'))return 'F';
  if(kind==='service_config')return 'J';
  if(kind==='assets')return /^(?:readme|license)/.test(base)?'A':'C';
  if(parts.includes('conf')||parts.includes('config')||/\.(?:ini|cnf|env)$/.test(p))return 'B';
  if(kind==='production')return 'D';
  if(parts[0]==='.local')return 'G';
  return 'A';
}
export function policy(c, kind, name) {
  const p=name.replaceAll('\\','/').toLowerCase();
  if(c==='J')return {hash_policy:'PRIVATE_SHA256_AFTER_PROTECTION',copy_policy:'PRIVATE_TRANSFER_REQUIRED'};
  if(kind==='production' && /(?:krm-transactions|production-deployment-state|journal|lease|pending)/.test(p))
    return {hash_policy:'SHA256_AFTER_G95_TERMINAL',copy_policy:'DEFER_UNTIL_G95_TERMINAL'};
  if(c==='H'||c==='G')return {hash_policy:'SKIP_DEFAULT_OR_SIZE_MTIME_OPTIONAL',copy_policy:'EXCLUDE_DEFAULT'};
  if(c==='I')return {hash_policy:'SHA256_IMMUTABLE_OR_SIZE_MTIME_OPTIONAL',copy_policy:'OPTIONAL_RECOVERY_REVIEW'};
  if(c==='C')return {hash_policy:'TRUSTED_MANIFEST_OR_SHA256_ONCE',copy_policy:'REQUIRED'};
  return {hash_policy:'SHA256_BEFORE_COPY_AND_AT_DESTINATION',copy_policy:'REQUIRED'};
}
export function sanitizeRemote(raw) {
  return raw.replace(/(https?:\/\/)[^/@\s]+@/gi,'$1[redacted]@').replace(/[?#].*$/,'');
}
export class BatchPlanner {
  constructor(){this.groups=new Map();this.batches=[];}
  add(root,c,bytes,copyPolicy){
    if(bytes>BATCH_LIMIT)return {batch_id:null,batch_blocker:'SINGLE_FILE_EXCEEDS_5_GIB'};
    const key=root+'-'+c+'-'+copyPolicy;
    let b=this.groups.get(key);
    if(!b||b.bytes+bytes>BATCH_LIMIT||b.files>=100000){
      b={batch_id:key+'-'+String(this.batches.length+1).padStart(4,'0'),source_root_id:root,
        classification:c,copy_policy:copyPolicy,bytes:0,files:0,destination:null,status:'PLANNED_ONLY'};
      this.groups.set(key,b);this.batches.push(b);
    }
    b.bytes+=bytes;b.files++;
    return {batch_id:b.batch_id,batch_blocker:null};
  }
}
function gitInventory(root){
  if(!fs.existsSync(path.join(root,'.git')))return null;
  const run=args=>execFileSync('git',['-c','core.quotePath=false',...args],{cwd:root,encoding:'utf8',
    env:{...process.env,GIT_OPTIONAL_LOCKS:'0'},timeout:20000,maxBuffer:32*2**20}).trim();
  try{
    const status=run(['status','--porcelain=v1','-z','--untracked-files=all']);
    const untracked=run(['ls-files','--others','--exclude-standard','-z']).split('\0').filter(Boolean);
    const remotes=run(['remote']).split('\n').filter(Boolean).map(name=>({name,url:sanitizeRemote(run(['remote','get-url',name]))}));
    return {result:'PASS',head:run(['rev-parse','HEAD']),branch:run(['branch','--show-current']),
      git_dir:run(['rev-parse','--absolute-git-dir']),common_dir:run(['rev-parse','--git-common-dir']),
      refs:run(['for-each-ref','--format=%(refname) %(objectname)']).split('\n').filter(Boolean),
      remotes,dirty:status.length>0,porcelain_z:status,untracked:untracked.map(p=>({relative_path:p,classification:classify(root.includes('assets')?'assets':'source',p)})),
      snapshot_atomic:false,verification:'REFS_SNAPSHOT_ONLY_FSCK_AT_DESTINATION_NOT_RUN',
      ignored_files:'Included by metadata traversal; not discarded by git status'};
  }catch(e){return {result:'PARTIAL',error_code:e.code??'GIT_READ_FAILED'};}
}
export async function inventory(config,output){
  if(config.schema!=='project-mirror-inventory-v1'||!Array.isArray(config.roots)||config.roots.length>12)throw Error('CONFIG_INVALID');
  const outputRoot=path.resolve(output);
  for(const r of config.roots){
    if(!path.isAbsolute(r.path)||path.parse(r.path).root===path.resolve(r.path))throw Error('ROOT_SCOPE_INVALID');
    if(inside(r.path,outputRoot)||inside(outputRoot,r.path))throw Error('OUTPUT_SOURCE_OVERLAP');
    const s=fs.lstatSync(r.path);if(s.isSymbolicLink())throw Error('ROOT_REPARSE_FORBIDDEN');
  }
  fs.mkdirSync(outputRoot,{recursive:true});
  const ledgerPath=path.join(outputRoot,'resume-ledger.jsonl');
  const fd=fs.openSync(ledgerPath,'wx');
  const started=Date.now(),maxEntries=config.max_entries??750000,maxMs=config.max_duration_ms??480000;
  const planner=new BatchPlanner(),roots=[],errors=[],links=[],large=[];let entries=0,rows=0,buffer='',limit=null;
  const totals=Object.fromEntries(Object.keys(CLASSES).map(k=>[k,{files:0,bytes:0}]));
  const flush=()=>{if(buffer){fs.writeSync(fd,buffer);buffer='';}};
  const write=row=>{buffer+=JSON.stringify(row)+'\n';if(buffer.length>512*1024)flush();};
  try{
    for(const root of config.roots){
      const summary={id:root.id,path:path.resolve(root.path),kind:root.kind,files:0,bytes:0,directories:0,
        classes:Object.fromEntries(Object.keys(CLASSES).map(k=>[k,{files:0,bytes:0}])),top_directories:{},
        git:gitInventory(root.path),result:'PASS',scan_started_at:new Date().toISOString()};
      roots.push(summary);
      const rootStat=fs.lstatSync(root.path),queue=rootStat.isDirectory()&&!root.include_files?['']:[];
      const register=(relative,full,stat)=>{
        const referenced=root.required_evidence_paths?.includes(relative.replaceAll('\\','/'))===true;
        const c=referenced?'F':classify(root.kind,relative),pol=policy(c,root.kind,relative),b=planner.add(root.id,c,stat.size,pol.copy_policy);
        const row={source_root:summary.path,source_root_id:root.id,relative_path:relative.replaceAll('\\','/'),
          classification:c,classification_name:CLASSES[c],classification_basis:referenced?'CURRENT_PRODUCTION_CANONICAL_REFERENCE':'PATH_POLICY_REQUIRES_REVIEW',size:stat.size,mtime:stat.mtime.toISOString(),
          hash_policy:pol.hash_policy,copied:false,verified:false,destination:null,...b,copy_policy:pol.copy_policy};
        write(row);rows++;summary.files++;summary.bytes+=stat.size;totals[c].files++;totals[c].bytes+=stat.size;
        summary.classes[c].files++;summary.classes[c].bytes+=stat.size;
        const top=relative.includes('/')?relative.split('/')[0]:'[root files]';
        const t=summary.top_directories[top]??={files:0,bytes:0};t.files++;t.bytes+=stat.size;
        if(stat.size>100000000)large.push({source_root_id:root.id,relative_path:row.relative_path,size:stat.size,classification:c,...b});
      };
      if(rootStat.isFile()){entries++;register(path.basename(root.path),root.path,rootStat);}
      if(root.include_files){
        if(!rootStat.isDirectory()||!Array.isArray(root.include_files)||root.include_files.length>1000)throw Error('EXACT_INCLUDE_INVALID');
        for(const relative of root.include_files){
          const full=path.resolve(root.path,relative);
          if(!inside(root.path,full)||path.isAbsolute(relative)||relative.split(/[\\/]/).some(x=>x==='..'||x==='.'||!x))throw Error('EXACT_INCLUDE_ESCAPE');
          let parent=full,linked=false;
          while(parent!==path.resolve(root.path)){if(fs.lstatSync(parent).isSymbolicLink()){linked=true;break;}parent=path.dirname(parent);}
          if(linked){links.push({source_root_id:root.id,relative_path:relative,copy_policy:'LINK_RESTORE_REVIEW_NO_FOLLOW'});summary.result='PARTIAL';continue;}
          const stat=fs.lstatSync(full);entries++;
          if(!stat.isFile())throw Error('EXACT_INCLUDE_NOT_FILE');
          register(relative,full,stat);
        }
      }
      while(queue.length){
        if(entries>=maxEntries||Date.now()-started>maxMs){limit=entries>=maxEntries?'ENTRY_LIMIT':'TIME_LIMIT';summary.result='PARTIAL';break;}
        const dir=queue.pop();let names;
        try{names=fs.readdirSync(path.join(root.path,dir),{withFileTypes:true});summary.directories++;}
        catch(e){errors.push({root_id:root.id,relative_path:dir,code:e.code});summary.result='PARTIAL';continue;}
        for(const name of names){
          if(entries>=maxEntries||Date.now()-started>maxMs){limit='BOUNDED_SCAN_LIMIT';summary.result='PARTIAL';break;}
          const relative=(dir?dir+'/':'')+name.name,full=path.join(root.path,relative);entries++;
          try{
            const stat=fs.lstatSync(full);
            if(stat.isSymbolicLink()){
              links.push({source_root_id:root.id,relative_path:relative,copy_policy:'LINK_RESTORE_REVIEW_NO_FOLLOW'});continue;
            }
            if(stat.isDirectory()){queue.push(relative);continue;}
            if(stat.isFile())register(relative,full,stat);
            else{errors.push({root_id:root.id,relative_path:relative,code:'UNSUPPORTED_FILE_TYPE'});summary.result='PARTIAL';}
          }catch(e){errors.push({root_id:root.id,relative_path:relative,code:e.code});summary.result='PARTIAL';}
          if(entries%128===0){flush();await new Promise(r=>setTimeout(r,8));}
        }
        if(limit)break;
      }
      summary.scan_finished_at=new Date().toISOString();summary.unvisited_directory_count=queue.length;
      if(limit)break;
    }
  }finally{flush();fs.closeSync(fd);}
  const result=limit||errors.length||roots.length!==config.roots.length||roots.some(r=>r.result!=='PASS')?'PARTIAL':'PASS';
  const summary={schema:'project-mirror-inventory-result-v1',workline:'G8L-101',result,
    scan_started_at:new Date(started).toISOString(),scan_finished_at:new Date().toISOString(),
    roots,classes:CLASSES,totals,entries,files:rows,total_logical_bytes:roots.reduce((s,r)=>s+r.bytes,0),
    required_nonsecret_file_bytes:['A','B','C','D','F'].reduce((s,c)=>s+totals[c].bytes,0),
    secret_bytes:totals.J.bytes,secret_detection:'CONSERVATIVE_PATH_HEURISTIC_NOT_EXHAUSTIVE_CONTENT_AUDIT',
    large_files_over_100000000_bytes:large.sort((a,b)=>b.size-a.size),
    links,errors,limit,batches:planner.batches,ledger:ledgerPath,
    database_backup:'SEPARATE_CONSISTENT_EXPORT_REQUIRED_LIVE_DATADIR_NOT_SCANNED_OR_COPIED',
    destination:null,source_contents_hashed:0,source_snapshot_atomic:false,
    bulk_copy_executed:false,source_mutated:false,production_mutated:false,
    batch_preflight:'MIRROR_OPERATION_NOT_SUPPORTED_BY_CURRENT_STORAGE_GUARD_COPY_BLOCKED_UNTIL_IMPLEMENTED',
    verification:'INVENTORY_ONLY_NO_COPY_OR_RESTORE_PASS'};
  fs.writeFileSync(path.join(outputRoot,'inventory-summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
  fs.writeFileSync(path.join(outputRoot,'batch-plan.json'),JSON.stringify({schema:'project-mirror-batches-v1',
    destination:null,copy_permitted:false,batches:planner.batches},null,2)+'\n',{flag:'wx'});
  return summary;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(process.argv.length!==6||process.argv[2]!=='--config'||process.argv[4]!=='--output')throw Error('Usage: --config <json> --output <new directory>');
    const s=await inventory(JSON.parse(fs.readFileSync(process.argv[3],'utf8').replace(/^\uFEFF/,'')),process.argv[5]);
    console.log(JSON.stringify({result:s.result,roots:s.roots.map(r=>({id:r.id,files:r.files,bytes:r.bytes,result:r.result})),
      total_logical_bytes:s.total_logical_bytes,totals:s.totals,ledger:s.ledger,errors:s.errors.length,links:s.links.length,batches:s.batches.length}));
    process.exitCode=s.result==='PASS'?0:2;
  }catch(e){console.error(JSON.stringify({result:'FAIL',code:e.code??e.message}));process.exitCode=2;}
}
