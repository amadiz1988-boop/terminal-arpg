import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {captureBrowserTree,killOwnedDescendants} from '../../krm-browser-process-tree.mjs';

// Real Windows processes and the production PowerShell: the handle-side checks hold even for a stale or root row.
function ownedProcess(t){
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'krm-identity-'));
  const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)','--','--user-data-dir='+profile],{windowsHide:true,stdio:'ignore'});
  t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill();fs.rmSync(profile,{recursive:true,force:true});});
  return {profile,child};
}
async function liveRow({profile,child}){
  const row=(await captureBrowserTree(profile,Date.now()+20000)).find(p=>p.ProcessId===child.pid);assert.ok(row);return row;
}
const listed=(rows,pid)=>rows.some(p=>p.ProcessId===pid);

test('a row whose creation time no longer matches the live process is never killed',async t=>{
  const p=ownedProcess(t),row=await liveRow(p);
  const stale={...row,Created:new Date(Date.parse(row.Created)+86400000).toISOString()};
  assert.equal(listed(await killOwnedDescendants([stale],0,Date.now()+20000),p.child.pid),true);
  assert.equal(p.child.exitCode,null);
  const exited=once(p.child,'exit');
  assert.equal(listed(await killOwnedDescendants([row],0,Date.now()+20000),p.child.pid),false);
  await exited;
});

test('the root PID is left to its ChildProcess even when it is listed as owned',async t=>{
  const p=ownedProcess(t),row=await liveRow(p);
  assert.equal(listed(await killOwnedDescendants([row],p.child.pid,Date.now()+20000),p.child.pid),true);
  assert.equal(p.child.exitCode,null);
});
