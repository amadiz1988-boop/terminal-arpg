import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { hash } from '../unified-test/contracts.mjs';
import { safePath,noLinks,contained,saveReport } from './core.mjs';

export const PINNED = {knip:'6.39.0',jscpd:'5.4.0'};
export const MAX_TEXT = 8*1024*1024;
export function readJson(file){return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
export function toolsAt(sandbox){
  sandbox=path.resolve(sandbox);
  noLinks(sandbox);
  const lock=readJson(path.join(sandbox,'package-lock.json')),metadata=[];
  for(const [name,version] of Object.entries(PINNED)){
    const pkg=readJson(path.join(sandbox,'node_modules',name,'package.json')),entry=lock.packages['node_modules/'+name];
    if(pkg.version!==version||entry?.version!==version||!entry.integrity)throw new Error('TOOL_VERSION_OR_INTEGRITY_MISSING:'+name);
    metadata.push({name,version,license:pkg.license,integrity:entry.integrity,resolved:entry.resolved});
  }
  const require=createRequire(pathToFileURL(path.join(sandbox,'package.json')));
  if(process.platform!=='win32'||process.arch!=='x64')throw new Error('UNVERIFIED_TOOL_PLATFORM');
  const {PLATFORM_MAP,getPlatformKey}=require(path.join(sandbox,'node_modules/jscpd/platform-map.js'));
  const nativePackage=PLATFORM_MAP[getPlatformKey()].packageName;
  const nativeManifest=require.resolve(nativePackage+'/package.json'),native=readJson(nativeManifest);
  if(native.version!==PINNED.jscpd)throw new Error('NATIVE_TOOL_VERSION');
  // Spawn the native binary directly so timeout kills the analyzer, not just its JS launcher.
  const jscpd=path.join(path.dirname(nativeManifest),'bin/jscpd.exe');noLinks(jscpd);
  return {sandbox,lock_sha256:hash(fs.readFileSync(path.join(sandbox,'package-lock.json'))),metadata,knip:path.join(sandbox,'node_modules/knip/bin/knip.js'),jscpd,jscpd_binary_sha256:hash(fs.readFileSync(jscpd)),oxc:require.resolve('oxc-parser'),yaml:require.resolve('yaml')};
}

export function prepareSnapshot(baseline,out){
  noLinks(baseline);noLinks(out,true);if(fs.existsSync(out))throw new Error('OUTPUT_ALREADY_EXISTS');
  const proof=readJson(path.join(baseline,'evidence.json'));
  for(const name of ['inventory.json','reachability.json','slimming-manifest.json','dependencies.json']){
    if(hash(fs.readFileSync(path.join(baseline,name)))!==proof.outputs[name])throw new Error('BASELINE_HASH_MISMATCH:'+name);
  }
  const inventory=readJson(path.join(baseline,'inventory.json'));
  if(inventory.schema!=='ghost-island.slimming-inventory.v1')throw new Error('BASELINE_SCHEMA');
  fs.mkdirSync(out,{recursive:true});
  const rows=[],errors=[];let bytes=0;
  for(const f of inventory.files){
    // Reuse the accepted path list. No filesystem discovery and no binary copying.
    if(!/\.(?:[cm]?js|jsx|tsx?|json|html?|css|py|ps1|ya?ml|txt|conf|md|xml|vcxproj|cmake|sln|sql|cmd|sh|c|cpp|h|hpp)$/i.test(f.path)&&!['CMakeLists.txt','Makefile'].includes(path.basename(f.path)))continue;
    if(!f.sha256||f.errors.length){errors.push({id:f.id,code:'BASELINE_UNREADABLE_OR_SENSITIVE'});continue;}
    if(f.size>MAX_TEXT){errors.push({id:f.id,code:'TEXT_SIZE_LIMIT'});continue;}
    const repo=inventory.scope.find(r=>r.id===f.repo);if(!repo)throw new Error('REPO_NOT_IN_BASELINE');
    const src=safePath(repo.root,f.path);noLinks(src);
    try{
      const before=fs.statSync(src);if(!before.isFile()||before.size>MAX_TEXT)throw new Error('FILE_SIZE_CHANGED');
      if(bytes+before.size>268435456)throw new Error('SNAPSHOT_BUDGET');
      const b=fs.readFileSync(src),after=fs.statSync(src);if(before.ino!==after.ino||before.mtimeMs!==after.mtimeMs||b.length!==after.size)throw new Error('SOURCE_CHANGED_DURING_READ');
      noLinks(src);if(b.includes(0)){errors.push({id:f.id,code:'BINARY_TEXT_INPUT'});continue;}
      const dest=safePath(path.join(out,'snapshot',f.repo),f.path);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,b,{flag:'wx'});bytes+=b.length;
      rows.push({id:f.id,repo:f.repo,path:f.path,size:b.length,baseline_sha256:f.sha256,sha256:hash(b),baseline_match:hash(b)===f.sha256});
    }catch(e){errors.push({id:f.id,code:e.code??e.message});}
  }
  const result={schema:'ghost-island.slimming-snapshot.v1',baseline:path.resolve(baseline),baseline_evidence_sha256:hash(fs.readFileSync(path.join(baseline,'evidence.json'))),inventory_records:inventory.files.length,rows,errors,bytes,complete:false,source_root:path.join(out,'snapshot'),changed_since_baseline:rows.filter(r=>!r.baseline_match).map(r=>r.id)};
  saveReport(out,'snapshot.json',result);return result;
}

