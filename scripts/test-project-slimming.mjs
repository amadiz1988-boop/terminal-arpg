import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { contained,safePath,noLinks,protection,classify,duplicateGroups,scanInventory,runScan,saveReport,category,verifyStableInventory } from './lib/project-slimming/core.mjs';

const base=path.resolve('.local/project-slimming');fs.mkdirSync(base,{recursive:true});
const fixture=fs.mkdtempSync(path.join(base,'fixture-'));
function put(p,s){const f=path.join(fixture,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);}
const git=(...args)=>execFileSync('git',args,{cwd:fixture,windowsHide:true,stdio:'pipe'});
put('.gitignore','.local/\n');put('a.mjs','export const x = 1;\n');put('b.mjs','export const x = 1;\n');put('entry.mjs',"import './a.mjs';\nconst name=process.env.MODULE; import(name);\n");
put('docs/history.md','b.mjs remains a historical path contract');put('package.json',JSON.stringify({dependencies:{sample:'1.0'},scripts:{audit:'sample --read-only'}}));put('LICENSE','fixture license');put('secret.json','SENTINEL_NEVER_READ_OR_REPORT');
git('init');git('add','--','.gitignore','a.mjs','b.mjs','entry.mjs','docs/history.md','package.json','LICENSE','secret.json');git('-c','user.name=Fixture','-c','user.email=fixture@invalid','commit','-m','fixture');put('untracked.txt','preserve me');
const repo={id:'TEST',kind:'WEB',root:fixture};
const f={path:'unused.mjs',repo:'TEST',sha256:'a'.repeat(64),size:8,category:'SOURCE',protection:[],tracked:true,lexical_reference_count:0,errors:[]};

