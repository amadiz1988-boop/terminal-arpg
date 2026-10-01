import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {hash} from '../unified-test/contracts.mjs';
import {saveReport,noLinks,contained} from './core.mjs';
import {readJson,verifySnapshot} from './semantic-tools.mjs';
import {buildDynamicGraph} from './dynamic-adapters.mjs';
import {normalizeKnip,normalizeClones,buildLedger} from './semantic-policy.mjs';

export async function analyzeExisting(run,tools,{knipName='knip',reportName='analysis'}={}){
  if(!/^[\w-]+$/.test(knipName)||!/^[\w-]+$/.test(reportName))throw new Error('INVALID_REPORT_NAME');
  noLinks(run);const snapshot=readJson(path.join(run,'snapshot.json'));
  if(path.resolve(snapshot.source_root)!==path.resolve(run,'snapshot'))throw new Error('SNAPSHOT_SCOPE');
  verifySnapshot(snapshot);
  const baseline=snapshot.baseline;noLinks(baseline);
  if(hash(fs.readFileSync(path.join(baseline,'evidence.json')))!==snapshot.baseline_evidence_sha256)throw new Error('BASELINE_EVIDENCE_CHANGED');
  const evidence=readJson(path.join(baseline,'evidence.json'));
  for(const name of ['inventory.json','slimming-manifest.json','dependencies.json'])if(hash(fs.readFileSync(path.join(baseline,name)))!==evidence.outputs[name])throw new Error('BASELINE_HASH_MISMATCH');
  const execution=readJson(path.join(run,knipName+'.execution.json')),knipBytes=fs.readFileSync(path.join(run,knipName+'.stdout'));
  if(![0,1].includes(execution.exit_code)||execution.timed_out||execution.output_overflow||hash(knipBytes)!==execution.stdout_sha256)throw new Error('KNIP_EXECUTION_PROOF');
  const strictExecution=readJson(path.join(run,'jscpd.execution.json'));
  if(strictExecution.exit_code!==0||strictExecution.timed_out||strictExecution.output_overflow)throw new Error('JSCPD_EXECUTION_PROOF');
  const out=path.join(run,reportName);if(fs.existsSync(out))throw new Error('OUTPUT_ALREADY_EXISTS');fs.mkdirSync(out);
  const own=path.dirname(fileURLToPath(import.meta.url)),supplements=[];
  // Only these two trusted parser drivers execute. Snapshot scripts remain data.
  const configs=[{name:'powershell-observations.json',exe:'powershell.exe',args:['-NoProfile','-NonInteractive','-File',path.join(own,'powershell-observe.ps1'),'-Snapshot',path.join(run,'snapshot.json'),'-Output']},{name:'python-html-observations.json',exe:'python',args:[path.join(own,'python-html-observe.py'),path.join(run,'snapshot.json')]}];
  for(const c of configs){const dest=path.join(out,c.name);execFileSync(c.exe,[...c.args,dest],{windowsHide:true,timeout:60000,maxBuffer:1048576,stdio:['ignore','pipe','pipe']});supplements.push(readJson(dest));}
  const inventory=readJson(path.join(baseline,'inventory.json')),manifest=readJson(path.join(baseline,'slimming-manifest.json')),deps=readJson(path.join(baseline,'dependencies.json')),known=new Set(inventory.files.map(f=>f.id));
  const graph=await buildDynamicGraph(snapshot,inventory,tools,supplements),knip=normalizeKnip(JSON.parse(knipBytes.toString('utf8')),known);
  function clonesAt(relative,mode){const filename=path.join(run,relative);noLinks(filename);if(!contained(run,filename)||fs.statSync(filename).size>100663296)throw new Error('CLONE_REPORT_SIZE');return normalizeClones(readJson(filename),mode,known);}
  const clones=clonesAt('jscpd-exact/jscpd-report.json','strict');
  const nearPath=path.join(run,'jscpd-near/jscpd-report.json');
  if(fs.existsSync(nearPath)){
    const proof=readJson(path.join(run,'jscpd-near.execution.json'));if(proof.exit_code!==0||proof.timed_out||proof.output_overflow)throw new Error('NEAR_CLONE_EXECUTION_PROOF');
    clones.push(...clonesAt('jscpd-near/jscpd-report.json','weak'));
  }
  const ledger=buildLedger(inventory,manifest,snapshot,graph,knip,clones,deps);verifySnapshot(snapshot);
  const outputs={};outputs['dynamic-graph.json']=saveReport(out,'dynamic-graph.json',graph);
  outputs['project-slimming-candidate-ledger.json']=saveReport(out,'project-slimming-candidate-ledger.json',ledger);
  outputs['summary.json']=saveReport(out,'summary.json',ledger.summary);
  const inputs={};for(const rel of ['snapshot.json',knipName+'.stdout',knipName+'.execution.json','jscpd.execution.json','jscpd-exact/jscpd-report.json',...(fs.existsSync(nearPath)?['jscpd-near/jscpd-report.json','jscpd-near.execution.json']:[])])inputs[rel]=hash(fs.readFileSync(path.join(run,rel)));
  const sourceHashes={};for(const name of ['semantic-tools.mjs','dynamic-adapters.mjs','semantic-policy.mjs','semantic-report.mjs','powershell-observe.ps1','python-html-observe.py'])sourceHashes[name]=hash(fs.readFileSync(path.join(own,name)));
  for(const c of configs)outputs[c.name]=hash(fs.readFileSync(path.join(out,c.name)));
  saveReport(out,'evidence.json',{schema:'PROJECT_SLIMMING_SEMANTIC_EVIDENCE_V1',observed_at:new Date().toISOString(),inputs,outputs,source_hashes:sourceHashes,tool_lock_sha256:tools.lock_sha256,tools:tools.metadata,snapshot_unchanged:true,supplemental_parsers:supplements.map(s=>({schema:s.schema,files:s.records.length,parse_errors:s.records.reduce((n,r)=>n+r.parse_errors,0)})),selected_knip_run:knipName,executor_enabled:false});
  return {out,summary:ledger.summary,coverage:graph.coverage,edges:graph.edges.length,unresolved:graph.unresolved.length};
}
