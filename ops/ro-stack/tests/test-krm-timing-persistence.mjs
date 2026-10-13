import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {persistTimingReport,timingDirectory} from '../krm-timing.mjs';
const output=fs.mkdtempSync(path.join(os.tmpdir(),'timing-persistence-test-'));
after(()=>fs.rmSync(output,{recursive:true,force:true}));
test('timestamped files preserve complete report and never overwrite',()=>{
 const report={schema:'krm-process-timing-v1',steps:[],gaps:[{duration_ms:12}],total_ms:12};
 const a=persistTimingReport(report,output),b=persistTimingReport(report,output);
 assert.notEqual(a,b);assert.match(path.basename(a),/^KRM_TIMING_SUMMARY-\d{4}-\d{2}-\d{2}T/);
 assert.deepEqual(JSON.parse(fs.readFileSync(a)),report);assert.deepEqual(JSON.parse(fs.readFileSync(b)),report);
 assert.equal(timingDirectory({},output),path.join(output,'.local/ro-stack/deployment-records/timings'));
 assert.equal(timingDirectory({KRM_TIMING_DIR:output}),output);
});
test('exit persists same summary as stderr; a failed write preserves exit code',()=>{
 const url=new URL('../krm-timing.mjs',import.meta.url).href;
 const script=`import {timedSync} from ${JSON.stringify(url)};timedSync('test',()=>1);process.exitCode=7;`;
 const run=dir=>spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8',windowsHide:true,env:{...process.env,KRM_TIMING_DIR:dir,KRM_VERBOSE:'1'}});
 const good=run(output);assert.equal(good.status,7);
 const file=good.stderr.split('\n').find(l=>l.startsWith('KRM_TIMING_FILE ')).slice(16);
 const summary=JSON.parse(good.stderr.split('\n').find(l=>l.startsWith('KRM_TIMING_SUMMARY ')).slice(19));
 assert.deepEqual(JSON.parse(fs.readFileSync(file)),summary);
 const bad=run(file);assert.equal(bad.status,7);assert.match(bad.stderr,/KRM_TIMING_PERSIST_FAILED/);assert.match(bad.stderr,/KRM_TIMING_SUMMARY /);
});