test('traversal rejected',()=>assert.throws(()=>safePath(fixture,'../outside'),/PATH_ESCAPE/));
test('absolute path rejected',()=>assert.throws(()=>safePath(fixture,path.resolve('outside')),/INVALID_RELATIVE_PATH/));
test('Windows drive relative and ADS rejected',()=>{for(const p of ['C:foo','x:stream'])assert.throws(()=>safePath(fixture,p));});
test('control characters rejected',()=>assert.throws(()=>safePath(fixture,'line\nbreak')));
test('sibling prefix is not contained',()=>assert.equal(contained(fixture,fixture+'-other'),false));
test('Native source authority protected',()=>assert.ok(protection({kind:'NATIVE'},'src/map/x.cpp').includes('NATIVE_AUTHORITY')));
test('private asset path identity protected',()=>assert.ok(protection({kind:'ASSET'},'a.png').includes('PRIVATE_ASSET_PATH_IDENTITY')));
test('license and notice protected',()=>{for(const p of ['LICENSE','COPYING','THIRD_PARTY_NOTICES.md'])assert.ok(protection(repo,p).length);});
test('KRM and historical evidence protected',()=>{for(const p of ['ops/krm-old.mjs','archive/failed-receipt.json','docs/old.md','old/test-legacy.mjs','schema.json'])assert.ok(protection(repo,p).length);});
test('unknown dynamic has no safe action even with zero refs',()=>{const c=classify(f);assert.equal(c.classification,'UNKNOWN');assert.equal(c.proposed_action,'NEEDS_REVIEW');assert.equal(c.removal_authorized,false);});
test('protected precedence over duplicate finding',()=>{const c=classify({...f,protection:['AUTHORITY']},true);assert.equal(c.class,'CLASS_F');assert.equal(c.proposed_action,'KEEP');});
test('same hash does not merge path nodes',()=>{const d=duplicateGroups([{...f,id:'A',errors:[]},{...f,id:'B',errors:[]}]);assert.equal(d[0].paths.length,2);assert.equal(d[0].physical_reclaim_bytes,null);assert.equal(d[0].duplicate_logical_bytes,8);});
test('failed hashes excluded from duplicate evidence',()=>assert.deepEqual(duplicateGroups([{...f,id:'A'},{...f,id:'B',errors:['STALE']}]),[]));
test('generated path does not override evidence',()=>assert.equal(category('build/failed-receipt.json'),'EVIDENCE'));
test('inventory preserves untracked, skips sensitive bytes, identifies last commit',()=>{const i=scanInventory([repo]);assert.equal(i.files.find(x=>x.path==='untracked.txt').tracked,false);assert.equal(i.files.find(x=>x.path==='secret.json').sha256,null);assert.match(i.files.find(x=>x.path==='a.mjs').last_git_commit,/^[0-9a-f]{40}$/);assert.equal(i.inventory_complete,false);});
test('hash budget is explicit unknown',()=>{const i=scanInventory([repo],{maxHashBytes:1});assert.equal(i.inventory_complete,false);assert.ok(i.files.some(f=>f.errors.includes('HASH_BUDGET_EXCEEDED')));});
test('file budget cannot report complete inventory',()=>{const i=scanInventory([repo],{maxFiles:1});assert.equal(i.inventory_complete,false);assert.ok(i.errors.some(e=>e.code==='SCAN_BUDGET_EXCEEDED'));});
test('symlink and junction root rejected',()=>{const link=fixture+'-junction';fs.symlinkSync(fixture,link,'junction');assert.throws(()=>noLinks(link),/REPARSE_OR_SYMLINK/);});
test('missing tracked file is UNKNOWN',()=>{const missing=path.join(fixture,'missing.mjs');const blob=git('hash-object','-w','--stdin');git('update-index','--add','--cacheinfo','100644',String(blob).trim(),'missing.mjs');assert.equal(fs.existsSync(missing),false);const i=scanInventory([repo]);assert.ok(i.files.find(x=>x.path==='missing.mjs').errors.includes('MISSING_WORKTREE_FILE'));});
test('report refuses overwrite and output size overflow',()=>{const d=path.join(fixture,'.local','reports');fs.mkdirSync(d,{recursive:true});saveReport(d,'a.json',{a:1});assert.throws(()=>saveReport(d,'a.json',{a:2}));assert.throws(()=>saveReport(d,'large.json',{data:'abc'},1),/REPORT_SIZE_LIMIT/);});
test('full scanner generates conservative evidence without touching sources',()=>{
  const before=git('status','--porcelain=v1','-z','--untracked-files=all');const source=fs.readFileSync(path.join(fixture,'a.mjs'));
  const out=path.join(fixture,'.local','project-slimming','run');const r=runScan([repo],out);
  assert.equal(r.result,'BLOCKED');assert.equal(r.baseline.safe_removal_bytes,0);assert.equal(r.graph_complete,false);
  const m=JSON.parse(fs.readFileSync(path.join(out,'slimming-manifest.json')));assert.equal(m.executor_enabled,false);assert.equal(m.mutation_performed,false);assert.ok(m.candidates.every(c=>['KEEP','NEEDS_REVIEW'].includes(c.proposed_action)));
  const g=JSON.parse(fs.readFileSync(path.join(out,'reachability.json')));assert.ok(g.edges.some(e=>e.source==='TEST:entry.mjs'&&e.target==='TEST:a.mjs'));assert.equal(g.negative_evidence_usable,false);
  assert.equal(JSON.stringify(m).includes('SENTINEL_NEVER_READ_OR_REPORT'),false);assert.deepEqual(git('status','--porcelain=v1','-z','--untracked-files=all'),before);assert.deepEqual(fs.readFileSync(path.join(fixture,'a.mjs')),source);assert.throws(()=>runScan([repo],out),/OUTPUT_ALREADY_EXISTS/);
});
test('CLI rejects mutation arguments before scanning',()=>{let failed=false;try{execFileSync(process.execPath,['scripts/project-slimming-scanner.mjs','--execute'],{stdio:'pipe'});}catch(e){failed=true;assert.equal(e.status,2);assert.match(String(e.stderr),/UNKNOWN_OR_MUTATION_ARGUMENT/);}assert.equal(failed,true);});
test('post-hash source change invalidates hash and duplicate evidence',()=>{const i=scanInventory([repo]);put('untracked.txt','changed after hash; longer contents');verifyStableInventory(i);const f=i.files.find(x=>x.path==='untracked.txt');assert.equal(f.sha256,null);assert.ok(f.errors.includes('FILE_CHANGED_AFTER_HASH'));assert.equal(i.inventory_complete,false);});
