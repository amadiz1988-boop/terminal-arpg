#!/usr/bin/env node
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runScan,VERSION,LIMITS,contained,noLinks } from './lib/project-slimming/core.mjs';

const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
const repos=[{id:'WEB',kind:'WEB',root},{id:'NATIVE',kind:'NATIVE',root:'C:/Users/Administrator/source/ghost-island-rathena'},{id:'ASSET',kind:'ASSET',root:'C:/Users/Administrator/source/ghost-island-assets'}];
const args=process.argv.slice(2);let scan=false,out=null;
try{
  for(let i=0;i<args.length;i++){if(args[i]==='--scan')scan=true;else if(args[i]==='--out'&&args[i+1])out=path.resolve(args[++i]);else throw new Error('UNKNOWN_OR_MUTATION_ARGUMENT');}
  if(!scan){console.log(JSON.stringify({version:VERSION,mode:'PLAN_ONLY',executor_enabled:false,roots:repos,limits:LIMITS,usage:'node scripts/project-slimming-scanner.mjs --scan --out .local/project-slimming/<new-run>'},null,2));}
  else{
    if(!out||!contained(path.join(root,'.local','project-slimming'),out)||out===path.join(root,'.local','project-slimming'))throw new Error('OUTPUT_SCOPE_INVALID');
    noLinks(root);if(!fs.existsSync(path.join(root,'WORKSPACE_INDEX.md')))throw new Error('SHARED_GOVERNANCE_ROOT_INVALID');
    const result=runScan(repos,out);console.log(JSON.stringify(result,null,2));process.exitCode=3;
  }
}catch(e){console.error(JSON.stringify({result:'FAIL',first_failed_layer:'SCAN_BOUNDARY',error:e.message,executor_enabled:false}));process.exitCode=2;}
