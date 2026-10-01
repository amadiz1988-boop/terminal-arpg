import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { hash } from '../unified-test/contracts.mjs';

export const VERSION = '1.0.0';
export const DOMAINS = ['JS_IMPORT','DYNAMIC_IMPORT','REQUIRE','HTML','CSS_URL','ASSET_PATH','NODE_FS','SCHEMA','TEST','CLI','PACKAGE_SCRIPT','CI','POWERSHELL','NATIVE_CONFIG','CPP_INCLUDE','RUNTIME_JSON','DASHBOARD_ROUTE','PRIVATE_MANIFEST'];
export const LIMITS = { maxFiles: 60000, maxHashBytes: 1073741824, maxFileBytes: 134217728, maxTextBytes: 2097152, maxEdges: 100000, maxMs: 240000, maxOutputBytes: 100663296 };
const slash = p => p.replaceAll('\\','/');
const excluded = /(^|\/)(?:\.git|\.local|node_modules|\.tmp[^/]*|backup[^/]*|runtime-evidence[^/]*)(\/|$)/i;
const sensitive = /(^|\/)(?:\.env(?:\..*)?|[^/]*(?:secret|credential|password|cookie|token)[^/]*|id_rsa|id_ed25519)(\/|$)|\.(?:pem|key|pfx|p12)$/i;
const textExt = /\.(?:[cm]?js|tsx?|jsx|json|ya?ml|html?|css|ps1|py|cpp|cc|c|h|hpp|md|txt|cmake|vcxproj|sln|sh|cmd|xml)$/i;

