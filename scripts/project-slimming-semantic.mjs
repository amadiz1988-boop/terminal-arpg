#!/usr/bin/env node
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {contained,noLinks} from './lib/project-slimming/core.mjs';
import {toolsAt,prepareSnapshot,runAnalyzers,verifySnapshot} from './lib/project-slimming/semantic-tools.mjs';
import {analyzeExisting} from './lib/project-slimming/semantic-report.mjs';

const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
const options={};
try{
  for(let i=2;i<process.argv.length;i++){const k=process.argv[i];if(!['--baseline','--sandbox','--out','--resume','--knip-run','--report-name'].includes(k)||!process.argv[i+1])throw new Error('UNKNOWN_ARGUMENT');options[k.slice(2)]=['--knip-run','--report-name'].includes(k)?process.argv[++i]:path.resolve(process.argv[++i]);}
  if(!Object.keys(options).length){console.log(JSON.stringify({mode:'PLAN_ONLY',executor_enabled:false,required:['--baseline','--sandbox','--out']}));}
  else{
    if(options.resume){
      if(options.out||options.baseline||!options.sandbox||!contained(path.join(root,'.local/project-slimming'),options.resume)||!contained(path.join(root,'.local/project-slimming'),options.sandbox))throw new Error('RESUME_SCOPE');
      console.log(JSON.stringify(await analyzeExisting(options.resume,toolsAt(options.sandbox),{knipName:options['knip-run'],reportName:options['report-name']}),null,2));
    }else{
    if(!options.baseline||!options.sandbox||!options.out)throw new Error('MISSING_ARGUMENT');
    if(!contained(path.join(root,'.local/project-slimming'),options.out)||!contained(path.join(root,'.local/project-slimming'),options.sandbox))throw new Error('OUTPUT_OR_SANDBOX_SCOPE');
    noLinks(options.out,true);const tools=toolsAt(options.sandbox),snapshot=prepareSnapshot(options.baseline,options.out);verifySnapshot(snapshot);
    const results=await runAnalyzers(snapshot,options.out,tools);verifySnapshot(snapshot);
    const analysis=await analyzeExisting(options.out,tools);
    console.log(JSON.stringify({out:options.out,copied_files:snapshot.rows.length,source_changes:snapshot.changed_since_baseline.length,results,analysis,executor_enabled:false},null,2));
    }
  }
}catch(e){console.error(JSON.stringify({result:'BLOCKED',error:e.message,executor_enabled:false}));process.exitCode=2;}
