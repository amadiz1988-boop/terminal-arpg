import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { builtinModules } from 'node:module';
import { safePath,noLinks } from './core.mjs';

export const ADAPTERS=['NODE_FILESYSTEM','PACKAGE_CLI','DASHBOARD_RUNTIME','DEPLOYMENT_HISTORY','G97_TEST_PLATFORM','NATIVE_DATA','PRIVATE_ASSETS'];
const slash=s=>s.replaceAll('\\','/');
const fileLike=s=>typeof s==='string'&&s.length<2048&&!/[\r\n\x00]/.test(s)&&(/\.(?:[cm]?js|tsx?|jsx|json|ya?ml|html?|css|ps1|py|png|webp|jpe?g|bmp|mp[34]|ogg|wav|woff2?|ttf|sql|txt|conf|h|hpp)$/i.test(s.split(/[?#]/)[0])||s.startsWith('/ro/')||s.startsWith('/assets/'));
export function packageName(s){if(typeof s!=='string'||s.startsWith('.')||s.startsWith('/')||s.startsWith('node:')||s.startsWith('@/'))return null;return s.startsWith('@')?s.split('/').slice(0,2).join('/'):s.split('/')[0];}
export function resolveTargets(source,value,inventory){
  if(typeof value!=='string'||value.length>2048||/[\r\n\x00]/.test(value))return [];
  let raw=slash(value).split(/[?#]/)[0];const proposals=new Set(),known=inventory.knownIds??new Set(inventory.files.map(f=>f.id));
  // Resolution stays in the inventory. No referenced path is opened or executed.
  for(const repo of inventory.scope){const root=slash(repo.root).replace(/\/$/,'');if(raw.toLowerCase().startsWith(root.toLowerCase()+'/'))proposals.add(repo.id+':'+raw.slice(root.length+1));}
  if(raw.startsWith('@/'))raw=raw.slice(2);
  if(raw.startsWith('/ro/'))proposals.add('WEB:public'+raw);
  if(raw.startsWith('/assets/'))proposals.add('WEB:ops/ro-stack/dashboard'+raw);
  if(raw.startsWith('/'))proposals.add('WEB:ops/ro-stack/dashboard'+raw);
  for(const p of [raw,path.posix.join(path.posix.dirname(slash(source.path)),raw)]){
    const n=path.posix.normalize(p);if(n.startsWith('../')||n.startsWith('/'))continue;
    for(const suffix of ['', '.mjs','.js','.ts','.tsx','/index.js','/index.mjs','/index.ts'])proposals.add(source.repo+':'+n+suffix);
  }
  return [...proposals].filter(p=>known.has(p));
}

function walk(node,fn){if(!node||typeof node!=='object')return;if(typeof node.type==='string')fn(node);for(const [k,v]of Object.entries(node)){if(k==='parent'||k==='comments')continue;if(Array.isArray(v))v.forEach(n=>walk(n,fn));else if(v&&typeof v==='object')walk(v,fn);}}
function member(n){if(n?.type==='Identifier')return n.name;if(n?.type==='MemberExpression')return member(n.object)+'.'+(n.computed?n.property.value:n.property.name);return '';}
function domain(source,kind){if(kind.startsWith('PRIVATE_MANIFEST'))return 'PRIVATE_ASSETS';if(source.repo==='NATIVE')return 'NATIVE_DATA';if(source.repo==='ASSET')return 'PRIVATE_ASSETS';if(/krm|deploy|receipt|rollback|debug-tool-registry/i.test(source.path))return 'DEPLOYMENT_HISTORY';if(/unified-test|specs\/|fixture/i.test(source.path))return 'G97_TEST_PLATFORM';if(kind.startsWith('CLI'))return 'PACKAGE_CLI';if(/dashboard|public\/|theme|asset/i.test(source.path))return 'DASHBOARD_RUNTIME';return 'NODE_FILESYSTEM';}

export function analyzeJavaScript(text,source,parser){
  const result=parser.parseSync(source.path,text),references=[],loads=[],imports=[],errors=[];
  if(result.errors?.length)return {references,loads,imports,errors:['JS_PARSE_ERROR'],unresolved:[{kind:'JS_PARSE_ERROR',line:1}]};
  const constants=new Map(),counts=new Map(),fsAliases=new Set(['readFile','readFileSync','readdir','readdirSync','createReadStream']);
  walk(result.program,n=>{if(n.type==='VariableDeclarator'&&n.id?.type==='Identifier'){counts.set(n.id.name,(counts.get(n.id.name)||0)+1);constants.set(n.id.name,n.init);}if(n.type==='ImportDeclaration'&&/^(?:node:)?fs(?:\/promises)?$/.test(n.source.value))for(const s of n.specifiers??[])if(s.imported)fsAliases.add(s.local.name);});
  const line=n=>text.slice(0,n.start??0).split('\n').length;
  function evaluate(n,seen=new Set()){
    if(!n)return null;
    if(n.type==='Literal'&&typeof n.value==='string')return n.value;
    if(n.type==='TemplateLiteral'&&!n.expressions.length)return n.quasis.map(q=>q.value.cooked??'').join('');
    if(n.type==='Identifier'&&counts.get(n.name)===1&&!seen.has(n.name)){return evaluate(constants.get(n.name),new Set([...seen,n.name]));}
    if(n.type==='BinaryExpression'&&n.operator==='+'){const a=evaluate(n.left,seen),b=evaluate(n.right,seen);return a!==null&&b!==null?a+b:null;}
    if(n.type==='NewExpression'&&n.callee?.name==='URL'&&member(n.arguments?.[1])==='.url')return evaluate(n.arguments[0],seen);
    return null;
  }
  const unresolved=[];
  function ref(n,value,kind){if(value!==null&&typeof value==='string'){references.push({value,kind,line:line(n),resolution:kind==='JS_STATIC_STRING'?'POSITIVE_HINT':'STATIC_LITERAL_OR_CONSTANT_HINT'});}else{unresolved.push({kind,line:line(n),reason:'VARIABLE_OR_RUNTIME_EXPRESSION'});}}
  walk(result.program,n=>{
    if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(n.type)&&n.source){const value=n.source.value;imports.push({value,kind:n.importKind==='type'?'TYPE_IMPORT':'STATIC_IMPORT',line:line(n)});ref(n,value,'STATIC_IMPORT');}
    if(n.type==='ImportExpression'){const value=evaluate(n.source);imports.push({value,kind:'DYNAMIC_IMPORT',line:line(n)});ref(n,value,'DYNAMIC_IMPORT');}
    if(n.type==='CallExpression'){
      const name=member(n.callee),base=name.split('.').at(-1);
      if(name==='require'||name==='require.resolve'){const value=evaluate(n.arguments[0]);imports.push({value,kind:'REQUIRE',line:line(n)});ref(n,value,'REQUIRE');}
      if(fsAliases.has(base)){let arg=n.arguments[0],value=evaluate(arg);if(arg?.type==='NewExpression'&&arg.callee?.name==='URL')value=evaluate(arg.arguments[0]);ref(n,value,'FS_READ');loads.push({kind:'FS_READ',line:line(n),resolved:value!==null});}
      if(['join','resolve'].includes(base)){const values=n.arguments.map(a=>evaluate(a));if(values.every(v=>v!==null))ref(n,path.posix.join(...values.map(slash)),'PATH_CONSTRUCTOR');else unresolved.push({kind:'PATH_CONSTRUCTOR',line:line(n),reason:'BASE_OR_SEGMENT_UNKNOWN'});}
      if(['get','post','use','route','serveFile','sendFile','serveStatic','fetch'].includes(base)){const value=evaluate(n.arguments[0]);if(value!==null)ref(n,value,'ROUTE_OR_URL');else unresolved.push({kind:'ROUTE_OR_URL',line:line(n),reason:'ROUTE_OR_URL_COMPUTED'});}
    }
    if(n.type==='Literal'&&fileLike(n.value))ref(n,n.value,'JS_STATIC_STRING');
    if(n.type==='TemplateLiteral'&&n.expressions.length){const prefix=n.quasis[0]?.value.cooked??'';unresolved.push({kind:'TEMPLATE_STRING',line:line(n),prefix:fileLike(prefix)||prefix.startsWith('/ro/')||prefix.startsWith('/assets/')?prefix:null,reason:'RUNTIME_STRING_PARTS'});}
  });
  return {references,loads,imports,errors,unresolved};
}

export function classifyDocument(text,p){
  if(/AGENTS\.md|WORKSPACE_INDEX|CURRENT_STATUS|PROJECT_ROADMAP|CONSTITUTION|canonical/i.test(p))return 'CANONICAL';
  if(/\b[0-9a-f]{40}\b|receipt|PC_DECISION|migration|rollback|recovery|PROJECT_CONTROL_ACK/i.test(text))return 'HISTORICAL_EVIDENCE';
  if(/superseded|historical_reference|灏佸瓨/i.test(text))return 'SUPERSEDED_REFERENCE';
  return 'ACTIVE_REFERENCE';
}
export function classifyTest(text,p){if(/receipt|rollback|historical|legacy|migration/i.test(text))return 'HISTORICAL_COMPATIBILITY';if(/readFile|source|contract/i.test(text))return 'SOURCE_CONTRACT';return 'ACTIVE_REGRESSION';}
export function generatedClass(p){if(/receipt|transaction/i.test(p))return 'CANONICAL_RECEIPT';if(/evidence|report|coverage|fixture/i.test(p))return 'EVIDENCE';if(/(^|\/)(Release|Debug|build|dist)\//.test(p))return 'BUILD_ARTIFACT';if(/cache/i.test(p))return 'UNKNOWN';return 'UNKNOWN';}

export async function buildDynamicGraph(snapshot,inventory,tools,supplements=[]){
  const parser=await import(pathToFileURL(tools.oxc)),yaml=await import(pathToFileURL(tools.yaml));
  const graph={schema:'PROJECT_DYNAMIC_REFERENCE_ADAPTERS_V1',edges:[],unresolved:[],imports:[],documents:[],tests:[],generated:[],package_scripts:[],coverage:Object.fromEntries(ADAPTERS.map(k=>[k,{parsed_files:0,resolved_edges:0,unresolved:0,status:'PARTIAL',negative_proof:false}])),complete:false};
  // Cache the admitted path set once; reference resolution never discovers files.
  const known=new Set(inventory.files.map(f=>f.id));
  const indexedInventory={...inventory,knownIds:known};
  function targets(source,value){
    return resolveTargets(source,value,indexedInventory);
  }
  function add(source,value,kind,line=1){
    if(!fileLike(value)&&!['STATIC_IMPORT','REQUIRE','DYNAMIC_IMPORT','CPP_INCLUDE'].includes(kind))return;
    const found=targets(source,value),adapter=domain(source,kind);
    for(const target of found){if(graph.edges.length>=250000)throw new Error('DYNAMIC_EDGE_LIMIT');graph.edges.push({source:source.id,target,kind,line,adapter,ambiguous:found.length>1});graph.coverage[adapter].resolved_edges++;}
    const importKind=['STATIC_IMPORT','REQUIRE','DYNAMIC_IMPORT'].includes(kind);
    if(!found.length&&!(importKind&&(packageName(value)||value.startsWith('node:')||builtinModules.includes(value))))graph.unresolved.push({source:source.id,kind,line,adapter,reason:'PATH_NOT_IN_ADMITTED_INVENTORY'});
  }
  function strings(value,cb,key='',depth=0){if(depth>64)throw new Error('DATA_DEPTH_LIMIT');if(typeof value==='string')cb(value,key);else if(Array.isArray(value))value.forEach(v=>strings(v,cb,key,depth+1));else if(value&&typeof value==='object')for(const[k,v]of Object.entries(value)){if(/secret|password|token|credential|cookie/i.test(k))continue;strings(v,cb,k,depth+1);}}
  for(const source of snapshot.rows){
    const p=safePath(path.join(snapshot.source_root,source.repo),source.path);noLinks(p);const text=fs.readFileSync(p,'utf8');const adapter=domain(source,''),ext=path.extname(p).toLowerCase();graph.coverage[adapter].parsed_files++;
    try{
      if(/\.(?:[cm]?js|jsx|tsx?)$/.test(p)){
        const result=analyzeJavaScript(text,source,parser);for(const r of result.references)add(source,r.value,r.kind,r.line);for(const r of result.imports)graph.imports.push({source:source.id,...r,package:packageName(r.value)});for(const u of result.unresolved)graph.unresolved.push({source:source.id,adapter,...u});
      }else if(ext==='.json'||['.yml','.yaml'].includes(ext)){
        if(source.path==='package-lock.json')continue;
        const data=ext==='.json'?JSON.parse(text.replace(/^\uFEFF/,'')):yaml.parse(text,{maxAliasCount:50});
        strings(data,(value,key)=>add(source,value,/manifest|theme|lookup|atlas/i.test(source.path)?'MANIFEST_PATH':'JSON_CONFIG_PATH'));
        if(source.repo==='ASSET'&&Array.isArray(data.assets))for(const asset of data.assets){
          for(const key of ['relative_path','destination_path','reference_path','runtime_reference']){
            if(typeof asset[key]==='string')add({...source,repo:'WEB',path:'package.json'},asset[key],'PRIVATE_MANIFEST_WEB_PATH');
          }
          if(typeof asset.private_path==='string')add(source,asset.private_path,'PRIVATE_MANIFEST_PACKAGE_PATH');
        }
        if(path.basename(p)==='package.json')for(const[name,command]of Object.entries(data.scripts??{})){
          graph.package_scripts.push({source:source.id,name,command});
          // Positive shell tokens only; quoting, substitution and arbitrary command semantics remain unresolved.
          for(const token of String(command).match(/[^\s"'`;&|]+/g)??[])add(source,token,'CLI_SCRIPT');
          graph.unresolved.push({source:source.id,adapter:'PACKAGE_CLI',kind:'SHELL_SEMANTICS',line:1,reason:'COMMAND_NOT_EXECUTED'});
        }
      }else if(ext==='.css'){
        for(const m of text.matchAll(/url\(\s*["']?([^\s)'";]+)["']?\s*\)/g))add(source,m[1],'CSS_URL_HINT',text.slice(0,m.index).split('\n').length);
        graph.unresolved.push({source:source.id,adapter,kind:'CSS_DYNAMIC',line:1,reason:'CSS_ESCAPES_AND_RUNTIME_STYLE_NOT_CLOSED'});
      }else if(['.html','.htm'].includes(ext)){
        for(const m of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/g))add(source,m[1],'HTML_ATTRIBUTE_HINT',text.slice(0,m.index).split('\n').length);
        graph.unresolved.push({source:source.id,adapter,kind:'HTML_DYNAMIC',line:1,reason:'GENERATED_DOM_NOT_CLOSED'});
      }else if(/\.(?:c|cpp|h|hpp)$/.test(p)){
        for(const m of text.matchAll(/^\s*#\s*include\s*"([^"]+)"/gm))add(source,m[1],'CPP_INCLUDE',text.slice(0,m.index).split('\n').length);
      }else if(ext==='.ps1'||ext==='.py'){
        // Parser-backed supplemental observations are imported separately; no fake regex parse.
        graph.unresolved.push({source:source.id,adapter:'PACKAGE_CLI',kind:'EXTERNAL_SCRIPT',line:1,reason:'SCRIPT_RUNTIME_NOT_EXECUTED'});
      }else if(source.repo==='NATIVE'){
        for(const m of text.matchAll(/(?:import|npc|file|path)\s*[:=]\s*([^\s#;]+)/gi))add(source,m[1],'NATIVE_CONFIG_PATH_HINT',text.slice(0,m.index).split('\n').length);
      }
      if(source.repo==='NATIVE')graph.unresolved.push({source:source.id,adapter:'NATIVE_DATA',kind:'RO_DYNAMIC_AUTHORITY',line:1,reason:'MAP_NPC_ITEM_SKILL_DB_LOOKUP_NO_COMPILE_OR_RUNTIME_PROOF'});
      if(source.repo==='ASSET')graph.unresolved.push({source:source.id,adapter:'PRIVATE_ASSETS',kind:'PRIVATE_PATH_CONTRACT',line:1,reason:'MANIFEST_REACHABILITY_NOT_RETIREMENT'});
      if(source.path.endsWith('.md'))graph.documents.push({id:source.id,classification:classifyDocument(text,source.path)});
      if(/(^|\/)test[-./]|\/tests\/|\.test\./.test(source.path))graph.tests.push({id:source.id,classification:classifyTest(text,source.path)});
      if(/generated|build|coverage|Release|Debug|cache|fixture|receipt|report/i.test(source.path))graph.generated.push({id:source.id,classification:generatedClass(source.path)});
    }catch(e){if(e.message==='DYNAMIC_EDGE_LIMIT')throw e;graph.unresolved.push({source:source.id,adapter,kind:'PARSE_FAILURE',line:1,reason:'UNSUPPORTED_OR_INVALID_SOURCE'});}
  }
  const sources=new Map(snapshot.rows.map(r=>[r.id,r]));
  for(const supplement of supplements){
    if(!/^ghost-island\.slimming-(?:powershell|python-html)-observations\.v1$/.test(supplement.schema)||supplement.execution_performed!==false||!Array.isArray(supplement.records))throw new Error('SUPPLEMENT_SCHEMA');
    for(const record of supplement.records){
      const source=sources.get(record.id);if(!source||record.dynamic_closed!==false)throw new Error('SUPPLEMENT_SOURCE_OR_CLOSURE');
      if(record.parse_errors){graph.unresolved.push({source:source.id,adapter:domain(source,''),kind:'SUPPLEMENT_PARSE_FAILURE',reason:'PARSER_ERRORS'});continue;}
      for(const ref of record.references??[])add(source,ref.value,ref.kind,ref.line);
    }
  }
  for(const u of graph.unresolved)graph.coverage[u.adapter].unresolved++;
  graph.omitted_or_sensitive_sources=snapshot.errors;
  return graph;
}