export async function writeAnalyzerConfigs(snapshot,out,tools){
  // Use the pinned runtime validator: 6.39.0's published JSON schema has two
  // plugin keys that its runtime rejects. Loading this installed schema runs no target code.
  const {pluginsSchema}=await import(pathToFileURL(path.join(tools.sandbox,'node_modules/knip/dist/schema/plugins.js')));
  const config={entry:['ops/ro-stack/dashboard.mjs','scripts/**/*.{mjs,js,cjs}','ops/**/test*.mjs','ops/**/tests/**/*.{mjs,js,cjs}','tests/**/*.{ts,tsx,js,mjs}'],project:snapshot.rows.filter(r=>r.repo==='WEB'&&/\.(?:[cm]?js|jsx|tsx?)$/.test(r.path)).map(r=>r.path),ignore:[],includeEntryExports:true,...Object.fromEntries(Object.keys(pluginsSchema.shape).map(k=>[k,false]))};
  // JSON-only configs; do not execute a source config, package scripts or plugin loaders.
  saveReport(out,'knip.config.json',config);saveReport(out,'tsconfig.analysis.json',{compilerOptions:{allowJs:true,jsx:'preserve',baseUrl:'.',paths:{'@/*':['./*']}}});saveReport(out,'jscpd.config.json',{});
  return {knip:path.join(out,'knip.config.json'),tsconfig:path.join(out,'tsconfig.analysis.json'),jscpd:path.join(out,'jscpd.config.json')};
}

export async function runTool(tool,args,cwd,out,name,{timeoutMs=120000,maxBytes=33554432}={}){
  const stdout=fs.openSync(path.join(out,name+'.stdout'),'wx'),stderr=fs.openSync(path.join(out,name+'.stderr'),'wx');
  const started=Date.now();let written=0,timedOut=false,overflow=false;
  return await new Promise((resolve,reject)=>{
    const native=tool.endsWith('.exe');
    const child=spawn(native?tool:process.execPath,native?args:[tool,...args],{cwd,windowsHide:true,env:{...process.env,NO_COLOR:'1',CI:'true'},stdio:['ignore','pipe','pipe']});
    const timer=setTimeout(()=>{timedOut=true;child.kill();},timeoutMs);
    const consume=(fd,data)=>{written+=data.length;if(written>maxBytes){overflow=true;child.kill();return;}fs.writeSync(fd,data);};
    child.stdout.on('data',b=>consume(stdout,b));child.stderr.on('data',b=>consume(stderr,b));
    child.once('error',e=>{clearTimeout(timer);fs.closeSync(stdout);fs.closeSync(stderr);reject(e);});
    child.once('close',(code,signal)=>{clearTimeout(timer);fs.closeSync(stdout);fs.closeSync(stderr);const result={tool:path.basename(tool),args,cwd,exit_code:code,signal,elapsed_ms:Date.now()-started,timed_out:timedOut,output_overflow:overflow,stdout_sha256:hash(fs.readFileSync(path.join(out,name+'.stdout'))),stderr_sha256:hash(fs.readFileSync(path.join(out,name+'.stderr')))};saveReport(out,name+'.execution.json',result);resolve(result);});
  });
}

export async function runAnalyzers(snapshot,out,tools){
  const configs=await writeAnalyzerConfigs(snapshot,out,tools),web=path.join(snapshot.source_root,'WEB');
  const knip=await runTool(tools.knip,['--config',configs.knip,'--tsConfig',configs.tsconfig,'--reporter','json','--no-progress','--no-config-hints','--no-tag-hints'],web,out,'knip');
  const jscpd=await runTool(tools.jscpd,['--config',configs.jscpd,'--pattern','**/*.{js,mjs,cjs,ts,tsx,jsx,py,ps1,c,cpp,h,hpp}','--min-tokens','100','--min-lines','8','--max-size','8mb','--mode','strict','--reporters','json','--workers','2','--no-colors','--no-gitignore','--output',path.join(out,'jscpd-exact'),snapshot.source_root],out,out,'jscpd');
  if(knip.timed_out||knip.output_overflow||jscpd.timed_out||jscpd.output_overflow)throw new Error('ANALYZER_BUDGET_EXCEEDED');
  if(![0,1].includes(knip.exit_code)||!Array.isArray(readJson(path.join(out,'knip.stdout')).issues))throw new Error('KNIP_ANALYSIS_FAILED');
  const cloneReport=path.join(out,'jscpd-exact/jscpd-report.json');
  if(jscpd.exit_code!==0||fs.statSync(cloneReport).size>100663296||!Array.isArray(readJson(cloneReport).duplicates))throw new Error('JSCPD_ANALYSIS_FAILED');
  saveReport(out,'toolchain.json',{...tools,oxc_sha256:hash(fs.readFileSync(tools.oxc)),yaml_sha256:hash(fs.readFileSync(tools.yaml)),node:process.version,platform:process.platform,arch:process.arch,knip,jscpd});
  return {knip,jscpd};
}

export function verifySnapshot(snapshot){
  if(!Array.isArray(snapshot.rows)||snapshot.rows.length>60000)throw new Error('SNAPSHOT_SCHEMA');
  for(const r of snapshot.rows){
    if(!['WEB','NATIVE','ASSET'].includes(r.repo)||typeof r.sha256!=='string'||!/^[a-f0-9]{64}$/.test(r.sha256))throw new Error('SNAPSHOT_ROW_SCHEMA');
    const p=safePath(path.join(snapshot.source_root,r.repo),r.path);noLinks(p);
    if(fs.statSync(p).size>MAX_TEXT)throw new Error('SNAPSHOT_FILE_LIMIT');
    if(hash(fs.readFileSync(p))!==r.sha256)throw new Error('SNAPSHOT_CHANGED:'+r.id);
  }
}
