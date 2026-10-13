import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {summarizeReport,guardedOutput,safeOutputDirectory,productionRoot,writeReportFile} from '../krm-cli-output.mjs';
import {timingDirectory,timingSummaryLine} from '../krm-timing.mjs';

const cli=name=>fileURLToPath(new URL('../'+name,import.meta.url));
const temp=(t,prefix)=>{const d=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),prefix)));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
// A production-shaped root: it carries the production state file, wherever it lives.
const productionLike=t=>{const root=temp(t,'krm-cli-prod-'),f=path.join(root,'.local/ro-stack/production-deployment-state.json');
  fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,'{}');return root;};
const listing=root=>fs.readdirSync(root,{recursive:true}).map(String).sort();
const run=(file,args,opts)=>spawnSync(process.execPath,[file,...args],{encoding:'utf8',windowsHide:true,timeout:60000,...opts});

test('summary keeps result, counts, failure count, first failure with cause and hint, and log path',()=>{
  const r={result:'BLOCK',stages:[{stage:'pin',status:'PASS'},{stage:'seal',status:'FAIL'},{stage:'bind',status:'BLOCKED'}],
    failures:[{stage:'seal',error_code:'KRM_X',cause:'c1',fix:'h1',details:{big:'x'.repeat(1000)}},{stage:'y',error_code:'KRM_Y'}]};
  assert.deepEqual(summarizeReport(r,'/tmp/a.json'),{result:'BLOCK',counts:{pass:1,fail:1,blocked:1},failure_count:2,
    first_failure:{where:'seal',error_code:'KRM_X',cause:'c1',hint:'h1'},log:'/tmp/a.json'});
  assert.deepEqual(summarizeReport({result:'STOP_RECOVER',error:'E1',cause:'c',fix:'f'},null),
    {result:'STOP_RECOVER',error:'E1',failure_count:1,first_failure:{where:null,error_code:'E1',cause:'c',hint:'f'},log:null});
  const collect={eligible:true,collect_all:{result:'BLOCK',checks:[{id:'a',status:'FAIL'}],failures:[{check:'a',error_code:'V2_A',cause:'c',fix:'f'}]}};
  assert.deepEqual(summarizeReport(collect,'l'),{result:'BLOCK',eligible:true,counts:{fail:1},failure_count:1,
    first_failure:{where:'a',error_code:'V2_A',cause:'c',hint:'f'},log:'l'});
});

test('output guard refuses production roots and a production cwd, falls back to temp',t=>{
  const named=path.join(os.tmpdir(),'ghost-island-production','ro-stack');
  assert.equal(guardedOutput(path.join(named,'timings')),true);
  assert.equal(guardedOutput('out',named),true);
  const prod=productionLike(t),elsewhere=temp(t,'krm-cli-out-');
  assert.equal(productionRoot(prod),true);assert.equal(productionRoot(elsewhere),false);
  assert.equal(guardedOutput('.local/ro-stack/deployment-records/timings',prod),true);
  assert.equal(guardedOutput(prod,prod),true);
  assert.equal(guardedOutput(elsewhere,prod),false);
  const fallback=path.join(elsewhere,'fb');
  assert.equal(safeOutputDirectory('records',{cwd:prod,fallback}),fallback);
  assert.equal(safeOutputDirectory(elsewhere,{cwd:prod,fallback}),elsewhere);
  assert.equal(safeOutputDirectory('records',{cwd:prod,fallback:path.join(prod,'x')}),null);
  assert.throws(()=>writeReportFile('X',{},null),/KRM_OUTPUT_DIRECTORY_GUARDED/);
  assert.equal(timingDirectory({},prod),path.join(os.tmpdir(),'krm-timings'));
  assert.equal(timingDirectory({KRM_TIMING_DIR:path.join(named,'t')},elsewhere),path.join(os.tmpdir(),'krm-timings'));
});

test('executor CLI under a production cwd writes nothing there; exit code is unchanged',t=>{
  const prod=productionLike(t),before=listing(prod);
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^KRM_(TIMING_DIR|OUTPUT_DIR|VERBOSE)$/.test(k)));
  const r=run(cli('krm-release-executor.mjs'),['--action','v2-precheck','--test-mode','true'],{cwd:prod,env:{...env,KRM_OUTPUT_DIR:'records'}});
  assert.equal(r.status,1,r.stderr);
  const s=JSON.parse(r.stdout);
  assert.equal(s.error,'KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY');assert.equal(s.failure_count,1);assert.ok(s.first_failure.cause);
  assert.ok(s.log&&!s.log.startsWith(prod),s.log);t.after(()=>fs.rmSync(s.log,{force:true}));
  assert.equal(JSON.parse(fs.readFileSync(s.log,'utf8')).error,'KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY');
  const timing=r.stderr.split(/\r?\n/).find(l=>l.startsWith('KRM_TIMING_FILE ')).slice(16);t.after(()=>fs.rmSync(timing,{force:true}));
  assert.ok(!timing.startsWith(prod),timing);
  assert.deepEqual(listing(prod),before);
});

test('executor gate actions keep the full JSON protocol on stdout',t=>{
  const dir=temp(t,'krm-cli-gate-');
  const r=run(cli('krm-release-executor.mjs'),['--action','payload-gate','--test-mode','true'],{env:{...process.env,KRM_OUTPUT_DIR:dir,KRM_TIMING_DIR:dir}});
  assert.equal(r.status,1,r.stderr);
  const out=JSON.parse(r.stdout);assert.equal(out.result,'STOP_RECOVER');assert.ok(out.hint_version);
  assert.equal(out.log,undefined);assert.equal(out.failure_count,undefined);
});

test('preflight CLI prints a one-line summary by default and the full report with --verbose',t=>{
  const dir=temp(t,'krm-cli-preflight-'),env={...process.env,KRM_OUTPUT_DIR:dir,KRM_TIMING_DIR:dir};delete env.KRM_VERBOSE;
  const short=run(cli('krm-preflight-report.mjs'),[],{env});
  assert.equal(short.status,2,short.stderr);
  assert.equal(short.stdout.trim().split('\n').length,1);
  const s=JSON.parse(short.stdout);
  assert.equal(s.result,'BLOCK');assert.equal(s.first_failure.where,'release.hash_bound');assert.ok(s.first_failure.hint);
  assert.ok(s.failure_count>=1&&s.counts.blocked>=1);assert.equal(path.dirname(s.log),dir);
  const full=JSON.parse(fs.readFileSync(s.log,'utf8'));assert.equal(full.schema_version,'krm-preflight-report-v1');assert.ok(Array.isArray(full.checks));
  const verbose=run(cli('krm-preflight-report.mjs'),['--verbose'],{env});
  const v=JSON.parse(verbose.stdout),rows=x=>x.checks.map(c=>[c.id,c.status]);
  assert.equal(verbose.status,2);assert.equal(v.schema_version,full.schema_version);assert.deepEqual(rows(v),rows(full));
});

test('timing summary line is one short line',()=>{
  const line=timingSummaryLine({total_ms:12.34,unmeasured_ms:1,steps:[{phase:'a',duration_ms:2},{phase:'b',duration_ms:9.5}]});
  assert.equal(line,'KRM_TIMING total_ms=12.3 unmeasured_ms=1.0 steps=2 slowest=b:9.5');
});
