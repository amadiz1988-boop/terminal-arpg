import assert from 'node:assert/strict';
import test from 'node:test';
import {classify,policy,sanitizeRemote,inside,BatchPlanner,BATCH_LIMIT} from './project-mirror-inventory.mjs';
test('sensitive locations override source, assets and generated classifications',()=>{
  for(const [kind,p] of [['source','.env.local'],['production','.local/ro-stack/secrets.json'],
    ['assets','keys/client.pem'],['source','conf/import/inter_conf.txt'],['source','.git/config'],['service_config','my.ini']])assert.equal(classify(kind,p),'J');
});
test('Git objects remain required even inside generated-looking paths',()=>{
  assert.equal(classify('source','.git/objects/ab/1234'),'A');
  assert.equal(classify('source','.git/logs/HEAD'),'A');
  assert.equal(classify('source','.local/candidate/source/.git/objects/ab/1234'),'I');
  assert.equal(classify('source','.tmp-check/.git/config'),'H');
});
test('source, assets, generated and historic runtime stay distinct',()=>{
  for(const [kind,p,c] of [['source','src/map/pc.cpp','A'],['assets','krm/logo.png','C'],
    ['source','.vs/build/map.obj','G'],['source','node_modules/pkg/index.js','G'],
    ['source','.tmp-check/src/map.cpp','H'],['production','deploy-backups/v1/ops/dashboard.mjs','I'],
    ['production','deployment-receipts/abc.json','F'],['production','ops/dashboard.mjs','D']])assert.equal(classify(kind,p),c,p);
});
test('historical manifest payload is optional until an exact recovery reference requires it',()=>{
  assert.equal(classify('production','.local/ro-stack/krm-transactions/old/predecessor-evidence/native-provenance.json'),'I');
  assert.equal(classify('production','.local/ro-stack/krm-transactions/old/final-receipt.json'),'F');
  assert.equal(classify('recovery','live-browser-1440.jpg'),'F');
});
test('active production evidence cannot be planned as an immediate copy',()=>{
  assert.equal(policy('F','production','.local/ro-stack/krm-transactions/G95/final-receipt.json').copy_policy,'DEFER_UNTIL_G95_TERMINAL');
  assert.equal(policy('D','production','.local/ro-stack/production-deployment-state.json').copy_policy,'DEFER_UNTIL_G95_TERMINAL');
  assert.equal(policy('J','production','secrets.json').copy_policy,'PRIVATE_TRANSFER_REQUIRED');
});
test('batch boundaries, oversize files and copy policies remain explicit',()=>{
  const planner=new BatchPlanner();
  const a=planner.add('web','A',BATCH_LIMIT-1,'REQUIRED');
  const b=planner.add('web','A',1,'REQUIRED');assert.equal(a.batch_id,b.batch_id);
  const c=planner.add('web','A',1,'REQUIRED');assert.notEqual(b.batch_id,c.batch_id);
  assert.equal(planner.add('assets','C',BATCH_LIMIT+1,'REQUIRED').batch_blocker,'SINGLE_FILE_EXCEEDS_5_GIB');
  assert.notEqual(planner.add('web','A',1,'DEFER_UNTIL_G95_TERMINAL').batch_id,c.batch_id);
  assert.ok(planner.batches.every(x=>x.bytes<=BATCH_LIMIT && x.status==='PLANNED_ONLY' && x.destination===null));
});
test('file count splits without discarding zero-byte files',()=>{
  const p=new BatchPlanner();for(let i=0;i<100001;i++)p.add('web','A',0,'REQUIRED');
  assert.deepEqual(p.batches.map(x=>x.files),[100000,1]);
});
test('containment rejects sibling prefix and escaping paths',()=>{
  assert.equal(inside('C:\\mirror','C:\\mirror\\project'),true);
  assert.equal(inside('C:\\mirror','C:\\mirror-old'),false);
  assert.equal(inside('C:\\mirror','C:\\mirror\\..\\source'),false);
});
test('remote credentials and query tokens are not reported',()=>{
  assert.equal(sanitizeRemote('https://user:password@github.com/o/r.git?token=secret'),'https://[redacted]@github.com/o/r.git');
  assert.equal(sanitizeRemote('git@github.com:o/r.git'),'git@github.com:o/r.git');
});
