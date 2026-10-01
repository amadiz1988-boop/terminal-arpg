import path from 'node:path';
import {hash} from '../unified-test/contracts.mjs';

const slash=s=>s.replaceAll('\\','/');
const sensitiveRole=/krm|g8l[-_]?9[67]|unified-test|persistent[-_]?life|persistent[-_]?agent|event[-_]?ledger|schema|migration|receipt|transaction|evidence|rollback|license|notice|secret|manifest|canonical|AGENTS\.md|WORKSPACE_INDEX|CURRENT_STATUS|CONSTITUTION/i;
export function protectedReasons(file,prior,doc){
  return [...new Set([...(prior?.protected?['BASELINE_PROTECTED']:[]),...(file.repo==='NATIVE'?['NATIVE_AUTHORITY']:[]),...(file.repo==='ASSET'?['PRIVATE_ASSET_AUTHORITY']:[]),...(sensitiveRole.test(file.path)?['PROTECTED_PATH_ROLE']:[]),...(['CANONICAL','HISTORICAL_EVIDENCE'].includes(doc)?[doc]:[]),...(file.errors?.length?['UNREADABLE_OR_SENSITIVE']:[])])];
}
export function confidence({protected:keep,dynamicClosed,proofs=[]}){
  // Positive use evidence and repeated outputs of the same analyzer are not removal proofs.
  if(keep||!dynamicClosed)return 'UNKNOWN';
  return new Set(proofs).size>=2?'HIGH':proofs.length?'LOW':'UNKNOWN';
}
export function normalizeKnip(raw,known){
  if(!raw||!Array.isArray(raw.issues))throw new Error('KNIP_REPORT_SCHEMA');
  const rows=[];
  for(const issue of raw.issues){
    if(typeof issue.file!=='string')throw new Error('KNIP_FILE_SCHEMA');
    for(const [finding,items]of Object.entries(issue)){
      if(finding==='file')continue;if(!Array.isArray(items))throw new Error('KNIP_FINDING_SCHEMA');
      for(const item of items){
        const id='WEB:'+slash(issue.file).replace(/^\.\//,'');
        rows.push({id,path:issue.file,symbol_or_dependency:item.name??null,finding,tool:'KNIP',confidence_from_tool:'NOT_PROVIDED',project_classification:'UNKNOWN_DYNAMIC',source_admitted:known.has(id),line:item.line??null});
      }
    }
  }
  return rows;
}
export function normalizeClones(raw,mode,known){
  if(!Array.isArray(raw?.duplicates)||raw.duplicates.length>20000)throw new Error('JSCPD_REPORT_SCHEMA_OR_LIMIT');
  const toFile=f=>{
    if(typeof f?.name!=='string'||!Number.isInteger(f.start)||!Number.isInteger(f.end))throw new Error('CLONE_LOCATION_SCHEMA');
    const name=slash(f.name),m=/^(WEB|NATIVE|ASSET)\/(.+)$/.exec(name);
    return {id:m?m[1]+':'+m[2]:null,path:name,start:f.start,end:f.end,admitted:!!m&&known.has(m[1]+':'+m[2])};
  };
  return raw.duplicates.map((d,i)=>({id:mode+':'+i,tool:'JSCPD',first:toFile(d.firstFile),second:toFile(d.secondFile),format:d.format,lines:d.lines,tokens:d.tokens,clone_bytes:Buffer.byteLength(d.fragment??''),fragment_sha256:hash(d.fragment??''),finding:mode==='strict'?'EXACT_CODE_DUPLICATE':'NEAR_DUPLICATE',classification:'UNKNOWN',removable:false}));
}
export function classifyDuplicate(group,rows){
  const members=group.paths.map(id=>rows.get(id));
  if(members.some(r=>!r))throw new Error('DUPLICATE_MEMBER_NOT_ADMITTED');
  const historical=members.some(r=>r.historical_refs>0||r.protected_reason.includes('HISTORICAL_EVIDENCE'));
  const pathRequired=members.some(r=>r.protected||r.static_refs+r.dynamic_refs>0);
  return {...group,classification:historical?'HISTORICAL_COPY_REQUIRED':pathRequired?'BYTE_DUPLICATE_BUT_PATH_REQUIRED':'UNKNOWN',dynamic_risk:true,members:members.map(r=>({id:r.id,source_class:r.category,reference_count:r.static_refs+r.dynamic_refs,manifest_role:r.manifest_refs>0?'POSITIVE_MANIFEST_REFERENCE':'UNKNOWN',protected_role:r.protected_reason})),true_duplicate_candidate:false};
}
const countBy=(rows,key)=>rows.reduce((a,r)=>(a[r[key]??'UNKNOWN']=(a[r[key]??'UNKNOWN']??0)+1,a),{});
export function buildLedger(inventory,baseline,snapshot,graph,knip,clones,dependencies){
  if(graph.complete!==false||Object.values(graph.coverage).some(c=>c.negative_proof!==false))throw new Error('UNSUPPORTED_CLOSURE_CLAIM');
  const prior=new Map(baseline.candidates.map(c=>[c.repo+':'+c.path,c])),docs=new Map(graph.documents.map(d=>[d.id,d.classification]));
  const changed=new Set(snapshot.changed_since_baseline),observed=new Map(snapshot.rows.map(r=>[r.id,r]));
  const incoming=new Map(),findings=new Map(),cloneMap=new Map();
  for(const e of graph.edges){if(!incoming.has(e.target))incoming.set(e.target,[]);incoming.get(e.target).push(e);}
  for(const k of knip){if(!findings.has(k.id))findings.set(k.id,[]);findings.get(k.id).push(k);}
  for(const c of clones)for(const id of new Set([c.first.id,c.second.id])){if(!cloneMap.has(id))cloneMap.set(id,[]);cloneMap.get(id).push(c.id);}
  const dupes=new Set(baseline.duplicates.flatMap(g=>g.paths));
  const ledger=inventory.files.map(f=>{
    const refs=incoming.get(f.id)??[],ks=findings.get(f.id)??[],cs=cloneMap.get(f.id)??[],reasons=protectedReasons(f,prior.get(f.id),docs.get(f.id));
    const r={id:f.id,path:f.path,category:f.category,size:f.size,sha256:observed.get(f.id)?.sha256??f.sha256,baseline_sha256:f.sha256,source_identity:changed.has(f.id)?'CHANGED_SINCE_BASELINE':observed.has(f.id)?'SNAPSHOT_HASH_VERIFIED':'BASELINE_ONLY',knip_findings:ks.map(k=>({finding:k.finding,symbol:k.symbol_or_dependency})),jscpd_findings:cs,scanner_findings:dupes.has(f.id)?['EXACT_SHA_DUPLICATE']:[],static_refs:refs.filter(e=>['STATIC_IMPORT','REQUIRE','CPP_INCLUDE'].includes(e.kind)).length,dynamic_refs:refs.filter(e=>!['STATIC_IMPORT','REQUIRE','CPP_INCLUDE'].includes(e.kind)).length,build_refs:refs.filter(e=>/build|cmake|makefile|vite|config/i.test(e.source)).length,test_refs:refs.filter(e=>/test|spec|fixture/i.test(e.source)).length,historical_refs:refs.filter(e=>/receipt|rollback|migration|historical/i.test(e.source)).length,manifest_refs:refs.filter(e=>/MANIFEST/.test(e.kind)).length,protected:reasons.length>0,protected_reason:reasons,evidence_count:0,independent_removal_proofs:[],observation_families:[...(ks.length?['KNIP']:[]),...(cs.length?['JSCPD']:[]),...(dupes.has(f.id)?['BYTE_HASH']:[]),...(refs.length?['POSITIVE_GRAPH']:[])],confidence:'UNKNOWN',dynamic_closed:false,proposed_action:reasons.length?'KEEP':'UNKNOWN',rollback_strategy:'EXACT_GIT_BLOB_OR_PRIVATE_MANIFEST_REQUIRED; NOT_TESTED',removal_authorized:false,document_classification:docs.get(f.id)??null};
    if(r.historical_refs>0){r.protected=true;r.protected_reason.push('HISTORICAL_COMPATIBILITY_REQUIRED');r.proposed_action='KEEP';}
    r.confidence=confidence({protected:r.protected,dynamicClosed:false});return r;
  });
  const index=new Map(ledger.map(r=>[r.id,r]));
  for(const k of knip)if(index.get(k.id)?.protected)k.project_classification='PROTECTED';
  for(const c of clones){const a=index.get(c.first.id),b=index.get(c.second.id);c.classification=!a||!b?'UNKNOWN':a.historical_refs||b.historical_refs?'HISTORICAL_COMPATIBILITY':a.protected||b.protected?'UNKNOWN':c.finding;}
  const groups=baseline.duplicates.map(g=>classifyDuplicate(g,index));
  const deps=dependencies.items.filter(d=>d.name&&d.classification!=='TRANSITIVE_ONLY').map(d=>{
    const imports=graph.imports.filter(i=>i.package===d.name),scripts=graph.package_scripts.filter(s=>new RegExp('(^|[^\\w@/-])'+d.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=$|[^\\w/-])').test(s.command));
    const toolHints=d.package_script_hints??[],ks=knip.filter(k=>['dependencies','devDependencies'].includes(k.finding)&&k.symbol_or_dependency===d.name);
    return {package:d.name,declared_as:d.declared_section,version:d.version,knip_result:ks.length?'APPARENT_UNUSED':'NO_UNUSED_FINDING',static_import_count:imports.filter(i=>i.kind!=='DYNAMIC_IMPORT').length,source_import_evidence:imports.map(i=>({source:i.source,line:i.line,kind:i.kind})),package_script_ref:scripts.map(s=>s.name),build_ref:imports.filter(i=>/config|build|vite|postcss|drizzle/i.test(i.source)).length,test_ref:imports.filter(i=>/test|spec|fixture/i.test(i.source)).length,cli_ref:toolHints,dynamic_ref:{known_imports:imports.filter(i=>i.kind==='DYNAMIC_IMPORT').length,closure:'UNKNOWN'},transitive_requirement:'UNKNOWN',runtime_requirement:'UNKNOWN; SOURCE_DEMAND_DOES_NOT_PROVE_LIVE_USE',classification:imports.length?'USED':scripts.length||toolHints.length?'PROTECTED_TOOLING':'UNKNOWN_DYNAMIC',high_confidence_unused:false,uninstall_allowed:false};
  });
  const assets=inventory.files.filter(f=>f.category==='ASSET'||f.repo==='ASSET').map(f=>{
    const r=index.get(f.id),refs=incoming.get(f.id)??[];
    return {id:f.id,classification:r.protected?'PROTECTED':refs.length?'REACHABLE':'UNKNOWN',reachability:refs.length?'REACHABLE':'UNKNOWN',meaning:refs.length?'POSITIVE_SOURCE_REFERENCE; RUNTIME_NOT_OBSERVED':'NO_NEGATIVE_PROOF',protected:r.protected};
  });
  const sum=rs=>rs.reduce((n,r)=>n+(r.size??0),0),code=ledger.filter(r=>['SOURCE','TOOL'].includes(r.category));
  const summary={records:ledger.length,knip_findings:knip.length,knip_counts:countBy(knip,'finding'),jscpd_strict:clones.filter(c=>c.finding==='EXACT_CODE_DUPLICATE').length,jscpd_near:clones.filter(c=>c.finding==='NEAR_DUPLICATE').length,dependencies:countBy(deps,'classification'),dependencies_high_unused:0,duplicate_groups:groups.length,duplicate_classifications:countBy(groups,'classification'),true_duplicate_candidates:0,assets:countBy(assets,'reachability'),asset_protected:assets.filter(a=>a.protected).length,code_confidence:countBy(code,'confidence'),protected_records:ledger.filter(r=>r.protected).length,protected_hits:ledger.filter(r=>r.protected&&(r.knip_findings.length||r.jscpd_findings.length||r.scanner_findings.length)).length,documents:countBy(graph.documents,'classification'),tests:countBy(graph.tests,'classification'),generated:countBy(graph.generated,'classification'),sizes:{total_tracked:sum(inventory.files.filter(f=>f.tracked)),total_scanned:sum(inventory.files),unknown_size_records:inventory.files.filter(f=>f.size===null).length,exact_duplicate_logical_bytes:groups.reduce((n,g)=>n+g.duplicate_logical_bytes,0),high_confidence_removal_bytes:0,medium_bytes:0,unknown_unprotected_bytes:sum(ledger.filter(r=>!r.protected)),protected_bytes:sum(ledger.filter(r=>r.protected)),protected_duplicate_logical_bytes:groups.filter(g=>g.members.some(m=>m.protected_role.length)).reduce((n,g)=>n+g.duplicate_logical_bytes,0),estimated_reclaimable_logical_bytes:0,physical_reclaim_bytes:null},simulation:{batches:0,pass:0,fail:0,status:'NOT_RUN_NO_HIGH_CANDIDATES'},pc_safe_removal_review_candidates:0,executor_enabled:false,complete:false};
  return {schema:'PROJECT_SLIMMING_CANDIDATE_LEDGER_V1',summary,ledger,dependencies:deps,duplicate_groups:groups,assets,knip,clones};
}