export function contained(root, target) {
  const rel = path.relative(path.resolve(root),path.resolve(target));
  return rel === '' || (!rel.startsWith('..'+path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
export function safePath(root, relative) {
  if (typeof relative !== 'string' || !relative || /[\x00-\x1f]/.test(relative) || path.isAbsolute(relative) || /^[A-Za-z]:/.test(relative) || relative.includes(':')) throw new Error('INVALID_RELATIVE_PATH');
  const target=path.resolve(root,relative);
  if (!contained(root,target) || target===path.resolve(root)) throw new Error('PATH_ESCAPE');
  return target;
}
export function noLinks(target, allowMissing=false) {
  let cursor=path.resolve(target),parts=[];
  while(true){ parts.unshift(cursor);const p=path.dirname(cursor);if(p===cursor)break;cursor=p; }
  for(const p of parts){try {if(fs.lstatSync(p).isSymbolicLink())throw new Error('REPARSE_OR_SYMLINK');}catch(e){if(allowMissing&&e.code==='ENOENT')continue;throw e;}}
  return path.resolve(target);
}
export function command(exe,args,cwd,{input,timeout=15000,maxBuffer=16777216,oneAllowed=false}={}) {
  try {return execFileSync(exe,args,{cwd,input,encoding:'utf8',windowsHide:true,timeout,maxBuffer,stdio:['pipe','pipe','pipe']});}
  catch(e){if(oneAllowed&&e.status===1)return e.stdout||'';throw new Error('TOOL_FAILED:'+path.basename(exe)+':'+(e.code||e.status));}
}
const git=(root,args,options)=>command('git',['-c','core.quotepath=false',...args],root,options);
const fingerprint = s => [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs,s.nlink].join(':');

export function category(p) {
  if(/(?:receipt|evidence|transaction|crash|rollback)/i.test(p))return 'EVIDENCE';
  if(/(?:schema|contract)|\.sql$/i.test(p))return 'SCHEMA';
  if(/(^|\/)(?:tests?|specs?)(\/|[-.])|(?:^|\/)test[-_.]/i.test(p))return 'TEST';
  if(/\.(?:md|rst)$/i.test(p))return 'DOC';
  if(/\.(?:png|jpe?g|webp|gif|bmp|mp[34]|wav|ogg|flac|woff2?|ttf|spr|act|gat|rsw|gnd)$/i.test(p))return 'ASSET';
  if(/(^|\/)(?:build|dist|Release|Debug|coverage)(\/|$)/i.test(p))return 'GENERATED';
  if(/(^|\/)(?:scripts|tools|ops)(\/|$)/i.test(p))return 'TOOL';
  return 'SOURCE';
}
export function protection(repo,p) {
  const reasons=[];
  if(repo.kind==='NATIVE')reasons.push('NATIVE_AUTHORITY');
  if(repo.kind==='ASSET')reasons.push('PRIVATE_ASSET_PATH_IDENTITY');
  if(sensitive.test(p))reasons.push('SENSITIVE_METADATA_ONLY');
  if(/(^|\/)(?:license[^/]*|copying[^/]*|notice[^/]*|third.party[^/]*)(\/|$)/i.test(p))reasons.push('LICENSE_PROVENANCE');
  if(/(^|\/)(?:docs|schemas|migrations|specs|tests|npc|db|conf)(\/|$)|(?:receipt|evidence|manifest|krm|rollback|deployment|persistent.agent|event.ledger|unified.test|fixture|contract|crash|baton|AGENTS\.md|WORKSPACE_INDEX)/i.test(p))reasons.push('AUTHORITY_OR_EVIDENCE');
  if(category(p)==='TEST')reasons.push('TEST_COVERAGE_NOT_RETIRED');
  if(category(p)==='SCHEMA')reasons.push('SCHEMA_CONTRACT_NOT_RETIRED');
  if(/(^|\/)(?:public|assets)(\/|$)/i.test(p))reasons.push('MUST_KEEP_PATH_IDENTITY');
  return [...new Set(reasons)];
}
export function classify(file,duplicate=false) {
  const protectedFile=file.protection.length>0;
  return { path:file.path,repo:file.repo,sha256:file.sha256,size:file.size,category:file.category,
    class:protectedFile?'CLASS_F':duplicate?'CLASS_D':'CLASS_B',
    classification:protectedFile?'MUST_KEEP':'UNKNOWN',
    reason:protectedFile?file.protection:['DYNAMIC_REFERENCE_COVERAGE_INCOMPLETE',...(duplicate?['SAME_BYTES_DO_NOT_RETIRE_PATH']:[]),...file.errors],
    tool_findings:[], static_refs:null,dynamic_refs:null,build_refs:null,test_refs:null,
    lexical_refs:file.lexical_reference_count,protected:protectedFile,confidence:protectedFile?'HIGH':'LOW',
    proposed_action:protectedFile?'KEEP':'NEEDS_REVIEW',
    rollback_method:file.tracked?'FUTURE_ISOLATED_EXACT_GIT_RESTORE_REQUIRES_CLEAN_BASELINE':'FUTURE_QUARANTINE_WITH_VERIFIED_RESTORE_RECEIPT',
    rollback_verified:false, independent_removal_proofs:[],removal_authorized:false };
}
export function duplicateGroups(files) {
  const groups=new Map();
  for(const f of files){if(!f.sha256||f.errors.length)continue;const key=f.sha256+':'+f.size; if(!groups.has(key))groups.set(key,[]);groups.get(key).push(f);}
  return [...groups.values()].filter(g=>g.length>1).map(g=>({sha256:g[0].sha256,size:g[0].size,paths:g.map(f=>f.id),duplicate_logical_bytes:g[0].size*(g.length-1),physical_reclaim_bytes:null,classification:'UNKNOWN',path_identity_required:true}));
}
function snapshot(root) {return {head:git(root,['rev-parse','HEAD']).trim(),status_digest:hash(git(root,['status','--porcelain=v1','-z','--untracked-files=all']))};}

export function scanInventory(repos,options={}) {
  const limits={...LIMITS,...options},started=Date.now(),files=[],states=[],errors=[],excludedCounts={};let hashed=0;
  for(const repo of repos){
    noLinks(repo.root);
    if(path.resolve(git(repo.root,['rev-parse','--show-toplevel']).trim()).toLowerCase()!==path.resolve(repo.root).toLowerCase())throw new Error('REPO_ROOT_MISMATCH');
    const state={...repo,before:snapshot(repo.root)};states.push(state);
    const entries=git(repo.root,['ls-files','--stage','-z']).split('\0').filter(Boolean);
    const tracked=new Map(entries.map(line=>{const m=/^(\d+) ([0-9a-f]+) (\d)\t([\s\S]+)$/.exec(line);if(!m)throw new Error('GIT_LIST_PARSE');return [m[4],{mode:m[1],blob:m[2],stage:m[3]}];}));
    const others=git(repo.root,['ls-files','--others','--exclude-standard','-z']).split('\0').filter(Boolean);
    const names=[...new Set([...tracked.keys(),...others])].sort(); state.listed_files=names.length;
    // One bounded Git history traversal; no per-file process fanout and no history mutation.
    const last=new Map();
    try {const history=git(repo.root,['log','--max-count=1500','--format=COMMIT:%H','--name-only','--no-renames'],{timeout:20000,maxBuffer:16777216});let commit=null;for(const line of history.split(/\r?\n/)){if(line.startsWith('COMMIT:'))commit=line.slice(7);else if(line&&commit&&!last.has(line))last.set(line,commit);}}
    catch{errors.push({repo:repo.id,code:'LAST_COMMIT_HISTORY_PARTIAL'});}
    for(const p of names){
      if(excluded.test(p)){excludedCounts[repo.id]=(excludedCounts[repo.id]||0)+1;continue;}
      if(files.length>=limits.maxFiles||Date.now()-started>limits.maxMs){errors.push({repo:repo.id,code:'SCAN_BUDGET_EXCEEDED'});break;}
      const t=tracked.get(p),f={id:repo.id+':'+p,repo:repo.id,path:p,type:path.extname(p).toLowerCase(),category:category(p),tracked:!!t,git_blob:t?.blob??null,git_mode:t?.mode??null,size:null,sha256:null,last_git_commit:last.get(p)??null,last_git_commit_status:last.has(p)?'OBSERVED':'UNKNOWN_BOUNDED_HISTORY',current_reference_count:null,lexical_reference_count:0,import_references:null,string_references:0,html_references:null,css_references:null,config_references:null,build_references:null,test_references:null,runtime_references:null,dynamic_reference_risk:'YES',protection:protection(repo,p),errors:[]};files.push(f);
      try{
        const absolute=safePath(repo.root,p);noLinks(absolute);
        const before=fs.lstatSync(absolute);if(!before.isFile()||t?.mode==='160000')throw new Error('NON_REGULAR_OR_SUBMODULE');
        f.size=before.size;f.identity=fingerprint(before);
        if(sensitive.test(p)){f.errors.push('SENSITIVE_CONTENT_NOT_READ');continue;}
        if(before.size>limits.maxFileBytes||hashed+before.size>limits.maxHashBytes){f.errors.push('HASH_BUDGET_EXCEEDED');continue;}
        const fd=fs.openSync(absolute,'r');try{
          if(fingerprint(fs.fstatSync(fd))!==f.identity)throw new Error('FILE_CHANGED');
          const h=createHash('sha256'),buffer=Buffer.alloc(1048576);let total=0,n;
          while((n=fs.readSync(fd,buffer,0,buffer.length,null))>0){if(Date.now()-started>limits.maxMs||total+n>before.size)throw new Error('HASH_TIME_OR_SIZE_CHANGED');h.update(buffer.subarray(0,n));total+=n;}
          if(total!==before.size||fingerprint(fs.fstatSync(fd))!==f.identity)throw new Error('FILE_CHANGED');
          noLinks(absolute);if(fingerprint(fs.lstatSync(absolute))!==f.identity)throw new Error('FILE_CHANGED');
          f.sha256=h.digest('hex');hashed+=total;
        }finally{fs.closeSync(fd);}
      }catch(e){f.errors.push(e.code==='ENOENT'?'MISSING_WORKTREE_FILE':e.message);}
    }
    state.after=snapshot(repo.root);state.stable=JSON.stringify(state.before)===JSON.stringify(state.after);if(!state.stable)errors.push({repo:repo.id,code:'REPO_STATE_CHANGED'});
  }
  return {schema:'ghost-island.slimming-inventory.v1',version:VERSION,observed_at:new Date().toISOString(),scope:states,limits,excluded_counts:excludedCounts,ignored_files:'NOT_ENUMERATED',errors,hashed_bytes:hashed,files,inventory_complete:errors.length===0&&files.every(f=>!f.errors.length),snapshot_atomic:false};
}

export function lexicalGraph(inventory,out,rg='rg',deps={items:[]}) {
  const {files,limits}=inventory;const edges=[],errors=[],symbols=new Map();const started=Date.now();
  for(const f of files){if(sensitive.test(f.path))continue;for(const key of new Set([slash(f.path),path.posix.basename(slash(f.path))])){if(key.length<5||!key.includes('.'))continue;if(!symbols.has(key))symbols.set(key,[]);symbols.get(key).push(f.id);}}
  for(const d of deps.items.filter(d=>d.name&&d.classification!=='TRANSITIVE_ONLY')){if(!symbols.has(d.name))symbols.set(d.name,[]);symbols.get(d.name).push('DEPENDENCY:'+d.repo+':'+d.name);}
  const patterns=path.join(out,'reference-patterns.txt');fs.writeFileSync(patterns,[...symbols.keys()].join('\n')+'\n',{flag:'wx'});
  let stop=false;
  for(const repo of inventory.scope){
    const sources=files.filter(f=>f.repo===repo.id&&f.sha256&&!f.errors.length&&f.size<=limits.maxTextBytes&&(textExt.test(f.path)||path.basename(f.path)==='CMakeLists.txt'));
    for(let i=0;i<sources.length&&!stop;i+=40){
      if(Date.now()-started>limits.maxMs){errors.push('REFERENCE_TIME_LIMIT');break;}
      const batch=sources.slice(i,i+40);
      try{
        const valid=batch.filter(f=>{try{const p=safePath(repo.root,f.path);noLinks(p);if(fingerprint(fs.lstatSync(p))!==f.identity)throw new Error('changed');return true;}catch{errors.push('REFERENCE_SOURCE_CHANGED:'+f.id);return false;}});
        if(!valid.length)continue;
        // Only matching tokens are returned: JSON output repeats entire source lines,
        // including large generated data and unrelated sensitive literals.
        const result=command(rg,['--with-filename','--line-number','--column','--only-matching','--no-heading','--color','never','--fixed-strings','--no-ignore','--hidden','--no-messages','-f',patterns,'--',...valid.map(f=>f.path)],repo.root,{oneAllowed:true,maxBuffer:16777216});
        for(const line of result.split('\n').filter(Boolean)){
          const m=/^([^:]+):(\d+):(\d+):(.*)$/.exec(line.replace(/\r$/,''));if(!m)throw new Error('RG_OUTPUT_PARSE');
          const source=repo.id+':'+slash(m[1]),targets=symbols.get(m[4]);if(!targets)continue;
          if(targets.length>32){errors.push('AMBIGUOUS_SYMBOL:'+m[4]);continue;}
          for(const target of targets){if(target===source)continue;if(edges.length>=limits.maxEdges){errors.push('REFERENCE_EDGE_LIMIT');stop=true;break;}edges.push({source,target,line:Number(m[2]),kind:target.startsWith('DEPENDENCY:')?'LEXICAL_DEPENDENCY_HINT':'LEXICAL_PATH_HINT',proof:'POSITIVE_HINT_ONLY',ambiguous:targets.length>1});}
          if(stop)break;
        }
        for(const f of valid){const p=safePath(repo.root,f.path);noLinks(p);if(fingerprint(fs.lstatSync(p))!==f.identity)errors.push('REFERENCE_SOURCE_CHANGED:'+f.id);}
      }catch(e){errors.push(e.message);}
    }
  }
  const incoming=new Map();for(const e of edges)incoming.set(e.target,(incoming.get(e.target)||0)+1);
  for(const f of files){f.lexical_reference_count=incoming.get(f.id)||0;f.string_references=f.lexical_reference_count;}
  for(const d of deps.items.filter(d=>d.name&&d.classification!=='TRANSITIVE_ONLY')){d.source_search='SCANNED_LEXICAL_HINTS_ONLY';d.lexical_reference_count=incoming.get('DEPENDENCY:'+d.repo+':'+d.name)||0;}
  return {schema:'PROJECT_REACHABILITY_GRAPH_V1',complete:false,semantic_reachability:'UNKNOWN',dynamic_references:'UNKNOWN',domains:Object.fromEntries(DOMAINS.map(d=>[d,{status:'UNKNOWN',reason:'LEXICAL_HINTS_ARE_NOT_COMPLETE_LANGUAGE_OR_RUNTIME_ANALYSIS'}])),edges,errors:[...new Set(errors)],negative_evidence_usable:false};
}

export function dependencies(inventory) {
  const result=[],lockVersions=[];
  for(const repo of inventory.scope){
    const pkg=inventory.files.find(f=>f.repo===repo.id&&f.path==='package.json'&&f.sha256&&!f.errors.length);if(!pkg)continue;
    const readObserved=f=>{const p=safePath(repo.root,f.path);noLinks(p);const b=fs.readFileSync(p);if(hash(b)!==f.sha256)throw new Error('DEPENDENCY_INPUT_CHANGED');return JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));};
    try{const p=readObserved(pkg),direct={...p.dependencies,...p.devDependencies,...p.optionalDependencies,...p.peerDependencies};
      const lockFile=inventory.files.find(f=>f.repo===repo.id&&f.path==='package-lock.json'&&f.sha256&&!f.errors.length);const lock=lockFile?readObserved(lockFile):null;
      for(const [name,version]of Object.entries(direct)){const tooling=Object.entries(p.scripts??{}).filter(([,cmd])=>typeof cmd==='string'&&cmd.includes(name)).map(([key])=>key);result.push({repo:repo.id,name,version,classification:'UNKNOWN_DYNAMIC',declared_section:Object.hasOwn(p.dependencies??{},name)?'dependencies':'dev_or_optional_or_peer',package_script_hints:tooling,source_search:'NOT_RUN',runtime_load:'NOT_RUN',build_execution:'NOT_RUN',test_execution:'NOT_RUN',uninstall_allowed:false});}
      const directNames=new Set(Object.keys(direct));for(const [key,item]of Object.entries(lock?.packages??{})){if(!key)continue;const name=key.split('node_modules/').at(-1);if(!directNames.has(name))result.push({repo:repo.id,name,version:item.version??null,classification:'TRANSITIVE_ONLY',lock_path:key,uninstall_allowed:false});}
      const versions=new Map();for(const [key,item]of Object.entries(lock?.packages??{})){if(!key)continue;const name=key.split('node_modules/').at(-1);if(!versions.has(name))versions.set(name,[]);versions.get(name).push({path:key,version:item.version??null});}for(const [name,occurrences]of versions)if(occurrences.length>1)lockVersions.push({repo:repo.id,name,occurrences,classification:'NEEDS_REVIEW',reason:'LOCK_PATH_AND_VERSION_SEMANTICS',dedup_allowed:false});
    }catch(e){result.push({repo:repo.id,classification:'UNKNOWN_DYNAMIC',error:e.message});}
  }
  return {schema:'ghost-island.slimming-dependencies.v1',coverage:'METADATA_AND_POSITIVE_LEXICAL_HINTS',complete:false,allowed_classifications:['USED_RUNTIME','USED_BUILD','USED_TEST','USED_TOOLING','TRANSITIVE_ONLY','APPARENT_UNUSED','UNKNOWN_DYNAMIC'],items:result,duplicate_lock_packages:lockVersions};
}

export function plan(inventory,graph,deps) {
  const groups=duplicateGroups(inventory.files),dupes=new Set(groups.flatMap(g=>g.paths)),candidates=inventory.files.map(f=>classify(f,dupes.has(f.id)));
  const sums=(predicate)=>{const selected=inventory.files.filter(predicate);return {files:selected.length,measured_bytes:selected.reduce((n,f)=>n+(f.size??0),0),unknown_size_files:selected.filter(f=>f.size===null).length};};
  const baseline={tracked:sums(f=>f.tracked),web:sums(f=>inventory.scope.find(r=>r.id===f.repo)?.kind==='WEB'),native:sums(f=>inventory.scope.find(r=>r.id===f.repo)?.kind==='NATIVE'),assets:sums(f=>f.category==='ASSET'||inventory.scope.find(r=>r.id===f.repo)?.kind==='ASSET'),tests:sums(f=>f.category==='TEST'),tools:sums(f=>f.category==='TOOL'),direct_dependency_count:deps.items.filter(d=>d.classification!=='TRANSITIVE_ONLY').length,duplicate_exact_logical_bytes:groups.reduce((n,g)=>n+g.duplicate_logical_bytes,0),candidate_dead_bytes:null,safe_removal_bytes:0,physical_reclaim_bytes:null};
  return {schema:'ghost-island.slimming-manifest.v1',version:VERSION,executor_enabled:false,mutation_performed:false,result:'BLOCKED',first_failed_layer:'DYNAMIC_REFERENCE_COVERAGE',complete:false,baseline,duplicates:groups,candidates,safe_removal_candidates:0,safe_quarantine_candidates:0,safe_dedup_candidates:0,missing_gates:['COMPLETE_DYNAMIC_REFERENCE_CONTRACT','TWO_INDEPENDENT_PROOFS','ISOLATED_REMOVAL_BASELINE','AFFECTED_BUILD_AND_TESTS','ROLLBACK_PROOF','PC_APPROVAL'],source_fingerprint:hash(inventory.files.map(f=>[f.id,f.sha256,f.errors])),graph_complete:graph.complete};
}

export function saveReport(out,name,value,max=LIMITS.maxOutputBytes) {
  const text=JSON.stringify(value,null,2)+'\n';if(Buffer.byteLength(text)>max)throw new Error('REPORT_SIZE_LIMIT');fs.writeFileSync(path.join(out,name),text,{flag:'wx'});return hash(text);
}

export function verifyStableInventory(inventory) {
  for(const f of inventory.files){if(!f.identity)continue;const repo=inventory.scope.find(r=>r.id===f.repo);
    try{const p=safePath(repo.root,f.path);noLinks(p);if(fingerprint(fs.lstatSync(p))!==f.identity)throw new Error('FILE_CHANGED_AFTER_HASH');}
    catch{f.errors.push('FILE_CHANGED_AFTER_HASH');f.sha256=null;inventory.inventory_complete=false;}
  }
}

export function runScan(repos,out,options={}) {
  const limits={...LIMITS,...options};noLinks(out,true);if(fs.existsSync(out))throw new Error('OUTPUT_ALREADY_EXISTS');
  for(const r of repos){if(contained(out,r.root))throw new Error('OUTPUT_CONTAINS_SOURCE');if(contained(r.root,out)&&!contained(path.join(r.root,'.local','project-slimming'),out))throw new Error('OUTPUT_INSIDE_SOURCE');}
  fs.mkdirSync(out,{recursive:true});
  const inventory=scanInventory(repos,limits),deps=dependencies(inventory),graph=lexicalGraph(inventory,out,options.rg,deps);
  verifyStableInventory(inventory);
  for(const state of inventory.scope){state.final=snapshot(state.root);if(JSON.stringify(state.before)!==JSON.stringify(state.final)){inventory.errors.push({repo:state.id,code:'REPO_CHANGED_DURING_REFERENCE_SCAN'});inventory.inventory_complete=false;}}
  const manifest=plan(inventory,graph,deps),outputs={};
  for(const [name,data]of Object.entries({'inventory.json':inventory,'reachability.json':graph,'dependencies.json':deps,'candidates.json':{schema:'ghost-island.slimming-candidates.v1',candidates:manifest.candidates},'slimming-manifest.json':manifest}))outputs[name]=saveReport(out,name,data,limits.maxOutputBytes);
  saveReport(out,'evidence.json',{version:VERSION,observed_at:new Date().toISOString(),core_sha256:hash(fs.readFileSync(new URL('./core.mjs',import.meta.url))),outputs,mutation_performed:false,executor_enabled:false,snapshot_atomic:false,external_analyzers:{knip:'NOT_RUN',jscpd:'NOT_RUN',clang:'NOT_RUN'},clone_analysis:'NOT_RUN',ignored_generated_roots:'NOT_SCANNED'});
  return {result:manifest.result,first_failed_layer:manifest.first_failed_layer,out,files:inventory.files.length,inventory_complete:inventory.inventory_complete,graph_complete:false,duplicate_groups:manifest.duplicates.length,baseline:manifest.baseline,protected:manifest.candidates.filter(c=>c.protected).length,unknown:manifest.candidates.filter(c=>!c.protected).length,errors:inventory.errors,graph_errors:graph.errors,executor_enabled:false};
}
