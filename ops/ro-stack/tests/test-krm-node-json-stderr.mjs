import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const here=path.dirname(fileURLToPath(import.meta.url));
test('node gate stderr noise stays out of JSON parsing: PowerShell stderr isolation',()=>{
  assert.equal(process.platform,'win32','PowerShell gate invocation must execute on Windows');
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
    path.join(here,'test-krm-node-json-stderr.ps1')],{encoding:'utf8',timeout:60000,windowsHide:true});
  assert.ifError(r.error);assert.equal(r.status,0,r.stdout+'\n'+r.stderr);
  assert.match(r.stdout,/KRM_NODE_JSON_STDERR_PASS checks=3/);
});
